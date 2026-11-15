"use client";

/**
 * THE SONARDOCS DOWNLOAD ICON FAMILY (hand-built, one visual system).
 *
 * WHY CUSTOM (research pass, worklog #38): NN/g Icon Usability — "due to
 * the absence of a standard usage for most icons, text labels are
 * necessary." So every icon here rides WITH a Roman-Urdu label, and the
 * family exists to make the five delivery actions READ AT A GLANCE by a
 * teacher who has never used a file manager:
 *
 *   - one rounded-square BADGE per format (the shape says "an app-like
 *     action", the tint says which kind: red=PDF file, emerald=picture,
 *     green=WhatsApp, ink=print, zinc=generic save, outline=open);
 *   - a white GLYPH inside (document / photo / chat bubble / printer /
 *     eye / tray) drawn in the same 1.8px stroke language as the app;
 *   - a small DOWN ARROW chip on every "save to this device" action —
 *     the universal "it will land on your phone" cue.
 *
 * All icons are aria-hidden presentational SVGs (the button's label
 * carries the meaning), stroke-based, and scale via the `size` prop.
 * Compositor-friendly: they animate only via the parent button's
 * transform/opacity utilities, never internally.
 */

type IconProps = {
  /** Rendered px (square). Default 18 — matches the 16px lucide row. */
  size?: number;
  className?: string;
};

const SVG_PROPS = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  focusable: "false" as const,
  "aria-hidden": true,
};

/* THE DOWN-ARROW CHIP — shared by every "save to device" badge. A tiny
   white circle bottom-right carrying a down arrow: "this lands on YOUR
   phone". Positioned to read at 16-20px. */
function DownChip() {
  return (
    <g>
      <circle cx="17.2" cy="17.2" r="4.6" fill="#16a34a" stroke="white" strokeWidth="1.4" />
      <path d="M17.2 15v4.2" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M15.4 17.6l1.8 1.8 1.8-1.8" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

/** PDF — the red document badge: a white page with a red title band,
    fold corner, and the green down chip. "PDF save karein". */
export function PdfBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="#dc2626" stroke="#b91c1c" />
      <path d="M7 6.5h7.2l2.8 2.8v8.2a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5V8a1.5 1.5 0 0 1 1.5-1.5z" fill="white" stroke="#7f1d1d" />
      <path d="M14 6.8v2.6h2.7" fill="none" stroke="#7f1d1d" />
      <path d="M7.8 13.4h6.2M7.8 15.9h4.2" stroke="#dc2626" strokeWidth="1.4" />
      <DownChip />
    </svg>
  );
}

/** GALLERY — the emerald photo badge: framed picture, sun + mountains,
    down chip. "Photo save karein — gallery mein jayegi". */
export function GalleryBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="#059669" stroke="#047857" />
      <rect x="5.2" y="5.6" width="13.6" height="10.8" rx="1.8" fill="white" stroke="#064e3b" />
      <circle cx="9" cy="9" r="1.3" fill="#fbbf24" stroke="none" />
      <path d="M5.6 14.6l3.2-3.4 2.4 2.4 2.6-3 4.4 4.4" fill="none" stroke="#059669" />
      <DownChip />
    </svg>
  );
}

/** WHATSAPP — the green chat-bubble badge with the tail and the phone
    hand-set, the exact shape teachers already trust. "WhatsApp par
    bhejein". */
export function WaBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="#25d366" stroke="#1aa851" />
      <path
        d="M12 5.4a6.4 6.4 0 0 0-5.5 9.7L5.5 18.5l3.5-.9A6.4 6.4 0 1 0 12 5.4z"
        fill="white"
        stroke="#0f766e"
      />
      <path
        d="M9.6 9c.2-.5.4-.5.6-.5h.5c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.5l-.5.6c-.1.1-.1.3 0 .4.4.7 1.1 1.4 1.9 1.8.2.1.3.1.5-.1l.6-.6c.2-.2.3-.2.5-.1l1.5.8c.2.1.3.2.3.4a1.6 1.6 0 0 1-1 1.4c-.4.2-1 .3-2.1-.1a7 7 0 0 1-3.6-3.1c-.5-.9-.6-1.7-.4-2.3z"
        fill="#25d366"
        stroke="none"
      />
    </svg>
  );
}

/** PRINT — the ink printer badge: paper sliding into the machine.
    "Print karein". */
export function PrintBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="#3f3f46" stroke="#27272a" />
      <rect x="7" y="4.8" width="10" height="4.6" rx="1" fill="white" stroke="#18181b" />
      <rect x="5" y="9.4" width="14" height="6.2" rx="1.6" fill="#e4e4e7" stroke="#18181b" />
      <circle cx="16.6" cy="11.6" r="0.9" fill="#16a34a" stroke="none" />
      <rect x="8.2" y="13.4" width="7.6" height="5.8" rx="1" fill="white" stroke="#18181b" />
      <path d="M9.8 15.4h4.4M9.8 17.2h3" stroke="#71717a" strokeWidth="1.3" />
    </svg>
  );
}

/** OPEN — the outlined page badge: the quiet "look at the full document".
    "Document kholein". */
export function OpenBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="white" stroke="#a1a1aa" />
      <path d="M8.4 5.6h5.4l2.6 2.6v9.2a1.2 1.2 0 0 1-1.2 1.2H8.4a1.2 1.2 0 0 1-1.2-1.2V6.8a1.2 1.2 0 0 1 1.2-1.2z" fill="#fafafa" stroke="#52525b" />
      <path d="M13.6 5.8v2.6h2.6" fill="none" stroke="#52525b" />
      <path d="M9.2 12.6h5.6M9.2 15h3.8" stroke="#a1a1aa" strokeWidth="1.4" />
    </svg>
  );
}

/** TRAY — the neutral generic save (file_ready chips, merged PDFs).
    "File save karein". */
export function TrayBadge({ size = 18, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} {...SVG_PROPS}>
      <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="#52525b" stroke="#3f3f46" />
      <path d="M12 5.6v6.6" stroke="white" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M9.4 9.8l2.6 2.6 2.6-2.6" stroke="white" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.6 13.4v3.2a1.8 1.8 0 0 0 1.8 1.8h9.2a1.8 1.8 0 0 0 1.8-1.8v-3.2" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
