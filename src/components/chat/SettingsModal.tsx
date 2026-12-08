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
  VOICE_MODELS,
  CHAT_MODELS,
  PAPER_MODELS,
  THINKING_LEVELS,
  getByokKey,
  getGroqByokKey,
  getProfile,
  onboardingLabel,
  saveProfile,
  setByokKey,
  setGroqByokKey,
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
  voiceModel?: string;
  thinkingLevel?: string;
  voiceShowThoughts?: boolean;
  voiceSmartArgue?: boolean;
  onChatModelChange?: (id: string) => void;
  onPaperModelChange?: (id: string) => void;
  onVoiceModelChange?: (id: string) => void;
  onThinkingLevelChange?: (id: string) => void;
  onVoiceShowThoughtsChange?: (on: boolean) => void;
  onVoiceSmartArgueChange?: (on: boolean) => void;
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
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-500 transition";

const selectCls =
  "w-full h-10 rounded-xl border border-zinc-200 bg-white px-3 text-[13px] font-medium text-zinc-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-500 transition cursor-pointer";

const subHeadingCls = "text-[11px] font-semibold uppercase tracking-wider text-zinc-500";

function ToggleSwitch({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <>
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span
        aria-hidden="true"
        className={`w-10 h-6 rounded-full transition relative shrink-0 ${
          checked ? "bg-emerald-600" : "bg-zinc-300"
        }`}
      >
        <span
          className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-xs transition-all ${
            checked ? "left-[18px]" : "left-0.5"
          }`}
        />
      </span>
    </>
  );
}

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
  voiceModel,
  thinkingLevel,
  voiceShowThoughts = true,
  voiceSmartArgue = true,
  onChatModelChange,
  onPaperModelChange,
  onVoiceModelChange,
  onThinkingLevelChange,
  onVoiceShowThoughtsChange,
  onVoiceSmartArgueChange,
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
  const [groqInput, setGroqInput] = useState("");
  const [groqSavedKey, setGroqSavedKey] = useState("");
  const [showGroqText, setShowGroqText] = useState(false);
  const [groqTesting, setGroqTesting] = useState(false);
  const [groqTestResult, setGroqTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const paneScrollRef = useRef<HTMLDivElement | null>(null);

  const handleSaveByokKey = () => {
    const trimmed = byokInput.trim();
    if (trimmed && trimmed.length < 20) {
      flashLine("Key must be at least 20 characters.", true);
      return;
    }
    setByokKey(trimmed);
    setByokSavedKey(trimmed);
    setByokInput(trimmed);
    setKeyTestResult(null);
    flashLine(trimmed ? "API key saved" : "API key removed", false);
  };

  const handleTestByokKey = async () => {
    const candidate = byokInput.trim() || byokSavedKey;
    if (!candidate) {
      setKeyTestResult({ ok: false, message: "Enter a Gemini API key first." });
      return;
    }
    setKeyTesting(true);
    setKeyTestResult(null);
    try {
      const targetModel =
        typeof window !== "undefined"
          ? window.localStorage.getItem("sd_paper_model") || "auto"
          : "auto";
      const qs =
        targetModel && targetModel !== "auto" && targetModel !== "openai/gpt-oss-120b"
          ? `?model=${encodeURIComponent(targetModel)}`
          : "";
      const res = await fetch(`/api/compose/ping/engine${qs}`, {
        headers: { "x-gemini-key": candidate },
      });
      const data = await res.json();
      if (data.ok) {
        setKeyTestResult({
          ok: true,
          message: `Connected via ${data.model} (${data.elapsed_ms}ms)`,
        });
      } else {
        setKeyTestResult({
          ok: false,
          message: `${data.model ? `[${data.model}] ` : ""}${data.error || "No response from Gemini"}`,
        });
      }
    } catch (e) {
      setKeyTestResult({
        ok: false,
        message: e instanceof Error ? e.message : "Network error",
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
    flashLine("API key removed", false);
  };

  const handleSaveGroqKey = () => {
    const trimmed = groqInput.trim();
    if (trimmed && trimmed.length < 20) {
      flashLine("Groq key must be at least 20 characters.", true);
      return;
    }
    setGroqByokKey(trimmed);
    setGroqSavedKey(trimmed);
    setGroqInput(trimmed);
    setGroqTestResult(null);
    flashLine(trimmed ? "Groq API key saved" : "Groq API key removed", false);
  };

  const handleTestGroqKey = async () => {
    const candidate = groqInput.trim() || groqSavedKey;
    if (!candidate) {
      setGroqTestResult({ ok: false, message: "Enter a Groq API key (gsk_...) first." });
      return;
    }
    setGroqTesting(true);
    setGroqTestResult(null);
    try {
      const res = await fetch(`/api/compose/ping/engine?provider=groq`, {
        headers: { "x-groq-key": candidate },
      });
      const data = await res.json();
      if (data.ok) {
        setGroqTestResult({
          ok: true,
          message: `Connected via ${data.model} (${data.elapsed_ms}ms)`,
        });
      } else {
        setGroqTestResult({
          ok: false,
          message: `${data.model ? `[${data.model}] ` : ""}${data.error || "No response from Groq"}`,
        });
      }
    } catch (e) {
      setGroqTestResult({
        ok: false,
        message: e instanceof Error ? e.message : "Network error",
      });
    } finally {
      setGroqTesting(false);
    }
  };

  const handleClearGroqKey = () => {
    setGroqByokKey("");
    setGroqSavedKey("");
    setGroqInput("");
    setGroqTestResult(null);
    flashLine("Groq API key removed", false);
  };

  useEffect(() => {
    if (!open) return;
    const currentKey = getByokKey();
    setByokSavedKey(currentKey);
    setByokInput(currentKey);
    setKeyTestResult(null);
    const currentGroq = getGroqByokKey();
    setGroqSavedKey(currentGroq);
    setGroqInput(currentGroq);
    setGroqTestResult(null);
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

  const flashSaved = (msg = "Saved") => {
    setFlashMsg(msg);
    setFlashBad(false);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1800);
  };

  const flashLine = (msg: string, bad: boolean, ms = 3000) => {
    setFlashMsg(msg);
    setFlashBad(bad);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), ms);
  };

  const flashSaveFail = () => {
    flashLine("Browser storage is unavailable.", true);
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
      flashSaved("Defaults updated");
    } else {
      setMemSave("error");
      flashLine("Could not update defaults", true);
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
        flashLine("Playing browser fallback voice", true);
        speakBilingual("Assalam-o-Alaikum, voice preview ready.", {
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
      flashLine(`Exported ${n} chats`, false, 3000);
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
        flashLine("Invalid backup file format", true);
      } else if (r.error === "unreadable") {
        flashLine("Could not read file", true);
      } else if (r.imported === 0) {
        flashLine("No new chats found in backup", false);
      } else {
        flashLine(`Restored ${r.imported} chats`, false, 3000);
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

  const accountHint = authUser?.email || "Not connected";
  const profileHint = profile.name.trim() || "Optional";
  const backupHint = `${backupCount} saved`;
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
  const selectedVoiceModelOpt =
    VOICE_MODELS.find((m) => m.id === (voiceModel || "auto")) || VOICE_MODELS[0];
  const selectedPaperModelOpt =
    PAPER_MODELS.find((m) => m.id === (paperModel || "auto")) || PAPER_MODELS[0];
  const selectedChatModelOpt =
    CHAT_MODELS.find((m) => m.id === (chatModel || "auto")) || CHAT_MODELS[0];
  const selectedThinkingOpt =
    THINKING_LEVELS.find((t) => t.id === (thinkingLevel || "auto")) || THINKING_LEVELS[0];

  const voiceHint = `${voiceId} · ${selectedVoiceModelOpt.label}`;
  const aikeyHint =
    byokSavedKey && groqSavedKey
      ? "Gemini + Groq active"
      : groqSavedKey
      ? "Groq (Papers) active"
      : byokSavedKey
      ? "Custom Gemini active"
      : "Server default";

  const aikeyPane = (
    <section aria-label="AI Key (BYOK)" role="tabpanel" className="space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className={subHeadingCls}>Personal Gemini Key</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Stored only in this browser. Overrides the shared server key for chat, papers, and voice.
          </p>
        </div>

        <div className="relative">
          <input
            id="byok-key-input"
            type={showKeyText ? "text" : "password"}
            value={byokInput}
            onChange={(e) => setByokInput(e.target.value)}
            placeholder="AIzaSy... or AQ...."
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 bg-white pl-3.5 pr-10 py-2 text-[13px] font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-500 transition"
            autoComplete="off"
            spellCheck="false"
            aria-label="Google Gemini API Key"
          />
          <button
            type="button"
            onClick={() => setShowKeyText((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 transition cursor-pointer"
            aria-label={showKeyText ? "Hide key" : "Show key"}
          >
            {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveByokKey}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Save Key
          </button>

          <button
            type="button"
            onClick={handleTestByokKey}
            disabled={keyTesting}
            className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold transition flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {keyTesting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 text-emerald-600" />
            )}
            {keyTesting ? "Testing…" : "Test"}
          </button>

          {byokSavedKey && (
            <button
              type="button"
              onClick={handleClearByokKey}
              className="min-h-[40px] px-3 rounded-xl text-red-600 hover:bg-red-50 text-[13px] font-semibold transition cursor-pointer ml-auto"
            >
              Remove
            </button>
          )}
        </div>

        <p className="text-[12px] text-zinc-500">
          {byokSavedKey ? (
            <span className="text-emerald-700 font-medium">Custom key active</span>
          ) : (
            <span>Using server default key</span>
          )}
        </p>

        {keyTestResult && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-[12.5px] border ${
              keyTestResult.ok
                ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                : "bg-red-50/70 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {keyTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
              )}
              <span>{keyTestResult.message}</span>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-3">
        <div>
          <h3 className={subHeadingCls}>Groq Key (Paper Generation Only — GPT-OSS 120B)</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Stored only in this browser. Used exclusively for A4 paper authoring via{" "}
            <span className="font-mono text-zinc-800">openai/gpt-oss-120b</span> (chat, OCR, and voice stay on Gemini).
          </p>
        </div>

        <div className="relative">
          <input
            id="groq-byok-key-input"
            type={showGroqText ? "text" : "password"}
            value={groqInput}
            onChange={(e) => setGroqInput(e.target.value)}
            placeholder="gsk_..."
            className="w-full min-h-[42px] rounded-xl border border-zinc-200 bg-white pl-3.5 pr-10 py-2 text-[13px] font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/35 focus:border-emerald-500 transition"
            autoComplete="off"
            spellCheck="false"
            aria-label="Groq API Key"
          />
          <button
            type="button"
            onClick={() => setShowGroqText((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-zinc-400 hover:text-zinc-700 transition cursor-pointer"
            aria-label={showGroqText ? "Hide Groq key" : "Show Groq key"}
          >
            {showGroqText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveGroqKey}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Save Key
          </button>

          <button
            type="button"
            onClick={handleTestGroqKey}
            disabled={groqTesting}
            className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold transition flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {groqTesting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4 text-emerald-600" />
            )}
            {groqTesting ? "Testing…" : "Test"}
          </button>

          {onPaperModelChange && (
            <button
              type="button"
              onClick={() => {
                onPaperModelChange("openai/gpt-oss-120b");
                flashSaved("Paper Model: Groq GPT-OSS 120B");
              }}
              className={`min-h-[40px] px-3.5 rounded-xl border text-[12.5px] font-semibold transition cursor-pointer ${
                paperModel === "openai/gpt-oss-120b"
                  ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                  : "border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800"
              }`}
            >
              {paperModel === "openai/gpt-oss-120b"
                ? "Active for Papers"
                : "Use GPT-OSS 120B for Papers"}
            </button>
          )}

          {groqSavedKey && (
            <button
              type="button"
              onClick={handleClearGroqKey}
              className="min-h-[40px] px-3 rounded-xl text-red-600 hover:bg-red-50 text-[13px] font-semibold transition cursor-pointer ml-auto"
            >
              Remove
            </button>
          )}
        </div>

        <p className="text-[12px] text-zinc-500">
          {groqSavedKey ? (
            <span className="text-emerald-700 font-medium">
              Groq key active for Papers{paperModel === "openai/gpt-oss-120b" ? " (GPT-OSS 120B selected)" : ""}
            </span>
          ) : (
            <span>Optional — add to generate papers with GPT-OSS 120B</span>
          )}
        </p>

        {groqTestResult && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-[12.5px] border ${
              groqTestResult.ok
                ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                : "bg-red-50/70 border-red-200 text-red-900"
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              {groqTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
              )}
              <span>{groqTestResult.message}</span>
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-2">
        <h3 className={subHeadingCls}>Create a Key</h3>
        <ol className="text-[12.5px] text-zinc-600 space-y-1.5 list-decimal list-inside">
          <li>
            Gemini:{" "}
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-700 font-semibold hover:underline inline-flex items-center gap-0.5"
            >
              Google AI Studio <ExternalLink className="w-3 h-3" />
            </a>{" "}
            — create and copy your Gemini key.
          </li>
          <li>
            Groq (Papers):{" "}
            <a
              href="https://console.groq.com/keys"
              target="_blank"
              rel="noreferrer"
              className="text-emerald-700 font-semibold hover:underline inline-flex items-center gap-0.5"
            >
              Groq Console <ExternalLink className="w-3 h-3" />
            </a>{" "}
            — create and copy your <span className="font-mono">gsk_...</span> key.
          </li>
          <li>Paste above, Save, and click Test to verify.</li>
        </ol>
      </div>
    </section>
  );

  const accountPane = (
    <section aria-label="Account" role="tabpanel" className="space-y-6">
      <div className="space-y-4">
        <h3 className={subHeadingCls}>Google Sync</h3>
        {authUser ? (
          <div className="flex items-center gap-3">
            {authUser.photoURL ? (
              <img
                src={authUser.photoURL}
                alt={authUser.displayName || "Account"}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-full object-cover border border-zinc-200 shrink-0"
              />
            ) : (
              <span className="w-11 h-11 rounded-full bg-zinc-900 text-white text-sm font-bold flex items-center justify-center shrink-0">
                {(authUser.displayName || authUser.email || "U").charAt(0).toUpperCase()}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[14.5px] font-semibold text-zinc-900 truncate">
                {authUser.displayName || "Google Account"}
              </p>
              <p className="text-[12.5px] text-zinc-500 truncate">{authUser.email}</p>
              <p className="text-[12px] text-emerald-700 mt-0.5">
                {cloudPapersCount} cloud papers{lastSyncedAt ? " · Synced" : ""}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-[13px] text-zinc-600">
            Link a Google account to sync papers, school headers, and saved defaults across devices.
          </p>
        )}

        {authError && (
          <div
            className="rounded-xl border border-red-200 bg-red-50/80 px-3.5 py-2.5 text-[12.5px] text-red-900"
            role="alert"
          >
            {authError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {authUser ? (
            <>
              {onSyncCloud && (
                <button
                  type="button"
                  onClick={onSyncCloud}
                  disabled={cloudSyncing || authBusy}
                  className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold flex items-center gap-2 transition disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${cloudSyncing ? "animate-spin" : ""}`} />
                  {cloudSyncing ? "Syncing…" : "Sync Now"}
                </button>
              )}
              {onGoogleSignOut && (
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  disabled={authBusy}
                  className="min-h-[40px] px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold transition disabled:opacity-60 cursor-pointer"
                >
                  Sign Out
                </button>
              )}
            </>
          ) : (
            onGoogleSignIn && (
              <button
                type="button"
                onClick={onGoogleSignIn}
                disabled={authBusy}
                className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold flex items-center gap-2 transition disabled:opacity-60 cursor-pointer"
              >
                {authBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                )}
                {authBusy ? "Connecting…" : "Sign in with Google"}
              </button>
            )
          )}
        </div>
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-1.5">
        <h3 className={subHeadingCls}>Storage</h3>
        <p className="text-[12.5px] text-zinc-600">
          Papers stay saved locally in <span className="font-mono text-zinc-800">quillbytes-vault</span> for offline access and sync to your account when online.
        </p>
      </div>
    </section>
  );

  const profilePane = (
    <section aria-label="Profile" role="tabpanel" className="space-y-6">
      <div className="space-y-3.5">
        <div>
          <h3 className={subHeadingCls}>Paper Header</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Automatically placed on every generated exam or worksheet.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="sd-prof-name" className="block text-[12px] font-medium text-zinc-700 mb-1">
              Teacher Name
            </label>
            <input
              id="sd-prof-name"
              className={inputCls}
              placeholder="e.g. Ahmad Ali"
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
            <label htmlFor="sd-prof-school" className="block text-[12px] font-medium text-zinc-700 mb-1">
              School or Academy
            </label>
            <input
              id="sd-prof-school"
              className={inputCls}
              placeholder="e.g. Govt. High School Gulberg"
              value={profile.school}
              onChange={(e) => {
                setProfile((p) => ({ ...p, school: e.target.value }));
                setDirty(true);
              }}
              maxLength={120}
              autoComplete="organization"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleSaveProfile}
            disabled={profSave === "saving"}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold transition flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            aria-label="Save profile"
          >
            {profSave === "saving" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save
          </button>
          {profSave === "saved" && (
            <span className="text-[12.5px] font-medium text-emerald-700 flex items-center gap-1" role="status">
              <CheckCircle2 className="w-4 h-4" />
              Saved
            </span>
          )}
          {profSave === "error" && (
            <span className="text-[12.5px] font-medium text-red-700" role="alert">
              Could not save
            </span>
          )}
        </div>
      </div>

      {onRedoProfile && (
        <div className="border-t border-zinc-200/80 pt-5 space-y-2.5">
          <h3 className={subHeadingCls}>Onboarding</h3>
          <p className="text-[12.5px] text-zinc-600">
            Re-run the short setup flow to reset role, default language, and institution name.
          </p>
          <button
            type="button"
            onClick={onRedoProfile}
            className="min-h-[40px] px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold transition inline-flex items-center gap-2 cursor-pointer"
          >
            <UserRound className="w-4 h-4 text-zinc-600" />
            Restart Quick Setup
          </button>
        </div>
      )}
    </section>
  );

  const voicePane = (
    <section aria-label="Voice" role="tabpanel" className="space-y-6">
      {/* Sub-section 1: Live Voice Model & Intelligence */}
      <div className="space-y-3.5">
        <div>
          <h3 className={subHeadingCls}>Live Engine &amp; Reasoning</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Configure the real-time Gemini Live model, reasoning stream, and Smart Argue checks.
          </p>
        </div>

        <label className="block">
          <span className="block text-[12px] font-medium text-zinc-700 mb-1">
            Voice Gemini Model
          </span>
          <select
            value={voiceModel ?? "auto"}
            onChange={(e) => {
              onVoiceModelChange?.(e.target.value);
              flashSaved("Voice model updated");
            }}
            className={selectCls}
            aria-label="Voice Gemini Model"
          >
            {VOICE_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="block text-[11.5px] text-zinc-500 mt-1">
            {selectedVoiceModelOpt.desc}
          </span>
        </label>

        <div className="space-y-2 pt-1">
          <label className="flex items-center justify-between gap-3 py-1.5 cursor-pointer select-none">
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-zinc-900 leading-tight">
                Live Response Thinking
              </span>
              <span className="block text-[12px] text-zinc-500 mt-0.5">
                Use dynamic reasoning depth and display live thought notes during voice calls
              </span>
            </span>
            <ToggleSwitch
              checked={voiceShowThoughts}
              onChange={(on) => {
                onVoiceShowThoughtsChange?.(on);
                flashSaved(on ? "Response thinking enabled" : "Response thinking hidden");
              }}
            />
          </label>

          <label className="flex items-center justify-between gap-3 py-1.5 cursor-pointer select-none">
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-zinc-900 leading-tight">
                Smart Argue &amp; Context Discovery
              </span>
              <span className="block text-[12px] text-zinc-500 mt-0.5">
                Challenge subtle marks, timing, or syllabus flaws and ask targeted questions to save your setup
              </span>
            </span>
            <ToggleSwitch
              checked={voiceSmartArgue}
              onChange={(on) => {
                onVoiceSmartArgueChange?.(on);
                flashSaved(on ? "Smart Argue enabled" : "Smart Argue disabled");
              }}
            />
          </label>
        </div>
      </div>

      {/* Sub-section 2: Speaker Voice */}
      <div className="border-t border-zinc-200/80 pt-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className={subHeadingCls}>Speaker Voice</h3>
          <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 bg-zinc-50" role="radiogroup" aria-label="Voice gender">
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
                  className={`px-2.5 py-1 rounded-md text-[12px] font-semibold transition cursor-pointer ${
                    selected
                      ? "bg-white text-zinc-900 shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {g === "male" ? "Male" : "Female"}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5" role="radiogroup" aria-label="Voice options">
          {GEMINI_VOICES.map((v) => {
            const selected = voiceId === v.id;
            const busy = sampleVoice === v.id;
            return (
              <div key={v.id} className="flex items-stretch gap-1.5">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => pickVoice(v.id)}
                  className={`min-h-[44px] flex-1 min-w-0 rounded-xl border px-3 py-1.5 text-left transition flex flex-col justify-center cursor-pointer ${
                    selected
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
                  }`}
                >
                  <span className="text-[13px] font-semibold leading-tight truncate">
                    {v.id} · {v.gender === "male" ? "Male" : "Female"}
                  </span>
                  <span
                    className={`text-[11.5px] leading-tight mt-0.5 truncate ${
                      selected ? "text-zinc-300" : "text-zinc-500"
                    }`}
                  >
                    {v.note}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSample(v.id)}
                  className={`w-11 shrink-0 rounded-xl border transition flex items-center justify-center cursor-pointer ${
                    busy
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                  }`}
                  title="Preview voice"
                  aria-label={`Preview ${v.id}`}
                >
                  <PlayCircle className="w-4 h-4 shrink-0" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sub-section 3: Read Aloud */}
      <div className="border-t border-zinc-200/80 pt-5">
        <h3 className={`${subHeadingCls} mb-2`}>Playback</h3>
        <label className="flex items-center justify-between gap-3 py-1 cursor-pointer select-none">
          <span className="min-w-0">
            <span className="block text-[13px] font-semibold text-zinc-900 leading-tight">
              Auto-speak chat replies
            </span>
            <span className="block text-[12px] text-zinc-500 mt-0.5">
              Read assistant messages aloud automatically after each reply
            </span>
          </span>
          <ToggleSwitch
            checked={autoSpeak}
            onChange={(on) => {
              setAutoSpeakState(on);
              if (setAutoSpeak(on)) {
                if (!on) stopSpeaking();
                flashSaved(on ? "Auto-speak enabled" : "Auto-speak off");
              } else {
                flashSaveFail();
              }
            }}
          />
        </label>
      </div>
    </section>
  );

  const backupPane = (
    <section aria-label="Backup" role="tabpanel" className="space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className={subHeadingCls}>Local Archive</h3>
          <p className="text-[13px] text-zinc-700 mt-1 font-medium tabular-nums">
            {backupCount} saved chats on this device
          </p>
          <p className="text-[12px] text-zinc-500 mt-0.5">
            Export all conversations and papers as JSON, or restore an existing backup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleBackup()}
            disabled={backupBusy || backupCount === 0}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-[13px] font-semibold transition flex items-center gap-2 cursor-pointer"
          >
            {backupBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4" aria-hidden="true" />
            )}
            Export Backup
          </button>

          <label
            className={`min-h-[40px] px-4 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold transition flex items-center gap-2 cursor-pointer ${
              restoreBusy ? "opacity-60 pointer-events-none" : ""
            }`}
          >
            {restoreBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="w-4 h-4" aria-hidden="true" />
            )}
            Restore Backup
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => void handleRestore(e)}
            />
          </label>
        </div>
      </div>
    </section>
  );

  const modelsPane = (
    <section aria-label="AI Model" role="tabpanel" className="space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className={subHeadingCls}>Text &amp; Document Engines</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Select models for paper authoring, OCR digitization, and chat orchestration.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block min-w-0">
            <span className="block text-[12px] font-medium text-zinc-700 mb-1">
              Paper Model
            </span>
            <select
              value={paperModel ?? "auto"}
              onChange={(e) => {
                onPaperModelChange?.(e.target.value);
                flashSaved("Paper model updated");
              }}
              className={selectCls}
            >
              {PAPER_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <span className="block text-[11.5px] text-zinc-500 mt-1 truncate">
              {selectedPaperModelOpt.desc}
            </span>
          </label>

          <label className="block min-w-0">
            <span className="block text-[12px] font-medium text-zinc-700 mb-1">
              Chat Model
            </span>
            <select
              value={chatModel ?? "auto"}
              onChange={(e) => {
                onChatModelChange?.(e.target.value);
                flashSaved("Chat model updated");
              }}
              className={selectCls}
            >
              {CHAT_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <span className="block text-[11.5px] text-zinc-500 mt-1 truncate">
              {selectedChatModelOpt.desc}
            </span>
          </label>
        </div>
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-3">
        <div>
          <h3 className={subHeadingCls}>Voice Live Engine</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Choose the Gemini Live model used for real-time voice sessions and tool calling.
          </p>
        </div>

        <label className="block min-w-0">
          <span className="block text-[12px] font-medium text-zinc-700 mb-1">
            Voice Gemini Model
          </span>
          <select
            value={voiceModel ?? "auto"}
            onChange={(e) => {
              onVoiceModelChange?.(e.target.value);
              flashSaved("Voice model updated");
            }}
            className={selectCls}
          >
            {VOICE_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <span className="block text-[11.5px] text-zinc-500 mt-1">
            {selectedVoiceModelOpt.desc}
          </span>
        </label>
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-3">
        <div>
          <h3 className={subHeadingCls}>Reasoning Depth</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Shared thinking calibration across papers, chat, and thinking-capable Voice models.
          </p>
        </div>

        <label className="block min-w-0">
          <span className="block text-[12px] font-medium text-zinc-700 mb-1">
            Thinking Level
          </span>
          <select
            value={thinkingLevel ?? "auto"}
            onChange={(e) => {
              onThinkingLevelChange?.(e.target.value);
              flashSaved("Thinking level updated");
            }}
            className={selectCls}
          >
            {THINKING_LEVELS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <span className="block text-[11.5px] text-zinc-500 mt-1">
            {selectedThinkingOpt.desc}
          </span>
        </label>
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
    <section className="space-y-6" aria-label="Saved Memory">
      <div className="space-y-3.5">
        <div>
          <h3 className={subHeadingCls}>Teaching Defaults</h3>
          <p className="text-[12.5px] text-zinc-600 mt-1">
            Pre-filled on new papers and updated automatically when Quill learns from your chat or voice calls.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] font-medium text-zinc-700 mb-1">Class</label>
            <input
              className={inputCls}
              placeholder="e.g. Class 9"
              value={memClass}
              onChange={(e) => setMemClass(e.target.value)}
              maxLength={60}
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-700 mb-1">Board</label>
            <input
              className={inputCls}
              placeholder="e.g. BSEK / FBISE"
              value={memBoard}
              onChange={(e) => setMemBoard(e.target.value)}
              maxLength={80}
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-700 mb-1">Medium</label>
            <select
              className={selectCls}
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
            <label className="block text-[12px] font-medium text-zinc-700 mb-1">Subjects</label>
            <input
              className={inputCls}
              placeholder="e.g. Islamiat, Physics"
              value={memSubjects}
              onChange={(e) => setMemSubjects(e.target.value)}
              maxLength={140}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => void handleSaveMemoryFields()}
            disabled={memSave === "saving"}
            className="min-h-[40px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-[13px] font-semibold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer"
          >
            {memSave === "saving" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            Save Defaults
          </button>

          <Link
            href="/memory"
            onClick={close}
            className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-[13px] font-semibold flex items-center gap-1.5 transition"
          >
            <Database className="w-3.5 h-3.5 text-zinc-600" />
            Saved Rules
          </Link>

          {(memoryFactCount > 0 || activeContextRows.length > 0) && (
            <button
              type="button"
              onClick={() => void handleClearMemory()}
              disabled={clearBusy}
              className={`min-h-[40px] px-3.5 rounded-xl text-[13px] font-semibold flex items-center gap-1.5 transition disabled:opacity-60 cursor-pointer ml-auto ${
                clearArm
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : "text-red-600 hover:bg-red-50"
              }`}
            >
              {clearBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {clearArm ? "Confirm Clear" : "Clear"}
            </button>
          )}
        </div>
      </div>

      {(memoryProfile?.role || activeContextRows.length > 0) && (
        <div className="border-t border-zinc-200/80 pt-5 space-y-2">
          <h3 className={subHeadingCls}>Active Session Context</h3>
          <div className="space-y-1.5 text-[13px] text-zinc-800">
            {memoryProfile?.role && (
              <div className="flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span className="text-zinc-500">Role:</span>
                <span className="font-medium">{onboardingLabel("role", memoryProfile.role)}</span>
              </div>
            )}
            {activeContextRows.map(({ label, value, icon: Icon }) => (
              <div key={label} className="flex items-center gap-2">
                <Icon className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="text-zinc-500">{label}:</span>
                <span className="font-medium truncate">{value}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );

  const aboutPane = (
    <section aria-label="About" role="tabpanel" className="space-y-6">
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[16px] font-bold text-zinc-900">QuillBytes</h3>
          <span className="text-[12px] font-mono text-zinc-500">v2.4</span>
        </div>
        <p className="text-[13px] text-zinc-600 leading-relaxed">
          Print-ready A4 exam studio and handwritten paper digitizer for bilingual Pakistani classrooms.
        </p>
        <p className="text-[12.5px] text-zinc-500">
          Created by <span className="font-semibold text-zinc-800">Syed Shah Bajid</span> · Gulberg Town Science Fair 2026
        </p>
      </div>

      <div className="border-t border-zinc-200/80 pt-5 space-y-2.5">
        <h3 className={subHeadingCls}>Core Capabilities</h3>
        <ul className="space-y-2 text-[12.5px] text-zinc-600">
          <li>
            <strong className="text-zinc-800 font-semibold">Handwritten OCR:</strong> Converts smartphone photos and rough drafts into structured A4 layouts.
          </li>
          <li>
            <strong className="text-zinc-800 font-semibold">Bilingual Nastaliq &amp; English:</strong> Calibrated Lateef/Amiri Urdu typography and board patterns (BSEK, FBISE, Punjab, Cambridge).
          </li>
          <li>
            <strong className="text-zinc-800 font-semibold">Voice Studio:</strong> Real-time Gemini Live voice editing with Smart Argue review and reasoning visibility.
          </li>
          <li>
            <strong className="text-zinc-800 font-semibold">Local-First Vault:</strong> Works offline in browser storage with optional Google account cloud sync.
          </li>
        </ul>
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
    { id: "about", label: "About", icon: School, hint: () => "v2.4" },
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
        className="absolute inset-0 bg-black/45 cursor-default"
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
          <div className="sm:hidden sticky top-0 z-10 bg-white border-b border-zinc-100 px-3 py-2.5 flex items-center gap-2">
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
              className={`w-fit max-w-full rounded-lg text-[11px] font-semibold px-3 py-1.5 shadow-lg text-left ${
                flashBad ? "bg-red-600 text-white" : "bg-zinc-900 text-white"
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
