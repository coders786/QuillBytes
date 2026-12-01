# Gemini API — Official Fact Sheet (single source of truth)

**Purpose.** The old provider layer was written from memory: invented model ids
(`gemini-3.5-flash-lite`, `gemini-3.7-flash`, `gemini-3.8`), a homemade "cooldown
ledger", and instant 429s on fresh free-tier accounts. This file contains ONLY
facts quoted verbatim from fetched official pages, plus live probe results.
No guesses. Anything not found on a fetched page is marked
**MISSING — not found on fetched pages; must be probed live with a valid key**.

**Fetch method.** `curl -sL -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36)"` (browser UA), HTTP 200 on all pages; Jina proxy / headless browser were not needed.
Raw captures (audit trail): `docs/research/raw/gemini/` — one `.html` + one extracted `.txt` per page, plus probe outputs.

**All fetches done UTC 2026-12-01 14:42:48Z – 14:47:19Z.** Per-file timestamps are in
[§10 Audit trail](#10-audit-trail). Note the fetch date: Google's docs change
monthly; re-fetch before relying on quota/model facts.

**Quoting convention.** Every claim below is preceded by `> <verbatim quote>` and
suffixed with `(source: URL, fetched <UTC time>)`.

---

## 1. Verified real model ids (current generation) and free tier

### 1.1 The real list (from the official Models page "All Gemini 4 models" / "All Gemini 3 models" / 2.5 sections)

Gemini 4 family — the models page lists exactly these endpoints:

> * Model / Endpoint: `[Gemini 4 Carbon](/docs/models/gemini-4-carbon)` `gemini-4-carbon`; `[Gemini 4 Neon](/docs/models/gemini-4-neon)` `gemini-4-neon`; `[Gemini 4 Hydrogen](/docs/models/gemini-4-hydrogen)` `gemini-4-hydrogen`; `[Gemini 4 Argon](/docs/models/gemini-4-argon)` `gemini-4-argon`
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

Gemini 3 family — the models page "All Gemini 3 models" table lists these endpoints:

> `gemini-3.8-flash`, `gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gemini-3.5-transcribe` + `gemini-3.5-transcribe-live`, `gemini-omni-1.2-flash` + `gemini-omni-1.1-flash`, `gemini-3.1-pro-preview`, `gemini-3-flash-preview`, `gemini-3.5-live-translate-preview`, `gemini-3.1-flash-live-preview`, `gemini-3.1-flash-tts-preview`
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z — table rows quoted individually below)

Card badges on that page (verbatim):

> {% card badge="Stable" ... title="Gemini 3.8 Flash" ... href="/docs/models/gemini-3.8-flash" ... %}
> {% card badge="Stable" ... title="Gemini 3.6 Flash" ... href="/docs/models/gemini-3.6-flash" ... %}
> {% card badge="Stable" ... description="Our fastest, most cost-effective 3.5 model for high-throughput execution." href="/docs/models/gemini-3.5-flash-lite" ... title="Gemini 3.5 Flash-Lite" variant="model" /%}
> {% card badge="Preview" ... href="/docs/models/gemini-3-flash-preview" ... title="Gemini 3 Flash" variant="model" /%}
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

Gemini 2.5 family — still listed, with deprecation/routing callouts:

> `gemini-2.5-flash` is [deprecated](/docs/deprecations#gemini-2.5-flash-models) and is no longer available to select in Google AI Studio (API access to the 2.5 models is limited to existing users). Effective December 1, 2026, all API requests to `gemini-2.5-flash` will automatically route to [`gemini-3.5-flash-lite`](/docs/models/gemini-3.5-flash-lite). Update your model string to `gemini-3.5-flash-lite` and review the [Gemini 3.5 Flash-Lite migration guide](/docs/whats-new-gemini-3.6#migrate-to-gemini-3-5-flash-lite) before December 1, 2026.
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

> `gemini-2.5-pro` is [deprecated](/docs/deprecations#gemini-2.5-pro-models) and is no longer available to select in Google AI Studio (API access to the 2.5 models is limited to existing users). Effective December 1, 2026, all API requests to `gemini-2.5-pro` will automatically route to [`gemini-3.8-flash`](/docs/models/gemini-3.8-flash). Update your model string to `gemini-3.8-flash` and review the [Gemini 3.8 Flash migration guide](/docs/whats-new-gemini-3.8#migrate-to-gemini-3-8-flash) before December 1, 2026.
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

> To ensure reliable performance for everyone, we are limiting access to the 2.5 models to users who have actively used them in the past. `gemini-2.5-flash-lite` is not deprecated and will continue to be served until further notice through the API. For any new projects, use our latest models: Gemini 4 Hydrogen or 3.5 Flash-Lite. This helps us maintain sufficient capacity for both ongoing legacy workflows and new applications.
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

Older models — explicitly shut down ("Previous models" section, warning callout: "These models are [deprecated](/docs/deprecations) and will be shut down soon; migrate to newer models to prevent service interruptions."):

> * [Gemini 2.0 Flash](/docs/models/gemini-2.0-flash) (Shut down) ... `gemini-2.0-flash`
> * [Gemini 2.0 Flash-Lite](/docs/models/gemini-2.0-flash-lite) (Shut down) ... `gemini-2.0-flash-lite`
> * [Gemini 3.1 Flash-Lite Preview](/docs/models/gemini-3.1-flash-lite-preview) (Shut down) ... `gemini-3.1-flash-lite-preview`
> * [Gemini 3 Pro Preview](/docs/models/gemini-3-pro-preview) (Shut down) ... `gemini-3-pro-preview`
> (source: https://ai.google.dev/gemini-api/docs/models, fetched 2026-12-01T14:43:04Z)

### 1.2 VERDICT on the three contested ids from the old code

We searched **every fetched page, raw HTML included** (`rg "gemini-3\.[5-8]" *.html *.txt` over all 13 captures). Results:

| Id from old code | Verdict (from fetched pages, 2026-12-01) | Evidence |
|---|---|---|
| `gemini-3.5-flash-lite` | **EXISTS — listed as a Stable endpoint with its own model page** | Models page: "Stable: `gemini-3.5-flash-lite`" (also a `{% card badge="Stable" ... href="/docs/models/gemini-3.5-flash-lite" ... %}` row); dedicated page https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite (HTTP 200, fetched 2026-12-01T14:44:33Z) with property table "* Model code * `gemini-3.5-flash-lite`" and "* Versions * Stable: `gemini-3.5-flash-lite`". It is ALSO the official redirect target for deprecated `gemini-2.5-flash`. |
| `gemini-3.7-flash` | **DOES NOT EXIST — zero occurrences on any fetched page** | `rg -c "gemini-3\.7" .` → `ZERO occurrences anywhere` across all 13 raw HTML + text captures (rate-limits, troubleshooting, models, api-errors, generate-content, thinking, structured-output, cloud-errors, aip-194, 4 model pages). |
| `gemini-3.8` | **BARE id DOES NOT EXIST as a model code** — but `gemini-3.8-flash` DOES EXIST (Stable) | All 26 occurrences of the substring `gemini-3.8` on fetched pages are one of `gemini-3.8-flash`, `gemini-3.8-live`, `gemini-3.8-live-extended-thinking`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, or the URL anchor `/docs/whats-new-gemini-3.8#migrate-to-gemini-3-8-flash`. The only two non-suffixed matches are URL anchors (`#migrate-to-gemini-3-8-flash`), not model ids. There is no model whose code is literally `gemini-3.8`. |

**Conflict with the briefing (recorded for honesty, not as an excuse):** the task
brief expected `gemini-3.5-flash-lite` and `gemini-3.8` to be nonexistent. As of
the fetched snapshot they ARE real, documented, Stable endpoints (`gemini-3.8`
only in composite form `gemini-3.8-flash` et al.), and `gemini-2.5-flash` is the
one being retired. `gemini-3.7-flash` remains nonexistent as expected. The
rebuild must follow the fetched pages, not the briefing's expectation; the
browser-verified list in §1.1 is the source of truth.

### 1.3 Free-tier allocation: what the fetched pages actually document

**Numeric per-model free-tier RPM/TPM/RPD for text models: MISSING — not found on fetched pages; must be probed live with a valid key.** The rate-limits page no longer publishes the per-model table; it defers to AI Studio:

> Rate limits depend on a variety of factors (such as your usage tier) and can be viewed in Google AI Studio. As your tier and account status change over time, your rate limits will automatically update.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

> Specified rate limits are not guaranteed and actual capacity may vary.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

What IS documented about free tier (verbatim):

> | Usage tier | Qualification | Billing tier cap |
> | :--- | :--- | :--- |
> | **Free** | Active project or free trial; some projects need verification | N/A |
> | **Tier 1** | Set up and link an active billing account | $250 |
> | **Tier 2** | Paid $100 + 3 days from first successful payment | $2,000 |
> | **Tier 3** | Paid $1,000 + 30 days from first successful payment | $20,000 - $100,000+ |
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

> Rate limits are tied to the project's usage tier. As your API usage and spending increase, you'll be automatically upgraded to a higher tier with increased rate limits.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

> While meeting the stated qualification criteria is generally sufficient for approval, in rare cases an upgrade request may be denied based on other factors identified during the review process.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Per-model free-tier availability from model detail pages' pricing tables ("Free Tier" column):

> **gemini-3.5-flash-lite** pricing table: "* Input price / * Free of charge"; "* Output price (including thinking tokens) / * Free of charge"; "* Used to improve our products / * [Yes]".
> (source: https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite, fetched 2026-12-01T14:44:33Z)

> **gemini-3.8-flash** pricing table: "* Input price / * Free of charge"; "* Output price (including thinking tokens) / * Free of charge"; "* Used to improve our products / * [Yes]".
> (source: https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash, fetched 2026-12-01T14:44:36Z)

> **gemini-3.6-flash** pricing table: "* Input price / * Free of charge"; "* Output price (including thinking tokens) / * Free of charge"; "* Used to improve our products / * [Yes]".
> (source: https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash, fetched 2026-12-01T14:44:41Z)

> **gemini-2.5-flash-lite** pricing table: "* Input price (text, image, video) / * Free of charge"; "* Output price (including thinking tokens) / * Free of charge"; "* Grounding with Google Search / * Free of charge, up to 500 RPD (limit shared with Flash RPD)"; "* Used to improve our products / * [Yes]".
> (source: https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-lite, fetched 2026-12-01T14:44:38Z)

Models where the free tier is explicitly NOT supported (rate-limits page tables):

> **Gemini Omni Flash** (`gemini-omni-1.2-flash`) rate limits: "* Free / * Not supported / * Not supported" (RPM/RPD).
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

> **Genie 4**: "* Free / * Not supported / * Not supported" (concurrent sessions / RPD).
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Models where the free tier IS quantified on the rate-limits page:

> **Gemini Decision 1**: "* Free / * 200 (RPM) / * 50,000 (TPM) / * 10,000 (RPD)".
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Tool quotas with real numbers:

> Grounding with Google Search on Gemini 3 and newer models is subject to a default limit of 1,500 requests per day (RPD) per project on the Gemini Developer API (see [Grounding with Google Search](/docs/google-search#pricing)).
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Spend-based limits (Free tier exempt):

> | Usage tier | Spend rate limit (per 10 minutes) |
> | **Free** | N/A |
> | **Tier 1** | $10 |
> | **Tier 2** | $200 |
> | **Tier 3** | $200 |
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

> If you hit a spend-based rate limit, the API returns a `429 RESOURCE_EXHAUSTED` error.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Free-tier gating (some fresh projects are blocked at the project level — see §2):

> Not all Google Cloud projects or accounts are eligible for the Gemini API free tier. If your project is restricted from using the free tier: ... **To use the Gemini API with this project, you must upgrade to the paid tier** by linking an active Cloud Billing account.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

---

## 2. Quota is per PROJECT, not per key

Verbatim from the rate-limits page:

> Rate limits are applied per project, not per API key. Requests per day (**RPD**) quotas reset at midnight Pacific time.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

The "new key in same project won't help" wording, verbatim from troubleshooting:

> **Creating a new API key in the same project won't resolve the error.** Google evaluates eligibility at the Google Cloud project level.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

And for paid-tier unlock semantics:

> Note: Upgrading a project to the paid tier doesn't unlock free-tier quota. Google bills paid-tier usage according to [Gemini API pricing](/docs/pricing), or deducts it from eligible Google Cloud credits.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

⚠️ Critical operational trap documented verbatim — a `models.list` 200 on a fresh key proves nothing about inference eligibility:

> Read-only metadata endpoints such as `models.list` (`GET /v1beta/models`) only validate that your API key exists and don't check project tier eligibility or billing status. A `200 OK` response from `models.list` doesn't guarantee that inference calls (`generateContent`, `streamGenerateContent`, or `interactions`) are enabled for your project.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

Tier upgrade timing (how billing changes limits):

> To transition from the Free tier to a paid tier, you must first [set up billing in AI Studio](/docs/billing). Once your project meets the [specified criteria](/docs/rate-limits#usage-tiers), it will be automatically upgraded to the next tier. Tier upgrades from the Free to Tier 1 will typically take effect instantly, and subsequent tier upgrades will take effect within 10 minutes.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

---

## 3. Daily quota reset

Verbatim (the only reset statement on the fetched pages):

> Requests per day (**RPD**) quotas reset at midnight Pacific time.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Exact timezone-offset arithmetic (e.g., "Pacific" = America/Los_Angeles, DST-aware): MISSING — not found on fetched pages; implement against the `America/Los_Angeles` IANA zone and re-verify against a live 429's retryDelay with a valid key.

---

## 4. Error anatomy — 429 and friends

### 4.1 Which page documents errors now

The troubleshooting page defers the full error table to a dedicated page:

> For a complete reference of all error codes, including HTTP status codes, generation blocked codes, and content error codes, see the [API errors](/docs/api-errors) page.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

### 4.2 429 has TWO documented classes (per-minute vs daily) — both HTTP 429

From the API errors page (Interactions API reference; quoted verbatim):

> | `rate_limit_exceeded` | 429 Too Many Requests | You have exceeded the per-minute or per-second request or token limit. | Wait and retry with exponential backoff. |
> | `quota_exceeded` | 429 Too Many Requests | You have exceeded your daily quota. | Wait until the quota resets or request a quota increase. |
> | `too_many_requests` | 429 Too Many Requests | You have made too many requests in a short period of time. | Wait and retry with exponential backoff. |
> (source: https://ai.google.dev/gemini-api/docs/api-errors, fetched 2026-12-01T14:44:30Z)

> Rate limits are usually measured across three dimensions: * Requests per minute (**RPM**) * Tokens per minute (input) (**TPM**) * Requests per day (**RPD**) ... Your usage is evaluated against each limit, and exceeding any of them will trigger a rate limit error. For example, if your RPM limit is 20, making 21 requests within a minute will result in an error, even if you haven't exceeded your TPM or other limits.
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

Spend-based 429s exist too:

> If you hit a spend-based rate limit, the API returns a `429 RESOURCE_EXHAUSTED` error. To resolve this: * Wait and retry after a short period. * Reduce the rate of expensive requests ...
> (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z)

### 4.3 The classic gRPC-style error JSON shape (`error.status`, `error.details`) — live-probed

The generateContent-family API (generativelanguage.googleapis.com) returns the
google.rpc JSON mapping documented by AIP-193:

> message Error { message Status { // The HTTP status code that corresponds to `google.rpc.Status.code`. int32 code = 1; // This corresponds to `google.rpc.Status.message`. string message = 2; // This is the enum version for `google.rpc.Status.code`. google.rpc.Code status = 4; // This corresponds to `google.rpc.Status.details`. repeated google.protobuf.Any details = 5; } Status error = 1; }
> (source: https://cloud.google.com/apis/design/errors → https://google.aip.dev/193, fetched 2026-12-01T14:43:16Z)

> { "error": { "code": 404, // The HTTP status code for "not found" "status": "NOT_FOUND" // The name in google.rpc.Code for value 5 } }
> (source: https://cloud.google.com/apis/design/errors → https://google.aip.dev/193, fetched 2026-12-01T14:43:16Z)

**LIVE PROBE RESULTS (2026-12-01T14:47:19Z, exact HTTP response bodies saved in `docs/research/raw/gemini/probe-*.txt`):**

Probe 1 — `curl -s -i "https://generativelanguage.googleapis.com/v1beta/models"` (no key) → **HTTP 403**, body:

```json
{
  "error": {
    "code": 403,
    "message": "Permission denied on the service.",
    "status": "PERMISSION_DENIED",
    "details": [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        "reason": "ACCESS_DENIED",
        "domain": "googleapis.com",
        "metadata": {
          "service": "generativelanguage.googleapis.com"
        }
      },
      {
        "@type": "type.googleapis.com/google.rpc.LocalizedMessage",
        "locale": "en-US",
        "message": "Permission denied on the service."
      }
    ]
  }
}
```

⚠️ Note: with NO key at all the API answers `403 PERMISSION_DENIED` (reason `ACCESS_DENIED`), not `UNAUTHENTICATED` and not `FAILED_PRECONDITION` as the briefing guessed.

Probe 2 — `curl -s -i "https://generativelanguage.googleapis.com/v1beta/models?key=INVALID_KEY_TEST"` → **HTTP 400**, body:

```json
{
  "error": {
    "code": 400,
    "message": "API key not valid. Please pass a valid API key.",
    "status": "INVALID_ARGUMENT",
    "details": [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        "reason": "API_KEY_INVALID",
        "domain": "googleapis.com",
        "metadata": {
          "service": "generativelanguage.googleapis.com"
        }
      },
      {
        "@type": "type.googleapis.com/google.rpc.LocalizedMessage",
        "locale": "en-US",
        "message": "API key not valid. Please pass a valid API key."
      }
    ]
  }
}
```

Probe 3 — `curl -s -i -H "x-goog-api-key: INVALID_KEY_TEST" "https://generativelanguage.googleapis.com/v1beta/models"` → **HTTP 400**, byte-identical body to Probe 2 (same `error.status: "INVALID_ARGUMENT"`, reason `API_KEY_INVALID`). Header auth and `?key=` auth produce the same error shape.

Observed live anatomy: `error.code` (HTTP int) + `error.message` + `error.status` (SCREAMING_SNAKE google.rpc.Code name) + `error.details[]` where each entry carries `"@type": "type.googleapis.com/google.rpc.<Payload>"`.

**429 on a real (valid) key — exact shape incl. `error.details` payloads: MISSING — not found on fetched pages; must be probed live with a valid key.** Specifically:

- The fetched troubleshooting page no longer documents `QuotaFailure`/`RetryInfo` at all (grep `RetryInfo|QuotaFailure` over all fetched text → zero hits).
- The fetched AIP-193 page mentions the standard detail-payload principle but names only `BadRequest`, `PreconditionFailure`, `ErrorInfo`, `LocalizedMessage`, `Help`:

> The details field allows messages with additional error information to be included in the error response, each packed in a google.protobuf.Any message. ... Google defines a set of standard detail payloads for error details, which cover most common needs for API errors. Services should use these standard detail payloads when feasible. ... All error responses must include an ErrorInfo within details.
> (source: https://google.aip.dev/193, fetched 2026-12-01T14:43:16Z)

- The "retryDelay in `Ns` format" string convention: MISSING — not found on fetched pages; must be probed live with a valid key (capture a real 429 body and inspect `details[].retryDelay`).
- 404 model-not-found body shape (expect `error.status: "NOT_FOUND"`): MISSING — not found on fetched pages; must be probed live with a valid key (the API rejects bad keys before model resolution).

### 4.4 Full documented error-status table (API errors page, verbatim)

> | Code | HTTP Status | Description | Recommended action |
> | :--- | :--- | :--- | :--- |
> | `invalid_request` | 400 Bad Request | The request payload is malformed or contains invalid parameters. | Check your request syntax and parameters against the [API reference](/api-reference/interactions-api). |
> | `failed_precondition` | 400 Bad Request | The request cannot be processed because a prerequisite is not met (for example, disabled billing). | Verify project billing status or account prerequisites. |
> | `out_of_range` | 416 Requested Range Not Satisfiable | Request parameter is outside the valid range. | Check parameter values and limits. |
> | `parameter_unknown` | 400 Bad Request | The request contains an unknown parameter. | Remove the unrecognized parameter and retry. |
> | `authentication` | 401 Unauthorized | The API key is missing, invalid, or expired. | Verify your [API key](/docs/api-key). |
> | `payment_required` | 402 Payment Required | Your Prepay credit balance is depleted. | [Add credits](/docs/billing#buy-credits) to your billing account, or turn on [auto-reload](/docs/billing#auto-reload). Don't retry: the request won't succeed until credits are added. |
> | `permission_denied` | 403 Forbidden | Your API key lacks permission for this resource, or your project is restricted or requires verification or billing changes. | Check your API key permissions, [verification status](/docs/verification), and billing status. See [Project restricted or unavailable](/docs/troubleshooting#project-unavailable). |
> | `not_found` | 404 Not Found | The requested resource was not found. | Verify the resource path and parameters. |
> | `model_not_found` | 404 Not Found | The specified model was not found. | Verify the model name or fall back to a different model. |
> | `already_exists` | 409 Conflict | The entity you attempted to create already exists. | Check if the resource already exists before re-creating. |
> | `aborted` | 409 Conflict | The operation was aborted due to a conflict or concurrency check failure. | Retry the request at a higher application level. |
> | `rate_limit_exceeded` | 429 Too Many Requests | You have exceeded the per-minute or per-second request or token limit. | Wait and retry with exponential backoff. |
> | `quota_exceeded` | 429 Too Many Requests | You have exceeded your daily quota. | Wait until the quota resets or request a quota increase. |
> | `too_many_requests` | 429 Too Many Requests | You have made too many requests in a short period of time. | Wait and retry with exponential backoff. |
> | `cancelled` | 499 Client Closed Request | The client cancelled the request before it completed. | No action needed. This usually means the client disconnected. |
> | `api_error` | 500 Internal Server Error | An unexpected error occurred on the server. | Retry the request. If it persists, contact support. |
> | `unimplemented` | 501 Not Implemented | The operation or feature is not implemented or supported. | Check API capabilities or switch to a supported feature. |
> | `service_unavailable` | 503 Service Unavailable | The service is temporarily overloaded or down. | Wait and retry with exponential backoff. |
> | `deadline_exceeded` | 504 Gateway Timeout | The request didn't finish within the deadline. | Remove or increase client deadline setting to use the server default. |
> (source: https://ai.google.dev/gemini-api/docs/api-errors, fetched 2026-12-01T14:44:30Z)

> Any error code not listed above falls back to the `snake_case` version of the HTTP status.
> (source: https://ai.google.dev/gemini-api/docs/api-errors, fetched 2026-12-01T14:44:30Z)

Error delivery for streaming:

> For streaming requests (`stream: true`), the API sends error events over the Server-Sent Events (SSE) stream with `event_type` set to `"error"`. The `error` field contains the same `code` and `message` structure ...
> (source: https://ai.google.dev/gemini-api/docs/api-errors, fetched 2026-12-01T14:44:30Z)

**Classic google.rpc.Code ↔ HTTP mapping table (400 INVALID_ARGUMENT / 401 UNAUTHENTICATED / 403 PERMISSION_DENIED / 404 NOT_FOUND / 429 RESOURCE_EXHAUSTED / 500 INTERNAL / 503 UNAVAILABLE): MISSING — not found on fetched pages.** The fetched AIP-193 page (cloud.google.com/apis/design/errors redirects there) no longer contains the numeric table (grep `INVALID_ARGUMENT|UNAUTHENTICATED` in `cloud-errors.html` → zero hits). Partial live evidence for the mapping on generativelanguage.googleapis.com: HTTP 400 ↔ `error.status="INVALID_ARGUMENT"` (invalid key) and HTTP 403 ↔ `error.status="PERMISSION_DENIED"` (no key) — see §4.3. The remainder must be probed live with a valid key.

Project-level 403s (fresh-account killer), verbatim:

> Your API requests may return `403 PERMISSION_DENIED` ("Your project has been denied access"). Your project status in [Google AI Studio](https://aistudio.google.com/) may also show **Verification needed**, **Restricted**, **Free tier unavailable**, **Payment needed**, or **Unavailable**.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

> If your project shows **Verification needed** or returns `403 PERMISSION_DENIED` with `FREE_TIER_VERIFICATION_REQUIRED`, or if Google AI Studio asks you to verify your account after unusual activity, do one of the following: * Follow [Project and account verification](/docs/verification) to verify with a mobile device in Google AI Studio. * [Set up billing](/docs/billing#setup-billing) to use the paid tier without verifying a device.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

Leaked-key 403:

> If the `403 PERMISSION_DENIED` error states that your API key was reported as leaked or blocked: ... you may also see the following error returned when attempting to use these keys: `Your API key was reported as leaked. Please use another API key.`
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

---

## 5. generateContent request facts

### 5.1 Endpoints & streaming

> * [Generating content] `POST` `/v1beta/models/{model}:generateContent` — Generates a model response given an input GenerateContentRequest.
> * [Streaming generated content] `POST` `/v1beta/models/{model}:streamGenerateContent` — Generates a streamed response from the model given an input GenerateContentRequest.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

### 5.2 `contents` / `Content`

> A Content includes a `role` field designating the producer of the Content and a `parts` field containing multi-part data that contains the content of the message turn.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **parts**: `Part array` — Ordered Parts that constitute a single message. Parts may have different MIME types.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

### 5.3 `systemInstruction`

> **systemInstruction**: `Content` — Optional. The user provided system instructions for the model. Note: Only text should be used in parts and content in each part will be in a separate paragraph.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

### 5.4 `generationConfig` — maxOutputTokens semantics for thinking models (thoughts count inside the budget)

Reference definition:

> **maxOutputTokens**: `integer` — Optional. The maximum number of tokens to include in a response candidate. Note: The default value varies by model, see the `Model.output_token_limit` attribute of the `Model` returned from the `getModel` function.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

The thinking page states the crucial semantics — thinking tokens count against the budget:

> The `max_output_tokens` generation parameter sets the maximum number of tokens a response can generate, **including thought tokens**.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> When set, this parameter acts as a hard cutoff enforced by the infrastructure without changing how the model allocates its thinking budget (`thinking_level`).
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> If the model hits this limit while reasoning, it stops generating with status `"incomplete"` and returns truncated or empty output (while still billing for any thinking tokens generated). To reduce cost or latency without truncating responses, lower `thinking_level` (`low` or `medium`) instead of setting a small `max_output_tokens`.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> Because `max_output_tokens` applies to the combined total of thinking tokens and output tokens, setting a low limit can truncate responses.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

Sampling parameters are dead on the current generation:

> **temperature**: `number` — Optional. Controls the randomness of the output. ... Values can range from [0.0, 2.0]. This field is no longer supported and is silently ignored on Gemini 3.6 Flash and newer models.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **topP**: `number` — Optional. ... This field is no longer supported and is silently ignored on Gemini 3.6 Flash and newer models.
> **topK**: `integer` — Optional. ... This field is no longer supported and is silently ignored on Gemini 3.6 Flash and newer models.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> The `temperature`, `top_p`, and `top_k` parameters control how earlier models generate responses. Gemini 4 and Gemini 3.6+ models ignore custom values for `temperature`, `top_p`, and `top_k` and return deprecation warning headers (and will return `400` errors in a future release). Remove `temperature`, `top_p`, and `top_k` from your request configurations. For earlier Gemini 3 models, keep these parameters at their default values to avoid degraded reasoning performance.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

Parameter sanity ranges (troubleshooting):

> | Model parameter | Values (range) |
> | Candidate count | 1-8 (integer, unsupported on Gemini 3 and 4) |
> | Temperature | 0.0-1.0 (ignored on Gemini 3.6+ and 4; keep at default on earlier Gemini 3 models) |
> | Max output tokens | Use the [models page](/docs/models) to determine the maximum number of tokens for the model you are using. |
> | TopP | 0.0-1.0 (ignored on Gemini 3.6+ and 4; keep at default on earlier Gemini 3 models) |
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

Model token limits (own model pages): gemini-3.5-flash-lite / gemini-3.8-flash / gemini-3.6-flash / gemini-2.5-flash-lite all list "Input token limit 1,048,576" and "Output token limit 65,536" (sources: their `/docs/models/<id>` pages, fetched 2026-12-01T14:44Z).

### 5.5 `thinkingConfig`

> **thinkingConfig**: `ThinkingConfig` — Optional. Config for thinking features. An error will be returned if this field is set for models that don't support thinking.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **includeThoughts**: `boolean` — Indicates whether to include thoughts in the response. If true, thoughts are returned only when available.
> **thinkingBudget**: `integer` — The number of thoughts tokens that the model should generate.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

`thinkingLevel` allowed values (reference page, verbatim enum):

> **thinkingLevel**: `string enum` — Optional. Controls the maximum depth of the model's internal reasoning process before it produces a response. The default value is model-dependent. Refer to the [Thinking levels guide](/docs/thinking#thinking-levels) for more details. Recommended for Gemini 3 or later models. Use with earlier models results in an error.
> Possible values:
> - `THINKING_LEVEL_UNSPECIFIED`: Default value.
> - `MINIMAL`: Little to no thinking.
> - `LOW`: Low thinking level.
> - `MEDIUM`: Medium thinking level.
> - `HIGH`: High thinking level.
> - `XHIGH`: XHigh thinking level.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

Per-model defaults and supported levels (thinking page table, verbatim):

> | Model | Default Thinking | Levels Supported |
> | gemini-4-carbon | On (medium) | low, medium, high |
> | gemini-4-argon | On (medium) | low, medium, high |
> | gemini-4-neon | On (high) | low, medium, high, xhigh |
> | gemini-4-hydrogen | On (high) | low, medium, high, xhigh |
> | gemini-3.8-flash | On (medium) | low, medium, high |
> | gemini-3.6-flash | On (medium) | minimal, low, medium, high |
> | gemini-3.5-flash-lite | On (minimal) | minimal, low, medium, high |
> | gemini-3.1-pro-preview | On (high) | low, medium, high |
> | gemini-3.1-flash-lite | On (minimal) | minimal, low, medium, high |
> | gemini-3-flash-preview | On (high) | minimal, low, medium, high |
> | gemini-3-pro-preview | On (high) | low, high |
> | gemini-2.5-pro | On | low, medium, high |
> | gemini-2.5-flash | On | low, medium, high |
> | gemini-2.5-flash-lite | Off | low, medium, high |
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> Gemini models engage in dynamic thinking by default, automatically adjusting the amount of reasoning effort based on the complexity of the request. You can control this behavior using the `thinking_level` parameter.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> `minimal` | Near-off thinking, lowest latency | Matches a near-off setting for most queries on `gemini-3.6-flash`, `gemini-3.5-flash-lite` (default), `gemini-3.1-flash-lite`, `gemini-3-flash-preview`, and `gemini-robotics-er-2-preview`. Not supported on Gemini 4 models or `gemini-3.8-flash`.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

**The old `thinkingBudget: -1` "dynamic" convention: MISSING — not found on fetched pages** (grep for `-1` / "dynamic" budget semantics over thinking.txt and generate-content.txt: the only "dynamic" hits are "dynamic thinking by default" and unrelated dynamic-retrieval fields). The fetched docs express dynamic behavior as the model default, controlled via `thinking_level`.

Thinking pricing note (why budgets matter for quota math):

> When thinking is turned on, response pricing is the sum of output tokens and thinking tokens. You can get the total number of generated thinking tokens from the `total_thought_tokens` field.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

> Thinking models generate full thoughts to improve the quality of the final response, and then output [summaries](/docs/thinking#summaries) to provide insight into the thought process. Pricing is based on the full thought tokens the model needs to generate, despite only the summary being output from the API.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

### 5.6 Structured output: `responseMimeType` / schema

Reference definition:

> **responseMimeType**: `string` — Optional. MIME type of the generated candidate text. Supported MIME types are: `text/plain`: (default) Text output. `application/json`: JSON response in the response candidates. `text/x.enum`: ENUM as a string response in the response candidates.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

⚠️ Documentation quirk, recorded verbatim: the fetched GenerationConfig reference shows the schema field under the name `responseJsonSchema`, with a description that reads as if the property were still `responseSchema`:

> **responseJsonSchema**: `object` — Optional. An internal detail. Use `responseJsonSchema` rather than this field.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

A property literally named `responseSchema` does NOT appear in the fetched GenerationConfig reference (grep `responseSchema` in generate-content.txt → zero hits; `response_schema` appears only in the BidiGenerateContentSetup "not supported" list). Current guidance lives on the structured-output page:

> To generate a JSON object, configure `response_format` with an object (or an array containing an object) of type `text` and set its `mime_type` to `application/json`. The schema should be provided in the `schema` field. Gemini's structured output mode supports a subset of the [JSON Schema](https://json-schema.org/) specification.
> (source: https://ai.google.dev/gemini-api/docs/structured-output, fetched 2026-12-01T14:45:53Z)

Schema complexity can hard-fail with a 400:

> When you request structured output, the API compiles your JSON Schema into a state machine that constrains token generation. ... If your schema exceeds these limits, the API rejects the request with a `400 INVALID_ARGUMENT` error.
> (source: https://ai.google.dev/gemini-api/docs/structured-output, fetched 2026-12-01T14:45:53Z)

> `minLength`, `maxLength`, `minProperties`, `maxProperties`, `uniqueItems`, `contains`, `minContains`, and `maxContains` (and their snake_case variants) are not enforced by the constrained decoding grammar engine. ... the API automatically strips and ignores them during request normalization rather than returning an error. `minItems` and `maxItems` are enforced.
> (source: https://ai.google.dev/gemini-api/docs/structured-output, fetched 2026-12-01T14:45:53Z)

### 5.7 `tools` (google_search / code_execution / functions)

> **tools**: `Tool` `array` — Optional. A list of Tools the model may use to generate the next response. A Tool is a piece of code that enables the system to interact with external systems to perform an action, or set of actions, outside of knowledge and scope of the model.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **codeExecution**: `CodeExecution` — Optional. Enables the model to execute code as part of generation.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **googleSearch**: `GoogleSearch` — Optional. GoogleSearch tool type. Tool to support Google Search in Model. Powered by Google. ... **timeRangeFilter**: `Interval` — Optional. Filter search results to a specific time range.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **googleSearchRetrieval**: `GoogleSearchRetrieval` — Optional. Retrieval tool that is powered by Google search.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

> **functionDeclarations**: `FunctionDeclaration array` — Optional. A list of FunctionDeclarations available to the model that can be used for function calling. The model or system does not execute the function. Instead the defined function may be returned as a FunctionCall with arguments to the client side for execution.
> (source: https://ai.google.dev/api/generate-content, fetched 2026-12-01T14:43:07Z)

Search-grounding quota (rate-limits page): "Grounding with Google Search on Gemini 3 and newer models is subject to a default limit of 1,500 requests per day (RPD) per project on the Gemini Developer API" (source: https://ai.google.dev/gemini-api/docs/rate-limits, fetched 2026-12-01T14:42:58Z).

**Interaction between built-in tools (google_search/code_execution) and `responseSchema`/structured output: MISSING — not found on fetched pages; must be probed live with a valid key.** (No fetched page states whether structured output + tools can be combined.)

Thought-signature replay requirement for stateless multi-turn (affects request builders):

> You **MUST** always resend all `thought` blocks exactly as they were received from the model. You should **NOT** remove or modify thought blocks from the history, as they contain the signatures required for the model to continue its reasoning.
> (source: https://ai.google.dev/gemini-api/docs/thinking, fetched 2026-12-01T14:43:15Z)

---

## 6. Official retry guidance for 429 / 5xx

Gemini troubleshooting page (verbatim):

> If you receive an error indicating that you should retry your request (such as a `429 RESOURCE_EXHAUSTED` or `503 UNAVAILABLE`), we recommend implementing an exponential backoff strategy. This means you wait a short time before the first retry, and then gradually increase the wait time between subsequent retries.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

> The official client SDKs for the Gemini API, such as the [Python SDK](https://github.com/googleapis/python-genai), include automatic retry logic with exponential backoff by default for handling transient errors like timeouts, network issues, and rate limits (`429` and `5xx` status codes). For example, the Python SDK automatically retries transient errors up to four times with an initial delay of approximately 1 second and a maximum delay of 60 seconds.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

> If you are making direct REST API requests or customizing your retry logic, follow these best practices to increase the likelihood of a successful request and prevent overwhelming the service:
> * **Use exponential backoff:** Wait a short time before the first retry (for example, 1 second), then increase the delay exponentially (for example, 2s, 4s, 8s).
> * **Add jitter:** Add random "jitter" to the delay to help prevent all clients from retrying at the exact same time.
> * **Retry on specific errors:** Only retry on transient errors (like `429`, `408`, or `5xx`). Do not retry on client errors (like `400`, `402`, or `403`) as they indicate issues like invalid API keys, depleted Prepay credits, or bad syntax.
> * **Set maximum retries:** Define a maximum number of retry attempts to prevent infinite loops.
> (source: https://ai.google.dev/gemini-api/docs/troubleshooting, fetched 2026-12-01T14:43:01Z)

Google AIP-194 (retryability of codes, verbatim):

> **RESOURCE_EXHAUSTED:** This code may be a signal that quota is exhausted. Retries therefore may not be expected to work for several hours; meanwhile the retries may have billing implications. If RESOURCE_EXHAUSTED is used for other reasons than quota and the expected time for the resource to become available is much shorter, it may be retryable.
> (source: https://google.aip.dev/194, fetched 2026-12-01T14:46:52Z)

> For methods listed as retryable above, clients should retry the following error codes: **UNAVAILABLE:** This code generally results from network hiccups, and is generally transient.
> (source: https://google.aip.dev/194, fetched 2026-12-01T14:46:52Z)

> The following codes should not be automatically retried for any request: OK, CANCELLED, DEADLINE_EXCEEDED, INVALID_ARGUMENT ...
> Therefore, the following codes should not be automatically retried for any request: **NOT_FOUND** ... **PERMISSION_DENIED** ... **UNAUTHENTICATED** ... **FAILED_PRECONDITION** ...
> (source: https://google.aip.dev/194, fetched 2026-12-01T14:46:52Z)

AIP-193 further reading: "For which error codes to retry, see AIP-194." (source: https://google.aip.dev/193, fetched 2026-12-01T14:43:16Z)

**Honoring `RetryInfo.retryDelay` from a 429 body: not documented on any fetched page — MISSING; must be captured live with a valid key.** Official guidance covering this case is the generic backoff + max-retries + SDK-reference pattern above (initial ≈1s, max delay 60s, ≤4 attempts).

---

## 7. REBUILD IMPLICATIONS (rules derived ONLY from the quotes above)

1. **One key per project; no key pool.** "Rate limits are applied per project, not per API key." + "Creating a new API key in the same project won't resolve the error." A pool of keys from one project buys zero extra quota — every key shares the project's RPM/TPM/RPD budget.
2. **Never build a cooldown ledger that parks the app.** The only sanctioned mechanisms are: honor the documented per-minute retry class with capped exponential backoff + jitter, and treat `quota_exceeded` (daily) as "wait until the quota resets" (Pacific midnight) or "request a quota increase" — never as an automatic multi-hour blackout.
3. **Distinguish the two 429 classes.** `rate_limit_exceeded` / `too_many_requests` (per-minute/second) → "Wait and retry with exponential backoff." `quota_exceeded` (daily) → "Wait until the quota resets or request a quota increase." Daily-class 429 = fail fast with limit-0-until-reset; do NOT auto-retry it (AIP-194: RESOURCE_EXHAUSTED retries "may not be expected to work for several hours").
4. **Retry policy:** exponential backoff (≈1s → 2s → 4s → 8s), add jitter, retry only `429`/`408`/`5xx`, hard-cap attempts (Google's own SDK: up to 4 attempts, initial ≈1s, max delay 60s). Never auto-retry `400`/`402`/`403`; per AIP-194 also never auto-retry `INVALID_ARGUMENT`, `NOT_FOUND`, `PERMISSION_DENIED`, `UNAUTHENTICATED`, `FAILED_PRECONDITION`. A single call per user request; at most a small backoff loop for the transient class. If a 429 body carries a `retryDelay`, honor it up to the 60s cap (exact field location on live 429 bodies: MISSING — probe with a valid key before wiring this).
5. **Offer only verified model ids, from the fetched list** (§1.1): e.g. `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-3.1-pro-preview`, `gemini-3-flash-preview`, Gemini 4 family; `gemini-2.5-flash-lite` still served. Hard-ban the old invented ids: `gemini-3.7-flash` (nonexistent, zero occurrences), bare `gemini-3.8` (not a model code). Do NOT send `gemini-2.5-flash`/`gemini-2.5-pro` (deprecated; route to `gemini-3.5-flash-lite`/`gemini-3.8-flash` from Dec 1, 2026) and do NOT offer `gemini-2.0-flash` or `gemini-3-pro-preview` ("Shut down").
6. **Free-tier gating is project-level and invisible to key checks.** A fresh key can return `200 OK` from `models.list` and still fail every inference call (verification/eligibility happens only on inference). So onboarding validation must call `generateContent` once, not `models.list`. Expect and handle `403 PERMISSION_DENIED` with `FREE_TIER_VERIFICATION_REQUIRED` on new accounts: surface a "verify device or link billing" action instead of retrying.
7. **Map `error.status` strings (and Interactions-API snake_case codes) to UI states; never parse message text as logic.** Live-verified anchors: `INVALID_ARGUMENT` + reason `API_KEY_INVALID` (HTTP 400) = "API key not valid — fix credentials, do not retry"; `PERMISSION_DENIED` + reason `ACCESS_DENIED` (HTTP 403) = "key/project lacks access"; `permission_denied` vs `authentication` (403 vs 401) are distinct UI states; `payment_required` (402) = "add credits — don't retry"; `model_not_found` (404) = "bad model id — fall back to a different model"; `rate_limit_exceeded`/`too_many_requests` vs `quota_exceeded` = retryable-now vs retry-after-reset; `service_unavailable` (503) = retry with backoff; `api_error` (500) = retry then surface. Any unknown code → fall back to "snake_case version of the HTTP status".
8. **Budget discipline for thinking models.** `maxOutputTokens` includes thought tokens; a low cap truncates answers ("incomplete", empty output) while still burning quota — set generous `maxOutputTokens` and steer cost with `thinkingLevel` instead (e.g. `low`/`minimal` on flash-lite/3.6-flash for high-throughput paths). Never send `thinkingConfig` to models that don't support thinking (hard error), and never send `temperature`/`topP`/`topK` to Gemini 3.6+/4 (ignored now, 400 promised later).
9. **Plan for the documented per-project tool quotas too** (Grounding with Google Search: default 1,500 RPD per project; `quota_exceeded` applies) and for spend-based 429s on paid tiers (`429 RESOURCE_EXHAUSTED` with different fix: reduce request cost).
10. **Everything unverified stays behind a probe:** numeric free-tier RPM/TPM/RPD per text model, live 429 body details (`QuotaFailure`/`RetryInfo.retryDelay`), 404 model-not-found body, and tools×structured-output interaction are MISSING from fetched docs — validate each live with a valid key before shipping code that depends on them.

---

## 8. MISSING sections (explicit register)

| Item | Status |
|---|---|
| Numeric free-tier RPM/TPM/RPD per text model (e.g. for `gemini-3.8-flash`, `gemini-3.5-flash-lite`) | **MISSING — not found on fetched pages;** rate-limits page defers to AI Studio ("Rate limits depend on a variety of factors ... can be viewed in Google AI Studio"). Probe live with a valid key / AI Studio rate-limit page. |
| 429 body `error.details` payloads: `QuotaFailure`, `RetryInfo` with `retryDelay` `"Ns"` format | **MISSING — not found on fetched pages; must be probed live with a valid key.** (Troubleshooting page no longer documents them; grep = 0 hits.) |
| Exact Pacific-midnight reset mechanics (timezone/DST offset handling) | **MISSING — not found on fetched pages** (only "reset at midnight Pacific time" quote exists). |
| 404 `model_not_found` / `not_found` live body shape on generativelanguage.googleapis.com | **MISSING — not found on fetched pages; must be probed live with a valid key** (auth rejects before model resolution). |
| Classic google.rpc.Code ↔ HTTP mapping table (400/401/403/404/429/500/503) | **MISSING — not found on fetched pages.** cloud.google.com/apis/design/errors now redirects to AIP-193, which no longer contains the numeric table. Partial live evidence: 400↔INVALID_ARGUMENT, 403↔PERMISSION_DENIED (§4.3); Gemini-documented snake_case table exists (§4.4). |
| Tools (google_search/code_execution) × structured output (`responseSchema`) interaction | **MISSING — not found on fetched pages; must be probed live with a valid key.** |
| `thinkingBudget: -1` (dynamic) convention | **MISSING — not found on fetched pages**; current docs express dynamics via model defaults + `thinkingLevel`. Do not hard-code `-1`. |
| Valid-key 200 `generateContent` response shape | **MISSING — could not fetch** (no valid key in research sandbox). |

---

## 9. Sources & fetch log

| # | Page | URL | Fetched (UTC) | Raw files |
|---|---|---|---|---|
| 1 | Rate limits | https://ai.google.dev/gemini-api/docs/rate-limits | 2026-12-01T14:42:58Z | `raw/gemini/rate-limits.html` / `.txt` |
| 2 | Troubleshooting guide | https://ai.google.dev/gemini-api/docs/troubleshooting | 2026-12-01T14:43:01Z | `raw/gemini/troubleshooting.html` / `.txt` |
| 3 | Models | https://ai.google.dev/gemini-api/docs/models | 2026-12-01T14:43:04Z | `raw/gemini/models.html` / `.txt` |
| 4 | Generating content (API ref) | https://ai.google.dev/api/generate-content | 2026-12-01T14:43:07Z | `raw/gemini/generate-content.html` / `.txt` |
| 5 | Thinking | https://ai.google.dev/gemini-api/docs/thinking | 2026-12-01T14:43:15Z | `raw/gemini/thinking.html` / `.txt` |
| 6 | API errors (design) → AIP-193 | https://cloud.google.com/apis/design/errors → https://google.aip.dev/193 | 2026-12-01T14:43:16Z | `raw/gemini/cloud-errors.html` / `.txt` |
| 7 | API errors (Gemini) | https://ai.google.dev/gemini-api/docs/api-errors | 2026-12-01T14:44:30Z | `raw/gemini/api-errors.html` / `.txt` |
| 8 | Model page: gemini-3.5-flash-lite | https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite | 2026-12-01T14:44:33Z | `raw/gemini/model-gemini-3.5-flash-lite.html` / `.txt` |
| 9 | Model page: gemini-3.8-flash | https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash | 2026-12-01T14:44:36Z | `raw/gemini/model-gemini-3.8-flash.html` / `.txt` |
| 10 | Model page: gemini-2.5-flash-lite | https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash-lite | 2026-12-01T14:44:38Z | `raw/gemini/model-gemini-2.5-flash-lite.html` / `.txt` |
| 11 | Model page: gemini-3.6-flash | https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash | 2026-12-01T14:44:41Z | `raw/gemini/model-gemini-3.6-flash.html` / `.txt` |
| 12 | Structured outputs | https://ai.google.dev/gemini-api/docs/structured-output | 2026-12-01T14:45:53Z | `raw/gemini/structured-output.html` / `.txt` |
| 13 | AIP-194 (retryable codes) | https://google.aip.dev/194 | 2026-12-01T14:46:52Z | `raw/gemini/aip-194.html` / `.txt` |
| 14 | Live probe: no key | https://generativelanguage.googleapis.com/v1beta/models | 2026-12-01T14:47:19Z | `raw/gemini/probe-no-key.txt` |
| 15 | Live probe: invalid key (?key=) | https://generativelanguage.googleapis.com/v1beta/models?key=INVALID_KEY_TEST | 2026-12-01T14:47:19Z | `raw/gemini/probe-invalid-key-param.txt` |
| 16 | Live probe: invalid key (header) | https://generativelanguage.googleapis.com/v1beta/models + `x-goog-api-key: INVALID_KEY_TEST` | 2026-12-01T14:47:19Z | `raw/gemini/probe-invalid-key-header.txt` |

All doc pages fetched with HTTP 200 using a browser User-Agent; Jina reader / agent-browser not required. Search over raw HTML + extracted text for the contested ids: `gemini-3.7` → 0 hits anywhere; `gemini-3.8` → only suffixed variants (`gemini-3.8-flash`, `gemini-3.8-live`, `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.8-live-extended-thinking`) and URL anchors; `gemini-3.5-flash-lite` → 13 hits incl. its dedicated model page.
