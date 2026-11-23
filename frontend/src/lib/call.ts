/**
 * call.ts — THE QUILL CALL (#80).
 *
 * THE MANDATE (user: "research and use this
 * https://deepmind.google/models/model-cards/gemini-3-5-audio/ in voice
 * mode and make voice mode like a call back and forth conversation"):
 * voice stops being a widget and becomes a PHONE CALL — Quill listens and
 * SPEAKS back, live, both sides captioned.
 *
 * THE MODELS (the card's family, used for what each one IS):
 * - gemini-3.8-live  — the LIVE AGENT: audio in → audio out, pause
 *   detection, interruptions (barge-in), system instruction. This is the
 *   conversation itself. Live API WebSocket, response_modalities=["AUDIO"].
 * - gemini-3.5-transcribe-live — the card's LIVE TRANSCRIPTION model:
 *   continuous speech→text with AUTOMATIC language detection (the standing
 *   "intelligent language detection, general mic ai" mandate). When the
 *   agent model is not answerable on a key/network, the call degrades to
 *   this — captions keep flowing, Quill's guide line is spoken by the device.
 * - the one-shot composer clip rides gemini-3.5-transcribe (see backend
 *   /api/voice/transcribe) — a dedicated STT model, NOT a chat LLM.
 *
 * THE WIRE: the browser connects DIRECTLY to the Gemini Live API (the
 * @google/genai live client speaks the wss://generativelanguage.googleapis.com
 * WebSocket) with the teacher's OWN BYOK key (sd_byok_gemini). No server hop
 * for voice — Vercel cannot hold a WebSocket, and the #77 diagnosis proved
 * the app's Google traffic already flows on these networks. The key never
 * passes through our servers (the BYOK law, unchanged).
 *
 * THE FALLBACK LADDER (near-zero-error mandate):
 *   L1 gemini-3.8-live full-duplex call (audio both ways, barge-in)
 *   L2 gemini-3.5-transcribe-live captions (the call still works)
 *   L3 the honest error card in CallOverlay — never a silent death.
 *
 * THE AUDIO WIRE (Live API technical spec):
 *   input  — raw 16-bit PCM, 16 kHz, mono, little-endian
 *   output — raw 16-bit PCM, 24 kHz, mono, little-endian
 * The mic is captured at the device rate, linear-resampled to 16 kHz,
 * and sent in ~100 ms slices; replies are queued into a 24 kHz
 * AudioContext and silenced the instant the server reports an interruption.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { getGeminiKey } from "@/lib/api";

// ---------------------------------------------------------------------------
// the shape the UI speaks
// ---------------------------------------------------------------------------

export type CallPhase = "idle" | "connecting" | "live" | "ended" | "error";

export interface CallLine {
  who: "you" | "quill";
  text: string;
}

export interface CallCallbacks {
  onPhase: (phase: CallPhase) => void;
  /** Status line words (Roman Urdu, teacher-facing). */
  onStatus: (text: string) => void;
  /** Live, still-moving caption for the side currently talking. */
  onInterim: (who: "you" | "quill", text: string) => void;
  /** The mic loudness 0..1 — the rings follow it. */
  onMicLevel: (level: number) => void;
  /** Quill's loudness 0..1 — the rings follow it while he talks. */
  onVoiceLevel: (level: number) => void;
  /** True while Quill's voice is actually on the speaker. */
  onSpeaking?: (speaking: boolean) => void;
  /** Honest failure — the overlay shows the fix. */
  onError: (message: string, code: string) => void;
  /** The call's settled words, handed to the composer when it ends. */
  onTranscript?: (lines: CallLine[]) => void;
}

// ---------------------------------------------------------------------------
// the persona — the call's one job is a warm, short, honest conversation
// ---------------------------------------------------------------------------

export const QUILL_CALL_PERSONA = [
  "You are Quill — QuillBit ka dost, the friendly helper for Pakistani teachers.",
  "This is a LIVE PHONE CALL: you talk with your voice and the teacher talks with theirs.",
  "Rules:",
  "1) SPEAK SHORT: 1-3 short sentences per turn, spoken style. Never use markdown, lists, links or emojis in speech.",
  "2) MIRROR THE TEACHER'S TONGUE: if they speak Roman Urdu, answer in Roman Urdu; English, answer English; Urdu script, answer in spoken Urdu. Match them naturally.",
  "3) This app makes documents: exam papers, worksheets, notes, rubrics, solved papers. Documents are NOT generated inside the call. If the teacher asks for a paper or worksheet, warmly tell them: 'Call ke andar document nahi banta — call khatam kar ke chat mein likhein, ya call ki baat chat mein le jaayein' — then briefly summarize their requirement in 1-2 sentences so it is easy to paste in chat.",
  "4) You may ask at most 1-2 short helpful questions (class, subject, board) — but keep every turn short.",
  "5) Never invent chapters, papers, board names or fake facts. If unsure, say you are unsure.",
  "6) If the teacher says bye or khatam, say a warm short goodbye.",
  "7) Be warm, respectful and a little playful — a good phone call, not a lecture.",
].join(" ");

// ---------------------------------------------------------------------------
// audio helpers
// ---------------------------------------------------------------------------

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SLICE_MS = 100; // ~100 ms PCM slices — the call's heartbeat
const CALL_CAP_MS = 10 * 60 * 1000; // end just before the server would

function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function resampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === INPUT_RATE) return input;
  const ratio = fromRate / INPUT_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(
      null,
      Array.from(bytes.subarray(i, i + CHUNK)) as unknown as number[]
    );
  }
  return btoa(bin);
}

function base64ToPcm16(b64: string): Int16Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // little-endian 16-bit — always an even length
  const usable = bytes.length - (bytes.length % 2);
  return new Int16Array(bytes.buffer, 0, usable / 2);
}

function levelOf(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i] - 128) / 128;
    if (v > peak) peak = v;
  }
  return Math.min(1, peak * 1.6);
}

/** An honest, teacher-facing reason from a close/error code. */
function closeMessage(code: string, raw: string): string {
  const s = `${code} ${raw || ""}`.toLowerCase();
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted"))
    return "Call ki limit seedhi ho gayi — thori dair baad dobara call karein.";
  if (s.includes("401") || s.includes("403") || s.includes("permission") || s.includes("api_key"))
    return "Gemini key is call ko mane nahi — Settings mein apni key check karein.";
  if (s.includes("failed to fetch") || s.includes("network") || s.includes("1006"))
    return "Call ka net connection toot gaya — dobara call karein.";
  return "Call mein gadbad aa gayi — dobara koshish karein.";
}

// ---------------------------------------------------------------------------
// the engine — one object owns the whole call, ladder included
// ---------------------------------------------------------------------------

export class CallEngine {
  private cb: CallCallbacks;
  private mode: "agent" | "transcribe";
  private session: any = null;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private processor: any = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Uint8Array<ArrayBuffer> | null = null;
  private meterRaf = 0;
  private sliceTimer = 0;
  private capTimer = 0;
  private pending: Float32Array[] = [];
  private playQueue: AudioBufferSourceNode[] = [];
  private playCursor = 0; // the WebAudio clock the next slice may start at
  private playAnalyser: AnalyserNode | null = null;
  private playBuf: Uint8Array<ArrayBuffer> | null = null;
  private playRaf = 0;
  private muted = false;
  private stopped = true;
  private sendShape: "audio" | "media" | null = null;
  private transcript: CallLine[] = [];

  constructor(opts: { mode?: "agent" | "transcribe"; callbacks: CallCallbacks }) {
    this.mode = opts.mode ?? "agent";
    this.cb = opts.callbacks;
  }

  get running(): boolean {
    return !!this.session && !this.stopped;
  }

  // -- the one start path --------------------------------------------------

  async start(): Promise<void> {
    this.stopped = false;
    this.transcript = [];
    this.cb.onPhase("connecting");
    this.cb.onStatus("Quill ko call lag rahi hai…");

    // THE BYOK GATE: the call is browser→Google direct; no key, no call —
    // an honest card instead of a silent loop.
    const key = getGeminiKey();
    if (!key) {
      this.cb.onPhase("error");
      this.cb.onError(
        "Call ke liye apni Gemini key chahiye — Settings mein key daalein, phir call lagayein.",
        "no-key"
      );
      return;
    }

    // THE MIC: the browser's own honest permission prompt.
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e: unknown) {
      const name = (e as { name?: string })?.name || "";
      this.stopped = true;
      this.cb.onPhase("error");
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.cb.onError(
          "Mic ki ijazat nahi hai — browser ke address bar ke mic icon se Allow karein, phir dobara call karein.",
          "not-allowed"
        );
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        this.cb.onError("Mic nahi mila — device ka mic check karein.", "no-device");
      } else {
        this.cb.onError("Mic shuru nahi ho saka — dobara call karein.", name || "mic");
      }
      return;
    }

    // THE LADDER: L1 the live agent; if that model is not answerable on
    // this key, one quiet drop to L2 (the card's live transcription).
    try {
      await this.connect(key);
    } catch (firstErr) {
      if (this.mode === "agent") {
        this.mode = "transcribe";
        this.cb.onStatus("Call doosre model par lag rahi hai…");
        try {
          await this.connect(key);
          return;
        } catch {
          this.stopped = true;
          this.teardown();
          this.cb.onPhase("error");
          this.cb.onError(closeMessage("connect", ""), "connect");
          return;
        }
      }
      this.stopped = true;
      this.teardown();
      this.cb.onPhase("error");
      const raw = (firstErr as { message?: string })?.message || "";
      this.cb.onError(closeMessage("connect", raw), "connect");
    }
  }

  private async connect(key: string): Promise<void> {
    const { GoogleGenAI, Modality } = await import("@google/genai");
    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: { apiVersion: "v1beta" },
    });
    const isAgent = this.mode === "agent";
    const model = isAgent ? "gemini-3.8-live" : "gemini-3.5-transcribe-live";
    const config: any = isAgent
      ? {
          responseModalities: [Modality.AUDIO],
          systemInstruction: QUILL_CALL_PERSONA,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        }
      : {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: { languageCodes: [] }, // automatic language detection
        };

    const session = await ai.live.connect({
      model,
      config,
      callbacks: {
        onopen: () => {
          if (this.stopped) return;
          this.cb.onPhase("live");
          this.cb.onStatus(isAgent ? "Quill sun raha hai — boliye!" : "Sun raha hoon — boliye…");
          this.startMicWire();
          this.armCapTimer();
        },
        onmessage: (msg: any) => {
          if (!this.stopped) this.onMessage(msg, isAgent);
        },
        onerror: (e: { message?: string } | undefined) => {
          if (this.stopped) return;
          this.teardown();
          this.cb.onPhase("error");
          this.cb.onError(closeMessage("ws", e?.message || ""), "ws-error");
        },
        onclose: (e: { reason?: string; code?: number } | undefined) => {
          if (this.stopped) return;
          this.teardown();
          this.cb.onPhase("error");
          this.cb.onError(
            closeMessage(String(e?.code ?? ""), e?.reason || ""),
            "ws-close"
          );
        },
      },
    });
    // THE STOP-DURING-CONNECT RACE: the user hung up while the handshake
    // was in flight — the fresh session is closed on arrival, never leaked.
    if (this.stopped) {
      try {
        session?.close?.();
      } catch {
        /* already gone */
      }
      return;
    }
    this.session = session;
  }

  // -- the messages the server sends ---------------------------------------

  private onMessage(msg: any, isAgent: boolean): void {
    const sc = msg?.serverContent;
    if (!sc) return; // setupComplete and friends — nothing to show

    const inputText: string | undefined = sc.inputTranscription?.text;
    const outputText: string | undefined = sc.outputTranscription?.text;

    if (inputText && inputText.trim()) {
      this.cb.onInterim("you", inputText.trim());
      // accumulate the teacher's words; the settled copy lands on turn end
      this.lastInput = `${this.lastInput} ${inputText.trim()}`.trim();
    }
    if (outputText && outputText.trim()) {
      this.cb.onInterim("quill", outputText.trim());
      this.lastOutput = `${this.lastOutput} ${outputText.trim()}`.trim();
    }

    // THE VOICE — raw PCM 24 kHz slices, queued in order.
    const parts = sc.modelTurn?.parts ?? [];
    for (const p of parts) {
      const data = p?.inlineData?.data;
      if (data) this.enqueueAudio(data);
    }

    // THE BARGE-IN — the teacher spoke over Quill: silence him NOW.
    if (sc.interrupted) {
      this.stopPlayback();
    }

    if (sc.turnComplete) {
      if (this.lastInput) {
        this.transcript.push({ who: "you", text: this.lastInput });
        this.cb.onInterim("you", "");
        this.lastInput = "";
      }
      if (this.lastOutput) {
        this.transcript.push({ who: "quill", text: this.lastOutput });
        this.cb.onInterim("quill", "");
        this.lastOutput = "";
      }
      // L2 (transcribe mode) has no voice of its own — the FIRST settled
      // turn gets one honest spoken guide line from the device voice.
      if (!isAgent && !this.guideSpoken && this.transcript.length > 0) {
        this.guideSpoken = true;
        this.speakGuide();
      }
    }
  }

  private lastInput = "";
  private lastOutput = "";
  private guideSpoken = false;

  /** L2's honest voice: the device speaks Quill's one guide line. */
  private speakGuide(): void {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      const u = new SpeechSynthesisUtterance(
        "Samajh gaya. Call ke andar document nahi banta — call khatam kar ke neeche wala button dabayein, main aap ki baat chat mein le jaunga."
      );
      u.lang = "en-IN";
      u.rate = 0.95;
      synth.cancel();
      synth.speak(u);
    } catch {
      /* the device that cannot speak still shows captions */
    }
  }

  // -- the audio wires ------------------------------------------------------

  private startMicWire(): void {
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new Ctor();
      this.micCtx = ctx;
      const src = ctx.createMediaStreamSource(this.micStream!);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      this.micAnalyser = analyser;
      this.micBuf = new Uint8Array(analyser.frequencyBinCount);

      // the level loop — one rAF, the rings follow the real voice
      const tick = () => {
        if (!this.micAnalyser || !this.micBuf) return;
        this.cb.onMicLevel(levelOf(this.micAnalyser, this.micBuf));
        this.meterRaf = requestAnimationFrame(tick);
      };
      this.meterRaf = requestAnimationFrame(tick);

      // THE CAPTURE WIRE — ScriptProcessorNode: universal, plain, works in
      // every browser that getUserMedia works in.
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      this.processor = proc;
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (this.muted) return;
        const input = ev.inputBuffer.getChannelData(0);
        this.pending.push(resampleTo16k(input, ctx.sampleRate));
      };
      // keep the node alive — the graph would GC a dangling processor
      const silent = ctx.createGain();
      silent.gain.value = 0;
      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      // the send heartbeat — drains `pending` into the session
      this.sliceTimer = window.setInterval(() => this.drainPending(), SLICE_MS);
    } catch {
      // wiring failed but the session lives — captions may still flow
      this.cb.onStatus("Mic wire nahi bandhi — baat phir bhi chal sakti hai.");
    }
  }

  private drainPending(): void {
    if (!this.session || this.stopped) return;
    if (this.muted) {
      this.pending = [];
      return;
    }
    if (this.pending.length === 0) return;
    // concat the slices the wire collected since the last beat
    let total = 0;
    for (const p of this.pending) total += p.length;
    const merged = new Float32Array(total);
    let at = 0;
    for (const p of this.pending) {
      merged.set(p, at);
      at += p.length;
    }
    this.pending = [];
    const pcm = floatToPcm16(merged);
    const data = pcm16ToBase64(pcm);
    const mimeType = "audio/pcm;rate=16000";
    try {
      // THE SHAPE HANDSHAKE: current SDK speaks `audio`; the first call
      // locks whichever shape THIS build answers to — no noisy retries.
      if (this.sendShape === null) {
        try {
          this.session.sendRealtimeInput({ audio: { data, mimeType } });
          this.sendShape = "audio";
        } catch {
          this.session.sendRealtimeInput({ media: { data, mimeType } });
          this.sendShape = "media";
        }
      } else if (this.sendShape === "audio") {
        this.session.sendRealtimeInput({ audio: { data, mimeType } });
      } else {
        this.session.sendRealtimeInput({ media: { data, mimeType } });
      }
    } catch {
      // one dropped slice on a shaky second is fine — the call carries on
    }
  }

  private enqueueAudio(b64: string): void {
    try {
      if (!this.outCtx) {
        const Ctor: typeof AudioContext =
          window.AudioContext || (window as any).webkitAudioContext;
        this.outCtx = new Ctor({ sampleRate: OUTPUT_RATE });
        const analyser = this.outCtx.createAnalyser();
        analyser.fftSize = 512;
        analyser.connect(this.outCtx.destination);
        this.playAnalyser = analyser;
        this.playBuf = new Uint8Array(analyser.frequencyBinCount);
        this.playCursor = 0;
        const tick = () => {
          if (!this.playAnalyser || !this.playBuf) return;
          this.cb.onVoiceLevel(levelOf(this.playAnalyser, this.playBuf));
          this.playRaf = requestAnimationFrame(tick);
        };
        this.playRaf = requestAnimationFrame(tick);
      }
      const pcm = base64ToPcm16(b64);
      if (!pcm.length) return;
      const buf = this.outCtx.createBuffer(1, pcm.length, OUTPUT_RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = this.outCtx.createBufferSource();
      src.buffer = buf;
      src.connect(this.playAnalyser!);
      const now = this.outCtx.currentTime;
      if (this.playCursor < now) this.playCursor = now; // the queue never rewinds
      src.start(this.playCursor);
      this.playCursor += buf.duration;
      this.playQueue.push(src);
      this.cb.onSpeaking?.(true);
      src.onended = () => {
        this.playQueue = this.playQueue.filter((s) => s !== src);
        if (this.playQueue.length === 0) this.cb.onSpeaking?.(false);
      };
    } catch {
      /* a bad slice never kills the call */
    }
  }

  private stopPlayback(): void {
    for (const s of this.playQueue) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playQueue = [];
    if (this.outCtx) this.playCursor = this.outCtx.currentTime;
    this.cb.onSpeaking?.(false);
  }

  // -- the controls ----------------------------------------------------------

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.pending = [];
  }

  /** Graceful end — the user hung up (or the cap fired). */
  end(reason?: "user" | "cap"): void {
    if (reason === "cap") {
      this.transcript.push({
        who: "quill",
        text: "Call ki limit purani ho gayi — chat mein kaam continue karein!",
      });
    }
    this.stop();
    this.cb.onMicLevel(0);
    this.cb.onVoiceLevel(0);
    this.cb.onTranscript?.(this.getTranscript());
  }

  stop(): void {
    this.stopped = true;
    try {
      this.session?.close?.();
    } catch {
      /* already gone */
    }
    this.session = null;
    this.teardown();
  }

  private armCapTimer(): void {
    if (this.capTimer) window.clearTimeout(this.capTimer);
    this.capTimer = window.setTimeout(() => {
      if (!this.stopped) this.end("cap");
    }, CALL_CAP_MS);
  }

  private teardown(): void {
    if (this.sliceTimer) {
      window.clearInterval(this.sliceTimer);
      this.sliceTimer = 0;
    }
    if (this.capTimer) {
      window.clearTimeout(this.capTimer);
      this.capTimer = 0;
    }
    if (this.meterRaf) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = 0;
    }
    if (this.playRaf) {
      cancelAnimationFrame(this.playRaf);
      this.playRaf = 0;
    }
    this.stopPlayback();
    try {
      this.processor?.disconnect?.();
    } catch {
      /* noop */
    }
    this.processor = null;
    try {
      this.micCtx?.close();
    } catch {
      /* noop */
    }
    this.micCtx = null;
    try {
      this.outCtx?.close();
    } catch {
      /* noop */
    }
    this.outCtx = null;
    this.playAnalyser = null;
    this.micAnalyser = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.pending = [];
  }

  getTranscript(): CallLine[] {
    return this.transcript.slice();
  }
}
