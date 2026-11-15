"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Square, X } from "lucide-react";
import Mascot from "@/components/chat/Mascot";
import GoluVoiceIcon from "@/components/chat/GoluVoiceIcon";
import { blobToDataUrl, useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { transcribeAudio } from "@/lib/api";

/**
 * VoiceGolu — THE FLOATING VOICE (user mandate, 2026-11-16):
 * "completely rework the speaker, don't transition to another screen ever —
 * for mic use a floating Golu, taken from above to below and slightly
 * enlarged."
 *
 * The old speaker was a full-screen takeover (a different screen — exactly
 * what the mandate bans). Now tapping speak ANYWHERE drops Golu himself out
 * of the sky: he floats down from the top of the screen, lands right above
 * the composer slightly enlarged, and listens — while the whole chat stays
 * exactly where it is, fully visible and usable behind him. No backdrop, no
 * route, no takeover: the mic is an input method, not a mode.
 *
 * One recording per landing: stop (or the 60s cap) sends the blob to the
 * backend's Gemini ASR and the words land in the composer as a DRAFT —
 * Send stays the teacher's decision. Golu then floats back up. Errors are
 * one quiet line that leaves on its own (the quiet-exit mandate).
 */

const VOICE_CSS = `
  /* THE DROP: Golu enters from above the sky and settles, slightly enlarged */
  @keyframes sd-vgolu-drop {
    0%   { transform: translateY(-56vh) scale(0.9); opacity: 0; }
    25%  { opacity: 1; }
    100% { transform: translateY(0) scale(1.08); opacity: 1; }
  }
  /* THE RISE: he floats back up when the words are down */
  @keyframes sd-vgolu-rise {
    0%   { transform: translateY(0) scale(1.08); opacity: 1; }
    100% { transform: translateY(-46vh) scale(0.9); opacity: 0; }
  }
  @keyframes sd-vgolu-fade-in {
    from { opacity: 0; }
    to   { opacity: 1; }
  }
  @keyframes sd-vgolu-fade-out {
    from { opacity: 1; }
    to   { opacity: 0; }
  }
  .sd-vgolu-anim { animation: sd-vgolu-drop 740ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  .sd-vgolu-out  { animation: sd-vgolu-rise 320ms cubic-bezier(0.55, 0, 0.8, 0.4) both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-vgolu-anim { animation: sd-vgolu-fade-in 200ms ease-out both; }
    .sd-vgolu-out  { animation: sd-vgolu-fade-out 160ms ease-in both; }
  }
`;

type Mood = "idle" | "listening" | "thinking" | "talking";

export default function VoiceGolu({
  lang,
  onTranscribed,
  onClose,
}: {
  /** The ASR language hint — the conversation's language. */
  lang: "sindhi" | "urdu" | "english";
  /** The words land in the composer as a DRAFT (Send stays the teacher's). */
  onTranscribed: (text: string) => void;
  onClose: () => void;
}) {
  const recorder = useVoiceRecorder();
  const [transcribing, setTranscribing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  const later = useCallback((ms: number, fn: () => void) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    const ids = timersRef.current;
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, []);

  /** THE RISE — play the exit once, then actually unmount. */
  const exit = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    later(330, onClose);
  }, [later, onClose]);

  // Golu starts listening the moment he lands.
  useEffect(() => {
    let alive = true;
    recorder
      .start()
      .catch((e: unknown) => {
        if (!alive) return;
        setErr(e instanceof Error && e.message ? e.message : "Voice hiccup");
        later(3200, exit);
      });
    return () => {
      alive = false;
    };
    // once per mount — the parent re-keys the component per open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Stop -> transcribe -> the composer's draft. */
  const finish = useCallback(async () => {
    if (closingRef.current || transcribing) return;
    if (!recorder.recording) return;
    const blob = await recorder.stop();
    if (closingRef.current) return;
    if (!blob) {
      setErr("Nothing was heard — bol dein dobara");
      later(2600, exit);
      return;
    }
    setTranscribing(true);
    try {
      const dataUrl = await blobToDataUrl(blob);
      const text = await transcribeAudio(dataUrl, lang);
      if (closingRef.current) return;
      if (!text.trim()) {
        setErr("Nothing was heard — bol dein dobara");
        later(2600, exit);
        return;
      }
      onTranscribed(text.trim());
      exit();
    } catch (e) {
      if (closingRef.current) return;
      setErr(
        e instanceof Error && e.message
          ? e.message
          : "Voice hiccup — please try again in a moment",
      );
      later(3200, exit);
    } finally {
      setTranscribing(false);
    }
  }, [exit, lang, later, onTranscribed, recorder, transcribing]);

  // THE 60s CAP, made useful: the recorder auto-stops at 60 and drops the
  // blob (nobody awaits its internal promise) — finish() ourselves at 58s
  // so a long thought still lands as words.
  useEffect(() => {
    if (recorder.recording && recorder.elapsed >= 58) void finish();
  }, [recorder.recording, recorder.elapsed, finish]);

  const cancel = useCallback(() => {
    recorder.cancel();
    exit();
  }, [exit, recorder]);

  const mood: Mood = recorder.recording
    ? "listening"
    : transcribing
    ? "thinking"
    : "idle";

  return (
    <div
      className="absolute z-30 left-1/2 -translate-x-1/2 bottom-[calc(100%+8px)] w-[min(92vw,330px)] pointer-events-none"
      role="dialog"
      aria-label="Golu is listening — speak now"
    >
      <style>{VOICE_CSS}</style>
      <div
        className={`pointer-events-auto relative flex flex-col items-center rounded-3xl border border-zinc-200 bg-white/95 shadow-2xl px-5 pt-3 pb-4 backdrop-blur-sm ${
          closing ? "sd-vgolu-out" : "sd-vgolu-anim"
        }`}
      >
        <button
          onClick={cancel}
          className="absolute top-1.5 right-1.5 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title="Cancel — Golu goes back up"
          aria-label="Cancel the voice capture"
        >
          <X className="w-4 h-4" />
        </button>

        <Mascot state={mood} size={112} label="Golu, listening" />

        {err ? (
          <p className="mt-1 text-center text-[12.5px] font-semibold text-red-600 leading-snug">
            {err}
          </p>
        ) : transcribing ? (
          <p className="mt-1 text-[13.5px] font-bold text-zinc-900">
            Writing it down…
          </p>
        ) : (
          <p className="mt-1 text-[13.5px] font-bold text-zinc-900" aria-live="polite">
            Golu is listening… {recorder.elapsed}s
          </p>
        )}
        {!err && (
          <p className="mt-0.5 text-[11.5px] text-zinc-500 text-center">
            Urdu, Roman Urdu or English — he writes it below
          </p>
        )}

        {!transcribing && recorder.recording && (
          <button
            onClick={() => void finish()}
            className="mt-2.5 h-10 pl-4 pr-4 rounded-full bg-zinc-900 hover:bg-zinc-700 text-white text-[12.5px] font-bold flex items-center gap-2 transition active:scale-[0.98]"
            title="Finish — Golu writes it down"
            aria-label="Finish and write it down"
          >
            <Square className="w-3.5 h-3.5" />
            Done
          </button>
        )}
        {!recorder.recording && !transcribing && err && (
          <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
            <GoluVoiceIcon className="w-3.5 h-3.5" />
            tap speak again from the composer
          </p>
        )}
      </div>
    </div>
  );
}
