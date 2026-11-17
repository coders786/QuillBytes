"use client";

/**
 * THE A4 RASTER ENGINE (#48) — the browser draws, we catch the pixels.
 *
 * User mandate (2026-11-18): "the preview is showing completely fine and
 * when the preview is downloaded as a pdf or as an image it broke instantly,
 * words floating, misaligned, wrong headers." The old capture ran
 * html2canvas, which RE-IMPLEMENTS text layout inside a canvas: Arabic-
 * script shaping (Sindhi/Urdu ligatures, nuqta joins) is drawn glyph-fragment
 * by glyph-fragment, bidi runs get flattened, RTL word order floats —
 * everything the user described. The PREVIEW never breaks because the
 * preview is the browser's own engine.
 *
 * The rebuild prints through THAT engine: each A4 sheet is serialized
 * (stylesheets + the sheet node) into an SVG <foreignObject>, handed back to
 * the browser to render as an image, and rasterized onto a canvas. The
 * glyphs are shaped by the SAME engine the preview uses — the downloaded
 * PDF/image is pixel-for-pixel what the teacher sees, including RTL,
 * ligatures, tables, headers and footers.
 *
 * Fallbacks stay honest: external http(s) images and any raster failure
 * return null and the caller falls back to html2canvas for that run.
 */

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
 *  browser's own engine renders. Direction/lang ride the wrapper so RTL
 *  pages keep their bidi context. */
function _sheetToSvg(
  idoc: Document,
  el: HTMLElement,
  css: string,
  cssW: number,
  cssH: number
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
    `<svg xmlns="http://www.w3.org/2000/svg" width="${cssW}" height="${cssH}">` +
    `<foreignObject width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml"${dirAttr}${langAttr} ` +
    `style="margin:0;padding:0;">` +
    `<style>${_xmlEscape(css)}</style>` +
    pageXml +
    `</div></foreignObject></svg>`
  );
}

async function _svgToDataUrl(
  svg: string,
  cssW: number,
  cssH: number,
  scale: number,
  mime: string,
  quality?: number
): Promise<string> {
  // THE DATA-URL RULE (#48, found live on prod): the deployment's
  // cross-origin isolation gives blob: URLs an opaque origin — a canvas
  // that drew a blob-URL SVG (even same-origin content) TAINTS and every
  // toDataURL/getImageData throws. The data: URL stays same-origin under
  // the same policy — the raster reads back clean.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cssW * scale));
  canvas.height = Math.max(1, Math.round(cssH * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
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

/**
 * Rasterize every sheet of the iframe document with the BROWSER ENGINE.
 * Returns the page shots in order, or null when this run must fall back to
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
      const cssW = el.offsetWidth || 794;
      const cssH = Math.max(el.offsetHeight || 1123, 1);
      const svg = _sheetToSvg(idoc, el, css, cssW, cssH);
      shots.push(await _svgToDataUrl(svg, cssW, cssH, scale, mime, quality));
    }
    return shots;
  } catch {
    return null;
  }
}
