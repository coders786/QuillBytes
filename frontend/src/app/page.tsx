"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileText,
  Loader2,
  Menu,
  Mic,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import CameraOverlay from "@/components/camera/CameraOverlay";
import A4Preview, { type A4PreviewHandle } from "@/components/chat/A4Preview";
import A4CaptureHost, { type A4CaptureHandle } from "@/components/chat/A4CaptureHost";
import Composer from "@/components/chat/Composer";
import CopyButton from "@/components/chat/CopyButton";
import DocumentCard from "@/components/chat/DocumentCard";
import EssentialsFlow from "@/components/chat/EssentialsFlow";
import Mascot from "@/components/chat/Mascot";
import OnboardingFlow, { type OnboardingQuestion } from "@/components/chat/OnboardingFlow";
import PaperSheet from "@/components/chat/PaperSheet";
import QuestionPanel from "@/components/chat/QuestionPanel";
import RecalledPaperCard from "@/components/chat/RecalledPaperCard";
import SessionSidebar from "@/components/chat/SessionSidebar";
import SkillRail, { type SkillRow } from "@/components/chat/SkillRail";
import TemplateCarousel from "@/components/chat/TemplateCarousel";
import ToolEventChips from "@/components/chat/ToolEventChips";
import VoiceMode from "@/components/chat/VoiceMode";
import { triggerGuidancePop } from "@/lib/guidance";
import { downloadA4PdfFromShots } from "@/lib/instantPdf";
import { useDictation } from "@/hooks/useDictation";
import {
  buildMemoryIndex,
  deleteLocalChat,
  deriveUniqueChatTitle,
  listLocalChats,
  loadLocalChat,
  renameLocalChat,
  saveLocalChat,
} from "@/lib/chatStore";
import {
  CHAT_MODELS,
  DEFAULT_CHAT_MODEL,
  DEFAULT_PAPER_MODEL,
  PAPER_MODELS,
  composeTurnBody,
  createComposeSession,
  deleteComposeSession,
  fetchComposeSession,
  fetchComposeTemplates,
  fetchHealth,
  forgetSession,
  getChatModel,
  getPaperModel,
  isHtmlArtifact,
  isSessionGoneError,
  listComposeSessions,
  listLocalSessions,
  mergeSessionLists,
  rememberSession,
  renameComposeSession,
  runVisionQA,
  selectDocumentVersion,
  selectPaperVersion,
  sendComposeMessage,
  sessionSummaryOf,
  setChatModel,
  setPaperModel,
  sniffPaperLanguage,
  streamComposeTurn,
  StreamTurnError,
  type BackendHealth,
  type ComposeFilePayload,
  type ComposeToolEvent,
  type ComposeMode,
  type ComposeRestorePayload,
  type ComposeSessionState,
  type ComposeSessionSummary,
  type DocumentArtifact,
  type LiveDocument,
  type PanelData,
  type SkillEvent,
  type TemplateDef,
} from "@/lib/api";
import type { ExamPaperExtraction } from "@/lib/types";
import { fileToJpegDataUrl } from "@/lib/imageDownscale";
import { downloadComposeFile, downloadComposePdf, shareComposePdf } from "@/lib/delivery";

/**
 * SonarDocs — THE CHAT IS THE APP.
 *
 * One surface. No dashboard, no hero, no forms, no mode pickers. The whole
 * UI is a conversation and the whole UX is chatting the paper into
 * existence: the agent (gemini-3.5-flash-lite, native function calling)
 * holds EVERY tool as a skill — it asks for photos (the camera opens by
 * itself), interrogates the teacher, records what it learns, composes the
 * paper with the appropriate engine, checks it, remembers corrections,
 * and delivers the PDF / share sheet — all through plain talk. The paper
 * itself is an artifact that slides over the chat when opened.
 *
 * Whole UX: muted monochrome. Black on zinc, nothing that shouts; red is
 * reserved for errors/recording. History in the left rail (drawer on
 * mobile): one chat = one paper.
 */

/** Client-side caps for attachments (mirror the backend schema). The
 *  serverless request body is the real wall (~4.5MB), so per-file caps stay
 *  and a TOTAL payload guard catches "as many as they want" honestly — the
 *  teacher is told to send the rest in the next message, nothing silently
 *  drops. */
const MAX_PDF_FILES = 6;
const MAX_IMAGE_FILES = 6;
const MAX_ATTACHMENTS = 8;
const MAX_PDF_BYTES = 2_500_000;
const MAX_PAYLOAD_CHARS = 9_000_000;

/** One attachment waiting in the tray above the composer — a photo (the
 *  camera path AND picked images ride the same tray) or a PDF. NOTHING
 *  auto-sends: the tray only empties when the teacher presses Send. */
interface PendingAttachment {
  kind: "image" | "pdf";
  name: string;
  data_url: string;
}

/**
 * friendlyError — every error the UI shows must be SIMPLE LANGUAGE
 * (user mandate: "tell me about errors in simple language in UI").
 * Technical shapes — status codes, fetch jargon, engine strings — become
 * one short Roman-Urdu + English line a non-techy teacher understands.
 * Anything already human passes through untouched.
 */
function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  const msg = raw.trim();
  if (!msg) {
    return "Kuch ghalat ho gaya — dobara bhejein. (Something went wrong — please send it again.)";
  }
  const m = msg.toLowerCase();
  // The session-rotated 404 has its own dedicated UI — pass it untouched.
  if (m.includes("not found on this server instance")) return msg;
  if (
    m.includes("failed to fetch") ||
    m.includes("fetch failed") ||
    m.includes("load failed") ||
    m.includes("networkerror") ||
    m.includes("network error")
  ) {
    return (
      "Internet nahi pahunch raha — connection check karein aur dobara bhejein. " +
      "(Can't reach the server — check your internet and send again.)"
    );
  }
  if (/\b429\b|busy|rate.?limit|quota|resource.?exhaust/.test(m)) {
    return (
      "Engine busy hai — thori dair baad dobara bhejein. " +
      "(The engine is busy — try again in a minute.)"
    );
  }
  if (/\b408\b|\b504\b|timeout|timed.?out|deadline/.test(m)) {
    return (
      "Is dafa waqt zyada lag gaya — dobara bhejein, agli dafa aa jayega. " +
      "(That took too long — send it again, it usually works.)"
    );
  }
  if (/\b503\b|unavailable|overloaded/.test(m)) {
    return (
      "Engine thori dair ke liye aaram par hai — thori dair baad try karein. " +
      "(The engine is briefly unavailable — try again shortly.)"
    );
  }
  if (/\b401\b|\b403\b|unauthorized|forbidden|permission|api.?key/.test(m)) {
    return (
      "Access ka masla hai — thori dair baad koshish karein. " +
      "(There's an access problem — try again a little later.)"
    );
  }
  if (/\b413\b|too.?large|payload|entity.?too.?big/.test(m)) {
    return (
      "Message bohat bara hai — kam ya chhoti files bhejein. " +
      "(The message is too big — send fewer or smaller files.)"
    );
  }
  if (/request.?failed|composer.?request/.test(m)) {
    return (
      "Message pohanch nahi saka — dobara bhejein. " +
      "(Your message didn't get through — send it again.)"
    );
  }
  if (/\b500\b|internal.?server|hiccup|engine.?error/.test(m)) {
    return (
      "Aik masla ho gaya — dobara bhejein. " +
      "(Something went wrong — please send it again.)"
    );
  }
  // Already human (backend bilingual copy etc.) — keep it.
  return msg;
}

function metaStamp(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta || typeof meta !== "object") return null;
  const engine = typeof meta.engine === "string" ? meta.engine : "";
  const ms = typeof meta.elapsed_ms === "number" ? meta.elapsed_ms : 0;
  if (!engine) return null;
  // The model-select feature: the stamp shows the brain that RAN the turn.
  const label = engine.includes("3.7")
    ? "Gemini 3.7 Flash"
    : engine.includes("flash-lite")
    ? "Gemini 3.5 Flash-Lite"
    : engine.includes("3.5")
    ? "Gemini 3.5 Flash"
    : engine;
  return `${label} · ${(ms / 1000).toFixed(1)}s`;
}

/** The restore payload for a rotated session (send -> 404): the transcript
 *  the client already holds, rebuilt server-side in ONE request. Images ride
 *  only on the last few turns (payload bound) — the engine reads text turns
 *  only; older photo turns keep their chips but drop the bulky data URL. */
function restorePayloadOf(s: ComposeSessionState): ComposeRestorePayload {
  const msgs = s.messages || [];
  const keepImagesFrom = Math.max(0, msgs.length - 6);
  return {
    history: msgs.map((m, i) => ({
      role: m.role,
      text: m.text,
      meta:
        i >= keepImagesFrom
          ? m.meta ?? null
          : m.meta
          ? { ...m.meta, image_data_url: undefined, images: undefined }
          : null,
    })),
    paper: s.paper ?? null,
    document: s.document ?? null,
    intake: s.intake ?? null,
    language: s.language,
    title: s.title,
  };
}

/** THE VISION QA PILL — the self-correction loop's live status on the A4
 *  pane: checking (the VLM is inspecting the rendered sheets), ready (clean
 *  render), fixed (a visual bug was caught and healed into a new version),
 *  failed (a bug was seen but the rewrite failed — honest). */
function VisionPill({
  state,
  issues,
}: {
  state: "idle" | "checking" | "ready" | "fixed" | "failed";
  issues?: number;
}) {
  if (state === "idle") return null;
  const conf: Record<
    string,
    { label: string; cls: string; spin?: boolean }
  > = {
    checking: {
      label: "Vision QA: sheet dekh raha hoon…",
      cls: "bg-white/95 border-zinc-300 text-zinc-600",
      spin: true,
    },
    ready: {
      label: "Vision QA: clean ✓",
      cls: "bg-emerald-600/95 border-emerald-700 text-white",
    },
    fixed: {
      label: `Vision QA: ${issues || 1} bug${issues === 1 ? "" : "s"} caught — fixed ✓`,
      cls: "bg-emerald-600/95 border-emerald-700 text-white",
    },
    failed: {
      label: "Vision QA: fix couldn't land — reflow karein",
      cls: "bg-amber-500/95 border-amber-600 text-white",
    },
  };
  const c = conf[state];
  return (
    <div
      className={`absolute z-10 left-1/2 -translate-x-1/2 top-12 flex items-center gap-1.5 px-3 h-7 rounded-full border text-[10.5px] font-bold shadow-sm ${c.cls}`}
      role="status"
      aria-live="polite"
    >
      {c.spin && <span className="w-3 h-3 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin" />}
      {c.label}
    </div>
  );
}

export default function ChatPage() {
  const [session, setSession] = useState<ComposeSessionState | null>(null);
  const [sessions, setSessions] = useState<ComposeSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [optimistic, setOptimistic] = useState<string | null>(null);
  const [optimisticImage, setOptimisticImage] = useState<string | null>(null);
  const [optimisticFiles, setOptimisticFiles] = useState<string[] | null>(null);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState<{
    text: string;
    files?: PendingAttachment[];
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  // VOICE MODE (user mandate: the mascot-led Urdu interrogation) — the
  // full-screen conversation with Golu's talking face.
  const [voiceOpen, setVoiceOpen] = useState(false);
  /** The in-flight turn's abort handle (user mandate: a Cancel while the AI
   *  works + the chance to pick a different model and send again). */
  const sendAbortRef = useRef<AbortController | null>(null);
  const userCancelRef = useRef(false);
  /** The artifact version that JUST landed from the engine this app-open —
   *  the vision QA loop's trigger (an old artifact re-opened from the
   *  library must not silently burn a QA round). */
  const justLandedRef = useRef<string>("");
  const [pages, setPages] = useState(1);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Model select (user mandate): the chat ORCHESTRATOR's brain, persisted
  // on the device, riding every turn.
  const [chatModel, setChatModelState] = useState<string>(DEFAULT_CHAT_MODEL);
  // PAPER model select: the brain that WRITES/EDITS papers and documents —
  // its own picker, its own persistence.
  const [paperModel, setPaperModelState] = useState<string>(DEFAULT_PAPER_MODEL);
  // The LIVE skill rail (user mandate: show what skills are being used,
  // their progress and current status) — fed by the streaming turn.
  const [skillRows, setSkillRows] = useState<SkillRow[]>([]);
  const [skillPhase, setSkillPhase] = useState<string | null>(null);
  // THE LIBRARY VIEW (user mandate: a past paper shows on screen from any
  // chat) — the recalled artifact renders in its own slide-over, the chat
  // underneath stays untouched.
  const [recallView, setRecallView] = useState<ComposeSessionState | null>(null);
  const [recallPages, setRecallPages] = useState(1);
  // THE TEMPLATE LIBRARY (the strict UX flow): the visual designs fetched
  // once from the server; the teacher's pick rides the turns until a
  // document lands, then it is consumed.
  const [templates, setTemplates] = useState<TemplateDef[]>([]);
  const [pickedTemplateId, setPickedTemplateId] = useState<string | null>(null);
  // The carousel mid-stream (the templates event arrives before the final).
  const [liveTemplates, setLiveTemplates] = useState<string | null>(null);
  // THE GUIDED ONBOARDING mid-stream (the onboarding event carries the
  // at-most-7 questions before the final verdict pins them on the message).
  const [liveOnboarding, setLiveOnboarding] = useState<{
    category: string;
    questions: OnboardingQuestion[];
  } | null>(null);
  // THE INSTANT PDF EXPORT — busy while the sheets capture + bind.
  const [pdfBusy, setPdfBusy] = useState(false);
  // The inspector's quick-edit input ("Tell AI what to change...").
  const [inspectorInput, setInspectorInput] = useState("");
  // THE A4 PREVIEW pane (true WYSIWYG): a fixed right column on desktop,
  // a full-screen sheet on mobile; the vision QA chip lives on it.
  const [previewOpen, setPreviewOpen] = useState(false);
  const previewRef = useRef<A4PreviewHandle | null>(null);
  // THE CAPTURE ENGINE — the offscreen A4 renderer the vision QA and the
  // instant PDF always use (independent of which pane is open).
  const captureRef = useRef<A4CaptureHandle | null>(null);
  // The vision QA chain guard: max 3 auto-fix rounds per document chain —
  // after that the loop stands down honestly instead of looping forever.
  const qaChainRef = useRef<{ docId: string; rounds: number } | null>(null);
  const [vision, setVision] = useState<{
    state: "idle" | "checking" | "ready" | "fixed" | "failed";
    issues?: number;
  }>({ state: "idle" });
  const lastQaRef = useRef<string>("");

  useEffect(() => {
    setChatModelState(getChatModel());
    setPaperModelState(getPaperModel());
  }, []);

  // THE TEMPLATE LIBRARY fetch (once per app open; cached in memory).
  useEffect(() => {
    let alive = true;
    fetchComposeTemplates()
      .then((t) => {
        if (alive) setTemplates(t);
      })
      .catch(() => {
        /* the carousel shows its loading-honest state; a later turn retries
           through fetchComposeTemplates' cache miss */
      });
    return () => {
      alive = false;
    };
  }, []);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scrollBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollBottom();
  }, [session, optimistic, optimisticImage, sending, scrollBottom]);

  // Live working status (user mandate): honest elapsed seconds + phase
  // phrases in Roman Urdu + English. A photo turn reads, understands, then
  // composes — the teacher sees exactly where the engine is instead of a
  // silent "working…" that could sit there for minutes.
  useEffect(() => {
    if (!sending) {
      setElapsed(0);
      return;
    }
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [sending]);

  // The no-voice essentials flow (user mandate): AI-message pop-ups that ask
  // the essentials right in the empty chat — the draft lands in the composer,
  // Send stays the teacher's decision.
  const handleEssentialsCompose = useCallback((draft: string) => {
    if (draft) setInput(draft);
    requestAnimationFrame(() => {
      const el = window.document.getElementById("composer-input");
      if (el instanceof HTMLTextAreaElement) el.focus({ preventScroll: true });
    });
  }, []);

  const workingPhrase = useCallback(
    (photo: boolean) => {
      // The honest approximation (user mandate: "remaining time calculated
      // approximation"): rough seconds-left learned from REAL turn lengths.
      // Found live (the teacher's dense full-page WhatsApp photo sat at 147s
      // while the UI said "taking longer than usual" from ~55s — that IS the
      // usual time for a handwritten-page rebuild): a photo turn reads the
      // page AND the strong paper engine rewrites every question, so the
      // honest baseline is ~2 minutes, not 45s. Over the estimate it says so
      // plainly instead of promising.
      const eta = photo ? 120 : 30;
      const left = eta - elapsed;
      const tail = left > 0 ? ` · ~${left}s left` : "";
      const over = elapsed > eta + 60 ? " · taking longer than usual…" : "";
      if (photo) {
        if (elapsed < 12) return `Reading your photo · aap ki photo parh rahe hain…${tail}`;
        if (elapsed < 35) return `Understanding the paper · paper samajh raha hoon…${tail}`;
        return `Writing your paper — a full page takes a couple of minutes · paper likha ja raha hai…${tail}${over}`;
      }
      if (elapsed < 10) return `Thinking · soch raha hoon…${tail}`;
      if (elapsed < 30) return `Gathering the details · details jama kar raha hoon…${tail}`;
      return `Writing your paper · paper likha ja raha hai…${tail}${over}`;
    },
    [elapsed]
  );

  /** The teacher pressed Cancel (user mandate): abort the in-flight turn.
   *  The engine may still finish server-side (a sent request can't be
   *  un-sent), but the UI stops immediately and the words come back to the
   *  composer so a different model can be picked and sent again. */
  const cancelSend = useCallback(() => {
    if (!sending) return;
    userCancelRef.current = true;
    sendAbortRef.current?.abort();
  }, [sending]);

  // ---- Sessions list -------------------------------------------------------

  const refreshSessions = useCallback(async () => {
    // THE DEVICE LIBRARY is the shelf's spine (user mandate: local storage
    // for past chats) — its rows carry the unique names, the last words and
    // what was made; the server freshens the timestamps when it can.
    const libraryRows: ComposeSessionSummary[] = listLocalChats().map((r) => ({
      id: r.id,
      title: r.title,
      mode: r.mode,
      has_paper: r.has_paper,
      created_at: r.created_at,
      updated_at: r.updated_at,
      last_snippet: r.last_snippet,
      artifact_label: r.artifact_label,
      local: true,
    }));
    // The LIBRARY rows go LAST on purpose: the merge spreads later rows over
    // earlier ones, and the library's unique names + snippets must beat the
    // old summary registry's stale "New paper" rows.
    const locals = [...listLocalSessions(), ...libraryRows];
    try {
      const server = await listComposeSessions();
      setSessions(mergeSessionLists(server, locals));
    } catch {
      setSessions(mergeSessionLists([], locals)); // offline / instance rotated — the library keeps chats reachable
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
    fetchHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, [refreshSessions]);

  // ---- URL sync (?s=<id>) — deep-linkable chats ----------------------------

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sid = params.get("s");
    if (!sid || session) return;
    fetchComposeSession(sid)
      .then((s) => {
        setSession(s);
        saveLocalChat(s);
        rememberSession(sessionSummaryOf(s));
        void refreshSessions();
      })
      .catch(() => {
        // Deep link to a rotated session — the device library reopens it.
        const rec = loadLocalChat(sid);
        if (rec) {
          setSession({
            id: rec.id,
            title: rec.title,
            language: rec.language || "sindhi",
            mode: (rec.mode as ComposeMode) || "chat",
            paper: rec.paper,
            document: rec.document,
            intake: rec.intake ?? undefined,
            messages: rec.messages,
            created_at: rec.created_at ?? undefined,
            updated_at: rec.updated_at ?? undefined,
          });
          return;
        }
        forgetSession(sid);
        void refreshSessions();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setUrlSession = useCallback((id: string | null) => {
    const url = id ? `/?s=${encodeURIComponent(id)}` : "/";
    window.history.replaceState(null, "", url);
  }, []);

  // ---- Derived artifacts + language (needed early: dictation + voice mode
  //      both steer the backend ASR by the conversation's language) ---------

  const paper: ExamPaperExtraction | null = session?.paper ?? null;
  const document = session?.document ?? null;
  // THE A4 ARTIFACT (the de-skilled pivot): the live html document, when one
  // exists — the preview pane renders it, the vision QA checks it.
  const htmlArtifact: DocumentArtifact | null = isHtmlArtifact(document)
    ? document
    : null;
  const hasArtifact = !!paper || !!document;
  const lang = useMemo<"sindhi" | "urdu" | "english">(
    () =>
      paper
        ? sniffPaperLanguage(paper)
        : ((session?.language as "sindhi" | "urdu" | "english" | undefined) ||
          "sindhi"),
    [paper, session?.language]
  );

  // ---- Voice ---------------------------------------------------------------

  const dictation = useDictation(
    useCallback((text: string) => {
      setInput((v) => (v ? `${v} ${text}`.trim() : text));
    }, []),
    // The language hint rides every transcription — the ASR then knows the
    // teacher is speaking Urdu / Sindhi / English instead of guessing.
    { lang }
  );

  // ---- Send ----------------------------------------------------------------

  /** Fold one live SkillEvent into the rail. Running rows update in place
   *  (the BATCH skill's per-page detail), done/failed/blocked closes the
   *  matching open row; an error carrying a session applies it (the
   *  apology turn is already persisted server-side). */
  const applySkillEvent = useCallback((ev: SkillEvent) => {
    if (ev.type === "status") {
      setSkillPhase(ev.phase || null);
      return;
    }
    if (ev.type === "paper") {
      // LIVE PAPER PREVIEW (user mandate: "fast updating … papers live
      // updating preview"): a skill REALLY mutated the artifact mid-turn —
      // the preview reflects it the moment it lands, never verdict-time.
      // A null slot is honest (documents replace papers and vice versa);
      // a paper set still building shows the categories landed so far.
      // An html artifact landing mid-turn is HOT RELOAD: the A4 pane
      // re-renders instantly (the de-skilled architect's every edit).
      setSession((prev) =>
        prev ? { ...prev, paper: ev.paper ?? null, document: ev.document ?? null } : prev
      );
      if (isHtmlArtifact(ev.document)) {
        justLandedRef.current = `${ev.document.doc_id}:${ev.document.current}`;
        setPickedTemplateId(null); // the pick is consumed
        setLiveTemplates(null);
        setLiveOnboarding(null); // the onboarding card closes — the document is here
      }
      return;
    }
    if (ev.type === "templates") {
      // LEGACY carousel trigger (old protocol) — kept for old sessions.
      setLiveTemplates(ev.category || "general");
      return;
    }
    if (ev.type === "onboarding") {
      // THE GUIDED ONBOARDING OPENS (the deterministic flow net or the
      // model's <guided_onboarding> block): Step 1 + Step 2 render as one
      // card under the streaming reply.
      setLiveOnboarding({
        category: ev.category || "general",
        questions: (Array.isArray(ev.questions) ? ev.questions : [])
          .slice(0, 7)
          .map((q: Record<string, unknown>, i: number) => ({
            id: String(q?.id || `q${i + 1}`),
            label: String(q?.label || `Question ${i + 1}`),
            placeholder: String(q?.placeholder || ""),
            type: q?.type === "date" ? "date" : "text",
            required: q?.required === true,
          })),
      });
      return;
    }
    if (ev.type === "final") return;
    if (ev.type === "error") {
      if (ev.session) setSession(ev.session);
      return;
    }
    setSkillRows((prev) => {
      const rows = [...prev];
      if (ev.status === "running") {
        const openIdx = rows.findIndex(
          (r) => r.skill === ev.skill && r.status === "running"
        );
        if (openIdx >= 0) {
          // Same skill still working (e.g. batch reading page 3 of 5).
          rows[openIdx] = { ...rows[openIdx], detail: ev.detail };
        } else {
          rows.push({
            key: `${ev.skill}-${rows.length}-${Date.now()}`,
            skill: ev.skill || "skill",
            status: "running",
            detail: ev.detail,
          });
        }
      } else {
        let closeIdx = -1;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].skill === ev.skill && rows[i].status === "running") {
            closeIdx = i;
            break;
          }
        }
        if (closeIdx >= 0) {
          rows[closeIdx] = {
            ...rows[closeIdx],
            status: ev.status || "done",
            detail: ev.detail,
            summary: ev.summary,
            ms: ev.ms,
          };
        }
      }
      return rows.slice(-10);
    });
  }, []);

  const send = useCallback(
    async (
      raw: string,
      files?: PendingAttachment[],
      opts?: { regenerate?: boolean; template?: string | null }
    ) => {
      const text = raw.trim();
      const turnFiles = files && files.length ? files.slice(0, MAX_ATTACHMENTS) : undefined;
      // Split the tray: photos ride the images list, PDFs ride files.
      const images = (turnFiles || []).filter((f) => f.kind === "image").map((f) => f.data_url);
      const pdfs: ComposeFilePayload[] = (turnFiles || [])
        .filter((f) => f.kind === "pdf")
        .map((f) => ({ name: f.name, data_url: f.data_url }));
      const isRegenerate = Boolean(opts?.regenerate);
      if (sending) return;
      // A REGENERATE carries no words by definition (the retry button) —
      // the empty-payload guard releases for it; the backend makes text
      // optional on a regenerate turn.
      if (!text && !images.length && !pdfs.length && !isRegenerate) return;
      // UNIQUE CHAT NAMING (user mandate): the FIRST teacher message of a
      // chat names it — their own words + a date-time stamp, deduped
      // against the whole library. Applied after the turn lands.
      const hadTeacherMessages =
        (session?.messages || []).some((m) => m.role === "teacher") || isRegenerate;
      // THE DEVICE LIBRARY rides every turn (user mandate: local memories
      // + past chats) — the recall_paper skill's search space; the CURRENT
      // chat is excluded so yesterday's words can't shadow today's.
      const memoryIndex = buildMemoryIndex(session?.id ?? null);
      setError(null);
      setFailedSend(null);
      setInput("");
      setPendingFiles([]);
      if (dictation.listening) dictation.stop();
      setSending(true);
      setOptimistic(text || null);
      setOptimisticImage(images[0] ?? null);
      setOptimisticFiles(turnFiles ? turnFiles.map((f) => f.name) : null);
      setSkillRows([]);
      setSkillPhase("thinking");
      const aborter = new AbortController();
      sendAbortRef.current = aborter;
      userCancelRef.current = false;
      const body = composeTurnBody(
        text,
        images.length ? images : undefined,
        pdfs.length ? pdfs : undefined,
        chatModel,
        paperModel,
        isRegenerate,
        memoryIndex,
        // THE TEMPLATE PICK (the strict UX flow): the tapped design rides
        // the turn; the server resolves its full HTML for the author engine.
        // opts.template wins (the pick tap sets state + sends in one tick —
        // the closure here would still hold the OLD id).
        (opts && opts.template !== undefined ? opts.template : pickedTemplateId) || undefined
      );
      try {
        let next: ComposeSessionState | null = null;
        if (session) {
          try {
            // LIVE first (user mandate: skills, progress, status on screen).
            next = await streamComposeTurn(session.id, body, applySkillEvent, aborter.signal);
          } catch (e) {
            if (isSessionGoneError(e)) {
              // The serving instance rotated mid-chat (per-instance storage).
              // The client holds the whole transcript (the library kept it) —
              // rebuild the session on the new instance and run the pending
              // turn in the SAME request.
              next = await createComposeSession(
                text || undefined,
                session.mode || "chat",
                images[0],
                restorePayloadOf(session),
                pdfs.length ? pdfs : undefined,
                images.length > 1 ? images.slice(1) : undefined,
                chatModel,
                paperModel,
                memoryIndex,
                pickedTemplateId || undefined
              );
              rememberSession(sessionSummaryOf(next));
              setUrlSession(next.id);
              void refreshSessions();
            } else if (e instanceof StreamTurnError) {
              // The server SAW this turn (real status or mid-stream death) —
              // never silently re-send it.
              throw e;
            } else {
              // Stream path unavailable (older instance / pre-response
              // network death) — the proven sync path takes over.
              next = await sendComposeMessage(
                session.id,
                text,
                images.length ? images : undefined,
                pdfs.length ? pdfs : undefined,
                chatModel,
                paperModel,
                aborter.signal,
                isRegenerate,
                memoryIndex,
                pickedTemplateId || undefined
              );
            }
          }
        } else {
          // Greeting-only create (fast, no engine call), then the first
          // turn streams on it — the skills show up from the very first
          // message. A failure falls back to the proven paths below.
          const fresh = await createComposeSession(
            undefined,
            "chat",
            undefined,
            undefined,
            undefined,
            undefined,
            chatModel,
            paperModel
          );
          rememberSession(sessionSummaryOf(fresh));
          saveLocalChat(fresh); // the library row exists from the first tap
          setUrlSession(fresh.id);
          try {
            next = await streamComposeTurn(fresh.id, body, applySkillEvent, aborter.signal);
          } catch (e) {
            if (isSessionGoneError(e)) {
              // The fresh instance rotated before the turn landed —
              // rebuild + run in ONE request (the restore path).
              next = await createComposeSession(
                text || undefined,
                "chat",
                images[0],
                restorePayloadOf(fresh),
                pdfs.length ? pdfs : undefined,
                images.length > 1 ? images.slice(1) : undefined,
                chatModel,
                paperModel,
                memoryIndex,
                pickedTemplateId || undefined
              );
              rememberSession(sessionSummaryOf(next));
              setUrlSession(next.id);
            } else if (e instanceof StreamTurnError) {
              throw e;
            } else {
              next = await sendComposeMessage(
                fresh.id,
                text,
                images.length ? images : undefined,
                pdfs.length ? pdfs : undefined,
                chatModel,
                paperModel,
                aborter.signal,
                isRegenerate,
                memoryIndex,
                pickedTemplateId || undefined
              );
            }
          }
          void refreshSessions();
        }
        if (next) {
          setSession(next);
          // THE LIBRARY SAVE (user mandate: local storage for memories and
          // past chats) — every landed turn is on the device from now on.
          saveLocalChat(next);
          if (isHtmlArtifact(next.document)) {
            // THE PICK IS CONSUMED + the vision QA loop arms for this
            // version (the effect below screenshots the rendered A4).
            justLandedRef.current = `${next.document.doc_id}:${next.document.current}`;
            setPickedTemplateId(null);
            setLiveTemplates(null);
            setLiveOnboarding(null);
          }
          // The live onboarding handed over to the persisted message anchor.
          setLiveOnboarding(null);
          if (!hadTeacherMessages && text) {
            // UNIQUE NAMING: name the chat from the teacher's own words +
            // the clock, deduped library-wide; the server's copy follows
            // best-effort (rotation can't take the name away).
            const uniqueTitle = deriveUniqueChatTitle(
              text,
              listLocalChats().map((c) => c.title)
            );
            renameLocalChat(next.id, uniqueTitle);
            renameComposeSession(next.id, uniqueTitle)
              .then((renamed) => {
                rememberSession(sessionSummaryOf(renamed));
                setSession((prev) => (prev && prev.id === renamed.id ? renamed : prev));
                void refreshSessions(); // the shelf shows the final name
              })
              .catch(() => undefined);
            void refreshSessions();
          }
        }
      } catch (e) {
        if (userCancelRef.current) {
          // USER CANCEL (user mandate: "add a cancel and select different
          // model"): the words and attachments go back so the teacher can
          // pick another model and send again. No scary red banner.
          setInput(text);
          setPendingFiles(turnFiles ?? []);
          setError(
            "Aap ne rok diya — neeche se doosra model chunein aur dobara bhejein. " +
              "(You cancelled — pick a different model below and send again.)"
          );
        } else {
          setFailedSend({ text, files: turnFiles });
          setError(friendlyError(e));
        }
      } finally {
        setSending(false);
        setOptimistic(null);
        setOptimisticImage(null);
        setOptimisticFiles(null);
        setSkillRows([]);
        setSkillPhase(null);
      }
    },
    [session, sending, dictation, chatModel, paperModel, pickedTemplateId, applySkillEvent, setUrlSession, refreshSessions]
  );

  // ---- The template pick (STEP 1 of the strict UX flow) ---------------------

  /** The teacher tapped a visual template card: the pick rides the NEXT
   *  turn (its complete HTML becomes the author engine's base) and the
   *  card's selection is announced in the chat so the conversation stays
   *  honest about what was chosen. */
  const pickTemplate = useCallback(
    (t: TemplateDef) => {
      if (sending) return;
      setPickedTemplateId(t.id);
      // The pick rides THIS turn explicitly (stale-closure-proof).
      void send(`"${t.name}" design chun liya ✓ — ab baqi sawalat ke jawab dein.`, undefined, {
        template: t.id,
      });
    },
    [sending, send]
  );

  /** The guided onboarding card's pick: LOCK the design only (checkmark +
   *  scroll to Step 2) — the form's Generate tap sends pick + answers as
   *  one turn. Nothing auto-sends. */
  const pickTemplateQuiet = useCallback((t: TemplateDef) => {
    setPickedTemplateId(t.id);
  }, []);

  /** THE INSTANT PDF EXPORT (the spec's [⬇️ Instant Download PDF]): the
   *  sheets come off the SAME capture engine the preview renders — one
   *  engine, zero drift — and bind into a real A4 .pdf client-side. If the
   *  capture hiccups, the honest fallback prints the exact preview. */
  const instantDownload = useCallback(async () => {
    if (!htmlArtifact) return;
    const title = htmlArtifact.title || session?.title || "document";
    setPdfBusy(true);
    try {
      const shots =
        (await captureRef.current?.capturePages(2)) ||
        (await previewRef.current?.capturePages(2)) ||
        [];
      await downloadA4PdfFromShots(shots, title);
    } catch {
      try {
        previewRef.current?.print();
      } catch {
        setError("The PDF didn't come through — try again in a moment.");
      }
    } finally {
      setPdfBusy(false);
    }
  }, [htmlArtifact, session?.title]);

  // ---- THE VISION SELF-CORRECTION LOOP (the client half) --------------------

  /** When an artifact version lands (author/edit/regenerate/vision-fix),
   *  screenshot the rendered A4 sheets from the CAPTURE ENGINE and send
   *  them to the VLM; a caught visual bug triggers the autonomous rewrite —
   *  the corrected artifact hot-swaps into the preview. Runs no matter
   *  which pane is open (the capture host renders offscreen). An honest
   *  stand-down on any hiccup, and a 3-round chain cap so a pathological
   *  document can never loop forever. */
  // The "clean" verdict is news for a moment, then it gets out of the way.
  useEffect(() => {
    if (vision.state !== "ready") return;
    const t = setTimeout(() => setVision({ state: "idle" }), 4000);
    return () => clearTimeout(t);
  }, [vision.state]);

  useEffect(() => {
    const doc = session?.document;
    if (!isHtmlArtifact(doc) || sending) return;
    const mark = `${doc.doc_id}:${doc.current}`;
    if (!justLandedRef.current || justLandedRef.current !== mark) return;
    // THE CHAIN CAP: the auto-fix loop counts rounds per document; a
    // different doc resets it, and 3 rounds stand down honestly.
    const chain = qaChainRef.current;
    const rounds = chain && chain.docId === doc.doc_id ? chain.rounds : 0;
    if (rounds >= 3) {
      setVision({ state: "failed" });
      return;
    }
    let cancelled = false;
    setVision({ state: "checking" });
    const run = async () => {
      try {
        // Let the capture iframe finish laying out (late fonts, images).
        await new Promise((r) => setTimeout(r, 900));
        if (cancelled) return;
        const shots =
          (await captureRef.current?.capturePages(1.2)) ||
          (await previewRef.current?.capturePages(1.2)) ||
          [];
        if (cancelled) return;
        if (!shots || shots.length === 0) {
          setVision({ state: "idle" });
          return;
        }
        qaChainRef.current = { docId: doc.doc_id, rounds: rounds + 1 };
        const res = await runVisionQA(session!.id, doc.doc_id, shots);
        if (cancelled) return;
        if (res.verdict === "fixed" && res.document) {
          // Arm for the fixed version FIRST (the state update re-runs this
          // effect; the mark below keeps it from looping).
          justLandedRef.current = `${res.document.doc_id}:${res.document.current}`;
          setSession((prev) =>
            prev && prev.id === session!.id ? { ...prev, document: res.document ?? null } : prev
          );
          setVision({ state: "fixed", issues: res.issues?.length || 0 });
          // The fixed card pops into the stream — point at it.
          window.setTimeout(() => {
            triggerGuidancePop(
              window.document.querySelector(`[data-doc-card="${res.document?.doc_id}"]`),
              "Auto-fixed ✓ — tap to view",
              "emerald",
              { badgeId: "sd-badge-vision-fixed", badgeMs: 2800 }
            );
          }, 500);
        } else if (res.verdict === "ready") {
          setVision({ state: "ready" });
        } else {
          // fix_failed / unknown — stand down honestly, keep the current art.
          setVision(res.verdict === "fix_failed" ? { state: "failed" } : { state: "idle" });
        }
      } catch {
        if (!cancelled) setVision({ state: "idle" });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [session?.document, session?.id, sending]);

  // ---- Session actions -----------------------------------------------------

  /** THE LIBRARY OPEN (user mandate: a past paper shows on screen from any
   *  chat) — the full record comes off THIS DEVICE, so a paper made a year
   *  ago opens in its own slide-over no matter what the server holds. */
  const openRecalledChat = useCallback((chatId: string) => {
    const rec = loadLocalChat(chatId);
    if (!rec) {
      setError(
        "That paper isn't on this device anymore — the library record was cleared. " +
          "(Woh paper is device par nahi raha — library se hat gaya.)"
      );
      return;
    }
    setRecallView({
      id: rec.id,
      title: rec.title,
      language: rec.language || "sindhi",
      mode: (rec.mode as ComposeMode) || "chat",
      paper: rec.paper,
      document: rec.document,
      intake: rec.intake ?? undefined,
      messages: rec.messages,
      created_at: rec.created_at ?? undefined,
      updated_at: rec.updated_at ?? undefined,
    });
    setRecallPages(1);
  }, []);

  const newPaper = useCallback(() => {
    setSession(null);
    setPaperOpen(false);
    setInput("");
    setError(null);
    setFailedSend(null);
    setPages(1);
    setSidebarOpen(false);
    setSkillRows([]);
    setSkillPhase(null);
    setUrlSession(null);
  }, [setUrlSession]);

  const selectSession = useCallback(
    async (id: string) => {
      setSidebarOpen(false);
      if (session?.id === id) return;
      setError(null);
      setFailedSend(null);
      setPaperOpen(false);
      try {
        const s = await fetchComposeSession(id);
        setSession(s);
        saveLocalChat(s); // refresh the device library copy
        rememberSession(sessionSummaryOf(s));
        setUrlSession(id);
      } catch {
        // THE LOCAL REOPEN (user mandate: local storage retains past chats):
        // the server instance rotated, but this device kept the whole chat —
        // reopen it from the library instead of dead-ending.
        const rec = loadLocalChat(id);
        if (rec) {
          setSession({
            id: rec.id,
            title: rec.title,
            language: rec.language || "sindhi",
            mode: (rec.mode as ComposeMode) || "chat",
            paper: rec.paper,
            document: rec.document,
            intake: rec.intake ?? undefined,
            messages: rec.messages,
            created_at: rec.created_at ?? undefined,
            updated_at: rec.updated_at ?? undefined,
          });
          setUrlSession(id);
          return;
        }
        forgetSession(id);
        void refreshSessions();
        setError("That chat is gone — its storage rotated. Start a new paper.");
      }
    },
    [session?.id, setUrlSession, refreshSessions]
  );

  const renameSession = useCallback(
    async (id: string, title: string) => {
      // THE LIBRARY FIRST: the unique name lives on the device — a server
      // rotation can never take it back (user mandate: unique naming).
      renameLocalChat(id, title);
      try {
        const s = await renameComposeSession(id, title);
        rememberSession(sessionSummaryOf(s));
        if (session?.id === id) setSession((prev) => (prev && prev.id === id ? s : prev));
      } catch {
        /* the local name stands */
      }
      void refreshSessions();
    },
    [session?.id, refreshSessions]
  );

  const deleteSession = useCallback(
    async (id: string) => {
      deleteComposeSession(id).catch(() => undefined);
      forgetSession(id);
      deleteLocalChat(id); // gone from the device library too
      if (session?.id === id) {
        setSession(null);
        setUrlSession(null);
      }
      void refreshSessions();
    },
    [session?.id, setUrlSession, refreshSessions]
  );

  // ---- Attachments: photos & PDFs, NOTHING auto-sends ---------------------

  const readAsDataUrl = (f: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsDataURL(f);
    });

  /** Accept every picked photo/PDF into the tray (user mandate: "add as
   *  many images or docs they wants… wait for user to send"). NOTHING is
   *  transmitted here — the tray empties only on Send. */
  const handleGalleryPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = "";
      if (!picked.length) return;
      const room = MAX_ATTACHMENTS - pendingFiles.length;
      if (room <= 0) {
        setError(
          `Up to ${MAX_ATTACHMENTS} attachments per message — send these in the next one. ` +
            `(Aik message mein ${MAX_ATTACHMENTS} tak — baqi aglay message mein bhejein.)`
        );
        return;
      }
      let pdfCount = pendingFiles.filter((f) => f.kind === "pdf").length;
      const accepted: PendingAttachment[] = [];
      for (const f of picked.slice(0, room)) {
        const isPdf = f.type === "application/pdf";
        const isImage = f.type.startsWith("image/");
        if (!isPdf && !isImage) {
          setError(`"${f.name}" — photos and PDF files only. (Sirf photos aur PDF files.)`);
          continue;
        }
        if (isPdf) {
          if (pdfCount >= MAX_PDF_FILES) {
            setError(`Up to ${MAX_PDF_FILES} PDFs per message — send the rest in the next one.`);
            continue;
          }
          if (f.size > MAX_PDF_BYTES) {
            setError(`"${f.name}" is too large — the limit is 2.5MB per PDF.`);
            continue;
          }
          try {
            const dataUrl = await readAsDataUrl(f);
            if (!dataUrl.startsWith("data:application/pdf;base64,")) {
              setError(`"${f.name}" isn't a readable PDF — try another file.`);
              continue;
            }
            accepted.push({ kind: "pdf", name: f.name, data_url: dataUrl });
            pdfCount += 1;
          } catch {
            setError(`Couldn't read "${f.name}" — try again.`);
          }
        } else {
          if (pendingFiles.filter((x) => x.kind === "image").length + accepted.filter((x) => x.kind === "image").length >= MAX_IMAGE_FILES) {
            setError(`Up to ${MAX_IMAGE_FILES} photos per message — send the rest in the next one.`);
            continue;
          }
          try {
            const dataUrl = await fileToJpegDataUrl(f);
            accepted.push({ kind: "image", name: f.name || "photo.jpg", data_url: dataUrl });
          } catch {
            setError(`Couldn't read "${f.name}" — try another photo.`);
          }
        }
      }
      if (!accepted.length) return;
      const next = [...pendingFiles, ...accepted].slice(0, MAX_ATTACHMENTS);
      const totalChars = next.reduce((n, a) => n + a.data_url.length, 0);
      if (totalChars > MAX_PAYLOAD_CHARS) {
        setError(
          "That's too much for one message — send some of it in the next one. " +
            "(Yeh aik message ke liye bohat hai — kuch aglay message mein bhejein.)"
        );
        return;
      }
      setPendingFiles(next);
      setError(null);
    },
    [pendingFiles]
  );

  /** A camera capture lands in the same tray — it does NOT fire by itself
   *  (user mandate: wait for the teacher to press Send). */
  const handleCameraCapture = useCallback(
    (dataUrl: string) => {
      setCameraOpen(false);
      if (pendingFiles.length >= MAX_ATTACHMENTS) {
        setError(
          "The tray is full — send these first, then add the photo. " +
            "(Pehlay yeh bhej dein, phir photo add karein.)"
        );
        return;
      }
      const next: PendingAttachment[] = [
        ...pendingFiles,
        { kind: "image", name: `photo-${pendingFiles.length + 1}.jpg`, data_url: dataUrl },
      ];
      if (next.reduce((n, a) => n + a.data_url.length, 0) > MAX_PAYLOAD_CHARS) {
        setError(
          "This photo is too much together with the others — send these first, then the photo. " +
            "(Pehlay yeh bhej dein, phir photo bhejein.)"
        );
        return;
      }
      setPendingFiles(next);
      setError(null);
    },
    [pendingFiles]
  );

  // ---- Derived view state ----------------------------------------------------

  const messages = session?.messages ?? [];
  // The carousel's anchor: the LAST assistant message that opened the
  // template flow — the cards render under exactly that message.
  const templatesAnchorIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "assistant" && (m.meta?.tool_events || []).some((e) => e.type === "templates_shown")) {
        return i;
      }
    }
    return -1;
  }, [messages]);

  // THE GUIDED ONBOARDING anchor: the last assistant message whose meta
  // carries the structured onboarding card (carousel + at-most-7 fields).
  const onboardingAnchor = useMemo<{
    index: number;
    category: string;
    questions: OnboardingQuestion[];
  } | null>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const ev = (m.meta?.tool_events || []).find(
        (e) => e.type === "onboarding_shown" && Array.isArray(e.questions) && e.questions.length
      );
      if (ev) {
        return {
          index: i,
          category: String(ev.category || "general"),
          questions: (ev.questions as unknown as Record<string, unknown>[])
            .slice(0, 7)
            .map((q, qi) => ({
              id: String(q?.id || `q${qi + 1}`),
              label: String(q?.label || `Question ${qi + 1}`),
              placeholder: String(q?.placeholder || ""),
              type: q?.type === "date" ? "date" : "text",
              required: q?.required === true,
            })),
        };
      }
    }
    return null;
  }, [messages]);

  // The last message that landed a document — the onboarding card closes
  // once the flow it started has produced its artifact.
  const docLandedIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        m.role === "assistant" &&
        (m.meta?.tool_events || []).some(
          (e) => e.type === "document_created" || e.type === "document_edited"
        )
      ) {
        return i;
      }
    }
    return -1;
  }, [messages]);

  const lastMessage = messages.length ? messages[messages.length - 1] : null;

  /** The engine flagged its own last reply as failed → offer a retry that
   *  resends the teacher's last payload (words AND photo). */
  const engineError =
    !!lastMessage && lastMessage.role === "assistant" && lastMessage.meta?.engine_error === true;

  const retryPayload = useMemo<{
    text: string;
    files?: PendingAttachment[];
  } | null>(() => {
    if (failedSend) return failedSend;
    if (!engineError) return null;
    for (let i = messages.length - 2; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "teacher") {
        // Rebuild the photo attachments from the stored meta (the single
        // camera path + the multi-photo tray list). PDFs only ride the
        // original send's payload — the retry restores words + photos.
        const urls: string[] = [];
        if (typeof m.meta?.image_data_url === "string" && m.meta.image_data_url)
          urls.push(m.meta.image_data_url);
        if (Array.isArray(m.meta?.images))
          for (const u of m.meta.images as string[])
            if (typeof u === "string" && u && !urls.includes(u)) urls.push(u);
        return {
          text: m.text,
          files: urls.map((data_url, fi) => ({
            kind: "image" as const,
            name: `photo-${fi + 1}.jpg`,
            data_url,
          })),
        };
      }
    }
    return null;
  }, [failedSend, engineError, messages]);

  /** The agent invited a photo → the camera button inverts. */
  const suggestCamera =
    !sending &&
    !engineError &&
    !!lastMessage &&
    lastMessage.role === "assistant" &&
    lastMessage.meta?.suggest_camera === true;

  // ---- REGENERATE (user mandate: "a little retry option for a fully
  //      generated answer") — the artifact on screen can be redone as a
  //      FRESH alternative with the same requirements; the backend releases
  //      the mandatory-interrogation gate for it (it already ran). */
  const canRegenerate = !sending && !!session && hasArtifact;
  const lastTeacherText = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "teacher") return messages[i].text || "";
    }
    return "";
  }, [messages]);
  const regenerateLast = useCallback(() => {
    if (!canRegenerate) return;
    void send(lastTeacherText, undefined, { regenerate: true });
  }, [canRegenerate, send, lastTeacherText]);

  const sessionGone = !!error && error.toLowerCase().includes("not found on this server instance");
  const empty = messages.length === 0 && !sending && !optimistic;

  const engineDot =
    !health || health.status === "unreachable"
      ? "bg-zinc-300"
      : health.gemini_configured
      ? "bg-zinc-900"
      : "bg-amber-500";

  // ---- Render ---------------------------------------------------------------

  const handleDownloadFile = useCallback((fileId: string, filename?: string) => {
    downloadComposeFile(fileId, filename).catch(() =>
      setError("The file didn't come through — produce it again in the chat.")
    );
  }, []);

  const sidebarBody = (
    <SessionSidebar
      sessions={sessions}
      activeId={session?.id ?? null}
      loading={sessionsLoading}
      onNew={newPaper}
      onSelect={(id) => void selectSession(id)}
      onRename={(id, t) => void renameSession(id, t)}
      onDelete={(id) => void deleteSession(id)}
    />
  );

  /** THE INSPECTOR'S PINNED BOTTOM BAR (spec Section 3B): "Tell AI what to
   *  change..." + Download PDF. A submitted change runs the normal turn —
   *  the sheet updates live (shimmer) and the fresh version flashes its
   *  data-just-updated blocks inside the canvas. */
  const submitInspectorEdit = useCallback(() => {
    const t = inspectorInput.trim();
    if (!t || sending || !htmlArtifact) return;
    setInspectorInput("");
    void send(t);
  }, [inspectorInput, sending, htmlArtifact, send]);

  const inspectorBar = htmlArtifact ? (
    <div className="shrink-0 bg-white border-t border-zinc-200 px-2.5 py-2 flex items-center gap-2">
      <input
        value={inspectorInput}
        onChange={(e) => setInspectorInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submitInspectorEdit();
          }
        }}
        disabled={sending}
        placeholder="Tell AI what to change…"
        aria-label="Tell AI what to change on this document"
        className="flex-1 min-w-0 h-12 rounded-xl border-2 border-zinc-300 bg-white px-3.5 text-[15px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition disabled:opacity-50"
      />
      <button
        onClick={submitInspectorEdit}
        disabled={sending || !inspectorInput.trim()}
        className="shrink-0 w-12 h-12 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white flex items-center justify-center transition disabled:opacity-40"
        title="Send the change to the AI"
        aria-label="Send the change to the AI"
      >
        {sending ? (
          <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
        ) : (
          <Send className="w-5 h-5" />
        )}
      </button>
      <button
        onClick={() => void instantDownload()}
        disabled={pdfBusy || sending}
        className="shrink-0 h-12 px-4 rounded-xl border-2 border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[14px] font-bold flex items-center gap-1.5 transition disabled:opacity-50"
        title="Instant Download PDF — the exact A4 sheets you see"
      >
        {pdfBusy ? <Loader2 className="w-4.5 h-4.5 animate-spin" /> : <Download className="w-4.5 h-4.5" />}
        <span className="hidden sm:inline">Download PDF</span>
      </button>
    </div>
  ) : null;

  return (
    <div className="h-dvh flex bg-zinc-100 text-zinc-900 overflow-hidden">
      {/* Desktop rail */}
      <aside className="hidden lg:block w-72 shrink-0 border-r border-zinc-200 bg-white">
        {sidebarBody}
      </aside>

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-label="Chat history">
          <button
            className="absolute inset-0 bg-black/30"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close chat history"
          />
          <div className="absolute left-0 top-0 bottom-0 w-72 shadow-2xl animate-slide-in-left">
            {sidebarBody}
          </div>
        </div>
      )}

      {/* The conversation column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-12 shrink-0 flex items-center gap-2 px-2 sm:px-4 bg-white border-b border-zinc-200">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden w-10 h-10 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Chat history"
            aria-label="Open chat history"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2 min-w-0">
            {/* The face of the app — Golu thinks while the engine works. */}
            <Mascot
              state={sending ? "thinking" : "idle"}
              size={30}
              label="Golu, the SonarDocs paper companion"
            />
            <div className="min-w-0">
              <h1 className="font-bold text-[15px] leading-tight text-zinc-900 truncate">
                SonarDocs
              </h1>
              <p className="hidden sm:flex items-center gap-1.5 text-[11px] text-zinc-400 leading-tight">
                <span className={`w-1.5 h-1.5 rounded-full ${engineDot}`} title="Engine status" />
                {session?.title ? session.title : "chat your docs into existence"}
              </p>
            </div>
          </div>

          <div className="flex-1" />

          {hasArtifact && (
            <button
              onClick={() => (htmlArtifact ? setPreviewOpen(true) : setPaperOpen(true))}
              className="h-9 px-3 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-bold flex items-center gap-1.5 transition"
              title={document ? "Open the current document" : "Open the current paper"}
            >
              <FileText className="w-3.5 h-3.5" />
              {document ? (htmlArtifact ? "A4 Preview" : "Document") : "Paper"}
            </button>
          )}
          <button
            onClick={newPaper}
            className="h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition"
            title="Start a new paper"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New</span>
          </button>
        </header>

        {/* Transcript */}
        <main ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll">
          {empty ? (
            <div className="min-h-full flex flex-col items-center justify-center px-4 py-10">
              <Mascot state="idle" size={92} label="Golu, your docs companion" />
              <h2 className="mt-4 text-xl sm:text-2xl font-bold text-zinc-900 text-center">
                Chat your docs into existence.
              </h2>
              <p className="mt-2 text-sm text-zinc-500 text-center max-w-md leading-relaxed">
                Just talk — the AI asks for what it needs, builds and checks the document, and
                hands you the PDF. Nothing else to learn.
              </p>

              {/* The essentials pop-ups (user mandate: in chat, without voice,
                  asking about the essentials — shown as AI messages). */}
              <div className="mt-7 w-full flex justify-center">
                <EssentialsFlow onCompose={handleEssentialsCompose} />
              </div>

              <button
                onClick={() => setVoiceOpen(true)}
                className="mt-7 h-12 px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center gap-2 transition shadow-sm"
                title="Talk to Golu in Urdu — the voice interrogation"
              >
                <Mic className="w-4 h-4" />
                Bol kar banao — Golu se Urdu mein baat karein
              </button>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto px-3 sm:px-4 py-4 space-y-4">
              {messages.map((m, i) => {
                const img = typeof m.meta?.image_data_url === "string" ? m.meta.image_data_url : null;
                const imgs: string[] = Array.isArray(m.meta?.images)
                  ? (m.meta?.images as string[]).filter((u) => typeof u === "string" && u)
                  : img
                  ? [img]
                  : [];
                const composedEvent = (m.meta?.tool_events || []).find(
                  (e) => e.type === "paper_composed"
                );
                const panels: { data: PanelData; variant: "details" | "interrogate" }[] =
                  (m.meta?.tool_events || [])
                    .filter(
                      (e) =>
                        (e.type === "asked_details" || e.type === "interrogated") &&
                        e.panel?.questions?.length
                    )
                    .map((e) => ({
                      data: e.panel as PanelData,
                      variant:
                        // The interrogate variant for the MANDATORY
                        // pre-creation interrogation — and for ANY panel
                        // before an artifact exists (nothing made yet, so
                        // the panel IS the interrogation, whatever legacy
                        // name an old session's event carries).
                        e.type === "interrogated" || !hasArtifact
                          ? ("interrogate" as const)
                          : ("details" as const),
                    }));
                const stamp = m.role === "assistant" ? metaStamp(m.meta) : null;
                const isLast = i === messages.length - 1;
                return (
                  <div
                    key={i}
                    className={`flex flex-col animate-fade-up ${
                      m.role === "teacher" ? "items-end" : "items-start"
                    }`}
                  >
                    {m.role === "assistant" && (
                      // The face on every reply — Golu speaks here.
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <Mascot
                          state={isLast && sending ? "thinking" : "idle"}
                          size={22}
                          label="Golu"
                        />
                        <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                          Golu
                        </span>
                      </div>
                    )}
                    {m.text && (
                      <div
                        className={
                          m.role === "teacher"
                            ? "max-w-[85%] bg-zinc-900 text-white rounded-2xl rounded-br-md px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap shadow-sm"
                            : "max-w-full bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap shadow-sm"
                        }
                      >
                        {m.text}
                      </div>
                    )}

                    {/* Copy (prompt/reply) — user mandate: a copy button on
                        every message; works on teacher and assistant turns. */}
                    {m.text && <CopyButton text={m.text} className="mt-1 px-1" />}

                    {imgs.length > 0 && (
                      // Teacher photo turn — one thumbnail, or a grid when
                      // several photos rode the same message.
                      <div
                        className={`mt-1.5 flex flex-wrap gap-1.5 ${
                          imgs.length === 1 ? "" : "max-w-[85%]"
                        }`}
                      >
                        {imgs.map((u, ui) => (
                          <img
                            key={ui}
                            src={u}
                            alt={`Photo you sent (${ui + 1})`}
                            className={
                              imgs.length === 1
                                ? "max-w-[60%] max-h-56 rounded-xl border border-zinc-200 shadow-sm cursor-zoom-in"
                                : "w-24 h-24 object-cover rounded-xl border border-zinc-200 shadow-sm cursor-zoom-in"
                            }
                            onClick={() => window.open(u, "_blank", "noopener")}
                          />
                        ))}
                      </div>
                    )}

                    {m.role === "teacher" &&
                      Array.isArray(m.meta?.file_names) &&
                      (m.meta?.file_names as string[]).length > 0 && (
                        // Teacher PDF attachments — muted chips under the bubble.
                        <div className="mt-1.5 flex flex-wrap gap-1 justify-end">
                          {(m.meta?.file_names as string[]).map((n, fi) => (
                            <span
                              key={fi}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-zinc-100 border border-zinc-200 text-zinc-500 max-w-[220px]"
                            >
                              <FileText className="w-3 h-3 shrink-0" />
                              <span className="truncate">{n}</span>
                            </span>
                          ))}
                        </div>
                      )}

                    {m.role === "assistant" && (
                      <div className="px-1">
                        <ToolEventChips
                          meta={m.meta ?? {}}
                          busy={sending}
                          onDownloadPdf={() => {
                            if (!session) return;
                            // THE INSTANT DOWNLOAD (the spec's Section 3):
                            // the html artifact binds into a real A4 .pdf
                            // from the same sheets the preview renders —
                            // one engine, zero drift, no print dialog.
                            if (htmlArtifact) {
                              void instantDownload();
                              return;
                            }
                            downloadComposePdf(session.id, session.title || "paper").catch(() =>
                              setError("The PDF didn't come through — try again in a moment.")
                            );
                          }}
                          onShare={() => {
                            if (!session) return;
                            shareComposePdf(session.id, session.title || "paper").catch(() =>
                              setError("Sharing didn't go through — try again in a moment.")
                            );
                          }}
                          onDownloadFile={handleDownloadFile}
                        />
                      </div>
                    )}

                    {/* The interrogation panel — pops up as part of the AI's
                        message; cards fill locally, nothing auto-sends. The
                        interrogate variant is the MANDATORY pre-creation
                        interrogation (user mandate) with the AI's personalized
                        intro. */}
                    {m.role === "assistant" &&
                      panels.map((p, pi) => (
                        <QuestionPanel
                          key={`panel-${pi}`}
                          panel={p.data}
                          variant={p.variant}
                          busy={sending}
                          onSubmit={(txt) => void send(txt)}
                        />
                      ))}

                    {/* THE LIBRARY CARD (user mandate: a past paper shows on
                        screen from any chat) — recall_paper's match, with
                        the full artifact one tap away on this device. */}
                    {m.role === "assistant" &&
                      (m.meta?.tool_events || [])
                        .filter((e) => e.type === "recalled")
                        .map((ev, ri) => (
                          <RecalledPaperCard
                            key={`recalled-${i}-${ri}`}
                            event={ev as ComposeToolEvent & { type: "recalled" }}
                            busy={sending}
                            onOpen={openRecalledChat}
                          />
                        ))}

                    {/* The paper card — the artifact the agent just created,
                        surfaced inside the conversation. */}
                    {composedEvent && paper && (
                      <button
                        onClick={() => setPaperOpen(true)}
                        className="mt-1.5 max-w-full w-full sm:w-auto flex items-center gap-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 px-3.5 py-2.5 text-left transition shadow-sm group"
                      >
                        <span className="w-9 h-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-bold text-zinc-900 truncate max-w-[220px] sm:max-w-xs">
                            {paper.header?.exam_title || paper.header?.subject_name || session?.title || "Your paper"}
                          </span>
                          <span className="block text-[11px] text-zinc-500 font-medium">
                            {typeof composedEvent.questions === "number"
                              ? `${composedEvent.questions} questions · tap to open`
                              : "Tap to open the paper"}
                          </span>
                        </span>
                      </button>
                    )}

                    {/* THE INLINE A4 DOCUMENT CARD (the de-skilled pivot,
                        the spec's Section 3): the document the Architect
                        just wrote — a live mini-A4 thumbnail of the REAL
                        compiled page 1, the version + change badge, and the
                        guided action bar. History events whose html has
                        rotated away fall back to the compact chip. */}
                    {m.role === "assistant" &&
                      (m.meta?.tool_events || [])
                        .filter(
                          (e) =>
                            (e.type === "document_created" || e.type === "document_edited" ||
                              e.type === "vision_fixed") &&
                            typeof e.doc_id === "string"
                        )
                        .map((ev, di) => {
                          const live =
                            htmlArtifact && ev.doc_id === htmlArtifact.doc_id ? htmlArtifact : null;
                          const vHtml = live
                            ? ev.version === live.current
                              ? live.html
                              : (live.versions || []).find((vv) => vv.v === ev.version)?.html || live.html
                            : "";
                          const evKey = `${ev.doc_id}:${ev.version}`;
                          const justArrived = justLandedRef.current === evKey && i === messages.length - 1;
                          if (vHtml) {
                            return (
                              <Fragment key={`doc-${di}`}>
                                <DocumentCard
                                  docId={String(ev.doc_id)}
                                  version={typeof ev.version === "number" ? ev.version : live?.current || 1}
                                  title={String(ev.title || live?.title || session?.title || "Your document")}
                                  summary={typeof ev.summary === "string" ? ev.summary : undefined}
                                  pages={typeof ev.pages === "number" ? ev.pages : undefined}
                                  html={vHtml}
                                  busy={sending}
                                  justArrived={justArrived}
                                  onOpen={() => setPreviewOpen(true)}
                                  onDownload={() => void instantDownload()}
                                />
                                {/* THE VISION STATUS BADGES (the spec's Section
                                    5): the self-correction loop's live progress
                                    rides the newest card — amber while it works,
                                    emerald when verified. */}
                                {i === messages.length - 1 && vision.state !== "idle" && (
                                  <div
                                    role="status"
                                    aria-live="polite"
                                    className={`mt-2 inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-bold shadow-sm animate-pop-in ${
                                      vision.state === "checking"
                                        ? "bg-amber-50 border-amber-300 text-amber-800"
                                        : vision.state === "fixed"
                                        ? "bg-emerald-50 border-emerald-400 text-emerald-800"
                                        : vision.state === "ready"
                                        ? "bg-emerald-50 border-emerald-400 text-emerald-800"
                                        : "bg-amber-50 border-amber-300 text-amber-800"
                                    }`}
                                  >
                                    {(vision.state === "checking" || vision.state === "failed") && (
                                      <span className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin shrink-0" />
                                    )}
                                    {vision.state === "checking"
                                      ? "AI is checking the A4 layout…"
                                      : vision.state === "fixed"
                                      ? `✅ AI spotted ${vision.issues || 1} layout issue${(vision.issues || 1) === 1 ? "" : "s"} — auto-fixed ✓ Layout verified to fit A4.`
                                      : vision.state === "ready"
                                      ? "✅ Layout verified & formatted to fit A4."
                                      : "AI couldn't fully auto-fix the layout — tell AI what to change below the PDF."}
                                  </div>
                                )}
                              </Fragment>
                            );
                          }
                          return (
                            <button
                              key={`doc-${di}`}
                              onClick={() => setPreviewOpen(true)}
                              className="mt-1.5 max-w-full w-full sm:w-auto flex items-center gap-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 px-3.5 py-2.5 text-left transition shadow-sm"
                            >
                              <span className="w-9 h-9 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                                <FileText className="w-5 h-5" />
                              </span>
                              <span className="min-w-0">
                                <span className="block text-sm font-bold text-zinc-900 truncate max-w-[220px] sm:max-w-xs">
                                  {(ev.title as string) || htmlArtifact?.title || session?.title || "Your document"}
                                </span>
                                <span className="block text-[11px] text-zinc-500 font-medium">
                                  Doc #{String(ev.doc_id).replace(/^doc_/, "")} • Version {typeof ev.version === "number" ? ev.version : 1}
                                  {typeof ev.pages === "number" ? ` · ${ev.pages} page${ev.pages === 1 ? "" : "s"}` : ""}
                                  {" · tap to open"}
                                </span>
                              </span>
                            </button>
                          );
                        })}

                    {/* The model's own <status_pop> badges (the vision-loop
                        protocol) — small progress chips under the reply. */}
                    {m.role === "assistant" &&
                      (m.meta?.tool_events || [])
                        .filter((e) => e.type === "status_pop")
                        .map((ev, pi) => (
                          <div
                            key={`pop-${pi}`}
                            role="status"
                            className={`mt-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-bold animate-pop-in ${
                              ev.pop_type === "ready"
                                ? "bg-emerald-50 border-emerald-400 text-emerald-800"
                                : "bg-amber-50 border-amber-300 text-amber-800"
                            }`}
                          >
                            {String(ev.text || "")}
                          </div>
                        ))}

                    {/* THE GUIDED ONBOARDING CARD (Step 1 + Step 2 of the
                        strict UX flow, one card): the template carousel and
                        the at-most-7 question form. Closes when the flow
                        produced its document. */}
                    {m.role === "assistant" &&
                      onboardingAnchor &&
                      i === onboardingAnchor.index &&
                      i > docLandedIndex &&
                      templates.length > 0 && (
                        <OnboardingFlow
                          templates={templates}
                          questions={onboardingAnchor.questions}
                          pickedId={pickedTemplateId}
                          busy={sending}
                          onPick={pickTemplateQuiet}
                          onSubmit={(txt) => void send(txt, undefined, { template: pickedTemplateId })}
                        />
                      )}

                    {/* THE LEGACY CAROUSEL (old sessions' templates_shown
                        events — kept so no past chat loses its flow). */}
                    {m.role === "assistant" &&
                      !onboardingAnchor &&
                      i === templatesAnchorIndex &&
                      i > docLandedIndex &&
                      pickedTemplateId === null &&
                      templates.length > 0 && (
                        <TemplateCarousel
                          templates={templates}
                          pickedId={pickedTemplateId}
                          busy={sending}
                          onPick={pickTemplate}
                        />
                      )}

                    {stamp && isLast && (
                      <span className="px-1 mt-0.5 text-[10px] text-zinc-400 font-medium">{stamp}</span>
                    )}
                  </div>
                );
              })}

              {/* The LIVE GUIDED ONBOARDING (the onboarding event arrived
                  mid-stream, before the final verdict pins it onto the
                  message meta). */}
              {sending && liveOnboarding && (
                <OnboardingFlow
                  templates={templates}
                  questions={liveOnboarding.questions}
                  pickedId={pickedTemplateId}
                  busy={sending}
                  onPick={pickTemplateQuiet}
                  onSubmit={(txt) => void send(txt, undefined, { template: pickedTemplateId })}
                />
              )}

              {/* The LIVE legacy carousel (the old templates event arrived
                  mid-stream). */}
              {sending && !liveOnboarding && liveTemplates && pickedTemplateId === null && (
                <TemplateCarousel
                  templates={templates}
                  pickedId={pickedTemplateId}
                  busy={sending}
                  onPick={pickTemplate}
                />
              )}

              {/* The REGENERATE chip (user mandate: "a little retry option
                  for a fully generated answer") — one tap remakes the
                  artifact on screen as a fresh alternative; the previous
                  version stays in the version tabs. */}
              {canRegenerate && (
                <div className="flex px-1">
                  <button
                    onClick={regenerateLast}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-zinc-300 bg-white text-zinc-600 hover:border-zinc-500 hover:text-zinc-900 text-[12px] font-bold transition"
                    title="Make a fresh alternative with the same details — the old version stays in the tabs"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Dobarah banayein · Regenerate
                  </button>
                </div>
              )}

              {/* Optimistic teacher bubble while the engine thinks — the
                  LIVE skill rail (user mandate) rides under it when the
                  stream reports skills; the plain phrase is the fallback. */}
              {(optimistic || optimisticImage || optimisticFiles) && (
                <div className="flex flex-col items-end animate-fade-up">
                  {optimistic && (
                    <div className="max-w-[85%] bg-zinc-900 text-white rounded-2xl rounded-br-md px-4 py-3 text-[16px] leading-relaxed shadow-sm">
                      {optimistic}
                    </div>
                  )}
                  {optimisticFiles && optimisticFiles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1 justify-end">
                      {optimisticFiles.map((n, fi) => (
                        <span
                          key={fi}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-zinc-100 border border-zinc-200 text-zinc-500 max-w-[220px]"
                        >
                          <FileText className="w-3 h-3 shrink-0" />
                          <span className="truncate">{n}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {optimisticImage && (
                    <img
                      src={optimisticImage}
                      alt="Photo you are sending"
                      className="mt-1.5 max-w-[60%] max-h-56 rounded-xl border border-zinc-200 shadow-sm"
                    />
                  )}
                  {/* The rail (or the plain phrase) and the CANCEL sit side
                      by side — cancel must be reachable in every state. */}
                  <div className="w-full flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {skillRows.length > 0 || skillPhase ? (
                        <SkillRail
                          rows={skillRows}
                          phase={skillPhase}
                          elapsed={elapsed}
                          etaText={workingPhrase(Boolean(optimisticImage))}
                        />
                      ) : (
                        <div className="mt-2 flex items-center gap-2 text-xs text-zinc-400 px-1">
                          <span className="w-3 h-3 border-2 border-zinc-300 border-t-zinc-800 rounded-full animate-spin shrink-0" />
                          <span className="min-w-0 truncate">
                            {workingPhrase(Boolean(optimisticImage))}
                            {elapsed > 0 ? ` · ${elapsed}s` : ""}
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={cancelSend}
                      className="mt-2 shrink-0 h-9 px-3.5 rounded-full border border-zinc-300 bg-white text-zinc-600 hover:border-red-400 hover:text-red-700 text-[12px] font-bold transition"
                      title="Cancel this turn — then pick a different model and send again"
                    >
                      Cancel · روکیں
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>

        {/* Composer dock */}
        <footer className="shrink-0 bg-zinc-100 px-3 sm:px-4 pb-3 pt-1.5">
          <div className="max-w-2xl mx-auto space-y-1.5">
            {/* Model select (user mandate: "add a model select feature here")
                — the ORCHESTRATOR's brain, persisted on the device; the rail
                above shows what the chosen brain does with its skills. */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-3 min-w-0">
                <label className="inline-flex items-center gap-1.5">
                  <span className="hidden sm:inline text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    Model
                  </span>
                  <select
                    value={chatModel}
                    onChange={(e) => {
                      setChatModelState(e.target.value);
                      setChatModel(e.target.value);
                    }}
                    disabled={sending}
                    className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-[11px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 disabled:opacity-50 cursor-pointer"
                    aria-label="Chat model — the brain the AI thinks with"
                    title="The brain the chat AI thinks with"
                  >
                    {CHAT_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} — {m.desc}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="hidden sm:inline text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    Paper
                  </span>
                  <select
                    value={paperModel}
                    onChange={(e) => {
                      setPaperModelState(e.target.value);
                      setPaperModel(e.target.value);
                    }}
                    disabled={sending}
                    className="h-8 rounded-lg border border-zinc-200 bg-white px-2 text-[11px] font-semibold text-zinc-700 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 disabled:opacity-50 cursor-pointer"
                    aria-label="Paper engine — the brain that writes and edits the papers and documents"
                    title="The brain that writes and edits papers & documents (model select for the paper engine)"
                  >
                    {PAPER_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} — {m.desc}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="hidden lg:block text-[10px] text-zinc-400 truncate text-right">
                Model = talks · Paper = writes
              </p>
            </div>
            {pendingFiles.length > 0 && (
              // The attachment tray — photos AND PDFs wait here; NOTHING is
              // sent until the teacher presses Send (user mandate).
              <div className="flex flex-wrap gap-1.5 px-1">
                {pendingFiles.map((f, fi) =>
                  f.kind === "image" ? (
                    <span
                      key={`${f.name}-${fi}`}
                      className="relative inline-block rounded-xl border border-zinc-300 bg-white overflow-hidden shadow-sm"
                    >
                      <img
                        src={f.data_url}
                        alt={`Attachment: ${f.name}`}
                        className="w-14 h-14 object-cover"
                      />
                      <button
                        onClick={() => setPendingFiles((prev) => prev.filter((_, pi) => pi !== fi))}
                        disabled={sending}
                        className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80 transition"
                        title={`Remove ${f.name}`}
                        aria-label={`Remove ${f.name}`}
                      >
                        ×
                      </button>
                    </span>
                  ) : (
                    <span
                      key={`${f.name}-${fi}`}
                      className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-white border border-zinc-300 text-[11px] font-semibold text-zinc-600 max-w-[240px]"
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                      <span className="truncate">{f.name}</span>
                      <button
                        onClick={() => setPendingFiles((prev) => prev.filter((_, pi) => pi !== fi))}
                        disabled={sending}
                        className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
                        title={`Remove ${f.name}`}
                        aria-label={`Remove ${f.name}`}
                      >
                        ×
                      </button>
                    </span>
                  )
                )}
              </div>
            )}
            {suggestCamera && (
              <button
                onClick={() => setCameraOpen(true)}
                className="w-full h-10 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition"
              >
                📸 Open the camera — the AI asked for a photo
              </button>
            )}

            {error && !sessionGone && (
              // The simple-language error banner (user mandate): WHAT went
              // wrong in plain Roman Urdu + English, dismissible.
              <div
                className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-[13px] font-medium"
                role="alert"
              >
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0">{error}</span>
                <button
                  onClick={() => setError(null)}
                  className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-red-400 hover:text-red-700 hover:bg-red-100 transition"
                  title="Dismiss"
                  aria-label="Dismiss the error"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {retryPayload && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate">
                  {engineError
                    ? "The engine hiccuped on that one."
                    : "Your message didn't go through."}
                </span>
                <button
                  onClick={() => void send(retryPayload.text, retryPayload.files)}
                  disabled={sending}
                  className="shrink-0 h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-60"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              </div>
            )}

            {sessionGone && (
              <button
                onClick={newPaper}
                className="w-full h-10 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition"
              >
                <Plus className="w-4 h-4" />
                Start a new paper
              </button>
            )}

            {(dictation.listening || dictation.busy) && (
              <p className="px-2 text-xs text-zinc-500 flex items-center gap-1.5">
                {dictation.listening ? (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                    Recording · bol rahe hain… {dictation.elapsed}s (tap the mic to send)
                  </>
                ) : (
                  <>
                    <span className="w-3 h-3 border-2 border-zinc-300 border-t-zinc-800 rounded-full animate-spin" />
                    Sun raha hoon… (listening)
                  </>
                )}
              </p>
            )}
            {dictation.lastError && (
              <p className="px-2 text-xs text-red-600">{friendlyError(dictation.lastError)}</p>
            )}

            <Composer
              value={input}
              onChange={setInput}
              onSend={() => void send(input, pendingFiles)}
              sending={sending}
              suggestCamera={suggestCamera}
              onOpenCamera={() => setCameraOpen(true)}
              onAttach={(e) => void handleGalleryPick(e)}
              dictation={dictation}
              hasAttachments={pendingFiles.length > 0}
            />

            <p className="text-center text-[10px] text-zinc-400">
              The AI holds every tool — many photos & PDFs at once (merge · split · watermark),
              papers, letters, checking, sharing — just ask.
            </p>
          </div>
        </footer>
      </div>

      {/* THE A4 PREVIEW PANE (desktop right column) — the strict 210mm x
          297mm WYSIWYG canvas, hot-reloaded on every author edit; the
          vision QA chip rides its top; the pinned edit bar sits underneath
          (the inspector's bottom bar, spec Section 3B). */}
      {htmlArtifact && (
        <aside
          className="hidden lg:flex w-[44%] xl:w-[42%] shrink-0 border-l border-zinc-300 flex-col min-h-0 relative"
          aria-label="A4 document preview — exactly what prints"
        >
          <VisionPill state={vision.state} issues={vision.issues} />
          <A4Preview
            ref={previewRef}
            artifact={htmlArtifact}
            busy={sending}
            onVersionChange={(v) => {
              if (!session) return;
              selectDocumentVersion(session.id, v)
                .then((next) => {
                  setSession(next);
                  saveLocalChat(next);
                })
                .catch(() =>
                  setError("That version didn't switch — try again in a moment.")
                );
            }}
          />
          {inspectorBar}
        </aside>
      )}

      {/* THE CAPTURE ENGINE — the offscreen A4 renderer the vision QA and
          the instant PDF always use, whatever is open on screen. */}
      <A4CaptureHost ref={captureRef} artifact={htmlArtifact} />

      {/* THE FULL-SCREEN A4 PDF INSPECTOR (spec Section 3B) — mobile sheet,
          centered overlay on desktop: the same true-WYSIWYG canvas with the
          pinned bottom bar ("Tell AI what to change..." + Download PDF) and
          the regeneration shimmer while the AI rewrites live. */}
      {previewOpen && htmlArtifact && (
        <div
          className="fixed inset-0 z-50 bg-zinc-200/97 backdrop-blur-sm flex flex-col items-center"
          role="dialog"
          aria-label="Full A4 PDF inspector"
        >
          <div className="w-full lg:max-w-[820px] lg:my-3 lg:rounded-2xl lg:overflow-hidden lg:shadow-2xl h-full flex flex-col bg-zinc-200">
            <div className="h-14 shrink-0 flex items-center gap-2 px-3 bg-white border-b border-zinc-200">
              <button
                onClick={() => setPreviewOpen(false)}
                className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                title="Back to the chat"
                aria-label="Close the inspector"
              >
                <X className="w-5 h-5" />
              </button>
              <span className="text-[15px] font-bold text-zinc-900 truncate min-w-0 flex-1">
                {htmlArtifact.title || "Document"}
              </span>
              <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-500 text-[10.5px] font-bold px-2 py-1">
                Doc #{String(htmlArtifact.doc_id).replace(/^doc_/, "")} • v{htmlArtifact.current}
              </span>
              <button
                onClick={() => void instantDownload()}
                disabled={pdfBusy || sending}
                className="shrink-0 h-10 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[12px] font-bold flex items-center gap-1.5 transition disabled:opacity-50"
                title="Download the PDF — the exact sheets you see"
              >
                {pdfBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                PDF
              </button>
            </div>
            <div className="relative flex-1 min-h-0 flex flex-col">
              <VisionPill state={vision.state} issues={vision.issues} />
              {sending && (
                <div
                  className="absolute inset-0 z-20 bg-white/60 animate-pulse flex items-center justify-center pointer-events-none"
                  aria-hidden="true"
                >
                  <span className="px-4 py-2 rounded-full bg-zinc-900/85 text-white text-[12px] font-bold">
                    Redrawing the A4…
                  </span>
                </div>
              )}
              <A4Preview
                ref={previewRef}
                artifact={htmlArtifact}
                busy={sending}
                onVersionChange={(v) => {
                  if (!session) return;
                  selectDocumentVersion(session.id, v)
                    .then((next) => {
                      setSession(next);
                      saveLocalChat(next);
                    })
                    .catch(() =>
                      setError("That version didn't switch — try again in a moment.")
                    );
                }}
              />
            </div>
            {inspectorBar}
          </div>
        </div>
      )}

      {/* Overlays */}
      <CameraOverlay
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />
      <VoiceMode
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        session={session}
        sending={sending}
        onSend={(text) => void send(text)}
        lang={lang}
      />
      {recallView && (
        <PaperSheet
          session={recallView}
          composing={false}
          pages={recallPages}
          onPagesChange={setRecallPages}
          onClose={() => setRecallView(null)}
        />
      )}
      {paperOpen && session && hasArtifact && (
        <PaperSheet
          session={session}
          composing={false}
          pages={pages}
          onPagesChange={setPages}
          onClose={() => setPaperOpen(false)}
          onMakeMain={async (version) => {
            const next = await selectPaperVersion(session.id, version);
            setSession(next);
          }}
        />
      )}
      {sending && !optimistic && !optimisticImage && !optimisticFiles && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-900/85 text-white text-xs font-medium shadow-lg animate-pop-in max-w-[92vw]">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="min-w-0 truncate">
            {workingPhrase(false)}
            {elapsed > 0 ? ` · ${elapsed}s` : ""}
          </span>
          <button
            onClick={cancelSend}
            className="shrink-0 h-8 px-3 rounded-full border border-white/30 text-white/90 hover:bg-white/10 text-[11px] font-bold transition"
            title="Cancel this turn — then pick a different model and send again"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
