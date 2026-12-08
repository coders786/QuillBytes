import test from "node:test";
import assert from "node:assert/strict";
import { MediaResolution, ThinkingLevel } from "@google/genai";
import {
  MODELS,
  buildSmartConfig,
  classifyTurnComplexity,
  computeIncrementingRetryDelayMs,
  detectTurnCapabilitiesNeeded,
  extractApiKeyFromRequest,
  extractQuotaDetails,
  extractStatusCode,
  formatAiError,
  generateWithModelFallback,
  getStageLiteSampling,
  isGemini4Model,
  isHardQuotaExhausted,
  isRetryableAiError,
  isThinkingSupportedModel,
  parseDataUrl,
  resolveModelId,
  resolveServerApiKey,
  resolveThinkingLevel,
  sanitizeApiKey,
  sanitizeConfigForModel,
  selectSmartModel,
  selectSmartThinking,
  streamWithModelFallback,
  stripBuiltInTools,
  stripSearchTools,
} from "./models";

test("MODELS defines strictly valid SDK model IDs", () => {
  assert.equal(MODELS.PRIMARY, "gemini-4-hydrogen");
  assert.equal(MODELS.FAST_LITE, "gemini-3.1-flash-lite");
  assert.equal(MODELS.SEARCH_LITE, "gemini-2.5-flash-lite");
  assert.equal(MODELS.VISION_OCR_GROUNDING, "gemini-3.1-flash-lite");
  assert.equal(MODELS.ORCHESTRATOR, "gemini-3.1-flash-lite");
  assert.equal(MODELS.LIVE_PRIMARY, "gemini-3.1-flash-live-preview");
  assert.equal(MODELS.LIVE_FALLBACK, "gemini-3.8-live");
  assert.equal(MODELS.TRANSCRIBE, "gemini-3.5-transcribe");
  assert.equal(MODELS.TTS, "gemini-3.8-flash-lite-tts");
});

test("detectTurnCapabilitiesNeeded identifies search, URLs, and code execution triggers", () => {
  const caps = detectTurnCapabilitiesNeeded(
    "Verify BSEK 2026 Class 9 Islamiat syllabus from https://bsek.edu.pk/syllabus and calculate total marks breakdown"
  );
  assert.equal(caps.needsSearch, true);
  assert.equal(caps.needsCode, true);
  assert.deepEqual(caps.urls, ["https://bsek.edu.pk/syllabus"]);

  const simple = detectTurnCapabilitiesNeeded("bold the heading");
  assert.equal(simple.needsSearch, false);
  assert.equal(simple.needsCode, false);
  assert.equal(simple.urls.length, 0);
});

test("classifyTurnComplexity and selectSmartModel route every stage with optimal model, params & thinking", () => {
  assert.equal(
    classifyTurnComplexity({ text: "ok thanks", hasExistingDoc: true }),
    "simple"
  );
  assert.equal(
    classifyTurnComplexity({ text: "make a Class 9 Physics midterm exam", needsSearch: true }),
    "complex"
  );

  // Simple quick edit on existing doc routes to 3.1 Flash-Lite with low/minimal thinking & balanced sampling
  const quickPatch = selectSmartModel({
    text: "make the title bold",
    hasExistingDoc: true,
    stage: "quick_edit",
  });
  assert.equal(quickPatch.model, "gemini-3.1-flash-lite");
  assert.equal(quickPatch.thinkingLevel, ThinkingLevel.MINIMAL);
  assert.equal(quickPatch.liteSampling.temperature, 0.25);

  // Candidate JSON extraction routes to 3.1 Flash-Lite with MINIMAL thinking & deterministic seed
  const extractPick = selectSmartModel({
    text: "extract key questions",
    stage: "candidate_extract",
  });
  assert.equal(extractPick.model, "gemini-3.1-flash-lite");
  assert.equal(extractPick.thinkingLevel, ThinkingLevel.MINIMAL);
  assert.equal(extractPick.seed, 2026);
  assert.equal(extractPick.includeThoughts, false);
  assert.equal(extractPick.liteSampling.temperature, 0.1);

  // Simple conversational message routes to 3.1 Flash-Lite
  const simpleOrch = selectSmartModel({
    text: "salam, help",
    hasExistingDoc: false,
    stage: "orchestrate",
  });
  assert.equal(simpleOrch.model, "gemini-3.1-flash-lite");

  // Vision OCR routes free-tier-first to 3.1 Flash-Lite with MediaResolution HIGH for OCR
  const ocrPick = selectSmartModel({
    text: "digitize this handwritten urdu page",
    isOcr: true,
    stage: "vision_ocr",
  });
  assert.equal(ocrPick.model, "gemini-3.1-flash-lite");
  assert.equal(ocrPick.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);
  assert.equal(ocrPick.thinkingLevel, ThinkingLevel.HIGH);
  assert.equal(ocrPick.includeThoughts, true);

  // Search stages route to verified free-tier gemini-2.5-flash-lite
  const searchPick = selectSmartModel({
    text: "search bsek class 9 islamiat past papers",
    useSearch: true,
    stage: "research_primary",
  });
  assert.equal(searchPick.model, "gemini-2.5-flash-lite");
  assert.equal(searchPick.fallbackChain[0], "gemini-2.5-flash-lite");

  // Free-tier-first routing: scheme drafting and orchestration use 3.1 Flash-Lite by default
  const schemePick = selectSmartModel({
    text: "make islamiat paper bsek 2026 75 marks importants only",
    language: "urdu",
    useSearch: true,
    useCodeExecution: false,
    stage: "scheme_draft",
  });
  assert.equal(schemePick.model, "gemini-3.1-flash-lite");
  assert.equal(schemePick.thinkingLevel, ThinkingLevel.HIGH);
  assert.equal(schemePick.fallbackChain[0], "gemini-3.1-flash-lite");
  assert.ok(schemePick.fallbackChain.includes("gemini-4-hydrogen"));

  // Explicit Gemini 4 Hydrogen request with "xhigh" caps to HIGH first (never XHIGH on the first call)
  const xhighG4 = selectSmartModel({
    text: "make islamiat paper bsek",
    requestedPaperModel: "gemini-4-hydrogen",
    requestedThinkingLevel: "xhigh",
    stage: "scheme_draft",
  });
  assert.equal(xhighG4.model, "gemini-4-hydrogen");
  assert.equal(xhighG4.thinkingLevel, ThinkingLevel.HIGH);

  // Clean simple English HTML compile can leverage Flash-Lite with deterministic precision seed
  const fastCompile = selectSmartModel({
    text: "Notice for winter uniform",
    language: "english",
    stage: "html_compile",
  });
  assert.equal(fastCompile.model, "gemini-3.1-flash-lite");
  assert.equal(fastCompile.seed, 2026);
  assert.equal(fastCompile.includeThoughts, false);

  // Explicit override works when valid
  const explicit = selectSmartModel({
    requestedChatModel: "gemini-3.1-flash-lite",
    text: "standard message",
    stage: "orchestrate",
  });
  assert.equal(explicit.model, "gemini-3.1-flash-lite");
});

test("selectSmartThinking calibrates depth per stage and respects explicit overrides cleanly", () => {
  const autoScheme = selectSmartThinking({
    stage: "scheme_draft",
    complexity: "complex",
    model: MODELS.PRIMARY,
  });
  assert.equal(autoScheme.thinkingLevel, ThinkingLevel.HIGH);
  assert.equal(autoScheme.includeThoughts, true);

  const autoCompile = selectSmartThinking({
    stage: "html_compile",
    complexity: "standard",
    model: MODELS.PRIMARY,
  });
  assert.equal(autoCompile.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(autoCompile.includeThoughts, false);

  const forcedMinimalOnG4 = selectSmartThinking({
    stage: "scheme_draft",
    complexity: "complex",
    model: MODELS.PRIMARY,
    requestedThinkingLevel: "minimal",
  });
  // Gemini 4 never accepts MINIMAL, safely upgrades to LOW
  assert.equal(forcedMinimalOnG4.thinkingLevel, ThinkingLevel.LOW);

  const forcedXhighOnLite = selectSmartThinking({
    stage: "scheme_draft",
    complexity: "complex",
    model: MODELS.FAST_LITE,
    requestedThinkingLevel: "xhigh",
  });
  // Flash-Lite safely clamps XHIGH to HIGH
  assert.equal(forcedXhighOnLite.thinkingLevel, ThinkingLevel.HIGH);
});

test("resolveModelId validates allowed models and falls back cleanly", () => {
  assert.equal(resolveModelId("gemini-4-hydrogen"), "gemini-4-hydrogen");
  assert.equal(resolveModelId("gemini-3.1-flash-lite"), "gemini-3.1-flash-lite");
  assert.equal(resolveModelId("gemini-3.5-flash"), MODELS.PRIMARY);
  assert.equal(resolveModelId("gemini-3.5-flash-lite"), "gemini-3.5-flash-lite");
  assert.equal(resolveModelId("gemini-3.6-flash"), "gemini-3.6-flash");
  assert.equal(resolveModelId("gemini-3.7-flash"), MODELS.PRIMARY);
  assert.equal(resolveModelId("gemini-3.8-flash"), "gemini-3.8-flash");
  assert.equal(resolveModelId("gemini-2.5-flash-lite"), "gemini-2.5-flash-lite");
  assert.equal(resolveModelId("gemini-1.5-flash"), MODELS.PRIMARY);
  assert.equal(resolveModelId("unknown-model", MODELS.FAST_LITE), MODELS.FAST_LITE);
});

test("buildSmartConfig and sanitizeConfigForModel enforce SDK parameter boundaries per model", () => {
  assert.equal(isGemini4Model("gemini-4-hydrogen"), true);
  assert.equal(isGemini4Model("gemini-3.1-flash-lite"), false);
  assert.equal(isThinkingSupportedModel("gemini-4-hydrogen"), true);
  assert.equal(isThinkingSupportedModel("gemini-3.1-flash-lite"), true);

  const g4Selection = selectSmartModel({
    stage: "vision_qa_inspect",
    isOcr: true,
    requestedPaperModel: "gemini-4-hydrogen",
    text: "inspect screenshot",
  });
  const g4Config = buildSmartConfig(g4Selection, { systemInstruction: "Audit layout" });
  assert.equal("temperature" in g4Config, false);
  assert.equal("topP" in g4Config, false);
  assert.equal(g4Config.seed, 2026);
  assert.equal(g4Config.mediaResolution, MediaResolution.MEDIA_RESOLUTION_HIGH);

  const sanitizedG4 = sanitizeConfigForModel("gemini-4-hydrogen", {
    temperature: 0.7,
    topP: 0.9,
    topK: 40,
    candidateCount: 1,
    maxOutputTokens: 2048,
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    systemInstruction: "Be concise.",
  });

  assert.ok(sanitizedG4);
  assert.equal("temperature" in sanitizedG4, false);
  assert.equal("topP" in sanitizedG4, false);
  assert.equal("topK" in sanitizedG4, false);
  assert.equal("candidateCount" in sanitizedG4, false);
  assert.equal("maxOutputTokens" in sanitizedG4, false);
  assert.ok(sanitizedG4.thinkingConfig);
  assert.equal(sanitizedG4.systemInstruction, "Be concise.");

  // Flash-Lite gets stage-calibrated sampling parameters automatically when sanitized with stage
  const sanitizedLite = sanitizeConfigForModel(
    "gemini-3.1-flash-lite",
    { thinkingConfig: { thinkingLevel: ThinkingLevel.XHIGH } },
    { stage: "html_compile" }
  );
  const { liteSampling } = getStageLiteSampling("html_compile");
  assert.equal(sanitizedLite?.temperature, liteSampling.temperature);
  assert.equal(sanitizedLite?.topP, liteSampling.topP);
  assert.equal(sanitizedLite?.seed, 2026);
  assert.equal(
    (sanitizedLite?.thinkingConfig as Record<string, unknown>)?.thinkingLevel,
    ThinkingLevel.HIGH
  );

  // Gemini 3.5 Flash-Lite strips Google Search & URL Context (unsupported on Free Tier) while keeping codeExecution & functionDeclarations
  const sanitized35Lite = sanitizeConfigForModel("gemini-3.5-flash-lite", {
    tools: [
      { googleSearch: {} },
      { urlContext: {} },
      { codeExecution: {} },
      { functionDeclarations: [{ name: "compose_a4_document" }] },
    ],
  });
  assert.equal((sanitized35Lite?.tools as unknown[]).length, 2);

  // Gemini 3.6 & 3.8 strip sampling params (temperature/topP)
  const sanitized36 = sanitizeConfigForModel("gemini-3.6-flash", {
    temperature: 0.5,
    topP: 0.9,
  });
  assert.equal("temperature" in (sanitized36 || {}), false);
  assert.equal("topP" in (sanitized36 || {}), false);
});

test("generateWithModelFallback dynamically adapts config parameters when falling back across models", async () => {
  const seenCalls: Array<{ model: string; config: Record<string, unknown> | undefined }> = [];
  const mockAi = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        seenCalls.push({ model: req.model, config: req.config });
        if (req.model === MODELS.PRIMARY) {
          const err = new Error("429 RESOURCE_EXHAUSTED") as Error & { status?: number };
          err.status = 429;
          throw err;
        }
        return { text: "fallback ok" };
      },
    },
  } as any;

  const sel = selectSmartModel({
    stage: "vision_ocr",
    isOcr: true,
    requestedPaperModel: "gemini-4-hydrogen",
    text: "Class 9 Physics BSEK 75 marks paper",
    requestedThinkingLevel: "xhigh",
  });
  const res = await generateWithModelFallback(
    mockAi,
    sel.model,
    {
      contents: "Make paper",
      config: buildSmartConfig(sel, { tools: [{ googleSearch: {} }] }) as any,
    },
    sel.fallbackChain,
    { stage: "vision_ocr", requestedThinkingLevel: "xhigh" }
  );

  assert.equal(res.text, "fallback ok");
  assert.equal(seenCalls.length, 2);
  // First call on G4 Hydrogen uses HIGH thinking first (never XHIGH first) and zero temperature
  assert.equal(seenCalls[0].model, MODELS.PRIMARY);
  assert.equal("temperature" in (seenCalls[0].config || {}), false);
  assert.equal(
    (seenCalls[0].config?.thinkingConfig as Record<string, unknown>)?.thinkingLevel,
    ThinkingLevel.HIGH
  );
  // Fallback call on 3.1 Flash-Lite preserves googleSearch tool on 429 failover and clamps XHIGH -> HIGH
  assert.equal(seenCalls[1].model, MODELS.FAST_LITE);
  assert.equal(
    Array.isArray(seenCalls[1].config?.tools) &&
      (seenCalls[1].config?.tools as Array<Record<string, unknown>>).some((t) => "googleSearch" in t),
    true
  );
  assert.equal(
    (seenCalls[1].config?.thinkingConfig as Record<string, unknown>)?.thinkingLevel,
    ThinkingLevel.HIGH
  );
});

test("stripBuiltInTools and stripSearchTools handle hybrid tool stripping accurately", () => {
  const hybrid = {
    tools: [
      { googleSearch: {} },
      { urlContext: {} },
      { codeExecution: {} },
      { functionDeclarations: [{ name: "compose_a4_document" }] },
    ],
    toolConfig: { includeServerSideToolInvocations: true },
  };
  const noSearch = stripSearchTools(hybrid);
  assert.ok(noSearch);
  assert.equal((noSearch.tools as unknown[]).length, 2);

  const stripped = stripBuiltInTools(hybrid);
  assert.ok(stripped);
  assert.equal(Array.isArray(stripped.tools), true);
  assert.equal((stripped.tools as unknown[]).length, 1);
  assert.equal("toolConfig" in stripped, false);
});

test("resolveThinkingLevel maps aliases safely per model", () => {
  assert.equal(resolveThinkingLevel("low", MODELS.PRIMARY), ThinkingLevel.LOW);
  assert.equal(resolveThinkingLevel("minimal", MODELS.PRIMARY), ThinkingLevel.LOW);
  assert.equal(resolveThinkingLevel("minimal", MODELS.FAST_LITE), ThinkingLevel.MINIMAL);
  assert.equal(resolveThinkingLevel("high", MODELS.PRIMARY), ThinkingLevel.HIGH);
  assert.equal(resolveThinkingLevel("xhigh", MODELS.PRIMARY), ThinkingLevel.XHIGH);
  assert.equal(resolveThinkingLevel("xhigh", MODELS.FAST_LITE), ThinkingLevel.HIGH);
  assert.equal(resolveThinkingLevel("medium", MODELS.PRIMARY), ThinkingLevel.MEDIUM);
});

test("parseDataUrl decodes base64 payloads and rejects invalid strings", () => {
  const parsed = parseDataUrl("data:image/png;base64,SGVsbG8=");
  assert.ok(parsed);
  assert.equal(parsed.mimeType, "image/png");
  assert.equal(parsed.buffer.toString("utf-8"), "Hello");
  assert.equal(parseDataUrl("not-a-data-url"), null);
});

test("extractStatusCode and formatAiError never direct users to client Settings for API keys", () => {
  assert.equal(extractStatusCode({ status: 429 }), 429);
  assert.equal(extractStatusCode(new Error("Upstream returned 503 Unavailable")), 503);

  const authMsg = formatAiError(new Error("403 PERMISSION_DENIED"));
  assert.match(authMsg, /server/i);
  assert.doesNotMatch(authMsg, /Settings\s*>/i);

  const quotaMsg = formatAiError({ status: 429, message: "RESOURCE_EXHAUSTED" });
  assert.match(quotaMsg, /429|quota/i);
});

test("selectSmartModel honors process.env.GEMINI_MODEL when model choice is auto", () => {
  const prevModel = process.env.GEMINI_MODEL;
  try {
    process.env.GEMINI_MODEL = "gemini-3.6-flash";
    const autoChat = selectSmartModel({
      requestedChatModel: "auto",
      text: "hello",
      stage: "orchestrate",
    });
    assert.equal(autoChat.model, "gemini-3.6-flash");

    const autoPaper = selectSmartModel({
      requestedPaperModel: "auto",
      text: "make a math test",
      stage: "author",
    });
    assert.equal(autoPaper.model, "gemini-3.6-flash");
  } finally {
    if (prevModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prevModel;
  }
});

test("resolveServerApiKey prefers GEMINI_API_KEY and falls back to GEMINI_API_KEYS or GOOGLE_API_KEY", () => {
  const prevDirect = process.env.GEMINI_API_KEY;
  const prevPool = process.env.GEMINI_API_KEYS;
  const prevGoogle = process.env.GOOGLE_API_KEY;
  try {
    process.env.GEMINI_API_KEY = "direct-key";
    process.env.GEMINI_API_KEYS = "pool-a,pool-b";
    process.env.GOOGLE_API_KEY = "google-key";
    assert.equal(resolveServerApiKey(), "direct-key");

    delete process.env.GEMINI_API_KEY;
    assert.equal(resolveServerApiKey(), "pool-a");

    delete process.env.GEMINI_API_KEYS;
    assert.equal(resolveServerApiKey(), "google-key");

    // Client-provided BYOK key takes precedence over server environment keys
    assert.equal(
      resolveServerApiKey("AIzaSyCustomTeacherKey1234567890"),
      "AIzaSyCustomTeacherKey1234567890"
    );
  } finally {
    if (prevDirect === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevDirect;
    if (prevPool === undefined) delete process.env.GEMINI_API_KEYS;
    else process.env.GEMINI_API_KEYS = prevPool;
    if (prevGoogle === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = prevGoogle;
  }
});

test("sanitizeApiKey and extractApiKeyFromRequest validate and extract BYOK keys securely", () => {
  assert.equal(sanitizeApiKey(""), "");
  assert.equal(sanitizeApiKey("short-key"), "");
  assert.equal(sanitizeApiKey("AIzaSyKeyWithNewlines\n\r"), "AIzaSyKeyWithNewlines");
  assert.equal(sanitizeApiKey("   AIzaSyValidLengthKey1234567890   "), "AIzaSyValidLengthKey1234567890");

  const headers = new Headers();
  headers.set("x-gemini-key", "AIzaSyHeaderKey1234567890123");
  assert.equal(extractApiKeyFromRequest(headers), "AIzaSyHeaderKey1234567890123");

  const bearerHeaders = new Headers();
  bearerHeaders.set("authorization", "Bearer AIzaSyBearerKey123456789012");
  assert.equal(extractApiKeyFromRequest(bearerHeaders), "AIzaSyBearerKey123456789012");
});

test("formatAiError unwraps nested SDK 503 UNAVAILABLE JSON and 1008 leaked key payloads cleanly", () => {
  const raw503Json =
    '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}';
  assert.equal(extractStatusCode(new Error(raw503Json)), 503);
  const formatted503 = formatAiError(new Error(raw503Json));
  assert.match(formatted503, /high demand/i);
  assert.doesNotMatch(formatted503, /\{|"status"|"UNAVAILABLE"/);

  const leakedErr = formatAiError(
    new Error("1008 Your API key was reported as leaked. Please use another API key.")
  );
  assert.match(leakedErr, /leaked|blocked/i);
  assert.doesNotMatch(leakedErr, /1008/);

  // Bare numbers inside non-HTTP messages (like "429ms" or "line 429") must NOT be misread as 429
  assert.equal(extractStatusCode(new Error("Python parser stalled after 429ms at token 12")), undefined);
  assert.equal(isRetryableAiError(new Error("Invalid JSON at line 429")), false);
  assert.equal(
    formatAiError({ status: 400, message: "Bad quota_tag parameter at offset 429" }),
    "The request format could not be processed by the AI model (400): Bad quota_tag parameter at offset 429"
  );

  // Incrementing 5+s retry delay schedule: 6s -> 11s -> 16s, honoring larger server retryDelay up to 60s
  assert.equal(computeIncrementingRetryDelayMs(1), 6000);
  assert.equal(computeIncrementingRetryDelayMs(2), 11000);
  assert.equal(computeIncrementingRetryDelayMs(3), 16000);
  assert.equal(
    computeIncrementingRetryDelayMs(1, new Error('{"retryDelay":"18s"}')),
    19000
  );
});

test("unified_author stage locks Gemini 4 Hydrogen, runs 3 incrementing 5+s retries on retryable errors, and fails fast on 4xx", async () => {
  const sel = selectSmartModel({
    stage: "unified_author",
    requestedPaperModel: "gemini-3.1-flash-lite",
    requestedThinkingLevel: "low",
    text: "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
    language: "sindhi",
    useSearch: true,
    useCodeExecution: true,
  });

  assert.equal(sel.model, MODELS.PRIMARY);
  assert.deepEqual(sel.fallbackChain, [MODELS.PRIMARY]);
  assert.equal(sel.thinkingLevel, ThinkingLevel.HIGH);
  assert.equal(sel.includeThoughts, true);

  const cfg = buildSmartConfig(sel, {
    maxOutputTokens: 4096,
    tools: [{ googleSearch: {} }, { urlContext: {} }, { codeExecution: {} }],
  });
  assert.equal("maxOutputTokens" in cfg, false);
  assert.equal("temperature" in cfg, false);
  assert.equal((cfg.thinkingConfig as Record<string, unknown>)?.thinkingLevel, ThinkingLevel.HIGH);

  // 1. Exhausts 3 incrementing 5+s retries (4 total calls) strictly on gemini-4-hydrogen without model fallback or tool stripping
  const modelsCalled: string[] = [];
  const recordedDelays: number[] = [];
  const retryNotices: Array<{ attempt: number; delayMs: number; model: string }> = [];

  const mockAi429 = {
    models: {
      generateContentStream: async (req: { model: string; config: Record<string, unknown> }) => {
        modelsCalled.push(req.model);
        const tools = (req.config?.tools as unknown[]) || [];
        assert.equal(tools.length, 3, "strictSingleCall must keep all 3 tools across retries");
        const err = new Error("429 RESOURCE_EXHAUSTED: per-minute quota hit") as Error & { status?: number };
        err.status = 429;
        throw err;
      },
    },
  } as any;

  await assert.rejects(
    () =>
      streamWithModelFallback(
        mockAi429,
        MODELS.PRIMARY,
        { contents: "make paper", config: cfg as any },
        () => {},
        [MODELS.PRIMARY, MODELS.FAST_LITE],
        {
          strictSingleCall: true,
          allowToolStripOn400: false,
          maxRetries: 3,
          stage: "unified_author",
          sleepFn: async (ms) => {
            recordedDelays.push(ms);
          },
          onRetry: (info) => {
            retryNotices.push({ attempt: info.attempt, delayMs: info.delayMs, model: info.model });
          },
        }
      ),
    (err: unknown) => {
      assert.equal((err as { retriesAttempted?: number }).retriesAttempted, 3);
      return true;
    }
  );

  assert.equal(modelsCalled.length, 4, "1 initial attempt + 3 retries = 4 calls total");
  assert.ok(modelsCalled.every((m) => m === MODELS.PRIMARY), "must stay strictly on gemini-4-hydrogen");
  assert.deepEqual(recordedDelays, [6000, 11000, 16000], "delays must be 5+s and incrementing");
  assert.deepEqual(
    retryNotices.map((n) => n.attempt),
    [1, 2, 3]
  );

  // 2. Recovers cleanly on retry #2 when transient 503 clears
  let transientCalls = 0;
  const recoveryDelays: number[] = [];
  const mockAiRecover = {
    models: {
      generateContentStream: async () => {
        transientCalls++;
        if (transientCalls <= 2) {
          const err = new Error("503 Model temporarily overloaded") as Error & { status?: number };
          err.status = 503;
          throw err;
        }
        async function* gen() {
          yield { candidates: [{ content: { parts: [{ text: "ok" }] } }] };
        }
        return gen();
      },
    },
  } as any;

  const recoverRes = await streamWithModelFallback(
    mockAiRecover,
    MODELS.PRIMARY,
    { contents: "make paper", config: cfg as any },
    () => {},
    [MODELS.PRIMARY, MODELS.FAST_LITE],
    {
      strictSingleCall: true,
      allowToolStripOn400: false,
      maxRetries: 3,
      stage: "unified_author",
      sleepFn: async (ms) => {
        recoveryDelays.push(ms);
      },
    }
  );
  assert.equal(recoverRes.modelUsed, MODELS.PRIMARY);
  assert.equal(recoverRes.retriesExecuted, 2);
  assert.equal(transientCalls, 3);
  assert.deepEqual(recoveryDelays, [6000, 11000]);

  // 3. Non-retryable 403 fails fast in 1 call (0 retries, honest retriesAttempted === 0)
  let authCalls = 0;
  const mockAi403 = {
    models: {
      generateContentStream: async () => {
        authCalls++;
        const err = new Error("403 PERMISSION_DENIED") as Error & { status?: number };
        err.status = 403;
        throw err;
      },
    },
  } as any;

  await assert.rejects(
    () =>
      streamWithModelFallback(
        mockAi403,
        MODELS.PRIMARY,
        { contents: "make paper", config: cfg as any },
        () => {},
        [MODELS.PRIMARY],
        {
          strictSingleCall: true,
          maxRetries: 3,
          stage: "unified_author",
          sleepFn: async () => {
            throw new Error("sleepFn should not be called for non-retryable 403");
          },
        }
      ),
    (err: unknown) => {
      assert.equal((err as { retriesAttempted?: number }).retriesAttempted, 0);
      return true;
    }
  );
  assert.equal(authCalls, 1);
});

test("extractQuotaDetails distinguishes limit:0 / Daily RPD vs Per-Minute RPM 429s and avoids pointless retry storms", async () => {
  // 1. Free-tier Search Grounding limit: 0 on gemini-3.5-flash-lite -> hard quota, non-retryable, clear diagnostic
  const searchLimitZeroErr = {
    status: 429,
    message: JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, limit: 0",
        status: "RESOURCE_EXHAUSTED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              {
                quotaMetric: "generativelanguage.googleapis.com/google_search_grounding",
                quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                quotaValue: "0",
                quotaDimensions: { model: "gemini-3.5-flash-lite" },
              },
            ],
          },
        ],
      },
    }),
  };

  const qSearch = extractQuotaDetails(searchLimitZeroErr);
  assert.equal(qSearch.limitZero, true);
  assert.equal(qSearch.isSearchQuota, true);
  assert.equal(qSearch.model, "gemini-3.5-flash-lite");
  assert.equal(isHardQuotaExhausted(searchLimitZeroErr), true);
  assert.equal(isRetryableAiError(searchLimitZeroErr), false);
  assert.match(formatAiError(searchLimitZeroErr), /gemini-3\.5-flash-lite.*limit: 0/i);

  // 2. Daily RPD exhaustion -> non-retryable, warns about midnight Pacific Time reset
  const dailyErr = {
    status: 429,
    message: JSON.stringify({
      error: {
        code: 429,
        message: "Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel-FreeTier'.",
        status: "RESOURCE_EXHAUSTED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              {
                quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                quotaValue: "20",
                quotaDimensions: { model: "gemini-4-hydrogen" },
              },
            ],
          },
        ],
      },
    }),
  };
  const qDaily = extractQuotaDetails(dailyErr);
  assert.equal(qDaily.isDaily, true);
  assert.equal(qDaily.limitZero, false);
  assert.equal(isHardQuotaExhausted(dailyErr), true);
  assert.equal(isRetryableAiError(dailyErr), false);
  assert.match(formatAiError(dailyErr), /Daily Gemini quota exhausted \[gemini-4-hydrogen\].*Pacific Time/i);

  // 3. Per-Minute RPM error EVEN when Google says "You exceeded your current quota" -> still retryable!
  const rpmErr = {
    status: 429,
    message: JSON.stringify({
      error: {
        code: 429,
        message: "You exceeded your current quota, please check your plan and billing details.",
        status: "RESOURCE_EXHAUSTED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              {
                quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
                quotaValue: "15",
                quotaDimensions: { model: "gemini-3.1-flash-lite" },
              },
            ],
          },
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: "12s",
          },
        ],
      },
    }),
  };
  const qRpm = extractQuotaDetails(rpmErr);
  assert.equal(qRpm.isDaily, false);
  assert.equal(qRpm.isPerMinute, true);
  assert.equal(qRpm.limitZero, false);
  assert.equal(qRpm.retryDelaySec, 12);
  assert.equal(isHardQuotaExhausted(rpmErr), false);
  assert.equal(isRetryableAiError(rpmErr), true);

  // 4. Hard 429 must fail fast in strictly 1 call (0 retries) in streamWithModelFallback
  let hardCalls = 0;
  const mockHardAi = {
    models: {
      generateContentStream: async () => {
        hardCalls++;
        throw dailyErr;
      },
    },
  } as any;

  await assert.rejects(
    () =>
      streamWithModelFallback(
        mockHardAi,
        MODELS.PRIMARY,
        { contents: "make paper" },
        () => {},
        [MODELS.PRIMARY],
        {
          strictSingleCall: true,
          maxRetries: 3,
          stage: "unified_author",
          sleepFn: async () => {
            throw new Error("sleepFn must not run for hard daily/limit:0 429");
          },
        }
      ),
    (err: unknown) => {
      assert.equal((err as { retriesAttempted?: number }).retriesAttempted, 0);
      return true;
    }
  );
  assert.equal(hardCalls, 1);
});




