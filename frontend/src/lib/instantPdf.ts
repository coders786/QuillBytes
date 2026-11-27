"use client";

/**
 * THE INSTANT PDF EXPORT — the client half of the unified rendering engine.
 *
 * Every page is captured from the SAME A4 rendering the preview shows (the
 * offscreen capture host, print-quality scale 2) and bound into a real
 * .pdf file at exact A4 geometry (210mm x 297mm, full-bleed). What the
 * teacher saw is pixel-for-pixel what they download — one engine, zero
 * drift, no server round-trip.
 *
 * Oversized or non-A4 captures are rejected instead of silently shrinking
 * their text. Download callers can then offer browser print as a fallback.
 * This does not itself repair the underlying HTML pagination.
 *
 * S3 (#89): jsPDF is LAZY — the export action awaits its module, so the
 * whole PDF engine (~350KB) leaves the teacher's first paint.
 */
import { safeFileName } from "@/lib/imageDownscale";

const A4_W_MM = 210;
const A4_H_MM = 297;
/** How far an image's aspect may drift from A4 before letterboxing kicks in. */
const A4_ASPECT_TOLERANCE = 0.02;

/** Natural pixel dimensions of a PNG/JPEG data URL — no network, no Image
 *  element: parse the bytes (PNG IHDR / JPEG SOF) synchronously. Returns
 *  null for anything unparsable (the caller then assumes A4 and prints
 *  full-bleed, the old behaviour). */
function shotDimensions(dataUrl: string): { w: number; h: number } | null {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:image/") || comma < 0) return null;
  let bin: string;
  try {
    bin = atob(dataUrl.slice(comma + 1));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // PNG: 8-byte signature, then IHDR with the 4-byte big-endian w and h.
  if (
    bytes.length > 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer);
    return { w: view.getUint32(16), h: view.getUint32(20) };
  }
  // JPEG: walk the SOF markers for the frame dimensions.
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      // SOF0..SOF3, SOF9, SOF10 carry the frame height/width (big-endian).
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        marker === 0xc9 ||
        marker === 0xca
      ) {
        return {
          h: (bytes[i + 5] << 8) | bytes[i + 6],
          w: (bytes[i + 7] << 8) | bytes[i + 8],
        };
      }
      i += 2 + Math.max(2, len);
    }
  }
  return null;
}

/** The real PDF as a Blob — the Share button's payload (Web Share API wants
 *  the actual file, never a website link) and the download's source.
 *  ASYNC since #89: jsPDF loads on demand. */
export async function buildA4PdfBlob(shots: string[], title: string): Promise<Blob> {
  if (!shots.length) throw new Error("no rendered pages to export");
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  shots.forEach((dataUrl, i) => {
    if (i > 0) pdf.addPage("a4", "portrait");
    const dims = shotDimensions(dataUrl);
    const fullBleed =
      !dims ||
      Math.abs(dims.w / dims.h - A4_W_MM / A4_H_MM) / (A4_W_MM / A4_H_MM) <=
        A4_ASPECT_TOLERANCE;
    if (fullBleed) {
      // An honest A4 sheet — the exact full-bleed print the export promises.
      pdf.addImage(dataUrl, "PNG", 0, 0, A4_W_MM, A4_H_MM, undefined, "FAST");
    } else {
      // Do not shrink an oversized sheet into a single A4 page: it makes
      // the text smaller than other pages. The caller falls back to browser
      // printing, which can paginate the original HTML instead of squeezing it.
      throw new Error("Page is not A4-sized; use browser print to preserve font size.");
    }
  });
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
