"use client";

import { FileText, FolderOpen, History } from "@/components/icons";
import type { ComposeToolEvent } from "@/lib/api";

/**
 * RecalledPaperCard — THE LIBRARY on screen (user mandate: "add a skill
 * when someone in another chat asks about a past paper they made 1 year
 * ago e.g. so use the skill for showing that paper on the screen"). The
 * recall_paper skill found a match in the device library; this card shows
 * WHAT was found and opens the FULL paper from localStorage with one tap.
 * Muted monochrome, honest on every miss.
 */

function formatWhen(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = d.getDate();
  const mon = months[d.getMonth()];
  const year = d.getFullYear();
  const thisYear = new Date().getFullYear();
  return year === thisYear ? `${day} ${mon}` : `${day} ${mon} ${year}`;
}

export default function RecalledPaperCard({
  event,
  busy,
  onOpen,
}: {
  event: ComposeToolEvent & { type: "recalled" };
  busy?: boolean;
  /** Open the matched chat's artifact on screen (page resolves the full
   *  record from this device's library). */
  onOpen: (chatId: string) => void;
}) {
  // The honest misses: nothing saved yet, or nothing matched.
  if (!event.found) {
    return (
      <div className="mt-1.5 flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-left max-w-full">
        <span className="w-9 h-9 rounded-lg bg-zinc-200 text-zinc-500 flex items-center justify-center shrink-0">
          <History className="w-5 h-5" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-bold text-zinc-700">
            {event.empty_library ? "Library abhi khali hai" : "Library mein nahi mila"}
          </span>
          <span className="block text-[11px] text-zinc-500 font-medium">
            {event.empty_library
              ? "Aap ke purane chats is device par saved nahi hain — naya banayein."
              : "Is device ke saved chats mein yeh paper nahi mila — aap banayein to main fresh bana dun."}
          </span>
        </span>
      </div>
    );
  }

  const chatId = event.chat_id || "";
  const art = event.artifact || null;
  const title = art?.title || event.chat_title || "Purana paper";
  const when = formatWhen(event.created_at);
  const metaBits: string[] = [];
  if (art?.class_or_grade) metaBits.push(art.class_or_grade);
  if (art?.subject) metaBits.push(art.subject);
  if (typeof art?.questions === "number") metaBits.push(`${art.questions} questions`);
  if (typeof art?.total_marks === "number") metaBits.push(`${art.total_marks} marks`);
  const kindLabel =
    art?.kind === "document" ? "Document" : art?.kind === "paper_set" ? "Paper set" : "Paper";
  const alternates = (event.alternates || []).filter((a) => a.id && a.id !== chatId).slice(0, 3);

  return (
    <div className="mt-1.5 max-w-full space-y-1.5">
      <button
        onClick={() => chatId && onOpen(chatId)}
        disabled={busy || !chatId}
        className="w-full sm:w-auto max-w-full flex items-center gap-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 px-3.5 py-2.5 text-left transition shadow-sm group disabled:opacity-60"
        title="Open this paper from your library"
      >
        <span className="w-9 h-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
          <FileText className="w-5 h-5" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-bold text-zinc-900 truncate max-w-[220px] sm:max-w-xs">
            {title}
          </span>
          <span
            suppressHydrationWarning
            className="block text-[11px] text-zinc-500 font-medium truncate max-w-[240px] sm:max-w-xs"
          >
            {[
              kindLabel,
              when ? `banaya: ${when}` : "",
              metaBits.join(" · "),
              event.period_missed ? "(yeh tarikh aap ke bataye waqt se purani hai)" : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {event.chat_title && (
            <span className="block text-[11px] text-zinc-600 font-medium truncate max-w-[240px] sm:max-w-xs">
              guftagu: {event.chat_title}
            </span>
          )}
        </span>
        <FolderOpen className="w-4 h-4 text-zinc-400 group-hover:text-zinc-900 shrink-0 ml-1 transition" />
      </button>

      {alternates.length > 0 && (
        <div className="flex flex-wrap gap-1 px-1" aria-label="Other matches">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 self-center">
            Aur bhi mile:
          </span>
          {alternates.map((a) => (
            <button
              key={a.id}
              onClick={() => onOpen(a.id as string)}
              disabled={busy}
              className="h-6 px-2 rounded-full border border-zinc-200 bg-white text-[10px] font-semibold text-zinc-500 hover:border-zinc-500 hover:text-zinc-900 transition disabled:opacity-60"
              title="Isay kholein"
            >
              {(a.title || a.artifact?.title || "chat").slice(0, 34)}
              {a.created_at ? ` · ${formatWhen(a.created_at)}` : ""}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
