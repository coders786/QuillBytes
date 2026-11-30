"""git_store — THE DURABLE DOCUMENT STORE (P1, ROADMAP durability law).

WHY THIS EXISTS: the ROADMAP's durability law says templates / the question
bank / users / reviews must be PERMANENT ("next month" is the whole point).
The written plan was managed Postgres via DATABASE_URL — but provisioning one
needs an external account this machine does not have (the Vercel token is
project-scoped and gets 403 on the storage APIs; Neon/Supabase need signups).
The one durable substrate this project ALREADY owns is GitHub: the main repo
is the recovery source, the PAT has full access, and GitHub itself survives
everything.

THE DESIGN: JSON scope documents on the `store-data` branch, written through
the Contents API with optimistic locking (sha) and a bounded read-modify-write
retry. One document per scope (e.g. one institution's saved templates) — the
"roster-in-one-doc" pattern the cloud identity plan already uses. Documents
are tiny (tens of KB), writes are a few per teacher-day: the 5k/h core rate
limit and the 1-write-per-commit latency are far above what this product
needs.

HONEST DEGRADATION: no token -> `enabled()` is False -> callers fall back to
the per-instance SQLite mirror (dev + tests). Every response carries
`durable` so the UI can disclose exactly what was promised.

Postgres stays the documented v2 upgrade: the mirror tables use portable
column types, so when a DATABASE_URL materializes the mirror becomes primary
and this module becomes a backup exporter. Nothing here rewrites later.
"""
import base64
import json
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, Optional, Tuple

from app.config import settings

API = "https://api.github.com"
_TIMEOUT_S = 20
_RETRIES = 3  # optimistic-lock read-modify-write attempts


class GitStoreError(Exception):
    """Raised on a durable-store failure that a caller may surface honestly."""


def enabled() -> bool:
    """True when a store token + repo are configured (the deploy injects both)."""
    return bool((settings.GITHUB_STORE_TOKEN or "").strip() and (settings.GITHUB_STORE_REPO or "").strip())


def _api(method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Tuple[int, Any]:
    url = API + path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", "Bearer " + settings.GITHUB_STORE_TOKEN.strip())
    req.add_header("Accept", "application/vnd.github+json")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_S) as r:
            txt = r.read().decode()
            return r.status, (json.loads(txt) if txt.strip().startswith(("{", "[")) else txt)
    except urllib.error.HTTPError as e:
        raw = ""
        try:
            raw = e.read().decode()
        except Exception:  # noqa: BLE001 — the body is already a bonus
            pass
        try:
            return e.code, json.loads(raw)
        except Exception:  # noqa: BLE001
            return e.code, raw
    # Transport errors raise straight through (callers decide the fallback).


def _branch() -> str:
    return (settings.GITHUB_STORE_BRANCH or "store-data").strip() or "store-data"


def _path(scope: str, name: str) -> str:
    safe_scope = "".join(c if (c.isalnum() or c in "-_") else "-" for c in (scope or "solo"))[:64]
    safe_name = "".join(c if (c.isalnum() or c in "-_") else "-" for c in (name or "doc"))[:64]
    return f"store/{safe_scope}/{safe_name}.json"


def read_doc(scope: str, name: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Fetch one JSON document -> (doc, sha) or (None, None) when absent.
    Any other failure raises GitStoreError (the caller owns the fallback)."""
    if not enabled():
        raise GitStoreError("git store not configured")
    code, data = _api("GET", f"/repos/{settings.GITHUB_STORE_REPO.strip()}/contents/{_path(scope, name)}?ref={_branch()}")
    if code == 404:
        return None, None
    if code != 200 or not isinstance(data, dict):
        raise GitStoreError(f"read failed (HTTP {code})")
    try:
        content = base64.b64decode(data.get("content") or "").decode()
        doc = json.loads(content)
    except Exception as exc:  # noqa: BLE001 — a corrupt doc is a real fault
        raise GitStoreError(f"corrupt document: {exc}")
    return doc, data.get("sha")


def write_doc(scope: str, name: str, doc: Dict[str, Any], sha: Optional[str], message: str) -> str:
    """Commit one document. With sha it is an update (optimistic lock); without,
    a create. Returns the new blob sha. A 409 means a concurrent write won —
    the caller re-reads and retries."""
    if not enabled():
        raise GitStoreError("git store not configured")
    body: Dict[str, Any] = {
        "message": message[:200] or "quillbytes store update",
        "content": base64.b64encode(json.dumps(doc, ensure_ascii=False).encode()).decode(),
        "branch": _branch(),
    }
    if sha:
        body["sha"] = sha
    code, data = _api("PUT", f"/repos/{settings.GITHUB_STORE_REPO.strip()}/contents/{_path(scope, name)}", body)
    if code in (200, 201) and isinstance(data, dict):
        new_sha = ((data.get("content") or {}).get("sha"))
        return new_sha or ""
    if code in (409, 422):
        # 409 = sha conflict; 422 = started empty then the branch grew —
        # both mean "someone wrote first": retry the whole mutate.
        raise _Conflict()
    raise GitStoreError(f"write failed (HTTP {code})")


class _Conflict(Exception):
    """Internal: optimistic-lock loss — mutate() retries."""


def mutate_doc(
    scope: str,
    name: str,
    mutator: Callable[[Optional[Dict[str, Any]]], Dict[str, Any]],
    message: str,
    default_factory: Optional[Callable[[], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Read-modify-write with optimistic locking: the mutator receives the
    current doc (or None) and returns the next doc. Concurrent writers lose
    the lock and re-read (bounded retries). Returns the committed doc."""
    last_err: Optional[Exception] = None
    for _ in range(_RETRIES):
        try:
            doc, sha = read_doc(scope, name)
            if doc is None:
                doc = default_factory() if default_factory else {"version": 1}
            nxt = mutator(doc)
            write_doc(scope, name, nxt, sha, message)
            return nxt
        except _Conflict as exc:
            last_err = exc
            time.sleep(0.4)
        except GitStoreError:
            raise
    raise GitStoreError(f"mutate lost the optimistic lock after {_RETRIES} attempts: {last_err}")


def sync_branch_exists() -> bool:
    """Best-effort check that the store branch exists (used by diagnostics and
    tests). A missing branch means no write can land yet — the first write
    through the Contents API can still create it? No: the Contents API creates
    the REF only when committing to an existing branch, so the branch must be
    provisioned once (the deploy does it)."""
    if not enabled():
        return False
    code, _ = _api("GET", f"/repos/{settings.GITHUB_STORE_REPO.strip()}/branches/{_branch()}")
    return code == 200
