"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { runVoiceTool, startVoiceSession, voiceTurn } from "@/lib/api";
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
 * engine — THE HANDS-FREE VOICE AGENT, rebuilt on THE ONE WIRE (#62).
 *
 * "Autonomous bidirectional AI — Golu must act as an autonomous human
 *  listener, capable of fluid conversation, active listening, and handling
 *  mid-sentence interruptions (barge-in) naturally."
 * "Completely remove traditional recording UX constraints. 100% hands-free
 *  and continuous using automatic VAD — the user speaks naturally at any
 *  time."
 *
 * The old build ran TWO brains (a browser Live socket + a three-round-trip
 * relay) glued by fallbacks — production almost always fell to the relay,
 * whose every step could 503: the exact "no reply no sending no output"
 * the teacher kept reporting. The rebuild has ONE brain: the Gemini Live
 * API ("gemini-3.8-live" — the teacher's own pick) whose session the
 * BACKEND bootstraps (ephemeral token, thinking OFF, the two document
 * tools ON). The mic PCM streams up; the audio, the captions, the
 * turn detection, the interruption and the function calls stream down.
 *
 *   mic → capture worklet → Live PCM up
 *   Live down → captions (heard/reply) + audio through Golu's DSP → speakers
 *   Live toolCall → POST /voice/tool → state fill + (ready) the compose dispatch
 *
 * WHAT STAYED (the #54–#61 wins the teacher can see): the gesture law (the
 * mic opens inside the tap), the start ceiling, the suspended-context gate,
 * the sticky errors, the dead-mic STATE with the VU meter + the one auto
 * heal + the retry pill, the track lie detectors, the silence watchdogs.
 * The mic's health is brain-independent truth.
 */

// VAD / honesty tuning (frames are rAF ticks ≈ 16.7ms) — the #54 tuning for
// REAL phone mics: Pakistani classrooms are NOT quiet rooms.
const LISTEN_GUARD_MS = 380; // echo-settle guard after Golu finishes
// THE SILENCE WATCHDOG: while merely listening, if NOTHING crosses the
// start gate for this long, say so — the ears are alive, the room is quiet.
const LISTEN_WATCHDOG_MS = 9_000;
const START_ABS = 0.012; // absolute floor (phone mics sit low; AGC or not)
// THE DEAD-MIC DETECTOR (#54): a REAL microphone in a real room NEVER
// returns digital silence — even taped over, it carries noise. A track
// that delivers EXACT zero (or near-zero flat) for seconds is not a quiet
// room, it is a mic that another app is holding, a BT headset that went
// away, or a driver that granted the permission and then gave nothing.
const ZERO_DEAD_MS = 5_000; // flat-silent for 5s while listening = dead mic
const ZERO_LIFE_FLOOR = 0.0035; // anything above this counts as life
// THE START CEILING (#60): "starting" is a promise — "Golu jaag raha hai"
// must become MIC LIVE or an honest reason. A permission popup that never
// pops (in-app WebViews suppress it entirely) bails with the truth.
const START_CEILING_MS = 12_000;
// THE SUSPENDED-CTX RESCUE WINDOW (#60): iOS Safari births the AudioContext
// "suspended" whenever it was created outside a user gesture — the graph
// never runs, MIC LIVE would lie. The engine asks for ONE more tap.
const CTX_RESUME_MS = 15_000;
// #61 THE MIC HEAL WINDOW: a dead-track verdict earns ONE automatic
// re-acquire; the red pill behind it lets the teacher demand more.
const HEAL_LIFE_MS = 3_200; // how long a healed stream gets to prove life
const SUSP_ASK_MS = 4_000; // the suspension ask's cadence
// #60 THE DEAF-LIVE WITNESS: a Live socket that OPENS but never flows
// (a sick model, a refused credential) sat as "MIC LIVE" forever. Silence
// alone never condemns it (a quiet teacher sends no messages) — CLEAR local
// speech answered with NOTHING is the honest discriminator.
const LIVE_WITNESS_FRAMES = 90; // ~1.5s of answered-with-nothing speech
// THE START GATE for the witness — same shape the ears use.
const WITNESS_GATE = 0.016;
// ---- WIRE 2 (the one-call turn): the #54 VAD tuning for REAL phone mics.
const START_FRAMES = 4; // ~65ms of sustained energy opens the ears
const END_SILENCE_FRAMES = 46; // ~770ms of quiet closes them
const MIN_SPEECH_FRAMES = 18; // ~300ms minimum to bother the engine
const MAX_SPEECH_MS = 15_000; // one long natural thought, then a force-cut
const PRE_ROLL_MS = 260; // audio kept before the detected onset
const BARGE_FRAMES = 20; // ~330ms sustained voice while Golu talks
const BARGE_ABS = 0.028; // barge-in needs MORE energy than a start
const BROWSER_TTS_TIMEOUT_MS = 30_000; // the stuck-talking ceiling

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
  /** The make_document_request tool says READY — dispatch through the
   *  normal chat pipeline (the document engine does the rest; zero UI
   *  cards, the conversation never stops). */
  onReadySubmit: (text: string) => void;
}

type Turn = { role: "teacher" | "golu"; text: string };

function rmsOf(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}

/** Linear resample to 16 kHz mono — the turn's audio contract. */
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
  v.setUint32(34, 16, true);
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

  // the ears' machine
  private floor = 0.006;
  private above = 0;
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

  // #60: the live brain's heartbeat clock — bumped on EVERY server message
  // (setupComplete, transcriptions, model turns); zero movement means a
  // deaf socket, not a quiet teacher.
  private lastLiveAt = 0;
  // #60: the local witness of speech into a live session that never
  // transcribes it (frames of sustained energy above the start gate).
  private liveWitness = 0;

  // the ONE WIRE
  private livePush: ((chunk: Float32Array) => void) | null = null;
  private liveActive = false;
  // WIRE 2 — the one-call turn mode: the mic graph and the session state
  // survive a geo-refused socket; only the brain swaps. The #60/#61
  // in-place fallback law, now with a working destination.
  private wire2 = false;
  // #63 THE ONE REJOIN: a mid-session wire death earns ONE automatic
  // reconnect with a FRESH bootstrap (the ephemeral token is uses=1 — the
  // old socket could never be rejoined, so every ~10-min Live session cap
  // or network blip silently downgraded the teacher to turn mode forever).
  // One rejoin — a second death means the wire is sick HERE, turn mode owns it.
  private liveRejoins = 0;
  private reconnecting = false;

  // the turn machine (wire 2 only — the wire owns turn detection upstream)
  private below = 0;
  private capturing = false;
  private speechFrames = 0;
  private speechStartAt = 0;
  private barge = 0;
  private busy = false;
  private chunks: Float32Array[] = [];
  private chunkSamples = 0;
  private startSample = 0;
  private playToken = 0;
  private currentSource: AudioBufferSourceNode | null = null;
  private aborts = new Set<AbortController>();
  private history: Turn[] = [];

  // the session's own facts (the tool bookkeeping reads them)
  private intakes: VoiceIntake[] = [];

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
      // red "Mic zinda hai par awaaz nahi" right after Golu finished.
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
      this.intakes = [];
      setVoiceState({ intakes: [], heard: "", reply: "" });

      // THE ONE WIRE (#62): the backend owns the brain. The bootstrap
      // answers {model, setup, credential} — the ephemeral token mints
      // server-side, the API key never reaches the browser — and the
      // socket opens on the very facts of this session (title, language,
      // panel, answered intakes). NO env key, NO build-time config: the
      // first tap works on every deployment the backend can reach.
      const hooks = this.hooks;
      let bootstrap;
      try {
        bootstrap = await startVoiceSession({
          language: hooks?.lang() || "english",
          session_title: hooks?.getSessionTitle() || null,
          paper_language: hooks?.getPaperLanguage() || null,
          panel: hooks?.getPanel() || [],
          intakes: [],
        });
      } catch (e) {
        // The bootstrap's own words are teacher-facing Roman Urdu (the 503
        // detail rides straight through) — say them and end honestly.
        whisperError(
          e instanceof Error && e.message
            ? e.message
            : "Golu ka live dimagh khula hi nahi — thori dair baad try karein",
          true
        );
        this.teardownAudio();
        this.setPhase("off");
        return;
      }
      if (stale()) return; // cancelled while the bootstrap spun

      if (bootstrap.credential.kind === "none") {
        // THE LEAK CLOSED (#63): no token AND no BYOK key — the platform's
        // key NEVER rides the browser (the old fallback shipped the pool
        // key verbatim). The turn mode owns the talk: its brain and voice
        // run server-side where the key already lives. Same mic, same
        // session, same honest states — the browser wire is simply off.
        this.fallBackToTurns(
          "Browser wire band hai — turn-by-turn baat chalu hai (dimagh server par hai)"
        );
      } else {
        try {
          this.livePush = await tryStartLiveSession({
            apiKey: bootstrap.credential.value,
            model: bootstrap.model,
            setup: bootstrap.setup,
            apiVersion: bootstrap.api_version,
            ctx: this.ctx!,
            chain: this.dsp!,
            onActivity: () => {
              this.lastLiveAt = performance.now();
            },
            onUserText: (t: string) => {
              // The teacher's words, live on screen — the proof the ears work.
              this.setPhase("hearing");
              setVoiceState({ heard: t });
            },
            onGoluText: (t: string) => setVoiceState({ reply: t }),
            onTalkingChange: (talking: boolean) => {
              if (talking) this.setPhase("talking");
              else {
                this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
                this.setPhase("listening");
              }
            },
            onToolCall: (name, args, callId) => this.runToolCall(name, args, callId),
            onFail: (why?: string) => {
              // THE ONE WIRE DIED MID-SESSION (a blip, a sick instance): ONE
              // automatic rejoin with a fresh bootstrap before the turn mode
              // takes over — the mic, the graph and the session state all
              // survive either way (the #60/#61 law).
              void this.rejoinLive(why);
            },
          });
          this.liveActive = true;
          this.lastLiveAt = performance.now(); // the heartbeat clock starts at connect
          setVoiceState({ brain: "gemini-live" });
        } catch {
          // THE GEO-HONEST FALLBACK (#62): Google refuses the Live socket in a
          // band of regions (WS close 1007, "User location is not supported")
          // — the exact "voice is not working at all" the teacher kept
          // reporting. The session does NOT die here: the same mic graph
          // arms into the one-call turn mode and the hands-free conversation
          // rides on (same tools, same voice, same honest states).
          this.fallBackToTurns(
            "Live dimagh is region par nahi khulta — turn-by-turn baat chalu hai"
          );
        }
      }
      if (stale()) return; // cancelled while the socket spun up

      window.clearTimeout(ceiling); // armed — the promise held
      this.setPhase("listening");
      // THE CONNECTED PROOF — the mic graph is up, the wire is open.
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
    this.teardownAudio();
    stopLiveSession();
    this.livePush = null;
    this.liveActive = false;
    this.wire2 = false;
    this.lastLiveAt = 0;
    this.liveWitness = 0;
    this.liveRejoins = 0;
    this.reconnecting = false;
    this.healing = false;
    this.deadMicAutoHealed = false;
    this.capturing = false;
    this.busy = false;
    this.chunks = [];
    this.chunkSamples = 0;
    this.history = [];
    this.playToken += 1;
    this.currentSource = null;
    this.aborts.forEach((a) => a.abort());
    this.aborts.clear();
    voiceAmplitude.current = 0;
    micLevel.current = 0;
    setVoiceState({
      phase: "off",
      heard: "",
      reply: "",
      intakes: [],
      brain: "gemini-live",
      error: null,
      micLive: false,
      micDead: false,
      healing: false,
    });
  }

  // ------------------------------------------------------------------
  // THE TOOLS — the function-calling law, executed where the facts live
  // ------------------------------------------------------------------

  /** One Live function call → POST /voice/tool (the merge + the request
   *  assembly are the backend's, deterministic and stateless) + the local
   *  state fill + the compose dispatch when the request is ready. */
  private async runToolCall(
    name: string,
    args: Record<string, unknown>,
    _callId: string
  ): Promise<Record<string, unknown>> {
    const hooks = this.hooks;
    try {
      const out = (await runVoiceTool({
        name,
        args,
        panel: hooks?.getPanel() || [],
        intakes: this.intakes,
      })) as {
        ok?: boolean;
        noted?: boolean;
        intakes?: VoiceIntake[];
        ready?: boolean;
        request_text?: string;
      };
      if (Array.isArray(out.intakes)) {
        this.intakes = out.intakes;
        setVoiceState({ intakes: [...this.intakes] });
        if (out.noted) {
          setVoiceState({ notedSeq: getVoiceState().notedSeq + 1 });
        }
      }
      if (out.ready && out.request_text && hooks) {
        // THE INVISIBLE SUBMISSION — the same "Label: value" lines the
        // question cards would have produced, sent through the normal
        // pipeline. The teacher never broke the conversation.
        this.intakes = [];
        setVoiceState({ intakes: [], readySeq: getVoiceState().readySeq + 1 });
        hooks.onReadySubmit(out.request_text);
      }
      return out as Record<string, unknown>;
    } catch (e) {
      // The tool verdict rides back into the session honestly — Golu can
      // say the paperwork hiccuped, the talk never stops.
      return {
        ok: false,
        error: e instanceof Error ? e.message : "tool hiccup",
      };
    }
  }

  // ------------------------------------------------------------------
  // WIRE 2 — THE ONE-CALL TURN MODE (the geo-honest fallback)
  // ------------------------------------------------------------------

  /** #63 THE ONE REJOIN: a mid-session wire death earns ONE automatic
   *  reconnect with a FRESH bootstrap (the ephemeral token was uses=1, so
   *  the old code could never rejoin — every blip or the ~10-min Live cap
   *  silently downgraded the session to turn mode for good). A second
   *  death means the wire is sick HERE: turn mode owns the rest of the
   *  talk, no loops. The mic graph never tears down either way. */
  private async rejoinLive(why?: string): Promise<void> {
    if (why) console.warn("[voice] live wire died:", why);
    if (this.phase === "off" || this.wire2 || this.reconnecting) return;
    if (this.liveRejoins >= 1) {
      this.fallBackToTurns("Live dimagh band ho gaya — ab turn-by-turn baat ho rahi hai");
      return;
    }
    this.liveRejoins += 1;
    this.reconnecting = true;
    whisperError("Live dimagh toot gaya — dobara jor raha hoon");
    try {
      const hooks = this.hooks;
      const bootstrap = await startVoiceSession({
        language: hooks?.lang() || "english",
        session_title: hooks?.getSessionTitle() || null,
        paper_language: hooks?.getPaperLanguage() || null,
        panel: hooks?.getPanel() || [],
        intakes: [],
      });
      if (getVoiceState().phase === "off" || this.wire2) return; // a stop won the race
      if (bootstrap.credential.kind === "none") throw new Error("no browser credential");
      const push = await tryStartLiveSession({
        apiKey: bootstrap.credential.value,
        model: bootstrap.model,
        setup: bootstrap.setup,
        apiVersion: bootstrap.api_version,
        ctx: this.ctx!,
        chain: this.dsp!,
        onActivity: () => {
          this.lastLiveAt = performance.now();
        },
        onUserText: (t: string) => {
          this.setPhase("hearing");
          setVoiceState({ heard: t });
        },
        onGoluText: (t: string) => setVoiceState({ reply: t }),
        onTalkingChange: (talking: boolean) => {
          if (talking) this.setPhase("talking");
          else {
            this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
            this.setPhase("listening");
          }
        },
        onToolCall: (name, args, callId) => this.runToolCall(name, args, callId),
        onFail: (w?: string) => {
          void this.rejoinLive(w); // the rejoin budget decides: turn mode next
        },
      });
      if (getVoiceState().phase === "off") {
        stopLiveSession(); // armed into a session that was stopped mid-spin
        return;
      }
      this.livePush = push;
      this.liveActive = true;
      this.lastLiveAt = performance.now();
      whisperError("Live dimagh dobara jud gaya — bolte rahein");
    } catch {
      if (getVoiceState().phase !== "off" && !this.wire2) {
        this.fallBackToTurns(
          "Live dimagh dobara nahi jud saka — turn-by-turn baat chalu hai"
        );
      }
    } finally {
      this.reconnecting = false;
    }
  }

  /** Swap the brain IN PLACE: the mic graph, the analyser, the DSP chain
   *  and the session state all survive; only the transport changes (the
   *  Live socket unplugs, the one-call turn machine plugs in). One honest
   *  line says what happened — then the hands-free conversation rides on. */
  private fallBackToTurns(why: string) {
    if (this.phase === "off" || this.wire2) return;
    stopLiveSession();
    this.livePush = null;
    this.liveActive = false;
    this.wire2 = true;
    this.lastLiveAt = 0;
    this.liveWitness = 0;
    this.reconnecting = false;
    this.capturing = false;
    this.busy = false;
    this.chunks = [];
    this.chunkSamples = 0;
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    whisperError(why);
    this.setPhase("listening");
    this.watchdogAt = performance.now() + LISTEN_WATCHDOG_MS;
    this.zeroSince = 0;
    this.deadMicSaid = false;
  }

  /** The utterance is complete: slice the capture ring (pre-roll + speech
   *  + a little tail) and hand it to the one-call turn. */
  private endUtterance() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.capturing = false;
    this.below = 0;
    if (this.speechFrames < MIN_SPEECH_FRAMES) {
      this.setPhase("listening");
      return;
    }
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

  /** One buffered utterance -> ONE POST -> the reply (text + its voice,
   *  inline). The function-calling tools already executed server-side; the
   *  state fill and the compose dispatch happen right here. */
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

      const hooks = this.hooks;
      const data = await voiceTurn({
        audio_data_url: wav,
        language: hooks?.lang() || "english",
        session_title: hooks?.getSessionTitle() || null,
        paper_language: hooks?.getPaperLanguage() || null,
        panel: hooks?.getPanel() || [],
        intakes: this.intakes,
        history: this.history,
      });
      if (token !== this.playToken || getVoiceState().phase === "off") return;

      // #63: the words the brain heard ride BACK (wire 2's rebuild of wire
      // 1's input transcription) — the teacher sees their own words and the
      // conversation memory finally holds the TEACHER side too.
      const heard = typeof data.heard === "string" && data.heard ? data.heard : "";
      if (heard) {
        this.pushHistory("teacher", heard);
        setVoiceState({ heard, reply: data.reply });
      } else {
        setVoiceState({ reply: data.reply });
      }

      if (Array.isArray(data.intakes)) {
        this.intakes = data.intakes;
        setVoiceState({ intakes: [...this.intakes] });
      }
      if (data.ready && data.request_text && hooks) {
        this.intakes = [];
        setVoiceState({ intakes: [], readySeq: getVoiceState().readySeq + 1 });
        hooks.onReadySubmit(data.request_text);
      }

      this.pushHistory("golu", data.reply);
      await this.playInlineWav(data.audio_wav_b64, token);
    } catch (e) {
      if (token !== this.playToken || getVoiceState().phase === "off") return;
      // #63: browser/engine error text NEVER speaks English at the teacher —
      // the abort/timeout/network shapes get their own Roman Urdu verdicts.
      const name = e instanceof DOMException ? e.name : "";
      const msg = e instanceof Error && e.message ? e.message : "";
      if (name === "TimeoutError" || name === "AbortError" || /abort/i.test(msg)) {
        whisperError("Golu late ho gaya — ye turn adhoora reh gaya. Dobara bolein.");
      } else if (/failed to fetch|networkerror|network error|load failed/i.test(msg)) {
        whisperError("Internet ne saath chhoda — check karein, phir dobara bolein.");
      } else {
        whisperError(
          msg || "Voice hiccup — thori der baad try karein"
        );
      }
      this.setPhase("listening");
    }
  }

  /** Golu's inline voice: the TTS WAV rode the turn's response — decode and
   *  speak it through the character-voice DSP chain. A total audio failure
   *  falls to the browser's own speechSynthesis (the teacher still hears). */
  private async playInlineWav(b64: string, token: number): Promise<void> {
    const ctx = this.ctx;
    const dsp = this.dsp;
    if (!ctx || !dsp) return;
    this.setPhase("talking");
    let played = false;
    try {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const buffer = await ctx.decodeAudioData(bytes.buffer);
      if (token !== this.playToken || getVoiceState().phase === "off") return;
      played = true;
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
        // #51: a suspended context never fires onended — a duration-shaped
        // deadline is the honest exit.
        const cap = window.setTimeout(finish, Math.ceil(buffer.duration * 1000) + 6000);
        src.onended = () => {
          if (this.currentSource === src) this.currentSource = null;
          finish();
        };
        this.currentSource = src;
        src.start();
      });
    } catch {
      /* the browser voice carries the reply below */
    }
    if (token !== this.playToken || getVoiceState().phase === "off") return;
    if (!played) {
      whisperError("Golu ki awaaz nahi aayi — browser ki awaaz se bol raha hoon");
      await this.speakViaBrowser(getVoiceState().reply, token);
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
      const cap = window.setTimeout(finish, BROWSER_TTS_TIMEOUT_MS);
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

  /** Golu stops mid-word; the teacher's voice takes the floor (wire 2's
   *  local barge-in — the wire owns interruption upstream, this one is for
   *  the turn mode). */
  private bargeIn() {
    this.playToken += 1;
    this.currentSource?.stop();
    this.currentSource = null;
    this.aborts.forEach((a) => a.abort());
    this.aborts.clear();
    voiceAmplitude.current = 0;
    this.listenGuardUntil = performance.now() + LISTEN_GUARD_MS;
    this.capturing = false;
    this.setPhase("listening");
  }

  private pushHistory(role: "teacher" | "golu", text: string) {
    if (!text) return;
    this.history.push({ role, text });
    if (this.history.length > 12) this.history.shift();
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
   *  the DSP chain and the live socket all survive; only the silent stream
   *  is swapped for a fresh getUserMedia. A permission already granted
   *  needs no gesture, so this runs safely straight from the VAD verdict —
   *  the exact recovery for a device-selection race, a BT reconnect, or
   *  another app that just let the mic go. */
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
      this.micSource.connect(analyser); // the ears keep their VU meter
      this.micSource.connect(capture); // the wire keeps its feed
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
        this.livePush(chunk); // wire 1 wants the raw stream
        return;
      }
      // WIRE 2: the capture ring for the one-call turn machine.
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
    this.above = 0;
    this.zeroSince = 0;
    this.deadMicSaid = false;
    this.healing = false;
    this.deadMicAutoHealed = false;
    this.lastLifeAt = 0;
    this.suspAskAt = 0;
  }

  // ------------------------------------------------------------------
  // THE VAD LOOP — the honesty machine around THE ONE WIRE
  // (the wire owns turn detection + interruption; this loop owns the
  //  MIC's truth: the VU meter, the watchdogs, the dead-mic state)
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

      // The adaptive noise floor learns ONLY while merely listening —
      // chasing the teacher's own speech level would raise the start gate
      // above their next utterance. The #60 deaf-live witness uses it too.
      if (this.phase === "listening") {
        if (rms < this.floor) this.floor = rms;
        else this.floor += (rms - this.floor) * 0.0025;
        this.floor = Math.min(0.05, Math.max(0.002, this.floor));
      }

      if (this.phase === "listening" && now < this.listenGuardUntil) {
        /* still settling after a turn — hold the watchdogs */
        return;
      }

      // THE SILENCE WATCHDOG + THE DEAD-MIC DETECTOR — the mic's health is
      // brain-independent truth: an armed session over a silent track is a
      // perfectly-working pipeline with nothing flowing into it, and the
      // teacher deserves the verdict, not the silence.
      if (this.phase === "listening") {
        if (now >= this.watchdogAt && !getVoiceState().micDead) {
          this.watchdogAt = now + LISTEN_WATCHDOG_MS;
          whisperError("Mic zinda hai par awaaz nahi — thora qareeb aa kar bolein");
        }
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

      // THE DEAF-LIVE WITNESS (#60): a quiet teacher produces no live
      // messages either — silence alone never condemns the socket. But
      // CLEAR local speech (sustained energy above the start gate) that
      // the wire answers with NOTHING for ~1.5s means it is not listening.
      // A healthy session streams input transcription while the teacher
      // talks — `lastLiveAt` moves and the witness rests. (#62: the verdict
      // now falls back IN PLACE to the one-call turn mode — the session
      // never dies for a dead socket.)
      if (this.liveActive && this.phase === "listening") {
        const startGate = Math.max(START_ABS, this.floor * 2.0, WITNESS_GATE);
        if (rms > startGate) {
          if (now - this.lastLiveAt < 1200) {
            this.liveWitness = 0; // the wire IS answering this speech
          } else {
            this.liveWitness += 1;
            if (this.liveWitness >= LIVE_WITNESS_FRAMES) {
              this.liveWitness = 0;
              this.fallBackToTurns(
                "Live dimagh sun nahi raha — turn-by-turn baat par aa raha hoon"
              );
              return;
            }
          }
        } else {
          this.liveWitness = Math.max(0, this.liveWitness - 2);
        }
      }

      // ---- WIRE 2: the turn machine (the wire owns turns upstream; this
      // segmentation runs ONLY in the one-call turn mode). ----
      if (this.wire2) {
        // BARGE-IN — while Golu speaks, sustained human energy cuts him
        // mid-word (the AEC keeps his own leakage under the threshold).
        if (this.phase === "talking") {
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
        if (this.busy || this.phase === "thinking") return;
        if (this.phase !== "listening" && this.phase !== "hearing") return;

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
              const ctx2 = this.ctx;
              if (ctx2) {
                this.startSample = Math.max(
                  0,
                  this.chunkSamples - Math.ceil((PRE_ROLL_MS / 1000) * ctx2.sampleRate)
                );
              }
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
            // #51 (the ceiling says what it did): a mid-word force-cut with
            // a silently dropped tail never breaks the promise silently.
            whisperError("Lambi baat — pehla hissa bhej diya, baqi agle turn mein");
            this.endUtterance();
          }
        }
      }
    };
    this.rafId = requestAnimationFrame(tick);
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
