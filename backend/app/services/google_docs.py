"""
Google Docs export service.

Turns a reviewed batch (structured extractions of all its pages) into a real
Google Doc via the Docs API REST surface:

    1. POST /v1/documents:create                       → documentId
    2. POST /v1/documents/{id}:batchUpdate             → insertText + styling

Body = the QUESTION PAPER itself, rebuilt deterministically from each page's
verbatim transcription — the exact same format on every single export, in the
board style of the user's sample paper:
    - page-1 header block (786 bismillah numeral, school name, exam session,
      class/paper/total-marks line) centered + bold, then a horizontal rule
    - section headers (حصو ...) and يا separators centered + bold
    - question lines (سوال :N ...) bold; whole document right-to-left
    - printed translation lines ("اردو: ...") render gray + smaller
    - printed page footers (صفحو X از Y) stripped; the school name is
      re-created as a real Google Docs footer
    - SOLUTION CONTENT NEVER WRITTEN: صحيح جواب / جواب: / حاصل ڪيل مارڪون /
      مفهوم-تشريح explanation lines, correct-option ✓ ticks, answer-only dot
      lines, and student-name / roll-number / father-name fields are all
      filtered (shared rules in services/paper_rules.py) — a question paper
      carries questions only, no answers and no student identity
    - uncertainty flags → updateTextStyle backgroundColor in place, amber
      (#FFE68C) for medium confidence and red (#FFC7C7) for low — the same
      visual language as the in-app image/doc highlighting, so the reviewer
      sees EXACTLY which readings the AI was not sure about, inside Docs.

Auth: OAuth 2.0. Two modes are supported and stored in the single-row
GoogleCredential table:
    - manual token paste (access token [+ optional refresh token/client pair])
    - full Authorization-Code flow with refresh (needs GOOGLE_CLIENT_ID /
      GOOGLE_CLIENT_SECRET settings)

Indexing caveat handled here: Docs API text indices are UTF-16 code units,
NOT python code points — every offset is converted with _u16() so Sindhi
text mixed with astral chars (emoji, rare symbols) never shifts styles.
"""

import re
import time
import uuid
import tempfile
import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import httpx
from sqlalchemy.orm import Session

from app.config import settings
from app.models.batch import Batch
from app.models.extraction import ExtractionResult
from app.models.google import GoogleCredential
from app.services.paper_rules import (
    is_answer_line, strip_check_marks, TRANSLATION_LINE_RE,
)

DOCS_CREATE_URL = "https://docs.googleapis.com/v1/documents:create"
DOCS_BATCH_URL = "https://docs.googleapis.com/v1/documents/{document_id}:batchUpdate"
DOCS_GET_URL = "https://docs.googleapis.com/v1/documents/{document_id}?fields=documentStyle.pageSize"
TOKEN_URL = "https://oauth2.googleapis.com/token"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
DRIVE_EXPORT_URL = "https://www.googleapis.com/drive/v3/files/{file_id}/export?mimeType=application/pdf"
DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,webViewLink"

DOCS_SCOPE = "https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.file"

# --- A4 page geometry (user-mandated: every PDF that lands in Google Drive
# must be A4). A4 = 210x297mm = 595.276 x 841.89 pt; tolerance absorbs Docs
# rounding (API echoes magnitudes that may differ in the last decimals).
A4_WIDTH_PT = 595.276
A4_HEIGHT_PT = 841.89
A4_TOL_PT = 2.0

AMBER_RGB = {"red": 1.0, "green": 0.902, "blue": 0.549}   # #FFE68C
RED_RGB = {"red": 1.0, "green": 0.780, "blue": 0.780}     # #FFC7C7

_MEDIA_BOX_RE = re.compile(rb"MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]")

_STATE_TTL_SECONDS = 900
_oauth_states: Dict[str, float] = {}


class GoogleExportError(Exception):
    """Raised on any failure of the export/auth pipeline; .status hints HTTP mapping."""

    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------------------
# credentials
# ---------------------------------------------------------------------------

def get_credential(db: Session) -> Optional[GoogleCredential]:
    return db.query(GoogleCredential).filter(GoogleCredential.id == 1).first()


def save_credential(
    db: Session,
    *,
    access_token: Optional[str] = None,
    refresh_token: Optional[str] = None,
    client_id: Optional[str] = None,
    client_secret: Optional[str] = None,
    expires_in: Optional[int] = None,
    scope: Optional[str] = None,
) -> GoogleCredential:
    cred = get_credential(db)
    if not cred:
        cred = GoogleCredential(id=1)
        db.add(cred)
    if access_token:
        cred.access_token = access_token
    if refresh_token:
        cred.refresh_token = refresh_token
    if client_id:
        cred.client_id = client_id
    if client_secret:
        cred.client_secret = client_secret
    if scope:
        cred.scope = scope
    if access_token:
        cred.token_expiry = datetime.now(timezone.utc) + timedelta(seconds=int(expires_in or 3600))
    db.commit()
    db.refresh(cred)
    return cred


def delete_credential(db: Session) -> None:
    cred = get_credential(db)
    if cred:
        db.delete(cred)
        db.commit()


def oauth_configured() -> bool:
    return bool((settings.GOOGLE_CLIENT_ID or "").strip() and (settings.GOOGLE_CLIENT_SECRET or "").strip())


def redirect_uri() -> str:
    if (settings.GOOGLE_REDIRECT_URI or "").strip():
        return settings.GOOGLE_REDIRECT_URI.strip()
    base = (settings.PUBLIC_BACKEND_URL or "").strip().rstrip("/")
    return f"{base}/api/google/auth/callback" if base else "http://localhost:8000/api/google/auth/callback"


def build_auth_url() -> str:
    """Consent URL for the Authorization-Code flow (offline refresh token)."""
    state = uuid.uuid4().hex
    _oauth_states[state] = time.time()
    for k in [k for k, v in _oauth_states.items() if time.time() - v > _STATE_TTL_SECONDS]:
        _oauth_states.pop(k, None)
    params = {
        "client_id": (settings.GOOGLE_CLIENT_ID or "").strip(),
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": DOCS_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"{AUTH_URL}?{urlencode(params)}"


def consume_state(state: str) -> bool:
    """Single-use CSRF state check for the OAuth callback."""
    issued = _oauth_states.pop(state or "", 0)
    return bool(issued) and (time.time() - issued) <= _STATE_TTL_SECONDS


def exchange_code(db: Session, code: str) -> None:
    if not oauth_configured():
        raise GoogleExportError("Google OAuth is not configured on the backend", status=400)
    data = {
        "code": code,
        "client_id": (settings.GOOGLE_CLIENT_ID or "").strip(),
        "client_secret": (settings.GOOGLE_CLIENT_SECRET or "").strip(),
        "redirect_uri": redirect_uri(),
        "grant_type": "authorization_code",
    }
    r = httpx.post(TOKEN_URL, data=data, timeout=30.0)
    if r.status_code != 200:
        raise GoogleExportError(f"token exchange failed ({r.status_code}): {r.text[:200]}", status=401)
    j = r.json()
    save_credential(
        db,
        access_token=j.get("access_token"),
        refresh_token=j.get("refresh_token"),
        expires_in=j.get("expires_in"),
        scope=j.get("scope"),
        client_id=(settings.GOOGLE_CLIENT_ID or "").strip(),
        client_secret=(settings.GOOGLE_CLIENT_SECRET or "").strip(),
    )


def ensure_access_token(db: Session) -> str:
    """Return a usable access token, refreshing it when possible."""
    cred = get_credential(db)
    if not cred or not (cred.access_token or cred.refresh_token):
        raise GoogleExportError("Google account not connected — connect it in the Google Docs panel", status=401)

    now = datetime.now(timezone.utc)
    exp = cred.token_expiry
    if exp is not None and exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)  # SQLite returns naive UTC
    if cred.access_token and (exp is None or exp > now + timedelta(seconds=60)):
        return cred.access_token

    client_id = (cred.client_id or settings.GOOGLE_CLIENT_ID or "").strip()
    client_secret = (cred.client_secret or settings.GOOGLE_CLIENT_SECRET or "").strip()
    if cred.refresh_token and client_id and client_secret:
        r = httpx.post(
            TOKEN_URL,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": cred.refresh_token,
                "grant_type": "refresh_token",
            },
            timeout=30.0,
        )
        if r.status_code == 200:
            j = r.json()
            cred.access_token = j["access_token"]
            cred.token_expiry = now + timedelta(seconds=int(j.get("expires_in", 3600)))
            db.commit()
            return cred.access_token
        raise GoogleExportError(
            f"Google token refresh failed ({r.status_code}) — reconnect the Google account", status=401
        )

    if cred.access_token:
        return cred.access_token  # last resort — may 401 at the Docs API
    raise GoogleExportError("Access token expired and no refresh token stored — reconnect", status=401)


# ---------------------------------------------------------------------------
# export body construction
# ---------------------------------------------------------------------------

def _u16(s: str) -> int:
    """UTF-16 code-unit length — the Docs API index space."""
    return len(s.encode("utf-16-le")) // 2


def _norm_ws(s: Any) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def _find_quote_span(text: str, quote: str, from_idx: int = 0) -> Optional[Tuple[int, int]]:
    """Locate a model quote inside the page text: direct match first, then a
    whitespace-flexible regex (handles line wraps between tokens)."""
    if not text or not quote:
        return None
    i = text.find(quote, from_idx)
    if i >= 0:
        return (i, i + len(quote))
    tokens = [t for t in re.split(r"\s+", quote.strip()) if t]
    if not tokens:
        return None
    pattern = re.compile(r"\s*".join(re.escape(t) for t in tokens))
    m = pattern.search(text, from_idx) or pattern.search(text)
    if not m:
        return None
    return (m.start(), m.end())


def _severity_rgb(confidence: Optional[float]) -> Dict[str, float]:
    try:
        conf = float(confidence) if confidence is not None else None
    except (TypeError, ValueError):
        conf = None
    return RED_RGB if (conf is not None and conf < 0.5) else AMBER_RGB


# --- lines that must NEVER reach the exported question paper ---------------
# printed page footer, e.g. "سر آغا خان بوائز سيڪنڊري اسڪول | صفحو 1 از 3"
_FOOTER_RE = re.compile(r"صفحو\s*[0-9٠-٩۰-۹]+\s*(?:از|of)\s*[0-9٠-٩۰-۹]+")
# answer-only lines: pure dots / underscores / dashes (never write answer lines)
_BLANK_FILL_RE = re.compile(r"^[\s._\-*ـ–—…]{6,}$")
# student-identity field lines (label + optional value only). Question text
# that merely CONTAINS the word نالو never matches — the match is anchored to
# the line start and the rest of the line must be blanks/digits.
_NAME_FIELD_RE = re.compile(
    r"^\s*(?:"
    r"شاگرد[\s\u200c]*(?:جو[\s\u200c]*)?نالو|"
    r"نالو\s*[:：_]|نام\s*[:：_]|ولديت\s*[:：_]|"
    r"رول\s*(?:نمبر|نو|ن\.|no\.?|number)|roll\s*(?:no\.?|number)|student\s*name|"
    r"father'?s?\s*name"
    r")\s*[:：]?[\s._\-*ـ–—…0-9٠-٩۰-۹]*$",
    re.IGNORECASE,
)
_SECTION_RE = re.compile(r"^\s*(?:حصو|حصہ)\b")
_QUESTION_RE = re.compile(r"^\s*(?:سوال|سؤال)\s*[:.\-]?\s*[0-9٠-٩۰-۹]?")
_OR_LINE = {"يا", "یا"}
_CLASS_MARKS_RE = re.compile(r"(?:ڪلاس|کلاس|مارڪون|مارکس)")

GRAY_RGB = {"red": 0.373, "green": 0.388, "blue": 0.408}  # #5F6368 — printed translation lines


def _classify_line(line: str) -> str:
    t = line.strip()
    if t in _OR_LINE or t.lower() in _OR_LINE:
        return "center"
    if _SECTION_RE.match(t):
        return "center"
    if _QUESTION_RE.match(t):
        return "bold"
    if TRANSLATION_LINE_RE.match(t):
        return "translation"
    return "plain"


def _build_paper_body(batch: Batch, results: List[Tuple[Any, Dict[str, Any]]]) -> Dict[str, Any]:
    """Deterministic question-paper renderer — identical format every export.

    Source: each page's verbatim transcription (the paper's own line order).
    See the module docstring for the hard rules (no answer lines, no student
    name / roll number, RTL, centered bold header/sections).
    """
    lines: List[Tuple[str, str, int]] = []  # (text, kind, page_idx)
    school_name: Optional[str] = None
    header_open = True   # page-1 header block capture
    header_count = 0

    for p_idx, (page, sd) in enumerate(results):
        ext = getattr(page, "extraction", None)
        raw = (getattr(ext, "verbatim_transcription", None) or "") if ext else ""
        if not raw.strip() and sd:
            # defensive fallback: rebuild from structured verbatim fields
            chunks: List[str] = []
            for sec in sd.get("sections") or []:
                if sec.get("section_title"):
                    chunks.append(str(sec["section_title"]))
                if sec.get("section_instructions"):
                    chunks.append(str(sec["section_instructions"]))
                for item in sec.get("items") or []:
                    if item.get("question_text_verbatim"):
                        chunks.append(str(item["question_text_verbatim"]))
            raw = "\n".join(chunks)
        for raw_line in raw.splitlines():
            line = strip_check_marks(raw_line)          # solved-paper ✓ ticks never export
            line = str(line or "").strip()
            if not line:
                continue
            if _FOOTER_RE.search(line):
                continue
            if _BLANK_FILL_RE.match(line):
                continue
            if _NAME_FIELD_RE.match(line):
                continue
            if is_answer_line(line):                     # صحيح جواب / جواب: / حاصل ڪيل مارڪون / مفهوم …
                continue
            kind = _classify_line(line)
            if header_open:
                if _SECTION_RE.match(line) or _QUESTION_RE.match(line):
                    header_open = False  # real paper content begins
                elif header_count < 8:
                    lines.append((line, "center", p_idx))
                    header_count += 1
                    if not school_name and "اسڪول" in line:
                        school_name = line
                    if _CLASS_MARKS_RE.search(line):
                        header_open = False
                    continue
                else:
                    header_open = False
            lines.append((line, kind, p_idx))

    body_parts: List[str] = []
    line_ranges: List[Tuple[int, int, str]] = []
    page_bounds: List[List[Optional[int]]] = [[None, None] for _ in results]
    pos = 0
    for text, kind, p_idx in lines:
        start = pos
        body_parts.append(text + "\n")
        pos += len(text) + 1
        line_ranges.append((start, pos - 1, kind))
        if page_bounds[p_idx][0] is None:
            page_bounds[p_idx][0] = start
        page_bounds[p_idx][1] = pos - 1
    body = "".join(body_parts)

    # horizontal rule goes right after the header block (start of the first
    # non-header line); every index at/after this point shifts by one unit.
    rule_pos: Optional[int] = None
    for (s, _e, kind) in line_ranges:
        if kind != "center":
            rule_pos = s
            break

    uncertainty_ranges: List[Tuple[int, int, Dict[str, float]]] = []
    for p_idx, (_page, sd) in enumerate(results):
        lo, hi = page_bounds[p_idx]
        if lo is None or hi is None:
            continue
        for u in (sd.get("uncertainties") or []):
            quote = str(u.get("quote") or "").strip()
            if not quote:
                continue
            span = _find_quote_span(body[lo:hi + 1], quote)
            if span:
                uncertainty_ranges.append(
                    (lo + span[0], lo + span[1], _severity_rgb(u.get("confidence")))
                )

    return {
        "body": body,
        "line_ranges": line_ranges,
        "rule_pos": rule_pos,
        "uncertainty_ranges": uncertainty_ranges,
        "pages_exported": len(results),
        "school_name": school_name,
    }


def _docs_headers(token: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


# ---------------------------------------------------------------------------
# A4 guardrail + PDF persistence on Google Drive
# ---------------------------------------------------------------------------

def _a4_style_request() -> Dict[str, Any]:
    """updateDocumentStyle request that forces A4 + 0.15in margins."""
    return {
        "updateDocumentStyle": {
            "documentStyle": {
                "pageSize": {
                    "height": {"magnitude": A4_HEIGHT_PT, "unit": "PT"},
                    "width": {"magnitude": A4_WIDTH_PT, "unit": "PT"},
                },
                "marginTop": {"magnitude": 10.8, "unit": "PT"},
                "marginBottom": {"magnitude": 10.8, "unit": "PT"},
                "marginLeft": {"magnitude": 10.8, "unit": "PT"},
                "marginRight": {"magnitude": 10.8, "unit": "PT"},
            },
            "fields": "pageSize,marginTop,marginBottom,marginLeft,marginRight",
        }
    }


def _is_a4(width: Optional[float], height: Optional[float]) -> bool:
    return (
        width is not None and height is not None
        and abs(width - A4_WIDTH_PT) <= A4_TOL_PT
        and abs(height - A4_HEIGHT_PT) <= A4_TOL_PT
    )


def _get_doc_page_size(token: str, document_id: str) -> Optional[Tuple[float, float]]:
    """Read back the live documentStyle.pageSize (authoritative source of truth)."""
    try:
        r = httpx.get(
            DOCS_GET_URL.format(document_id=document_id),
            headers={"Authorization": f"Bearer {token}"},
            timeout=30.0,
        )
        if r.status_code != 200:
            return None
        ps = ((r.json().get("documentStyle") or {}).get("pageSize") or {})
        w = ((ps.get("width") or {}).get("magnitude"))
        h = ((ps.get("height") or {}).get("magnitude"))
        if w is None or h is None:
            return None
        return (float(w), float(h))
    except Exception:
        return None


def _ensure_a4_page_size(token: str, document_id: str) -> Dict[str, Any]:
    """Verify the Doc is really A4; if the style did not stick, re-apply it and
    re-read. Returns {a4, width_pt, height_pt, repaired}."""
    size = _get_doc_page_size(token, document_id)
    if size and _is_a4(*size):
        return {"a4": True, "width_pt": size[0], "height_pt": size[1], "repaired": False}
    # repair pass — apply again and re-verify once
    try:
        _batch_update(token, document_id, [_a4_style_request()])
    except Exception:
        pass
    size = _get_doc_page_size(token, document_id)
    if size and _is_a4(*size):
        return {"a4": True, "width_pt": size[0], "height_pt": size[1], "repaired": True}
    return {
        "a4": False,
        "width_pt": size[0] if size else None,
        "height_pt": size[1] if size else None,
        "repaired": True,
    }


def _pdf_media_box(pdf: bytes) -> Optional[Tuple[float, float]]:
    """Best-effort MediaBox read from raw PDF bytes. Google Docs exports may
    pack page objects into compressed streams — None means 'unreadable', not
    'wrong size' (the Doc-level API check is then the authority)."""
    m = _MEDIA_BOX_RE.search(pdf or b"")
    if not m:
        return None
    try:
        x0, y0, w, h = (float(g) for g in m.groups())
        return (w - x0, h - y0)
    except (TypeError, ValueError):
        return None


def _export_doc_as_pdf(token: str, document_id: str) -> bytes:
    """Export the Google Doc as PDF bytes via Drive API. Docs needs a beat to
    finish processing a freshly written document, so transient 403/404/5xx are
    retried with a short backoff."""
    url = DRIVE_EXPORT_URL.format(file_id=document_id)
    last_err = ""
    for attempt in range(4):
        r = httpx.get(url, headers={"Authorization": f"Bearer {token}"}, timeout=120.0)
        if r.status_code == 200:
            return r.content
        last_err = f"{r.status_code}: {r.text[:160]}"
        if r.status_code in (403, 404, 429, 500, 502, 503) and attempt < 3:
            time.sleep(1.5 * (attempt + 1))
            continue
        break
    raise GoogleExportError(f"PDF export of the Google Doc failed ({last_err})", status=502)


def _upload_pdf_to_drive(token: str, name: str, pdf: bytes) -> Dict[str, Any]:
    """Multipart upload of the PDF into the user's Drive (drive.file scope —
    the app only touches files it created). Returns {file_id, url, ...}."""
    boundary = f"quillbytes_{uuid.uuid4().hex}"
    meta = "{\"name\": \"%s\", \"mimeType\": \"application/pdf\"}" % name.replace("\\", "\\\\").replace('"', '\\"')
    body = (
        f"--{boundary}\r\n"
        "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        f"{meta}\r\n"
        f"--{boundary}\r\n"
        "Content-Type: application/pdf\r\n\r\n"
    ).encode("utf-8") + pdf + f"\r\n--{boundary}--\r\n".encode("utf-8")
    r = httpx.post(
        DRIVE_UPLOAD_URL,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/related; boundary={boundary}",
        },
        content=body,
        timeout=120.0,
    )
    if r.status_code not in (200, 201):
        raise GoogleExportError(f"Drive upload failed ({r.status_code}): {r.text[:200]}", status=502)
    j = r.json()
    file_id = j.get("id") or ""
    return {
        "file_id": file_id,
        "name": j.get("name") or name,
        "size_bytes": int(j.get("size") or len(pdf)),
        "url": j.get("webViewLink") or (f"https://drive.google.com/file/d/{file_id}/view" if file_id else ""),
    }


def _create_document(token: str, title: str) -> str:
    r = httpx.post(DOCS_CREATE_URL, headers=_docs_headers(token), json={"title": title[:200]}, timeout=60.0)
    if r.status_code != 200:
        raise GoogleExportError(f"documents.create failed ({r.status_code}): {r.text[:200]}", status=401 if r.status_code == 401 else 502)
    return r.json()["documentId"]


def _batch_update(token: str, document_id: str, requests: List[Dict[str, Any]]) -> None:
    r = httpx.post(
        DOCS_BATCH_URL.format(document_id=document_id),
        headers=_docs_headers(token),
        json={"requests": requests},
        timeout=120.0,
    )
    if r.status_code != 200:
        raise GoogleExportError(
            f"documents.batchUpdate failed ({r.status_code}): {r.text[:200]}",
            status=401 if r.status_code == 401 else 502,
        )


def export_batch_to_google_doc(token: str, batch: Batch, db: Session) -> Dict[str, Any]:
    """Create the Google Doc question paper for a batch; return {document_id, url, ...}."""
    pages = sorted(batch.pages, key=lambda p: (p.sequence_order or 0))
    results: List[Tuple[Any, Dict[str, Any]]] = []
    for page in pages:
        ext = db.query(ExtractionResult).filter(ExtractionResult.page_id == page.id).first()
        if not ext:
            continue
        sd = ext.structured_data if isinstance(ext.structured_data, dict) else {}
        if not (getattr(ext, "verbatim_transcription", "") or "").strip() and not sd:
            continue
        results.append((page, sd))
    if not results:
        raise GoogleExportError("This batch has no extracted pages yet — run extraction first", status=400)

    plan = _build_paper_body(batch, results)
    body = plan["body"]
    rule_pos = plan["rule_pos"]

    def _u16_range(s: int, e: int) -> Tuple[int, int]:
        """Docs UTF-16 index for a python char range (+1 doc prefix; +1 shift
        for content at/after the inserted horizontal rule)."""
        su = _u16(body[:s]) + 1 + (1 if rule_pos is not None and s >= rule_pos else 0)
        eu = _u16(body[:e]) + 1 + (1 if rule_pos is not None and e > rule_pos else 0)
        return su, eu

    requests: List[Dict[str, Any]] = [
        # A4 paper with 0.15-inch margins on every side (user-mandated format).
        # documents.create cannot set page geometry — updateDocumentStyle is the
        # canonical way (verified against the v1 discovery schema: DocumentStyle
        # carries pageSize + margins, Dimension unit is PT, 1pt = 1/72 inch).
        # A4 = 210x297mm = 595.276 x 841.89 pt; 0.15in = 10.8pt. Set BEFORE any
        # content lands so the paper body reflows into the narrow margins.
        _a4_style_request(),
        {"insertText": {"location": {"index": 1}, "text": body}},
    ]
    if rule_pos is not None and 0 < rule_pos < len(body):
        requests.append({
            "insertHorizontalRule": {"location": {"index": _u16(body[:rule_pos]) + 1}}
        })

    # Direction follows the paper language: Sindhi and Urdu are right-to-left,
    # English stays at the LTR default (no direction request at all).
    is_rtl = (getattr(batch, "language", "sindhi") or "sindhi") in ("sindhi", "urdu")
    if is_rtl:
        rtl_end = _u16(body) + 1 + (1 if rule_pos is not None else 0)
        requests.append({
            "updateParagraphStyle": {
                "range": {"startIndex": 1, "endIndex": rtl_end},
                "paragraphStyle": {"direction": "RIGHT_TO_LEFT"},
                "fields": "direction",
            }
        })

    for (s, e, kind) in plan["line_ranges"]:
        su, eu = _u16_range(s, e)
        if kind == "center":
            requests.append({
                "updateParagraphStyle": {
                    "range": {"startIndex": su, "endIndex": eu},
                    "paragraphStyle": {"alignment": "CENTER", "direction": "RIGHT_TO_LEFT"},
                    "fields": "alignment,direction",
                }
            })
        if kind in ("center", "bold"):
            requests.append({
                "updateTextStyle": {
                    "range": {"startIndex": su, "endIndex": eu},
                    "textStyle": {"bold": True},
                    "fields": "bold",
                }
            })
        if kind == "translation":
            # printed translation lines ("اردو: …") render gray + smaller — the
            # sample paper's signature secondary layer
            requests.append({
                "updateTextStyle": {
                    "range": {"startIndex": su, "endIndex": eu},
                    "textStyle": {"foregroundColor": {"color": {"rgbColor": GRAY_RGB}}, "fontSize": {"magnitude": 10, "unit": "PT"}},
                    "fields": "foregroundColor,fontSize",
                }
            })

    for (s, e, rgb) in plan["uncertainty_ranges"]:
        su, eu = _u16_range(s, e)
        requests.append({
            "updateTextStyle": {
                "range": {"startIndex": su, "endIndex": eu},
                "textStyle": {"backgroundColor": {"color": {"rgbColor": rgb}}},
                "fields": "backgroundColor",
            }
        })

    title = _norm_ws(batch.title) or "Question Paper"
    document_id = _create_document(token, title)
    _batch_update(token, document_id, requests)

    # A4 guardrail — read the live page size back from the API; if the style
    # did not stick (locale defaults, partial failures), re-apply and verify.
    page_size = _ensure_a4_page_size(token, document_id)

    # school-name footer (best effort — never blocks the export)
    footer_text = plan.get("school_name") or title
    try:
        r = httpx.post(
            DOCS_BATCH_URL.format(document_id=document_id),
            headers=_docs_headers(token),
            json={"requests": [{"createFooter": {"type": "DEFAULT"}}]},
            timeout=60.0,
        )
        fid = ((r.json().get("replies") or [{}])[0].get("createFooter") or {}).get("footerId")
        if fid:
            httpx.post(
                DOCS_BATCH_URL.format(document_id=document_id),
                headers=_docs_headers(token),
                json={"requests": [{"insertText": {"location": {"index": 1, "segmentId": fid}, "text": footer_text}}]},
                timeout=60.0,
            )
    except Exception:
        pass

    # PDF copy saved ON the user's Google Drive — the Doc is A4 (verified
    # above), so its PDF export is A4 too. MediaBox is checked as bonus
    # evidence; on a Letter reading the A4 style is re-applied once and the
    # export redone. A failure here never blocks the Doc itself — it is
    # surfaced as pdf.saved=false so the UI can warn and retry is possible.
    pdf_payload: Dict[str, Any] = {"saved": False}
    try:
        pdf_bytes = _export_doc_as_pdf(token, document_id)
        box = _pdf_media_box(pdf_bytes)
        if box and not _is_a4(*box):
            # hard repair loop: force A4, re-export, re-check
            _batch_update(token, document_id, [_a4_style_request()])
            pdf_bytes = _export_doc_as_pdf(token, document_id)
            box = _pdf_media_box(pdf_bytes)
        uploaded = _upload_pdf_to_drive(token, f"{title} (A4).pdf", pdf_bytes)
        pdf_payload = {
            "saved": True,
            **uploaded,
            "page_size": (
                "A4" if (box is None or _is_a4(*box))
                else f"{box[0]:.0f}x{box[1]:.0f}pt"
            ),
        }
    except Exception as e:
        pdf_payload = {"saved": False, "error": str(e)[:300]}

    return {
        "document_id": document_id,
        "url": f"https://docs.google.com/document/d/{document_id}/edit",
        "title": title,
        "pages": plan["pages_exported"],
        "uncertainties_highlighted": len(plan["uncertainty_ranges"]),
        "page_size": {
            "a4": page_size["a4"],
            "width_pt": page_size["width_pt"],
            "height_pt": page_size["height_pt"],
        },
        "pdf": pdf_payload,
    }


def upload_batch_pdf_to_drive(token: str, batch: Batch, db: Session) -> Dict[str, Any]:
    """Regenerate the publication-grade batch PDF (deterministically from the
    approved extractions — the on-disk artifact may be gone on ephemeral
    serverless storage) and save it to the user's Google Drive as an A4 PDF.

    A4 is enforced twice: the reportlab generator is built on pagesize=A4, and
    the resulting bytes' MediaBox is asserted before upload.
    """
    # local import avoids a circular import at module load time
    from app.schemas.extraction import ExamPaperExtraction
    from app.services.pdf_generator import generate_sindhi_pdf

    pages = sorted(batch.pages, key=lambda p: (p.sequence_order or 0))
    extractions = []
    for p in pages:
        ext = getattr(p, "extraction", None)
        if ext and ext.structured_data:
            extractions.append(ExamPaperExtraction.model_validate(ext.structured_data))
    if not extractions:
        raise GoogleExportError("This batch has no extracted pages yet — run extraction first", status=400)

    fd, tmp_path = tempfile.mkstemp(prefix=f"quillbytes_{batch.id}_", suffix=".pdf")
    try:
        os.close(fd)
        generate_sindhi_pdf(
            extractions, tmp_path,
            institution_title=batch.title,
            language=(getattr(batch, "language", None) or "sindhi"),
        )
        with open(tmp_path, "rb") as f:
            pdf_bytes = f.read()
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass

    box = _pdf_media_box(pdf_bytes)
    if box and not _is_a4(*box):
        # generator is pinned to A4 — a non-A4 MediaBox is a build bug; refuse
        # to save a wrong-size PDF (the user mandate is A4, non-negotiable).
        raise GoogleExportError(
            f"generated PDF is not A4 ({box[0]:.1f}x{box[1]:.1f}pt) — refusing to save",
            status=500,
        )

    title = _norm_ws(batch.title) or "Question Paper"
    uploaded = _upload_pdf_to_drive(token, f"{title} (A4).pdf", pdf_bytes)
    return {
        "batch_id": batch.id,
        **uploaded,
        "page_size": "A4" if (box is None or _is_a4(*box)) else f"{box[0]:.0f}x{box[1]:.0f}pt",
    }
