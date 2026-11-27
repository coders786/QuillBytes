"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Square, ShieldAlert } from "@/components/icons";
import { matchVoiceCommand, type VoiceCommand } from "@/lib/voice";
import { getHeaders } from "@/lib/api";
import {
  micCaptureSupported,
  startMicCapture,
  transcribeClip,
  type MicCaptureHandle,
} from "@/lib/mic";

/**
 * VoiceMic — THE WORKING MIC (#77). One component, two shapes:
 * - the COMPOSER shape: a 40px mic inside the input shell with a calm
 *   listening card above (live VU proof, the words landing as text);
 * - the INLINE shape (onboarding text questions): a small mic beside the
 *   input that dictates straight into it.
 *
 * THE RELAY THAT FIXED THE DEAD MIC (user, all devices: "mic is not
 * sending voice to internet"): the browser's SpeechRecognition sent every
 * word to Google's speech servers and died on the teacher's network. The
 * clip now goes to OUR backend (/api/voice/transcribe) where Gemini
 * transcribes it and AUTO-DETECTS the tongue — no language chips, no
 * picker, "general mic ai" behavior. The teacher speaks; words appear.
 *
 * THE CALM CARD (user mandate: the bar was overwhelming): no command
 * hint wall, no tongue chips — one red dot, one line of state, one live
 * level bar, one stop button. Errors fix themselves: the card clears on
 * its own (the lingering-card lesson, found live in the browser loop —
 * an old error sheet blocked the tiles' taps).
 *
 * THE #64 LESSON, HONORED: unsupported browsers render NO mic at all; a
 * denied permission renders the fix, not a broken promise; a final phrase
 * lands and the mic closes itself.
 */

export interface VoiceMicProps {
  /** Where a settled phrase lands (composer text, onboarding input). */
  onFinal: (text: string) => void;
  /** An exact-match command fired — the page executes the function. */
  onCommand?: (cmd: VoiceCommand) => void;
  /** Kept for call-site compatibility — the tongue is auto-detected now. */
  medium?: string | null;
  /** INLINE = small, beside a text input; COMPOSER = full card. */
  shape?: "composer" | "inline";
  disabled?: boolean;
  /** Extra context for the aria labels ("naam bolein" etc.). */
  labelHint?: string;
}

type MicState = "idle" | "starting" | "listening" | "uploading" | "error";

const ERROR_AUTOCLEAR_MS = 6500;

export default function VoiceMic({
  onFinal,
  onCommand,
  shape = "composer",
  disabled,
  labelHint,
}: VoiceMicProps) {
  // THE HONEST HIDE: the capture stack reads window — SSR must see exactly
  // what the client's FIRST render sees (no mic), the mic mounts after
  // hydrate (the React #418 lesson).
  const [mounted, setMounted] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setMounted(true);
    setSupported(micCaptureSupported());
  }, []);
  const [state, setState] = useState<MicState>("idle");
  const [lastError, setLastError] = useState<{ msg: string; code: string } | null>(null);
  const [level, setLevel] = useState(0);
  const [secs, setSecs] = useState(0);
  const handleRef = useRef<MicCaptureHandle | null>(null);
  const clockRef = useRef(0);
  const finalRef = useRef(onFinal);
  finalRef.current = onFinal;
  const cmdRef = useRef(onCommand);
  cmdRef.current = onCommand;
  const errorTimerRef = useRef(0);

  const clearErrorTimer = () => {
    if (errorTimerRef.current) {
      window.clearTimeout(errorTimerRef.current);
      errorTimerRef.current = 0;
    }
  };

  useEffect(() => {
    return () => {
      handleRef.current?.abort();
      handleRef.current = null;
      clearErrorTimer();
      if (clockRef.current) {
        window.clearInterval(clockRef.current);
        clockRef.current = 0;
      }
    };
  }, []);

  const showError = useCallback((msg: string, code: string) => {
    setState("error");
    setLastError({ msg, code });
    setLevel(0);
    clearErrorTimer();
    // THE SELF-CLEARING ERROR: the card leaves the stage on its own —
    // a failure never parks itself over the content and eats taps
    // (found live: the lingering sheet blocked the essentials tiles).
    errorTimerRef.current = window.setTimeout(() => {
      setLastError(null);
      setState((s) => (s === "error" ? "idle" : s));
    }, ERROR_AUTOCLEAR_MS);
  }, []);

  const stopEverything = useCallback(() => {
    handleRef.current?.stop();
  }, []);

  const startEngine = useCallback(() => {
    if (disabled || !supported) return;
    clearErrorTimer();
    setLastError(null);
    setLevel(0);
    setSecs(0);
    setState("starting");
    const started = (ok: boolean) => {
      if (!ok) return;
      setState("listening");
      // THE QUIET CLOCK: a soft count so a long pause still feels alive.
      const t0 = Date.now();
      if (clockRef.current) window.clearInterval(clockRef.current);
      clockRef.current = window.setInterval(() => {
        setSecs(Math.floor((Date.now() - t0) / 1000));
      }, 1000);
    };
    startMicCapture({
      maxMs: 20_000,
      onLevel: (v) => setLevel(v),
      onError: (msg, code) => {
        if (clockRef.current) {
          window.clearInterval(clockRef.current);
          clockRef.current = 0;
        }
        showError(msg, code);
      },
      onClip: (blob, mime) => {
        if (clockRef.current) {
          window.clearInterval(clockRef.current);
          clockRef.current = 0;
        }
        setState("uploading");
        setLevel(0);
        transcribeClip(blob, mime, getHeaders())
          .then(({ text }) => {
            setState("idle");
            const cmd = matchVoiceCommand(text);
            if (cmd) {
              if (cmd !== "stop") cmdRef.current?.(cmd);
              return; // a command speaks nothing into the composer
            }
            finalRef.current(text);
          })
          .catch((e: Error) => {
            const m = String(e?.message || "");
            showError(
              m.includes("empty-transcript")
                ? "Aap ki baat samajh nahi aayi — thora qareeb bol kar dobara dabayein."
                : m.includes("Failed to fetch") || m.includes("NetworkError")
                ? "Mic clip server tak nahi pahunchi — net check kar ke dobara koshish karein."
                : m || "Transcription failed — dobara koshish karein.",
              "transcribe"
            );
          });
      },
    })
      .then((handle) => {
        handleRef.current = handle;
        started(true);
      })
      .catch(() => {
        /* the honest error card is already up — start() threw after onError */
        handleRef.current = null;
      });
  }, [disabled, supported, showError]);

  const toggle = useCallback(() => {
    if (state === "listening" || state === "starting") {
      stopEverything();
      return;
    }
    if (state === "error") {
      setLastError(null);
      setState("idle");
      startEngine();
      return;
    }
    startEngine();
  }, [state, startEngine, stopEverything]);

  if (!mounted || !supported) return null; // THE HONEST HIDE — no dead mic, no hydration tear

  const isInline = shape === "inline";
  const busy = state === "listening" || state === "starting";
  const uploading = state === "uploading";

  const micButton = (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled}
      aria-pressed={busy || uploading}
      aria-label={
        busy
          ? `Mic band karein${labelHint ? ` — ${labelHint}` : ""}`
          : `Bol kar likhein${labelHint ? ` — ${labelHint}` : ""}`
      }
      className={`shrink-0 rounded-full flex items-center justify-center transition disabled:opacity-40 ${
        isInline ? "w-9 h-9" : "w-9 h-9"
      } ${
        busy
          ? "bg-red-600 text-white shadow-md"
          : uploading
          ? "bg-zinc-900 text-white"
          : state === "error"
          ? "text-red-500 hover:bg-red-50"
          : "text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
      }`}
    >
      {busy ? (
        isInline ? (
          <Square className="w-4 h-4" fill="currentColor" />
        ) : (
          <span className="flex items-center justify-center">
            <span className="absolute w-4 h-4 rounded-full bg-white/90 animate-ping opacity-60" />
            <Mic className="w-[18px] h-[18px] relative" />
          </span>
        )
      ) : uploading ? (
        <span className="w-[15px] h-[15px] border-2 border-white/40 border-t-white rounded-full animate-spin" />
      ) : state === "error" ? (
        <MicOff className="w-[18px] h-[18px]" />
      ) : (
        <Mic className="w-[18px] h-[18px]" />
      )}
    </button>
  );

  const errorCard = state === "error" && lastError && (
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
            clearErrorTimer();
            setLastError(null);
            setState("idle");
            startEngine();
          }}
          className="h-8 px-3 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold transition"
        >
          Dobara koshish
        </button>
        <button
          onClick={() => {
            clearErrorTimer();
            setLastError(null);
            setState("idle");
          }}
          className="h-8 px-3 rounded-full border border-zinc-200 text-zinc-500 text-[11.5px] font-bold transition"
        >
          Theek hai
        </button>
      </div>
    </div>
  );

  if (isInline) {
    return (
      <span className="relative inline-flex items-center">
        {micButton}
        {busy && (
          <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-red-600 animate-ping pointer-events-none" />
        )}
        {errorCard}
      </span>
    );
  }

  // THE COMPOSER SHAPE — the mic rides inside the input shell; the calm
  // card floats above it and is GONE the moment it is done or dismissed.
  return (
    <span className="relative inline-flex items-center">
      {micButton}

      {(busy || uploading) && (
        <div
          className="absolute bottom-full mb-2 left-0 z-40 w-[min(300px,78vw)] rounded-2xl border border-zinc-200 bg-white shadow-xl px-3.5 py-3 animate-pop-in"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 mb-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                uploading ? "bg-zinc-900 animate-pulse" : "bg-red-600 animate-pulse"
              }`}
            />
            <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
              {uploading
                ? "Samajh raha hoon…"
                : state === "starting"
                ? "Mic khul raha hai…"
                : "Sun raha hoon…"}
            </span>
            {!uploading && secs > 0 && (
              <span className="ml-auto text-[11px] text-zinc-400 tabular-nums">
                {secs}s
              </span>
            )}
          </div>
          {/* THE LIVE PROOF — the mic's own loudness, painted by one rAF:
              a moving bar means the ears are truly open, no fake spinner. */}
          {!uploading && (
            <div className="h-1.5 rounded-full bg-zinc-100 overflow-hidden" aria-hidden>
              <div
                className="h-full rounded-full bg-red-500/80 transition-[width] duration-100"
                style={{ width: `${Math.round(6 + level * 94)}%` }}
              />
            </div>
          )}
          <div className="mt-2.5 flex items-center gap-2">
            {!uploading ? (
              <button
                onClick={stopEverything}
                className="h-8 px-3.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-[11.5px] font-bold transition"
              >
                Poora bol diya — ab likho
              </button>
            ) : (
              <span className="text-[11.5px] text-zinc-400 font-semibold">
                Clip server par hai — do seconds ka safar…
              </span>
            )}
          </div>
          <p className="mt-2 text-[10.5px] text-zinc-400 leading-snug">
            Koi bhi zubaan bolein — Quill khud pehchan lega.
          </p>
        </div>
      )}

      {errorCard}
    </span>
  );
}
