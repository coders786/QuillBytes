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
import { fetchComposePdf, fetchComposeFile, fetchHtmlPdfBinary } from "@/lib/api";
import { HIGH_RES_SCALE } from "@/lib/a4Sheet";
import { safeFileName } from "@/lib/imageDownscale";
import { buildPagesZip } from "@/lib/exportZip";
import { buildDocxBlob, docxFileName } from "@/lib/docxBuild";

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

/** "Save as Picture (To Gallery)" — ONE page rides the system share sheet
 *  as a high-resolution JPG; MULTIPLE pages go out as ONE .zip (user
 *  mandate: "zip the images if more than one page") — mobile share sheets
 *  cap per-file counts, so the multi-page zip is both the contract and the
 *  reliable path. Desktop fallback: a normal download of the zip/jpg. */
export async function saveImageToGallery(
  shots: string[],
  title: string
): Promise<"shared" | "downloaded" | "cancelled"> {
  if (!shots.length) throw new Error("no rendered pages to save");
  const base = safeFileName(title) || "document";
  // THE ONE-PAGE PATH: the jpg itself, exactly as before.
  if (shots.length === 1) {
    const file = dataUrlToFile(shots[0], `${base}.jpg`, "image/jpeg");
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `${base} — picture` });
        return "shared";
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      }
    }
    triggerDownload(file, file.name);
    return "downloaded";
  }
  // THE MULTI-PAGE LAW: one zip, every page at full capture resolution.
  const { blob, fileName } = buildPagesZip(shots, base);
  const zipFile = new File([blob], fileName, { type: "application/zip" });
  if (typeof navigator.canShare === "function" && navigator.canShare({ files: [zipFile] })) {
    try {
      await navigator.share({
        files: [zipFile],
        title: `${base} — ${shots.length} pages (zip)`,
      });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
    }
  }
  triggerDownload(zipFile, zipFile.name);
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

// ---------------------------------------------------------------------------
// THE ONE EXPORT DOOR (#96, user mandate: "fix the pdf making pipeline make
// one pipeline and integrate that in whole app. becuase you're making
// seperate features latetly for each page" + "keep the pdf highest
// fidelity"). EVERY artifact export in the app — the preview sheet's menu,
// the chat card, the saved viewer — goes through THIS function:
//   1. An HTML artifact (the Architect's A4 document) renders through the
//      CAPTURE ENGINE — the same offscreen renderer the preview uses — and
//      binds into the PDF at exact A4 geometry. Pixel-for-pixel what the
//      teacher sees, RTL and Nastaliq shaped by the browser itself. The
//      old shape (the server 409ing html documents while the iframe's
//      print() silently died in its sandbox) is gone: one door, zero dead
//      buttons.
//   2. Everything else (board papers, structured documents) keeps the
//      server renderer through the same door — one action layer, four
//      honest outcomes.
// The error strings are TEACHER-facing (Urdu/Roman Urdu): they surface
// verbatim in the preview's failure strip — never a silent catch again.
// ---------------------------------------------------------------------------

export type ExportKind = "pdf" | "share" | "print" | "image" | "docx";

export type ExportOutcome = "shared" | "downloaded" | "cancelled" | "printed";

/** The capture handle's shape (structurally A4CaptureHandle — a type-only
 *  import keeps the component out of this module's graph). */
export type CaptureLike = {
  capturePages: (scale?: number) => Promise<string[]>;
};

export async function exportArtifact(opts: {
  kind: ExportKind;
  title: string;
  /** The server-rendered fallback path (paper / structured sessions). */
  sessionId?: string;
  /** The live html artifact — presence routes the job to the capture
   *  engine (highest fidelity). */
  htmlArtifact?: unknown;
  capture?: CaptureLike | null;
}): Promise<ExportOutcome> {
  const { kind, title, sessionId, htmlArtifact, capture } = opts;
  // --- THE DOCX PIPELINE (html artifacts) --------------------------------
  // A .docx needs the document HTML — no sheets, no capture. The artifact
  // html routes straight into the OOXML builder (lib/docxBuild.ts) and the
  // real Word file rides the same share/download doors as the PDF.
  if (kind === "docx" && htmlArtifact) {
    const html = String((htmlArtifact as { html?: unknown }).html || "");
    if (!html.trim()) {
      throw new Error("This document is empty — could not build a Word file.");
    }
    const blob = buildDocxBlob(html, title);
    const file = new File([blob], docxFileName(title), {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    return shareFile(file, title, {
      fallbackText: `Here's my document: ${title}`,
    });
  }

  // --- THE REAL VECTOR PDF PIPELINE (server Chromium binary first) -------
  if (htmlArtifact && (kind === "pdf" || kind === "share" || kind === "print")) {
    const html = String((htmlArtifact as { html?: unknown }).html || "");
    if (html.trim().length >= 20) {
      try {
        const blob = await fetchHtmlPdfBinary(html, title);
        if (kind === "pdf") {
          triggerDownload(blob, `${safeFileName(title)}.pdf`);
          return "downloaded";
        }
        if (kind === "share") {
          const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
          return shareFile(file, title, { fallbackText: `Here's my document: ${title}` });
        }
        return printBlob(blob, `${safeFileName(title)}.pdf`);
      } catch {
        // Fall through seamlessly to high-resolution client capture
      }
    }
  }

  // --- THE HIGH-RES CAPTURE PIPELINE (html images / client fallback) -----
  if (htmlArtifact && capture) {
    const shots = await capture.capturePages(HIGH_RES_SCALE).catch(() => [] as string[]);
    if (shots.length) {
      const { buildA4PdfBlob } = await import("@/lib/instantPdf");
      if (kind === "image") {
        return saveImageToGallery(shots, title);
      }
      const blob = await buildA4PdfBlob(shots, title);
      if (kind === "pdf") {
        triggerDownload(blob, `${safeFileName(title)}.pdf`);
        return "downloaded";
      }
      if (kind === "share") {
        const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
        return shareFile(file, title, { fallbackText: `Here's my document: ${title}` });
      }
      return printBlob(blob, `${safeFileName(title)}.pdf`);
    }
    if (!sessionId) {
      throw new Error("Could not prepare pages for export — please try again.");
    }
  }

  // --- THE SERVER SESSION PIPELINE (structured papers / fallback) --------
  if (!sessionId) {
    throw new Error("This document is not ready to export yet.");
  }
  const blob = await pdfBlob(sessionId);
  if (kind === "pdf") {
    triggerDownload(blob, `${safeFileName(title)}.pdf`);
    return "downloaded";
  }
  if (kind === "share") {
    const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
    return shareFile(file, title, { fallbackText: `Here's my paper: ${title}` });
  }
  if (kind === "image") {
    throw new Error("Saving as picture is available when previewing the page.");
  }
  return printBlob(blob, `${safeFileName(title)}.pdf`);
}

/** Open a PDF blob in a fresh tab (the browser's viewer → print). Popup
 *  blocked → an automatic download so the teacher is never stranded. */
async function printBlob(blob: Blob, filename: string): Promise<ExportOutcome> {
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank", "noopener");
  if (!win) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return "printed";
}
