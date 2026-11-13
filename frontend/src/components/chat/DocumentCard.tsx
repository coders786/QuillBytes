"use client";

import { useEffect, useRef } from "react";
import { Eye, FileDown, ImageDown, MessageCircle } from "lucide-react";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * DocumentCard — THE INLINE A4 DOCUMENT CARD (the de-skilled architect's
 * artifact living IN the chat stream, always inside the CURRENT chat).
 *
 * - Live Mini-A4 Thumbnail: page 1 of the ACTUAL compiled A4 html, rendered
 *   in a real iframe scaled down, locked to the 1:1.414 A4 aspect — exact
 *   margins, headers and page breaks, never a placeholder icon.
 * - Version & Change Badge: "Doc #1 • Version 3" + the one-line
 *   summary_of_changes + THE MADE-BY-AI DATE & TIME (user mandate).
 * - Guided Action Bar: [Tap to Open Full A4 PDF] primary, then the big
 *   GREEN [Share on WhatsApp / Send File] (the real PDF file through the
 *   system share sheet) and [Save as Picture (To Gallery)] — both soft-glow
 *   right after arrival so the teacher's eyes land exactly there — and the
 *   [Instant Download PDF] as the desktop fallback. All 56px: one thumb.
 */

const A4_W = 794; // 210mm at 96dpi
const A4_H = 1123; // 297mm at 96dpi

interface DocumentCardProps {
  docId: string;
  version: number;
  title: string;
  summary?: string;
  pages?: number;
  /** ISO timestamp the AI made this version (rides the landing event). */
  madeAt?: string;
  /** The complete html — page 1 renders live inside the card. */
  html: string;
  busy?: boolean;
  /** Just landed this turn — pop in, flash emerald, glow the share/save. */
  justArrived?: boolean;
  onOpen: () => void;
  onDownload: () => void;
  /** THE PRIMARY SHARE — the real PDF file into WhatsApp / Email / apps. */
  onShare: () => void;
  /** "Save as Picture (To Gallery)" — high-res JPG through the share sheet. */
  onSavePicture: () => void;
  shareBusy?: boolean;
  saveBusy?: boolean;
  downloadBusy?: boolean;
}

function madeLabel(iso: string | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function DocumentCard({
  docId,
  version,
  title,
  summary,
  pages,
  madeAt,
  html,
  busy = false,
  justArrived = false,
  onOpen,
  onDownload,
  onShare,
  onSavePicture,
  shareBusy = false,
  saveBusy = false,
  downloadBusy = false,
}: DocumentCardProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const framedRef = useRef(false);

  // THE ARRIVAL (the Highlight & Pop system): the card pops (250ms), the
  // action bar flashes emerald for 500ms, the pill badge points at the
  // primary button, and the SHARE button glows softly for ~5s — the next
  // tap should never be a guess.
  useEffect(() => {
    if (!justArrived || framedRef.current) return;
    framedRef.current = true;
    const t = window.setTimeout(() => {
      // The eyes land on THE hero — the teacher-friendly share (user
      // mandate: WhatsApp is how teachers find their files again).
      const share = document.getElementById(`doccard-share-${docId}`);
      const bar = document.getElementById(`doccard-primary-${docId}`);
      triggerGuidancePop(share || bar || rootRef.current, "Share it on WhatsApp", "emerald", {
        badgeId: `sd-badge-doc-${docId}`,
        badgeMs: 3200,
      });
      share?.classList.add("sd-glow-soft");
      window.setTimeout(() => share?.classList.remove("sd-glow-soft"), 5200);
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

  const made = madeLabel(madeAt);

  return (
    <div
      ref={rootRef}
      className="mt-2 w-full max-w-full rounded-2xl border border-zinc-200 bg-white shadow-md overflow-hidden animate-pop-in"
      data-doc-card={docId}
    >
      {/* Version & change badge row */}
      <div className="flex items-center gap-1.5 px-3.5 pt-3 pb-2 flex-wrap">
        <span className="shrink-0 rounded-full bg-zinc-900 text-white text-[10.5px] font-semibold px-2.5 py-1">
          Doc #{docId.replace(/^doc_/, "") || "1"} • Version {version}
        </span>
        {typeof pages === "number" && pages > 0 && (
          <span className="shrink-0 rounded-full bg-zinc-50 border border-zinc-200 text-zinc-500 text-[10px] font-semibold px-2 py-1">
            A4 · {pages} page{pages === 1 ? "" : "s"}
          </span>
        )}
        {made && (
          <span className="shrink-0 rounded-full bg-zinc-50 border border-zinc-200 text-zinc-400 text-[10px] font-medium px-2 py-1">
            Made by AI · {made}
          </span>
        )}
      </div>

      {/* The LIVE mini-A4 thumbnail — the real compiled page 1 */}
      <div className="px-3.5">
        <button
          onClick={onOpen}
          className="block w-full rounded-xl overflow-hidden border border-zinc-200 bg-zinc-50 hover:border-zinc-300 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20"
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

      {/* Guided action bar — ONE hero (the green WhatsApp share — how
          teachers keep their files) and a quiet row for everything else.
          One thumb, no hunting, no shouting. */}
      <div className="p-3 pt-2 space-y-1.5">
        <button
          id={`doccard-share-${docId}`}
          onClick={onShare}
          disabled={busy || shareBusy}
          className="w-full h-12 rounded-xl bg-green-600 hover:bg-green-700 active:bg-green-800 text-white text-[14px] font-bold flex items-center justify-center gap-2 transition shadow-sm disabled:opacity-50"
          title="Share on WhatsApp / Send File — the real PDF file, straight from your phone"
        >
          {shareBusy ? (
            <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin shrink-0" />
          ) : (
            <MessageCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="truncate">Share on WhatsApp / Send File</span>
        </button>
        <div className="flex gap-2">
          <button
            id={`doccard-primary-${docId}`}
            onClick={onOpen}
            disabled={busy}
            className="flex-1 min-w-0 h-10 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="Open the full A4 view"
          >
            <Eye className="w-4 h-4 shrink-0" />
            <span className="truncate">Open A4</span>
          </button>
          <button
            id={`doccard-pic-${docId}`}
            onClick={onSavePicture}
            disabled={busy || saveBusy}
            className="flex-1 min-w-0 h-10 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="Save as Picture (To Gallery) — a high-res image of the document"
          >
            {saveBusy ? (
              <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin shrink-0" />
            ) : (
              <ImageDown className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">Save Picture</span>
          </button>
          <button
            onClick={onDownload}
            disabled={busy || downloadBusy}
            className="flex-1 min-w-0 h-10 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="Instant Download PDF — the exact A4 sheets you see"
          >
            {downloadBusy ? (
              <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin shrink-0" />
            ) : (
              <FileDown className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">Download PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
