"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import ComposerPaper from "@/components/ComposerPaper";
import ActionRow from "./ActionRow";
import type { ExamPaperExtraction } from "@/lib/types";

/**
 * The "your paper is ready" card that appears inline after the last
 * message. Wraps the existing ComposerPaper preview (untouched) and adds a
 * warm header with the live page count plus the download/share row.
 * Pops in on first appearance (keyed per session in ChatShell).
 */
export default function PaperPreviewCard({
  paper,
  language,
  title,
  sessionId,
  revision,
}: {
  paper: ExamPaperExtraction;
  language: string;
  title: string;
  sessionId: string;
  /** Session updated_at — busts ActionRow's cached PDF after a refine. */
  revision?: string;
}) {
  const [pages, setPages] = useState(1);

  return (
    <div className="rounded-3xl border border-[#E4E4E7] overflow-hidden animate-pop-in">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 bg-white border-b border-[#E4E4E7]">
        <span className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          Your paper is ready
        </span>
        <span className="text-xs text-[#71717A] tabular-nums shrink-0">
          {pages} {pages === 1 ? "page" : "pages"}
        </span>
      </div>
      <div className="bg-[#FAFAFA] p-3 sm:p-4">
        <ComposerPaper paper={paper} language={language} onPagesChange={setPages} />
      </div>
      <div className="px-4 sm:px-5 py-3.5 bg-white border-t border-[#E4E4E7]">
        <ActionRow sessionId={sessionId} title={title} revision={revision} />
      </div>
    </div>
  );
}
