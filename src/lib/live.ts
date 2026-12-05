/**
 * live.ts — Quill Live Voice Engine.
 *
 * Streams 16kHz PCM mic audio and receives 24kHz PCM model audio, transcripts,
 * interactionStatus, and non-blocking voice/app command tool calls over a
 * same-origin server WebSocket bridge (/api/voice/live/ws).
 *
 * The server bridge manages `ai.live.connect(...)` with `process.env.GEMINI_API_KEY`
 * using `gemini-3.1-flash-live-preview` (with `gemini-3.8-live` and
 * `gemini-2.5-flash-native-audio-latest` fallbacks), keeping API credentials strictly server-side.
 */

import { getByokKey, getGuestId } from "@/lib/api";
import { getVoiceId } from "@/lib/geminiVoice";

export type LivePhase = "idle" | "checking" | "connecting" | "live" | "ended" | "error";

export interface LiveLine {
  who: "you" | "quill";
  text: string;
}

export interface LiveDocumentLanded {
  doc_id?: string;
  title?: string;
  version?: number;
  pages?: number;
  session_id?: string;
  origin?: string;
}

export interface AppToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AppToolResult {
  ok: boolean;
  summary: string;
}

export interface SelfTestReport {
  toneOk: boolean;
  sampleRate: number;
  ctxState: string;
  voiceCount: number;
  voiceSpoke: boolean;
}

export interface LiveCallbacks {
  onPhase: (phase: LivePhase) => void;
  onStatus: (text: string) => void;
  onInterim: (who: "you" | "quill", text: string) => void;
  onLine?: (line: LiveLine) => void;
  onMicLevel: (level: number) => void;
  onVoiceLevel: (level: number) => void;
  onAudioBands?: (bands: number[], isModel: boolean) => void;
  onSpeaking?: (speaking: boolean) => void;
  onError: (message: string, code: string) => void;
  onTranscript?: (lines: LiveLine[]) => void;
  onDocument?: (doc: LiveDocumentLanded) => void;
  onToolStatus?: (tool: string) => void;
  onAppTool?: (call: AppToolCall) => Promise<AppToolResult>;
  onSelfTest?: (report: SelfTestReport) => void;
  onInteractionStatus?: (status: "IDLE" | "IN_PROGRESS") => void;
  onModelChange?: (model: string) => void;
  onSessionRefresh?: (sessionId: string) => void;
}

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SLICE_MS = 50;
const LIVE_CAP_MS = 10 * 60 * 1000;
const SETUP_TIMEOUT_MS = 18000;
const RECV_STALL_MS = 45000;
const TOOL_DEDUPE_MS = 8000;

const DOC_TOOL_NAMES = new Set([
  "create_document",
  "update_section",
  "append_content",
  "rewrite_block",
  "read_document",
  "get_session_context",
  "get_page_count",
  "set_paper_margins",
  "set_max_pages",
  "save_call_notes",
  "edit_document",
  "search_curriculum",
  "web_search",
]);

function liveBridgeSocketUrl(opts: {
  voice: string;
  sessionId: string;
  resumeHandle: string | null;
  thinkingLevel?: string;
}): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams();
  if (opts.voice) params.set("voice", opts.voice);
  if (opts.sessionId) params.set("sessionId", opts.sessionId);
  if (opts.resumeHandle) params.set("resumeHandle", opts.resumeHandle);
  if (opts.thinkingLevel && opts.thinkingLevel !== "auto") {
    params.set("thinkingLevel", opts.thinkingLevel);
  }
  const byok = getByokKey();
  if (byok) params.set("key", byok);
  return `${proto}//${window.location.host}/api/voice/live/ws?${params.toString()}`;
}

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
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i] - 128) / 128;
    if (v > peak) peak = v;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buf.length));
  return Math.min(1, Math.max(peak * 1.9, rms * 3.4));
}

function bandsOf(analyser: AnalyserNode, freqBuf: Uint8Array<ArrayBuffer>, count = 20): number[] {
  analyser.getByteFrequencyData(freqBuf);
  const out = new Array<number>(count);
  const usable = Math.max(count, Math.floor(freqBuf.length * 0.55));
  const step = Math.max(1, Math.floor(usable / count));
  for (let i = 0; i < count; i++) {
    let sum = 0;
    const start = i * step;
    for (let j = 0; j < step && start + j < freqBuf.length; j++) {
      sum += freqBuf[start + j];
    }
    out[i] = Math.min(1, (sum / step / 255) * 1.55);
  }
  return out;
}

export class QuillLiveEngine {
  private cb: LiveCallbacks;
  private sessionId: string;
  private chatModel: string;
  private paperModel: string;
  private thinkingLevel: string;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Uint8Array<ArrayBuffer> | null = null;
  private micFreqBuf: Uint8Array<ArrayBuffer> | null = null;
  private meterRaf = 0;
  private playAnalyser: AnalyserNode | null = null;
  private playGain: GainNode | null = null;
  private playBuf: Uint8Array<ArrayBuffer> | null = null;
  private playFreqBuf: Uint8Array<ArrayBuffer> | null = null;
  private playRaf = 0;
  private sliceTimer = 0;
  private capTimer = 0;
  private ws: WebSocket | null = null;
  private stallTimer = 0;
  private stallDeadline = 0;
  private setupTimer = 0;
  private silentLegs = 0;
  private legHadContent = false;
  private resumeHandle: string | null = null;
  private pending: Float32Array[] = [];
  private playQueue: AudioBufferSourceNode[] = [];
  private playCursor = 0;
  private playGen = 0;
  private bargeDropUntil = 0;
  private noiseFloor = 0.015;
  private bargeSpeechFrames = 0;
  private muted = false;
  private stopped = true;
  private liveStart = 0;
  private transcript: LiveLine[] = [];
  private lastInput = "";
  private lastOutput = "";
  private sessionContext = "";
  private lastSentSystemContext = "";
  private pendingContext = true;
  private setupSeen = false;
  private inFlightTools = new Map<string, AbortController>();
  private cancelledToolIds = new Set<string>();
  private recentToolCalls = new Map<string, { at: number; response: Record<string, unknown> }>();
  private toolHeartbeat = 0;

  constructor(opts: {
    callbacks: LiveCallbacks;
    sessionId?: string | null;
    sessionContext?: string | null;
    chatModel?: string;
    paperModel?: string;
    thinkingLevel?: string;
  }) {
    this.cb = opts.callbacks;
    this.sessionId = String(opts.sessionId || "");
    this.sessionContext = String(opts.sessionContext || "").trim();
    this.chatModel = String(opts.chatModel || "auto");
    this.paperModel = String(opts.paperModel || "auto");
    this.thinkingLevel = String(opts.thinkingLevel || "auto");
  }

  setSessionId(sessionId?: string | null): void {
    const next = String(sessionId || "");
    if (next && next !== this.sessionId) {
      this.sessionId = next;
    }
  }

  setSessionContext(sessionContext?: string | null): void {
    const next = String(sessionContext || "").trim();
    if (next === this.sessionContext) return;
    this.sessionContext = next;
    if (
      !this.stopped &&
      this.setupSeen &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      next &&
      next !== this.lastSentSystemContext
    ) {
      this.sendWorkspaceContextFrame(next);
    }
  }

  setModelPrefs(prefs: {
    chatModel?: string;
    paperModel?: string;
    thinkingLevel?: string;
  }): void {
    if (prefs.chatModel) this.chatModel = prefs.chatModel;
    if (prefs.paperModel) this.paperModel = prefs.paperModel;
    if (prefs.thinkingLevel) this.thinkingLevel = prefs.thinkingLevel;
  }

  get running(): boolean {
    return !this.stopped;
  }

  private ensureOutputCtx(): AudioContext | null {
    if (this.outCtx) {
      try {
        if (this.outCtx.state === "suspended") void this.outCtx.resume();
      } catch {
        /* ignore resume errors */
      }
      return this.outCtx;
    }
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor({ sampleRate: OUTPUT_RATE });
      this.outCtx = ctx;
      const gain = ctx.createGain();
      gain.gain.value = 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      this.playGain = gain;
      this.playAnalyser = analyser;
      this.playBuf = new Uint8Array(analyser.frequencyBinCount);
      this.playFreqBuf = new Uint8Array(analyser.frequencyBinCount);
      this.playCursor = ctx.currentTime;
      const tick = () => {
        if (!this.playAnalyser || !this.playBuf) return;
        const lvl = levelOf(this.playAnalyser, this.playBuf);
        this.cb.onVoiceLevel(lvl);
        if (this.playFreqBuf && this.cb.onAudioBands && this.playQueue.length > 0) {
          this.cb.onAudioBands(bandsOf(this.playAnalyser, this.playFreqBuf, 20), true);
        }
        this.playRaf = requestAnimationFrame(tick);
      };
      this.playRaf = requestAnimationFrame(tick);
      if (ctx.state === "suspended") void ctx.resume();
      return ctx;
    } catch {
      return null;
    }
  }

  private playTestChime(): Promise<boolean> {
    return new Promise((resolve) => {
      const ctx = this.ensureOutputCtx();
      if (!ctx || !this.playGain) {
        resolve(false);
        return;
      }
      try {
        const pcm = new Int16Array(OUTPUT_RATE / 4);
        for (let i = 0; i < pcm.length; i++) {
          const t = i / OUTPUT_RATE;
          const f = t < 0.125 ? 523.25 : 659.25;
          const env = Math.min(1, i / 800) * Math.min(1, (pcm.length - i) / 1600);
          pcm[i] = Math.round(Math.sin(2 * Math.PI * f * t) * 32767 * 0.35 * env);
        }
        const buf = ctx.createBuffer(1, pcm.length, OUTPUT_RATE);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.playGain);
        const now = ctx.currentTime;
        if (this.playCursor < now) this.playCursor = now;
        src.start(this.playCursor);
        this.playCursor += buf.duration;
        this.playQueue.push(src);
        src.onended = () => {
          this.playQueue = this.playQueue.filter((s) => s !== src);
          resolve(true);
        };
        window.setTimeout(() => resolve(true), 400);
      } catch {
        resolve(false);
      }
    });
  }

  async runSpeakerTest(): Promise<SelfTestReport> {
    const ctx = this.ensureOutputCtx();
    const toneOk = await this.playTestChime();
    const report: SelfTestReport = {
      toneOk,
      sampleRate: ctx?.sampleRate || OUTPUT_RATE,
      ctxState: ctx?.state || "unavailable",
      voiceCount: 0,
      voiceSpoke: false,
    };
    try {
      if (typeof speechSynthesis !== "undefined") {
        const voices = speechSynthesis.getVoices();
        report.voiceCount = voices.length;
        const u = new SpeechSynthesisUtterance("Quill voice check ready.");
        u.volume = 0.9;
        u.rate = 1;
        const spoke = await new Promise<boolean>((resolve) => {
          let done = false;
          u.onstart = () => {
            report.voiceSpoke = true;
          };
          u.onend = () => {
            if (!done) {
              done = true;
              resolve(true);
            }
          };
          u.onerror = () => {
            if (!done) {
              done = true;
              resolve(report.voiceSpoke);
            }
          };
          window.setTimeout(() => {
            if (!done) {
              done = true;
              resolve(report.voiceSpoke);
            }
          }, 2500);
          speechSynthesis.speak(u);
        });
        report.voiceSpoke = spoke && report.voiceSpoke;
      }
    } catch {
      /* optional browser TTS test */
    }
    this.cb.onSelfTest?.(report);
    return report;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.transcript = [];
    this.liveStart = Date.now();
    this.cb.onPhase("checking");
    this.cb.onStatus("Checking audio…");

    const ctx = this.ensureOutputCtx();
    if (!ctx) {
      this.stopped = true;
      this.cb.onPhase("error");
      this.cb.onError(
        "Browser audio could not be initialized.",
        "audio"
      );
      return;
    }
    await this.playTestChime();
    this.cb.onSelfTest?.({
      toneOk: true,
      sampleRate: ctx.sampleRate,
      ctxState: ctx.state,
      voiceCount: 0,
      voiceSpoke: false,
    });

    this.cb.onPhase("connecting");
    this.cb.onStatus("Connecting…");

    try {
      const capHeaders: Record<string, string> = {};
      const byok = getByokKey();
      if (byok) capHeaders["x-gemini-key"] = byok;
      const capRes = await fetch("/api/voice/live/capabilities", { headers: capHeaders });
      if (capRes.ok) {
        const cap = (await capRes.json()) as {
          supported?: boolean;
          live_model?: string;
          reason?: string;
        };
        if (cap.live_model) this.cb.onModelChange?.(cap.live_model);
        if (cap.supported === false) {
          this.stopped = true;
          this.teardown();
          this.cb.onPhase("error");
          this.cb.onError(
            cap.reason || "Live voice is unavailable right now — please use chat.",
            "no-key"
          );
          return;
        }
      }
    } catch {
      /* proceed to WebSocket bridge */
    }

    this.cb.onStatus("Opening microphone…");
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
      this.teardown();
      this.cb.onPhase("error");
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.cb.onError(
          "Microphone permission denied — allow microphone access in browser settings.",
          "not-allowed"
        );
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        this.cb.onError("No microphone detected on this device.", "no-device");
      } else {
        this.cb.onError("Could not start microphone.", name || "mic");
      }
      return;
    }

    this.armCapTimer();
    this.startMicWire();
    await this.runLegs();
  }

  private async runLegs(): Promise<void> {
    let legs = 0;
    while (!this.stopped && Date.now() - this.liveStart < LIVE_CAP_MS) {
      const verdict = await this.runLeg();
      if (this.stopped) return;
      if (verdict === "done") return;
      legs += 1;
      if (Date.now() - this.liveStart >= LIVE_CAP_MS) break;
      this.pendingContext = true;
      this.cb.onPhase("connecting");
      this.cb.onStatus(`Reconnecting (${legs + 1})…`);
    }
    if (!this.stopped) this.end("cap");
  }

  private runLeg(): Promise<"continue" | "done"> {
    return new Promise((resolve) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(
          liveBridgeSocketUrl({
            voice: getVoiceId(),
            sessionId: this.sessionId,
            resumeHandle: this.resumeHandle,
            thinkingLevel: this.thinkingLevel,
          })
        );
      } catch (e) {
        this.failLeg(`Voice connection error: ${String(e)}`, "socket");
        resolve("done");
        return;
      }

      this.ws = ws;
      this.setupSeen = false;
      let opened = false;
      let settled = false;
      this.stallDeadline = Date.now() + RECV_STALL_MS;
      let lastBridgeError: { code: string; message: string } | null = null;

      const settle = (verdict: "continue" | "done", code = "", message = "") => {
        if (settled) return;
        settled = true;
        window.clearInterval(this.stallTimer);
        window.clearTimeout(this.setupTimer);
        this.stallTimer = 0;
        this.setupTimer = 0;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close();
          }
        } catch {
          /* already closed */
        }
        if (this.ws === ws) this.ws = null;
        if (this.stopped) {
          resolve("done");
          return;
        }
        if (code || message) {
          this.failLeg(message || "Voice connection lost.", code || "ws-error");
          resolve("done");
          return;
        }
        if (!opened) {
          this.failLeg("Could not open voice connection.", "ws-error");
          resolve("done");
          return;
        }
        if (this.legHadContent) {
          this.silentLegs = 0;
        } else {
          this.silentLegs += 1;
          if (this.silentLegs === 2) {
            this.cb.onStatus("Connected — waiting for speech…");
          }
        }
        this.legHadContent = false;
        resolve(verdict);
      };

      this.setupTimer = window.setTimeout(() => {
        if (!opened || !this.setupSeen) {
          settle("done", "timeout", "Voice connection timed out — please retry.");
        }
      }, SETUP_TIMEOUT_MS);

      const armStall = () => {
        this.stallDeadline = Date.now() + RECV_STALL_MS;
        if (this.stallTimer) window.clearInterval(this.stallTimer);
        this.stallTimer = window.setInterval(() => {
          if (Date.now() > this.stallDeadline) {
            settle("continue");
          }
        }, 5000);
      };
      const petStall = () => {
        this.stallDeadline = Date.now() + RECV_STALL_MS;
      };
      armStall();

      ws.onopen = () => {
        opened = true;
      };

      ws.onmessage = (event) => {
        petStall();
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === "error") {
          const code = String(msg.code || "ws-error");
          const message = String(msg.message || "Live session error.");
          lastBridgeError = { code, message };
          settle("done", code, message);
          return;
        }

        if (msg.type === "status" && msg.message) {
          this.cb.onStatus(String(msg.message));
          return;
        }

        if (msg.type === "setupComplete") {
          this.legHadContent = true;
          if (!this.setupSeen) {
            this.setupSeen = true;
            window.clearTimeout(this.setupTimer);
            if (msg.model) this.cb.onModelChange?.(String(msg.model));
            this.cb.onPhase("live");
            this.cb.onStatus("Listening…");
            if (this.sessionContext) {
              this.sendWorkspaceContextFrame(this.sessionContext);
            }
            if (this.pendingContext && this.transcript.length) {
              this.sendContextFrame();
              this.pendingContext = false;
            }
          }
          return;
        }

        if (msg.type === "sessionResumptionUpdate") {
          const upd = msg.sessionResumptionUpdate as {
            resumable?: boolean;
            newHandle?: string;
          };
          if (upd?.resumable && upd.newHandle) {
            this.resumeHandle = String(upd.newHandle).slice(0, 512);
          }
          return;
        }

        if (msg.type === "goAway") {
          this.legHadContent = true;
          settle("continue");
          return;
        }

        if (msg.type === "toolCallCancellation" && Array.isArray(msg.ids)) {
          for (const rawId of msg.ids) {
            const cid = String(rawId || "");
            if (!cid) continue;
            this.cancelledToolIds.add(cid);
            const ctrl = this.inFlightTools.get(cid);
            if (ctrl) {
              try {
                ctrl.abort();
              } catch {
                /* ignore abort errors */
              }
              this.inFlightTools.delete(cid);
            }
          }
          this.cb.onStatus("Listening…");
          return;
        }

        if (msg.type === "toolCall" && Array.isArray(msg.functionCalls)) {
          this.legHadContent = true;
          this.bargeDropUntil = 0;
          void this.runToolRound(msg.functionCalls);
          return;
        }

        if (msg.type === "inputTranscript" && msg.text) {
          this.legHadContent = true;
          const t = String(msg.text).trim();
          if (t) {
            // Immediate barge-in: halt playing speech smoothly without closing session or audio context
            this.stopPlayback(true);
            this.cb.onInterim("you", t);
            this.lastInput = `${this.lastInput} ${t}`.trim();
          }
          return;
        }

        if (msg.type === "outputTranscript" && msg.text) {
          this.legHadContent = true;
          const t = String(msg.text).trim();
          if (t) {
            this.cb.onInterim("quill", t);
            this.lastOutput = `${this.lastOutput} ${t}`.trim();
          }
          return;
        }

        if (msg.type === "audio" && msg.data) {
          this.legHadContent = true;
          if (this.bargeDropUntil && Date.now() < this.bargeDropUntil) {
            return;
          }
          this.bargeDropUntil = 0;
          this.enqueueAudio(String(msg.data));
          return;
        }

        if (msg.type === "interrupted") {
          this.legHadContent = true;
          this.bargeDropUntil = 0;
          this.stopPlayback(false);
          this.cb.onStatus("Listening…");
          return;
        }

        if (msg.type === "turnComplete") {
          this.legHadContent = true;
          this.bargeDropUntil = 0;
          this.settleTurn();
          if (this.playQueue.length === 0) {
            this.cb.onStatus("Listening…");
          }
          return;
        }

        if (msg.type === "interactionStatus" && msg.status) {
          this.legHadContent = true;
          const ist = String(msg.status).toUpperCase();
          if (ist === "IN_PROGRESS") {
            this.bargeDropUntil = 0;
            this.settleTurn();
            this.cb.onStatus("Thinking…");
            this.cb.onInteractionStatus?.("IN_PROGRESS");
          } else if (ist === "IDLE") {
            this.cb.onStatus("Listening…");
            this.cb.onInteractionStatus?.("IDLE");
          }
        }
      };

      ws.onerror = () => {
        /* onclose handles settlement cleanly */
      };

      ws.onclose = (ev) => {
        if (this.stopped) {
          settle("done");
          return;
        }
        if (lastBridgeError) {
          settle("done", lastBridgeError.code, lastBridgeError.message);
          return;
        }
        if (ev.code === 4401 || ev.code === 1007 || ev.code === 1008 || ev.code === 1011) {
          settle("done", String(ev.code), ev.reason || "Live session closed.");
          return;
        }
        settle("continue");
      };
    });
  }

  private failLeg(msg: string, code: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.teardown();
    this.cb.onPhase("error");
    this.cb.onError(msg, code);
  }

  private schedulingForTool(name: string): "SILENT" | "WHEN_IDLE" | "INTERRUPT" {
    if (name === "save_call_notes" || name === "show_note") return "SILENT";
    if (
      name === "create_document" ||
      name === "edit_document" ||
      name === "update_section" ||
      name === "append_content" ||
      name === "rewrite_block" ||
      name === "open_view"
    ) {
      return "INTERRUPT";
    }
    return "WHEN_IDLE";
  }

  private statusForDocTool(name: string): string {
    if (name === "create_document") return "Generating document…";
    if (name === "read_document" || name === "get_page_count") return "Reading document…";
    if (name === "get_session_context") return "Checking workspace…";
    if (name === "search_curriculum" || name === "web_search") return "Searching information…";
    if (name === "set_paper_margins" || name === "set_max_pages") return "Updating layout…";
    return "Updating document…";
  }

  private async runSingleTool(
    fc: { id?: string; name?: string; args?: Record<string, unknown> }
  ): Promise<{ id: string; name: string; scheduling: string; response: Record<string, unknown> } | null> {
    const name = String(fc?.name || "");
    const id = String(fc?.id || "");
    const args = (fc?.args && typeof fc.args === "object" ? fc.args : {}) as Record<
      string,
      unknown
    >;
    if (!name) return null;
    if (id && this.cancelledToolIds.has(id)) return null;

    const scheduling = this.schedulingForTool(name);

    // App UI tools run locally on the client
    if (this.cb.onAppTool && !DOC_TOOL_NAMES.has(name)) {
      this.cb.onToolStatus?.(`app:${name}`);
      try {
        const r = await this.cb.onAppTool({ id, name, args });
        if (id && this.cancelledToolIds.has(id)) return null;
        return {
          id,
          name,
          scheduling,
          response: { ok: !!r?.ok, summary: String(r?.summary || (r?.ok ? "done" : "failed")) },
        };
      } catch (e) {
        return {
          id,
          name,
          scheduling,
          response: {
            ok: false,
            error: `app error: ${(e as { message?: string })?.message || "unknown"}`,
          },
        };
      }
    }

    if (!DOC_TOOL_NAMES.has(name)) {
      return { id, name, scheduling, response: { ok: false, error: `unknown tool '${name}'` } };
    }

    // Rapid duplicate protection (e.g., double-trigger inside 8s)
    const sig = `${name}:${JSON.stringify(args)}`;
    const recent = this.recentToolCalls.get(sig);
    if (recent && Date.now() - recent.at < TOOL_DEDUPE_MS) {
      return { id, name, scheduling, response: recent.response };
    }

    this.cb.onToolStatus?.(`tool:${name}`);
    this.cb.onStatus(this.statusForDocTool(name));

    const ctrl = new AbortController();
    if (id) this.inFlightTools.set(id, ctrl);

    let payload: Record<string, unknown>;
    try {
      payload = await this.executeDocTool(name, args, ctrl.signal);
    } finally {
      if (id) this.inFlightTools.delete(id);
    }

    if (id && this.cancelledToolIds.has(id)) {
      return null;
    }

    if (payload && typeof payload === "object") {
      if (payload.ok !== false) {
        this.recentToolCalls.set(sig, { at: Date.now(), response: payload });
      }
      const landed = (payload as { landed?: LiveDocumentLanded }).landed;
      const resultSessionId = (payload as { result?: { session_id?: string } }).result?.session_id;
      if (landed && typeof landed === "object") {
        const nextSessionId = landed.session_id || resultSessionId;
        if (nextSessionId && !this.sessionId) {
          this.sessionId = nextSessionId;
        }
        // Only invoke onDocument — page.tsx handles session fetch + arrival highlight inside onDocument
        // so we never trigger duplicate parallel fetches/toasts.
        this.cb.onDocument?.({
          doc_id: landed.doc_id,
          title: landed.title,
          version: landed.version,
          pages: landed.pages,
          session_id: nextSessionId,
          origin: "live",
        });
        this.cb.onStatus("Document ready");
      } else if (resultSessionId) {
        if (!this.sessionId) {
          this.sessionId = resultSessionId;
        }
        this.cb.onSessionRefresh?.(resultSessionId);
        this.cb.onStatus("Workspace updated");
      }
    }

    return {
      id,
      name,
      scheduling,
      response: payload || { ok: false, error: "no response" },
    };
  }

  private async runToolRound(
    calls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
  ): Promise<void> {
    if (!this.toolHeartbeat) {
      this.toolHeartbeat = window.setInterval(() => {
        if (this.inFlightTools.size > 0) {
          this.stallDeadline = Date.now() + RECV_STALL_MS;
        }
      }, 5000);
    }

    const MUTATING_DOC_TOOLS = new Set([
      "create_document",
      "edit_document",
      "update_section",
      "append_content",
      "rewrite_block",
      "set_paper_margins",
      "set_max_pages",
      "save_call_notes",
    ]);

    try {
      const parallelCalls = calls.filter((fc) => !MUTATING_DOC_TOOLS.has(String(fc?.name || "")));
      const mutatingCalls = calls.filter((fc) => MUTATING_DOC_TOOLS.has(String(fc?.name || "")));

      const parallelPromise = Promise.all(parallelCalls.map((fc) => this.runSingleTool(fc)));
      const mutatingResults: Array<Awaited<ReturnType<QuillLiveEngine["runSingleTool"]>>> = [];
      for (const fc of mutatingCalls) {
        mutatingResults.push(await this.runSingleTool(fc));
      }
      const parallelResults = await parallelPromise;

      const responses = [...parallelResults, ...mutatingResults].filter(
        (
          r
        ): r is { id: string; name: string; scheduling: string; response: Record<string, unknown> } =>
          r !== null && !(r.id && this.cancelledToolIds.has(r.id))
      );

      if (responses.length && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: "toolResponse",
            functionResponses: responses,
          })
        );
      }
    } finally {
      if (this.inFlightTools.size === 0 && this.toolHeartbeat) {
        window.clearInterval(this.toolHeartbeat);
        this.toolHeartbeat = 0;
      }
    }
  }

  private async executeDocTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Institution-Id": getGuestId(),
      };
      const byok = getByokKey();
      if (byok) headers["x-gemini-key"] = byok;
      if (this.sessionId) headers["X-Call-Session"] = this.sessionId;
      const res = await fetch("/api/voice/tools/execute", {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({
          name,
          args,
          session_id: this.sessionId,
          model: this.chatModel,
          paper_model: this.paperModel,
          thinking_level: this.thinkingLevel,
        }),
      });
      const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        return { ok: false, error: String((j && j.detail) || `executor ${res.status}`) };
      }
      return j || { ok: true };
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        return { ok: false, error: "cancelled" };
      }
      return {
        ok: false,
        error: `executor unreachable: ${(e as { message?: string })?.message || "network"}`,
      };
    }
  }

  private sendWorkspaceContextFrame(ctx: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const trimmed = ctx.trim().slice(0, 2600);
    if (!trimmed) return;
    this.lastSentSystemContext = trimmed;
    this.ws.send(
      JSON.stringify({
        type: "context",
        systemContext: trimmed,
        silent: true,
      })
    );
  }

  private sendContextFrame(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const clean = this.transcript
      .slice(-12)
      .map((l) => `${l.who === "you" ? "Teacher" : "Quill"}: ${l.text.slice(0, 400)}`)
      .join("\n");
    if (!clean) return;
    const text =
      "CONTEXT (the conversation so far on this live session — continue naturally from here, never re-greet):\n" +
      clean;
    this.ws.send(JSON.stringify({ type: "context", text, silent: true }));
  }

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

  private startMicWire(): void {
    if (this.micCtx) return;
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      this.micCtx = ctx;
      const src = ctx.createMediaStreamSource(this.micStream!);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.65;
      src.connect(analyser);
      this.micAnalyser = analyser;
      this.micBuf = new Uint8Array(analyser.frequencyBinCount);
      this.micFreqBuf = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (!this.micAnalyser || !this.micBuf) return;
        const lvl = levelOf(this.micAnalyser, this.micBuf);
        this.cb.onMicLevel(lvl);
        if (this.micFreqBuf && this.cb.onAudioBands) {
          this.cb.onAudioBands(bandsOf(this.micAnalyser, this.micFreqBuf, 20), false);
        }
        this.meterRaf = requestAnimationFrame(tick);
      };
      this.meterRaf = requestAnimationFrame(tick);

      const proc = ctx.createScriptProcessor(2048, 1, 1);
      this.processor = proc;
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (this.muted) return;
        const input = ev.inputBuffer.getChannelData(0);
        const r16 = resampleTo16k(input, ctx.sampleRate);
        this.pending.push(r16);

        // Calibrated local speech-onset barge-in detector:
        // Echo cancellation suppresses speaker playback in the mic feed, so sustained RMS speech onset
        // while Quill is speaking cuts off model playback immediately without waiting for cloud round-trip.
        let sumSq = 0;
        for (let i = 0; i < r16.length; i++) {
          sumSq += r16[i] * r16[i];
        }
        const rms = Math.sqrt(sumSq / Math.max(1, r16.length));
        if (this.playQueue.length === 0) {
          this.bargeSpeechFrames = 0;
          this.noiseFloor = Math.min(0.08, Math.max(0.006, this.noiseFloor * 0.92 + rms * 0.08));
        } else {
          const threshold = Math.max(0.055, this.noiseFloor * 3.8);
          if (rms > threshold) {
            this.bargeSpeechFrames += 1;
            if (this.bargeSpeechFrames >= 2) {
              this.bargeSpeechFrames = 0;
              this.stopPlayback(true);
              this.cb.onStatus("Listening…");
            }
          } else {
            this.bargeSpeechFrames = Math.max(0, this.bargeSpeechFrames - 1);
          }
        }
      };
      const silent = ctx.createGain();
      silent.gain.value = 0;
      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      this.sliceTimer = window.setInterval(() => this.drainPending(), SLICE_MS);
    } catch {
      this.cb.onStatus("Mic stream limited");
    }
  }

  private drainPending(): void {
    if (this.stopped) return;
    if (this.muted) {
      this.pending = [];
      return;
    }
    if (!this.pending.length) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupSeen) return;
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
    try {
      this.ws.send(
        JSON.stringify({
          type: "audio",
          data: pcm16ToBase64(pcm),
        })
      );
    } catch {
      /* drop isolated frame cleanly */
    }
  }

  private enqueueAudio(b64: string): void {
    try {
      if (!this.outCtx || !this.playGain) {
        const ctx = this.ensureOutputCtx();
        if (!ctx || !this.playGain) return;
      }
      const pcm = base64ToPcm16(b64);
      if (!pcm.length) return;
      const gen = this.playGen;
      const now = this.outCtx!.currentTime;
      if (this.playGain.gain.value < 0.9) {
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setTargetAtTime(1, now, 0.008);
      }
      const buf = this.outCtx!.createBuffer(1, pcm.length, OUTPUT_RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = this.outCtx!.createBufferSource();
      src.buffer = buf;
      src.connect(this.playGain);
      if (this.playCursor < now) this.playCursor = now;
      src.start(this.playCursor);
      this.playCursor += buf.duration;
      this.playQueue.push(src);
      this.cb.onSpeaking?.(true);
      src.onended = () => {
        if (gen !== this.playGen) return;
        this.playQueue = this.playQueue.filter((s) => s !== src);
        if (this.playQueue.length === 0) this.cb.onSpeaking?.(false);
      };
    } catch {
      /* drop malformed audio chunk cleanly */
    }
  }

  private stopPlayback(fromBargeIn = false): void {
    this.playGen += 1;
    if (fromBargeIn) {
      this.bargeDropUntil = Date.now() + 600;
    }
    const oldQueue = this.playQueue;
    this.playQueue = [];
    if (this.outCtx && this.playGain && oldQueue.length > 0) {
      const now = this.outCtx.currentTime;
      try {
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setValueAtTime(this.playGain.gain.value, now);
        this.playGain.gain.linearRampToValueAtTime(0.0001, now + 0.018);
      } catch {
        /* ignore gain automation errors */
      }
      for (const s of oldQueue) {
        try {
          s.stop(now + 0.02);
        } catch {
          /* already stopped */
        }
      }
      this.playCursor = now + 0.025;
    } else if (this.outCtx) {
      this.playCursor = this.outCtx.currentTime;
    }
    this.cb.onSpeaking?.(false);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.pending = [];
  }

  end(reason?: "user" | "cap"): void {
    if (reason === "cap") {
      this.transcript.push({
        who: "quill",
        text: "Voice session limit reached — continue anytime in chat.",
      });
    }
    this.stop();
    this.cb.onMicLevel(0);
    this.cb.onVoiceLevel(0);
    this.cb.onTranscript?.(this.getTranscript());
  }

  stop(): void {
    this.stopped = true;
    this.resumeHandle = null;
    for (const ctrl of this.inFlightTools.values()) {
      try {
        ctrl.abort();
      } catch {
        /* ignore */
      }
    }
    this.inFlightTools.clear();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.teardown();
  }

  private armCapTimer(): void {
    if (this.capTimer) window.clearTimeout(this.capTimer);
    this.capTimer = window.setTimeout(() => {
      if (!this.stopped) this.end("cap");
    }, LIVE_CAP_MS);
  }

  private teardown(): void {
    if (this.sliceTimer) {
      window.clearInterval(this.sliceTimer);
      this.sliceTimer = 0;
    }
    if (this.toolHeartbeat) {
      window.clearInterval(this.toolHeartbeat);
      this.toolHeartbeat = 0;
    }
    if (this.capTimer) {
      window.clearTimeout(this.capTimer);
      this.capTimer = 0;
    }
    if (this.stallTimer) {
      window.clearInterval(this.stallTimer);
      this.stallTimer = 0;
    }
    if (this.setupTimer) {
      window.clearTimeout(this.setupTimer);
      this.setupTimer = 0;
    }
    if (this.meterRaf) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = 0;
    }
    if (this.playRaf) {
      cancelAnimationFrame(this.playRaf);
      this.playRaf = 0;
    }
    this.stopPlayback(false);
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
    this.playGain = null;
    this.playAnalyser = null;
    this.micAnalyser = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.pending = [];
    this.ws = null;
    this.setupSeen = false;
  }

  getTranscript(): LiveLine[] {
    return this.transcript.slice();
  }
}
