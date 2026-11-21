"use client";

import { useEffect, useRef, useState } from "react";
import { FileDown, Loader2 } from "@/components/icons";
import type { ExamPaperExtraction, ExamItem } from "@/lib/types";
import type { PaperLayout } from "@/lib/api";

/**
 * ComposerPaper — LIVE compact preview of the chat-composed paper.
 *
 * PAGE ECONOMY (user mandate: teachers print these and pay per page):
 *  - MCQs flow in a 2-column layout with options printed INLINE on one line
 *    — (الف) … (ب) … (ج) … (د) … — so ≈20 short MCQs fit one A4 page.
 *  - Descriptive questions span the full width.
 *  - The live page-count badge tells the teacher how many pages they are
 *    about to print; the composer prompt mirrors the same budget rules.
 *
 * Honorifics (ﷺ, علیہ السلام …) arrive as proper Unicode from the engine and
 * are rendered verbatim in the paper's script.
 */

const OPTION_LETTERS: Record<string, string[]> = {
  sindhi: ["الف", "ب", "ج", "د"],
  urdu: ["الف", "ب", "ج", "د"],
  english: ["A", "B", "C", "D"],
};

const EASTERN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function easternDigits(v: string | number): string {
  return String(v).replace(/[0-9]/g, (d) => EASTERN_DIGITS[Number(d)]);
}

/** Tiny questions-only guard (mirror of the paper_rules answer-line strip). */
const ANSWER_LINE_RE =
  /^\s*(?:(?:صحيح|صحیح)\s*جواب|جواب|جوابہ|answer)\s*[:：]/i;
const OBTAINED_MARKS_LINE_RE =
  /^\s*(?:حاصل\s*(?:ڪيل|کردہ|کیل)\s*(?:مارڪون|نمبر|مارکس)|marks\s+(?:obtained|awarded|got))\b/i;

function cleanQuestionLine(s: string): string {
  const t = String(s ?? "").trim();
  if (!t || ANSWER_LINE_RE.test(t) || OBTAINED_MARKS_LINE_RE.test(t)) return "";
  return t;
}

function isOrLine(s?: string | null): boolean {
  return /^\s*[\u064A\u06CC]\u0627\s*$/.test(String(s ?? "").trim());
}

function numberPrefix(qnum: string | null | undefined, isRtl: boolean): string {
  const q = String(qnum ?? "").trim();
  if (!q || isOrLine(q)) return "";
  if (/^[0-9٠-٩۰-۹]+[.):]?$/.test(q)) {
    const d = q.replace(/[.):]$/, "");
    return (isRtl ? easternDigits(d) : d) + ". ";
  }
  return q + " ";
}

const SHEET_CSS = `
.composer-root { --ink:#111; --gray:#5f6368; }
.composer-sheet {
  background:#fff; color:var(--ink); width:100%; max-width:210mm;
  margin:0 auto; padding:12mm 11mm 14mm;
  font-family:'Amiri','Noto Naskh Arabic','Scheherazade New','Lateef',serif;
  font-size:11pt; line-height:1.5;
  -webkit-print-color-adjust:exact; print-color-adjust:exact;
}
.composer-head { text-align:center; }
.composer-bismillah { font-weight:700; font-size:12pt; line-height:1.3; }
.composer-school { font-weight:700; font-size:15.5pt; line-height:1.4; margin:1pt 0 0; }
.composer-exam { font-weight:700; font-size:11.5pt; line-height:1.4; }
.composer-meta { display:flex; flex-wrap:wrap; justify-content:center; gap:0 2em; font-size:10.5pt; color:#222; }
.composer-rule { border:0; border-bottom:2pt solid var(--ink); margin:6pt 0 8pt; }
.composer-sec-title { text-align:center; font-weight:700; font-size:12pt; margin:8pt 0 2pt; }
.composer-sec-inst { text-align:center; font-weight:700; font-size:10.5pt; margin:0 0 6pt; }
.composer-cols { column-count:2; column-gap:6mm; }
.composer-q { margin:0 0 4.5pt; break-inside:avoid; page-break-inside:avoid; }
.composer-q.q-descriptive { column-span:all; margin:0 0 5.5pt; }
.composer-q .q-num { font-weight:700; }
.composer-opts { font-size:10pt; color:var(--ink); }
.composer-opts .opt { white-space:nowrap; margin-inline-end:7pt; }
.composer-opts .opt b { font-weight:700; }
/* option_style=below / auto — each MCQ option on its own line beneath the
   question: the classic print flow the PDF has always produced, so the
   screen IS the page (found live: the teacher asked for exactly this and
   the preview could not show it). */
.composer-opts.opts-below { display:block; margin-top:1pt; }
.composer-opts.opts-below .opt { display:block; white-space:normal; margin-inline-end:0; }
.composer-marks { color:var(--gray); font-size:9pt; }
.composer-empty { padding:64px 20px; text-align:center; color:#94a3b8; font-size:13px; }
@media print {
  @page { size:A4 portrait; margin:12mm 11mm 14mm 11mm; }
  body * { visibility:hidden !important; }
  .composer-print-area, .composer-print-area * { visibility:visible !important; }
  .composer-print-area { position:absolute !important; left:0; top:0; width:100%; }
  .composer-sheet { max-width:none; padding:0; }
}
`;

/** Approximate printable A4 body height in px (@96dpi): 297mm minus the
 *  12mm+14mm vertical padding ≈ 271mm ≈ 1024px. Same budget the prompt uses. */
const A4_BODY_PX = 1024;

/** LAYOUT (the set_layout skill) — the preview honours the same four knobs
 *  the server-side PDF does, so what the teacher sees IS what prints. */
const LAYOUT_STYLE: Record<
  string,
  { fontSize: string; lineHeight: number; padding: string }
> = {
  //          fontSize (base 11pt)  lineHeight  padding (T R B)
  "small":   { fontSize: "10pt",    lineHeight: 1.5,  padding: "12mm 11mm 14mm" },
  "normal":  { fontSize: "11pt",    lineHeight: 1.5,  padding: "12mm 11mm 14mm" },
  "large":   { fontSize: "12.5pt",  lineHeight: 1.5,  padding: "12mm 11mm 14mm" },
  "compact": { fontSize: "",        lineHeight: 1.28, padding: "" },
  "relaxed": { fontSize: "",        lineHeight: 1.85, padding: "" },
  "narrow":  { fontSize: "",        lineHeight: 0,    padding: "7mm 7mm 9mm" },
  "wide":    { fontSize: "",        lineHeight: 0,    padding: "17mm 16mm 19mm" },
};

function layoutSheetStyle(layout?: PaperLayout | null): React.CSSProperties {
  const size = LAYOUT_STYLE[layout?.text_size || "normal"];
  const gap = LAYOUT_STYLE[layout?.line_spacing || "normal"];
  const base: React.CSSProperties = {
    ...(size.fontSize ? { fontSize: size.fontSize } : {}),
    ...(gap.lineHeight ? { lineHeight: gap.lineHeight } : {}),
    ...(LAYOUT_STYLE[layout?.margins || "normal"]?.padding
      ? { padding: LAYOUT_STYLE[layout?.margins || "normal"].padding }
      : {}),
  };
  // NUMERIC MARGINS ("margins 0.12") — inches beat the preset, on screen
  // and in the @page print rule (mirrors pdf_generator._resolve_margin_pt).
  const mi = Number(layout?.margin_in);
  if (Number.isFinite(mi) && mi > 0) {
    const mm = +(mi * 25.4).toFixed(2);
    base.padding = `${mm}mm`;
  }
  return base;
}

function renderQuestion(
  item: ExamItem,
  idx: number,
  isRtl: boolean,
  letters: string[],
  optsBelow: boolean
): { node: React.ReactNode; isMcq: boolean } | null {
  if (isOrLine(item.question_number) || isOrLine(item.question_text_verbatim)) {
    return {
      isMcq: false,
      node: (
        <p className="composer-q q-descriptive" style={{ textAlign: "center", fontWeight: 700 }} key={`or${idx}`}>
          يا
        </p>
      ),
    };
  }
  const lines = (item.question_text_verbatim || "")
    .split("\n")
    .map(cleanQuestionLine)
    .filter(Boolean);
  const opts = (item.options || []).map((o) => cleanQuestionLine(o)).filter(Boolean);
  if (!lines.length && !opts.length) return null;

  const prefix = numberPrefix(item.question_number, isRtl);
  const marks =
    item.assigned_marks != null && Number.isFinite(Number(item.assigned_marks))
      ? `(${isRtl ? easternDigits(Number(item.assigned_marks)) : Number(item.assigned_marks)})`
      : "";

  const isMcq = opts.length >= 2;
  return {
    isMcq,
    node: (
      <div className={`composer-q${isMcq ? "" : " q-descriptive"}`} key={`q${idx}`}>
        {lines.map((ln, i) => (
          <p style={{ margin: 0 }} key={`l${i}`}>
            {i === 0 && (
              <span className="q-num">
                {prefix}
                {marks ? <span className="composer-marks">{marks} </span> : null}
              </span>
            )}
            {ln}
          </p>
        ))}
        {isMcq &&
          (optsBelow ? (
            <div className="composer-opts opts-below">
              {opts.slice(0, 4).map((o, oi) => (
                <div className="opt" key={`o${oi}`}>
                  <b>({letters[oi] || oi + 1})</b> {o}
                </div>
              ))}
            </div>
          ) : (
            <span className="composer-opts">
              {opts.slice(0, 4).map((o, oi) => (
                <span className="opt" key={`o${oi}`}>
                  <b>({letters[oi] || oi + 1})</b> {o}
                </span>
              ))}
            </span>
          ))}
      </div>
    ),
  };
}

function buildStandaloneHtml(sheetHtml: string, dir: string, lang: string): string {
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head><meta charset="utf-8"><title>Question Paper</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Noto+Naskh+Arabic:wght@400;700&display=swap">
<style>body{margin:0;background:#fff}${SHEET_CSS}</style></head>
<body>${sheetHtml}</body></html>`;
}

export default function ComposerPaper({
  paper,
  language,
  onPagesChange,
  composing,
}: {
  paper: ExamPaperExtraction | null;
  language: string;
  onPagesChange?: (pages: number) => void;
  composing?: boolean;
}) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [pages, setPages] = useState(1);
  const lang = OPTION_LETTERS[language] ? language : "sindhi";
  const isRtl = lang === "sindhi" || lang === "urdu";
  const letters = OPTION_LETTERS[lang];
  const dir = isRtl ? "rtl" : "ltr";
  const bismillah = isRtl ? "۷۸۶" : "786";

  // Live page estimate — the badge is the page-economy signal.
  useEffect(() => {
    const id = window.setTimeout(() => {
      const h = sheetRef.current?.scrollHeight || 0;
      const p = Math.max(1, Math.ceil(h / A4_BODY_PX));
      setPages(p);
      onPagesChange?.(p);
    }, 60);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper]);

  const header = paper?.header;
  const layout = paper?.layout || undefined;
  const numericMarginMm = Number(layout?.margin_in);
  const hasNumericMargin = Number.isFinite(numericMarginMm) && numericMarginMm > 0;
  // option_style (set_layout): "below" stacks every option under the
  // question; "inline" keeps them on one line after it; "auto" — the
  // default — is the classic print flow (below), the same way the PDF
  // resolves it, so the preview never lies about the print.
  const optsBelow = (layout?.option_style || "auto") !== "inline";
  const school =
    (header?.institution_name_verbatim || "").trim() || (isRtl ? "امتحاني پرچو" : "Examination Paper");
  const examBits = [
    (header?.exam_title || "").trim() || (isRtl ? "ساليانو امتحان" : "Annual Examination"),
    (header?.date_or_session || "").trim(),
  ].filter(Boolean);
  const metaBits: string[] = [];
  if (header?.class_or_grade) metaBits.push(`${isRtl ? "ڪلاس" : "Class"}: ${header.class_or_grade}`);
  if (header?.subject_name) metaBits.push(`${isRtl ? "پرچو" : "Paper"}: ${header.subject_name}`);
  if (header?.total_marks != null)
    metaBits.push(
      `${isRtl ? "ڪل مارڪون" : "Total Marks"}: ${isRtl ? easternDigits(Number(header.total_marks)) : header.total_marks}`
    );

  function downloadHtml() {
    const node = sheetRef.current;
    if (!node) return;
    const html = buildStandaloneHtml(node.innerHTML, dir, lang);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objUrl;
    a.download = "composed-paper.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
  }

  return (
    <div>
      <style>{SHEET_CSS}</style>
      {hasNumericMargin && (
        // The print rule must match the numeric margin too — the printed
        // page keeps the exact margins the teacher asked for.
        <style>{`@media print { @page { margin: ${+(numericMarginMm * 25.4).toFixed(2)}mm !important; } }`}</style>
      )}
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Noto+Naskh+Arabic:wght@400;700&display=swap"
      />
      <div
        className="composer-print-area composer-root"
        dir={dir}
        lang={lang === "english" ? "en" : lang}
      >
        {!paper ? (
          <div className="composer-sheet composer-empty">
            {composing ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" /> Composing your first paper…
              </span>
            ) : (
              "Your paper will appear here — chat on the left and it builds itself"
            )}
          </div>
        ) : (
          <article className="composer-sheet" ref={sheetRef} style={layoutSheetStyle(layout)}>
            <div className="composer-head">
              <div className="composer-bismillah">{bismillah}</div>
              <h1 className="composer-school">{school}</h1>
              {examBits.length > 0 && <div className="composer-exam">{examBits.join(isRtl ? "، " : ", ")}</div>}
              {metaBits.length > 0 && (
                <div className="composer-meta">
                  {metaBits.map((b, i) => (
                    <span key={i}>{b}</span>
                  ))}
                </div>
              )}
              <hr className="composer-rule" />
            </div>
            {(paper.sections || []).map((sec, si) => {
              const rendered = (sec.items || [])
                .map((item, ii) => renderQuestion(item, ii, isRtl, letters, optsBelow))
                .filter(Boolean) as { node: React.ReactNode; isMcq: boolean }[];
              if (!sec.section_title && !sec.section_instructions && rendered.length === 0) return null;
              const mcqCount = rendered.filter((r) => r.isMcq).length;
              // columns knob (set_layout): "one" forces full width, "two"
              // forces the two-column flow, "auto" keeps the MCQ heuristic.
              const cols = (layout?.columns || "auto");
              const useCols = cols === "two" ? true : cols === "one" ? false : mcqCount >= 4;
              return (
                <section key={si}>
                  {sec.section_title && <h2 className="composer-sec-title">{sec.section_title}</h2>}
                  {sec.section_instructions && (
                    <p className="composer-sec-inst">{sec.section_instructions}</p>
                  )}
                  <div className={useCols ? "composer-cols" : ""}>
                    {rendered.map((r) => r.node)}
                  </div>
                </section>
              );
            })}
          </article>
        )}
      </div>
      {paper && (
        <div className="mt-2 flex justify-end">
          <button
            onClick={downloadHtml}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600"
            title="Download the standalone HTML paper"
          >
            <FileDown className="h-3.5 w-3.5 text-zinc-700" />
            Download HTML
          </button>
        </div>
      )}
      {/* pages state intentionally drives the parent badge via onPagesChange */}
      <span className="sr-only" aria-live="polite">{`Estimated pages: ${pages}`}</span>
    </div>
  );
}
