"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { Check, Eye, Loader2, PencilLine, PenLine, Printer, ZoomIn, ZoomOut } from "@/components/icons";
// S3 (#89): html2canvas is lazy — loaded only if the browser-engine raster
// can't handle a page. It no longer rides the first paint.
import { captureSheetsWithBrowserEngine } from "@/lib/a4Raster";
import type { DocumentArtifact } from "@/lib/api";

/**
 * A4Preview — THE TRUE WYSIWYG VIEWER (the de-skilling pivot).
 *
 * The document IS the html the AI wrote. It renders inside a sandboxed
 * iframe at strict A4 sheet size (210mm x 297mm, `@page { size: A4;
 * margin: 0; }`), scaled to fit — the on-screen page breaks, margins and
 * overflows are EXACTLY what the print pipeline produces, so "Download
 * PDF" simply prints this very iframe (user mandate: "the preview pane
 * must display ... a strict 210mm x 297mm ... canvas with @page CSS rules
 * that matches the PDF 1:1").
 *
 * THE VIEWER, NOT AN ADJUSTER (user mandate): this pane shows the document
 * and sends it (print / PDF). It never edits — changes are asked for in
 * the chat. What it DOES carry is THE MARKER: the teacher taps "Mark",
 * drops numbered pins on the sheet where something should change, and the
 * NEXT chat message rides those anchors ("Mark 1 at 62% from the top").
 *
 * Hot reload: the srcdoc swaps the moment the artifact's html changes —
 * the teacher sees every author edit land live. Version chips flip between
 * the versioned states deterministically (select_version). capturePages()
 * screenshots every rendered sheet for THE VISION SELF-CORRECTION LOOP.
 */

/** The frame CSS injected INSIDE the iframe: the preview chrome (gray
 *  backdrop, sheet shadows, sheet gap) that must NOT print — plus the
 *  data-just-updated flash contract: the blocks the AI just edited flash
 *  with a soft amber highlight box for 600ms when the freshly edited
 *  document opens (the spec's Visual Change Highlighting). */
const FRAME_CSS = `
  html, body { margin: 0; padding: 0; background: #e4e4e7; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page {
    margin: 8mm auto !important;
    background: #fff !important;
    box-shadow: 0 1px 3px rgba(0,0,0,.25), 0 6px 18px rgba(0,0,0,.12) !important;
    overflow: hidden;
  }
  @media print {
    html, body { background: #fff; }
    .page {
      margin: 0 !important;
      box-shadow: none !important;
      overflow: visible !important;
      height: auto !important;
    }
  }
  @keyframes sd-just-updated-flash {
    0% { background-color: #FEF3C7; box-shadow: 0 0 0 2.5px #f59e0b; }
    60% { background-color: #FEF3C7; box-shadow: 0 0 0 2.5px #f59e0b; }
    100% { background-color: transparent; box-shadow: 0 0 0 0 transparent; }
  }
  [data-just-updated="true"], [data-just-updated="True"], [data-just-updated] {
    animation: sd-just-updated-flash 600ms ease-out 1 both;
    border-radius: 2px;
  }
`;

/** Inject the print contract + the frame chrome into an artifact's html. */
export function buildPreviewDoc(html: string): string {
  const frame = `<style data-sd-frame>${FRAME_CSS}</style>`;
  const print = `<style data-sd-print>
    @font-face { font-family: 'Amiri'; src: url('/fonts/Amiri-Regular.ttf') format('truetype'); font-weight: 400; }
    @font-face { font-family: 'Amiri'; src: url('/fonts/Amiri-Bold.ttf') format('truetype'); font-weight: 700; }
    @font-face { font-family: 'Lateef'; src: url('/fonts/Lateef-Regular.ttf') format('truetype'); font-weight: 400; }
    @page { size: A4; margin: 0; }
  </style>`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${print}${frame}</head>`);
  }
  if (/<body[^>]*>/i.test(html)) {
    return html.replace(/<body[^>]*>/i, (m) => `${m}${print}${frame}`);
  }
  // No structure at all — wrap it.
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${print}${frame}</head><body><div class="page">${html}</div></body></html>`;
}

export interface A4PreviewHandle {
  /** Screenshot every rendered A4 sheet, in order (the vision QA input).
   *  `scale` bumps the capture resolution — 2 gives print-quality sheets
   *  for the instant PDF export. */
  capturePages: (scale?: number) => Promise<string[]>;
  /** Print the EXACT preview (the chat's Download-PDF button for the html
   *  artifact — what you see is the PDF). */
  print: () => void;
}

/** THE SPOT the teacher pinned, measured by the pane at tap time. */
export interface MarkSpot {
  /** 1-based page the pin lives on (measured from the real .page boxes). */
  page: number;
  /** Horizontal position within that page, 0-100 (% from the page's left edge). */
  xPct: number;
  /** Vertical position within that page, 0-100 (% from the page's top edge). */
  yPct: number;
  /** Absolute layout Y inside the iframe content (px) — the pin renders
   *  exactly here at any zoom (× the current scale). */
  topPx: number;
}

export interface A4Mark extends MarkSpot {
  /** Stable React key (the pin's LABEL is always its document order —
   *  remove one and the rest renumber themselves). */
  key: number;
}

interface A4PreviewProps {
  artifact: DocumentArtifact;
  /** Busy while the turn streams — the chips stay disabled. */
  busy?: boolean;
  /** Tap a version chip -> the parent runs select_version + refreshes. */
  onVersionChange?: (v: number) => void;
  /** THE MARKER — pins the teacher drops, anchored into the next message.
   *  A pin lands EXACTLY where the teacher tapped (page + x + y measured
   *  from the real sheet boxes), never snapped to a center line. */
  markMode?: boolean;
  marks?: A4Mark[];
  onToggleMarks?: () => void;
  onAddMark?: (spot: MarkSpot) => void;
  onRemoveMark?: (key: number) => void;
  /** CHUNK 4 — the EDIT DOOR: opens the artifact view (PaperSheet) whose
   *  Edit button leads to the Question & Section Card Editor. The pane
   *  itself stays a pure viewer/print surface (Chunk 2 unifies the
   *  viewers; this bridge just makes the editor reachable from the doc). */
  onEdit?: () => void;
  ref?: Ref<A4PreviewHandle>;
}

export default function A4Preview({
  artifact,
  busy = false,
  onVersionChange,
  markMode = false,
  marks = [],
  onToggleMarks,
  onAddMark,
  onRemoveMark,
  onEdit,
  ref,
}: A4PreviewProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(0.5);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const [pageCount, setPageCount] = useState(1);
  const [ready, setReady] = useState(false);
  // The iframe's LAYOUT height (it is transform-scaled on screen) — the
  // marker's math needs layout*zoom to know where the VISIBLE sheet ends.
  const [frameH, setFrameH] = useState(1123);
  const switching = false;
  // THE MARKER'S MAP: each rendered .page's box in iframe LAYOUT px, so a
  // tap converts into (page, % down the page, % across the page) — anchors
  // the AI can actually find, pins that stay put through zoom and re-fit.
  const pageRectsRef = useRef<Array<{ top: number; left: number; width: number; height: number }>>([]);
  const measurePages = useCallback((idoc: Document) => {
    try {
      pageRectsRef.current = Array.from(
        idoc.querySelectorAll<HTMLElement>(".page")
      ).map((p) => ({
        top: p.offsetTop,
        left: p.offsetLeft,
        width: p.offsetWidth || 794,
        height: p.offsetHeight || 1123,
      }));
    } catch {
      pageRectsRef.current = [];
    }
  }, []);

  // Scale-to-fit: the A4 sheet is 794px wide at 96dpi (210mm); the pane's
  // content box decides the base scale, the zoom knob multiplies it.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth - 24;
      if (w > 80) setFit(w / 794);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // THE PINCH (#59, user mandate: the single letter "can be zoomed in and
  // zoomed out on" — on a phone that means FINGERS, not tiny +/- buttons):
  // two fingers on the sheet pinch the zoom between the same 0.4–2.5 band
  // the buttons use. Native listeners (React's root touchmove is passive,
  // so preventDefault would never stick) with { passive: false } on the
  // move; the wrapper's touch-action keeps one-finger scroll with the
  // browser and claims the pinch for us.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let pinch: { dist: number; zoom: number } | null = null;
    const twoDist = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      pinch =
        e.touches.length === 2
          ? { dist: twoDist(e.touches), zoom: zoomRef.current }
          : null;
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      const d = twoDist(e.touches);
      if (pinch.dist <= 0 || d <= 0) return;
      e.preventDefault();
      const next = Math.min(2.5, Math.max(0.4, pinch.zoom * (d / pinch.dist)));
      setZoom(+next.toFixed(3));
    };
    const onEnd = () => {
      pinch = null;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  // HOT RELOAD: the srcdoc swaps the moment the artifact's html changes.
  const doc = useMemo(() => buildPreviewDoc(artifact.html || ""), [artifact.html]);

  const handleLoad = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    setReady(true);
    try {
      // measurePages runs inside the block below (it needs the document).
      const idoc = frame.contentDocument;
      if (!idoc) return;
      const pages = idoc.querySelectorAll(".page");
      setPageCount(Math.max(1, pages.length));
      measurePages(idoc);
      // The iframe grows with its content; the wrapper scrolls.
      const grow = () => {
        const h = idoc.body?.scrollHeight || 0;
        if (h > 0) {
          frame.style.height = `${h + 24}px`;
          setFrameH(h + 24);
        }
        measurePages(idoc); // late fonts move the page boxes too
      };
      grow();
      setTimeout(grow, 250); // late fonts / images
    } catch {
      /* sandboxed math */
    }
  }, []);

  const scale = Math.max(0.12, fit * zoom);

  const printDocument = useCallback(() => {
    const frame = frameRef.current;
    if (!frame?.contentWindow) return;
    // The EXACT preview prints — same html, same @page rules: the PDF is
    // 1:1 with what the teacher sees (true WYSIWYG, no second engine).
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }, []);

  // The vision QA loop's client half — screenshots of every sheet, at any
  // capture scale (1.2 = the QA round; 2 = print-quality for the PDF).
  // THE BROWSER-ENGINE RASTER FIRST (#48): the sheet is re-rendered by the
  // SAME engine that draws this preview (SVG foreignObject), so Arabic-script
  // shaping, bidi, tables and headers survive byte-for-byte — html2canvas
  // (which re-implements text layout and floats RTL words) only stands in as
  // the fallback for pages it can handle (external images).
  const capturePages = useCallback(async (scale = 1.2): Promise<string[]> => {
    const frame = frameRef.current;
    const idoc = frame?.contentDocument;
    if (!idoc) return [];
    if (idoc.fonts) await Promise.race([idoc.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
    const sheets = Array.from(idoc.querySelectorAll<HTMLElement>(".page"));
    // #51 (the whole document or nothing): the old slice(0, 4) silently
    // truncated a 5+ page paper — page 5 onward just never reached the PDF
    // or the gallery, while the chip promised "A4 · 7p". Every page goes.
    const targets = sheets.length ? sheets : [idoc.body];
    if (scale >= 2 && targets.some((el) => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) {
      // A fixed-height page can hide overflowing text while still appearing
      // A4-shaped. Never export a silently clipped screenshot.
      throw new Error("Page overflow: use browser print to preserve content and font size.");
    }
    const engineShots = await captureSheetsWithBrowserEngine(
      idoc,
      targets,
      scale,
      scale >= 2 ? "image/png" : "image/jpeg",
      scale >= 2 ? undefined : 0.86
    );
    if (engineShots && engineShots.length === targets.length) return engineShots;
    const { default: html2canvas } = await import("html2canvas");
    const shots: string[] = [];
    for (const el of targets) {
      const canvas = await html2canvas(el, {
        scale,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        windowWidth: el.scrollWidth || 794,
        windowHeight: el.scrollHeight || 1123,
      });
      shots.push(
        scale >= 2
          ? canvas.toDataURL("image/png")
          : canvas.toDataURL("image/jpeg", 0.82)
      );
    }
    return shots;
  }, []);

  useImperativeHandle(ref, () => ({ capturePages, print: printDocument }), [
    capturePages,
    printDocument,
  ]);

  const pickVersion = useCallback(
    (v: number) => {
      if (busy || switching || v === artifact.current) return;
      // The parent owns the session id + the API call (select_version is a
      // real persisted mutation); the chip only signals the intent.
      onVersionChange?.(v);
    },
    [artifact.current, busy, switching, onVersionChange]
  );

  const versions = artifact.versions || [];

  /** THE MARKER (rebuilt): a tap on the shield converts into REAL sheet
   *  coordinates — which page, how far down THAT page, how far across —
   *  and the pin renders exactly at the tap point (layout px × the live
   *  scale). No more center-snapping: the pin is where the finger was. */
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent) => {
      if (!markMode || !onAddMark) return;
      const el = contentRef.current;
      if (!el || scale <= 0) return;
      const rects = pageRectsRef.current;
      if (!rects.length) return;
      const rect = el.getBoundingClientRect();
      // Visual px -> iframe LAYOUT px (the iframe is transform-scaled).
      const layoutX = (e.clientX - rect.left) / scale;
      const layoutY = (e.clientY - rect.top) / scale;
      let idx = rects.findIndex(
        (r) => layoutY >= r.top && layoutY < r.top + r.height
      );
      if (idx === -1) idx = layoutY < rects[0].top ? 0 : rects.length - 1;
      const r = rects[idx];
      const clampPct = (v: number, lo: number, hi: number) =>
        Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10;
      const xPct = clampPct(((layoutX - r.left) / r.width) * 100, 3, 97);
      const yPct = clampPct(((layoutY - r.top) / r.height) * 100, 2, 98);
      onAddMark({
        page: idx + 1,
        xPct,
        yPct,
        topPx: Math.round(r.top + (yPct / 100) * r.height),
      });
    },
    [markMode, onAddMark, scale]
  );

  // THE PIN LABELS: always sequential in document order (top-to-bottom,
  // left-to-right) — remove pin 2 and 3 becomes 2, every time.
  const orderedMarks = useMemo(
    () => [...marks].sort((a, b) => a.topPx - b.topPx || a.xPct - b.xPct),
    [marks]
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-zinc-200">
      {/* Toolbar — identity left, the viewer's tools right. No editing. */}
      <div className="shrink-0 h-11 flex items-center gap-1 px-2 border-b border-zinc-300 bg-white/85 backdrop-blur">
        <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-bold text-zinc-700">
          <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate max-w-[110px] sm:max-w-[200px]">{artifact.title || "Document"}</span>
          <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 text-[9.5px] font-bold text-zinc-500">
            A4 · {pageCount}p
          </span>
        </span>

        <div className="flex-1" />

        {/* Version chips — the versioned states, one tap each. #51: they
            used to be desktop-only (hidden below the sm breakpoint) — the
            mobile doc pane, where mobile-first teachers live, had NO way to
            see an old version at all. Now they show everywhere, scrollable. */}
        {versions.length > 1 && (
          <div
            className="flex items-center gap-1 mr-1 overflow-x-auto sd-chat-scroll max-w-[42%]"
            role="tablist"
            aria-label="Document versions"
          >
            {versions.map((v) => (
              <button
                key={v.v}
                role="tab"
                aria-selected={v.v === artifact.current}
                disabled={busy || switching}
                onClick={() => void pickVersion(v.v)}
                title={v.note ? `v${v.v} — ${v.note}` : `Version ${v.v}`}
                className={`h-6 min-w-6 px-1.5 rounded-md text-[10px] font-bold border transition ${
                  v.v === artifact.current
                    ? "bg-zinc-900 text-white border-zinc-900"
                    : "bg-white text-zinc-500 border-zinc-300 hover:border-zinc-500 hover:text-zinc-800"
                } disabled:opacity-50`}
              >
                v{v.v}
              </button>
            ))}
          </div>
        )}

        {/* THE EDIT DOOR (Chunk 4): the card editor lives behind the
            artifact view — one tap from the doc itself. */}
        {onEdit && (
          <button
            onClick={onEdit}
            className="h-7 px-2 rounded-md border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 text-[11px] font-bold flex items-center gap-1 transition"
            title="Edit karein — sawal cards chun kar badlein"
            aria-label="Document edit kholen"
          >
            <PencilLine className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Edit</span>
          </button>
        )}

        {/* THE MARKER (user mandate): tap Mark, tap the sheet, pin the
            spot — then ask in the chat; the pins ride the next message.
            The badge shows how many pins are waiting. */}
        {onToggleMarks && (
          <button
            onClick={onToggleMarks}
            className={`relative w-7 h-7 rounded-md flex items-center justify-center transition ${
              markMode
                ? "bg-zinc-900 text-white"
                : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
            }`}
            title={markMode ? "Marking chalu — sheet par tap karein" : "Koi jagah mark karein"}
            aria-label="Document par jagah mark karein"
            aria-pressed={markMode}
          >
            <PenLine className="w-4 h-4" />
            {marks.length > 0 && (
              <span
                className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center"
                aria-hidden
              >
                {marks.length}
              </span>
            )}
          </button>
        )}
        <button
          onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.15).toFixed(2)))}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition disabled:opacity-40"
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))}
          className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition disabled:opacity-40"
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={() => setZoom(1)}
          className="h-7 px-1.5 rounded-md text-[10px] font-bold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title="Reset zoom"
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          onClick={printDocument}
          className="h-7 px-2.5 rounded-md bg-zinc-900 hover:bg-zinc-700 text-white text-[11px] font-bold flex items-center gap-1.5 transition"
          title="Print karein — bilkul yehi page print hoga"
          aria-label="Print the exact A4 view"
        >
          <Printer className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Print</span>
        </button>
      </div>

      {artifact.research && (
        <details className="border-b border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700">
          <summary className="cursor-pointer font-semibold">Research sources ({artifact.research.sources?.length || 0})</summary>
          <p className="mt-2 text-zinc-500">Sources for the original generation. Check relevance, edition and current status before use; later edits may not be reviewed.</p>
          <ul className="mt-2 space-y-1">
            {(artifact.research.sources || []).map((source) => (
              <li key={source.id}>
                {source.id} · {source.kind} · {(source.url || "").startsWith("https://") ? (
                  <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline">{source.title || source.url}</a>
                ) : (source.title || "Source")}
              </li>
            ))}
          </ul>
          {(artifact.research.evidence || []).map((item, index) => (
            <p className="mt-2 text-zinc-600" key={`${item.source_id}-${index}`}>
              {item.source_id}{item.page != null ? ` · page ${item.page}` : ""}: “{item.quote}”
            </p>
          ))}
          {artifact.research.prediction?.summary && (
            <div className="mt-2 text-zinc-500">
              <p>Coaching search summary (unverified): {artifact.research.prediction.summary}</p>
              {(artifact.research.prediction.urls || []).filter((url) => url.startsWith("https://")).map((url, index) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="mr-2 underline">Prediction source {index + 1}</a>
              ))}
            </div>
          )}
        </details>
      )}

      {/* THE MARK-MODE GUIDE (the old mode was a silent icon): one calm
          amber line that says exactly what marking is for, with the live
          count and a thumb-reach Done. */}
      {markMode && (
        <div
          className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-amber-50 border-b border-amber-200 text-[11.5px] font-semibold text-amber-900"
          role="status"
        >
          <PenLine className="w-3.5 h-3.5 shrink-0 text-amber-700" />
          <span className="min-w-0 flex-1">
            Sheet par tap karein — pin lag jayega · pin pe tap karein to hat jayega
            {marks.length > 0
              ? marks.length === 1
                ? " · 1 pin agle message mein jayega"
                : ` · ${marks.length} pins agle message mein jayenge`
              : ""}
          </span>
          <button
            onClick={onToggleMarks}
            className="shrink-0 h-7 px-2.5 rounded-md bg-amber-900 hover:bg-amber-800 text-white text-[11px] font-bold flex items-center gap-1 transition"
            title="Marking mukammal"
            aria-label="Marking mukammal"
          >
            <Check className="w-3.5 h-3.5" />
            Done
          </button>
        </div>
      )}

      {/* The A4 canvas — a pure viewer; in mark mode the SHIELD below
          catches taps (this wrapper must NOT also listen — one tap, one
          pin; the shield is the single entry). */}
      <div
        ref={wrapRef}
        className={`flex-1 min-h-0 overflow-auto sd-chat-scroll px-2 py-3 [touch-action:pan-x_pan-y] ${
          markMode ? "cursor-crosshair select-none" : ""
        }`}
      >
        <div
          ref={contentRef}
          className="relative mx-auto origin-top transition-[width] duration-150"
          style={{ width: `${794 * scale}px` }}
        >
          {!ready && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <Loader2 className="w-5 h-5 animate-spin text-zinc-400" />
            </div>
          )}
          <iframe
            ref={frameRef}
            title="A4 document preview — exactly what prints"
            srcDoc={doc}
            onLoad={handleLoad}
            sandbox="allow-same-origin allow-modals"
            style={{
              width: "794px",
              minHeight: "1123px",
              border: "0",
              transform: `scale(${scale})`,
              transformOrigin: "top left",
              background: "transparent",
              display: "block",
              visibility: ready ? "visible" : "hidden",
            }}
          />
          {/* THE MARK SHIELD: in mark mode a transparent sheet rides ABOVE
              the iframe — the sandboxed document would swallow every click
              otherwise, and the pins would never land. Its height is the
              VISIBLE sheet (layout × zoom), never the raw layout box. */}
          {markMode && (
            <div
              className="absolute left-0 right-0 top-0 z-[5] cursor-crosshair"
              style={{ height: frameH * scale }}
              onClick={handleCanvasClick}
              aria-label="Sheet par jagah mark karein"
              role="application"
            />
          )}
          {/* THE PINS — each one exactly where the teacher tapped: layout
              px × the live scale (tracks zoom), horizontal % of the sheet.
              Counter-scaled size keeps them crisp at any zoom; the LABEL is
              the document order, renumbered the moment one is removed. */}
          {orderedMarks.map((mk, i) => (
            <button
              key={mk.key}
              onClick={(e) => {
                e.stopPropagation();
                if (markMode) onRemoveMark?.(mk.key);
              }}
              className={`absolute z-10 flex items-center justify-center rounded-full font-bold shadow-md transition ${
                markMode
                  ? "bg-red-500 text-white hover:bg-red-600 ring-2 ring-white"
                  : "bg-red-500 text-white ring-2 ring-white"
              }`}
              style={{
                top: `${mk.topPx * scale}px`,
                left: `${mk.xPct}%`,
                width: `${22 / scale}px`,
                height: `${22 / scale}px`,
                fontSize: `${11 / scale}px`,
                transform: "translate(-50%, -50%)",
              }}
              title={
                markMode
                  ? `Mark ${i + 1} (page ${mk.page}) — hatane ke liye tap karein`
                  : `Mark ${i + 1} — page ${mk.page}, ${Math.round(mk.yPct)}% neeche`
              }
              aria-label={`Mark ${i + 1}, page ${mk.page}${markMode ? " — hatane ke liye tap karein" : ""}`}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </div>

      {/* The quiet footer — one fact left, one cue right. No dead chevrons. */}
      <div className="shrink-0 h-8 flex items-center justify-between px-3 text-[10px] font-semibold text-zinc-500 bg-white/70 border-t border-zinc-300">
        <span>A4 · 210 × 297 mm</span>
        {marks.length > 0 && (
          <span className="text-red-600">
            {marks.length === 1 ? "1 mark" : `${marks.length} marks`} page{marks.length === 1 ? ` ${orderedMarks[0]?.page}` : `s ${Array.from(new Set(orderedMarks.map((m) => m.page))).join(", ")}`} par — chat mein batayen kya badalna hai
          </span>
        )}
      </div>
    </div>
  );
}
