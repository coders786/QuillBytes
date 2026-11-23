"use client";

import { useEffect, useRef } from "react";

/**
 * QuillPen — THE MASCOT (#81, user mandate: "new name quill a blob pen
 * instead of ink blob and quill … the pen is looking sick and bad, cheap
 * clipart … atleast put some brain into graphics").
 *
 * What went wrong with the old blob: it was a teardrop with a straight
 * spike — no pen anatomy, so the eye read "ink drop", never "pen". This
 * Quill is drawn the way a product designer draws a pen icon, then softened
 * into a blob's body:
 *   - the SHAFT: a smooth tapered capsule (the blob's body), flat cel-shade
 *     fill + one hard white glint — the app's own ink language;
 *   - the BAND: a quiet metal collar where nib meets shaft;
 *   - the NIB: a sleek shield with a real SLIT and an emerald BREATHER
 *     hole — anatomy the eye recognizes instantly;
 *   - THE BIT: one emerald ink drop falling from the tip — the mascot's
 *     name and the app's name in one dot.
 * No cartoon outline heaviness, no face, no spike. Rotated 45° so the tip
 * points to the lower-left, exactly like a hand writing.
 *
 * MOTION: two composited CSS animations — a slow float (the blob law) and
 * a ±2.5° writing sway (the pen law). Transform-only, never layout; zero
 * rAF, zero React renders; prefers-reduced-motion rests the pen.
 */

const FLOAT_CSS = `
  @keyframes sd-quill-float {
    0%   { transform: translateY(0); }
    50%  { transform: translateY(-6px); }
    100% { transform: translateY(0); }
  }
  .sd-quill-float { animation: sd-quill-float 4.6s ease-in-out infinite; will-change: transform; }
  @keyframes sd-quill-sway {
    0%   { transform: rotate(-2.4deg); }
    50%  { transform: rotate(2.4deg); }
    100% { transform: rotate(-2.4deg); }
  }
  .sd-quill-sway { animation: sd-quill-sway 3.4s ease-in-out infinite; will-change: transform; transform-origin: 62% 42%; }
  @media (prefers-reduced-motion: reduce) {
    .sd-quill-float, .sd-quill-sway { animation: none; }
  }
`;

export default function QuillPen({ className = "" }: { className?: string }) {
  // The live ink drop breathes with the sway (one transform attribute,
  // driven by rAF only when motion is welcome — SSR paints the calm pen).
  const dropRef = useRef<SVGCircleElement | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      // the drop drifts a touch along the pen axis — ink gathering courage
      const drift = 1.6 * Math.sin(0.9 * t + 1.1);
      dropRef.current?.setAttribute("cy", (113 + drift).toFixed(2));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <span className={`inline-flex sd-quill-float ${className}`} aria-hidden="true">
      <style>{FLOAT_CSS}</style>
      <span className="inline-flex sd-quill-sway w-full h-full">
        <svg viewBox="0 0 120 120" className="w-full h-full" fill="none">
          <defs>
            <clipPath id="sd-quill-body-clip">
              <path d="M 47 76 C 47 58 49 36 53 24 C 55 17.5 57.5 15 60 15 C 62.5 15 65 17.5 67 24 C 71 36 73 58 73 76 Z" />
            </clipPath>
          </defs>
          <g transform="rotate(45 60 60)">
            {/* THE SHAFT — the blob pen's body: smooth tapered capsule */}
            <path
              d="M 47 76 C 47 58 49 36 53 24 C 55 17.5 57.5 15 60 15 C 62.5 15 65 17.5 67 24 C 71 36 73 58 73 76 Z"
              fill="#232329"
              stroke="#0b0b0e"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <g clipPath="url(#sd-quill-body-clip)">
              {/* the cel shade — one hard lit zone, no gradient */}
              <ellipse cx="52" cy="42" rx="8" ry="20" fill="#3d3d46" />
              {/* THE GLINT — one hard white streak, the ink's shine */}
              <ellipse
                cx="54.5"
                cy="29"
                rx="3"
                ry="7.5"
                transform="rotate(-10 54.5 29)"
                fill="#fafafc"
              />
            </g>
            {/* THE BAND — the quiet metal collar */}
            <rect x="45.5" y="75.5" width="29" height="6.5" rx="2.2" fill="#34343c" />
            {/* THE NIB — a sleek shield with a real slit */}
            <path
              d="M 48.5 82 L 71.5 82 C 71.5 92 67 99.5 60 104 C 53 99.5 48.5 92 48.5 82 Z"
              fill="#2e2e35"
              stroke="#0b0b0e"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M 60 104 L 60 90"
              stroke="#0b0b0e"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            {/* the breather hole — emerald, the pen's one point of color */}
            <circle cx="60" cy="90" r="2.4" fill="#10b981" />
            {/* THE BIT — one emerald ink drop falling from the tip */}
            <circle ref={dropRef} cx="60" cy="113" r="3.4" fill="#10b981" />
          </g>
        </svg>
      </span>
    </span>
  );
}
