"use client";

/**
 * useDictation — Web Speech API dictation for the chat composer.
 *
 * One recognition session per start(): continuous=false + interimResults=true,
 * auto-stops after a silence window and commits everything it heard through
 * onFinal (trimmed). The consumer decides where the text lands.
 *
 * Vendor types are declared locally — no @types dependency.
 */

import { useCallback, useEffect, useRef, useState } from "react";

// ---------------------------------------------------------------------------
// Minimal local vendor types (lib.dom.d.ts ships the Result pieces but not the
// recognition object itself — these cover exactly the surface we use).
// ---------------------------------------------------------------------------

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechRecognitionWindow {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

// ---------------------------------------------------------------------------
// Copy + defaults
// ---------------------------------------------------------------------------

/** One friendly line per Web Speech error code; everything else falls to default. */
const ERROR_COPY: Record<string, string> = {
  "not-allowed": "Microphone blocked — allow it in the browser",
  "no-speech": "Didn't catch that — try again",
  network: "Voice needs internet",
};
const ERROR_COPY_DEFAULT = "Voice stopped — try again";

/** Stop listening after this much silence (ms) and commit what we heard. */
const DEFAULT_SILENCE_MS = 3000;
/**
 * The UI is English, so sessions default to "en-US". Teachers may speak Sindhi —
 * pass opts.lang later (e.g. "sd-PK", or "ur-PK" where no Sindhi model exists).
 */
const DEFAULT_LANG = "en-US";

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface UseDictation {
  supported: boolean;
  listening: boolean;
  /** Live partial transcript of the current utterance. */
  interim: string;
  /** Last friendly error line; cleared on the next start(). */
  lastError: string | null;
  start: () => void;
  stop: () => void; // commits final text via onFinal
  toggle: () => void;
}

export function useDictation(
  onFinal: (text: string) => void,
  opts?: { lang?: string; silenceMs?: number },
): UseDictation {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [lastError, setLastError] = useState<string | null>(null);

  /** Latest-ref pattern: engine callbacks always call the freshest props. */
  const onFinalRef = useRef(onFinal);
  const optsRef = useRef(opts);
  useEffect(() => {
    onFinalRef.current = onFinal;
    optsRef.current = opts;
  });

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  /** Latest interim text that the engine has not finalized yet. */
  const pendingRef = useRef("");
  /** Mirror of `listening` for guard checks inside engine callbacks. */
  const listeningRef = useRef(false);

  // Detect after mount so the first client render matches SSR output (no
  // hydration mismatch on browsers without the API).
  useEffect(() => {
    const w = window as unknown as SpeechRecognitionWindow;
    setSupported(Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition));
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  /** Hand any unfinalized tail to onFinal — stop()/onend always commits. */
  const commitPending = useCallback(() => {
    const text = pendingRef.current.trim();
    pendingRef.current = "";
    if (text) onFinalRef.current(text);
  }, []);

  const stop = useCallback(() => {
    listeningRef.current = false; // we asked to stop — restarts are allowed right away
    setListening(false);
    clearSilenceTimer();
    const recognition = recognitionRef.current;
    if (recognition) {
      try {
        recognition.stop(); // engine finalizes → onresult(final) → onend
      } catch {
        // engine says it is not running — nothing to stop
      }
    }
  }, [clearSilenceTimer]);

  const start = useCallback(() => {
    if (listeningRef.current) return; // restart-guard: never start while listening
    const w = window as unknown as SpeechRecognitionWindow;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return; // unsupported — ignore silently

    setLastError(null);
    setInterim("");
    pendingRef.current = "";

    // Fresh instance per session — avoids stale/dead recognizer reuse bugs.
    const recognition = new Ctor();
    recognitionRef.current = recognition;
    recognition.lang = optsRef.current?.lang ?? DEFAULT_LANG;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    const armSilenceTimer = () => {
      clearSilenceTimer();
      const ms = optsRef.current?.silenceMs ?? DEFAULT_SILENCE_MS;
      silenceTimerRef.current = window.setTimeout(() => {
        silenceTimerRef.current = null;
        stop(); // silence → stop() → commit whatever was heard
      }, ms);
    };

    const isCurrent = () => recognitionRef.current === recognition;

    recognition.onstart = () => {
      if (!isCurrent()) return;
      listeningRef.current = true;
      setListening(true);
      armSilenceTimer(); // covers "started but never said a word"
    };

    recognition.onresult = (event) => {
      if (!isCurrent()) return;
      armSilenceTimer(); // every result resets the silence clock
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) {
          const text = transcript.trim();
          pendingRef.current = ""; // superseded by its final version
          if (text) onFinalRef.current(text);
        } else {
          interimText += transcript;
        }
      }
      pendingRef.current = interimText;
      setInterim(interimText);
    };

    recognition.onerror = (event) => {
      if (!isCurrent()) return;
      setLastError(ERROR_COPY[event.error] ?? ERROR_COPY_DEFAULT);
    };

    recognition.onend = () => {
      if (!isCurrent()) return; // superseded by a newer session — its cleanup owns state
      clearSilenceTimer();
      listeningRef.current = false;
      setListening(false);
      setInterim("");
      commitPending(); // anything the engine never finalized still counts
      recognitionRef.current = null;
    };

    try {
      recognition.start();
    } catch {
      // Browser insists it is already started — treat as a no-op.
      if (isCurrent()) recognitionRef.current = null;
    }
  }, [clearSilenceTimer, commitPending, stop]);

  const toggle = useCallback(() => {
    if (listeningRef.current) stop();
    else start();
  }, [start, stop]);

  // Unmount (also runs between React strict-mode double mounts — nothing has
  // started at that point, so this is a no-op): abort the engine, drop timers.
  useEffect(() => {
    return () => {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // already dead
        }
      }
    };
  }, []);

  return { supported, listening, interim, lastError, start, stop, toggle };
}
