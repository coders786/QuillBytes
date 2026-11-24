"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Brain, ChevronRight, Download, ExternalLink, Eye, EyeOff, FileJson, KeyRound, Loader2, ShieldCheck, Trash2, Upload, UserRound, X } from "@/components/icons";
import {
  CHAT_MODELS,
  PAPER_MODELS,
  geminiKeyLooksValid,
  getGeminiKey,
  getProfile,
  saveGeminiKey,
  saveProfile,
  type TeacherMemoryProfile,
  type TeacherProfile,
} from "@/lib/api";
import { downloadBackup, restoreFromBackupFile } from "@/lib/backup";
import { localChatCount } from "@/lib/chatStore";
import { getAutoSpeak, setAutoSpeak, stopSpeaking } from "@/lib/voice";
import MemoryStrip from "@/components/chat/MemoryStrip";

/**
 * SettingsModal — THE CHATGPT-SHAPE SETTINGS (#55: "move the settings like
 * chatgpt to the side chats folder bottom, research the UI of Chatgpt and
 * copy that for settings").
 *
 * THE COPIED LAWS (from the researched ChatGPT UI, Oct-Nov 2026 sources):
 *  - THE PANEL IS SECTIONED: General(profile) / Backup / AI Key — the
 *    same "clear sections" law ChatGPT's panel obeys.
 *  - DESKTOP: a modal with a LEFT NAVIGATION RAIL — the section list sits
 *    on the left, the chosen section's content fills the right pane, and
 *    the rail row of the open section is visibly active. The copied shape.
 *  - MOBILE: a SECTION LIST that DRILLS DOWN — rows show icon + label +
 *    the CURRENT VALUE of that section, a tap opens just that section,
 *    the header gains a back arrow. The copied mobile pattern.
 *  - NO HERO BLOCK: the panel opens straight onto the sections; the
 *    identity glance lives inside its section — the #54 hero is gone.
 *
 * #56 — THE AUTHLESS LAW: the Account section is GONE with every line of
 * the login system (the live probes killed both providers the same
 * morning: Google OAuth broken across six iterations, Email/password
 * disabled at the Firebase project). Its replacement is the BACKUP
 * section — the honest cross-device story: a file the teacher owns, no
 * account, no cloud, nothing left to collide.
 *
 * EVERY HONEST LAW KEPT: auto-save-on-close (nothing quietly lost), 44px
 * targets, the BYOK masked key + the validity hint, Esc to close.
 */

interface Props {
  open: boolean;
  onClose: () => void;
  /** #72: the FIRST MEETING redo door — re-opens the branching wizard. */
  onRedoProfile?: () => void;
  /** THE MEMORY'S NEW HOME (#85, user mandate: "quill's memory... shouldn't
   *  show here [chat] it should only show in settings"): the persona facts
   *  and the current chat's working facts render in the memory section —
   *  the chat transcript no longer carries them. */
  memoryProfile?: TeacherMemoryProfile | null;
  memoryCurrent?: Record<string, unknown> | null;
  /** THE MODEL PICKERS (the jargon-sweep chunk): they left the sidebar —
   *  Settings ▸ Advanced is their one calm home now. Optional props keep
   *  the modal honest when a host page does not wire them. */
  chatModel?: string;
  paperModel?: string;
  onChatModelChange?: (id: string) => void;
  onPaperModelChange?: (id: string) => void;
}

const inputCls =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition";

type Tab = "profile" | "memory" | "backup" | "key";

export default function SettingsModal({
  open,
  onClose,
  onRedoProfile,
  memoryProfile,
  memoryCurrent,
  chatModel,
  paperModel,
  onChatModelChange,
  onPaperModelChange,
}: Props) {
  const [tab, setTab] = useState<Tab | null>(null); // null = the index (mobile root)
  const [profile, setProfile] = useState<TeacherProfile>({ name: "", school: "" });
  const [dirty, setDirty] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [flashMsg, setFlashMsg] = useState("Saved on this device");
  const [flashBad, setFlashBad] = useState(false);
  const [backupCount, setBackupCount] = useState(0);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  // THE UNIVERSAL VOICE (#73): the auto-read toggle — Quill reads every
  // settled reply aloud when it lands. Off by default (classrooms are
  // loud; the speaker button on each reply covers the want in the moment).
  const [autoSpeak, setAutoSpeakState] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProfile(getProfile());
    setDirty(false);
    setAutoSpeakState(getAutoSpeak());
    const k = getGeminiKey();
    setSavedKey(k);
    setKeyDraft("");
    setShowKey(false);
    setBackupCount(localChatCount());
    // THE ENTRY PANE (found live): ChatGPT's desktop panel opens with a
    // section ALREADY chosen (General) — an empty right pane beside the
    // rail is not their shape. The mobile list → drill-down keeps the
    // index as its root.
    setTab(
      typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches
        ? "profile"
        : null
    );
  }, [open]);

  const flashSaved = (msg = "Saved on this device") => {
    setFlashMsg(msg);
    setFlashBad(false);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  const flashLine = (msg: string, bad: boolean, ms = 3200) => {
    setFlashMsg(msg);
    setFlashBad(bad);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), ms);
  };

  const flashSaveFail = () => {
    flashLine("Save nahi hua — browser private mode mein hai ya storage bhara hai", true);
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

  /** THE NOTHING-QUIETLY-LOST EXIT (#54 law, kept in the copy): typing
   *  left unsaved is saved on the way out and the teacher is told. */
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

  /** THE BACKUP FILE (#56) — one tap, one file, the whole library. */
  const handleBackup = async () => {
    setBackupBusy(true);
    try {
      const n = await downloadBackup();
      flashLine(`Backup file ban gayi — ${n} chats isi file mein hain`, false, 4000);
    } catch {
      flashSaveFail();
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file picked twice must re-fire
    if (!file) return;
    setRestoreBusy(true);
    try {
      const r = await restoreFromBackupFile(file);
      if (r.error === "bad-file") {
        flashLine("Ye QuillBit ki backup file nahi hai — sahi file chunein", true);
      } else if (r.error === "unreadable") {
        flashLine("File parhi nahi ja saki — dobara try karein", true);
      } else if (r.imported === 0) {
        flashLine("Kuch naya nahi mila — is file ki chats pehle se is phone par hain", false);
      } else {
        flashLine(
          `${r.imported} chat${r.imported === 1 ? "" : "s"} wapis aa gaye${r.skipped ? ` (${r.skipped} pehle se the)` : ""}`,
          false,
          4000
        );
      }
      setBackupCount(localChatCount());
    } catch {
      flashSaveFail();
    } finally {
      setRestoreBusy(false);
    }
  };

  // Esc closes from anywhere in the drill-down — the calm exit.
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

  const masked = savedKey.length > 10 ? `${savedKey.slice(0, 6)}…${savedKey.slice(-4)}` : "";

  /** The mobile index row's VALUE HINT (the copied ChatGPT pattern: every
   *  row states what it currently holds). */
  const profileHint = profile.name.trim() || "Aap ka naam";
  const backupHint = `${backupCount} chat${backupCount === 1 ? "" : "s"} is phone par`;
  const keyHint = savedKey ? "Apni key chalu" : "QuillBit ka shared key";
  const memoryHint =
    memoryProfile && (memoryProfile.role || memoryProfile.class_level || memoryProfile.board)
      ? "Quill aap ka context yaad hai"
      : "Abhi kuch yaad nahi";

  /* ------------------------------------------------------------------ */
  /* THE SECTION PANES (shared by the desktop rail and the mobile drill)  */
  /* ------------------------------------------------------------------ */

  const profilePane = (
    <section aria-label="General" role="tabpanel">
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
        {onRedoProfile && (
          <button
            onClick={onRedoProfile}
            className="min-h-[44px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12.5px] font-bold transition flex items-center justify-center gap-2"
            aria-label="Profile ke sawal dobara kholein"
          >
            <UserRound className="w-4 h-4 text-zinc-400" />
            Profile ke sawal dobara kholein
          </button>
        )}

        {/* THE UNIVERSAL VOICE (#73): Quill ki awaaz — the auto-read toggle. */}
        <div className="pt-2 mt-2 border-t border-zinc-100">
          <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer select-none">
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-zinc-800 leading-tight">
                Quill ki awaaz (auto-speak)
              </span>
              <span className="block text-[11px] text-zinc-400 leading-tight mt-0.5">
                Har jawab Quill khud parhe — bina mic ke bhi sun kar samajh aayega
              </span>
            </span>
            <input
              type="checkbox"
              className="sr-only"
              checked={autoSpeak}
              onChange={(e) => {
                const on = e.target.checked;
                setAutoSpeakState(on);
                if (setAutoSpeak(on)) {
                  if (!on) stopSpeaking();
                  flashSaved(on ? "Quill ab jawab parhe ga" : "Auto-speak band");
                } else {
                  flashSaveFail();
                }
              }}
              aria-label="Quill ki awaaz auto-speak toggle"
            />
            <span
              aria-hidden="true"
              className={`w-11 h-6 rounded-full transition relative shrink-0 ${
                autoSpeak ? "bg-emerald-600" : "bg-zinc-300"
              }`}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${
                  autoSpeak ? "left-[22px]" : "left-0.5"
                }`}
              />
            </span>
          </label>
        </div>
      </div>
    </section>
  );

  const backupPane = (
    <section aria-label="Backup" role="tabpanel">
      {/* THE LOCAL GLANCE — who has what, honestly, without an account. */}
      <div className="flex items-center gap-3 rounded-2xl px-3.5 py-3 mb-3 border border-zinc-200 bg-zinc-50">
        <span
          className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-500 flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <FileJson className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[13.5px] font-bold text-zinc-900 leading-tight">
            {backupCount} chat{backupCount === 1 ? "" : "s"} is phone par
          </p>
          <p className="text-[11px] text-zinc-500 leading-tight">
            Sab kuch device mein mehfooz — koi account nahi, koi cloud nahi
          </p>
        </div>
      </div>

      <p className="text-[12.5px] leading-relaxed text-zinc-500 mb-3">
        Naya mobile ya doosra browser? Pehle yahan se <b>backup file</b> nikaalein, phir naye device
        par wahi file wapis layein — chats, documents aur aap ka naam sab wapis aa jayega. File sirf
        aap ke paas rehti hai.
      </p>

      <div className="space-y-2">
        <button
          onClick={() => void handleBackup()}
          disabled={backupBusy || backupCount === 0}
          className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-[13px] font-bold transition flex items-center gap-2"
          aria-label="Backup file download karein"
        >
          {backupBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-4 h-4" aria-hidden="true" />
          )}
          Backup file download karein
        </button>

        <label
          className={`h-11 px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[13px] font-bold transition flex items-center gap-2 cursor-pointer ${
            restoreBusy ? "opacity-60 pointer-events-none" : ""
          }`}
        >
          {restoreBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="w-4 h-4" aria-hidden="true" />
          )}
          Backup file se wapis layein
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => void handleRestore(e)}
            aria-label="Backup file chunein"
          />
        </label>
      </div>

      <p className="text-[11px] text-zinc-400 leading-snug mt-3">
        Restore kuch delete nahi karta — file ki chats aati hain, jo pehle se hain wo rehti hain.
      </p>
    </section>
  );

  const keyPane = (
    <section aria-label="AI Key" role="tabpanel">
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
              title="Remove your key — back to the QuillBit key"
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
            Filhaal AI QuillBit ke shared key par chal raha hai — apni kabhi bhi laga sakte hain.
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

      {/* ADVANCED — THE MODEL PICKERS (the jargon-sweep chunk): the raw
          engine names never face a teacher by default; they live behind
          one deliberate tap, folded, in Settings only. */}
      <details className="mt-3 rounded-xl border border-zinc-200 bg-white px-3 py-2.5">
        <summary className="text-[12.5px] font-bold text-zinc-600 cursor-pointer select-none flex items-center justify-between">
          Advanced — Quill ke engines
          <span className="text-[10.5px] font-semibold text-zinc-400">optional</span>
        </summary>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block min-w-0">
            <span className="block text-[10px] font-semibold text-zinc-400 pb-0.5">
              Chat engine
            </span>
            <select
              value={chatModel ?? ""}
              onChange={(e) => onChatModelChange?.(e.target.value)}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 cursor-pointer"
              aria-label="Chat engine"
            >
              {CHAT_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="block text-[10px] font-semibold text-zinc-400 pb-0.5">
              Paper engine
            </span>
            <select
              value={paperModel ?? ""}
              onChange={(e) => onPaperModelChange?.(e.target.value)}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 cursor-pointer"
              aria-label="Paper engine"
            >
              {PAPER_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="text-[11px] text-zinc-400 mt-2 leading-relaxed">
          Default hi behtareen hai — ye sirf tab badlein jab khaas wajah ho.
        </p>
      </details>
    </section>
  );

  // THE MEMORY'S NEW HOME (#85, user mandate: the memory strip left the
  // chat transcript — "it should only show in settings"). One calm section:
  // what Quill remembers (persona + this chat's working facts via the
  // MemoryStrip renderer), what it means, and the redo door.
  const memoryPane = (
    <section className="p-4 space-y-3" aria-label="Quill ki yaad">
      <div>
        <h3 className="text-[15px] font-bold text-zinc-900">Quill ki yaad</h3>
        <p className="text-[12px] text-zinc-500 leading-relaxed mt-0.5">
          Ye context Quill har chat mein yaad rakhta hai — documents isi
          hisaab se bante hain. Chat ki screen par ye line nahi dikhti; sirf
          yahan.
        </p>
      </div>
      <MemoryStrip profile={memoryProfile ?? null} current={memoryCurrent ?? null} />
      {!memoryProfile || !(memoryProfile.role || memoryProfile.class_level || memoryProfile.board) ? (
        <p className="text-[12px] text-zinc-500 leading-relaxed">
          Abhi kuch yaad nahi — pehla document banate hi Quill seekhna shuru
          kar dega.
        </p>
      ) : null}
      {onRedoProfile && (
        <button
          onClick={onRedoProfile}
          className="h-11 px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-bold flex items-center gap-1.5 transition"
          title="Profile sawalat dobara kholein"
        >
          <UserRound className="w-4 h-4 text-zinc-400" />
          Yaad badalni hai? Profile dobara bharein
        </button>
      )}
    </section>
  );

  const SECTION_DEFS: {
    id: Tab;
    label: string;
    icon: typeof UserRound;
    hint: () => string;
  }[] = [
    { id: "profile", label: "General", icon: UserRound, hint: () => profileHint },
    { id: "memory", label: "Yaad", icon: Brain, hint: () => memoryHint },
    { id: "backup", label: "Backup", icon: Download, hint: () => backupHint },
    { id: "key", label: "AI Key", icon: KeyRound, hint: () => keyHint },
  ];

  const PANE: Record<Tab, React.ReactNode> = {
    profile: profilePane,
    memory: memoryPane,
    backup: backupPane,
    key: keyPane,
  };

  const PANE_LABEL: Record<Tab, string> = {
    profile: "General",
    memory: "Yaad",
    backup: "Backup",
    key: "AI Key",
  };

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
        className="relative w-full sm:max-w-2xl h-[86vh] sm:h-auto sm:max-h-[72vh] flex flex-col sm:flex-row rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in overflow-hidden"
        style={{ scrollbarWidth: "thin" }}
      >
        {/* THE DESKTOP LEFT NAV RAIL (the copied ChatGPT shape): the section
            list owns the left third; the chosen pane fills the right. */}
        <nav
          className="hidden sm:flex sm:flex-col w-[220px] shrink-0 border-r border-zinc-100 bg-zinc-50/60 py-3 px-2"
          aria-label="Settings sections"
        >
          <p className="px-3 pt-1 pb-2 text-[15px] font-bold text-zinc-900">Settings</p>
          {SECTION_DEFS.map(({ id, label, icon: Icon, hint }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              aria-current={tab === id ? "true" : undefined}
              className={`w-full min-h-[44px] px-3 rounded-xl text-left flex items-center gap-2.5 transition ${
                tab === id ? "bg-zinc-200/80 text-zinc-900" : "text-zinc-600 hover:bg-zinc-100"
              }`}
              aria-label={`${label} settings`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight">{label}</span>
                <span className="block text-[10.5px] text-zinc-400 leading-tight truncate mt-px">
                  {hint()}
                </span>
              </span>
            </button>
          ))}
        </nav>

        {/* THE RIGHT PANE (desktop) / THE DRILL-DOWN PAGE (mobile). */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {/* mobile header — back arrow when a section is open (the copied
              drill-down pattern); desktop header is static. */}
          <div className="sm:hidden sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-zinc-100 px-3 py-2.5 flex items-center gap-2">
            {tab !== null ? (
              <button
                onClick={() => setTab(null)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                aria-label="Wapis settings list par"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
                  <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : (
              <span className="w-9" aria-hidden />
            )}
            <h2 className="flex-1 text-[15px] font-bold text-zinc-900">
              {tab === null ? "Settings" : PANE_LABEL[tab]}
            </h2>
            <button
              onClick={close}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
              aria-label="Close settings"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>

          {/* desktop header (no rail here — the rail carries the title). */}
          <div className="hidden sm:flex items-center justify-between px-5 pt-4 pb-1">
            <h2 className="text-[15px] font-bold text-zinc-900">
              {tab === null ? "Settings" : PANE_LABEL[tab]}
            </h2>
            <button
              onClick={close}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
              aria-label="Close settings"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>

          <div
            className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-4 sm:px-6 py-4"
            style={{ scrollbarWidth: "thin" }}
          >
            {tab === null ? (
              /* THE MOBILE INDEX — ChatGPT's list: icon + label + current
                  value + chevron; a tap drills into one section. */
              <ul className="divide-y divide-zinc-100 -mx-1" role="tablist" aria-label="Settings sections">
                {SECTION_DEFS.map(({ id, label, icon: Icon, hint }) => (
                  <li key={id}>
                    <button
                      role="tab"
                      aria-selected={false}
                      onClick={() => setTab(id)}
                      className="w-full min-h-[56px] px-2.5 py-3 flex items-center gap-3 text-left hover:bg-zinc-50 rounded-xl transition"
                      aria-label={`${label} kholein`}
                    >
                      <span className="w-8 h-8 shrink-0 rounded-lg bg-zinc-100 text-zinc-500 flex items-center justify-center">
                        <Icon className="w-[17px] h-[17px]" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14px] font-semibold text-zinc-900 leading-tight">
                          {label}
                        </span>
                        <span className="block text-[11.5px] text-zinc-400 leading-tight truncate mt-0.5">
                          {hint()}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-300 shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              PANE[tab]
            )}
          </div>
        </div>

        {/* saved flash */}
        {savedFlash && (
          <div className="sticky bottom-0 px-5 pb-3 pointer-events-none self-end">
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
