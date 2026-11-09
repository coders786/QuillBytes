"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  Loader2,
  Menu,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import CameraOverlay from "@/components/camera/CameraOverlay";
import Composer from "@/components/chat/Composer";
import PaperSheet from "@/components/chat/PaperSheet";
import SessionSidebar from "@/components/chat/SessionSidebar";
import ToolEventChips from "@/components/chat/ToolEventChips";
import { useDictation } from "@/hooks/useDictation";
import {
  createComposeSession,
  deleteComposeSession,
  fetchComposeSession,
  fetchHealth,
  forgetSession,
  isSessionGoneError,
  listComposeSessions,
  listLocalSessions,
  mergeSessionLists,
  rememberSession,
  renameComposeSession,
  sendComposeMessage,
  sessionSummaryOf,
  sniffPaperLanguage,
  type BackendHealth,
  type ComposeFilePayload,
  type ComposeRestorePayload,
  type ComposeSessionState,
  type ComposeSessionSummary,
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

const STARTERS: { label: string; text: string }[] = [
  { label: "Class 5 Sindhi paper — 20 MCQs", text: "Make a Class 5 Sindhi paper: 20 MCQs, 50 marks total, annual exam." },
  { label: "Class 8 Science MCQ paper", text: "Make a Class 8 Science MCQ paper: 20 questions, total 40 marks, annual exam." },
  { label: "Rebuild my old paper", text: "I have last year's paper — let me send you a photo of it and you rebuild it clean." },
  { label: "Write my leave application", text: "Write my leave application for three days — I'll tell you the reason." },
  { label: "Letter to the headmaster", text: "Write a formal letter to the headmaster — I'll tell you the topic." },
  { label: "Merge my PDF files", text: "I have PDF files to merge into one — let me attach them." },
];

/** Client-side caps for PDF attachments (mirrors the backend schema — the
 *  serverless request body is ~4.5MB, so ~2.5MB decoded per file, 4 files). */
const MAX_PDF_FILES = 4;
const MAX_PDF_BYTES = 2_500_000;

function metaStamp(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta || typeof meta !== "object") return null;
  const engine = typeof meta.engine === "string" ? meta.engine : "";
  const ms = typeof meta.elapsed_ms === "number" ? meta.elapsed_ms : 0;
  if (!engine) return null;
  const label = engine.includes("flash-lite") ? "Gemini 3.5 Flash-Lite" : engine;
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
          ? { ...m.meta, image_data_url: undefined }
          : null,
    })),
    paper: s.paper ?? null,
    document: s.document ?? null,
    intake: s.intake ?? null,
    language: s.language,
    title: s.title,
  };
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
  const [pendingPdfs, setPendingPdfs] = useState<ComposeFilePayload[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState<{
    text: string;
    imageDataUrl?: string;
    files?: ComposeFilePayload[];
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [pages, setPages] = useState(1);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [elapsed, setElapsed] = useState(0);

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

  const workingPhrase = useCallback(
    (photo: boolean) => {
      if (photo) {
        if (elapsed < 8) return "Reading your photo · aap ki photo parh rahe hain…";
        if (elapsed < 25) return "Understanding the paper · paper samajh raha hoon…";
        return "Composing your paper · paper tayyar ho raha hai…";
      }
      if (elapsed < 8) return "Thinking · soch raha hoon…";
      if (elapsed < 25) return "Gathering the details · details jama kar raha hoon…";
      return "Composing your paper · paper tayyar ho raha hai…";
    },
    [elapsed]
  );

  // ---- Sessions list -------------------------------------------------------

  const refreshSessions = useCallback(async () => {
    try {
      const server = await listComposeSessions();
      setSessions(mergeSessionLists(server, listLocalSessions()));
    } catch {
      setSessions(listLocalSessions()); // offline / instance rotated — registry keeps chats reachable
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
        rememberSession(sessionSummaryOf(s));
        void refreshSessions();
      })
      .catch(() => {
        forgetSession(sid);
        void refreshSessions();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setUrlSession = useCallback((id: string | null) => {
    const url = id ? `/?s=${encodeURIComponent(id)}` : "/";
    window.history.replaceState(null, "", url);
  }, []);

  // ---- Voice ---------------------------------------------------------------

  const dictation = useDictation(
    useCallback((text: string) => {
      setInput((v) => (v ? `${v} ${text}`.trim() : text));
    }, [])
  );

  // ---- Send ----------------------------------------------------------------

  const send = useCallback(
    async (raw: string, imageDataUrl?: string, files?: ComposeFilePayload[]) => {
      const text = raw.trim();
      const turnFiles = files && files.length ? files.slice(0, MAX_PDF_FILES) : undefined;
      if (sending) return;
      if (!text && !imageDataUrl && !turnFiles) return;
      setError(null);
      setFailedSend(null);
      setInput("");
      setPendingPdfs([]);
      if (dictation.listening) dictation.stop();
      setSending(true);
      setOptimistic(text || null);
      setOptimisticImage(imageDataUrl ?? null);
      setOptimisticFiles(turnFiles ? turnFiles.map((f) => f.name) : null);
      try {
        let next: ComposeSessionState;
        if (session) {
          try {
            next = await sendComposeMessage(session.id, text, imageDataUrl, turnFiles);
          } catch (e) {
            if (!isSessionGoneError(e)) throw e;
            // The serving instance rotated mid-chat (per-instance storage).
            // The client holds the whole transcript — rebuild the session on
            // the new instance and run the pending turn in the SAME request.
            // The teacher sees nothing but their reply.
            next = await createComposeSession(
              text || undefined,
              session.mode || "chat",
              imageDataUrl,
              restorePayloadOf(session),
              turnFiles
            );
            rememberSession(sessionSummaryOf(next));
            setUrlSession(next.id);
            void refreshSessions();
          }
        } else {
          // One round trip: the first message (text AND attachments together)
          // creates the session AND runs the agent — a photo/PDF-first start is
          // ONE request, so a fresh chat can never be split across two
          // serverless instances.
          next = await createComposeSession(text || undefined, "chat", imageDataUrl, undefined, turnFiles);
          rememberSession(sessionSummaryOf(next));
          setUrlSession(next.id);
          void refreshSessions();
        }
        setSession(next);
      } catch (e) {
        setFailedSend({ text, imageDataUrl, files: turnFiles });
        setError(e instanceof Error ? e.message : "Something went wrong — please try again.");
      } finally {
        setSending(false);
        setOptimistic(null);
        setOptimisticImage(null);
        setOptimisticFiles(null);
      }
    },
    [session, sending, dictation, setUrlSession, refreshSessions]
  );

  // ---- Session actions -----------------------------------------------------

  const newPaper = useCallback(() => {
    setSession(null);
    setPaperOpen(false);
    setInput("");
    setError(null);
    setFailedSend(null);
    setPages(1);
    setSidebarOpen(false);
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
        rememberSession(sessionSummaryOf(s));
        setUrlSession(id);
      } catch {
        forgetSession(id);
        void refreshSessions();
        setError("That chat is gone — its storage rotated. Start a new paper.");
      }
    },
    [session?.id, setUrlSession, refreshSessions]
  );

  const renameSession = useCallback(
    async (id: string, title: string) => {
      try {
        const s = await renameComposeSession(id, title);
        rememberSession(sessionSummaryOf(s));
        if (session?.id === id) setSession((prev) => (prev && prev.id === id ? s : prev));
        void refreshSessions();
      } catch {
        void refreshSessions();
      }
    },
    [session?.id, refreshSessions]
  );

  const deleteSession = useCallback(
    async (id: string) => {
      deleteComposeSession(id).catch(() => undefined);
      forgetSession(id);
      if (session?.id === id) {
        setSession(null);
        setUrlSession(null);
      }
      void refreshSessions();
    },
    [session?.id, setUrlSession, refreshSessions]
  );

  // ---- Photos & PDF attachments -------------------------------------------

  const handleGalleryPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = "";
      if (!picked.length) return;
      // PDFs accumulate as pending attachments (the pdf-manipulation skills'
      // input — up to 4 per message); they ride the NEXT send. Images keep
      // the existing one-tap photo flow.
      const pdfs = picked.filter((f) => f.type === "application/pdf");
      if (pdfs.length) {
        const room = MAX_PDF_FILES - pendingPdfs.length;
        if (room <= 0) {
          setError(`Up to ${MAX_PDF_FILES} PDFs per message — send these in the next message.`);
          return;
        }
        const accepted: ComposeFilePayload[] = [];
        for (const f of pdfs.slice(0, room)) {
          if (f.size > MAX_PDF_BYTES) {
            setError(`"${f.name}" is too large — the limit is 2.5MB per PDF.`);
            continue;
          }
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result || ""));
              reader.onerror = () => reject(new Error("read failed"));
              reader.readAsDataURL(f);
            });
            if (!dataUrl.startsWith("data:application/pdf;base64,")) {
              setError(`"${f.name}" isn't a readable PDF — try another file.`);
              continue;
            }
            accepted.push({ name: f.name, data_url: dataUrl });
          } catch {
            setError(`Couldn't read "${f.name}" — try again.`);
          }
        }
        if (accepted.length) setPendingPdfs((prev) => [...prev, ...accepted].slice(0, MAX_PDF_FILES));
        return;
      }
      const f = picked[0];
      try {
        const dataUrl = await fileToJpegDataUrl(f);
        void send(input, dataUrl);
      } catch {
        setError("Couldn't read that image — try another photo.");
      }
    },
    [send, input, pendingPdfs.length]
  );

  const handleCameraCapture = useCallback(
    (dataUrl: string) => {
      setCameraOpen(false);
      void send(input, dataUrl);
    },
    [send, input]
  );

  // ---- Derived view state ----------------------------------------------------

  const messages = session?.messages ?? [];
  const paper: ExamPaperExtraction | null = session?.paper ?? null;
  const document = session?.document ?? null;
  const hasArtifact = !!(paper || document);
  const lang = useMemo(
    () => (paper ? sniffPaperLanguage(paper) : session?.language || "sindhi"),
    [paper, session?.language]
  );

  const lastMessage = messages.length ? messages[messages.length - 1] : null;

  /** The engine flagged its own last reply as failed → offer a retry that
   *  resends the teacher's last payload (words AND photo). */
  const engineError =
    !!lastMessage && lastMessage.role === "assistant" && lastMessage.meta?.engine_error === true;

  const retryPayload = useMemo<{
    text: string;
    imageDataUrl?: string;
    files?: ComposeFilePayload[];
  } | null>(() => {
    if (failedSend) return failedSend;
    if (!engineError) return null;
    for (let i = messages.length - 2; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "teacher") {
        return {
          text: m.text,
          imageDataUrl:
            typeof m.meta?.image_data_url === "string" ? m.meta.image_data_url : undefined,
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
            <div className="w-7 h-7 rounded-lg bg-zinc-900 flex items-center justify-center text-white shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-[15px] leading-tight text-zinc-900 truncate">
                SonarDocs
              </h1>
              <p className="hidden sm:flex items-center gap-1.5 text-[11px] text-zinc-400 leading-tight">
                <span className={`w-1.5 h-1.5 rounded-full ${engineDot}`} title="Engine status" />
                {session?.title ? session.title : "chat your paper into existence"}
              </p>
            </div>
          </div>

          <div className="flex-1" />

          {hasArtifact && (
            <button
              onClick={() => setPaperOpen(true)}
              className="h-9 px-3 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 text-xs font-bold flex items-center gap-1.5 transition"
              title={document ? "Open the current document" : "Open the current paper"}
            >
              <FileText className="w-3.5 h-3.5" />
              {document ? "Document" : "Paper"}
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
              <div className="w-12 h-12 rounded-2xl bg-zinc-900 flex items-center justify-center text-white mb-4">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-xl sm:text-2xl font-bold text-zinc-900 text-center">
                Chat your paper into existence.
              </h2>
              <p className="mt-2 text-sm text-zinc-500 text-center max-w-md leading-relaxed">
                Just talk — the AI asks for a photo when it needs one, questions you on the
                essentials, builds and checks the paper, and hands you the PDF. Nothing else
                to learn.
              </p>
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
                {STARTERS.map((s) => (
                  <button
                    key={s.label}
                    onClick={() => void send(s.text)}
                    className="h-11 px-3 rounded-xl border border-zinc-200 bg-white hover:border-zinc-400 hover:bg-zinc-50 text-left text-[13px] font-medium text-zinc-600 hover:text-zinc-900 transition truncate"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto px-3 sm:px-4 py-4 space-y-4">
              {messages.map((m, i) => {
                const img = typeof m.meta?.image_data_url === "string" ? m.meta.image_data_url : null;
                const composedEvent = (m.meta?.tool_events || []).find(
                  (e) => e.type === "paper_composed"
                );
                const stamp = m.role === "assistant" ? metaStamp(m.meta) : null;
                const isLast = i === messages.length - 1;
                return (
                  <div
                    key={i}
                    className={`flex flex-col animate-fade-up ${
                      m.role === "teacher" ? "items-end" : "items-start"
                    }`}
                  >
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

                    {img && (
                      // Teacher photo turn — inline thumbnail.
                      <img
                        src={img}
                        alt="Photo you sent"
                        className="mt-1.5 max-w-[60%] max-h-56 rounded-xl border border-zinc-200 shadow-sm cursor-zoom-in"
                        onClick={() => window.open(img, "_blank", "noopener")}
                      />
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

                    {stamp && isLast && (
                      <span className="px-1 mt-0.5 text-[10px] text-zinc-400 font-medium">{stamp}</span>
                    )}
                  </div>
                );
              })}

              {/* Optimistic teacher bubble while the engine thinks */}
              {(optimistic || optimisticImage || optimisticFiles) && (
                <div className="flex flex-col items-end animate-fade-up">
                  {optimistic && (
                    <div className="max-w-[85%] bg-zinc-900 text-white rounded-2xl rounded-br-md px-3.5 py-2.5 text-[15px] leading-relaxed shadow-sm">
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
                  <div className="mt-2 flex items-center gap-2 text-xs text-zinc-400 px-1">
                    <span className="w-3 h-3 border-2 border-zinc-300 border-t-zinc-800 rounded-full animate-spin shrink-0" />
                    <span className="min-w-0 truncate">
                      {workingPhrase(Boolean(optimisticImage))}
                      {elapsed > 0 ? ` · ${elapsed}s` : ""}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>

        {/* Composer dock */}
        <footer className="shrink-0 bg-zinc-100 px-3 sm:px-4 pb-3 pt-1.5">
          <div className="max-w-2xl mx-auto space-y-1.5">
            {pendingPdfs.length > 0 && (
              // Pending PDF attachments — remove before sending.
              <div className="flex flex-wrap gap-1.5 px-1">
                {pendingPdfs.map((f, fi) => (
                  <span
                    key={`${f.name}-${fi}`}
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-white border border-zinc-300 text-[11px] font-semibold text-zinc-600 max-w-[240px]"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                    <span className="truncate">{f.name}</span>
                    <button
                      onClick={() =>
                        setPendingPdfs((prev) => prev.filter((_, pi) => pi !== fi))
                      }
                      disabled={sending}
                      className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
                      title={`Remove ${f.name}`}
                      aria-label={`Remove ${f.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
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

            {retryPayload && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate">
                  {engineError
                    ? "The engine hiccuped on that one."
                    : "Your message didn't go through."}
                </span>
                <button
                  onClick={() =>
                    void send(retryPayload.text, retryPayload.imageDataUrl, retryPayload.files)
                  }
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

            {dictation.listening && (
              <p className="px-2 text-xs text-zinc-500 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                {dictation.interim || "Listening…"}
              </p>
            )}
            {dictation.lastError && (
              <p className="px-2 text-xs text-red-600">{dictation.lastError}</p>
            )}

            <Composer
              value={input}
              onChange={setInput}
              onSend={() => void send(input, undefined, pendingPdfs)}
              sending={sending}
              suggestCamera={suggestCamera}
              onOpenCamera={() => setCameraOpen(true)}
              onAttach={(e) => void handleGalleryPick(e)}
              dictation={dictation}
              hasAttachments={pendingPdfs.length > 0}
            />

            <p className="text-center text-[10px] text-zinc-400">
              The AI holds every tool — photos, PDFs (merge · split · watermark), papers,
              letters, checking, sharing — just ask.
            </p>
          </div>
        </footer>
      </div>

      {/* Overlays */}
      <CameraOverlay
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />
      {paperOpen && session && hasArtifact && (
        <PaperSheet
          session={session}
          composing={false}
          pages={pages}
          onPagesChange={setPages}
          onClose={() => setPaperOpen(false)}
        />
      )}
      {sending && !optimistic && !optimisticImage && !optimisticFiles && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-900/85 text-white text-xs font-medium shadow-lg animate-pop-in max-w-[92vw]">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="min-w-0 truncate">
            {workingPhrase(false)}
            {elapsed > 0 ? ` · ${elapsed}s` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
