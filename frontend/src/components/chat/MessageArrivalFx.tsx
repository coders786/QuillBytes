"use client";

import type { ReactNode } from "react";

/**
 * MessageArrivalFx — THE ARRIVAL CHOREOGRAPHY (user mandate, 2026-11-16):
 * "highlight it by using a monochrome msg circling highlight flash and
 * circle around the msg and the msg is enlarged for 0.5 sec."
 *
 * Three monochrome layers, one shot, keyed by `seq` so every landing
 * replays from scratch (the caller mounts it with key={seq}):
 *   1. THE CIRCLE — an ink rounded-rect draws itself around the whole
 *      message (pathLength=100, dashoffset 100 → 0), like a pen circling
 *      the reply, then fades.
 *   2. THE FLASH — a zinc-900 wash blooms over the message and back:
 *      a monochrome highlight flash.
 *   3. THE POP — the message enlarges ~5% and settles, 0.5s total.
 *
 * All three are short one-shot transform/opacity animations; the circle's
 * stroke-dash draw is the only paint work and it lasts under a second.
 * Honors prefers-reduced-motion (the layers render inert).
 */

const FX_CSS = `
  @keyframes sd-arrival-pop {
    0% { transform: scale(1); }
    32% { transform: scale(1.055); }
    100% { transform: scale(1); }
  }
  @keyframes sd-arrival-flash {
    0% { opacity: 0; }
    28% { opacity: 0.16; }
    100% { opacity: 0; }
  }
  @keyframes sd-arrival-circle {
    0% { stroke-dashoffset: 100; opacity: 1; }
    62% { stroke-dashoffset: 0; opacity: 1; }
    100% { stroke-dashoffset: 0; opacity: 0; }
  }
  .sd-arrival-pop {
    animation: sd-arrival-pop 500ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
    will-change: transform;
  }
  .sd-arrival-flash { animation: sd-arrival-flash 500ms ease-out both; }
  .sd-arrival-circle { animation: sd-arrival-circle 900ms ease-out both; }
  @media (prefers-reduced-motion: reduce) {
    .sd-arrival-pop, .sd-arrival-flash, .sd-arrival-circle { animation: none; }
  }
`;

export default function MessageArrivalFx({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="sd-arrival-pop relative flex max-w-full flex-col items-start">
      <style>{FX_CSS}</style>

      {/* THE MONOCHROME FLASH — a zinc wash blooms over the message. */}
      <div
        aria-hidden
        className="sd-arrival-flash pointer-events-none absolute inset-0 z-10 rounded-2xl bg-zinc-900"
      />

      {/* THE CIRCLE — the ink pen draws itself around the reply. */}
      <svg
        aria-hidden
        className="pointer-events-none absolute -inset-2.5 z-10 overflow-visible"
      >
        <rect
          x="1%"
          y="4%"
          width="98%"
          height="92%"
          rx="22"
          fill="none"
          stroke="#18181b"
          strokeWidth="2.5"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={100}
          strokeDashoffset={100}
          className="sd-arrival-circle"
        />
      </svg>

      {children}
    </div>
  );
}
