/**
 * Delivery pipeline for the composed paper — download / share / print,
 * shared by the chat's tool-event buttons and the PaperSheet action bar.
 */
import { fetchComposePdf, fetchComposeFile } from "@/lib/api";
import { safeFileName } from "@/lib/imageDownscale";

async function pdfBlob(sessionId: string): Promise<Blob> {
  return fetchComposePdf(sessionId);
}

/** Fetch the rendered PDF and hand it to the browser as a download. */
export async function downloadComposePdf(sessionId: string, title: string): Promise<void> {
  const blob = await pdfBlob(sessionId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeFileName(title)}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Share the PDF through the system sheet (Web Share API); falls back to a
 *  WhatsApp deep-link + automatic download of the file. */
export async function shareComposePdf(sessionId: string, title: string): Promise<void> {
  const blob = await pdfBlob(sessionId);
  const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // teacher cancelled
      // fall through to the WhatsApp fallback
    }
  }
  window.open(
    `https://wa.me/?text=${encodeURIComponent(`Here's my paper: ${title}`)}`,
    "_blank",
    "noopener,noreferrer"
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeFileName(title)}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Open the rendered PDF in a fresh tab — the browser's own viewer gives a
 *  clean print path (the teacher prints from there). */
export async function printComposePdf(sessionId: string): Promise<void> {
  const blob = await pdfBlob(sessionId);
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank", "noopener");
  if (!win) {
    // Popup blocked — download instead; the teacher opens it manually.
    const a = document.createElement("a");
    a.href = url;
    a.download = "paper.pdf";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Download a PDF the agent's pdf-manipulation skills produced (merged /
 *  extracted / split / watermarked) — the file_ready chip's one-tap action. */
export async function downloadComposeFile(fileId: string, filename?: string): Promise<void> {
  const blob = await fetchComposeFile(fileId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ? safeFileName(filename.replace(/\.pdf$/i, "")) + ".pdf" : "file.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
