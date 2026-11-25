"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileCheck, Mic, MicOff, PhoneOff, ShieldAlert, X } from "@/components/icons";
import QuillPen from "./QuillPen";
import {
  QuillCallEngine,
  type CallDocumentLanded,
  type CallLine,
  type CallPhase,
} from "@/lib/call";

/**
 * QuillCall — THE ONE VOICE DOOR (#81, user mandate: "remove the call
 * button and the whole screen call shouldn't appear … the whole screen
 * should have only a single button with quill speaking icon and no call
 * or mic icon, use only call system remove voice msg and add a floating
 * quill above the prompt bar like we do in call").
 *
 * What changed from the #80 call room:
 *   - NO full-screen overlay. The call lives in a FLOATING BUBBLE that
 *     hovers just above the prompt bar — the chat stays visible the whole
 *     time, exactly like the in-call floating avatar the mandate points at.
 *   - ONE entry point in the whole app: the floating Quill button. The
 *     composer's phone icon and the composer's mic (voice-msg mode) are
 *     GONE — the call system is the only voice.
 *   - The bubble keeps the honest wires: real loudness rings, live captions
 *     both sides, barge-in honored, mute, hang-up, honest Roman-Urdu error
 *     cards with retry/Settings/hold-the-words exits.
 *
 * THE STATES: idle (the single floating button) → connecting → live (the
 * bubble) → ended (handoff door) | error (the honest card). Esc hangs up.
 */

export interface QuillCallProps {
  /** The call's words land in the composer as a draft. */
  onHandoff?: (text: string) => void;
  /** The Settings door — offered when the key is missing or rejected. */
  onOpenSettings?: () => void;
  /** #97: the chat session the call builds documents into — absent means
   *  a chat-only call (the model says so honestly). */
  sessionId?: string | null;
  /** #97: a document landed (or a new version) mid-call — the page
   *  refetches the session so the card and preview hot-reload. */
  onDocument?: (doc: CallDocumentLanded) => void;
}

function fmtClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function transcriptToDraft(lines: CallLine[]): string {
  const body = lines
    .map((l) => `${l.who === "you" ? "Aap" : "Quill"}: ${l.text}`)
    .join("\n");
  return `Call ki baat-cheet:\n${body}\nAb is hisaab se document banayein.`;
}

export default function QuillCall({ onHandoff, onOpenSettings, sessionId, onDocument }: QuillCallProps) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [status, setStatus] = useState("Quill ko call lag rahi hai…");
  const [lines, setLines] = useState<CallLine[]>([]);
  const [interimYou, setInterimYou] = useState("");
  const [interimQuill, setInterimQuill] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ msg: string; code: string } | null>(null);
  const [secs, setSecs] = useState(0);
  // #97 THE LIVE LANDING: the document the call just built — the pill
  // shows it, the page hot-reloads the chat UI around it.
  const [docLanded, setDocLanded] = useState<CallDocumentLanded | null>(null);

  const engineRef = useRef<QuillCallEngine | null>(null);
  const clockRef = useRef(0);
  const ringARef = useRef<HTMLDivElement | null>(null);
  const ringBRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const linesRef = useRef<CallLine[]>([]);
  const secsRef = useRef(0);
  const speakingRef = useRef(false);

  const open = phase !== "idle";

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

  // THE CALL SESSION — one engine per callId. The effect keys on the id
  // (never on the phase): phase flips connecting→live must NOT re-run this
  // effect or its cleanup would hang up the call it just connected.
  const [callId, setCallId] = useState(0);

  const hangUp = useCallback(() => {
    engineRef.current?.end("user");
    setPhase("ended");
    setStatus("Call khatam");
    stopClock();
  }, [stopClock]);

  // THE BUBBLE LIFECYCLE — the engine dies with the bubble (the mic light
  // never outlives the UI) or when the call closes.
  useEffect(() => {
    if (!callId) return;
    setError(null);
    setLines([]);
    linesRef.current = [];
    setInterimYou("");
    setInterimQuill("");
    setSpeaking(false);
    speakingRef.current = false;
    setMuted(false);
    setSecs(0);
    secsRef.current = 0;
    setDocLanded(null);
    setPhase("connecting");
    setStatus("Quill ko call lag rahi hai…");

    const engine = new QuillCallEngine({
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
          linesRef.current = ls;
          setLines(ls);
          setPhase("ended");
          setStatus("Call khatam");
          stopClock();
        },
        onDocument: (doc) => {
          setDocLanded(doc);
          onDocument?.(doc);
        },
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, stopClock]);

  // Esc ends the call like the red button would.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (phase === "live" || phase === "connecting")) hangUp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, phase, hangUp]);

  // THE ROLLING CAPTIONS — always reading the newest line.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, interimYou, interimQuill]);

  const startCall = useCallback(() => {
    setCallId((c) => c + 1); // the lifecycle effect does the rest
  }, []);

  const close = useCallback(() => {
    setCallId(0); // cleanup stops the engine and kills the mic light
    setPhase("idle");
    setStatus("Quill ko call lag rahi hai…");
    setError(null);
    setLines([]);
    linesRef.current = [];
    setInterimYou("");
    setInterimQuill("");
  }, []);

  const retry = useCallback(() => {
    setError(null);
    setCallId((c) => c + 1); // a fresh session, same bubble
  }, []);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  }, [muted]);

  const handoff = useCallback(() => {
    const src = linesRef.current.length ? linesRef.current : lines;
    if (onHandoff && src.length) onHandoff(transcriptToDraft(src));
    close();
  }, [lines, onHandoff, close]);

  // THE ONE BUTTON — idle renders the single floating quill coin; every
  // other state renders the compact bubble above the prompt bar.
  if (phase === "idle") {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={startCall}
          className="relative h-[52px] pl-3.5 pr-4 rounded-full bg-zinc-900 text-white flex items-center gap-2.5 shadow-lg hover:bg-zinc-700 active:scale-95 transition group"
          title="Quill se baat karein — live call"
          aria-label="Quill Call — awaz se baat lagayein"
        >
          <QuillMarkGlyph />
          <span className="text-[13px] font-bold tracking-wide">Quill Call</span>
          <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white group-hover:animate-pulse" aria-hidden />
        </button>
      </div>
    );
  }

  const live = phase === "live" || phase === "connecting";
  const showInterim = interimYou || interimQuill;

  return (
    <div
      className="ml-auto w-full max-w-md rounded-[22px] border border-zinc-200 bg-white shadow-[0_2px_6px_rgba(0,0,0,0.04),0_18px_44px_-16px_rgba(0,0,0,0.22)] overflow-hidden animate-pop-in"
      role="region"
      aria-label="Quill live call"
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
              phase === "connecting" ? "animate-pulse-soft" : ""
            }`}
          >
            <QuillPen className="w-8 h-8" />
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-[13.5px] font-bold text-zinc-900 leading-none">Quill</p>
            <span
              className={`w-2 h-2 rounded-full ${
                phase === "live"
                  ? "bg-emerald-500 animate-pulse"
                  : phase === "connecting"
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
            {phase === "connecting"
              ? "Call lag rahi hai…"
              : phase === "live"
              ? speaking
                ? "Quill bol raha hai…"
                : muted
                ? "Mic band hai — unmute karein"
                : "Aap ki baari — boliye"
              : phase === "ended"
              ? `Call khatam — ${fmtClock(secs)}`
              : status}
          </p>
        </div>
        {live && (
          <div className="flex items-center gap-1.5 shrink-0">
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
              title="Call khatam karein"
              aria-label="Call khatam karein"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        )}
        {(phase === "ended" || error) && (
          <button
            type="button"
            onClick={close}
            className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Band karein"
            aria-label="Call bubble band karein"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        )}
      </div>

      {/* THE CAPTIONS — the rolling record, one calm strip */}
      <div
        ref={scrollRef}
        className="max-h-24 overflow-y-auto sd-chat-scroll border-t border-zinc-100 px-3.5 py-2.5 space-y-1.5"
        aria-label="Call ki live caption"
      >
        {lines.length === 0 && !showInterim && (
          <p className="text-[12px] text-zinc-400 text-center py-0.5">
            {phase === "ended" || error
              ? "Call ki baat yahan aati — is baar kuch record nahi hua."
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

      {/* THE LIVE LANDING PILL (#97): the document the call built — the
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

      {/* THE DOORS — ended: the call's words ride into the composer */}
      {phase === "ended" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-3.5 py-2.5">
          {lines.length > 0 && onHandoff && (
            <button
              type="button"
              onClick={handoff}
              className="h-9 px-3.5 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[12px] font-bold transition"
            >
              Call ki baat chat mein le jayein
            </button>
          )}
          <button
            type="button"
            onClick={close}
            className="h-9 px-3.5 rounded-full border border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:border-zinc-400 text-[12px] font-bold transition"
          >
            Band karein
          </button>
        </div>
      )}

      {/* THE HONEST ERROR STRIP — the call explains itself, then offers
          the way forward (retry, Settings, or the chat door) */}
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
                onClick={retry}
                className="h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold transition"
              >
                Dobara call karein
              </button>
            )}
            {(error.code === "no-key" ||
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
            {linesRef.current.length > 0 && onHandoff && (
              <button
                type="button"
                onClick={handoff}
                className="h-8 px-3 rounded-full border border-red-200 text-red-800 hover:bg-red-100 text-[11.5px] font-bold transition"
              >
                Call ki baat chat mein le jayein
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
