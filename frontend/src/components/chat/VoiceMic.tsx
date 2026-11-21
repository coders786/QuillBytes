"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Square, ShieldAlert } from "@/components/icons";
import {
  VoiceEngine,
  VOICE_LANGS,
  langLabel,
  matchVoiceCommand,
  voiceLangFromMedium,
  voiceSttSupported,
  type VoiceCommand,
  type VoiceLang,
} from "@/lib/voice";

/**
 * VoiceMic — THE UNIVERSAL MIC (#73). One component, two shapes:
 * - the COMPOSER shape: a 40px mic inside the input shell with the
 *   listening card floating above (interim words, the three tongues, the
 *   exact-match command chips, the honest error states);
 * - the INLINE shape (onboarding text questions): a small mic beside the
 *   input that dictates straight into it.
 *
 * THE #64 LESSON, HONORED: no dead mic, no sticky state. Unsupported
 * browsers render NO mic at all (the button hides, a one-time note may
 * explain). A denied permission renders the fix, not a broken promise.
 * Tap once to talk, tap again to stop; a final phrase lands and the mic
 * closes itself. Commands fire ONLY on exact transcript matches — the
 * teacher's dictation can never accidentally trigger a function.
 */

export interface VoiceMicProps {
  /** Where a settled phrase lands (composer text, onboarding input). */
  onFinal: (text: string) => void;
  /** An exact-match command fired — the page executes the function. */
  onCommand?: (cmd: VoiceCommand) => void;
  /** The Teacher Context medium (#72) picks the starting tongue. */
  medium?: string | null;
  /** INLINE = small, beside a text input; COMPOSER = full card. */
  shape?: "composer" | "inline";
  disabled?: boolean;
  /** Extra context for the aria labels ("naam bolein" etc.). */
  labelHint?: string;
}

type MicState = "idle" | "starting" | "listening" | "error";

export default function VoiceMic({
  onFinal,
  onCommand,
  medium,
  shape = "composer",
  disabled,
  labelHint,
}: VoiceMicProps) {
  const supported = voiceSttSupported();
  // THE HYDRATION LAW: support reads window — SSR must see exactly what the
  // client's FIRST render sees (no mic), the mic mounts after hydrate. The
  // old direct check rendered the mic on client-1 and nothing on the
  // server: React #418, found live.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [state, setState] = useState<MicState>("idle");
  const [interim, setInterim] = useState("");
  const [lastError, setLastError] = useState<{ msg: string; code: string } | null>(null);
  const [lang, setLang] = useState<VoiceLang>(() => voiceLangFromMedium(medium));
  const engineRef = useRef<VoiceEngine | null>(null);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const cmdRef = useRef(onCommand);
  cmdRef.current = onCommand;

  // The profile medium arrives async (the #72 status fetch lands after
  // mount) — the tongue follows it as long as the teacher has not picked
  // a chip themselves this session.
  const pickedRef = useRef(false);
  useEffect(() => {
    if (!pickedRef.current && medium) setLang(voiceLangFromMedium(medium));
  }, [medium]);

  useEffect(() => {
    return () => {
      engineRef.current?.stop();
    };
  }, []);

  const stopEverything = useCallback(() => {
    engineRef.current?.stop();
    engineRef.current = null;
    setState("idle");
    setInterim("");
  }, []);

  const startEngine = useCallback(
    (langToUse: VoiceLang) => {
      if (disabled || !supported) return; // state-guarded by the click paths
      setLastError(null);
      setInterim("");
      setState("starting");
      const engine = new VoiceEngine();
      engineRef.current = engine;
      const ok = engine.start({
        lang: langToUse,
        onInterim: (t) => setInterim(t),
        onFinal: (t) => {
          stopEverything();
          const cmd = matchVoiceCommand(t);
          if (cmd) {
            if (cmd !== "stop") cmdRef.current?.(cmd);
            return; // a command speaks nothing into the composer
          }
          finalRef.current(t);
        },
        onError: (msg, code) => {
          setState("error");
          setLastError({ msg, code });
          setInterim("");
        },
        onEnd: () => {
          // quiet close (silence / engine end without a final)
          setState((s) => (s === "starting" || s === "listening" ? "idle" : s));
          setInterim("");
        },
      });
      if (ok) setState("listening");
    },
    [disabled, supported, stopEverything]
  );

  const toggle = useCallback(() => {
    if (state === "listening" || state === "starting") {
      stopEverything();
      return;
    }
    startEngine(lang);
  }, [state, lang, startEngine, stopEverything]);

  if (!mounted || !supported) return null; // THE HONEST HIDE — no dead mic, no hydration tear

  const isInline = shape === "inline";
  const listening = state === "listening" || state === "starting";

  const micButton = (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled}
      aria-pressed={listening}
      aria-label={
        listening
          ? `Mic band karein${labelHint ? ` — ${labelHint}` : ""}`
          : `Bol kar likhein${labelHint ? ` — ${labelHint}` : ""}`
      }
      className={`shrink-0 rounded-full flex items-center justify-center transition disabled:opacity-40 ${
        isInline ? "w-9 h-9" : "w-9 h-9"
      } ${
        listening
          ? "bg-red-600 text-white shadow-md"
          : state === "error"
          ? "text-red-500 hover:bg-red-50"
          : "text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
      }`}
    >
      {listening ? (
        isInline ? (
          <Square className="w-4 h-4" fill="currentColor" />
        ) : (
          <span className="flex items-center justify-center">
            <span className="absolute w-4 h-4 rounded-full bg-white/90 animate-ping opacity-60" />
            <Mic className="w-[18px] h-[18px] relative" />
          </span>
        )
      ) : state === "error" ? (
        <MicOff className="w-[18px] h-[18px]" />
      ) : (
        <Mic className="w-[18px] h-[18px]" />
      )}
    </button>
  );

  if (isInline) {
    return (
      <span className="relative inline-flex items-center">
        {micButton}
        {listening && (
          <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-red-600 animate-ping pointer-events-none" />
        )}
        {state === "error" && lastError && (
          <span
            className="absolute bottom-full mb-2 left-0 z-40 w-64 rounded-xl border border-red-200 bg-white px-3 py-2 text-[11.5px] text-red-800 shadow-xl"
            role="alert"
          >
            {lastError.msg}
            <button
              onClick={() => {
                setLastError(null);
                setState("idle");
              }}
              className="ml-2 font-bold underline"
            >
              theek
            </button>
          </span>
        )}
      </span>
    );
  }

  // THE COMPOSER SHAPE — the mic rides inside the input shell; the
  // listening card floats above it, never covering the transcript flow.
  return (
    <span className="relative inline-flex items-center">
      {micButton}

      {listening && (
        <div
          className="absolute bottom-full mb-2 left-0 z-40 w-[min(320px,78vw)] rounded-2xl border border-zinc-200 bg-white shadow-xl px-3.5 py-3 animate-pop-in"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 mb-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
            <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
              {state === "starting" ? "Mic khul raha hai…" : "Sun raha hoon…"}
            </span>
            <span className="ml-auto text-[11px] text-zinc-400">{langLabel(lang)}</span>
          </div>
          <p className={`text-[13.5px] leading-snug min-h-[20px] ${interim ? "text-zinc-900 font-medium" : "text-zinc-400"}`}>
            {interim || "Boliye — Golu sun raha hai…"}
          </p>
          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
            {VOICE_LANGS.map((l) => (
              <button
                key={l.key}
                onClick={() => {
                  if (lang === l.key) return;
                  pickedRef.current = true;
                  // a live switch: close the old tongue, reopen with the new
                  engineRef.current?.stop();
                  engineRef.current = null;
                  setLang(l.key);
                  window.setTimeout(() => startEngine(l.key), 150);
                }}
                aria-pressed={lang === l.key}
                className={`h-8 px-2.5 rounded-full border text-[11.5px] font-bold transition ${
                  lang === l.key
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-200 text-zinc-600 hover:border-zinc-400"
                }`}
              >
                {l.label}
              </button>
            ))}
            <button
              onClick={stopEverything}
              className="ml-auto h-8 px-3 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11.5px] font-bold transition"
            >
              Band karein
            </button>
          </div>
          <p className="mt-2 text-[10.5px] text-zinc-400 leading-snug">
            Poora text bolein — ya boliye "bhej do", "naya chat", "madad", "settings kholen".
          </p>
        </div>
      )}

      {state === "error" && lastError && (
        <div
          className="absolute bottom-full mb-2 left-0 z-40 w-[min(320px,78vw)] rounded-2xl border border-red-200 bg-white shadow-xl px-3.5 py-3 animate-pop-in"
          role="alert"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <p className="flex-1 text-[12.5px] leading-snug text-red-800 font-medium">
              {lastError.msg}
            </p>
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              onClick={() => {
                setLastError(null);
                setState("idle");
                startEngine(lang);
              }}
              className="h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold transition"
            >
              Dobara koshish
            </button>
            <button
              onClick={() => {
                setLastError(null);
                setState("idle");
              }}
              className="h-8 px-3 rounded-full border border-zinc-200 text-zinc-500 text-[11.5px] font-bold transition"
            >
              Baad mein
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
