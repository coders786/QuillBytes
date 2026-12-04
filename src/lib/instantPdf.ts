"use client";

/**
 * THE INSTANT PDF EXPORT — the client half of the unified rendering engine
 * (rebuilt 2026-11-27).
 *
 * Every page is captured from the SAME A4 rendering the preview shows (the
 * offscreen capture host) at the 300-dpi print scale, normalized onto an
 * EXACT A4 raster (see lib/a4Sheet.ts — the shrink fix), and bound into a
 * real .pdf at exact A4 geometry (210mm x 297mm, full-bleed every page).
 *
 * THE NO-SQUEEZE LAW v2 (user report: "the 3rd page is still shrinking in
 * size from rest of the pdf"): the old binder letterboxed any shot whose
 * aspect drifted off A4 — the drift came from natural-height captures and
 * the letterbox WAS the shrink the user kept seeing. With the capture now
 * hard-boxed to A4 (lib/a4Raster.ts), every shot arrives A4-exact and is
 * placed FULL-BLEED at 0,0. The legacy safety net never scales and never
 * centres: a drifted legacy shot is normalized (white-padded, top-anchored,
 * clipped at the A4 edge) so its glyphs keep the physical size every other
 * page printed with. NOTHING in this pipeline stretches or shrinks a page.
 *
 * THE 30-PAGE PROOF: jsPDF binds page-by-page into one blob with DEFLATE
 * compression on (compress: true); the capture emits 300-dpi JPEG (quality
 * 0.95) for multi-page documents so a 30-sheet paper stays a shareable
 * ~20-40MB file instead of a 150MB PNG stack, and lossless PNG for the
 * single-page case where crispness is king and weight is free. The whole
 * pipeline is sequential and awaited — 30 pages process without racing the
 * browser's memory (the documented failure mode of parallel capture loops).
 *
 * S3 (#89): jsPDF is LAZY — the export action awaits its module, so the
 * whole PDF engine (~350KB) leaves the teacher's first paint.
 */
import {
  PRINT_SCALE,
  isA4Aspect,
  normalizeShotToA4,
  shotDimensions,
} from "@/lib/a4Sheet";
import { safeFileName } from "@/lib/imageDownscale";

const A4_W_MM = 210;
const A4_H_MM = 297;

/**
 * The capture resolution the export path asks the capture engine for:
 * 3.125 x the CSS sheet = 2480 x 3508 px = the 300-dpi print standard
 * [pxto.io/a4-to-pixels, printtiler.app/guides/a4-size].
 */
export const EXPORT_CAPTURE_SCALE = PRINT_SCALE;

/** The real PDF as a Blob — the Share button's payload (Web Share API wants
 *  the actual file, never a website link) and the download's source.
 *  ASYNC since #89: jsPDF loads on demand. */
export async function buildA4PdfBlob(shots: string[], title: string): Promise<Blob> {
  if (!shots.length) throw new Error("no rendered pages to export");
  const { jsPDF } = await import("jspdf");
  // compress: true — DEFLATE the image streams inside the PDF (jsPDF option,
  // documented at rawgitMrRio/jsPDF#3370 era docs; the image data itself is
  // already JPEG/PNG-compressed, this squeezes the object graph + fonts).
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: true,
  });
  try {
    pdf.setProperties({ title: title || "document" });
  } catch {
    // properties are cosmetic — never fail an export over metadata
  }
  for (let i = 0; i < shots.length; i++) {
    const dataUrl = shots[i];
    if (i > 0) pdf.addPage("a4", "portrait");
    let embedded = dataUrl;
    let format: "PNG" | "JPEG" = "PNG";
    const dims = shotDimensions(dataUrl);
    if (dims && !isA4Aspect(dims.w, dims.h)) {
      // LEGACY SAFETY NET (should never fire — the capture hard-boxes every
      // sheet): normalize instead of letterbox. White-padding keeps the
      // glyphs at the size every sibling page printed with; the old
      // contain-and-centre here is what SHRANK pages (the #85 bug family).
      embedded = await normalizeShotToA4(
        dataUrl,
        PRINT_SCALE,
        "image/jpeg",
        0.95
      );
      format = "JPEG";
    } else if (dims && /image\/jpe?g/.test(dataUrl.slice(5, 15))) {
      format = "JPEG";
    }
    // Full-bleed, always, every page: 210 x 297 mm at 0,0. One shape.
    pdf.addImage(embedded, format, 0, 0, A4_W_MM, A4_H_MM, undefined, "FAST");
  }
  return pdf.output("blob");
}

/** The file name every delivery path uses (download, share sheet, WhatsApp). */
export function a4FileName(title: string): string {
  return `${safeFileName(title) || "document"}.pdf`;
}

/** Download the sheets as a real A4 .pdf file. */
export async function downloadA4PdfFromShots(
  shots: string[],
  title: string
): Promise<void> {
  const blob = await buildA4PdfBlob(shots, title);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = a4FileName(title);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
