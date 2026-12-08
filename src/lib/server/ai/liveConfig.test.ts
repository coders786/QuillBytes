import test from "node:test";
import assert from "node:assert/strict";
import { Behavior, EndSensitivity, StartSensitivity, ThinkingLevel } from "@google/genai";
import {
  DEFAULT_LIVE_VOICE,
  LIVE_EXTENDED_THINKING_MODEL,
  LIVE_FALLBACK_MODEL,
  LIVE_GEN4_MODEL,
  LIVE_MODELS,
  LIVE_NATIVE_AUDIO_LATEST,
  LIVE_PRIMARY_MODEL,
  SELECTABLE_LIVE_MODELS,
  buildLiveConnectConfig,
  buildLiveFunctionDeclarations,
  buildLiveSystemInstruction,
  decideLiveTransportOrder,
  formatLiveBridgeError,
  isLiveModelFallbackWorthy,
  resolveLiveModelCandidates,
  resolveLiveThinkingLevel,
  resolveLiveVoice,
  supportsBuiltInLiveSearch,
  supportsLiveResponseThoughts,
  supportsToolResponseScheduling,
} from "./liveConfig";

test("Live primary and fallback models and voices match verified configuration", () => {
  assert.equal(LIVE_GEN4_MODEL, "gemini-4-live");
  assert.equal(LIVE_PRIMARY_MODEL, "gemini-3.1-flash-live-preview");
  assert.equal(LIVE_MODELS[0], "gemini-3.1-flash-live-preview");
  assert.equal(LIVE_FALLBACK_MODEL, "gemini-3.8-live");
  assert.equal(LIVE_NATIVE_AUDIO_LATEST, "gemini-2.5-flash-native-audio-latest");
  assert.equal(SELECTABLE_LIVE_MODELS.includes(LIVE_GEN4_MODEL), true);
  assert.equal(SELECTABLE_LIVE_MODELS.includes(LIVE_PRIMARY_MODEL), true);
  assert.equal(resolveLiveVoice("Aoede"), "Aoede");
  assert.equal(resolveLiveVoice("InvalidVoice"), DEFAULT_LIVE_VOICE);
});

test("resolveLiveModelCandidates honors explicit selectable voice models and deep thinking auto upgrade", () => {
  const explicitGen4 = resolveLiveModelCandidates(LIVE_GEN4_MODEL);
  assert.equal(explicitGen4[0], LIVE_GEN4_MODEL);

  const autoDefault = resolveLiveModelCandidates("auto", { thinkingLevel: "auto" });
  assert.equal(autoDefault[0], LIVE_PRIMARY_MODEL);

  const autoDeep = resolveLiveModelCandidates("auto", { thinkingLevel: "high" });
  assert.equal(autoDeep[0], LIVE_GEN4_MODEL);
  assert.equal(autoDeep[1], LIVE_EXTENDED_THINKING_MODEL);
  assert.equal(autoDeep[2], LIVE_PRIMARY_MODEL);
});

test("buildLiveConnectConfig attaches web_search function tools on 3.1/3.8 Live and dynamic thinking + built-in googleSearch on 2.5 native audio", () => {
  const primaryCfg = buildLiveConnectConfig({
    model: LIVE_PRIMARY_MODEL,
    voiceName: "Kore",
    resumeHandle: "handle_123",
  });

  assert.equal(primaryCfg.thinkingConfig, undefined);
  assert.deepEqual(primaryCfg.sessionResumption, { handle: "handle_123" });
  assert.deepEqual(primaryCfg.realtimeInputConfig?.automaticActivityDetection, {
    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
    prefixPaddingMs: 180,
    silenceDurationMs: 650,
  });
  assert.equal(supportsBuiltInLiveSearch(LIVE_PRIMARY_MODEL), false);
  assert.equal(supportsBuiltInLiveSearch(LIVE_FALLBACK_MODEL), false);
  assert.equal(supportsBuiltInLiveSearch(LIVE_NATIVE_AUDIO_LATEST), true);
  assert.equal(supportsLiveResponseThoughts(LIVE_GEN4_MODEL), true);
  assert.equal(supportsLiveResponseThoughts(LIVE_NATIVE_AUDIO_LATEST), true);

  const primaryTools = (primaryCfg.tools || []) as Array<Record<string, unknown>>;
  assert.equal(primaryTools.some((t) => "googleSearch" in t), false);

  const decls = buildLiveFunctionDeclarations(LIVE_PRIMARY_MODEL);
  assert.equal(decls.length, 20);
  assert.equal(decls.some((d) => d.name === "web_search"), true);
  assert.equal(decls.some((d) => d.name === "search_curriculum"), true);
  assert.equal(decls.some((d) => d.name === "get_session_context"), true);
  assert.equal(decls.some((d) => d.name === "save_teacher_context"), true);
  assert.equal(decls.some((d) => d.name === "set_paper_margins"), true);
  assert.equal(decls.some((d) => d.name === "get_page_count"), true);
  assert.equal(decls.some((d) => d.name === "recall_papers"), true);
  assert.equal(decls.some((d) => d.name === "export_document"), true);
  assert.equal(decls.some((d) => d.name === "select_template"), true);
  for (const d of decls) {
    assert.equal(d.behavior, undefined);
  }

  const nativeAudioCfg = buildLiveConnectConfig({ model: LIVE_NATIVE_AUDIO_LATEST });
  assert.deepEqual(nativeAudioCfg.thinkingConfig, {
    thinkingBudget: -1,
    includeThoughts: true,
  });
  const nativeMinimalCfg = buildLiveConnectConfig({
    model: LIVE_NATIVE_AUDIO_LATEST,
    thinkingLevel: "minimal",
  });
  assert.deepEqual(nativeMinimalCfg.thinkingConfig, { thinkingBudget: 0 });
  const nativeTools = (nativeAudioCfg.tools || []) as Array<Record<string, unknown>>;
  assert.equal(nativeTools.some((t) => "googleSearch" in t), true);
  assert.equal(nativeTools.some((t) => "functionDeclarations" in t), true);
});

test("gemini-4-live uses dynamic thinking + response thoughts, Behavior.NON_BLOCKING, smartArgue, and omits scheduling", () => {
  assert.equal(resolveLiveThinkingLevel(LIVE_GEN4_MODEL, "auto", ""), ThinkingLevel.LOW);
  assert.equal(
    resolveLiveThinkingLevel(LIVE_GEN4_MODEL, "auto", "Board: BSEK | Class: 9 | Subject: Physics"),
    ThinkingLevel.MEDIUM
  );

  const defaultCfg = buildLiveConnectConfig({
    model: LIVE_GEN4_MODEL,
    systemContext: "Board: BSEK | Class: 9 | Subject: Physics",
  });
  assert.deepEqual(defaultCfg.thinkingConfig, {
    thinkingLevel: ThinkingLevel.MEDIUM,
    includeThoughts: true,
  });
  assert.match(String(defaultCfg.systemInstruction), /HIGH-IQ REASONING/i);
  assert.match(String(defaultCfg.systemInstruction), /SMART ARGUE/i);
  assert.match(String(defaultCfg.systemInstruction), /PROACTIVE DATA COLLECTION/i);
  assert.match(String(defaultCfg.systemInstruction), /NEVER Hindi/i);
  assert.match(String(defaultCfg.systemInstruction), /Board: BSEK/);

  const noThoughtsCfg = buildLiveConnectConfig({
    model: LIVE_GEN4_MODEL,
    includeThoughts: false,
    smartArgue: false,
  });
  assert.equal(noThoughtsCfg.thinkingConfig?.includeThoughts, undefined);
  assert.doesNotMatch(String(noThoughtsCfg.systemInstruction), /SMART ARGUE & SUBTLE MISTAKE CATCHER/);
  assert.match(String(noThoughtsCfg.systemInstruction), /PROACTIVE DATA COLLECTION/);

  const highCfg = buildLiveConnectConfig({
    model: LIVE_GEN4_MODEL,
    thinkingLevel: "xhigh",
  });
  assert.equal(highCfg.thinkingConfig?.thinkingLevel, ThinkingLevel.HIGH);
  assert.equal(highCfg.thinkingConfig?.includeThoughts, true);

  const lowCfg = buildLiveConnectConfig({
    model: LIVE_GEN4_MODEL,
    thinkingLevel: "minimal",
  });
  assert.equal(lowCfg.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
  assert.equal(lowCfg.thinkingConfig?.includeThoughts, undefined);

  const decls = buildLiveFunctionDeclarations(LIVE_GEN4_MODEL);
  assert.equal(decls.length, 20);
  for (const d of decls) {
    assert.equal(d.behavior, Behavior.NON_BLOCKING);
  }
  assert.equal(supportsToolResponseScheduling(LIVE_GEN4_MODEL), false);
});

test("extended-thinking 3.8 Live model sets Behavior.NON_BLOCKING, ThinkingLevel.LOW, includeThoughts, and scheduling support", () => {
  const extendedModel = LIVE_EXTENDED_THINKING_MODEL;
  const extendedCfg = buildLiveConnectConfig({ model: extendedModel });
  assert.deepEqual(extendedCfg.thinkingConfig, {
    thinkingLevel: ThinkingLevel.LOW,
    includeThoughts: true,
  });
  const decls = buildLiveFunctionDeclarations(extendedModel);
  assert.equal(decls.length, 20);
  for (const d of decls) {
    assert.equal(d.behavior, Behavior.NON_BLOCKING);
  }
  assert.equal(supportsToolResponseScheduling(extendedModel), true);
  assert.match(buildLiveSystemInstruction("Subject: Chemistry", { smartArgue: true }), /SMART ARGUE/);
});

test("decideLiveTransportOrder picks Node relay in dev and strict direct/ephemeral modes on Vercel", () => {
  assert.deepEqual(
    decideLiveTransportOrder({ relayAvailable: true, byokKey: "" }),
    ["relay", "ephemeral"]
  );
  assert.deepEqual(
    decideLiveTransportOrder({ relayAvailable: false, byokKey: "" }),
    ["ephemeral"]
  );
  assert.deepEqual(
    decideLiveTransportOrder({
      relayAvailable: false,
      byokKey: "AIzaSyTestExampleKey1234567890",
    }),
    ["byok_direct", "ephemeral"]
  );
  assert.deepEqual(
    decideLiveTransportOrder({
      relayAvailable: false,
      byokKey: "AQ.Abc12345678901234567890",
    }),
    ["ephemeral", "byok_direct"]
  );
});

test("isLiveModelFallbackWorthy and formatLiveBridgeError classify bridge failures", () => {
  assert.equal(isLiveModelFallbackWorthy("404 model not found"), true);
  assert.equal(isLiveModelFallbackWorthy("1008 policy violation"), true);
  assert.equal(isLiveModelFallbackWorthy("1008 Your API key was reported as leaked"), false);
  assert.equal(isLiveModelFallbackWorthy("1007 Thinking level must be specified"), true);
  assert.equal(isLiveModelFallbackWorthy("1011 You exceeded your current quota"), true);
  assert.equal(isLiveModelFallbackWorthy("timeout waiting for setupComplete"), true);
  assert.equal(isLiveModelFallbackWorthy("normal socket close"), false);

  assert.equal(formatLiveBridgeError("429", "quota exceeded").code, "429");
  assert.equal(formatLiveBridgeError("1008", "Your API key was reported as leaked").code, "key-leaked");
  const noKey = formatLiveBridgeError("no-key");
  assert.equal(noKey.code, "no-key");
  assert.doesNotMatch(noKey.message, /Settings\s*>/i);
});
