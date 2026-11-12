"use client";

import { useEffect, useId, useRef } from "react";
import type { JSX, MutableRefObject } from "react";

/**
 * Mascot — "Golu", the abstract zero-gravity blob (v3).
 *
 * USER MANDATE (v3 redesign): "remove every eye or any bio thing, just an
 * abstract shaping blob hovering in 0 gravity."
 *
 * So there is NO face: no eyes, no mouth, no ears, no feet, no blush, no
 * ground shadow. One living droplet of ink that:
 *   - SHAPE-SHIFTS continuously — the silhouette is a closed Catmull-Rom
 *     spline over a radius field r(θ) = R·(1 + Σ harmonics drifting in time),
 *     recomputed every frame in one rAF loop (ref.setAttribute only — zero
 *     React re-renders per frame);
 *   - HOVERS in zero gravity — slow drift + faint rotation via CSS, no
 *     contact shadow, two tiny satellite droplets floating around it;
 *   - SPEAKS ABSTRACTLY — while state === "talking" the live audio amplitude
 *     (same amplitudeRef contract as before) is injected into the radius
 *     field as fast ripples, so the blob itself undulates with the voice.
 *
 * Moods modulate the field, not the anatomy:
 *  - idle      calm morphing (energy 1)
 *  - listening wider + livelier morph + expanding zinc pulse rings
 *  - thinking  smaller + slower morph + thought dots
 *  - talking   voice-driven ripples + gentle scale pulse
 *
 * SSR-safe: the initial `d` is computed from a deterministic t=0 field, so
 * server and client render the identical first frame. Honors
 * prefers-reduced-motion (static blob, no drift).
 *
 * All animation CSS lives in the embedded <style> tag (prefix "sd-mascot-").
 */

export type MascotMood = "idle" | "listening" | "thinking" | "talking";

/* Zinc monochrome ramp. */
const ZINC_200 = "#e4e4e7";
const ZINC_300 = "#d4d4d8";
const ZINC_400 = "#a1a1aa";
const ZINC_700 = "#3f3f46";
const ZINC_800 = "#27272a";
const ZINC_900 = "#18181b";

const MASCOT_CSS = `
  /* zero-gravity hover: slow drift + faint rotation, nothing to stand on */
  @keyframes sd-mascot-hover {
    0%, 100% { transform: translate(0, -2.4px) rotate(-1.6deg); }
    33% { transform: translate(1.8px, 1.6px) rotate(1.3deg); }
    66% { transform: translate(-1.8px, 2.8px) rotate(-0.7deg); }
  }
  .sd-mascot-hover {
    transform-box: view-box;
    transform-origin: 60px 60px;
    animation: sd-mascot-hover 7.5s ease-in-out infinite;
  }

  /* satellite droplets drifting around the blob */
  @keyframes sd-mascot-drift-a {
    0%, 100% { transform: translate(0, 0); }
    50% { transform: translate(3.4px, -5.2px); }
  }
  @keyframes sd-mascot-drift-b {
    0%, 100% { transform: translate(0, 0); }
    50% { transform: translate(-4.2px, 4.6px); }
  }
  .sd-mascot-drift-a { animation: sd-mascot-drift-a 5.6s ease-in-out infinite; }
  .sd-mascot-drift-b { animation: sd-mascot-drift-b 7.1s ease-in-out infinite; }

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

  /* thinking: thought dots pulsing in sequence */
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

  @media (prefers-reduced-motion: reduce) {
    .sd-mascot-hover,
    .sd-mascot-drift-a,
    .sd-mascot-drift-b,
    .sd-mascot-ring,
    .sd-mascot-dot { animation: none; }
  }
`;

/* ---- The blob field ---------------------------------------------------- */

const TAU = Math.PI * 2;
const POINTS = 36;
const CX = 60;
const CY = 60;
const BASE_R = 36;

/** Per-mood morph energy + time speed (talking ripples ride on top). */
const MOOD_FIELD: Record<MascotMood, { energy: number; speed: number }> = {
  idle: { energy: 1, speed: 1 },
  listening: { energy: 1.45, speed: 1.22 },
  thinking: { energy: 0.55, speed: 0.58 },
  talking: { energy: 0.9, speed: 1 },
};

/**
 * Radius field sampled around the circle, rendered as a smooth closed
 * Catmull-Rom spline converted to cubic beziers. `t` drives the harmonic
 * drift (the shape-shifting); `talkAmp` (0..1) injects fast ripples so the
 * blob undulates with the live voice amplitude.
 */
function blobPath(t: number, energy: number, talkAmp: number): string {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < POINTS; i++) {
    const th = (i / POINTS) * TAU;
    const wobble =
      0.055 * Math.sin(2 * th + t * 0.62) +
      0.045 * Math.sin(3 * th - t * 0.47 + 1.7) +
      0.03 * Math.sin(5 * th + t * 0.83 + 4.1);
    const ripple =
      talkAmp *
      (0.14 * Math.sin(6 * th + t * 11.5) + 0.09 * Math.sin(9 * th - t * 14.7));
    const r = BASE_R * (1 + energy * wobble + ripple + talkAmp * 0.05);
    pts.push([CX + r * Math.cos(th), CY + r * Math.sin(th)]);
  }

  let d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < POINTS; i++) {
    const p0 = pts[(i - 1 + POINTS) % POINTS];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % POINTS];
    const p3 = pts[(i + 2) % POINTS];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`;
  }
  return `${d} Z`;
}

/* Deterministic first frame — identical on server and client (SSR/hydration). */
const INITIAL_D = blobPath(0, MOOD_FIELD.idle.energy, 0);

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
  const pathRef = useRef<SVGPathElement | null>(null);
  const bodyGradId = `sd-golu-body-${useId().replace(/:/g, "")}`;

  /* The shape-shifting loop. One rAF per instance; recomputes the silhouette
     every frame and writes it straight to the path's `d` attribute. The mood
     only changes the field parameters — the blob is the animation. */
  useEffect(() => {
    const path = pathRef.current;
    if (!path) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return; // static blob for reduced motion
    }

    let rafId = 0;
    let smoothedAmp = 0;

    const tick = (now: number) => {
      const { energy, speed } = MOOD_FIELD[state];
      const raw =
        state === "talking" && amplitudeRef ? amplitudeRef.current : 0;
      const amp = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      smoothedAmp += (amp - smoothedAmp) * 0.3; // soften the ripples

      path.setAttribute(
        "d",
        blobPath((now / 1000) * speed, energy, smoothedAmp),
      );
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [state, amplitudeRef]);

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
          <radialGradient id={bodyGradId} cx="0.36" cy="0.28" r="0.95">
            <stop offset="0" stopColor={ZINC_700} />
            <stop offset="0.55" stopColor={ZINC_800} />
            <stop offset="1" stopColor={ZINC_900} />
          </radialGradient>
        </defs>

        {/* NO ground shadow — it floats. Listening: pulse rings behind it. */}
        {state === "listening" && (
          <g fill="none" stroke={ZINC_400} strokeWidth={2.5}>
            <circle className="sd-mascot-ring" cx={60} cy={60} r={47} />
            <circle className="sd-mascot-ring sd-mascot-ring-2" cx={60} cy={60} r={47} />
          </g>
        )}

        {/* satellite droplets — weightless company, far from the body */}
        <circle
          className="sd-mascot-drift-a"
          cx={100}
          cy={33}
          r={2.9}
          fill={ZINC_400}
          opacity={0.45}
        />
        <circle
          className="sd-mascot-drift-b"
          cx={23}
          cy={86}
          r={2.3}
          fill={ZINC_300}
          opacity={0.4}
        />

        {/* zero-gravity drift wraps the morphing body */}
        <g className="sd-mascot-hover">
          {/* the blob itself — one living shape, no anatomy */}
          <path ref={pathRef} d={INITIAL_D} fill={`url(#${bodyGradId})`} />

          {/* thinking: abstract thought dots trailing up-right */}
          {state === "thinking" && (
            <g fill={ZINC_400}>
              <circle className="sd-mascot-dot sd-mascot-dot-1" cx={99} cy={26} r={2.2} />
              <circle className="sd-mascot-dot sd-mascot-dot-2" cx={106} cy={18} r={2.8} />
              <circle className="sd-mascot-dot sd-mascot-dot-3" cx={113} cy={10.5} r={3.4} />
            </g>
          )}
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
