"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  Circle,
  Download,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  Paperclip,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  FileText,
} from "lucide-react";
import ComposerPaper from "@/components/ComposerPaper";
import CameraOverlay from "@/components/camera/CameraOverlay";
import { useDictation } from "@/hooks/useDictation";
import {
  createComposeSession,
  deleteComposeSession,
  fetchComposePdf,
  sendComposeMessage,
  sniffPaperLanguage,
  type ComposeIntake,
  type ComposeMessageMeta,
  type ComposeSessionState,
} from "@/lib/api";
import type { ExamPaperExtraction } from "@/lib/types";

/**
 * Chat Composer — conversational exam paper designer for teachers.
 *
 * UX (the classic SonarDocs split: paper left, chat right; tabs on mobile):
 *  - TWO WAYS TO START:
 *      ⚡ Instant (default) — single-tap starter chips; the engine composes
 *         immediately and states its assumptions.
 *      🗣 Interview — conversational interrogation: the agent asks one
 *         question per turn (class → subject → exam type → marks/time →
 *         style/count → school) and composes once the essentials are known.
 *         The intake checklist card shows live progress so the teacher
 *         always sees how many questions remain.
 *  - AGENTIC POWERS (wave 2): the model decides everything by conversation —
 *     it can ask for a photo from the very first prompt (the camera chip
 *     opens the AR capture overlay), read a photo with its own vision, save
 *     intake facts, and compose/refine the paper. Tool activity is surfaced
 *     as tiny chips under the assistant's bubble.
 *  - Voice dictation (Web Speech API) in the composer input; gallery attach
 *     for paper photos; engine failures keep the teacher's words and offer
 *     a one-tap retry.
 *  - The BOT mirrors the teacher's language (ChatGPT behaviour) and
 *    defaults to English; the printed paper artifact keeps the exam's own
 *    language (Sindhi/Urdu papers render RTL with Eastern digits).
 *  - The page badge is the money-saver: it shows the live print-page count
 *    (target 1 page, hard cap 3) so the teacher sees the cost as they compose.
 *  - Desktop: paper left (the artifact), chat right — the same split the
 *    review page already trains. Mobile: tab switch.
 */

const STARTERS: { label: string; text: string }[] = [
  {
    label: "Class 5 Sindhi paper — 20 MCQs",
    text: "Make a Class 5 Sindhi paper: 20 MCQs, 50 marks total, annual exam.",
  },
  {
    label: "Class 8 Science MCQ paper",
    text: "Make a Class 8 Science MCQ paper: 20 questions, total 40 marks, annual exam.",
  },
  {
    label: "Class 6 Maths — 15 short questions",
    text: "Make a Class 6 Maths paper: 15 short questions, 60 marks total.",
  },
  {
    label: "Paper starting with Durood & Salam",
    text: "Make a Sindhi paper that opens with Durood and Salam — include two questions about the Prophet Muhammad ﷺ.",
  },
];

/** The interrogation checklist, in engine question order. A step lights up
 *  when the agent has recorded it — mirrors the backend INTAKE_FIELDS
 *  contract (agentic engine included school_name). */
const INTAKE_STEPS: { key: keyof ComposeIntake; label: string }[] = [
  { key: "class_or_grade", label: "Class" },
  { key: "subject_name", label: "Subject" },
  { key: "exam_type", label: "Exam type" },
  { key: "total_marks", label: "Marks + time" },
  { key: "question_style", label: "Question style" },
  { key: "question_count", label: "Question count" },
  { key: "school_name", label: "School" },
];

const FIELD_LABELS: Record<string, string> = {
  class_or_grade: "class",
  subject_name: "subject",
  exam_type: "exam type",
  total_marks: "marks",
  duration: "time",
  question_style: "style",
  question_count: "count",
  topics: "topics",
  school_name: "school",
};

/** What the agent DID this turn — tiny chips under the assistant bubble. */
function ToolEventChips({ meta }: { meta: ComposeMessageMeta }) {
  const events = Array.isArray(meta.tool_events) ? meta.tool_events : [];
  if (events.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1 mt-1.5" aria-label="What the AI did this turn">
      {events.map((ev, i) => {
        let chip: string | null = null;
        if (ev.type === "camera_opened") chip = "📸 Photo requested";
        else if (ev.type === "intake_saved") {
          const keys = Object.keys(ev.fields || {})
            .map((k) => FIELD_LABELS[k] || k)
            .join(", ");
          chip = `✓ Noted${keys ? `: ${keys}` : ""}`;
        } else if (ev.type === "paper_composed") {
          chip = `✓ Paper composed${typeof ev.questions === "number" ? ` — ${ev.questions} questions` : ""}`;
        }
        if (!chip) return null;
        return (
          <span
            key={i}
            className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 border border-slate-200 text-slate-500"
          >
            {chip}
          </span>
        );
      })}
    </div>
  );
}

function metaStamp(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta || typeof meta !== "object") return null;
  const engine = typeof meta.engine === "string" ? meta.engine : "";
  const ms = typeof meta.elapsed_ms === "number" ? meta.elapsed_ms : 0;
  if (!engine) return null;
  const label = engine.includes("flash-lite") ? "Gemini 3.5 Flash-Lite" : engine;
  return `${label} · ${(ms / 1000).toFixed(1)}s`;
}

/** Downscale a picked image file to a JPEG data URL, long edge ≤1600px —
 *  the same pipeline the AR camera overlay uses for shutter captures. */
async function fileToJpegDataUrl(file: File): Promise<string> {
  const MAX_EDGE = 1600;
  const QUALITY = 0.85;
  let source: CanvasImageSource;
  let width: number;
  let height: number;
  let bitmap: ImageBitmap | null = null;
  let url: string | null = null;
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } else {
      url = URL.createObjectURL(file);
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("could not decode image"));
        el.src = url as string;
      });
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(source, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", QUALITY);
  } finally {
    if (bitmap) bitmap.close();
    if (url) URL.revokeObjectURL(url);
  }
}

function safeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "paper";
}

export default function ComposePage() {
  const [session, setSession] = useState<ComposeSessionState | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [optimistic, setOptimistic] = useState<string | null>(null);
  const [optimisticImage, setOptimisticImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState<{ text: string; imageDataUrl?: string } | null>(null);
  const [pages, setPages] = useState(1);
  const [mobileTab, setMobileTab] = useState<"chat" | "paper">("chat");
  const [newMode, setNewMode] = useState<"instant" | "interview">("instant");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  const scrollBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollBottom();
  }, [session, optimistic, optimisticImage, sending, scrollBottom]);

  const sessionGone = !!error && error.toLowerCase().includes("not found on this server instance");

  // Voice: final transcripts append to whatever is already typed; interim
  // words show as a live muted line above the composer while listening.
  const dictation = useDictation(
    useCallback((text: string) => {
      setInput((v) => (v ? `${v} ${text}`.trim() : text));
    }, [])
  );

  const send = useCallback(
    async (raw: string, imageDataUrl?: string) => {
      const text = raw.trim();
      if (sending) return;
      if (!text && !imageDataUrl) return;
      setError(null);
      setFailedSend(null);
      setInput("");
      if (dictation.listening) dictation.stop();
      setSending(true);
      setOptimistic(text || null);
      setOptimisticImage(imageDataUrl ?? null);
      setMobileTab("chat");
      try {
        let next: ComposeSessionState;
        if (session) {
          next = await sendComposeMessage(session.id, text, imageDataUrl);
        } else {
          // A photo sent before any session exists must never be dropped —
          // create the session first, then deliver the photo as its own turn.
          next = await createComposeSession(text || undefined, newMode);
          if (imageDataUrl) {
            next = await sendComposeMessage(next.id, "", imageDataUrl);
          }
        }
        setSession(next);
      } catch (e) {
        setFailedSend({ text, imageDataUrl });
        setError(e instanceof Error ? e.message : "Something went wrong — please try again.");
      } finally {
        setSending(false);
        setOptimistic(null);
        setOptimisticImage(null);
      }
    },
    // dictation methods are stable; session/sending/newMode are the real deps
    [session, sending, newMode, dictation]
  );

  /** Interview mode: create the session with mode="interview" — the agent's
   *  greeting IS the first question, so no first message is needed. */
  const startInterview = useCallback(async () => {
    if (sending) return;
    setError(null);
    setFailedSend(null);
    setSending(true);
    setMobileTab("chat");
    try {
      const next = await createComposeSession(undefined, "interview");
      setSession(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong — please try again.");
    } finally {
      setSending(false);
    }
  }, [sending]);

  async function startOver() {
    const id = session?.id;
    setSession(null);
    setError(null);
    setFailedSend(null);
    setPages(1);
    setMobileTab("chat");
    setNewMode("instant");
    if (id) deleteComposeSession(id).catch(() => undefined);
  }

  // ---- Derived view state --------------------------------------------------

  const messages = session?.messages ?? [];
  const paper: ExamPaperExtraction | null = session?.paper ?? null;
  const lang = useMemo(
    () => (paper ? sniffPaperLanguage(paper) : session?.language || "sindhi"),
    [paper, session?.language]
  );
  const intake = session?.intake ?? null;
  // The brief is being built while no paper exists yet — composing ends it.
  const interviewing = !!intake && !paper;
  const answered = intake
    ? INTAKE_STEPS.filter((s) => {
        const v = intake[s.key];
        return typeof v === "string" && v.trim().length > 0;
      }).length
    : 0;

  const lastMessage = messages.length ? messages[messages.length - 1] : null;

  /** The engine flagged its own last reply as failed → offer a retry that
   *  resends the teacher's last payload (words AND photo). */
  const engineError =
    !!lastMessage && lastMessage.role === "assistant" && lastMessage.meta?.engine_error === true;

  const retryPayload = useMemo<{ text: string; imageDataUrl?: string } | null>(() => {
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

  /** The agent invited a photo → camera chip above the composer. */
  const suggestCamera =
    !sending &&
    !engineError &&
    !!lastMessage &&
    lastMessage.role === "assistant" &&
    lastMessage.meta?.suggest_camera === true;

  const badge =
    pages <= 1
      ? { cls: "bg-emerald-100 text-emerald-800 border-emerald-200", text: "1 page ✓" }
      : pages <= 3
      ? { cls: "bg-amber-100 text-amber-800 border-amber-200", text: `≈ ${pages} pages` }
      : { cls: "bg-red-100 text-red-700 border-red-200", text: `≈ ${pages} pages — too long!` };

  // ---- Paper actions ---------------------------------------------------------

  function printPaper() {
    window.print();
  }

  const downloadPdf = useCallback(async () => {
    if (!session || pdfBusy) return;
    setPdfBusy(true);
    setPdfFailed(false);
    try {
      const blob = await fetchComposePdf(session.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeFileName(session.title || "paper")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setPdfFailed(true);
    } finally {
      setPdfBusy(false);
    }
  }, [session, pdfBusy]);

  const shareWhatsApp = useCallback(async () => {
    if (!session || pdfBusy) return;
    setPdfBusy(true);
    setPdfFailed(false);
    try {
      const blob = await fetchComposePdf(session.id);
      const title = session.title || "paper";
      const file = new File([blob], `${safeFileName(title)}.pdf`, { type: "application/pdf" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title });
          return; // shared through the system sheet — done
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return; // cancelled
          // other failures — fall through to WhatsApp + download
        }
      }
      window.open(
        `https://wa.me/?text=${encodeURIComponent(`Here's my paper: ${title}`)}`,
        "_blank",
        "noopener,noreferrer"
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeFileName(title)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setPdfFailed(true);
    } finally {
      setPdfBusy(false);
    }
  }, [session, pdfBusy]);

  // ---- Photo inputs ----------------------------------------------------------

  const handleGalleryPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const dataUrl = await fileToJpegDataUrl(f);
        void send(input, dataUrl);
      } catch {
        setError("Couldn't read that image — try another photo.");
      }
    },
    [send, input]
  );

  const handleCameraCapture = useCallback(
    (dataUrl: string) => {
      setCameraOpen(false);
      void send(input, dataUrl);
    },
    [send, input]
  );

  // ---- Panes -----------------------------------------------------------------

  const voiceLine =
    dictation.listening || dictation.lastError
      ? dictation.listening
        ? dictation.interim || "Listening…"
        : dictation.lastError
      : null;

  const chatPane = (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 py-2 border-b border-slate-100 bg-slate-50 flex items-center justify-between rounded-t-xl">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
          Chat Composer
        </span>
        <button
          onClick={startOver}
          className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-200 transition"
          title="Start a brand-new paper"
        >
          <RefreshCw className="w-3 h-3" /> New paper
        </button>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0 sd-chat-scroll">
        {!session && !optimistic && (
          <div className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
              <p className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                Chat your paper into existence
              </p>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Two ways to start: <b>Instant</b> — tap a suggestion below and the paper composes
                right away; or <b>Interview</b> — I ask a few quick questions first, then compose
                it exactly how you want. You can also just send a photo of an old paper and I&apos;ll
                take it from there.
                <br />
                <span className="text-slate-400">(Type in English, Sindhi or Urdu — I reply in the language you use.)</span>
              </p>
            </div>
            {/* Mode picker */}
            <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Composer start mode">
              <button
                role="tab"
                aria-selected={newMode === "instant"}
                onClick={() => setNewMode("instant")}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                  newMode === "instant"
                    ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                }`}
              >
                ⚡ Instant
              </button>
              <button
                role="tab"
                aria-selected={newMode === "interview"}
                onClick={() => setNewMode("interview")}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                  newMode === "interview"
                    ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
                    : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                }`}
              >
                🗣 Interview
              </button>
            </div>
            {newMode === "instant" ? (
              <div className="grid grid-cols-1 gap-2">
                {STARTERS.map((s) => (
                  <button
                    key={s.label}
                    onClick={() => send(s.text)}
                    disabled={sending}
                    dir="auto"
                    className="text-left px-3.5 py-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 hover:border-emerald-300 text-sm font-semibold text-emerald-900 transition disabled:opacity-50"
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
                <p className="text-sm font-semibold text-slate-800 flex items-center gap-2">
                  🗣 Ask me first, then compose
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  I&apos;ll ask one question at a time — class, subject, exam type, marks &amp; time,
                  question style, school. Everything you tell me is remembered; once the essentials
                  are in, the paper composes immediately. In a hurry? Just say &quot;just make it&quot;.
                  <br />
                  <span className="text-slate-400">
                    (Type in English, Sindhi or Urdu — I reply in the language you use.)
                  </span>
                </p>
                <button
                  onClick={startInterview}
                  disabled={sending}
                  className="w-full px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold shadow-sm transition flex items-center justify-center gap-2"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-4 h-4" />}
                  Start the interview
                </button>
              </div>
            )}
          </div>
        )}

        {interviewing && (
          <div className="bg-white border border-emerald-200 rounded-xl p-3 shadow-sm" aria-label="Interview progress">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                🗣 Building your brief
              </span>
              <span className="text-[10px] font-mono text-slate-500" dir="auto">
                {answered}/{INTAKE_STEPS.length}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5" dir="auto">
              {INTAKE_STEPS.map((s) => {
                const v = intake ? intake[s.key] : null;
                const done = typeof v === "string" && v.trim().length > 0;
                return (
                  <span
                    key={s.key}
                    title={done ? `${s.label}: ${v}` : `${s.label}: not answered yet`}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                      done
                        ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                        : "bg-slate-50 border-slate-200 text-slate-400"
                    }`}
                  >
                    {done ? <Check className="w-3 h-3" /> : <Circle className="w-3 h-3" />}
                    {s.label}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {messages.map((m, i) => {
          const isTeacher = m.role === "teacher";
          const stamp = !isTeacher ? metaStamp(m.meta) : null;
          const photo = typeof m.meta?.image_data_url === "string" ? m.meta.image_data_url : null;
          return (
            <div key={i} className={`flex ${isTeacher ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[88%] ${isTeacher ? "flex flex-col items-end gap-1" : ""}`}>
                {photo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo}
                    alt={isTeacher ? "Paper photo you sent" : "Paper photo"}
                    className="rounded-xl border border-slate-200 max-w-[220px] w-full h-auto shadow-sm"
                  />
                )}
                {m.text && (
                  <div
                    dir="auto"
                    className={`px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                      isTeacher
                        ? "bg-emerald-600 text-white rounded-br-md"
                        : "bg-white border border-slate-200 text-slate-800 rounded-bl-md"
                    }`}
                  >
                    {m.text}
                    {stamp && (
                      <span className="block mt-1 text-[10px] text-slate-400 font-mono">{stamp}</span>
                    )}
                  </div>
                )}
                {!isTeacher && m.meta && <ToolEventChips meta={m.meta} />}
              </div>
            </div>
          );
        })}

        {(optimistic || optimisticImage) && (
          <div className="flex justify-end">
            <div className="flex flex-col items-end gap-1 max-w-[88%]">
              {optimisticImage && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={optimisticImage}
                  alt="Photo being sent"
                  className="rounded-xl border border-slate-200 max-w-[220px] w-full h-auto opacity-80"
                />
              )}
              {optimistic && (
                <div
                  dir="auto"
                  className="px-3.5 py-2.5 rounded-2xl rounded-br-md text-sm bg-emerald-600/90 text-white shadow-sm whitespace-pre-wrap"
                >
                  {optimistic}
                </div>
              )}
            </div>
          </div>
        )}

        {sending && (
          <div className="flex justify-start">
            <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-white border border-slate-200 text-sm text-slate-500 shadow-sm flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              {interviewing ? "Thinking of the next question…" : "Composing your paper…"}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 space-y-2">
            <p>{error}</p>
            <div className="flex flex-wrap items-center gap-2">
              {retryPayload && (
                <button
                  onClick={() => void send(retryPayload.text, retryPayload.imageDataUrl)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                >
                  <RotateCcw className="w-3 h-3" /> Try again
                </button>
              )}
              {sessionGone && (
                <button
                  onClick={startOver}
                  className="px-3 py-1.5 rounded-lg bg-white border border-red-300 hover:bg-red-100 text-red-800 text-xs font-semibold"
                >
                  Start a new paper
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Camera chip — the agent asked for a photo (open_camera tool) */}
      {suggestCamera && !error && (
        <div className="px-2.5 pt-2">
          <button
            onClick={() => setCameraOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-sm font-semibold text-emerald-800 transition animate-fade-up"
          >
            <Camera className="w-4 h-4" /> Open camera
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="p-2.5 border-t border-slate-100 bg-white rounded-b-xl"
      >
        {voiceLine && (
          <p aria-live="polite" className="px-1 pb-1.5 text-xs text-slate-500 truncate animate-fade-up" dir="auto">
            {voiceLine}
          </p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={2}
            dir="auto"
            placeholder="e.g. Class 5 Sindhi paper with 20 MCQs…"
            className="flex-1 resize-none px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 text-sm outline-none disabled:opacity-60"
            aria-label="Message the paper composer"
          />
          {dictation.supported && (
            <button
              type="button"
              onClick={dictation.toggle}
              aria-pressed={dictation.listening}
              title={dictation.listening ? "Stop voice input" : "Voice input"}
              aria-label={dictation.listening ? "Stop voice input" : "Start voice input"}
              className={`w-11 h-11 flex-shrink-0 rounded-xl flex items-center justify-center transition ${
                dictation.listening
                  ? "bg-emerald-600 text-white animate-pulse shadow-sm"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-500"
              }`}
            >
              <Mic className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => galleryRef.current?.click()}
            title="Attach a paper photo"
            aria-label="Attach a paper photo"
            className="w-11 h-11 flex-shrink-0 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input
            ref={galleryRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleGalleryPick}
            className="hidden"
            aria-hidden="true"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="w-11 h-11 flex-shrink-0 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white flex items-center justify-center shadow-sm transition"
            aria-label="Send message"
          >
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
        <p className="mt-1.5 text-[10px] text-slate-400 flex items-center gap-1">
          <Paperclip className="w-3 h-3" />
          English, Sindhi or Urdu — I reply in the language you use · photos welcome anytime
        </p>
      </form>
    </div>
  );

  const paperPane = (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 py-2 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2 rounded-t-xl flex-wrap">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5 text-emerald-600" />
          Live Paper
        </span>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`} title="Estimated printed pages — target 1, cap 3">
            {badge.text}
          </span>
          <button
            onClick={printPaper}
            disabled={!paper}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-[11px] font-semibold"
            title="Print / Save the paper as A4 PDF"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          <button
            onClick={() => void downloadPdf()}
            disabled={!paper || pdfBusy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-semibold"
            title="Download the paper as a PDF file"
          >
            {pdfBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download
          </button>
          <button
            onClick={() => void shareWhatsApp()}
            disabled={!paper || pdfBusy}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-[11px] font-semibold"
            title="Share the paper to WhatsApp (or the share sheet on mobile)"
          >
            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
          </button>
        </div>
      </div>
      {pdfFailed && (
        <div className="px-3 py-1.5 bg-red-50 border-b border-red-100 text-[11px] text-red-700">
          Couldn&apos;t prepare the file — try again.
        </div>
      )}
      <div className="flex-1 overflow-y-auto bg-slate-100 p-3 min-h-0">
        <ComposerPaper paper={paper} language={lang} onPagesChange={setPages} composing={sending && !paper} />
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-emerald-600" />
            Chat Composer — chat your paper into existence
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Two ways: <b>Instant</b> — say the class, subject and questions and the paper composes
            right away; or <b>Interview</b> — I ask one question at a time first. Then just keep
            chatting: &quot;shorten question 3&quot;, &quot;add 5 MCQs&quot;, &quot;here&apos;s a photo of last year&apos;s paper&quot;.
          </p>
        </div>
        <Link
          href="/"
          className="text-xs font-semibold text-slate-500 hover:text-slate-800 px-3 py-2 rounded-lg hover:bg-slate-100"
        >
          ← Scan a paper instead
        </Link>
      </div>

      {/* Mobile tabs */}
      <div className="lg:hidden grid grid-cols-2 gap-1 p-1 bg-slate-200 rounded-xl">
        {(["chat", "paper"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setMobileTab(t)}
            className={`py-2 rounded-lg text-xs font-bold transition ${
              mobileTab === t ? "bg-white text-emerald-700 shadow-sm" : "text-slate-500"
            }`}
          >
            {t === "chat" ? "Chat" : "Paper"}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 h-[calc(100dvh-16rem)] min-h-[520px]">
        <div
          className={`lg:col-span-3 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden min-h-0 ${
            mobileTab === "paper" ? "flex" : "hidden"
          } lg:flex flex-col`}
        >
          {paperPane}
        </div>
        <div
          className={`lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden min-h-0 ${
            mobileTab === "chat" ? "flex" : "hidden"
          } lg:flex flex-col`}
        >
          {chatPane}
        </div>
      </div>

      {/* AR capture overlay — mounted only while open so every open starts
          from a clean stream + guidance state (no stale frames on reopen). */}
      {cameraOpen && (
        <CameraOverlay open onClose={() => setCameraOpen(false)} onCapture={handleCameraCapture} />
      )}
    </div>
  );
}
