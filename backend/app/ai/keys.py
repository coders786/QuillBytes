"""app/ai/keys.py — THE ONE-KEY LAW (docs/research/gemini-api.md section 7
rule 1; docs/research/groq-api.md section 6).

Quotes that killed the pool:
> "Rate limits are applied per project, not per API key."
> "Creating a new API key in the same project won't resolve the error."
  (gemini-api.md section 2)
Groq's limits are organizational: "limits ... of your organization"
  (groq-api.md section 3/6).

So: ONE key per request. The teacher's own BYOK key first (X-Gemini-Key /
X-Groq-Key headers — bills THEIR quota), else the single platform env key,
else an honest no_key error. No pool, no rotation, no cooldown ledger, no
silent fall-back to a second identity.

The BYOK plumbing (ContextVars set by the API routes) keeps the exact same
names the routes already import, so the BYOK law itself is unchanged.
"""
from __future__ import annotations

import contextvars
import re
from typing import List, Optional

from app.ai.errors import AIError, KIND_NO_KEY
from app.config import settings

# Gemini lane BYOK (X-Gemini-Key) — same ContextVar name the API routes set.
BYOK_KEY_VAR: "contextvars.ContextVar[str]" = contextvars.ContextVar("sd_byok_key", default="")
# Groq lane BYOK (X-Groq-Key) — the research lane.
GROQ_BYOK_KEY_VAR: "contextvars.ContextVar[str]" = contextvars.ContextVar("groq_byok_key", default="")

# THE TWO KEY SHAPES (measured live by the old wire, 2026-11-27): `AIza...`
# is Google's classic key prefix; AI Studio's long-lived keys ship as `AQ.`
# and are valid. Kept as the soft UI-format check only — Google's own 400 is
# the honest verdict for a wrong key (the header is never logged or echoed).
_BYOK_KEY_RE = re.compile(r"^(?:AIza[0-9A-Za-z_\-]{20,}|AQ\.[A-Za-z0-9._\-]{20,})$")


def sanitize_user_key(raw: Optional[str]) -> str:
    """Clean a header value into a plausible key (or empty). Lenient on
    purpose: only junk guards (control chars, absurd lengths); Google's 400
    is the verdict for a wrong key."""
    key = (raw or "").strip()[:256]
    if not key:
        return ""
    if any(ord(c) < 0x20 for c in key):
        return ""
    return key


def user_key_looks_real(key: str) -> bool:
    """Soft format check for the UI hint (never a gate)."""
    return bool(_BYOK_KEY_RE.match(key or ""))


def arm_gemini_byok(raw: Optional[str]) -> str:
    """Set (or clear) the request-scoped Gemini BYOK key."""
    own = sanitize_user_key(raw)
    BYOK_KEY_VAR.set(own)
    return own


def arm_groq_byok(raw: Optional[str]) -> str:
    """Set (or clear) the request-scoped Groq BYOK key."""
    own = sanitize_user_key(raw)
    GROQ_BYOK_KEY_VAR.set(own)
    return own


def resolve_gemini_key(user_key: Optional[str] = None) -> str:
    """ONE Gemini key for this request: explicit arg > BYOK ContextVar >
    the single platform env key. Empty string -> AIError(no_key) with the
    honest fix — never a fabricated key, never a pool walk."""
    candidates = [
        (user_key or "").strip(),
        (BYOK_KEY_VAR.get() or "").strip(),
        (settings.GEMINI_API_KEY or "").strip(),
    ]
    key = next((k for k in candidates if k), "")
    if not key:
        raise AIError(
            "No Gemini key is riding this request — add your key in Settings "
            "(it rides X-Gemini-Key and bills your own quota) or set the "
            "GEMINI_API_KEY deployment env.",
            provider="gemini",
            kind=KIND_NO_KEY,
        )
    return key


def resolve_groq_key(user_key: Optional[str] = None) -> str:
    """ONE Groq key for this request: explicit arg > BYOK ContextVar > env."""
    candidates = [
        (user_key or "").strip(),
        (GROQ_BYOK_KEY_VAR.get() or "").strip(),
        (settings.GROQ_API_KEY or "").strip(),
    ]
    key = next((k for k in candidates if k), "")
    if not key:
        raise AIError(
            "No Groq key is riding this request — add your Groq key in "
            "Settings (it rides X-Groq-Key and bills your own quota) or set "
            "the GROQ_API_KEY deployment env.",
            provider="groq",
            kind=KIND_NO_KEY,
        )
    return key


def candidate_keys(user_key: Optional[str] = None) -> List[str]:
    """Compat shim for the old pool-walk call sites: THE ONE KEY as a
    one-element list (empty when nothing is configured). There is no pool —
    callers get exactly one candidate, never a rotation."""
    try:
        return [resolve_gemini_key(user_key)]
    except AIError:
        return []


# The underscore alias the legacy call sites import.
_candidate_keys = candidate_keys
# Underscore aliases kept for the legacy imports (tests + api routes).
_sanitize_user_key = sanitize_user_key
_user_key_looks_real = user_key_looks_real
