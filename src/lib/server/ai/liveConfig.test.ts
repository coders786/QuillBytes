import test from "node:test";
import assert from "node:assert/strict";
import { Behavior, ThinkingLevel } from "@google/genai";
import {
  DEFAULT_LIVE_VOICE,
  LIVE_FALLBACK_MODEL,
  LIVE_NATIVE_AUDIO_LATEST,
  LIVE_PRIMARY_MODEL,
  buildLiveConnectConfig,
  buildLiveFunctionDeclarations,
  formatLiveBridgeError,
  isLiveModelFallbackWorthy,
  resolveLiveVoice,
  supportsBuiltInLiveSearch,
} from "./liveConfig";

test("Live primary and fallback models and voices match verified configuration", () => {
  assert.equal(LIVE_PRIMARY_MODEL, "gemini-3.1-flash-live-preview");
  assert.equal(LIVE_FALLBACK_MODEL, "gemini-3.8-live");
  assert.equal(LIVE_NATIVE_AUDIO_LATEST, "gemini-2.5-flash-native-audio-latest");
  assert.equal(resolveLiveVoice("Aoede"), "Aoede");
  assert.equal(resolveLiveVoice("InvalidVoice"), DEFAULT_LIVE_VOICE);
});

test("buildLiveConnectConfig attaches web_search function tools on 3.1/3.8 Live and built-in googleSearch only on 2.5 native audio", () => {
  const primaryCfg = buildLiveConnectConfig({
    model: LIVE_PRIMARY_MODEL,
    voiceName: "Kore",
    resumeHandle: "handle_123",
  });

  assert.equal(primaryCfg.thinkingConfig, undefined);
  assert.deepEqual(primaryCfg.sessionResumption, { handle: "handle_123" });
  assert.equal(supportsBuiltInLiveSearch(LIVE_PRIMARY_MODEL), false);
  assert.equal(supportsBuiltInLiveSearch(LIVE_FALLBACK_MODEL), false);
  assert.equal(supportsBuiltInLiveSearch(LIVE_NATIVE_AUDIO_LATEST), true);

  const primaryTools = (primaryCfg.tools || []) as Array<Record<string, unknown>>;
  assert.equal(primaryTools.some((t) => "googleSearch" in t), false);

  const decls = buildLiveFunctionDeclarations(LIVE_PRIMARY_MODEL);
  assert.equal(decls.length, 15);
  assert.equal(decls.some((d) => d.name === "web_search"), true);
  assert.equal(decls.some((d) => d.name === "search_curriculum"), true);
  assert.equal(decls.some((d) => d.name === "set_paper_margins"), true);
  assert.equal(decls.some((d) => d.name === "get_page_count"), true);
  for (const d of decls) {
    assert.equal(d.behavior, undefined);
  }

  const nativeAudioCfg = buildLiveConnectConfig({ model: LIVE_NATIVE_AUDIO_LATEST });
  const nativeTools = (nativeAudioCfg.tools || []) as Array<Record<string, unknown>>;
  assert.equal(nativeTools.some((t) => "googleSearch" in t), true);
  assert.equal(nativeTools.some((t) => "functionDeclarations" in t), true);
});

test("extended-thinking Live model sets Behavior.NON_BLOCKING and ThinkingLevel.LOW when requested", () => {
  const extendedModel = "gemini-3.8-live-extended-thinking";
  const extendedCfg = buildLiveConnectConfig({ model: extendedModel });
  assert.equal(extendedCfg.thinkingConfig?.thinkingLevel, ThinkingLevel.LOW);
  const decls = buildLiveFunctionDeclarations(extendedModel);
  assert.equal(decls.length, 15);
  for (const d of decls) {
    assert.equal(d.behavior, Behavior.NON_BLOCKING);
  }
});

test("isLiveModelFallbackWorthy and formatLiveBridgeError classify bridge failures", () => {
  assert.equal(isLiveModelFallbackWorthy("404 model not found"), true);
  assert.equal(isLiveModelFallbackWorthy("1008 policy violation"), true);
  assert.equal(isLiveModelFallbackWorthy("1007 Thinking level must be specified"), true);
  assert.equal(isLiveModelFallbackWorthy("1011 You exceeded your current quota"), true);
  assert.equal(isLiveModelFallbackWorthy("normal socket close"), false);

  assert.equal(formatLiveBridgeError("429", "quota exceeded").code, "429");
  const noKey = formatLiveBridgeError("no-key");
  assert.equal(noKey.code, "no-key");
  assert.doesNotMatch(noKey.message, /Settings\s*>/i);
});
