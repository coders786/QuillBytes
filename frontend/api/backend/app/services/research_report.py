"""research_report — THE SINGLE-CALL RESEARCH ENGINE (rebuilt 2026-12 on
app/ai, the research-derived client layer).

What changed from the deleted groq_research.py:
  - The transport is app/ai/groq.py (max_completion_tokens only, temperature
    only, exact documented error table, retry-after / retry-after-ms parsed,
    x-should-retry obeyed).
  - THE LADDER IS GONE as a rate-limit tool. Groq's limits are per-ORG
    (docs/research/groq-api.md) — hopping to a sibling model on 429 just
    burns the same org bucket. The only sanctioned hop is a 404 not_found
    on the primary model id (a bad/unavailable model), once, to the
    documented sibling openai/gpt-oss-20b.
  - 429 handling = app/ai/retry.call_with_single_retry: ONE attempt, and
    only when the provider's own retry-after is small (<=15s) does the one
    documented-shape retry happen. Anything bigger surfaces immediately
    with retry_after_s so the UI shows an honest countdown. No sleeps that
    multiply requests, no cooldown ledger.
  - Errors are app.ai.errors.AIError with kinds the route maps to honest
    HTTP statuses.

Unchanged (feature contract, renderer-owned):
  - the strict JSON system prompt (TRAP 1: browser_search is incompatible
    with response_format json_schema, so the contract lives in the prompt;
    fences stripped; one local repair; ONE tool-free repair call max),
  - attachment decoding (.pdf via pypdf, .txt/.docx via doc_text),
  - _normalize_report (the A4 renderer's defensive shape).

BYOK NOTE (Law #2 audit): Groq work only — the Gemini BYOK var is never
armed here. The teacher's Groq key rides X-Groq-Key (arm_groq_byok) and is
used for this request alone; env GROQ_API_KEY is the platform fallback.
Never logged, never echoed.
"""
from __future__ import annotations

import io
import json
import re
import time
from typing import Any, Dict, List, Optional

from app.ai import catalog
from app.ai.errors import AIError, KIND_NOT_FOUND, KIND_PARSE
from app.ai.groq import TOOL_BROWSER_SEARCH, TOOL_CODE_INTERPRETER, groq_chat
from app.ai.keys import resolve_groq_key
from app.ai.retry import call_with_single_retry
from app.config import settings
from app.services.doc_text import DocTextError, decode_doc_data_url, extract_text

GROQ_TOOLS = [TOOL_BROWSER_SEARCH, TOOL_CODE_INTERPRETER]

PDF_ATTACH_MAX_BYTES = 2_500_000   # mirrors the doc_text attachment cap
PDF_ATTACH_MAX_PAGES = 20          # extraction budget per PDF attachment

_TRIM_NOTE = (
    "\n\n[TRUNCATED at the {chars}-character input budget — the report must "
    "work from what rides here and say so in its assumptions.]"
)


def _input_error(message: str) -> AIError:
    return AIError(message, provider="groq", kind="bad_request")


# --------------------------------------------------------------------------
# Attachment ingestion (.txt / .docx / .pdf) — text-only reality
# --------------------------------------------------------------------------

def _extract_pdf(raw: bytes, label: str) -> str:
    """PDF bytes -> text via pypdf. Encrypted/corrupt files raise a friendly
    AIError (bad_request -> 422 at the route), never a stack trace."""
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(raw))
        pages: List[str] = []
        for i, page in enumerate(reader.pages):
            if i >= PDF_ATTACH_MAX_PAGES:
                pages.append(f"\n[PDF truncated at {PDF_ATTACH_MAX_PAGES} pages]")
                break
            pages.append(page.extract_text() or "")
        text = "\n".join(p for p in pages if p and p.strip())
    except Exception as exc:  # noqa: BLE001 — surfaced as a friendly 422
        raise _input_error(f"{label}: not a readable PDF ({type(exc).__name__})") from exc
    if not text.strip():
        raise _input_error(
            f"{label}: the PDF has no extractable text (scanned images need "
            "the OCR digitizer, not the research report)"
        )
    return text.strip()


def extract_attachment(name: str, data_url: str, budget_chars: int) -> Dict[str, Any]:
    """One data-URL attachment -> {name, kind, text, chars, truncated}."""
    label = (name or "document").strip()[:160]
    lowered = label.lower()
    if len(data_url) > (PDF_ATTACH_MAX_BYTES * 4 + 128):
        raise _input_error(f"{label}: file is larger than the 2.5MB attachment cap")
    if lowered.endswith(".pdf") or "data:application/pdf" in (data_url or "")[:64]:
        header, _, b64 = data_url.partition(",")
        if not b64:
            raise _input_error(f"{label}: not a base64 data URL")
        import base64 as _b64mod
        try:
            raw = _b64mod.b64decode(b64, validate=False)
        except Exception as exc:  # noqa: BLE001
            raise _input_error(f"{label}: base64 decode failed") from exc
        if len(raw) > PDF_ATTACH_MAX_BYTES:
            raise _input_error(f"{label}: file is larger than the 2.5MB attachment cap")
        text = _extract_pdf(raw, label)
        kind = "pdf"
    else:
        try:
            raw, doc_kind = decode_doc_data_url(data_url, label)
        except DocTextError as exc:  # the pdf decode law: friendly 422, never a stack
            raise _input_error(str(exc)) from exc
        text = extract_text(raw, doc_kind)
        kind = doc_kind
        if not text.strip():
            raise _input_error(f"{label}: the file decoded but holds no readable text")
    truncated = len(text) > budget_chars
    if truncated:
        text = text[:budget_chars] + _TRIM_NOTE.format(chars=budget_chars)
    return {"name": label, "kind": kind, "text": text,
            "chars": len(text), "truncated": truncated}


# --------------------------------------------------------------------------
# The strict JSON contract (prompt-side — browser_search forbids response_format)
# --------------------------------------------------------------------------

SYSTEM_PROMPT = """You are QuillBytes' research analyst for educators. One turn, one job: \
produce a verified research report on the user's question.

HARD RULES:
1. SOURCES: Use the browser_search tool to research and VERIFY the facts. \
Collect at least 3 real, distinct sources with their true URLs. Never invent \
a source, URL, statistic or date. If search fails or disagrees, say so in \
the report instead of guessing.
2. MATH: Use the code_interpreter tool (Python) for EVERY probability \
computation — probabilities, expected values, scenario weights, confidence \
intervals, sensitivity checks. NEVER do probability math in your head. \
Every number in probabilityModel.results must come from a Python run; set \
pythonVerified=true only when that is literally true.
3. ATTACHED DOCUMENTS: if document text is provided, treat it as primary \
source material and cite it among the sources with url="attached-document".
4. OUTPUT: respond with ONE raw JSON object and NOTHING else — no markdown \
fences, no commentary before or after, no trailing commas. The JSON must \
have exactly this shape (all keys required; optional keys may be empty):
{
  "executiveSummary": "<= 120 words, the honest headline findings",
  "probabilityModel": {
    "question": "the quantitative question you modeled",
    "method": "the statistical approach, e.g. binomial / normal approximation / Monte Carlo",
    "assumptions": ["each modeling assumption, honestly stated"],
    "results": [
      {"name": "metric name", "value": <number or "string result">, "unit": "%", "note": "one-line reading"}
    ],
    "pythonVerified": true
  },
  "sections": [
    {"heading": "section title",
     "body": "2-4 paragraphs of prose (plain text, no markdown headings)",
     "bullets": ["optional key points"],
     "table": {"headers": ["col"], "rows": [["cell"]]},
     "callout": "optional one-sentence highlight"}
  ],
  "sources": [
    {"title": "real page/document title", "url": "https://...", "note": "what this source verified"}
  ]
}
5. LANGUAGE: write the report in the same language as the user's question \
(Urdu or Sindhi questions get Urdu/Sindhi reports; keep URLs and source \
titles in their original language). Use 3-5 sections plus the executive \
summary. Be concrete and useful to a teacher, not generic.
"""


def build_messages(question: str, doc_blocks: List[str]) -> List[Dict[str, str]]:
    parts: List[str] = []
    if doc_blocks:
        parts.append(
            "PRIMARY SOURCE MATERIAL attached by the teacher:\n" + "\n\n".join(doc_blocks)
        )
    parts.append(f"RESEARCH QUESTION: {question.strip()}")
    parts.append(
        "Now do the research (browser_search), run the probability math "
        "(code_interpreter), and answer with the single raw JSON object."
    )
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


# --------------------------------------------------------------------------
# JSON extraction & repair
# --------------------------------------------------------------------------

_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL)


def strip_fences(text: str) -> str:
    """Model wrapper off the payload: fenced blocks, prose around the
    object, smart quotes at the edges."""
    if not text:
        return ""
    m = _FENCE_RE.search(text)
    if m and m.group(1).strip().startswith("{"):
        return m.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        return ""
    return text[start:end + 1]


def _local_repair(candidate: str) -> str:
    """Deterministic fixes: trailing commas and full-width CJK quotes."""
    repaired = candidate.replace("\u201c", '"').replace("\u201d", '"')
    repaired = repaired.replace("\u2018", "'").replace("\u2019", "'")
    repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
    return repaired


def try_parse(text: str) -> Dict[str, Any]:
    candidate = strip_fences(text)
    if not candidate:
        raise ValueError("no JSON object found in the answer")
    attempts = [candidate, _local_repair(candidate)]
    for attempt in attempts:
        try:
            data = json.loads(attempt)
        except (json.JSONDecodeError, ValueError):
            continue
        if isinstance(data, dict):
            return data
    raise ValueError("answer did not decode to a JSON object")


REPAIR_SYSTEM = (
    "You repair broken JSON. The user gives you text that should be one "
    "JSON object. Return ONLY the corrected raw JSON object — no fences, "
    "no commentary, no changes to the content itself."
)


def _parse_failure(content: str, model: str) -> AIError:
    return AIError(
        "the research answer never became the JSON contract after the local "
        "repair and one tool-free repair call",
        provider="groq",
        kind=KIND_PARSE,
        model=model,
    )


# --------------------------------------------------------------------------
# Normalization — the renderer's contract, defensively enforced
# --------------------------------------------------------------------------

_URL_RE = re.compile(r"^https?://", re.IGNORECASE)
_RTL_RE = re.compile(r"[\u0600-\u06FF]")


def _as_list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


def _clean_source(src: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(src, dict):
        return None
    title = str(src.get("title") or "").strip()[:200]
    url = str(src.get("url") or "").strip()
    if not _URL_RE.match(url):
        url = ""
    if not title and not url:
        return None
    return {
        "title": title or url,
        "url": url,
        "note": str(src.get("note") or "").strip()[:300],
    }


def _clean_section(sec: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(sec, dict):
        return None
    heading = str(sec.get("heading") or "").strip()[:160]
    body = str(sec.get("body") or "").strip()
    bullets = [str(b).strip()[:400] for b in _as_list(sec.get("bullets"))
               if str(b).strip()]
    table = None
    raw_table = sec.get("table")
    if isinstance(raw_table, dict):
        headers = [str(h).strip()[:120] for h in _as_list(raw_table.get("headers"))]
        rows = [
            [str(c).strip()[:200] for c in _as_list(r)]
            for r in _as_list(raw_table.get("rows"))
            if _as_list(r)
        ]
        if headers and rows:
            table = {"headers": headers, "rows": rows[:40]}
    callout = str(sec.get("callout") or "").strip()[:300]
    if not (heading or body or bullets or table or callout):
        return None
    return {
        "heading": heading or "Section",
        "body": body,
        "bullets": bullets,
        "table": table,
        "callout": callout,
    }


def _normalize_report(data: Dict[str, Any], question: str) -> Dict[str, Any]:
    """Defensive shaping: whatever the model produced becomes the exact dict
    the A4 renderer types demand — missing keys default, junk dropped,
    nothing ever throws into a 500 after a successful call."""
    pm_raw = data.get("probabilityModel") if isinstance(data.get("probabilityModel"), dict) else {}
    results = []
    for r in _as_list(pm_raw.get("results")):
        if not isinstance(r, dict):
            continue
        name = str(r.get("name") or "").strip()[:120]
        if not name:
            continue
        value = r.get("value")
        if not isinstance(value, (int, float, str)) or isinstance(value, bool):
            value = str(value) if value is not None else ""
        results.append({
            "name": name,
            "value": value,
            "unit": str(r.get("unit") or "").strip()[:20],
            "note": str(r.get("note") or "").strip()[:300],
        })
    probability_model = {
        "question": str(pm_raw.get("question") or question).strip()[:400],
        "method": str(pm_raw.get("method") or "").strip()[:300],
        "assumptions": [str(a).strip()[:400] for a in _as_list(pm_raw.get("assumptions"))
                        if str(a).strip()][:12],
        "results": results[:20],
        "pythonVerified": bool(pm_raw.get("pythonVerified")),
    }
    sections = [s for s in (_clean_section(x) for x in _as_list(data.get("sections")))
                if s][:10]
    sources = [s for s in (_clean_source(x) for x in _as_list(data.get("sources")))
               if s][:30]
    joined = " ".join([
        str(data.get("executiveSummary") or ""), probability_model["question"],
        probability_model["method"],
        *[s["heading"] for s in sections],
    ])
    return {
        "executiveSummary": str(data.get("executiveSummary") or "").strip()[:1200],
        "probabilityModel": probability_model,
        "sections": sections,
        "sources": sources,
        "rtl": bool(_RTL_RE.search(joined)),
    }


# --------------------------------------------------------------------------
# THE ONE CALL
# --------------------------------------------------------------------------

def _one_call(key: str, model: str, messages: List[Dict[str, str]]) -> str:
    """One Groq call under the research retry law: a second attempt happens
    ONLY for the documented transient classes with a small documented wait
    (app/ai/retry.py); daily quota, auth and bad requests fail immediately."""
    return call_with_single_retry(
        lambda: groq_chat(
            key=key,
            model=model,
            messages=messages,
            temperature=settings.GROQ_TEMPERATURE,
            max_completion_tokens=settings.GROQ_MAX_COMPLETION_TOKENS,
            reasoning_effort=settings.GROQ_REASONING_EFFORT,
            tools=GROQ_TOOLS,
        ),
    )


def run_research(
    question: str,
    doc_blocks: List[str],
    user_key: Optional[str] = None,
) -> Dict[str, Any]:
    """The single-call pipeline. No `model_pick` parameter anymore — the
    research lane rides the documented primary engine; a 404 not_found on
    it hops ONCE to the documented sibling (a bad-model fix, never a
    rate-limit dodge)."""
    key = resolve_groq_key(user_key)
    messages = build_messages(question, doc_blocks)
    primary = catalog.resolve_groq_model(settings.GROQ_MODEL)
    t0 = time.time()
    model_used = primary
    degraded = False

    try:
        content = _one_call(key, primary, messages)
    except AIError as exc:
        if exc.kind == KIND_NOT_FOUND:
            # The documented sibling model, once, for a BAD MODEL id — not
            # for quota. Announced in meta, never hidden.
            degraded = True
            model_used = catalog.GROQ_RESEARCH_FALLBACK
            content = _one_call(key, model_used, messages)
        else:
            raise

    total_ms = int((time.time() - t0) * 1000)

    report: Optional[Dict[str, Any]] = None
    try:
        report = try_parse(content)
    except ValueError:
        pass

    if report is None:
        # THE CORRECTIVE REPAIR (not a retry of a status code): one
        # tool-free call that re-parses content the model already wrote.
        try:
            repaired = groq_chat(
                key=key,
                model=model_used,
                messages=[
                    {"role": "system", "content": REPAIR_SYSTEM},
                    {"role": "user", "content": strip_fences(content) or content},
                ],
                temperature=0.0,
                max_completion_tokens=settings.GROQ_MAX_COMPLETION_TOKENS,
            )
            report = try_parse(repaired)
        except (AIError, ValueError) as exc:
            if isinstance(exc, AIError):
                raise exc
            raise _parse_failure(content, model_used) from exc
    if not isinstance(report, dict):
        raise _parse_failure(content, model_used)

    return {
        "report": _normalize_report(report, question),
        "meta": {
            "model_used": model_used,
            "primary_model": primary,
            "fallback_model": catalog.GROQ_RESEARCH_FALLBACK,
            "degraded": degraded,
            "elapsed_ms": total_ms,
            "tools": [t.get("type") for t in GROQ_TOOLS],
            "input_max_chars": settings.GROQ_INPUT_MAX_CHARS,
            "reasoning_effort": settings.GROQ_REASONING_EFFORT,
        },
    }


def research_status() -> Dict[str, Any]:
    """GET /research/status — availability truth WITHOUT any key material.
    The selectable_models registry is GONE: model picking lived in the
    deleted dropdown layer; the research lane rides the documented engine
    and says so."""
    return {
        "ok": True,
        "env_key_configured": bool((settings.GROQ_API_KEY or "").strip()),
        "model": catalog.resolve_groq_model(settings.GROQ_MODEL),
        "fallback_model": catalog.GROQ_RESEARCH_FALLBACK,
        "tools": [t.get("type") for t in GROQ_TOOLS],
        "reasoning_effort": settings.GROQ_REASONING_EFFORT,
        "temperature": settings.GROQ_TEMPERATURE,
        "max_completion_tokens": settings.GROQ_MAX_COMPLETION_TOKENS,
        "input_max_chars": settings.GROQ_INPUT_MAX_CHARS,
        "free_tier_note": (
            "Groq free-tier TPM numbers are not published on fetchable docs "
            "(registered MISSING in docs/research/groq-api.md) — the "
            "completion cap stays conservative; raise GROQ_MAX_COMPLETION_TOKENS "
            "and GROQ_INPUT_MAX_CHARS on a paid tier"
        ),
        "research_source": "docs/research/groq-api.md (official Groq SDK spec)",
    }
