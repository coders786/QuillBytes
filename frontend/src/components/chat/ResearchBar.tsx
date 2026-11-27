"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ExternalLink, Search, Terminal } from "@/components/icons";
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

export default function ResearchBar({ meta }: { meta: ComposeMessageMeta }) {
  const events = Array.isArray(meta.tool_events) ? meta.tool_events : [];
  const [open, setOpen] = useState<"none" | "sources" | "code">("none");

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

  if (citations.length === 0 && runs.length === 0) return null;
  const runsOk = runs.every((r) => r.ok);

  return (
    <div className="mt-1.5">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Research aur code runs">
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
