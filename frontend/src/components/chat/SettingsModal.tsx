"use client";

import { useEffect, useState } from "react";
import {
  BadgeCheck,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  ExternalLink,
  Loader2,
  LogOut,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  geminiKeyLooksValid,
  getGeminiKey,
  getProfile,
  saveGeminiKey,
  saveProfile,
  type TeacherProfile,
} from "@/lib/api";
import { acceptOfferDirect, getSyncState, startCloudSync, subscribeSync, type SyncState } from "@/lib/cloudSync";
import {
  cloudIdentityOn,
  currentIdentity,
  onIdentity,
  signOutIdentity,
  type CloudIdentity,
} from "@/lib/identity";

/**
 * SettingsModal — THE ONE CALM SETTINGS HOME, remade (#54: "remake the UI
 * and UX logics of settings").
 *
 * THE OLD SHAPE'S UX BUGS (why it was remade):
 *  - three unrelated concerns stacked into ONE long scroll — profile,
 *    login and the API key read as one wall of text; a teacher looking
 *    for ANY one of them scrolled past the other two;
 *  - profile had an explicit Save button at the end of its section —
 *    tap a field, scroll, forget the button, close: the typing was LOST
 *    with no word of warning (the quiet-loss class);
 *  - no identity glance — "who am I here?" needed reading paragraphs.
 *
 * THE REMAKE'S LAWS:
 *  - THE HERO GLANCE: the first thing the modal shows is WHO the teacher
 *    is on this device (guest or claimed) and whether the cloud mirror is
 *    alive — one row, no reading.
 *  - THREE TABS, ONE CONCERN EACH (44px targets): Profile / Account /
 *    AI Key. Each pane fits a phone screen without scrolling past its
 *    neighbours; the tab row doubles as the section switcher the old
 *    scroll never had.
 *  - NOTHING QUIETLY LOST: closing with unsaved profile typing AUTO-SAVES
 *    and says so — the edit either lands or the teacher is told why not.
 *  - EVERY LAW KEPT: dormant-safe account section, the honest failure
 *    ladder, BYOK headers, the masked key, Esc to close.
 */

interface Props {
  open: boolean;
  onClose: () => void;
}

const inputCls =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition";

type Tab = "profile" | "account" | "key";

const TABS: { id: Tab; label: string; icon: typeof UserRound }[] = [
  { id: "profile", label: "Profile", icon: UserRound },
  { id: "account", label: "Account", icon: ShieldCheck },
  { id: "key", label: "AI Key", icon: KeyRound },
];

const SYNC_LINE: Record<SyncState, string> = {
  dormant: "Sync shuru ho raha hai…",
  syncing: "Sync ho raha hai…",
  synced: "Cloud par mehfooz — sab phones par sync",
  offline: "Sync rukka hua — Saved panel se dobara koshish karein",
  error: "Sync rukka hua — Saved panel se dobara koshish karein",
};

export default function SettingsModal({ open, onClose }: Props) {
  const [tab, setTab] = useState<Tab>("profile");
  const [profile, setProfile] = useState<TeacherProfile>({ name: "", school: "" });
  const [dirty, setDirty] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [flashMsg, setFlashMsg] = useState("Saved on this device");
  const [flashBad, setFlashBad] = useState(false);
  const [identity, setIdentity] = useState<CloudIdentity | null>(currentIdentity());
  const [claimBusy, setClaimBusy] = useState(false);
  // #51: the Account line reads the SAME truth CloudLine shows — the old
  // static "Cloud par mehfooz — sab phones par sync" contradicted the Saved
  // panel's "Sync rukka hua" a few inches below it.
  const [sync, setSync] = useState<SyncState>(getSyncState());

  useEffect(() => {
    if (!open) return;
    setProfile(getProfile());
    setDirty(false);
    const k = getGeminiKey();
    setSavedKey(k);
    setKeyDraft("");
    setShowKey(false);
    setTab("profile");
    // THE ACCOUNT SECTION arms the identity (dormant-safe): a teacher who
    // never opens My Saved Documents still gets a login home here. The
    // current value syncs immediately (the identity may have armed at app
    // start, seconds before this modal opened).
    startCloudSync();
    setIdentity(currentIdentity());
    const un = onIdentity(setIdentity);
    const unSync = subscribeSync(() => setSync(getSyncState()));
    return () => {
      un();
      unSync();
    };
  }, [open]);

  // Esc closes — the calm exit every dialog owes the teacher.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const flashSaved = (msg = "Saved on this device") => {
    setFlashMsg(msg);
    setFlashBad(false);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  const flashSaveFail = () => {
    setFlashMsg("Save nahi hua — browser private mode mein hai ya storage bhara hai");
    setFlashBad(true);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 3200);
  };

  const persistProfile = (silent: boolean): boolean => {
    const ok = saveProfile({
      name: profile.name.trim().slice(0, 80),
      school: profile.school.trim().slice(0, 120),
    });
    if (ok) {
      setDirty(false);
      if (!silent) flashSaved();
    } else {
      flashSaveFail();
    }
    return ok;
  };

  /** THE NOTHING-QUIETLY-LOST EXIT (#54): typing left unsaved is saved on
   *  the way out and the teacher is told — closing can no longer eat a
   *  name they typed two minutes ago. */
  const close = () => {
    if (dirty) persistProfile(true);
    onClose();
  };

  const handleSaveProfile = () => persistProfile(false);

  const handleSaveKey = () => {
    const clean = keyDraft.trim();
    if (!clean) return;
    if (saveGeminiKey(clean)) {
      setSavedKey(clean);
      setKeyDraft("");
      flashSaved();
    } else {
      flashSaveFail();
    }
  };

  const handleRemoveKey = () => {
    if (saveGeminiKey("")) {
      setSavedKey("");
      flashSaved("Key remove ho gayi");
    } else {
      flashSaveFail();
    }
  };

  const handleGoogleLogin = async () => {
    setClaimBusy(true);
    try {
      await acceptOfferDirect();
    } finally {
      setClaimBusy(false);
    }
  };

  const masked = savedKey.length > 10 ? `${savedKey.slice(0, 6)}…${savedKey.slice(-4)}` : "••••";
  const showAccount = cloudIdentityOn();
  const claimed = !!identity && !identity.anonymous;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <button
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in cursor-default"
        onClick={close}
        aria-label="Close settings"
        tabIndex={-1}
      />
      <div
        className="relative w-full sm:max-w-md max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in"
        style={{ scrollbarWidth: "thin" }}
      >
        {/* header */}
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-zinc-100 px-5 pt-3.5 pb-0 rounded-t-3xl">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-[15px] font-bold text-zinc-900">Settings</h2>
            <button
              onClick={close}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
              aria-label="Close settings"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>

          {/* THE HERO GLANCE — who am I here, and is the cloud alive. */}
          <div className="flex items-center gap-3 pb-3">
            <span
              className={`w-10 h-10 rounded-full text-white text-[15px] font-bold flex items-center justify-center shrink-0 ${
                claimed ? "bg-emerald-600" : "bg-zinc-400"
              }`}
              aria-hidden="true"
            >
              {claimed
                ? (identity?.name || identity?.email || "A").trim().charAt(0).toUpperCase()
                : <UserRound className="w-5 h-5" />}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-zinc-900 leading-tight truncate flex items-center gap-1.5">
                {claimed
                  ? identity?.name || identity?.email || "Mera khata"
                  : "Mehmaan — is phone par"}
                {claimed && (
                  <BadgeCheck className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Google se login" />
                )}
              </p>
              <p className="text-[11px] text-zinc-500 leading-tight flex items-center gap-1">
                <Cloud className="w-3 h-3 text-zinc-400" />
                {showAccount ? SYNC_LINE[sync] : "Chats sirf is phone par mehfooz"}
              </p>
            </div>
          </div>

          {/* THE THREE DOORS — one concern each, 44px targets, the active
              pane obvious at a glance. */}
          <div className="flex items-stretch gap-1 -mb-px" role="tablist" aria-label="Settings sections">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`flex-1 min-h-[44px] rounded-t-xl px-2 text-[12px] font-bold flex items-center justify-center gap-1.5 border-b-2 transition ${
                  tab === id
                    ? "text-emerald-700 border-emerald-600 bg-emerald-50/60"
                    : "text-zinc-500 border-transparent hover:text-zinc-800 hover:bg-zinc-50"
                }`}
                aria-label={`${label} settings`}
              >
                <Icon className="w-[15px] h-[15px]" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* THE PANES — one concern, no scrolling past strangers. */}
        <div
          className="flex-1 min-h-0 overflow-y-auto px-5 py-4"
          style={{ scrollbarWidth: "thin" }}
        >
          {tab === "profile" && (
            <section aria-label="Profile" role="tabpanel">
              <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
                Aap ka naam school ke documents par likha jayega. Yeh sirf
                <b> is phone</b> par mehfooz hota hai.
              </p>
              <div className="space-y-2.5">
                <div>
                  <label htmlFor="sd-prof-name" className="block text-[11px] font-semibold text-zinc-500 mb-1">
                    Your name
                  </label>
                  <input
                    id="sd-prof-name"
                    className={inputCls}
                    placeholder="e.g. Ayesha Soomro"
                    value={profile.name}
                    onChange={(e) => {
                      setProfile((p) => ({ ...p, name: e.target.value }));
                      setDirty(true);
                    }}
                    maxLength={80}
                    autoComplete="name"
                  />
                </div>
                <div>
                  <label htmlFor="sd-prof-school" className="block text-[11px] font-semibold text-zinc-500 mb-1">
                    School / institution
                  </label>
                  <input
                    id="sd-prof-school"
                    className={inputCls}
                    placeholder="e.g. Government Girls High School, Hyderabad"
                    value={profile.school}
                    onChange={(e) => {
                      setProfile((p) => ({ ...p, school: e.target.value }));
                      setDirty(true);
                    }}
                    maxLength={120}
                    autoComplete="organization"
                  />
                </div>
                <button
                  onClick={handleSaveProfile}
                  className={`h-11 px-4 rounded-xl text-white text-xs font-bold transition flex items-center gap-2 ${
                    dirty ? "bg-zinc-900 hover:bg-zinc-700" : "bg-zinc-400 cursor-default"
                  }`}
                  aria-label="Profile save karein"
                >
                  {dirty ? "Save profile" : "Saved"}
                </button>
                <p className="text-[11px] text-zinc-400 leading-snug">
                  Band karne par bhi khula hua naam khud save ho jata hai — kuch chupchap nahi jata.
                </p>
              </div>
            </section>
          )}

          {tab === "account" && showAccount && (
            <section aria-label="Account" role="tabpanel">
              {identity && !claimed ? (
                <>
                  <p className="text-[12.5px] leading-relaxed text-zinc-500 mb-3">
                    Abhi aap <b>mehmaan</b> hain — chats sirf <b>is phone</b> par hain. Google se 1 tap
                    login: yahi chats har naye phone par wapis milenge.
                  </p>
                  <button
                    onClick={() => void handleGoogleLogin()}
                    disabled={claimBusy}
                    className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-[13px] font-bold transition flex items-center gap-2"
                    aria-label="Google se 1 tap login karein"
                  >
                    {claimBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
                        <path
                          fill="currentColor"
                          d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.12 3.18-7.27 7.19-7.27 2.11 0 3.87.86 4.96 2.05l2.04-1.96C17.46 2.99 14.93 2 12.19 2 7 2 2.36 6.16 2.36 12s4.42 10 9.83 10c5.67 0 9.75-4.06 9.75-9.91 0-.31-.02-.65-.06-.99z"
                        />
                      </svg>
                    )}
                    Google se login
                  </button>
                  <p className="text-[11px] text-zinc-400 leading-snug mt-3">
                    Login se aap ka purana data kuch nahi khota — wahi chats wahi jagah rehte hain.
                  </p>
                </>
              ) : identity ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-9 h-9 rounded-full bg-emerald-600 text-white text-[13px] font-bold flex items-center justify-center shrink-0"
                        aria-hidden="true"
                      >
                        {(identity.name || identity.email || "A").trim().charAt(0).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-bold text-emerald-900 leading-tight truncate">
                          {identity.name || identity.email || "Mera khata"}
                        </p>
                        <p className="text-[11px] text-emerald-700/80 leading-tight flex items-center gap-1">
                          <Cloud className="w-3 h-3" />
                          {SYNC_LINE[sync]}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        // #51: a FAILED logout no longer gets the success
                        // flash (signOutIdentity now tells the truth).
                        void signOutIdentity().then((ok) =>
                          ok
                            ? flashSaved("Logout ho gaya — aap ka data is phone par mehfooz hai")
                            : flashSaveFail()
                        );
                      }}
                      className="w-11 h-11 rounded-lg flex items-center justify-center text-emerald-800 hover:bg-emerald-100 transition shrink-0"
                      title="Logout — session khatam karein"
                      aria-label="Logout"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          )}

          {tab === "key" && (
            <section aria-label="Bring your Own Key" role="tabpanel">
              <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
                Apni Google Gemini key lagayein aur har AI turn — chat, papers, OCR digitizer —
                <span className="font-semibold text-zinc-700"> aap ke quota</span> par chale. Key sirf
                is device par rehti hai.
              </p>

              {savedKey ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 mb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[12px] font-bold text-emerald-800 leading-tight">
                          Your own key is active
                        </p>
                        <p className="text-[11px] text-emerald-700/80 font-mono truncate">{masked}</p>
                      </div>
                    </div>
                    <button
                      onClick={handleRemoveKey}
                      className="w-11 h-11 rounded-lg flex items-center justify-center text-emerald-700 hover:bg-emerald-100 transition shrink-0"
                      title="Remove your key — back to the SonarDocs key"
                      aria-label="Remove your Gemini key"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3 mb-3 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-zinc-400 shrink-0" />
                  <p className="text-[11.5px] text-zinc-500 leading-snug">
                    Filhaal AI SonarDocs ke shared key par chal raha hai — apni kabhi bhi laga sakte hain.
                  </p>
                </div>
              )}

              <div className="relative">
                <input
                  id="sd-byok-key"
                  type={showKey ? "text" : "password"}
                  className={inputCls + " pr-10 font-mono text-[12px]"}
                  placeholder="AIza… (paste your Gemini API key)"
                  value={keyDraft}
                  onChange={(e) => setKeyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && keyDraft.trim()) handleSaveKey();
                  }}
                  maxLength={256}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
                  aria-label={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {keyDraft.trim() && !geminiKeyLooksValid(keyDraft) && (
                <p className="text-[11px] text-amber-700 mt-1.5">
                  Hmm — a Gemini key usually starts with <span className="font-mono">AIza</span>. Saving
                  anyway is allowed; Google will honestly refuse an invalid one.
                </p>
              )}

              <div className="flex items-center gap-2 mt-3 flex-wrap">
                <button
                  onClick={handleSaveKey}
                  disabled={!keyDraft.trim()}
                  className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition"
                >
                  Save key
                </button>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-11 px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-bold flex items-center gap-1.5 transition"
                >
                  Get a free key
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                </a>
              </div>
            </section>
          )}

          {/* dormant-safe: without a Firebase config the Account tab hides */}
          {tab === "account" && !showAccount && (
            <section aria-label="Account" role="tabpanel">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-zinc-400 shrink-0" />
                <p className="text-[11.5px] text-zinc-500 leading-snug">
                  Cloud login is build mein chalu nahi — chats is phone par mehfooz hain.
                </p>
              </div>
            </section>
          )}
        </div>

        {/* saved flash */}
        {savedFlash && (
          <div className="sticky bottom-0 px-5 pb-3 pointer-events-none">
            <div
              className={`mx-auto w-fit rounded-full text-[11px] font-semibold px-3 py-1.5 shadow-lg ${
                flashBad ? "bg-red-600/90 text-white" : "bg-zinc-900/90 text-white"
              }`}
              role="status"
            >
              {flashMsg}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
