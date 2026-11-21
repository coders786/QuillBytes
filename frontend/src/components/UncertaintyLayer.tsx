"use client";

import { Fragment, useMemo } from "react";
import { Highlighter, MousePointerClick } from "@/components/icons";
import type { UncertaintyItem } from "@/lib/types";

/**
 * Uncertainty highlighting system (Feature: "flag what the AI did not
 * understand") — one data contract (UncertaintyItem) drives TWO surfaces,
 * BOTH confined to the digitized section (user mandate: highlight the LINE
 * in the digitized text only — NEVER draw anything on the paper scan):
 *
 *   1. UncertainText — renders extracted text line by line; any row that
 *      contains an uncertain quote gets the WHOLE LINE highlighted
 *      (whitespace-flexible quote matching per row, cross-row fallback).
 *   2. UncertaintyPanel — reviewable list of every flagged span (reason,
 *      confidence, alternatives) that doubles as a navigation index.
 *
 * The old ImageUncertaintyOverlay (SVG bboxes over the page scan) is kept
 * below for reference but is intentionally NOT mounted anywhere.
 *
 * Severity colors: amber = medium confidence (>= 0.5), red = low (< 0.5).
 */

export function uncertaintySeverity(u: UncertaintyItem): "low" | "medium" {
  if (typeof u.confidence === "number" && !Number.isNaN(u.confidence)) {
    return u.confidence < 0.5 ? "low" : "medium";
  }
  return "medium";
}

/**
 * Client-side bbox repair (mirror of the backend _repair_bbox): models
 * frequently emit [xmin,ymin,xmax,ymax] instead of the documented
 * [ymin,xmin,ymax,xmax], and older stored extractions were saved un-repaired.
 * HORIZONTAL-TEXT rule: a word box is wider than tall, so keep the reading
 * where width >= height (ties keep the documented order). Returns null for
 * degenerate boxes or boxes covering an implausible share of the page for a
 * word/short phrase (outside 0.02%-25%) — no box is better than a wrong box.
 */
export function repairBbox(raw: number[] | null | undefined): number[] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const v = raw.map((n) => Number(n));
  if (v.some((n) => !Number.isFinite(n))) return null;
  let [a, b, c, d] = v;
  // fractions 0-1 -> permille
  if (v.every((n) => n >= 0 && n <= 1) && Math.min(...v) < 1) {
    a *= 1000;
    b *= 1000;
    c *= 1000;
    d *= 1000;
  }
  const mx = Math.max(a, b, c, d);
  if (mx > 1000) {
    const k = 1000 / mx;
    a *= k;
    b *= k;
    c *= k;
    d *= k;
  }
  const lo1 = Math.min(a, c), hi1 = Math.max(a, c);
  const lo2 = Math.min(b, d), hi2 = Math.max(b, d);
  // documented reading: y=(lo1,hi1), x=(lo2,hi2)
  const wDoc = hi2 - lo2, hDoc = hi1 - lo1;
  let ymin: number, xmin: number, ymax: number, xmax: number;
  if (wDoc >= hDoc) {
    ymin = lo1; xmin = lo2; ymax = hi1; xmax = hi2;
  } else {
    ymin = lo2; xmin = lo1; ymax = hi2; xmax = hi1;
  }
  const w = xmax - xmin, h = ymax - ymin;
  const area = (w * h) / 1e6;
  if (w <= 0 || h <= 0 || area < 0.0002 || area > 0.25) return null;
  return [
    Math.round(ymin * 10) / 10,
    Math.round(xmin * 10) / 10,
    Math.round(ymax * 10) / 10,
    Math.round(xmax * 10) / 10,
  ];
}

/** Locate `quote` inside `text`: direct match first, then whitespace-flexible. */
export function findQuoteRange(
  text: string,
  quote: string,
  from = 0
): [number, number] | null {
  if (!text || !quote) return null;
  const direct = text.indexOf(quote, from);
  if (direct >= 0) return [direct, direct + quote.length];
  const tokens = quote
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!tokens.length) return null;
  const re = new RegExp(tokens.join("\\s*"), "g");
  let m: RegExpExecArray | null;
  let first: RegExpExecArray | null = null;
  while ((m = re.exec(text))) {
    if (!first) first = m;
    if (m.index >= from) return [m.index, m.index + m[0].length];
  }
  return first ? [first.index, first.index + first[0].length] : null;
}

/** Worst severity across a set of hits (red beats amber). */
function worstSeverity(hits: UncertaintyItem[]): "low" | "medium" {
  return hits.some((u) => uncertaintySeverity(u) === "low") ? "low" : "medium";
}

function lineClasses(hits: UncertaintyItem[], activeId: string | null): string {
  const sev = worstSeverity(hits);
  const base =
    sev === "low"
      ? "bg-red-200/80 text-red-950 hover:bg-red-300/80"
      : "bg-amber-200/80 text-amber-950 hover:bg-amber-300/80";
  const active =
    activeId && hits.some((u) => u.id && u.id === activeId)
      ? sev === "low"
        ? "ring-2 ring-red-500 ring-offset-1"
        : "ring-2 ring-amber-500 ring-offset-1"
      : "";
  return `${base} ${active}`;
}

/**
 * Renders `text` LINE BY LINE: every row containing an uncertain quote gets
 * the WHOLE LINE highlighted (digitized section only — the paper scan stays
 * clean). Row color takes the worst hit's severity; clicking the row selects
 * the active hit, else the first. Explicit \n rows render as real line breaks
 * so the digitized text mirrors the printed rows of the paper.
 */
export function UncertainText({
  text,
  uncertainties,
  activeId,
  onSelect,
}: {
  text: string;
  uncertainties: UncertaintyItem[];
  activeId: string | null;
  onSelect?: (u: UncertaintyItem) => void;
}) {
  const rows = useMemo(() => {
    const t = text || "";
    if (!t) return [] as { row: string; hits: UncertaintyItem[] }[];
    const list = t.split("\n").map((row) => ({ row, hits: [] as UncertaintyItem[] }));
    const starts: number[] = [];
    let off = 0;
    for (const { row } of list) {
      starts.push(off);
      off += row.length + 1; // +1 for the consumed \n
    }
    for (const u of uncertainties || []) {
      if (!u?.quote) continue;
      let hit = false;
      for (let i = 0; i < list.length; i++) {
        if (list[i].row.trim() && findQuoteRange(list[i].row, u.quote)) {
          list[i].hits.push(u);
          hit = true;
        }
      }
      if (!hit) {
        // Quote may span a line break — highlight every row it touches.
        const r = findQuoteRange(t, u.quote);
        if (r) {
          for (let i = 0; i < list.length; i++) {
            const rs = starts[i];
            const re = rs + list[i].row.length;
            if (r[0] < re && r[1] > rs) list[i].hits.push(u);
          }
        }
      }
    }
    return list;
  }, [text, uncertainties]);

  if (!rows.length) return null;

  return (
    <>
      {rows.map((ln, i) => {
        const eol = i < rows.length - 1 ? <br /> : null;
        if (!ln.hits.length) {
          return (
            <Fragment key={i}>
              {ln.row}
              {eol}
            </Fragment>
          );
        }
        const primary =
          ln.hits.find((u) => u.id && u.id === activeId) || ln.hits[0];
        const tip = ln.hits
          .map(
            (u) =>
              `${u.reason || "uncertain"}${typeof u.confidence === "number" ? ` · ${Math.round(u.confidence * 100)}%` : ""}`
          )
          .join(" | ");
        return (
          <mark
            key={i}
            data-uid={primary.id || undefined}
            title={tip}
            onClick={() => onSelect?.(primary)}
            className={`${lineClasses(ln.hits, activeId)} cursor-pointer rounded-sm px-0.5 transition-colors`}
          >
            {ln.row}
            {eol}
          </mark>
        );
      })}
    </>
  );
}

/** SVG overlay of uncertainty bboxes over the page scan — DISABLED (user
 *  mandate: nothing is ever drawn on the paper). Kept unmounted for record. */
export function ImageUncertaintyOverlay({
  uncertainties,
  activeId,
  onSelect,
}: {
  uncertainties: UncertaintyItem[];
  activeId: string | null;
  onSelect?: (u: UncertaintyItem) => void;
}) {
  const withBbox = (uncertainties || [])
    .map((u) => ({ u, box: repairBbox(u.bbox as number[] | null | undefined) }))
    .filter((x): x is { u: UncertaintyItem; box: number[] } => x.box !== null);
  if (!withBbox.length) return null;
  return (
    <svg
      viewBox="0 0 1000 1000"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
      role="img"
      aria-label="AI uncertainty regions on the page scan"
    >
      {withBbox.map(({ u, box }) => {
        const [ymin, xmin, ymax, xmax] = box;
        const sev = uncertaintySeverity(u);
        const active = activeId && u.id === activeId;
        return (
          <rect
            key={u.id || `${u.quote}-${xmin}-${ymin}`}
            id={`unc-rect-${u.id || ""}`}
            data-uid={u.id}
            x={xmin}
            y={ymin}
            width={Math.max(2, xmax - xmin)}
            height={Math.max(2, ymax - ymin)}
            fill={sev === "low" ? "#ef4444" : "#f59e0b"}
            fillOpacity={active ? 0.35 : 0.16}
            stroke={sev === "low" ? "#dc2626" : "#d97706"}
            strokeWidth={active ? 4 : 2}
            vectorEffect="non-scaling-stroke"
            rx={8}
            className={`pointer-events-auto cursor-pointer transition-[fill-opacity] ${active ? "animate-pulse" : ""}`}
            onClick={() => onSelect?.(u)}
          >
            <title>{`${u.quote} — ${u.reason || "uncertain"}${typeof u.confidence === "number" ? ` (${Math.round(u.confidence * 100)}%)` : ""}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** Reviewable index of every flagged span on this page. */
export function UncertaintyPanel({
  uncertainties,
  activeId,
  onSelect,
}: {
  uncertainties: UncertaintyItem[];
  activeId: string | null;
  onSelect?: (u: UncertaintyItem) => void;
}) {
  if (!uncertainties?.length) return null;
  const low = uncertainties.filter((u) => uncertaintySeverity(u) === "low").length;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
          <Highlighter className="w-3.5 h-3.5" />
          AI-did-not-understand highlights ({uncertainties.length}
          {low ? ` · ${low} low` : ""})
        </span>
        <span className="text-[10px] text-amber-600 hidden sm:flex items-center gap-1">
          <MousePointerClick className="w-3 h-3" /> click to jump to the highlighted line in the digitized text
        </span>
      </div>
      <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
        {uncertainties.map((u) => {
          const sev = uncertaintySeverity(u);
          return (
            <button
              key={u.id || u.quote}
              onClick={() => onSelect?.(u)}
              className={`w-full text-left p-2 rounded border transition ${
                activeId && u.id === activeId
                  ? sev === "low"
                    ? "border-red-400 bg-red-50"
                    : "border-amber-400 bg-amber-100"
                  : "border-amber-200 bg-white hover:border-amber-400"
              }`}
            >
              <span className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full flex-shrink-0 ${
                    sev === "low" ? "bg-red-500" : "bg-amber-500"
                  }`}
                />
                <span dir="rtl" className="sindhi-text text-sm font-semibold text-slate-900">
                  {u.quote}
                </span>
                <span className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                  {typeof u.confidence === "number" && (
                    <span className="text-[10px] font-mono text-slate-500">
                      {Math.round(u.confidence * 100)}%
                    </span>
                  )}
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {u.reason || "unclear"}
                  </span>
                </span>
              </span>
              {u.alternatives && u.alternatives.length > 0 && (
                <span dir="rtl" className="block mt-1 text-[11px] text-slate-500 sindhi-text">
                  Alternatives: {u.alternatives.join(" / ")}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
