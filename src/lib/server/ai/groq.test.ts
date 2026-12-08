import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_MODELS, PAPER_MODELS, VOICE_MODELS } from "@/lib/api";
import {
  GROQ_API_URL,
  GROQ_PAPER_MODEL,
  GroqApiError,
  computeGroqRetryDelayMs,
  extractGroqApiKeyFromRequest,
  extractGroqToolsSummary,
  formatGroqErrorMessage,
  isGroqPaperModel,
  isRetryableGroqError,
  mapGroqReasoningEffort,
  parseGroqHttpError,
  parseGroqRetryAfterMs,
  resolveGroqServerApiKey,
  sanitizeGroqApiKey,
  streamGroqChatCompletion,
  testGroqKeyPing,
} from "./groq";
import { ALLOWED_CHAT_MODELS, formatAiError } from "./models";

function sseResponse(lines: string[], status = 200, headers?: Record<string, string>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(`${line}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/event-stream",
      ...(headers || {}),
    },
  });
}

test("openai/gpt-oss-120b is strictly scoped to paper generation (never chat or voice)", () => {
  assert.equal(GROQ_PAPER_MODEL, "openai/gpt-oss-120b");
  assert.equal(isGroqPaperModel("openai/gpt-oss-120b"), true);
  assert.equal(isGroqPaperModel("gemini-4-hydrogen"), false);

  assert.equal(
    PAPER_MODELS.some((m) => m.id === "openai/gpt-oss-120b"),
    true,
    "PAPER_MODELS must expose Groq GPT-OSS 120B"
  );
  assert.equal(
    CHAT_MODELS.some((m) => m.id === "openai/gpt-oss-120b"),
    false,
    "CHAT_MODELS must NOT expose Groq GPT-OSS 120B"
  );
  assert.equal(
    VOICE_MODELS.some((m) => m.id === "openai/gpt-oss-120b"),
    false,
    "VOICE_MODELS must NOT expose Groq GPT-OSS 120B"
  );
  assert.equal(
    ALLOWED_CHAT_MODELS.has("openai/gpt-oss-120b"),
    false,
    "ALLOWED_CHAT_MODELS must exclude Groq GPT-OSS 120B"
  );
});

test("Groq API key sanitization and request/env resolution behave securely", () => {
  assert.equal(sanitizeGroqApiKey(""), "");
  assert.equal(sanitizeGroqApiKey("short"), "");
  assert.equal(sanitizeGroqApiKey("gsk_has whitespace inside key 12345"), "");
  assert.equal(
    sanitizeGroqApiKey("  gsk_ValidGroqSecretKey1234567890\r\n "),
    "gsk_ValidGroqSecretKey1234567890"
  );

  const req = new Request("https://example.com/api/compose", {
    headers: { "x-groq-key": "gsk_HeaderGroqKey_1234567890abcdef" },
  });
  assert.equal(extractGroqApiKeyFromRequest(req), "gsk_HeaderGroqKey_1234567890abcdef");

  const prev = process.env.GROQ_API_KEY;
  try {
    process.env.GROQ_API_KEY = "gsk_ServerEnvGroqKey_1234567890abcd";
    assert.equal(resolveGroqServerApiKey(), "gsk_ServerEnvGroqKey_1234567890abcd");
    assert.equal(
      resolveGroqServerApiKey("gsk_ClientOverrideKey_1234567890abc"),
      "gsk_ClientOverrideKey_1234567890abc"
    );
  } finally {
    if (prev === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prev;
  }
});

test("mapGroqReasoningEffort clamps exclusively to low | medium | high", () => {
  assert.equal(mapGroqReasoningEffort("minimal"), "low");
  assert.equal(mapGroqReasoningEffort("low"), "low");
  assert.equal(mapGroqReasoningEffort("medium"), "medium");
  assert.equal(mapGroqReasoningEffort("high"), "high");
  assert.equal(mapGroqReasoningEffort("xhigh"), "high");
  assert.equal(mapGroqReasoningEffort("auto"), "high");
  assert.equal(mapGroqReasoningEffort(undefined), "high");
});

test("parseGroqRetryAfterMs and retry policy honor Groq SDK headers and error rules", async () => {
  // retry-after-ms takes precedence over retry-after when both exist (0 < delay <= 60s)
  const hBoth = new Headers({ "retry-after-ms": "2500.4", "retry-after": "19" });
  assert.equal(parseGroqRetryAfterMs(hBoth), 2501);

  const hSec = new Headers({ "retry-after": "14" });
  assert.equal(parseGroqRetryAfterMs(hSec), 14000);

  const hTooLong = new Headers({ "retry-after": "120" });
  assert.equal(parseGroqRetryAfterMs(hTooLong), undefined);

  // x-should-retry: false halts retries even on 503/429
  const resStop = new Response(JSON.stringify({ error: { message: "Overloaded" } }), {
    status: 503,
    headers: { "x-should-retry": "false" },
  });
  const errStop = await parseGroqHttpError(resStop);
  assert.equal(isRetryableGroqError(errStop), false);

  // Daily TPD/RPD 429 fails fast
  const daily429 = new GroqApiError("Rate limit reached on tokens per day (TPD)", {
    status: 429,
    code: "rate_limit_exceeded",
  });
  assert.equal(isRetryableGroqError(daily429), false);

  // Per-minute RPM 429 is retryable and uses server delay first
  const rpm429 = new GroqApiError("Rate limit reached on requests per minute (RPM)", {
    status: 429,
    retryAfterMs: 4200,
  });
  assert.equal(isRetryableGroqError(rpm429), true);
  assert.equal(computeGroqRetryDelayMs(1, rpm429), 4200);

  // formatAiError delegates GroqApiError cleanly without Gemini wording
  assert.match(formatAiError(daily429), /Groq daily quota reached/i);
  assert.match(
    formatGroqErrorMessage({ status: 401, message: "Invalid API Key" }),
    /Groq API key was rejected/i
  );
});

test("streamGroqChatCompletion sends valid GPT-OSS 120B payload, merges streamed tools, and handles retries", async () => {
  const capturedBodies: Array<Record<string, unknown>> = [];
  const thoughts: string[] = [];
  const tokens: string[] = [];
  const toolsSeen: string[] = [];
  const recordedDelays: number[] = [];
  let attemptCount = 0;

  const mockFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), GROQ_API_URL);
    const body = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
    capturedBodies.push(body);
    attemptCount++;

    if (attemptCount === 1) {
      return new Response(
        JSON.stringify({ error: { message: "Rate limit RPM", code: "rate_limit_exceeded" } }),
        {
          status: 429,
          headers: { "retry-after-ms": "1200" },
        }
      );
    }

    return sseResponse([
      'data: {"choices":[{"delta":{"reasoning":"Checking Sindhi Class 10 BSEK pattern...","executed_tools":[{"index":0,"type":"browser_search","arguments":"{\\"query\\":\\""}]}}]}',
      'data: {"choices":[{"delta":{"executed_tools":[{"index":0,"arguments":"BSEK Class 10 Sindhi paper 2026\\"}"}]}}]}',
      'data: {"choices":[{"delta":{"executed_tools":[{"index":0,"type":"browser_search","search_results":{"results":[{"title":"BSEK Sindhi Model Paper","url":"https://bsek.edu.pk/sindhi-10"}]}}]}}]}',
      'data: {"choices":[{"delta":{"executed_tools":[{"index":1,"type":"code_interpreter","arguments":"{\\"code\\":\\"print(15+30+30)\\"}","output":"75"}]}}]}',
      'data: {"choices":[{"delta":{"content":"Verified BSEK syllabus. ","annotations":[{"type":"url_citation","url_citation":{"url":"https://taleem360.com/class-10-sindhi","title":"Taleem360 Class 10 Sindhi"}}]}}]}',
      'data: {"choices":[{"delta":{"content":"<document_artifact id=\\"doc_1\\" title=\\"Sindhi Class 10\\"><div class=\\"page\\">Paper</div></document_artifact>"}}]}',
      "data: [DONE]",
    ]);
  };

  const res = await streamGroqChatCompletion({
    apiKey: "gsk_TestGroqStreamKey_1234567890",
    messages: [
      { role: "system", content: "System" },
      { role: "user", content: "Make Sindhi paper" },
    ],
    reasoningEffort: "high",
    tools: [{ type: "browser_search" }, { type: "code_interpreter" }],
    fetchFn: mockFetch,
    sleepFn: async (ms) => {
      recordedDelays.push(ms);
    },
    onThinking: (d) => thoughts.push(d),
    onToken: (d) => tokens.push(d),
    onToolActivity: (t) => toolsSeen.push(t),
  });

  assert.equal(attemptCount, 2);
  assert.deepEqual(recordedDelays, [1200]);
  assert.equal(res.retriesExecuted, 1);

  const sent = capturedBodies[0];
  assert.equal(sent.model, "openai/gpt-oss-120b");
  assert.equal(sent.temperature, 0.39);
  assert.equal(sent.max_completion_tokens, 65536);
  assert.equal(sent.top_p, 1);
  assert.equal(sent.stream, true);
  assert.equal(sent.reasoning_effort, "high");
  assert.equal(sent.stop, null);
  assert.equal("max_tokens" in sent, false);
  assert.equal("response_format" in sent, false);
  assert.deepEqual(sent.tools, [{ type: "browser_search" }, { type: "code_interpreter" }]);

  assert.equal(thoughts.join(""), "Checking Sindhi Class 10 BSEK pattern...");
  assert.match(res.fullText, /<document_artifact/);
  assert.deepEqual(toolsSeen, ["browser_search", "code_interpreter"]);

  const summary = extractGroqToolsSummary({
    executedTools: res.executedTools,
    annotations: res.annotations,
    fallbackQuery: "BSEK Class 10 Sindhi",
  });
  assert.deepEqual(summary.grounding.queries, ["BSEK Class 10 Sindhi paper 2026"]);
  assert.equal(summary.grounding.citations.length, 2);
  assert.equal(summary.codeExec.ran, true);
  assert.equal(summary.codeExec.output, "75");
});

test("testGroqKeyPing returns ok on valid response and clear diagnostics on 401", async () => {
  const missing = await testGroqKeyPing("");
  assert.equal(missing.ok, false);
  assert.equal(missing.status_code, 401);

  const okRes = await testGroqKeyPing("gsk_ValidPingKey_1234567890abcd", async () => {
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "ENGINE_OK" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.model, "openai/gpt-oss-120b");
  assert.equal(okRes.reply, "ENGINE_OK");

  const badRes = await testGroqKeyPing("gsk_InvalidPingKey_1234567890ab", async () => {
    return new Response(
      JSON.stringify({ error: { message: "Invalid API Key", code: "invalid_api_key" } }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.status_code, 401);
  assert.match(badRes.error || "", /Groq API key was rejected/i);
});
