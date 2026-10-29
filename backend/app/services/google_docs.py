"""
Google Docs export service.

Turns a reviewed batch (structured extractions of all its pages) into a real
Google Doc via the Docs API REST surface:

    1. POST /v1/documents:create                       → documentId
    2. POST /v1/documents/{id}:batchUpdate             → insertText + styling

Styling requests generated server-side from known offsets (no extra reads):
    - page titles  → HEADING_2 paragraphs
    - section      → HEADING_3 paragraphs
    - uncertainty  → updateTextStyle backgroundColor, amber (#FFE68C) for
      medium-confidence flags and red (#FFC7C7) for low — the same visual
      language as the in-app image/doc highlighting, so the reviewer sees
      EXACTLY which readings the AI was not sure about, inside Google Docs.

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
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

import httpx
from sqlalchemy.orm import Session

from app.config import settings
from app.models.batch import Batch
from app.models.extraction import ExtractionResult
from app.models.google import GoogleCredential

DOCS_CREATE_URL = "https://docs.googleapis.com/v1/documents:create"
DOCS_BATCH_URL = "https://docs.googleapis.com/v1/documents/{document_id}:batchUpdate"
TOKEN_URL = "https://oauth2.googleapis.com/token"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"

DOCS_SCOPE = "https://www.googleapis.com/auth/documents https://www.googleapis.com/auth/drive.file"

# Same severity colors as the in-app highlighter (amber / red family).
AMBER_RGB = {"red": 1.0, "green": 0.902, "blue": 0.549}   # #FFE68C
RED_RGB = {"red": 1.0, "green": 0.780, "blue": 0.780}     # #FFC7C7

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


def _build_body(batch: Batch, results: List[Tuple[Any, Dict[str, Any]]]) -> Dict[str, Any]:
    """Assemble the full document text and collect style targets.

    Returns {body, heading_ranges, uncertainty_ranges, pages_exported} where
    ranges are python character indices into `body`.
    """
    parts: List[str] = []
    pos = 0
    heading_ranges: List[Tuple[int, int, str]] = []
    uncertainty_ranges: List[Tuple[int, int, Dict[str, float]]] = []

    def add_line(text: str, heading: Optional[str] = None) -> None:
        nonlocal pos
        text = str(text or "")
        if heading:
            heading_ranges.append((pos, pos + len(text), heading))
        parts.append(text + "\n")
        pos += len(text) + 1

    add_line(_norm_ws(batch.title) or "SonarDocs Export", "HEADING_1")
    add_line("")

    for page, sd in results:
        add_line(f"صفحو {page.sequence_order} — {page.original_filename}", "HEADING_2")
        page_start = pos

        h = sd.get("header") or {}
        header_labels = [
            ("institution_name_verbatim", "ادارو"),
            ("student_name", "شاگرد"),
            ("father_name", "ولد"),
            ("roll_number", "رول نمبر"),
            ("exam_title", "امتحان"),
            ("class_or_grade", "ڪلاس"),
            ("subject_name", "مضمون"),
            ("date_or_session", "تاريخ"),
            ("total_marks", "ڪل مارڪون"),
            ("obtained_marks", "حاصل ڪيل"),
        ]
        for key, label in header_labels:
            v = h.get(key)
            if v not in (None, ""):
                add_line(f"{label}: {v}")

        for sec in sd.get("sections") or []:
            add_line(str(sec.get("section_title") or ""), "HEADING_3")
            if sec.get("section_instructions"):
                add_line(str(sec.get("section_instructions")))
            for i, item in enumerate(sec.get("items") or [], 1):
                q = item.get("question_text_verbatim")
                a = item.get("student_answer_verbatim")
                if q:
                    add_line(f"{item.get('question_number') or 'سوال ' + str(i)}: {q}")
                if a:
                    add_line(f"جواب: {a}")

        for t in sd.get("tables") or []:
            if t.get("table_title"):
                add_line(str(t["table_title"]), "HEADING_3")
            for row in t.get("rows") or []:
                add_line(" | ".join(str((c or {}).get("text_verbatim") or "") for c in row))

        if sd.get("examiner_remarks"):
            add_line(f"امتحان ڏيندڙ جون نوٽون: {sd['examiner_remarks']}")
        if sd.get("page_level_notes"):
            add_line(f"صفحي جون نوٽون: {sd['page_level_notes']}")

        # uncertainty flags → highlight in-text + append an alternatives note
        uncs = sd.get("uncertainties") or []
        if uncs:
            add_line("")
            for u in uncs:
                quote = str(u.get("quote") or "")
                span = _find_quote_span("\n".join(parts)[page_start:], quote) if quote else None
                if span:
                    uncertainty_ranges.append(
                        (page_start + span[0], page_start + span[1], _severity_rgb(u.get("confidence")))
                    )
            add_line("شڪ وارا لفظ (AI not fully sure — highlighted above):")
            for u in uncs:
                quote = _norm_ws(u.get("quote"))
                if not quote:
                    continue
                alts = " / ".join(str(a) for a in (u.get("alternatives") or [])[:3])
                conf = u.get("confidence")
                conf_txt = f", {int(round(float(conf) * 100))}%" if isinstance(conf, (int, float)) else ""
                reason = u.get("reason") or "unclear"
                alt_txt = f" ← {alts}" if alts else ""
                add_line(f"• {quote}{alt_txt} ({reason}{conf_txt})")
        add_line("")

    add_line("")
    add_line("SonarDocs ذريعي ٺاهيو ويو — highlights mark AI-uncertain readings (amber = medium, red = low).")

    return {
        "body": "".join(parts),
        "heading_ranges": heading_ranges,
        "uncertainty_ranges": uncertainty_ranges,
        "pages_exported": len(results),
    }


def _docs_headers(token: str) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}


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
    """Create the Google Doc for a batch and return {document_id, url, ...}."""
    pages = sorted(batch.pages, key=lambda p: (p.sequence_order or 0))
    results: List[Tuple[Any, Dict[str, Any]]] = []
    for page in pages:
        ext = db.query(ExtractionResult).filter(ExtractionResult.page_id == page.id).first()
        if ext and ext.structured_data:
            sd = ext.structured_data if isinstance(ext.structured_data, dict) else {}
            results.append((page, sd))
    if not results:
        raise GoogleExportError("This batch has no extracted pages yet — run extraction first", status=400)

    plan = _build_body(batch, results)
    body = plan["body"]

    # One insertText with the whole body, then style-only requests computed
    # from known offsets (converted to the Docs API's UTF-16 index space,
    # +1 for the mandatory initial newline at index 0).
    requests: List[Dict[str, Any]] = [
        {"insertText": {"location": {"index": 1}, "text": body}}
    ]
    for (s, e, style) in plan["heading_ranges"]:
        requests.append({
            "updateParagraphStyle": {
                "range": {"startIndex": _u16(body[:s]) + 1, "endIndex": _u16(body[:e]) + 1},
                "paragraphStyle": {"namedStyleType": style},
                "fields": "namedStyleType",
            }
        })
    for (s, e, rgb) in plan["uncertainty_ranges"]:
        requests.append({
            "updateTextStyle": {
                "range": {"startIndex": _u16(body[:s]) + 1, "endIndex": _u16(body[:e]) + 1},
                "textStyle": {"backgroundColor": {"color": {"rgbColor": rgb}}},
                "fields": "backgroundColor",
            }
        })

    title = f"{_norm_ws(batch.title) or 'SonarDocs Export'} — SonarDocs"
    document_id = _create_document(token, title)
    _batch_update(token, document_id, requests)

    return {
        "document_id": document_id,
        "url": f"https://docs.google.com/document/d/{document_id}/edit",
        "title": title,
        "pages": plan["pages_exported"],
        "uncertainties_highlighted": len(plan["uncertainty_ranges"]),
    }
