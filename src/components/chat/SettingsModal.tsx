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
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Volume2,
  X,
  EyeOff,
  KeyRound,
} from "@/components/icons";
import {
  CHAT_MODELS,
  PAPER_MODELS,
  THINKING_LEVELS,
  getByokKey,
  getProfile,
  onboardingLabel,
  saveProfile,
  setByokKey,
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

export type Tab = "profile" | "aikey" | "models" | "voice" | "memory" | "account" | "backup" | "about";

interface Props {
  open: boolean;
  onClose: () => void;
  initialTab?: Tab;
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

export default function SettingsModal({
  open,
  onClose,
  initialTab,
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
  const [byokInput, setByokInput] = useState("");
  const [byokSavedKey, setByokSavedKey] = useState("");
  const [showKeyText, setShowKeyText] = useState(false);
  const [keyTesting, setKeyTesting] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const paneScrollRef = useRef<HTMLDivElement | null>(null);

  const handleSaveByokKey = () => {
    const trimmed = byokInput.trim();
    if (trimmed && trimmed.length < 20) {
      flashLine("API key kam az kam 20 huroof ki honi chahiye", true);
      return;
    }
    setByokKey(trimmed);
    setByokSavedKey(trimmed);
    setByokInput(trimmed);
    setKeyTestResult(null);
    flashLine(trimmed ? "Gemini key mehfooz ho gayi!" : "Key hata di gayi", false);
  };

  const handleTestByokKey = async () => {
    const candidate = byokInput.trim() || byokSavedKey;
    if (!candidate) {
      setKeyTestResult({ ok: false, message: "Pehle apni Gemini API key darj karein." });
      return;
    }
    setKeyTesting(true);
    setKeyTestResult(null);
    try {
      const res = await fetch("/api/compose/ping/engine", {
        headers: { "x-gemini-key": candidate },
      });
      const data = await res.json();
      if (data.ok) {
        setKeyTestResult({
          ok: true,
          message: `Key bilkul theek kaam kar rahi hai! Engine: ${data.model} (${data.elapsed_ms}ms)`,
        });
      } else {
        setKeyTestResult({
          ok: false,
          message: `Test na-kaam: ${data.error || "Model se jawab nahi mila"}`,
        });
      }
    } catch (e) {
      setKeyTestResult({
        ok: false,
        message: `Network error: ${e instanceof Error ? e.message : "Server se rabta nahi ho saka"}`,
      });
    } finally {
      setKeyTesting(false);
    }
  };

  const handleClearByokKey = () => {
    setByokKey("");
    setByokSavedKey("");
    setByokInput("");
    setKeyTestResult(null);
    flashLine("Gemini key hata di gayi", false);
  };

  useEffect(() => {
    if (!open) return;
    const currentKey = getByokKey();
    setByokSavedKey(currentKey);
    setByokInput(currentKey);
    setKeyTestResult(null);
    setTab(
      initialTab ||
      (typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches
        ? "profile"
        : null)
    );
    setProfSave("idle");
    setMemSave("idle");
    setClearArm(false);
    setSavedFlash(false);
    setAutoSpeakState(getAutoSpeak());
    setVoiceIdState(getVoiceId());
    setSampleVoice(null);
    setBackupCount(localChatCount());
  }, [open, initialTab]);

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

  const flashSaved = (msg = "Mehfooz ho gaya") => {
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
    flashLine("Is browser mein mehfooz karne ki sahulat band hai", true);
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
        flashSaved("Profile save ho gayi ✓");
      })
      .catch(() => {
        setProfSave("error");
        flashLine("Profile save nahi ho saki", true);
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
      flashSaved("Memory update ho gayi ✓");
    } else {
      setMemSave("error");
      flashLine("Memory update nahi ho saki", true);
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
        flashLine("Device ki awaaz par sunaya ja raha hai", true);
        speakBilingual("Assalam-o-Alaikum, awaaz ka namuna chal raha hai.", {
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
    flashSaved(`Awaaz chuni gayi: ${id}`);
  };

  const handleBackup = async () => {
    setBackupBusy(true);
    try {
      const n = await downloadBackup();
      flashLine(`${n} guftagu backup ho gayi`, false, 3400);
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
        flashLine("Yeh backup file durust nahi lagti", true);
      } else if (r.error === "unreadable") {
        flashLine("Yeh file parhi nahi ja saki", true);
      } else if (r.imported === 0) {
        flashLine("Backup mein koi nayi guftagu nahi mili", false);
      } else {
        flashLine(
          `${r.imported} guftagu wapis aa gayi`,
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
  }, [open]);

  if (!open) return null;

  const accountHint = authUser?.email || "Account link nahi hai";
  const profileHint = profile.name.trim() || "Optional";
  const backupHint = `${backupCount} saved chats`;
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
  const memoryHint = memoryFactCount > 0 ? `${memoryFactCount} details saved` : "Abhi khali hai";
  const voiceGender: VoiceGender = genderOfVoiceId(voiceId);
  const voiceHint = `${voiceId} · ${autoSpeak ? "Auto-speak On" : "Button dabane par"}`;
  const aikeyHint = byokSavedKey ? "Personal Key Active" : "Server Default";

  const aikeyPane = (
    <section aria-label="AI Key (BYOK)" role="tabpanel" className="space-y-4">
      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0 mt-0.5">
            <KeyRound className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-bold text-zinc-900">
              Personal Gemini API Key (BYOK)
            </h3>
            <p className="text-[12.5px] text-zinc-600 mt-1 leading-relaxed">
              Apni zati Gemini API key lagayein. Agar server par quota khatam ho jaye ya 1008 leaked key ka masla aaye, to aap ki apni key se tamam papers aur voice foran chal parenge.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3">
        <label htmlFor="byok-key-input" className="block text-[12px] font-bold text-zinc-800">
          Google Gemini API Key
        </label>
        <div className="relative">
          <input
            id="byok-key-input"
            type={showKeyText ? "text" : "password"}
            value={byokInput}
            onChange={(e) => setByokInput(e.target.value)}
            placeholder="AIzaSy... ya AQ...."
            className="w-full min-h-[46px] rounded-xl border border-zinc-300 bg-white pl-3.5 pr-11 py-2 text-[13px] font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900 focus:border-transparent transition"
            autoComplete="off"
            spellCheck="false"
          />
          <button
            type="button"
            onClick={() => setShowKeyText((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 transition cursor-pointer"
            aria-label={showKeyText ? "Key chupayein" : "Key dikhayein"}
          >
            {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleSaveByokKey}
            className="min-h-[44px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-bold transition flex items-center gap-2 cursor-pointer shadow-xs"
          >
            <Check className="w-4 h-4" />
            Key Save Karein
          </button>

          <button
            type="button"
            onClick={handleTestByokKey}
            disabled={keyTesting}
            className="min-h-[44px] px-4 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-bold transition flex items-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            {keyTesting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-emerald-600" />}
            {keyTesting ? "Testing…" : "Key Test Karein"}
          </button>

          {byokSavedKey && (
            <button
              type="button"
              onClick={handleClearByokKey}
              className="min-h-[44px] px-3.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[13px] font-bold transition cursor-pointer ml-auto"
            >
              Key Mitayein
            </button>
          )}
        </div>

        {keyTestResult && (
          <div
            className={`rounded-xl p-3 text-[12px] leading-relaxed border ${
              keyTestResult.ok
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-red-50 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold mb-0.5">
              {keyTestResult.ok ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Key Kamyab Rahi</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="w-4 h-4 text-red-600" />
                  <span>Key Test Mein Masla Aaya</span>
                </>
              )}
            </div>
            <p>{keyTestResult.message}</p>
          </div>
        )}

        <div className="pt-2 border-t border-zinc-100 flex items-center justify-between text-[11.5px] text-zinc-500">
          <span>
            {byokSavedKey ? (
              <span className="text-emerald-700 font-bold flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Aap ki zati key active hai
              </span>
            ) : (
              <span>Filhal server ki default key istemal ho rahi hai</span>
            )}
          </span>
          <span className="font-mono text-[11px] text-zinc-400">Browser Safe (Private)</span>
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-200 bg-zinc-50/80 p-4 space-y-2">
        <h4 className="text-[13px] font-bold text-zinc-900 flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-emerald-600" />
          Free Google Gemini API Key lene ka aasan tareeqa:
        </h4>
        <ol className="text-[12px] text-zinc-600 space-y-1 list-decimal list-inside leading-relaxed">
          <li>
            Google AI Studio kholiye:{" "}
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-700 font-bold hover:underline inline-flex items-center gap-0.5"
            >
              aistudio.google.com/app/apikey <ExternalLink className="w-3 h-3" />
            </a>
          </li>
          <li>Apne Google account se sign-in kar ke <strong>&quot;Create API key&quot;</strong> dabayein.</li>
          <li>Key copy kar ke upar wale box mein paste karein aur <strong>&quot;Key Save Karein&quot;</strong> dabayein.</li>
        </ol>
      </div>
    </section>
  );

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
                <p className="text-[15px] font-bold text-zinc-900 truncate">
                  {authUser.displayName || "Google Account"}
                </p>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                  <Check className="w-3 h-3" /> Jora hua
                </span>
              </div>
              <p className="text-[12.5px] text-zinc-600 truncate">{authUser.email}</p>
              <p className="text-[12px] font-medium text-emerald-700 mt-1">
                {cloudPapersCount} papers cloud par save hain
                {lastSyncedAt ? " · Synced" : ""}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-bold text-zinc-900">Google Account se Save Karein</p>
              <p className="text-[13px] text-zinc-600 mt-0.5 leading-snug">
                Apna Google account link karein taake papers, school ka naam aur settings har phone ya computer par safe rahein.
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
            <span>Sign-in ki Ittila</span>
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
                className="min-h-[46px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[13px] font-bold flex items-center gap-2 transition disabled:opacity-60 cursor-pointer shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ${cloudSyncing ? "animate-spin" : ""}`} />
                {cloudSyncing ? "Sync ho raha hai…" : "Papers Sync Karein"}
              </button>
            )}
            {onGoogleSignOut && (
              <button
                type="button"
                onClick={onGoogleSignOut}
                disabled={authBusy}
                className="min-h-[46px] px-4 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-bold transition disabled:opacity-60 cursor-pointer"
              >
                Sign out (Bahar niklein)
              </button>
            )}
          </>
        ) : (
          onGoogleSignIn && (
            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={authBusy}
              className="min-h-[46px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13.5px] font-bold flex items-center gap-2.5 transition disabled:opacity-60 cursor-pointer shadow-sm"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              )}
              {authBusy ? "Google khul raha hai…" : "Google se Sign in karein"}
            </button>
          )
        )}
      </div>

      {/* Cloud Vault & Privacy Protection Card */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-2.5 shadow-xs">
        <h4 className="text-[13.5px] font-bold text-zinc-900 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          Mehfooz Cloud &amp; Local Storage
        </h4>
        <p className="text-[12.5px] text-zinc-600 leading-relaxed">
          QuillBytes aap ke imtehani papers ko aap ke browser ke Local Vault mein bilkul mehfooz rakhta hai. Google sign-in karne se aap ke papers dusre devices par bhi auto-sync ho jate hain.
        </p>
        <div className="pt-2 border-t border-zinc-100 flex items-center justify-between text-[11.5px] text-zinc-500">
          <span>Local Vault: <strong className="text-zinc-700">quillbytes-vault</strong></span>
          <span className="text-emerald-700 font-medium">✓ Offline Ready</span>
        </div>
      </div>
    </section>
  );

  const profilePane = (
    <section aria-label="Profile" role="tabpanel">
      <p className="text-[13px] leading-relaxed text-zinc-600 mb-3">
        Aap ka naam aur school ka naam har naye paper ke header mein khud lag jata hai.
      </p>
      <div className="space-y-3">
        <div>
          <label htmlFor="sd-prof-name" className="block text-[12px] font-bold text-zinc-700 mb-1">
            Aap ka Naam
          </label>
          <input
            id="sd-prof-name"
            className={inputCls}
            placeholder="Masalan: Ustad Ahmad Ali"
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
          <label htmlFor="sd-prof-school" className="block text-[12px] font-bold text-zinc-700 mb-1">
            School ya Academy ka Naam
          </label>
          <input
            id="sd-prof-school"
            className={inputCls}
            placeholder="Masalan: Govt. High School Gulberg"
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
            className="min-h-[46px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[13.5px] font-bold transition flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            aria-label="Changes save karein"
          >
            {profSave === "saving" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save karein
          </button>
          {profSave === "saved" && (
            <span className="text-[13px] font-bold text-emerald-700 flex items-center gap-1" role="status">
              <CheckCircle2 className="w-4 h-4" />
              Save ho gaya
            </span>
          )}
          {profSave === "error" && (
            <span className="text-[13px] font-bold text-red-700" role="alert">
              Save nahi ho saka
            </span>
          )}
        </div>
        {onRedoProfile && (
          <button
            type="button"
            onClick={onRedoProfile}
            className="min-h-[46px] w-full rounded-xl text-zinc-800 hover:text-zinc-900 hover:bg-zinc-50 text-[13px] font-semibold transition flex items-center justify-center gap-2 border border-zinc-200 mt-1 cursor-pointer"
          >
            <UserRound className="w-4 h-4 text-zinc-600" />
            Quick Setup Dobara Karein
          </button>
        )}

        <button
          type="button"
          onClick={() => setTab("voice")}
          className="min-h-[48px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition cursor-pointer"
        >
          <Volume2 className="w-4 h-4 text-zinc-600 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold text-zinc-800 leading-tight">
              Awaaz — {voiceId} ({voiceGender === "male" ? "Mardana" : "Zanana"})
            </span>
            <span className="block text-[12px] text-zinc-600 leading-tight mt-px">
              Bol kar sunane wali awaaz chunein
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setTab("aikey")}
          className="min-h-[48px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition cursor-pointer"
        >
          <KeyRound className="w-4 h-4 text-zinc-600 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold text-zinc-800 leading-tight">
              AI Key — {byokSavedKey ? "Personal Key Active" : "Server Default"}
            </span>
            <span className="block text-[12px] text-zinc-600 leading-tight mt-px">
              Apni Google Gemini API key set ya tabdeel karein
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
        </button>
      </div>
    </section>
  );

  const voicePane = (
    <section aria-label="Awaaz (Voice)" role="tabpanel">
      <p className="text-[13px] leading-relaxed text-zinc-600 mb-3">
        Baat-cheet aur paper parh kar sunane ke liye pasandeeda awaaz chunein.
      </p>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Awaaz ki qisam">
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
              className={`min-h-[48px] rounded-xl border text-[13.5px] font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
                  : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
              }`}
            >
              <UserRound className="w-4 h-4 shrink-0" />
              {g === "male" ? "Mardana Awaaz" : "Zanana Awaaz"}
            </button>
          );
        })}
      </div>

      <div className="mt-2.5 space-y-1.5" role="radiogroup" aria-label="Awaaz ke options">
        {GEMINI_VOICES.map((v) => {
          const selected = voiceId === v.id;
          const busy = sampleVoice === v.id;
          const pickCls = selected
            ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
            : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50";
          return (
            <div key={v.id} className="flex items-stretch gap-1.5">
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => pickVoice(v.id)}
                className={`min-h-[48px] flex-1 min-w-0 rounded-xl border px-3 py-1.5 text-left transition flex flex-col justify-center cursor-pointer ${pickCls}`}
              >
                <span className="text-[13.5px] font-bold leading-tight truncate">
                  {v.id} · {v.gender === "male" ? "Mardana" : "Zanana"}
                </span>
                <span
                  className={`text-[12px] leading-tight mt-0.5 truncate ${
                    selected ? "text-zinc-200" : "text-zinc-600"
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
                title="Awaaz sun kar dekhein"
                aria-label={`${v.id} ki awaaz sunein`}
              >
                <PlayCircle className="w-5 h-5 shrink-0" />
              </button>
            </div>
          );
        })}
      </div>

      <div className="pt-3 mt-3 border-t border-zinc-100">
        <label className="flex items-center justify-between gap-3 min-h-[46px] cursor-pointer select-none">
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold text-zinc-900 leading-tight">
              Khud parh kar sunayen (Auto-speak)
            </span>
            <span className="block text-[12px] text-zinc-600 leading-tight mt-0.5">
              Jawab aane par AI khud awaaz mein parh kar sunaye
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
                flashSaved(on ? "Khud bolna chalu ho gaya" : "Khud bolna band ho gaya");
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
          className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-700 flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <FileJson className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-bold text-zinc-900 leading-tight">
            {backupCount} saved chats
          </p>
          <p className="text-[12px] text-zinc-600 leading-tight mt-0.5">
            Apne sabhi papers ki backup file save karein ya purani file se wapis layein
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => void handleBackup()}
          disabled={backupBusy || backupCount === 0}
          className="min-h-[46px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.98] disabled:opacity-50 text-white text-[13.5px] font-bold transition flex items-center gap-2 cursor-pointer"
        >
          {backupBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="w-4 h-4" aria-hidden="true" />
          )}
          Backup File Save Karein
        </button>

        <label
          className={`min-h-[46px] px-4 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 text-[13.5px] font-bold transition flex items-center gap-2 cursor-pointer ${
            restoreBusy ? "opacity-60 pointer-events-none" : ""
          }`}
        >
          {restoreBusy ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="w-4 h-4" aria-hidden="true" />
          )}
          Backup File Wapis Layein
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
    <section aria-label="AI Model" role="tabpanel">
      <p className="text-[13px] leading-relaxed text-zinc-600 mb-3">
        Paper likhne, chat karne aur thinking depth ke liye apna AI model chunein.
      </p>

      <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="block min-w-0">
            <span className="block text-[12px] font-semibold text-zinc-700 pb-1">
              Paper Model
            </span>
            <select
              value={paperModel ?? ""}
              onChange={(e) => {
                onPaperModelChange?.(e.target.value);
                flashSaved("Paper model change ho gaya");
              }}
              className="w-full h-11 rounded-lg border border-zinc-300 bg-white px-2.5 text-[13px] font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              {PAPER_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="block text-[12px] font-semibold text-zinc-700 pb-1">
              Chat Model
            </span>
            <select
              value={chatModel ?? ""}
              onChange={(e) => {
                onChatModelChange?.(e.target.value);
                flashSaved("Chat model change ho gaya");
              }}
              className="w-full h-11 rounded-lg border border-zinc-300 bg-white px-2.5 text-[13px] font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              {CHAT_MODELS.map((m) => (
                <option key={m.id} value={m.id} title={m.desc}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="block text-[12px] font-semibold text-zinc-700 pb-1">
              Thinking Level
            </span>
            <select
              value={thinkingLevel ?? "auto"}
              onChange={(e) => {
                onThinkingLevelChange?.(e.target.value);
                flashSaved("Thinking level change ho gaya");
              }}
              className="w-full h-11 rounded-lg border border-zinc-300 bg-white px-2.5 text-[13px] font-semibold text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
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
        flashSaved("Memory clear ho gayi");
      } else {
        flashLine("Memory clear nahi ho saki", true);
      }
    } finally {
      setClearBusy(false);
      setClearArm(false);
    }
  };

  const memoryPane = (
    <section className="space-y-3" aria-label="Saved Memory">
      <div>
        <p className="text-[13px] text-zinc-600 leading-relaxed">
          Yeh details har naye paper mein khud lag jati hain. Aap jab chahein message mein bhi change kar sakte hain.
        </p>
      </div>

      {/* Inline editable defaults */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[12px] font-semibold text-zinc-700 mb-1">Class</label>
          <input
            className={inputCls}
            placeholder="Jaise: Class 9"
            value={memClass}
            onChange={(e) => setMemClass(e.target.value)}
            maxLength={60}
          />
        </div>
        <div>
          <label className="block text-[12px] font-semibold text-zinc-700 mb-1">Board</label>
          <input
            className={inputCls}
            placeholder="Jaise: BSEK / Lahore Board"
            value={memBoard}
            onChange={(e) => setMemBoard(e.target.value)}
            maxLength={80}
          />
        </div>
        <div>
          <label className="block text-[12px] font-semibold text-zinc-700 mb-1">Language (Medium)</label>
          <select
            className={inputCls}
            value={memMedium}
            onChange={(e) => setMemMedium(e.target.value)}
          >
            <option value="">Auto</option>
            <option value="english">English Medium</option>
            <option value="urdu">Urdu Medium</option>
            <option value="sindhi">Sindhi Medium</option>
          </select>
        </div>
        <div>
          <label className="block text-[12px] font-semibold text-zinc-700 mb-1">Subjects</label>
          <input
            className={inputCls}
            placeholder="Jaise: Islamiat, Urdu, Science"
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
          className="min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[13px] font-bold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer"
        >
          {memSave === "saving" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
          Memory Save Karein
        </button>

        <Link
          href="/memory"
          onClick={close}
          className="min-h-[44px] px-3.5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold flex items-center gap-1.5 transition"
        >
          <Database className="w-3.5 h-3.5 text-zinc-600" />
          Saved Rules Dekhein
        </Link>

        {(memoryFactCount > 0 || activeContextRows.length > 0) && (
          <button
            type="button"
            onClick={() => void handleClearMemory()}
            disabled={clearBusy}
            className={`min-h-[44px] px-3.5 rounded-xl border text-[13px] font-bold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer ${
              clearArm
                ? "border-red-600 bg-red-600 text-white hover:bg-red-700"
                : "border-red-200 bg-white text-red-700 hover:bg-red-50"
            }`}
          >
            {clearBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {clearArm ? "Haan, Clear Karein" : "Clear Karein"}
          </button>
        )}
      </div>

      {memoryProfile?.role && (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 flex items-center gap-2 text-[13px] text-zinc-800">
          <Layers className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span className="font-semibold">Role:</span>
          <span>{onboardingLabel("role", memoryProfile.role)}</span>
        </div>
      )}

      {activeContextRows.length > 0 && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2.5">
          <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800 mb-1.5">
            Current Chat
          </p>
          <div className="space-y-1">
            {activeContextRows.map(({ label, value, icon: Icon }) => (
              <div key={label} className="flex items-center gap-2 text-[13px] text-zinc-800">
                <Icon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="font-semibold text-zinc-600">{label}:</span>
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
    { id: "aikey", label: "AI Key (BYOK)", icon: KeyRound, hint: () => aikeyHint },
    { id: "models", label: "AI Model", icon: BrainCircuit, hint: () => modelsHint },
    { id: "profile", label: "Profile & School", icon: UserRound, hint: () => profileHint },
    { id: "voice", label: "Voice", icon: Volume2, hint: () => voiceHint },
    { id: "memory", label: "Saved Memory", icon: Brain, hint: () => memoryHint },
    { id: "backup", label: "Backup", icon: Download, hint: () => backupHint },
    { id: "about", label: "About", icon: School, hint: () => "Syed Shah Bajid" },
  ];

  const PANE: Record<Tab, React.ReactNode> = {
    account: accountPane,
    aikey: aikeyPane,
    profile: profilePane,
    memory: memoryPane,
    voice: voicePane,
    backup: backupPane,
    models: modelsPane,
    about: aboutPane,
  };

  const PANE_LABEL: Record<Tab, string> = {
    account: "Account",
    aikey: "AI Key (BYOK)",
    profile: "Profile & School",
    memory: "Saved Memory",
    voice: "Voice",
    backup: "Backup",
    models: "AI Model",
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
        aria-label="Settings band karein"
        tabIndex={-1}
      />
      <div
        className="relative w-full sm:max-w-2xl h-[86vh] sm:h-[72vh] flex flex-col sm:flex-row rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in overflow-hidden"
        style={{ scrollbarWidth: "thin" }}
      >
        <nav
          className="hidden sm:flex sm:flex-col w-[224px] shrink-0 border-r border-zinc-100 bg-zinc-50/60 py-3 px-2 overflow-y-auto"
          aria-label="Settings sections"
        >
          <p className="px-3 pt-1 pb-2 text-[16px] font-bold text-zinc-900">Settings</p>
          {SECTION_DEFS.map(({ id, label, icon: Icon, hint }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-current={tab === id ? "true" : undefined}
              className={`w-full min-h-[46px] px-3 rounded-xl text-left flex items-center gap-2.5 transition cursor-pointer ${
                tab === id ? "bg-zinc-200/80 text-zinc-900" : "text-zinc-700 hover:bg-zinc-100"
              }`}
              aria-label={`${label} settings`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-semibold leading-tight">{label}</span>
                <span className="block text-[11.5px] text-zinc-600 leading-tight truncate mt-px">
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
                className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                aria-label="Wapas Settings par"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
                  <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : (
              <span className="w-11" aria-hidden />
            )}
            <h2 className="flex-1 text-[16px] font-bold text-zinc-900">
              {tab === null ? "Settings" : PANE_LABEL[tab]}
            </h2>
            <button
              type="button"
              onClick={close}
              className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
              aria-label="Settings band karein"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="hidden sm:flex items-center justify-between px-5 pt-4 pb-1">
            <h2 className="text-[16px] font-bold text-zinc-900">
              {tab === null ? "Settings" : PANE_LABEL[tab]}
            </h2>
            <button
              type="button"
              onClick={close}
              className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
              aria-label="Settings band karein"
            >
              <X className="w-5 h-5" />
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
                      className="w-full min-h-[58px] px-2.5 py-3 flex items-center gap-3 text-left hover:bg-zinc-50 rounded-xl transition cursor-pointer"
                    >
                      <span className="w-9 h-9 shrink-0 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center">
                        <Icon className="w-[18px] h-[18px]" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[15px] font-semibold text-zinc-900 leading-tight">
                          {label}
                        </span>
                        <span className="block text-[12.5px] text-zinc-600 leading-tight truncate mt-0.5">
                          {hint()}
                        </span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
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
