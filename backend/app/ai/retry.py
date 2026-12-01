"""app/ai/retry.py — THE ONE BOUNDED RETRY (research law, not vibes).

What the official docs allow (both fact sheets in docs/research/):

Groq (groq-api.md section 5, official SDK code):
> "Certain errors will be automatically retried 2 times by default, with a
>  short exponential backoff." ... "If the API asks us to wait a certain
>  amount of time (and it's a reasonable amount), just do what it says."
  (honor retry-after when 0 < seconds <= 60; exponential backoff
  INITIAL_RETRY_DELAY * 2^n with a cap and jitter otherwise)

Gemini (gemini-api.md section 7 rule 4 + AIP-194):
  exponential backoff ~1s -> 2s -> 4s -> 8s with jitter; retry only
  429/408/5xx; NEVER auto-retry 400/402/403, INVALID_ARGUMENT, NOT_FOUND,
  PERMISSION_DENIED, UNAUTHENTICATED; daily-class RESOURCE_EXHAUSTED
  "may not be expected to work for several hours" -> fail fast.

THIS LAYER'S POLICY (strictly inside those bounds):
  - ONE attempt by default.
  - At most ONE extra attempt, and only when the error is retryable_now()
    (velocity 429 / 5xx / timeout / network) AND the documented wait is
    small (<= cap). Daily-class 429, auth, bad request, not-found: NEVER
    retried — the caller gets the honest AIError immediately.
  - The wait IS the provider's documented retry-after when present,
    otherwise a 1s -> 2s capped backoff with jitter. No +12s inventions.
  - Obey the provider's explicit x-should-retry: false (Groq SDK law)
    via retryable errors not carrying a forced flag — groq.py never
    raises retryable AIErrors for responses with x-should-retry=false.
"""
from __future__ import annotations

import random
import time
from typing import Callable, Optional

from app.ai.errors import AIError

VELOCITY_RETRY_CAP_S = 15.0
_BACKOFF_BASE_S = 1.0
_BACKOFF_CAP_S = 8.0


def _wait_for(exc: AIError, attempt_index: int) -> float:
    asked = exc.retry_after_s
    if asked and 0 < asked <= 60.0:
        # "just do what it says" — honored when reasonable (<=60s).
        return min(asked, VELOCITY_RETRY_CAP_S)
    base = min(_BACKOFF_BASE_S * (2 ** attempt_index), _BACKOFF_CAP_S)
    # jitter: +/- 25% (the official SDK's own jitter shape)
    return base * (1 - 0.25 * random.random())


def call_with_single_retry(
    fn: Callable[[], object],
    *,
    emit: Optional[Callable[[float, int], None]] = None,
    sleep: Callable[[float], None] = time.sleep,
) -> object:
    """Run fn() once; on a small transient failure run it exactly once more
    after the documented wait. `emit(wait_s, attempt)` lets callers announce
    the pause on their streams (the visible-retry mandate survives as an
    announcement, not as machinery)."""
    try:
        return fn()
    except AIError as exc:
        if not exc.retryable_now():
            raise
        wait = _wait_for(exc, attempt_index=1)
        if wait > VELOCITY_RETRY_CAP_S:
            # A window longer than the cap is the caller's decision, not a
            # silent serverless nap — hand the honest error up.
            raise
        if emit is not None:
            try:
                emit(wait, 2)
            except Exception:  # noqa: BLE001 — announcement must never break the wire
                pass
        sleep(wait)
        return fn()
