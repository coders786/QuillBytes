/**
 * Image helpers for the chat — photo turns ride as downscaled JPEG data
 * URLs so a 12MP teacher photo never becomes a 4MB request body.
 */

/** Downscale a picked image file to a JPEG data URL, long edge ≤2048px —
 *  the same pipeline the AR camera overlay uses for shutter captures.
 *  THE VISION FIDELITY LAW (#96, user mandate: "mostly its vision ability
 *  is not working correctly"): the 1600px edge + 0.85 JPEG erased exactly
 *  the ink a school sheet's reading depends on — nuqta dots, faint
 *  handwriting, thin table rules. 2048px at quality 0.9 keeps those
 *  letters alive on the wire (≈9M-char payload budget still holds: one
 *  sheet ≈ 0.8-1.2M chars base64), and the server rides the photos at
 *  MEDIA_RESOLUTION_HIGH so the detail survives the model side too. */
export async function fileToJpegDataUrl(file: File): Promise<string> {
  const MAX_EDGE = 2048;
  const QUALITY = 0.9;
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let bitmap: ImageBitmap | null = null;
  let url: string | null = null;
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } else {
      url = URL.createObjectURL(file);
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("could not decode image"));
        el.src = url as string;
      });
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(source, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", QUALITY);
  } finally {
    if (bitmap) bitmap.close();
    if (url) URL.revokeObjectURL(url);
  }
}

/** A safe download filename from the session title. */
export function safeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "paper";
}
