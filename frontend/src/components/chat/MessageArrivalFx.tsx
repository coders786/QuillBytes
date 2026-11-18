"use client";

import type { ReactNode } from "react";

/**
 * MessageArrivalFx — THE ARRIVAL SIGNAL, CALMED (#57 user mandate: "rework
 * the UI highlighting to be more guiding when new things appear and less
 * overwhelming because when docs appear they are overwhelming alot. the UI
 * doesn't look fit or convincing signal").
 *
 * The old choreography stacked FIVE simultaneous effects on one landing —
 * an ink pen circling the whole row, a dark zinc-900 wash blooming over it,
 * a 5.5% scale pop, the card's own mount pop, and the share button flashing
 * emerald + pulsing a glow for five seconds. The teacher read noise, not
 * guidance: nothing pointed anywhere, everything moved at once.
 *
 * THE NEW LAW — ONE QUIET SIGNAL, ONE GUIDE:
 *  - THE ROW gives ONE soft monochrome breath: a hairline ink ring fades
 *    in and out around the landing row (~1.4s) over a whisper of tint.
 *    The row never moves, never scales, nothing flashes dark. It reads as
 *    "yahan kuch naya aya hai", not as a glitch.
 *  - THE GUIDE stays where it belongs: the small floating badge over the
 *    card's primary action (DocumentCard's own) — the one pointer that
 *    says what to tap next.
 * Both layers are one-shot opacity/transform animations; honors
 * prefers-reduced-motion (the layers render inert).
 */

const FX_CSS = `
  @keyframes sd-arrival-ring {
    0%   { opacity: 0; transform: scale(0.994); }
    38%  { opacity: 0.7; }
    100% { opacity: 0; transform: scale(1.004); }
  }
  @keyframes sd-arrival-tint {
    0%   { opacity: 0; }
    30%  { opacity: 0.55; }
    100% { opacity: 0; }
  }
  .sd-arrival-ring { animation: sd-arrival-ring 1400ms ease-in-out both; will-change: opacity, transform; }
  .sd-arrival-tint { animation: sd-arrival-tint 1400ms ease-out both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-arrival-ring, .sd-arrival-tint { animation: none; opacity: 0; }
  }
`;

export default function MessageArrivalFx({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="relative flex max-w-full flex-col items-start">
      <style>{FX_CSS}</style>

      {/* THE SOFT TINT — a whisper of zinc blooms and settles under the row. */}
      <div
        aria-hidden
        className="sd-arrival-tint pointer-events-none absolute inset-0 z-10 rounded-2xl bg-zinc-100"
      />

      {/* THE INK RING — one calm breath around the landing row; a hairline
          monochrome stroke, never a drawn pen circle, never a dark wash. */}
      <svg
        aria-hidden
        className="pointer-events-none absolute -inset-1.5 z-10 overflow-visible"
      >
        <rect
          x="1%"
          y="4%"
          width="98%"
          height="92%"
          rx="20"
          fill="none"
          stroke="#a1a1aa"
          strokeWidth="1.5"
          pathLength={100}
          className="sd-arrival-ring"
        />
      </svg>

      {children}
    </div>
  );
}
