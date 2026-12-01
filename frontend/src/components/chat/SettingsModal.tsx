"use client";

import { useEffect, useRef, useState } from "react";
import { Brain, BookOpen, ChevronRight, CheckCircle2, Download, ExternalLink, Eye, EyeOff, FileJson, GraduationCap, KeyRound, Layers, Loader2, PlayCircle, School, ShieldCheck, Trash2, Upload, UserRound, Volume2, X } from "@/components/icons";
import {
  CHAT_MODELS,
  PAPER_MODELS,
  RESEARCH_MODELS,
  geminiKeyLooksValid,
  getGeminiKey,
  getGroqKey,
  getProfile,
  groqKeyLooksValid,
  onboardingLabel,
  saveGeminiKey,
  saveGroqKey,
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
  getChosenVoice,
  genderOfVoiceId,
  playVoiceSample,
  cancelGemini,
} from "@/lib/geminiVoice";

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
  /** THE MEMORY'S NEW HOME (#85): the persona facts and the current
   *  chat's working facts render in the memory section. */
  memoryProfile?: TeacherMemoryProfile | null;
  memoryCurrent?: Record<string, unknown> | null;
  /** CHUNK A — THE ONE STORE: when the teacher saves the General pane (or
   *  clears the memory), the page's live teacherMemory refreshes through
   *  this door — the digest, the document headers and the Yaad pane all
   *  read the SAME store, in the same instant. */
  onMemoryChanged?: (p: TeacherMemoryProfile | null) => void;
  /** THE MODEL PICKERS (the jargon-sweep chunk). */
  chatModel?: string;
  paperModel?: string;
  /** The research-engine pick (the dropdown law — the GPT-OSS group). */
  researchModel?: string;
  onChatModelChange?: (id: string) => void;
  onPaperModelChange?: (id: string) => void;
  onResearchModelChange?: (id: string) => void;
}

const inputCls =
  "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition";

type Tab = "profile" | "memory" | "voice" | "backup" | "key" | "about";

export default function SettingsModal({
  open,
  onClose,
  onRedoProfile,
  memoryProfile,
  memoryCurrent,
  onMemoryChanged,
  chatModel,
  paperModel,
  researchModel,
  onChatModelChange,
  onPaperModelChange,
  onResearchModelChange,
}: Props) {
  const [tab, setTab] = useState<Tab | null>(null); // null = the index (mobile root)
  const [profile, setProfile] = useState<TeacherProfile>({ name: "", school: "" });
  const [dirty, setDirty] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  // THE GROQ RESEARCH KEY — same BYOK law, second vault slot
  const [groqDraft, setGroqDraft] = useState("");
  const [savedGroqKey, setSavedGroqKey] = useState("");
  const [showGroq, setShowGroq] = useState(false);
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
  // THE GEMINI VOICE OPTIONS (#91): the teacher picks ONE of the six
  // Gemini prebuilt voices — the gender (Mard/Aurat) is now DERIVED from
  // the pick (one source: sd_voice_id; the old separate gender storage
  // died because it never reached the premium leg).
  const [voiceId, setVoiceIdState] = useState<string>(DEFAULT_VOICE_ID);
  const [sampleVoice, setSampleVoice] = useState<string | null>(null);
  // CHUNK A — THE ONE STORE's save state: saving | saved | error — the
  // [Save Changes] button is ALWAYS active and the truth line under it
  // says exactly what happened (no grey fake [Saved] anymore).
  const [profSave, setProfSave] = useState<"idle" | "saving" | "saved" | "error">("idle");
  // The [Clear Old Memory] two-tap confirm.
  const [clearArm, setClearArm] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  // THE NAVIGATION CONTRACT (#95): the pane's scroll container — a NEW pane
  // must never inherit the previous pane's scroll position (the container
  // is one stable div whose children swap; without the reset, scrollTop
  // silently carries from Awaaz into Backup, AI Key, everywhere).
  const paneScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    // THE ENTRY PANE (found live): ChatGPT's desktop panel opens with a
    // section ALREADY chosen (General) — an empty right pane beside the
    // rail is not their shape. The mobile list → drill-down keeps the
    // index as its root. THIS EFFECT RUNS ON OPEN ONLY — a save's store
    // refresh must never yank the teacher back to the index mid-session,
    // and the save-status ("Saved ✓") belongs to the session too.
    setTab(
      typeof window !== "undefined" && window.matchMedia("(min-width: 640px)").matches
        ? "profile"
        : null
    );
    setProfSave("idle");
    setClearArm(false);
    // A leftover flash must never greet the next session (close mid-flash
    // → reopen → the old toast rode into the fresh session before #95).
    setSavedFlash(false);
    setAutoSpeakState(getAutoSpeak());
    setVoiceIdState(getVoiceId());
    setSampleVoice(null);
    const k = getGeminiKey();
    setSavedKey(k);
    setKeyDraft("");
    setShowKey(false);
    setSavedGroqKey(getGroqKey());
    setGroqDraft("");
    setShowGroq(false);
    setBackupCount(localChatCount());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // THE ONE STORE's SEED LAW: the inputs open on what Quill ACTUALLY
    // remembers (the teacher-memory profile — the store the document
    // headers read), falling back to this device's local echo. The old
    // bug died here: blank General inputs above a document that printed
    // "Sir Agha Khan Boys Secondary". NOTE: a store refresh after OUR OWN
    // save reseeds the inputs to the same canonical values but must never
    // touch the "Saved ✓" status — that reset lives in the open effect.
    setProfile({
      name: (memoryProfile?.teacher_name || "").trim() || getProfile().name,
      school: (memoryProfile?.school_name || "").trim() || getProfile().school,
    });
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, memoryProfile?.teacher_name, memoryProfile?.school_name]);

  // THE NAVIGATION CONTRACT (#95) — the state-breakage killer. Measured
  // live (agent-browser, this repo): (a) the saved-flash toast rendered at
  // CARD level, so an error born in Awaaz stayed pinned over the mobile
  // index and rode into EVERY pane the teacher opened next (screenshot
  // m08); (b) a voice audition's fallback speech kept talking after the
  // teacher left Awaaz (even after the whole panel closed); (c) the shared
  // scroll container carried scrollTop from one pane into the next. A pane
  // change now ENDS the previous pane's session: the toast, the audio and
  // the scroll all die with the pane that birthed them. One law, every
  // pane — the systemic "before/after" breakage, fixed at the root.
  useEffect(() => {
    if (!open) return;
    setSavedFlash(false);
    setSampleVoice(null);
    cancelGemini();
    cancelSpeak();
    if (paneScrollRef.current) paneScrollRef.current.scrollTop = 0;
  }, [tab, open]);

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
    // CHUNK A — THE ONE STORE: the write goes to BOTH shelves — this
    // device's local echo (offline letterheads) AND the teacher-memory
    // profile (the store the digest, the Yaad pane and every document
    // header actually read). One save, both live, nothing disconnected.
    const name = profile.name.trim().slice(0, 80);
    const school = profile.school.trim().slice(0, 120);
    const localOk = saveProfile({ name, school });
    if (!localOk) {
      flashSaveFail();
      return false;
    }
    setDirty(false);
    if (silent) {
      // The nothing-quietly-lost close — keep it quiet, but still sync.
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
        flashSaved("Saved ✓ — documents ab isi naam/school se banenge");
      })
      .catch(() => {
        setProfSave("error");
        flashLine("Server par save nahi hua — dobara koshish karein", true);
      });
    return true;
  };

  /** THE NOTHING-QUIETLY-LOST EXIT (#54 law, kept in the copy): typing
   *  left unsaved is saved on the way out and the teacher is told.
   *  #95: the exit also owns the AUDIO — an audition (or its device-voice
   *  fallback) must never keep talking after the panel is gone. */
  const close = () => {
    if (dirty) persistProfile(true);
    setSampleVoice(null);
    cancelGemini();
    cancelSpeak();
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

  const handleSaveGroqKey = () => {
    const clean = groqDraft.trim();
    if (!clean) return;
    if (saveGroqKey(clean)) {
      setSavedGroqKey(clean);
      setGroqDraft("");
      flashSaved();
    } else {
      flashSaveFail();
    }
  };

  const handleRemoveGroqKey = () => {
    if (saveGroqKey("")) {
      setSavedGroqKey("");
      flashSaved("Groq key remove ho gayi");
    } else {
      flashSaveFail();
    }
  };

  /** THE AUDITION (#91): one fixed bilingual line in the picked voice —
   *  the server pre-records it on the first tap (the TTS cache) and every
   *  tap after replays it instantly. Tapping the playing row stops it.
   *  When Gemini audio cannot load (offline / no TTS model on the pool),
   *  the honest line says so and the English-only device voice demos the
   *  FALLBACK — the button is never dead. */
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
        flashLine("Gemini awaaz is waqt nahi — phone ki awaaz demo hai", true);
        speakBilingual("Main Quill hoon. Yeh aap ke phone ki awaaz hai.", {
          gender: genderOfVoiceId(id),
        });
      },
    });
  };

  /** Picking a voice IS the real selection: the id rides every spoken
   *  reply (/api/tts) and the phone call (X-Call-Voice) — the #88 defect
   *  (a choice that changed nothing audible) is structurally dead. */
  const pickVoice = (id: string) => {
    setVoiceIdState(id);
    if (!setVoiceId(id)) {
      flashSaveFail();
      return;
    }
    flashSaved(`${id} ki awaaz chuni — call aur jawab doni isi mein hongi`);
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
        flashLine("Ye QuillBytes ki backup file nahi hai — sahi file chunein", true);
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
  const keyHint = savedKey ? "Apni key chalu" : "QuillBytes ka shared key";
  // THE HONEST COUNT (#88): the rail states HOW MUCH is remembered, not a
  // vague "context yaad hai".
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
  const memoryHint = memoryFactCount > 0 ? `${memoryFactCount} facts yaad hain` : "Abhi kuch yaad nahi";
  // THE ONE SOURCE (#91): the gender label derives from the chosen voice —
  // the old separate Mard/Aurat storage died with the dead-toggle defect.
  const voiceGender: VoiceGender = genderOfVoiceId(voiceId);
  const voiceHint = `${voiceId} (${voiceGender === "male" ? "Mard" : "Aurat"}) · auto-speak ${autoSpeak ? "chalu" : "band"}`;

  /* ------------------------------------------------------------------ */
  /* THE SECTION PANES (shared by the desktop rail and the mobile drill)  */
  /* ------------------------------------------------------------------ */

  const profilePane = (
    <section aria-label="General" role="tabpanel">
      <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
        Ye naam aur school Quill ke har document ke sir par chapega — aur har nayi chat mein yaad
        rakha jayega. Yahan badla, wahan bhi badal jayega.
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
        {/* CHUNK A — THE HONEST SAVE: always active, never a grey fake
            [Saved]; the truth line under it states the plain-English
            result ("Saved ✓"). */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={handleSaveProfile}
            disabled={profSave === "saving"}
            className="h-11 px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold transition flex items-center gap-2 disabled:opacity-60"
            aria-label="Save changes"
          >
            {profSave === "saving" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            Save Changes
          </button>
          {profSave === "saved" && (
            <span className="text-[12px] font-bold text-emerald-700 flex items-center gap-1" role="status">
              <CheckCircle2 className="w-4 h-4" />
              Saved ✓
            </span>
          )}
          {profSave === "error" && (
            <span className="text-[12px] font-bold text-red-700" role="alert">
              Save nahi hua
            </span>
          )}
        </div>
        {onRedoProfile && (
          <button
            onClick={onRedoProfile}
            className="min-h-[44px] w-full rounded-xl text-zinc-500 hover:text-zinc-800 hover:bg-zinc-50 text-[12px] font-semibold transition flex items-center justify-center gap-2"
            aria-label="Profile ke sawal dobara kholein"
          >
            <UserRound className="w-4 h-4 text-zinc-400" />
            Profile ke sawal dobara kholein
          </button>
        )}

        {/* THE VOICE LINE (#88): the voice settings earned their own section —
            General points to it in one honest line, the Awaaz pane owns it. */}
        <button
          onClick={() => setTab("voice")}
          className="min-h-[44px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition"
          aria-label="Awaaz settings kholein"
        >
          <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold text-zinc-700 leading-tight">
              Quill ki awaaz — {voiceId} ({voiceGender === "male" ? "Mard" : "Aurat"})
            </span>
            <span className="block text-[10.5px] text-zinc-400 leading-tight mt-px">
              Awaaz ke options aur auto-speak — Awaaz section mein
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-zinc-300 shrink-0" />
        </button>

        {/* THE THINKING REMODEL DOC (user mandate: "specially the thinking
            remodeling doc"): one honest line that opens the canonical
            /thinking-remodel.md — how Quill's reasoning is remodeled (the
            free-thinking law, the two-lane sizer, the live thinking strip,
            the visible plan + heartbeats), served from this same deploy. */}
        <a
          href="/thinking-remodel.md"
          target="_blank"
          rel="noreferrer"
          className="min-h-[44px] w-full rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-left px-3.5 flex items-center gap-2.5 transition"
          aria-label="How Quill thinks — thinking remodel doc kholein"
        >
          <Eye className="w-4 h-4 text-zinc-400 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold text-zinc-700 leading-tight">
              How Quill thinks — the thinking remodel
            </span>
            <span className="block text-[10.5px] text-zinc-400 leading-tight mt-px">
              Free thinking, the live strip, the visible plan — poori doc
            </span>
          </span>
          <ExternalLink className="w-4 h-4 text-zinc-300 shrink-0" />
        </a>
      </div>
    </section>
  );

  /* THE AWAAZ PANE (#91): the Gemini voice options made first-class — six
     real prebuilt voices with their own audition buttons (the pre-recorded
     sample), Mard/Aurat as the group view of the ONE roster, and the
     auto-speak toggle that moved here from #88 (voice lives with voice). */
  const voicePane = (
    <section aria-label="Awaaz" role="tabpanel">
      <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
        Quill ab <b>Gemini ki asli awaaz</b> bolta hai — ek hi awaaz poora jawab parhti hai, call
        mein bhi yehi chalegi. Hindi aur Sindhi machine awazain hamesha ke liye band hain.
      </p>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Awaaz ka rang">
        {(["male", "female"] as VoiceGender[]).map((g) => {
          const selected = voiceGender === g;
          return (
            <button
              key={g}
              role="radio"
              aria-checked={selected}
              onClick={() => {
                // THE GROUP CHIP: picks that group's default voice — a
                // chip tap alone still changes what the teacher hears.
                const first = GEMINI_VOICES.find((v) => v.gender === g);
                if (first) pickVoice(first.id);
              }}
              className={`min-h-[52px] rounded-xl border text-[13px] font-bold transition flex items-center justify-center gap-2 ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
              aria-label={g === "male" ? "Mard ki awaaz" : "Aurat ki awaaz"}
            >
              <UserRound className="w-4 h-4 shrink-0" />
              {g === "male" ? "Mard" : "Aurat"}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-zinc-400 leading-snug mt-1.5">
        Neeche ki koi bhi awaaz chunein — har awaaz Urdu aur English doni parhti hai. Jo awaaz
        yahan chuni, wahi Quill Live mein bhi bolegi.
      </p>

      <div className="mt-2 space-y-1.5" role="radiogroup" aria-label="Gemini awaaz ke options">
        {GEMINI_VOICES.map((v) => {
          const selected = voiceId === v.id;
          const busy = sampleVoice === v.id;
          const pickCls = selected
            ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
            : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50";
          return (
            <div key={v.id} className="flex items-stretch gap-1.5">
              <button
                role="radio"
                aria-checked={selected}
                onClick={() => pickVoice(v.id)}
                className={`min-h-[48px] flex-1 min-w-0 rounded-xl border px-3 py-1.5 text-left transition flex flex-col justify-center ${pickCls}`}
                aria-label={`${v.id} awaaz chunein`}
              >
                <span className="text-[13px] font-bold leading-tight truncate">
                  {v.id} · {v.gender === "male" ? "Mard" : "Aurat"}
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
                onClick={() => handleSample(v.id)}
                className={`w-12 shrink-0 rounded-xl border text-[13px] font-bold transition flex items-center justify-center ${
                  busy
                    ? "border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-700"
                    : "border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50"
                }`}
                aria-label={busy ? `${v.id} ki awaaz band karein` : `${v.id} ki awaaz sun kar dekhein`}
                title="Sun kar dekhein"
              >
                <PlayCircle className="w-5 h-5 shrink-0" />
              </button>
            </div>
          );
        })}
      </div>
      <p className="text-[10.5px] text-zinc-400 leading-snug mt-1">
        ▶ dabayein aur sunein — pehli tap par awaaz record ho kar tayyar hoti hai, uske baad foran
        chalti hai. Pasand aaye to naam par tap kar ke chun lein.
      </p>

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
              title="Remove your key — back to the QuillBytes key"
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
            Filhaal AI QuillBytes ke shared key par chal raha hai — apni kabhi bhi laga sakte hain.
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
          Hmm — a Gemini key usually starts with <span className="font-mono">AIza</span> (ya naya
          AI Studio <span className="font-mono">AQ.</span>). Saving anyway is allowed; Google will
          honestly refuse an invalid one.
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

      {/* THE GROQ RESEARCH KEY — the research report's engine rides its own
          key (same BYOK law): gsk_… lives in this browser only and rides
          X-Groq-Key on research calls. The platform env GROQ_API_KEY is the
          shared fallback when this is empty. */}
      <div className="mt-5 border-t border-zinc-200 pt-4">
        <div className="flex items-center gap-1.5 mb-1.5">
          <KeyRound className="w-4 h-4 text-zinc-500" />
          <h3 className="text-[12.5px] font-bold text-zinc-800">
            Groq key — Research Report engine
          </h3>
        </div>
        <p className="text-[12px] leading-relaxed text-zinc-500 mb-3">
          Research reports (web-verified sources + Python probability math)
          Groq par chalti hain. Apni <span className="font-mono">gsk_…</span> key
          lagayein to wo <span className="font-semibold text-zinc-700">aap ke quota</span> par
          chalegi — ya khali chhodein aur platform key par chalein.
        </p>
        {savedGroqKey ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 mb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[12px] font-bold text-emerald-800 leading-tight">
                    Groq key active
                  </p>
                  <p className="text-[11px] text-emerald-700/80 font-mono truncate">
                    {savedGroqKey.slice(0, 10)}…{savedGroqKey.slice(-4)}
                  </p>
                </div>
              </div>
              <button
                onClick={handleRemoveGroqKey}
                className="w-11 h-11 rounded-lg flex items-center justify-center text-emerald-700 hover:bg-emerald-100 transition shrink-0"
                title="Remove Groq key — research platform key par chalegi"
                aria-label="Remove your Groq key"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}
        <div className="relative">
          <input
            id="sd-byok-groq"
            type={showGroq ? "text" : "password"}
            className={inputCls + " pr-10 font-mono text-[12px]"}
            placeholder="gsk_… (paste your Groq API key)"
            value={groqDraft}
            onChange={(e) => setGroqDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && groqDraft.trim()) handleSaveGroqKey();
            }}
            maxLength={256}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            onClick={() => setShowGroq((v) => !v)}
            className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition"
            aria-label={showGroq ? "Hide Groq key" : "Show Groq key"}
          >
            {showGroq ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        {groqDraft.trim() && !groqKeyLooksValid(groqDraft) && (
          <p className="text-[11px] text-amber-700 mt-1.5">
            A Groq key usually starts with <span className="font-mono">gsk_</span>. Saving
            anyway is allowed; Groq will honestly refuse an invalid one.
          </p>
        )}
        <div className="flex items-center gap-2 mt-3 flex-wrap">
          <button
            onClick={handleSaveGroqKey}
            disabled={!groqDraft.trim()}
            className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition"
          >
            Save Groq key
          </button>
          <a
            href="https://console.groq.com/keys"
            target="_blank"
            rel="noopener noreferrer"
            className="h-11 px-3.5 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-bold flex items-center gap-1.5 transition"
          >
            Get a free Groq key
            <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
          </a>
        </div>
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
          <label className="block min-w-0 sm:col-span-2">
            <span className="block text-[10px] font-semibold text-zinc-400 pb-0.5">
              Research engine — research report ka brain (GPT-OSS)
            </span>
            <select
              value={researchModel ?? ""}
              onChange={(e) => onResearchModelChange?.(e.target.value)}
              className="w-full h-10 rounded-lg border border-zinc-200 bg-white px-2 text-[12px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 cursor-pointer"
              aria-label="Research engine"
            >
              {RESEARCH_MODELS.map((m) => (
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

  // THE MEMORY'S NEW HOME (#85) — REBUILT AGAIN (#88): the standing facts
  // render as labelled rows with an icon tile each (a fact you can scan, not
  // a wall of caps), the current chat's working facts sit in their own
  // emerald card (labelled rows, never one joined line), the "nayi baat"
  // law is a visible badge, the empty state explains what memory IS, and
  // the two honest doors stay: [Edit] (dark, primary) and [Clear Old
  // Memory] (red ghost, two-tap).
  const yaadRows: Array<{ label: string; value: string; icon: typeof UserRound }> = [];
  if (memoryProfile && typeof memoryProfile === "object") {
    if (memoryProfile.role)
      yaadRows.push({ label: "Role", value: onboardingLabel("role", memoryProfile.role) + (memoryProfile.role_other ? ` — ${memoryProfile.role_other}` : ""), icon: UserRound });
    if (memoryProfile.class_level)
      yaadRows.push({ label: "Class", value: onboardingLabel("class_level", memoryProfile.class_level), icon: GraduationCap });
    if (memoryProfile.subjects?.length)
      yaadRows.push({ label: "Subjects", value: memoryProfile.subjects.join(", "), icon: BookOpen });
    if (memoryProfile.medium)
      yaadRows.push({ label: "Medium", value: onboardingLabel("medium", memoryProfile.medium), icon: Layers });
    if (memoryProfile.board)
      yaadRows.push({ label: "Board", value: onboardingLabel("board", memoryProfile.board), icon: School });
    if (memoryProfile.school_name)
      yaadRows.push({ label: "School", value: memoryProfile.school_name, icon: School });
    if (memoryProfile.teacher_name)
      yaadRows.push({ label: "Name", value: memoryProfile.teacher_name, icon: UserRound });
  }
  const abhiRows: Array<{ label: string; value: string; icon: typeof UserRound }> = [];
  if (memoryCurrent && typeof memoryCurrent === "object") {
    const cls = String(memoryCurrent.class_or_grade || "").trim();
    if (cls) abhiRows.push({ label: "Class", value: cls, icon: GraduationCap });
    const subject = String(memoryCurrent.subject_name || "").trim();
    if (subject) abhiRows.push({ label: "Subject", value: subject, icon: BookOpen });
    const board = String(memoryCurrent.board || "").trim();
    if (board) abhiRows.push({ label: "Board", value: board, icon: School });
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
        flashSaved("Yaad saaf ho gayi — Quill naye sire se seekhega");
      } else {
        flashLine("Yaad saaf nahi hui — dobara koshish karein", true);
      }
    } finally {
      setClearBusy(false);
      setClearArm(false);
    }
  };

  const aboutPane = (
    <section aria-label="About" role="tabpanel">
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-4 text-center">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
          <School className="w-6 h-6" strokeWidth={1.8} />
        </div>
        <h3 className="mt-2.5 text-[15px] font-bold text-zinc-900">QuillBytes</h3>
        <p className="text-[11.5px] text-emerald-800 font-semibold mt-0.5">
          About This Project
        </p>
      </div>

      <div className="mt-3 space-y-2.5 text-[12.5px] leading-relaxed text-zinc-600">
        <p>
          I built <span className="font-semibold text-zinc-900">QuillBytes</span> as a high
          school web application project to help{" "}
          <span className="font-semibold text-zinc-900">teachers and typists get their work
          done fast</span> — papers, documents and question banks in minutes, not hours.
        </p>
        <p>
          Made by <span className="font-semibold text-zinc-900">Syed Shah Bajid</span>,
          student of <span className="font-semibold text-zinc-900">Sir Agha Khan School</span>,
          for the <span className="font-semibold text-zinc-900">2026 Gulberg Town Science
          Fair</span>.
        </p>
      </div>

      <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-3">
        <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">
          Attribution
        </p>
        <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-600">
          Designed and coded by{" "}
          <span className="font-semibold text-zinc-800">Syed Shah Bajid</span>.
          External resources used:{" "}
          <span className="text-zinc-500">
            Next.js, Tailwind CSS, shadcn/ui, jsPDF, html2canvas, fflate, Lucide icons
            and Google Gemini AI
          </span>
          .
        </p>
      </div>

      <p className="mt-4 text-[10.5px] text-zinc-400 text-center">
        QuillBytes · 2026 Gulberg Town Science Fair project
      </p>
    </section>
  );

  const memoryPane = (
    <section className="p-4 space-y-3" aria-label="Quill ki yaad">
      <div>
        <h3 className="text-[15px] font-bold text-zinc-900">Quill ki yaad</h3>
        <p className="text-[12px] text-zinc-500 leading-relaxed mt-0.5">
          Ye context Quill har chat mein yaad rakhta hai — documents isi hisaab se bante hain.
        </p>
        {/* THE LAW AS A BADGE (#88): the current-message-wins rule was buried
            in a paragraph — now it is the visible promise. */}
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1">
          <Brain className="w-3.5 h-3.5 text-emerald-600 shrink-0" strokeWidth={2} />
          <span className="text-[11px] font-bold text-emerald-800">
            Aap ki NAYI baat hamesha jeet-ti hai
          </span>
        </div>
      </div>
      {yaadRows.length === 0 && abhiRows.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-6 text-center">
          <span
            className="w-11 h-11 rounded-full bg-zinc-200 text-zinc-400 flex items-center justify-center mx-auto mb-2"
            aria-hidden="true"
          >
            <Brain className="w-5 h-5" />
          </span>
          <p className="text-[13px] font-bold text-zinc-700 leading-tight">Abhi kuch yaad nahi</p>
          <p className="text-[11.5px] text-zinc-500 leading-snug mt-1 max-w-[280px] mx-auto">
            Pehla document banate hi Quill seekhna shuru kar dega — class, board, subjects, sab
            khud note karega. Koi sawal ka jhanghat nahi.
          </p>
        </div>
      ) : (
        <>
          {yaadRows.length > 0 && (
            <div className="rounded-xl border border-zinc-200 bg-white divide-y divide-zinc-100">
              {yaadRows.map(({ label, value, icon: Icon }) => (
                <div key={label} className="px-3 py-2.5 flex gap-2.5 items-start">
                  <span
                    className="w-7 h-7 shrink-0 rounded-lg bg-zinc-100 text-zinc-500 flex items-center justify-center"
                    aria-hidden="true"
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10.5px] font-bold uppercase tracking-wide text-zinc-400 leading-none pt-0.5">
                      {label}
                    </span>
                    <span className="block text-[13px] font-semibold text-zinc-800 leading-snug break-words mt-0.5">
                      {value}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
          {abhiRows.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-emerald-700 mb-1">
                Is chat ka kaam (aap ki nayi baat)
              </p>
              <div className="space-y-1.5">
                {abhiRows.map(({ label, value, icon: Icon }) => (
                  <div key={label} className="flex gap-2.5 items-start">
                    <span
                      className="w-6 h-6 shrink-0 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center"
                      aria-hidden="true"
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[10.5px] font-bold uppercase tracking-wide text-emerald-600 leading-none pt-0.5">
                        {label}
                      </span>
                      <span className="block text-[13px] font-semibold text-zinc-800 leading-snug break-words mt-0.5">
                        {value}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <p className="text-[11px] text-zinc-400 leading-snug">
        Quill documents banate hue khud seekhta hai — alag se koi form nahi bharna parta.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {onRedoProfile && (
          <button
            onClick={onRedoProfile}
            className="h-11 px-4 rounded-xl border border-zinc-900 bg-white hover:bg-zinc-900 hover:text-white text-zinc-900 text-xs font-bold flex items-center gap-1.5 transition"
            title="2-step setup dobara kholein"
          >
            <UserRound className="w-4 h-4" />
            Edit
          </button>
        )}
        {(yaadRows.length > 0 || abhiRows.length > 0) && (
          <button
            onClick={() => void handleClearMemory()}
            disabled={clearBusy}
            className={`h-11 px-4 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60 ${
              clearArm
                ? "border-red-600 bg-red-600 text-white hover:bg-red-700"
                : "border-red-200 bg-white text-red-700 hover:bg-red-50"
            }`}
            aria-label="Purani yaad saaf karein"
          >
            {clearBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            {clearArm ? "Pakka? Sab yaad bhool jayega" : "Clear Old Memory"}
          </button>
        )}
      </div>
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
    { id: "voice", label: "Awaaz", icon: Volume2, hint: () => voiceHint },
    { id: "backup", label: "Backup", icon: Download, hint: () => backupHint },
    { id: "key", label: "AI Key", icon: KeyRound, hint: () => keyHint },
    { id: "about", label: "About", icon: School, hint: () => "Banane wala aur project" },
  ];

  const PANE: Record<Tab, React.ReactNode> = {
    profile: profilePane,
    memory: memoryPane,
    voice: voicePane,
    backup: backupPane,
    key: keyPane,
    about: aboutPane,
  };

  const PANE_LABEL: Record<Tab, string> = {
    profile: "General",
    memory: "Yaad",
    voice: "Awaaz",
    backup: "Backup",
    key: "AI Key",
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
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in cursor-default"
        onClick={close}
        aria-label="Close settings"
        tabIndex={-1}
      />
      <div
        className="relative w-full sm:max-w-2xl h-[86vh] sm:h-[72vh] flex flex-col sm:flex-row rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-zinc-200 animate-pop-in overflow-hidden"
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
            ref={paneScrollRef}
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

        {/* saved flash — THE TOAST LAW (#93): the flash used to render as a
            THIRD flex-row sibling of the card, so every save / voice-pick /
            backup message joined the row as a content-width item, ate the
            free space and CRUSHED the flex-1 pane to a one-word-per-line
            sliver (measured 0px live) until the flash timed out — that is
            why "every single setting" broke the same way. Absolute on the
            relative card = a pure overlay with ZERO layout participation:
            the pane can never move because of a message again. */}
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
