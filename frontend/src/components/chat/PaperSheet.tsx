"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, FileDown, Loader2, MessageCircle, PencilLine, Printer, X } from "@/components/icons";
import ComposerPaper from "@/components/ComposerPaper";
import DocumentPaper from "@/components/DocumentPaper";
import SheetEditor from "@/components/chat/SheetEditor";
import { isHtmlArtifact, sniffPaperLanguage } from "@/lib/api";
import { flashDeliveryPill } from "@/lib/guiders";
import type { ComposeSessionState, SchoolDocument } from "@/lib/api";
import { downloadComposePdf, printComposePdf, shareComposePdf } from "@/lib/delivery";
import { buildPreviewDoc } from "@/components/chat/A4Preview";

/**
 * PaperSheet — the artifact view. The chat stays the home; the artifact
 * slides over it full-screen when opened (inline card / header pill), with
 * Download / Print / Share right in the bar. Renders the board-style exam
 * paper OR the template document (letter/application/notice…) — whichever
 * the session currently holds. Muted monochrome.
 *
 * PAPER SET (many papers divided into categories): when the stored paper
 * carries a `paper_set`, a tab row lists the labelled versions — every
 * version previews right here, and a non-main tab offers "Make main": a
 * DETERMINISTIC backend swap (no model call) that moves what Download /
 * Share / Print serve.
 */
export default function PaperSheet({
  session,
  composing,
  pages,
  onClose,
  onPagesChange,
  onMakeMain,
  onArtifactSaved,
  startInEdit = false,
}: {
  session: ComposeSessionState;
  composing: boolean;
  pages: number;
  onClose: () => void;
  onPagesChange: (p: number) => void;
  onMakeMain?: (version: number) => Promise<void>;
  /** THE IN-APP EDITOR's save door (#67): the parent swaps in the refreshed
   *  session so the preview, the download and the chat all serve the edited
   *  sheet. */
  onArtifactSaved?: (s: ComposeSessionState) => void;
  /** THE ONE EDIT DOOR (#95): when the opener was an EDIT intent (the
   *  DocumentCard's [Edit karein], the doc pane's edit pencil), the sheet
   *  opens DIRECTLY in editor mode — one tap from the card into editing,
   *  never view-then-edit-again. */
  startInEdit?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [verIdx, setVerIdx] = useState(0);
  // THE EDITOR MODE (#67, user mandate: "add in app editor and only certain
  // words writing not the whole page generation"): the sheet flips between
  // pure artifact view and the in-app editor. #95: an edit-intent opener
  // (the card's [Edit karein]) lands here ALREADY editing.
  const [editing, setEditing] = useState(startInEdit);

  const paperSet = session.paper?.paper_set ?? null;
  const mainIndex = session.paper?.main_index ?? 0;
  const versions = paperSet && paperSet.length > 1 ? paperSet : null;

  useEffect(() => {
    // A new session (or a fresh set) snaps the view back to the main version.
    setVerIdx(session.paper?.main_index ?? 0);
  }, [session.id, session.paper?.main_index]);

  const doc: SchoolDocument | null =
    session.document && !isHtmlArtifact(session.document)
      ? (session.document as SchoolDocument)
      : null;
  // THE ARCHITECT ARTIFACT (a recalled chat / legacy open path): its A4
  // preview renders right here with the same 1:1 print contract.
  const htmlDoc = isHtmlArtifact(session.document) ? session.document : null;
  // THE EDITOR DOOR (#67): any live artifact edits in place now — the
  // sheet is not "never an editor" anymore. The teacher types on the sheet
  // itself, and Quill's help stays surgical: selected words only.
  const canEdit = !!htmlDoc || !!doc || !!session.paper;
  const a4Ref = useRef<HTMLIFrameElement | null>(null);
  const printA4 = useCallback(() => {
    const frame = a4Ref.current;
    if (!frame?.contentWindow) return;
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }, []);
  const viewingOther = !!versions && verIdx !== mainIndex && !!versions[verIdx]?.paper;
  const shownPaper = viewingOther ? versions![verIdx].paper : session.paper;
  const lang = shownPaper ? sniffPaperLanguage(shownPaper) : session.language || "sindhi";
  const title = session.title || (doc ? "document" : "paper");
  // Documents render as a single A4 sheet — the badge says so regardless of
  // any page count a previous paper left in state.
  const effectivePages = doc ? 1 : pages;

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await fn();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function makeMain(idx: number) {
    if (!onMakeMain) return;
    setSwapping(true);
    setFailed(false);
    try {
      await onMakeMain(idx + 1);
      setVerIdx(idx);
    } catch {
      setFailed(true);
    } finally {
      setSwapping(false);
    }
  }

  const badge =
    effectivePages <= 1
      ? "bg-zinc-100 text-zinc-700 border-zinc-200"
      : effectivePages <= 3
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-red-50 text-red-700 border-red-200";

  return (
    <div className="fixed inset-0 z-50 bg-white flex flex-col animate-pop-in" role="dialog" aria-label="Paper preview">
      <header className="h-12 shrink-0 flex items-center gap-2 px-3 sm:px-4 border-b border-zinc-200 bg-white">
        <h2 className="flex-1 min-w-0 truncate font-bold text-sm text-zinc-900">
          {editing ? "App editor" : title}
        </h2>
        {editing ? (
          <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border bg-zinc-100 text-zinc-700 border-zinc-200">
            sawal cards — chun kar badlein
          </span>
        ) : (
          <>
            <span className={`hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge}`}>
              {effectivePages <= 1 ? "1 page ✓" : `≈ ${effectivePages} pages`}
            </span>
            {canEdit && (
              <button
                onClick={() => setEditing(true)}
                className="h-9 px-3 rounded-lg border border-zinc-900 bg-white text-zinc-900 hover:bg-zinc-900 hover:text-white text-xs font-bold flex items-center gap-1.5 transition"
                title="Sawal cards kholen — line pe tap karein, chun kar badlein; Quill sirf chuni hui lines badalta hai, poora page kabhi nahi banayega"
                aria-label="App editor kholen"
              >
                <PencilLine className="w-4 h-4" />
                {/* #95: the label shows on PHONES too — an icon-only pencil
                    among four grey header icons was the second of the two
                    hidden edit doors; a verb beats a glyph for elders. */}
                <span>Edit karein</span>
              </button>
            )}
        <button
          onClick={() => {
            if (htmlDoc) {
              printA4();
              return;
            }
            void run(async () => {
              await downloadComposePdf(session.id, title);
              flashDeliveryPill("Ho gaya! File Downloads folder / notification mein hai.", 5000);
            });
          }}
          disabled={busy}
          className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
          title={htmlDoc ? "Print karein — bilkul yehi page print hoga" : "PDF save karein — print ke liye best"}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : htmlDoc ? <Printer className="w-4 h-4" /> : <FileDown className="w-4 h-4" />}
          <span className="hidden sm:inline">{htmlDoc ? "Print" : "PDF save karein"}</span>
        </button>
        <button
          onClick={() =>
            void run(async () => {
              const how = await shareComposePdf(session.id, title);
              if (how === "downloaded") {
                flashDeliveryPill("Ho gaya! File Downloads folder / notification mein hai.", 5000);
              } else {
                flashDeliveryPill("Bhej diya!", 2500);
              }
            })
          }
          disabled={busy}
          className="h-9 px-3 rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-100 text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
          title="Share karein — WhatsApp, email…"
        >
          <MessageCircle className="w-4 h-4" />
          <span className="hidden sm:inline">Share karein</span>
        </button>
        <button
          onClick={() => void run(() => printComposePdf(session.id))}
          className="hidden sm:flex h-9 px-3 rounded-lg border border-zinc-300 text-zinc-600 hover:bg-zinc-100 text-xs font-bold items-center gap-1.5 transition"
          title="Print karein — PDF khul kar print hoga"
          aria-label="Print karein — PDF khul kar print hoga"
        >
          <Printer className="w-4 h-4" />
        </button>
          </>
        )}
        <button
          onClick={() => {
            if (editing) {
              setEditing(false);
            } else {
              onClose();
            }
          }}
          className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title={editing ? "App editor band karein — tabdeeliyan rad" : "Wapis chat par"}
          aria-label={editing ? "App editor band karein" : "Paper preview band karein"}
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {versions && !doc && !editing && (
        // The paper-set tab row — one tab per category; the main version
        // carries the badge, a non-main tab offers the deterministic swap.
        <div className="shrink-0 flex items-center gap-1.5 px-3 sm:px-4 py-2 border-b border-zinc-200 bg-zinc-50 overflow-x-auto">
          {versions.map((v, i) => (
            <button
              key={`${v.category}-${i}`}
              onClick={() => setVerIdx(i)}
              className={`h-7 px-2.5 rounded-full text-[11px] font-bold border whitespace-nowrap transition ${
                i === verIdx
                  ? "bg-zinc-900 text-white border-zinc-900"
                  : "bg-white text-zinc-600 border-zinc-300 hover:bg-zinc-100"
              }`}
              aria-pressed={i === verIdx}
              title={i === mainIndex ? "Yehi main version hai (download/share isi ko denge)" : `"${v.category}" version dekhein`}
            >
              {v.category || `Version ${i + 1}`}
              {i === mainIndex && <Check className="inline w-3 h-3 ml-1 -mt-0.5" />}
            </button>
          ))}
          {viewingOther && onMakeMain && (
            <button
              onClick={() => void makeMain(verIdx)}
              disabled={swapping}
              className="h-7 ml-auto px-2.5 rounded-full text-[11px] font-bold border border-zinc-900 bg-white text-zinc-900 hover:bg-zinc-900 hover:text-white transition disabled:opacity-60 whitespace-nowrap"
              title="Yeh version main banayein — download/share isi ko denge"
            >
              {swapping ? <Loader2 className="inline w-3 h-3 animate-spin mr-1" /> : null}
              Main banayein
            </button>
          )}
        </div>
      )}

      {editing ? (
        // THE IN-APP EDITOR (Chunk 4): the Architect A4 artifact edits as
        // SAWAL CARDS first (tap whole lines, multi-select, 1-tap Wapas);
        // the designMode sheet stays one tab away; doc/paper shapes edit
        // field by field. Every save lands as a NEW version.
        <SheetEditor
          session={session}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            onArtifactSaved?.(next);
            setEditing(false);
          }}
        />
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll bg-zinc-100 px-2 sm:px-6 py-4 sm:py-6">
        <div className="max-w-3xl mx-auto">
          {htmlDoc ? (
            // The A4 artifact's embedded preview — strict sheets, scaled to
            // the column; the PDF button prints THIS iframe (1:1).
            <iframe
              ref={a4Ref}
              title="A4 document preview"
              srcDoc={buildPreviewDoc(htmlDoc.html)}
              sandbox="allow-same-origin"
              className="w-full bg-transparent"
              style={{ height: "75vh", border: "0" }}
            />
          ) : doc ? (
            <DocumentPaper doc={doc} />
          ) : (
            <ComposerPaper
              paper={shownPaper}
              language={lang}
              composing={composing}
              onPagesChange={onPagesChange}
            />
          )}
        </div>
      </div>
      )}

      {failed && (
        <div className="shrink-0 px-4 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium text-center">
          PDF nahi bani — thori dair baad dobara koshish karein.
        </div>
      )}
    </div>
  );
}
