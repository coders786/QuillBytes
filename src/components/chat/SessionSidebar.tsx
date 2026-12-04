"use client";

import { useEffect, useMemo, useState } from "react";
import { BookOpenCheck, Check, Copy, FileText, LayoutTemplate, LifeBuoy, Loader2, PanelLeftClose, Plus, Search, Trash2, UserRound, X } from "@/components/icons";
import type { ComposeSessionSummary } from "@/lib/api";
import { getProfile } from "@/lib/api";

/**
 * SessionSidebar — THE QUIET RAIL (#85, user mandate — the prod screenshots
 * caught the elder-friendly labeled buttons eating the row: titles clipped
 * to ONE letter while [Kholein][Copy][trash] filled the card):
 * "Make the card itself clickable to open the document instead of needing a
 * giant Kholein button on every row. Shrink & de-emphasize secondary
 * actions... compact icon-only buttons. Enforce text truncation."
 *
 * THE LAW OF THE ROWS (rewritten): the WHOLE ROW opens the chat (one tap,
 * the honest primary action), the title carries the visual weight with
 * hard truncate (flex-1 min-w-0), the date stays small and muted, and the
 * secondary actions are COMPACT ICON-ONLY buttons (Copy, delete) that are
 * always visible — never hover-hidden, never a kebab. Delete keeps its
 * two-tap confirm (labeled Haan/Nahi — the one place words still earn
 * their width). 44px+ tap targets everywhere.
 *
 * THE ACCOUNT CHIP (#55) stays: the settings door is the last row of the
 * rail — copied from ChatGPT, never scrolled away.
 */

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
}: {
  sessions: ComposeSessionSummary[];
  activeId: string | null;
  loading: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  /** THE ONE-TAP COPY (#71): "make another test like last time" — the old
   *  chat's paper, intake and template ride into a NEW chat via restore. */
  onDuplicate?: (id: string) => void;
  duplicatingId?: string | null;
  /** The drawer's close (mobile) — the rail never traps anyone. */
  onClose?: () => void;
  /** The desktop rail's collapse — every surface can close. */
  onCollapse?: () => void;
  /** "Saved Docs" — the library of every document this device made
   *  (the panel is SavedDocsPanel; the old "Saved Format" label lied about
   *  what opens — the picker fix keeps formats in the design shelves). */
  onOpenSavedDocs?: () => void;
  /** "Saved Templates" — the saved format copies (the format copier). The
   *  chip LEFT the composer stack (it used to float over document cards);
   *  its one clean home is this quick-actions row. */
  onOpenTemplates?: () => void;
  /** "Madad Chahiye?" — the plain-language guide (one-tap, always visible). */
  onOpenHelp?: () => void;
  /** #55: the account chip opens the settings panel (the ChatGPT door). */
  onOpenSettings?: () => void;
  savedDocsCount?: number;
}) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // THE ACCOUNT CHIP'S LIVE TRUTH (#56) — the LOCAL profile, no account:
  // the chip shows who the phone belongs to (or the honest Mehmaan) and
  // re-reads live when Settings saves a name (the sd-profile-change event).
  // Starts with SSR-safe empty profile, populates on mount to prevent hydration mismatch.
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

  // Leave confirm mode whenever the list changes underneath us.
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

  return (
    <div className="flex flex-col h-full min-h-0 bg-white">
      {/* Header — no wordmark (the app header already carries the name);
          just the close affordance this surface owes the user. */}
      <div className="flex items-center pl-2 pr-2.5 pt-2.5 pb-0.5">
        <span className="flex-1" />
        {onCollapse && (
          <button
            onClick={onCollapse}
            className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Sidebar chhupayein"
            aria-label="Sidebar chhupayein"
          >
            <PanelLeftClose className="w-5 h-5" strokeWidth={2} />
          </button>
        )}
        {onClose && (
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Menu band karein"
            aria-label="Chat history ka menu band karein"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        )}
      </div>

      {/* ================= SECTION 1 — NEW PAPER ==========================
          THE big primary button (56px, bold 16px words, no tiny + icon
          doing the talking). The one action elders reach for most. */}
      <div className="px-3 pt-1 pb-2">
        <button
          onClick={onNew}
          className="w-full min-h-[56px] px-3 rounded-2xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-bold text-[16px] flex items-center justify-center gap-2 transition shadow-sm"
        >
          <Plus className="w-5 h-5" strokeWidth={2.5} />
          Naya Question Paper
        </button>
      </div>

      {/* ================= SECTION 2 — RECENT PAPERS ======================
          Title + Date. Big search (part of this section), 56px rows,
          16px titles, ALWAYS-visible labeled controls: Kholein / Copy /
          Hataein (two-tap). No hover-only anything. */}
      <div className="flex-1 min-h-0 flex flex-col border-t border-zinc-200">
        <p className="px-4 pt-3 pb-1.5 text-[13px] font-bold text-zinc-500 tracking-wide">
          Haal ke Papers
        </p>
        <div className="px-3 pb-1.5">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Purana paper dhundein"
              aria-label="Purane papers dhundein"
              className="w-full min-h-[48px] pl-9 pr-9 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 focus:bg-white focus:border-zinc-400 text-[16px] text-zinc-800 placeholder:text-zinc-400 focus:outline-none transition"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
                title="Search saaf karein"
                aria-label="Search saaf karein"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-3 pb-3">
          {loading && sessions.length === 0 ? (
            <div className="py-10 flex items-center justify-center text-zinc-300">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="px-3 py-10 text-[15px] text-zinc-400 text-center leading-relaxed">
              Abhi koi paper nahi.
              <br />
              Upar wala bada button dabaein.
            </p>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-10 text-[15px] text-zinc-400 text-center">
              Kuch nahi mila.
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
                    {/* THE ROW (#85): the whole card opens the chat. Title
                        carries the weight with hard truncate; the actions
                        are compact icon-only buttons — always visible, never
                        a kebab, never hover-hidden. Delete keeps the two-tap
                        labeled confirm. */}
                    {confirmingId === s.id ? (
                      <div className="flex items-center gap-2 pl-3 pr-2 py-2 min-h-[52px]">
                        <span className="text-[12.5px] font-semibold text-red-600 whitespace-nowrap">
                          Delete pakka?
                        </span>
                        <span className="flex-1" />
                        <button
                          onClick={() => {
                            onDelete(s.id);
                            setConfirmingId(null);
                          }}
                          className="h-9 px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[13px] font-bold flex items-center gap-1 transition"
                          title="Delete pakka karein"
                          aria-label="Delete pakka karein"
                        >
                          <Check className="w-4 h-4" strokeWidth={2.5} />
                          Haan
                        </button>
                        <button
                          onClick={() => setConfirmingId(null)}
                          className="h-9 px-2.5 rounded-lg border border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-100 text-[13px] font-bold transition"
                          title="Rehne dein"
                          aria-label="Delete cancel karein"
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
                        className="flex items-center gap-2 pl-3 pr-2 py-2 min-h-[52px] cursor-pointer"
                        title={s.title}
                        aria-label={`${s.title} kholein`}
                      >
                        <FileText
                          className={`w-[18px] h-[18px] shrink-0 ${
                            active
                              ? "text-zinc-900"
                              : s.has_paper
                              ? "text-zinc-500"
                              : "text-zinc-300"
                          }`}
                          strokeWidth={active ? 2.25 : 2}
                        />
                        <span className="flex-1 min-w-0">
                          <span
                            className={`block truncate text-[14.5px] leading-snug ${
                              active ? "font-bold text-zinc-900" : "font-semibold text-zinc-800"
                            }`}
                          >
                            {s.title}
                          </span>
                          {when && (
                            <span
                              suppressHydrationWarning
                              className="block truncate text-[11.5px] text-zinc-400 leading-snug mt-0.5"
                            >
                              {when}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-0.5 shrink-0">
                          {onDuplicate && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onDuplicate(s.id);
                              }}
                              disabled={busy}
                              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 active:scale-[0.96] transition disabled:opacity-60"
                              title="Isi jaisa naya banayein — copy"
                              aria-label={`${s.title} ki copy banayein`}
                            >
                              {busy ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Copy className="w-4 h-4" strokeWidth={2} />
                              )}
                            </button>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmingId(s.id);
                            }}
                            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-red-600 hover:bg-red-50 transition"
                            title="Chat hataein"
                            aria-label={`${s.title} hataein`}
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

      {/* ================= SECTION 3 — SAVED FORMAT & HELP ================
          One-tap doors, big words, never hidden: the saved exam format
          (#70), the device documents safety net, and the plain-language
          guide. */}
      <div className="px-3 py-2.5 border-t border-zinc-200 space-y-1.5">
        {onOpenTemplates && (
          <button
            onClick={onOpenTemplates}
            className="w-full min-h-[52px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-3 transition"
            title="Save kiye hue formats — har baar sirf ek tap"
            aria-label="Saved Templates kholein"
            aria-haspopup="dialog"
          >
            <span className="w-9 h-9 shrink-0 rounded-lg bg-violet-50 text-violet-700 flex items-center justify-center">
              <LayoutTemplate className="w-5 h-5" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[16px] font-semibold text-zinc-800">
              Saved Templates
            </span>
          </button>
        )}
        {onOpenSavedDocs && (
          <button
            onClick={onOpenSavedDocs}
            className="w-full min-h-[52px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-3 transition"
            title="Aap ke banaye hue tamam documents — har chat ka A4 yahan mehfooz"
            aria-label="Saved Documents kholein"
          >
            <span className="w-9 h-9 shrink-0 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <BookOpenCheck className="w-5 h-5" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[16px] font-semibold text-zinc-800">
              Saved Docs
              {savedDocsCount > 0 && (
                <span className="ml-1.5 text-[13px] font-bold text-zinc-400">
                  ({savedDocsCount})
                </span>
              )}
            </span>
          </button>
        )}
        {onOpenHelp && (
          <button
            onClick={onOpenHelp}
            className="w-full min-h-[52px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-left flex items-center gap-3 transition"
            title="Seedhi rehnumai — kaise banate hain"
            aria-label="Madad kholein"
          >
            <span className="w-9 h-9 shrink-0 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
              <LifeBuoy className="w-5 h-5" strokeWidth={2} />
            </span>
            <span className="flex-1 min-w-0 text-[16px] font-semibold text-zinc-800">
              Madad Chahiye?
            </span>
          </button>
        )}
      </div>

      {/* THE ACCOUNT CHIP (#55, the copied ChatGPT door — #56 truth): the
          LAST row of the sidebar. The chip reads the LOCAL profile — a
          named teacher gets their initial, everyone else gets the honest
          "Mehmaan — is phone par". */}
      {onOpenSettings && (
        <div className="px-3 pb-3">
          <button
            onClick={onOpenSettings}
            className="w-full min-h-[56px] px-2.5 py-2 rounded-xl hover:bg-zinc-100 text-left flex items-center gap-2.5 transition"
            title="Settings — profile, backup, voice aur engines"
            aria-label="Settings kholein — profile, backup, voice aur engines"
          >
            <span
              className="w-10 h-10 shrink-0 rounded-full text-white text-[14px] font-bold flex items-center justify-center bg-zinc-400"
              aria-hidden="true"
            >
              {chipProfile.name.trim()
                ? chipProfile.name.trim().charAt(0).toUpperCase()
                : <UserRound className="w-5 h-5" />}
            </span>
            <span className="flex-1 min-w-0">
              <span
                suppressHydrationWarning
                className="block text-[14px] font-bold text-zinc-900 leading-tight truncate"
              >
                {chipProfile.name.trim() || "Mehmaan — is phone par"}
              </span>
              <span
                suppressHydrationWarning
                className="block text-[11.5px] text-zinc-400 leading-tight truncate mt-0.5"
              >
                {chipProfile.school.trim() || "Settings, backup aur AI engines"}
              </span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
