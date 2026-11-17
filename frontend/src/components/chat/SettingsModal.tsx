"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  ExternalLink,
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

/**
 * SettingsModal — THE ONE CALM SETTINGS HOME (teacher-facing "where do I
 * put my stuff" answer). Two sections:
 *
 * 1. PROFILE — the teacher's name + school, kept on their device.
 * 2. BRING YOUR OWN KEY (BYOK) — paste a personal Gemini API key; from
 *    then on every AI turn (chat, papers, OCR digitizer) bills THEIR
 *    quota instead of SonarDocs' shared pool. The key lives only in this
 *    device's localStorage and rides each request as an X-Gemini-Key
 *    header — never stored server-side, never echoed back.
 */

interface Props {
  open: boolean;
  onClose: () => void;
}

const inputCls =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition";

export default function SettingsModal({ open, onClose }: Props) {
  const [profile, setProfile] = useState<TeacherProfile>({ name: "", school: "" });
  const [keyDraft, setKeyDraft] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProfile(getProfile());
    const k = getGeminiKey();
    setSavedKey(k);
    setKeyDraft("");
    setShowKey(false);
  }, [open]);

  // Esc closes — the calm exit every dialog owes the teacher.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const flashSaved = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  const handleSaveProfile = () => {
    saveProfile({ name: profile.name.trim().slice(0, 80), school: profile.school.trim().slice(0, 120) });
    flashSaved();
  };

  const handleSaveKey = () => {
    const clean = keyDraft.trim();
    if (!clean) return;
    saveGeminiKey(clean);
    setSavedKey(clean);
    setKeyDraft("");
    flashSaved();
  };

  const handleRemoveKey = () => {
    saveGeminiKey("");
    setSavedKey("");
    flashSaved();
  };

  const masked = savedKey.length > 10 ? `${savedKey.slice(0, 6)}…${savedKey.slice(-4)}` : "••••";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <button
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in cursor-default"
        onClick={onClose}
        aria-label="Close settings"
        tabIndex={-1}
      />
      <div
        className="relative w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in"
        style={{ scrollbarWidth: "thin" }}
      >
        {/* header */}
        <div className="sticky top-0 bg-white/95 backdrop-blur border-b border-zinc-100 px-5 py-3.5 flex items-center justify-between rounded-t-3xl">
          <h2 className="text-[15px] font-bold text-zinc-900">Settings</h2>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
            aria-label="Close settings"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-5">
          {/* PROFILE */}
          <section aria-label="Profile">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <UserRound className="w-4 h-4" />
              </span>
              <h3 className="text-[13px] font-bold text-zinc-900">Profile</h3>
            </div>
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
                  onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))}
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
                  onChange={(e) => setProfile((p) => ({ ...p, school: e.target.value }))}
                  maxLength={120}
                  autoComplete="organization"
                />
              </div>
              <button
                onClick={handleSaveProfile}
                className="h-9 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-semibold transition"
              >
                Save profile
              </button>
            </div>
          </section>

          <div className="h-px bg-zinc-100" />

          {/* BYOK */}
          <section aria-label="Bring your Own Key">
            <div className="flex items-center gap-2 mb-2.5">
              <span className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center">
                <KeyRound className="w-4 h-4" />
              </span>
              <h3 className="text-[13px] font-bold text-zinc-900">Bring your Own Key</h3>
            </div>

            <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
              Paste your own Google Gemini API key and every AI turn — chat, papers, OCR digitizer —
              runs on <span className="font-semibold text-zinc-700">your quota</span> instead of
              SonarDocs&apos; shared pool. The key stays on this device only.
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
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-emerald-700 hover:bg-emerald-100 transition shrink-0"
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
                  Right now the AI runs on the SonarDocs shared key — add yours any time.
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
                className="h-9 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition"
              >
                Save key
              </button>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                Get a free key
                <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
              </a>
            </div>
          </section>
        </div>

        {/* saved flash */}
        {savedFlash && (
          <div className="sticky bottom-0 px-5 pb-3 pointer-events-none">
            <div className="mx-auto w-fit rounded-full bg-zinc-900/90 text-white text-[11px] font-semibold px-3 py-1.5 shadow-lg">
              Saved on this device
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
