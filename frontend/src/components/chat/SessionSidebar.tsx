"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, FileText, FolderOpen, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { ComposeSessionSummary } from "@/lib/api";

/**
 * SessionSidebar — the chat history AND the library shelf. Desktop:
 * permanent left rail. Mobile: rendered inside a drawer by the parent.
 * One chat = one paper. Every row shows its unique title, when it moved,
 * and what was made (the device library's labels); a search box filters
 * the memories (user mandate: "local storage for retaining memories and
 * past chats"). Rename/delete inline. Muted monochrome.
 *
 * THE DRAWER (user mandate): a big obvious Close (X) at the very top —
 * the drawer must never trap the teacher — and the "📁 My Saved
 * Documents" safety net lives one tap from every chat.
 */

function relativeWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${d.getDate()} ${months[d.getMonth()]}${sameYear ? "" : " " + d.getFullYear()}`;
}

export default function SessionSidebar({
  sessions,
  activeId,
  loading,
  onNew,
  onSelect,
  onRename,
  onDelete,
  onClose,
  onOpenSavedDocs,
  savedDocsCount = 0,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  /** The drawer's big obvious X (mobile) — the rail never traps anyone. */
  onClose?: () => void;
  /** "📁 My Saved Documents" — the re-open/re-share safety net. */
  onOpenSavedDocs?: () => void;
  savedDocsCount?: number;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // Leave rename/confirm mode whenever the list changes underneath us.
  useEffect(() => {
    if (renamingId && !sessions.some((s) => s.id === renamingId)) setRenamingId(null);
    if (confirmingId && !sessions.some((s) => s.id === confirmingId)) setConfirmingId(null);
  }, [sessions, renamingId, confirmingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) =>
      [s.title, s.last_snippet, s.artifact_label]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [sessions, query]);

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
      <div className="p-3 space-y-2">
        {/* THE BIG OBVIOUS X (the drawer's close) + the shelf header. */}
        {onClose && (
          <div className="flex items-center justify-between pb-0.5">
            <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">
              Your chats
            </p>
            <button
              onClick={onClose}
              className="w-11 h-11 rounded-xl border-2 border-zinc-300 bg-white flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:border-zinc-500 hover:bg-zinc-100 transition"
              title="Close this menu"
              aria-label="Close the chat history menu"
            >
              <X className="w-5.5 h-5.5" strokeWidth={2.5} />
            </button>
          </div>
        )}
        <button
          onClick={onNew}
          className="w-full h-11 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
        >
          <Plus className="w-4 h-4" />
          New paper
        </button>
        {onOpenSavedDocs && (
          <button
            onClick={onOpenSavedDocs}
            className="w-full h-12 px-3 rounded-xl border-2 border-zinc-900 bg-white hover:bg-zinc-50 text-zinc-900 font-bold text-[14px] flex items-center justify-center gap-2 transition shadow-sm"
            title="Every document you ever made — open, re-share, re-download"
          >
            <FolderOpen className="w-4.5 h-4.5" />
            📁 My Saved Documents
            {savedDocsCount > 0 && (
              <span className="ml-1 rounded-full bg-zinc-900 text-white text-[10px] font-bold px-1.5 py-0.5">
                {savedDocsCount}
              </span>
            )}
          </button>
        )}
        {sessions.length > 3 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your chats…"
              aria-label="Search your saved chats"
              className="w-full h-9 pl-8 pr-7 rounded-lg border border-zinc-200 bg-zinc-50 text-[13px] text-zinc-700 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 focus:bg-white transition"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
                title="Clear search"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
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
        ) : filtered.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center leading-relaxed">
            Kuch nahi mila — koi aur lafz try karein.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((s) => {
              const active = s.id === activeId;
              const when = relativeWhen(s.updated_at || s.created_at);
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
                      className={`group flex items-start gap-1 px-2 py-2 rounded-lg transition ${
                        active ? "bg-zinc-100" : "hover:bg-zinc-50"
                      }`}
                    >
                      <button
                        onClick={() => onSelect(s.id)}
                        className="flex-1 min-w-0 flex items-start gap-2 text-left"
                        title={s.title}
                      >
                        <FileText
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            s.has_paper ? "text-zinc-800" : "text-zinc-300"
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-sm leading-snug ${
                              active ? "font-semibold text-zinc-900" : "text-zinc-600"
                            }`}
                          >
                            {s.title}
                          </span>
                          {(when || s.artifact_label) && (
                            <span className="block truncate text-[10px] text-zinc-400 leading-snug mt-0.5">
                              {[when, s.artifact_label].filter(Boolean).join(" · ")}
                            </span>
                          )}
                          {s.last_snippet && (
                            <span className="block truncate text-[11px] text-zinc-400 leading-snug mt-0.5">
                              {s.last_snippet}
                            </span>
                          )}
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
