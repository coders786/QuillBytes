/**
 * Paper exporters — TXT + DOCX (the teacher's sharing formats).
 *
 * TXT: the paper's faithful text (numbered questions preserved, options on
 *      continuation lines, header table flattened) — WhatsApp/print ready.
 * DOCX: a real OOXML package (word/document.xml inside a zip) with proper
 *      RTL paragraph support for Urdu/Sindhi papers (w:bidi + w:rtl runs and
 *      a Nastaliq-capable complex-script font), so Word opens it right.
 *
 * Both work on ANY stored document: pipeline-rendered HTML papers, edited
 * HTML papers, and legacy plain-text docs.
 */

import JSZip from "jszip";
import { isRtlText, looksLikeHtmlDoc } from "./templates";

/* ------------------------------------------------------------------ */
/* HTML -> text                                                        */
/* ------------------------------------------------------------------ */

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

function decodeEntities(s: string): string {
  let out = s.replace(/&#x24([0-9A-Fa-f]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
  for (const [k, v] of Object.entries(ENTITIES)) out = out.split(k).join(v);
  return out;
}

function inlineText(html: string): string {
  return decodeEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n")
    .trim();
}

/** Convert a stored paper (HTML or legacy text) into faithful plain text. */
export function paperToText(content: string): string {
  if (!looksLikeHtmlDoc(content)) return content.trim();

  let s = content
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "");

  // List items: keep the number (value attr, else per-ol counter).
  let counter = 0;
  s = s.replace(/<ol[^>]*>/gi, () => {
    counter = 0;
    return "\n";
  });
  s = s.replace(/<\/ol>/gi, "\n");
  s = s.replace(/<li([^>]*)>([\s\S]*?)<\/li>/gi, (_m, attrs: string, inner: string) => {
    const vm = /value="(\d+)"/i.exec(attrs);
    const n = vm ? Number(vm[1]) : ++counter;
    const body = inlineText(inner)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .join("\n   ");
    return `\n${n}. ${body}\n`;
  });

  // Table rows -> "cell | cell" lines.
  s = s.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_m, row: string) => {
    const cells: string[] = [];
    row.replace(/<td[^>]*>([\s\S]*?)<\/td>/gi, (_c, cell: string) => {
      const t = inlineText(cell);
      if (t) cells.push(t);
      return "";
    });
    return `\n${cells.join(" | ")}\n`;
  });

  // Headings/paragraphs -> line breaks.
  s = s
    .replace(/<\/(h1|h2|h3|p|div|table)>/gi, "\n")
    .replace(/<(h1|h2|h3|p|div|table|tr|li)[^>]*>/gi, "\n");

  const text = decodeEntities(s.replace(/<[^>]+>/g, ""))
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l.length > 0)
    .join("\n");
  return text;
}

/* ------------------------------------------------------------------ */
/* TXT build                                                           */
/* ------------------------------------------------------------------ */

export function buildTxt(title: string, content: string): string {
  const body = paperToText(content);
  return `${title}\n${"=".repeat(Math.min(60, Math.max(8, title.length)))}\n\n${body}\n`;
}

/* ------------------------------------------------------------------ */
/* DOCX build (minimal valid OOXML with RTL support)                   */
/* ------------------------------------------------------------------ */

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function docxRun(text: string, opts: { rtl: boolean; bold?: boolean; szHalfPt?: number }): string {
  const sz = opts.szHalfPt ?? 24; // 12pt
  const rPr = `<w:rPr>${opts.bold ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${
    opts.rtl ? '<w:rtl/><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:cs="Jameel Noori Nastaleeq"/>' : ""
  }</w:rPr>`;
  return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
}

function docxParagraph(text: string, opts: { rtl: boolean; center?: boolean; bold?: boolean; szHalfPt?: number }): string {
  const bidi = opts.rtl ? "<w:bidi/>" : "";
  const jc = opts.center ? '<w:jc w:val="center"/>' : "";
  return `<w:p><w:pPr>${bidi}${jc}<w:spacing w:after="120"/></w:pPr>${docxRun(text, {
    rtl: opts.rtl,
    bold: opts.bold,
    szHalfPt: opts.szHalfPt,
  })}</w:p>`;
}

/** Build a real .docx package for the paper (title + faithful text body). */
export async function buildDocx(title: string, content: string): Promise<Buffer> {
  const body = paperToText(content);
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const titleRtl = isRtlText(title);
  const bodyRtl = isRtlText(body);

  const paragraphs: string[] = [
    docxParagraph(title, { rtl: titleRtl, center: true, bold: true, szHalfPt: 32 }),
  ];
  for (const line of lines) {
    const rtl = isRtlText(line) || bodyRtl;
    if (line.startsWith("=".repeat(4))) continue; // decorative underline
    // Question numbers get a touch more breathing room.
    const isNumbered = /^\d+\.\s/.test(line);
    paragraphs.push(
      docxParagraph(line, {
        rtl,
        bold: false,
        szHalfPt: isNumbered ? 24 : 22,
      })
    );
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join(
    ""
  )}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypes);
  zip.file("_rels/.rels", rels);
  zip.file("word/document.xml", documentXml);
  return zip.generateAsync({ type: "nodebuffer" });
}

/** ASCII-safe download filename with an RFC 5987 UTF-8 companion. */
export function exportFilename(title: string, ext: string): { ascii: string; utf8: string } {
  const ascii =
    title
      .replace(/[^\x20-\x7E]/g, "")
      .replace(/[^A-Za-z0-9 _.-]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .slice(0, 60) || "paper";
  return { ascii: `${ascii}.${ext}`, utf8: encodeURIComponent(`${title.slice(0, 60)}.${ext}`) };
}
