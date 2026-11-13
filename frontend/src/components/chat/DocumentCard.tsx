"use client";

import { useEffect, useRef } from "react";
import { Download, Eye } from "lucide-react";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * DocumentCard — THE INLINE A4 DOCUMENT CARD (the de-skilled architect's
 * artifact living IN the chat stream).
 *
 * - Live Mini-A4 Thumbnail: page 1 of the ACTUAL compiled A4 html, rendered
 *   in a real iframe scaled down, locked to the 1:1.414 A4 aspect — exact
 *   margins, headers and page breaks, never a placeholder icon.
 * - Version & Change Badge: "Doc #1 • Version 3" + the one-line
 *   summary_of_changes.
 * - Guided Action Bar: the full-width primary [Tap to Open Full A4 PDF] —
 *   flash-highlighted on arrival for 500ms — above the secondary
 *   [Instant Download PDF]. Both 56px tall: the whole card runs on one
 *   thumb.
 */

const A4_W = 794; // 210mm at 96dpi
const A4_H = 1123; // 297mm at 96dpi

interface DocumentCardProps {
  docId: string;
  version: number;
  title: string;
  summary?: string;
  pages?: number;
  /** The complete html — page 1 renders live inside the card. */
  html: string;
  busy?: boolean;
  /** Just landed this turn — pop in, flash emerald, badge the tap target. */
  justArrived?: boolean;
  onOpen: () => void;
  onDownload: () => void;
}

export default function DocumentCard({
  docId,
  version,
  title,
  summary,
  pages,
  html,
  busy = false,
  justArrived = false,
  onOpen,
  onDownload,
}: DocumentCardProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const framedRef = useRef(false);

  // THE ARRIVAL (the Highlight & Pop system): the card pops (250ms), the
  // action bar flashes emerald for 500ms, and the pill badge points at the
  // primary button.
  useEffect(() => {
    if (!justArrived || framedRef.current) return;
    framedRef.current = true;
    const t = window.setTimeout(() => {
      const bar = document.getElementById(`doccard-primary-${docId}`);
      triggerGuidancePop(bar || rootRef.current, "Tap here to view PDF 👆", "emerald", {
        badgeId: `sd-badge-doc-${docId}`,
        badgeMs: 3200,
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [justArrived, docId]);

  // The thumbnail scale follows the card's real width (the mini A4 always
  // fills the card edge-to-edge at the 1:1.414 ratio).
  useEffect(() => {
    const el = thumbRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 40) el.style.setProperty("--thumb-scale", String(w / A4_W));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={rootRef}
      className="mt-2 w-full max-w-full rounded-2xl border border-zinc-300 bg-white shadow-md overflow-hidden animate-pop-in"
      data-doc-card={docId}
    >
      {/* Version & change badge row */}
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-2">
        <span className="shrink-0 rounded-full bg-zinc-900 text-white text-[11px] font-bold px-2.5 py-1">
          Doc #{docId.replace(/^doc_/, "") || "1"} • Version {version}
        </span>
        {typeof pages === "number" && pages > 0 && (
          <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-500 text-[10px] font-bold px-2 py-1">
            A4 · {pages} page{pages === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {/* The LIVE mini-A4 thumbnail — the real compiled page 1 */}
      <div className="px-3.5">
        <button
          onClick={onOpen}
          className="block w-full rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/30"
          title={`Open ${title} — the full A4 PDF view`}
          aria-label={`Open the full A4 view of ${title}`}
        >
          <div
            ref={thumbRef}
            className="relative w-full overflow-hidden bg-white"
            style={{ height: "auto", aspectRatio: `${A4_W} / ${A4_H}` }}
          >
            <iframe
              title={`Document preview: ${title}`}
              srcDoc={html}
              sandbox="allow-same-origin"
              scrolling="no"
              tabIndex={-1}
              aria-hidden="true"
              style={{
                width: `${A4_W}px`,
                height: `${A4_H}px`,
                border: "0",
                transform: "scale(var(--thumb-scale, 0.42))",
                transformOrigin: "top left",
                pointerEvents: "none",
                display: "block",
              }}
            />
          </div>
        </button>
      </div>

      {/* Title + what changed */}
      <div className="px-3.5 pt-2.5 pb-1">
        <p className="text-[16px] font-bold text-zinc-900 leading-snug truncate">{title}</p>
        {summary ? (
          <p className="mt-0.5 text-[13px] text-zinc-500 font-medium leading-snug line-clamp-2">
            {summary}
          </p>
        ) : null}
      </div>

      {/* Guided action bar — one thumb, no hunting */}
      <div className="p-3.5 pt-2 space-y-2">
        <button
          id={`doccard-primary-${docId}`}
          onClick={onOpen}
          disabled={busy}
          className="w-full h-14 rounded-xl bg-zinc-900 hover:bg-zinc-700 active:bg-zinc-800 text-white text-[16px] font-bold flex items-center justify-center gap-2 transition shadow-sm disabled:opacity-50"
        >
          <Eye className="w-5 h-5" />
          Tap to Open Full A4 PDF
        </button>
        <button
          onClick={onDownload}
          disabled={busy}
          className="w-full h-14 rounded-xl border-2 border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[16px] font-bold flex items-center justify-center gap-2 transition disabled:opacity-50"
        >
          <Download className="w-5 h-5" />
          Instant Download PDF
        </button>
      </div>
    </div>
  );
}
