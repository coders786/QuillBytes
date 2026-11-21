"use client";

import { useEffect, useMemo, useState } from "react";
import { Printer, Code2, X, FileText, Loader2 } from "@/components/icons";
import { fetchBatchExtractions, downloadBatchHtml, type BatchPageExtraction } from "@/lib/api";
import type { ExamPaperExtraction, ExamItem, ExamTable } from "@/lib/types";

/**
 * PaperPreview — board-style HTML/CSS question paper, rendered in-app.
 *
 * Style adopted from the Class-10 Sindhi sample paper the user supplied:
 * ۷۸۶ bismillah numeral, bold centered school name, exam title + session,
 * class/paper/total-marks meta row, thick black rule, centered section
 * headings, bold numbered instructions with marks, stacked option lines,
 * gray printed translation lines (اردو: …), يا separators, black-bordered
 * tables and a "{school} | صفحو X از Y" footer.
 *
 * QUESTIONS ONLY (user mandate): the component re-applies the backend's
 * services/paper_rules.py guards client-side, so solved-source answers,
 * ✓ ticks, awarded marks, explanation boxes and OCR alternatives can never
 * reach the preview, the browser printout (A4 via @page) or the downloaded
 * standalone HTML file. Works for every paper kind — sindhi/urdu (RTL,
 * Eastern digits) and english (LTR, 786).
 */

// --- guards (mirror backend/app/services/paper_rules.py) -------------------
const CHECK_MARK_RE = /[✓✔⎷√☒☑]/g;
const ANSWER_LINE_RE = /^\s*(?:(?:صحيح|صحیح)\s*جواب|جواب|جوابہ|answer)\s*[:：]/i;
const URDU_ANSWER_LINE_RE = /^\s*(?:اردو|اردُو|urdu)\s*[:：]\s*(?:صحيح|صحیح)?\s*جواب/i;
const OBTAINED_MARKS_LINE_RE =
  /^\s*(?:حاصل\s*(?:ڪيل|کردہ|کیل)\s*(?:مارڪون|نمبر|مارکس)|marks\s+(?:obtained|awarded|got))\b/i;
const EXPLANATION_LINE_RE =
  /^\s*(?:مفهوم|مفہوم)\s*[:：]|^\s*بند\s*[0-9٠-٩۰-۹]+\s*(?:جي|کی|کے)?\s*(?:تشريح|تشریح|سمجهاڻي|وضاحت)\s*[:：]?/;
const PAPER_FOOTER_RE = /صفحو\s*[0-9٠-٩۰-۹]+\s*(?:از|of)\s*[0-9٠-٩۰-۹]+/;
const BLANK_FILL_LINE_RE = /^[\s._\-*ـ–—…]{6,}$/;
const OPTION_LINE_RE = /^\s*[)(\[]\s*(?:الف|ب|ج|د|ا|پ|a|b|c|d|[0-9٠-٩۰-۹])\s*[)\]]/i;
const OR_LINE_RE = /^\s*[\u064A\u06CC]\u0627\s*$/;

const EASTERN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

function easternDigits(v: string | number): string {
  return String(v).replace(/[0-9]/g, (d) => EASTERN_DIGITS[Number(d)]);
}

function stripCheckMarks(s?: string | null): string {
  return String(s ?? "").replace(CHECK_MARK_RE, "").trim();
}

function isAnswerLine(line: string): boolean {
  const t = String(line ?? "").trim();
  if (!t) return false;
  return (
    ANSWER_LINE_RE.test(t) ||
    URDU_ANSWER_LINE_RE.test(t) ||
    OBTAINED_MARKS_LINE_RE.test(t) ||
    EXPLANATION_LINE_RE.test(t) ||
    PAPER_FOOTER_RE.test(t) ||
    BLANK_FILL_LINE_RE.test(t)
  );
}

function isOrLine(line?: string | null): boolean {
  return OR_LINE_RE.test(String(line ?? "").trim());
}

function looksLikeOptionLine(line: string): boolean {
  return OPTION_LINE_RE.test(String(line ?? "").trim());
}

// --- language labels (mirror pdf_generator._LABELS) ------------------------
const LABELS: Record<string, { bismillah: string; klass: string; paper: string; total: string; page: string; of: string; fallbackSchool: string; fallbackExam: string }> = {
  sindhi: { bismillah: "۷۸۶", klass: "ڪلاس", paper: "پرچو", total: "ڪل مارڪون", page: "صفحو", of: "از", fallbackSchool: "امتحاني پرچو", fallbackExam: "ساليانو امتحان" },
  urdu: { bismillah: "۷۸۶", klass: "جماعت", paper: "پرچہ", total: "کل نمبر", page: "صفحہ", of: "از", fallbackSchool: "امتحانی پرچہ", fallbackExam: "سالانہ امتحان" },
  english: { bismillah: "786", klass: "Class", paper: "Paper", total: "Total Marks", page: "Page", of: "of", fallbackSchool: "Question Paper", fallbackExam: "Annual Examination" },
};

function numberPrefix(qnum?: string | null): string {
  const q = String(qnum ?? "").trim();
  if (!q || isOrLine(q)) return "";
  if (/^[0-9٠-٩۰-۹]+[.):]?$/.test(q)) return easternDigits(q.replace(/[.):]$/, "")) + ". ";
  if (/^(?:سوال|سؤال|question|q)\b/i.test(q)) return /[:：]$/.test(q) ? q : q + ": ";
  return q + " ";
}

// --- board stylesheet (mirrors services/paper_html.py) ---------------------
const PAPER_CSS = `
.paper-root { --ink:#111111; --gray:#5f6368; --soft:#444444; }
.paper-root .paper-sheet {
  background:#fff; color:var(--ink); width:100%; max-width:210mm;
  margin:0 auto; padding:15mm 14mm 18mm;
  font-family:'Amiri','Noto Naskh Arabic','Scheherazade New','Lateef',serif;
  font-size:12pt; line-height:1.7;
  -webkit-print-color-adjust:exact; print-color-adjust:exact;
}
.paper-root .paper-head { text-align:center; }
.paper-root .bismillah { font-weight:700; font-size:13pt; line-height:1.4; }
.paper-root .school-name { font-weight:700; font-size:17pt; line-height:1.5; margin:1pt 0 0; }
.paper-root .exam-line { font-weight:700; font-size:12.5pt; line-height:1.5; }
.paper-root .meta-line { display:flex; flex-wrap:wrap; justify-content:center; gap:0 2.4em; font-size:11.5pt; color:#222; }
.paper-root .thick-rule { border:0; border-bottom:2.2pt solid var(--ink); margin:7pt 0 11pt; }
.paper-root .section-title { text-align:center; font-weight:700; font-size:13.5pt; margin:12pt 0 3pt; }
.paper-root .section-instruction { text-align:center; font-weight:700; font-size:11.5pt; margin:0 0 7pt; }
.paper-root .question { margin:0 0 8pt; }
.paper-root .q-line { margin:0; font-size:12pt; line-height:1.8; }
.paper-root .option-line { margin:0 0 1pt; padding-inline-start:1.4em; font-size:11.5pt; line-height:1.65; }
.paper-root .translation-line { color:var(--gray); font-size:10.5pt; margin:1pt 0 0; line-height:1.6; }
.paper-root .or-line { text-align:center; font-weight:700; font-size:12pt; margin:9pt 0; }
.paper-root .exam-table { border-collapse:collapse; width:100%; margin:7pt 0 11pt; }
.paper-root .exam-table th, .paper-root .exam-table td { border:1pt solid var(--ink); padding:4pt 7pt; font-size:10.5pt; line-height:1.55; text-align:start; vertical-align:middle; }
.paper-root .exam-table th { font-weight:700; }
.paper-root .table-title { text-align:center; font-weight:700; font-size:11.5pt; margin:8pt 0 2pt; }
.paper-root .paper-footer { margin-top:16pt; padding-top:5pt; border-top:0.6pt solid #9aa0a6; text-align:center; color:var(--soft); font-size:8.5pt; }
@media print {
  @page { size:A4 portrait; margin:14mm 12mm 20mm 12mm; }
  body * { visibility:hidden !important; }
  .paper-print-area, .paper-print-area * { visibility:visible !important; }
  .paper-print-area { position:absolute !important; left:0; top:0; width:100%; }
  .paper-root .paper-sheet { box-shadow:none !important; max-width:none; padding:0; border:0; }
  .paper-root .paper-footer { display:none; }
}
`;

interface PaperPreviewProps {
  open: boolean;
  onClose: () => void;
  batchId: string;
  language: string;
  title: string;
}

export default function PaperPreview({ open, onClose, batchId, language, title }: PaperPreviewProps) {
  const [pages, setPages] = useState<BatchPageExtraction[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetchBatchExtractions(batchId)
      .then((data) => { if (alive) setPages(data); })
      .catch(() => { if (alive) setError("Could not load the paper extractions."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, batchId]);

  const lang = LABELS[language] ? language : "sindhi";
  const lbl = LABELS[lang];
  const isRtl = lang === "sindhi" || lang === "urdu";

  /** Merge every page's sections/tables in print order (same as the PDF). */
  const extractions: ExamPaperExtraction[] = useMemo(
    () => (pages || []).map((p) => p.structured_data).filter((d): d is ExamPaperExtraction => !!d),
    [pages]
  );

  const header = useMemo(() => {
    const hdr = extractions[0]?.header;
    const school =
      (title || "").trim() ||
      (hdr?.institution_name_normalized || "").trim() ||
      (hdr?.institution_name_verbatim || "").trim() ||
      lbl.fallbackSchool;
    const examBits = [
      (hdr?.exam_title || "").trim() || lbl.fallbackExam,
      (hdr?.date_or_session || "").trim(),
    ].filter((b) => b);
    const metaBits: string[] = [];
    if (hdr?.class_or_grade) metaBits.push(`${lbl.klass}: ${hdr.class_or_grade}`);
    if (hdr?.subject_name) metaBits.push(`${lbl.paper}: ${hdr.subject_name}`);
    if (hdr?.total_marks != null) {
      const tm = Number(hdr.total_marks);
      metaBits.push(`${lbl.total}: ${isRtl ? easternDigits(Number.isInteger(tm) ? tm : tm) : tm}`);
    }
    return { school, examLine: examBits.join(isRtl ? "، " : ", "), metaBits };
  }, [extractions, title, lbl, isRtl]);

  function renderHeader() {
    return (
      <header className="paper-head">
        <div className="bismillah">{lbl.bismillah}</div>
        <h1 className="school-name">{header.school}</h1>
        {header.examLine && <div className="exam-line">{header.examLine}</div>}
        {header.metaBits.length > 0 && (
          <div className="meta-line">
            {header.metaBits.map((b, i) => <span key={i}>{b}</span>)}
          </div>
        )}
        <div className="thick-rule" role="presentation" />
      </header>
    );
  }

  function renderItem(item: ExamItem, key: number) {
    if (isOrLine(item.question_text_verbatim) || isOrLine(item.question_number)) {
      return <p key={key} className="or-line">يا</p>;
    }
    let lines = (item.question_text_verbatim || "")
      .split("\n")
      .map((ln) => stripCheckMarks(ln))
      .filter((ln) => ln && !isAnswerLine(ln));
    const providedOptions = (item.options || [])
      .map((o) => stripCheckMarks(o))
      .filter((o) => o && !isAnswerLine(o));
    if (providedOptions.length > 0) {
      lines = lines.filter((ln) => !looksLikeOptionLine(ln));
    }
    if (lines.length === 0 && providedOptions.length === 0) return null;

    const prefix = numberPrefix(item.question_number);
    return (
      <div className="question" key={key}>
        {lines.map((ln, idx) => (
          <p className="q-line" key={`q${idx}`}>
            {idx === 0 && prefix ? `${prefix}${ln}` : ln}
          </p>
        ))}
        {providedOptions.map((opt, idx) => (
          <p className="option-line" key={`o${idx}`}>{opt}</p>
        ))}
        {(() => {
          const tv = stripCheckMarks(item.translation_verbatim);
          return tv && !isAnswerLine(tv) ? <p className="translation-line">{tv}</p> : null;
        })()}
      </div>
    );
  }

  function renderTable(tbl: ExamTable, key: number) {
    const hasRows = (tbl.rows?.length || 0) > 0 || (tbl.headers?.length || 0) > 0;
    if (!hasRows) return null;
    const title = stripCheckMarks(tbl.table_title);
    return (
      <div key={key}>
        {title && <p className="table-title">{title}</p>}
        <table className="exam-table">
          {tbl.headers?.length > 0 && (
            <thead>
              <tr>{tbl.headers.map((h, i) => <th key={i}>{stripCheckMarks(h)}</th>)}</tr>
            </thead>
          )}
          <tbody>
            {(tbl.rows || []).map((row, ri) => (
              <tr key={ri}>
                {row.map((c, ci) => <td key={ci}>{stripCheckMarks(c.text_verbatim)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Question paper preview">
      <style>{PAPER_CSS}</style>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Noto+Naskh+Arabic:wght@400;700&display=swap" />
      <div className="mx-auto w-full max-w-[210mm]">
        {/* Toolbar */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/95 px-4 py-2.5 shadow-lg backdrop-blur">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <FileText className="h-4 w-4 text-emerald-600" />
            <span>Paper Preview — board style, questions only</span>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              disabled={loading || !pages}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 disabled:opacity-50"
              title="Print this paper (browser print dialog → Save as PDF gives A4)"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save A4
            </button>
            <button
              onClick={() => downloadBatchHtml(batchId).catch(() => setError("HTML download failed."))}
              disabled={loading || !pages}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 disabled:opacity-50"
              title="Download the standalone HTML question paper (self-contained CSS)"
            >
              <Code2 className="h-3.5 w-3.5 text-emerald-600" />
              Download HTML
            </button>
            <button
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-500"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs px-3 py-2">
            {error}
          </div>
        )}

        {/* The paper */}
        <div className="paper-print-area paper-root" dir={isRtl ? "rtl" : "ltr"} lang={lang === "sindhi" ? "sd" : lang}>
          {loading && !pages ? (
            <div className="paper-sheet flex items-center justify-center py-24 text-slate-400 text-sm">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading paper…
            </div>
          ) : extractions.length === 0 ? (
            <div className="paper-sheet py-20 text-center text-slate-400 text-sm">
              No extracted pages yet — run extraction first.
            </div>
          ) : (
            <article className="paper-sheet">
              {renderHeader()}
              {extractions.map((ext, pi) => (
                <div key={pi}>
                  {ext.sections.map((sec, si) => {
                    const inst = stripCheckMarks(sec.section_instructions);
                    const blocks = sec.items.map((item, ii) => renderItem(item, ii)).filter(Boolean);
                    if (!sec.section_title && !inst && blocks.length === 0) return null;
                    return (
                      <section key={si}>
                        {sec.section_title && (
                          <h2 className="section-title">{stripCheckMarks(sec.section_title)}</h2>
                        )}
                        {inst && !isAnswerLine(inst) && (
                          <p className="section-instruction">{inst}</p>
                        )}
                        {blocks}
                      </section>
                    );
                  })}
                  {ext.tables.map((tbl, ti) => renderTable(tbl, ti))}
                </div>
              ))}
              <footer className="paper-footer">
                {isRtl
                  ? `${header.school} | ${lbl.page} ${lbl.of}`
                  : `${header.school} | ${lbl.page}`}
              </footer>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}
