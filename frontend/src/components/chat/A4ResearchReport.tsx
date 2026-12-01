"use client";

import { useEffect, useMemo } from "react";
import { Printer } from "@/components/icons";
import type { ResearchReport, ResearchMeta } from "@/lib/api";

/**
 * A4ResearchReport — THE DETERMINISTIC A4 SHEET (Trap 2 law, 2026-12).
 *
 * The Groq model NEVER writes HTML/CSS (Trap 2). It returns strict JSON;
 * THIS component is the only layout brain: a fixed, print-ready A4 sheet
 * rendered from the validated report object with application-owned rules:
 *
 *   @page { size: A4; margin: 16mm; }   — the print page is the server's
 *   box-sizing: border-box;             — every box counts its border
 *   break-inside: avoid;                — ONLY on small cards, callouts and
 *                                         individual tr rows; NEVER on large
 *                                         multi-paragraph sections (a forced
 *                                         avoid on a tall block pushes it to
 *                                         the next page and leaves a gap)
 *   thead { display: table-header-group; } — multi-page tables repeat their
 *                                         headers cleanly on every page
 *
 * RTL (Urdu/Sindhi reports) flips the sheet via dir — decided by the
 * backend's rtl sniff, never by per-element guesswork here.
 */

export default function A4ResearchReport({
  report,
  meta,
  onBack,
}: {
  report: ResearchReport;
  meta?: ResearchMeta;
  onBack?: () => void;
}) {
  const rtl = !!report.rtl;

  // THE PRINT STYLESHEET rides only while a report is mounted — @page is
  // global by nature, so it exists exactly when it can be printed.
  useEffect(() => {
    const style = document.createElement("style");
    style.id = "qbr-a4-print";
    style.textContent = `
@page { size: A4; margin: 16mm; }
@media print {
  body { background: #fff !important; }
  .qbr-a4-sheet { box-shadow: none !important; margin: 0 !important; width: auto !important; min-height: 0 !important; border: none !important; }
  .qbr-no-print { display: none !important; }
  .qbr-avoid, .qbr-a4-sheet tr { break-inside: avoid; }
  .qbr-a4-sheet table { break-inside: auto; }
  .qbr-a4-sheet thead { display: table-header-group; }
}
`;
    document.head.appendChild(style);
    return () => {
      document.getElementById("qbr-a4-print")?.remove();
    };
  }, []);

  const pm = report.probabilityModel;
  const sections = report.sections || [];
  const sources = report.sources || [];

  const generatedLine = useMemo(() => {
    const when = new Date().toLocaleDateString(undefined, {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    const bits = ["QuillBytes Research", when];
    if (meta?.model_used) bits.push(meta.model_used);
    if (meta?.elapsed_ms) bits.push(`${(meta.elapsed_ms / 1000).toFixed(1)}s`);
    return bits.join(" · ");
  }, [meta]);

  return (
    <div className="w-full">
      {/* THE ACTION BAR — never printed */}
      <div className="qbr-no-print mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="min-w-0 text-[12px] text-zinc-500">
          {meta?.degraded ? (
            <span className="font-medium text-amber-700">
              Fallback engine {meta.model_used} — the primary model was rate-limited.
            </span>
          ) : (
            <span className="truncate">
              {meta?.model_used || "research report"}
              {pm?.pythonVerified ? " · probability math Python-verified" : ""}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onBack && (
            <button
              onClick={onBack}
              className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100 transition"
            >
              New research
            </button>
          )}
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-zinc-700 transition"
            title="Print / save as PDF (A4)"
            aria-label="Print the report"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* THE SHEET — fixed A4 geometry; the browser paginates on print */}
      <div
        dir={rtl ? "rtl" : "ltr"}
        className="qbr-a4-sheet mx-auto w-full max-w-[210mm] border border-zinc-200 bg-white p-8 shadow-sm sm:p-10"
        style={{ boxSizing: "border-box" }}
      >
        {/* Header */}
        <header className="qbr-avoid mb-6 border-b-2 border-zinc-900 pb-4">
          <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-zinc-500">
            QuillBytes Research Report
          </div>
          <h1 className="mt-1 text-xl font-bold leading-snug text-zinc-900 sm:text-2xl">
            {pm?.question || report.executiveSummary?.slice(0, 140) || "Research Report"}
          </h1>
          {meta?.tools && meta.tools.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" aria-label="pipeline tools">
              {meta.tools.map((t) => (
                <span
                  key={t}
                  className="rounded-full border border-zinc-300 bg-zinc-50 px-2 py-0.5 text-[10px] font-medium text-zinc-600"
                >
                  {t}
                </span>
              ))}
              {pm?.pythonVerified && (
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                  Python-verified math
                </span>
              )}
            </div>
          )}
        </header>

        {/* Executive summary — small card, avoid-break is safe here */}
        {report.executiveSummary && (
          <section className="qbr-avoid mb-6 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
            <h2 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Executive Summary
            </h2>
            <p className="whitespace-pre-line text-[13px] leading-relaxed text-zinc-800">
              {report.executiveSummary}
            </p>
          </section>
        )}

        {/* Probability model — the table rows carry their own avoid */}
        {pm && (pm.results?.length || pm.method || pm.assumptions?.length) ? (
          <section className="mb-6">
            <h2 className="mb-2 text-[13px] font-bold text-zinc-900">
              Probability Model
            </h2>
            {pm.method && (
              <p className="mb-2 text-[12px] leading-relaxed text-zinc-600">
                <span className="font-semibold text-zinc-700">Method: </span>
                {pm.method}
              </p>
            )}
            {pm.assumptions && pm.assumptions.length > 0 && (
              <ul className="mb-3 list-disc space-y-0.5 ps-5 text-[12px] leading-relaxed text-zinc-600">
                {pm.assumptions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            )}
            {pm.results && pm.results.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-zinc-900 text-left text-white">
                      <th className="border border-zinc-300 px-2.5 py-1.5 font-semibold">
                        Metric
                      </th>
                      <th className="border border-zinc-300 px-2.5 py-1.5 font-semibold">
                        Value
                      </th>
                      <th className="border border-zinc-300 px-2.5 py-1.5 font-semibold">
                        Reading
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pm.results.map((r, i) => (
                      <tr key={i} className={i % 2 ? "bg-zinc-50" : "bg-white"}>
                        <td className="border border-zinc-300 px-2.5 py-1.5 font-medium text-zinc-800">
                          {r.name}
                        </td>
                        <td className="border border-zinc-300 px-2.5 py-1.5 font-mono tabular-nums text-zinc-900">
                          {typeof r.value === "number"
                            ? Number.isInteger(r.value)
                              ? r.value
                              : r.value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")
                            : r.value}
                          {r.unit ? ` ${r.unit}` : ""}
                        </td>
                        <td className="border border-zinc-300 px-2.5 py-1.5 text-zinc-600">
                          {r.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {!pm.pythonVerified && (
              <p className="qbr-avoid mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                The model did not confirm Python verification for these numbers — read them as estimates.
              </p>
            )}
          </section>
        ) : null}

        {/* Sections — NO avoid-break on the section itself (Trap 2: tall
            blocks must split across pages); avoid lives on the small
            pieces inside: callouts and table rows. */}
        {sections.map((s, i) => (
          <section key={i} className="mb-5">
            <h2 className="mb-1.5 text-[14px] font-bold text-zinc-900">{s.heading}</h2>
            {s.callout && (
              <aside className="qbr-avoid mb-2 rounded-lg border-s-4 border-zinc-900 bg-zinc-50 px-3 py-2 text-[12px] font-medium leading-relaxed text-zinc-800">
                {s.callout}
              </aside>
            )}
            {s.body && (
              <p className="whitespace-pre-line text-[13px] leading-relaxed text-zinc-800">
                {s.body}
              </p>
            )}
            {s.bullets && s.bullets.length > 0 && (
              <ul className="mt-1.5 list-disc space-y-1 ps-5 text-[13px] leading-relaxed text-zinc-700">
                {s.bullets.map((b, j) => (
                  <li key={j}>{b}</li>
                ))}
              </ul>
            )}
            {s.table && (
              <div className="qbr-avoid mt-2 overflow-x-auto">
                <table className="w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-zinc-100 text-left">
                      {s.table.headers.map((h, j) => (
                        <th
                          key={j}
                          className="border border-zinc-300 px-2.5 py-1.5 font-semibold text-zinc-700"
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.table.rows.map((row, j) => (
                      <tr key={j} className={j % 2 ? "bg-zinc-50" : "bg-white"}>
                        {row.map((cell, k) => (
                          <td
                            key={k}
                            className="border border-zinc-300 px-2.5 py-1.5 text-zinc-700"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}

        {/* Sources */}
        {sources.length > 0 && (
          <section className="mt-8 border-t border-zinc-300 pt-4">
            <h2 className="mb-2 text-[13px] font-bold text-zinc-900">Sources</h2>
            <ol className="space-y-1.5">
              {sources.map((s, i) => (
                <li key={i} className="qbr-avoid text-[12px] leading-relaxed">
                  <span className="me-1.5 font-semibold text-zinc-500">[{i + 1}]</span>
                  {s.url ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-2 hover:decoration-zinc-600"
                    >
                      {s.title || s.url}
                    </a>
                  ) : (
                    <span className="font-medium text-zinc-900">{s.title}</span>
                  )}
                  {s.note && (
                    <span className="text-zinc-500"> — {s.note}</span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Footer */}
        <footer className="qbr-avoid mt-8 border-t border-zinc-200 pt-3 text-center text-[10px] text-zinc-400">
          {generatedLine}
        </footer>
      </div>
    </div>
  );
}
