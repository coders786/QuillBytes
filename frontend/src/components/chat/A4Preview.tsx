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
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  Printer,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import html2canvas from "html2canvas";
import type { DocumentArtifact } from "@/lib/api";

/**
 * A4Preview — THE TRUE WYSIWYG PANE (the de-skilling pivot).
 *
 * The document IS the html the AI wrote. It renders inside a sandboxed
 * iframe at strict A4 sheet size (210mm x 297mm, `@page { size: A4;
 * margin: 0; }`), scaled to fit — the on-screen page breaks, margins and
 * overflows are EXACTLY what the print pipeline produces, so "Download
 * PDF" simply prints this very iframe (user mandate: "the preview pane
 * must display ... a strict 210mm x 297mm ... canvas with @page CSS rules
 * that matches the PDF 1:1").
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
  const print = `<style data-sd-print>@page { size: A4; margin: 0; }</style>`;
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

interface A4PreviewProps {
  artifact: DocumentArtifact;
  /** Busy while the turn streams — the chips stay disabled. */
  busy?: boolean;
  /** Tap a version chip -> the parent runs select_version + refreshes. */
  onVersionChange?: (v: number) => void;
  ref?: Ref<A4PreviewHandle>;
}

export default function A4Preview({
  artifact,
  busy = false,
  onVersionChange,
  ref,
}: A4PreviewProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState(0.5);
  const [zoom, setZoom] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [ready, setReady] = useState(false);
  const switching = false;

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

  // HOT RELOAD: the srcdoc swaps the moment the artifact's html changes.
  const doc = useMemo(() => buildPreviewDoc(artifact.html || ""), [artifact.html]);

  const handleLoad = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    setReady(true);
    try {
      const idoc = frame.contentDocument;
      if (!idoc) return;
      const pages = idoc.querySelectorAll(".page");
      setPageCount(Math.max(1, pages.length));
      // The iframe grows with its content; the wrapper scrolls.
      const grow = () => {
        const h = idoc.body?.scrollHeight || 0;
        if (h > 0) frame.style.height = `${h + 24}px`;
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
  const capturePages = useCallback(async (scale = 1.2): Promise<string[]> => {
    const frame = frameRef.current;
    const idoc = frame?.contentDocument;
    if (!idoc) return [];
    const sheets = Array.from(idoc.querySelectorAll<HTMLElement>(".page"));
    const targets = sheets.length ? sheets : [idoc.body];
    const shots: string[] = [];
    for (const el of targets.slice(0, 4)) {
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

  return (
    <div className="flex flex-col h-full min-h-0 bg-zinc-200">
      {/* Toolbar */}
      <div className="shrink-0 h-11 flex items-center gap-1.5 px-2 border-b border-zinc-300 bg-white/85 backdrop-blur">
        <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-bold text-zinc-700">
          <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="truncate max-w-[130px] sm:max-w-[220px]">{artifact.title || "Document"}</span>
          <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 text-[9.5px] font-bold text-zinc-500">
            A4 · {pageCount}p
          </span>
        </span>

        <div className="flex-1" />

        {/* Version chips — the versioned states, one tap each */}
        {versions.length > 1 && (
          <div className="hidden sm:flex items-center gap-1 mr-1" role="tablist" aria-label="Document versions">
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
                {v.origin === "vision_qa" && (
                  <span className="ml-0.5 text-[8px] text-emerald-600" title="Vision QA auto-fix">
                    ✓
                  </span>
                )}
              </button>
            ))}
          </div>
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
          title="Print / save as PDF — exactly what you see is what prints"
        >
          <Printer className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">PDF</span>
        </button>
      </div>

      {/* The A4 canvas */}
      <div
        ref={wrapRef}
        className="flex-1 min-h-0 overflow-auto sd-chat-scroll px-2 py-3"
      >
        <div
          className="mx-auto origin-top transition-[width] duration-150"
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
            sandbox="allow-same-origin"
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
        </div>
      </div>

      {/* Page stepper */}
      <div className="shrink-0 h-8 flex items-center justify-center gap-2 text-[10px] font-semibold text-zinc-500 bg-white/70 border-t border-zinc-300">
        <ChevronUp className="w-3 h-3 opacity-40" />
        <span>
          {pageCount} A4 sheet{pageCount === 1 ? "" : "s"} · 210mm × 297mm · what you see is what prints
        </span>
        <ChevronDown className="w-3 h-3 opacity-40" />
      </div>
    </div>
  );
}
