"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Export,
  FileDown,
  ImageDown,
  Loader2,
  MessageCircle,
  PencilLine,
  Printer,
  X,
} from "@/components/icons";
import ComposerPaper from "@/components/ComposerPaper";
import DocumentPaper from "@/components/DocumentPaper";
import SheetEditor from "@/components/chat/SheetEditor";
import { buildPreviewDoc } from "@/components/chat/A4Preview";
import { isHtmlArtifact, sniffPaperLanguage } from "@/lib/api";
import { flashDeliveryPill } from "@/lib/guiders";
import type { ComposeSessionState, SchoolDocument } from "@/lib/api";
import { exportArtifact, type ExportKind } from "@/lib/delivery";
import type { A4CaptureHandle } from "@/components/chat/A4CaptureHost";

// THE CAPTURE ENGINE (#96) — parked offscreen, dynamically imported so the
// capture stack stays out of the sheet's first paint. It renders the SAME
// html the sheet shows; every export captures THESE sheets.
const A4CaptureHost = dynamic(() => import("@/components/chat/A4CaptureHost"), { ssr: false });

/**
 * PaperSheet — the artifact view. The chat stays the home; the artifact
 * slides over it full-screen when opened (inline card / header pill), with
 * THE ONE EXPORT ICON (#96, user mandate: "fix that three export options,
 * keep one icon that means export in that icon all kinds of exports are
 * possible"): a single tray-arrow button opens the export menu —
 * PDF save / WhatsApp share / Print / Photo (gallery) — and ALL of them
 * work, because every kind rides THE ONE EXPORT DOOR (delivery.exportArtifact):
 * html documents capture from the same engine this sheet renders (the PDF is
 * pixel-for-pixel the preview — highest fidelity), papers ride the server
 * renderer. The old shape — three separate header buttons where Print died
 * silently in the sandboxed iframe and Share hit the server's html 409 —
 * is gone. Renders the board-style exam paper OR the template document
 * (letter/application/notice…) — whichever the session currently holds.
 * Muted monochrome.
 *
 * PAPER SET (many papers divided into categories): when the stored paper
 * carries a `paper_set`, a tab row lists the labelled versions — every
 * version previews right here, and a non-main tab offers "Make main": a
 * DETERMINISTIC backend swap (no model call) that moves what the export
 * menu serves.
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
   *  session so the preview, the export menu and the chat all serve the
   *  edited sheet. */
  onArtifactSaved?: (s: ComposeSessionState) => void;
  /** THE ONE EDIT DOOR (#95): when the opener was an EDIT intent (the
   *  DocumentCard's [Edit karein], the doc pane's edit pencil), the sheet
   *  opens DIRECTLY in editor mode — one tap from the card into editing,
   *  never view-then-edit-again. */
  startInEdit?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [busyKind, setBusyKind] = useState<ExportKind | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [failedMsg, setFailedMsg] = useState<string | null>(null);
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
  // THE CAPTURE ENGINE's own handle — the html document renders HERE at
  // exact A4 geometry in a parked offscreen frame, and every export
  // captures THESE sheets (the same engine, zero drift).
  const captureRef = useRef<A4CaptureHandle | null>(null);
  const viewingOther = !!versions && verIdx !== mainIndex && !!versions[verIdx]?.paper;
  const shownPaper = viewingOther ? versions![verIdx].paper : session.paper;
  const lang = shownPaper ? sniffPaperLanguage(shownPaper) : session.language || "sindhi";
  const title = session.title || (doc ? "document" : "paper");
  // Documents render as a single A4 sheet — the badge says so regardless of
  // any page count a previous paper left in state.
  const effectivePages = doc ? 1 : pages;

  // THE ONE EXPORT ACTION (#96): every menu row lands here — one door
  // (delivery.exportArtifact), honest teacher-facing failures, delivery
  // pills on success.
  const runExport = useCallback(
    async (kind: ExportKind) => {
      if (busy) return;
      setBusy(true);
      setBusyKind(kind);
      setFailedMsg(null);
      setExportOpen(false);
      try {
        const how = await exportArtifact({
          kind,
          title,
          sessionId: session.id,
          htmlArtifact: htmlDoc,
          capture: captureRef.current,
        });
        if (how === "downloaded") {
          flashDeliveryPill("Ho gaya! File Downloads folder / notification mein hai.", 5000);
        } else if (how === "shared") {
          flashDeliveryPill("Bhej diya!", 2500);
        } else if (how === "printed") {
          flashDeliveryPill("Print window khul gayi — PDF bilkul yehi page hai.", 4000);
        }
        // "cancelled" (the teacher backed out of the share sheet): no
        // celebration, no failure — nothing happened.
      } catch (e) {
        setFailedMsg(
          (e instanceof Error && e.message) ||
            "Export nahi hui — thori dair baad dobara koshish karein."
        );
      } finally {
        setBusy(false);
        setBusyKind(null);
      }
    },
    [busy, title, session.id, htmlDoc]
  );

  // Esc closes the export menu first, then the sheet — the keyboard law.
  useEffect(() => {
    if (!exportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setExportOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [exportOpen]);

  async function makeMain(idx: number) {
    if (!onMakeMain) return;
    setSwapping(true);
    setFailedMsg(null);
    try {
      await onMakeMain(idx + 1);
      setVerIdx(idx);
    } catch {
      setFailedMsg("Version switch nahi hui — dobara koshish karein.");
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

  const exportRows: Array<{
    kind: ExportKind;
    label: string;
    sub: string;
    icon: typeof FileDown;
  }> = [
    { kind: "pdf", label: "PDF save karein", sub: "file Downloads mein — print ke liye best", icon: FileDown },
    { kind: "share", label: "WhatsApp / Share", sub: "system share — WhatsApp, Email, Drive", icon: MessageCircle },
    { kind: "print", label: "Print karein", sub: "PDF khul kar print hoga", icon: Printer },
  ];
  if (htmlDoc) {
    // Gallery shots exist only where the capture engine renders sheets.
    exportRows.push({
      kind: "image",
      label: "Photo save (Gallery)",
      sub: "har page aik high-resolution picture",
      icon: ImageDown,
    });
  }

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
            {/* THE ONE EXPORT ICON (#96): one tray-arrow button; EVERY kind
                of export lives in its menu. The dark fill makes THE delivery
                action findable from anywhere in the sheet. */}
            <div className="relative shrink-0">
              <button
                onClick={() => setExportOpen((v) => !v)}
                disabled={busy}
                aria-expanded={exportOpen}
                aria-haspopup="menu"
                className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
                title="Export karein — PDF, WhatsApp share, Print, Photo"
                aria-label="Export menu kholen — PDF, share, print, photo"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Export className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Export</span>
              </button>
              {exportOpen && (
                <>
                  {/* The outside-tap scrim — invisible, closes the menu. */}
                  <button
                    aria-label="Export menu band karein"
                    onClick={() => setExportOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                    tabIndex={-1}
                  />
                  <div
                    role="menu"
                    aria-label="Export options"
                    className="absolute right-0 top-11 z-50 w-64 rounded-xl border border-zinc-200 bg-white shadow-xl p-1.5 animate-pop-in"
                  >
                    {exportRows.map(({ kind, label, sub, icon: Icon }) => (
                      <button
                        key={kind}
                        role="menuitem"
                        onClick={() => void runExport(kind)}
                        disabled={busy}
                        className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 text-left hover:bg-zinc-100 transition disabled:opacity-50"
                      >
                        <span className="w-8 h-8 shrink-0 rounded-lg bg-zinc-100 flex items-center justify-center text-zinc-700">
                          {busyKind === kind ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Icon className="w-4 h-4" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[12.5px] font-bold text-zinc-900 leading-tight">
                            {label}
                          </span>
                          <span className="block text-[10.5px] font-medium text-zinc-400 leading-tight truncate">
                            {sub}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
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
              title={i === mainIndex ? "Yehi main version hai (export isi ko denge)" : `"${v.category}" version dekhein`}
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
              title="Yeh version main banayein — export isi ko denge"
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
            // the column. allow-modals rides the sandbox (#96): the frame's
            // own print() must never be silently ignored again (though the
            // export menu now prints from the REAL pdf, not this frame).
            <iframe
              title="A4 document preview"
              srcDoc={buildPreviewDoc(htmlDoc.html)}
              sandbox="allow-same-origin allow-modals"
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

      {/* THE CAPTURE ENGINE (#96): parked offscreen; mounted only while an
          html document is in view. The export menu captures THESE sheets —
          the PDF is pixel-for-pixel this preview (highest fidelity). */}
      {htmlDoc && !editing && (
        <A4CaptureHost ref={captureRef} artifact={htmlDoc} />
      )}

      {failedMsg && (
        <div className="shrink-0 px-4 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium text-center" role="alert">
          {failedMsg}
        </div>
      )}
    </div>
  );
}
