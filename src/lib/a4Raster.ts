"use client";

/**
 * THE A4 RASTER ENGINE (rebuilt 2026-11-27) — the browser draws, we catch
 * the pixels, and EVERY sheet comes off the engine at EXACT A4 geometry.
 *
 * WHY THE REBUILD (user mandate: "rebuild the pipeline of pdf making … fix
 * a very highest resolution correct pdf making pipeline … make it 30 page
 * proof"): the old capture rasterized each sheet at its NATURAL height
 * (el.offsetHeight). A short page (a 600px-tall last sheet) or a tall page
 * (1400px) drifted off the A4 aspect and the PDF binder CONTAINED it —
 * scaled-to-fit, centred — so that one page printed smaller than its
 * siblings. THE SHRINK WAS THE LETTERBOX. The letterbox existed because
 * the capture box was soft.
 *
 * THE HARD BOX: every sheet is serialized inside a fixed 794 x 1123 CSS px
 * white stage (overflow hidden) — the engine can only ever produce true-A4
 * rasters. Content longer than the stage clips at the A4 boundary (what a
 * printer does); a short sheet leaves honest white paper (what a sheet is).
 * The PDF binder then full-bleeds EVERY page at 210 x 297 mm — uniform
 * size by construction, page 1 and page 30 alike.
 *
 * THE RESOLUTION LAW (researched, cited):
 *  - A4 at 96 dpi (CSS px) = 794 x 1123; at the 300-dpi print standard =
 *    2480 x 3508 [pxto.io/a4-to-pixels, printtiler.app/guides/a4-size,
 *    pixelsconverters.com/a4-size-in-pixels]. PRINT_SCALE = 300/96 = 3.125
 *    converts 1:1 between them.
 *  - The engine renders through an SVG <foreignObject> handed back to the
 *    BROWSER: data:-URL SVG does not taint the canvas (blob:/http URLs do)
 *    [chromestatus.com/feature/5196074156032000, whatwg/html#10641], and
 *    the glyph shaping — Urdu/Sindhi ligatures, bidi, nuqta joins — is the
 *    browser's own layout pass, the exact one the preview used
 *    [dev.to/tinchox5 — html2canvas "re-implements the browser's rendering
 *    engine in JavaScript", which is what floated RTL words before].
 *
 * Fallbacks stay honest: external http(s) images or any raster failure
 * return null and the caller falls back to html2canvas for that run (its
 * canvases are normalized to A4 by the same law before binding).
 */

import {
  A4_CSS_H,
  A4_CSS_W,
  a4RasterPx,
  normalizeShotToA4,
} from "@/lib/a4Sheet";

// ---------------------------------------------------------------------------
// Module-level caches — the font CSS never changes inside one page session.
// ---------------------------------------------------------------------------
const cssTextCache = new Map<string, string>(); // stylesheet href -> css text
const fontDataCache = new Map<string, string>(); // font url -> data url ("" = failed)

async function _fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function _fetchDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(typeof fr.result === "string" ? fr.result : null);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** Replace every url(...) reference with an inline data URL (fonts), with a
 *  per-URL cache. A failed fetch leaves the url as-is — the SVG context just
 *  skips that resource (graceful font fallback), it never breaks the raster. */
async function _inlineCssUrls(css: string): Promise<string> {
  const urls = new Set<string>();
  for (const m of css.matchAll(/url\((['"]?)([^)'"]+)\1\)/g)) {
    const u = (m[2] || "").trim();
    if (u && !u.startsWith("data:") && !u.startsWith("#")) urls.add(u);
  }
  for (const u of urls) {
    let data = fontDataCache.get(u);
    if (data === undefined) {
      data = (await _fetchDataUrl(u)) || "";
      fontDataCache.set(u, data);
    }
    if (data) css = css.split(u).join(data);
  }
  return css;
}

/** The document's COMPLETE css in one string: every inline <style> (minus the
 *  preview chrome marked data-sd-frame) plus every <link rel="stylesheet">,
 *  fetched and font-inlined so the SVG context renders the same faces. */
async function _collectDocCss(idoc: Document): Promise<string> {
  const chunks: string[] = [];
  idoc.querySelectorAll("style").forEach((s) => {
    if (s.closest("[data-sd-frame]")) return;
    if (s.hasAttribute("data-sd-frame")) return;
    chunks.push(s.textContent || "");
  });
  const links = Array.from(
    idoc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')
  ).map((l) => l.href);
  for (const href of links) {
    let text = cssTextCache.get(href);
    if (text === undefined) {
      text = (await _fetchText(href)) || "";
      cssTextCache.set(href, text);
    }
    if (text) chunks.push(await _inlineCssUrls(text));
  }
  // Inline <style> blocks may reference fonts too (artifact-authored css).
  const joined = chunks.join("\n");
  return _inlineCssUrls(joined.replace(/<link[\s\S]*?>/gi, ""));
}

function _xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** THE BLANK GUARD (iOS Safari): some Safari builds rasterize an SVG
 *  foreignObject image as pure white without ever erroring — the canvas
 *  looks fine and the PDF ships empty. A tiny ink-density probe catches it:
 *  a real A4 sheet always carries dark pixels; ~0 ink means the render is
 *  a lie and the caller must fall back to html2canvas. A taint throw (the
 *  getImageData itself failing) counts as failure too. */
function _looksBlank(canvas: HTMLCanvasElement): boolean {
  try {
    const probe = document.createElement("canvas");
    probe.width = 64;
    probe.height = 88;
    const pctx = probe.getContext("2d");
    if (!pctx) return false;
    pctx.drawImage(canvas, 0, 0, probe.width, probe.height);
    const data = pctx.getImageData(0, 0, probe.width, probe.height).data;
    let ink = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 200 && data[i + 3] > 10) ink++;
    }
    return ink / (probe.width * probe.height) < 0.004;
  } catch {
    return true;
  }
}

function _hasExternalImages(el: HTMLElement): boolean {
  for (const img of Array.from(el.querySelectorAll("img"))) {
    const src = img.getAttribute("src") || "";
    if (/^(https?:)?\/\//i.test(src) || src.startsWith("//")) return true;
  }
  // inline style/background declarations pointing at the network
  const html = el.outerHTML || "";
  if (/url\((['"]?)(https?:)?\/\//i.test(html)) return true;
  if (/<img[^>]+src=["']https?:/i.test(html)) return true;
  return false;
}

/** Serialize one A4 sheet + the document css into a standalone SVG the
 *  browser's own engine renders. THE HARD BOX: the sheet mounts inside a
 *  fixed 794 x 1123 white stage — overflow hidden clips a too-tall sheet at
 *  the A4 boundary, a too-short sheet sits on white paper — so the engine's
 *  output aspect can never drift off A4, and no binder ever letterboxes
 *  again. Direction/lang ride the wrapper so RTL pages keep their bidi. */
function _sheetToSvg(
  idoc: Document,
  el: HTMLElement,
  css: string
): string {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-just-updated]").forEach((n) => {
    n.removeAttribute("data-just-updated");
  });
  clone.style.margin = "0";
  clone.style.boxShadow = "none";
  const pageXml = new XMLSerializer().serializeToString(clone);
  const dir = idoc.documentElement.getAttribute("dir") || "";
  const lang = idoc.documentElement.getAttribute("lang") || "";
  const dirAttr = dir ? ` dir="${dir}"` : "";
  const langAttr = lang ? ` lang="${lang}"` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${A4_CSS_W}" height="${A4_CSS_H}">` +
    `<foreignObject width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml"${dirAttr}${langAttr} ` +
    `style="margin:0;padding:0;width:${A4_CSS_W}px;height:${A4_CSS_H}px;` +
    `overflow:hidden;background:#ffffff;">` +
    `<style>${_xmlEscape(css)}</style>` +
    pageXml +
    `</div></foreignObject></svg>`
  );
}

async function _svgToDataUrl(
  svg: string,
  scale: number,
  mime: string,
  quality?: number
): Promise<string> {
  // THE DATA-URL RULE (#48, found live on prod): the deployment's
  // cross-origin isolation gives blob: URLs an opaque origin — a canvas
  // that drew a blob-URL SVG (even same-origin content) TAINTS and every
  // toDataURL/getImageData throws. The data: URL stays same-origin under
  // the same policy — the raster reads back clean [whatwg/html#10641].
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = new Image();
  img.src = url;
  await img.decode();
  // The canvas is EXACTLY A4 x scale (2480 x 3508 at the print scale) —
  // the hard box makes this the only shape the engine can emit.
  const canvas = document.createElement("canvas");
  const { w: outW, h: outH } = a4RasterPx(scale);
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  if (_looksBlank(canvas)) {
    throw new Error("the engine raster came back blank");
  }
  return quality
    ? canvas.toDataURL(mime, quality)
    : canvas.toDataURL(mime);
}

/** The fallback path's canvases obey the same law: html2canvas returns a
 *  natural-size canvas; redraw it onto the exact A4 raster (width-fit,
 *  top-left, clip) so its shots behave like engine shots downstream. */
async function _normalizeCanvasToA4(
  source: HTMLCanvasElement,
  scale: number,
  mime: "image/png" | "image/jpeg",
  quality?: number
): Promise<string> {
  const { w: outW, h: outH } = a4RasterPx(scale);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context for normalize");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, 0, 0, outW, Math.round(source.height * (outW / Math.max(1, source.width))));
  return quality ? canvas.toDataURL(mime, quality) : canvas.toDataURL(mime);
}

/**
 * Rasterize every sheet of the iframe document with the BROWSER ENGINE at
 * EXACT A4 geometry. Returns the page shots in order — every one precisely
 * A4_CSS_W*scale x A4_CSS_H*scale — or null when this run must fall back to
 * html2canvas (external images present, or an unexpected raster failure).
 */
export async function captureSheetsWithBrowserEngine(
  idoc: Document,
  targets: HTMLElement[],
  scale: number,
  mime: "image/png" | "image/jpeg",
  quality?: number
): Promise<string[] | null> {
  try {
    if (!targets.length) return null;
    for (const el of targets) {
      if (_hasExternalImages(el)) return null;
    }
    const css = await _collectDocCss(idoc);
    const shots: string[] = [];
    for (const el of targets) {
      const svg = _sheetToSvg(idoc, el, css);
      shots.push(await _svgToDataUrl(svg, scale, mime, quality));
    }
    return shots;
  } catch {
    return null;
  }
}

export { _normalizeCanvasToA4 as normalizeCanvasToA4, normalizeShotToA4 };
