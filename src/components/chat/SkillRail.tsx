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
  orchestrate: { en: "Aap ki request samajh raha hai", ur: "Aap ki request samajh raha hai" },
  research_data: { en: "Syllabus aur books check kar raha hai", ur: "Syllabus aur books check kar raha hai" },
  draft_scheme: { en: "Paper ka format aur questions likh raha hai", ur: "Paper ka format aur questions likh raha hai" },
  author_document: { en: "Clean A4 paper layout bana raha hai", ur: "Clean A4 paper layout bana raha hai" },
  edit_document: { en: "Paper mein changes kar raha hai", ur: "Paper mein changes kar raha hai" },
  read_attachment: { en: "Uploaded file ya photo parh raha hai", ur: "Uploaded file ya photo parh raha hai" },
  web_search: { en: "Web aur board notes search kar raha hai", ur: "Web aur board notes search kar raha hai" },
  python_scraper: { en: "Study link check kar raha hai", ur: "Study link check kar raha hai" },
  open_camera: { en: "Camera open kar raha hai", ur: "Camera open kar raha hai" },
  save_intake: { en: "Paper ki details save kar raha hai", ur: "Paper ki details save kar raha hai" },
  compose_paper: { en: "Paper likh raha hai", ur: "Paper likh raha hai" },
  edit_artifact: { en: "Aap ki edit apply kar raha hai", ur: "Aap ki edit apply kar raha hai" },
  create_document: { en: "Paper ready kar raha hai", ur: "Paper ready kar raha hai" },
  recall_paper: { en: "Saved papers check kar raha hai", ur: "Saved papers check kar raha hai" },
  interrogate: { en: "Aap se confirm kar raha hai", ur: "Aap se confirm kar raha hai" },
  export_pdf: { en: "Print ke liye PDF ready kar raha hai", ur: "Print ke liye PDF ready kar raha hai" },
  share_paper: { en: "Share karne ke liye ready kar raha hai", ur: "Share karne ke liye ready kar raha hai" },
  check_paper: { en: "Marks aur calculation check kar raha hai", ur: "Marks aur calculation check kar raha hai" },
  lookup_memory: { en: "Saved school settings dekh raha hai", ur: "Saved school settings dekh raha hai" },
  remember_correction: { en: "Aap ki correction save kar raha hai", ur: "Aap ki correction save kar raha hai" },
  merge_pdfs: { en: "PDF files merge kar raha hai", ur: "PDF files merge kar raha hai" },
  extract_pdf_pages: { en: "Selected pages nikal raha hai", ur: "Selected pages nikal raha hai" },
  watermark_pdf: { en: "School watermark laga raha hai", ur: "School watermark laga raha hai" },
  set_layout: { en: "Page layout set kar raha hai", ur: "Page layout set kar raha hai" },
  ask_details: { en: "Quick options ready kar raha hai", ur: "Quick options ready kar raha hai" },
  run_batch_ocr: { en: "Uploaded photos parh raha hai", ur: "Uploaded photos parh raha hai" },
  digitize_document: { en: "Handwritten paper ko clean type kar raha hai", ur: "Handwritten paper ko clean type kar raha hai" },
  add_questions: { en: "New questions add kar raha hai", ur: "New questions add kar raha hai" },
  remove_questions: { en: "Selected questions hata raha hai", ur: "Selected questions hata raha hai" },
  set_header: { en: "Paper ka header update kar raha hai", ur: "Paper ka header update kar raha hai" },
  shuffle_questions: { en: "Questions ki order shuffle kar raha hai", ur: "Questions ki order shuffle kar raha hai" },
  translate_paper: { en: "Paper translate kar raha hai", ur: "Paper translate kar raha hai" },
  find_book_source: { en: "Book aur syllabus details search kar raha hai", ur: "Book aur syllabus details search kar raha hai" },
};

function skillLabel(skill: string): string {
  const meta = SKILL_LABELS[skill];
  if (meta) return meta.ur;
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
      aria-label="Kaam ka current status"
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
                <Pause className="w-3 h-3 text-amber-600" strokeWidth={3} />
              ) : (
                <X className="w-3.5 h-3.5 text-red-600" strokeWidth={3} />
              )}
            </span>
            <span className="min-w-0 flex-1 text-[13px] leading-snug">
              <span className={running ? "font-semibold text-zinc-900" : "font-medium text-zinc-700"}>
                {skillLabel(r.skill)}
              </span>
              {running && r.detail ? (
                <span className="text-emerald-900"> — {r.detail}</span>
              ) : null}
              {r.status === "done" && (r.summary || r.ms != null) ? (
                <span className="text-zinc-600">
                  {" — "}
                  {r.summary ||
                    `${(Math.round((r.ms || 0) / 100) / 10).toFixed(1)}s`}
                </span>
              ) : null}
              {(r.status === "failed" || r.status === "blocked") && r.detail ? (
                <span className="text-zinc-600"> — {r.detail}</span>
              ) : null}
            </span>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5 pt-1.5 px-1.5 text-[12px] text-zinc-600">
        <span className="w-1.5 h-1.5 shrink-0 rounded-full bg-emerald-500 animate-pulse" />
        <span className="min-w-0 truncate">
          {etaText || (phase === "thinking" ? "Soch raha hai…" : "Jawab ready ho raha hai…")}
          {elapsed > 0 ? ` · ${elapsed}s` : ""}
        </span>
      </div>
    </div>
  );
}
