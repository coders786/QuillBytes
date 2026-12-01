# VERBATIM EXCERPT — groq/groq-changelog @ 44b96be (2026-11-16) CHANGELOG.md — rate-limit / model / structured-output sections
# Source: https://github.com/groq/groq-changelog/blob/44b96be/CHANGELOG.md (lines 42-60, 223-251, 407-470, 475-510)
# Captured: 2026-12-01T15:23:10Z via git clone --depth 1 https://github.com/groq/groq-changelog
### [ADDED] Input and Output Token Rate Limits (ITPM / OTPM)

In addition to the combined TPM limit, organizations can now be subject to separate per-minute limits on input tokens (ITPM) and output tokens (OTPM). If these limits are configured on your account, your TPM value on the [Limits page](https://console.groq.com/settings/limits) shows an **"X in / Y out"** breakdown on hover. See the [rate limits docs](https://console.groq.com/docs/rate-limits) for details.


### [DEPRECATED] Llama 3.1 8B Instant and Llama 3.3 70B Versatile

On June 17, 2026, we announced the deprecation of `llama-3.1-8b-instant` and `llama-3.3-70b-versatile`, with a shutdown date of **August 16, 2026**. We recommend migrating to [`openai/gpt-oss-20b`](https://console.groq.com/docs/model/openai/gpt-oss-20b) (for Llama 3.1 8B Instant) and [`openai/gpt-oss-120b`](https://console.groq.com/docs/model/openai/gpt-oss-120b) (for Llama 3.3 70B Versatile) before the shutdown date. This deprecation applies to free and developer-tier usage; enterprise customers with a committed-spend contract are not affected. See the [deprecations page](https://console.groq.com/docs/deprecations) for details.


### [REMOVED] Qwen 3 32B and Llama 4 Scout 17B

`qwen/qwen3-32b` and `meta-llama/llama-4-scout-17b-16e-instruct` were shut down on July 17, 2026, following the June 17, 2026 deprecation announcement. The recommended replacement for both is [`openai/gpt-oss-120b`](https://console.groq.com/docs/model/openai/gpt-oss-120b). This applies to free and developer-tier usage; enterprise customers with a committed-spend contract are not affected. See the [deprecations page](https://console.groq.com/docs/deprecations) for details.


### [REMOVED] Compound browser_automation Tool

The built-in `browser_automation` tool for [Compound](https://console.groq.com/docs/compound/systems/compound) systems has been retired. To automate full browser sessions, use the [Anchor Browser integration](https://console.groq.com/docs/anchorbrowser). Compound itself was decommissioned on September 21, 2026; see the September 2026 section above.

### [ADDED] Prompt Caching Enabled for GPT-OSS 120B

Automatic prompt caching is now live for [openai/gpt-oss-120b](https://console.groq.com/docs/model/openai/gpt-oss-120b). Cache hits automatically provide:
- **50% cost savings** on cached input tokens ($0.075/M vs $0.15/M)
- **Lower latency** through reused computation
- **Higher effective rate limits** - cached tokens don't count toward rate limits

Zero setup required - you automatically benefit from caching when your requests share common prefixes with recent requests. [Learn more about prompt caching](https://console.groq.com/docs/prompt-caching).

### [CHANGED] Python SDK v0.33.0, TypeScript SDK v0.34.0

The Python SDK has been updated to v0.33.0 and the TypeScript SDK has been updated to v0.34.0.

**Key Changes:**
- Improved prompt caching support
- Added annotation/citation support to chat completion messages and streamed deltas


## 2025-09-25 (Python SDK v0.31.1, TypeScript SDK v0.32.0)

### [ADDED] Prompt Caching Enabled for GPT-OSS 20B

Automatic prompt caching is now live for [openai/gpt-oss-20b](https://console.groq.com/docs/model/openai/gpt-oss-20b). Cache hits automatically provide:
- **50% cost savings** on cached input tokens ($0.037/M vs $0.075/M)
- **Lower latency** through reused computation
- **Automatic prefix matching** for seamless cache utilization

Zero setup required - you automatically benefit from caching when your requests share common prefixes with recent requests. [Learn more about prompt caching](https://console.groq.com/docs/prompt-caching).

### [ADDED] OpenAI GPT-OSS 20B & OpenAI GPT-OSS 120B

[GPT-OSS 20B](https://console.groq.com/docs/model/openai/gpt-oss-20b) and [GPT-OSS 120B](https://console.groq.com/docs/model/openai/gpt-oss-120b) are OpenAI's open-source state-of-the-art Mixture-of-Experts (MoE) language models that perform as well as their frontier o4-mini and o3-mini models. They have [reasoning](https://console.groq.com/docs/reasoning) capabilities, built-in [browser search](https://console.groq.com/docs/browser-search) and [code execution](https://console.groq.com/docs/code-execution), and support for [structured outputs](https://console.groq.com/docs/structured-outputs). 

**Key Features:**
- 131K token context window
- 32K max output tokens
- Running at ~1000+ TPS and ~500+ TPS respectively
- MoE architecture with 32 and 128 experts respectively
- Surpasses OpenAI's o4-mini on many benchmarks
- Built in [browser search](https://console.groq.com/docs/browser-search) and [code execution](https://console.groq.com/docs/code-execution)

**Performance Metrics ([20B](https://console.groq.com/docs/model/openai/gpt-oss-20b)):**
- 85.3% MMLU (General Reasoning)
- 60.7% SWE-Bench Verified (Coding)
- 98.7% AIME 2025 (Math with tools)
- 75.7% average MMMLU (Multilingual)

**Performance Metrics ([120B](https://console.groq.com/docs/model/openai/gpt-oss-120b)):**
- 90.0% MMLU (General Reasoning)
- 62.4% SWE-Bench Verified (Coding)
- 57.6% HealthBench Realistic (Health)
- 81.3% average MMMLU (Multilingual)

**Example Usage:**
```curl
curl https://api.groq.com/openai/v1/chat/completions \
  -H "Authorization: Bearer $GROQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "openai/gpt-oss-20b",
    "messages": [
      {
        "role": "user",
        "content": "Explain why fast inference is critical for reasoning models"
      }
    ]
  }'
```

### [ADDED] Responses API (Beta)

[Groq's Responses API](https://console.groq.com/docs/responses-api) is fully compatible with OpenAI's Responses API, making it easy to integrate advanced conversational AI capabilities into your applications. The [Responses API](https://console.groq.com/docs/responses-api) supports both text and image inputs while producing text outputs, stateful conversations, and function calling to connect with external systems.

This feature is in beta right now - please let us know your feedback on our [Community Forum](https://community.groq.com/)!

**Example Usage:**
```curl
curl https://api.groq.com/openai/v1/responses \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $GROQ_API_KEY" \
  -d '{
    "model": "llama-3.3-70b-versatile",
    "input": "Tell me a fun fact about the moon in one sentence."
  }'
```

### [CHANGED] Python SDK v0.31.0, TypeScript SDK v0.30.0

The Python SDK has been updated to v0.30.0 and the Typescript SDK has been updated to v0.27.0.

**Key Changes:**
 - Added support for `high`, `medium`, and `low` options for `reasoning_effort` when using GPT-OSS models to control their reasoning output. [Learn more about how to use these options to control reasoning tokens.](https://console.groq.com/docs/reasoning#reasoning-effort)
 - Added support for [`browser_search`](https://console.groq.com/docs/browser-search) and [`code_interpreter`](https://console.groq.com/docs/code-execution) as function/tool definition types in the `tools` array in a chat completion request. Specify one or both of these as tools to allow GPT-OSS models to automatically call them on the server side when needed.
### [ADDED] Structured Outputs

Groq now supports [structured outputs](https://console.groq.com/docs/structured-outputs) with JSON schema output for the following models: 
 - [`moonshotai/kimi-k2-instruct`](https://console.groq.com/docs/model/moonshotai/kimi-k2-instruct)
 - [`meta-llama/llama-4-maverick-17b-128e-instruct`](https://console.groq.com/docs/model/meta-llama/llama-4-maverick-17b-128e-instruct)
 - [`meta-llama/llama-4-scout-17b-16e-instruct`](https://console.groq.com/docs/model/meta-llama/llama-4-scout-17b-16e-instruct)
 
This feature guarantees your model responses strictly conform to your provided [JSON Schema](https://json-schema.org/overview/what-is-jsonschema), ensuring reliable data structures without missing fields or invalid values. Structured outputs eliminate the need for complex parsing logic and reduce errors from malformed JSON responses.

**Key Benefits:**
- **Guaranteed Compliance**: Responses always match your exact schema specifications
- **Type Safety**: Eliminates parsing errors and unexpected data types
- **Developer Experience**: No need to prompt engineer for format adherence


**Example Usage:**
```curl
curl https://api.groq.com/openai/v1/chat/completions \
  -H "Authorization: Bearer $GROQ_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "moonshotai/kimi-k2-instruct",
    "messages": [
      {
        "role": "system",
        "content": "Extract product review information from the text."
      },
      {
        "role": "user",
        "content": "I bought the UltraSound Headphones last week and I'\''m really impressed! The noise cancellation is amazing and the battery lasts all day. Sound quality is crisp and clear. I'\''d give it 4.5 out of 5 stars."
      }
    ],
    "response_format": {
      "type": "json_schema",
      "json_schema": {
        "name": "product_review",
