import test from "node:test";
import assert from "node:assert/strict";
import {
  MIC_BARGE_CONSECUTIVE_FRAMES,
  MIC_GATE_CONSECUTIVE_SPEECH_FRAMES,
  MIC_GATE_HANGOVER_FRAMES,
  MIC_TRAILING_SILENCE_FRAMES,
  PLAYBACK_INITIAL_LEAD_SEC,
  PLAYBACK_RECOVERY_LEAD_SEC,
  computeNextChunkStartSec,
  createMicGateState,
  decodePcm16Base64,
  processMicGateFrame,
  shouldBargeInFromInputTranscript,
} from "./liveAudio";

function toneFrame(amp: number, len = 340): Float32Array {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = amp * Math.sin(i * 0.25);
  }
  return out;
}

test("processMicGateFrame blocks speaker echo during playback and chime", () => {
  const state = createMicGateState();
  const echo = toneFrame(0.05); // RMS ~0.035 (speaker bleed)

  const chimeRes = processMicGateFrame(state, toneFrame(0.25), {
    nowMs: 1000,
    outputAudible: true,
    playbackStartedAtMs: 0,
    chimeActive: true,
  });
  assert.equal(chimeRes.sendFrames.length, 0);
  assert.equal(chimeRes.triggerBargeIn, false);

  for (let i = 0; i < 15; i++) {
    const res = processMicGateFrame(state, echo, {
      nowMs: 1500 + i * 21,
      outputAudible: true,
      playbackStartedAtMs: 1200,
      chimeActive: false,
    });
    assert.equal(res.sendFrames.length, 0);
    assert.equal(res.triggerBargeIn, false);
  }
});

test("processMicGateFrame requires sustained loud speech after onset guard for barge-in", () => {
  const state = createMicGateState();
  const loudSpeech = toneFrame(0.18); // RMS ~0.127

  // Inside 350ms playback onset guard: must never trigger barge-in
  for (let i = 0; i < 6; i++) {
    const early = processMicGateFrame(state, loudSpeech, {
      nowMs: 1000 + i * 20,
      outputAudible: true,
      playbackStartedAtMs: 950,
      chimeActive: false,
    });
    assert.equal(early.triggerBargeIn, false);
    assert.equal(early.sendFrames.length, 0);
  }

  // Past onset guard: triggers cleanly on consecutive sustained speech frames and includes pre-roll
  let triggered = false;
  let flushedCount = 0;
  for (let i = 0; i < MIC_BARGE_CONSECUTIVE_FRAMES; i++) {
    const res = processMicGateFrame(state, loudSpeech, {
      nowMs: 2000 + i * 21,
      outputAudible: true,
      playbackStartedAtMs: 1000,
      chimeActive: false,
    });
    if (res.triggerBargeIn) {
      triggered = true;
      flushedCount = res.sendFrames.length;
    }
  }
  assert.equal(triggered, true);
  assert.ok(flushedCount >= 2, "barge-in should flush pre-roll speech frames");
});

test("processMicGateFrame suppresses idle room noise and emits trailing silence after speech", () => {
  const state = createMicGateState();
  const quietNoise = toneFrame(0.012); // RMS ~0.0085 (ambient room/fan)

  for (let i = 0; i < 10; i++) {
    const res = processMicGateFrame(state, quietNoise, {
      nowMs: 3000 + i * 21,
      outputAudible: false,
      playbackStartedAtMs: 0,
      chimeActive: false,
    });
    assert.equal(res.sendFrames.length, 0);
  }

  // Single brief click must not open the gate
  const clickRes = processMicGateFrame(state, toneFrame(0.036), {
    nowMs: 3300,
    outputAudible: false,
    playbackStartedAtMs: 0,
    chimeActive: false,
  });
  assert.equal(clickRes.sendFrames.length, 0);

  // Sustained speech opens gate cleanly
  const speech = toneFrame(0.09);
  let sentOnOpen = 0;
  for (let i = 0; i < MIC_GATE_CONSECUTIVE_SPEECH_FRAMES; i++) {
    const res = processMicGateFrame(state, speech, {
      nowMs: 3350 + i * 21,
      outputAudible: false,
      playbackStartedAtMs: 0,
      chimeActive: false,
    });
    sentOnOpen += res.sendFrames.length;
  }
  assert.ok(sentOnOpen >= 2);

  // Drain hangover + trailing silence
  let trailingZeroFrames = 0;
  for (let i = 0; i < MIC_GATE_HANGOVER_FRAMES + MIC_TRAILING_SILENCE_FRAMES + 3; i++) {
    const res = processMicGateFrame(state, quietNoise, {
      nowMs: 3500 + i * 21,
      outputAudible: false,
      playbackStartedAtMs: 0,
      chimeActive: false,
    });
    if (res.sendFrames.length === 1 && res.sendFrames[0].every((v) => v === 0)) {
      trailingZeroFrames += 1;
    }
  }
  assert.equal(trailingZeroFrames, MIC_TRAILING_SILENCE_FRAMES);
});

test("computeNextChunkStartSec, decodePcm16Base64, and shouldBargeInFromInputTranscript guard playback quality", () => {
  const initialStart = computeNextChunkStartSec(0, 10.0, false);
  assert.ok(Math.abs(initialStart - (10.0 + PLAYBACK_INITIAL_LEAD_SEC)) < 1e-6);

  const continuousStart = computeNextChunkStartSec(10.25, 10.1, true);
  assert.equal(continuousStart, 10.25);

  const recoveryStart = computeNextChunkStartSec(10.001, 10.0, true);
  assert.ok(Math.abs(recoveryStart - (10.0 + PLAYBACK_RECOVERY_LEAD_SEC)) < 1e-6);

  // Little-endian PCM16 [16384 (~0.5), -16384 (-0.5)]
  const bytes = new Uint8Array([0x00, 0x40, 0x00, 0xc0]);
  const b64 = Buffer.from(bytes).toString("base64");
  const decoded = decodePcm16Base64(b64);
  assert.ok(decoded !== null);
  assert.equal(decoded!.length, 2);
  assert.ok(Math.abs(decoded![0] - 0.5) < 1e-4);
  assert.ok(Math.abs(decoded![1] + 0.5) < 1e-4);

  assert.equal(shouldBargeInFromInputTranscript("hello", false), false);
  assert.equal(shouldBargeInFromInputTranscript("...", true), false);
  assert.equal(shouldBargeInFromInputTranscript("a", true), false);
  assert.equal(shouldBargeInFromInputTranscript("stop", true), true);
  assert.equal(shouldBargeInFromInputTranscript("روکو", true), true);
});
