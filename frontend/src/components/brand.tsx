/**
 * brand.tsx — THE HOUSE MARK (#77, minimalist mandate: "sonar docs should
 * have it's own minimalist logo and favicon" — "golu is different").
 *
 * The SonarDocs identity is drawn by hand as SVG components:
 *   - GoluMark   : the badge — an ink squircle carrying ONE sonar pulse
 *                  (a dot + two radiating arcs): the radar ping the app
 *                  is named after. No face, no mascot parts — the mark
 *                  and Golu are two different beings (user's law).
 *   - SonarLogo  : the lockup — GoluMark + the wordmark, for headers.
 *
 * WHY THE SONAR PULSE WON (chain of thought, 2026-11-22): four candidates
 * were drawn — (a) squircle + sonar pulse, (b) squircle + ink-blob
 * silhouette, (c) an S spun from arcs, (d) bare arcs without a container.
 * The test was the favicon strip: 16 pixels. (b) doubles Golu — the mascot
 * must not BE the logo; (c) turns to mush below 24px; (d) vanishes on
 * light surfaces. (a) reads at 16px, survives dark and light, and the
 * pulse IS the product's name — the mark explains itself.
 *
 * Colors are baked (the mark must survive on any surface): ink #121216,
 * emerald #10b981 / #34d399 — the app's own palette, never blue.
 */

export function GoluMark({
  className = "",
  title = "SonarDocs",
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
      {/* THE SONAR PULSE — one ping, radiating: the app's name made shape */}
      <circle cx="24" cy="44" r="5" fill="#10b981" />
      <path
        d="M 28.8 30.85 A 14 14 0 0 1 37.16 39.21"
        fill="none"
        stroke="#34d399"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <path
        d="M 31.5 23.33 A 22 22 0 0 1 44.67 36.48"
        fill="none"
        stroke="#10b981"
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.8"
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
