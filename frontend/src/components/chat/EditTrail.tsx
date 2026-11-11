"use client";

import { useMemo } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FilePenLine,
  Filter,
  ListPlus,
  MinusCircle,
  PencilLine,
  PlusCircle,
  Replace,
  ScanSearch,
  Sigma,
  Tag,
  Trash2,
  Type,
} from "lucide-react";
import type { ComposeMessageMeta } from "@/lib/api";

/**
 * EditTrail — the conversational-edit UX, REWRITTEN (user mandate after the
 * live failure: "overhaul and completely rewrite the UX of conversational
 * edit because when I download the MCQs only pdf it gives me two pages … I
 * said keep the margins of paper to 0.12").
 *
 * The old UX was one tiny chip — "✓ Paper updated — 2 changes" — while the
 * REAL report (what applied, what was honestly rejected, the before/after
 * counts) stayed buried. The teacher's only way to verify an edit was to
 * download the PDF and read it. That is over.
 *
 * The trail renders the DETERMINISTIC WORKER's report as a real panel:
 *   - a truth line:  15 → 7 questions · 50 → 21 marks (or paragraphs)
 *   - one row per applied op with the worker's own before/after detail
 *   - one row per REJECTED op with the honest reason (amber) — rejections
 *     are information, never noise
 *   - the path badge: surgical ops vs a full rewrite
 * Nothing here is the model's claim — every value comes from the worker.
 */

type EditEvent = NonNullable<ComposeMessageMeta["tool_events"]>[number];

const OP_META: Record<string, { label: string; icon: typeof PencilLine }> = {
  set_header: { label: "Header", icon: Tag },
  edit_question: { label: "Question", icon: PencilLine },
  add_question: { label: "Added question", icon: PlusCircle },
  remove_question: { label: "Removed question", icon: Trash2 },
  keep_questions: { label: "Kept only", icon: Filter },
  remove_questions: { label: "Removed", icon: MinusCircle },
  rename_section: { label: "Section", icon: Type },
  replace_text: { label: "Replaced text", icon: Replace },
  set_total_marks: { label: "Total marks", icon: Sigma },
  recompute_total: { label: "Total recalculated", icon: Sigma },
  set_document_field: { label: "Field", icon: Tag },
  replace_paragraph: { label: "Paragraph", icon: FilePenLine },
  add_paragraph: { label: "Added paragraph", icon: ListPlus },
  remove_paragraph: { label: "Removed paragraph", icon: Trash2 },
};

function opMeta(op?: string) {
  return OP_META[op || ""] || { label: op || "change", icon: ScanSearch };
}

function TruthLine({ ev }: { ev: EditEvent }) {
  const counts = ev.counts;
  if (!counts) return null;
  const before = counts.before || {};
  const after = counts.after || {};
  const rows: Array<{ label: string; from: string; to: string }> = [];
  if (before.questions != null || after.questions != null) {
    rows.push({
      label: "questions",
      from: String(before.questions ?? 0),
      to: String(after.questions ?? 0),
    });
  }
  if (before.total_marks != null || after.total_marks != null) {
    rows.push({
      label: "marks",
      from: String(before.total_marks ?? 0),
      to: String(after.total_marks ?? 0),
    });
  }
  if (before.paragraphs != null || after.paragraphs != null) {
    rows.push({
      label: "paragraphs",
      from: String(before.paragraphs ?? 0),
      to: String(after.paragraphs ?? 0),
    });
  }
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 bg-white border-b border-zinc-200">
      {rows.map((r) => {
        const moved = r.from !== r.to;
        return (
          <span
            key={r.label}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-zinc-800"
          >
            {moved && <ArrowRight className="w-3.5 h-3.5 text-zinc-400" aria-hidden />}
            <span className={moved ? "text-zinc-400 line-through" : ""}>{r.from}</span>
            {moved && <ArrowRight className="w-3.5 h-3.5 text-zinc-700" aria-hidden />}
            <span className={moved ? "" : "text-zinc-400"}>{r.to}</span>
            <span className="font-normal text-zinc-500">{r.label}</span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * EditTrail — one panel per edit event. Rendered by ToolEventChips for
 * paper_composed(edited) / document_edited events that carry the worker's
 * report; the plain "Paper updated" chip stays for bare events.
 */
export default function EditTrail({ event }: { event: EditEvent }) {
  const applied = useMemo(
    () => (Array.isArray(event.applied) ? event.applied : []),
    [event.applied],
  );
  const rejected = useMemo(
    () => (Array.isArray(event.rejected) ? event.rejected : []),
    [event.rejected],
  );
  const isDocument = event.type === "document_edited";
  const headline = applied.length
    ? `${isDocument ? "Document" : "Paper"} updated — ${applied.length} change${applied.length === 1 ? "" : "s"}`
    : "Change didn't apply — nothing moved";
  const PathBadge = () => {
    const path = event.path;
    if (path !== "ops" && path !== "rewrite") return null;
    return (
      <span
        className="ml-auto shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide bg-zinc-200 text-zinc-600"
        title={
          path === "ops"
            ? "Surgical patch — exact ops applied by the deterministic worker"
            : "Full rewrite — the engine regenerated the artifact"
        }
      >
        {path === "ops" ? "surgical" : "rewrite"}
      </span>
    );
  };

  return (
    <div
      className="mt-1.5 w-full max-w-full rounded-xl border border-zinc-200 bg-zinc-50 overflow-hidden"
      role="status"
      aria-label="What the edit really changed"
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-zinc-200 bg-white">
        {applied.length > 0 ? (
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-zinc-700" aria-hidden />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" aria-hidden />
        )}
        <span className="text-[12px] font-bold text-zinc-900 truncate">{headline}</span>
        <PathBadge />
      </div>

      <TruthLine ev={event} />

      {(applied.length > 0 || rejected.length > 0) && (
        <ul className="max-h-56 overflow-y-auto sd-chat-scroll divide-y divide-zinc-100">
          {applied.map((a, i) => {
            const meta = opMeta(a.op);
            const Icon = meta.icon;
            return (
              <li key={`a${i}`} className="flex items-start gap-2 px-3 py-1.5 bg-white">
                <Icon className="w-3.5 h-3.5 mt-0.5 shrink-0 text-zinc-500" aria-hidden />
                <span className="text-[11px] leading-snug text-zinc-700 min-w-0">
                  <span className="font-bold text-zinc-800">{meta.label}</span>
                  {a.detail ? (
                    <>
                      {" — "}
                      <span className="font-mono text-[10.5px] text-zinc-600 break-words">
                        {a.detail}
                      </span>
                    </>
                  ) : null}
                </span>
              </li>
            );
          })}
          {rejected.map((r, i) => (
            <li
              key={`r${i}`}
              className="flex items-start gap-2 px-3 py-1.5 bg-amber-50/60"
              title="This part of the request could not be applied — the reason is honest"
            >
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" aria-hidden />
              <span className="text-[11px] leading-snug text-amber-800 min-w-0">
                {r.op && r.op !== "*" ? (
                  <span className="font-bold">{r.op}: </span>
                ) : null}
                {r.reason || "could not apply"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
