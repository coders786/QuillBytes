"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * useVoiceRecorder — universal microphone capture for the voice era.
 *
 * The old dictation ran the browser's Web Speech API, which simply does not
 * exist on Firefox/Safari and mangled Urdu. This hook records with
 * MediaRecorder (universal) as webm/opus (mp4 on Safari); the backend's
 * Gemini ASR (/api/compose/voice/transcribe) does the listening. One
 * recording per start(); auto-caps at 60s; stop() resolves the Blob.
 */

/** Candidate mime types, most-preferred first — Chrome labels some
 * audio-only recordings video/webm; the backend accepts it on purpose. */
const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "video/webm",
  "audio/mp4",
];

const MAX_SECONDS = 60;

export interface UseVoiceRecorder {
  /** MediaRecorder + getUserMedia exist (virtually every browser). */
  supported: boolean;
  recording: boolean;
  /** Seconds since the current recording started. */
  elapsed: number;
  /** Begin capturing. Rejects with a friendly Error when the mic is
   *  blocked or the browser refuses — callers surface it verbatim. */
  start: () => Promise<void>;
  /** Stop and resolve the recording (null when nothing was captured). */
  stop: () => Promise<Blob | null>;
  /** Drop the current recording without resolving anything. */
  cancel: () => void;
}

export function useVoiceRecorder(): UseVoiceRecorder {
  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  /** The pending stop() resolver — the recorder's onstop settles it. */
  const resolveRef = useRef<((blob: Blob | null) => void) | null>(null);

  // Detect after mount so SSR output matches the first client render.
  useEffect(() => {
    const hasMedia =
      typeof navigator !== "undefined" &&
      !!navigator.mediaDevices?.getUserMedia;
    setSupported(hasMedia && typeof window.MediaRecorder !== "undefined");
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const teardownStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    const resolve = resolveRef.current;
    resolveRef.current = null;
    chunksRef.current = [];
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.stop();
      } catch {
        /* already dead */
      }
    }
    teardownStream();
    if (resolve) resolve(null);
    setRecording(false);
    setElapsed(0);
  }, [clearTimer, teardownStream]);

  const stop = useCallback((): Promise<Blob | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      cancel();
      return Promise.resolve(null);
    }
    return new Promise<Blob | null>((resolve) => {
      resolveRef.current = resolve;
      try {
        recorder.stop(); // -> onstop below
      } catch {
        resolveRef.current = null;
        cancel();
        resolve(null);
      }
    });
  }, [cancel]);

  const start = useCallback(async (): Promise<void> => {
    if (recorderRef.current) return; // already recording
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof window.MediaRecorder === "undefined"
    ) {
      throw new Error("This browser can't record — type instead");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error("Microphone blocked — allow it in the browser");
    }
    const mime =
      MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) || "";
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error("This browser can't record — type instead");
    }
    streamRef.current = stream;
    recorderRef.current = recorder;
    chunksRef.current = [];

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      clearTimer();
      teardownStream();
      const type = recorder.mimeType || mime || "audio/webm";
      const blob = chunksRef.current.length
        ? new Blob(chunksRef.current, { type })
        : null;
      chunksRef.current = [];
      recorderRef.current = null;
      const resolve = resolveRef.current;
      resolveRef.current = null;
      setRecording(false);
      setElapsed(0);
      if (resolve) resolve(blob && blob.size > 0 ? blob : null);
    };

    recorder.start();
    setRecording(true);
    setElapsed(0);
    clearTimer();
    timerRef.current = window.setInterval(() => {
      setElapsed((s) => {
        if (s + 1 >= MAX_SECONDS) {
          // Hard cap — resolve through the same stop() path.
          void stop();
          return s + 1;
        }
        return s + 1;
      });
    }, 1000);
  }, [clearTimer, stop, teardownStream]);

  // Unmount hygiene: kill the stream + timer; abort the recorder.
  useEffect(() => {
    return () => {
      clearTimer();
      const recorder = recorderRef.current;
      recorderRef.current = null;
      const resolve = resolveRef.current;
      resolveRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.onstop = null;
          recorder.stop();
        } catch {
          /* already dead */
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (resolve) resolve(null);
    };
  }, [clearTimer]);

  return { supported, recording, elapsed, start, stop, cancel };
}

/** A Blob as a data: URL (the backend's ASR wire format). */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("could not read the recording"));
    reader.readAsDataURL(blob);
  });
}
