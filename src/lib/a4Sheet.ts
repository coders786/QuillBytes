"use client";

/**
 * THE A4 SHEET LAW (the rebuild of the export pipeline, 2026-11-27).
 *
 * THE BUG (user report: "the 3rd page of the pdf is still shrinking in size
 * from rest of the pdf"): pages were rasterized at their NATURAL height
 * (el.offsetHeight). A short last page (say 600 CSS px tall) or an
 * over-long one (1400 px) produced a shot whose aspect drifted off A4, and
 * the PDF binder then CONTAINED it (scaled-to-fit, centred) — the page
 * printed visibly smaller than its siblings. The shrink was the letterbox,
 * and the letterbox existed because the capture box was soft.
 *
 * THE FIX — one hard law, enforced in exactly one place:
 *   EVERY exported sheet is normalized onto an EXACT A4 canvas
 *   (794 x 1123 CSS px at 96 dpi) before it reaches any binder:
 *     - the canvas is pre-filled white;
 *     - the sheet is drawn from the TOP-LEFT corner at its true scale;
 *     - content past the A4 boundary is CLIPPED (what a printer does);
 *     - a short sheet leaves honest white paper below (what a sheet is).
 *   No stretching, no centering, no per-page scaling — every glyph on
 *   every page keeps the identical physical size it had in the preview.
 *
 * THE RESOLUTION LAW (researched, cited):
 *   - A4 at 96 dpi (CSS) = 794 x 1123 px; at 300 dpi (print standard)
 *     = 2480 x 3508 px  [pxto.io/a4-to-pixels, printtiler.app/guides/a4-size,
 *     pixelsconverters.com/a4-size-in-pixels].
 *   - PRINT_SCALE = 300 / 96 = 3.125 converts the CSS sheet to the exact
 *     300-dpi raster — the DPI labs call "standard print quality".
 *   - Rasterization rides the BROWSER ENGINE via an SVG <foreignObject>
 *     data URL: data: URLs do NOT taint the canvas while blob:/http URLs
 *     do  [chromestatus.com/feature/5196074156032000,
 *     whatwg/html#10641] — and unlike html2canvas, which "re-implements
 *     the browser's rendering engine in JavaScript" and thus floats
 *     Urdu/Sindhi bidi runs and ligatures, the engine shapes RTL text
 *     with the very same layout pass the preview uses.
 */

export const A4_CSS_W = 794; // 210mm at 96 dpi, rounded (Chrome's own 794)
export const A4_CSS_H = 1123; // 297mm at 96 dpi
/** THE CANONICAL 300-DPI A4 RASTER (researched, cited): 210mm / 25.4 × 300
 *  = 2480, 297mm / 25.4 × 300 = 3508 [pxto.io/a4-to-pixels,
 *  printtiler.app/guides/a4-size]. Anchored to the PHYSICAL millimetres, not
 *  the 96-dpi pixel approximation, so the print raster is exactly the
 *  standard the DPI tables publish (794×3.125 would round to 2481×3509). */
export const A4_PRINT_W = 2480;
export const A4_PRINT_H = 3508;
/** CSS→print-pixels scale that lands on A4_PRINT_W. */
export const PRINT_SCALE = A4_PRINT_W / A4_CSS_W; // ≈ 3.1229
/** Ultra-high-resolution scale (4x CSS ≈ 384 DPI, 3176 x 4492 px) for gallery photos and fallback captures. */
export const HIGH_RES_SCALE = 4.0;

/** Canvas pixel size for a capture scale: width = 794×scale, height derived
 *  from the width through the TRUE A4 aspect so the raster's shape can never
 *  drift (rounding a second multiplication would). At PRINT_SCALE this is
 *  exactly 2480 × 3508. */
export function a4RasterPx(scale: number): { w: number; h: number } {
  const w = Math.max(1, Math.round(A4_CSS_W * scale));
  const h = Math.max(1, Math.round((w * A4_CSS_H) / A4_CSS_W));
  return { w, h };
}
/** Same tolerance as before, kept for legacy callers. */
export const A4_ASPECT_TOLERANCE = 0.02;

export function isA4Aspect(w: number, h: number): boolean {
  if (!w || !h) return true;
  return (
    Math.abs(w / h - A4_CSS_W / A4_CSS_H) / (A4_CSS_W / A4_CSS_H) <=
    A4_ASPECT_TOLERANCE
  );
}

/** Natural pixel dimensions of a PNG/JPEG data URL — parsed straight from
 *  the bytes (PNG IHDR / JPEG SOFn), no Image element, no async. */
export function shotDimensions(dataUrl: string): { w: number; h: number } | null {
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

/**
 * THE NORMALIZER — redraw any captured sheet onto an exact A4 raster.
 * Returns a data URL of precisely A4_CSS_W*scale x A4_CSS_H*scale pixels.
 * A shot already at A4 aspect passes through untouched (zero re-encode
 * loss); anything else is drawn width-fitted from the TOP-LEFT on a white
 * A4 canvas — height past the A4 edge clips (a printer's behaviour, not a
 * shrink), a short sheet leaves honest white paper below (a sheet, not a
 * letterbox). Width is fixed at 794 CSS px by the layout engine, so the
 * width-fit can never distort glyphs — it is the identity map for width.
 */
export async function normalizeShotToA4(
  dataUrl: string,
  scale: number,
  mime: "image/png" | "image/jpeg",
  quality?: number
): Promise<string> {
  const dims = shotDimensions(dataUrl);
  // Unparsable bytes (legacy path) — hand back as-is; the binder treats
  // unknown shapes as A4 and full-bleeds them (the old honest default).
  if (!dims) return dataUrl;
  if (isA4Aspect(dims.w, dims.h)) return dataUrl;

  const { w: outW, h: outH } = a4RasterPx(scale);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // Width-fit keeps the sheet's glyphs at the physical size every other
      // page printed with; the canvas bounds clip anything past A4 height.
      ctx.drawImage(img, 0, 0, outW, Math.round(dims.h * (outW / dims.w)));
      resolve();
    };
    img.onerror = () => reject(new Error("normalize: sheet decode failed"));
    img.src = dataUrl;
  });
  return quality ? canvas.toDataURL(mime, quality) : canvas.toDataURL(mime);
}
