"""app/ai/gemini.py — the Gemini transport (one call, exact error mapping).

Built on the live-probed shapes in docs/research/gemini-api.md section 4.3:
  no key        -> HTTP 403 error.status PERMISSION_DENIED, reason ACCESS_DENIED
  invalid key   -> HTTP 400 error.status INVALID_ARGUMENT, message
                   "API key not valid. Please pass a valid API key.",
                   reason API_KEY_INVALID
  429           -> error.status RESOURCE_EXHAUSTED, TWO documented classes
                   (rate_limit_exceeded/too_many_requests = per-minute;
                   quota_exceeded = daily — fail fast, never auto-retry)

Request facts honored (gemini-api.md section 5):
  - maxOutputTokens INCLUDES thought tokens (a low cap truncates answers
    "while still billing for any thinking tokens generated").
  - thinkingConfig.thinkingLevel enum MINIMAL/LOW/MEDIUM/HIGH/XHIGH; the
    2.5-generation models speak thinking_budget, not thinking_level.
  - temperature/topP/topK are silently ignored on Gemini 3.6+ — this client
    simply does not send them unless explicitly requested.
  - responseMimeType application/json + responseSchema for structured output.
  - models.list 200 proves nothing about inference eligibility (docs
    section 2 warning) — so there is no models.list "validation" anywhere.

NO model hopping, NO key fallback, NO cooldowns. One call; errors surface
as AIError with the provider's own words attached.
"""
from __future__ import annotations

import re
from typing import Any, Optional

from app.ai.errors import (
    AIError,
    KIND_AUTH,
    KIND_BAD_REQUEST,
    KIND_NETWORK,
    KIND_NOT_FOUND,
    KIND_PERMISSION,
    KIND_RATE_DAILY,
    KIND_RATE_VELOCITY,
    KIND_SERVER,
    KIND_TIMEOUT,
    KIND_UNKNOWN,
    classify_429,
    parse_retry_delay,
)

_STATUS_STRINGS = {
    "INVALID_ARGUMENT": KIND_BAD_REQUEST,
    "API_KEY_INVALID": KIND_AUTH,
    "UNAUTHENTICATED": KIND_AUTH,
    "PERMISSION_DENIED": KIND_PERMISSION,
    "NOT_FOUND": KIND_NOT_FOUND,
    "FAILED_PRECONDITION": KIND_BAD_REQUEST,
    "RESOURCE_EXHAUSTED": None,  # classified further (velocity vs daily)
    "INTERNAL": KIND_SERVER,
    "UNAVAILABLE": KIND_SERVER,
    "DEADLINE_EXCEEDED": KIND_TIMEOUT,
}

_HTTP_KIND = {
    400: KIND_BAD_REQUEST,
    401: KIND_AUTH,
    403: KIND_PERMISSION,
    404: KIND_NOT_FOUND,
    429: None,  # classified further
}

_HTTP_CODE_RE = re.compile(r"\b(4\d\d|5\d\d)\b")
_STATUS_NAME_RE = re.compile(r"\b([A-Z_]{6,})\b")
_TIMEOUT_NAME_RE = re.compile(r"timeout|timed?\s?out|deadline", re.IGNORECASE)
_NETWORK_NAME_RE = re.compile(r"connection|network|getaddrinfo|ssl|refused|reset", re.IGNORECASE)


def map_gemini_exception(exc: BaseException, model: str = "") -> AIError:
    """One foreign SDK exception -> AIError, using the documented anchors
    (status strings + HTTP codes + the API-key message). Never rewords the
    provider's message; never invents a kind that no doc supports."""
    raw = " ".join(str(exc).split())[:600]
    common = {"provider": "gemini", "model": model}

    # 1) documented status string anchor (live-probed error.status values)
    m = _STATUS_NAME_RE.search(raw)
    status_name = m.group(1) if m else ""
    # 2) HTTP code anchor (SDK errors carry codes in their text)
    hm = _HTTP_CODE_RE.search(raw)
    http_status = int(hm.group(1)) if hm else None

    if status_name == "RESOURCE_EXHAUSTED" or http_status == 429 or "429" in raw[:8]:
        kind = classify_429(raw)
        return AIError(
            raw,
            kind=kind,
            http_status=http_status or 429,
            status="RESOURCE_EXHAUSTED",
            retry_after_s=parse_retry_delay(exc),
            **common,
        )

    kind = _STATUS_STRINGS.get(status_name)
    if kind is None and http_status is not None:
        kind = _HTTP_KIND.get(http_status)
    if kind is None:
        low = raw.lower()
        if "api key not valid" in low or "api_key_invalid" in low:
            kind = KIND_AUTH
        elif _TIMEOUT_NAME_RE.search(raw) or _TIMEOUT_NAME_RE.search(exc.__class__.__name__):
            kind = KIND_TIMEOUT
        elif _NETWORK_NAME_RE.search(raw) or _NETWORK_NAME_RE.search(exc.__class__.__name__):
            kind = KIND_NETWORK
        elif http_status and http_status >= 500:
            kind = KIND_SERVER
        else:
            kind = KIND_UNKNOWN
    return AIError(raw, kind=kind, http_status=http_status, status=status_name, **common)


def generate_content(client: Any, *, model: str, contents: Any, config: Any) -> Any:
    """ONE non-streaming call. No retries here — app/ai/retry.py decides,
    and only for the documented transient classes."""
    try:
        return client.models.generate_content(model=model, contents=contents, config=config)
    except Exception as exc:  # noqa: BLE001 — mapped, never swallowed
        raise map_gemini_exception(exc, model=model) from exc


def generate_content_stream(client: Any, *, model: str, contents: Any, config: Any) -> Any:
    """ONE streaming call. The returned generator maps transport errors on
    iteration into AIError as well."""
    try:
        stream = client.models.generate_content_stream(model=model, contents=contents, config=config)
    except Exception as exc:  # noqa: BLE001
        raise map_gemini_exception(exc, model=model) from exc

    def _gen():
        try:
            for chunk in stream:
                yield chunk
        except Exception as exc:  # noqa: BLE001 — mid-stream failures surface mapped
            raise map_gemini_exception(exc, model=model) from exc

    return _gen()
