"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Volume2 } from "@/components/icons";
import { isSpeaking, speak, stopSpeaking, voiceTtsSupported } from "@/lib/voice";

/**
 * VoiceSpeakButton — QUILL'S VOICE, READABLE (#73). A quiet speaker beside
 * the copy button on every Quill reply: tap to hear the reply read aloud,
 * tap again to stop. Elder-first voice sizing (44px target), honest when
 * the device cannot speak (Firefox without voices renders nothing — never
 * a dead button). Auto-speak (the Settings toggle) calls the same speak().
 */
export default function VoiceSpeakButton({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  const supported = voiceTtsSupported();
  // THE HYDRATION LAW (same as VoiceMic): window reads wait for mount —
  // SSR and client-first-render must agree or React #418 tears the page.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [speaking, setSpeaking] = useState(false);
  const tokenRef = useRef(0);

  useEffect(() => {
    // Unmount discipline: leaving the chat must silence the voice.
    return () => {
      if (tokenRef.current) {
        tokenRef.current = 0;
        stopSpeaking();
      }
    };
  }, []);

  const toggle = useCallback(() => {
    if (isSpeaking()) {
      tokenRef.current = 0;
      setSpeaking(false);
      stopSpeaking();
      return;
    }
    const ok = speak(text);
    if (!ok) return;
    tokenRef.current = 1;
    setSpeaking(true);
    // the engine clears its own token on end/error; poll for the quiet flip
    const t = window.setInterval(() => {
      if (!isSpeaking()) {
        window.clearInterval(t);
        setSpeaking(false);
        tokenRef.current = 0;
      }
    }, 250);
  }, [text]);

  if (!mounted || !supported || !text.trim()) return null;

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={speaking}
      aria-label={speaking ? "Awaaz band karein" : "Quill ki baat sun kar samjhein"}
      title={speaking ? "Awaaz band karein" : "Quill ki baat sun kar samjhein"}
      className={`w-8 h-8 rounded-full flex items-center justify-center transition ${
        speaking
          ? "bg-emerald-600 text-white"
          : "text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
      } ${className}`}
    >
      <Volume2 className="w-[15px] h-[15px]" />
    </button>
  );
}
