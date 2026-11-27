"use client";

/**
 * THE DOCX EXPORT (user mandate: "add .docx support for export").
 *
 * A .docx IS a ZIP of OOXML parts [ECMA-376; Microsoft OOXML docs]. This
 * builder walks the artifact's HTML with the DOM, maps every block to a
 * WordprocessingML paragraph/table, and zips the parts with fflate
 * [github.com/101arrowz/fflate] — a real .docx with ZERO new dependencies
 * (the zip writer was already shipping for the page-zip export).
 *
 * RTL IS A FIRST-CLASS CITIZEN (user mandate: "it's doing blunder for RTL
 * text scheme"): Word does not infer direction from content — an Urdu
 * paragraph without explicit bidi flags renders LTR-justified with
 * backwards punctuation. So:
 *   - a <p> under dir="rtl" (or an rtl ancestor) gets <w:bidi/> in pPr;
 *   - every run inside gets <w:rtl/> in rPr;
 *   - the complex-script size w:szCs mirrors w:sz (Word sizes Arabic-script
 *     runs with szCs, not sz).
 * Arabic-script runs also name a proper complex-script font via rFonts cs=.
 *
 * What maps: h1-h3 (sizes, bold, centre for section heads), p/div lines
 * (bold/underline/centre), tables (Word grids), li (bulleted), hr (a
 * centred dash rule line). Images are skipped — papers are text-first and
 * the PDF export carries the pixel-perfect path.
 */
import { zipSync, type Zippable } from "fflate";
import { safeFileName } from "@/lib/imageDownscale";

const RTL_LANGS = /^(ur|sd|ar|fa|ps|ur-PK|sd-PK)/i;

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Word length units: twips (1/1440 in). A4 = 11906 x 16838 twips. */
const PAGE_W = 11906;
const PAGE_H = 16838;
const MARGIN = 850; // ~1.5cm

interface RunStyle {
  bold?: boolean;
  underline?: boolean;
  sizeHalfPt?: number; // font size in half-points (24 = 12pt)
  rtl?: boolean;
}

function runXml(text: string, st: RunStyle): string {
  if (!text) return "";
  const rPr: string[] = [];
  if (st.rtl) rPr.push("<w:rtl/>");
  if (st.bold) rPr.push("<w:b/><w:bCs/>");
  if (st.underline) rPr.push("<w:u w:val=\"single\"/>");
  if (st.sizeHalfPt) {
    rPr.push(`<w:sz w:val="${st.sizeHalfPt}"/>`);
    // Word sizes complex-script (Arabic/Urdu) runs with szCs — without it
    // an RTL paper's body silently renders at the 10pt default.
    rPr.push(`<w:szCs w:val="${st.sizeHalfPt}"/>`);
  }
  rPr.push(
    "<w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:cs=\"Jameel Noori Nastaleeq\"/>"
  );
  return (
    `<w:r><w:rPr>${rPr.join("")}</w:rPr>` +
    `<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
  );
}

interface ParaOpts {
  center?: boolean;
  bold?: boolean;
  sizeHalfPt?: number;
  rtl?: boolean;
  underline?: boolean;
  spacingBefore?: number; // twentieths of a point
  spacingAfter?: number;
}

function paraXml(runsXml: string, o: ParaOpts): string {
  const pPr: string[] = [];
  if (o.rtl) pPr.push("<w:bidi/>");
  const jc = o.center ? "center" : o.rtl ? "right" : "left";
  // In a bidi paragraph Word mirrors w:jc — "left" renders right. Emit
  // "right" for the FIRST visual line of RTL blocks via the rtl flag above;
  // centered blocks stay centered under both mirrors.
  pPr.push(`<w:jc w:val="${o.rtl && !o.center ? "right" : jc}"/>`);
  const spacing =
    o.spacingBefore !== undefined || o.spacingAfter !== undefined
      ? `<w:spacing${o.spacingBefore !== undefined ? ` w:before="${o.spacingBefore}"` : ""}${o.spacingAfter !== undefined ? ` w:after="${o.spacingAfter}"` : ""}/>`
      : "";
  if (spacing) pPr.push(spacing);
  if (o.bold || o.sizeHalfPt || o.rtl || o.underline) {
    pPr.push(
      `<w:rPr>${o.rtl ? "<w:rtl/>" : ""}${o.bold ? "<w:b/><w:bCs/>" : ""}${
        o.sizeHalfPt ? `<w:sz w:val="${o.sizeHalfPt}"/><w:szCs w:val="${o.sizeHalfPt}"/>` : ""
      }</w:rPr>`
    );
  }
  return `<w:p><w:pPr>${pPr.join("")}</w:pPr>${runsXml}</w:p>`;
}

/** Inline walk of a block element -> run XML (bold/u kept, anchors dropped). */
function inlineRuns(el: Element, st: RunStyle): string {
  let out = "";
  const walk = (node: Node, inherited: RunStyle): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || "").replace(/\s+/g, " ");
      if (t.trim()) out += runXml(t, inherited);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const e = node as Element;
    const tag = e.tagName.toLowerCase();
    if (tag === "br") {
      out += "<w:r><w:br/></w:r>";
      return;
    }
    const next: RunStyle = { ...inherited };
    if (tag === "b" || tag === "strong") next.bold = true;
    if (tag === "u") next.underline = true;
    if (tag === "i" || tag === "em") { /* italics rarely used on papers */ }
    e.childNodes.forEach((c) => walk(c, next));
  };
  walk(el, st);
  return out;
}

/** Table -> Word grid (equal columns; borders via tblBorders). */
function tableXml(tbl: Element, rtl: boolean): string {
  const rows = Array.from(tbl.querySelectorAll("tr"));
  if (!rows.length) return "";
  const firstRowCells = rows[0].querySelectorAll("th,td");
  const cols = Math.max(1, firstRowCells.length);
  const gridW = Math.floor((PAGE_W - 2 * MARGIN) / cols);
  const grid = `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${gridW}"/>`).join("")}</w:tblGrid>`;
  const borders =
    "<w:tblBorders>" +
    ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((s) => `<w:${s} w:val="single" w:sz="6" w:space="0" w:color="111111"/>`)
      .join("") +
    "</w:tblBorders>";
  const trXml = rows
    .map((tr) => {
      const cells = Array.from(tr.querySelectorAll("th,td"));
      const tcs = cells
        .map((td) => {
          const txt = (td.textContent || "").replace(/\s+/g, " ").trim();
          const cellParas = paraXml(runXml(txt, { rtl, sizeHalfPt: 21 }), {
            rtl,
            sizeHalfPt: 21,
          });
          return (
            `<w:tc><w:tcPr><w:tcW w:w="${gridW}" w:type="dxa"/></w:tcPr>` +
            cellParas +
            "</w:tc>"
          );
        })
        .join("");
      return `<w:tr>${tcs}</w:tr>`;
    })
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${PAGE_W - 2 * MARGIN}" w:type="dxa"/>` +
    borders +
    (rtl ? "<w:bidiVisual/>" : "") +
    `</w:tblPr>${grid}${trXml}</w:tbl>`
  );
}

const HEAD_SIZES: Record<string, number> = {
  h1: 34, // 17pt — the school/head line
  h2: 28, // 14pt — section heads
  h3: 24, // 12pt
};

function headingIsCenter(el: Element): boolean {
  const cls = el.getAttribute("class") || "";
  const style = el.getAttribute("style") || "";
  return /text-align:\s*center/i.test(style) || /center/.test(cls);
}

function blockToXml(el: Element, inheritedRtl: boolean): string {
  const tag = el.tagName.toLowerCase();
  const dirAttr = el.getAttribute("dir");
  const langAttr = el.getAttribute("lang") || "";
  const rtl =
    dirAttr === "rtl" ||
    inheritedRtl ||
    RTL_LANGS.test(langAttr) ||
    RTL_LANGS.test(el.closest("[dir='rtl']")?.getAttribute("lang") || "");

  if (tag === "table") return tableXml(el, rtl);
  if (tag === "hr") {
    return paraXml(runXml("—————————————", { rtl, sizeHalfPt: 22 }), {
      center: true,
      rtl,
    });
  }
  if (tag === "li") {
    const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
    return paraXml(runXml(`•  ${txt}`, { rtl }), { rtl });
  }
  if (HEAD_SIZES[tag]) {
    return paraXml(inlineRuns(el, { bold: true, sizeHalfPt: HEAD_SIZES[tag], rtl }), {
      center: headingIsCenter(el) || tag === "h1",
      bold: true,
      sizeHalfPt: HEAD_SIZES[tag],
      rtl,
      spacingBefore: 160,
      spacingAfter: 80,
    });
  }
  // p / div / section / anything textual: emit one paragraph per visual line
  // (a block with only inline children), recursing for nested blocks.
  const hasBlockChildren = Array.from(el.children).some((c) =>
    /^(p|div|section|article|table|ul|ol|li|h[1-6]|header|footer|hr|blockquote)$/i.test(c.tagName)
  );
  if (hasBlockChildren) {
    return Array.from(el.children)
      .map((c) => blockToXml(c, rtl))
      .join("");
  }
  const style = el.getAttribute("style") || "";
  const cls = el.getAttribute("class") || "";
  const center =
    /text-align:\s*center/i.test(style) || /(?:^|\s)center(?:\s|$)/.test(cls);
  const sizeHalfPt = HEAD_SIZES[tag] || 24; // 12pt body
  const runs = inlineRuns(el, { rtl, sizeHalfPt });
  if (!runs) return "";
  return paraXml(runs, {
    center,
    rtl,
    sizeHalfPt,
    spacingAfter: 60,
  });
}

/** The three OOXML parts every Word doc needs + document.xml. */
function buildDocxXml(bodyXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const TE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${TE}"><Relationship Id="rId1" Type="${TE}/styles" Target="styles.xml"/></Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Jameel Noori Nastaleeq"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

/**
 * The artifact html -> a real .docx Blob. Fully client-side, lazy-safe:
 * throws only when the html carries no renderable blocks.
 */
export function buildDocxBlob(html: string, title: string): Blob {
  const parsed = new DOMParser().parseFromString(html || "", "text/html");
  const root = parsed.body;
  if (!root) throw new Error("document html is empty");
  const docRtl =
    parsed.documentElement.getAttribute("dir") === "rtl" ||
    RTL_LANGS.test(parsed.documentElement.getAttribute("lang") || "");

  const chunks: string[] = [];
  // A Word title line first (the export's own identity — the html <title>
  // never renders in Word, so carry it explicitly).
  if (title) {
    chunks.push(
      paraXml(runXml(title, { bold: true, sizeHalfPt: 30, rtl: docRtl }), {
        center: true,
        bold: true,
        sizeHalfPt: 30,
        rtl: docRtl,
        spacingAfter: 160,
      })
    );
  }
  root.childNodes.forEach((n) => {
    if (n.nodeType !== Node.ELEMENT_NODE) return;
    const el = n as Element;
    if (/^(script|style|link|meta|noscript)$/i.test(el.tagName)) return;
    const xml = blockToXml(el, docRtl);
    if (xml) chunks.push(xml);
  });
  if (!chunks.length) throw new Error("document html had no renderable blocks");

  const tree: Zippable = {
    "[Content_Types].xml": new TextEncoder().encode(CONTENT_TYPES),
    "_rels/.rels": new TextEncoder().encode(ROOT_RELS),
    "word/document.xml": new TextEncoder().encode(buildDocxXml(chunks.join(""))),
    "word/_rels/document.xml.rels": new TextEncoder().encode(DOC_RELS),
    "word/styles.xml": new TextEncoder().encode(STYLES),
  };
  const zipped = zipSync(tree);
  return new Blob([zipped as unknown as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

/** The .docx download path (mirrors the PDF downloader). */
export function docxFileName(title: string): string {
  return `${safeFileName(title) || "document"}.docx`;
}

export async function downloadDocx(html: string, title: string): Promise<void> {
  const blob = buildDocxBlob(html, title);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = docxFileName(title);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
