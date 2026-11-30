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
from typing import Any, Callable, Dict, List, Optional

# Codes a second attempt can actually heal. Everything else (400/401/403/
# 404/413/422) is a hard truth: fail fast on the first hit.
RETRYABLE_STATUS_CODES = {408, 409, 425, 429, 500, 502, 503, 504}

# The curated UI promises a bounded ride: one first try + two visible
# retries, announced each time.
DISPATCH_MAX_ATTEMPTS = 3
# THE +12s LAW (2026-12 mandate: "slow the retry by 12 seconds more"): the
# blip pauses were (1.0, 2.5) — machine-gun tempo. Now (13.0, 14.5): every
# non-429 retry waits twelve full seconds more before re-firing.
_DISPATCH_BACKOFF_S = (13.0, 14.5)  # pause before attempt 2, before attempt 3

# THE QUOTA WINDOW (#58): a 429's window is real time, not a blip. Wait
# what Google asked for (bounded) or an honest exponential; both stay far
# under the compose turn's watchdog so the ride still heals inside one turn.
#
# THE +12s SLOWDOWN LAW (2026-12, the teacher's mandate: "slow the retry
# by 12 seconds more"): every pause this module computes now carries TWELVE
# extra seconds of slack — the blip pauses, the no-retryDelay quota
# fallbacks, AND Google's own parsed windows (a named 34s window is waited
# 46s: Google's body is a floor, never a target, and re-firing a window
# half-open is the exact "constantly showing rate limiting" the teacher
# kept reading). The fast-fail CLASS boundary below is untouched — waiting
# longer is safe, re-firing early is not.
#
# THE 34s WINDOW LAW (the 2026-12 research round, "still not slowed and not
# solved"): the old 25s cap re-fired a ride whose parsed retryDelay was 34s
# — 9 seconds INTO the still-closed window — so every such ride bought one
# more guaranteed 429 and the teacher read the limit as CONSTANT. Free-tier
# per-minute bodies commonly answer "retryDelay: 26s..34s", so the honor
# cap rises to 45s: any window the wire names up to 45s is waited FULLY
# (never re-fired half-open), and anything longer still fast-fails into
# the long-window class (is_long_quota_window) instead of burning rides.
_QUOTA_BACKOFF_S = (17.0, 24.0)
_QUOTA_MAX_WAIT_S = 45.0
_QUOTA_WAIT_SLACK_S = 12.0  # THE +12s LAW — every real wait ends 12s calmer
_QUOTA_WAIT_CAP_S = 75.0    # asked window + slack, hard-capped for the turn watchdog

# A code hiding in a message like "429 Resource exhausted" or
# "503 UNAVAILABLE. {'error': ...}" — bounded to the front of the message
# so token counts and latencies never masquerade as status codes.
_CODE_RE = re.compile(r"\b([1-5]\d{2})\b")

# Google 429 bodies carry the window to wait — "retryDelay": "23s" (and
# rarely "1.5s"); per-day and long-window bodies answer in MINUTES instead
# ("retryDelay": "34m" / human text "Please retry in 34m"). Bounded so a
# monster body can't stall the scan.
_RETRY_DELAY_RE = re.compile(r"retryDelay\"?\s*[:=]\s*\"?(\d+(?:\.\d+)?)s")
_RETRY_DELAY_MIN_RE = re.compile(r"retryDelay\"?\s*[:=]\s*\"?(\d+)m\b")
_RETRY_HINT_MIN_RE = re.compile(r"retry[^.\n]{0,40}?in\s+(\d+)\s*m\b", re.IGNORECASE)
# The human-text SECONDS form the real 429 message embeds —
# "Please retry in 9.801146124s." (the research round, 2026-12: the
# RetryInfo JSON is the authoritative shape, but some wires strip the
# details array and leave only the sentence — parse it too).
_RETRY_HINT_S_RE = re.compile(r"retry[^.\n]{0,40}?in\s+(\d+(?:\.\d+)?)\s*s\b", re.IGNORECASE)

# THE LONG-WINDOW CLASS (the research round, 2026-12): a 429 body naming a
# per-DAY quota or a zero limit ("limit\": 0") never heals inside a turn —
# the free-tier model has NO allocation at all. Google's own guidance:
# "Stop on daily quotas", "an immediate retry is not recommended".
_LONG_WINDOW_MARKERS = ("limit\": 0", "limit\":0", "perday", "per day", "per_day")


def parse_retry_delay(exc: Optional[BaseException]) -> Optional[float]:
    """Pull Google's requested wait out of a 429 body — seconds form
    (`retryDelay: "23s"`), MINUTE form (`retryDelay: "34m"`, human text
    "retry in 34m" — the per-day class answers in minutes). Returns SECONDS,
    or None when absent."""
    if exc is None:
        return None
    try:
        raw = " ".join(str(exc).split())[:4000]
        m = _RETRY_DELAY_RE.search(raw)
        if not m:
            mm = _RETRY_DELAY_MIN_RE.search(raw)
            if mm:
                return float(mm.group(1)) * 60.0
            mh = _RETRY_HINT_MIN_RE.search(raw)
            if mh:
                return float(mh.group(1)) * 60.0
            hs = _RETRY_HINT_S_RE.search(raw)
            if hs:
                return float(hs.group(1))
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
                        if isinstance(rd, str) and rd.endswith("m"):
                            return float(rd[:-1]) * 60.0
                except Exception:  # noqa: BLE001 — best-effort only
                    pass
            return None
        return float(m.group(1))
    except Exception:  # noqa: BLE001 — a parsing hiccup must never mask the real error
        return None


def is_long_quota_window(exc: Optional[BaseException]) -> bool:
    """True when this 429's window is LONGER than a ride can heal — a parsed
    retryDelay past the ride's max wait, or a body naming the per-day /
    limit-0 class (the model has NO allocation on this key tier). Such a
    window never opens inside this turn: Google's own law — stop on daily
    quotas, don't burn attempts into a closed window."""
    if exc is None:
        return False
    body = " ".join(str(exc).split())[:4000].lower()
    if any(marker in body for marker in _LONG_WINDOW_MARKERS):
        return True
    asked = parse_retry_delay(exc)
    return asked is not None and asked > _QUOTA_MAX_WAIT_S


def quota_kind(exc: Optional[BaseException]) -> Optional[str]:
    """THE QUOTA CLASSIFIER (the research round, 2026-12 — "even i have
    rotated apis of my own and didn't work all 429 error codes"): Google's
    429 body NAMES the quota it hit in quotaId —
    'GenerateRequestsPerMinutePerProjectPerModel' is a velocity window a
    short rest heals; '…PerDay…' or a zero limit is a DAILY allocation no
    retry heals (Google resets it at midnight Pacific). And the quota is
    enforced PER PROJECT, not per key — every key minted in the same
    project draws the SAME pool, which is why rotating keys inside one
    project never changed the answer. Returns 'day' | 'minute' | None
    (not a 429)."""
    if exc is None:
        return None
    if upstream_status_code(exc) != 429:
        return None
    body = " ".join(str(exc).split())[:4000].lower()
    if any(marker in body for marker in _LONG_WINDOW_MARKERS):
        return "day"
    if "perminute" in body or "per minute" in body or "per_minute" in body:
        return "minute"
    asked = parse_retry_delay(exc)
    if asked is not None and asked > _QUOTA_MAX_WAIT_S:
        return "day"
    return "minute"


def dispatch_backoff_s(code: Optional[int], attempt: int, exc: Optional[BaseException] = None) -> float:
    """Seconds to pause before the next attempt. A 429 waits its real
    window (Google's retryDelay + THE +12s slack — Google's body is a
    floor, never a target) — bounded; every other retryable code keeps the
    slowed blip pause. Deterministic except for a ±15% jitter so
    concurrent teachers never retry in lockstep."""
    import random as _random

    base: float
    if code == 429:
        asked = parse_retry_delay(exc)
        if asked is not None:
            # THE +12s LAW: wait Google's named window FULLY, then twelve
            # more seconds of slack — never re-fire a window half-open.
            base = min(
                max(asked + _QUOTA_WAIT_SLACK_S, 1.0),
                _QUOTA_WAIT_CAP_S,
            )
        else:
            base = _QUOTA_BACKOFF_S[min(attempt - 1, len(_QUOTA_BACKOFF_S) - 1)]
    else:
        base = _DISPATCH_BACKOFF_S[min(attempt - 1, len(_DISPATCH_BACKOFF_S) - 1)]
    jitter = base * 0.15
    out = max(0.2, base + _random.uniform(-jitter, jitter))
    if code == 429:
        out = min(out, _QUOTA_WAIT_CAP_S + 1.0)  # the jitter never inflates a quota wait
    return out


def is_quota_error(code: Optional[int]) -> bool:
    """True for 429-class (RESOURCE_EXHAUSTED) — the curated UI words it as
    a quota limit, not a network hiccup."""
    return code == 429


# THE DEV DEBUG WIRE (2026-12 mandate: "first show me real errors — every
# developer related debugging and raw error catching"): the curated words
# stay for the teacher, but a BOUNDED raw trace of the real exception now
# rides every failure so the dev-only debug panel can show what the wire
# actually said. Raw bodies are trimmed to 1200 chars; keys never ride.
_RAW_BODY_MAX_CHARS = 1200


def error_wire_trace(exc: Optional[BaseException]) -> Dict[str, Any]:
    """The raw-error envelope for the dev debug panel: class name, HTTP-ish
    code, quota class, Google's asked wait, and the bounded raw body.
    Best-effort — a tracing hiccup must never mask the real error."""
    if exc is None:
        return {}
    out: Dict[str, Any] = {}
    try:
        out["class"] = exc.__class__.__name__
        code = upstream_status_code(exc)
        if code is not None:
            out["code"] = code
        try:
            kind = quota_kind(exc)
            if kind:
                out["quota_kind"] = kind
        except Exception:  # noqa: BLE001
            pass
        try:
            asked = parse_retry_delay(exc)
            if asked is not None:
                out["retry_delay_s"] = asked
        except Exception:  # noqa: BLE001
            pass
        out["body"] = " ".join(str(exc).split())[:_RAW_BODY_MAX_CHARS]
    except Exception:  # noqa: BLE001 — tracing never breaks the wire
        pass
    return out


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
        # THE CALM CARD (the 2026-12 round, "still not slowed"): a 429 card
        # must never read like an instant re-fire — the ride is resting
        # through Google's window first, and the words say so.
        if code == 429:
            message = (
                f"{label} hit the quota limit (429) — resting through the "
                f"window before the next attempt ({next_attempt} of {max_attempts})…"
            )
        else:
            message = (
                f"{label} returned {code if code else 'a network error'} — "
                f"retrying (attempt {next_attempt} of {max_attempts})…"
            )
        emit({
            "type": "status",
            "phase": "retry",
            "attempt": next_attempt,
            "max_attempts": max_attempts,
            "status_code": code,
            "label": label,
            "message": message,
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
    BaseException subclasses and punch through untouched.

    THE LONG-WINDOW FAST-FAIL (the research round, 2026-12 — "the retries
    are doing very fast" + Google's own law "stop on daily quotas"): a 429
    whose window exceeds the ride's max wait (25s) can NEVER heal inside
    this ride — the old ride paused ~25s and re-fired into the same closed
    window twice more, which the teacher read as fast, futile retry cards.
    Now the ride ends after the FIRST attempt (no retry announcements, no
    theater); short per-minute windows keep the full announced ride."""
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
            if code == 429 and is_long_quota_window(exc):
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
