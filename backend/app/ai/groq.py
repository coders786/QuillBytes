"""app/ai/groq.py — the Groq transport (OpenAI-compatible chat completions,
one call, exact error mapping).

Every rule below is quoted in docs/research/groq-api.md (official Groq SDK
spec, fetched 2026-12-01):

  - max_completion_tokens ONLY ("@deprecated Deprecated in favor of
    max_completion_tokens" — max_tokens is never sent).
  - temperature OR top_p, never both ("We generally recommend altering this
    or top_p but not both") — this client sends temperature only.
  - reasoning_effort for GPT-OSS: 'low'|'medium'|'high', 'medium' default;
    out-of-set -> 400 (catalog.resolve_reasoning_effort guards this).
  - response_format {"type":"json_object"} = documented JSON mode;
    json_schema is "only available on supported models" and its tool-use
    interaction is registered MISSING — json_object is the safe choice.
  - Server-side tools on GPT-OSS: {"type":"browser_search"} and
    {"type":"code_interpreter"} ride the tools array (official changelog).
  - Error table: 400 BadRequest / 401 Authentication / 403 PermissionDenied
    / 404 NotFound / 422 UnprocessableEntity / 429 RateLimit / >=500 Internal
    / network APIConnection.
  - retry-after / retry-after-ms are the confirmed header names; the
    x-ratelimit-* names are registered MISSING and are NOT hardcoded.
  - x-should-retry: false is obeyed (the SDK's own law) — such responses
    are raised as terminal, never handed to the retry policy.

NO key pools, NO same-model sleep loops, NO silent model hops. One call;
the caller may wrap it in app/ai/retry.call_with_single_retry for the
documented transient classes.
"""
from __future__ import annotations

import json
from typing import Any, Dict, List, Optional

import httpx

from app.ai.errors import AIError, error_from_response, KIND_PARSE
from app.config import settings

TOOL_BROWSER_SEARCH = {"type": "browser_search"}
TOOL_CODE_INTERPRETER = {"type": "code_interpreter"}


def _should_retry_header_false(headers: Any) -> bool:
    """Official SDK law: "If the server explicitly says whether or not to
    retry, obey." Returns True only when x-should-retry is literally false."""
    try:
        return str(headers.get("x-should-retry", "")).lower() == "false"
    except Exception:  # noqa: BLE001
        return False


def groq_chat(
    *,
    key: str,
    model: str,
    messages: List[Dict[str, str]],
    temperature: Optional[float] = None,
    max_completion_tokens: Optional[int] = None,
    reasoning_effort: Optional[str] = None,
    response_json: bool = False,
    tools: Optional[List[Dict[str, str]]] = None,
    timeout_s: Optional[int] = None,
) -> str:
    """ONE chat-completion call -> the assistant message text. Raises AIError
    classified per the documented table. The raw provider message rides the
    AIError verbatim (flattened) so the UI can show the real reason."""
    url = f"{settings.GROQ_BASE_URL.rstrip('/')}/chat/completions"
    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
        "stream": False,
    }
    if temperature is not None:
        payload["temperature"] = temperature
    if max_completion_tokens is not None:
        payload["max_completion_tokens"] = max_completion_tokens
    if reasoning_effort:
        payload["reasoning_effort"] = reasoning_effort
    if response_json:
        payload["response_format"] = {"type": "json_object"}
    if tools:
        payload["tools"] = tools

    try:
        resp = httpx.post(
            url,
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=float(timeout_s if timeout_s else settings.GROQ_TIMEOUT_S),
        )
    except httpx.TimeoutException as exc:
        raise AIError(
            f"Groq did not answer within {timeout_s or settings.GROQ_TIMEOUT_S}s "
            f"(timeout) — the call ended, nothing was retried blindly: {type(exc).__name__}",
            provider="groq",
            kind="timeout",
            model=model,
        ) from exc
    except httpx.TransportError as exc:
        raise AIError(
            f"the wire to Groq failed before an answer: {type(exc).__name__}: {exc}",
            provider="groq",
            kind="network",
            model=model,
        ) from exc

    if resp.status_code >= 400:
        err = error_from_response(
            "groq", resp.status_code, resp.text[:600], headers=resp.headers, model=model
        )
        if _should_retry_header_false(resp.headers):
            # The server explicitly said do-not-retry: make it terminal even
            # for a 429 shape (official SDK behavior, quoted in the fact sheet).
            err.kind = "bad_request" if err.kind in ("rate_velocity", "rate_daily") else err.kind
            err.retry_after_s = None
        raise err

    try:
        data = resp.json()
        content = data["choices"][0]["message"]["content"]
    except Exception as exc:  # noqa: BLE001 — provider answered, output unusable
        snippet = (resp.text or "")[:300]
        raise AIError(
            f"Groq answered HTTP 200 but the body had no usable message: {type(exc).__name__}",
            provider="groq",
            kind=KIND_PARSE,
            model=model,
        ) from exc
    return content if isinstance(content, str) else json.dumps(content)
