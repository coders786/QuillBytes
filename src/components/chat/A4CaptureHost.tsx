"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
// S3 (#89): html2canvas is lazy — loaded only if the browser-engine raster
// can't handle a page. The host module itself is dynamically imported by
// the page, so the whole capture stack stays out of the first paint.
import { buildPreviewDoc } from "@/components/chat/A4Preview";
import {
  captureSheetsWithBrowserEngine,
  normalizeCanvasToA4,
} from "@/lib/a4Raster";
import { PRINT_SCALE } from "@/lib/a4Sheet";
import type { DocumentArtifact } from "@/lib/api";

/**
 * A4CaptureHost — THE UNIFIED RENDERING ENGINE's capture half.
 *
 * The artifact renders HERE at exact A4 pixel geometry (794px x 1123px at
 * 96dpi, unscaled) in a real iframe parked off-viewport — rendered, but
 * never seen. The Vision QA loop screenshots THESE sheets and the instant
 * PDF export prints from THESE sheets, so the thumbnail, the inspector,
 * the QA screenshots and the downloaded file are all the SAME rendering —
 * zero drift, and no dependency on which preview pane happens to be open
 * (the raster path clones the laid-out DOM, so the host works parked at
 * left:-20000px — laid out, painted, invisible).
 */

export interface A4CaptureHandle {
  /** Screenshot every rendered A4 sheet, in order. */
  capturePages: (scale?: number) => Promise<string[]>;
  /** How many .page sheets the current html renders into. */
  pageCount: () => number;
}

interface A4CaptureHostProps {
  artifact: DocumentArtifact | null;
  ref?: React.Ref<A4CaptureHandle>;
}

const A4CaptureHost = forwardRef(function A4CaptureHost(
  { artifact }: A4CaptureHostProps,
  ref: React.Ref<A4CaptureHandle>
) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);

  const doc = useMemo(
    () => (artifact ? buildPreviewDoc(artifact.html || "") : ""),
    [artifact?.html, artifact?.doc_id, artifact?.current]
  );

  useEffect(() => {
    setReady(false);
  }, [doc]);

  const handleLoad = useCallback(() => {
    // Two frames after load, layout (late fonts, images) has settled enough
    // for the QA round; capture callers wait on this flag.
    setTimeout(() => setReady(true), 450);
  }, []);

  const capturePages = useCallback(async (scale = PRINT_SCALE): Promise<string[]> => {
    // THE READY LAW (#51): a version that JUST landed is still mounting in
    // the iframe — capturing immediately used to screenshot the PREVIOUS
    // html (the teacher shared a PDF of the old version while the preview
    // showed the new one) or return nothing. Wait (bounded) for the
    // load+settle flag before touching the sheets.
    const deadline = Date.now() + 3000;
    while (!ready && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 60));
    }
    const idoc = frameRef.current?.contentDocument;
    if (!idoc) return [];
    const sheets = Array.from(idoc.querySelectorAll<HTMLElement>(".page"));
    // #51 (the whole document or nothing): the old slice(0, 4) silently
    // truncated every export past page 4. Every page goes.
    const targets = sheets.length ? sheets : [idoc.body];
    // THE BROWSER-ENGINE RASTER FIRST (#48): the QA screenshots and the
    // instant PDF both come from the SAME engine that renders the preview
    // (SVG foreignObject — real glyph shaping, real bidi). html2canvas's
    // re-implemented text layout (which floats Sindhi/Urdu words and
    // misplaces headers) is the FALLBACK, never the primary.
    // THE MIME CONTRACT (30-page proof): multi-page documents ride JPEG
    // q0.95 — 300-dpi pages stay ~0.6-1.2MB each instead of multi-MB PNGs
    // (a 30-sheet stack must remain a shareable file, not a memory bomb);
    // single-page documents earn lossless PNG — weight is free there.
    const multi = targets.length > 1;
    const engineShots = await captureSheetsWithBrowserEngine(
      idoc,
      targets,
      scale,
      multi ? "image/jpeg" : "image/png",
      multi ? 0.95 : undefined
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
      // THE A4 LAW APPLIES TO THE FALLBACK TOO: redraw the natural-size
      // canvas onto the exact A4 raster (width-fit, top-left, clip) so the
      // binder never letterboxes a fallback shot.
      shots.push(
        await normalizeCanvasToA4(
          canvas,
          scale,
          multi ? "image/jpeg" : "image/png",
          multi ? 0.95 : undefined
        )
      );
    }
    return shots;
  }, []);

  const pageCount = useCallback((): number => {
    const idoc = frameRef.current?.contentDocument;
    if (!idoc) return 0;
    return Math.max(1, idoc.querySelectorAll(".page").length);
  }, []);

  useImperativeHandle(ref, () => ({ capturePages, pageCount }), [
    capturePages,
    pageCount,
    ready,
  ]);

  if (!artifact) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed",
        top: 0,
        left: "-20000px",
        width: "794px",
        height: "1300px",
        overflow: "hidden",
        pointerEvents: "none",
        zIndex: -1,
        opacity: ready ? 1 : 0.01,
      }}
    >
      <iframe
        ref={frameRef}
        title="A4 capture engine — renders the exact sheets the PDF exports"
        srcDoc={doc}
        onLoad={handleLoad}
        sandbox="allow-same-origin allow-modals"
        style={{
          width: "794px",
          minHeight: "1123px",
          border: "0",
          display: "block",
        }}
      />
    </div>
  );
});

export default A4CaptureHost;
