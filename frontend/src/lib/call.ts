/**
 * call.ts — THE LIVE DOCUMENT CALL (#97).
 *
 * THE ARC: #80 dialed Google's Live API directly from the browser (the
 * Gemini location allowlist blocks Pakistan — the call could never connect
 * for the real audience). #82 moved the Gemini leg onto our US backend:
 * ONE duplex-streamed fetch — mic PCM streams UP as NDJSON frames,
 * captions + 24 kHz PCM audio stream DOWN the same request, the server
 * holds the native Gemini Live session. Real-time both ways, NATIVE
 * barge-in (the session's `interrupted` event clears the audio queue the
 * instant the teacher speaks over Quill), live captions both sides. A leg
 * is capped below the function ceiling and the engine redials
 * transparently — the rolling transcript rides the new leg as a context
 * frame, so the conversation continues.
 *
 * #97 THE HANDS-FREE DOCUMENT PARTNER: the session now carries NATIVE
 * tools — Google Search grounding + six document functions the model
 * calls AUTONOMOUSLY mid-speech. The relay executes each against the
 * teacher's REAL chat session (the document lands as a versioned A4 page)
 * and streams `status` / `doc` frames down; this client surfaces them and
 * the app's document UI hot-reloads while Quill keeps talking.
 *
 * #97 THE CASCADE IS GONE: the old L2 walkie (device VAD → STT ladder →
 * text brain → device TTS — the traditional STT→LLM→TTS chain) is REMOVED
 * per the mandate. The native live session IS the call; a refused relay is
 * an honest error card, never a robotic fallback.
 *
 * THE KEY LAW: the call runs on the SERVER KEY POOL — the teacher needs no
 * key to call Quill. Their own key (sd_byok_gemini) still rides every
 * request as X-Gemini-Key and is honored first by the server.
 *
 * THE AUDIO WIRE:
 *   input  — raw 16-bit PCM, 16 kHz, mono, little-endian (NDJSON frames)
 *   output — raw 16-bit PCM, 24 kHz, mono, little-endian (NDJSON frames)
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { getGeminiKey } from "@/lib/api";
import { getVoiceId } from "@/lib/geminiVoice";

// ---------------------------------------------------------------------------
// the shape the UI speaks
// ---------------------------------------------------------------------------

export type CallPhase = "idle" | "connecting" | "live" | "ended" | "error";

export interface CallLine {
  who: "you" | "quill";
  text: string;
}

/** A document the call landed (created or edited) — the app hot-reloads. */
export interface CallDocumentLanded {
  doc_id?: string;
  title?: string;
  version?: number;
  pages?: number;
  origin?: string;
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
  /** Quill's loudness 0..1 — the rings follow it while he talks. */
  onVoiceLevel: (level: number) => void;
  /** True while Quill's voice is actually on the speaker. */
  onSpeaking?: (speaking: boolean) => void;
  /** Honest failure — the overlay shows the fix. */
  onError: (message: string, code: string) => void;
  /** The call's settled words, handed to the composer when it ends. */
  onTranscript?: (lines: CallLine[]) => void;
  /** #97: a document landed (or a new version) mid-call — the chat UI
   *  refetches the session so the card and the preview hot-reload. */
  onDocument?: (doc: CallDocumentLanded) => void;
  /** #97: a tool round started ("tool:create_document") — the pill shows
   *  the partner at work. */
  onToolStatus?: (tool: string) => void;
  /** THE THINKING SESSION'S LIFECYCLE (the extended-thinking tier):
   *  interaction_status IN_PROGRESS = Quill is reasoning/executing tools in
   *  the background; IDLE = the whole turn is truly done. turnComplete
   *  alone cannot say that on the thinking tier. */
  onInteractionStatus?: (status: "IDLE" | "IN_PROGRESS") => void;
}

// ---------------------------------------------------------------------------
// audio helpers
// ---------------------------------------------------------------------------

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SLICE_MS = 100; // the mic send heartbeat (L1 frames)
const RELAY_CONNECT_TIMEOUT_MS = 6000; // headers must arrive in time
const CALL_CAP_MS = 10 * 60 * 1000; // the call's total ceiling (all legs)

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

function levelOf(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i] - 128) / 128;
    if (v > peak) peak = v;
  }
  return Math.min(1, peak * 1.6);
}

function closeMessage(code: string, raw: string): string {
  const s = `${code} ${raw || ""}`.toLowerCase();
  if (s.includes("503") || s.includes("no gemini key"))
    return "Call ki keys abhi set nahi hain — Settings mein apni Gemini key daalein, phir call lagayein.";
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted"))
    return "Call ki limit seedhi ho gayi — thori dair baad dobara call karein.";
  if (s.includes("401") || s.includes("403") || s.includes("permission") || s.includes("api_key"))
    return "Gemini key is call ko mane nahi — Settings mein apni key check karein.";
  if (s.includes("failed to fetch") || s.includes("network") || s.includes("1006"))
    return "Internet ka taalluq toot gaya — dobara call lagayein.";
  if (s.includes("not found") || s.includes("404"))
    return "Call ka model is waqt maujood nahi — thori dair baad koshish karein.";
  return "Call mein dikkat aayi — thori dair baad dobara koshish karein.";
}

// ---------------------------------------------------------------------------
// THE ENGINE — the relayed live call, nothing else
// ---------------------------------------------------------------------------

export class QuillCallEngine {
  private cb: CallCallbacks;
  /** The chat session the call's documents build into (#97) — set by the
   *  page (the session it is looking at); absent = chat-only call. */
  private sessionId: string;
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
  private upPush: ((frame: Record<string, unknown>) => void) | null = null;
  private legAbort: AbortController | null = null;
  /** THE SILENT-LEG METER: consecutive legs that carried no server content. */
  private silentLegs = 0;
  private legHadContent = false;
  /** THE RESUMPTION HANDLE (#106): the Live API's session-resumption token
   *  (aistudio /docs/live-api/session-management#session-resumption) — the
   *  server hands it down in `session_resumption_update` messages and the
   *  client returns it on the next leg so the RETRY REMEMBERS. */
  private resumeHandle: string | null = null;
  private pending: Float32Array[] = [];
  private playQueue: AudioBufferSourceNode[] = [];
  private playCursor = 0;
  private muted = false;
  private stopped = true;
  private callStart = 0;
  private transcript: CallLine[] = [];
  private lastInput = "";
  private lastOutput = "";

  constructor(opts: { callbacks: CallCallbacks; sessionId?: string | null }) {
    this.cb = opts.callbacks;
    this.sessionId = String(opts.sessionId || "");
  }

  get running(): boolean {
    return !this.stopped;
  }

  // -- the one start path --------------------------------------------------

  async start(): Promise<void> {
    this.stopped = false;
    this.transcript = [];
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

    // THE ONE PATH (#97): the relayed native live call. A refusal is an
    // honest error — the STT→TTS cascade no longer exists to fall into.
    try {
      await this.runLegs();
    } catch (e) {
      if (this.stopped) return;
      this.stopped = true;
      this.teardown();
      this.cb.onPhase("error");
      this.cb.onError(
        closeMessage("relay", (e as { message?: string })?.message || ""),
        "relay-refused"
      );
    }
  }

  /** The honest capability probe: a duplex-streamed fetch body is a
   *  Chromium feature — Safari/Firefox refuse it at the call site, and the
   *  refusal IS the probe (it surfaces as the honest error card). */
  private canDuplex(): boolean {
    return (
      typeof ReadableStream !== "undefined" &&
      typeof (globalThis as any).Request === "function" &&
      typeof AbortController !== "undefined"
    );
  }

  // -- the relayed live call -----------------------------------------------

  private async runLegs(): Promise<void> {
    if (!this.canDuplex()) {
      // THE HONEST END (#97): no cascade exists anymore — the live call
      // needs a Chromium browser (Chrome/Edge/Samsung Internet).
      throw new Error(
        "Live call ko duplex streaming chahiye — Chrome (ya Edge) par call lagayein."
      );
    }
    let legs = 0;
    while (!this.stopped && Date.now() - this.callStart < CALL_CAP_MS) {
      const verdict = await this.runLeg();
      if (this.stopped) return;
      if (verdict === "done") return;
      legs += 1;
      if (Date.now() - this.callStart >= CALL_CAP_MS) break;
      this.cb.onStatus(`Call dobara lag rahi hai… (leg ${legs + 1})`);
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
    // against the ONE roster and the live session speaks HER pick.
    headers["X-Call-Voice"] = getVoiceId();
    // #97: the document tools execute against THIS chat session — the
    // document the call builds lands in the chat the teacher is looking at.
    if (this.sessionId) headers["X-Call-Session"] = this.sessionId;
    const inst = (() => {
      try {
        return window.localStorage.getItem("sd_guest_id") || "";
      } catch {
        return "";
      }
    })();
    if (inst) headers["X-Institution-Id"] = inst;
    // THE CONTEXT-AWARE RETRY (#106, researched: Live API Session
    // Resumption — aistudio /docs/live-api/session-management): the last
    // resumption handle the server handed back rides EVERY redial — the
    // new leg RESTORES the conversation server-side instead of starting
    // an amnesiac session that forgot the paper and the teacher's asks.
    if (this.resumeHandle) headers["X-Call-Resume"] = this.resumeHandle;

    // THE UP WIRE — a hello frame enqueues IMMEDIATELY: a duplex request
    // whose body never emits a byte never dispatches (found live in #82).
    const enc = new TextEncoder();
    let upController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let upClosed = false;
    const push = (frame: Record<string, unknown>) => {
      if (upClosed || !upController) return;
      try {
        upController.enqueue(enc.encode(JSON.stringify(frame) + "\n"));
      } catch {
        upClosed = true;
      }
    };
    this.upPush = push;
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
    // time or the leg is abandoned (on plain HTTP an open duplex body
    // STALLS forever instead of failing fast).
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
        this.stopped = true;
        this.teardown();
        this.cb.onPhase("error");
        this.cb.onError(closeMessage("503", raw), "no-key");
        return "done";
      }
      // every other refusal is an honest error (#97: no cascade to fall to)
      throw new Error(raw);
    }

    // the mic wire feeds this leg
    this.startMicWire();

    // THE CONTEXT FRAME — the conversation rides every redial (#97): sent
    // right after the response opens, before audio, so the new session
    // continues where the old one ended.
    if (this.transcript.length) {
      push({ t: "ctx", lines: this.transcript.slice(-12) });
    }

    // THE DOWN WIRE — one reader, NDJSON frames in, the call's reality out.
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let opened = false;
    let verdict: "continue" | "done" = "continue";
    const handleFrame = (f: any): void => {
      // THE LEG'S CONTENT METER: any real server signal (captions, audio,
      // thinking status, tool work) marks this leg non-silent — the meter
      // drives the honest "model khamosh hai" message on repeated dead legs.
      if (["a", "you", "quill", "ist", "doc", "status", "note", "int"].includes(f?.t)) {
        this.legHadContent = true;
      }
      switch (f?.t) {
        case "open":
          opened = true;
          this.cb.onPhase("live");
          this.cb.onStatus("Quill sun raha hai — boliye!");
          break;
        case "resume":
          // THE RETRY THAT REMEMBERS (#106): keep the freshest handle —
          // the next leg (or the teacher's manual "Dobara call karein")
          // sends it back and the conversation continues where it left.
          if (f.handle && typeof f.handle === "string") {
            this.resumeHandle = f.handle;
          }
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
          // NATIVE BARGE-IN: the session heard the teacher over Quill —
          // the audio queue dies instantly, the model answers over it.
          this.stopPlayback();
          break;
        case "turn":
          this.settleTurn();
          break;
        case "ist": {
          // THE THINKING SESSION'S LIFECYCLE: turnComplete ends one
          // utterance; interaction_status says whether background work
          // (reasoning, tools) still runs. The overlay keeps its thinking
          // pill up while IN_PROGRESS and returns to listening only on IDLE.
          const s = String(f.s || "").toUpperCase();
          if (s === "IN_PROGRESS") {
            this.settleTurn();
            this.cb.onStatus("Quill soch raha hai…");
          } else if (s === "IDLE") {
            this.cb.onStatus("Quill sun raha hai — boliye!");
          }
          this.cb.onInteractionStatus?.(s === "IN_PROGRESS" ? "IN_PROGRESS" : "IDLE");
          break;
        }
        case "status": {
          const tool = String(f.msg || "").replace(/^tool:/, "");
          if (tool) {
            this.cb.onToolStatus?.(tool);
            const label =
              tool === "create_document"
                ? "Quill document bana raha hai…"
                : "Quill document update kar raha hai…";
            this.cb.onStatus(label);
          }
          break;
        }
        case "doc": {
          // #97 THE LIVE LANDING: the document the call just built — the
          // app's card and preview hot-reload while Quill keeps talking.
          this.cb.onDocument?.({
            doc_id: f.doc_id,
            title: f.title,
            version: f.version,
            pages: f.pages,
            origin: f.origin,
          });
          break;
        }
        case "note":
          this.cb.onStatus("Call ki notes chat mein save ho gayi.");
          break;
        case "leg": {
          // THE HONEST SILENT-LEG COUNTER (the 2026-11-27 outage's UX law):
          // a leg that ends with NO server content at all (no caption, no
          // audio — Google-side silent tier or a dead quota'd session) must
          // not redial forever in silence. Two consecutive silent legs and
          // the caller HEARS the truth; a leg that carried anything resets
          // the counter.
          if (this.legHadContent) {
            this.silentLegs = 0;
          } else {
            this.silentLegs += 1;
            if (this.silentLegs === 2) {
              this.cb.onStatus(
                "Call connect ho gayi hai magar model khamosh hai — agar baar baar chup rahe to Settings mein apni paid Gemini key lagayein."
              );
            }
          }
          this.legHadContent = false;
          verdict = "continue";
          break;
        }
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
      this.cb.onLine?.(line);
      this.cb.onInterim("you", "");
      this.lastInput = "";
    }
    if (this.lastOutput) {
      const line = { who: "quill" as const, text: this.lastOutput };
      this.transcript.push(line);
      this.cb.onLine?.(line);
      this.cb.onInterim("quill", "");
      this.lastOutput = "";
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
      // every browser that getUserMedia works in. The mic streams UP
      // CONTINUOUSLY — even while Quill speaks — because native barge-in
      // is the session hearing the teacher over its own voice.
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      this.processor = proc;
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (this.muted) return;
        const input = ev.inputBuffer.getChannelData(0);
        const r16 = resampleTo16k(input, ctx.sampleRate);
        this.pending.push(r16);
      };
      // keep the node alive — the graph would GC a dangling processor
      const silent = ctx.createGain();
      silent.gain.value = 0;
      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      // the send heartbeat — drains `pending` into the leg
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
    if (!this.upPush) return;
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

  /** THE BARGE-IN CLEARANCE (#97): every queued buffer source dies NOW —
   *  the speaker is silent within one audio frame of the session's
   *  `interrupted` event. */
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
      /* the wire may be gone */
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
    // A FRESH CALL STARTS CLEAN (#106): the resumption handle belongs to
    // the ENDED conversation — a new call must never try to resume it
    // (only redials WITHIN one call carry the handle forward).
    this.resumeHandle = null;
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
    }, 250);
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
    this.upPush = null;
  }

  getTranscript(): CallLine[] {
    return this.transcript.slice();
  }
}
