"""app/ai/sdk.py — the google-genai SDK bootstrap and the ONE client shape.

Two facts carried over from the old wire (they are measured operational
facts, not quota machinery):

1. Building a genai.Client on throttled serverless CPU costs ~75s (measured),
   so clients are cached per (key, timeout_ms). This is object reuse — it has
   nothing to do with quota and never changes which key is used.

2. THE ONE-ATTEMPT-ONE-HIT LAW: the SDK ships its own invisible retry
   (default up to ~5 attempts). It is disabled here (`attempts: 1`, the
   documented HttpRetryOptions shape — `max_retries` was measured to be
   REJECTED by the http_options validation), so OUR retry policy
   (app/ai/retry.py) is the only retry authority and every wire hit is
   accounted for. groq-api.md section 5 corroborates the principle: the
   product, not the SDK, owns retry policy.
"""
from __future__ import annotations

from typing import Any, Dict, Tuple

from app.ai.errors import AIError

_genai_sdk: Any = None
_genai_types: Any = None
_SDK_READY = False
_CLIENT_CACHE: Dict[Tuple[str, int], Any] = {}


def ensure_sdk() -> Tuple[Any, Any]:
    """Return (genai, types); import lazily so a missing wheel surfaces as
    ONE honest AIError instead of an import-time crash."""
    global _genai_sdk, _genai_types, _SDK_READY
    if _SDK_READY and _genai_sdk is not None and _genai_types is not None:
        return _genai_sdk, _genai_types
    try:
        from google import genai as _g
        from google.genai import types as _t
    except Exception as exc:  # noqa: BLE001 — surfaced as an honest error
        raise AIError(
            f"the google-genai SDK is unavailable on this deployment: "
            f"{type(exc).__name__}: {exc}",
            provider="gemini",
        ) from exc
    _genai_sdk, _genai_types, _SDK_READY = _g, _t, True
    return _genai_sdk, _genai_types


def build_client(api_key: str, timeout_ms: int = 180000):
    """genai.Client per (key, timeout) — SDK-internal retries disabled
    (attempts: 1), so one logical call is exactly one wire hit and the
    app/ai retry policy is the single visible authority."""
    ck = (api_key, timeout_ms)
    c = _CLIENT_CACHE.get(ck)
    if c is None:
        genai, _ = ensure_sdk()
        try:
            c = genai.Client(
                api_key=api_key,
                http_options={
                    "timeout": timeout_ms,
                    "retry_options": {"attempts": 1},
                },
            )
        except Exception:  # noqa: BLE001 — an older SDK without retry_options
            c = genai.Client(api_key=api_key, http_options={"timeout": timeout_ms})
        _CLIENT_CACHE[ck] = c
    return c
