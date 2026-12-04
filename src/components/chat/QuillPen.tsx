"use client";

import { useEffect, useId, useRef } from "react";

export interface QuillPenProps {
  className?: string;
  /** Live state: drives subtle nib glow + animated ink bead */
  active?: boolean;
  /** Speaking state: highlights nib tip in emerald */
  speaking?: boolean;
  /** Muted state: dims ink glow */
  muted?: boolean;
}

/**
 * QuillPen — crisp vector fountain pen mark with balanced nib, collar, and
 * animated emerald breather dot & ink bead. Scales cleanly from 20px icon button
 * size up to hero display size.
 */
export default function QuillPen({
  className = "",
  active = false,
  speaking = false,
  muted = false,
}: QuillPenProps) {
  const dropRef = useRef<SVGCircleElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const bodyGradId = `qb-body-${uid}`;
  const nibGradId = `qb-nib-${uid}`;

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const speed = speaking ? 4.2 : active ? 2.4 : 1.0;
    const amp = speaking ? 2.2 : active ? 1.8 : 1.3;
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const drift = amp * Math.sin(speed * t + 1.0);
      dropRef.current?.setAttribute("cy", (111 + drift).toFixed(2));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, speaking]);

  const inkColor = muted ? "#71717a" : speaking ? "#34d399" : "#10b981";

  return (
    <span className={`inline-flex sd-quill-float ${className}`} aria-hidden="true">
      <span className="inline-flex sd-quill-sway w-full h-full">
        <svg viewBox="0 0 120 120" className="w-full h-full" fill="none">
          <defs>
            <linearGradient id={bodyGradId} x1="44" y1="16" x2="76" y2="78" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3f3f46" />
              <stop offset="48%" stopColor="#18181b" />
              <stop offset="100%" stopColor="#09090b" />
            </linearGradient>
            <linearGradient id={nibGradId} x1="48" y1="80" x2="72" y2="104" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#e4e4e7" />
              <stop offset="55%" stopColor="#a1a1aa" />
              <stop offset="100%" stopColor="#71717a" />
            </linearGradient>
          </defs>

          <g transform="rotate(42 60 60)">
            {/* Cap top finial */}
            <path
              d="M 55 15 C 57.5 11.5 62.5 11.5 65 15 L 67 21 L 53 21 Z"
              fill="#52525b"
              stroke="#09090b"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {/* Sculpted tapered barrel */}
            <path
              d="M 46.5 74 C 46.5 55 49 34 53 20 L 67 20 C 71 34 73.5 55 73.5 74 Z"
              fill={`url(#${bodyGradId})`}
              stroke="#09090b"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Clean specular highlight */}
            <path
              d="M 54.5 25 C 52.5 39 51.5 55 51.5 69"
              stroke="rgba(255,255,255,0.42)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            {/* Brushed collar ring */}
            <rect
              x="44.5"
              y="73"
              width="31"
              height="6.5"
              rx="2.6"
              fill="#d4d4d8"
              stroke="#09090b"
              strokeWidth="1.6"
            />
            {/* Precision metallic fountain nib */}
            <path
              d="M 48.5 79.5 L 71.5 79.5 C 72 89.5 67 98 60 104 C 53 98 48 89.5 48.5 79.5 Z"
              fill={`url(#${nibGradId})`}
              stroke="#09090b"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {/* Nib ink slit */}
            <path
              d="M 60 104 L 60 89"
              stroke="#09090b"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
            {/* Breather dot */}
            <circle cx="60" cy="88.5" r="2.6" fill={inkColor} />
            {/* Suspended emerald ink bead */}
            <circle ref={dropRef} cx="60" cy="111" r="3.4" fill={inkColor} />
          </g>
        </svg>
      </span>
    </span>
  );
}
