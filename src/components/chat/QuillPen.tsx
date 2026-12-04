"use client";

import { useEffect, useId, useRef } from "react";

export interface QuillPenProps {
  className?: string;
  /** Live state: drives nib glow and ink tip pulse */
  active?: boolean;
  /** Speaking state: highlights nib tip in bright emerald */
  speaking?: boolean;
  /** Muted state: dims ink glow */
  muted?: boolean;
}

/**
 * QuillPen — minimalist sculpted pen mark with chamfered collar, precision
 * split nib, and emerald ink tip. Scales cleanly from 20px icon button
 * up to 72px hero/hovering voice pen.
 */
export default function QuillPen({
  className = "",
  active = false,
  speaking = false,
  muted = false,
}: QuillPenProps) {
  const tipGlowRef = useRef<SVGCircleElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const barrelGradId = `qb-barrel-${uid}`;
  const nibGradId = `qb-nib-${uid}`;
  const clipGradId = `qb-clip-${uid}`;

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const speed = speaking ? 5.2 : active ? 3.0 : 1.1;
    const amp = speaking ? 1.8 : active ? 1.4 : 0.9;
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const pulse = amp * Math.sin(speed * t);
      tipGlowRef.current?.setAttribute("r", (3.2 + pulse * 0.45).toFixed(2));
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
            <linearGradient id={barrelGradId} x1="42" y1="14" x2="78" y2="74" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#52525b" />
              <stop offset="45%" stopColor="#27272a" />
              <stop offset="100%" stopColor="#09090b" />
            </linearGradient>
            <linearGradient id={nibGradId} x1="48" y1="78" x2="72" y2="106" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#fafafa" />
              <stop offset="55%" stopColor="#d4d4d8" />
              <stop offset="100%" stopColor="#a1a1aa" />
            </linearGradient>
            <linearGradient id={clipGradId} x1="58" y1="18" x2="64" y2="48" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#e4e4e7" />
              <stop offset="100%" stopColor="#71717a" />
            </linearGradient>
          </defs>

          <g transform="rotate(40 60 60)">
            {/* Crown finial */}
            <path
              d="M 55.5 14 C 57.8 10.5 62.2 10.5 64.5 14 L 66 20 L 54 20 Z"
              fill={inkColor}
              stroke="#09090b"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            {/* Tapered pen barrel */}
            <path
              d="M 48 72 C 48 53 50 32 54 19.5 L 66 19.5 C 70 32 72 53 72 72 Z"
              fill={`url(#${barrelGradId})`}
              stroke="#09090b"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Sleek pocket clip accent */}
            <rect
              x="58.2"
              y="22"
              width="3.6"
              height="24"
              rx="1.8"
              fill={`url(#${clipGradId})`}
              opacity="0.9"
            />
            {/* Specular edge highlight */}
            <path
              d="M 53.2 24 C 51.6 38 51 53 51 67"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            {/* Metallic grip collar */}
            <rect
              x="46"
              y="71.5"
              width="28"
              height="6"
              rx="3"
              fill="#e4e4e7"
              stroke="#09090b"
              strokeWidth="1.6"
            />
            {/* Sculpted nib */}
            <path
              d="M 49.5 77.5 L 70.5 77.5 C 71 87.5 66.5 96.5 60 103 C 53.5 96.5 49 87.5 49.5 77.5 Z"
              fill={`url(#${nibGradId})`}
              stroke="#09090b"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            {/* Precision nib slit */}
            <path
              d="M 60 102.5 L 60 87.5"
              stroke="#18181b"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            {/* Breather hole */}
            <circle cx="60" cy="86.5" r="2.5" fill={inkColor} />
            {/* Ink tip dot */}
            <circle
              ref={tipGlowRef}
              cx="60"
              cy="108.5"
              r="3.2"
              fill={inkColor}
              opacity={muted ? 0.5 : 0.95}
            />
          </g>
        </svg>
      </span>
    </span>
  );
}
