"use client";

import type { Session } from "@google/genai";
import { pcm16ToWav, type VoiceDspChain } from "@/lib/voice/dsp";

/**
 * live — THE ONE WIRE (#62, the from-scratch rebuild).
 *
 * The old system had TWO brains (a browser Live socket gated on a build-time
 * env key + a three-round-trip relay trio) glued together with fallback
 * spaghetti — production almost always rode the relay, which is the exact
 * "no reply no sending no output" shape the teacher kept reporting.
 *
 * The rebuilt contract: the BACKEND owns the brain. POST /voice/session
 * answers {model, setup, credential} — gemini-3.8-live, thinking OFF, the
 * two document tools ON, captions both ways — and mints an EPHEMERAL TOKEN
 * so the API key never leaves the server. This module opens that ONE
 * WebSocket, streams the mic PCM up, and plays everything that comes down:
 *
 *   inputTranscription  → the teacher's words on screen (live transcript)
 *   outputTranscription → Golu's spoken words as captions (a muted phone works)
 *   modelTurn audio     → the character-voice DSP chain → speakers
 *   interrupted         → the true barge-in (server-side VAD cut him off)
 *   toolCall            → the document tools (POST /voice/tool) → sendToolResponse
 *   turnComplete        → the turn's bookkeeping ends
 *
 * Any failure here rejects fast (the 5s open ceiling) or calls onFail —
 * the engine gives ONE honest verdict and ends the session. No relays,
 * no silent fallbacks: one wire, one truth.
 */

/** 24 kHz mono s16le — Gemini Live's fixed output format. */
const LIVE_OUTPUT_RATE = 24000;
/** 16 kHz mono s16le — the input we feed it. */
const LIVE_INPUT_RATE = 16000;
/** A socket that cannot OPEN in 5s is a verdict, not a wait. */
const OPEN_CEILING_MS = 5000;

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
  toolCall?: {
    functionCalls?: Array<{
      id?: string;
      name?: string;
      args?: Record<string, unknown>;
    }>;
  };
}

export interface LiveSessionHooks {
  onUserText: (text: string) => void;
  onGoluText: (text: string) => void;
  onTalkingChange: (talking: boolean) => void;
  /** One Live function call → its response dict. The engine executes it
   *  (POST /voice/tool + local state + the compose dispatch when ready). */
  onToolCall: (
    name: string,
    args: Record<string, unknown>,
    id: string
  ) => Promise<Record<string, unknown>>;
  /** The wire died UN-invited (never fires for an intentional stop — the
   *  #63 closing flag). The optional close verdict carries the WS close
   *  code/reason when the browser gave one (the geo wall is close 1007
   *  with a location reason — finally readable instead of guessed). */
  onFail: (why?: string) => void;
  /** Bumped on EVERY server message — setupComplete included. Zero
   *  movement for too long means the socket is deaf (open but dead), and
   *  the engine's LIVE HEARTBEAT says so honestly. */
  onActivity?: () => void;
}

interface LiveHandle {
  session: Session;
}

let active: LiveHandle | null = null;
/** #63 THE CLOSING FLAG: an intentional stop (the teacher's tap) closes
 *  the socket, which fires onclose/onerror — the engine used to read its
 *  OWN teardown as a dead wire and flash the fallback verdict. Closing is
 *  OUR decision; only an un-invited death reaches onFail. */
let closing = false;

export function stopLiveSession() {
  closing = true;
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

/** Open THE ONE WIRE. Resolves with a push(chunk) sink once the socket is
 *  truly open; rejects fast so the engine can deliver its honest verdict. */
export async function tryStartLiveSession(opts: {
  /** The bootstrap credential (an ephemeral token — or the passthrough key). */
  apiKey: string;
  /** The resolved brain (gemini-3.8-live — the backend owns the name). */
  model: string;
  /** The bootstrap's LiveConnectConfig — sent verbatim. */
  setup: Record<string, unknown>;
  /** The bootstrap's apiVersion law ("v1alpha" for tokens — the SDK's own
   *  requirement; null for the key passthrough = the SDK default). */
  apiVersion?: string | null;
  ctx: AudioContext;
  chain: VoiceDspChain;
  onUserText: (t: string) => void;
  onGoluText: (t: string) => void;
  onTalkingChange: (talking: boolean) => void;
  onToolCall: (
    name: string,
    args: Record<string, unknown>,
    id: string
  ) => Promise<Record<string, unknown>>;
  onFail: (why?: string) => void;
  onActivity?: () => void;
}): Promise<(chunk: Float32Array) => void> {
  const { apiKey, model, setup, ctx, chain } = opts;

  // The heavy SDK is dynamic — it never touches the main bundle until a
  // voice session actually opens. THE APIVERSION LAW (the SDK's own console
  // warning): ephemeral tokens ride v1alpha only — the backend's bootstrap
  // owns the version; the key passthrough rides the default.
  const { GoogleGenAI, Modality } = await import("@google/genai");
  const ai = new GoogleGenAI({
    apiKey,
    ...(opts.apiVersion ? { httpOptions: { apiVersion: opts.apiVersion } } : {}),
  });
  closing = false; // a fresh wire — the closing flag is only for teardowns

  let openResolve: (() => void) | undefined;
  let openReject: ((why: Error) => void) | undefined;
  const opened = new Promise<void>((res, rej) => {
    openResolve = res;
    openReject = rej;
  });
  let outText = "";
  let inText = "";
  let talkingCount = 0;

  const session = await ai.live.connect({
    model,
    // THE SETUP IS THE BACKEND'S — thinking off, the document tools, Golu's
    // voice, the captions. The browser never invents brain config.
    config: { ...setup, responseModalities: [Modality.AUDIO] },
    callbacks: {
      onopen: () => {
        opts.onActivity?.(); // the socket opening is life too
        openResolve?.();
      },
      onmessage: (msg: LiveMessage) => {
        opts.onActivity?.(); // EVERY message is a heartbeat (setupComplete arrives as a bare {})
        const sc = msg.serverContent;
        if (sc) {
          const said = sc.inputTranscription?.text;
          if (said) {
            inText += said;
            opts.onUserText(inText.trim());
          }
          const spoken = sc.outputTranscription?.text;
          if (spoken) {
            outText += spoken;
            opts.onGoluText(outText.trim());
          }
          const audio = sc.modelTurn?.parts?.find((p) => p.inlineData?.data)
            ?.inlineData;
          if (audio?.data) {
            talkingCount += 1;
            opts.onTalkingChange(true);
            void playLiveAudio(audio.data, ctx, chain, () => {
              talkingCount = Math.max(0, talkingCount - 1);
              if (talkingCount === 0) opts.onTalkingChange(false);
            });
          }
          if (sc.interrupted) {
            // THE TRUE BARGE-IN — Gemini's own VAD heard the teacher and cut
            // the model off; we drop our queue instantly. #63: the interrupted
            // turn's partial caption clears too — the old code only reset on
            // turnComplete, so the next caption appended to the cut words.
            stopQueue();
            talkingCount = 0;
            outText = "";
            opts.onTalkingChange(false);
          }
          if (sc.turnComplete) {
            inText = "";
            outText = "";
          }
        }
        // THE FUNCTION-CALLING LAW — the model wants a document power.
        const calls = msg.toolCall?.functionCalls || [];
        if (calls.length) {
          void runToolCalls(calls, session, opts);
        }
      },
      onerror: (e) => {
        if (closing) return; // our own teardown is not a death
        openReject?.(new Error("live socket error"));
        opts.onFail(closeVerdict(e?.message));
      },
      onclose: (e) => {
        if (closing) return; // our own teardown is not a death
        // #63: the close verdict is READ, not guessed — code 1007/1008 with
        // a location reason is the geo wall, 1011 a sick server, and the
        // reason text rides to the engine for the honest line.
        const verdict = closeVerdict(
          e && typeof e.code === "number"
            ? `close ${e.code}${e.reason ? `: ${e.reason}` : ""}`
            : undefined
        );
        openReject?.(new Error("live socket closed"));
        opts.onFail(verdict);
      },
    },
  }).catch((err) => {
    // ai.live.connect itself refused (a retired name, a bad credential) —
    // surface the fast verdict the open ceiling would have said anyway.
    openReject?.(err instanceof Error ? err : new Error("live connect refused"));
    throw err;
  });

  await Promise.race([
    opened,
    new Promise((_, rej) =>
      window.setTimeout(() => rej(new Error("live open timeout")), OPEN_CEILING_MS)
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

/** The wire's own verdict, when the browser gave one (#63). */
function closeVerdict(raw?: string): string | undefined {
  const text = (raw || "").trim();
  return text || undefined;
}

/** One function call batch → POST /voice/tool per call → sendToolResponse.
 *  The ENGINE does the bookkeeping (state updates + the compose dispatch
 *  when ready); this layer only ferries the answers back into the session. */
async function runToolCalls(
  calls: NonNullable<LiveMessage["toolCall"]>["functionCalls"],
  session: Session,
  opts: { onToolCall: LiveSessionHooks["onToolCall"] }
) {
  const responses: Array<{ id?: string; name?: string; response: Record<string, unknown> }> = [];
  for (const call of calls || []) {
    const name = call?.name || "";
    if (!name) continue;
    // #63: a call WITHOUT an id used to be skipped forever — no response
    // ever rode back and the model hung waiting (the deaf-live shape). A
    // missing id is OURS to fabricate; the answer must always ride home.
    const id = call?.id || `fc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let response: Record<string, unknown> = { ok: false, error: "tool failed" };
    try {
      response = await opts.onToolCall(
        name,
        (call.args as Record<string, unknown>) || {},
        id
      );
    } catch {
      /* an honest {ok:false} rides back — the talk continues */
    }
    responses.push({ id, name, response });
  }
  try {
    if (responses.length) {
      session.sendToolResponse({ functionResponses: responses });
    }
  } catch {
    /* a dead socket says so through onFail */
  }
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
