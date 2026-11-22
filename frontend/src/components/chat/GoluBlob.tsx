"use client";

import { useEffect, useRef } from "react";

/**
 * GoluBlob — THE PURE INK BLOB (#77, user mandate: "remove antenna and
 * eyes and face from golu … a ink blob of cel shaded small that floats
 * and deform procedurally").
 *
 * Golu is the MASCOT, not the logo — SonarDocs keeps its own minimalist
 * mark (components/brand.tsx); Golu is just ink. What he is now:
 *   - a blob of ink, cel-shaded: flat two-tone body, hard tonal edge,
 *     one white glint, a cartoon ink outline (no gradients, no face);
 *   - SMALL (rendered ~56px);
 *   - FLOATING: a slow transform-only bob (composited, never layout);
 *   - DEFORMING PROCEDURALLY: eight points around the silhouette drift
 *     on three layered sines, rebuilt as one smooth Catmull-Rom→bezier
 *     path per frame — one rAF writes the `d` directly, zero React
 *     renders, zero allocation churn.
 *
 * THE HYDRATION LAW: the SSR path is the SAME deterministic formula at
 * t=0 the rAF starts from — server and client paint one silhouette.
 * prefers-reduced-motion: the rAF never starts; Golu is a still drop.
 */

const N = 8; // silhouette points
const CX = 60;
const CY = 62;
const BASE = 33;

// Deterministic per-point phase offsets (no Math.random — SSR = client).
const PHASE = [0.9, 2.2, 4.1, 5.4, 0.4, 1.7, 3.3, 5.9];

function radiusAt(i: number, t: number): number {
  const a = i * ((Math.PI * 2) / N) - Math.PI / 2;
  // three layered sines — calm breath, not a lava lamp (±~4.5px on r33)
  const r =
    BASE +
    2.6 * Math.sin(0.62 * t + PHASE[i]) +
    1.5 * Math.sin(1.13 * t + PHASE[i] * 1.7 + 1.1) +
    0.7 * Math.sin(1.93 * t + PHASE[i] * 0.6 + 2.3);
  // the anchor tilt: slightly wider than tall, resting like a drop
  return r * (1 + 0.05 * Math.sin(a));
}

function blobPath(t: number): string {
  const px: number[] = [];
  const py: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * ((Math.PI * 2) / N) - Math.PI / 2;
    const r = radiusAt(i, t);
    px.push(CX + Math.cos(a) * r * 1.06);
    py.push(CY + Math.sin(a) * r * 0.94);
  }
  // CLOSED CATMULL-ROM → CUBIC BEZIER: one smooth organic outline.
  let d = `M ${px[0].toFixed(2)} ${py[0].toFixed(2)}`;
  for (let i = 0; i < N; i++) {
    const i0 = (i - 1 + N) % N;
    const i1 = i;
    const i2 = (i + 1) % N;
    const i3 = (i + 2) % N;
    const c1x = px[i1] + (px[i2] - px[i0]) / 6;
    const c1y = py[i1] + (py[i2] - py[i0]) / 6;
    const c2x = px[i2] - (px[i3] - px[i1]) / 6;
    const c2y = py[i2] - (py[i3] - py[i1]) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${px[i2].toFixed(2)} ${py[i2].toFixed(2)}`;
  }
  return d + " Z";
}

const BOB_CSS = `
  @keyframes sd-golu-bob {
    0%   { transform: translateY(0); }
    50%  { transform: translateY(-7px); }
    100% { transform: translateY(0); }
  }
  .sd-golu-bob { animation: sd-golu-bob 4.6s ease-in-out infinite; will-change: transform; }
  @media (prefers-reduced-motion: reduce) {
    .sd-golu-bob { animation: none; }
  }
`;

export default function GoluBlob({ className = "" }: { className?: string }) {
  // TWO paths carry the same d: the clip (the shade never leaks the
  // morphing silhouette) and the visible body. One rAF writes both.
  const clipRef = useRef<SVGPathElement | null>(null);
  const bodyRef = useRef<SVGPathElement | null>(null);
  const shadeRef = useRef<SVGEllipseElement | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return; // the still drop
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const d = blobPath(t);
      clipRef.current?.setAttribute("d", d);
      bodyRef.current?.setAttribute("d", d);
      // THE SHADE PARALLAX: the lit zone drifts opposite the breath —
      // the ink reads as one soft mass, never a flat sticker.
      shadeRef.current?.setAttribute(
        "transform",
        `translate(${(52 + Math.sin(0.5 * t) * 1.6).toFixed(2)} ${(46 + Math.cos(0.42 * t) * 1.4).toFixed(2)})`
      );
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <span className={`inline-flex sd-golu-bob ${className}`} aria-hidden="true">
      <style>{BOB_CSS}</style>
      <svg viewBox="0 0 120 120" className="w-full h-full" fill="none">
        <defs>
          <clipPath id="sd-golu-clip">
            <path ref={clipRef} d={blobPath(0)} />
          </clipPath>
        </defs>
        {/* THE INK — cel-shaded: flat body, hard lit zone, hard glint,
            cartoon outline. No gradient, no face, no antenna. */}
        <path ref={bodyRef} d={blobPath(0)} fill="#242429" stroke="#08080a" strokeWidth="3.2" />
        <g clipPath="url(#sd-golu-clip)">
          <ellipse
            ref={shadeRef}
            cx="52"
            cy="46"
            rx="27"
            ry="23"
            fill="#46464e"
          />
          {/* THE GLINT — one hard white streak, the ink's shine */}
          <ellipse cx="43" cy="38" rx="7.5" ry="11" transform="rotate(-24 43 38)" fill="#fafafc" />
        </g>
      </svg>
    </span>
  );
}
