"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, ShieldAlert, X } from "@/components/icons";
import GoluBlob from "@/components/chat/GoluBlob";
import {
  CallEngine,
  type CallLine,
  type CallPhase,
} from "@/lib/call";

/**
 * CallOverlay — THE GOLU CALL SCREEN (#80).
 *
 * The mandate: "make voice mode like a call back and forth conversation."
 * This is the call: a full-screen dark room where Golu listens and SPEAKS,
 * both sides captioned live, barge-in honored (he goes quiet the instant
 * the teacher talks over him), one mute coin, one red hang-up.
 *
 * THE HONEST WIRES (the #64/#77 lessons, carried forward):
 * - no capture stack / no key / denied mic → the honest card with the fix,
 *   never a dead promise;
 * - every failure shows its words in Roman Urdu with a way forward
 *   (retry, Settings, or take the call's words into the chat);
 * - nothing silent, nothing sticky-broken.
 *
 * THE SONAR RINGS: driven by the REAL mic/voice loudness via direct DOM
 * writes (one rAF inside the engine) — zero React re-renders per frame,
 * and they freeze under prefers-reduced-motion.
 */

export interface CallOverlayProps {
  open: boolean;
  onClose: () => void;
  /** The Settings door — offered when the key is missing or rejected. */
  onOpenSettings?: () => void;
  /** The call's words land in the composer as a draft. */
  onHandoff?: (text: string) => void;
}

function fmtClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function transcriptToDraft(lines: CallLine[]): string {
  const body = lines
    .map((l) => `${l.who === "you" ? "Aap" : "Golu"}: ${l.text}`)
    .join("\n");
  return `Phone call ki baat-cheet:\n${body}\nAb is hisaab se document banayein.`;
}

export default function CallOverlay({
  open,
  onClose,
  onOpenSettings,
  onHandoff,
}: CallOverlayProps) {
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [status, setStatus] = useState("Golu ko call lag rahi hai…");
  const [lines, setLines] = useState<CallLine[]>([]);
  const [interimYou, setInterimYou] = useState("");
  const [interimGolu, setInterimGolu] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<{ msg: string; code: string } | null>(null);
  const [secs, setSecs] = useState(0);
  const [endedAt, setEndedAt] = useState<number | null>(null);

  const engineRef = useRef<CallEngine | null>(null);
  const clockRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const ringARef = useRef<HTMLDivElement | null>(null);
  const ringBRef = useRef<HTMLDivElement | null>(null);
  const linesRef = useRef<CallLine[]>([]);
  const secsRef = useRef(0);
  const speakingRef = useRef(false);

  const paintRing = (
    ref: React.RefObject<HTMLDivElement | null>,
    level: number
  ) => {
    const el = ref.current;
    if (!el) return;
    const scale = 1 + Math.min(0.55, level * 0.55);
    const opacity = 0.28 + Math.min(0.45, level * 0.45);
    el.style.transform = `scale(${scale.toFixed(3)})`;
    el.style.opacity = opacity.toFixed(3);
  };

  // THE CALL LIFECYCLE — the engine is born when the room opens and dies
  // with it (the mic light never outlives the screen).
  useEffect(() => {
    if (!open) return;
    setPhase("connecting");
    setStatus("Golu ko call lag rahi hai…");
    setLines([]);
    linesRef.current = [];
    setInterimYou("");
    setInterimGolu("");
    setSpeaking(false);
    speakingRef.current = false;
    setMuted(false);
    setError(null);
    setSecs(0);
    secsRef.current = 0;
    setEndedAt(null);

    const engine = new CallEngine({
      callbacks: {
        onPhase: (p) => {
          setPhase(p);
          if (p === "live") setEndedAt(null);
        },
        onStatus: (s) => setStatus(s),
        onInterim: (who, text) => {
          if (who === "you") setInterimYou(text);
          else setInterimGolu(text);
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
          if (clockRef.current) {
            window.clearInterval(clockRef.current);
            clockRef.current = 0;
          }
          setEndedAt(secsRef.current);
        },
        onTranscript: (ls) => {
          linesRef.current = ls;
          setLines(ls);
          setPhase("ended");
          setStatus("Call khatam");
          if (clockRef.current) {
            window.clearInterval(clockRef.current);
            clockRef.current = 0;
          }
          setEndedAt(secsRef.current);
        },
      },
    });
    engineRef.current = engine;
    void engine.start();

    // THE QUIET CLOCK — one tick a second, the call feels real
    clockRef.current = window.setInterval(() => {
      secsRef.current += 1;
      setSecs(secsRef.current);
    }, 1000);

    return () => {
      if (clockRef.current) {
        window.clearInterval(clockRef.current);
        clockRef.current = 0;
      }
      engine.stop();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // THE ROLLING CAPTIONS — always reading the newest line
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, interimYou, interimGolu]);

  // ESC ends the call like the red button would
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hangUp();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hangUp = useCallback(() => {
    engineRef.current?.end("user");
    setPhase("ended");
    setStatus("Call khatam");
    if (clockRef.current) {
      window.clearInterval(clockRef.current);
      clockRef.current = 0;
    }
    setEndedAt(secsRef.current);
  }, []);

  const retry = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    setError(null);
    setPhase("connecting");
    setStatus("Golu ko call lag rahi hai…");
    setSecs(0);
    secsRef.current = 0;
    clockRef.current = window.setInterval(() => {
      secsRef.current += 1;
      setSecs(secsRef.current);
    }, 1000);
    void engine.start();
  }, []);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  }, [muted]);

  const handoff = useCallback(() => {
    const src = linesRef.current.length ? linesRef.current : lines;
    if (onHandoff && src.length) onHandoff(transcriptToDraft(src));
    onClose();
  }, [lines, onHandoff, onClose]);

  if (!open) return null;

  const live = phase === "live" || phase === "connecting";
  const showInterim = interimYou || interimGolu;
  const callLen = endedAt ?? secs;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-zinc-950 text-white animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Golu call"
    >
      {/* the soft sonar glow — a dark room with one warm light */}
      <div
        className="pointer-events-none absolute inset-0 opacity-70"
        aria-hidden
        style={{
          background:
            "radial-gradient(60% 42% at 50% 34%, rgba(16,185,129,0.13) 0%, rgba(0,0,0,0) 62%), radial-gradient(90% 60% at 50% 110%, rgba(255,255,255,0.05) 0%, rgba(0,0,0,0) 60%)",
        }}
      />

      {/* THE HEADER — who, how long, what is happening */}
      <header className="relative shrink-0 flex items-center gap-3 px-5 pt-5">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-bold tracking-wide">Golu</p>
          <p className="mt-0.5 text-[12px] text-zinc-400 truncate" aria-live="polite">
            {phase === "ended"
              ? `Call khatam — ${fmtClock(callLen)}`
              : `${status}${live ? ` · ${fmtClock(callLen)}` : ""}`}
          </p>
        </div>
        <span
          className={`shrink-0 w-2 h-2 rounded-full ${
            phase === "live"
              ? "bg-emerald-400 animate-pulse"
              : phase === "connecting"
              ? "bg-amber-400 animate-pulse"
              : phase === "ended"
              ? "bg-zinc-600"
              : "bg-red-500"
          }`}
          aria-hidden
        />
        <button
          type="button"
          onClick={hangUp}
          className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition"
          title="Call band karein"
          aria-label="Call band karein"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* THE STAGE — Golu and his sonar rings */}
      <main className="relative flex-1 min-h-0 flex flex-col items-center justify-center px-6">
        <div className="relative flex items-center justify-center w-56 h-56">
          {/* the sonar rings — the real loudness paints them (DOM writes,
              zero re-renders); reduced-motion freezes them calm */}
          <div
            ref={ringARef}
            className="absolute inset-0 rounded-full border border-emerald-300/40"
            style={{ transform: "scale(1)", opacity: 0.3 }}
            aria-hidden
          />
          <div
            ref={ringBRef}
            className="absolute inset-6 rounded-full border border-emerald-200/30"
            style={{ transform: "scale(1)", opacity: 0.2 }}
            aria-hidden
          />
          <div
            className={`relative w-32 h-32 rounded-full bg-white/8 backdrop-blur flex items-center justify-center transition-transform duration-300 ${
              phase === "connecting" ? "animate-pulse-soft" : ""
            }`}
          >
            <div className="w-24 h-24">
              <GoluBlob className="w-full h-full" />
            </div>
          </div>
        </div>
        <p className="mt-5 text-[13px] font-semibold text-zinc-300 text-center" aria-live="polite">
          {phase === "connecting"
            ? "Call lag rahi hai…"
            : speaking
            ? "Golu bol raha hai…"
            : phase === "live"
            ? muted
            ? "Mic band hai — unmute karein"
            : "Aap ki baari — boliye"
            : status}
        </p>
        <p className="mt-1.5 text-[11px] text-zinc-500 text-center">
          Gemini live call — jaisa phone hota hai, seedha baat karein.
        </p>
      </main>

      {/* THE CAPTIONS — the rolling record of the call */}
      <section
        className="relative shrink-0 px-5 pb-3"
        aria-label="Call ki live caption"
      >
        <div
          ref={scrollRef}
          className="max-h-36 overflow-y-auto rounded-2xl bg-white/5 border border-white/10 px-4 py-3 space-y-2"
        >
          {lines.length === 0 && !showInterim && (
            <p className="text-[12.5px] text-zinc-500 text-center py-1.5">
              {phase === "ended" || error
                ? "Call ki baat yahan aati — is baar kuch record nahi hua."
                : "Baat shuru karein — dono ki baatein yahan likhi jayengi."}
            </p>
          )}
          {lines.map((l, i) => (
            <p
              key={i}
              className={`text-[13px] leading-snug ${
                l.who === "you" ? "text-zinc-400" : "text-white font-medium"
              }`}
            >
              <span className="text-[10px] font-bold uppercase tracking-wider mr-1.5 text-zinc-500">
                {l.who === "you" ? "AAP" : "GOLU"}
              </span>
              {l.text}
            </p>
          ))}
          {interimYou && (
            <p className="text-[13px] leading-snug text-zinc-500 italic">
              <span className="text-[10px] font-bold uppercase tracking-wider mr-1.5 text-zinc-600 not-italic">
                AAP
              </span>
              {interimYou}
            </p>
          )}
          {interimGolu && (
            <p className="text-[13px] leading-snug text-white/80 italic">
              <span className="text-[10px] font-bold uppercase tracking-wider mr-1.5 text-zinc-500 not-italic">
                GOLU
              </span>
              {interimGolu}
            </p>
          )}
        </div>
      </section>

      {/* THE CONTROLS — mute, hang up, and the honest exits */}
      <footer
        className="relative shrink-0 flex items-center justify-center gap-4 px-6 pt-2"
        style={{ paddingBottom: "max(1.75rem, env(safe-area-inset-bottom))" }}
      >
        {live && (
          <button
            type="button"
            onClick={toggleMute}
            aria-pressed={muted}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition ${
              muted
                ? "bg-white text-zinc-900 shadow-lg"
                : "bg-white/10 text-white hover:bg-white/20"
            }`}
            title={muted ? "Mic chalu karein" : "Mic band karein"}
            aria-label={muted ? "Mic chalu karein" : "Mic band karein"}
          >
            {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>
        )}

        {live && (
          <button
            type="button"
            onClick={hangUp}
            className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-500 active:scale-95 text-white flex items-center justify-center shadow-xl shadow-red-900/40 transition"
            title="Call khatam karein"
            aria-label="Call khatam karein"
          >
            <PhoneOff className="w-7 h-7" />
          </button>
        )}

        {phase === "ended" && (
          <div className="flex items-center gap-3">
            {lines.length > 0 && onHandoff && (
              <button
                type="button"
                onClick={handoff}
                className="h-11 px-4 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[13px] font-bold transition"
              >
                Call ki baat chat mein le jayein
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-full bg-white/10 hover:bg-white/20 text-white text-[13px] font-bold transition"
            >
              Band karein
            </button>
          </div>
        )}

        {phase === "idle" && (
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-full bg-white/10 hover:bg-white/20 text-white text-[13px] font-bold transition"
          >
            Band karein
          </button>
        )}
      </footer>

      {/* THE HONEST ERROR CARD — the call explains itself, then offers
          the way forward (retry, Settings, or the chat door) */}
      {error && (
        <div className="absolute inset-0 z-10 flex items-end sm:items-center justify-center bg-zinc-950/80 animate-fade-in">
          <div
            className="w-full sm:w-[min(420px,92vw)] rounded-t-3xl sm:rounded-3xl bg-zinc-900 border border-white/10 shadow-2xl px-5 py-5 mb-0 sm:mb-0 animate-pop-in"
            style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
            role="alert"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="flex-1 text-[13.5px] leading-snug text-zinc-100 font-medium">
                {error.msg}
              </p>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {error.code !== "no-key" && (
                <button
                  type="button"
                  onClick={retry}
                  className="h-10 px-4 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-[12.5px] font-bold transition"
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
                    className="h-10 px-4 rounded-full bg-emerald-500 text-zinc-950 hover:bg-emerald-400 text-[12.5px] font-bold transition"
                  >
                    Settings kholen
                  </button>
                )}
              {linesRef.current.length > 0 && onHandoff && (
                <button
                  type="button"
                  onClick={handoff}
                  className="h-10 px-4 rounded-full border border-white/20 text-white hover:bg-white/10 text-[12.5px] font-bold transition"
                >
                  Call ki baat chat mein le jayein
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-full border border-white/20 text-zinc-300 hover:bg-white/10 text-[12.5px] font-bold transition"
              >
                Band karein
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
