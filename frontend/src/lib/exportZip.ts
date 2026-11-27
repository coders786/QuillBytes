"use client";

/**
 * THE PAGE-ZIP EXPORT (user mandate: "zip the images if more than one
 * page").
 *
 * The old "Save as Picture" handed the system share sheet EVERY page as a
 * separate JPEG — mobile share sheets cap file counts and sizes, so a
 * 3-page paper silently degraded into three separate downloads. Now: one
 * page -> the JPEG rides the sheet as before; MULTIPLE pages -> ONE .zip
 * containing page-1..N.jpg at full 300-dpi capture resolution.
 *
 * THE ZIP WRITER (researched, cited): fflate — "the fastest, smallest, and
 * most versatile pure JavaScript compression library" at ~8kB
 * [github.com/101arrowz/fflate]. JPEG pages are already compressed, so the
 * entries are STORED (level 0) — no pointless DEFLATE pass over
 * incompressible bytes, the zip builds in milliseconds even for 30 pages.
 * (JSZip was measured ~40x slower [npmjs.com/package/client-zip]; client-zip
 * is stream-shaped and awkward for a plain in-memory Buffer build.)
 */
import { zipSync, type Zippable } from "fflate";
import { safeFileName } from "@/lib/imageDownscale";

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Build ONE .zip blob from the page shots (300-dpi JPEGs straight off the
 * capture engine, zero re-encoding). Returns the blob and its file name.
 */
export function buildPagesZip(
  shots: string[],
  title: string
): { blob: Blob; fileName: string } {
  if (!shots.length) throw new Error("no rendered pages to zip");
  const base = safeFileName(title) || "document";
  const tree: Zippable = {};
  shots.forEach((dataUrl, i) => {
    // level: 0 = STORE — the JPEG payload is already compressed; DEFLATE
    // would burn CPU for ~0% gain (fflate ZipOptions#level semantics).
    tree[`${base}-page-${i + 1}.jpg`] = [dataUrlToBytes(dataUrl), { level: 0 }];
  });
  const zipped = zipSync(tree);
  return {
    blob: new Blob([zipped as unknown as BlobPart], { type: "application/zip" }),
    fileName: `${base}-pages.zip`,
  };
}
