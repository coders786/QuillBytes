"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  BadgeCheck,
  Check,
  Cloud,
  FileText,
  FolderOpen,
  Loader2,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import type { ComposeSessionSummary } from "@/lib/api";
import { currentIdentity, onIdentity, type CloudIdentity } from "@/lib/identity";
import { getSyncState, subscribeSync, type SyncState } from "@/lib/cloudSync";

/**
 * SessionSidebar — the chat history AND the library shelf. Desktop:
 * permanent left rail. Mobile: rendered inside a drawer by the parent.
 * One chat = one paper. Every row shows its unique title and when it
 * moved; a search box filters the memories (user mandate: "local storage
 * for retaining memories and past chats"). Rename/delete inline.
 *
 * THE QUIET RAIL (user mandate: "the left side is cluttered to much… no
 * close this side button"): the wordmark row is gone — the app header
 * already says SonarDocs; rows show title + when (the snippet wall is
 * gone — a history list is not a reading pane); the explainer footer is
 * gone. Every surface can CLOSE: the desktop rail gets a real collapse
 * button, the drawer keeps its X.
 *
 * THE ACCOUNT CHIP (#55 — copied from ChatGPT, "move the settings like
 * chatgpt to the side chats folder bottom"): the settings door is the
 * USER'S CHIP at the BOTTOM of the sidebar — their research notes ChatGPT
 * literally answers "tap your name at the bottom of the left sidebar to
 * access Settings". Avatar + who you are + the cloud truth, tap = the
 * settings panel. The last row of the rail, never scrolled away.
 */

function relativeWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "abhi abhi";
  if (mins < 60) return `${mins}m pehle`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h pehle`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d pehle`;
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
  onCollapse,
  onOpenSavedDocs,
  onOpenSettings,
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
  /** The desktop rail's collapse — every surface can close. */
  onCollapse?: () => void;
  /** "My Saved Documents" — the re-open/re-share safety net. */
  onOpenSavedDocs?: () => void;
  savedDocsCount?: number;
  /** #55: the account chip opens the settings panel (the ChatGPT door). */
  onOpenSettings?: () => void;
  /** The model pickers ("the brains") — rendered in the quiet footer,
   *  one calm home for settings on every screen size. */
  brains?: ReactNode;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // THE ACCOUNT CHIP'S LIVE TRUTH — who is here and whether the cloud
  // mirror is breathing. The chip re-renders on identity arms and sync
  // flips; no modal needed for that.
  const [chipIdentity, setChipIdentity] = useState<CloudIdentity | null>(currentIdentity());
  const [chipSync, setChipSync] = useState<SyncState>(getSyncState());
  useEffect(() => {
    const unId = onIdentity(setChipIdentity);
    const unSync = subscribeSync(() => setChipSync(getSyncState()));
    return () => {
      unId();
      unSync();
    };
  }, []);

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
      {/* Header — no wordmark (the app header already carries the name);
          just the close affordance this surface owes the user. */}
      <div className="flex items-center pl-2 pr-2.5 pt-2.5 pb-0.5">
        <span className="flex-1" />
        {onCollapse && (
          <button
            onClick={onCollapse}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Sidebar chhupayein"
            aria-label="Sidebar chhupayein"
          >
            <PanelLeftClose className="w-[18px] h-[18px]" strokeWidth={2} />
          </button>
        )}
        {onClose && (
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Menu band karein"
            aria-label="Chat history ka menu band karein"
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
            title="Aap ke tamam documents — kholein, dobara bhejein, dobara save karein"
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
            placeholder="Chats dhundein"
            aria-label="Purani chats dhundein"
            className="w-full h-9 pl-8.5 pr-7 rounded-lg border border-transparent bg-zinc-100 hover:bg-zinc-100 focus:bg-white focus:border-zinc-300 text-[13px] text-zinc-700 placeholder:text-zinc-400 focus:outline-none transition"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
              title="Search saaf karein"
              aria-label="Search saaf karein"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Chats — calm rows: title + when. The snippet wall is gone. */}
      <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-2 pb-2">
        {loading && sessions.length === 0 ? (
          <div className="py-8 flex items-center justify-center text-zinc-300">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center">
            Abhi koi chat nahi.
          </p>
        ) : filtered.length === 0 ? (
          <p className="px-3 py-8 text-xs text-zinc-400 text-center">
            Kuch nahi mila.
          </p>
        ) : (
          <>
            <p className="px-2 pt-2 pb-1 text-[11px] font-medium text-zinc-400">
              Aap ki chats
            </p>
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
                        aria-label="Naya chat title"
                      />
                      <button
                        onClick={commitRename}
                        className="w-7 h-7 flex items-center justify-center rounded-md text-emerald-600 hover:bg-zinc-200"
                        title="Title save karein"
                        aria-label="Title save karein"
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
                            title="Chat delete karni hai?"
                            aria-label="Delete pakka karein"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setConfirmingId(null)}
                            className="w-7 h-7 flex items-center justify-center rounded-md text-zinc-400 hover:bg-zinc-200"
                            title="Rehne dein"
                            aria-label="Delete cancel karein"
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
          </>
        )}
      </div>

      {/* The brains — the model pickers' one calm home (see the header
          comment). Renders nothing when the slot is empty. */}
      {brains && (
        <div className="px-3 pb-2.5 border-t border-zinc-100 pt-2.5">
          {brains}
        </div>
      )}

      {/* THE ACCOUNT CHIP (#55, the copied ChatGPT door): the LAST row of
          the sidebar — avatar, who you are, the cloud truth. Tap = the
          settings panel. A claimed teacher gets their initial + name; a
          guest gets the honest "Mehmaan". */}
      {onOpenSettings && (
        <div className="px-3 pb-3">
          <button
            onClick={onOpenSettings}
            className="w-full min-h-[52px] px-2.5 py-2 rounded-xl hover:bg-zinc-100 text-left flex items-center gap-2.5 transition"
            title="Settings — profile, login aur apni AI key"
            aria-label="Settings kholein — profile aur aap ki apni Gemini key"
          >
            <span
              className={`w-9 h-9 shrink-0 rounded-full text-white text-[13px] font-bold flex items-center justify-center ${
                chipIdentity && !chipIdentity.anonymous ? "bg-emerald-600" : "bg-zinc-400"
              }`}
              aria-hidden="true"
            >
              {chipIdentity && !chipIdentity.anonymous
                ? (chipIdentity.name || chipIdentity.email || "A").trim().charAt(0).toUpperCase()
                : <UserRound className="w-[18px] h-[18px]" />}
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-bold text-zinc-900 leading-tight truncate flex items-center gap-1">
                {chipIdentity && !chipIdentity.anonymous
                  ? chipIdentity.name || chipIdentity.email || "Mera khata"
                  : "Mehmaan — is phone par"}
                {chipIdentity && !chipIdentity.anonymous && (
                  <BadgeCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-label="Google se login" />
                )}
              </span>
              <span className="block text-[10.5px] text-zinc-400 leading-tight truncate mt-0.5 flex items-center gap-1">
                <Cloud className="w-3 h-3 shrink-0" />
                {chipIdentity && !chipIdentity.anonymous
                  ? chipSync === "synced"
                    ? "Cloud par mehfooz"
                    : chipSync === "syncing"
                    ? "Sync ho raha hai…"
                    : chipSync === "dormant"
                    ? "Sync shuru ho raha hai…"
                    : "Sync rukka hua"
                  : "Settings, login aur AI key"}
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
