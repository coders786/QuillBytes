"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Check, FileText, FolderOpen, Loader2, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { ComposeSessionSummary } from "@/lib/api";

/**
 * SessionSidebar — the chat history AND the library shelf. Desktop:
 * permanent left rail. Mobile: rendered inside a drawer by the parent.
 * One chat = one paper. Every row shows its unique title, when it moved,
 * and what was made (the device library's labels); a search box filters
 * the memories (user mandate: "local storage for retaining memories and
 * past chats"). Rename/delete inline.
 *
 * THE REDESIGN (user mandate: "friendly to human, professional"): one calm
 * column with a single primary action (New chat), the library as a quiet
 * row — never a competing slab — and no emoji in the chrome. Icons carry
 * meaning; words carry warmth; nothing shouts.
 *
 * THE NEW BRAIN (phone-first declutter pass): the model pickers ("the
 * brains") moved OUT of the phone header — three buttons up there wrestled
 * for thumb space with the menu and the title. They live here, in the
 * quiet footer, through the `brains` slot; the header keeps only what a
 * phone thumb needs: menu, identity, Saved, New.
 */

/**
 * cleanSnippet — old chat summaries may carry the lite brain's leaked
 * pseudo tool-call text ("<call:default_api:...>"). The display never
 * shows machine junk, whatever the stored snippet says.
 */
function cleanSnippet(s: string | null | undefined): string {
  if (!s || !s.includes("<call:")) return s || "";
  let out = s.replace(/<call:[\s\S]*?>|<\/call>/g, " ");
  // Unterminated fragment (truncated storage) — cut from <call: to the end.
  const i = out.indexOf("<call:");
  if (i >= 0) out = out.slice(0, i);
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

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
  brains,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  /** The drawer's close (mobile) — the rail never traps anyone. */
  onClose?: () => void;
  /** "My Saved Documents" — the re-open/re-share safety net. */
  onOpenSavedDocs?: () => void;
  savedDocsCount?: number;
  /** The model pickers ("the brains") — rendered in the quiet footer,
   *  one calm home for settings on every screen size. */
  brains?: ReactNode;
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
      {/* Header — a quiet title and, in the drawer, the close affordance. */}
      <div className="flex items-center gap-2 pl-4 pr-2.5 pt-3.5 pb-1">
        <p className="flex-1 min-w-0 text-[13px] font-semibold text-zinc-900">SonarDocs</p>
        {onClose && (
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Close this menu"
            aria-label="Close the chat history menu"
          >
            <X className="w-[18px] h-[18px]" strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Primary action + search — one hero, one tool, no competition. */}
      <div className="px-3 pt-1.5 pb-1 space-y-2">
        <button
          onClick={onNew}
          className="w-full h-10 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-semibold text-[13.5px] flex items-center justify-center gap-1.5 transition"
        >
          <Plus className="w-4 h-4" strokeWidth={2.25} />
          New chat
        </button>

        {onOpenSavedDocs && (
          <button
            onClick={onOpenSavedDocs}
            className="w-full h-11 px-2.5 rounded-xl hover:bg-zinc-100 text-left flex items-center gap-2.5 transition"
            title="Every document you ever made — open, re-share, re-download"
          >
            <span className="w-7 h-7 shrink-0 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <FolderOpen className="w-4 h-4" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[13.5px] font-semibold text-zinc-800">
              My Saved Documents
            </span>
            {savedDocsCount > 0 && (
              <span className="shrink-0 min-w-5 h-5 px-1.5 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-500 text-[10.5px] font-semibold flex items-center justify-center">
                {savedDocsCount}
              </span>
            )}
          </button>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            aria-label="Search your saved chats"
            className="w-full h-9 pl-8.5 pr-7 rounded-lg border border-transparent bg-zinc-100 hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-[13px] text-zinc-700 placeholder:text-zinc-400 focus:outline-none transition"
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
      </div>

      {/* Chats — calm rows, quiet metadata, actions appear on hover. */}
      <p className="px-4 pt-2.5 pb-1 text-[11px] font-medium text-zinc-400">Your chats</p>
      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-2 pb-2">
        {loading && sessions.length === 0 ? (
          <div className="py-8 flex items-center justify-center text-zinc-300">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center leading-relaxed">
            Your chats will appear here — one chat is one document.
          </p>
        ) : filtered.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center leading-relaxed">
            Nothing found — try a different word.
          </p>
        ) : (
          <ul className="space-y-px">
            {filtered.map((s) => {
              const active = s.id === activeId;
              const when = relativeWhen(s.updated_at || s.created_at);
              return (
                <li key={s.id}>
                  {renamingId === s.id ? (
                    <div className="flex items-center gap-1 px-1.5 py-1.5 rounded-lg bg-zinc-100">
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
                        className="flex-1 min-w-0 text-[13px] bg-white border border-zinc-300 rounded-md px-2 py-1 focus:outline-none focus:border-zinc-500"
                        aria-label="New chat title"
                      />
                      <button
                        onClick={commitRename}
                        className="w-7 h-7 flex items-center justify-center rounded-md text-emerald-600 hover:bg-zinc-200"
                        title="Save title"
                        aria-label="Save title"
                      >
                        <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                      </button>
                      <button
                        onClick={() => {
                          setRenamingId(null);
                          setDraft("");
                        }}
                        className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-200"
                        title="Cancel"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`group relative flex items-center gap-1 pl-2 pr-1 py-1.5 rounded-lg transition ${
                        active ? "bg-zinc-100" : "hover:bg-zinc-50"
                      }`}
                    >
                      <button
                        onClick={() => onSelect(s.id)}
                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left"
                        title={s.title}
                      >
                        <FileText
                          className={`w-4 h-4 shrink-0 mt-0.5 ${
                            active
                              ? "text-zinc-800"
                              : s.has_paper
                              ? "text-zinc-400"
                              : "text-zinc-300"
                          }`}
                          strokeWidth={active ? 2.25 : 2}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate text-[13.5px] leading-snug ${
                              active ? "font-semibold text-zinc-900" : "font-medium text-zinc-700"
                            }`}
                          >
                            {s.title}
                          </span>
                          {(when || s.artifact_label) && (
                            <span className="block truncate text-[11px] text-zinc-400 leading-snug mt-px">
                              {[when, s.artifact_label].filter(Boolean).join(" · ")}
                            </span>
                          )}
                          {s.last_snippet && (
                            <span className="block truncate text-[11px] text-zinc-400 leading-snug mt-px">
                              {cleanSnippet(s.last_snippet)}
                            </span>
                          )}
                        </span>
                      </button>
                      {confirmingId === s.id ? (
                        <span className="flex items-center shrink-0">
                          <button
                            onClick={() => {
                              onDelete(s.id);
                              setConfirmingId(null);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                            title="Really delete this chat?"
                            aria-label="Confirm delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmingId(null)}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-200"
                            title="Keep it"
                            aria-label="Cancel delete"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ) : (
                        <span className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 pl-4 bg-gradient-to-r from-transparent to-white group-hover:to-zinc-50 rounded-lg">
                          <button
                            onClick={() => beginRename(s)}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition"
                            title="Rename"
                            aria-label={`Rename ${s.title}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmingId(s.id)}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:text-red-600 hover:bg-zinc-200 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition"
                            title="Delete chat"
                            aria-label={`Delete ${s.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* The brains — the model pickers' one calm home (see the header
          comment). Renders nothing when the slot is empty. */}
      {brains && (
        <div className="px-3 pb-1 border-t border-zinc-100 pt-3">
          {brains}
        </div>
      )}

      <div className="px-4 py-3">
        <p className="text-[10.5px] text-zinc-400 leading-relaxed">
          One chat = one document. Everything happens by talking.
        </p>
      </div>
    </div>
  );
}
