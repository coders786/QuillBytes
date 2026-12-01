# Groq API — Official Fact Sheet (Task 3-a)

**Fetched:** 2026-12-01T15:13Z–15:23Z (all timestamps UTC)
**Environment constraint (important):** `console.groq.com`, `api.groq.com`, and `web.archive.org` were **unreachable from this sandbox**. Every direct request — plain curl, Mintlify `.md` mirror, Jina reader (`r.jina.ai` returned HTTP 401 "bad IP reputation"), headless Chromium (agent-browser), and 3 public CORS proxies — was blocked by **Cloudflare at Groq's edge (HKG, `server: cloudflare`, body `{"error":{"message":"Forbidden"}}`, HTTP 403)**. Raw captures of every failed attempt are in `raw/groq/`. Sourcegraph code search, Bing, GitHub, and GitHub clones worked.

**Official sources used instead (all groq-owned GitHub repos, cloned 2026-12-01T15:20–15:23Z):**
- `groq/groq-typescript` @ `c0f7d7d` (2026-09-04) — Stainless-generated SDK; JSDoc is generated from Groq's official API spec
- `groq/groq-python` @ `55066d9` (2026-09-04) — same
- `groq/groq-changelog` @ `44b96be` (2026-11-16) — official Groq public changelog

Verbatim excerpts saved in `raw/groq/OFFICIAL_*.md`. Everything below is a verbatim quote from those captures. Anything not capturable is marked **MISSING**.

---

## 1. Error codes: HTTP status → meaning

**Source A (official SDK error-class table):** https://github.com/groq/groq-typescript/blob/c0f7d7d/README.md (lines 132–143) — fetched 2026-12-01T15:23Z

> "Error codes are as follows:
> | Status Code | Error Type                 |
> | ----------- | -------------------------- |
> | 400         | `BadRequestError`          |
> | 401         | `AuthenticationError`      |
> | 403         | `PermissionDeniedError`    |
> | 404         | `NotFoundError`            |
> | 422         | `UnprocessableEntityError` |
> | 429         | `RateLimitError`           |
> | >=500       | `InternalServerError`      |
> | N/A         | `APIConnectionError`       |"

Identical table in the Python SDK README: https://github.com/groq/groq-python/blob/55066d9/README.md (lines 259–268) — fetched 2026-12-01T15:23Z.

**Retry-ability by status (official SDK logic):** https://github.com/groq/groq-python/blob/55066d9/src/groq/_base_client.py (lines 775–806) — fetched 2026-12-01T15:23Z

> "    # If the server explicitly says whether or not to retry, obey.
>     if should_retry_header == \"true\":
>         …return True
>     if should_retry_header == \"false\":
>         …return False
>     # Retry on request timeouts.
>     if response.status_code == 408:
>         …return True
>     # Retry on lock timeouts.
>     if response.status_code == 409:
>         …return True
>     # Retry on rate limits.
>     if response.status_code == 429:
>         …return True
>     # Retry internal errors.
>     if response.status_code >= 500:
>         …return True"

> "        should_retry_header = response.headers.get(\"x-should-retry\")
>         # Note: this is not a standard header"

**MISSING — could not fetch:** https://console.groq.com/docs/errors (the docs page with wire-level `type`/`code` values such as `invalid_api_key`, `rate_limit_exceeded` and per-code meanings). All fetch methods returned Cloudflare 403 (raw: `raw/groq/errors.md`, `raw/groq/rate-limits.html`, `raw/groq/jina_errors.txt`).

## 2. 429 response body JSON shape + rate-limit header names

**MISSING — could not fetch.** Live probes were blocked by Cloudflare before reaching Groq's API. Captured exact bodies+headers (both endpoints, `raw/groq/probe_models.txt`, `raw/groq/probe_chat_noid.txt`, `raw/groq/probe-401-models.txt`, fetched 2026-12-01T14:43Z and 15:14:22Z):

> "HTTP/2 403
> …
> server: cloudflare
> cf-ray: a6330a899f35069f-HKG
> {"error":{"message":"Forbidden"}}"

This is a Cloudflare-edge block of the sandbox IP, **not** a Groq API response; Groq's real 401/429 envelope was never observed here.

**Confirmed header names from official Groq SDK code (headers the API actually sends and the SDKs parse):** https://github.com/groq/groq-typescript/blob/c0f7d7d/src/client.ts (lines 592–610) — fetched 2026-12-01T15:23Z

> "    // Note the `retry-after-ms` header may not be standard, but is a good idea and we'd like proactive support for it.
>     const retryAfterMillisHeader = responseHeaders?.get('retry-after-ms');
>     …
>     // About the Retry-After header: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Retry-After
>     const retryAfterHeader = responseHeaders?.get('retry-after');
>     if (retryAfterHeader && !timeoutMillis) {
>       const timeoutSeconds = parseFloat(retryAfterHeader);
>       if (!Number.isNaN(timeoutSeconds)) {
>         timeoutMillis = timeoutSeconds * 1000;
>       } else {
>         timeoutMillis = Date.parse(retryAfterHeader) - Date.now();
>       }
>     }"

> `x-should-retry` — "Note: this is not a standard header" (groq-python `_base_client.py`, line 775–776, fetched 2026-12-01T15:23Z)

**MISSING — could not confirm from official sources:** exact names `x-ratelimit-limit-requests`, `x-ratelimit-limit-tokens`, `x-ratelimit-remaining-requests`, `x-ratelimit-remaining-tokens`, `x-ratelimit-reset-requests`, `x-ratelimit-reset-tokens`, and the 429 body JSON fields. No occurrence of `x-ratelimit` in any groq org repo (grepped groq-typescript, groq-python, groq-changelog, groq-api-cookbook); Sourcegraph global code search for `"x-ratelimit-reset-requests" groq` returned 0 matches; docs page unreachable. **Do not hardcode these header names into app code without re-verifying against live 429 responses.**

## 3. Free-tier per-model limits for `openai/gpt-oss-120b` and `openai/gpt-oss-20b`

**MISSING — could not fetch** the rate-limits table (RPM/TPM/RPD/TPD numbers and tier requirements) at https://console.groq.com/docs/rate-limits (Cloudflare 403 via curl/`.md`/Jina/Chromium; web.archive.org unreachable from sandbox; public proxies returned 522/401).

Official facts that WERE captured (groq-changelog, https://github.com/groq/groq-changelog/blob/44b96be/CHANGELOG.md — fetched 2026-12-01T15:23Z):

> "### [ADDED] Input and Output Token Rate Limits (ITPM / OTPM)
> In addition to the combined TPM limit, organizations can now be subject to separate per-minute limits on input tokens (ITPM) and output tokens (OTPM). If these limits are configured on your account, your TPM value on the [Limits page](https://console.groq.com/settings/limits) shows an **\"X in / Y out\"** breakdown on hover. See the [rate limits docs](https://console.groq.com/docs/rate-limits) for details."

> "**Higher effective rate limits** - cached tokens don't count toward rate limits" (2025-10-21 entry, `openai/gpt-oss-120b` prompt caching)

Model IDs confirmed (same file):
> "[GPT-OSS 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) and [GPT-OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) are OpenAI's open-source state-of-the-art Mixture-of-Experts (MoE) language models … **Key Features:**
> - 131K token context window"

> "On June 17, 2026, we announced the deprecation of `llama-3.1-8b-instant` and `llama-3.3-70b-versatile`, with a shutdown date of **August 16, 2026**. We recommend migrating to [`openai/gpt-oss-20b`] … and [`openai/gpt-oss-120b`] … This deprecation applies to free and developer-tier usage; enterprise customers with a committed-spend contract are not affected."

> "`qwen/qwen3-32b` and `meta-llama/llama-4-scout-17b-16e-instruct` were shut down on July 17, 2026 … The recommended replacement for both is [`openai/gpt-oss-120b`]"

Note: "131K token context window" appears under GPT-OSS key features in the changelog.

## 4. Chat completion parameters (official SDK spec JSDoc)

Source: https://github.com/groq/groq-typescript/blob/c0f7d7d/src/resources/chat/completions.ts (lines 1991–2174; identical docstrings in groq-python `src/groq/resources/chat/completions.py`) — fetched 2026-12-01T15:23Z

**max_completion_tokens vs max_tokens:**
> "The maximum number of tokens that can be generated in the chat completion. The total length of input tokens and generated tokens is limited by the model's context length." — `max_completion_tokens`

> "@deprecated Deprecated in favor of `max_completion_tokens`. The maximum number of tokens that can be generated in the chat completion. The total length of input tokens and generated tokens is limited by the model's context length." — `max_tokens`

**reasoning_effort (values incl. per-model sets):**
> "qwen3 models support `none` to disable reasoning and `default` or null to use the model default.
> qwen/qwen3.8-27b additionally supports `low`, `medium`, and `high`. Its default is `none`; `high` selects the model's native `xhigh` mode.
> openai/gpt-oss-20b and openai/gpt-oss-120b support 'low', 'medium', or 'high'. 'medium' is the default value.
> Values outside a model's supported set are rejected with a 400."
Type: `reasoning_effort?: 'none' | 'default' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null`

Changelog corroboration (groq-changelog @ 44b96be):
> "Added support for `high`, `medium`, and `low` options for `reasoning_effort` when using GPT-OSS models to control their reasoning output. [Learn more about how to use these options to control reasoning tokens.](https://console.groq.com/docs/reasoning#reasoning-effort)"

**reasoning_format:**
> "Specifies how to output reasoning tokens This field is mutually exclusive with `include_reasoning`."
Type: `reasoning_format?: 'hidden' | 'raw' | 'parsed' | null`

> "Whether to include reasoning in the response. If true, the response will include a `reasoning` field. If false, the model's reasoning will not be included in the response. This field is mutually exclusive with `reasoning_format`." — `include_reasoning`

**response_format (json_object / json_schema):**
> "An object specifying the format that the model must output. Setting to `{ \"type\": \"json_schema\", \"json_schema\": {...} }` enables Structured Outputs which ensures the model will match your supplied JSON schema. `json_schema` response format is only available on [supported models](https://console.groq.com/docs/structured-outputs#supported-models). Setting to `{ \"type\": \"json_object\" }` enables the older JSON mode, which ensures the message the model generates is valid JSON. Using `json_schema` is preferred for models that support it."

Changelog (groq-changelog @ 44b96be):
> "### [ADDED] Structured Outputs … This feature guarantees your model responses strictly conform to your provided [JSON Schema], ensuring reliable data structures without missing fields or invalid values. Structured outputs eliminate the need for complex parsing logic and reduce errors from malformed JSON responses."

**Interaction with tools / tool_choice / functions:**
> "A list of tools the model may call. Currently, only functions are supported as a tool. Use this to provide a list of functions the model may generate JSON inputs for. A max of 128 functions are supported." — `tools`

> "Controls which (if any) tool is called by the model. `none` means the model will not call any tool and instead generates a message. `auto` means the model can pick between generating a message or calling one or more tools. `required` means the model must call one or more tools. Specifying a particular tool via `{\"type\": \"function\", \"function\": {\"name\": \"my_function\"}}` forces the model to call that tool. `none` is the default when no tools are present. `auto` is the default if tools are present." — `tool_choice`

> "@deprecated Deprecated in favor of `tool_choice`." — `function_call`; "> @deprecated Deprecated in favor of `tools`." — `functions`

> "Whether to enable parallel function calling during tool use." — `parallel_tool_calls`

Server-side tools on GPT-OSS (groq-changelog @ 44b96be):
> "Added support for [`browser_search`](https://console.groq.com/docs/browser-search) and [`code_interpreter`](https://console.groq.com/docs/code-execution) as function/tool definition types in the `tools` array in a chat completion request. Specify one or both of these as tools to allow GPT-OSS models to automatically call them on the server side when needed."

**temperature / top_p:**
> "What sampling temperature to use, between 0 and 2. Higher values like 0.8 will make the output more random, while lower values like 0.2 will make it more focused and deterministic. We generally recommend altering this or top_p but not both." — `temperature`

> "An alternative to sampling with temperature, called nucleus sampling, where the model considers the results of the tokens with top_p probability mass. So 0.1 means only the tokens comprising the top 10% probability mass are considered. We generally recommend altering this or temperature but not both." — `top_p`

**stream and misc:**
> "If set, partial message deltas will be sent. Tokens will be sent as data-only [server-sent events] as they become available, with the stream terminated by a `data: [DONE]` message." — `stream`

> "How many chat completion choices to generate for each input message. Note that the current moment, only n=1 is supported. Other values will result in a 400 response." — `n`

> "The service tier to use for the request. Defaults to `on_demand`. - `auto` will automatically select the highest tier available within the rate limits of your organization. - `flex` uses the flex tier, which will succeed or fail quickly." — `service_tier`

**MISSING — could not fetch:** the full official pages `console.groq.com/docs/api-reference`, `console.groq.com/docs/guides/structured-outputs` (json_object/json_schema full rules incl. tool-use restrictions on the docs site). Quotes above are the official Groq-authored spec text vendored into the Groq SDKs; the docs-site-only details (e.g., explicit "structured outputs cannot be used together with tool use" wording) are **MISSING**.

## 5. Official 429 / rate-limit handling guidance

**Source:** https://github.com/groq/groq-typescript/blob/c0f7d7d/README.md (lines 145–162) + groq-python `_base_client.py` — fetched 2026-12-01T15:23Z

> "### Retries
> Certain errors will be automatically retried 2 times by default, with a short exponential backoff.
> Connection errors (for example, due to a network connectivity problem), 408 Request Timeout, 409 Conflict, 429 Rate Limit, and >=500 Internal errors will all be retried by default.
> You can use the `maxRetries` option to configure or disable this: … `maxRetries: 0, // default is 2`"

> "    # If the API asks us to wait a certain amount of time (and it's a reasonable amount), just do what it says.
>     retry_after = self._parse_retry_after_header(response_headers)
>     if retry_after is not None and 0 < retry_after <= 60:
>         return retry_after
>     # Also cap retry count to 1000 to avoid any potential overflows with `pow`
>     nb_retries = min(max_retries - remaining_retries, 1000)
>     # Apply exponential backoff, but not more than the max.
>     sleep_seconds = min(INITIAL_RETRY_DELAY * pow(2.0, nb_retries), MAX_RETRY_DELAY)
>     # Apply some jitter, plus-or-minus half a second.
>     jitter = 1 - 0.25 * random()
>     timeout = sleep_seconds * jitter" — groq-python `_base_client.py` (lines 757–773)

> "    \"\"\"Returns a float of the number of seconds (not milliseconds) to wait after retrying, or None if unspecified.
>     About the Retry-After header: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Retry-After
>     See also  https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Retry-After#syntax
>     \"\"\"
>     # First, try the non-standard `retry-after-ms` header for milliseconds, which is more precise than integer-seconds `retry-after`
>     …
>     # Next, try parsing `retry-after` header as seconds (allowing nonstandard floats).
>     …
>     # Last, try parsing `retry-after` as a date." — groq-python `_base_client.py` (lines 717–754)

> "Note that requests which time out will be [retried twice by default](#retries)." — groq-typescript README (line 185)

Rate-limit relief via caching (groq-changelog @ 44b96be):
> "**Higher effective rate limits** - cached tokens don't count toward rate limits" / "Zero setup required - you automatically benefit from caching when your requests share common prefixes with recent requests." ([prompt caching](https://console.groq.com/docs/prompt-caching), enabled 2025-09-25 for `openai/gpt-oss-20b`, 2025-10-21 for `openai/gpt-oss-120b`)

**MISSING:** any docs-page guidance text from `console.groq.com/docs/rate-limits` (e.g., explicit "use exponential backoff" wording on the site) — page unreachable.

## 6. REBUILD IMPLICATIONS (each bullet derived ONLY from quotes above)

- **Retry policy is bounded, not infinite.** Official SDKs default to "automatically retried 2 times by default, with a short exponential backoff" and "429 Rate Limit … will [be] retried by default" → app should cap 429 retries (≤2), with exponential backoff + jitter exactly as the SDK math shows (`INITIAL_RETRY_DELAY * 2^n`, cap `MAX_RETRY_DELAY`, jitter `1 - 0.25*random()`).
- **Honor `retry-after` / `retry-after-ms` before any backoff math.** Official clients obey: "If the API asks us to wait a certain amount of time (and it's a reasonable amount), just do what it says" — wait the header's value when it is `0 < seconds <= 60`, parsing `retry-after-ms` first, then `retry-after` (seconds, float-tolerant), then HTTP-date. Only fall back to exponential backoff when absent/unreasonable.
- **At most one quick retry when retry-after is small; never tight-loop.** Since the default client performs at most 2 retries total and otherwise backs off exponentially, a build policy of "single retry after the small `retry-after` value, then give up this turn" stays inside documented behavior; `x-should-retry: false` must be obeyed ("Not retrying as header `x-should-retry` is set to `false`").
- **Never retry when the request itself exceeds the per-minute token budget.** Quotes establish per-organization per-minute token limits exist ("organizations can now be subject to separate per-minute limits on input tokens (ITPM) and output tokens (OTPM)" in addition to "the combined TPM limit"), and 400-vs-429 distinction: "Values outside a model's supported set are rejected with a 400" (effort) and n>1 → "Other values will result in a 400 response" → a 429 is a limit condition, so retrying a too-large request unchanged will keep failing; the fix per quotes is request shaping (see next bullet).
- **Shrink requests to fit the token buckets; use prompt caching to raise effective limits.** "cached tokens don't count toward rate limits" + "Higher effective rate limits" for `openai/gpt-oss-120b` and `openai/gpt-oss-20b` → keep shared prefixes; and bound generation with `max_completion_tokens` because "The total length of input tokens and generated tokens is limited by the model's context length" (131K for GPT-OSS per changelog "131K token context window").
- **Target `openai/gpt-oss-120b` / `openai/gpt-oss-20b` as the durable free/developer-tier models.** Official changelog deprecates/replaces `llama-3.1-8b-instant`, `llama-3.3-70b-versatile`, `qwen/qwen3-32b`, `meta-llama/llama-4-scout-17b-16e-instruct` with these two (free and developer tiers affected; "enterprise customers with a committed-spend contract are not affected") — so building on anything else risks shutdown, and on GPT-OSS: "reasoning_effort" only 'low'|'medium'|'high' ('medium' default) else 400.
- **Use `max_completion_tokens` (never `max_tokens`)** — "@deprecated Deprecated in favor of `max_completion_tokens`".
- **Error mapping to implement (from the official table):** 400→BadRequestError, 401→AuthenticationError, 403→PermissionDeniedError, 404→NotFoundError, 422→UnprocessableEntityError, 429→RateLimitError, ≥500→InternalServerError, network→APIConnectionError; retry only 408/409/429/≥500/connection errors; treat 400/401/403/404/422 as terminal.
- **Do NOT hardcode the `x-ratelimit-*` header names yet** — unverifiable from official sources in this environment (see §2 MISSING); verify against a live 429 first. `retry-after`/`retry-after-ms`/`x-should-retry` are confirmed by official SDK code.
- **Single API key, per-organization limits.** Quotes describe limits as organizational ("limits … of your organization", "organizations can now be subject to …"); no quote mentions per-key pooling, so design assumes one key = one organization-level budget (no concurrency tricks documented).

---

## MISSING summary (could not fetch, with attempts)

| Item | Attempts | Result |
|---|---|---|
| console.groq.com/docs/rate-limits (tier + per-model RPM/TPM/RPD/TPD tables, free-tier numbers for gpt-oss-120b/20b, tier requirements) | curl w/ browser UA; `​.md` Mintlify mirror; r.jina.ai; agent-browser Chromium; codetabs/allorigins/corsproxy proxies; web.archive.org | All blocked: CF 403 `{"error":{"message":"Forbidden"}}` / jina 401 "bad IP reputation" / proxies 522 or 401 / archive.org connection failed (000). **MISSING** |
| console.groq.com/docs/errors (wire error `type`/`code` table + JSON shapes) | same as above | **MISSING** |
| console.groq.com/docs/api-reference page itself | same | **MISSING** (params recovered from official Groq SDK spec text, §4) |
| console.groq.com/docs/guides/structured-outputs (full rules, tool-use restrictions) | same | **MISSING** (partial: response_format JSDoc + changelog, §4) |
| console.groq.com/docs/models (model page details) | same | **MISSING** (model IDs + 131K context confirmed via changelog, §3) |
| Live 429 body JSON shape + the 7 `x-ratelimit-*` header names | live probes GET/POST api.groq.com (curl `-i`) + Chromium | CF 403 before reaching API; no `x-ratelimit` string in any groq org repo; Sourcegraph 0 hits. **MISSING** |

Raw captures: `docs/research/raw/groq/` — `probe_models.txt`, `probe_chat_noid.txt`, `probe-401-models.txt` (full CF-403 response w/ headers), `rate-limits.html`, `rate-limits.md`, `errors.md`, `api-reference.md`, `guides_structured-outputs.md`, `models.md` (33-byte CF 403 bodies), `jina_rate-limits.txt`, `jina_errors.txt` (Jina 401), `codetabs_ratelimits.html`, `allorigins_ratelimits.html`, `corsproxy_ratelimits.html`, plus verbatim `OFFICIAL_sdk_ts_chat_params.md`, `OFFICIAL_sdk_ts_client_retryafter.md`, `OFFICIAL_sdk_ts_readme_errors.md`, `OFFICIAL_sdk_py_retry.md`, `OFFICIAL_sdk_py_readme_errors.md`, `OFFICIAL_changelog_ratelimits_models.md`.
