/**
 * call.ts — THE CALL THAT RINGS IN PAKISTAN (#82).
 *
 * THE ROOT CAUSE THIS FILE FIXES (found live during #82): the #80/#81 call
 * dialed Google's Live API DIRECTLY from the browser. The Gemini API enforces
 * a location allowlist (proven: the same key returns 400 FAILED_PRECONDITION
 * "User location is not supported for the API use" from an unsupported
 * egress), and Pakistani teachers are outside it — the direct dial could
 * never connect for the real audience. The user called it plainly: "live
 * call is not working have you tested it??"
 *
 * THE FIX: the Gemini leg rides OUR backend (the same US egress as chat,
 * OCR and the one-shot mic):
 *
 *   L1 THE RELAYED LIVE CALL (Chromium): one duplex-streamed fetch —
 *      mic PCM streams UP as NDJSON frames, captions + 24 kHz PCM stream
 *      DOWN the same request. The server holds the Gemini Live session.
 *      Real-time both ways, barge-in, live captions. A leg is capped below
 *      the function ceiling and the engine redials transparently — the
 *      call continues past the cap.
 *   L2 THE WALKIE (every browser, or when L1 is refused): the device's
 *      energy VAD cuts each spoken turn, the turn POSTs to
 *      /api/voice/call/turn (the dedicated STT ladder + the short-turn
 *      call brain), and the device voice speaks Quill's reply. Slightly
 *      less live, always real, honest silence.
 *
 * THE KEY LAW: the call runs on the SERVER KEY POOL — the teacher needs no
 * key to call Quill. Their own key (sd_byok_gemini) still rides every
 * request as X-Gemini-Key and is honored first by the server.
 *
 * THE AUDIO WIRE:
 *   L1 input  — raw 16-bit PCM, 16 kHz, mono, little-endian (NDJSON frames)
 *   L1 output — raw 16-bit PCM, 24 kHz, mono, little-endian (NDJSON frames)
 *   L2 turns  — the turn's PCM wrapped in a minimal WAV header (universal)
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { getGeminiKey } from "@/lib/api";
import { speakBilingual, cancelSpeak } from "@/lib/voicePick";
import {
  speakGemini,
  cancelGemini,
  getVoiceId,
  getEffectiveVoiceGender,
} from "@/lib/geminiVoice";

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
  /** A settled line during the call — the rolling strip shows it now. */
  onLine?: (line: CallLine) => void;
  /** The mic loudness 0..1 — the rings follow it. */
  onMicLevel: (level: number) => void;
  /** Quill's loudness 0..1 — the rings follow it while he talks (L1). */
  onVoiceLevel: (level: number) => void;
  /** True while Quill's voice is actually on the speaker. */
  onSpeaking?: (speaking: boolean) => void;
  /** Honest failure — the overlay shows the fix. */
  onError: (message: string, code: string) => void;
  /** The call's settled words, handed to the composer when it ends. */
  onTranscript?: (lines: CallLine[]) => void;
}

// ---------------------------------------------------------------------------
// audio helpers
// ---------------------------------------------------------------------------

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SLICE_MS = 100; // the mic send heartbeat (L1 frames / L2 VAD feed)
const RELAY_CONNECT_TIMEOUT_MS = 4500; // headers must arrive in time — or walkie
const CALL_CAP_MS = 10 * 60 * 1000; // the call's total ceiling (all legs)
const TURN_MAX_MS = 15000; // one walkie turn can never exceed this
const TURN_END_SILENCE_MS = 850; // this much quiet ends a walkie turn
const TURN_MIN_SPEECH_MS = 280; // shorter "speech" is noise, never a turn
const TURN_BARGE_MS = 260; // mic speech this long barges into Quill (L2)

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
  const usable = bytes.length - (bytes.length % 2);
  return new Int16Array(bytes.buffer, 0, usable / 2);
}

/** A minimal 44-byte WAV header around 16-bit mono PCM — the universal
 * container the walkie turn travels in (every browser writes it, the
 * backend's transcribe ladder reads it). */
function pcm16ToWav(pcm: Int16Array, rate: number): ArrayBuffer {
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const dv = new DataView(bytes.buffer);
  const w = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  dv.setUint32(4, 36 + pcm.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); // byte rate
  dv.setUint16(32, 2, true); // block align
  dv.setUint16(34, 16, true); // bits
  w(36, "data");
  dv.setUint32(40, pcm.length * 2, true);
  let at = 44;
  for (let i = 0; i < pcm.length; i++, at += 2) dv.setInt16(at, pcm[i], true);
  return bytes.buffer;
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

/** An honest, teacher-facing reason from a close/error shape. */
function closeMessage(code: string, raw: string): string {
  const s = `${code} ${raw || ""}`.toLowerCase();
  if (s.includes("503") || s.includes("no gemini key"))
    return "Call ki keys abhi set nahi hain — Settings mein apni Gemini key daalein, phir call lagayein.";
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted"))
    return "Call ki limit seedhi ho gayi — thori dair baad dobara call karein.";
  if (s.includes("401") || s.includes("403") || s.includes("permission") || s.includes("api_key"))
    return "Gemini key is call ko mane nahi — Settings mein apni key check karein.";
  if (s.includes("failed to fetch") || s.includes("network") || s.includes("1006"))
    return "Call ka net connection toot gaya — dobara call karein.";
  return "Call mein gadbad aa gayi — dobara koshish karein.";
}

// ---------------------------------------------------------------------------
// the engine — one object owns the whole call, both legs included
// ---------------------------------------------------------------------------

export class CallEngine {
  private cb: CallCallbacks;
  private legMode: "relay" | "walkie" = "relay";
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private processor: any = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Uint8Array<ArrayBuffer> | null = null;
  private meterRaf = 0;
  private playAnalyser: AnalyserNode | null = null;
  private playBuf: Uint8Array<ArrayBuffer> | null = null;
  private playRaf = 0;
  private sliceTimer = 0;
  private capTimer = 0;

  // -- the L1 relay wire --
  private upPush: ((frame: Record<string, unknown>) => void) | null = null;
  private legAbort: AbortController | null = null;

  // -- the L2 walkie wire --
  private turnAbort: AbortController | null = null;
  private turnPcm: Int16Array[] = [];
  private turnSamples = 0;
  private turnSpeechMs = 0;
  private turnSilenceMs = 0;
  private turnSpeaking = false;
  private turnHot = 0; // consecutive above-threshold frames
  private turnMaxSamples = 0;
  private floor = 0.008;
  private floorFrames = 0;
  private context: CallLine[] = []; // the rolling conversation (L2 brain)

  private pending: Float32Array[] = [];
  private playQueue: AudioBufferSourceNode[] = [];
  private playCursor = 0;
  private muted = false;
  private busy = false;
  private turnFailed = false;
  private stopped = true;
  private callStart = 0;
  private transcript: CallLine[] = [];
  private lastInput = "";
  private lastOutput = "";

  constructor(opts: { callbacks: CallCallbacks }) {
    this.cb = opts.callbacks;
  }

  get running(): boolean {
    return !this.stopped;
  }

  // -- the one start path --------------------------------------------------

  async start(): Promise<void> {
    this.stopped = false;
    this.transcript = [];
    this.context = [];
    this.callStart = Date.now();
    this.cb.onPhase("connecting");
    this.cb.onStatus("Quill ko call lag rahi hai…");

    // THE MIC: the browser's own honest permission prompt. (No key gate —
    // the call runs on the server pool; the teacher needs no key.)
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

    this.armCapTimer();

    // THE LADDER: L1 the relayed live call (duplex streaming — Chromium);
    // any refusal drops, honestly announced, to L2 the walkie.
    if (this.canDuplex()) {
      try {
        await this.runLegs();
        return;
      } catch (e) {
        if (this.stopped) return;
        // the relay is refused — drop the leg cleanly, the walkie takes over
        console.warn(
          "[call] relay refused — the walkie takes over:",
          (e as { message?: string })?.message || "unknown"
        );
        try {
          this.legAbort?.abort();
        } catch {
          /* already gone */
        }
        this.upPush = null;
        this.legMode = "walkie";
        this.cb.onStatus("Call walkie mode mein lag rahi hai…");
      }
    } else {
      this.legMode = "walkie";
    }

    try {
      this.startMicWire();
      this.cb.onPhase("live");
      this.cb.onStatus("Sun raha hoon — boliye…");
    } catch {
      this.stopped = true;
      this.teardown();
      this.cb.onPhase("error");
      this.cb.onError("Mic wire nahi bandhi — dobara call karein.", "mic-wire");
    }
  }

  /** The honest capability probe: a duplex-streamed fetch body is a
   * Chromium feature — Safari/Firefox refuse it at the call site, and the
   * refusal IS the probe. No guessing in advance. */
  private canDuplex(): boolean {
    return (
      typeof ReadableStream !== "undefined" &&
      typeof (globalThis as any).Request === "function" &&
      typeof AbortController !== "undefined"
    );
  }

  // -- L1: the relayed live call -------------------------------------------

  private async runLegs(): Promise<void> {
    let legs = 0;
    while (!this.stopped && Date.now() - this.callStart < CALL_CAP_MS) {
      try {
        const verdict = await this.runLeg();
        if (this.stopped) return;
        if (verdict === "done") return;
        legs += 1;
        if (Date.now() - this.callStart >= CALL_CAP_MS) break;
        this.cb.onStatus(`Call dobara lag rahi hai… (leg ${legs + 1})`);
      } catch (e: unknown) {
        if (this.stopped) return;
        throw e; // the ladder falls to the walkie
      }
    }
    if (!this.stopped) this.end("cap");
  }

  private async runLeg(): Promise<"continue" | "done"> {
    const headers: Record<string, string> = {
      "Content-Type": "application/x-ndjson",
    };
    const key = getGeminiKey();
    if (key) headers["X-Gemini-Key"] = key;
    // THE TEACHER'S VOICE ON THE CALL (#91): the relay validates the name
    // against the ONE roster and the live session speaks HER pick — the
    // #88 defect (a Settings choice that never reached the premium leg)
    // dies here.
    headers["X-Call-Voice"] = getVoiceId();

    // THE UP WIRE — the stream enqueues a hello frame IMMEDIATELY: a
    // duplex request whose body never emits a byte never dispatches (found
    // live: the lazy-pull version deadlocked the whole leg in "connecting").
    const enc = new TextEncoder();
    let upController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let upClosed = false;
    this.upPush = (frame) => {
      if (upClosed || !upController) return;
      try {
        upController.enqueue(enc.encode(JSON.stringify(frame) + "\n"));
      } catch {
        upClosed = true;
      }
    };
    const upStream = new ReadableStream<Uint8Array>({
      start(controller) {
        upController = controller;
        controller.enqueue(enc.encode(JSON.stringify({ t: "hello" }) + "\n"));
      },
      cancel() {
        upClosed = true;
      },
    });

    this.legAbort = new AbortController();
    // THE CONNECT WATCHDOG: the relay's response headers must arrive in
    // time or the leg is abandoned for the walkie. (Found live: on plain
    // HTTP an open duplex body STALLS forever instead of failing fast, and
    // a buffering proxy would stall the same way. The walkie never stalls.)
    const watchdog = window.setTimeout(() => {
      try {
        this.legAbort?.abort();
      } catch {
        /* already gone */
      }
    }, RELAY_CONNECT_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch("/api/voice/call/stream", {
        method: "POST",
        headers,
        body: upStream,
        duplex: "half",
        signal: this.legAbort.signal,
      } as RequestInit);
    } finally {
      window.clearTimeout(watchdog);
    }

    if (!res.ok || !res.body) {
      const detail = await res.json().catch(() => null);
      const raw = String(detail?.detail || `relay ${res.status}`);
      if (res.status === 503) {
        // no keys anywhere — the walkie cannot save this either
        this.stopped = true;
        this.teardown();
        this.cb.onPhase("error");
        this.cb.onError(closeMessage("503", raw), "no-key");
        return "done";
      }
      // every other refusal (no live model on this pool, upstream outage):
      // the walkie leg below carries its own ladder — fall to it, don't die
      throw new Error(raw);
    }

    // the mic wire feeds this leg
    this.startMicWire();

    // THE DOWN WIRE — one reader, NDJSON frames in, the call's reality out.
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let opened = false;
    let verdict: "continue" | "done" = "continue";
    const handleFrame = (f: any): void => {
      switch (f?.t) {
        case "open":
          opened = true;
          this.cb.onPhase("live");
          this.cb.onStatus("Quill sun raha hai — boliye!");
          break;
        case "you":
          if (f.text && String(f.text).trim()) {
            this.cb.onInterim("you", String(f.text).trim());
            this.lastInput = `${this.lastInput} ${String(f.text).trim()}`.trim();
          }
          break;
        case "quill":
          if (f.text && String(f.text).trim()) {
            this.cb.onInterim("quill", String(f.text).trim());
            this.lastOutput = `${this.lastOutput} ${String(f.text).trim()}`.trim();
          }
          break;
        case "a":
          if (f.d) this.enqueueAudio(String(f.d));
          break;
        case "int":
          this.stopPlayback();
          break;
        case "turn":
          this.settleTurn();
          break;
        case "leg":
          verdict = "continue";
          break;
        case "err": {
          verdict = "done";
          this.stopped = true;
          this.teardown();
          this.cb.onPhase("error");
          this.cb.onError(closeMessage("ws", String(f.msg || "")), "ws-error");
          break;
        }
        default:
          break;
      }
    };

    try {
      while (!this.stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          if (!line.trim()) continue;
          try {
            handleFrame(JSON.parse(line));
          } catch {
            /* one malformed line never kills the call */
          }
        }
      }
    } catch (e: unknown) {
      if (this.stopped) return "done";
      throw e;
    }

    if (this.stopped) return "done";
    if (!opened) {
      // the stream died before a single open frame — the relay is refusing
      throw new Error("relay leg never opened");
    }
    this.settleTurn(); // whatever was mid-flight settles now
    return verdict;
  }

  /** Fold the in-flight words into the transcript (a turn completed). */
  private settleTurn(): void {
    if (this.lastInput) {
      const line = { who: "you" as const, text: this.lastInput };
      this.transcript.push(line);
      this.context.push(line);
      this.cb.onLine?.(line);
      this.cb.onInterim("you", "");
      this.lastInput = "";
    }
    if (this.lastOutput) {
      const line = { who: "quill" as const, text: this.lastOutput };
      this.transcript.push(line);
      this.context.push(line);
      this.cb.onLine?.(line);
      this.cb.onInterim("quill", "");
      this.lastOutput = "";
    }
    if (this.context.length > 12) this.context = this.context.slice(-12);
  }

  // -- L2: the walkie --------------------------------------------------------

  private rmsOf(frame: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    return Math.sqrt(sum / Math.max(1, frame.length));
  }

  /** The walkie's ears: noise-floor calibration, speech detection, turn
   * cuts, client barge-in. Runs on every mic slice while in walkie mode. */
  private feedWalkie(frame16k: Float32Array): void {
    const frameMs = (frame16k.length / INPUT_RATE) * 1000;
    const rms = this.rmsOf(frame16k);

    // CALIBRATION: the first ~500ms teach the room's noise floor.
    if (this.floorFrames < 6) {
      const n = this.floorFrames + 1;
      this.floor = Math.max(0.006, (this.floor * this.floorFrames + rms) / n);
      this.floorFrames += 1;
      return;
    }

    const hotLine = Math.max(this.floor * 2.5, 0.02);
    const quietLine = Math.max(this.floor * 1.6, 0.012);

    // THE BARGE-IN: the teacher's voice while Quill speaks — silence him.
    if (this.turnSpeaking) {
      if (rms > hotLine) {
        this.turnHot += 1;
        if (this.turnHot * frameMs >= TURN_BARGE_MS) {
          try {
            cancelSpeak();
            cancelGemini(); // the Gemini mouth barges too (#91)
          } catch {
            /* a silent device barges in silence */
          }
          this.turnSpeaking = false;
          this.cb.onSpeaking?.(false);
          this.turnAbort?.abort();
          this.turnAbort = null;
          if (!this.stopped) this.cb.onStatus("Aap ki baari — boliye");
        }
      } else {
        this.turnHot = 0;
      }
      return; // while Quill speaks, the VAD does nothing else
    }

    // LISTENING: collect speech, cut the turn on settled silence.
    if (rms > hotLine) {
      this.turnHot += 1;
      if (this.turnSpeechMs === 0 && this.turnHot === 1 && !this.busy) {
        this.turnFailed = false;
        this.cb.onStatus("Aap bol rahe hain…");
      }
      this.turnSpeechMs += frameMs;
      this.turnSilenceMs = 0;
      this.pushTurnChunk(frame16k);
    } else {
      this.turnHot = 0;
      if (this.turnSpeechMs > 0) {
        this.turnSilenceMs += frameMs;
        this.pushTurnChunk(frame16k);
        // THE TURN CUT: real speech happened, then this much quiet ends it
        if (
          this.turnSpeechMs >= TURN_MIN_SPEECH_MS &&
          this.turnSilenceMs >= TURN_END_SILENCE_MS &&
          rms < quietLine
        ) {
          this.cutTurn();
          return;
        }
        if (this.turnSilenceMs > 4000 && this.turnSpeechMs < TURN_MIN_SPEECH_MS) {
          // noise taps never become turns — drop the half-collected buffer
          this.turnPcm = [];
          this.turnSamples = 0;
          this.turnSpeechMs = 0;
          this.turnSilenceMs = 0;
        }
      }
    }

    // the hard ceiling on one turn
    if (this.turnMaxSamples > 0 && this.turnSamples >= this.turnMaxSamples) {
      this.cutTurn();
    }
  }

  private pushTurnChunk(frame16k: Float32Array): void {
    const pcm = floatToPcm16(frame16k);
    this.turnPcm.push(pcm);
    this.turnSamples += pcm.length;
    if (!this.turnMaxSamples) {
      this.turnMaxSamples = Math.floor(INPUT_RATE * (TURN_MAX_MS / 1000));
    }
  }

  /** A walkie turn is complete: WAV it, POST it, speak the reply. */
  private cutTurn(): void {
    if (this.busy) return;
    const chunks = this.turnPcm;
    const total = this.turnSamples;
    this.turnPcm = [];
    this.turnSamples = 0;
    this.turnSpeechMs = 0;
    this.turnSilenceMs = 0;

    if (total < INPUT_RATE * 0.25) return; // a blip, never a turn
    const merged = new Int16Array(total);
    let at = 0;
    for (const c of chunks) {
      merged.set(c, at);
      at += c.length;
    }
    const wav = pcm16ToWav(merged, INPUT_RATE);

    const headers: Record<string, string> = {};
    const key = getGeminiKey();
    if (key) headers["X-Gemini-Key"] = key;

    const form = new FormData();
    form.append("audio", new Blob([wav], { type: "audio/wav" }), "turn.wav");
    form.append("mime", "audio/wav");
    form.append("context", JSON.stringify(this.context.slice(-8)));

    this.busy = true;
    this.cb.onStatus("Quill soch raha hai…");
    const ctrl = new AbortController();
    this.turnAbort = ctrl;

    (async () => {
      try {
        const res = await fetch("/api/voice/call/turn", {
          method: "POST",
          headers,
          body: form,
          signal: ctrl.signal,
        });
        if (!res.ok) {
          const detail = await res.json().catch(() => null);
          const raw = String(detail?.detail || `turn ${res.status}`);
          if (res.status === 503) {
            this.stopped = true;
            this.teardown();
            this.cb.onPhase("error");
            this.cb.onError(closeMessage("503", raw), "no-key");
          } else {
            this.turnFailed = true;
            this.cb.onStatus("Wo turn poora nahi hua — dobara boliye.");
          }
          return;
        }
        const body = await res.json();
        if (body.silent === "1") {
          // THE SILENCE LAW, walkie side: nothing spoken — say so, invent nothing
          this.cb.onStatus("Kuch sunayi nahi diya — dobara boliye.");
          return;
        }
        const you = String(body.you || "").trim();
        const quill = String(body.quill || "").trim();
        this.turnFailed = false;
        if (you) {
          const line = { who: "you" as const, text: you };
          this.transcript.push(line);
          this.context.push(line);
          this.cb.onLine?.(line);
          this.cb.onInterim("you", "");
        }
        if (quill) {
          const line = { who: "quill" as const, text: quill };
          this.transcript.push(line);
          this.context.push(line);
          this.cb.onLine?.(line);
        }
        if (this.context.length > 12) this.context = this.context.slice(-12);
        if (quill) this.speakDevice(quill);
        else this.cb.onStatus("Aap ki baari — boliye");
      } catch (e: unknown) {
        if ((e as { name?: string })?.name === "AbortError") return; // barged
        if (!this.stopped) {
          this.turnFailed = true;
          this.cb.onStatus("Wo turn poora nahi hua — dobara boliye.");
        }
      } finally {
        this.busy = false;
        this.turnAbort = null;
        // the ready line never stomps an honest failure message
        if (!this.stopped && !this.turnSpeaking && !this.turnFailed) {
          this.cb.onStatus("Aap ki baari — boliye");
        }
      }
    })();
  }

  /** The walkie's voice: the device speaks Quill's reply — THE GEMINI
   *  MOUTH (#91): the teacher's chosen Gemini prebuilt voice, one voice
   *  end-to-end (no more "male for a single second" then a Hindi-accented
   *  swap). When Gemini audio cannot load, the honest English-only device
   *  fallback takes over, gendered by the chosen voice — Hindi/Sindhi are
   *  banned from every mouth. */
  private speakDevice(text: string): void {
    try {
      void speakGemini(text, {
        voiceId: getVoiceId(),
        onStart: () => {
          this.turnSpeaking = true;
          this.cb.onSpeaking?.(true);
          this.cb.onStatus("Quill bol raha hai…");
        },
        onEnd: () => {
          this.turnSpeaking = false;
          this.cb.onSpeaking?.(false);
          if (!this.stopped) this.cb.onStatus("Aap ki baari — boliye");
        },
        onError: () => {
          // THE HONEST FALLBACK (once): the English-only device voice —
          // the same statuses the Gemini chain promised.
          this.turnSpeaking = true;
          this.cb.onSpeaking?.(true);
          this.cb.onStatus("Quill bol raha hai…");
          const ok = speakBilingual(text, {
            gender: getEffectiveVoiceGender(),
            rate: 0.98,
            onEnd: () => {
              this.turnSpeaking = false;
              this.cb.onSpeaking?.(false);
              if (!this.stopped) this.cb.onStatus("Aap ki baari — boliye");
            },
            onError: () => {
              this.turnSpeaking = false;
              this.cb.onSpeaking?.(false);
              if (!this.stopped) this.cb.onStatus("Aap ki baari — boliye");
            },
          });
          if (!ok) {
            this.turnSpeaking = false;
            this.cb.onSpeaking?.(false);
            this.cb.onStatus("Aap ki baari — boliye");
          }
        },
      });
    } catch {
      this.cb.onStatus("Aap ki baari — boliye");
    }
  }

  // -- the audio wires ------------------------------------------------------

  private startMicWire(): void {
    if (this.micCtx) return; // already wired — the ladder never double-wires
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
        const r16 = resampleTo16k(input, ctx.sampleRate);
        if (this.legMode === "walkie") {
          this.feedWalkie(r16);
        } else {
          this.pending.push(r16);
        }
      };
      // keep the node alive — the graph would GC a dangling processor
      const silent = ctx.createGain();
      silent.gain.value = 0;
      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      // the send heartbeat — in relay mode drains `pending` into the leg
      this.sliceTimer = window.setInterval(() => this.drainPending(), SLICE_MS);
    } catch {
      // wiring failed but the session lives — captions may still flow
      this.cb.onStatus("Mic wire nahi bandhi — baat phir bhi chal sakti hai.");
    }
  }

  private drainPending(): void {
    if (this.stopped) return;
    if (this.muted) {
      this.pending = [];
      return;
    }
    if (this.pending.length === 0) return;
    let total = 0;
    for (const p of this.pending) total += p.length;
    const merged = new Float32Array(total);
    let at = 0;
    for (const p of this.pending) {
      merged.set(p, at);
      at += p.length;
    }
    this.pending = [];
    if (this.legMode !== "relay" || !this.upPush) return;
    const pcm = floatToPcm16(merged);
    try {
      this.upPush({ t: "a", d: pcm16ToBase64(pcm) });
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
    try {
      this.upPush?.({ t: "mute", on: muted });
    } catch {
      /* the walkie mutes at the VAD gate */
    }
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
      this.upPush?.({ t: "end" });
    } catch {
      /* the wire may already be gone */
    }
    window.setTimeout(() => {
      try {
        this.legAbort?.abort();
      } catch {
        /* already aborted */
      }
      try {
        this.turnAbort?.abort();
      } catch {
        /* already aborted */
      }
    }, 250);
    try {
      cancelSpeak();
      cancelGemini(); // full stop kills both mouths (#91)
    } catch {
      /* a silent device stays silent */
    }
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
    this.turnPcm = [];
    this.turnSamples = 0;
    this.turnSpeechMs = 0;
    this.turnSilenceMs = 0;
    this.upPush = null;
  }

  getTranscript(): CallLine[] {
    return this.transcript.slice();
  }
}
