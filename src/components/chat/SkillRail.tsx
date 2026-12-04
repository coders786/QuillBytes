"use client";

import { Check, Loader2, Pause, X } from "@/components/icons";

/**
 * SkillRail — the LIVE answer to "show what skills being used and their
 * progress and current status". While a turn streams, every skill the
 * orchestrator delegates appears here as a row: spinner while the worker
 * runs (with live detail — "page 2 of 5"), a check with a short summary
 * when done, an ✕ with the honest reason when failed, and a pause mark
 * when the interrogation gate blocks. Bilingual Roman Urdu + English
 * throughout (hard user mandate). Muted monochrome.
 */

export interface SkillRow {
  key: string;
  skill: string;
  status: "running" | "done" | "failed" | "blocked";
  detail?: string;
  summary?: string;
  ms?: number;
}

const SKILL_LABELS: Record<string, { en: string; ur: string }> = {
  orchestrate: { en: "Understanding your request", ur: "Understanding your request" },
  research_data: { en: "Searching syllabus, YouTube & web", ur: "Searching syllabus, YouTube & web" },
  draft_scheme: { en: "Planning paper & writing questions", ur: "Planning paper & writing questions" },
  author_document: { en: "Formatting printable A4 paper", ur: "Formatting printable A4 paper" },
  edit_document: { en: "Updating your document", ur: "Updating your document" },
  read_attachment: { en: "Reading attached pages", ur: "Reading attached pages" },
  web_search: { en: "Searching web & study portals", ur: "Searching web & study portals" },
  python_scraper: { en: "Reading linked study file", ur: "Reading linked study file" },
  open_camera: { en: "Opening camera", ur: "Opening camera" },
  save_intake: { en: "Saving paper details", ur: "Saving paper details" },
  compose_paper: { en: "Writing the paper", ur: "Writing the paper" },
  edit_artifact: { en: "Applying your update", ur: "Applying your update" },
  create_document: { en: "Creating your document", ur: "Creating your document" },
  recall_paper: { en: "Checking your saved papers", ur: "Checking your saved papers" },
  interrogate: { en: "Checking details with you", ur: "Checking details with you" },
  export_pdf: { en: "Preparing printable PDF", ur: "Preparing printable PDF" },
  share_paper: { en: "Preparing to share", ur: "Preparing to share" },
  check_paper: { en: "Checking marks & layout", ur: "Checking marks & layout" },
  lookup_memory: { en: "Checking saved school preferences", ur: "Checking saved school preferences" },
  remember_correction: { en: "Remembering your preference", ur: "Remembering your preference" },
  merge_pdfs: { en: "Combining PDF files", ur: "Combining PDF files" },
  extract_pdf_pages: { en: "Extracting selected pages", ur: "Extracting selected pages" },
  watermark_pdf: { en: "Adding watermark", ur: "Adding watermark" },
  set_layout: { en: "Adjusting page layout", ur: "Adjusting page layout" },
  ask_details: { en: "Checking quick options", ur: "Checking quick options" },
  run_batch_ocr: { en: "Reading attached pages", ur: "Reading attached pages" },
  digitize_document: { en: "Typing up attached page", ur: "Typing up attached page" },
  add_questions: { en: "Adding questions", ur: "Adding questions" },
  remove_questions: { en: "Removing questions", ur: "Removing questions" },
  set_header: { en: "Updating header details", ur: "Updating header details" },
  shuffle_questions: { en: "Shuffling questions", ur: "Shuffling questions" },
  translate_paper: { en: "Translating document", ur: "Translating document" },
  find_book_source: { en: "Finding study resources online", ur: "Finding study resources online" },
};

function skillLabel(skill: string): string {
  const meta = SKILL_LABELS[skill];
  if (meta) return meta.en;
  return skill.replace(/_/g, " ");
}

export default function SkillRail({
  rows,
  phase,
  elapsed,
  etaText,
}: {
  rows: SkillRow[];
  phase: string | null;
  elapsed: number;
  etaText?: string;
}) {
  if (rows.length === 0 && !phase) return null;
  return (
    <div
      className="mt-2 w-full max-w-md rounded-2xl border border-emerald-200/80 bg-white px-3.5 py-2.5 shadow-sm animate-fade-up"
      aria-live="polite"
      aria-label="Live progress steps"
    >
      {rows.map((r) => {
        const running = r.status === "running";
        return (
          <div
            key={r.key}
            className={`flex items-start gap-2.5 py-1 px-1.5 rounded-lg transition-colors ${
              running ? "bg-emerald-50/70" : ""
            }`}
          >
            <span className="mt-0.5 w-3.5 shrink-0 flex items-center justify-center">
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              ) : r.status === "done" ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" strokeWidth={3} />
              ) : r.status === "blocked" ? (
                <Pause className="w-3 h-3 text-amber-500" strokeWidth={3} />
              ) : (
                <X className="w-3.5 h-3.5 text-red-500" strokeWidth={3} />
              )}
            </span>
            <span className="min-w-0 flex-1 text-[12.5px] leading-snug">
              <span className={running ? "font-semibold text-zinc-900" : "font-medium text-zinc-600"}>
                {skillLabel(r.skill)}
              </span>
              {running && r.detail ? (
                <span className="text-emerald-800/80"> — {r.detail}</span>
              ) : null}
              {r.status === "done" && (r.summary || r.ms != null) ? (
                <span className="text-zinc-400">
                  {" — "}
                  {r.summary ||
                    `${(Math.round((r.ms || 0) / 100) / 10).toFixed(1)}s`}
                </span>
              ) : null}
              {(r.status === "failed" || r.status === "blocked") && r.detail ? (
                <span className="text-zinc-500"> — {r.detail}</span>
              ) : null}
            </span>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5 pt-1.5 px-1.5 text-[11px] text-zinc-500">
        <span className="w-1.5 h-1.5 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
        <span className="min-w-0 truncate">
          {etaText || (phase === "thinking" ? "Thinking…" : "Preparing your response…")}
          {elapsed > 0 ? ` · ${elapsed}s` : ""}
        </span>
      </div>
    </div>
  );
}
