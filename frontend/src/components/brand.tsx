/**
 * brand.tsx — THE QUILLBYTES HOUSE MARK (#81, user mandate: "QuillBit name
 * … minimalist logo for site and favicon … a blob pen instead of ink blob
 * and quill" — the quote stays verbatim: the mark was born as QuillBit and
 * renamed QuillBytes in #89, the drawing never changed).
 *
 * The QuillBytes identity is drawn by hand as SVG components:
 *   - QuillMark  : the badge — an ink squircle carrying ONE minimalist
 *                  quill pen (a white capsule shaft, a nib, an emerald
 *                  breather dot and one falling ink drop): the pen the app
 *                  is named after. No face, no mascot parts — the mark and
 *                  Quill (the mascot) are two different beings.
 *   - QuillLogo  : the lockup — QuillMark + the wordmark, for headers.
 *
 * WHY THE CAPSULE PEN WON (chain of thought, 2026-11-23): three candidates
 * were drawn for the 16-pixel favicon strip — (a) a detailed feather with
 * barbs, (b) a bare diagonal stroke, (c) the capsule pen (shaft + nib +
 * ink dot). (a) turns to mud below 24px; (b) is anonymous — any app's
 * pencil; (c) reads as a PEN at 16px, survives dark and light surfaces,
 * and the falling ink dot IS the "Bytes" in QuillBytes — the mark explains
 * its own name (it began life as the "Bit" in QuillBit; the #89 rename
 * kept the drop and gained a plural).
 *
 * Colors are baked (the mark must survive on any surface): ink #121216,
 * paper #fafafc, emerald #10b981 — the app's own palette, never blue.
 */

export function QuillMark({
  className = "",
  title = "QuillBytes",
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
      {/* THE QUILL — one diagonal capsule pen, tip to the lower-left,
          drawn upright then rotated 45° so every edge stays true */}
      <g transform="rotate(45 32 32)">
        <rect x="27.5" y="8" width="9" height="32" rx="4.5" fill="#fafafc" />
        {/* the nib — a sleek shield under the shaft */}
        <path d="M 27.5 40 L 36.5 40 L 36.5 44.5 C 36.5 47.5 35 50 32 52.5 C 29 50 27.5 47.5 27.5 44.5 Z" fill="#e4e4e7" />
        {/* the breather hole — the pen's one emerald point on the nib */}
        <circle cx="32" cy="45" r="1.8" fill="#10b981" />
        {/* THE BYTES — one falling ink drop: the "Bytes" in QuillBytes */}
        <circle cx="32" cy="56.5" r="2.5" fill="#10b981" />
      </g>
    </svg>
  );
}

export function QuillLogo({
  className = "",
  markClassName = "h-6 w-6",
  wordClassName = "font-bold text-[14px] leading-none tracking-tight text-zinc-900",
  showWord = true,
  label = "QuillBytes",
}: {
  className?: string;
  markClassName?: string;
  wordClassName?: string;
  showWord?: boolean;
  label?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <QuillMark className={markClassName} title={label} />
      {showWord && <span className={wordClassName}>{label}</span>}
    </span>
  );
}
