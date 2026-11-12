"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSpeechUrl } from "@/lib/api";

/**
 * useTts — the mascot's VOICE + LIPSYNC.
 *
 * speak(text): fetches one spoken line from the backend's Gemini TTS
 * (/api/compose/voice/speak, WAV) and plays it; while it plays, a Web Audio
 * analyser drives `amplitudeRef` (0..1) — the Mascot reads it in its own
 * rAF loop and opens its mouth accordingly. When the engine is unreachable
 * the hook falls back to browser speechSynthesis (estimating the amplitude
 * with a gentle wave so the face still moves). One <audio> element + one
 * MediaElementSource live for the hook's lifetime (a MediaElementSource can
 * only be created once per element).
 */

const SPEECH_LANG: Record<string, string> = {
  urdu: "ur-PK",
  sindhi: "ur-PK", // sd-PK voices are rare; Urdu reads Sindhi text acceptably
  english: "en-US",
  "roman-urdu": "ur-PK",
};

/** GOLO IS A HE (user mandate: "make him male and change the voice to
 *  male"). The backend engine voice is male; this fallback picker keeps the
 *  browser speechSynthesis path male too — best-effort, because engines
 *  expose no gender metadata, so known male voice names are matched by
 *  hand (Microsoft Asad is the male Urdu voice; David/Daniel/George etc.
 *  are the common male English ones). Falls back to any same-language
 *  voice; pitch is deepened either way. */
const MALE_VOICE_HINTS =
  /(\bmale\b|asad|david|daniel|alex|george|fred|thomas|arthur|guy|christopher|eric|brian|liam|rishi|madhur|prabhat)/i;

function pickMaleVoice(langTag: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const base = (langTag || "").split("-")[0].toLowerCase();
  const same = voices.filter((v) =>
    (v.lang || "").replace("_", "-").toLowerCase().startsWith(base)
  );
  return same.find((v) => MALE_VOICE_HINTS.test(v.name)) || same[0] || null;
}

export interface UseTts {
  speaking: boolean;
  /** 0..1 live audio amplitude — feed this to the Mascot's amplitudeRef. */
  amplitudeRef: React.MutableRefObject<number>;
  /** Speak one line (truncate is the caller's job). No-op while muted. */
  speak: (text: string, language?: string) => Promise<void>;
  /** Stop the current line immediately. */
  stop: () => void;
  muted: boolean;
  setMuted: (m: boolean) => void;
}

export function useTts(): UseTts {
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);

  const amplitudeRef = useRef(0);
  const mutedRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const dataRef = useRef<Uint8Array | null>(null);
  const rafRef = useRef<number | null>(null);
  /** fallback amplitude driver (speechSynthesis has no analyser) */
  const fallbackRafRef = useRef<number | null>(null);

  /** Warm the voice list early — engines populate getVoices() lazily; the
   *  sooner it's loaded, the sooner the fallback can pick a male voice. */
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const warm = () => {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        /* not ready — the speak-time picker retries */
      }
    };
    warm();
    window.speechSynthesis.addEventListener?.("voiceschanged", warm);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", warm);
  }, []);

  useEffect(() => {
    mutedRef.current = muted;
    if (muted) stopInternal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [muted]);

  const stopFallback = useCallback(() => {
    if (fallbackRafRef.current !== null) {
      cancelAnimationFrame(fallbackRafRef.current);
      fallbackRafRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* already dead */
      }
    }
  }, []);

  const stopAnalyserLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopInternal = useCallback(() => {
    stopAnalyserLoop();
    stopFallback();
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
      } catch {
        /* already dead */
      }
    }
    amplitudeRef.current = 0;
    setSpeaking(false);
  }, [stopAnalyserLoop, stopFallback]);

  const stop = useCallback(() => stopInternal(), [stopInternal]);

  /** Attach the analyser ONCE (a MediaElementSource is single-shot). */
  const ensureGraph = useCallback(() => {
    if (typeof window === "undefined") return;
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = "auto";
    }
    if (!ctxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctx) return;
      try {
        const ctx = new Ctx();
        const source = ctx.createMediaElementSource(audioRef.current);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyser.connect(ctx.destination);
        ctxRef.current = ctx;
        analyserRef.current = analyser;
        dataRef.current = new Uint8Array(analyser.frequencyBinCount);
      } catch {
        /* no graph — the mascot still idles gracefully */
      }
    }
    void ctxRef.current?.resume().catch(() => undefined);
  }, []);

  const runAnalyserLoop = useCallback(() => {
    const analyser = analyserRef.current;
    const data = dataRef.current;
    if (!analyser || !data) return;
    const tick = () => {
      analyser.getByteFrequencyData(
        data as unknown as Uint8Array<ArrayBuffer>,
      );
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;
      // Normalize speech energy to a comfortable 0..1 mouth range.
      amplitudeRef.current = Math.min(1, avg / 90);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const runFallbackLoop = useCallback(() => {
    const t0 = performance.now();
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      // A gentle conversational wave — the face moves while it "speaks".
      amplitudeRef.current = 0.3 + 0.35 * (1 + Math.sin(t * 2 * Math.PI * 2.2)) / 2;
      fallbackRafRef.current = requestAnimationFrame(tick);
    };
    fallbackRafRef.current = requestAnimationFrame(tick);
  }, []);

  const speak = useCallback(
    async (text: string, language = "urdu") => {
      const clean = text.trim();
      if (!clean || mutedRef.current) return;
      stopInternal();
      ensureGraph();
      try {
        const url = await fetchSpeechUrl(clean.slice(0, 400), language);
        if (mutedRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        const audio = audioRef.current;
        if (!audio) throw new Error("no audio element");
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = url;
        audio.src = url;
        audio.onended = () => stopInternal();
        audio.onerror = () => stopInternal();
        setSpeaking(true);
        runAnalyserLoop();
        await audio.play();
      } catch {
        // ENGINE FALLBACK — browser speechSynthesis so the mascot never
        // goes mute (best-effort; unsupported browsers just don't speak).
        if (mutedRef.current) return;
        if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
        try {
          const langTag = SPEECH_LANG[language] || SPEECH_LANG.urdu;
          const utter = new SpeechSynthesisUtterance(clean.slice(0, 300));
          utter.lang = langTag;
          const male = pickMaleVoice(langTag);
          if (male) utter.voice = male;
          utter.pitch = 0.65; // Golu is a he — deepen whatever voice we got
          utter.rate = 0.95;
          utter.onend = () => stopInternal();
          utter.onerror = () => stopInternal();
          setSpeaking(true);
          runFallbackLoop();
          window.speechSynthesis.speak(utter);
        } catch {
          stopInternal();
        }
      }
    },
    [ensureGraph, runAnalyserLoop, runFallbackLoop, stopInternal],
  );

  // Unmount hygiene.
  useEffect(() => {
    return () => {
      stopAnalyserLoop();
      stopFallback();
      try {
        audioRef.current?.pause();
      } catch {
        /* already dead */
      }
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      void ctxRef.current?.close().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { speaking, amplitudeRef, speak, stop, muted, setMuted };
}
