"use client";

/**
 * THE INSTANT PDF EXPORT — the client half of the unified rendering engine.
 *
 * Every page is captured from the SAME A4 rendering the preview shows (the
 * offscreen capture host, print-quality scale 2) and bound into a real
 * .pdf file at exact A4 geometry (210mm x 297mm, full-bleed). What the
 * teacher saw is pixel-for-pixel what they download — one engine, zero
 * drift, no server round-trip.
 */
import { jsPDF } from "jspdf";
import { safeFileName } from "@/lib/imageDownscale";

/** The real PDF as a Blob — the Share button's payload (Web Share API wants
 *  the actual file, never a website link) and the download's source. */
export function buildA4PdfBlob(shots: string[], title: string): Blob {
  if (!shots.length) throw new Error("no rendered pages to export");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  shots.forEach((dataUrl, i) => {
    if (i > 0) pdf.addPage("a4", "portrait");
    pdf.addImage(dataUrl, "PNG", 0, 0, 210, 297, undefined, "FAST");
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
  const blob = buildA4PdfBlob(shots, title);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = a4FileName(title);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
