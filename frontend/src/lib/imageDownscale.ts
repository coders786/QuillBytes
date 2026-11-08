/**
 * Image helpers for the chat — photo turns ride as downscaled JPEG data
 * URLs so a 12MP teacher photo never becomes a 4MB request body.
 */

/** Downscale a picked image file to a JPEG data URL, long edge ≤1600px —
 *  the same pipeline the AR camera overlay uses for shutter captures. */
export async function fileToJpegDataUrl(file: File): Promise<string> {
  const MAX_EDGE = 1600;
  const QUALITY = 0.85;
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
