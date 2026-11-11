"use client";

/**
 * useDictation — the FIXED dictation for the chat composer.
 *
 * Why the rewrite (user mandate: "fix the Dictation"): the old hook ran the
 * browser's Web Speech API — which does not exist on Firefox/Safari, spoke
 * en-US by default and mangled Urdu. The new path records with MediaRecorder
 * (universal) and transcribes through the backend's Gemini ASR
 * (/api/compose/voice/transcribe): Sindhi, Urdu, Roman Urdu and English,
 * verbatim, in the script it was spoken. Works on every modern browser.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeAudio } from "@/lib/api";
import { blobToDataUrl, useVoiceRecorder } from "@/hooks/useVoiceRecorder";

const ERROR_DEFAULT = "Voice hiccup — thori dair baad koshish karein (try again)";

export interface UseDictation {
  supported: boolean;
  listening: boolean;
  /** Transcribing the finished recording (the Gemini round-trip). */
  busy: boolean;
  /** Seconds recorded so far — the honest live indicator. */
  elapsed: number;
  /** Kept for compat — the recorder path has no live interim text. */
  interim: string;
  /** Last friendly error line; cleared on the next start(). */
  lastError: string | null;
  start: () => void;
  stop: () => void; // commits the transcript via onFinal
  toggle: () => void;
}

export function useDictation(
  onFinal: (text: string) => void,
  opts?: { lang?: string },
): UseDictation {
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const onFinalRef = useRef(onFinal);
  const optsRef = useRef(opts);
  useEffect(() => {
    onFinalRef.current = onFinal;
    optsRef.current = opts;
  });

  const recorder = useVoiceRecorder();

  const stop = useCallback(() => {
    if (!recorder.recording) return;
    void (async () => {
      const blob = await recorder.stop();
      if (!blob) return; // cancelled / empty — nothing to transcribe
      setBusy(true);
      setLastError(null);
      try {
        const dataUrl = await blobToDataUrl(blob);
        const text = await transcribeAudio(
          dataUrl,
          optsRef.current?.lang || "auto",
        );
        if (text) onFinalRef.current(text);
        else setLastError("Kuch sunai nahi diya — try again (nothing was heard)");
      } catch (e) {
        setLastError(
          e instanceof Error && e.message
            ? e.message
            : ERROR_DEFAULT,
        );
      } finally {
        setBusy(false);
      }
    })();
  }, [recorder]);

  const start = useCallback(() => {
    if (recorder.recording || busy) return;
    setLastError(null);
    void recorder.start().catch((e: unknown) => {
      setLastError(
        e instanceof Error && e.message ? e.message : ERROR_DEFAULT,
      );
    });
  }, [recorder, busy]);

  const toggle = useCallback(() => {
    if (recorder.recording) stop();
    else start();
  }, [recorder.recording, start, stop]);

  return {
    supported: recorder.supported,
    listening: recorder.recording,
    busy,
    elapsed: recorder.elapsed,
    interim: "",
    lastError,
    start,
    stop,
    toggle,
  };
}
