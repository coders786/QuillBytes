"use client";

import { Download, FileDown, MessageCircle, Printer } from "@/components/icons";
import type { ComposeMessageMeta } from "@/lib/api";
import EditTrail from "@/components/chat/EditTrail";

const FIELD_LABELS: Record<string, string> = {
  class_or_grade: "class",
  subject_name: "subject",
  exam_type: "exam type",
  total_marks: "marks",
  duration: "time",
  question_style: "style",
  question_count: "count",
  topics: "topics",
  school_name: "school",
};

/**
 * ToolEventChips — what the agent DID this turn, as tiny muted chips under
 * the assistant's reply. Delivery events (pdf_ready / share_requested)
 * render as one-tap ACTION buttons wired to the chat's download / share
 * pipeline. Monochrome throughout — muted zinc, no accent noise.
 *
 * #51 (the two-layer law): the chips render in TWO layers — "status" (what
 * the agent did; the caller auto-dismisses it) and "actions" (the one-tap
 * export buttons, which NEVER auto-erase: the teacher who was reading the
 * reply used to lose the PDF button eight seconds after it landed). Each
 * action also carries its OWN busy flag — a ready file is ready; what runs
 * is the save, and the label says exactly that ("Ban raha hai…" used to
 * relabel an already-built file during an unrelated turn).
 */
export default function ToolEventChips({
  meta,
  onDownloadPdf,
  onShare,
  onDownloadFile,
  busy,
  mode = "all",
  pdfBusy = false,
  shareBusy = false,
  fileBusy = false,
}: {
  meta: ComposeMessageMeta;
  onDownloadPdf?: () => void;
  onShare?: () => void;
  /** One-tap download for a produced file (merge / extract / watermark). */
  onDownloadFile?: (fileId: string, filename?: string) => void;
  busy?: boolean;
  mode?: "all" | "status" | "actions";
  pdfBusy?: boolean;
  shareBusy?: boolean;
  fileBusy?: boolean;
}) {
  const events = Array.isArray(meta.tool_events) ? meta.tool_events : [];
  if (events.length === 0) return null;

  const hasPdf = events.some((e) => e.type === "pdf_ready");
  const hasShare = events.some((e) => e.type === "share_requested");
  const showStatus = mode === "all" || mode === "status";
  const showActions = mode === "all" || mode === "actions";

  /** An edit with the WORKER's report renders the full EditTrail — real
   *  before/after, honest rejections. Legacy edit events without a report
   *  (old stored sessions) keep the simple chip. */
  const hasTrail = (ev: (typeof events)[number]) =>
    ((ev.type === "paper_composed" && ev.edited) || ev.type === "document_edited") &&
    ((ev.applied?.length ?? 0) > 0 || (ev.rejected?.length ?? 0) > 0 || !!ev.counts);

  return (
    <div className="flex flex-wrap gap-1 mt-1.5" aria-label="AI ne is baar kya kiya">
      {showStatus &&
        events.map((ev, i) => {
        if (ev.type === "pdf_ready" || ev.type === "share_requested") return null; // rendered below
        if (hasTrail(ev)) {
          return <EditTrail key={i} event={ev} />;
        }
        let chip: string | null = null;
        if (ev.type === "camera_opened") chip = "Photo mangi gayi";
        else if (ev.type === "intake_saved") {
          const keys = Object.keys(ev.fields || {})
            .map((k) => FIELD_LABELS[k] || k)
            .join(", ");
          chip = `✓ Note ho gaya${keys ? `: ${keys}` : ""}`;
        } else if (ev.type === "paper_composed") {
          // Bare edited event (legacy, no worker report): still say UPDATED.
          chip = ev.edited
            ? `✓ Paper update ho gaya${
                Array.isArray(ev.applied) && ev.applied.length > 0
                  ? ` — ${ev.applied.length} tabdeeli${ev.applied.length === 1 ? "" : "yaan"}`
                  : ""
              }`
            : `✓ Paper ban gaya${
                typeof ev.questions === "number" ? ` — ${ev.questions} sawal` : ""
              }`;
        } else if (ev.type === "interrogated") {
          // The MANDATORY interrogation (user mandate: the AI interrogates
          // before making any document) — the cards themselves render as the
          // QuestionPanel; the chip marks the skill in the activity trail.
          chip = `Interrogation — Quill ne pooch liya${
            Array.isArray(ev.panel?.questions) && ev.panel!.questions.length
              ? ` (${ev.panel!.questions.length})`
              : ""
          }`;
        } else if (ev.type === "paper_set_composed") {
          chip = `✓ Paper set — ${typeof ev.count === "number" ? ev.count : ""} versions`;
        } else if (ev.type === "edit_failed") {
          // THE HONESTY CHIP (user mandate: never a fake "done") — the reply
          // claimed a change the engine could not make; the screen says so.
          chip = "Tabdeeli nahi hui — dobara koshish karein";
        } else if (ev.type === "author_failed") {
          // The de-skilled honesty chip: the author engine could not produce
          // the claimed document — the false "done" is marked false.
          chip = "Tabdeeli nahi hui — dobara koshish karein";
        } else if (ev.type === "vision_fixed") {
          // THE VISION SELF-CORRECTION LOOP (user mandate): the VLM caught a
          // visual bug and the document healed itself into a new version.
          chip = `Vision QA ne theek kiya${typeof ev.issues === "number" && ev.issues ? ` — ${ev.issues} ${ev.issues === 1 ? "masla" : "masle"}` : ""}${typeof ev.version === "number" ? ` · v${ev.version}` : ""}`;
        } else if (ev.type === "templates_shown") {
          // The carousel renders right below the message — the chip marks
          // the flow step in the activity trail.
          chip = `Designs dikhaye${ev.category ? ` — ${ev.category}` : ""}`;
        } else if (ev.type === "batch_read") {
          // The BATCH skill's honest result — pages attached vs pages that
          // actually read (the orchestrator reports unreadable ones).
          const pages = typeof ev.pages === "number" ? ev.pages : 0;
          const read = typeof ev.read === "number" ? ev.read : pages;
          chip = `✓ Batch read — ${pages} page${pages === 1 ? "" : "s"}${read < pages ? ` (${read} parhne ke qabil)` : ""}`;
        } else if (ev.type === "document_created") {
          // THE ARCHITECT ARTIFACT: the A4 document landed — name it and
          // its version (the previewer's chips keep the full history).
          chip = `✓ Document tayyar${ev.title ? ` — ${ev.title.slice(0, 42)}` : ""}${typeof ev.version === "number" ? ` · v${ev.version}` : ""}`;
        } else if (ev.type === "document_edited") {
          chip = `✓ Document update ho gaya${typeof ev.version === "number" ? ` — v${ev.version}` : ""}`;
        } else if (ev.type === "paper_checked") {
          chip =
            typeof ev.issues === "number" && ev.issues > 0
              ? `Check kiya — ${ev.issues} ${ev.issues === 1 ? "masla mila" : "masle mile"}`
              : "Check ho gaya — sab theek";
        } else if (ev.type === "memory_lookup") {
          chip =
            typeof ev.count === "number" && ev.count > 0
              ? `School rules: ${ev.count}`
              : null; // empty lookups are not worth a chip
        } else if (ev.type === "memory_saved") {
          chip = `Yaad rakh liya${ev.title ? `: ${ev.title}` : ""}`;
        } else if (ev.type === "layout_changed") {
          // The set_layout worker's REAL diff — the chip shows exactly what
          // moved AND where it moved to (the orchestrator's claim is the
          // result's claim, values included). The numeric margin reads as
          // "margins: 0.12in" — teacher words, worker values.
          const words: Record<string, string> = {
            columns: "columns",
            line_spacing: "line spacing",
            text_size: "text size",
            margins: "margins",
            margin_in: "margins",
            option_style: "options",
          };
          const moved = Object.entries(ev.changed || {})
            .map(([k, v]) => {
              const to = typeof v === "string" ? v : v?.to;
              return `${words[k] || k}: ${to}`;
            })
            .join(", ");
          chip = `✓ Layout update ho gaya${moved ? ` — ${moved}` : ""}`;
        } else if (ev.type === "questions_added") {
          chip = `✓ ${typeof ev.added === "number" ? ev.added : ""} sawal add hue`;
        } else if (ev.type === "questions_removed") {
          chip =
            `✓ ${typeof ev.removed === "number" ? ev.removed : ""} sawal hataye` +
            (typeof ev.remaining === "number" ? ` — ${ev.remaining} baqi` : "");
        } else if (ev.type === "header_changed") {
          const vals = Object.values(ev.changed || {})
            .map((v) => (typeof v === "string" ? v : v?.to || ""))
            .filter(Boolean)
            .join(", ");
          chip = `✓ Header update ho gaya${vals ? ` — ${vals.slice(0, 60)}` : ""}`;
        } else if (ev.type === "questions_shuffled") {
          chip = `✓ Shuffle ho gaya — ${typeof ev.shuffled === "number" ? ev.shuffled : ""} sawal, naya order`;
        } else if (ev.type === "paper_translated") {
          chip = `✓ ${ev.language || "target language"} mein translate ho gaya`;
        } else if (ev.type === "recalled") {
          // THE LIBRARY (user mandate: a past paper shows on screen from any
          // chat) — the card itself renders as the RecalledPaperCard; this
          // chip marks the skill in the activity trail, honest on a miss.
          chip = ev.found
            ? `Library — mil gaya${ev.chat_title ? `: ${ev.chat_title.slice(0, 40)}` : ""}`
            : ev.empty_library
              ? "Library — abhi khali hai"
              : "Library — kuch nahi mila";
        } else if (ev.type === "source_found") {
          // THE BOOK RADAR (#66, user mandate: web search the teacher's
          // named book — PDF, else YouTube, else past papers, all cached
          // API-side). The chip tells the honest kind AND the honest price:
          // "(cache)" means this lookup was instant and free.
          const kindUr =
            ev.kind === "pdf"
              ? "PDF"
              : ev.kind === "youtube"
                ? "YouTube lessons"
                : ev.kind === "papers"
                  ? "Past papers"
                  : "";
          chip = ev.found
            ? ev.source_origin === "research"
              ? `Research source${ev.kind ? ` — ${ev.kind}` : ""}${ev.title ? `: ${String(ev.title).slice(0, 34)}` : ""}`
              : `✓ Book source${kindUr ? ` — ${kindUr}` : ""}${ev.cached ? " (cache)" : ""}${ev.title ? `: ${String(ev.title).slice(0, 34)}` : ""}`
            : ev.kind
              ? `Book ${kindUr ? kindUr.toLowerCase() : "source"} nahi mila`
              : "Book web pe nahi mili";
        }
        if (!chip) return null;
        return (
          <span
            key={i}
            className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-zinc-100 border border-zinc-200 text-zinc-500"
          >
            {chip}
          </span>
        );
      })}
      {showActions &&
        events
          .filter((e) => e.type === "file_ready" && e.file_id)
          .map((ev, i) => {
            const label =
              ev.kind === "merged"
                ? "Merged PDF"
                : ev.kind === "split"
                  ? "Split PDF"
                  : ev.kind === "extracted"
                    ? "Extracted pages"
                    : ev.kind === "watermarked"
                      ? "Watermarked PDF"
                      : "PDF ready";
            return (
              <button
                key={`f${i}`}
                onClick={() => ev.file_id && onDownloadFile?.(ev.file_id, ev.filename)}
                disabled={busy || fileBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-60 transition"
                title={ev.filename ? `File save karein — ${ev.filename}` : "File save karein"}
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                {fileBusy ? "Save ho raha hai…" : `${label} save karein`}
              </button>
            );
          })}
      {showActions && hasPdf && (
        <button
          onClick={onDownloadPdf}
          disabled={busy || pdfBusy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-60 transition"
          title="PDF save karein — print ke liye best"
        >
          <FileDown className="w-3.5 h-3.5 shrink-0" />
          {pdfBusy ? "PDF ban rahi hai…" : "PDF save karein"}
        </button>
      )}
      {/* The html artifact's print path — the EXACT A4 preview prints. */}
      {showActions && events.some((e) => e.type === "pdf_ready" && e.client_print) && (
        <button
          onClick={onDownloadPdf}
          disabled={busy || pdfBusy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-zinc-700 border border-zinc-300 hover:bg-zinc-100 disabled:opacity-60 transition"
          title="Print karein — bilkul yehi page print hoga"
        >
          <Printer className="w-3.5 h-3.5 shrink-0" />
          Print karein
        </button>
      )}
      {showActions && hasShare && (
        <button
          onClick={onShare}
          disabled={busy || shareBusy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white text-zinc-700 border border-zinc-300 hover:bg-zinc-100 disabled:opacity-60 transition"
          title="Share karein — WhatsApp, email…"
        >
          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
          Share karein
        </button>
      )}
    </div>
  );
}
