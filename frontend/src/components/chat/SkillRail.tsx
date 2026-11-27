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
  open_camera: { en: "Opening the camera", ur: "camera khol rahe hain" },
  save_intake: { en: "Noting the details", ur: "details likh rahe hain" },
  compose_paper: { en: "Writing the paper", ur: "paper likha ja raha hai" },
  edit_artifact: { en: "Applying your change", ur: "tabdeeli ho rahi hai" },
  create_document: { en: "Writing the document", ur: "document likha ja raha hai" },
  // #78 THE RAIL SPEAKS HUMAN (user mandate: "what is this mismatch between
  // text"): the author power's raw tool name used to fall through to
  // "author document — create doc_1" — English jargon in a Hinglish rail.
  author_document: { en: "Writing your document", ur: "aap ka document likha ja raha hai" },
  recall_paper: { en: "Checking your library", ur: "purani library dekh rahe hain" },
  interrogate: { en: "Confirming the details", ur: "details confirm kar rahe hain" },
  export_pdf: { en: "Preparing the PDF", ur: "PDF tayyar ho rahi hai" },
  share_paper: { en: "Preparing to share", ur: "share tayyar ho raha hai" },
  check_paper: { en: "Quality check", ur: "check chal raha hai" },
  lookup_memory: { en: "Checking school memory", ur: "school ki yaad dekh rahe hain" },
  remember_correction: { en: "Saving the correction", ur: "correction yaad ho rahi hai" },
  merge_pdfs: { en: "Merging PDFs", ur: "PDFs mila rahe hain" },
  extract_pdf_pages: { en: "Extracting pages", ur: "pages nikal rahe hain" },
  watermark_pdf: { en: "Watermarking", ur: "watermark lag raha hai" },
  set_layout: { en: "Fixing the layout", ur: "layout theek ho raha hai" },
  ask_details: { en: "Preparing question cards", ur: "sawal cards bantay hain" },
  run_batch_ocr: { en: "Batch reading pages", ur: "tamam pages parh rahe hain" },
  digitize_document: { en: "Digitizing the document", ur: "document digitize ho rahi hai" },
  add_questions: { en: "Adding questions", ur: "sawal add ho rahe hain" },
  remove_questions: { en: "Removing questions", ur: "sawal hata rahe hain" },
  set_header: { en: "Fixing the header", ur: "header theek ho raha hai" },
  shuffle_questions: { en: "Shuffling questions", ur: "sawal shuffle ho rahe hain" },
  translate_paper: { en: "Translating the paper", ur: "paper translate ho raha hai" },
  find_book_source: { en: "Finding the book on the web", ur: "book web pe dhoond rahe hain" },
};

function skillLabel(skill: string): string {
  // THE NEW BRAIN (phone-first copy): one clean English label per skill —
  // the doubled "English · Roman Urdu" string was noise in a 280px rail.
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
  /** The approximate-ETA working phrase from the caller ("… · ~14s left") —
   *  replaces the plain phase line when given (user mandate). */
  etaText?: string;
}) {
  if (rows.length === 0 && !phase) return null;
  return (
    <div
      className="mt-2 w-full max-w-md rounded-xl border border-zinc-200 bg-white px-3 py-2 shadow-sm animate-fade-up"
      aria-live="polite"
      aria-label="AI skills in progress — their progress and current status"
    >
      {rows.map((r) => {
        const running = r.status === "running";
        return (
          <div key={r.key} className="flex items-start gap-2 py-1">
            <span className="mt-0.5 w-3.5 shrink-0 flex items-center justify-center">
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-700" />
              ) : r.status === "done" ? (
                <Check className="w-3.5 h-3.5 text-zinc-500" strokeWidth={3} />
              ) : r.status === "blocked" ? (
                <Pause className="w-3 h-3 text-zinc-400" strokeWidth={3} />
              ) : (
                <X className="w-3.5 h-3.5 text-red-500" strokeWidth={3} />
              )}
            </span>
            <span className="min-w-0 flex-1 text-[12px] leading-snug">
              <span className={running ? "font-semibold text-zinc-900" : "font-medium text-zinc-500"}>
                {skillLabel(r.skill)}
              </span>
              {running && r.detail ? (
                <span className="text-zinc-500"> — {r.detail}</span>
              ) : null}
              {r.status === "done" && (r.summary || r.ms != null) ? (
                <span className="text-zinc-400">
                  {" — "}
                  {r.summary ||
                    `${(Math.round((r.ms || 0) / 100) / 10).toFixed(1)}s`}
                </span>
              ) : null}
              {(r.status === "failed" || r.status === "blocked") && r.detail ? (
                <span className="text-zinc-400"> — {r.detail}</span>
              ) : null}
            </span>
          </div>
        );
      })}
      <div className="flex items-center gap-1.5 pt-1 text-[10px] text-zinc-400">
        <span className="w-1.5 h-1.5 shrink-0 rounded-full bg-zinc-800 animate-pulse" />
        <span className="min-w-0 truncate">
          {etaText ||
            (phase === "thinking" ? "Thinking…" : "Working…")}
          {elapsed > 0 ? ` · ${elapsed}s` : ""}
        </span>
      </div>
    </div>
  );
}
