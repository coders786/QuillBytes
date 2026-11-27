"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileCheck, Mic, MicOff, ShieldAlert, Square, X } from "@/components/icons";
import QuillPen from "./QuillPen";
import {
  QuillLiveEngine,
  type LiveDocumentLanded,
  type LiveLine,
  type LivePhase,
  type SelfTestReport,
} from "@/lib/live";

/**
 * QuillLive — THE ONE VOICE DOOR, REBUILT (#108).
 *
 * THE MANDATE: "remove the current system and build a system like its call
 * but don't name it call". So the whole surface is Quill Live — the word
 * "call" appears NOWHERE user-facing in this file: not in a label, not in
 * an aria string, not in a status line. The floating quill coin above the
 * prompt bar stays (the one entry point), the bubble stays, the honest
 * wires stay.
 *
 * WHAT THIS REBUILD ADDS (all #108):
 *   - THE BROWSER-VOICE FIRST TEST: opening Quill Live plays a
 *     browser-GENERATED chime through the REAL playback path (the exact
 *     AudioContext the Live audio rides) before anything connects — the
 *     teacher hears proof the sound pipeline lives. The "Awaaz check"
 *     button runs the full test (chime + browser TTS line) any time.
 *   - THE APP-CONTROL CHIP: when the model drives the app (open_view /
 *     set_composer_draft / send_chat_message / show_note), the page
 *     executes it live and this panel shows which power fired.
 *   - THE HONEST GEO CARD: if the region blocks Google, the error says
 *     exactly that (the deployed app connects; the preview sandbox may not).
 *
 * THE REACT LAW (why the session is its own component): a fresh session is
 * a FRESH MOUNT (key={liveId}) — the state starts clean by construction, no
 * setState-in-effect reset dance.
 *
 * THE STATES: idle (the single floating button) → checking (awaaz test) →
 * connecting → live (the bubble) → ended (handoff door) | error (the honest
 * card). Esc closes the session.
 */

export interface QuillLiveProps {
  /** The session's words land in the composer as a draft. */
  onHandoff?: (text: string) => void;
  /** The Settings door — offered when the key is missing or rejected. */
  onOpenSettings?: () => void;
  /** #108: the chat session the voice builds documents into — absent means
   *  a chat-only session (the model says so honestly). */
  sessionId?: string | null;
  /** #108: a document landed (or a new version) mid-session — the page
   *  refetches the session so the card and preview hot-reload. */
  onDocument?: (doc: LiveDocumentLanded) => void;
  /** #108: the app-control executor — the model's tool calls run HERE,
   *  against the real page state. */
  onAppTool?: (
    call: { id: string; name: string; args: Record<string, unknown> }
  ) => Promise<{ ok: boolean; summary: string }>;
}

function fmtClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function transcriptToDraft(lines: LiveLine[]): string {
  const body = lines
    .map((l) => `${l.who === "you" ? "Aap" : "Quill"}: ${l.text}`)
    .join("\n");
  return `Quill Live ki baat-cheet:\n${body}\nAb is hisaab se document banayein.`;
}

const APP_TOOL_LABELS: Record<string, string> = {
  open_view: "screen khol raha hai",
  set_composer_draft: "prompt box likh raha hai",
  send_chat_message: "chat mein bhej raha hai",
  show_note: "note dikha raha hai",
};

export default function QuillLive({
  onHandoff,
  onOpenSettings,
  sessionId,
  onDocument,
  onAppTool,
}: QuillLiveProps) {
  // THE ONE BUTTON: idle renders the floating quill coin; a non-zero liveId
  // mounts the session component (a fresh mount per session, state starts
  // clean by construction).
  const [liveId, setLiveId] = useState(0);

  const startLive = useCallback(() => {
    setLiveId((c) => c + 1);
  }, []);

  if (!liveId) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={startLive}
          className="relative h-[52px] pl-3.5 pr-4 rounded-full bg-zinc-900 text-white flex items-center gap-2.5 shadow-lg hover:bg-zinc-700 active:scale-95 transition group"
          title="Quill se baat karein — live awaaz"
          aria-label="Quill Live — awaz se baat lagayein"
        >
          <QuillMarkGlyph />
          <span className="text-[13px] font-bold tracking-wide">Quill Live</span>
          <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white group-hover:animate-pulse" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <QuillLiveSession
      key={liveId}
      sessionId={sessionId}
      onHandoff={onHandoff}
      onOpenSettings={onOpenSettings}
      onDocument={onDocument}
      onAppTool={onAppTool}
      onClose={() => setLiveId(0)}
      onRetry={() => setLiveId((c) => c + 1)}
    />
  );
}

/* THE SESSION COMPONENT — one mount = one Quill Live session. Everything
 * session-scoped (engine, captions, rings, clock) lives here and dies with
 * the unmount; the mic light can never outlive the UI. */
function QuillLiveSession({
  sessionId,
  onHandoff,
  onOpenSettings,
  onDocument,
  onAppTool,
  onClose,
  onRetry,
}: QuillLiveProps & { onClose: () => void; onRetry: () => void }) {
  const [phase, setPhase] = useState<LivePhase>("checking");
  const [status, setStatus] = useState("Awaaz check chal rahi hai…");
  const [lines, setLines] = useState<LiveLine[]>([]);
  const [interimYou, setInterimYou] = useState("");
  const [interimQuill, setInterimQuill] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ msg: string; code: string } | null>(null);
  const [secs, setSecs] = useState(0);
  // #108: the browser-voice test verdict strip (shown until the model talks).
  const [selfTest, setSelfTest] = useState<SelfTestReport | null>(null);
  // #108: the app-control power the model just fired (chip text).
  const [appTool, setAppTool] = useState<string>("");
  // #97: the live landing — the document the voice just built.
  const [docLanded, setDocLanded] = useState<LiveDocumentLanded | null>(null);

  const engineRef = useRef<QuillLiveEngine | null>(null);
  const clockRef = useRef(0);
  const ringARef = useRef<HTMLDivElement | null>(null);
  const ringBRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const secsRef = useRef(0);
  const speakingRef = useRef(false);

  const paintRing = (
    ref: React.RefObject<HTMLDivElement | null>,
    level: number
  ) => {
    const el = ref.current;
    if (!el) return;
    const scale = 1 + Math.min(0.5, level * 0.5);
    const opacity = 0.25 + Math.min(0.4, level * 0.4);
    el.style.transform = `scale(${scale.toFixed(3)})`;
    el.style.opacity = opacity.toFixed(3);
  };

  const stopClock = useCallback(() => {
    if (clockRef.current) {
      window.clearInterval(clockRef.current);
      clockRef.current = 0;
    }
  }, []);

  const hangUp = useCallback(() => {
    engineRef.current?.end("user");
    setPhase("ended");
    setStatus("Live khatam");
    stopClock();
  }, [stopClock]);

  // THE ENGINE MOUNT — the effect runs ONCE per session mount (this component
  // is keyed by liveId): the awaaz self-test fires inside start() (inside the
  // click gesture's async continuation), then the native Live leg opens. The
  // cleanup owns the engine — the mic light never outlives the UI.
  useEffect(() => {
    const engine = new QuillLiveEngine({
      sessionId,
      callbacks: {
        onPhase: (p) => setPhase(p),
        onStatus: (s) => setStatus(s),
        onInterim: (who, text) => {
          if (who === "you") setInterimYou(text);
          else setInterimQuill(text);
        },
        onLine: (line) => {
          setLines((prev) => [...prev, line]);
        },
        onSpeaking: (v) => {
          speakingRef.current = v;
          setSpeaking(v);
        },
        onMicLevel: (level) => {
          if (!speakingRef.current) {
            paintRing(ringARef, level);
            paintRing(ringBRef, level * 0.7);
          }
        },
        onVoiceLevel: (level) => {
          paintRing(ringARef, level);
          paintRing(ringBRef, level * 0.7);
        },
        onError: (msg, code) => {
          setError({ msg, code });
          stopClock();
        },
        onTranscript: (ls) => {
          setLines(ls);
          setPhase("ended");
          setStatus("Live khatam");
          stopClock();
        },
        onSelfTest: (r) => {
          setSelfTest(r);
        },
        onToolStatus: (tool) => {
          if (tool.startsWith("app:")) {
            const name = tool.slice(4);
            setAppTool(APP_TOOL_LABELS[name] || name);
            window.setTimeout(() => setAppTool(""), 6000);
          }
        },
        onDocument: (doc) => {
          setDocLanded(doc);
          onDocument?.(doc);
        },
        onAppTool: onAppTool
          ? async (call) => {
              try {
                return await onAppTool(call);
              } catch (e) {
                return {
                  ok: false,
                  summary: `app error: ${(e as { message?: string })?.message || "unknown"}`,
                };
              }
            }
          : undefined,
      },
    });
    engineRef.current = engine;
    void engine.start();

    clockRef.current = window.setInterval(() => {
      secsRef.current += 1;
      setSecs(secsRef.current);
    }, 1000);

    return () => {
      stopClock();
      engine.stop();
      engineRef.current = null;
    };
    // the session's callbacks are mount-stable by design (this component
    // exists for exactly one session)
  }, []);

  // Esc ends the session like the stop button would.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        (phase === "live" || phase === "connecting" || phase === "checking")
      )
        hangUp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, hangUp]);

  // THE ROLLING CAPTIONS — always reading the newest line.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, interimYou, interimQuill]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  }, [muted]);

  const handoff = useCallback(() => {
    if (onHandoff && lines.length) onHandoff(transcriptToDraft(lines));
    onClose();
  }, [lines, onHandoff, onClose]);

  // #108: the full browser-voice test — chime + speechSynthesis, runnable
  // while live (or after an error) without ending the session.
  const awaazCheck = useCallback(() => {
    void engineRef.current?.runSpeakerTest();
  }, []);

  const live = phase === "live" || phase === "connecting" || phase === "checking";
  const showInterim = interimYou || interimQuill;

  return (
    <div
      className="ml-auto w-full max-w-md rounded-[22px] border border-zinc-200 bg-white shadow-[0_2px_6px_rgba(0,0,0,0.04),0_18px_44px_-16px_rgba(0,0,0,0.22)] overflow-hidden animate-pop-in"
      role="region"
      aria-label="Quill Live — live awaaz session"
    >
      {/* THE HEAD — avatar with the real-loudness rings, who, how long */}
      <div className="flex items-center gap-3 px-3.5 py-3">
        <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
          <div
            ref={ringARef}
            className="absolute inset-0 rounded-full border border-emerald-400/50"
            style={{ transform: "scale(1)", opacity: 0.3 }}
            aria-hidden
          />
          <div
            ref={ringBRef}
            className="absolute inset-1.5 rounded-full border border-emerald-300/40"
            style={{ transform: "scale(1)", opacity: 0.2 }}
            aria-hidden
          />
          <div
            className={`relative w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center overflow-hidden ${
              phase === "connecting" || phase === "checking" ? "animate-pulse-soft" : ""
            }`}
          >
            <QuillPen className="w-8 h-8" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-[13.5px] font-bold text-zinc-900 leading-none">Quill Live</p>
            <span
              className={`w-2 h-2 rounded-full ${
                phase === "live"
                  ? "bg-emerald-500 animate-pulse"
                  : phase === "connecting" || phase === "checking"
                  ? "bg-amber-500 animate-pulse"
                  : phase === "ended"
                  ? "bg-zinc-400"
                  : "bg-red-500"
              }`}
              aria-hidden
            />
            {live && (
              <span className="text-[11px] text-zinc-400 tabular-nums ml-0.5">
                {fmtClock(secs)}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11.5px] text-zinc-500 leading-snug truncate" aria-live="polite">
            {phase === "checking"
              ? "Awaaz check chal rahi hai…"
              : phase === "connecting"
              ? "Quill Live khul raha hai…"
              : phase === "live"
              ? speaking
                ? "Quill bol raha hai…"
                : muted
                ? "Mic band hai — unmute karein"
                : "Aap ki baari — boliye"
              : phase === "ended"
              ? `Live khatam — ${fmtClock(secs)}`
              : status}
          </p>
        </div>
        {live && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={awaazCheck}
              className="h-9 px-2.5 rounded-full text-[11px] font-bold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
              title="Browser awaaz se test chalayein"
              aria-label="Awaaz check chalayein"
            >
              Awaaz check
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-pressed={muted}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                muted
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
              }`}
              title={muted ? "Mic chalu karein" : "Mic band karein"}
              aria-label={muted ? "Mic chalu karein" : "Mic band karein"}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={hangUp}
              className="w-9 h-9 rounded-full bg-red-600 hover:bg-red-500 active:scale-95 text-white flex items-center justify-center shadow-md transition"
              title="Live khatam karein"
              aria-label="Live khatam karein"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {(phase === "ended" || error) && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Band karein"
            aria-label="Live bubble band karein"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        )}
      </div>

      {/* THE BROWSER-VOICE TEST STRIP (#108) — what the local test proved,
          visible while the session warms up. */}
      {selfTest && (phase === "checking" || phase === "connecting") && (
        <div className="border-t border-emerald-100 bg-emerald-50/60 px-3.5 py-2" role="status">
          <p className="text-[11.5px] text-emerald-900 font-medium leading-snug">
            {selfTest.toneOk
              ? "Browser awaaz chal gayi — speaker ka raasta theek hai."
              : "Browser awaaz nahi chal saki — device ka audio check karein."}
            {selfTest.voiceCount > 0
              ? ` (browser voice engine: ${selfTest.voiceCount} awazein)`
              : ""}
          </p>
        </div>
      )}

      {/* THE APP-CONTROL CHIP (#108) — the model is driving the app NOW. */}
      {appTool && live && (
        <div className="border-t border-zinc-100 bg-zinc-50 px-3.5 py-1.5 animate-fade-in" role="status">
          <p className="text-[11.5px] text-zinc-600 font-medium">Quill {appTool}…</p>
        </div>
      )}

      {/* THE CAPTIONS — the rolling record, one calm strip */}
      <div
        ref={scrollRef}
        className="max-h-24 overflow-y-auto sd-chat-scroll border-t border-zinc-100 px-3.5 py-2.5 space-y-1.5"
        aria-label="Live captions"
      >
        {lines.length === 0 && !showInterim && (
          <p className="text-[12px] text-zinc-400 text-center py-0.5">
            {phase === "ended" || error
              ? "Live ki baat yahan aati — is baar kuch record nahi hua."
              : "Baat shuru karein — dono ki baatein yahan likhi jayengi."}
          </p>
        )}
        {lines.map((l, i) => (
          <p
            key={i}
            className={`text-[12.5px] leading-snug ${
              l.who === "you" ? "text-zinc-500" : "text-zinc-900 font-medium"
            }`}
          >
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400">
              {l.who === "you" ? "AAP" : "QUILL"}
            </span>
            {l.text}
          </p>
        ))}
        {interimYou && (
          <p className="text-[12.5px] leading-snug text-zinc-400 italic">
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400 not-italic">
              AAP
            </span>
            {interimYou}
          </p>
        )}
        {interimQuill && (
          <p className="text-[12.5px] leading-snug text-zinc-800/80 italic">
            <span className="text-[9.5px] font-bold uppercase tracking-wider mr-1.5 text-zinc-400 not-italic">
              QUILL
            </span>
            {interimQuill}
          </p>
        )}
      </div>

      {/* THE LIVE LANDING PILL (#97): the document the voice built — the
          card and the A4 preview have already hot-reloaded behind it. */}
      {docLanded && (
        <div className="border-t border-emerald-100 bg-emerald-50/70 px-3.5 py-2 animate-fade-in" role="status">
          <div className="flex items-center gap-2">
            <FileCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <p className="flex-1 text-[12px] font-semibold text-emerald-900 leading-snug truncate">
              {docLanded.title || "Document"} · v{docLanded.version || 1}
              {docLanded.pages ? ` · ${docLanded.pages} page${docLanded.pages > 1 ? "s" : ""}` : ""}
              {" — chat mein khula hai"}
            </p>
          </div>
        </div>
      )}

      {/* THE DOORS — ended: the session's words ride into the composer */}
      {phase === "ended" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-3.5 py-2.5">
          {lines.length > 0 && onHandoff && (
            <button
              type="button"
              onClick={handoff}
              className="h-9 px-3.5 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[12px] font-bold transition"
            >
              Live ki baat chat mein le jayein
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-full border border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:border-zinc-400 text-[12px] font-bold transition"
          >
            Band karein
          </button>
        </div>
      )}

      {/* THE HONEST ERROR STRIP — the panel explains itself, then offers
          the way forward (retry = a fresh session, Settings, or the chat door).
          The retry button lives in the page wrapper's hands: re-opening is a
          fresh mount (key change), so the honest card offers the door back to
          the coin via onClose and the page's Quill Live button. */}
      {error && (
        <div className="border-t border-red-100 bg-red-50/60 px-3.5 py-2.5 animate-fade-in" role="alert">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <p className="flex-1 text-[12.5px] leading-snug text-red-900 font-medium">
              {error.msg}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {error.code !== "no-key" && (
              <button
                type="button"
                onClick={onRetry}
                className="h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold transition"
              >
                Dobara koshish karein
              </button>
            )}
            {(error.code === "no-key" ||
              // THE QUOTA-0 DOOR (the instant-limit fix): "your key's plan
              // lacks this tier" is a key problem — the Settings door is
              // the way forward, exactly like a refused key.
              error.code === "quota-0" ||
              error.code.includes("401") ||
              error.code.includes("403") ||
              error.code.includes("api_key")) &&
              onOpenSettings && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="h-8 px-3 rounded-full bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-[11.5px] font-bold transition"
                >
                  Settings kholen
                </button>
              )}
            {lines.length > 0 && onHandoff && (
              <button
                type="button"
                onClick={handoff}
                className="h-8 px-3 rounded-full border border-red-200 text-red-800 hover:bg-red-100 text-[11.5px] font-bold transition"
              >
                Live ki baat chat mein le jayein
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The button's glyph — the house quill in white, drawn inline so the coin
 *  needs no badge chrome (the ring around it is the button itself). */
function QuillMarkGlyph() {
  return (
    <svg viewBox="0 0 64 64" className="w-7 h-7" fill="none" aria-hidden="true">
      <g transform="rotate(45 32 32)">
        <rect x="27.5" y="8" width="9" height="32" rx="4.5" fill="#fafafc" />
        <path
          d="M 27.5 40 L 36.5 40 L 36.5 44.5 C 36.5 47.5 35 50 32 52.5 C 29 50 27.5 47.5 27.5 44.5 Z"
          fill="#d4d4d8"
        />
        <circle cx="32" cy="45" r="1.8" fill="#10b981" />
      </g>
    </svg>
  );
}
