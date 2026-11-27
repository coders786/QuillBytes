"""
sandbox_exec — executes AI-AUTHORED Python in an isolated subprocess.

Contains ZERO analysis logic. The model writes its own code (OpenCV/PIL/
numpy inspection, cropping, enhancement); this module only:
  1. prepares the code (transport repair: raw newlines inside string
     literals -> \\n escapes — a model-transport quirk; every change is
     disclosed to the stream),
  2. compile-gates it,
  3. runs it in a fresh temp cwd under a hard timeout,
  4. returns stdout/stderr, exit code, produced-file inventory.
"""

import os
import re
import subprocess
import tempfile
import time
import shutil
from typing import Optional

PYTHON_VERSION = "3.12"
RUN_TIMEOUT_SECONDS = 90
MAX_OUTPUT_CHARS = 20_000


def _repair_raw_newlines_in_strings(code: str) -> tuple[str, list[str]]:
    """Rewrite ONLY raw newlines inside single-quoted / double-quoted string
    literals into \\n escapes. The model sometimes emits real line breaks
    inside one-line strings (e.g. f'...\\n...'), which is a SyntaxError on
    every Python version. Triple-quoted strings and comments are untouched;
    every rewrite is recorded for disclosure."""
    fixes: list[str] = []
    out: list[str] = []
    i, n = 0, len(code)
    while i < n:
        ch = code[i]
        if ch == "#":  # comment — copy to end of line
            j = code.find("\n", i)
            j = n if j == -1 else j
            out.append(code[i:j])
            i = j
            continue
        if ch in ("'", '"'):
            quote = ch
            # triple-quoted?
            if code[i:i + 3] == quote * 3:
                j = code.find(quote * 3, i + 3)
                j = n if j == -1 else j + 3
                out.append(code[i:j])
                i = j
                continue
            j = i + 1
            buf = [quote]
            changed = False
            while j < n:
                c = code[j]
                if c == "\\" and j + 1 < n:
                    buf.append(code[j:j + 2])
                    j += 2
                    continue
                if c == quote:
                    buf.append(quote)
                    j += 1
                    break
                if c == "\n":
                    buf.append("\\n")
                    changed = True
                    j += 1
                    continue
                buf.append(c)
                j += 1
            if changed:
                fixes.append(f"line ~{code.count(chr(10), 0, i) + 1}: raw newline inside {quote}-string rewritten to \\n")
            out.append("".join(buf))
            i = j
            continue
        out.append(ch)
        i += 1
    return "".join(out), fixes


def prepare_model_code(code: str) -> dict:
    """Compile-gate + transport repair. Returns the code to run plus a report."""
    report: dict = {"code_repaired": False, "transport_fixes": [], "parse_error": None}
    candidate = code
    try:
        compile(candidate, "<model>", "exec")
        report["code"] = candidate
        return report
    except SyntaxError as se:
        first_err = f"line {se.lineno}: {se.msg}"
    repaired, fixes = _repair_raw_newlines_in_strings(code)
    if fixes:
        try:
            compile(repaired, "<model>", "exec")
            report.update(code_repaired=True, transport_fixes=fixes, code=repaired)
            return report
        except SyntaxError as se2:
            report["parse_error"] = f"original: {first_err}; after transport repair: line {se2.lineno}: {se2.msg}"
            report["code"] = repaired  # run it anyway so the model sees the real traceback
            return report
    report["parse_error"] = first_err
    report["code"] = candidate
    return report


def run_model_code(code: str, view_files_dir: Optional[str] = None) -> dict:
    """Execute model-authored python. Never raises — failures are data."""
    started = time.time()
    prepared = prepare_model_code(code)
    final_code = prepared.get("code", code)
    tmp = tempfile.mkdtemp(prefix="sonar_sandbox_")
    result: dict = {
        "exit_code": 1,
        "stdout": "",
        "stderr": "",
        "files": [],
        "duration_ms": 0,
        "code_repaired": prepared.get("code_repaired", False),
        "transport_fixes": prepared.get("transport_fixes", []),
        "parse_error": prepared.get("parse_error"),
        "cwd": tmp,
    }
    # expose previously produced files so later rounds can read them
    if view_files_dir and os.path.isdir(view_files_dir):
        for name in os.listdir(view_files_dir):
            src = os.path.join(view_files_dir, name)
            if os.path.isfile(src):
                try:
                    os.link(src, os.path.join(tmp, name))
                except Exception:
                    try:
                        shutil.copy2(src, os.path.join(tmp, name))
                    except Exception:
                        pass
    try:
        proc = subprocess.run(
            ["python3", "-c", final_code],
            cwd=tmp,
            capture_output=True,
            text=True,
            timeout=RUN_TIMEOUT_SECONDS,
        )
        result["exit_code"] = proc.returncode
        result["stdout"] = (proc.stdout or "")[:MAX_OUTPUT_CHARS]
        result["stderr"] = (proc.stderr or "")[:MAX_OUTPUT_CHARS]
    except subprocess.TimeoutExpired as te:
        result["exit_code"] = 124
        result["stderr"] = f"TIMEOUT after {RUN_TIMEOUT_SECONDS}s"
        if te.stdout:
            result["stdout"] = te.stdout.decode("utf-8", "ignore")[:MAX_OUTPUT_CHARS] if isinstance(te.stdout, bytes) else str(te.stdout)[:MAX_OUTPUT_CHARS]
    except Exception as e:
        result["stderr"] = f"sandbox failure: {e}"
    # collect produced files (copy back into the persistent view dir)
    produced: list[str] = []
    for name in sorted(os.listdir(tmp)):
        p = os.path.join(tmp, name)
        if os.path.isfile(p) and os.path.getsize(p) > 0:
            produced.append(name)
            if view_files_dir:
                os.makedirs(view_files_dir, exist_ok=True)
                dst = os.path.join(view_files_dir, name)
                try:
                    if not os.path.exists(dst):
                        shutil.copy2(p, dst)
                except Exception:
                    pass
    result["files"] = produced
    result["duration_ms"] = int((time.time() - started) * 1000)
    return result


# Files the model may ask to VIEW — images only, traversal-guarded.
VIEW_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


def resolve_view_file(files_dir: str, name: str) -> Optional[str]:
    """Resolve a `VIEW: filename` request to a safe absolute path."""
    base = os.path.abspath(files_dir)
    candidate = os.path.abspath(os.path.join(base, os.path.basename(name.strip())))
    if not candidate.startswith(base):
        return None
    if os.path.splitext(candidate)[1].lower() not in VIEW_EXTENSIONS:
        return None
    if os.path.isfile(candidate):
        return candidate
    return None
