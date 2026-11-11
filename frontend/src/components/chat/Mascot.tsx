"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { JSX, MutableRefObject } from "react";

/**
 * Mascot — "Ustaad", the SonarDocs owl teacher.
 *
 * One self-contained inline-SVG character that must read as a friendly,
 * bespectacled owl everywhere from 24px chat avatars to 220px voice mode.
 * Monochrome zinc palette with a single amber-500 accent (the eyes).
 *
 * Moods:
 *  - idle      gentle bob + randomized blinking + a slight head tilt
 *  - listening wide eyes + two expanding zinc pulse rings
 *  - thinking  eyes glance up-left + trailing thought dots + ~4deg tilt
 *  - talking   beak-mouth driven by live audio amplitude via rAF
 *              (ref.setAttribute only — zero React re-renders per frame),
 *              with a gentle sine fallback when the mic is silent.
 *
 * All animation CSS lives in the embedded <style> tag below (class names
 * are prefixed "sd-mascot-"); no global CSS, no Tailwind inside the SVG.
 */

export type MascotMood = "idle" | "listening" | "thinking" | "talking";

/* Zinc monochrome ramp + the single permitted amber accent. */
const ZINC_200 = "#e4e4e7";
const ZINC_300 = "#d4d4d8";
const ZINC_400 = "#a1a1aa";
const ZINC_900 = "#18181b";
const AMBER_500 = "#f59e0b";
const WHITE = "#ffffff";

const MASCOT_CSS = `
  /* idle: gentle vertical bob */
  @keyframes sd-mascot-bob {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(2px); }
  }
  .sd-mascot-bob { animation: sd-mascot-bob 3.4s ease-in-out infinite; }

  /* listening: expanding pulse rings (staggered phases) */
  @keyframes sd-mascot-ring {
    0% { transform: scale(0.86); opacity: 0.55; }
    100% { transform: scale(1.18); opacity: 0; }
  }
  .sd-mascot-ring {
    transform-box: fill-box;
    transform-origin: center;
    opacity: 0.4; /* reduced-motion rest state */
    animation: sd-mascot-ring 1.9s ease-out infinite;
  }
  .sd-mascot-ring-2 { animation-delay: -0.95s; }

  /* thinking: thought dots pulsing in sequence, head outward */
  @keyframes sd-mascot-dot {
    0%, 100% { transform: scale(0.72); opacity: 0.35; }
    50% { transform: scale(1.16); opacity: 1; }
  }
  .sd-mascot-dot {
    transform-box: fill-box;
    transform-origin: center;
    animation: sd-mascot-dot 1.4s ease-in-out infinite;
  }
  .sd-mascot-dot-1 { animation-delay: -0.44s; }
  .sd-mascot-dot-2 { animation-delay: -0.22s; }
  .sd-mascot-dot-3 { animation-delay: 0s; }

  /* blinking: squash each eye (lid) to a sliver, then reopen */
  .sd-mascot-lid {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 70ms ease-out;
  }

  /* listening: eyes slightly wider */
  .sd-mascot-eye {
    transform-box: fill-box;
    transform-origin: center;
    transition: transform 220ms ease;
  }
  .sd-mascot-eye-wide { transform: scale(1.06); }

  /* thinking: pupils glance up-and-left */
  .sd-mascot-pupil { transition: transform 240ms ease; }
  .sd-mascot-pupil-look { transform: translate(-2.6px, -3.4px); }

  /* head tilt per mood (rotates around the body's optical center) */
  .sd-mascot-tilt {
    transform-box: view-box;
    transform-origin: 60px 64px;
    transition: transform 360ms ease;
  }
  .sd-mascot-tilt-idle { transform: rotate(-2deg); }
  .sd-mascot-tilt-thinking { transform: rotate(-4deg); }

  @media (prefers-reduced-motion: reduce) {
    .sd-mascot-bob,
    .sd-mascot-ring,
    .sd-mascot-dot { animation: none; }
  }
`;

export default function Mascot({
  state,
  size = 96,
  amplitudeRef,
  className,
  label,
}: {
  state: MascotMood;
  /** Rendered size in px (square). */
  size?: number;
  /** 0..1 live audio amplitude while state === "talking". */
  amplitudeRef?: MutableRefObject<number>;
  className?: string;
  /** sr-only description; the SVG itself is aria-hidden. */
  label?: string;
}): JSX.Element {
  const [blinking, setBlinking] = useState(false);
  const mouthRef = useRef<SVGEllipseElement | null>(null);
  /* Unique gradient id so multiple mascots can coexist in one document. */
  const bellyGradId = `sd-mascot-belly-${useId().replace(/:/g, "")}`;

  /* Blinking — runs in every mood. Cadence is re-rolled each cycle so it
     never ticks like a metronome; each blink holds ~130ms. Two state flips
     per few seconds: far below any re-render concern. */
  useEffect(() => {
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    let nextTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const scheduleBlink = () => {
      if (cancelled) return;
      const delay = 2400 + Math.random() * 2800; // 2.4s - 5.2s
      nextTimer = setTimeout(() => {
        if (cancelled) return;
        setBlinking(true);
        closeTimer = setTimeout(() => {
          if (cancelled) return;
          setBlinking(false);
          scheduleBlink();
        }, 130);
      }, delay);
    };

    scheduleBlink();
    return () => {
      cancelled = true;
      if (closeTimer) clearTimeout(closeTimer);
      if (nextTimer) clearTimeout(nextTimer);
    };
  }, []);

  /* Talking (lipsync). The mouth ellipse's `ry` is driven imperatively via
     ref.setAttribute inside a rAF loop — zero React re-renders per frame.
     ry target = 1.5 + amplitude * 7.5 (clamped), lerped by 0.35 per frame.
     If the amplitude ref is missing or silent for >500ms, fall back to a
     gentle ~2.2Hz sine (ry 2..6) so the owl never looks dead mid-sentence. */
  useEffect(() => {
    if (state !== "talking") return;
    const mouth = mouthRef.current;
    if (!mouth) return;

    let rafId = 0;
    let ry = 1.5;
    let lastVoicedAt = performance.now();
    const SINE_OMEGA = 2 * Math.PI * 2.2; // rad/s -> ~2.2 Hz

    const tick = (now: number) => {
      const raw = amplitudeRef ? amplitudeRef.current : 0;
      const amp = raw < 0 ? 0 : raw > 1 ? 1 : raw;

      let target: number;
      if (amp > 0.02) {
        lastVoicedAt = now;
        target = 1.5 + amp * 7.5; // 1.5 .. 9
      } else if (now - lastVoicedAt > 500) {
        target = 4 + Math.sin((now / 1000) * SINE_OMEGA) * 2; // 2 .. 6
      } else {
        target = 1.5; // brief pause: nearly closed
      }

      ry += (target - ry) * 0.35; // smoothing lerp
      mouth.setAttribute("ry", ry.toFixed(2));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      mouth.setAttribute("ry", "0.01"); // rest: mouth dissolves into the beak
    };
  }, [state, amplitudeRef]);

  const renderEye = (cx: number) => (
    <g
      key={cx}
      className={`sd-mascot-eye${state === "listening" ? " sd-mascot-eye-wide" : ""}`}
    >
      <g
        className="sd-mascot-lid"
        style={{ transform: blinking ? "scaleY(0.06)" : "scaleY(1)" }}
      >
        <g
          className={`sd-mascot-pupil${state === "thinking" ? " sd-mascot-pupil-look" : ""}`}
        >
          {/* amber-500 glints — the only color accent, sitting behind the lenses */}
          <circle cx={cx} cy={56} r={6} fill={AMBER_500} />
          <circle cx={cx - 1.6} cy={53.9} r={1.8} fill={WHITE} />
        </g>
      </g>
    </g>
  );

  return (
    <div
      className={className}
      style={{ width: size, height: size, display: "inline-block" }}
    >
      <svg
        viewBox="0 0 120 120"
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
      >
        <style>{MASCOT_CSS}</style>
        <defs>
          <radialGradient id={bellyGradId} cx="0.5" cy="0.4" r="0.75">
            <stop offset="0" stopColor={WHITE} />
            <stop offset="1" stopColor={ZINC_200} />
          </radialGradient>
        </defs>

        {/* soft ground shadow */}
        <ellipse cx={60} cy={106} rx={20} ry={3.2} fill={ZINC_200} opacity={0.5} />

        {/* listening: pulse rings behind the owl */}
        {state === "listening" && (
          <g fill="none" stroke={ZINC_400} strokeWidth={2.5}>
            <circle className="sd-mascot-ring" cx={60} cy={63} r={46} />
            <circle className="sd-mascot-ring sd-mascot-ring-2" cx={60} cy={63} r={46} />
          </g>
        )}

        {/* idle: gentle bob (applied to the whole character) */}
        <g className={state === "idle" ? "sd-mascot-bob" : undefined}>
          <g
            className={`sd-mascot-tilt${
              state === "idle"
                ? " sd-mascot-tilt-idle"
                : state === "thinking"
                  ? " sd-mascot-tilt-thinking"
                  : ""
            }`}
          >
            {/* ear tufts (bases hidden under the body) */}
            <path
              d="M 39 37 Q 28.5 28 29 15 Q 41 20.5 50 29 Z"
              fill={WHITE}
              stroke={ZINC_900}
              strokeWidth={3.5}
              strokeLinejoin="round"
            />
            <path
              d="M 81 37 Q 91.5 28 91 15 Q 79 20.5 70 29 Z"
              fill={WHITE}
              stroke={ZINC_900}
              strokeWidth={3.5}
              strokeLinejoin="round"
            />

            {/* head/body silhouette */}
            <ellipse
              cx={60}
              cy={63}
              rx={33}
              ry={37}
              fill={WHITE}
              stroke={ZINC_900}
              strokeWidth={3.5}
            />

            {/* belly patch */}
            <ellipse cx={60} cy={81} rx={21} ry={19} fill={`url(#${bellyGradId})`} />

            {/* subtle wing hints */}
            <path
              d="M 33.5 57 Q 29.5 73 39 89"
              fill="none"
              stroke={ZINC_300}
              strokeWidth={3}
              strokeLinecap="round"
            />
            <path
              d="M 86.5 57 Q 90.5 73 81 89"
              fill="none"
              stroke={ZINC_300}
              strokeWidth={3}
              strokeLinecap="round"
            />

            {/* diamond beak */}
            <path
              d="M 60 65.5 L 65.5 72.5 L 60 80.5 L 54.5 72.5 Z"
              fill={ZINC_900}
              stroke={ZINC_900}
              strokeWidth={2}
              strokeLinejoin="round"
            />

            {/* talking mouth — ry driven by the rAF loop above */}
            <ellipse ref={mouthRef} cx={60} cy={82.5} rx={6.5} ry={0.01} fill={ZINC_900} />

            {/* eyes (drawn first so they sit behind the lenses) */}
            {[44, 76].map(renderEye)}

            {/* round glasses */}
            <g>
              <circle
                cx={44}
                cy={56}
                r={13}
                fill={WHITE}
                fillOpacity={0.3}
                stroke={ZINC_900}
                strokeWidth={3}
              />
              <circle
                cx={76}
                cy={56}
                r={13}
                fill={WHITE}
                fillOpacity={0.3}
                stroke={ZINC_900}
                strokeWidth={3}
              />
              <path
                d="M 57 55 Q 60 58 63 55"
                fill="none"
                stroke={ZINC_900}
                strokeWidth={3}
                strokeLinecap="round"
              />
              <path
                d="M 31.5 57.5 L 27 55"
                stroke={ZINC_900}
                strokeWidth={3}
                strokeLinecap="round"
              />
              <path
                d="M 88.5 57.5 L 93 55"
                stroke={ZINC_900}
                strokeWidth={3}
                strokeLinecap="round"
              />
            </g>

            {/* thinking: thought-bubble dots trailing up-right */}
            {state === "thinking" && (
              <g fill={ZINC_400}>
                <circle className="sd-mascot-dot sd-mascot-dot-1" cx={97} cy={24.5} r={2.2} />
                <circle className="sd-mascot-dot sd-mascot-dot-2" cx={104} cy={16.5} r={2.8} />
                <circle className="sd-mascot-dot sd-mascot-dot-3" cx={111} cy={9} r={3.4} />
              </g>
            )}
          </g>
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
