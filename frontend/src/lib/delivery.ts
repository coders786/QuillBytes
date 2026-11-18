/**
 * Delivery pipeline for the composed paper — download / share / print,
 * shared by the chat's tool-event buttons and the PaperSheet action bar.
 *
 * THE TEACHER-FRIENDLY PATHS (user mandate): non-techy teachers cannot find
 * hidden browser downloads — so the primary buttons share the ACTUAL FILE
 * through the system share sheet (WhatsApp / Email / Gallery in one tap)
 * and "Save as Picture" hands the share sheet an image the phone's gallery
 * can save. Downloads stay as the desktop fallback.
 */
import { fetchComposePdf, fetchComposeFile } from "@/lib/api";
import { safeFileName } from "@/lib/imageDownscale";

async function pdfBlob(sessionId: string): Promise<Blob> {
  return fetchComposePdf(sessionId);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** data URL → File (the share sheet's payload). */
export function dataUrlToFile(dataUrl: string, filename: string, mime: string): File {
  const parts = dataUrl.split(",");
  const bstr = atob(parts[parts.length - 1] || "");
  const bytes = new Uint8Array(bstr.length);
  for (let i = 0; i < bstr.length; i++) bytes[i] = bstr.charCodeAt(i);
  return new File([bytes], filename, { type: mime });
}

/** Share ANY local file through the system sheet (Web Share API Level 2):
 *  the teacher picks WhatsApp / Email / Drive — the REAL file rides along.
 *  Fallback: automatic download + a WhatsApp text deep-link.
 *  #51: a teacher who backs OUT of the share sheet gets "cancelled" back —
 *  the callers must NOT celebrate a cancelled action with "Bhej diya!". */
export async function shareFile(
  file: File,
  title: string,
  opts?: { fallbackText?: string }
): Promise<"shared" | "downloaded" | "cancelled"> {
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled"; // teacher backed out
      // fall through to the fallback
    }
  }
  triggerDownload(file, file.name);
  window.open(
    `https://wa.me/?text=${encodeURIComponent(opts?.fallbackText || `Here's my document: ${title}`)}`,
    "_blank",
    "noopener,noreferrer"
  );
  return "downloaded";
}

/** "Save as Picture (To Gallery)" — the pages become high-resolution JPGs
 *  and the SYSTEM SHARE SHEET opens: on a phone, choosing Photos/Gallery
 *  saves straight to the camera roll (no file manager involved). Desktop
 *  fallback: a normal image download. */
export async function saveImageToGallery(
  shots: string[],
  title: string
): Promise<"shared" | "downloaded" | "cancelled"> {
  if (!shots.length) throw new Error("no rendered pages to save");
  const base = safeFileName(title) || "document";
  const files = shots.map((dataUrl, i) =>
    dataUrlToFile(
      dataUrl,
      shots.length === 1 ? `${base}.jpg` : `${base}-page-${i + 1}.jpg`,
      "image/jpeg"
    )
  );
  if (typeof navigator.canShare === "function" && navigator.canShare({ files })) {
    try {
      await navigator.share({ files, title: `${base} — picture` });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // fall through to the download fallback
    }
  }
  for (const f of files) triggerDownload(f, f.name);
  return "downloaded";
}

/** Fetch the rendered PDF and hand it to the browser as a download. */
export async function downloadComposePdf(sessionId: string, title: string): Promise<void> {
  const blob = await pdfBlob(sessionId);
  triggerDownload(blob, `${safeFileName(title)}.pdf`);
}

/** THE PRIMARY SHARE (user mandate: "Share on WhatsApp / Send File") — the
 *  server-rendered PDF rides the system share sheet: WhatsApp, Email, or
 *  any local app, one tap, the actual file (never just a link). Returns
 *  how it went so the UI can guide the teacher to the file's new home. */
export async function shareComposePdf(sessionId: string, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const blob = await pdfBlob(sessionId);
  const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
  return shareFile(file, title, { fallbackText: `Here's my paper: ${title}` });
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
