"use client";

import { useEffect, useRef, useState } from "react";
import Mascot, { celLight, type MascotMood } from "@/components/chat/Mascot";
import { useVoiceState, voiceAmplitude, type VoicePhase } from "@/lib/voice/store";

/**
 * GoluCel — THE FLOATING 2D CEL-SHADED MASCOT.
 *
 * USER MANDATE (v4): "render a 2D cel shaded golu."
 *
 * The floating presence of the overhaul stays — Golu hovers above the
 * composer, drops in from above slightly enlarged when the session opens,
 * breathes between resting and live — but the orb is now a hand-inked,
 * cel-shaded 2D drawing (Mascot v4): flat tone zones with hard terminators,
 * a bold ink outline, a hard anime glint. No WebGL, no 3D — pure cels.
 *
 * The physical world still answers him, in 2D language:
 *   - Device tilt / desktop pointer sweep the LIGHT: the lit zone, the
 *     shadow and the specular glint slide across the ink, so the flat
 *     drawing tracks the room like a toon character on a real set.
 *   - Golu leans a degree or two toward the light, weightlessly.
 *   - While talking, the live DSP amplitude ripples the silhouette and
 *     the cel zones ride along (voiceAmplitude, same contract).
 *
 * Session flow unchanged: the resting Golu is the wake button; while live
 * he is pure presence (no accidental pokes — the composer's voice mark
 * ends the session).
 */

const GOLO_CEL_CSS = `
  @keyframes sd-golu-cel-drop {
    0%   { transform: translateY(-32vh) scale(0.92); opacity: 0; }
    22%  { opacity: 1; }
    78%  { transform: translateY(4px) scale(1.05); opacity: 1; }
    100% { transform: translateY(0) scale(1); opacity: 1; }
  }
  @keyframes sd-golu-cel-fade-in {
    from { opacity: 0; transform: translateY(-6px); }
    to   { opacity: 1; transform: translateY(0); }
  }
  .sd-golu-cel-drop { animation: sd-golu-cel-drop 760ms cubic-bezier(0.22, 1, 0.36, 1) both; }
  .sd-golu-cel-wake { animation: sd-golu-cel-fade-in 300ms ease-out both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-golu-cel-drop { animation: sd-golu-cel-fade-in 220ms ease-out both; }
  }
`;

/* The device tilt + pointer, shared into the light driver. */
const lightInput = {
  hasTilt: false,
  gamma: 0,
  px: 0,
};

function onOrientation(e: DeviceOrientationEvent) {
  if (e.gamma == null) return;
  lightInput.hasTilt = true;
  lightInput.gamma = e.gamma;
}

/** One-time iOS gesture-gated permission — called inside the voice tap.
 *  The cel light tracking wakes with the voice. */
export async function requestTiltPermission(): Promise<void> {
  try {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    if (DOE && typeof DOE.requestPermission === "function") {
      const res = await DOE.requestPermission();
      if (res === "granted") window.addEventListener("deviceorientation", onOrientation);
    } else if ("DeviceOrientationEvent" in window) {
      window.addEventListener("deviceorientation", onOrientation);
    }
  } catch {
    /* no tilt — pointer parallax still carries the light */
  }
}

/* VoicePhase → MascotMood. "hearing" (the teacher speaking right now)
   rides the listening cel: rings out, field lively. */
const PHASE_MOOD: Record<VoicePhase, MascotMood> = {
  off: "idle",
  starting: "thinking",
  listening: "listening",
  hearing: "listening",
  thinking: "thinking",
  talking: "talking",
};

const PHASE_LINE: Record<VoicePhase, string> = {
  off: "",
  starting: "Waking Golu…",
  listening: "Golu is listening — just talk",
  hearing: "…",
  thinking: "Thinking…",
  talking: "Golu is speaking — barge in any time",
};

export default function GoluCel({
  onWake,
}: {
  /** Tapping the resting Golu opens the hands-free session. */
  onWake: () => void;
}) {
  const { phase, heard, error, notedSeq } = useVoiceState();
  const active = phase !== "off";
  const [mounted, setMounted] = useState(false);
  const [entrance, setEntrance] = useState(false);
  const [noted, setNoted] = useState(false);
  const leanRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => setMounted(true), []);

  // THE ENTRANCE — taken from above, dropped to below, slightly enlarged.
  useEffect(() => {
    if (active) setEntrance(true);
  }, [active]);

  // THE NOTED WHISPER — a 1.6s non-interactive pill every time the silent
  // extractor quietly grows the document state. Zero-UI: no card, no
  // modal, no click — it appears and leaves on its own.
  useEffect(() => {
    if (!notedSeq) return;
    setNoted(true);
    const id = window.setTimeout(() => setNoted(false), 1600);
    return () => window.clearTimeout(id);
  }, [notedSeq]);

  // Desktop pointer parallax — the light follows the cursor's side.
  useEffect(() => {
    if (!mounted) return;
    const onMove = (e: PointerEvent) => {
      lightInput.px = (e.clientX / window.innerWidth) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [mounted]);

  // THE LIGHT LOOP — one rAF drives celLight (read inside the mascot's
  // own loop) and the weightless lean. No React renders per frame.
  useEffect(() => {
    if (!mounted) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let rafId = 0;
    let cur = 0;
    const tick = () => {
      const tilt = lightInput.hasTilt ? lightInput.gamma / 40 : 0;
      const target = Math.max(-1, Math.min(1, tilt + lightInput.px * 0.55));
      cur += (target - cur) * 0.07;
      celLight.current = cur;
      if (leanRef.current) {
        leanRef.current.style.transform = `rotate(${(cur * 2.4).toFixed(2)}deg)`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [mounted]);

  const size = active ? 176 : 108;

  return (
    <div
      className={`pointer-events-none absolute inset-x-0 z-30 flex flex-col items-center ${
        active ? "bottom-[calc(100%+4px)]" : "bottom-[calc(100%-4px)]"
      }`}
      aria-live="polite"
    >
      <style>{GOLO_CEL_CSS}</style>

      {/* THE FLOATING CEL — hand-inked Golu; only the CSS size breathes
          between resting and live. */}
      <div
        className={`${entrance ? "sd-golu-cel-drop" : ""} relative`}
        style={{
          width: size,
          height: size,
          transition:
            "width 560ms cubic-bezier(0.22,1,0.36,1), height 560ms cubic-bezier(0.22,1,0.36,1)",
        }}
        onAnimationEnd={() => setEntrance(false)}
      >
        <div ref={leanRef} className="h-full w-full will-change-transform">
          <Mascot
            state={PHASE_MOOD[phase]}
            size={size}
            amplitudeRef={voiceAmplitude}
            label="Golu"
          />
        </div>

        {/* The resting Golu is the wake button — the always-there door to
            hands-free. While live he is pure presence (no accidental
            pokes; the composer's voice mark ends the session). */}
        {!active && (
          <button
            type="button"
            onClick={onWake}
            className="pointer-events-auto absolute inset-0 rounded-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
            title="Speak hands-free — Golu listens and talks back"
            aria-label="Speak hands-free with Golu"
          />
        )}
      </div>

      {/* THE ONE QUIET LINE — phase, then the teacher's words as heard. */}
      {active && !error && (
        <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-zinc-500 leading-tight max-w-[86vw] sm:max-w-sm">
          {heard && (phase === "hearing" || phase === "thinking" || phase === "talking")
            ? heard.length > 72
              ? `${heard.slice(0, 72)}…`
              : heard
            : PHASE_LINE[phase]}
        </p>
      )}

      {error && (
        <p className="mt-0.5 px-3 text-center text-[11.5px] font-semibold text-red-600 leading-tight max-w-[86vw] sm:max-w-sm">
          {error}
        </p>
      )}

      {/* THE NOTED WHISPER — the invisible auto-fill's only trace. */}
      {noted && (
        <span className="mt-1 px-2.5 py-1 rounded-full bg-zinc-900/85 text-white text-[10.5px] font-bold shadow-sm sd-golu-cel-wake">
          Noted quietly
        </span>
      )}
    </div>
  );
}
