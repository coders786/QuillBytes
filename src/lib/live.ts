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

import {
  FunctionResponseScheduling,
  GoogleGenAI,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  getByokKey,
  getGuestId,
  type ComposeChatMessage,
  type ComposeIntake,
  type DocumentArtifact,
  type SkillEvent,
  type TeacherMemoryProfile,
} from "@/lib/api";
import { getVoiceId } from "@/lib/geminiVoice";
import {
  ECHO_TAIL_GUARD_MS,
  SPEAKING_DEBOUNCE_MS,
  computeNextChunkStartSec,
  createMicGateState,
  decodePcm16Base64,
  processMicGateFrame,
  shouldBargeInFromInputTranscript,
  type MicGateState,
} from "@/lib/liveAudio";
import {
  LIVE_PRIMARY_MODEL,
  buildLiveConnectConfig,
  buildLiveSystemInstruction,
  decideLiveTransportOrder,
  formatLiveBridgeError,
  isGemini4LiveModel,
  isLiveModelFallbackWorthy,
  resolveLiveModelCandidates,
  resolveLiveVoice,
  supportsToolResponseScheduling,
  type LiveTransportMode,
} from "@/lib/server/ai/liveConfig";

export type LivePhase = "idle" | "checking" | "connecting" | "live" | "ended" | "error";

export interface LiveLine {
  who: "you" | "quill";
  text: string;
}

export interface LiveDocumentSnapshot {
  doc_id?: string;
  title?: string;
  html?: string;
  current?: number;
  pages?: number;
  language?: string;
}

export interface LiveDocumentLanded {
  doc_id?: string;
  title?: string;
  version?: number;
  pages?: number;
  session_id?: string;
  origin?: string;
  document?: DocumentArtifact;
  messages_tail?: ComposeChatMessage[];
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
  onCommittedLine?: (line: LiveLine & { id: string }) => void;
  onMicLevel: (level: number) => void;
  onVoiceLevel: (level: number) => void;
  onAudioBands?: (bands: number[], isModel: boolean) => void;
  onSpeaking?: (speaking: boolean) => void;
  onError: (message: string, code: string) => void;
  onTranscript?: (lines: LiveLine[]) => void;
  onDocument?: (doc: LiveDocumentLanded) => void;
  onToolStatus?: (tool: string) => void;
  onToolProgress?: (ev: SkillEvent) => void;
  onRecallSession?: (chatId: string, title?: string) => void;
  onAppTool?: (call: AppToolCall) => Promise<AppToolResult>;
  onSelfTest?: (report: SelfTestReport) => void;
  onInteractionStatus?: (status: "IDLE" | "IN_PROGRESS") => void;
  onThought?: (text: string) => void;
  onProfileSaved?: (profile: TeacherMemoryProfile) => void;
  onModelChange?: (model: string) => void;
  onSessionRefresh?: (sessionId: string) => void;
}

const INPUT_RATE = 16000;
const OUTPUT_RATE = 24000;
const SLICE_MS = 20;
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
  "save_teacher_context",
  "recall_papers",
  "edit_document",
  "search_curriculum",
  "web_search",
]);

const CAPABILITIES_CACHE_MS = 120_000;
const RELAY_HANDSHAKE_TIMEOUT_MS = 3800;

let cachedCaps: { relay: boolean; checkedAt: number } | null = null;

function liveBridgeSocketUrl(opts: {
  voice: string;
  voiceModel?: string;
  sessionId: string;
  resumeHandle: string | null;
  thinkingLevel?: string;
  includeThoughts?: boolean;
  smartArgue?: boolean;
  systemContext?: string;
}): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams();
  if (opts.voice) params.set("voice", opts.voice);
  if (opts.voiceModel && opts.voiceModel !== "auto") {
    params.set("voiceModel", opts.voiceModel);
  }
  if (opts.sessionId) params.set("sessionId", opts.sessionId);
  if (opts.resumeHandle) params.set("resumeHandle", opts.resumeHandle);
  if (opts.thinkingLevel && opts.thinkingLevel !== "auto") {
    params.set("thinkingLevel", opts.thinkingLevel);
  }
  if (opts.includeThoughts === false) params.set("includeThoughts", "0");
  if (opts.smartArgue === false) params.set("smartArgue", "0");
  if (opts.systemContext) {
    params.set("ctx", opts.systemContext.slice(0, 1200));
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
  private voiceModel: string;
  private thinkingLevel: string;
  private includeThoughts: boolean;
  private smartArgue: boolean;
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
  private directSession: Session | null = null;
  private directModel = LIVE_PRIMARY_MODEL;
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
  private echoGuardUntil = 0;
  private chimeUntil = 0;
  private playbackStartedAt = 0;
  private gainMutedForStop = false;
  private isSpeaking = false;
  private turnAudioDone = false;
  private speakingOffTimer = 0;
  private micGate: MicGateState = createMicGateState();
  private muted = false;
  private stopped = true;
  private liveStart = 0;
  private transcript: LiveLine[] = [];
  private lastInput = "";
  private lastOutput = "";
  private sessionContext = "";
  private sessionTitle = "";
  private documentSnapshot: LiveDocumentSnapshot | null = null;
  private sessionHistory: Array<{ role: "teacher" | "assistant"; text: string }> = [];
  private intakeSnapshot: Partial<ComposeIntake> | null = null;
  private memoryIndex: Array<Record<string, unknown>> = [];
  private templateId: string | null = null;
  private templateBaseHtml: string | null = null;
  private committedSeq = 0;
  private lastSettledInput = "";
  private lastSettledOutput = "";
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
    sessionTitle?: string | null;
    documentSnapshot?: LiveDocumentSnapshot | null;
    sessionHistory?: Array<{ role: "teacher" | "assistant"; text: string }>;
    intake?: Partial<ComposeIntake> | null;
    memoryIndex?: Array<Record<string, unknown>>;
    templateId?: string | null;
    templateBaseHtml?: string | null;
    chatModel?: string;
    paperModel?: string;
    voiceModel?: string;
    thinkingLevel?: string;
    includeThoughts?: boolean;
    smartArgue?: boolean;
  }) {
    this.cb = opts.callbacks;
    this.sessionId = String(opts.sessionId || "");
    this.sessionContext = String(opts.sessionContext || "").trim();
    this.sessionTitle = String(opts.sessionTitle || "").trim();
    this.documentSnapshot = opts.documentSnapshot ?? null;
    this.sessionHistory = Array.isArray(opts.sessionHistory) ? opts.sessionHistory : [];
    this.intakeSnapshot = opts.intake ?? null;
    this.memoryIndex = Array.isArray(opts.memoryIndex) ? opts.memoryIndex : [];
    this.templateId = opts.templateId ?? null;
    this.templateBaseHtml = opts.templateBaseHtml ?? null;
    this.chatModel = String(opts.chatModel || "auto");
    this.paperModel = String(opts.paperModel || "auto");
    this.voiceModel = String(opts.voiceModel || "auto");
    this.thinkingLevel = String(opts.thinkingLevel || "auto");
    this.includeThoughts = opts.includeThoughts !== false;
    this.smartArgue = opts.smartArgue !== false;
  }

  setSessionId(sessionId?: string | null): void {
    const next = String(sessionId || "");
    if (next && next !== this.sessionId) {
      this.sessionId = next;
    }
  }

  setDocumentSnapshot(
    snapshot?: LiveDocumentSnapshot | null,
    sessionTitle?: string | null
  ): void {
    this.documentSnapshot = snapshot ?? null;
    if (sessionTitle !== undefined) {
      this.sessionTitle = String(sessionTitle || "").trim();
    }
  }

  setWorkspaceState(state: {
    sessionHistory?: Array<{ role: "teacher" | "assistant"; text: string }>;
    intake?: Partial<ComposeIntake> | null;
    memoryIndex?: Array<Record<string, unknown>>;
    templateId?: string | null;
    templateBaseHtml?: string | null;
  }): void {
    if (state.sessionHistory !== undefined) this.sessionHistory = state.sessionHistory;
    if (state.intake !== undefined) this.intakeSnapshot = state.intake;
    if (state.memoryIndex !== undefined) this.memoryIndex = state.memoryIndex;
    if (state.templateId !== undefined) this.templateId = state.templateId;
    if (state.templateBaseHtml !== undefined) this.templateBaseHtml = state.templateBaseHtml;
  }

  setSessionContext(sessionContext?: string | null): void {
    const next = String(sessionContext || "").trim();
    if (next === this.sessionContext) return;
    this.sessionContext = next;
    if (
      !this.stopped &&
      this.setupSeen &&
      this.isTransportOpen() &&
      next &&
      next !== this.lastSentSystemContext
    ) {
      this.sendWorkspaceContextFrame(next);
    }
  }

  setModelPrefs(prefs: {
    chatModel?: string;
    paperModel?: string;
    voiceModel?: string;
    thinkingLevel?: string;
    includeThoughts?: boolean;
    smartArgue?: boolean;
  }): void {
    if (prefs.chatModel) this.chatModel = prefs.chatModel;
    if (prefs.paperModel) this.paperModel = prefs.paperModel;
    if (prefs.voiceModel) this.voiceModel = prefs.voiceModel;
    if (prefs.thinkingLevel) this.thinkingLevel = prefs.thinkingLevel;
    if (prefs.includeThoughts !== undefined) this.includeThoughts = prefs.includeThoughts;
    if (prefs.smartArgue !== undefined) this.smartArgue = prefs.smartArgue;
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
      let ctx: AudioContext;
      try {
        ctx = new Ctor({ sampleRate: OUTPUT_RATE });
      } catch {
        ctx = new Ctor();
      }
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
        if (this.playFreqBuf && this.cb.onAudioBands && (this.isSpeaking || this.playQueue.length > 0)) {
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
        this.chimeUntil = Math.max(this.chimeUntil, Date.now() + 450);
        const pcm = new Int16Array(OUTPUT_RATE / 4);
        for (let i = 0; i < pcm.length; i++) {
          const t = i / OUTPUT_RATE;
          const f = t < 0.125 ? 523.25 : 659.25;
          const env = Math.min(1, i / 800) * Math.min(1, (pcm.length - i) / 1600);
          pcm[i] = Math.round(Math.sin(2 * Math.PI * f * t) * 32767 * 0.25 * env);
        }
        const buf = ctx.createBuffer(1, pcm.length, OUTPUT_RATE);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.playGain);
        const now = ctx.currentTime;
        const startAt = Math.max(this.playCursor, now + 0.01);
        src.start(startAt);
        this.playCursor = startAt + buf.duration;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve(true);
        };
        src.onended = finish;
        window.setTimeout(finish, 420);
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
    void this.playTestChime();
    this.cb.onSelfTest?.({
      toneOk: true,
      sampleRate: ctx.sampleRate,
      ctxState: ctx.state,
      voiceCount: 0,
      voiceSpoke: false,
    });

    this.cb.onPhase("connecting");
    this.cb.onStatus("Connecting…");

    this.armCapTimer();

    const micPromise = navigator.mediaDevices
      .getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      .then((stream) => {
        if (this.stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.micStream = stream;
        stream.getAudioTracks().forEach((track) => {
          track.onended = () => {
            if (!this.stopped) {
              this.failLeg(
                "Microphone disconnected — check your headset or mic and tap Retry.",
                "mic-lost"
              );
            }
          };
        });
        this.startMicWire();
      })
      .catch((e: unknown) => {
        if (this.stopped) return;
        const name = (e as { name?: string })?.name || "";
        this.stop();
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
      });

    await Promise.all([micPromise, this.runLegs()]);
  }

  private isTransportOpen(): boolean {
    return Boolean(
      (this.ws && this.ws.readyState === WebSocket.OPEN) || this.directSession
    );
  }

  private async resolveCapabilities(): Promise<{ relay: boolean }> {
    const now = Date.now();
    if (cachedCaps && now - cachedCaps.checkedAt < CAPABILITIES_CACHE_MS) {
      return { relay: cachedCaps.relay };
    }
    try {
      const headers: Record<string, string> = {};
      const byok = getByokKey();
      if (byok) headers["x-gemini-key"] = byok;
      const res = await fetch("/api/voice/live/capabilities", {
        method: "GET",
        headers,
        cache: "no-store",
      });
      if (res.ok) {
        const j = (await res.json()) as { relay?: boolean };
        const relay = Boolean(j?.relay);
        cachedCaps = { relay, checkedAt: Date.now() };
        return { relay };
      }
    } catch {
      /* treat unreachable capabilities as relay disabled so direct fallback activates cleanly */
    }
    cachedCaps = { relay: false, checkedAt: Date.now() };
    return { relay: false };
  }

  private async mintEphemeralToken(): Promise<
    { ok: true; token: string } | { ok: false; code: string; message: string }
  > {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      const byok = getByokKey();
      if (byok) headers["x-gemini-key"] = byok;
      const res = await fetch("/api/voice/live/token", {
        method: "POST",
        headers,
        body: "{}",
      });
      const j = (await res.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        code?: string;
        message?: string;
      } | null;
      if (!res.ok || !j?.ok || !j.token) {
        return {
          ok: false,
          code: String(j?.code || (res.status === 401 ? "no-key" : "ws-error")),
          message: String(
            j?.message || "Could not initialize direct voice session — please retry."
          ),
        };
      }
      return { ok: true, token: j.token };
    } catch (e: unknown) {
      return {
        ok: false,
        code: "ws-error",
        message: `Voice token request failed: ${
          e instanceof Error ? e.message : "network error"
        }`,
      };
    }
  }

  private async runLegs(): Promise<void> {
    const caps = await this.resolveCapabilities();
    if (this.stopped) return;

    const transportOrder = decideLiveTransportOrder({
      relayAvailable: caps.relay,
      byokKey: getByokKey(),
    });
    let transportIdx = 0;
    let legs = 0;

    while (!this.stopped && Date.now() - this.liveStart < LIVE_CAP_MS) {
      const mode: LiveTransportMode = transportOrder[transportIdx] || "ephemeral";
      const hasNextTransport = transportIdx + 1 < transportOrder.length;

      const verdict =
        mode === "relay"
          ? await this.runRelayLeg(hasNextTransport)
          : await this.runDirectLeg(mode, hasNextTransport);

      if (this.stopped) return;
      if (verdict === "done") return;
      if (verdict === "fallback_transport") {
        if (hasNextTransport) {
          transportIdx += 1;
          this.pendingContext = true;
          continue;
        }
        return;
      }

      legs += 1;
      if (Date.now() - this.liveStart >= LIVE_CAP_MS) break;
      this.pendingContext = true;
      this.cb.onPhase("connecting");
      this.cb.onStatus(`Reconnecting (${legs + 1})…`);
    }
    if (!this.stopped) this.end("cap");
  }

  private runRelayLeg(
    canFallbackTransport: boolean
  ): Promise<"continue" | "done" | "fallback_transport"> {
    return new Promise((resolve) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(
          liveBridgeSocketUrl({
            voice: getVoiceId(),
            voiceModel: this.voiceModel,
            sessionId: this.sessionId,
            resumeHandle: this.resumeHandle,
            thinkingLevel: this.thinkingLevel,
            includeThoughts: this.includeThoughts,
            smartArgue: this.smartArgue,
            systemContext: this.sessionContext,
          })
        );
      } catch (e) {
        if (canFallbackTransport) {
          cachedCaps = { relay: false, checkedAt: Date.now() };
          resolve("fallback_transport");
          return;
        }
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
      let handshakeTimer = 0;

      const settle = (
        verdict: "continue" | "done" | "fallback_transport",
        code = "",
        message = ""
      ) => {
        if (settled) return;
        settled = true;
        window.clearInterval(this.stallTimer);
        window.clearTimeout(this.setupTimer);
        window.clearTimeout(handshakeTimer);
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
        if (verdict === "fallback_transport") {
          cachedCaps = { relay: false, checkedAt: Date.now() };
          resolve("fallback_transport");
          return;
        }
        if (code || message) {
          this.failLeg(message || "Voice connection lost.", code || "ws-error");
          resolve("done");
          return;
        }
        if (!opened) {
          if (canFallbackTransport) {
            cachedCaps = { relay: false, checkedAt: Date.now() };
            resolve("fallback_transport");
            return;
          }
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

      // Fail over rapidly if a reverse proxy / serverless platform stalls WS upgrade
      if (canFallbackTransport) {
        handshakeTimer = window.setTimeout(() => {
          if (!opened && !this.stopped) {
            settle("fallback_transport");
          }
        }, RELAY_HANDSHAKE_TIMEOUT_MS);
      }

      this.setupTimer = window.setTimeout(() => {
        if (!opened || !this.setupSeen) {
          if (!opened && canFallbackTransport) {
            settle("fallback_transport");
            return;
          }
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
        window.clearTimeout(handshakeTimer);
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
            if (this.sessionContext && this.sessionContext.length > 1200) {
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
          this.handleToolCallCancellation(msg.ids);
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
          this.handleInputTranscript(String(msg.text));
          return;
        }

        if (msg.type === "outputTranscript" && msg.text) {
          this.legHadContent = true;
          this.handleOutputTranscript(String(msg.text));
          return;
        }

        if (msg.type === "thought" && msg.text) {
          this.legHadContent = true;
          this.handleThought(String(msg.text));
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
          this.turnAudioDone = true;
          this.stopPlayback(false);
          this.cb.onInteractionStatus?.("IDLE");
          this.cb.onStatus("Listening…");
          return;
        }

        if (msg.type === "turnComplete") {
          this.legHadContent = true;
          this.bargeDropUntil = 0;
          this.turnAudioDone = true;
          this.settleTurn();
          if (this.playQueue.length === 0 && !this.isSpeaking) {
            this.cb.onInteractionStatus?.("IDLE");
            this.cb.onStatus("Listening…");
          }
          return;
        }

        if (msg.type === "interactionStatus" && msg.status) {
          this.legHadContent = true;
          this.handleInteractionStatus(String(msg.status));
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
        if (!opened && canFallbackTransport) {
          settle("fallback_transport");
          return;
        }
        if (ev.code === 4401 || ev.code === 1007 || ev.code === 1008 || ev.code === 1011) {
          const formatted = formatLiveBridgeError(ev.code, ev.reason);
          settle("done", formatted.code, formatted.message);
          return;
        }
        settle("continue");
      };
    });
  }

  private async runDirectLeg(
    mode: "ephemeral" | "byok_direct",
    canFallbackTransport: boolean
  ): Promise<"continue" | "done" | "fallback_transport"> {
    let apiKey = "";
    let apiVersion: "v1alpha" | "v1beta" = "v1alpha";

    if (mode === "ephemeral") {
      const minted = await this.mintEphemeralToken();
      if (this.stopped) return "done";
      if (!minted.ok) {
        if (
          canFallbackTransport &&
          minted.code !== "key-leaked" &&
          minted.code !== "no-key"
        ) {
          return "fallback_transport";
        }
        this.failLeg(minted.message, minted.code);
        return "done";
      }
      apiKey = minted.token;
      apiVersion = "v1alpha";
    } else {
      apiKey = getByokKey();
      apiVersion = "v1beta";
      if (!apiKey) {
        if (canFallbackTransport) return "fallback_transport";
        const err = formatLiveBridgeError("no-key");
        this.failLeg(err.message, err.code);
        return "done";
      }
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion },
    });

    const voiceName = resolveLiveVoice(getVoiceId());
    const candidates = resolveLiveModelCandidates(this.voiceModel, {
      thinkingLevel: this.thinkingLevel,
    });
    let lastErrMsg = "";

    for (let i = 0; i < candidates.length; i++) {
      if (this.stopped) return "done";
      const candidate = candidates[i];
      const config = buildLiveConnectConfig({
        model: candidate,
        voiceName,
        resumeHandle: this.resumeHandle,
        thinkingLevel: this.thinkingLevel,
        includeThoughts: this.includeThoughts,
        smartArgue: this.smartArgue,
        systemContext: this.sessionContext,
        fastVad: true,
      });

      const legOutcome = await new Promise<
        { kind: "connected"; verdict: "continue" | "done" } | { kind: "connect_failed"; reason: string }
      >((resolve) => {
        let settled = false;
        let setupDone = false;
        let liveSession: Session | null = null;
        this.setupSeen = false;
        this.stallDeadline = Date.now() + RECV_STALL_MS;

        const cleanupTimers = () => {
          window.clearInterval(this.stallTimer);
          window.clearTimeout(this.setupTimer);
          this.stallTimer = 0;
          this.setupTimer = 0;
        };

        const finishConnected = (verdict: "continue" | "done", code = "", message = "") => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          try {
            liveSession?.close();
          } catch {
            /* ignore close */
          }
          if (this.directSession === liveSession) {
            this.directSession = null;
          }
          if (this.stopped) {
            resolve({ kind: "connected", verdict: "done" });
            return;
          }
          if (code || message) {
            this.failLeg(message || "Voice connection lost.", code || "ws-error");
            resolve({ kind: "connected", verdict: "done" });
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
          resolve({ kind: "connected", verdict });
        };

        const failConnect = (reason: string) => {
          if (settled) return;
          settled = true;
          cleanupTimers();
          try {
            liveSession?.close();
          } catch {
            /* ignore */
          }
          if (this.directSession === liveSession) {
            this.directSession = null;
          }
          resolve({ kind: "connect_failed", reason });
        };

        this.setupTimer = window.setTimeout(() => {
          if (!setupDone) {
            failConnect("timeout waiting for setupComplete");
          }
        }, SETUP_TIMEOUT_MS);

        if (this.stallTimer) window.clearInterval(this.stallTimer);
        this.stallTimer = window.setInterval(() => {
          if (setupDone && Date.now() > this.stallDeadline) {
            finishConnected("continue");
          }
        }, 5000);

        const petStall = () => {
          this.stallDeadline = Date.now() + RECV_STALL_MS;
        };

        ai.live
          .connect({
            model: candidate,
            config,
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                petStall();
                if (this.stopped) return;

                if (message.setupComplete && !setupDone) {
                  setupDone = true;
                  this.legHadContent = true;
                  this.setupSeen = true;
                  window.clearTimeout(this.setupTimer);
                  this.directModel = candidate;
                  this.cb.onModelChange?.(candidate);
                  this.cb.onPhase("live");
                  this.cb.onStatus("Listening…");
                  if (this.sessionContext) {
                    this.lastSentSystemContext = this.sessionContext.trim().slice(0, 2600);
                  }
                }

                if (message.sessionResumptionUpdate) {
                  const upd = message.sessionResumptionUpdate as {
                    resumable?: boolean;
                    newHandle?: string;
                  };
                  if (upd?.resumable && upd.newHandle) {
                    this.resumeHandle = String(upd.newHandle).slice(0, 512);
                  }
                }

                if (message.goAway) {
                  this.legHadContent = true;
                  finishConnected("continue");
                  return;
                }

                if (message.toolCallCancellation?.ids?.length) {
                  this.handleToolCallCancellation(message.toolCallCancellation.ids);
                }

                if (message.toolCall?.functionCalls?.length) {
                  this.legHadContent = true;
                  this.bargeDropUntil = 0;
                  void this.runToolRound(message.toolCall.functionCalls);
                }

                const sc = message.serverContent;
                if (sc) {
                  if (sc.inputTranscription?.text) {
                    this.legHadContent = true;
                    this.handleInputTranscript(sc.inputTranscription.text);
                  }
                  if (sc.outputTranscription?.text) {
                    this.legHadContent = true;
                    this.handleOutputTranscript(sc.outputTranscription.text);
                  }
                  for (const part of sc.modelTurn?.parts ?? []) {
                    if (part.thought && part.text) {
                      this.legHadContent = true;
                      this.handleThought(part.text);
                    }
                    if (part.inlineData?.data) {
                      this.legHadContent = true;
                      if (!this.bargeDropUntil || Date.now() >= this.bargeDropUntil) {
                        this.bargeDropUntil = 0;
                        this.enqueueAudio(part.inlineData.data);
                      }
                    }
                  }
                  if (sc.interrupted) {
                    this.legHadContent = true;
                    this.bargeDropUntil = 0;
                    this.turnAudioDone = true;
                    this.stopPlayback(false);
                    this.cb.onInteractionStatus?.("IDLE");
                    this.cb.onStatus("Listening…");
                  }
                  if (sc.turnComplete) {
                    this.legHadContent = true;
                    this.bargeDropUntil = 0;
                    this.turnAudioDone = true;
                    this.settleTurn();
                    if (this.playQueue.length === 0 && !this.isSpeaking) {
                      this.cb.onInteractionStatus?.("IDLE");
                      this.cb.onStatus("Listening…");
                    }
                  }
                  if (sc.interactionStatus) {
                    this.legHadContent = true;
                    this.handleInteractionStatus(String(sc.interactionStatus));
                  }
                }
              },
              onerror: (ev: ErrorEvent) => {
                const msg = ev?.message || "Direct Gemini Live socket error";
                if (!setupDone) {
                  failConnect(msg);
                  return;
                }
                const formatted = formatLiveBridgeError("ws", msg);
                finishConnected("done", formatted.code, formatted.message);
              },
              onclose: (ev: CloseEvent) => {
                const reason =
                  ev?.reason || (ev?.code ? `Close code ${ev.code}` : "Session closed");
                if (!setupDone) {
                  failConnect(`${ev?.code || ""} ${reason}`.trim());
                  return;
                }
                if (this.stopped) {
                  finishConnected("done");
                  return;
                }
                if (ev?.code === 4401 || ev?.code === 1007 || ev?.code === 1008 || ev?.code === 1011) {
                  const formatted = formatLiveBridgeError(ev.code, reason);
                  finishConnected("done", formatted.code, formatted.message);
                  return;
                }
                finishConnected("continue");
              },
            },
          })
          .then((session) => {
            liveSession = session;
            if (this.stopped || settled) {
              try {
                session.close();
              } catch {
                /* ignore */
              }
              return;
            }
            this.directSession = session;
            this.directModel = candidate;
            if (!this.setupSeen) {
              setupDone = true;
              this.legHadContent = true;
              this.setupSeen = true;
              window.clearTimeout(this.setupTimer);
              this.cb.onModelChange?.(candidate);
              this.cb.onPhase("live");
              this.cb.onStatus("Listening…");
              if (this.sessionContext) {
                this.lastSentSystemContext = this.sessionContext.trim().slice(0, 2600);
              }
            }
            if (this.pendingContext && this.transcript.length) {
              this.sendContextFrame();
              this.pendingContext = false;
            }
          })
          .catch((err: unknown) => {
            failConnect(err instanceof Error ? err.message : String(err));
          });
      });

      if (this.stopped) return "done";
      if (legOutcome.kind === "connected") {
        return legOutcome.verdict;
      }

      lastErrMsg = legOutcome.reason;
      if (i < candidates.length - 1 && isLiveModelFallbackWorthy(lastErrMsg)) {
        if (i >= 1) {
          this.cb.onStatus("Switching to backup voice line…");
        }
        continue;
      }
      break;
    }

    const formatted = formatLiveBridgeError("ws", lastErrMsg);
    if (
      canFallbackTransport &&
      formatted.code !== "key-leaked" &&
      formatted.code !== "no-key"
    ) {
      return "fallback_transport";
    }
    this.failLeg(formatted.message, formatted.code);
    return "done";
  }

  private handleToolCallCancellation(ids: unknown[]): void {
    for (const rawId of ids) {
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
    this.cb.onToolProgress?.({ type: "status", phase: "idle" });
    this.cb.onStatus("Listening…");
  }

  private handleInputTranscript(rawText: string): void {
    const t = String(rawText || "").trim();
    if (!t) return;
    // Only halt active audio playback when speech actually overlaps outgoing playback;
    // otherwise stray echo/noise transcripts must never drop upcoming response audio.
    if (shouldBargeInFromInputTranscript(t, this.playQueue.length > 0 || this.isSpeaking)) {
      this.stopPlayback(true);
    }
    this.cb.onInterim("you", t);
    this.lastInput = `${this.lastInput} ${t}`.trim();
  }

  private handleThought(rawText: string): void {
    const t = String(rawText || "").trim();
    if (!t || !this.includeThoughts) return;
    this.cb.onThought?.(t);
  }

  private handleOutputTranscript(rawText: string): void {
    const t = String(rawText || "").trim();
    if (!t) return;
    this.cb.onInterim("quill", t);
    this.lastOutput = `${this.lastOutput} ${t}`.trim();
  }

  private handleInteractionStatus(status: string): void {
    const ist = status.toUpperCase();
    if (ist === "IN_PROGRESS") {
      this.bargeDropUntil = 0;
      this.turnAudioDone = false;
      this.settleTurn();
      if (!this.isSpeaking) {
        this.cb.onStatus("Thinking…");
      }
      this.cb.onInteractionStatus?.("IN_PROGRESS");
    } else if (ist === "IDLE") {
      if (this.playQueue.length === 0 && !this.isSpeaking) {
        this.cb.onStatus("Listening…");
      }
      this.cb.onInteractionStatus?.("IDLE");
    }
  }

  private failLeg(msg: string, code: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.teardown();
    this.cb.onPhase("error");
    this.cb.onError(msg, code);
  }

  private schedulingForTool(name: string): "SILENT" | "WHEN_IDLE" | "INTERRUPT" {
    if (name === "save_call_notes" || name === "show_note" || name === "save_teacher_context") {
      return "SILENT";
    }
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
    if (name === "save_teacher_context") return "Saving profile context…";
    if (name === "recall_papers") return "Searching saved papers…";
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
      const profileUpdated = (payload as { profile_updated?: TeacherMemoryProfile }).profile_updated;
      const resultSessionId = (payload as { result?: { session_id?: string } }).result?.session_id;
      const recalledChatId = (payload as { recalled_chat_id?: string }).recalled_chat_id;
      const recalledTitle = (payload as { recalled_title?: string }).recalled_title;
      const openTop = Boolean((payload as { open_top?: boolean }).open_top);

      if (profileUpdated && typeof profileUpdated === "object") {
        this.cb.onProfileSaved?.(profileUpdated);
      }
      if (recalledChatId && openTop) {
        this.cb.onRecallSession?.(String(recalledChatId), recalledTitle ? String(recalledTitle) : undefined);
      }
      if (landed && typeof landed === "object") {
        const nextSessionId = landed.session_id || resultSessionId;
        if (nextSessionId && !this.sessionId) {
          this.sessionId = nextSessionId;
        }
        if (landed.document) {
          this.documentSnapshot = {
            doc_id: landed.document.doc_id,
            title: landed.document.title,
            html: landed.document.html,
            current: landed.document.current,
            pages: landed.document.pages,
            language: landed.document.language,
          };
        }
        this.cb.onDocument?.({
          doc_id: landed.doc_id,
          title: landed.title,
          version: landed.version,
          pages: landed.pages,
          session_id: nextSessionId,
          origin: "live",
          document: landed.document,
          messages_tail: landed.messages_tail,
        });
        this.cb.onStatus("Document ready");
      } else if (resultSessionId) {
        if (!this.sessionId) {
          this.sessionId = resultSessionId;
        }
        this.cb.onSessionRefresh?.(resultSessionId);
        this.cb.onStatus(profileUpdated ? "Context saved" : "Workspace updated");
      }
      this.cb.onToolProgress?.({ type: "status", phase: "idle" });
    }

    // Never send heavy HTML artifact blobs inside Gemini's live WebSocket toolResponse
    const geminiResponse =
      payload && typeof payload === "object"
        ? (() => {
            const copy = { ...payload };
            delete copy.landed;
            delete copy.profile_updated;
            return copy;
          })()
        : { ok: false, error: "no response" };

    return {
      id,
      name,
      scheduling,
      response: geminiResponse,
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
      "save_teacher_context",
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

      if (!responses.length) return;

      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: "toolResponse",
            functionResponses: responses,
          })
        );
      } else if (this.directSession) {
        const supportsScheduling = supportsToolResponseScheduling(this.directModel);
        this.directSession.sendToolResponse({
          functionResponses: responses.map((fr) => {
            const sched =
              fr.scheduling === "INTERRUPT"
                ? FunctionResponseScheduling.INTERRUPT
                : fr.scheduling === "SILENT"
                ? FunctionResponseScheduling.SILENT
                : fr.scheduling === "WHEN_IDLE"
                ? FunctionResponseScheduling.WHEN_IDLE
                : undefined;
            return {
              id: fr.id,
              name: fr.name,
              ...(supportsScheduling && sched ? { scheduling: sched } : {}),
              response: fr.response,
            };
          }),
        });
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
        Accept: "application/x-ndjson, application/json",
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
          session_title: this.sessionTitle || undefined,
          document_snapshot: this.documentSnapshot || undefined,
          session_history: this.sessionHistory.slice(-24),
          intake: this.intakeSnapshot || undefined,
          memory_index: this.memoryIndex.slice(0, 60),
          template: this.templateId || undefined,
          template_base_html: this.templateBaseHtml || undefined,
          model: this.chatModel,
          paper_model: this.paperModel,
          thinking_level: this.thinkingLevel,
        }),
      });

      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/x-ndjson") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalPayload: Record<string, unknown> | null = null;
        let streamErr = "";
        const handleLine = (rawLine: string) => {
          const line = rawLine.trim();
          if (!line) return;
          try {
            const msg = JSON.parse(line) as {
              type?: string;
              event?: SkillEvent;
              payload?: Record<string, unknown>;
              detail?: string;
            };
            if (msg.type === "progress" && msg.event) {
              this.stallDeadline = Date.now() + RECV_STALL_MS;
              this.cb.onToolProgress?.(msg.event);
              if (msg.event.type === "status" && msg.event.message) {
                this.cb.onStatus(msg.event.message);
              }
            } else if (msg.type === "result" && msg.payload) {
              finalPayload = msg.payload;
            } else if (msg.type === "error") {
              streamErr = String(msg.detail || "Voice tool failed.");
            }
          } catch {
            /* skip partial chunk line */
          }
        };
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const ln of lines) handleLine(ln);
        }
        if (buffer.trim()) handleLine(buffer);
        if (streamErr) {
          return { ok: false, error: streamErr };
        }
        return finalPayload || { ok: true };
      }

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
    const trimmed = ctx.trim().slice(0, 2600);
    if (!trimmed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.lastSentSystemContext = trimmed;
      this.ws.send(
        JSON.stringify({
          type: "context",
          systemContext: trimmed,
          silent: true,
        })
      );
      return;
    }
    if (this.directSession) {
      this.lastSentSystemContext = trimmed;
      try {
        if (isGemini4LiveModel(this.directModel)) {
          this.directSession.sendContextUpdate({
            systemInstruction: buildLiveSystemInstruction(trimmed, {
              smartArgue: this.smartArgue,
            }),
          });
        } else {
          this.directSession.sendClientContent({
            turns: [
              {
                role: "user",
                parts: [{ text: `ACTIVE WORKSPACE CONTEXT UPDATE:\n${trimmed}` }],
              },
            ],
            turnComplete: false,
          });
        }
      } catch {
        /* ignore mid-turn context update failure */
      }
    }
  }

  private sendContextFrame(): void {
    const clean = this.transcript
      .slice(-12)
      .map((l) => `${l.who === "you" ? "Teacher" : "Quill"}: ${l.text.slice(0, 400)}`)
      .join("\n");
    if (!clean) return;
    const text =
      "CONTEXT (the conversation so far on this live session — continue naturally from here, never re-greet):\n" +
      clean;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "context", text, silent: true }));
    } else if (this.directSession) {
      try {
        this.directSession.sendClientContent({
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: false,
        });
      } catch {
        /* ignore reconnect replay failure */
      }
    }
  }

  private settleTurn(): void {
    if (this.lastInput) {
      const cleanIn = this.lastInput.trim();
      if (cleanIn && cleanIn !== this.lastSettledInput) {
        this.lastSettledInput = cleanIn;
        const line = { who: "you" as const, text: cleanIn };
        this.transcript.push(line);
        this.cb.onLine?.(line);
        this.cb.onCommittedLine?.({
          id: `vt-${Date.now()}-${++this.committedSeq}`,
          ...line,
        });
      }
      this.cb.onInterim("you", "");
      this.lastInput = "";
    }
    if (this.lastOutput) {
      const cleanOut = this.lastOutput.trim();
      if (cleanOut && cleanOut !== this.lastSettledOutput) {
        this.lastSettledOutput = cleanOut;
        const line = { who: "quill" as const, text: cleanOut };
        this.transcript.push(line);
        this.cb.onLine?.(line);
        this.cb.onCommittedLine?.({
          id: `vt-${Date.now()}-${++this.committedSeq}`,
          ...line,
        });
      }
      this.cb.onInterim("quill", "");
      this.lastOutput = "";
    }
  }

  private isOutputAudible(nowMs = Date.now()): boolean {
    return (
      this.playQueue.length > 0 ||
      this.isSpeaking ||
      nowMs < this.echoGuardUntil ||
      nowMs < this.chimeUntil
    );
  }

  private startMicWire(): void {
    if (this.micCtx) return;
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor();
      this.micCtx = ctx;
      if (ctx.state === "suspended") void ctx.resume();
      this.micGate = createMicGateState();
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
        const lvl = this.isOutputAudible() ? 0 : levelOf(this.micAnalyser, this.micBuf);
        this.cb.onMicLevel(lvl);
        if (this.micFreqBuf && this.cb.onAudioBands && !this.isOutputAudible()) {
          this.cb.onAudioBands(bandsOf(this.micAnalyser, this.micFreqBuf, 20), false);
        }
        this.meterRaf = requestAnimationFrame(tick);
      };
      this.meterRaf = requestAnimationFrame(tick);

      const proc = ctx.createScriptProcessor(1024, 1, 1);
      this.processor = proc;
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (this.muted) return;
        const input = ev.inputBuffer.getChannelData(0);
        const r16 = resampleTo16k(input, ctx.sampleRate);
        const nowMs = Date.now();
        const decision = processMicGateFrame(this.micGate, r16, {
          nowMs,
          outputAudible: this.isOutputAudible(nowMs),
          playbackStartedAtMs: this.playbackStartedAt,
          chimeActive: nowMs < this.chimeUntil,
        });

        if (decision.triggerBargeIn) {
          this.echoGuardUntil = 0;
          this.stopPlayback(true);
          this.cb.onStatus("Listening…");
        }

        if (decision.sendFrames.length > 0) {
          for (const frame of decision.sendFrames) {
            this.pending.push(frame);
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
    if (!this.setupSeen || !this.isTransportOpen()) return;
    let total = 0;
    for (const p of this.pending) total += p.length;
    const merged = new Float32Array(total);
    let at = 0;
    for (const p of this.pending) {
      merged.set(p, at);
      at += p.length;
    }
    this.pending = [];
    const b64 = pcm16ToBase64(floatToPcm16(merged));
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: "audio",
            data: b64,
          })
        );
      } else if (this.directSession) {
        this.directSession.sendRealtimeInput({
          audio: {
            data: b64,
            mimeType: "audio/pcm;rate=16000",
          },
        });
      }
    } catch {
      /* drop isolated frame cleanly */
    }
  }

  private enqueueAudio(b64: string): void {
    try {
      const ctx = this.ensureOutputCtx();
      if (!ctx || !this.playGain) return;
      if (ctx.state === "suspended") void ctx.resume();

      const samples = decodePcm16Base64(b64);
      if (!samples || !samples.length) return;

      if (this.speakingOffTimer) {
        window.clearTimeout(this.speakingOffTimer);
        this.speakingOffTimer = 0;
      }

      const gen = this.playGen;
      const now = ctx.currentTime;
      const hadQueued = this.playQueue.length > 0;
      const startAt = computeNextChunkStartSec(this.playCursor, now, hadQueued);

      if (!hadQueued) {
        this.playbackStartedAt = Date.now();
      }
      this.turnAudioDone = false;

      if (this.gainMutedForStop) {
        this.gainMutedForStop = false;
        const restoreAt = Math.max(now, startAt - 0.008);
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setValueAtTime(0.0001, now);
        this.playGain.gain.linearRampToValueAtTime(1, restoreAt + 0.008);
      }

      const buf = ctx.createBuffer(1, samples.length, OUTPUT_RATE);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.playGain);

      src.start(startAt);
      this.playCursor = startAt + buf.duration;
      this.playQueue.push(src);

      const remainingMs = Math.max(0, (this.playCursor - now) * 1000);
      this.echoGuardUntil = Math.max(
        this.echoGuardUntil,
        Date.now() + remainingMs + ECHO_TAIL_GUARD_MS
      );

      if (!this.isSpeaking) {
        this.isSpeaking = true;
        this.cb.onSpeaking?.(true);
      }

      src.onended = () => {
        if (gen !== this.playGen) return;
        this.playQueue = this.playQueue.filter((s) => s !== src);
        if (this.playQueue.length === 0) {
          if (this.speakingOffTimer) window.clearTimeout(this.speakingOffTimer);
          this.speakingOffTimer = window.setTimeout(() => {
            this.speakingOffTimer = 0;
            if (gen !== this.playGen || this.playQueue.length > 0) return;
            this.isSpeaking = false;
            this.cb.onSpeaking?.(false);
            if (this.turnAudioDone && this.inFlightTools.size === 0) {
              this.cb.onInteractionStatus?.("IDLE");
              this.cb.onStatus("Listening…");
            }
          }, SPEAKING_DEBOUNCE_MS);
        }
      };
    } catch {
      /* drop malformed audio chunk cleanly */
    }
  }

  private stopPlayback(fromBargeIn = false): void {
    this.playGen += 1;
    if (this.speakingOffTimer) {
      window.clearTimeout(this.speakingOffTimer);
      this.speakingOffTimer = 0;
    }
    const oldQueue = this.playQueue;
    const hadActive = oldQueue.length > 0 || this.isSpeaking;
    this.playQueue = [];
    this.isSpeaking = false;

    if (fromBargeIn && hadActive) {
      this.bargeDropUntil = Date.now() + 320;
      this.echoGuardUntil = 0;
      this.cb.onInteractionStatus?.("IDLE");
    }

    if (this.outCtx && this.playGain && oldQueue.length > 0) {
      const now = this.outCtx.currentTime;
      this.gainMutedForStop = true;
      try {
        this.playGain.gain.cancelScheduledValues(now);
        this.playGain.gain.setValueAtTime(Math.max(0.0001, this.playGain.gain.value), now);
        this.playGain.gain.linearRampToValueAtTime(0.0001, now + 0.012);
      } catch {
        /* ignore gain automation errors */
      }
      for (const s of oldQueue) {
        try {
          s.stop(now + 0.014);
        } catch {
          /* already stopped */
        }
      }
      this.playCursor = now + 0.02;
    } else if (this.outCtx) {
      this.playCursor = this.outCtx.currentTime;
    }
    this.cb.onSpeaking?.(false);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.pending = [];
      this.micGate = createMicGateState();
    }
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
    try {
      this.directSession?.close();
    } catch {
      /* ignore */
    }
    this.directSession = null;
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
