"""THE VISIBLE RETRY — one dispatch contract for every Gemini call in the
product.

USER MANDATE (2026-11-15): "add a very curated and notified and better UI
for re trying when there is an odd status code returned but notify in the
msg and outside the website and every and each time the system received a
code send a msg and retry."

What changed from the 2026-11-14 no-retry mandate: the system DOES retry
now — but never silently. Every odd status code (and every transport death)
is ANNOUNCED to the live event stream BEFORE the next attempt fires, so the
client renders the curated retry card in the chat AND fires the
outside-the-website notification (native notification + title pulse). The
teacher always knows: what code hit, which attempt is running, and that the
ride is self-healing.

Codes where a retry cannot help (auth, validation, payload size, a missing
session) surface honestly on the FIRST hit — no theater, no burned time.
"""

from __future__ import annotations

import re
import time
from typing import Any, Callable, List, Optional

# Codes a second attempt can actually heal. Everything else (400/401/403/
# 404/413/422) is a hard truth: fail fast on the first hit.
RETRYABLE_STATUS_CODES = {408, 409, 425, 429, 500, 502, 503, 504}

# The curated UI promises a bounded ride: one first try + two visible
# retries, announced each time.
DISPATCH_MAX_ATTEMPTS = 3
_DISPATCH_BACKOFF_S = (1.0, 2.5)  # pause before attempt 2, before attempt 3

# A code hiding in a message like "429 Resource exhausted" or
# "503 UNAVAILABLE. {'error': ...}" — bounded to the front of the message
# so token counts and latencies never masquerade as status codes.
_CODE_RE = re.compile(r"\b([1-5]\d{2})\b")


def upstream_status_code(exc: BaseException) -> Optional[int]:
    """Pull the HTTP-ish status out of an SDK/transport exception: the
    exception's own `.code` (google-genai errors carry it), then a bounded
    message scan as the fallback."""
    code = getattr(exc, "code", None)
    if isinstance(code, bool):
        return None
    if isinstance(code, int) and 100 <= code <= 599:
        return code
    match = _CODE_RE.search(" ".join(str(exc).split())[:400])
    return int(match.group(1)) if match else None


def is_retryable_status(code: Optional[int]) -> bool:
    """None = a transport death (timeout, connection reset) — always worth
    one more visible attempt."""
    return code is None or code in RETRYABLE_STATUS_CODES


def emit_retry_event(
    emit: Callable[[Any], None],
    label: str,
    code: Optional[int],
    next_attempt: int,
    max_attempts: int,
) -> None:
    """ANNOUNCE one retry on the live stream — the msg half of the mandate.
    `emit` is the sink's progress callback (compose agent stream, batch
    worker); the event rides the existing NDJSON wire:
    {"type":"status","phase":"retry",...} — the client renders the curated
    card and fires the outside-the-website notification from it."""
    if not callable(emit):
        return
    try:
        emit({
            "type": "status",
            "phase": "retry",
            "attempt": next_attempt,
            "max_attempts": max_attempts,
            "status_code": code,
            "label": label,
            "message": (
                f"{label} returned {code if code else 'a network error'} — "
                f"retrying (attempt {next_attempt} of {max_attempts})…"
            ),
        })
    except Exception:  # noqa: BLE001 — announcing must never kill a turn
        pass


def run_with_visible_retry(
    fn: Callable[[], Any],
    announce: Optional[Callable[[Optional[int], int, int], None]] = None,
    label: str = "Gemini",
    attempts: int = DISPATCH_MAX_ATTEMPTS,
    pause: Callable[[float], None] = time.sleep,
) -> Any:
    """Run `fn()` once per attempt. Every odd status code (or a transport
    death) calls `announce(code, next_attempt, max_attempts)` BEFORE the
    next attempt fires — never a silent retry. Hard truths (400/401/403/
    404/413/422) raise on the first hit. Cancel-class exceptions are
    BaseException subclasses and punch through untouched."""
    last_exc: Optional[BaseException] = None
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001 — every code is surfaced, not swallowed
            last_exc = exc
            code = upstream_status_code(exc)
            if not is_retryable_status(code):
                raise
            if attempt >= attempts:
                raise
            if announce is not None:
                try:
                    announce(code, attempt + 1, attempts)
                except Exception:  # noqa: BLE001
                    pass
            pause(_DISPATCH_BACKOFF_S[min(attempt - 1, len(_DISPATCH_BACKOFF_S) - 1)])
    raise last_exc  # pragma: no cover — the loop always returns or raises
