/**
 * Pure acoustic echo-gating, barge-in detection, and jitter-buffered
 * 24kHz PCM playback helpers for Quill Live Voice.
 */

export const ECHO_TAIL_GUARD_MS = 480;
export const MIC_BARGE_ONSET_GUARD_MS = 350;
export const MIC_BARGE_CONSECUTIVE_FRAMES = 5;
export const MIC_GATE_CONSECUTIVE_SPEECH_FRAMES = 1;
export const MIC_GATE_PRE_ROLL_FRAMES = 8;
export const MIC_GATE_HANGOVER_FRAMES = 85;
export const MIC_TRAILING_SILENCE_FRAMES = 12;
export const PLAYBACK_INITIAL_LEAD_SEC = 0.045;
export const PLAYBACK_RECOVERY_LEAD_SEC = 0.025;
export const SPEAKING_DEBOUNCE_MS = 120;

export interface MicGateState {
  noiseFloor: number;
  idleSpeechFrames: number;
  bargeSpeechFrames: number;
  hangoverFrames: number;
  trailingSilenceLeft: number;
  preRoll: Float32Array[];
}

export interface MicGateDecision {
  sendFrames: Float32Array[];
  triggerBargeIn: boolean;
  rms: number;
}

export function createMicGateState(): MicGateState {
  return {
    noiseFloor: 0.014,
    idleSpeechFrames: 0,
    bargeSpeechFrames: 0,
    hangoverFrames: 0,
    trailingSilenceLeft: 0,
    preRoll: [],
  };
}

export function computeFrameRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

function pushPreRoll(state: MicGateState, frame: Float32Array): void {
  state.preRoll.push(frame);
  if (state.preRoll.length > MIC_GATE_PRE_ROLL_FRAMES) {
    state.preRoll.shift();
  }
}

/**
 * Evaluates one 16kHz mic PCM frame against ambient noise floor and speaker echo guard.
 * - During startup chime: drops mic upload and disables barge-in.
 * - While Quill audio or its echo tail is audible: blocks raw speaker echo from reaching Gemini,
 *   allowing deliberate user barge-in only after sustained loud speech post-onset guard.
 * - While idle listening: suppresses steady room hiss, preserves word starts via pre-roll,
 *   and emits clean zero-silence tail frames when an utterance finishes.
 */
export function processMicGateFrame(
  state: MicGateState,
  frame: Float32Array,
  opts: {
    nowMs: number;
    outputAudible: boolean;
    playbackStartedAtMs: number;
    chimeActive: boolean;
  }
): MicGateDecision {
  const rms = computeFrameRms(frame);

  if (opts.chimeActive) {
    state.idleSpeechFrames = 0;
    state.bargeSpeechFrames = 0;
    state.hangoverFrames = 0;
    state.trailingSilenceLeft = 0;
    state.preRoll = [];
    return { sendFrames: [], triggerBargeIn: false, rms };
  }

  if (opts.outputAudible) {
    // Model audio or echo tail is actively playing: never keep speaker playback in pre-roll buffer,
    // which previously leaked the model's own voice back to Gemini and triggered echo/self-talk loops.
    state.idleSpeechFrames = 0;
    state.hangoverFrames = 0;
    state.trailingSilenceLeft = 0;
    state.preRoll = [];

    const pastOnsetGuard =
      opts.playbackStartedAtMs <= 0 ||
      opts.nowMs - opts.playbackStartedAtMs >= MIC_BARGE_ONSET_GUARD_MS;
    // Require clear, intentional user speech significantly above room speaker playback level
    const bargeThreshold = Math.max(0.18, state.noiseFloor * 6.5);

    if (pastOnsetGuard && rms > bargeThreshold) {
      state.bargeSpeechFrames += 1;
      if (state.bargeSpeechFrames >= MIC_BARGE_CONSECUTIVE_FRAMES) {
        state.bargeSpeechFrames = 0;
        state.hangoverFrames = MIC_GATE_HANGOVER_FRAMES;
        state.preRoll = [];
        return {
          sendFrames: [frame],
          triggerBargeIn: true,
          rms,
        };
      }
    } else {
      state.bargeSpeechFrames = Math.max(0, state.bargeSpeechFrames - 1);
    }

    return { sendFrames: [], triggerBargeIn: false, rms };
  }

  state.bargeSpeechFrames = 0;

  if (rms < Math.max(0.045, state.noiseFloor * 2.2)) {
    state.noiseFloor = Math.min(
      0.05,
      Math.max(0.006, state.noiseFloor * 0.94 + rms * 0.06)
    );
  }

  const speechThreshold = Math.max(0.02, state.noiseFloor * 2.6);
  const strongOnset = rms > speechThreshold * 1.6;

  if (rms > speechThreshold) {
    state.idleSpeechFrames += 1;
    if (
      state.hangoverFrames > 0 ||
      strongOnset ||
      state.idleSpeechFrames >= MIC_GATE_CONSECUTIVE_SPEECH_FRAMES
    ) {
      const wasClosed = state.hangoverFrames === 0;
      state.hangoverFrames = MIC_GATE_HANGOVER_FRAMES;
      state.trailingSilenceLeft = MIC_TRAILING_SILENCE_FRAMES;
      if (wasClosed) {
        const flushed = state.preRoll.slice();
        state.preRoll = [];
        const hasCurrent = flushed[flushed.length - 1] === frame;
        return {
          sendFrames: hasCurrent ? flushed : [...flushed, frame],
          triggerBargeIn: false,
          rms,
        };
      }
      return { sendFrames: [frame], triggerBargeIn: false, rms };
    }
    pushPreRoll(state, frame);
    return { sendFrames: [], triggerBargeIn: false, rms };
  }

  state.idleSpeechFrames = 0;

  if (state.hangoverFrames > 0) {
    state.hangoverFrames -= 1;
    return { sendFrames: [frame], triggerBargeIn: false, rms };
  }

  if (state.trailingSilenceLeft > 0) {
    state.trailingSilenceLeft -= 1;
    return {
      sendFrames: [new Float32Array(frame.length)],
      triggerBargeIn: false,
      rms,
    };
  }

  pushPreRoll(state, frame);
  return { sendFrames: [], triggerBargeIn: false, rms };
}

/**
 * Computes the Web Audio `AudioBufferSourceNode.start(...)` timestamp so chunks play
 * gaplessly without landing in the past of the render quantum.
 */
export function computeNextChunkStartSec(
  playCursorSec: number,
  nowSec: number,
  hasQueuedAudio: boolean
): number {
  if (!hasQueuedAudio || playCursorSec <= 0) {
    return Math.max(playCursorSec, nowSec + PLAYBACK_INITIAL_LEAD_SEC);
  }
  if (playCursorSec < nowSec + 0.008) {
    return nowSec + PLAYBACK_RECOVERY_LEAD_SEC;
  }
  return playCursorSec;
}

/**
 * Decodes base64 little-endian 16-bit PCM into normalized [-1, 1] Float32 samples.
 */
export function decodePcm16Base64(b64: string): Float32Array | null {
  if (!b64) return null;
  const bin = atob(b64);
  const usableBytes = bin.length - (bin.length % 2);
  if (usableBytes < 2) return null;
  const bytes = new Uint8Array(usableBytes);
  for (let i = 0; i < usableBytes; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = usableBytes / 2;
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/**
 * Prevents noise/punctuation or idle-state `inputTranscript` events from triggering
 * `stopPlayback(true)` and dropping the start of Quill's outgoing audio turn.
 */
export function shouldBargeInFromInputTranscript(
  text: string,
  hasActivePlayback: boolean
): boolean {
  if (!hasActivePlayback) return false;
  const clean = String(text || "").trim();
  if (clean.length < 2) return false;
  return /[\p{L}\p{N}]{2,}/u.test(clean);
}
