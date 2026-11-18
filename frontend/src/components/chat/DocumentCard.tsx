"use client";

import { useEffect, useRef, useState } from "react";
import { GalleryBadge, OpenBadge, PdfBadge, WaBadge } from "@/components/chat/DownloadIcons";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * DocumentCard — THE INLINE A4 DOCUMENT CARD (the de-skilled architect's
 * artifact living IN the chat stream, always inside the CURRENT chat).
 *
 * - Live Mini-A4 Thumbnail: page 1 of the ACTUAL compiled A4 html, rendered
 *   in a real iframe scaled down, locked to the 1:1.414 A4 aspect — exact
 *   margins, headers and page breaks, never a placeholder icon.
 * - Quiet meta line: "Doc 1 · v3 · Made by AI · Nov 15, 1:47 PM" — one calm
 *   line, no chip walls (user mandate: "this much text cluttering").
 * - Guided Action Bar: [Send on WhatsApp] primary — the real PDF file
 *   through the system share sheet — then a quiet row: [Open] [Gallery]
 *   [PDF]. All 56px: one thumb.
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
  // THE HIGHLIGHT TARGETS (the rewrite's collision kill): two cards of the
  // SAME document (v1's card and the v2 card the edit just landed) used to
  // share the ids `doccard-share-doc_1` / `doccard-pic-doc_1` — and the
  // arrival pop resolved its glow target with getElementById, which returns
  // the FIRST match in DOM order: the OLD card glowed while the new card
  // sat quiet. THE FIRST-GENERATED-DOC HIGHLIGHT BUG, the other half. The
  // pop now aims through refs (the component's OWN buttons — no id lookup
  // can cross cards), and the ids that remain (QA hooks) are version-
  // scoped so two cards can never collide again.
  // THE LAZY THUMBNAIL (2026-11-17, #46 — the mobile memory diet): every
  // card used to keep a LIVE 794×1123 iframe from message zero, so a long
  // chat held N full document renders on a phone and the app got heavy.
  // The iframe mounts only when the card nears the viewport (300px) and
  // unmounts far off-screen; the arrival pop is NEVER throttled by it.
  const [thumbLive, setThumbLive] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setThumbLive(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setThumbLive(e.isIntersecting);
      },
      { rootMargin: "300px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // THE ARRIVAL (#57 THE CALM GUIDE): the mount pop (animate-pop-in) and
  // the ONE floating badge over the hero share button are the whole
  // signal — the old stack (the emerald border flash on a button that is
  // already green, the 250ms second pop on top of the mount pop, and the
  // share button pulsing a glow for five seconds) read as noise, not
  // guidance. THE TARGETS ARE REFS: this card's own badge, never a
  // same-document sibling's.
  const shareBtnRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!justArrived || framedRef.current) return;
    framedRef.current = true;
    const t = window.setTimeout(() => {
      // The eyes land on THE hero — the teacher-friendly share (user
      // mandate: WhatsApp is how teachers find their files again).
      const share = shareBtnRef.current || rootRef.current;
      triggerGuidancePop(share, "Tayyar! WhatsApp par bhejein ya PDF save karein", "emerald", {
        badgeId: `sd-badge-doc-${docId}-v${version}`,
        badgeMs: 3000,
        pop: false,
        flash: false,
      });
    }, 350);
    return () => window.clearTimeout(t);
  }, [justArrived, docId, version]);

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
      data-doc-card-key={`${docId}-v${version}`}
    >
      {/* One quiet meta line — version + when, no chip wall. THE NAYA
          MARK (#57): the fresh window's only trace on the card itself — a
          tiny calm chip that names the new arrival ("convincing signal",
          not a strobe) and leaves with the fresh window on its own. */}
      <div className="px-3.5 pt-3 pb-2">
        <p className="text-[10.5px] font-semibold text-zinc-400 truncate">
          Doc {docId.replace(/^doc_/, "") || "1"} · v{version}
          {made ? ` · AI ne banaya · ${made}` : ""}
          {justArrived && (
            <span
              className="ml-1.5 inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-px text-[9px] font-bold text-emerald-700 align-middle"
              role="status"
            >
              Naya
            </span>
          )}
        </p>
      </div>

      {/* The LIVE mini-A4 thumbnail — the real compiled page 1 */}
      <div className="px-3.5">
        <button
          onClick={onOpen}
          className="block w-full rounded-xl overflow-hidden border border-zinc-200 bg-zinc-50 hover:border-zinc-300 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20"
          title={`${title} kholein — poora A4 view`}
          aria-label={`${title} ka poora A4 view kholein`}
        >
          <div
            ref={thumbRef}
            className="relative w-full overflow-hidden bg-white"
            style={{ height: "auto", aspectRatio: `${A4_W} / ${A4_H}` }}
          >
            {thumbLive ? (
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
            ) : (
              <div className="w-full h-full flex items-end justify-start px-2 pb-1.5">
                <span className="text-[9px] font-semibold text-zinc-300">A4</span>
              </div>
            )}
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
          One thumb, no hunting, no shouting. Custom badge icons (research:
          NN/g — icons never ride alone; every badge has a Roman-Urdu
          label) + one calm helper line that says what each format does. */}
      <div className="p-3 pt-2 space-y-1.5">
        <button
          id={`doccard-share-${docId}-v${version}`}
          ref={shareBtnRef}
          onClick={onShare}
          disabled={busy || shareBusy}
          className="w-full h-12 rounded-xl bg-green-600 hover:bg-green-700 active:bg-green-800 text-white text-[14px] font-bold flex items-center justify-center gap-2 transition shadow-sm disabled:opacity-50"
          title="WhatsApp par bhejein — asli PDF file seedha aap ke phone se"
        >
          {shareBusy ? (
            <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin shrink-0" />
          ) : (
            <WaBadge size={19} className="shrink-0" />
          )}
          <span className="truncate">WhatsApp par bhejein</span>
        </button>
        <p className="px-0.5 text-[10.5px] font-semibold text-zinc-400 leading-tight">
          PDF print ke liye · Photo gallery mein jayegi
        </p>
        <div className="flex gap-2">
          <button
            id={`doccard-primary-${docId}-v${version}`}
            onClick={onOpen}
            disabled={busy}
            className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="Document kholein — poora A4 view"
          >
            <OpenBadge size={17} className="shrink-0" />
            <span className="truncate">Kholein</span>
          </button>
          <button
            id={`doccard-pic-${docId}-v${version}`}
            onClick={onSavePicture}
            disabled={busy || saveBusy}
            className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="Photo save karein — document ki saaf image"
          >
            {saveBusy ? (
              <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin shrink-0" />
            ) : (
              <GalleryBadge size={17} className="shrink-0" />
            )}
            <span className="truncate">Photo save</span>
          </button>
          <button
            onClick={onDownload}
            disabled={busy || downloadBusy}
            className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-400 text-zinc-600 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            title="PDF save karein — bilkul yehi pages, print ke liye best"
          >
            {downloadBusy ? (
              <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin shrink-0" />
            ) : (
              <PdfBadge size={17} className="shrink-0" />
            )}
            <span className="truncate">PDF save</span>
          </button>
        </div>
      </div>
    </div>
  );
}
