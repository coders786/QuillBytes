"use client";

import { useEffect, useState } from "react";
import { Check, FileText, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import type { ComposeSessionSummary } from "@/lib/api";

/**
 * SessionSidebar — the chat history. Desktop: permanent left rail.
 * Mobile: rendered inside a drawer by the parent. One chat = one paper.
 * Rename/delete inline. Muted monochrome.
 */
export default function SessionSidebar({
  sessions,
  activeId,
  loading,
  onNew,
  onSelect,
  onRename,
  onDelete,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  // Leave rename/confirm mode whenever the list changes underneath us.
  useEffect(() => {
    if (renamingId && !sessions.some((s) => s.id === renamingId)) setRenamingId(null);
    if (confirmingId && !sessions.some((s) => s.id === confirmingId)) setConfirmingId(null);
  }, [sessions, renamingId, confirmingId]);

  function beginRename(s: ComposeSessionSummary) {
    setConfirmingId(null);
    setRenamingId(s.id);
    setDraft(s.title === "New paper" ? "" : s.title);
  }

  function commitRename() {
    if (!renamingId) return;
    const t = draft.trim();
    if (t) onRename(renamingId, t.slice(0, 255));
    setRenamingId(null);
    setDraft("");
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-white">
      <div className="p-3">
        <button
          onClick={onNew}
          className="w-full h-11 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
        >
          <Plus className="w-4 h-4" />
          New paper
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {loading && sessions.length === 0 ? (
          <div className="py-8 flex items-center justify-center text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center leading-relaxed">
            Your chats will appear here — one chat is one paper.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {sessions.map((s) => {
              const active = s.id === activeId;
              return (
                <li key={s.id}>
                  {renamingId === s.id ? (
                    <div className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-100">
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename();
                          if (e.key === "Escape") {
                            setRenamingId(null);
                            setDraft("");
                          }
                        }}
                        className="flex-1 min-w-0 text-sm bg-white border border-zinc-300 rounded px-2 py-1 focus:outline-none focus:border-zinc-600"
                        aria-label="New chat title"
                      />
                      <button
                        onClick={commitRename}
                        className="w-7 h-7 flex items-center justify-center rounded text-zinc-600 hover:bg-zinc-200"
                        title="Save title"
                        aria-label="Save title"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          setRenamingId(null);
                          setDraft("");
                        }}
                        className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:bg-zinc-200"
                        title="Cancel"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`group flex items-center gap-1 px-2 py-2 rounded-lg transition ${
                        active ? "bg-zinc-100" : "hover:bg-zinc-50"
                      }`}
                    >
                      <button
                        onClick={() => onSelect(s.id)}
                        className="flex-1 min-w-0 flex items-center gap-2 text-left"
                        title={s.title}
                      >
                        <FileText
                          className={`w-4 h-4 shrink-0 ${
                            s.has_paper ? "text-zinc-800" : "text-zinc-300"
                          }`}
                        />
                        <span
                          className={`truncate text-sm ${
                            active ? "font-semibold text-zinc-900" : "text-zinc-600"
                          }`}
                        >
                          {s.title}
                        </span>
                      </button>
                      {confirmingId === s.id ? (
                        <>
                          <button
                            onClick={() => {
                              onDelete(s.id);
                              setConfirmingId(null);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded text-red-600 hover:bg-red-50"
                            title="Really delete this chat?"
                            aria-label="Confirm delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmingId(null)}
                            className="w-7 h-7 flex items-center justify-center rounded text-zinc-400 hover:bg-zinc-200"
                            title="Keep it"
                            aria-label="Cancel delete"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => beginRename(s)}
                            className="w-7 h-7 shrink-0 items-center justify-center rounded text-zinc-300 hover:text-zinc-700 hover:bg-zinc-200 hidden group-hover:flex"
                            title="Rename"
                            aria-label={`Rename ${s.title}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmingId(s.id)}
                            className="w-7 h-7 shrink-0 items-center justify-center rounded text-zinc-300 hover:text-red-600 hover:bg-zinc-200 hidden group-hover:flex"
                            title="Delete chat"
                            aria-label={`Delete ${s.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="px-4 py-3 border-t border-zinc-100">
        <p className="text-[10px] text-zinc-400 leading-relaxed">
          SonarDocs · Sindh Edition
          <br />
          One chat = one paper. Everything happens by talking.
        </p>
      </div>
    </div>
  );
}
