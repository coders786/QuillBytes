"use client";

import { useEffect, useMemo, useState } from "react";
import {
  BookOpenCheck,
  Check,
  Copy,
  FileText,
  LayoutTemplate,
  LifeBuoy,
  Loader2,
  PanelLeftClose,
  Plus,
  Search,
  Trash2,
  UserRound,
  X,
} from "@/components/icons";
import type { ComposeSessionSummary } from "@/lib/api";
import { getProfile } from "@/lib/api";
import type { GoogleAccountUser } from "@/hooks/useGoogleAccount";

function relativeWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "abhi";
  if (mins < 60) return `${mins}m pehle`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h pehle`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "kal";
  if (days < 7) return `${days} din pehle`;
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
  onDelete,
  onDuplicate,
  duplicatingId,
  onClose,
  onCollapse,
  onOpenSavedDocs,
  onOpenTemplates,
  onOpenHelp,
  onOpenSettings,
  savedDocsCount = 0,
  authUser,
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onDuplicate?: (id: string) => void;
  duplicatingId?: string | null;
  onClose?: () => void;
  onCollapse?: () => void;
  onOpenSavedDocs?: () => void;
  onOpenTemplates?: () => void;
  onOpenHelp?: () => void;
  onOpenSettings?: () => void;
  savedDocsCount?: number;
  authUser?: GoogleAccountUser | null;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [chipProfile, setChipProfile] = useState<{ name: string; school: string }>({
    name: "",
    school: "",
  });

  useEffect(() => {
    setChipProfile(getProfile());
    const onProfile = () => setChipProfile(getProfile());
    window.addEventListener("sd-profile-change", onProfile);
    return () => window.removeEventListener("sd-profile-change", onProfile);
  }, []);

  useEffect(() => {
    if (confirmingId && !sessions.some((s) => s.id === confirmingId)) setConfirmingId(null);
  }, [sessions, confirmingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) =>
      [s.title, s.last_snippet, s.artifact_label]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [sessions, query]);

  const displayName =
    (authUser?.displayName || "").trim() || chipProfile.name.trim() || "Guest User";
  const displaySub =
    (authUser?.email || "").trim() || chipProfile.school.trim() || "Account aur Settings";

  return (
    <div className="flex flex-col h-full min-h-0 bg-white">
      <div className="flex items-center pl-2 pr-2.5 pt-2.5 pb-0.5">
        <span className="flex-1" />
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            title="Sidebar chhupayein"
            aria-label="Sidebar chhupayein"
          >
            <PanelLeftClose className="w-5 h-5" strokeWidth={2} />
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            title="Menu band karein"
            aria-label="Sidebar band karein"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        )}
      </div>

      <div className="px-3 pt-1 pb-2">
        <button
          type="button"
          onClick={onNew}
          className="w-full min-h-[48px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-bold text-[15px] flex items-center justify-center gap-2 transition shadow-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" strokeWidth={2.5} />
          New Paper Banayen
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col border-t border-zinc-200">
        <p className="px-4 pt-3 pb-1.5 text-[12px] font-bold uppercase tracking-wider text-zinc-600">
          Purani Chats
        </p>
        <div className="px-3 pb-1.5">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Purane papers search karein…"
              aria-label="Purane papers search karein"
              className="w-full min-h-[44px] pl-9 pr-10 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 focus:bg-white focus:border-zinc-400 text-[14px] text-zinc-800 placeholder:text-zinc-500 focus:outline-none transition"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                aria-label="Search clear karein"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-3 pb-3">
          {loading && sessions.length === 0 ? (
            <div className="py-10 flex items-center justify-center text-zinc-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="px-3 py-10 text-[13.5px] text-zinc-600 text-center leading-relaxed">
              Abhi koi paper nahi bana.
            </p>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-10 text-[13.5px] text-zinc-600 text-center">
              Koi milta paper nahi mila.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {filtered.map((s) => {
                const active = s.id === activeId;
                const when = relativeWhen(s.updated_at || s.created_at);
                const busy = duplicatingId === s.id;
                return (
                  <li
                    key={s.id}
                    className={`rounded-xl border transition overflow-hidden ${
                      active
                        ? "border-zinc-900/15 bg-zinc-100"
                        : "border-zinc-200 bg-white hover:border-zinc-300 hover:bg-zinc-50"
                    }`}
                  >
                    {confirmingId === s.id ? (
                      <div className="flex items-center gap-2 pl-3 pr-2 py-2 min-h-[50px]">
                        <span className="text-[13px] font-semibold text-red-700 whitespace-nowrap">
                          Hata dein?
                        </span>
                        <span className="flex-1" />
                        <button
                          type="button"
                          onClick={() => {
                            onDelete(s.id);
                            setConfirmingId(null);
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[12.5px] font-bold flex items-center gap-1 transition cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                          Haan
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingId(null)}
                          className="min-h-[38px] px-3 rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 text-[12.5px] font-bold transition cursor-pointer"
                        >
                          Nahi
                        </button>
                      </div>
                    ) : (
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelect(s.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelect(s.id);
                          }
                        }}
                        className="flex items-center gap-2 pl-3 pr-2 py-2 min-h-[50px] cursor-pointer"
                        title={s.title}
                        aria-label={`${s.title} kholein`}
                      >
                        <FileText
                          className={`w-[17px] h-[17px] shrink-0 ${
                            active
                              ? "text-zinc-900"
                              : s.has_paper
                              ? "text-zinc-600"
                              : "text-zinc-400"
                          }`}
                          strokeWidth={active ? 2.25 : 2}
                        />
                        <span className="flex-1 min-w-0">
                          <span
                            className={`block truncate text-[14px] leading-snug ${
                              active ? "font-bold text-zinc-900" : "font-semibold text-zinc-800"
                            }`}
                          >
                            {s.title}
                          </span>
                          {when && (
                            <span
                              suppressHydrationWarning
                              className="block truncate text-[12px] text-zinc-600 leading-snug mt-0.5"
                            >
                              {when}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-0.5 shrink-0">
                          {onDuplicate && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDuplicate(s.id);
                              }}
                              disabled={busy}
                              className="w-10 h-10 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 active:scale-[0.96] transition disabled:opacity-60 cursor-pointer"
                              title="Copy banayen"
                              aria-label={`${s.title} ki copy banayen`}
                            >
                              {busy ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Copy className="w-4 h-4" strokeWidth={2} />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmingId(s.id);
                            }}
                            className="w-10 h-10 rounded-lg flex items-center justify-center text-zinc-600 hover:text-red-700 hover:bg-red-50 transition cursor-pointer"
                            title="Hatayein"
                            aria-label={`${s.title} hatayein`}
                          >
                            <Trash2 className="w-4 h-4" strokeWidth={2} />
                          </button>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="px-3 py-2 border-t border-zinc-200 space-y-1.5">
        {onOpenTemplates && (
          <button
            type="button"
            onClick={onOpenTemplates}
            className="w-full min-h-[46px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-2.5 transition cursor-pointer"
            aria-haspopup="dialog"
          >
            <span className="w-8 h-8 shrink-0 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center">
              <LayoutTemplate className="w-4 h-4" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[14px] font-semibold text-zinc-800">
              Saved Templates
            </span>
          </button>
        )}
        {onOpenSavedDocs && (
          <button
            type="button"
            onClick={onOpenSavedDocs}
            className="w-full min-h-[46px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-2.5 transition cursor-pointer"
          >
            <span className="w-8 h-8 shrink-0 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <BookOpenCheck className="w-4 h-4" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[14px] font-semibold text-zinc-800">
              Saved Papers
              {savedDocsCount > 0 && (
                <span className="ml-1.5 text-[12.5px] font-bold text-zinc-600">
                  ({savedDocsCount})
                </span>
              )}
            </span>
          </button>
        )}
        {onOpenHelp && (
          <button
            type="button"
            onClick={onOpenHelp}
            className="w-full min-h-[46px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-2.5 transition cursor-pointer"
          >
            <span className="w-8 h-8 shrink-0 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <LifeBuoy className="w-4 h-4" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[14px] font-semibold text-zinc-800">
              Help &amp; Guide
            </span>
          </button>
        )}
      </div>

      {onOpenSettings && (
        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={onOpenSettings}
            className="w-full min-h-[52px] px-2.5 py-2 rounded-xl hover:bg-zinc-100 text-left flex items-center gap-2.5 transition cursor-pointer"
            aria-label="Account aur Settings"
          >
            {authUser?.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 shrink-0 rounded-full object-cover border border-zinc-200"
              />
            ) : (
              <span
                className="w-9 h-9 shrink-0 rounded-full text-white text-[13px] font-bold flex items-center justify-center bg-zinc-800"
                aria-hidden="true"
              >
                {displayName !== "Guest User"
                  ? displayName.charAt(0).toUpperCase()
                  : <UserRound className="w-4 h-4" />}
              </span>
            )}
            <span className="flex-1 min-w-0">
              <span
                suppressHydrationWarning
                className="block text-[14px] font-bold text-zinc-900 leading-tight truncate"
              >
                {displayName}
              </span>
              <span
                suppressHydrationWarning
                className="block text-[12px] text-zinc-600 leading-tight truncate mt-0.5"
              >
                {displaySub}
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
