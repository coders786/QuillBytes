"use client";

import { useEffect, useId, useRef } from "react";
import type { JSX, MutableRefObject } from "react";

/**
 * Mascot — "Golu", the cel-shaded ink droplet (v4).
 *
 * USER MANDATE (v4): "render a 2D cel shaded golu."
 *
 * The v3 identity stands — no face, no feet, no shadow: one abstract living
 * droplet of ink hovering in zero gravity — but the RENDER is now true
 * cel shading (the anime/toon pipeline, drawn in flat SVG):
 *   - THREE FLAT TONES with hard edges — a lit zone, a base zone and a
 *     shadow zone clipped inside the silhouette. No gradients, no blur:
 *     every boundary is a crisp terminator, the classic stepped toon look.
 *   - BOLD INK OUTLINE — one uniform stroke around the body, over the
 *     tone seams, like a hand-inked cels.
 *   - A HARD SPECULAR — a solid white highlight blob + one sparkle dot,
 *     the anime "glass glint", hard-edged.
 *   - The silhouette still SHAPE-SHIFTS every frame (the v3 harmonic
 *     radius field, unchanged) — the tone zones stay fixed to the light,
 *     so the cel terminator sweeps across the form as he morphs, exactly
 *     like a toon shader.
 *   - celLight (exported ref): device tilt / pointer sweep the light
 *     direction — the lit zone, shadow and glint all follow, so the flat
 *     drawing answers the physical world without ever becoming 3D.
 *
 * Moods modulate the field, not the anatomy (v3 mandate preserved):
 *  - idle      calm morphing (energy 1)
 *  - listening wider + livelier morph + expanding zinc pulse rings
 *  - thinking  smaller + slower morph + thought bubbles (now ink-outlined)
 *  - talking   voice-driven ripples + gentle scale pulse
 *
 * SSR-safe: the initial `d` is computed from a deterministic t=0 field, so
 * server and client render the identical first frame. Honors
 * prefers-reduced-motion (static blob, no drift, no light sweep).
 *
 * All animation CSS lives in the embedded <style> tag (prefix "sd-mascot-").
 */

export type MascotMood = "idle" | "listening" | "thinking" | "talking";

/** Light direction driver, -1 (left) .. 1 (right). Written by the floating
 *  wrapper (device tilt + pointer parallax), read inside the rAF loop. */
export const celLight: { current: number } = { current: 0 };

/* The cel palette — one droplet of ink, four flat tones, no gradients. */
const INK_OUTLINE = "#08080a";
const TONE_SHADOW = "#0e0e11";
const TONE_BASE = "#242429";
const TONE_LIT = "#46464e";
const TONE_SPEC = "#fafafc";
const ZINC_200 = "#e4e4e7";
const ZINC_300 = "#d4d4d8";
const ZINC_400 = "#a1a1aa";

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

  /* thinking: thought bubbles pulsing in sequence */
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
  const bodyRef = useRef<SVGPathElement | null>(null);
  const clipRef = useRef<SVGPathElement | null>(null);
  const outlineRef = useRef<SVGPathElement | null>(null);
  const litRef = useRef<SVGEllipseElement | null>(null);
  const shadowRef = useRef<SVGEllipseElement | null>(null);
  const specRef = useRef<SVGGElement | null>(null);
  const clipId = `sd-golu-clip-${useId().replace(/:/g, "")}`;

  /* The cel-shading loop. One rAF per instance: recomputes the silhouette
     every frame and writes the SAME `d` into the body, the clip and the ink
     outline, then nudges the flat tone zones along celLight so the
     terminator sweeps like a toon shader. setAttribute only — zero React
     re-renders per frame. */
  useEffect(() => {
    const body = bodyRef.current;
    const clip = clipRef.current;
    const outline = outlineRef.current;
    if (!body || !clip || !outline) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return; // static cel for reduced motion
    }

    let rafId = 0;
    let smoothedAmp = 0;
    let smoothedLight = 0;

    const tick = (now: number) => {
      const { energy, speed } = MOOD_FIELD[state];
      const raw =
        state === "talking" && amplitudeRef ? amplitudeRef.current : 0;
      const amp = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      smoothedAmp += (amp - smoothedAmp) * 0.3; // soften the ripples

      const d = blobPath((now / 1000) * speed, energy, smoothedAmp);
      body.setAttribute("d", d);
      clip.setAttribute("d", d);
      outline.setAttribute("d", d);

      // The light answers the world: tilt/pointer sweep the terminator.
      const l = celLight.current;
      smoothedLight += (l - smoothedLight) * 0.08;
      const lx = smoothedLight * 6.5;
      litRef.current?.setAttribute(
        "transform",
        `translate(${lx.toFixed(2)} ${(smoothedLight * 2.2).toFixed(2)})`,
      );
      shadowRef.current?.setAttribute(
        "transform",
        `translate(${(-smoothedLight * 4.5).toFixed(2)} ${(-smoothedLight * 1.6).toFixed(2)})`,
      );
      specRef.current?.setAttribute(
        "transform",
        `translate(${(lx * 0.8).toFixed(2)} ${(smoothedLight * 1.6).toFixed(2)})`,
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
          <clipPath id={clipId}>
            <path ref={clipRef} d={INITIAL_D} />
          </clipPath>
        </defs>

        {/* NO ground shadow — it floats. Listening: pulse rings behind it. */}
        {state === "listening" && (
          <g fill="none" stroke={ZINC_400} strokeWidth={2.5}>
            <circle className="sd-mascot-ring" cx={60} cy={60} r={47} />
            <circle className="sd-mascot-ring sd-mascot-ring-2" cx={60} cy={60} r={47} />
          </g>
        )}

        {/* satellite droplets — weightless company, now ink-outlined cels */}
        <circle
          className="sd-mascot-drift-a"
          cx={100}
          cy={33}
          r={3.1}
          fill={ZINC_300}
          stroke={INK_OUTLINE}
          strokeWidth={1.3}
        />
        <circle
          className="sd-mascot-drift-b"
          cx={23}
          cy={86}
          r={2.5}
          fill={ZINC_400}
          stroke={INK_OUTLINE}
          strokeWidth={1.2}
        />

        {/* zero-gravity drift wraps the morphing body */}
        <g className="sd-mascot-hover">
          {/* the base tone — one flat fill, the mid of the cel ramp */}
          <path ref={bodyRef} d={INITIAL_D} fill={TONE_BASE} />

          {/* the flat tone zones — hard-edged, clipped inside the form.
              Fixed to the light, not the body: as the blob morphs the
              terminator sweeps across him, exactly like a toon shader. */}
          <g clipPath={`url(#${clipId})`}>
            <ellipse ref={litRef} cx={44} cy={37} rx={27} ry={25} fill={TONE_LIT} />
            <ellipse ref={shadowRef} cx={81} cy={83} rx={25.5} ry={24} fill={TONE_SHADOW} />
            {/* the hard specular — the anime glint, solid, no blur */}
            <g ref={specRef}>
              <ellipse
                cx={45.5}
                cy={36.5}
                rx={6.2}
                ry={9.2}
                transform="rotate(-27 45.5 36.5)"
                fill={TONE_SPEC}
                opacity={0.95}
              />
              <circle cx={57.5} cy={27.5} r={1.7} fill={TONE_SPEC} opacity={0.9} />
            </g>
          </g>

          {/* the ink outline — one bold hand-inked stroke over everything */}
          <path
            ref={outlineRef}
            d={INITIAL_D}
            fill="none"
            stroke={INK_OUTLINE}
            strokeWidth={2.75}
            strokeLinejoin="round"
          />

          {/* thinking: ink-outlined thought bubbles trailing up-right */}
          {state === "thinking" && (
            <g fill={ZINC_200} stroke={INK_OUTLINE} strokeWidth={1.2}>
              <circle className="sd-mascot-dot sd-mascot-dot-1" cx={99} cy={26} r={2.4} />
              <circle className="sd-mascot-dot sd-mascot-dot-2" cx={106} cy={18} r={2.9} />
              <circle className="sd-mascot-dot sd-mascot-dot-3" cx={113} cy={10.5} r={3.4} />
            </g>
          )}
        </g>
      </svg>
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
