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

export async function downloadA4PdfFromShots(
  shots: string[],
  title: string
): Promise<void> {
  if (!shots.length) throw new Error("no rendered pages to export");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  shots.forEach((dataUrl, i) => {
    if (i > 0) pdf.addPage("a4", "portrait");
    pdf.addImage(dataUrl, "PNG", 0, 0, 210, 297, undefined, "FAST");
  });
  pdf.save(`${safeFileName(title) || "document"}.pdf`);
}
