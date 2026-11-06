"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import type { ComposeSessionSummary } from "@/lib/api";

/** "2h ago" style relative time for the sidebar list. */
function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const minutes = Math.floor((Date.now() - t) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(t).toLocaleDateString();
}

function SessionItem({
  session,
  active,
  onSelect,
  onRename,
  onDelete,
}: {
  session: ComposeSessionSummary;
  active: boolean;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(session.title);

  function commitRename() {
    const next = draft.trim();
    setRenaming(false);
    if (next && next !== session.title) onRename(session.id, next);
    else setDraft(session.title);
  }

  if (renaming) {
    return (
      <div className="px-1.5 py-1">
        <input
          // eslint-disable-next-line jsx-a11y/no-autofocus -- rename flow needs immediate focus
          autoFocus
          value={draft}
          dir="auto"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRename();
            if (e.key === "Escape") {
              setRenaming(false);
              setDraft(session.title);
            }
          }}
          aria-label="Rename chat"
          className="w-full px-2.5 py-1.5 rounded-lg border border-[#18181B]/20 bg-white text-sm text-[#18181B] outline-none focus:ring-2 focus:ring-[#18181B]/10"
        />
      </div>
    );
  }

  return (
    <div
      className={`group relative rounded-xl border transition duration-150 ${
        active
          ? "bg-white border-[#E4E4E7] font-medium"
          : "border-transparent hover:bg-white/70"
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(session.id)}
        className="w-full text-left px-3 py-2.5 pr-9 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
      >
        <span dir="auto" className="block text-sm text-[#18181B] truncate">
          {session.title}
        </span>
        <span className="block text-xs text-[#71717A] mt-0.5">
          {timeAgo(session.updated_at ?? session.created_at)}
        </span>
      </button>
      <button
        type="button"
        aria-label={`Options for ${session.title}`}
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((v) => !v);
        }}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hidden group-hover:flex group-focus-within:flex focus-visible:flex items-center justify-center text-[#71717A] hover:text-[#18181B] hover:bg-[#FAFAFA]"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div className="absolute right-1 top-9 z-20 w-36 rounded-xl border border-[#E4E4E7] bg-white shadow-sm py-1 animate-pop-in">
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 text-sm text-[#18181B] hover:bg-[#FAFAFA] flex items-center gap-2"
              onClick={() => {
                setMenuOpen(false);
                setRenaming(true);
              }}
            >
              <Pencil className="w-3.5 h-3.5 text-[#71717A]" /> Rename
            </button>
            <button
              type="button"
              className="w-full text-left px-3 py-1.5 text-sm text-[#18181B] hover:bg-[#FAFAFA] flex items-center gap-2"
              onClick={() => {
                setMenuOpen(false);
                if (window.confirm("Delete this chat?")) onDelete(session.id);
              }}
            >
              <Trash2 className="w-3.5 h-3.5 text-[#71717A]" /> Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function SidebarContent({
  sessions,
  activeId,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <>
      <div className="p-3">
        <button
          type="button"
          onClick={onNewChat}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#18181B] text-white text-sm font-semibold px-4 py-2.5 transition duration-200 hover:scale-[1.01] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/20"
        >
          <Plus className="w-4 h-4" /> New chat
        </button>
      </div>
      <nav
        className="flex-1 overflow-y-auto px-2 pb-2 space-y-0.5 sd-chat-scroll"
        aria-label="Past chats"
      >
        {sessions.length === 0 ? (
          <p className="px-3 py-6 text-sm text-[#71717A] text-center">
            No chats yet
          </p>
        ) : (
          sessions.map((s) => (
            <SessionItem
              key={s.id}
              session={s}
              active={s.id === activeId}
              onSelect={onSelect}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))
        )}
      </nav>
      <div className="p-3 border-t border-[#E4E4E7]">
        <Link
          href="/dashboard"
          className="text-xs text-[#71717A] hover:text-[#18181B] transition-colors rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10 px-1 py-0.5"
        >
          Advanced tools
        </Link>
      </div>
    </>
  );
}

/**
 * Chat history rail. Static 280px column on lg+, slide-in drawer with a
 * dimmed backdrop on smaller screens.
 */
export default function ChatSidebar({
  sessions,
  activeId,
  open,
  onClose,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  /** Mobile drawer state (ignored on lg+). */
  open: boolean;
  onClose: () => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden lg:flex flex-col w-[280px] shrink-0 bg-[#FAFAFA] border-r border-[#E4E4E7]">
        <SidebarContent
          sessions={sessions}
          activeId={activeId}
          onNewChat={onNewChat}
          onSelect={onSelect}
          onRename={onRename}
          onDelete={onDelete}
        />
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/20"
            onClick={onClose}
            aria-hidden="true"
          />
          <aside
            className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] bg-[#FAFAFA] border-r border-[#E4E4E7] flex flex-col animate-slide-in-left"
            role="region"
            aria-label="Past chats"
          >
            <SidebarContent
              sessions={sessions}
              activeId={activeId}
              onNewChat={onNewChat}
              onSelect={onSelect}
              onRename={onRename}
              onDelete={onDelete}
            />
          </aside>
        </div>
      )}
    </>
  );
}
