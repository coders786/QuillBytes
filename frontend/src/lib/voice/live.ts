"use client";

import type { Session } from "@google/genai";
import { pcm16ToWav, type VoiceDspChain } from "@/lib/voice/dsp";

/**
 * live — THE GEMINI FLASH LIVE PATH (overhaul mandate #2):
 * "Integrate the Gemini Live API (Multimodal Live) for real-time,
 *  low-latency, back-and-forth voice interaction... autonomous human
 *  listener... handling mid-sentence interruptions (barge-in) naturally."
 *
 * When a `NEXT_PUBLIC_GEMINI_API_KEY` is configured, the session opens a
 * real WebSocket to the Multimodal Live API: the teacher's PCM stream
 * flows UP continuously, Gemini's server-side VAD detects turns, its own
 * interruption signal (`serverContent.interrupted`) is the true barge-in,
 * and its audio answer streams DOWN into the same DSP character-voice
 * chain as the relay. Input/output transcriptions ride along, so the UI
 * and the silent intake extractor see exactly the same events as the
 * relay brain produces. Any failure degrades to the relay brain — the
 * hands-free contract never breaks.
 */

const DEFAULT_LIVE_MODEL =
  process.env.NEXT_PUBLIC_GEMINI_LIVE_MODEL || "gemini-2.0-flash-live-001";

/** The Live model ids a teacher may pick (#57 — the "Golu voice" picker).
 *  A pick that refuses to connect degrades to the relay brain — the
 *  hands-free contract never breaks on a retired name. */
export const LIVE_MODEL_IDS = new Set([
  "gemini-3.1-live",
  "gemini-3.5-flash-live-preview",
  "gemini-2.0-flash-live-001",
]);

/** 24 kHz mono s16le — Gemini Live's fixed output format. */
const LIVE_OUTPUT_RATE = 24000;
/** 16 kHz mono s16le — the input we feed it. */
const LIVE_INPUT_RATE = 16000;

interface LiveMessage {
  serverContent?: {
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: {
      parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
    };
    interrupted?: boolean;
    turnComplete?: boolean;
  };
}

export interface LiveSessionHooks {
  onUserText: (text: string) => void;
  onUserTurnEnd: () => void;
  onGoluText: (text: string) => void;
  onTalkingChange: (talking: boolean) => void;
  onFail: () => void;
  /** #60: bumped on EVERY server message — setupComplete included. Zero
   *  movement for too long means the socket is deaf (open but dead), and
   *  the engine's LIVE HEARTBEAT falls back to the relay honestly. */
  onActivity?: () => void;
}

interface LiveHandle {
  session: Session;
}

let active: LiveHandle | null = null;

export function stopLiveSession() {
  if (active) {
    try {
      active.session.close();
    } catch {
      /* already closed */
    }
    active = null;
  }
}

/** Downsample one capture chunk (ctx rate) to 16k s16le base64 PCM. */
function chunkToPcmBase64(chunk: Float32Array, srcRate: number): string {
  const ratio = srcRate / LIVE_INPUT_RATE;
  const outLen = Math.max(1, Math.floor(chunk.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = chunk[i0] ?? 0;
    const b = chunk[Math.min(chunk.length - 1, i0 + 1)] ?? 0;
    const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + 0x8000) as unknown as number[]
    );
  }
  return btoa(bin);
}

/** Open the Live session. Resolves with a push(chunk) sink once the socket
 *  is truly open; rejects fast so the engine can fall back to the relay. */
export async function tryStartLiveSession(opts: {
  /** The teacher's picked Live model (#57); absent -> the deployed default. */
  model?: string;
  apiKey: string;
  lang: string;
  system: string;
  ctx: AudioContext;
  chain: VoiceDspChain;
  onUserText: (t: string) => void;
  onUserTurnEnd: () => void;
  onGoluText: (t: string) => void;
  onTalkingChange: (talking: boolean) => void;
  onFail: () => void;
  /** #60: the heartbeat — see LiveSessionHooks.onActivity. */
  onActivity?: () => void;
}): Promise<(chunk: Float32Array) => void> {
  const { apiKey, system, ctx, chain } = opts;
  const model = opts.model || DEFAULT_LIVE_MODEL;
  const hooks: LiveSessionHooks = {
    onUserText: opts.onUserText,
    onUserTurnEnd: opts.onUserTurnEnd,
    onGoluText: opts.onGoluText,
    onTalkingChange: opts.onTalkingChange,
    onFail: opts.onFail,
    onActivity: opts.onActivity,
  };

  // The heavy SDK is dynamic — it never touches the main bundle when no
  // key is configured (the overwhelmingly common production case).
  const { GoogleGenAI, Modality } = await import("@google/genai");
  const ai = new GoogleGenAI({ apiKey });

  let openResolve: () => void;
  const opened = new Promise<void>((res) => {
    openResolve = res;
  });
  let outText = "";
  let inText = "";
  let talkingCount = 0;

  const session = await ai.live.connect({
    model,
    config: {
      responseModalities: [Modality.AUDIO],
      systemInstruction: system,
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: "Charon" }, // Golu is a he — deep
        },
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
    callbacks: {
      onopen: () => {
        hooks.onActivity?.(); // the socket opening is life too
        openResolve!();
      },
      onmessage: (msg: LiveMessage) => {
        hooks.onActivity?.(); // #60: EVERY message is a heartbeat (setupComplete arrives as a bare {})
        const sc = msg.serverContent;
        if (!sc) return;
        const said = sc.inputTranscription?.text;
        if (said) {
          inText += said;
          hooks.onUserText(inText.trim());
        }
        const spoken = sc.outputTranscription?.text;
        if (spoken) {
          outText += spoken;
          hooks.onGoluText(outText.trim());
        }
        const audio = sc.modelTurn?.parts?.find((p) => p.inlineData?.data)
          ?.inlineData;
        if (audio?.data) {
          talkingCount += 1;
          hooks.onTalkingChange(true);
          void playLiveAudio(audio.data, ctx, chain, () => {
            talkingCount = Math.max(0, talkingCount - 1);
            if (talkingCount === 0) hooks.onTalkingChange(false);
          });
        }
        if (sc.interrupted) {
          // THE TRUE BARGE-IN — Gemini's own VAD heard the teacher and cut
          // the model off; we drop our queue instantly.
          stopQueue();
          talkingCount = 0;
          hooks.onTalkingChange(false);
        }
        if (sc.turnComplete) {
          if (inText.trim()) hooks.onUserTurnEnd();
          inText = "";
          outText = "";
        }
      },
      onerror: () => {
        hooks.onFail();
      },
      onclose: () => {
        hooks.onFail();
      },
    },
  });

  await Promise.race([
    opened,
    new Promise((_, rej) =>
      window.setTimeout(() => rej(new Error("live open timeout")), 5000)
    ),
  ]);

  active = { session };

  return (chunk: Float32Array) => {
    if (!active) return;
    try {
      session.sendRealtimeInput({
        media: {
          data: chunkToPcmBase64(chunk, ctx.sampleRate),
          mimeType: `audio/pcm;rate=${LIVE_INPUT_RATE}`,
        },
      });
    } catch {
      /* a dropped chunk never breaks the session */
    }
  };
}

// ---- the DOWN audio queue (all through Golu's DSP chain) ----------------

let queue: AudioBufferSourceNode[] = [];

function stopQueue() {
  for (const src of queue) {
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
  }
  queue = [];
}

async function playLiveAudio(
  base64Pcm: string,
  ctx: AudioContext,
  chain: VoiceDspChain,
  onDone: () => void
) {
  try {
    const bin = atob(base64Pcm);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const wav = pcm16ToWav(bytes.buffer, LIVE_OUTPUT_RATE);
    const buffer = await ctx.decodeAudioData(wav);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(chain.input);
    src.onended = () => {
      queue = queue.filter((s) => s !== src);
      onDone();
    };
    queue.push(src);
    src.start();
  } catch {
    onDone();
  }
}
