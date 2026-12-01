"""app/ai — THE REBUILT AI LAYER (2026-12, "delete the pipeline and rebuild
from research").

The old layer (gemini_provider pools + dispatch retry machinery + the
persistent quota ledger + model-hopping chains) manufactured its own rate
limiting: it led with engines the tier had no allocation for, parked keys
and models in a shared cooldown ledger, and retried/rotated on 429. Every
rule in this package is derived ONLY from the fetched official fact sheets:

  docs/research/gemini-api.md   (ai.google.dev, fetched 2026-12-01)
  docs/research/groq-api.md     (groq official SDK spec, fetched 2026-12-01)

The four laws, each traceable to a quote:

1. ONE KEY, NO POOL.  "Rate limits are applied per project, not per API key."
   + "Creating a new API key in the same project won't resolve the error."
   -> keys.py. A pool buys zero quota; rotation and the cooldown ledger are
   deleted, not fixed.

2. FAIL FAST ON DAILY QUOTA, ONE bounded retry on transient windows.
   gemini-api.md section 7 rule 4 + AIP-194 (RESOURCE_EXHAUSTED "may not be
   expected to work for several hours"); groq-api.md section 5 (official
   SDK: at most 2 retries, honor retry-after when 0 < s <= 60, exponential
   backoff + jitter) -> retry.py. Never retry auth/400/404; never park an
   app in a homemade ledger.

3. ONLY VERIFIED MODEL IDS. gemini-api.md section 1 (real ids; free-of-charge
   model pages; "gemini-3.7-flash" has ZERO occurrences anywhere and bare
   "gemini-3.8" is not a model code) + groq-api.md section 3 (gpt-oss-120b /
   -20b are the durable free/developer-tier models) -> catalog.py.

4. EXACT ERROR MAPPING, NEVER REWORDS. gemini-api.md section 4 + section 7
   rule 7 (map error.status / reasons to UI states; never parse message text
   as logic beyond the documented anchors) and groq-api.md section 1 (the
   official status table) -> errors.py. The UI now says what actually
   happened: which kind, which provider, whether retrying can ever help.

Only two unverified details remain behind live probes (registered MISSING in
the fact sheets): Gemini's numeric free-tier RPM/TPM/RPD table and Groq's
x-ratelimit-* header names. Neither is hardcoded: the client trusts only the
documented signals (retry-after / retry-after-ms / x-should-retry for Groq;
retryDelay text forms for Gemini) and sizes requests conservatively.
"""
from app.ai.errors import (
    AIError,
    classify_error,
    is_retryable_status,
    parse_retry_delay,
    upstream_status_code,
)
from app.ai.keys import (
    BYOK_KEY_VAR,
    GROQ_BYOK_KEY_VAR,
    arm_gemini_byok,
    arm_groq_byok,
    resolve_gemini_key,
    resolve_groq_key,
    sanitize_user_key,
    user_key_looks_real,
)
from app.ai.retry import call_with_single_retry
from app.ai.sdk import build_client, ensure_sdk
from app.ai import catalog

__all__ = [
    "AIError",
    "classify_error",
    "is_retryable_status",
    "parse_retry_delay",
    "upstream_status_code",
    "BYOK_KEY_VAR",
    "GROQ_BYOK_KEY_VAR",
    "arm_gemini_byok",
    "arm_groq_byok",
    "resolve_gemini_key",
    "resolve_groq_key",
    "sanitize_user_key",
    "user_key_looks_real",
    "call_with_single_retry",
    "build_client",
    "ensure_sdk",
    "catalog",
]
