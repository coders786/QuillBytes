"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import {
  fetchSpeechUrl,
  getGeminiKey,
  getHeaders,
  getVoiceModel,
  queuedFetch,
  transcribeAudio,
  voiceModelIsLive,
} from "@/lib/api";
import { createVoiceDsp, type VoiceDspChain } from "@/lib/voice/dsp";
import {
  getVoiceState,
  micLevel,
  setVoiceState,
  subscribe as subscribeStore,
  voiceAmplitude,
  type VoiceIntake,
  type VoicePhase,
} from "@/lib/voice/store";
import { tryStartLiveSession, stopLiveSession } from "@/lib/voice/live";

/**
 * engine — THE HANDS-FREE VOICE AGENT (overhaul mandates #2 + #4):
 *
 * "Autonomous bidirectional AI — Golu must act as an autonomous human
 *  listener, capable of fluid conversation, active listening, and handling
 *  mid-sentence interruptions (barge-in) naturally."
 * "Completely remove traditional recording UX constraints. 100% hands-free
 *  and continuous using automatic VAD — the user speaks naturally at any
 *  time."
 *
 * So there is NO push-to-talk, NO Done button, NO stop switch, NO state
 * the teacher must manage. The agent runs a continuous loop:
 *
 *   mic → [VAD: adaptive noise floor + hysteresis] → utterance captured
 *        → Gemini ASR → /voice/converse (Golu's reply + SILENT intake
 *        extraction) → sentence queue → Gemini TTS → DSP character chain
 *        → speakers → (ears stay open — a sustained voice BARGES IN,
 *        killing the queue mid-word and returning to listening)
 *
 * Brains: the Gemini Flash LIVE API (full duplex, server-side VAD +
 * interruption) when a key is configured, otherwise the same relay loop
 * over the deployed Gemini plumbing — identical UX, identical hands-free
 * contract, identical DSP voice.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api";

/** VAD tuning (frames are rAF ticks ≈ 16.7ms). #54: retuned for REAL phone
 *  mics — Pakistani classrooms are NOT quiet rooms; a teacher speaking
 *  across a desk must still open the ears. */
const START_FRAMES = 4; // ~65ms of sustained energy opens the ears
const END_SILENCE_FRAMES = 46; // ~770ms of quiet closes them
const MIN_SPEECH_FRAMES = 18; // ~300ms minimum to bother the engine
// THE 15s UTTERANCE CEILING (user mandate: the voice must never look
// stuck): a noisy room (or a continuous TV) used to hold the "hearing"
// phase for up to 45s before the force-process fired — a teacher staring
// at "…" with nothing happening. 15s is one long natural thought.
const MAX_SPEECH_MS = 15_000;
const BARGE_FRAMES = 20; // ~330ms sustained voice while Golu talks
const LISTEN_GUARD_MS = 380; // echo-settle guard after Golu finishes
const PRE_ROLL_MS = 260; // audio kept before the detected onset
const START_ABS = 0.012; // absolute floor (phone mics sit low; AGC or not)
const BARGE_ABS = 0.028; // barge-in needs MORE energy than a start
// THE DEAD-MIC DETECTOR (#54): a REAL microphone in a real room NEVER
// returns digital silence — even taped over, it carries noise. A track
// that delivers EXACT zero (or near-zero flat) for seconds is not a quiet
// room, it is a mic that another app is holding, a BT headset that went
// away, or a driver that granted the permission and then gave nothing —
// the #1 real-world "Golu is not listening while MIC LIVE shows" shape.
const ZERO_DEAD_MS = 5_000; // flat-silent for 5s while listening = dead mic
const ZERO_LIFE_FLOOR = 0.0035; // anything above this counts as life
// THE SILENCE WATCHDOG (user mandate: "just listen the word or not" — the
// teacher must never wonder whether the ears are alive): while merely
// listening, if NOTHING crosses the start gate for this long, say so.
const LISTEN_WATCHDOG_MS = 9_000;
// THE START CEILING (#60): "starting" is a promise — "Golu jaag raha hai"
// must become MIC LIVE or an honest reason. A permission popup that never
// pops (in-app WebViews suppress it; the tap hangs forever with zero
// feedback — the exact "no reply no sending no output" shape) now bails
// with the truth instead of posing as awake.
const START_CEILING_MS = 12_000;
// THE SUSPENDED-CTX RESCUE WINDOW (#60): iOS Safari births the AudioContext
// "suspended" whenever it was created outside a user gesture — the graph
// never runs, MIC LIVE would lie. The engine asks for ONE more tap (a real
// gesture resumes it) and gives up honestly after this window.
const CTX_RESUME_MS = 15_000;
// THE DEAF-LIVE WITNESS (#60): a Live socket that OPENS but never flows (a
// sick/retired model, a bad key) used to sit as "MIC LIVE" forever — the
// local watchdogs were skipped for the live brain. A quiet teacher produces
// no live messages either, so silence alone can NOT mean death; the real
// discriminator is CLEAR local speech answered with NOTHING by the server.
const LIVE_WITNESS_FRAMES = 90; // ~1.5s of answered-with-nothing speech
// #61 THE MIC HEAL WINDOW: a dead-track verdict earns ONE automatic
// re-acquire (a device-selection race, a BT reconnect, another app letting
// go — a fresh getUserMedia often just fixes it); the red pill behind it
// lets the teacher demand as many re-checks as they like.
const HEAL_LIFE_MS = 3_200; // how long a healed stream gets to prove life
const SUSP_ASK_MS = 4_000; // the mid-session suspension ask cadence

export interface VoicePanelQuestion {
  label: string;
  options: string[];
}

export interface VoiceAgentHooks {
  lang: () => "sindhi" | "urdu" | "english";
  /** The document engine's pending panel questions (latest message). */
  getPanel: () => VoicePanelQuestion[];
  getSessionTitle: () => string;
  getPaperLanguage: () => string;
  /** The silent extractor says READY — dispatch through the normal chat
   *  pipeline (the document engine does the rest; zero UI cards). */
  onReadySubmit: (text: string) => void;
}

type Turn = { role: "teacher" | "golu"; text: string };

function rmsOf(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}

/** Linear resample to 16 kHz mono — the ASR contract. */
function resample16k(input: Float32Array, srcRate: number): Float32Array {
  if (Math.abs(srcRate - 16000) < 1) return input;
  const ratio = srcRate / 16000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = input[i0] ?? 0;
    const b = input[Math.min(input.length - 1, i0 + 1)] ?? 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function encodeWavDataUrl(samples: Float32Array, rate: number): string {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  // Chunked base64 (btoa chokes on large single shots on some engines).
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + CH) as unknown as number[]
    );
  }
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/** Urdu-aware sentence splitter — ۔ ؟ ! . all end a spoken line. */
function splitSentences(text: string): string[] {
  const parts = text
    .replace(/\s+/g, " ")
    .split(/(?<=[۔؟!?.])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lines: string[] = [];
  for (const p of parts) {
    if (p.length <= 390) {
      lines.push(p);
      continue;
    }
    // Very long clause — split on commas so TTS never truncates mid-thought.
    let cur = "";
    for (const piece of p.split(/(?<=[،,;؛])\s+/)) {
      if ((cur + " " + piece).trim().length > 380) {
        if (cur) lines.push(cur.trim());
        cur = piece;
      } else {
        cur = `${cur} ${piece}`.trim();
      }
    }
    if (cur.trim()) lines.push(cur.trim());
  }
  return lines.slice(0, 6);
}

function whisperError(msg: string, sticky = false) {
  setVoiceState({ error: msg });
  if (sticky) return; // a STATE (denial, dead mic, hung popup) — not a hiccup; the next tap clears it
  window.setTimeout(() => {
    if (getVoiceState().error === msg) setVoiceState({ error: null });
  }, 3800);
}

class VoiceAgent {
  private hooks: VoiceAgentHooks | null = null;
  private ctx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private captureNode: AudioWorkletNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micData: Float32Array | null = null;
  private dsp: VoiceDspChain | null = null;
  private dspData: Float32Array | null = null;
  private rafId = 0;
  private starting = false;
  // #51: the start-attempt sequence token — a cancel during "starting"
  // (permission dialog, graph spin-up) bumps it and the in-flight start()
  // bails at its next checkpoint instead of arming a session nobody asked
  // for.
  private startSeq = 0;

  // VAD machine
  private floor = 0.006;
  private above = 0;
  private below = 0;
  private barge = 0;
  private speechFrames = 0;
  private speechStartAt = 0;
  private capturing = false;
  private listenGuardUntil = 0;
  private watchdogAt = 0;
  private zeroSince = 0; // the dead-mic detector's clock
  private deadMicSaid = false;
  // #61: the mid-session suspension + heal machine
  private lastLifeAt = 0; // the last tick the analyser saw ANY life
  private suspAskAt = 0; // the suspension ask's cadence clock
  private healing = false; // a mic re-check is in flight
  private healSeq = 0; // cancels a heal whose session died mid-check
  private deadMicAutoHealed = false; // ONE auto heal per death; the pill is manual

  // capture ring
  private chunks: Float32Array[] = [];
  private chunkSamples = 0;
  private startSample = 0;

  // playback
  private playToken = 0;
  private currentSource: AudioBufferSourceNode | null = null;
  private aborts = new Set<AbortController>();

  // conversation
  private history: Turn[] = [];
  private intakes: VoiceIntake[] = [];
  private busy = false;
  private liveActive = false;
  private liveBlocked = false;
  private livePush: ((chunk: Float32Array) => void) | null = null;
  // #60: the live brain's heartbeat clock — bumped on EVERY server message
  // (setupComplete, transcriptions, model turns); zero movement means a
  // deaf socket, not a quiet teacher (a quiet teacher still gets
  // setupComplete the moment the socket opens).
  private lastLiveAt = 0;
  // #60: the local VAD witnessing speech into a live session that never
  // transcribes it (frames of sustained energy above the start gate).
  private liveWitness = 0;
  /** The teacher's relay-brain pick (#57) — rides /voice/converse as
   *  `model`; undefined means the deployed default (Auto / a live pick). */
  private relayModel: string | undefined = undefined;

  bindHooks(hooks: VoiceAgentHooks) {
    this.hooks = hooks;
  }

  get phase(): VoicePhase {
    return getVoiceState().phase;
  }

  private setPhase(p: VoicePhase) {
    const cur = getVoiceState().phase;
    if (cur === p) return;
    if (p === "listening") {
      // THE WATCHDOG RE-ARMS (#51): it armed ONCE at start(), so every real
      // turn that ended more than 9s after the session opened fired a false
      // red "Mic zinda hai par awaaz nahi" right after Golu finished — and
      // while the error showed, the whole MIC LIVE proof hid itself.
      this.watchdogAt = performance.now() + LISTEN_WATCHDOG_MS;
    }
    setVoiceState({ phase: p });
  }

  async toggle(): Promise<void> {
    if (this.phase === "off" && !this.starting) {
      await this.start();
    } else if (this.phase === "starting" || this.starting) {
      // #60: a tap while the engine waits for a RESCUE GESTURE (the
      // suspended-graph ask) is the rescue itself — resume, don't cancel.
      // Only a "starting" with a healthy graph is a deliberate cancel.
      if (this.ctx && this.ctx.state !== "running") {
        void this.ctx.resume().catch(() => undefined);
        return; // the suspended-ctx gate in start() finishes the arming
      }
      // #51: a pending start is CANCELLABLE — the composer's "band karne
      // ke liye tap karein" used to be a lie while the mic-permission
      // popup hung: every tap was ignored by the engine.
      this.startSeq += 1;
      this.stop();
    } else {
      this.stop();
    }
  }

  async start(): Promise<void> {
    if (this.starting || this.phase !== "off") return;
    this.starting = true;
    setVoiceState({ error: null }); // a sticky state-error dies with the next attempt
    this.setPhase("starting");
    const seq = ++this.startSeq;
    const stale = () => seq !== this.startSeq || getVoiceState().phase === "off";
    // THE START CEILING (#60): "starting" for too long is a hung permission
    // popup (in-app browsers suppress it entirely) — cancel honestly
    // instead of leaving the teacher staring at "Golu jaag raha hai…".
    const ceiling = window.setTimeout(() => {
      if (seq !== this.startSeq) return; // superseded
      if (getVoiceState().phase !== "starting") return; // already armed or off
      this.startSeq += 1; // the in-flight start bails at its next checkpoint
      this.stop();
      whisperError(
        "Mic ka popup nahi khula — shayad ye browser mic allow nahi karta. Chrome ya Safari mein kholein.",
        true
      );
    }, START_CEILING_MS);
    try {
      await this.ensureAudio();
      if (stale()) return; // #51: cancelled mid-start — a clean bail
      // The popup answered (or was instant) — the ceiling's job is done;
      // the suspended-ctx gate below keeps its own honest clock.
      window.clearTimeout(ceiling);
      // THE SUSPENDED-CTX GATE (#60): iOS Safari births the graph "suspended"
      // when the ctx was created outside a user gesture (a slow permission
      // popup eats the 5s activation window). A suspended graph = MIC LIVE
      // lying over dead ears. One honest ask for a tap — a REAL gesture
      // resumes it — then the session arms.
      if (this.ctx && this.ctx.state !== "running") {
        whisperError("Awaaz engine so raha hai — screen par kahin tap karein", true);
        const resumed = await new Promise<boolean>((resolve) => {
          const ctx = this.ctx;
          if (!ctx) return resolve(false);
          let done = false;
          const finish = (ok: boolean) => {
            if (done) return;
            done = true;
            window.clearTimeout(giveUp);
            document.removeEventListener("pointerdown", onDown, true);
            resolve(ok);
          };
          const onDown = () => {
            void ctx
              .resume()
              .then(() => finish(ctx.state === "running"))
              .catch(() => finish(false));
          };
          const giveUp = window.setTimeout(() => finish(ctx.state === "running"), CTX_RESUME_MS);
          document.addEventListener("pointerdown", onDown, true);
          // The graph may wake on its own (visibility rescue, autoplay
          // policy release) — watch it too.
          const poll = window.setInterval(() => {
            if (ctx.state === "running") finish(true);
          }, 400);
          window.setTimeout(() => window.clearInterval(poll), CTX_RESUME_MS + 100);
        });
        if (stale()) return;
        if (!resumed) {
          throw new Error("Awaaz engine nahi jaagi — dobara tap karein");
        }
        setVoiceState({ error: null }); // the ask was answered — the promise held
      }
      this.history = [];
      this.intakes = [];
      setVoiceState({ intakes: [], heard: "", reply: "" });

      // BRAIN SELECTION (#57 — the teacher's "Golu voice" pick, read at
      // session START; the picker says "agli voice session se lago"):
      //   LIVE pick  — the real Gemini Live WebSocket; the teacher's own
      //                BYOK key first, the built-in key as fallback. No
      //                key at all says so honestly ONCE and rides the
      //                relay — the session never hangs on a missing key.
      //   AUTO pick  — today's law unchanged: the built-in key (if this
      //                deployment carries one) opens the default Live
      //                model, otherwise the relay loop.
      //   RELAY pick — straight to the relay loop; the pick rides
      //                /voice/converse as `model` (the backend
      //                allow-lists it; unknown names fall back there).
      // A live brain that dies mid-session still falls back to the relay
      // transparently (onFail below) — the hands-free contract never
      // breaks on a retired model name.
      const pick = getVoiceModel();
      const livePick = voiceModelIsLive(pick);
      this.relayModel = !livePick && pick !== "auto" ? pick : undefined;
      const envKey = process.env.NEXT_PUBLIC_GEMINI_API_KEY || "";
      const byokKey = getGeminiKey();
      const liveCallbacks = {
        lang: this.hooks?.lang() || "english",
        system: this.liveSystemPrompt(),
        chain: this.dsp!,
        ctx: this.ctx!,
        // #60: every server message is a heartbeat — a deaf socket (open,
        // never flows) is caught by the LIVE HEARTBEAT in the VAD loop.
        onActivity: () => {
          this.lastLiveAt = performance.now();
        },
        onUserText: (t: string) => {
          this.setPhase("hearing");
          setVoiceState({ heard: t });
        },
        onUserTurnEnd: () => void this.onLiveTurnEnd(),
        onGoluText: (t: string) => setVoiceState({ reply: t }),
        onTalkingChange: (talking: boolean) => {
          if (talking) this.setPhase("talking");
          else {
            this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
            this.setPhase("listening");
          }
        },
        onFail: () => {
          // The live socket died mid-session — fall back WITHOUT tearing the
          // session down (#60: the old stop()+start() rebuild re-created the
          // AudioContext outside any gesture — on iOS the rebuilt graph was
          // born suspended and the "fallback" itself went deaf). The mic,
          // the graph and the hands-free contract all stay alive.
          this.liveFallback("Live dimagh chala gaya — relay par wapas");
        },
      };
      if (livePick) {
        const key = byokKey || envKey;
        if (!key) {
          whisperError(
            "Live dimagh ko Gemini key chahiye — AI Key section mein lagayein, filhaal relay par bol raha hoon"
          );
        } else if (!this.liveBlocked) {
          try {
            this.livePush = await tryStartLiveSession({
              model: pick,
              apiKey: key,
              ...liveCallbacks,
            });
            this.liveActive = true;
            this.lastLiveAt = performance.now(); // #60: the heartbeat clock starts at connect
            setVoiceState({ brain: "gemini-live" });
          } catch {
            this.liveActive = false;
            setVoiceState({ brain: "relay" });
            // #61: the fallback used to be invisible — the picker said Live
            // 3.1 while the session quietly rode the relay. One honest line.
            whisperError("Live dimagh nahi khula — filhaal relay par bol raha hoon");
          }
          if (stale()) return; // #51: cancelled while the live brain spun up
        }
      } else if (envKey && !this.liveBlocked) {
        try {
          this.livePush = await tryStartLiveSession({
            apiKey: envKey,
            ...liveCallbacks,
          });
          this.liveActive = true;
          this.lastLiveAt = performance.now(); // #60: the heartbeat clock starts at connect
          setVoiceState({ brain: "gemini-live" });
        } catch {
          this.liveActive = false;
          setVoiceState({ brain: "relay" });
          whisperError("Live dimagh nahi khula — filhaal relay par bol raha hoon");
        }
        if (stale()) return; // #51: cancelled while the live brain spun up
      }

      window.clearTimeout(ceiling); // armed (or relay fallback armed) — the promise held
      this.setPhase("listening");
      // THE CONNECTED PROOF — the mic graph is up, the engine is armed.
      setVoiceState({ micLive: true, micDead: false, healing: false });
      this.watchdogAt = performance.now() + LISTEN_WATCHDOG_MS;
      this.zeroSince = 0;
      this.deadMicSaid = false;
      this.lastLifeAt = performance.now();
      this.suspAskAt = 0;
      this.deadMicAutoHealed = false;
      this.startVadLoop();
    } catch (e) {
      window.clearTimeout(ceiling);
      if (seq !== this.startSeq) return; // a deliberate cancel is not an error
      this.setPhase("off");
      // #60: a denial (and a dead engine) is a STATE, not a 3.8s hiccup —
      // the line stays until the teacher's next tap, so looking away never
      // erases the only explanation.
      whisperError(
        e instanceof Error && /permission|denied|NotAllowed/i.test(e.message)
          ? "Microphone permission chahiye — browser settings > Site permissions mein allow karein"
          : /nahi jaagi/i.test(e instanceof Error ? e.message : "")
          ? "Awaaz engine nahi jaagi — dobara tap karein"
          : "Mic nahi khula — ek baar phir try karein",
        true
      );
      this.teardownAudio();
    } finally {
      this.starting = false;
    }
  }

  stop() {
    this.stopPlayback(false);
    this.teardownAudio();
    stopLiveSession();
    this.livePush = null;
    this.liveActive = false;
    this.liveBlocked = false;
    this.lastLiveAt = 0;
    this.liveWitness = 0;
    this.capturing = false;
    this.history = [];
    this.intakes = [];
    this.relayModel = undefined;
    this.healing = false;
    this.deadMicAutoHealed = false;
    voiceAmplitude.current = 0;
    micLevel.current = 0;
    setVoiceState({
      phase: "off",
      heard: "",
      reply: "",
      intakes: [],
      brain: "relay",
      error: null,
      micLive: false,
      micDead: false,
      healing: false,
    });
  }

  /** #60: THE IN-PLACE LIVE→RELAY FALLBACK — the mic, the graph and the
   *  session all stay alive; only the dead live brain is unplugged and the
   *  relay loop takes over mid-session. (The old fallback tore everything
   *  down and rebuilt — re-asking the mic and re-creating the AudioContext
   *  OUTSIDE any user gesture, which on iOS was born suspended: the
   *  "fallback" itself was the deaf ear.) */
  private liveFallback(why: string) {
    if (this.phase === "off" || !this.liveActive || this.liveBlocked) return;
    this.liveBlocked = true; // no more live attempts this session
    this.stopPlayback(false);
    stopLiveSession();
    this.livePush = null;
    this.liveActive = false;
    this.lastLiveAt = 0;
    this.liveWitness = 0;
    setVoiceState({ brain: "relay" });
    whisperError(why);
    // Re-arm the relay loop on the STILL-RUNNING graph — no re-ask, no gap.
    this.capturing = false;
    this.busy = false;
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    this.setPhase("listening");
    this.watchdogAt = performance.now() + LISTEN_WATCHDOG_MS;
    this.zeroSince = 0;
    this.deadMicSaid = false;
  }

  // ------------------------------------------------------------------
  // #61 THE DEAD-MIC STATE — a verdict, a self-heal and a retry pill
  // ------------------------------------------------------------------

  /** The track is delivering digital silence while the session poses as
   *  live — the exact "no reply, no sending, no output" report. This is a
   *  STATE (sticky red line, red badge, red mic mark, honest placeholder,
   *  retry pill), not a 3.8s hiccup; and it earns ONE automatic re-acquire
   *  before the teacher even finishes reading the line. */
  private declareMicDead(msg?: string): void {
    setVoiceState({ micDead: true });
    whisperError(
      msg ||
        "Mic bilkul khamosh hai — kisi aur app ya tab ne mic pakra hai (Zoom, WhatsApp, call), mic mute hai, ya headset ka mic gayab hai. Theek kar ke neeche 'Mic dobara check karein' dabayein — ya filhaal type karein.",
      true
    );
    if (!this.deadMicAutoHealed) {
      this.deadMicAutoHealed = true;
      void this.healMic();
    }
  }

  /** The teacher's tap on the red pill — as many re-checks as they like. */
  async retryMic(): Promise<void> {
    if (this.phase === "off" || this.healing) return;
    this.deadMicAutoHealed = true; // manual retries own the duty from here
    await this.healMic();
  }

  /** Re-acquire the mic IN PLACE (#61) — the ctx, the worklet, the analyser,
   *  the DSP chain and (if live) the socket all survive; only the silent
   *  stream is swapped for a fresh getUserMedia. A permission already
   *  granted needs no gesture, so this runs safely straight from the VAD
   *  verdict — the exact recovery for a device-selection race, a BT
   *  reconnect, or another app that just let the mic go. */
  private async healMic(): Promise<void> {
    const ctx = this.ctx;
    const analyser = this.micAnalyser;
    const capture = this.captureNode;
    if (!ctx || !analyser || !capture) return;
    if (this.phase === "off" || this.healing) return;
    const seq = ++this.healSeq;
    this.healing = true;
    setVoiceState({ healing: true });
    try {
      // Drop the silent stream; every downstream node survives.
      try {
        this.micSource?.disconnect();
      } catch {
        /* already dead */
      }
      this.micSource = null;
      this.micStream?.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      if (ctx.state !== "running") {
        await ctx.resume().catch(() => undefined);
      }
      const fresh = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true, // Golu hears the room, not himself
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (seq !== this.healSeq || getVoiceState().phase === "off" || this.ctx !== ctx) {
        fresh.getTracks().forEach((t) => t.stop());
        return;
      }
      this.micStream = fresh;
      this.micSource = ctx.createMediaStreamSource(fresh);
      this.micSource.connect(analyser); // the VAD keeps its ears
      this.micSource.connect(capture); // live/relay keep their feed
      this.wireTrackGuards(fresh);
      // Judge the fresh stream by the same law — settle, then listen for
      // life; a re-armed detector re-declares death if it stays silent.
      this.zeroSince = 0;
      this.deadMicSaid = false;
      const alive = await this.waitForMicLife(HEAL_LIFE_MS);
      if (seq !== this.healSeq || getVoiceState().phase === "off") return;
      if (alive && getVoiceState().micDead) {
        this.deadMicAutoHealed = false;
        setVoiceState({ micDead: false, error: null });
        whisperError("Mic wapas aa gaya — bol dein");
      }
      // Still silent: the sticky line, the red badge and the pill stay —
      // the verdict stands until the teacher fixes the device and taps.
    } catch {
      /* the re-acquire itself refused — the sticky state says the rest */
    } finally {
      if (seq === this.healSeq) {
        this.healing = false;
        setVoiceState({ healing: false });
      }
    }
  }

  /** True if the analyser saw life within the window (settle + judge). */
  private async waitForMicLife(ms: number): Promise<boolean> {
    await new Promise((r) => window.setTimeout(r, 600)); // stream settle
    const deadline = performance.now() + ms;
    while (performance.now() < deadline) {
      if (performance.now() - this.lastLifeAt < 700) return true;
      await new Promise((r) => window.setTimeout(r, 200));
    }
    return performance.now() - this.lastLifeAt < 700;
  }

  /** #54/#61: the track lie detectors — the OS can mute or kill the track
   *  under a granted permission at any moment (another app took the mic, a
   *  BT headset vanished). MUTE joins the dead-mic STATE (sticky red + the
   *  one automatic re-check); ENDED ends the session honestly (sticky). */
  private wireTrackGuards(stream: MediaStream) {
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("mute", () => {
        if (getVoiceState().phase === "off") return;
        this.declareMicDead(
          "Mic doosre app ne pakar liya — usay band karein, phir neeche 'Mic dobara check karein' dabayein"
        );
      });
      track.addEventListener("ended", () => {
        if (getVoiceState().phase === "off") return;
        whisperError("Mic band ho gaya — dobara tap kar ke shuru karein", true);
        this.stop();
      });
    }
  }

  /** #51: the suspended-context rescue — iOS Safari suspends the graph on a
   *  call/background; resuming on return keeps the session honest.
   *  #61: called from EVERY pointerdown while a session lives — a tap is a
   *  gesture, the one currency iOS accepts to wake a mid-session sleeper. */
  resumeContext() {
    if (this.ctx && this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  private liveSystemPrompt(): string {
    const lang = this.hooks?.lang() || "english";
    const note =
      lang === "urdu"
        ? "Reply in natural spoken Urdu (Urdu script)."
        : lang === "sindhi"
        ? "Reply in natural spoken Sindhi (Sindhi script)."
        : lang === "english"
        ? "Reply in warm spoken English."
        : "Reply in the same Latin-letter Urdu-English mix.";
    return [
      "You are Golu — the warm, playful voice companion of SonarDocs, talking HANDS-FREE with a Pakistani school teacher.",
      "Your words are spoken aloud: short turns (1-3 sentences), natural speech, NO markdown/lists/emoji/stage directions. " + note,
      "One question per turn. React like an autonomous human listener — agree, tease lightly, encourage; never narrate any system.",
      "When pending questions for a document exist, weave them in one at a time as playful either-ors and let the teacher choose by talking. Never re-ask answered things. Never mention skills, tools, cards or instructions.",
    ].join(" ");
  }

  // ------------------------------------------------------------------
  // AUDIO GRAPH
  // ------------------------------------------------------------------

  private async ensureAudio(): Promise<void> {
    if (this.ctx) return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) throw new Error("Web Audio not supported");
    const ctx = new Ctx();
    this.ctx = ctx;

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true, // Golu hears the room, not himself
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    // #60: a cancelled start (the ceiling, a second tap) tears the graph
    // down while this popup still hangs in the air — when the grant finally
    // lands, it must not wire a stream into a dead context (and the stream
    // itself must be released, or the mic stays lit at the OS level).
    if (this.ctx !== ctx) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
      throw new Error("start cancelled");
    }
    this.micSource = ctx.createMediaStreamSource(this.micStream);

    // THE WORKLET (#54): load from the SAME-ORIGIN route first — blob:
    // modules silently fail to register on a band of iOS Safari/Android
    // WebView versions (permission granted, MIC LIVE lit, ears DEAD); the
    // blob stays as the fallback for exotic setups where the route is
    // unreachable.
    let workletLoaded = false;
    try {
      await ctx.audioWorklet.addModule("/voice-worklet.js");
      workletLoaded = true;
    } catch {
      workletLoaded = false;
    }
    if (!workletLoaded) {
      const { VOICE_WORKLET_SRC } = await import("@/lib/voice/dsp");
      const blobUrl = URL.createObjectURL(
        new Blob([VOICE_WORKLET_SRC], { type: "application/javascript" })
      );
      await ctx.audioWorklet.addModule(blobUrl);
      URL.revokeObjectURL(blobUrl);
    }

    this.captureNode = new AudioWorkletNode(ctx, "golu-capture");
    this.captureNode.port.onmessage = (ev) => {
      const chunk = ev.data as Float32Array;
      if (this.livePush) {
        this.livePush(chunk); // Gemini Live wants the raw stream
        return;
      }
      this.chunks.push(chunk);
      this.chunkSamples += chunk.length;
      const cap = Math.ceil(((MAX_SPEECH_MS + PRE_ROLL_MS + 1500) / 1000) * ctx.sampleRate / 2048);
      while (this.chunks.length > cap) {
        this.chunks.shift();
      }
    };

    this.micAnalyser = ctx.createAnalyser();
    this.micAnalyser.fftSize = 512;
    this.micData = new Float32Array(this.micAnalyser.fftSize);
    this.micSource.connect(this.micAnalyser);
    this.micSource.connect(this.captureNode);

    // THE TRACK LIE DETECTORS (#54, rebuilt #61): the OS can mute or kill
    // the track under a granted permission at any moment (another app took
    // the mic, a BT headset vanished). MUTE joins the dead-mic STATE now
    // (sticky red + the one automatic re-check) — a whisper that vanished
    // in 3.8s posed as live. ENDED ends the session honestly (sticky).
    this.wireTrackGuards(this.micStream);

    this.dsp = await createVoiceDsp(ctx);
    this.dspData = new Float32Array(this.dsp.analyser.fftSize);

    await ctx.resume().catch(() => undefined);
  }

  private teardownAudio() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.dsp?.dispose();
    this.dsp = null;
    try {
      this.captureNode?.disconnect();
      this.micSource?.disconnect();
    } catch {
      /* already dead */
    }
    this.captureNode = null;
    this.micSource = null;
    this.micAnalyser = null;
    this.micData = null;
    this.dspData = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.chunks = [];
    this.chunkSamples = 0;
    this.above = 0;
    this.below = 0;
    this.barge = 0;
    this.speechFrames = 0;
    this.capturing = false;
    this.busy = false;
    this.zeroSince = 0;
    this.deadMicSaid = false;
    this.healing = false;
    this.deadMicAutoHealed = false;
    this.lastLifeAt = 0;
    this.suspAskAt = 0;
  }

  // ------------------------------------------------------------------
  // THE VAD LOOP — the ears that never close
  // ------------------------------------------------------------------

  private startVadLoop() {
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      const ctx = this.ctx;
      if (!ctx) return;

      // Lipsync amplitude from Golu's own output chain.
      if (this.dsp && this.dspData) {
        this.dsp.analyser.getFloatTimeDomainData(
          this.dspData as Float32Array<ArrayBuffer>
        );
        const amp = this.phase === "talking" ? Math.min(1, rmsOf(this.dspData) * 7) : 0;
        voiceAmplitude.current += (amp - voiceAmplitude.current) * 0.4;
      }

      if (!this.micAnalyser || !this.micData) return;
      this.micAnalyser.getFloatTimeDomainData(
        this.micData as Float32Array<ArrayBuffer>
      );
      const rms = rmsOf(this.micData);
      const now = performance.now();

      // THE EARS' VU METER — the mic level rides the shared ref (the
      // listening bars read it in their own rAF; zero React renders).
      micLevel.current += (Math.min(1, rms * 6) - micLevel.current) * 0.35;

      // #61: ANY life above the dead floor is life — the heal verdict and
      // the self-recovery below both read this clock.
      if (rms >= ZERO_LIFE_FLOOR) this.lastLifeAt = now;

      // #61 THE MID-SESSION SUSPENSION GATE: a context that suspends AFTER
      // the start gate (an iOS interruption, an Android audio-focus loss,
      // a Windows device swap) reads as digital silence — the dead-mic
      // clock would blame the MIC for a sleeping ENGINE. Wake attempts +
      // the honest ask instead; the zero clock rests while suspended.
      if (ctx.state !== "running") {
        this.zeroSince = 0;
        if (now >= this.suspAskAt) {
          this.suspAskAt = now + SUSP_ASK_MS;
          void ctx.resume().catch(() => undefined);
          if (!getVoiceState().micDead) {
            whisperError("Awaaz engine so gaya hai — screen par kahin tap karein");
          }
        }
        return;
      }

      // #61 SELF-RECOVERY: the mic was declared dead and then life came
      // back on its own (the other app let go, the headset reconnected) —
      // the red state lifts itself the moment the ears hear ANYTHING.
      if (getVoiceState().micDead && rms >= ZERO_LIFE_FLOOR) {
        this.deadMicSaid = false;
        this.zeroSince = 0;
        this.deadMicAutoHealed = false;
        setVoiceState({ micDead: false, error: null });
        whisperError("Mic wapas aa gaya — bol dein");
      }

      // Adaptive noise floor — #54: it learns ONLY while merely listening
      // (it used to chase the teacher's own speech level during "hearing",
      // raising the start gate above their next utterance — Golu listened
      // once and then went deaf in a noisy room). The fall stays instant
      // (a quiet beat between sentences drops the gate right back); the
      // rise is slower so a passing door does not deafen the ears.
      if (this.phase === "listening") {
        if (rms < this.floor) this.floor = rms;
        else this.floor += (rms - this.floor) * 0.0025;
        this.floor = Math.min(0.05, Math.max(0.002, this.floor));
      }

      // BARGE-IN — while Golu speaks, sustained human energy kills him
      // mid-word (the AEC keeps his own leakage under the threshold).
      // #51: the LIVE brain owns interruption server-side (it stops its own
      // audio on "interrupted") — the local barge machine used to race it:
      // the phase line flipped to "listening" while Golu's voice KEPT
      // playing, and the discarded extraction ate the notes dictated
      // during the barge.
      if (this.phase === "talking") {
        if (this.liveActive) return;
        if (rms > Math.max(BARGE_ABS, this.floor * 3.2)) {
          this.barge += 1;
          if (this.barge >= BARGE_FRAMES) {
            this.barge = 0;
            this.bargeIn();
          }
        } else {
          this.barge = Math.max(0, this.barge - 1);
        }
        return;
      }

      // THE SILENCE WATCHDOG + THE DEAD-MIC DETECTOR run for BOTH brains
      // (#60: the live brain used to skip them via the early return below —
      // an open-but-deaf live socket sat as "MIC LIVE" forever while the
      // teacher spoke into nothing. The mic's health is brain-independent.)
      if (this.phase === "listening" && now < this.listenGuardUntil) {
        /* still settling after a turn — hold the watchdogs */
      } else if (!this.capturing && this.phase === "listening") {
        // Honest ears: nothing crossed the start gate for a while → say
        // the mic is live but no word is arriving. (#61: suppressed while
        // the dead-mic STATE owns the line — alternating red messages were
        // noise on top of a lie.)
        if (now >= this.watchdogAt && !getVoiceState().micDead) {
          this.watchdogAt = now + LISTEN_WATCHDOG_MS;
          whisperError("Mic zinda hai par awaaz nahi — thora qareeb aa kar bolein");
        }
        // DIGITAL silence is not a quiet room: flat zero for seconds means
        // the track is lying (another app holds the mic / the BT went
        // away / the driver granted and gave nothing). #61: the verdict is
        // a sticky STATE with one automatic self-heal — not a 3.8s hiccup
        // that vanishes and leaves MIC LIVE posing over dead ears.
        if (!this.deadMicSaid) {
          if (rms >= ZERO_LIFE_FLOOR) {
            this.zeroSince = 0;
          } else {
            if (!this.zeroSince) this.zeroSince = now;
            else if (now - this.zeroSince >= ZERO_DEAD_MS) {
              this.deadMicSaid = true;
              this.declareMicDead();
            }
          }
        }
      }

      // THE LIVE BRAIN owns turn detection (server-side VAD + interruption);
      // the relay segmentation machine below only runs when relay drives.
      if (this.liveActive) {
        // THE DEAF-LIVE WITNESS (#60): a quiet teacher produces no live
        // messages either — silence alone never condemns the socket. But
        // CLEAR local speech (sustained energy above the start gate) that
        // the live brain answers with NOTHING for ~1.5s means it is not
        // listening. A healthy session streams input transcription while
        // the teacher talks — `lastLiveAt` moves and the witness rests.
        if (this.phase === "listening" && now >= this.listenGuardUntil) {
          const startGate = Math.max(START_ABS, this.floor * 2.0);
          if (rms > startGate) {
            if (now - this.lastLiveAt < 1200) {
              this.liveWitness = 0; // the live brain IS answering this speech
            } else {
              this.liveWitness += 1;
              if (this.liveWitness >= LIVE_WITNESS_FRAMES) {
                this.liveFallback("Live dimagh sun nahi raha — relay par aa raha hoon");
                return;
              }
            }
          } else {
            this.liveWitness = Math.max(0, this.liveWitness - 2);
          }
        } else {
          this.liveWitness = 0;
        }
        return;
      }
      if (this.busy || this.phase === "thinking") return;

      if (this.phase !== "listening" && this.phase !== "hearing") return;
      if (now < this.listenGuardUntil) return;

      const startGate = Math.max(START_ABS, this.floor * 2.0);
      const endGate = Math.max(START_ABS * 0.75, this.floor * 1.5);

      if (!this.capturing) {
        if (rms > startGate) {
          this.above += 1;
          if (this.above >= START_FRAMES) {
            this.capturing = true;
            this.speechFrames = 0;
            this.speechStartAt = now;
            this.zeroSince = 0; // speech is life — the dead-mic clock rests
            this.startSample = Math.max(
              0,
              this.chunkSamples - Math.ceil((PRE_ROLL_MS / 1000) * ctx.sampleRate)
            );
            this.setPhase("hearing");
            // A fresh utterance clears the stale transcript — the words on
            // screen are always THIS attempt's words.
            if (getVoiceState().heard) setVoiceState({ heard: "" });
            this.below = 0;
          }
        } else {
          this.above = 0;
        }
      } else {
        this.speechFrames += 1;
        if (rms < endGate) {
          this.below += 1;
          if (this.below >= END_SILENCE_FRAMES) {
            this.endUtterance();
          }
        } else {
          this.below = 0;
        }
        if (now - this.speechStartAt > MAX_SPEECH_MS) {
          // #51 (the ceiling says what it did): the line above promises
          // "khatam hone par main samajh lunga" — a mid-word force-cut with
          // a silently dropped tail used to break that promise without a
          // word of explanation.
          whisperError("Lambi baat — pehla hissa bhej diya, baqi agle turn mein");
          this.endUtterance();
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Golu stops mid-word; the teacher's voice takes the floor. */
  private bargeIn() {
    this.stopPlayback(true);
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    this.capturing = false;
    this.setPhase("listening");
  }

  private stopPlayback(_barge: boolean) {
    this.playToken += 1;
    this.currentSource?.stop();
    this.currentSource = null;
    this.aborts.forEach((a) => a.abort());
    this.aborts.clear();
    voiceAmplitude.current = 0;
  }

  // ------------------------------------------------------------------
  // UTTERANCE → MEANING → VOICE
  // ------------------------------------------------------------------

  private endUtterance() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.capturing = false;
    this.below = 0;
    if (this.speechFrames < MIN_SPEECH_FRAMES) {
      this.setPhase("listening");
      return;
    }

    // Slice the ring buffer: pre-roll + speech + a little tail.
    const endSample = this.chunkSamples;
    const collected: Float32Array[] = [];
    let pos = Math.max(0, this.chunkSamples - this.chunks.length * 2048);
    for (const chunk of this.chunks) {
      const cStart = pos;
      const cEnd = pos + chunk.length;
      pos = cEnd;
      if (cEnd <= this.startSample || cStart >= endSample) continue;
      const from = Math.max(0, this.startSample - cStart);
      const to = Math.min(chunk.length, endSample - cStart);
      if (to > from) collected.push(chunk.subarray(from, to));
    }
    this.setPhase("thinking");
    void this.processUtterance(collected, ctx.sampleRate);
  }

  private async processUtterance(parts: Float32Array[], rate: number) {
    const token = ++this.playToken;
    try {
      const total = parts.reduce((n, p) => n + p.length, 0);
      if (total < rate * 0.22) {
        this.setPhase("listening");
        return;
      }
      const merged = new Float32Array(total);
      let off = 0;
      for (const p of parts) {
        merged.set(p, off);
        off += p.length;
      }
      const wav = encodeWavDataUrl(resample16k(merged, rate), 16000);

      // #51 (a hung transcribe can never pin "thinking"): the utterance's
      // round-trip carries its own ceiling — the only exit from "thinking"
      // used to be knowing to tap the mic mark again.
      const text = (
        await Promise.race([
          transcribeAudio(wav, this.hooks?.lang() || "english"),
          new Promise<never>((_, rej) =>
            window.setTimeout(
              () => rej(new Error("Voice sunne mein der lag gayi — dobara bolein")),
              45_000
            )
          ),
        ])
      ).trim();
      if (token !== this.playToken || getVoiceState().phase === "off") return;
      if (!text) {
        this.setPhase("listening");
        return;
      }
      setVoiceState({ heard: text });
      this.history.push({ role: "teacher", text });
      if (this.history.length > 12) this.history.shift();

      await this.converseTurn(text, token);
      if (token !== this.playToken || getVoiceState().phase === "off") return;
    } catch (e) {
      if (token !== this.playToken || getVoiceState().phase === "off") return;
      whisperError(
        e instanceof Error && e.message
          ? e.message
          : "Voice hiccup — thori der baad try karein"
      );
      this.setPhase("listening");
    }
  }

  /** One conversation turn: Golu's reply + the SILENT extraction. */
  private async converseTurn(utterance: string, token: number) {
    const hooks = this.hooks;
    const res = await queuedFetch(`${API_BASE}/compose/voice/converse`, {
      method: "POST",
      headers: getHeaders({ "Content-Type": "application/json" }),
      // #51: a hung converse used to pin "Aap ki baat likh raha hoon…"
      // forever (the only exit was tapping the mic mark again).
      signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        utterance,
        history: this.history.slice(0, -1), // the utterance rides separately
        language: hooks?.lang() || "english",
        session_title: hooks?.getSessionTitle() || null,
        paper_language: hooks?.getPaperLanguage() || null,
        panel: hooks?.getPanel().length ? hooks.getPanel() : null,
        intakes: this.intakes,
        // THE VOICE BRAIN PICK (#57): the teacher's relay pick (a live
        // pick that fell back to relay rides the deployed default —
        // undefined drops the key entirely).
        model: this.relayModel || undefined,
      }),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 503
          ? "Golu ka dimagh busy hai — thori dair baad"
          : `Golu couldn't answer (${res.status})`
      );
    }
    const data = (await res.json()) as {
      reply: string;
      intakes: VoiceIntake[];
      ready: boolean;
      make_request: string | null;
    };
    if (token !== this.playToken || getVoiceState().phase === "off") return;

    // SILENT STATE FILL — no cards, no prompts; the doc state just grows.
    let changed = false;
    for (const intake of data.intakes || []) {
      const label = (intake.label || "").trim();
      const value = (intake.value || "").trim();
      if (!label || !value) continue;
      const existing = this.intakes.findIndex(
        (i) => i.label.toLowerCase() === label.toLowerCase()
      );
      if (existing >= 0) {
        if (this.intakes[existing].value !== value) {
          this.intakes[existing] = { label, value };
          changed = true;
        }
      } else {
        this.intakes.push({ label, value });
        changed = true;
      }
    }
    if (changed) {
      setVoiceState({ intakes: [...this.intakes], notedSeq: getVoiceState().notedSeq + 1 });
    }

    if (data.ready && data.make_request && hooks) {
      // THE INVISIBLE SUBMISSION — the same "Label: value" lines the
      // question cards would have produced, sent through the normal
      // pipeline. The teacher never broke the conversation.
      const lines = this.intakes.map((i) => `${i.label}: ${i.value}`);
      const text = [data.make_request, ...lines].join("\n");
      this.intakes = [];
      setVoiceState({ intakes: [], readySeq: getVoiceState().readySeq + 1 });
      hooks.onReadySubmit(text);
    }

    this.history.push({ role: "golu", text: data.reply });
    if (this.history.length > 12) this.history.shift();
    setVoiceState({ reply: data.reply });
    await this.speakReply(data.reply, token);
  }

  /** The live brain's turn ended → extraction only (Golu already spoke). */
  private async onLiveTurnEnd() {
    const heard = getVoiceState().heard;
    if (!heard || this.busy) return;
    const token = ++this.playToken;
    this.busy = true;
    try {
      this.setPhase("thinking");
      const hooks = this.hooks;
      const res = await queuedFetch(`${API_BASE}/compose/voice/converse`, {
        method: "POST",
        headers: getHeaders({ "Content-Type": "application/json" }),
        signal: AbortSignal.timeout(45_000), // #51: extraction never pins the session
        body: JSON.stringify({
          utterance: heard,
          history: this.history,
          language: hooks?.lang() || "english",
          session_title: hooks?.getSessionTitle() || null,
          paper_language: hooks?.getPaperLanguage() || null,
          panel: hooks?.getPanel().length ? hooks.getPanel() : null,
          intakes: this.intakes,
          skip_reply: true,
        }),
      });
      if (res.ok && token === this.playToken) {
        const data = (await res.json()) as {
          intakes: VoiceIntake[];
          ready: boolean;
          make_request: string | null;
        };
        let changed = false;
        for (const intake of data.intakes || []) {
          const label = (intake.label || "").trim();
          const value = (intake.value || "").trim();
          if (!label || !value) continue;
          const existing = this.intakes.findIndex(
            (i) => i.label.toLowerCase() === label.toLowerCase()
          );
          if (existing >= 0) {
            if (this.intakes[existing].value !== value) {
              this.intakes[existing] = { label, value };
              changed = true;
            }
          } else {
            this.intakes.push({ label, value });
            changed = true;
          }
        }
        if (changed) {
          setVoiceState({ intakes: [...this.intakes], notedSeq: getVoiceState().notedSeq + 1 });
        }
        if (data.ready && data.make_request && hooks) {
          const lines = this.intakes.map((i) => `${i.label}: ${i.value}`);
          const text = [data.make_request, ...lines].join("\n");
          this.intakes = [];
          setVoiceState({ intakes: [], readySeq: getVoiceState().readySeq + 1 });
          hooks.onReadySubmit(text);
        }
      }
      this.history.push({ role: "teacher", text: heard });
      if (this.history.length > 12) this.history.shift();
    } catch {
      /* extraction is bookkeeping — the conversation never stops for it */
    } finally {
      this.busy = false;
      if (token === this.playToken && getVoiceState().phase !== "off") {
        this.listenGuardUntil = performance.now() + 200;
        // #51: only a quiet "thinking" returns to listening. The old snap
        // fired unconditionally — the extraction fetch resolves seconds
        // later, while the teacher is already SPEAKING again ("hearing",
        // live transcript on screen) or Golu is already talking — and the
        // phase line lied while the words on screen vanished.
        if (getVoiceState().phase === "thinking") this.setPhase("listening");
      }
    }
  }

  // ------------------------------------------------------------------
  // GOLO SPEAKS — sentence queue through the character-voice DSP
  // ------------------------------------------------------------------

  private async speakReply(text: string, token: number) {
    const ctx = this.ctx;
    const dsp = this.dsp;
    if (!ctx || !dsp) return;
    const sentences = splitSentences(text);
    if (!sentences.length) {
      this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
      this.setPhase("listening");
      return;
    }

    const decode = async (url: string): Promise<AudioBuffer | null> => {
      try {
        const blob = await (await fetch(url)).blob();
        return await ctx.decodeAudioData(await blob.arrayBuffer());
      } catch {
        return null;
      }
    };

    let idx = 0;
    let next: AudioBuffer | null = null;
    let spoken = 0;
    let failed = 0;
    const fetchNext = async (): Promise<AudioBuffer | null> => {
      if (idx >= sentences.length) return null;
      const ac = new AbortController();
      this.aborts.add(ac);
      try {
        // #51: a hung TTS fetch used to pin "Golu bol raha hai" forever
        // with dead silence (the ceiling below is the rescue).
        const url = await Promise.race([
          fetchSpeechUrl(sentences[idx], this.hooks?.lang() || "english"),
          new Promise<never>((_, rej) =>
            window.setTimeout(() => rej(new Error("tts timeout")), 20_000)
          ),
        ]);
        if (ac.signal.aborted) return null;
        idx += 1;
        return await decode(url);
      } catch {
        idx += 1;
        return null;
      } finally {
        this.aborts.delete(ac);
      }
    };

    next = await fetchNext();
    this.setPhase("talking");

    while (next && token === this.playToken && getVoiceState().phase !== "off") {
      const buffer = next;
      next = await fetchNext(); // prefetch the next line while this plays
      if (token !== this.playToken || getVoiceState().phase === "off") return;
      if (!buffer) {
        failed += 1;
        continue;
      }
      spoken += 1;

      await new Promise<void>((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(dsp.input);
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          window.clearTimeout(cap);
          resolve();
        };
        // #51 (the suspended-context rescue): a phone call or backgrounding
        // suspends the AudioContext — onended NEVER fires and the phase
        // line stuck on "Golu bol raha hai" forever. A duration-shaped
        // deadline is the honest exit.
        const cap = window.setTimeout(finish, Math.ceil(buffer.duration * 1000) + 6000);
        src.onended = () => {
          if (this.currentSource === src) this.currentSource = null;
          finish();
        };
        this.currentSource = src;
        src.start();
      });
    }

    if (token !== this.playToken || getVoiceState().phase === "off") return;
    // THE VOICE THAT NEVER CAME (#51): the TTS engine hiccuped on EVERY
    // sentence — the old flow flashed "talking" with zero audio and slid
    // back to listening, no error, no words. Say so honestly and let the
    // browser's own speechSynthesis carry the reply (the contract the
    // backend's speak route always promised).
    if (spoken === 0 && failed > 0) {
      whisperError("Golu ki awaaz nahi aayi — browser ki awaaz se bol raha hoon");
      await this.speakViaBrowser(text, token);
      return;
    }
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    this.setPhase("listening");
  }

  /** The browser's own voice — the graceful floor under a TTS outage. */
  private async speakViaBrowser(text: string, token: number): Promise<void> {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
    if (!synth) {
      this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
      this.setPhase("listening");
      return;
    }
    const lang = this.hooks?.lang() || "english";
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "urdu" ? "ur-PK" : lang === "sindhi" ? "sd-PK" : "en-US";
    u.rate = 1;
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(cap);
        resolve();
      };
      const cap = window.setTimeout(finish, 30_000); // the stuck-talking ceiling
      u.onend = finish;
      u.onerror = finish;
      try {
        synth.cancel();
        synth.speak(u);
      } catch {
        finish();
      }
    });
    if (token !== this.playToken || getVoiceState().phase === "off") return;
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    this.setPhase("listening");
  }
}

export const voiceAgent = new VoiceAgent();

// THE SUSPENDED-CONTEXT RECOVERY (#51): a phone call or backgrounding
// suspends the AudioContext (routine on iOS Safari) — Golu went deaf and
// mute while the badge still said MIC LIVE. On return, the context resumes
// and the session simply works instead of lying.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (getVoiceState().phase === "off") return;
    voiceAgent.resumeContext();
  });
  // #61: a tap anywhere is a gesture — the one currency iOS accepts to wake
  // an engine that suspends MID-session (the #60 gate only covers the
  // start). The engine itself checks state before touching resume().
  document.addEventListener(
    "pointerdown",
    () => {
      if (getVoiceState().phase === "off") return;
      voiceAgent.resumeContext();
    },
    true
  );
}

/** React binding — reads the store; hooks ride a ref into the agent. */
export function useVoiceAgent(hooks: VoiceAgentHooks) {
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  useEffect(() => {
    voiceAgent.bindHooks({
      lang: () => hooksRef.current.lang(),
      getPanel: () => hooksRef.current.getPanel(),
      getSessionTitle: () => hooksRef.current.getSessionTitle(),
      getPaperLanguage: () => hooksRef.current.getPaperLanguage(),
      onReadySubmit: (t) => hooksRef.current.onReadySubmit(t),
    });
  }, []);
  const state = useSyncExternalStore(
    subscribeStore,
    getVoiceState,
    getVoiceState
  );
  const toggle = useCallback(() => void voiceAgent.toggle(), []);
  const stop = useCallback(() => voiceAgent.stop(), []);
  return {
    ...state,
    active: state.phase !== "off",
    toggle,
    stop,
  };
}
