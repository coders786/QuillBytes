"""app/ai/errors.py — ONE error type for every provider failure.

Built from docs/research/gemini-api.md section 4 (error anatomy, live-probed
shapes: 400 INVALID_ARGUMENT + reason API_KEY_INVALID, 403 PERMISSION_DENIED,
429 RESOURCE_EXHAUSTED with TWO documented classes) and
docs/research/groq-api.md section 1 (the official status->error table:
400 BadRequest / 401 Authentication / 403 PermissionDenied / 404 NotFound /
422 UnprocessableEntity / 429 RateLimit / >=500 Internal / network
APIConnection).

The KIND is the single fact the rest of the app is allowed to reason about.
The provider's raw message rides along VERBATIM (cleaned of newlines) so the
UI can show the truth instead of a curated paraphrase that guesses wrong.
"""
from __future__ import annotations

import re
from typing import Any, Optional

# --- the taxonomy (docs/research/gemini-api.md section 7 rule 7 anchors) ---
KIND_NO_KEY = "no_key"  # no key configured for this lane
KIND_AUTH = "auth"  # 401 / "API key not valid" — fix credentials, never retry
KIND_PERMISSION = "permission"  # 403 — key/project lacks access (incl. the
#   fresh-account "free tier verification required" gate — docs section 7 rule 6)
KIND_BAD_REQUEST = "bad_request"  # 400 — our request shape is wrong
KIND_NOT_FOUND = "not_found"  # 404 — bad model id or missing resource
KIND_RATE_VELOCITY = "rate_velocity"  # 429 per-minute/second window
#   ("rate_limit_exceeded" / "too_many_requests": "Wait and retry with
#   exponential backoff")
KIND_RATE_DAILY = "rate_daily"  # 429 daily class ("quota_exceeded": "Wait
#   until the quota resets or request a quota increase"; AIP-194: retries
#   "may not be expected to work for several hours")
KIND_SERVER = "server"  # >=500 upstream
KIND_TIMEOUT = "timeout"
KIND_NETWORK = "network"
KIND_PARSE = "parse"  # provider answered; output unusable
KIND_UNKNOWN = "unknown"

_PROVIDER_GEMINI = "gemini"
_PROVIDER_GROQ = "groq"

_STATUS_RE = re.compile(r"\b(4\d\d|5\d\d)\b")
_RETRY_DELAY_S_RE = re.compile(r"retryDelay\"?\s*[:=]\s*\"?(\d+(?:\.\d+)?)s", re.IGNORECASE)
_RETRY_DELAY_M_RE = re.compile(r"retryDelay\"?\s*[:=]\s*\"?(\d+(?:\.\d+)?)m\b", re.IGNORECASE)
_RETRY_HINT_S_RE = re.compile(r"retry[^.\n]{0,40}?in\s+(\d+(?:\.\d+)?)\s*s\b", re.IGNORECASE)
_RETRY_HINT_M_RE = re.compile(r"retry[^.\n]{0,40}?in\s+(\d+(?:\.\d+)?)\s*m\b", re.IGNORECASE)

# The documented daily-class markers inside a 429 body (gemini-api.md
# section 4.2: rate_limit_exceeded/too_many_requests vs quota_exceeded;
# the limit-0 shape the old wire measured live: "limit\": 0").
_DAILY_MARKERS = (
    "quota_exceeded",
    "per day",
    "per-day",
    "requests per day",
    "rpd",
    "limit\": 0",
    "limit:0",
    "limit\":0",
    "daily",
)


class AIError(Exception):
    """One provider failure, classified. `message` carries the provider's
    own words (first 600 chars, newlines flattened) — the UI may show it,
    and every kind maps to one honest HTTP status via http_status()."""

    def __init__(
        self,
        message: str,
        *,
        provider: str = _PROVIDER_GEMINI,
        kind: str = KIND_UNKNOWN,
        http_status: Optional[int] = None,
        status: str = "",
        reason: str = "",
        model: str = "",
        retry_after_s: Optional[float] = None,
    ) -> None:
        cleaned = " ".join(str(message or "").split())[:600]
        super().__init__(cleaned)
        self.provider = provider
        self.kind = kind
        self.http_status = http_status
        self.status = status or ""
        self.reason = reason or ""
        self.model = model or ""
        self.retry_after_s = retry_after_s

    def http_status(self) -> int:
        """The honest wire status for OUR caller (the API routes map AIError
        -> HTTPException with this). Research route contract preserved:
        auth/no-key -> 400 with the Settings hint, rate limits -> 429 with
        retry_after_s, parse -> 502, timeout -> 504, network -> 503."""
        if self.http_status:
            return self.http_status
        return {
            KIND_NO_KEY: 400,
            KIND_AUTH: 400,
            KIND_PERMISSION: 403,
            KIND_BAD_REQUEST: 400,
            KIND_NOT_FOUND: 400,
            KIND_RATE_VELOCITY: 429,
            KIND_RATE_DAILY: 429,
            KIND_SERVER: 502,
            KIND_TIMEOUT: 504,
            KIND_NETWORK: 503,
            KIND_PARSE: 502,
            KIND_UNKNOWN: 500,
        }.get(self.kind, 500)

    def retryable_now(self) -> bool:
        """True only for the documented transient classes (research law:
        retry 429 velocity / 408 / 5xx / network; NEVER auth, 400, 404,
        and never the daily 429 class)."""
        return self.kind in (KIND_RATE_VELOCITY, KIND_SERVER, KIND_TIMEOUT, KIND_NETWORK)


def upstream_status_code(exc: Optional[BaseException]) -> Optional[int]:
    """Best-effort upstream HTTP status from any exception (AIError carries
    it; foreign exceptions get the first 4xx/5xx in their text or their
    __cause__ chain). Kept because several feature modules classify errors
    they did not raise."""
    seen: set[int] = set()
    cur: Optional[BaseException] = exc
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        status = getattr(cur, "http_status", None)
        if isinstance(status, int) and 400 <= status < 600:
            return status
        code = getattr(cur, "code", None)
        if isinstance(code, int) and 400 <= code < 600:
            return code
        m = _STATUS_RE.search(" ".join(str(cur).split())[:400])
        if m:
            return int(m.group(1))
        cur = cur.__cause__ or cur.__context__
    return None


def is_retryable_status(code: Optional[int]) -> bool:
    """The documented retryable set (groq-api.md section 1 SDK logic:
    408/409/429/>=500 + connection errors; gemini-api.md section 7 rule 4:
    429/408/5xx only)."""
    return code is not None and (code == 429 or code in (408, 409) or code >= 500)


def parse_retry_delay(exc: Optional[BaseException]) -> Optional[float]:
    """The wait the provider itself asked for, in seconds.

    - AIError.retry_after_s (set by groq.py from the documented
      retry-after / retry-after-ms headers — groq-api.md section 2).
    - Gemini body text forms (measured live by the old wire and consistent
      with the documented retryDelay "Ns" format): retryDelay: "34s",
      retryDelay: "34m", human text "retry in 34m" / "in 9.801s".
    Minute forms convert to seconds. None = no documented wait.
    """
    if exc is None:
        return None
    direct = getattr(exc, "retry_after_s", None)
    if isinstance(direct, (int, float)) and direct > 0:
        return float(direct)
    raw = " ".join(str(exc).split())[:800]
    for pattern, factor in (
        (_RETRY_DELAY_S_RE, 1.0),
        (_RETRY_DELAY_M_RE, 60.0),
        (_RETRY_HINT_S_RE, 1.0),
        (_RETRY_HINT_M_RE, 60.0),
    ):
        m = pattern.search(raw)
        if m:
            try:
                val = float(m.group(1)) * factor
                if val > 0:
                    return val
            except ValueError:
                continue
    cur = exc.__cause__ or exc.__context__
    if cur is not None and cur is not exc:
        return parse_retry_delay(cur)
    return None


def classify_429(message: str) -> str:
    """The two documented 429 classes (gemini-api.md section 4.2):
    quota_exceeded / daily markers -> KIND_RATE_DAILY (fail fast), else
    KIND_RATE_VELOCITY (one bounded retry allowed)."""
    low = (message or "").lower()
    if any(marker in low for marker in _DAILY_MARKERS):
        return KIND_RATE_DAILY
    return KIND_RATE_VELOCITY


def classify_error(exc: Optional[BaseException]) -> dict:
    """One summary dict for UI/health surfaces: kind + retry_after_s."""
    if exc is None:
        return {"kind": KIND_UNKNOWN, "retry_after_s": None}
    if isinstance(exc, AIError):
        ra = exc.retry_after_s if exc.retry_after_s and exc.retry_after_s > 0 else parse_retry_delay(exc)
        return {"kind": exc.kind, "retry_after_s": ra, "provider": exc.provider, "message": str(exc)}
    status = upstream_status_code(exc)
    if status == 429:
        return {"kind": classify_429(str(exc)), "retry_after_s": parse_retry_delay(exc)}
    if status in (401,):
        return {"kind": KIND_AUTH, "retry_after_s": None}
    if status == 403:
        return {"kind": KIND_PERMISSION, "retry_after_s": None}
    if status == 404:
        return {"kind": KIND_NOT_FOUND, "retry_after_s": None}
    if status is not None and status >= 500:
        return {"kind": KIND_SERVER, "retry_after_s": parse_retry_delay(exc)}
    name = exc.__class__.__name__.lower()
    text = str(exc).lower()
    if "timeout" in name or "deadline" in name or "timed out" in text:
        return {"kind": KIND_TIMEOUT, "retry_after_s": None}
    if "connection" in name or "network" in name or "getaddrinfo" in text:
        return {"kind": KIND_NETWORK, "retry_after_s": None}
    return {"kind": KIND_UNKNOWN, "retry_after_s": None}


def error_from_response(
    provider: str,
    status_code: int,
    body_text: str,
    headers: Any = None,
    model: str = "",
) -> AIError:
    """Map a non-2xx provider response to AIError using ONLY the documented
    table (groq-api.md section 1; gemini-api.md section 4) plus the parsed
    retry-after headers the official SDKs honor (groq-api.md section 2)."""
    message = (body_text or "").strip() or f"HTTP {status_code}"
    retry_after = _retry_after_from_headers(headers)
    common = {"provider": provider, "http_status": status_code, "model": model}

    if status_code == 401:
        return AIError(message, kind=KIND_AUTH, **common)
    if status_code == 403:
        return AIError(message, kind=KIND_PERMISSION, **common)
    if status_code == 404:
        return AIError(message, kind=KIND_NOT_FOUND, **common)
    if status_code == 422:
        return AIError(message, kind=KIND_BAD_REQUEST, **common)
    if status_code == 429:
        kind = classify_429(message)
        return AIError(message, kind=kind, retry_after_s=retry_after, **common)
    if status_code == 408 or status_code == 409:
        return AIError(message, kind=KIND_BAD_REQUEST, retry_after_s=retry_after, **common)
    if status_code >= 500:
        return AIError(message, kind=KIND_SERVER, retry_after_s=retry_after, **common)
    return AIError(message, kind=KIND_BAD_REQUEST, retry_after_s=retry_after, **common)


def _retry_after_from_headers(headers: Any) -> Optional[float]:
    """retry-after-ms first (more precise), then retry-after seconds
    (float-tolerant), then HTTP-date — exactly the parse order the official
    groq SDK uses (groq-api.md section 2 quotes). Unknown header names are
    NOT guessed (registered MISSING in the fact sheet)."""
    if headers is None:
        return None
    try:
        ms = headers.get("retry-after-ms")
        if ms:
            val = float(ms) / 1000.0
            if val > 0:
                return val
    except (TypeError, ValueError):
        pass
    try:
        ra = headers.get("retry-after")
        if ra:
            try:
                val = float(ra)
            except ValueError:
                from email.utils import parsedate_to_datetime

                try:
                    dt = parsedate_to_datetime(str(ra))
                    import time as _t

                    val = max(0.0, dt.timestamp() - _t.time())
                except Exception:  # noqa: BLE001
                    return None
            if 0 < val <= 3600:
                return val
    except (TypeError, ValueError, AttributeError):
        pass
    return None
