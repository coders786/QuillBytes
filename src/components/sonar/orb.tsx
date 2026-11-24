"use client";

import { motion } from "framer-motion";
import { Mic, Ear, Brain, Volume2, MicOff, Loader2 } from "lucide-react";
import type { LivePhase } from "@/hooks/use-sonar-live";

const PHASE_META: Record<
  LivePhase,
  { label: string; color: string; ring: string; icon: typeof Mic; spin?: boolean }
> = {
  idle: { label: "Ready", color: "bg-neutral-400", ring: "ring-neutral-300", icon: Mic },
  opening_mic: { label: "Mic khul raha hai...", color: "bg-neutral-500", ring: "ring-neutral-300", icon: Loader2, spin: true },
  listening: { label: "Sun raha hoon...", color: "bg-emerald-500", ring: "ring-emerald-300", icon: Ear },
  thinking: { label: "Soch aur kaam kar raha hoon...", color: "bg-amber-500", ring: "ring-amber-300", icon: Brain, spin: true },
  speaking: { label: "Bol raha hoon...", color: "bg-neutral-900", ring: "ring-neutral-400", icon: Volume2 },
  mic_error: { label: "Mic nahi khula", color: "bg-red-500", ring: "ring-red-300", icon: MicOff },
  error: { label: "Ruk gaya", color: "bg-red-500", ring: "ring-red-300", icon: MicOff },
};

export function Orb({
  phase,
  level,
  onTap,
}: {
  phase: LivePhase;
  level: number;
  onTap: () => void;
}) {
  const meta = PHASE_META[phase];
  const Icon = meta.icon;
  const busy = phase === "thinking" || phase === "speaking";
  const scale = phase === "listening" ? 1 + Math.min(level * 1.6, 0.45) : 1;

  return (
    <button
      onClick={onTap}
      aria-label={`Golu Live: ${meta.label}. Tap for start/stop.`}
      className="relative mx-auto flex h-44 w-44 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
    >
      {/* pulse rings */}
      {(phase === "listening" || phase === "speaking" || phase === "opening_mic") && (
        <>
          <span
            className={`absolute inset-0 rounded-full ${meta.ring} opacity-40 animate-ping`}
            style={{ animationDuration: phase === "listening" ? "1.8s" : "2.6s" }}
          />
          <span
            className={`absolute -inset-4 rounded-full ${meta.ring} opacity-20 animate-ping`}
            style={{ animationDuration: phase === "listening" ? "2.6s" : "3.4s" }}
          />
        </>
      )}
      <motion.span
        className={`absolute inset-2 rounded-full ${meta.color} shadow-lg`}
        animate={{
          scale: busy ? [1, 1.06, 1] : scale,
          transition: {
            duration: busy ? 1.1 : 0.12,
            repeat: busy ? Infinity : 0,
            ease: "easeInOut",
          },
        }}
      />
      <span className="relative z-10 flex h-24 w-24 items-center justify-center rounded-full bg-white/90 shadow-inner">
        <Icon
          className={`h-10 w-10 ${meta.spin ? "animate-spin" : ""} ${
            phase === "listening" || phase === "opening_mic"
              ? "text-emerald-600"
              : phase === "mic_error" || phase === "error"
                ? "text-red-600"
                : "text-neutral-800"
          }`}
          aria-hidden
        />
      </span>
      <span className="sr-only">{meta.label}</span>
    </button>
  );
}

export function PhaseLabel({ phase }: { phase: LivePhase }) {
  return (
    <p
      className="text-center text-base font-medium text-neutral-700 min-h-6"
      aria-live="polite"
    >
      {PHASE_META[phase].label}
    </p>
  );
}
