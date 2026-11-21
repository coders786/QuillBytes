"""THE VISIBLE RETRY — one dispatch contract for every Gemini call in the
product.

USER MANDATE (2026-11-15): "add a very curated and notified and better UI
for re trying when there is an odd status code returned but notify in the
msg and outside the website and every and each time the system received a
code send a msg and retry."

USER MANDATE (#58, 2026-11-19): "kill the bug which is interfering with
every single request and giving back 503 error or resource exhausted
error." The live probe caught the production pool 503ing on ONE model
(gemini-3.5-flash — the author engine's default) while every other engine
answered fine: per-model capacity errors are the outage class, so two
weapons ride every retry now —

1. QUOTA-AWARE BACKOFF: a 429 (RESOURCE_EXHAUSTED) is a velocity window,
   not a blip — the old 1s/2.5s pause burned all three attempts inside the
   SAME quota window. Google's 429 body carries the window it wants waited
   (`retryDelay: "30s"`); we parse it, wait min(parsed, 25s), and never
   blind-fire into a closed window again.
2. THE ENGINE CHAIN: each retryable attempt may ride the NEXT model (see
   compose_agent._EngineChain / gemini_provider's extraction chain) — a
   model that is down at capacity hands the turn to a healthy one, and the
   hop is ANNOUNCED on the stream ("Gemini 3.5-flash ne 503 diya — engine
   3.7-flash par ja rahe hain").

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

import json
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

# THE QUOTA WINDOW (#58): a 429's window is real time, not a blip. Wait
# what Google asked for (bounded) or an honest exponential; both stay far
# under the compose turn's watchdog so the ride still heals inside one turn.
_QUOTA_BACKOFF_S = (5.0, 12.0)
_QUOTA_MAX_WAIT_S = 25.0

# A code hiding in a message like "429 Resource exhausted" or
# "503 UNAVAILABLE. {'error': ...}" — bounded to the front of the message
# so token counts and latencies never masquerade as status codes.
_CODE_RE = re.compile(r"\b([1-5]\d{2})\b")

# Google 429 bodies carry the window to wait — "retryDelay": "23s" (and
# rarely "1.5s"). Bounded so a monster body can't stall the scan.
_RETRY_DELAY_RE = re.compile(r"retryDelay\"?\s*[:=]\s*\"?(\d+(?:\.\d+)?)s")


def parse_retry_delay(exc: Optional[BaseException]) -> Optional[float]:
    """Pull Google's requested wait out of a 429 body (`retryDelay: "Ns"`),
    when the SDK surfaced it. Returns seconds, or None when absent."""
    if exc is None:
        return None
    try:
        raw = " ".join(str(exc).split())[:4000]
        m = _RETRY_DELAY_RE.search(raw)
        if not m:
            # sometimes the body arrives as a dict repr the regex catches
            # through the escaped form — try json as a second chance
            start = raw.find("{'error'")
            if start >= 0:
                try:
                    body = json.loads(raw[start:].replace("'", '"'))
                    for d in (body.get("error") or {}).get("details") or []:
                        rd = (d or {}).get("retryDelay")
                        if isinstance(rd, str) and rd.endswith("s"):
                            return float(rd[:-1])
                except Exception:  # noqa: BLE001 — best-effort only
                    pass
            return None
        return float(m.group(1))
    except Exception:  # noqa: BLE001 — a parsing hiccup must never mask the real error
        return None


def dispatch_backoff_s(code: Optional[int], attempt: int, exc: Optional[BaseException] = None) -> float:
    """Seconds to pause before the next attempt. A 429 waits its real
    window (Google's retryDelay, bounded — never the token-level instant
    retry that burned the quota harder); every other retryable code keeps
    the snappy blip pause. Deterministic except for a ±15% jitter so
    concurrent teachers never retry in lockstep."""
    import random as _random

    base: float
    if code == 429:
        asked = parse_retry_delay(exc)
        if asked is not None:
            base = min(max(asked, 1.0), _QUOTA_MAX_WAIT_S)
        else:
            base = _QUOTA_BACKOFF_S[min(attempt - 1, len(_QUOTA_BACKOFF_S) - 1)]
    else:
        base = _DISPATCH_BACKOFF_S[min(attempt - 1, len(_DISPATCH_BACKOFF_S) - 1)]
    jitter = base * 0.15
    out = max(0.2, base + _random.uniform(-jitter, jitter))
    if code == 429:
        out = min(out, _QUOTA_MAX_WAIT_S + 1.0)  # the jitter never inflates a quota wait
    return out


def is_quota_error(code: Optional[int]) -> bool:
    """True for 429-class (RESOURCE_EXHAUSTED) — the curated UI words it as
    a quota limit, not a network hiccup."""
    return code == 429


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
            # THE QUOTA-AWARE PAUSE (#58): a 429 waits its real window (the
            # parsed retryDelay, bounded), never the instant blip pause that
            # re-fired into the closed window and burned the ride.
            pause(dispatch_backoff_s(code, attempt, exc))
    raise last_exc  # pragma: no cover — the loop always returns or raises
