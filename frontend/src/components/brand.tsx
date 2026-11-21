/**
 * brand.tsx — THE HOUSE MARK (custom SVG, no image files, no icon library).
 *
 * The SonarDocs identity is drawn by hand as SVG components:
 *   - GoluMark   : the badge — ink rounded square, Golu's emerald dome face,
 *                  two glinting eyes, a smile, and the sonar arcs he was
 *                  born from (the pulse that gives the app its name).
 *   - SonarLogo  : the lockup — GoluMark + the wordmark, for headers.
 *
 * Why SVG components and not PNGs/emoji: one source of truth that scales
 * from a 16px favicon to a 96px completion card, inherits the layout via
 * className, and never ships a binary the build has to chase.
 *
 * Colors are baked (the mark must survive on any surface): ink #121216,
 * emerald #10b981 / #34d399 — the app's own palette, never blue.
 */

export function GoluMark({
  className = "",
  title = "Golu — SonarDocs",
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label={title}>
      {/* THE BADGE — ink squircle, reads on light and dark surfaces */}
      <rect x="1.5" y="1.5" width="61" height="61" rx="17" fill="#121216" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="17"
        fill="none"
        stroke="#2c2c33"
        strokeWidth="1.5"
      />
      {/* SONAR PULSE — the two arcs, top-right, the app's name made shape */}
      <path
        d="M34.7 8A8.8 8.8 0 0 1 41.4 12.6"
        fill="none"
        stroke="#34d399"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M35 3.9A13 13 0 0 1 44.9 11.1"
        fill="none"
        stroke="#10b981"
        strokeWidth="2.4"
        strokeLinecap="round"
        opacity="0.75"
      />
      {/* GOLU — the emerald dome face, flat-bottom friendly */}
      <path
        d="M32 15.5c10.2 0 16.6 6.9 16.6 17v11.2a3.1 3.1 0 0 1-3.1 3.1H18.5a3.1 3.1 0 0 1-3.1-3.1V32.5c0-10.1 6.4-17 16.6-17Z"
        fill="#10b981"
      />
      {/* EYES — ink ovals with white glints (the life) */}
      <circle cx="26.3" cy="31.2" r="3" fill="#121216" />
      <circle cx="37.7" cy="31.2" r="3" fill="#121216" />
      <circle cx="27.3" cy="30.1" r="0.95" fill="#ffffff" />
      <circle cx="38.7" cy="30.1" r="0.95" fill="#ffffff" />
      {/* THE SMILE — one confident arc */}
      <path
        d="M26.6 38.7c1.6 2.2 3.2 3.2 5.4 3.2s3.8-1 5.4-3.2"
        fill="none"
        stroke="#121216"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SonarLogo({
  className = "",
  markClassName = "h-6 w-6",
  wordClassName = "font-bold text-[14px] leading-none tracking-tight text-zinc-900",
  showWord = true,
  label = "SonarDocs",
}: {
  className?: string;
  markClassName?: string;
  wordClassName?: string;
  showWord?: boolean;
  label?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <GoluMark className={markClassName} title={label} />
      {showWord && <span className={wordClassName}>{label}</span>}
    </span>
  );
}
