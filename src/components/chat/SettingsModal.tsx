"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Brain,
  BrainCircuit,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  GraduationCap,
  Layers,
  Loader2,
  PlayCircle,
  RefreshCw,
  School,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Volume2,
  X,
} from "@/components/icons";
import {
  CHAT_MODELS,
  PAPER_MODELS,
  THINKING_LEVELS,
  getProfile,
  onboardingLabel,
  saveProfile,
  updateTeacherMemory,
  type TeacherMemoryProfile,
  type TeacherProfile,
} from "@/lib/api";
import { downloadBackup, restoreFromBackupFile } from "@/lib/backup";
import { localChatCount } from "@/lib/chatStore";
import { getAutoSpeak, setAutoSpeak, stopSpeaking } from "@/lib/voice";
import {
  cancelSpeak,
  speakBilingual,
  type VoiceGender,
} from "@/lib/voicePick";
import {
  GEMINI_VOICES,
  DEFAULT_VOICE_ID,
  getVoiceId,
  setVoiceId,
  genderOfVoiceId,
  playVoiceSample,
  cancelGemini,
} from "@/lib/geminiVoice";
import type { GoogleAccountUser } from "@/hooks/useGoogleAccount";

interface Props {
  open: boolean;
  onClose: () => void;
  onRedoProfile?: () => void;
  memoryProfile?: TeacherMemoryProfile | null;
  memoryCurrent?: Record<string, unknown> | null;
  onMemoryChanged?: (p: TeacherMemoryProfile | null) => void;
  chatModel?: string;
  paperModel?: string;
  thinkingLevel?: string;
  onChatModelChange?: (id: string) => void;
  onPaperModelChange?: (id: string) => void;
  onThinkingLevelChange?: (id: string) => void;
  authUser?: GoogleAccountUser | null;
  authBusy?: boolean;
  authError?: string | null;
  cloudSyncing?: boolean;
  cloudPapersCount?: number;
  lastSyncedAt?: string | null;
  onGoogleSignIn?: () => void;
  onGoogleSignOut?: () => void;
  onSyncCloud?: () => void;
  onProfileCloudSync?: (partial: {
    displayName?: string;
    schoolName?: string;
    classLevel?: string;
    board?: string;
    medium?: string;
    subjects?: string[];
  }) => void;
}

const inputCls =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition";

type Tab = "account" | "profile" | "memory" | "voice" | "backup" | "models" | "about";

export default function SettingsModal({
  open,
  onClose,
  onRedoProfile,
  memoryProfile,
  memoryCurrent,
  onMemoryChanged,
  chatModel,
  paperModel,
  thinkingLevel,
  onChatModelChange,
  onPaperModelChange,
  onThinkingLevelChange,
  authUser,
  authBusy,
  authError,
  cloudSyncing,
  cloudPapersCount = 0,
  lastSyncedAt,
  onGoogleSignIn,
  onGoogleSignOut,
  onSyncCloud,
  onProfileCloudSync,
}: Props) {
  const [tab, setTab] = useState<Tab | null>(null);
  const [profile, setProfile] = useState<TeacherProfile>({ name: "", school: "" });
  const [dirty, setDirty] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [flashMsg, setFlashMsg] = useState("Saved");
  const [flashBad, setFlashBad] = useState(false);
  const [backupCount, setBackupCount] = useState(0);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [autoSpeak, setAutoSpeakState] = useState(false);
  const [voiceId, setVoiceIdState] = useState<string>(DEFAULT_VOICE_ID);
  const [sampleVoice, setSampleVoice] = useState<string | null>(null);
  const [profSave, setProfSave] = useState<"idle" | "saving" | "saved" | "error">("idle");

  // Memory quick-edit fields
  const [memClass, setMemClass] = useState("");
  const [memBoard, setMemBoard] = useState("");
  const [memMedium, setMemMedium] = useState("");
  const [memSubjects, setMemSubjects] = useState("");
  const [memSave, setMemSave] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const [clearArm, setClearArm] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState<string | null>(null);
  const paneScrollRef = useRef<HTMLDivElement | null>(null);

  const handleCopyDomain = (val: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(val);
      setCopiedDomain(val);
      setTimeout(() => setCopiedDomain(null), 2500);
    }
  };

  useEffect(() => {
    if (!open) return;
    setTab(
      typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches
        ? "account"
        : null
    );
    setProfSave("idle");
    setMemSave("idle");
    setClearArm(false);
    setSavedFlash(false);
    setAutoSpeakState(getAutoSpeak());
    setVoiceIdState(getVoiceId());
    setSampleVoice(null);
    setBackupCount(localChatCount());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setProfile({
      name: (memoryProfile?.teacher_name || "").trim() || getProfile().name,
      school: (memoryProfile?.school_name || "").trim() || getProfile().school,
    });
    setMemClass((memoryProfile?.class_level || "").trim());
    setMemBoard((memoryProfile?.board || "").trim());
    setMemMedium((memoryProfile?.medium || "").trim());
    setMemSubjects(
      Array.isArray(memoryProfile?.subjects) ? memoryProfile.subjects.join(", ") : ""
    );
    setDirty(false);
  }, [
    open,
    memoryProfile?.teacher_name,
    memoryProfile?.school_name,
    memoryProfile?.class_level,
    memoryProfile?.board,
    memoryProfile?.medium,
    memoryProfile?.subjects,
  ]);

  useEffect(() => {
    if (!open) return;
    setSavedFlash(false);
    setSampleVoice(null);
    cancelGemini();
    cancelSpeak();
    if (paneScrollRef.current) paneScrollRef.current.scrollTop = 0;
  }, [tab, open]);

  const flashSaved = (msg = "Saved") => {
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
    flashLine("Storage unavailable in this browser context", true);
  };

  const persistProfile = (silent: boolean): boolean => {
    const name = profile.name.trim().slice(0, 80);
    const school = profile.school.trim().slice(0, 120);
    const localOk = saveProfile({ name, school });
    if (!localOk) {
      flashSaveFail();
      return false;
    }
    setDirty(false);
    onProfileCloudSync?.({ displayName: name, schoolName: school });
    if (silent) {
      void updateTeacherMemory({ teacher_name: name, school_name: school }).then((p) => {
        if (p) onMemoryChanged?.(p);
      });
      return true;
    }
    setProfSave("saving");
    void updateTeacherMemory({ teacher_name: name, school_name: school })
      .then((p) => {
        if (p) onMemoryChanged?.(p);
        setProfSave("saved");
        flashSaved("Profile saved");
      })
      .catch(() => {
        setProfSave("error");
        flashLine("Could not save profile", true);
      });
    return true;
  };

  const handleSaveMemoryFields = async () => {
    setMemSave("saving");
    const subjectsList = memSubjects
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const updated = await updateTeacherMemory({
      class_level: memClass.trim(),
      board: memBoard.trim(),
      medium: memMedium.trim(),
      subjects: subjectsList,
    });
    if (updated) {
      onMemoryChanged?.(updated);
      onProfileCloudSync?.({
        classLevel: memClass.trim(),
        board: memBoard.trim(),
        medium: memMedium.trim(),
        subjects: subjectsList,
      });
      setMemSave("saved");
      flashSaved("Memory updated");
    } else {
      setMemSave("error");
      flashLine("Failed to update memory", true);
    }
  };

  const close = () => {
    if (dirty) persistProfile(true);
    setSampleVoice(null);
    cancelGemini();
    cancelSpeak();
    onClose();
  };

  const handleSaveProfile = () => persistProfile(false);

  const handleSample = (id: string) => {
    if (sampleVoice === id) {
      cancelGemini();
      cancelSpeak();
      setSampleVoice(null);
      return;
    }
    setSampleVoice(id);
    void playVoiceSample(id, {
      onEnd: () => setSampleVoice(null),
      onError: () => {
        setSampleVoice(null);
        flashLine("Previewing with device voice", true);
        speakBilingual("Voice preview active.", {
          gender: genderOfVoiceId(id),
        });
      },
    });
  };

  const pickVoice = (id: string) => {
    setVoiceIdState(id);
    if (!setVoiceId(id)) {
      flashSaveFail();
      return;
    }
    flashSaved(`Voice: ${id}`);
  };

  const handleBackup = async () => {
    setBackupBusy(true);
    try {
      const n = await downloadBackup();
      flashLine(`Exported ${n} chat${n === 1 ? "" : "s"}`, false, 3400);
    } catch {
      flashSaveFail();
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRestoreBusy(true);
    try {
      const r = await restoreFromBackupFile(file);
      if (r.error === "bad-file") {
        flashLine("Invalid backup file", true);
      } else if (r.error === "unreadable") {
        flashLine("Could not read file", true);
      } else if (r.imported === 0) {
        flashLine("No new chats found in backup", false);
      } else {
        flashLine(
          `Imported ${r.imported} chat${r.imported === 1 ? "" : "s"}`,
          false,
          3400
        );
      }
      setBackupCount(localChatCount());
    } catch {
      flashSaveFail();
    } finally {
      setRestoreBusy(false);
    }
  };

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

  const accountHint = authUser?.email || "Not signed in";
  const profileHint = profile.name.trim() || "Optional";
  const backupHint = `${backupCount} local chat${backupCount === 1 ? "" : "s"}`;
  const modelsHint = PAPER_MODELS.find((m) => m.id === paperModel)?.label || "Smart Auto";

  const memoryFactCount = (() => {
    if (!memoryProfile || typeof memoryProfile !== "object") return 0;
    return [
      memoryProfile.role,
      memoryProfile.class_level,
      memoryProfile.medium,
      memoryProfile.board,
      memoryProfile.school_name,
      memoryProfile.teacher_name,
      memoryProfile.subjects?.length ? "1" : "",
    ].filter(Boolean).length;
  })();
  const memoryHint = memoryFactCount > 0 ? `${memoryFactCount} saved` : "Empty";
  const voiceGender: VoiceGender = genderOfVoiceId(voiceId);
  const voiceHint = `${voiceId} · ${autoSpeak ? "Auto on" : "Manual"}`;

  const detectedHost = typeof window !== "undefined" ? window.location.hostname : "ais-dev-x4m66aqafvuqwidxsodvdr-70603405022.us-east1.run.app";
  const firebaseSettingsUrl = "https://console.firebase.google.com/project/gdp-event-whl7fr/authentication/settings";
  const cloudRunDomains = [
    "ais-dev-x4m66aqafvuqwidxsodvdr-70603405022.us-east1.run.app",
    "ais-pre-x4m66aqafvuqwidxsodvdr-70603405022.us-east1.run.app",
  ];

  const accountPane = (
    <section aria-label="Account" role="tabpanel" className="space-y-4">
      {/* Account overview card */}
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4">
        {authUser ? (
          <div className="flex items-center gap-3">
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={authUser.displayName || "Account"}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover border border-zinc-200 shrink-0"
              />
            ) : (
              <span className="w-12 h-12 rounded-full bg-zinc-900 text-white text-base font-bold flex items-center justify-center shrink-0">
                {(authUser.displayName || authUser.email || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-[14px] font-bold text-zinc-900 truncate">
                  {authUser.displayName || "Google Account"}
                </p>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                  <Check className="w-3 h-3" /> Signed in
                </span>
              </div>
              <p className="text-[12px] text-zinc-500 truncate">{authUser.email}</p>
              <p className="text-[11px] font-medium text-emerald-700 mt-1">
                {cloudPapersCount} paper{cloudPapersCount === 1 ? "" : "s"} synced in Firestore
                {lastSyncedAt ? " · Connected" : ""}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] font-bold text-zinc-900">Google Account Sync</p>
              <p className="text-[12px] text-zinc-500 mt-0.5 leading-snug">
                Connect your Google account to sync papers, remember teacher profile settings, and access documents across devices.
              </p>
            </div>
          </div>
        )}
      </div>

      {authError && (
        <div
          className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-[12.5px] text-red-900 space-y-1.5"
          role="alert"
        >
          <div className="flex items-center gap-2 font-bold text-red-800">
            <span>Sign-in Notice</span>
          </div>
          <p className="leading-relaxed">{authError}</p>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        {authUser ? (
          <>
            {onSyncCloud && (
              <button
                type="button"
                onClick={onSyncCloud}
                disabled={cloudSyncing || authBusy}
                className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-2 transition disabled:opacity-60 cursor-pointer shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ${cloudSyncing ? "animate-spin" : ""}`} />
                {cloudSyncing ? "Syncing…" : "Sync Cloud Papers"}
              </button>
            )}
            {onGoogleSignOut && (
              <button
                type="button"
                onClick={onGoogleSignOut}
                disabled={authBusy}
                className="h-11 px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-bold transition disabled:opacity-60 cursor-pointer"
              >
                Sign out
              </button>
            )}
          </>
        ) : (
          onGoogleSignIn && (
            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={authBusy}
              className="h-11 px-5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold flex items-center gap-2.5 transition disabled:opacity-60 cursor-pointer shadow-sm"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              )}
              {authBusy ? "Opening Google Sign-in…" : "Sign in with Google"}
            </button>
          )
        )}
      </div>

      {/* Firebase Domain Authorization Assistance Box */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[13.5px] font-bold text-zinc-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Firebase Domain Authorization
          </h4>
          <a
            href={firebaseSettingsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11.5px] font-bold text-emerald-700 hover:text-emerald-800 hover:underline"
          >
            Open Firebase Console <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <p className="text-[12px] text-zinc-600 leading-relaxed">
          Google OAuth requires the app&apos;s active web domain to be registered in your Firebase project&apos;s <strong>Authorized domains</strong> list.
        </p>

        {/* Current Active Domain badge with 1-click copy */}
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Active Hostname
            </span>
            <button
              type="button"
              onClick={() => handleCopyDomain(detectedHost)}
              className="px-2.5 py-1 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-[11px] font-bold text-zinc-800 flex items-center gap-1.5 transition cursor-pointer"
            >
              {copiedDomain === detectedHost ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-zinc-500" />
                  <span>Copy Active Domain</span>
                </>
              )}
            </button>
          </div>
          <div className="font-mono text-[12px] text-zinc-800 break-all select-all bg-white px-2.5 py-1.5 rounded-lg border border-zinc-200">
            {detectedHost}
          </div>
        </div>

        {/* Deployment Domains */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-zinc-700">Applet Cloud Run Domains:</p>
            <button
              type="button"
              onClick={() => handleCopyDomain(cloudRunDomains.join("\n"))}
              className="px-2.5 py-0.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[10.5px] font-bold text-zinc-700 flex items-center gap-1 cursor-pointer transition border border-zinc-200"
            >
              {copiedDomain === cloudRunDomains.join("\n") ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span>Both Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3 text-zinc-500" />
                  <span>Copy Both</span>
                </>
              )}
            </button>
          </div>
          <div className="space-y-1">
            {cloudRunDomains.map((dom) => (
              <div
                key={dom}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-50 border border-zinc-200 text-[11.5px] font-mono text-zinc-700"
              >
                <span className="truncate">{dom}</span>
                <button
                  type="button"
                  onClick={() => handleCopyDomain(dom)}
                  className="px-2 py-0.5 rounded bg-white border border-zinc-200 hover:bg-zinc-100 text-[10.5px] font-sans font-semibold text-zinc-700 flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedDomain === dom ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-zinc-500" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 3-Step Setup Instructions */}
        <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 p-3 text-[11.5px] text-amber-900 space-y-1">
          <p className="font-bold text-amber-950">How to authorize in 30 seconds:</p>
          <p>1. Click <strong>Open Firebase Console</strong> above.</p>
          <p>2. In the <strong>Authorized domains</strong> section, click <strong>Add domain</strong>.</p>
          <p>3. Paste the domain copied above and click <strong>Done</strong>.</p>
        </div>
      </div>
    </section>
  );

  const profilePane = (
    <section aria-label="Profile" role="tabpanel">
      <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
        Used automatically for document headers and defaults.
      </p>
      <div className="space-y-2.5">
        <div>
          <label htmlFor="sd-prof-name" className="block text-[11px] font-semibold text-zinc-500 mb-1">
            Name
          </label>
          <input
            id="sd-prof-name"
            className={inputCls}
            placeholder="Your name"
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
            Institution
          </label>
          <input
            id="sd-prof-school"
            className={inputCls}
            placeholder="School or organization"
            value={profile.school}
            onChange={(e) => {
              setProfile((p) => ({ ...p, school: e.target.value }));
              setDirty(true);
            }}
            maxLength={120}
            autoComplete="organization"
          />
        </div>
        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleSaveProfile}
            disabled={profSave === "saving"}
            className="h-11 px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold transition flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            aria-label="Save changes"
          >
            {profSave === "saving" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save
          </button>
          {profSave === "saved" && (
            <span className="text-[12px] font-bold text-emerald-700 flex items-center gap-1" role="status">
              <CheckCircle2 className="w-4 h-4" />
              Saved
            </span>
          )}
          {profSave === "error" && (
            <span className="text-[12px] font-bold text-red-700" role="alert">
              Save failed
            </span>
          )}
        </div>
        {onRedoProfile && (
          <button
            type="button"
            onClick={onRedoProfile}
            className="min-h-[44px] w-full rounded-xl text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50 text-[12px] font-semibold transition flex items-center justify-center gap-2 border border-zinc-200 mt-1 cursor-pointer"
          >
            <UserRound className="w-4 h-4 text-zinc-400" />
            Quick Setup
          </button>
        )}

        <button
          type="button"
          onClick={() => setTab("voice")}
          className="min-h-[44px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition cursor-pointer"
        >
          <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold text-zinc-700 leading-tight">
              Voice — {voiceId} ({voiceGender === "male" ? "Male" : "Female"})
            </span>
            <span className="block text-[10.5px] text-zinc-400 leading-tight mt-px">
              Configure speech output
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-zinc-300 shrink-0" />
        </button>

        <a
          href="/thinking-remodel.md"
          target="_blank"
          rel="noreferrer"
          className="min-h-[44px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition"
        >
          <Eye className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold text-zinc-700 leading-tight">
              Architecture Notes
            </span>
            <span className="block text-[10.5px] text-zinc-400 leading-tight mt-px">
              Reasoning and document pipeline spec
            </span>
          </span>
          <ExternalLink className="w-4 h-4 text-zinc-300 shrink-0" />
        </a>
      </div>
    </section>
  );

  const voicePane = (
    <section aria-label="Voice" role="tabpanel">
      <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
        Choose the active voice for live conversations and read-aloud responses.
      </p>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Voice category">
        {(["male", "female"] as VoiceGender[]).map((g) => {
          const selected = voiceGender === g;
          return (
            <button
              key={g}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                const first = GEMINI_VOICES.find((v) => v.gender === g);
                if (first) pickVoice(first.id);
              }}
              className={`min-h-[48px] rounded-xl border text-[13px] font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <UserRound className="w-4 h-4 shrink-0" />
              {g === "male" ? "Male" : "Female"}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 space-y-1.5" role="radiogroup" aria-label="Voice options">
        {GEMINI_VOICES.map((v) => {
          const selected = voiceId === v.id;
          const busy = sampleVoice === v.id;
          const pickCls = selected
            ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
            : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50";
          return (
            <div key={v.id} className="flex items-stretch gap-1.5">
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => pickVoice(v.id)}
                className={`min-h-[48px] flex-1 min-w-0 rounded-xl border px-3 py-1.5 text-left transition flex flex-col justify-center cursor-pointer ${pickCls}`}
              >
                <span className="text-[13px] font-bold leading-tight truncate">
                  {v.id} · {v.gender === "male" ? "Male" : "Female"}
                </span>
                <span
                  className={`text-[11px] leading-tight mt-0.5 truncate ${
                    selected ? "text-zinc-300" : "text-zinc-400"
                  }`}
                >
                  {v.note}
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleSample(v.id)}
                className={`w-12 shrink-0 rounded-xl border text-[13px] font-bold transition flex items-center justify-center cursor-pointer ${
                  busy
                    ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
                    : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
                }`}
                title="Preview voice"
                aria-label={`Preview ${v.id}`}
              >
                <PlayCircle className="w-5 h-5 shrink-0" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="pt-3 mt-3 border-t border-zinc-100">
        <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer select-none">
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold text-zinc-800 leading-tight">
              Auto-speak
            </span>
            <span className="block text-[11px] text-zinc-400 leading-tight mt-0.5">
              Automatically read replies aloud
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
                flashSaved(on ? "Auto-speak enabled" : "Auto-speak disabled");
              } else {
                flashSaveFail();
              }
            }}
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
    </section>
  );

  const backupPane = (
    <section aria-label="Backup" role="tabpanel">
      <div className="flex items-center gap-3 rounded-2xl px-3.5 py-3 mb-3 border border-zinc-200 bg-zinc-50">
        <span
          className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-600 flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <FileJson className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[13.5px] font-bold text-zinc-900 leading-tight">
            {backupCount} local chat{backupCount === 1 ? "" : "s"}
          </p>
          <p className="text-[11px] text-zinc-500 leading-tight mt-0.5">
            Export or restore conversations as portable JSON
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void handleBackup()}
          disabled={backupBusy || backupCount === 0}
          className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-50 text-white text-[13px] font-bold transition flex items-center gap-2 cursor-pointer"
        >
          {backupBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-4 h-4" aria-hidden="true" />
          )}
          Export Backup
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
          Import Backup
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => void handleRestore(e)}
          />
        </label>
      </div>
    </section>
  );

  const modelsPane = (
    <section aria-label="Models" role="tabpanel">
      <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
        Choose engines for paper generation, chat responses, and reasoning depth.
      </p>

      <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="block min-w-0">
            <span className="block text-[10.5px] font-semibold text-zinc-500 pb-0.5">
              Paper
            </span>
            <select
              value={paperModel ?? ""}
              onChange={(e) => {
                onPaperModelChange?.(e.target.value);
                flashSaved("Paper engine updated");
              }}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              {PAPER_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="block text-[10.5px] font-semibold text-zinc-500 pb-0.5">
              Chat
            </span>
            <select
              value={chatModel ?? ""}
              onChange={(e) => {
                onChatModelChange?.(e.target.value);
                flashSaved("Chat engine updated");
              }}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              {CHAT_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="block text-[10.5px] font-semibold text-zinc-500 pb-0.5">
              Depth
            </span>
            <select
              value={thinkingLevel ?? "auto"}
              onChange={(e) => {
                onThinkingLevelChange?.(e.target.value);
                flashSaved("Depth updated");
              }}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              {THINKING_LEVELS.map((t) => (
                <option key={t.id} value={t.id} title={t.desc}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </section>
  );

  const activeContextRows: Array<{ label: string; value: string; icon: typeof UserRound }> = [];
  if (memoryCurrent && typeof memoryCurrent === "object") {
    const cls = String(memoryCurrent.class_or_grade || "").trim();
    if (cls) activeContextRows.push({ label: "Class", value: cls, icon: GraduationCap });
    const subject = String(memoryCurrent.subject_name || "").trim();
    if (subject) activeContextRows.push({ label: "Subject", value: subject, icon: BookOpen });
    const board = String(memoryCurrent.board || "").trim();
    if (board) activeContextRows.push({ label: "Board", value: board, icon: School });
  }

  const handleClearMemory = async () => {
    if (!clearArm) {
      setClearArm(true);
      return;
    }
    setClearBusy(true);
    try {
      const ok = await updateTeacherMemory({ reset: true });
      if (ok !== null) {
        onMemoryChanged?.(null);
        setMemClass("");
        setMemBoard("");
        setMemMedium("");
        setMemSubjects("");
        flashSaved("Memory cleared");
      } else {
        flashLine("Could not clear memory", true);
      }
    } finally {
      setClearBusy(false);
      setClearArm(false);
    }
  };

  const memoryPane = (
    <section className="space-y-3" aria-label="Memory">
      <div>
        <p className="text-[12px] text-zinc-500 leading-relaxed">
          Stored defaults applied automatically across chats. Prompt instructions always override these values.
        </p>
      </div>

      {/* Inline editable defaults */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-semibold text-zinc-500 mb-1">Class / Grade</label>
          <input
            className={inputCls}
            placeholder="e.g. Class 9"
            value={memClass}
            onChange={(e) => setMemClass(e.target.value)}
            maxLength={60}
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-zinc-500 mb-1">Board</label>
          <input
            className={inputCls}
            placeholder="e.g. BSEK"
            value={memBoard}
            onChange={(e) => setMemBoard(e.target.value)}
            maxLength={80}
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-zinc-500 mb-1">Medium</label>
          <select
            className={inputCls}
            value={memMedium}
            onChange={(e) => setMemMedium(e.target.value)}
          >
            <option value="">Auto</option>
            <option value="english">English</option>
            <option value="urdu">Urdu</option>
            <option value="sindhi">Sindhi</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-zinc-500 mb-1">Subjects</label>
          <input
            className={inputCls}
            placeholder="Math, Science"
            value={memSubjects}
            onChange={(e) => setMemSubjects(e.target.value)}
            maxLength={140}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleSaveMemoryFields()}
          disabled={memSave === "saving"}
          className="h-10 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer"
        >
          {memSave === "saving" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          Save Memory
        </button>

        <Link
          href="/memory"
          onClick={close}
          className="h-10 px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-semibold flex items-center gap-1.5 transition"
        >
          <Database className="w-3.5 h-3.5 text-zinc-500" />
          Rules
        </Link>

        {(memoryFactCount > 0 || activeContextRows.length > 0) && (
          <button
            type="button"
            onClick={() => void handleClearMemory()}
            disabled={clearBusy}
            className={`h-10 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer ${
              clearArm
                ? "border-red-600 bg-red-600 text-white hover:bg-red-700"
                : "border-red-200 bg-white text-red-700 hover:bg-red-50"
            }`}
          >
            {clearBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {clearArm ? "Confirm Clear" : "Clear"}
          </button>
        )}
      </div>

      {memoryProfile?.role && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 flex items-center gap-2 text-xs text-zinc-700">
          <Layers className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="font-semibold">Role:</span>
          <span>{onboardingLabel("role", memoryProfile.role)}</span>
        </div>
      )}

      {activeContextRows.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2.5">
          <p className="text-[10.5px] font-bold uppercase tracking-wide text-emerald-700 mb-1.5">
            Active Chat
          </p>
          <div className="space-y-1">
            {activeContextRows.map(({ label, value, icon: Icon }) => (
              <div key={label} className="flex items-center gap-2 text-xs text-zinc-800">
                <Icon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="font-semibold text-zinc-500">{label}:</span>
                <span className="font-semibold truncate">{value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  const aboutPane = (
    <section aria-label="About" role="tabpanel" className="space-y-4">
      {/* Hero card */}
      <div className="rounded-2xl border border-zinc-200 bg-gradient-to-br from-zinc-900 via-zinc-850 to-zinc-800 text-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            Gulberg Town Science Fair 2026
          </span>
          <span className="text-[11px] text-zinc-400 font-mono">v2.4 Production</span>
        </div>
        <h3 className="text-[18px] font-extrabold tracking-tight">QuillBytes</h3>
        <p className="text-[13px] text-zinc-300 mt-1 leading-relaxed">
          Low-Cost Document Studio &amp; School Paper Digitization AI
        </p>
        <div className="mt-3.5 pt-3 border-t border-zinc-700/60 flex items-center justify-between text-[12px]">
          <span className="text-zinc-400">Created &amp; Engineered by</span>
          <span className="font-bold text-white bg-zinc-700/60 px-2.5 py-1 rounded-lg">
            Syed Shah Bajid
          </span>
        </div>
      </div>

      {/* The Mission & Purpose */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-2.5">
        <h4 className="text-[13.5px] font-bold text-zinc-900 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-emerald-600" />
          The Science Fair Mission: Solving Paper Digitization Costs
        </h4>
        <p className="text-[12.5px] text-zinc-600 leading-relaxed">
          Built by <strong>Syed Shah Bajid</strong> specifically for the <strong>Gulberg Town Science Fair 2026</strong> as a practical, high-impact technological solution to eliminate the staggering costs and delays of paper digitizing in schools, colleges, and tuition academies.
        </p>
        <p className="text-[12.5px] text-zinc-600 leading-relaxed">
          Every examination cycle, schools across Pakistan spend thousands of rupees on manual DTP typesetting, photocopying, and re-drafting past papers. When physical handwritten test drafts or teacher notes are lost or damaged, digitizing them typically requires expensive scanning suites or commercial OCR that fails miserably on Urdu Nastaliq and bilingual math/science exams.
        </p>
      </div>

      {/* Solution Highlights */}
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 space-y-2 text-[12px] text-zinc-700">
        <h4 className="text-[13px] font-bold text-zinc-900">Key Engineering Innovations</h4>
        <div className="space-y-1.5 leading-relaxed">
          <p>
            • <strong>Zero-Cost Visual OCR:</strong> Turns handwritten examination drafts, question banks, and smartphone photos directly into structured, printable A4 master documents.
          </p>
          <p>
            • <strong>Bilingual Nastaliq &amp; Board Standards:</strong> Native Arabic/Urdu typography (Lateef &amp; Amiri) alongside English, calibrated for BSEK, FBISE, Punjab, and Cambridge boards.
          </p>
          <p>
            • <strong>Interactive Voice Pen:</strong> Real-time audio dictation and conversational editing allowing teachers to adjust question marks, rubrics, and sections hands-free.
          </p>
          <p>
            • <strong>Offline-First Resilience:</strong> Works smoothly even with intermittent school internet via PWA local caching, with Firebase cloud backup when online.
          </p>
        </div>
      </div>

      {/* Recognition Footer */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-[12px] text-emerald-950 flex items-start gap-2.5">
        <School className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        <div>
          <p className="font-bold">Gulberg Town Science Fair 2026 Entry</p>
          <p className="text-[11.5px] text-emerald-800 mt-0.5">
            Presented by <strong>Syed Shah Bajid</strong> under the Educational Technology &amp; Low-Cost Digital Inclusion category.
          </p>
        </div>
      </div>
    </section>
  );

  const SECTION_DEFS: {
    id: Tab;
    label: string;
    icon: typeof UserRound;
    hint: () => string;
  }[] = [
    { id: "account", label: "Account", icon: ShieldCheck, hint: () => accountHint },
    { id: "profile", label: "Profile", icon: UserRound, hint: () => profileHint },
    { id: "memory", label: "Memory", icon: Brain, hint: () => memoryHint },
    { id: "voice", label: "Voice", icon: Volume2, hint: () => voiceHint },
    { id: "backup", label: "Backup", icon: Download, hint: () => backupHint },
    { id: "models", label: "Models", icon: BrainCircuit, hint: () => modelsHint },
    { id: "about", label: "About", icon: School, hint: () => "Syed Shah Bajid" },
  ];

  const PANE: Record<Tab, React.ReactNode> = {
    account: accountPane,
    profile: profilePane,
    memory: memoryPane,
    voice: voicePane,
    backup: backupPane,
    models: modelsPane,
    about: aboutPane,
  };

  const PANE_LABEL: Record<Tab, string> = {
    account: "Account",
    profile: "Profile",
    memory: "Memory",
    voice: "Voice",
    backup: "Backup",
    models: "Models",
    about: "About",
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in cursor-default"
        onClick={close}
        aria-label="Close settings"
        tabIndex={-1}
      />
      <div
        className="relative w-full sm:max-w-2xl h-[86vh] sm:h-[72vh] flex flex-col sm:flex-row rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in overflow-hidden"
        style={{ scrollbarWidth: "thin" }}
      >
        <nav
          className="hidden sm:flex sm:flex-col w-[210px] shrink-0 border-r border-zinc-100 bg-zinc-50/60 py-3 px-2 overflow-y-auto"
          aria-label="Settings sections"
        >
          <p className="px-3 pt-1 pb-2 text-[15px] font-bold text-zinc-900">Settings</p>
          {SECTION_DEFS.map(({ id, label, icon: Icon, hint }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={tab === id ? "true" : undefined}
              className={`w-full min-h-[44px] px-3 rounded-xl text-left flex items-center gap-2.5 transition cursor-pointer ${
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

        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="sm:hidden sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-zinc-100 px-3 py-2.5 flex items-center gap-2">
            {tab !== null ? (
              <button
                type="button"
                onClick={() => setTab(null)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                aria-label="Back to settings"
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
              type="button"
              onClick={close}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
              aria-label="Close settings"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>

          <div className="hidden sm:flex items-center justify-between px-5 pt-4 pb-1">
            <h2 className="text-[15px] font-bold text-zinc-900">
              {tab === null ? "Settings" : PANE_LABEL[tab]}
            </h2>
            <button
              type="button"
              onClick={close}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition cursor-pointer"
              aria-label="Close settings"
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>

          <div
            ref={paneScrollRef}
            className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-4 sm:px-6 py-4"
            style={{ scrollbarWidth: "thin" }}
          >
            {tab === null ? (
              <ul className="divide-y divide-zinc-100 -mx-1" role="tablist" aria-label="Settings sections">
                {SECTION_DEFS.map(({ id, label, icon: Icon, hint }) => (
                  <li key={id}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={false}
                      onClick={() => setTab(id)}
                      className="w-full min-h-[56px] px-2.5 py-3 flex items-center gap-3 text-left hover:bg-zinc-50 rounded-xl transition"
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

        {savedFlash && (
          <div className="absolute bottom-3 right-4 sm:bottom-4 sm:right-5 z-10 max-w-[85%] pointer-events-none animate-fade-in">
            <div
              className={`w-fit max-w-full rounded-full text-[11px] font-semibold px-3 py-1.5 shadow-lg text-left ${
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
