"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ExternalLink, Layers, ListChecks, Search, Terminal } from "@/components/icons";
import type { ComposeMessageMeta } from "@/lib/api";

/**
 * ResearchBar — THE SEPARATE RESEARCH BAR (user mandate, 2026-11-28: "make
 * the seperate bar to see citations and code executions").
 *
 * The old UI hid the paper turn's real work inside the "Quill ki soch"
 * thinking box — citations were a count-only chip (`web_searched` carried
 * no results at all) and the mandatory Python runs (blueprint arithmetic,
 * paper verification) had NO surface whatsoever. This bar gives the turn's
 * research and its code runs their OWN persistent, expandable surface:
 *
 * - SOURCES: every citation the turn actually grounded on — the web_search
 *   tool's result list, the book radar / predictor / BSEK wave bundles —
 *   each with its real title and an out-link.
 * - CODE: every sandbox run with its honest pass/fail verdict and the log
 *   excerpt ("marks 60/60 · sections complete" / the problems JSON).
 *
 * Monochrome zinc throughout (the activity-chips law): muted, small, never
 * shouting — but unlike the auto-erasing status chips, the research bar
 * STAYS on the message it belongs to. It renders on every assistant turn
 * that carries research events, not only the last one.
 */

type Citation = { title: string; url?: string; via?: string };

/** v3.2 — THE EXECUTION LEDGER (what executed, in order): the ordered
 *  stage list the paper engine actually ran, each with its real ok flag
 *  and timing. This answers the teacher's "what did it even do?" at one
 *  glance — the chip renders on success AND on honest failure. */
type PipelineStage = {
  stage: string;
  label: string;
  ok: boolean;
  detail?: string;
  ms?: number;
};

/** v3.2 — THE QUESTION LOTTERY: each gathered question with its real
 *  inclusion probability (grounding share × topic/kind balance), the
 *  budget math, and the unsupported flags — the chip's rows ARE the
 *  "which question gathered" answer. */
type LotteryRow = {
  i: number;
  q: string;
  topic?: string;
  kind?: string;
  srcs: number;
  p: number;
  selected: boolean;
  marks?: number | null;
  flag?: string;
};

type LotteryVerdict = {
  label: string;
  law?: string;
  seed?: string;
  total_gathered: number;
  kept: number;
  trimmed: number;
  mean_p: number;
  budget?: { mode?: string; target?: number | null; expected?: number | null; closed?: boolean };
  unsupported_count: number;
  rows: LotteryRow[];
};

type ResearchRun = {
  ok: boolean;
  label: string;
  queries: string[];
  sources_found: number;
  pages_read: number;
  chars_read: number;
  /** mode: "grounding" — the searches ran INSIDE the paper request via
   *  the native google_search tool (the single-request law); the bar
   *  renders the honest grounded phrasing, never "0 chars read". */
  mode?: "grounding" | string;
  searches_run: number;
  why?: string;
  cached?: boolean;
};

type AttachmentRead = {
  ok: boolean;
  label: string;
  docs: number;
  pdfs: number;
  chars: number;
};

// THE FORMAT-PARSE ROW (2026-12, "maybe the memory also has something to do
// with the format"): when the turn actually parsed the teacher's attached
// model paper into the blueprint, the bar says so with the REAL parts and
// the REAL total — no parse, no chip (the honesty law).
type AttachmentFormat = {
  ok: boolean;
  label: string;
  sections: number;
  total: number;
};

export default function ResearchBar({ meta }: { meta: ComposeMessageMeta }) {
  const events = Array.isArray(meta.tool_events) ? meta.tool_events : [];
  const [open, setOpen] = useState<"none" | "sources" | "code" | "research" | "docs" | "pipeline" | "questions">("none");

  // THE EXECUTION LEDGER (v3.2): the LAST pipeline_executed event wins
  // (the ledger ships once per turn, success or failure).
  const pipeline = useMemo<PipelineStage[]>(() => {
    const evs = events.filter((e) => e.type === "pipeline_executed");
    const last = evs[evs.length - 1];
    return last && Array.isArray(last.stages)
      ? last.stages.map((s) => ({
          stage: String(s?.stage || "?"),
          label: String(s?.label || ""),
          ok: s?.ok !== false,
          detail: s?.detail ? String(s.detail) : undefined,
          ms: Number(s?.ms || 0),
        }))
      : [];
  }, [events]);

  // THE QUESTION LOTTERY (v3.2): the LAST probability_math event wins
  // (a grounding repair re-runs the lottery — the chips show the FINAL
  // math, never a stale first pass).
  const lottery = useMemo<LotteryVerdict | null>(() => {
    const evs = events.filter((e) => e.type === "probability_math");
    const last = evs[evs.length - 1];
    if (!last) return null;
    return {
      label: String(last.label || "probability math"),
      law: last.law ? String(last.law) : undefined,
      seed: last.seed ? String(last.seed) : undefined,
      total_gathered: Number(last.total_gathered || 0),
      kept: Number(last.kept || 0),
      trimmed: Number(last.trimmed || 0),
      mean_p: Number(last.mean_p || 0),
      budget:
        last.budget && typeof last.budget === "object"
          ? (last.budget as LotteryVerdict["budget"])
          : undefined,
      unsupported_count: Number(last.unsupported_count || 0),
      rows: Array.isArray(last.rows)
        ? last.rows.map((r) => ({
            i: Number(r?.i || 0),
            q: String(r?.q || ""),
            topic: r?.topic ? String(r.topic) : undefined,
            kind: r?.kind ? String(r.kind) : undefined,
            srcs: Number(r?.srcs || 0),
            p: Number(r?.p || 0),
            selected: r?.selected !== false,
            marks: typeof r?.marks === "number" ? r.marks : null,
            flag: r?.flag ? String(r.flag) : undefined,
          }))
        : [],
    };
  }, [events]);

  const citations = useMemo<Citation[]>(() => {
    const seen = new Set<string>();
    const out: Citation[] = [];
    for (const ev of events) {
      if (ev.type === "web_searched" && Array.isArray(ev.results)) {
        for (const r of ev.results) {
          const key = (r?.url || r?.title || "").trim();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push({ title: (r?.title || key).slice(0, 90), url: r?.url, via: ev.query });
        }
      }
      if (ev.type === "source_found" && ev.found !== false && (ev.url || ev.title)) {
        const key = (ev.url || String(ev.title || "")).trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          out.push({
            title: String(ev.title || key).slice(0, 90),
            url: ev.url,
            via: ev.kind ? String(ev.kind) : undefined,
          });
        }
      }
    }
    return out;
  }, [events]);

  const runs = useMemo(
    () =>
      events
        .filter((e) => e.type === "code_executed")
        .map((e) => ({
          ok: e.ok !== false,
          label: String(e.label || "python run"),
          detail: String(e.detail || ""),
          log: String(e.log || ""),
        })),
    [events]
  );

  // THE HONEST RESEARCH ROW (2026-12, user mandate: "it's not showing in the
  // execution list that it did research and calc or not ... if it really did
  // it than show it if not than don't show it"): every research_ran event
  // renders with its REAL numbers — the queries that left, the sources
  // found, the pages actually READ. A failed run renders too (amber), with
  // the honest reason — the bar never pretends research happened.
  const research = useMemo<ResearchRun[]>(
    () =>
      events
        .filter((e) => e.type === "research_ran")
        .map((e) => ({
          ok: e.ok !== false,
          label: String(e.label || "web research"),
          queries: Array.isArray(e.queries) ? e.queries.map((q: unknown) => String(q)) : [],
          sources_found: Number(e.sources_found || 0),
          pages_read: Number(e.pages_read || 0),
          chars_read: Number(e.chars_read || 0),
          mode: e.mode ? String(e.mode) : undefined,
          searches_run: Number(e.searches_run || 0),
          why: e.why ? String(e.why) : undefined,
          cached: e.cached === true,
        })),
    [events]
  );

  // THE ATTACHMENT ROW (2026-12, "i gave it the txt and it's not analyzing
  // it"): when the turn actually extracted an attached document's text, the
  // bar says so with the real character count — and when no such event
  // rides, the bar stays silent (no fake "read the attachment" story).
  const docsRead = useMemo<AttachmentRead[]>(
    () =>
      events
        .filter((e) => e.type === "attachment_read")
        .map((e) => ({
          ok: e.ok !== false,
          label: String(e.label || "attachment text extracted"),
          docs: Number(e.docs || 0),
          pdfs: Number(e.pdfs || 0),
          chars: Number(e.chars || 0),
        })),
    [events]
  );

  const fmtParsed = useMemo<AttachmentFormat[]>(
    () =>
      events
        .filter((e) => e.type === "attachment_format")
        .map((e) => ({
          ok: e.ok !== false,
          label: String(e.label || "attachment format parsed"),
          sections: Number(e.sections || 0),
          total: Number(e.total || 0),
        })),
    [events]
  );

  if (
    citations.length === 0 &&
    runs.length === 0 &&
    research.length === 0 &&
    docsRead.length === 0 &&
    fmtParsed.length === 0 &&
    pipeline.length === 0 &&
    !lottery
  )
    return null;
  const runsOk = runs.every((r) => r.ok);
  const pipelineOk = pipeline.every((s) => s.ok);

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Research aur code runs">
        {pipeline.length > 0 && (
          <button
            onClick={() => setOpen(open === "pipeline" ? "none" : "pipeline")}
            aria-expanded={open === "pipeline"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "pipeline"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Is turn ne kya kya chalaya — har stage, order ke saath, asli timing"
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            Executed · {pipeline.length} steps
            <span className={pipelineOk ? "text-emerald-600" : "text-amber-600"}>
              {pipelineOk ? "✓" : "!"}
            </span>
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "pipeline" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {research.length > 0 && (
          <button
            onClick={() => setOpen(open === "research" ? "none" : "research")}
            aria-expanded={open === "research"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "research"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Is turn ka web research — asli queries, sources aur parhe gaye pages"
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            Research ·{" "}
            {research.every((r) => r.ok)
              ? research.some((r) => r.mode === "grounding")
                ? `${research.reduce((a, r) => a + r.sources_found, 0)} sources`
                : `${research.reduce((a, r) => a + r.pages_read, 0)} pages read`
              : "no answer"}
            <span className={research.every((r) => r.ok) ? "text-emerald-600" : "text-amber-600"}>
              {research.every((r) => r.ok) ? "✓" : "!"}
            </span>
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "research" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {docsRead.length > 0 && (
          <button
            onClick={() => setOpen(open === "docs" ? "none" : "docs")}
            aria-expanded={open === "docs"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "docs"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Attached documents ka text extract hua — asli chars"
          >
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            Attachments read · {docsRead.reduce((a, d) => a + d.chars, 0).toLocaleString()} chars
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "docs" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {fmtParsed.length > 0 && (
          <button
            onClick={() => setOpen(open === "docs" ? "none" : "docs")}
            aria-expanded={open === "docs"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "docs"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Attach kiye gaye model paper ka format parse hua — asli hisse aur marks"
          >
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            Format parsed · {fmtParsed.reduce((a, f) => a + f.sections, 0)} parts ·{" "}
            {fmtParsed.reduce((a, f) => a + f.total, 0)} marks
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "docs" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {lottery && lottery.total_gathered > 0 && (
          <button
            onClick={() => setOpen(open === "questions" ? "none" : "questions")}
            aria-expanded={open === "questions"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "questions"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Har gathered sawal — uska inclusion probability, sources aur budget math"
          >
            <ListChecks className="w-3.5 h-3.5 shrink-0" />
            Questions · {lottery.total_gathered} gathered
            {lottery.trimmed > 0 ? ` · kept ${lottery.kept}` : ` · avg ${Math.round(lottery.mean_p * 100)}%`}
            <span className={lottery.unsupported_count > 0 ? "text-amber-600" : "text-emerald-600"}>
              {lottery.unsupported_count > 0 ? "!" : "✓"}
            </span>
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "questions" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {citations.length > 0 && (
          <button
            onClick={() => setOpen(open === "sources" ? "none" : "sources")}
            aria-expanded={open === "sources"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "sources"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Is turn ke web sources — research citations"
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            Sources · {citations.length}
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "sources" ? "rotate-180" : ""}`}
            />
          </button>
        )}
        {runs.length > 0 && (
          <button
            onClick={() => setOpen(open === "code" ? "none" : "code")}
            aria-expanded={open === "code"}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              open === "code"
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-50"
            }`}
            title="Is turn ke Python runs — blueprint aur paper verify"
          >
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            Code runs · {runs.length}
            <span className={runsOk ? "text-emerald-600" : "text-amber-600"}>
              {runsOk ? "✓" : "!"}
            </span>
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-transform ${open === "code" ? "rotate-180" : ""}`}
            />
          </button>
        )}
      </div>

      {open === "pipeline" && (
        <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          {pipeline.map((s, si) => (
            <div key={si} className="flex items-start gap-2 px-3 py-2">
              <span
                className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold ${
                  s.ok ? "bg-zinc-900 text-white" : "bg-amber-500 text-white"
                }`}
                aria-hidden
              >
                {s.stage}
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-zinc-700">
                  {s.label}
                  <span className={`ml-1.5 font-bold ${s.ok ? "text-emerald-600" : "text-amber-600"}`}>
                    {s.ok ? "DONE" : "FAILED"}
                  </span>
                  {typeof s.ms === "number" && s.ms > 0 && (
                    <span className="ml-1.5 text-[10px] font-medium text-zinc-400">
                      {(s.ms / 1000).toFixed(1)}s
                    </span>
                  )}
                </span>
                {s.detail && (
                  <span className="block text-[11px] text-zinc-500">{s.detail}</span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {open === "questions" && lottery && (
        <div className="mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          <div className="px-3 py-2">
            <span className="block text-[11px] text-zinc-500">
              <span className="font-semibold text-zinc-700">{lottery.label}</span>
              {" · "}P = inclusion probability (grounding share × topic/kind
              balance, floor 0.30 — nothing silently dropped)
              {lottery.budget?.mode && lottery.budget.mode !== "none" && (
                <>
                  {" · "}budget {lottery.budget.mode}:{" "}
                  {lottery.budget.expected ?? "—"}/{lottery.budget.target ?? "—"}
                  {lottery.budget.closed === false && " (gap honest)"}
                </>
              )}
              {lottery.seed && (
                <span className="ml-1 font-mono text-[10px] text-zinc-400">
                  seed {lottery.seed}
                </span>
              )}
              {lottery.rows.length < lottery.total_gathered && (
                <span className="block mt-0.5 text-[10px] text-zinc-400">
                  showing the first {lottery.rows.length} of {lottery.total_gathered} rows
                </span>
              )}
            </span>
          </div>
          {lottery.rows.map((r) => (
            <div key={r.i} className="flex items-start gap-2 px-3 py-2">
              <span
                className={`mt-0.5 inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-md px-1 text-[10px] font-bold ${
                  r.flag === "unsupported"
                    ? "bg-amber-500 text-white"
                    : r.selected
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-300 text-zinc-600"
                }`}
                aria-hidden
              >
                Q{r.i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] text-zinc-700 truncate" dir="auto">
                  {r.q}
                </span>
                <span className="block text-[10px] text-zinc-500">
                  P {Math.round(r.p * 100)}%
                  {r.topic ? ` · ${r.topic}` : ""}
                  {r.kind ? ` · ${r.kind}` : ""}
                  {` · ${r.srcs} src${r.srcs === 1 ? "" : "s"}`}
                  {typeof r.marks === "number" && r.marks > 0 ? ` · ${r.marks} marks` : ""}
                  {r.flag === "unsupported" ? " · NO SOURCE" : ""}
                  {!r.selected ? " · trimmed by budget" : ""}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}

      {open === "research" && (
        <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          {research.map((r, ri) => (
            <div key={ri} className="px-3 py-2">
              <div className="flex items-start gap-2">
                <Search
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                    r.ok ? "text-emerald-600" : "text-amber-600"
                  }`}
                />
                <span className="min-w-0">
                  <span className="block text-[12px] font-semibold text-zinc-700">
                    {r.label}
                    <span
                      className={`ml-1.5 font-bold ${
                        r.ok ? "text-emerald-600" : "text-amber-600"
                      }`}
                    >
                      {r.ok ? "DONE" : "NO ANSWER"}
                    </span>
                    {r.cached && (
                      <span className="ml-1.5 text-[10px] font-medium text-zinc-400">(cache)</span>
                    )}
                  </span>
                  <span className="block text-[11px] text-zinc-500">
                    {r.mode === "grounding"
                      ? `${r.searches_run} google searches ran INSIDE the paper request · ${r.sources_found} sources grounded (Google's own index — YouTube, blogs, forums included)`
                      : `${r.sources_found} sources found · ${r.pages_read} pages actually read${r.chars_read > 0 ? ` · ${r.chars_read.toLocaleString()} chars of real text` : ""}`}
                  </span>
                  {r.queries.length > 0 && (
                    <span className="block mt-1 text-[10px] font-mono text-zinc-400 leading-snug">
                      {r.queries.map((q, qi) => (
                        <span key={qi} className="block truncate">
                          q{qi + 1}: {q}
                        </span>
                      ))}
                    </span>
                  )}
                  {r.why && (
                    <span className="block mt-1 text-[10px] text-amber-700">{r.why}</span>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {open === "docs" && (
        <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          {fmtParsed.map((f, fi) => (
            <div key={`f${fi}`} className="flex items-start gap-2 px-3 py-2">
              <Terminal className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-600" />
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-zinc-700">
                  {f.label}
                  <span className="ml-1.5 font-bold text-emerald-600">PARSED</span>
                </span>
                <span className="block text-[11px] text-zinc-500">
                  {f.sections} parts · {f.total} marks — the paper follows the
                  attached file's own shape (its parts, counts, marks and
                  attempt rules ride the plan)
                </span>
              </span>
            </div>
          ))}
          {docsRead.map((d, di) => (
            <div key={di} className="flex items-start gap-2 px-3 py-2">
              <Terminal className="w-3.5 h-3.5 mt-0.5 shrink-0 text-emerald-600" />
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-zinc-700">
                  {d.label}
                  <span className="ml-1.5 font-bold text-emerald-600">READ</span>
                </span>
                <span className="block text-[11px] text-zinc-500">
                  {d.docs} document(s) + {d.pdfs} pdf(s) · {d.chars.toLocaleString()} chars
                  extracted — this text rode the paper's section briefs
                </span>
              </span>
            </div>
          ))}
        </div>
      )}

      {open === "sources" && (
        <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          {citations.map((c, ci) => (
            <a
              key={ci}
              href={c.url || undefined}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex items-start gap-2 px-3 py-2 text-left ${
                c.url ? "hover:bg-zinc-100" : ""
              }`}
            >
              <Search className="w-3.5 h-3.5 mt-0.5 shrink-0 text-zinc-400" />
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-zinc-700 truncate">
                  {c.title}
                </span>
                {c.via && (
                  <span className="block text-[10px] text-zinc-400 truncate">
                    via: {c.via.slice(0, 60)}
                  </span>
                )}
              </span>
              {c.url && (
                <ExternalLink className="w-3.5 h-3.5 mt-0.5 shrink-0 text-zinc-400" />
              )}
            </a>
          ))}
        </div>
      )}

      {open === "code" && (
        <div className="mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-zinc-50 divide-y divide-zinc-200">
          {runs.map((r, ri) => (
            <div key={ri} className="flex items-start gap-2 px-3 py-2">
              <Terminal
                className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                  r.ok ? "text-emerald-600" : "text-amber-600"
                }`}
              />
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold text-zinc-700">
                  {r.label}
                  <span
                    className={`ml-1.5 font-bold ${
                      r.ok ? "text-emerald-600" : "text-amber-600"
                    }`}
                  >
                    {r.ok ? "PASS" : "CHECK"}
                  </span>
                </span>
                {r.detail && (
                  <span className="block text-[11px] text-zinc-500">{r.detail}</span>
                )}
                {r.log && (
                  <span className="block mt-0.5 text-[10px] font-mono text-zinc-400 break-all max-h-16 overflow-y-auto">
                    {r.log.slice(0, 240)}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
