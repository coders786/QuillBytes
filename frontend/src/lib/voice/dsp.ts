"use client";

/**
 * dsp — GOLO'S REAL-TIME VOICE MODULATION (overhaul mandate #3):
 * "Do not use a generic AI voice. Route the incoming audio stream through a
 * real-time audio processing pipeline (Web Audio API / native DSP). Apply
 * custom voice effects — a heavier pitch shift and formant adjustment — to
 * give Golu a unique, recognizable character voice."
 *
 * Everything here runs on the audio thread (AudioWorklet), sample-by-sample:
 *
 *   TTS bytes → BufferSource → [golu-pitch worklet] → formant biquads →
 *   compressor → analyser (lipsync) → speakers
 *
 *  - `golu-pitch` is a granular dual-tap delay-line pitch shifter (the
 *    classic "Jungle" technique, rewritten for AudioWorklet): two grains
 *    180° apart read the ring buffer at ratio-shifted speed and crossfade
 *    with sin^2 windows (constant power — no tremolo, no clicks). Because
 *    the grains RESAMPLE the waveform, both pitch AND the formant peaks
 *    move together — a tape-style character shift, not a chipmunk speed
 *    hack and not a duration change.
 *  - The biquad stack then re-weights the vocal tract: chest low-shelf,
 *    throat formant peak, softened highs — the "heavier" body.
 *  - `golu-capture` taps the raw microphone into 2048-sample frames so the
 *    hands-free engine can run its VAD + utterance capture off the main
 *    thread's rAF loop.
 */

export { VOICE_WORKLET_SRC } from "./workletSrc";
import { VOICE_WORKLET_SRC } from "./workletSrc";


/** GOLO'S CHARACTER VOICE — heavier than the engine's base (a deep male
 *  already), pushed further down and thickened. ratio 0.8 ≈ -4 semitones
 *  of tape-style pitch+formant drop; the biquads add the chest. */
export const GOLO_PITCH_RATIO = 0.8;

let workletUrl: string | null = null;

function getWorkletUrl(): string {
  if (!workletUrl) {
    workletUrl = URL.createObjectURL(
      new Blob([VOICE_WORKLET_SRC], { type: "application/javascript" })
    );
  }
  return workletUrl;
}

export interface VoiceDspChain {
  /** Feed TTS buffer sources here. */
  input: AudioNode;
  /** Post-DSP analyser — the lipsync amplitude source (0..1 via rms). */
  analyser: AnalyserNode;
  setRatio: (r: number) => void;
  dispose: () => void;
}

/** Build Golu's full output chain on `ctx`. The chain stays alive for the
 *  whole session; sources plug into `input` per sentence. */
export async function createVoiceDsp(ctx: AudioContext): Promise<VoiceDspChain> {
  await ctx.audioWorklet.addModule(getWorkletUrl());

  const input = ctx.createGain();
  const pitch = new AudioWorkletNode(ctx, "golu-pitch", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  pitch.parameters.get("ratio")!.value = GOLO_PITCH_RATIO;

  // THE FORMANT SHELF — reshape the vocal tract around the shifted grain.
  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 72;
  const chest = ctx.createBiquadFilter();
  chest.type = "lowshelf";
  chest.frequency.value = 190;
  chest.gain.value = 4.5;
  const throat = ctx.createBiquadFilter();
  throat.type = "peaking";
  throat.frequency.value = 400;
  throat.Q.value = 0.9;
  throat.gain.value = 2.5;
  const soften = ctx.createBiquadFilter();
  soften.type = "highshelf";
  soften.frequency.value = 5200;
  soften.gain.value = -6;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.knee.value = 18;
  comp.ratio.value = 3;
  comp.attack.value = 0.004;
  comp.release.value = 0.16;

  const master = ctx.createGain();
  master.gain.value = 1.25;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;

  input.connect(pitch);
  pitch.connect(highpass);
  highpass.connect(chest);
  chest.connect(throat);
  throat.connect(soften);
  soften.connect(comp);
  comp.connect(master);
  master.connect(analyser);
  analyser.connect(ctx.destination);

  return {
    input,
    analyser,
    setRatio: (r: number) => {
      const p = pitch.parameters.get("ratio");
      if (p) p.value = Math.min(2, Math.max(0.5, r));
    },
    dispose: () => {
      try {
        pitch.disconnect();
        input.disconnect();
        analyser.disconnect();
      } catch {
        /* already torn down */
      }
    },
  };
}

/** Raw s16le mono PCM (e.g. Gemini Live's 24k output) → a WAV ArrayBuffer
 *  the Web Audio decoder can read. */
export function pcm16ToWav(pcm: ArrayBuffer, sampleRate: number): ArrayBuffer {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.byteLength, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.byteLength, true);
  const out = new Uint8Array(44 + pcm.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(new Uint8Array(pcm), 44);
  return out.buffer;
}
