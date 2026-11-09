"use client";

import { useState } from "react";
import { Download, Loader2, Printer, Share2, X } from "lucide-react";
import ComposerPaper from "@/components/ComposerPaper";
import DocumentPaper from "@/components/DocumentPaper";
import { sniffPaperLanguage } from "@/lib/api";
import type { ComposeSessionState } from "@/lib/api";
import { downloadComposePdf, printComposePdf, shareComposePdf } from "@/lib/delivery";

/**
 * PaperSheet — the artifact view. The chat stays the home; the artifact
 * slides over it full-screen when opened (inline card / header pill), with
 * Download / Print / Share right in the bar. Renders the board-style exam
 * paper OR the template document (letter/application/notice…) — whichever
 * the session currently holds. Muted monochrome.
 */
export default function PaperSheet({
  session,
  composing,
  pages,
  onClose,
  onPagesChange,
}: {
  session: ComposeSessionState;
  composing: boolean;
  pages: number;
  onClose: () => void;
  onPagesChange: (p: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const doc = session.document || null;
  const lang = session.paper ? sniffPaperLanguage(session.paper) : session.language || "sindhi";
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

  const badge =
    effectivePages <= 1
      ? "bg-zinc-100 text-zinc-700 border-zinc-200"
      : effectivePages <= 3
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-red-50 text-red-700 border-red-200";

  return (
    <div className="fixed inset-0 z-50 bg-white flex flex-col animate-pop-in" role="dialog" aria-label="Paper preview">
      <header className="h-12 shrink-0 flex items-center gap-2 px-3 sm:px-4 border-b border-zinc-200 bg-white">
        <h2 className="flex-1 min-w-0 truncate font-bold text-sm text-zinc-900">{title}</h2>
        <span className={`hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge}`}>
          {effectivePages <= 1 ? "1 page ✓" : `≈ ${effectivePages} pages`}
        </span>
        <button
          onClick={() => void run(() => downloadComposePdf(session.id, title))}
          disabled={busy}
          className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
          title="Download the PDF"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">PDF</span>
        </button>
        <button
          onClick={() => void run(() => shareComposePdf(session.id, title))}
          disabled={busy}
          className="h-9 px-3 rounded-lg border border-zinc-300 text-zinc-700 hover:bg-zinc-100 text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
          title="Share (WhatsApp, email…)"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Share</span>
        </button>
        <button
          onClick={() => void run(() => printComposePdf(session.id))}
          className="hidden sm:flex h-9 px-3 rounded-lg border border-zinc-300 text-zinc-600 hover:bg-zinc-100 text-xs font-bold items-center gap-1.5 transition"
          title="Print (opens the PDF)"
        >
          <Printer className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onClose}
          className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title="Back to the chat"
          aria-label="Close paper preview"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll bg-zinc-100 px-2 sm:px-6 py-4 sm:py-6">
        <div className="max-w-3xl mx-auto">
          {doc ? (
            <DocumentPaper doc={doc} />
          ) : (
            <ComposerPaper
              paper={session.paper}
              language={lang}
              composing={composing}
              onPagesChange={onPagesChange}
            />
          )}
        </div>
      </div>

      {failed && (
        <div className="shrink-0 px-4 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium text-center">
          The PDF didn&apos;t come through — try again in a moment.
        </div>
      )}
    </div>
  );
}
