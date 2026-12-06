"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Bell, BookOpen, Brain, Camera, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, FileDown, FileText, FolderOpen, ImageDown, LayoutTemplate, Loader2, Menu, MessageCircle, PanelLeftOpen, Plus, RefreshCw, Send, Settings, ShieldAlert, X } from "@/components/icons";
import { QuillMark } from "@/components/brand";
import QuillPen from "@/components/chat/QuillPen";
// THE FIRST-LOAD SLIMMING (#89, S3): the camera is a behind-a-button
// surface — its module (and getUserMedia) rides only when it opens.
const CameraOverlay = dynamic(() => import("@/components/camera/CameraOverlay"), { ssr: false });
import A4Preview, {
  type A4Mark,
  type A4PreviewHandle,
  type MarkSpot,
} from "@/components/chat/A4Preview";
import type { A4CaptureHandle } from "@/components/chat/A4CaptureHost";
// S3: the offscreen capture host carries the (lazy-loaded) raster stack —
// it leaves the first paint entirely.
const A4CaptureHost = dynamic(() => import("@/components/chat/A4CaptureHost"), { ssr: false });
import CategoryTemplateFlow from "@/components/chat/CategoryTemplateFlow";
import Composer from "@/components/chat/Composer";
import CopyButton from "@/components/chat/CopyButton";
import DocumentCard from "@/components/chat/DocumentCard";
import EssentialsFlow from "@/components/chat/EssentialsFlow";
import PaperSheet from "@/components/chat/PaperSheet";
import QuestionPanel from "@/components/chat/QuestionPanel";
import RecalledPaperCard from "@/components/chat/RecalledPaperCard";
import { RetryCard, RetryChips, type RetryNotice } from "@/components/chat/RetryCard";
import SaveFormatCard from "@/components/chat/SaveFormatCard";
import ReferenceCard from "@/components/chat/ReferenceCard";
// MemoryStrip moved to SettingsModal (#85) — the chat transcript no longer imports it.
import OnboardingFlow from "@/components/chat/OnboardingFlow";
import VoiceSpeakButton from "@/components/chat/VoiceSpeakButton";
import HelpSheet from "@/components/chat/HelpSheet";
import SettingsModal from "@/components/chat/SettingsModal";
import ModelPickerSheet from "@/components/chat/ModelPickerSheet";
import QuillLive from "@/components/chat/QuillLive";
import SavedDocsPanel, {
  collectSavedDocs,
  type SavedDocRow,
} from "@/components/chat/SavedDocsPanel";
import SessionSidebar from "@/components/chat/SessionSidebar";
import SkillRail, { type SkillRow } from "@/components/chat/SkillRail";
import TemplateCarousel from "@/components/chat/TemplateCarousel";
import TemplateGallery from "@/components/chat/TemplateGallery";
import TemplateQuestionModal, {
  parsePrefilled,
  type ModalQuestion,
  type PrefilledValue,
} from "@/components/chat/TemplateQuestionModal";
import ToolEventChips from "@/components/chat/ToolEventChips";
import ResearchBar from "@/components/chat/ResearchBar";
import MessageArrivalFx from "@/components/chat/MessageArrivalFx";
import { triggerGuidancePop } from "@/lib/guidance";
import ClarifyCard, { type ClarifyQuestion } from "@/components/chat/ClarifyCard";
import {
  deleteUserTemplate,
  listUserTemplates,
  newUserTemplateId,
  putUserTemplate,
  templateTitleFromDoc,
  type UserTemplate,
} from "@/lib/userTemplates";
import { flashDeliveryPill, GUIDE_KEYS, markSeen, seenOnce, useIdleWindow } from "@/lib/guiders";
import { HIGH_RES_SCALE } from "@/lib/a4Sheet";
import OfflinePill from "@/components/chat/OfflinePill";
import {
  clearDraftLocal,
  enqueueOutbox,
  loadDraftLocal,
  peekOutbox,
  removeOutbox,
  saveDraftLocal,
} from "@/lib/outbox";
import { announceLanded, notifyRetry, primeChimeAudio, requestNotifyPermission, startRetryTitlePulse, stopRetryTitlePulse, tabIsHidden } from "@/lib/notify";
import { morphModalToChat } from "@/lib/morph";
import {
  buildMemoryIndex,
  deleteLocalChat,
  deriveUniqueChatTitle,
  isDeletedLocally,
  listLocalChats,
  loadLocalChat,
  renameLocalChat,
  saveLocalChat,
} from "@/lib/chatStore";
import {
  appendVisionFixedEvent,
  arrivalRowIndex,
  docEventKey,
  useDocHighlight,
} from "@/lib/docHighlight";
import {
  DEFAULT_CHAT_MODEL,
  DEFAULT_PAPER_MODEL,
  DEFAULT_THINKING_LEVEL,
  DEFAULT_VOICE_MODEL,
  composeQuestionSet,
  composeTurnBody,
  createComposeSession,
  deleteComposeSession,
  detectFormat,
  fetchComposeCategories,
  fetchComposeSession,
  fetchComposeTemplates,
  fetchSavedTemplates,
  fetchTopicRadar,
  forgetSession,
  getChatModel,
  getPaperModel,
  getThinkingLevel,
  getVoiceModel,
  getVoiceShowThoughts,
  getVoiceSmartArgue,
  paperModelLabel,
  getTeacherMemory,
  getOnboardingStatus,
  restartOnboarding,
  isHtmlArtifact,
  isRetryableStatus,
  isSessionGoneError,
  listComposeSessions,
  listLocalSessions,
  mergeSessionLists,
  rememberSession,
  renameComposeSession,
  RETRY_MAX_ATTEMPTS,
  runVisionQA,
  selectDocumentVersion,
  selectPaperVersion,
  sendComposeMessage,
  sessionSummaryOf,
  setChatModel,
  setPaperModel,
  setThinkingLevel,
  setVoiceModel,
  setVoiceShowThoughts,
  setVoiceSmartArgue,
  sniffPaperLanguage,
  streamComposeTurn,
  StreamTurnError,
  type ComposeCategory,
  type ComposeFilePayload,
  type ComposeToolEvent,
  type ComposeMode,
  type ComposeRestorePayload,
  type ComposeSessionState,
  type ComposeSessionSummary,
  type DocumentArtifact,
  type FormatSuggestion,
  type LiveDocument,
  type PanelData,
  type SkillEvent,
  type OnboardingQuestion,
  type SavedTemplateRecord,
  type TeacherMemoryProfile,
  type TopicRadarItem,
  type TemplateDef,
} from "@/lib/api";
import { getAutoSpeak, speak } from "@/lib/voice";
import type { ExamPaperExtraction } from "@/lib/types";
import { fileToJpegDataUrl } from "@/lib/imageDownscale";
import {
  downloadComposeFile,
  downloadComposePdf,
  exportArtifact,
  saveImageToGallery,
  shareComposePdf,
} from "@/lib/delivery";

// THE DEV DEBUG SYSTEM (2026-12 mandate: "first show me real errors. on the
// page add every developer related debugging and raw error and warning
// catching system for dev only."): the capture singleton (console/window/
// fetch/engine wire), the floating dev-only panel, and the render-crash
// boundary. Dev-gated — teachers never see any of it.
import {
  devErrorsVisible,
  installDevCapture,
  recordRawError,
} from "@/lib/devdebug";
import DevDebugPanel from "@/components/DevDebugPanel";
import AppErrorBoundary from "@/components/AppErrorBoundary";
import { useGoogleAccount } from "@/hooks/useGoogleAccount";

/** THE ONBOARDING CARD SHAPES — the guided flow's live event and the
 *  persisted message meta both map into these. */
interface OnboardingQuestionSet {
  questions: ModalQuestion[];
  prefilled: PrefilledValue[];
}

function mapRawQuestions(raw: unknown): ModalQuestion[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 7)
    .map((q: Record<string, unknown>, i: number) => ({
      id: String(q?.id || `q${i + 1}`),
      label: String(q?.label || `Question ${i + 1}`),
      placeholder: String(q?.placeholder || ""),
      type: q?.type === "date" ? "date" : "text",
      required: q?.required === true,
    }));
}

/** Map an onboarding event's question_sets payload: category id → that
 *  category's intake-applied { questions, prefilled }. Defensive — net or
 *  model noise never crashes the card. */
function mapQuestionSets(raw: unknown): Record<string, OnboardingQuestionSet> {
  const out: Record<string, OnboardingQuestionSet> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [cat, set] of Object.entries(raw as Record<string, unknown>)) {
    const s = set as { questions?: unknown; prefilled?: unknown } | null;
    const questions = mapRawQuestions(s?.questions);
    if (!questions.length) continue;
    out[cat] = { questions, prefilled: parsePrefilled(s?.prefilled) };
  }
  return out;
}

/**
 * QuillBytes — THE CHAT IS THE APP.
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
  kind: "image" | "pdf" | "doc";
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
function unwrapClientJsonError(raw: string): { code?: number; status?: string; message?: string } | null {
  const idx = raw.indexOf("{");
  if (idx < 0) return null;
  try {
    const parsed = JSON.parse(raw.slice(idx)) as {
      error?: { code?: unknown; status?: unknown; message?: unknown };
      code?: unknown;
      status?: unknown;
      message?: unknown;
    };
    const inner = parsed.error ?? parsed;
    return {
      code: typeof inner.code === "number" ? inner.code : undefined,
      status: typeof inner.status === "string" ? inner.status : undefined,
      message: typeof inner.message === "string" ? inner.message : undefined,
    };
  } catch {
    return null;
  }
}

function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? "");
  const unwrapped = unwrapClientJsonError(raw);
  const msg = (unwrapped?.message || raw).trim();
  if (!msg) {
    return "Something went wrong — please try sending your message again.";
  }
  try {
    recordRawError(raw, "ui");
  } catch {
    /* capture must never break the error path */
  }
  const devRaw = devErrorsVisible() ? `\n──────\n[DEV RAW] ${raw.slice(0, 900)}` : "";
  const m = `${unwrapped?.status || ""} ${unwrapped?.code || ""} ${msg}`.toLowerCase();
  if (m.includes("not found on this server instance")) return msg;
  if (
    m.includes("failed to fetch") ||
    m.includes("fetch failed") ||
    m.includes("load failed") ||
    m.includes("networkerror") ||
    m.includes("network error")
  ) {
    return "Internet connection seems unavailable — please check your connection and try again.";
  }
  if (/\b1008\b|reported as leaked|use another api key/.test(m)) {
    return "This Gemini API key is blocked or reported as leaked. Please add a new key in Settings." + devRaw;
  }
  if (/\b429\b|busy|rate.?limit|quota|resource.?exhaust/.test(m)) {
    return "The AI service is briefly busy due to rate limits. Please wait a moment and try again." + devRaw;
  }
  if (/\b408\b|\b504\b|timeout|timed.?out|deadline/.test(m)) {
    return "The request took longer than expected and timed out — please try again." + devRaw;
  }
  if (/\b503\b|unavailable|overloaded|high demand|spikes in demand/.test(m)) {
    return "The AI model is experiencing temporary high demand right now. Please try again in a few moments." + devRaw;
  }
  if (/\b401\b|\b403\b|unauthorized|forbidden|permission|api.?key|not configured/.test(m)) {
    return "Your API key could not be verified — please check Settings and try again." + devRaw;
  }
  if (/\b413\b|too.?large|payload|entity.?too.?big/.test(m)) {
    return "The uploaded files are too large — please send fewer or smaller files.";
  }
  if (/request.?failed|composer.?request/.test(m)) {
    return "Could not reach the server right now — please try again." + devRaw;
  }
  if (/\b500\b|\b502\b|internal.?server|hiccup|engine.?error/.test(m)) {
    return "The server had a temporary hiccup — please try again." + devRaw;
  }
  const cut = msg.search(/\s*\[(?:ClientError|ServerError|APIError|GoogleAPIError|DeadlineExceeded|GoogleAPICallError)[\s\S]*$/);
  const wordsOnly = (cut >= 0 ? msg.slice(0, cut) : msg)
    .replace(/\s*\{["'a-zA-Z_]*error[\s\S]*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (wordsOnly && wordsOnly !== msg) return wordsOnly + devRaw;
  if (/\b400\b|failed.?precondition|invalid|bad.?request|location.?not.?supported/.test(m)) {
    return "The AI could not process that request format — please rephrase slightly and try again." + devRaw;
  }
  if (msg.startsWith("{") && msg.endsWith("}")) {
    return "The AI service returned a temporary error — please try again." + devRaw;
  }
  return msg + devRaw;
}

/**
 * THE SOCH JARGON MAP (#78, user mandate: "what is this mismatch between
 * text"): the streamed reasoning names its tools in raw machine words
 * (`save_intake`, `find_book_source`, `author_document`) while the step
 * rail beneath it speaks Hinglish ("details likh rahe hain", "book web pe
 * dhoond rahe hain") — two voices in one screen. Every tool name maps to
 * the SAME words the rail uses, so the soch strip and the rail read as
 * one honest voice.
 */
const THINKING_JARGON: Array<[RegExp, string]> = [
  [/`?save_intake`?/g, "details"],
  [/`?find_book_source`?/g, "book dhoondhna"],
  [/`?author_document`?/g, "document likhna"],
  [/`?compose_paper`?/g, "paper likhna"],
  [/`?create_document`?/g, "document likhna"],
  [/`?edit_artifact`?/g, "tabdeeli"],
  [/`?recall_paper`?/g, "purani library"],
  [/`?export_pdf`?/g, "PDF banana"],
  [/`?share_paper`?/g, "share"],
  [/`?check_paper`?/g, "check"],
  [/`?lookup_memory`?/g, "school ki yaad"],
  [/`?remember_correction`?/g, "correction yaad"],
  [/`?open_camera`?/g, "camera"],
];

/**
 * cleanThinking — the display-layer net for the SOCH strip: markdown
 * artifacts ("**Sequencing the Steps**", "### X", `code`) and tool jargon
 * never reach a human eye; what stays is plain calm prose that MATCHES the
 * step rail. Pure function — applied at render, never at accumulation
 * (markdown spans cross stream-delta boundaries).
 */
function cleanThinking(t: string): string {
  if (!t) return "";
  let out = t;
  for (const [re, word] of THINKING_JARGON) out = out.replace(re, word);
  return out
    .replace(/^#{1,6}\s+/gm, "") // markdown headers
    .replace(/\*\*([^*]+)\*\*/g, "$1") // bold
    .replace(/`([^`]+)`/g, "$1") // inline code
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * THE LANDED THINKING CHIP (#58, user mandate: "stream every thinking
 * block"): the turn's final reasoning stays reachable as one quiet,
 * collapsed line under the replies — honest process, zero pressure. A tap
 * opens the muted strip (capped height, slim scroll); another tap folds it
 * away. This is the guiding-not-overwhelming half of the mandate: the
 * process is present for anyone who wants it, invisible for anyone who
 * doesn't. (#78: the text passes cleanThinking — no markdown, no tool
 * jargon — so the landed soch matches the live rail's words.)
 */
function LandedThinkingChip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="w-full max-w-[92%] px-1">
      <button
        onClick={() => setOpen((o) => !o)}
        className="min-h-[36px] flex items-center gap-1.5 text-[12px] font-semibold text-zinc-600 hover:text-zinc-900 transition"
        aria-expanded={open}
      >
        <Brain className="w-3.5 h-3.5" aria-hidden />
        Thinking details
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && (
        <div className="mt-1 max-h-44 overflow-y-auto sd-chat-scroll rounded-xl border border-zinc-200 bg-zinc-50/80 px-3 py-2 text-[12.5px] leading-relaxed text-zinc-700 whitespace-pre-wrap">
          {cleanThinking(text)}
        </div>
      )}
    </div>
  );
}

/**
 * displayAssistantText — the display-layer net for OLD history: turns stored
 * before the backend's pseudo-call net may still carry the lite brain's
 * leaked tool-call text ("<call:default_api:save_intake{...}>"). The brain
 * scrubs new replies server-side; this scrubs the stored past the same way
 * so no human ever reads machine junk. New replies pass through untouched.
 *
 * THE PROMPT NEVER SPEAKS (#79, user mandate: "don't show the prompt here
 * it's unprofessional"): turns stored before the backend's de-echo net may
 * carry the model's prompt echo ("Solved Examination Paper / Update the
 * Class 10 ... based on 5-year past papers analysis ... high-frequency
 * predicted") — the teacher reads machine noise where a human line belongs.
 * An instruction restatement is machine speech by definition, so matching
 * turns render as the one honest line instead (display-only: the stored
 * text and the copy/speak buttons stay consistent through this same net).
 */
function displayAssistantText(t: string): string {
  if (!t) return t;
  let out = t;
  if (out.includes("<call:")) {
    out = out.replace(/<call:[\s\S]*?>|<\/call>/g, " ");
    const i = out.indexOf("<call:");
    if (i >= 0) out = out.slice(0, i);
  }
  const trimmed = out.trim();
  if (trimmed.startsWith("{") && /"error"\s*:/.test(trimmed)) {
    return friendlyError(trimmed);
  }
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * AssistantText — THE CLICKABLE CITATIONS (2026-12 rebuild, user mandate:
 * "make it cite what it researched"): the backend's source footer carries
 * [title](url) pairs; plain pre-wrap text would print them dead. This
 * splits the reply on the markdown-link pattern and renders every pair as
 * a real anchor (zinc, quiet underline, opens a new tab); everything else
 * stays plain pre-wrap text. Pure split at render — no accumulation risk.
 */
function AssistantText({ text }: { text: string }) {
  const normalized = useMemo(() => (text || "").trim(), [text]);
  if (!normalized) return null;
  return (
    <div className="markdown-body" dir="auto">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-emerald-700 font-medium underline underline-offset-2 decoration-emerald-300 hover:text-emerald-800 hover:decoration-emerald-600 break-words transition-colors"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-xl border border-zinc-200 shadow-xs">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {normalized}
      </Markdown>
    </div>
  );
}

/**
 * docCardSummary — THE CARD'S OWN WORDS (#79, user mandate: "don't show the
 * prompt here it's unprofessional"): the landing event's summary the backend
 * used to stamp was the raw author instruction, and the card printed it
 * verbatim under the title ("Solved Examination Paper / Update the Class 10
 * BSEK ..."). New events carry a clean board·subject·class descriptor;
 * stored old events are screened here — a summary that reads like an
 * instruction restatement is dropped (the title + the preview carry the
 * story; a summaryless card is a quiet card).
 */
const PROMPT_ECHO_RE =
  /\b((?:make|write|create|generate|prepare) me an? (?:exam|question|solved|test|mcq)|update the [\w\s]{0,40}paper)\b/i;

function docCardSummary(s: unknown): string | undefined {
  if (typeof s !== "string") return undefined;
  const v = s.trim();
  if (!v) return undefined;
  if (PROMPT_ECHO_RE.test(v)) return undefined;
  return v;
}

/**
 * draftDisplay — the SAME net for the LIVE stream (user mandate: "broken
 * text" never shows, not even while Quill is still writing). The streaming
 * draft carries the model's raw tokens: the moment a machine block begins
 * (<guided_onboarding>, <show_templates/>, <status_pop>, <call:…, a
 * <skill …> event) the human words are DONE — everything from that tag on
 * is engine wiring, never prose. Only the clean lead sentence renders in
 * the growing bubble; the block itself still drives the real UI (the type
 * card, the shelf) through its own event path.
 */
function draftDisplay(t: string): string {
  if (!t || t.indexOf("<") < 0) return t;
  const cut = t.search(
    /<(guided_onboarding|show_templates|status_pop|call:|skill_event|template_options|questions_form|guided_|clarify)[\s/>]/
  );
  const out = cut >= 0 ? t.slice(0, cut) : t;
  return out.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trimEnd();
}

/**
 * humanizeEngineText — the machine half of an engine announcement never
 * reaches a teacher (user mandate, the jargon-sweep chunk: no model names,
 * no raw HTTP codes, no "gemma-4-31b-it-3.5-flash ne 503 diya"). A retry
 * announcement becomes one calm Roman-Urdu line; any other engine-flavored
 * text loses its model-id tokens.
 */
function humanizeEngineText(t: unknown): string {
  const raw = String(t || "").trim();
  if (!raw) return "";
  if (/[\w.\-]+\s+ne\s+\d{3}\s+diya\b/i.test(raw) || /\b(408|429|500|502|503|504)\b/.test(raw)) {
    return "High demand right now — switching to the backup assistant automatically";
  }
  return raw
    .replace(/[A-Za-z0-9._\-]*(?:gemini|gemma|flash|lite)[A-Za-z0-9._\-]*/gi, "assistant")
    .replace(/\s{2,}/g, " ")
    .trim();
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
 *  failed (a bug was seen but the rewrite failed — honest).
 *
 *  THE QUIET EXIT (user mandate: status must not persist): ready / fixed /
 *  failed leave the screen on their own after a few seconds — only the
 *  working state stays while it works. */
function VisionPill({
  state,
  issues,
}: {
  state: "idle" | "checking" | "ready" | "fixed" | "failed";
  issues?: number;
}) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (state === "idle" || state === "checking") {
      setGone(false);
      return;
    }
    const t = window.setTimeout(() => setGone(true), 4500);
    return () => window.clearTimeout(t);
  }, [state, issues]);
  if (state === "idle" || gone) return null;
  const conf: Record<
    string,
    { label: string; cls: string; spin?: boolean }
  > = {
    checking: {
      label: "Sheet check ho rahi hai…",
      cls: "bg-white/95 border-zinc-300 text-zinc-600",
      spin: true,
    },
    ready: {
      label: "Layout check ho gaya ✓",
      cls: "bg-emerald-600/95 border-emerald-700 text-white",
    },
    fixed: {
      label: `${issues || 1} masl${issues === 1 ? "a theek ho gaya" : "e theek ho gaye"} ✓`,
      cls: "bg-emerald-600/95 border-emerald-700 text-white",
    },
    failed: {
      label: "Khud theek nahi ho saka — chat mein batayein",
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

/** THE QUIET EXIT — anything rendered inside shows itself once, then leaves
 *  the screen on its own (user mandate: status messages must never persist
 *  and pile up). `k` re-arms the timer when the content changes. */
function AutoDismiss({ ms, k, children }: { ms: number; k?: string; children: ReactNode }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    setGone(false);
    const t = window.setTimeout(() => setGone(true), ms);
    return () => window.clearTimeout(t);
  }, [ms, k]);
  if (gone) return null;
  return <>{children}</>;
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
  // THE OFFLINE SEND LAW (#89): true while the optimistic bubble shows a
  // QUEUED message (no internet) — the chip on the bubble and the drain
  // both read it.
  const [optimisticQueued, setOptimisticQueued] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [failedSend, setFailedSend] = useState<{
    text: string;
    files?: PendingAttachment[];
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // THE QUIET RAIL (user mandate, 2026-11-17: "keep the chat bar collapsed
  // on every kind of device"): the desktop history rail starts COLLAPSED
  // to its slim strip — it never erects itself; opening it is the
  // teacher's move, and every surface can still close.
  const [railCollapsed, setRailCollapsed] = useState(true);
  // THE MARKER (user mandate: "add a marker feature when user wants to
  // change"): the teacher pins spots on the A4 sheet; the NEXT chat
  // message carries them as anchors. The sheet is never an editor — the
  // chat is where changes are asked for.
  const [marks, setMarks] = useState<A4Mark[]>([]);
  // THE SELF-CLEARING NEWS (user mandate, 2026-11-17: "why every
  // notification persists"): the generic engine-error retry row leaves
  // the stage on its own — no banner outlives its moment.
  const [retryRowGone, setRetryRowGone] = useState(false);
  // The real viewport class (matchMedia, not a CSS guess): the desktop
  // column and the mobile slide-over are mutually exclusive mounts, and
  // crossing the lg boundary closes the phone drawer instead of leaking
  // it back later (the old uninvited-return bug).
  const [isWide, setIsWide] = useState(false);
  const [markMode, setMarkMode] = useState(false);
  const markIdRef = useRef(1);
  // The pin keys riding the in-flight turn — they clear on LAND, not on
  // send, so a failed send can no longer swallow the teacher's pins.
  const pendingMarkKeysRef = useRef<number[]>([]);
  // Live mirrors for the self-dismiss timers (the rose card restores the
  // failed words into an empty composer with no effect-deps staleness).
  const failedSendRef = useRef(failedSend);
  failedSendRef.current = failedSend;
  const inputRef = useRef(input);
  inputRef.current = input;
  const [cameraOpen, setCameraOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  // THE ONE EDIT DOOR (#95): the intent that opened PaperSheet. Edit doors
  // (the DocumentCard's [Edit karein], the doc pane's pencil) set it true so
  // the sheet lands ALREADY in editor mode; every view-opener resets it —
  // one tap from "here is my document" into "change it".
  const [paperOpenInEdit, setPaperOpenInEdit] = useState(false);
  // THE FLOATING VOICE — OVERHAULED (mandates #1-#5): the old drop-in
  // recording card is GONE. The hands-free agent (VAD → ASR → converse →
  // TTS with barge-in) is wired right after `messages`/`send` below; the
  // floating 3D Quill renders above the composer.
  /** The in-flight turn's abort handle (user mandate: a Cancel while the AI
   *  works + the chance to pick a different model and send again). */
  const sendAbortRef = useRef<AbortController | null>(null);
  const userCancelRef = useRef(false);
  // THE TURN-OWNERSHIP LAW (#51 bug bounty): an in-flight turn belongs to
  // the chat it was launched FROM — opening another chat (or a new one)
  // mid-turn must never bleed the stream, the reply, or the failure cards
  // into that chat's view. turnLaunchView holds the launch view's session
  // id (null = the brand-new-chat view); turnTargetId holds the session the
  // turn is actually writing to (it moves when a rotation or a fresh-create
  // mints a new id mid-turn). sessionIdRef mirrors what is ON SCREEN so
  // every landing and every mid-stream write can ask "is the teacher still
  // looking at this chat?".
  const turnLaunchViewRef = useRef<string | null>(null);
  const turnTargetIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  sessionIdRef.current = session?.id ?? null;
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  // Per-chat composer drafts: the words typed (but not sent) in chat A come
  // back when A reopens — they never ride into chat B's composer.
  const draftBagRef = useRef<Record<string, { text: string; files: PendingAttachment[] }>>({});
  const pendingFilesRef = useRef(pendingFiles);
  pendingFilesRef.current = pendingFiles;
  // Chats deleted on this device this app-open — the landing's library save
  // is never allowed to resurrect them.
  const deletedChatIdsRef = useRef<Set<string>>(new Set());
  // THE DOC HIGHLIGHT SYSTEM lives in useDocHighlight (below, with
  // `messages`) — the arrival mark, the newest law and the fresh glow are
  // ONE machine now; the old justLanded ref (set at three sites, cleared
  // by four guards, read without a re-render) is gone.
  const [pages, setPages] = useState(1);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceInterim, setVoiceInterim] = useState<{ who: "you" | "quill"; text: string } | null>(null);
  const [voiceThought, setVoiceThought] = useState("");
  const [voiceToolActive, setVoiceToolActive] = useState(false);
  const [voiceElapsed, setVoiceElapsed] = useState(0);
  const [headerCitationsOpen, setHeaderCitationsOpen] = useState<"none" | "header" | "viewer">("none");
  const googleAccount = useGoogleAccount();
  const [elapsed, setElapsed] = useState(0);
  // Model select (user mandate): the chat ORCHESTRATOR's brain, persisted
  // on the device, riding every turn.
  const [chatModel, setChatModelState] = useState<string>(DEFAULT_CHAT_MODEL);
  // PAPER model select: the brain that WRITES/EDITS papers and documents —
  // its own picker, its own persistence.
  const [paperModel, setPaperModelState] = useState<string>(DEFAULT_PAPER_MODEL);
  // Smart thinking depth preference (auto by default).
  const [thinkingLevel, setThinkingLevelState] = useState<string>(DEFAULT_THINKING_LEVEL);
  // Voice Live model + live response thoughts + Smart Argue toggles.
  const [voiceModel, setVoiceModelState] = useState<string>(DEFAULT_VOICE_MODEL);
  const [voiceShowThoughts, setVoiceShowThoughtsState] = useState<boolean>(true);
  const [voiceSmartArgue, setVoiceSmartArgueState] = useState<boolean>(true);
  // The LIVE skill rail (user mandate: show what skills are being used,
  // their progress and current status) — fed by the streaming turn.
  const [skillRows, setSkillRows] = useState<SkillRow[]>([]);
  const [skillPhase, setSkillPhase] = useState<string | null>(null);
  // THE LIVE ANSWER (user mandate: "the UX answering should be faster as
  // possible"): the reply's own words stream into this draft bubble WHILE
  // the turn runs — the teacher reads as the model writes.
  const [liveDraft, setLiveDraft] = useState("");
  // THE LIVE THINKING (#58, user mandate: "stream every thinking block"):
  // the model's reasoning summaries stream in as thinking events and render
  // in a calm collapsible strip above the reply draft — guiding, never a
  // wall of text: collapsed by the first reply token, expandable, and the
  // final strip rides under the landed reply for this turn only.
  const [liveThinking, setLiveThinking] = useState("");
  const [thinkingOpen, setThinkingOpen] = useState(false); // raw thinking NEVER opens by default
  // THE HEARTBEAT LINE (#58): the engine's self-replacing liveness ticker
  // ("Quill soch raha hai · 42s") shown in the working row during the silent
  // thinking window — proof the ride is alive, never a frozen spinner.
  const [heartbeatMsg, setHeartbeatMsg] = useState<string | null>(null);
  // The turn's final captured thinking — a collapsed one-line chip under
  // the landed reply (expandable). In-memory, this turn only.
  const [landedThinking, setLandedThinking] = useState<string | null>(null);
  // THE VISIBLE RETRY (user mandate: a curated, notified retry UI on every
  // odd status code): the cards for the turn in flight, then the quiet
  // chips that stay on the landed reply. `retryFailed` is the exhausted
  // ride — the rose card with the thumb-reach Try Again.
  const [turnRetries, setTurnRetries] = useState<RetryNotice[]>([]);
  const [landedRetries, setLandedRetries] = useState<RetryNotice[]>([]);
  const [retryFailed, setRetryFailed] = useState<RetryNotice | null>(null);
  const turnRetrySeq = useRef(0);
  // The thinking text accumulator — a ref so the turn's async flow can
  // capture the FINAL thinking at landing (state would be stale there).
  const liveThinkingRef = useRef("");
  // THE LIBRARY VIEW (user mandate: a past paper shows on screen from any
  // chat) — the recalled artifact renders in its own slide-over, the chat
  // underneath stays untouched.
  const [recallView, setRecallView] = useState<ComposeSessionState | null>(null);
  // THE CHAT-OPEN LOADER (the no-local-copy path only): a visible, quiet
  // line so a cold instance never reads as a dead tap.
  const [sessionLoading, setSessionLoading] = useState(false);
  const [recallPages, setRecallPages] = useState(1);
  // THE TEMPLATE LIBRARY (the strict UX flow): the visual designs fetched
  // once from the server; the teacher's pick rides the turns until a
  // document lands, then it is consumed.
  const [templates, setTemplates] = useState<TemplateDef[]>([]);
  const [pickedTemplateId, setPickedTemplateId] = useState<string | null>(null);
  // THE SAVED TEMPLATES (P1): the server-side format copies. savedTemplateHtml
  // is the picked copy's own base_html — it rides the turn exactly like the
  // #46 upload's html; savedDoorOpen is the "Saved Templates" panel;
  // formatOffer is the photo-turn's detect result (one card above the
  // composer, never stacked — formatOfferRef mirrors it for the send closure).
  const [savedTemplateHtml, setSavedTemplateHtml] = useState<string | null>(null);
  const [savedDoorOpen, setSavedDoorOpen] = useState(false);
  // THE ONE SHELF LAW (the picker fix): the server's saved formats used to
  // live in a store the design picker never read — a format saved from a
  // photo showed in the door and NOWHERE else. serverTemplates is the
  // server's list; shelfUserTemplates below unions it with the vault's
  // own designs, so EVERY saved format leads EVERY design shelf.
  const [serverTemplates, setServerTemplates] = useState<SavedTemplateRecord[]>([]);
  const [formatOffer, setFormatOffer] = useState<{
    suggestion: FormatSuggestion;
    sourceImage: string | null;
  } | null>(null);
  const formatOfferRef = useRef(false);
  // ---- #71: the lean asks --------------------------------------------------
  // THE TEACHER CONTEXT strip: the honest "Quill yaad rakhta hai" line.
  const [teacherMemory, setTeacherMemory] = useState<TeacherMemoryProfile | null>(null);
  // THE FIRST MEETING (#72): the server-driven branching wizard. `null`
  // question + checked = the teacher is known (or skipped) — the hero stays
  // clean. The redo door (Settings) re-opens the wizard floating over
  // whatever is on screen.
  const [onboardingQ, setOnboardingQ] = useState<OnboardingQuestion | null>(null);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [onboardingRedo, setOnboardingRedo] = useState(false);
  // THE REFERENCE CARD (the lean web search): fires after a paper lands —
  // one per session+topic, never stacked with the format offer.
  const [referenceOffer, setReferenceOffer] = useState<{
    topic: string;
    videos: TopicRadarItem[];
    pdfs: TopicRadarItem[];
    loading: boolean;
    cached?: boolean;
  } | null>(null);
  const referenceFetchedRef = useRef<string>("");
  // THE PLAIN-LANGUAGE GUIDE: one-tap from the sidebar's third section.
  const [helpOpen, setHelpOpen] = useState(false);
  // THE ONE-TAP COPY: the session currently being duplicated (per-row busy).
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  // THE CATEGORY GRID (Stage 1 of the fixed flow — a category pick may ONLY
  // surface its own 4 templates): the canonical list from the server.
  const [categories, setCategories] = useState<ComposeCategory[]>([]);
  // THE POP-UP QUESTION MODAL (Stage 3): the picked template's details asked
  // ONE question at a time; nothing generates until it's done (or the
  // teacher taps "Generate Now with Current Info").
  const [questionModal, setQuestionModal] = useState<{
    template: TemplateDef;
    questions: ModalQuestion[];
    prefilled: PrefilledValue[];
  } | null>(null);
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  // THE IN-APP NOTIFICATION (the doc-ready toast + the native one when the
  // tab is hidden) — the spec's two channels on every landing.
  const [toast, setToast] = useState<string | null>(null);
  // "MY SAVED DOCUMENTS" (the safety net): the panel + the full-screen
  // viewer for any past document on this device.
  const [savedOpen, setSavedOpen] = useState(false);
  // SETTINGS (profile + Bring your Own Key) — one calm home, in the header.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<"profile" | "aikey" | "models" | "voice" | "memory" | "account" | "backup" | "about" | undefined>(undefined);
  // THE VISIBLE MODEL SELECTOR (#96): one tap from the header opens the
  // brains sheet — the buried Settings ▸ Advanced fold is no longer the
  // only door to a stronger engine.
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [savedViewer, setSavedViewer] = useState<SavedDocRow | null>(null);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  useEffect(() => {
    if (!zoomImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomImg(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomImg]);
  const savedCaptureRef = useRef<A4CaptureHandle | null>(null);
  const savedPreviewRef = useRef<A4PreviewHandle | null>(null);
  // The share/save busy states (the card buttons and the inspector bar).
  const [shareBusy, setShareBusy] = useState(false);
  const [savePicBusy, setSavePicBusy] = useState(false);
  const [savedBusy, setSavedBusy] = useState(false);
  // THE FRIENDLY TIP (user mandate: the big pop-up when a doc opens).
  const [inspectorTip, setInspectorTip] = useState(false);
  // The carousel mid-stream (the templates event arrives before the final).
  const [liveTemplates, setLiveTemplates] = useState<string | null>(null);
  // THE GUIDED ONBOARDING mid-stream (the onboarding event carries the
  // at-most-7 questions before the final verdict pins them on the message).
  // categoryLocked: the teacher's own words named the document type
  // ("leave application") — Step 1 is skipped, the card opens on that
  // category's shelf. category "": THE TYPE QUESTION — the words named no
  // type, the grid asks and NOTHING is pre-picked. prefilled: the details
  // the teacher ALREADY gave — they ride the generated request without ever
  // becoming questions. questionSets: every category's intake-applied set
  // for the ask-first pick.
  const [liveOnboarding, setLiveOnboarding] = useState<{
    category: string;
    questions: ModalQuestion[];
    categoryLocked: boolean;
    prefilled: PrefilledValue[];
    questionSets: Record<string, OnboardingQuestionSet>;
  } | null>(null);
  // THE INSTANT PDF EXPORT — busy while the sheets capture + bind.
  const [pdfBusy, setPdfBusy] = useState(false);
  // THE WORD EXPORT (#docx, user mandate: "add .docx support for export") —
  // busy flag for the Word button (the OOXML build is client-side and fast,
  // but the honest spinner keeps double-taps from stacking downloads).
  const [docxBusy, setDocxBusy] = useState(false);
  // THE ONE DOC VIEWER (#65, user mandate: "every doc should open from
  // middle"): ONE state drives the CENTERED document viewer on EVERY
  // device — collapsed by DEFAULT everywhere, and it NEVER opens itself
  // (the old code erected the sheet on every landing, even right after
  // the teacher closed it). The mid-right edge arrow is the single
  // toggle; the teacher's own taps (a doc card, a notification) are the
  // only other openers. The viewer rises from the middle of the screen.
  const [docPaneOpen, setDocPaneOpen] = useState(false);
  // THE FLOW EPOCH (#90): bumped by every resetToNewChat — the Essentials
  // walk mounts with key={flowEpoch}, so a bump remounts it and a remount
  // can only start at the first ask. The walk's progress lives in the
  // component's own useState; without the key, a New tap ON the empty view
  // never unmounted it and the finished walk survived the tap.
  const [flowEpoch, setFlowEpoch] = useState(0);
  // THE ARRIVAL CHOREOGRAPHY (user mandate, 2026-11-16): when a doc or a
  // reply lands, the delivering message gets the monochrome circle + flash
  // + 0.5s pop. THE REWRITE (2026-11-18): the fx carries NO message index
  // any more — the flash row is DERIVED AT RENDER TIME from the current
  // transcript (the row holding the newest document event, else the last
  // assistant row), so a staged turn or a late bubble can never move the
  // circle onto the wrong message. It carries its SESSION id instead, so a
  // chat switch inside the 2s window can never draw it in another chat.
  // While the teacher is AWAY the landing arms `pendingArrival` instead —
  // the moment they come back to the SAME chat, the choreography plays in
  // full (a pending fx for a chat they left is dropped, not replayed).
  const [arrivalFx, setArrivalFx] = useState<{
    seq: number;
    openDoc: boolean;
    sessionId: string | null;
  } | null>(null);
  const pendingArrivalRef = useRef<{ openDoc: boolean; sessionId: string | null } | null>(null);
  const fireArrivalFx = useCallback((fx: { openDoc: boolean; sessionId?: string | null }) => {
    const seq = Date.now();
    setArrivalFx({
      seq,
      openDoc: fx.openDoc,
      // Landing call sites pass the chat the turn LANDED in (the view may
      // not hold that id yet — the first document of a brand-new chat);
      // probes capture the on-screen chat.
      sessionId: fx.sessionId === undefined ? sessionIdRef.current : fx.sessionId,
    });
    // (2026-11-17) the sheet NO LONGER slides up by itself — the doc
    // panel stays collapsed until the teacher opens it (the edge arrow,
    // a doc card, or the notification tap). A panel that erected itself
    // on every landing — even right after being closed — made no sense.
    window.setTimeout(() => {
      setArrivalFx((cur) => (cur && cur.seq === seq ? null : cur));
    }, 2000);
  }, []);
  // THE RETURN — visibility/focus flip: play whatever landed while away —
  // in the chat it landed in, only. The glow re-arms too: a teacher who
  // missed the landing gets the full choreography (circle + fresh glow on
  // the doc they just got), not a silently expired window.
  // (window.document — the component shadows the global with the artifact.)
  useEffect(() => {
    const onBack = () => {
      if (tabIsHidden()) return;
      const pending = pendingArrivalRef.current;
      if (!pending) return;
      pendingArrivalRef.current = null;
      if (pending.sessionId !== sessionIdRef.current) return;
      window.setTimeout(() => {
        if (pending.openDoc) hl.markNewestArrival();
        fireArrivalFx({ openDoc: pending.openDoc });
      }, 350);
    };
    window.document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    window.addEventListener("pageshow", onBack);
    return () => {
      window.document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      window.removeEventListener("pageshow", onBack);
    };
  }, [fireArrivalFx]);

  // (#56) THE CLOUD IDENTITY WAKE IS GONE — with the whole auth stack.
  // The app boots straight into local-first: no anonymous mint, no
  // Firebase listeners, no mirror pipeline. Nothing arms at start because
  // nothing needs arming.
  // THE QA HANDLE — in-page probes for the arrival choreography (the
  // established verification pattern; harmless in production):
  // __sdArrival.fire({index?, openDoc?}) / .pending()
  useEffect(() => {
    (window as unknown as { __sdArrival?: unknown }).__sdArrival = {
      // The index parameter is accepted for old probes and ignored — the
      // flash row is derived from the transcript at render time now.
      fire: (fx?: { index?: number; openDoc?: boolean }) => {
        fireArrivalFx({ openDoc: fx?.openDoc ?? false });
      },
      pending: () => pendingArrivalRef.current,
    };
  });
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
    setThinkingLevelState(getThinkingLevel());
    setVoiceModelState(getVoiceModel());
    setVoiceShowThoughtsState(getVoiceShowThoughts());
    setVoiceSmartArgueState(getVoiceSmartArgue());
  }, []);

  // THE TEMPLATE LIBRARY + CATEGORY GRID fetch (once per app open; cached
  // in memory — one request warms both).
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
    fetchComposeCategories()
      .then((c) => {
        if (alive) setCategories(c);
      })
      .catch(() => {
        /* the flow falls back to its built-in category list */
      });
    return () => {
      alive = false;
    };
  }, []);

  // THE SELF-CLEARING NEWS (research pass: toasts live 4–8 seconds —
  // nothing on this screen outlives its moment; the X stays for the
  // impatient):
  //   the toast        4.2s (kept — inside the norm)
  //   the error banner  5.5s (was 14 — a wall of red that never left)
  //   the friendly tip  5s   (was 8)
  //   the landed chips  7s   (used to ride the reply FOREVER)
  //   the rose card     12s  (+ the failed words return to the composer)
  //   the retry row     10s
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!error) return;
    const t = window.setTimeout(() => setError(null), 5500);
    return () => window.clearTimeout(t);
  }, [error]);

  // The quiet chips on the landed reply fade too — the ride healed, the
  // story told itself, the amber leaves the transcript.
  useEffect(() => {
    if (!landedRetries.length) return;
    const t = window.setTimeout(() => setLandedRetries([]), 7000);
    return () => window.clearTimeout(t);
  }, [landedRetries]);

  // The rose card leaves on its own — and the failed words are not lost
  // with it: an empty composer gets them back, ready to send or edit.
  useEffect(() => {
    if (!retryFailed) return;
    const t = window.setTimeout(() => {
      setRetryFailed(null);
      const f = failedSendRef.current;
      if (f?.text && !inputRef.current.trim()) setInput(f.text);
    }, 12000);
    return () => window.clearTimeout(t);
  }, [retryFailed]);

  // THE VIEWPORT TRUTH (matchMedia, not a resize guess): decides which
  // doc panel mount exists, and closes the phone drawer the moment the
  // window grows past lg — shrinking back can no longer resurrect it
  // uninvited (the old erecting bug on mobile).
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const apply = () => {
      setIsWide(mq.matches);
      if (mq.matches) setSidebarOpen(false);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  // ESCAPE is a universal close: the centered doc viewer, the phone drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setDocPaneOpen(false);
      setSidebarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // THE MARKER's wiring — the ONE centered doc viewer mounts it once: the six-pin cap SPEAKS UP instead of dropping
  // pins silently, and removal is by stable key.
  const addMark = useCallback(
    (spot: MarkSpot) => {
      if (marks.length >= 6) {
        setToast("Chhe marks ek message mein jayenge — pehle bhejein, phir aur pins lagayen.");
        return;
      }
      setMarks((prev) => [...prev, { key: markIdRef.current++, ...spot }]);
    },
    [marks.length]
  );

  const removeMark = useCallback((key: number) => {
    setMarks((prev) => prev.filter((mk) => mk.key !== key));
  }, []);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const scrollBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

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

  useEffect(() => {
    if (!voiceToolActive) {
      setVoiceElapsed(0);
      return;
    }
    const t = setInterval(() => setVoiceElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [voiceToolActive]);

  // The in-chat essentials flow (user mandate): AI-message pop-ups that ask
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
      const eta = photo ? 120 : 30;
      const left = eta - elapsed;
      const tail = left > 0 ? ` · ~${left}s` : "";
      const over = elapsed > eta + 60 ? " · thora waqt aur lag raha hai…" : "";
      if (photo) {
        if (elapsed < 12) return `Tasveer parh raha hoon…${tail}`;
        if (elapsed < 35) return `Safhe ka naqsha dekh raha hoon…${tail}`;
        return `Paper likh raha hoon…${tail}${over}`;
      }
      if (elapsed < 10) return `Soch raha hoon…${tail}`;
      if (elapsed < 30) return `Paper tayyar ho raha hai…${tail}`;
      return `Paper likh raha hoon…${tail}${over}`;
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

  /** THE TURN-OWNERSHIP TEST (#51): does the chat the teacher is LOOKING at
   *  right now belong to the in-flight turn? Every view write a turn makes
   *  — mid-stream events, the landing, the failure cards — must pass it. */
  const turnOwnsView = (): boolean =>
    !sendingRef.current ||
    sessionIdRef.current === turnLaunchViewRef.current ||
    (turnTargetIdRef.current !== null && sessionIdRef.current === turnTargetIdRef.current);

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
    // PAINT THE DEVICE LIBRARY FIRST (found live 2026-11-17: the drawer
    // spun on a cold serverless lambda even though every chat was already
    // in memory — the teacher calls that "chats loading lately"). The
    // network freshens the list when (and only when) it answers.
    setSessions((prev) => (prev.length ? mergeSessionLists(prev, locals) : mergeSessionLists([], locals)));
    setSessionsLoading(false);
    try {
      const server = await listComposeSessions();
      // THE TOMBSTONE FILTER (#51): a chat deleted on this device whose
      // server DELETE failed (offline / rotated instance) is hidden — the
      // delete button can never be beaten by the next refresh.
      setSessions(mergeSessionLists(server.filter((r) => !isDeletedLocally(r.id)), locals));
    } catch {
      setSessions(mergeSessionLists([], locals)); // offline / instance rotated — the library keeps chats reachable
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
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
          // A restored chat is not a fresh landing — never replay arrival.
          hl.clearMark();
          setArrivalFx(null);
          pendingArrivalRef.current = null;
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
  }, []);

  // THE BACK-BUTTON FIX (#81, user report: "i went to home but the screen
  // didn't update only the url changed"): navigation now WRITES history
  // (pushState) and a popstate listener REPLAYS the URL onto the screen —
  // browser Back/Forward from a chat to home (and back) updates the view,
  // not just the address bar.
  const setUrlSession = useCallback(
    (id: string | null, method: "push" | "replace" = "replace") => {
      const url = id ? `/?s=${encodeURIComponent(id)}` : "/";
      if (method === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    []
  );

  // ---- Derived artifacts + language ---------------------------------------

  const paper: ExamPaperExtraction | null = session?.paper ?? null;
  const document = session?.document ?? null;
  // THE A4 ARTIFACT (the de-skilled pivot): the live html document, when one
  // exists — the preview pane renders it, the vision QA checks it.
  const htmlArtifact: DocumentArtifact | null = isHtmlArtifact(document)
    ? document
    : null;
  // #51: the export actions always read the CURRENT truth — a version switch
  // landing between taps must never leave a stale artifact in the closure.
  const htmlArtifactRef = useRef<DocumentArtifact | null>(htmlArtifact);
  htmlArtifactRef.current = htmlArtifact;
  const hasArtifact = !!paper || !!document;
  const lang = useMemo<"sindhi" | "urdu" | "english">(
    () =>
      paper
        ? sniffPaperLanguage(paper)
        : ((session?.language as "sindhi" | "urdu" | "english" | undefined) ||
          "sindhi"),
    [paper, session?.language]
  );

  // THE FRIENDLY TIP rides the doc panel's first open of each document —
  // once per doc, never a nag — and it leaves on its own in five seconds.
  // The "seen" flag is written WHEN THE TIP LEAVES, not when it opens:
  // a re-run of this effect (StrictMode, a session refresh) used to read
  // its own just-written flag and cancel the tip before it ever showed.
  const tipKeyRef = useRef<string>("");
  useEffect(() => {
    if (!docPaneOpen || !htmlArtifact) {
      setInspectorTip(false);
      return;
    }
    const key = `sd_tip_seen_${htmlArtifact.doc_id}_${htmlArtifact.current}`;
    tipKeyRef.current = key;
    let seen = false;
    try {
      seen = window.localStorage.getItem(key) === "1";
    } catch {
      seen = false;
    }
    if (!seen) setInspectorTip(true);
  }, [docPaneOpen, htmlArtifact]);

  const dismissInspectorTip = useCallback(() => {
    setInspectorTip(false);
    try {
      if (tipKeyRef.current) window.localStorage.setItem(tipKeyRef.current, "1");
    } catch {
      /* private mode — the tip just shows each open */
    }
  }, []);

  // THE TIP LEAVES ON ITS OWN after five seconds — and leaving (by timer
  // or by the X) is when the per-doc "seen" flag is written.
  useEffect(() => {
    if (!inspectorTip) return;
    const t = window.setTimeout(() => dismissInspectorTip(), 5000);
    return () => window.clearTimeout(t);
  }, [inspectorTip, dismissInspectorTip]);

  // ---- Send ----------------------------------------------------------------

  /** THE VISIBLE RETRY — the in-chat half of the announcement: one curated
   *  card per code, plus the OUTSIDE-THE-WEBSITE half (native notification
   *  + tab-title pulse) so a teacher on another app still learns the ride
   *  hit a bump and is self-healing. The ref mirrors the state so the turn's
   *  final verdict can promote the cards into quiet chips on the reply. */
  const turnRetriesRef = useRef<RetryNotice[]>([]);
  const announceRetry = useCallback(
    (code: number | undefined, attempt: number, max: number, label?: string) => {
      const notice: RetryNotice = {
        key: `retry-${++turnRetrySeq.current}-${Date.now()}`,
        code,
        attempt,
        max,
        label,
      };
      turnRetriesRef.current = [...turnRetriesRef.current, notice]; // the chips' full story
      // THE STAGE SHOWS THE LATEST STATE ONLY (user mandate: notifications
      // never pile up) — one live card, self-dismissing after ~12s; the
      // landed reply's chips keep the whole ride's history.
      setTurnRetries([notice]);
      setLiveDraft(""); // the retry re-speaks the step — the draft restarts
      notifyRetry(attempt, max, code);
      startRetryTitlePulse(attempt, max, code);
    },
    []
  );

  /** THE QUIET EXIT's second half: the card's own X (or its 12s timer)
   *  takes it off the stage — display only, the ride itself continues and
   *  the chips on the reply keep the honest record. */
  const hideRetry = useCallback((key: string) => {
    setTurnRetries((prev) => prev.filter((n) => n.key !== key));
  }, []);

  /** THE LIVE ANSWER: the reply's words stream in as they are written.
   *  A reset event clears the draft — a new agent step is speaking. The
   *  first real word also folds the thinking strip (the answer has begun). */
  const onToken = useCallback((text: string, reset: boolean) => {
    if (!reset && text) setThinkingOpen(false);
    setLiveDraft((prev) => (reset ? "" : prev + text));
  }, []);

  /** THE VISIBLE RETRY — the transport half. The stream itself answered
   *  with an odd code (or died before it began): announce the code, wait a
   *  beat, re-send. Bounded at 3 announced attempts. Engine verdicts
   *  (engine=true) are the BACKEND's half — the server already announced
   *  and retried inside the stream; re-sending here would duplicate the
   *  staged turn. A rotated instance (404) belongs to the restore path. */
  const withVisibleRetries = useCallback(
    async <T,>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
      let attempt = 0;
      for (;;) {
        try {
          return await run();
        } catch (e) {
          if (userCancelRef.current) throw e;
          if (e instanceof StreamTurnError && e.engine) throw e;
          if (isSessionGoneError(e)) throw e;
          const status = e instanceof StreamTurnError ? e.status : undefined;
          if (!isRetryableStatus(status) || attempt >= RETRY_MAX_ATTEMPTS - 1) throw e;
          attempt += 1;
          announceRetry(status, attempt + 1, RETRY_MAX_ATTEMPTS, "Network");
          // THE +12s LAW (2026-12 mandate: "slow the retry by 12 seconds
          // more"): the client's own re-send used to pause 900ms×attempt —
          // machine-gun tempo into the same closed window. Now twelve full
          // seconds PLUS the old scale, every attempt.
          await new Promise((r) => setTimeout(r, 12_000 + 900 * attempt));
          if (signal?.aborted) throw e;
        }
      }
    },
    [announceRetry]
  );

  /** Fold one live SkillEvent into the rail. Running rows update in place
   *  (the BATCH skill's per-page detail), done/failed/blocked closes the
   *  matching open row; an error carrying a session applies it (the
   *  apology turn is already persisted server-side). */
  const applySkillEvent = useCallback((ev: SkillEvent) => {
    if (ev.type === "thinking") {
      // THE LIVE THINKING (#58): the model's reasoning summary deltas
      // accumulate into the thinking strip. Calm by design — no phase
      // change, no rail row; the strip is its own quiet surface.
      const delta = ev.text || "";
      if (delta) {
        liveThinkingRef.current += delta;
        setLiveThinking(liveThinkingRef.current);
      }
      return;
    }
    if (ev.type === "intake") {
      // THE LIVE INTAKE (#78, user mandate: "what is this mismatch between
      // text"): the facts Quill just saved ride the stream the moment they
      // land — the memory strip speaks the CURRENT work ("abhi: Class 10 ·
      // English · BSEK") while the turn still runs, never one turn late.
      const fields = (ev.fields && typeof ev.fields === "object")
        ? (ev.fields as Record<string, unknown>)
        : null;
      if (fields && Object.keys(fields).length) {
        setTurnIntake((prev) => ({ ...(prev || {}), ...fields }));
      }
      return;
    }
    if (ev.type === "status") {
      if (ev.phase === "retry") {
        // THE VISIBLE RETRY — the backend announced a code and is retrying.
        announceRetry(
          ev.status_code,
          ev.attempt ?? 2,
          ev.max_attempts ?? 3,
          ev.label
        );
        return;
      }
      if (ev.heartbeat) {
        // THE HEARTBEAT (#58): a self-replacing liveness tick — it updates
        // the working line in place and NEVER spawns a rail row.
        setHeartbeatMsg(ev.message || null);
        return;
      }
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
      // #51: the hot-reload rides the turn's own chat — never the chat the
      // teacher switched to mid-turn.
      setSession((prev) =>
        prev && (prev.id === turnTargetIdRef.current || prev.id === turnLaunchViewRef.current)
          ? { ...prev, paper: ev.paper ?? null, document: ev.document ?? null }
          : prev
      );
      if (isHtmlArtifact(ev.document)) {
        // THE MID-TURN ARM (state-less): the artifact REALLY changed, but
        // no card can paint yet (the events ride the final session) — arm
        // the vision-QA trigger only; the landing's markArrival opens the
        // fresh window when the teacher can SEE the card (a window opened
        // here would burn down before any card existed). Scoped to the
        // turn's own chat (#51).
        hl.armArrival(
          docEventKey(String(ev.document.doc_id), ev.document.current),
          turnTargetIdRef.current ?? turnLaunchViewRef.current
        );
        setPickedTemplateId(null); // the pick is consumed
        setSavedTemplateHtml(null); // the saved copy's html rides once
        setLiveTemplates(null);
        setLiveOnboarding(null); // the onboarding card closes — the document is here
        setLiveClarify(null); // the clarify card closes — the document is here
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
      // card under the streaming reply. Extraction-aware: an explicit
      // category arrives LOCKED and answered details arrive as prefills.
      // An EMPTY category is THE TYPE QUESTION — the grid asks, nothing
      // pre-picked, no detail questions until the teacher picks a type.
      setLiveClarify(null); // the guided flow owns the turn
      setLiveOnboarding({
        category: String(ev.category || ""),
        categoryLocked: ev.category_locked === true,
        questions: mapRawQuestions(ev.questions),
        prefilled: parsePrefilled(ev.prefilled),
        questionSets: mapQuestionSets(ev.question_sets),
      });
      return;
    }
    if (ev.type === "clarify") {
      // THE FREE CLARITY CARD (#46): Quill pops HIS OWN questions for a
      // document that fits no shelf — up to 3, label + placeholder, and
      // (#78) the board question's option chips ride through.
      const qs = (ev.questions || [])
        .map((q) => {
          const r = q as Record<string, unknown>;
          const opts = Array.isArray(r.options)
            ? r.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 8)
            : undefined;
          return {
            label: String(r.label || "").trim(),
            placeholder: String(r.placeholder || "").trim(),
            ...(opts && opts.length ? { options: opts } : {}),
          };
        })
        .filter((q) => q.label)
        .slice(0, 3);
      if (qs.length) {
        setLiveOnboarding(null);
        setLiveClarify(qs);
      }
      return;
    }
    if (ev.type === "final") return;
    if (ev.type === "error") {
      // #51: the error's session lands only when the teacher is still on the
      // turn's chat — never over the chat they switched to.
      if (
        ev.session &&
        (ev.session.id === turnTargetIdRef.current || ev.session.id === turnLaunchViewRef.current)
      ) {
        setSession(ev.session);
      }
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
  }, [announceRetry]);

  // THE FREE CLARITY CARD (#46 — Quill's own voice): the model's <clarify>
  // block lands mid-stream as his OWN questions for documents that fit no
  // template shelf; the answers ride back as one composed message.
  const [liveClarify, setLiveClarify] = useState<ClarifyQuestion[] | null>(null);
  // THE SURVIVING CLARIFY ANSWERS (#78): the card swaps from the live copy
  // to the landed copy when the stream settles — the answers live HERE so
  // a chip tapped mid-stream survives the swap (the board question never
  // eats a tap).
  const [clarifyAnswers, setClarifyAnswers] = useState<Record<number, string>>({});
  const onClarifyAnswer = useCallback((i: number, v: string) => {
    setClarifyAnswers((prev) => ({ ...prev, [i]: v }));
  }, []);
  // THE ACCEPTED TAP (#92): a "Jawab bhejein" tap while the stream is still
  // settling queues here and auto-sends the moment the turn lands. The old
  // guard silently swallowed the tap (`if (sending) return`) — the teacher
  // pressed the button and NOTHING happened, the exact rage-report. One
  // stream at a time is kept; the tap is simply never lost.
  const pendingClarifyRef = useRef<string | null>(null);
  const [clarifySending, setClarifySending] = useState(false);
  // THE LIVE INTAKE (#78): the current chat's working facts — merged from
  // every intake event this session streams. The memory strip renders them
  // as the honest "abhi" line beside the onboarding persona. The merge
  // itself (landed transcript + live stream) lives below, where `messages`
  // is in scope.
  const [turnIntake, setTurnIntake] = useState<Record<string, unknown> | null>(null);
  // THE USER TEMPLATES (#46 — the shelf's upload tile): the teacher's own
  // digitized designs (IndexedDB vault) — they show FIRST in every shelf.
  const [userTemplates, setUserTemplates] = useState<UserTemplate[]>([]);
  const refreshUserTemplates = useCallback(() => {
    void listUserTemplates().then(setUserTemplates).catch(() => setUserTemplates([]));
  }, []);
  useEffect(refreshUserTemplates, [refreshUserTemplates]);
  // THE SERVER SHELF (the picker fix): the saved formats live server-side —
  // fetched on mount and re-fetched the moment a save lands, then unioned
  // into the shelf below. Silent catch: an unreachable store empties the
  // server half, never the shelf.
  const refreshSavedTemplates = useCallback(() => {
    void fetchSavedTemplates()
      .then((d) => setServerTemplates(Array.isArray(d.templates) ? d.templates : []))
      .catch(() => setServerTemplates([]));
  }, []);
  useEffect(refreshSavedTemplates, [refreshSavedTemplates]);
  // THE ONE SHELF (the picker fix, the union): vault designs first, then
  // every server-saved format that the vault does not already mirror —
  // keyed by TITLE (a fresh save exists in both stores with the same name;
  // an older server-only record — the user's broken save — surfaces here
  // for the first time). Summary-only records (base_html null, the old
  // bug's leftovers the server heal could not rebuild) stay out: a shelf
  // card must be a real design, never a dead tile.
  const shelfUserTemplates = useMemo<UserTemplate[]>(() => {
    const out: UserTemplate[] = [...userTemplates];
    const seen = new Set(userTemplates.map((u) => u.title.trim().toLowerCase()));
    for (const t of serverTemplates) {
      const html = (t.base_html || "").trim();
      const title = (t.name || "").trim();
      if (!html || !title) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `srv:${t.id}`,
        title,
        html,
        ts: Date.parse(t.updated_at || "") || Date.now(),
      });
    }
    return out;
  }, [userTemplates, serverTemplates]);
  // When the upload tile starts a digitize turn, the flag rides it — the
  // landing registers the artifact as the teacher's reusable template.
  const templateCaptureRef = useRef<string | null>(null);
  // The picked user template's html — rides the turn (the library can
  // never know a user:<id>).
  const pendingUserTplRef = useRef<UserTemplate | null>(null);
  // The new-template event → shelf refresh.
  useEffect(() => {
    const onLib = () => refreshUserTemplates();
    window.addEventListener("sd-user-template", onLib);
    return () => window.removeEventListener("sd-user-template", onLib);
  }, [refreshUserTemplates]);

  const send = useCallback(
    async (
      raw: string,
      files?: PendingAttachment[],
      opts?: { regenerate?: boolean; template?: string | null }
    ): Promise<string | null> => {
      // Resolves with the landed artifact key ("doc_1:3") when THIS turn
      // produced a document version — the modal's morph + the doc-ready
      // alarm both key off it. Null = nothing landed (plain chat, error).
      const text = raw.trim();
      // THE CHIME UNLOCK (inside this gesture): the away bell's chime can
      // sound later even while the tab is hidden — sticky activation does
      // the rest. No Notification permission involved.
      primeChimeAudio();
      // THE MARKER (user mandate): pins the teacher dropped on the A4
      // sheet ride THIS turn as anchors. Each anchor is REAL sheet
      // geometry now — page number + % down THAT page + % across — so the
      // AI can actually find the spot instead of guessing "% of the whole
      // scroll" (the old anchor made no sense past page one).
      const orderedMarks = [...marks].sort(
        (a, b) => a.topPx - b.topPx || a.xPct - b.xPct
      );
      const markNote = orderedMarks.length
        ? `\n\n(Marked spots on the document: ${orderedMarks
            .map(
              (mk, i) =>
                `Mark ${i + 1} — page ${mk.page}, ${Math.round(mk.yPct)}% down, ${Math.round(mk.xPct)}% from the left`
            )
            .join("; ")}.)`
        : "";
      const turnFiles = files && files.length ? files.slice(0, MAX_ATTACHMENTS) : undefined;
      // Split the tray: photos ride the images list; PDFs and typed
      // .txt/.docx documents ride files (the server routes PDFs to the pdf
      // skills and docs to the text extractor — the DOC door).
      const images = (turnFiles || []).filter((f) => f.kind === "image").map((f) => f.data_url);
      const filePayloads: ComposeFilePayload[] = (turnFiles || [])
        .filter((f) => f.kind === "pdf" || f.kind === "doc")
        .map((f) => ({ name: f.name, data_url: f.data_url }));
      const isRegenerate = Boolean(opts?.regenerate);
      if (sending) return null;
      // A REGENERATE carries no words by definition (the retry button) —
      // the empty-payload guard releases for it; the backend makes text
      // optional on a regenerate turn.
      if (!text && !images.length && !filePayloads.length && !isRegenerate) return null;
      // THE OFFLINE SEND LAW (#89, YouTube-style): no internet never loses
      // a word — the message queues in sd_outbox and auto-sends through the
      // REAL streaming path when the connection returns (this chat open,
      // turn idle). Photos cannot queue (payload law) and say so honestly
      // instead of failing into a dead fetch.
      if (!isRegenerate && typeof navigator !== "undefined" && !navigator.onLine) {
        if (images.length || filePayloads.length) {
          setError("Photo ke saath bhejne ke liye internet chahiye — abhi internet nahi hai. Sirf lafz queue ho sakte hain.");
          return null;
        }
        if (text) {
          enqueueOutbox({ chatId: session?.id ?? null, text });
          setOptimistic(text);
          setOptimisticQueued(true);
          setInput("");
          setPendingFiles([]);
          clearDraftLocal(sessionIdRef.current ?? "__new__");
          return null;
        }
      }
      // The pins that ride THIS turn — remembered so they clear when the
      // turn LANDS, not when it leaves. (#51: recorded only for a turn that
      // actually starts — a no-op bounce off the guards used to overwrite
      // the pins the in-flight turn was carrying, and the pin silently
      // vanished off the sheet.)
      pendingMarkKeysRef.current = orderedMarks.map((mk) => mk.key);
      // THE TURN-OWNERSHIP CAPTURE (#51): this turn belongs to the view it
      // was launched from.
      turnLaunchViewRef.current = session?.id ?? null;
      turnTargetIdRef.current = session?.id ?? null;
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
      clearDraftLocal(sessionIdRef.current ?? "__new__");
      setPendingFiles([]);
      // (The pins STAY on the sheet while the turn runs — a failed send
      // used to swallow them; they clear the moment the turn lands.)
      setSending(true);
      // A REGENERATE posts no new words (it re-runs the last ask) — the
      // optimistic bubble used to DUPLICATE the teacher's message on screen,
      // and the backend then re-appended it to the transcript for good.
      setOptimistic(isRegenerate ? null : text || null);
      setOptimisticImage(images[0] ?? null);
      setOptimisticFiles(turnFiles ? turnFiles.map((f) => f.name) : null);
      setSkillRows([]);
      setSkillPhase("thinking");
      // THE VISIBLE RETRY + THE LIVE ANSWER reset: a fresh turn gets fresh
      // cards, an empty draft, and the quiet chips from the last reply go
      // with it (they lived on that reply).
      turnRetriesRef.current = [];
      setTurnRetries([]);
      setRetryFailed(null);
      setLandedRetries([]);
      setLiveDraft("");
      // THE LIVE THINKING reset (#58): a fresh turn opens a fresh thinking
      // strip; the last turn's captured thinking goes with its reply.
      liveThinkingRef.current = "";
      setLiveThinking("");
      setThinkingOpen(false); // the calm line speaks; Details stays a deliberate tap
      setHeartbeatMsg(null);
      setLandedThinking(null);
      setLiveClarify(null); // a fresh turn replaces the live clarify card
      setClarifyAnswers({}); // and its answers go with it
      // #51: the previous turn's guided-flow cards (category grid, template
      // shelf) must never float under the new turn — a failed turn used to
      // leave them armed, and the retry inherited another conversation's
      // flow.
      setLiveOnboarding(null);
      setLiveTemplates(null);
      const aborter = new AbortController();
      sendAbortRef.current = aborter;
      userCancelRef.current = false;
      // THE TEMPLATE PICK (the strict UX flow): the tapped design rides the
      // turn; opts.template wins (the pick tap sets state + sends in one
      // tick — the closure here would still hold the OLD id).
      const turnTemplate =
        (opts && opts.template !== undefined ? opts.template : pickedTemplateId) || undefined;
      // THE SAVED TEMPLATE'S OWN HTML (P1): a "user:saved-<id>" pick rides
      // the saved copy's base_html — the same law as the #46 upload's html.
      const turnTemplateHtml =
        pendingUserTplRef.current?.html ||
        (turnTemplate && turnTemplate.startsWith("user:saved-")
          ? savedTemplateHtml || undefined
          : undefined);
      // THE FORMAT COPIER GUARD (P1): a turn that rode a saved-template pick
      // never re-detects the photo — the format came from the copy itself.
      const turnUsedSavedPick = !!turnTemplate && turnTemplate.startsWith("user:saved-");
      const body = composeTurnBody(
        text ? text + markNote : text,
        images.length ? images : undefined,
        filePayloads.length ? filePayloads : undefined,
        chatModel,
        paperModel,
        isRegenerate,
        memoryIndex,
        turnTemplate,
        turnTemplateHtml,
        thinkingLevel
      );
      // consumed: the html rides THIS turn only
      pendingUserTplRef.current = null;
      try {
        let next: ComposeSessionState | null = null;
        if (session) {
          try {
            // LIVE first (user mandate: skills, progress, status on screen)
            // — now with the LIVE ANSWER (tokens) and the VISIBLE RETRY
            // (the transport half) wrapped around it.
            next = await withVisibleRetries(
              () => streamComposeTurn(session.id, body, applySkillEvent, aborter.signal, onToken),
              aborter.signal
            );
          } catch (e) {
            if (isSessionGoneError(e)) {
              // The serving instance rotated mid-chat (per-instance storage).
              // The client holds the whole transcript (the library kept it) —
              // rebuild the session on the new instance and run the pending
              // turn in the SAME request.
              next = await createComposeSession(
                text ? text + markNote : text || undefined,
                session.mode || "chat",
                images[0],
                restorePayloadOf(session),
                filePayloads.length ? filePayloads : undefined,
                images.length > 1 ? images.slice(1) : undefined,
                chatModel,
                paperModel,
                memoryIndex,
                pickedTemplateId || undefined,
                turnTemplateHtml,
                thinkingLevel
              );
              rememberSession(sessionSummaryOf(next));
              setUrlSession(next.id);
              turnTargetIdRef.current = next.id; // the same chat, new instance id (#51)
              // THE SAME-CHAT PROMISE (user mandate: never a new chat per
              // document): the restore is the SAME chat on a new instance —
              // the rotated id's rows go away so the shelf shows one chat,
              // not two.
              try {
                deleteLocalChat(session.id);
                forgetSession(session.id);
              } catch {
                /* best-effort cleanup */
              }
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
                filePayloads.length ? filePayloads : undefined,
                chatModel,
                paperModel,
                aborter.signal,
                isRegenerate,
                memoryIndex,
                pickedTemplateId || undefined,
                turnTemplateHtml,
                thinkingLevel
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
            paperModel,
            undefined,
            undefined,
            undefined,
            thinkingLevel
          );
          rememberSession(sessionSummaryOf(fresh));
          saveLocalChat(fresh); // the library row exists from the first tap
          setUrlSession(fresh.id);
          turnTargetIdRef.current = fresh.id; // the turn now writes to the minted chat (#51)
          try {
            next = await withVisibleRetries(
              () => streamComposeTurn(fresh.id, body, applySkillEvent, aborter.signal, onToken),
              aborter.signal
            );
          } catch (e) {
            if (isSessionGoneError(e)) {
              // The fresh instance rotated before the turn landed —
              // rebuild + run in ONE request (the restore path).
              next = await createComposeSession(
                text ? text + markNote : text || undefined,
                "chat",
                images[0],
                restorePayloadOf(fresh),
                filePayloads.length ? filePayloads : undefined,
                images.length > 1 ? images.slice(1) : undefined,
                chatModel,
                paperModel,
                memoryIndex,
                pickedTemplateId || undefined,
                turnTemplateHtml,
                thinkingLevel
              );
              rememberSession(sessionSummaryOf(next));
              setUrlSession(next.id);
              turnTargetIdRef.current = next.id; // the same chat, new instance id (#51)
              try {
                deleteLocalChat(fresh.id);
                forgetSession(fresh.id);
              } catch {
                /* best-effort cleanup */
              }
            } else if (e instanceof StreamTurnError) {
              throw e;
            } else {
              next = await sendComposeMessage(
                fresh.id,
                text,
                images.length ? images : undefined,
                filePayloads.length ? filePayloads : undefined,
                chatModel,
                paperModel,
                aborter.signal,
                isRegenerate,
                memoryIndex,
                pickedTemplateId || undefined,
                turnTemplateHtml,
                thinkingLevel
              );
            }
          }
          void refreshSessions();
        }
        let landedKey: string | null = null;
        // THE THINKING CAPTURE (#58): the turn landed — its live thinking
        // strip folds into the reply as a collapsed chip (this turn only).
        if (liveThinkingRef.current.trim()) {
          setLandedThinking(liveThinkingRef.current.trim());
          setLiveThinking("");
          setThinkingOpen(false); // re-arm CLOSED — Details is opt-in, never ambient
        }
        setHeartbeatMsg(null);
        if (next) {
          // THE OWNERSHIP GATE (#51): the turn lands on the screen only when
          // the teacher is still on the chat it was launched from. A turn
          // whose chat was switched away still saves into the device library
          // (the work is real) — but nothing it produced may hijack the chat
          // now on screen, and a deleted chat is never resurrected.
          const owned = turnOwnsView();
          const resurrected =
            deletedChatIdsRef.current.has(next.id) ||
            (turnLaunchViewRef.current !== null &&
              deletedChatIdsRef.current.has(turnLaunchViewRef.current));
          if (owned) {
            setSession(next);
          }
          // THE TEMPLATE CAPTURE (#46): the upload-tile turn landed its
          // digitized document — register it as the teacher's reusable
          // template (the vault keeps it; every shelf shows it first).
          if (templateCaptureRef.current && isHtmlArtifact(next.document)) {
            const capName = templateCaptureRef.current;
            templateCaptureRef.current = null;
            const tpl: UserTemplate = {
              id: newUserTemplateId(),
              title: templateTitleFromDoc(next.document.title || capName),
              html: next.document.html,
              ts: Date.now(),
            };
            void putUserTemplate(tpl).then((ok) => {
              if (ok) {
                refreshUserTemplates();
                setToast(`✅ "${tpl.title}" saved as YOUR template — it now leads every design shelf`);
                window.setTimeout(() => setToast(null), 5200);
                try {
                  window.dispatchEvent(new CustomEvent("sd-user-template", { detail: { id: tpl.id } }));
                } catch { /* best-effort */ }
              }
            });
          }
          // THE FORMAT COPIER (P1): a photo turn that rode NO saved-template
          // pick offers to keep that page's format — the detect runs OUTSIDE
          // the turn (never awaited, the landing is never blocked), at most
          // once per landing, and never while an offer is still on screen.
          if (images.length > 0 && !turnUsedSavedPick && !formatOfferRef.current) {
            formatOfferRef.current = true;
            const firstImage = images[0];
            void detectFormat({ image_data_url: firstImage })
              .then((suggestion) => {
                // a dismiss during the detect never resurrects the offer
                if (!formatOfferRef.current) return;
                setFormatOffer({ suggestion, sourceImage: firstImage });
              })
              .catch((e) => {
                // THE HONEST HINT (no auto-retry): a 422 carries the friendly
                // Roman Urdu detail — surface it in the toast, never crash.
                formatOfferRef.current = false;
                setToast(
                  e instanceof Error && e.message
                    ? e.message
                    : "Format detect nahi ho saka."
                );
                window.setTimeout(() => setToast(null), 5200);
              });
          }
          // THE RIDE RECORD: any announced retries stay on the reply as quiet
          // chips — the bumps happened, the words/document came anyway.
          if (owned) setLandedRetries(turnRetriesRef.current);
          // THE MARKER'S QUIET EXIT: the pins that rode THIS turn leave the
          // sheet the moment it lands (pins added mid-turn stay for the
          // next message). A failed send cleared nothing — the anchors
          // survive the hiccup and ride the retry.
          if (pendingMarkKeysRef.current.length) {
            const ridden = new Set(pendingMarkKeysRef.current);
            pendingMarkKeysRef.current = [];
            setMarks((prev) => prev.filter((mk) => !ridden.has(mk.key)));
          }
          if (owned) setMarkMode(false);
          // THE LIBRARY SAVE (user mandate: local storage for memories and
          // past chats) — every landed turn is on the device from now on —
          // EXCEPT a chat the teacher deleted while this turn ran (#51: the
          // deleted chat must not grow a new copy behind the trash can).
          if (!resurrected) saveLocalChat(next);
          if (isHtmlArtifact(next.document)) {
            if (owned) {
              // THE ARRIVAL MARK — the one glow signal, set as STATE the
              // same tick the transcript lands (one batched render: the
              // card and its glow appear together). Scoped to the chat
              // the turn LANDED in — the view may not hold that id yet
              // (the first document of a brand-new chat). The vision QA
              // loop arms off the mark's ref mirror below.
              landedKey = hl.markArrival(
                docEventKey(String(next.document.doc_id), next.document.current),
                next.id
              );
              setPickedTemplateId(null);
              setSavedTemplateHtml(null);
              setLiveTemplates(null);
              setLiveOnboarding(null);
              setToast("Document ready");
              if (googleAccount.user) {
                void googleAccount.syncPaperToCloud({
                  paperId: String(next.document.doc_id),
                  title: next.document.title || next.title || "Untitled",
                  subject: next.intake?.subject_name || undefined,
                  board: teacherMemory?.board || undefined,
                  contentHtml: next.document.html || "",
                });
              }
            }
          }
          const landedIsDoc = isHtmlArtifact(next.document);
          // THE AWAY BELL + THE ARRIVAL CHOREOGRAPHY: hidden → the title
          // counter flash, the favicon badge, the chime (all permission-
          // free; native only if granted) and the return choreography is
          // armed. Visible → the chime for a doc, then the circle-flash
          // pop on the delivering message and the sheet slides up.
          const landedReplyText = (() => {
            for (let k = next.messages.length - 1; k >= 0; k--) {
              const mm = next.messages[k];
              if (mm.role === "assistant" && mm.text) return mm.text;
            }
            return "";
          })();
          if (owned) {
            const wasHidden = announceLanded({
              isDoc: landedIsDoc,
              preview: landedReplyText,
              onDocClick: () => setDocPaneOpen(true),
            });
            // NO index is captured — the flash row is derived from the
            // transcript at render time, so a staged turn or a late
            // bubble can never move it off the reply it belongs to.
            const arrival = { openDoc: landedIsDoc, sessionId: next.id };
            if (wasHidden) {
              pendingArrivalRef.current = arrival;
            } else {
              fireArrivalFx(arrival);
            }
            // The live onboarding handed over to the persisted message anchor.
            setLiveOnboarding(null);
          }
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
        return landedKey;
      } catch (e) {
        // #51: the failure UI belongs to the turn's own chat — a teacher
        // who switched away mid-turn never sees another chat's failure.
        if (userCancelRef.current) {
          if (turnOwnsView()) {
            // USER CANCEL (user mandate: "add a cancel and select different
            // model"): the words and attachments go back so the teacher can
            // pick another model and send again. No scary red banner.
            setInput(text);
            setPendingFiles(turnFiles ?? []);
            setError(
              "Aap ne rok diya — neeche se dobara bhejein, ya thori dair baad koshish karein."
            );
          }
        } else if (turnOwnsView()) {
          // THE VISIBLE RETRY's last word: the rose card with the verbatim
          // code + the thumb-reach Try Again, right where the ride died —
          // next to (not instead of) the honest banner below the composer.
          const engine = e instanceof StreamTurnError && e.engine;
          const code = e instanceof StreamTurnError ? (e.upstream ?? e.status) : undefined;
          setRetryFailed({
            key: `retry-fail-${Date.now()}`,
            code,
            attempt: RETRY_MAX_ATTEMPTS,
            max: RETRY_MAX_ATTEMPTS,
            label: engine ? (code ? "Gemini" : undefined) : "Network",
            failed: true,
            // THE HONEST WORDS (#58): the card carries the same simple-language
            // line as the banner — never machine junk, never a bare "NET".
            reason: friendlyError(e),
          });
          // #51 (the words never vanish): the failed words go back into the
          // composer — editable, visible, re-sendable — while the rose card
          // tells the story of why they stalled.
          setInput(text);
          setPendingFiles(turnFiles ?? []);
          setFailedSend({ text, files: turnFiles });
          setError(friendlyError(e));
          // THE FAILURE LIVES IN THE TRANSCRIPT (2026-12 UX law): the
          // banner fades in 5.5s and the rose card in 12s (the calm law,
          // kept) — but a turn the SERVER SAW left its honest story in the
          // session transcript (the teacher's words + the assistant's
          // plain-language error, already saved server-side). Adopt that
          // session so the failure stays readable after the cards fade —
          // never an empty hero holding a composer full of unexplained
          // words (the "sent and got nothing" dead-end, found live).
          const adoptId = turnTargetIdRef.current;
          if (adoptId) {
            try {
              const adopted = await fetchComposeSession(adoptId);
              if (adopted && (adopted.messages || []).length > 0 && turnOwnsView()) {
                saveLocalChat(adopted);
                rememberSession(sessionSummaryOf(adopted));
                setSession(adopted);
                setUrlSession(adopted.id, "replace");
              }
            } catch {
              /* a truly dead session — the cards' story stands alone */
            }
          }
        }
        return null;
      } finally {
        setSending(false);
        setOptimistic(null);
        setOptimisticImage(null);
        setOptimisticFiles(null);
        setOptimisticQueued(false);
        setSkillRows([]);
        setSkillPhase(null);
        setLiveDraft(""); // the live answer became the landed reply (or the failure cards)
        setHeartbeatMsg(null); // the heartbeat never outlives the turn
        // #51: a turn that ended without landing (failure, cancel) leaves NO
        // guided-flow card behind for the next turn to inherit.
        setLiveOnboarding(null);
        setLiveTemplates(null);
        // THE RIDE IS OVER (user mandate, 2026-11-16: "my leave is already
        // generated so why are you even showing me the error"): the amber
        // in-flight cards NEVER outlive the turn. A healed ride's story
        // lives on as the quiet chips on the reply; a dead ride's story is
        // the rose card's "3 attempts — still no luck". The stale amber
        // "503 — retrying" card hanging under a LANDED document was a bug,
        // not honesty — found live, killed here.
        turnRetriesRef.current = [];
        setTurnRetries([]);
        stopRetryTitlePulse(); // the tab title goes back to being a title
      }
    },
    [session, sending, chatModel, paperModel, thinkingLevel, pickedTemplateId, savedTemplateHtml, marks, applySkillEvent, withVisibleRetries, onToken, setUrlSession, refreshSessions]
  );

  // THE OUTBOX DRAIN (#89): connection returns (or a queued chat opens)
  // → the queue empties FIFO through the SAME send path — a real streamed
  // turn, never a fake reply. A queued message whose chat is NOT open
  // stays queued (the pill counts it) until its chat opens.
  useEffect(() => {
    const drain = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (sendingRef.current) return;
      const first = peekOutbox();
      if (!first) return;
      if (first.chatId && first.chatId !== (session?.id ?? null)) return;
      removeOutbox(first.id);
      setOptimisticQueued(false);
      void send(first.text);
    };
    drain();
    window.addEventListener("online", drain);
    return () => window.removeEventListener("online", drain);
  }, [send, session?.id]);

  // THE DRAFT GUARD (#89): a plain reload (no chat switch) restores the
  // unsent composer text for the new-chat view; the per-chat keys restore
  // inside selectSession / resetToNewChat.
  useEffect(() => {
    const stored = loadDraftLocal("__new__");
    if (stored) setInput(stored);
  }, []);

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

  /** BUILD YOUR OWN DESIGN (user mandate): the shelf's last tile — no
   *  canned design. The pick clears so NO base template rides the turn and
   *  the architect plans the layout itself from what the teacher already
   *  said (the photo's format when one is attached — that is the law). */
  const buildOwnDesign = useCallback(() => {
    if (sending) return;
    setPickedTemplateId(null);
    setSavedTemplateHtml(null);
    void send(
      "Build your own design — plan the layout yourself from what I already told you. Don't use any template.",
      undefined,
      { template: "__build_own__" }
    );
  }, [sending, send]);

  /** THE FREE CLARITY SEND (#46): the clarify card's answers leave as ONE
   *  composed teacher message ("Label: answer" lines — the engine reads
   *  them like any other words). The card closes (the new teacher message
   *  makes the anchor stale by construction).
   *  #92 THE TAP IS NEVER DEAD: a tap during the settling window is
   *  ACCEPTED (queued) — the flush effect below sends it the instant the
   *  in-flight turn lands. The backend now stops the pipeline at the card
   *  (#92 clarify stop law), so the window is the turn's last moments. */
  const submitClarify = useCallback(
    (composed: string) => {
      const t = composed.trim();
      if (!t) return;
      if (sending) {
        pendingClarifyRef.current = t;
        setClarifySending(true);
        return;
      }
      setLiveClarify(null);
      setClarifyAnswers({}); // the answered card goes with its send
      void send(t);
    },
    [sending, send]
  );

  // THE CLARIFY FLUSH (#92): the queued answer leaves the moment the
  // stream settles — before any card swap can bury it, and regardless of
  // whether the turn landed clean or died (the teacher's answer outranks
  // a transport hiccup). Chat switches cancel the queue (never cross-post
  // into another chat — the #51 law).
  useEffect(() => {
    if (sending) return;
    const queued = pendingClarifyRef.current;
    if (!queued) return;
    pendingClarifyRef.current = null;
    setClarifySending(false);
    setLiveClarify(null);
    setClarifyAnswers({});
    void send(queued);
  }, [sending, send]);

  /** UPLOAD-AS-TEMPLATE (#46 user mandate: "like i upload a hand written
   *  paper copy it's format as a template"): the shelf's upload tile —
   *  the page rides a digitize turn, and the landing REGISTERS the
   *  artifact as the teacher's own reusable design (the capture flag
   *  tells the landing to save it). */
  const uploadOwnTemplate = useCallback(
    (file: File) => {
      if (sending) return;
      const reader = new FileReader();
      reader.onload = () => {
        const data_url = String(reader.result || "");
        if (!data_url.startsWith("data:image/")) {
          setError("Sirf photo chalegi — tasveer attach karein (JPG/PNG).");
          return;
        }
        templateCaptureRef.current = file.name.replace(/\.[a-z0-9]+$/i, "");
        void send(
          `Digitize this page EXACTLY — layout, letterhead, every line, signatures and stamps included. Then keep this format as my reusable template ("${templateCaptureRef.current}").`,
          [
            {
              kind: "image",
              name: file.name,
              data_url,
            },
          ],
          { template: null }
        );
      };
      reader.onerror = () => setError("Photo read nahi ho payi — dobara try karein.");
      reader.readAsDataURL(file);
    },
    [sending, send]
  );

  /** THE USER TEMPLATE PICK (#46): the teacher's own design leads the
   *  shelf — one tap sends a fresh document ask riding the design's own
   *  html (template_base_html); missing details now come back through
   *  Quill's clarify card, not a canned form. */
  const pickUserTemplate = useCallback(
    (t: UserTemplate) => {
      if (sending) return;
      pendingUserTplRef.current = t;
      void send(
        // "Selected template:" rides the instruction — the deterministic
        // answers net treats the pick as the teacher's ORDER (the flow's
        // last mile can never depend on the model's mood). #47: the design
        // is ALREADY ON SCREEN as v1 (seeded) — the framing is an EDIT:
        // fill the design, never rebuild it.
        `Selected template: ${t.title} (my uploaded design — already on screen as v1)\nTask: an EDIT of the current document — fill it with fresh content for what I need now. Keep every style, image, table and layout byte identical (the replica law); change only the text content.\nAsk: whatever I asked in this chat. Ask me if something important is missing.`,
        undefined,
        { template: `user:${t.id}` }
      );
    },
    [sending, send]
  );

  const removeUserTemplate = useCallback(
    (id: string) => {
      void deleteUserTemplate(id).then(() => refreshUserTemplates());
    },
    [refreshUserTemplates]
  );

  /** #51: a historical card's buttons act on the version the card SHOWS —
   *  the session switches to it first (the same persisted call the version
   *  chips make), settles, and the action runs on the now-current artifact.
   *  The current version needs no switch. The old wiring exported the
   *  NEWEST version while the teacher was looking at a v1 card. */
  const withCardVersion = useCallback(
    async (v: number | undefined, act: () => void) => {
      const cur = htmlArtifactRef.current;
      if (!session || v === undefined || !cur || v === cur.current) {
        act();
        return;
      }
      try {
        const next = await selectDocumentVersion(session.id, v);
        setSession((prev) => (prev && prev.id === session.id ? next : prev));
        saveLocalChat(next);
        // the capture host re-mounts the switched version before the shot
        await new Promise((r) => setTimeout(r, 300));
      } catch {
        /* act on what is on screen */
      }
      act();
    },
    [session]
  );

  /** THE INSTANT PDF EXPORT: tries real server-side vector PDF binary first,
   *  then falls back seamlessly to high-resolution client capture / print. */
  const instantDownload = useCallback(async (art?: DocumentArtifact) => {
    const target = art || htmlArtifactRef.current;
    if (!target) return;
    const title = target.title || session?.title || "document";
    setPdfBusy(true);
    try {
      await exportArtifact({
        kind: "pdf",
        title,
        sessionId: session?.id,
        htmlArtifact: target,
        capture: {
          capturePages: async (scale = HIGH_RES_SCALE) =>
            (await captureRef.current?.capturePages(scale)) ||
            (await previewRef.current?.capturePages(scale)) ||
            [],
        },
      });
      flashDeliveryPill("PDF mehfooz ho gayi! Downloads folder check karein.", 5000);
    } catch {
      try {
        previewRef.current?.print();
      } catch {
        setError("PDF tayyar nahi ho saki — thori dair baad dobara koshish karein.");
      }
    } finally {
      setPdfBusy(false);
    }
  }, [session?.id, session?.title]);

  /** THE PRIMARY SHARE: real vector PDF file rides the system share sheet into
   *  WhatsApp, Email, or any local app in one tap. */
  const instantShare = useCallback(async (art?: DocumentArtifact) => {
    const target = art || htmlArtifactRef.current;
    if (!target) return;
    const title = target.title || session?.title || "document";
    setShareBusy(true);
    try {
      const how = await exportArtifact({
        kind: "share",
        title,
        sessionId: session?.id,
        htmlArtifact: target,
        capture: {
          capturePages: async (scale = HIGH_RES_SCALE) =>
            (await captureRef.current?.capturePages(scale)) ||
            (await previewRef.current?.capturePages(scale)) ||
            [],
        },
      });
      if (how === "downloaded") {
        setToast("PDF mehfooz ho gayi — ab aap kahin bhi WhatsApp par bhej sakte hain.");
        flashDeliveryPill("PDF mehfooz ho gayi! Downloads folder check karein.", 5000);
      } else if (how !== "cancelled") {
        flashDeliveryPill("Bhej diya gaya ✓", 2500);
      }
    } catch {
      setError("Share nahi ho saka — thori dair baad dobara koshish karein.");
    } finally {
      setShareBusy(false);
    }
  }, [session?.id, session?.title]);

  /** SAVE AS PICTURE (TO GALLERY): captures crisp high-resolution 4x A4 images. */
  const instantSavePicture = useCallback(async (art?: DocumentArtifact) => {
    const target = art || htmlArtifactRef.current;
    if (!target) return;
    const title = target.title || session?.title || "document";
    setSavePicBusy(true);
    try {
      let shots = (await captureRef.current?.capturePages(HIGH_RES_SCALE)) || [];
      if (!shots.length) shots = (await previewRef.current?.capturePages(HIGH_RES_SCALE)) || [];
      const how = await saveImageToGallery(shots, title);
      if (how === "downloaded") {
        setToast("Tasveer save ho gayi — apni Gallery ya Downloads check karein.");
        flashDeliveryPill("Photo mehfooz ho gayi! Gallery ya Downloads check karein.", 5000);
      } else if (how !== "cancelled") {
        flashDeliveryPill("Gallery mein save karne ke liye Photos chunein.", 4200);
      }
    } catch {
      setError("Tasveer save nahi ho saki — thori dair baad dobara koshish karein.");
    } finally {
      setSavePicBusy(false);
    }
  }, [session?.title]);

  /** THE WORD EXPORT (.docx). */
  const instantDocx = useCallback(async (art?: DocumentArtifact) => {
    const target = art || htmlArtifactRef.current;
    if (!target) return;
    const title = target.title || session?.title || "document";
    setDocxBusy(true);
    try {
      const { downloadDocx } = await import("@/lib/docxBuild");
      await downloadDocx(target.html || "", title);
      flashDeliveryPill("Word file mehfooz ho gayi! Downloads folder check karein.", 5000);
    } catch {
      setError("Word file tayyar nahi ho saki — dobara koshish karein.");
    } finally {
      setDocxBusy(false);
    }
  }, [session?.title]);

  // ---- The SAVED DOCUMENTS viewer handlers (re-share an old doc) ----------

  const savedShare = useCallback(async () => {
    if (!savedViewer) return;
    const title = savedViewer.artifact.title || savedViewer.chatTitle || "document";
    setSavedBusy(true);
    try {
      const how = await exportArtifact({
        kind: "share",
        title,
        htmlArtifact: savedViewer.artifact,
        capture: {
          capturePages: async (scale = HIGH_RES_SCALE) =>
            (await savedCaptureRef.current?.capturePages(scale)) ||
            (await savedPreviewRef.current?.capturePages(scale)) ||
            [],
        },
      });
      if (how === "downloaded") {
        flashDeliveryPill("PDF mehfooz ho gayi! Downloads folder check karein.", 5000);
      } else if (how !== "cancelled") {
        flashDeliveryPill("Bhej diya gaya ✓", 2500);
      }
    } catch {
      setError("Share nahi ho saka — thori dair baad dobara koshish karein.");
    } finally {
      setSavedBusy(false);
    }
  }, [savedViewer]);

  const savedPicture = useCallback(async () => {
    if (!savedViewer) return;
    const title = savedViewer.artifact.title || savedViewer.chatTitle || "document";
    setSavedBusy(true);
    try {
      let shots = (await savedCaptureRef.current?.capturePages(HIGH_RES_SCALE)) || [];
      if (!shots.length) shots = (await savedPreviewRef.current?.capturePages(HIGH_RES_SCALE)) || [];
      const how = await saveImageToGallery(shots, title);
      if (how === "downloaded") {
        setToast("Picture saved — check your Downloads or Gallery.");
        flashDeliveryPill("Photo saved! Check your Downloads or Gallery.", 5000);
      } else if (how !== "cancelled") {
        flashDeliveryPill("Choose Photos to save to your gallery.", 4200);
      }
    } catch {
      setError("The picture didn't come through — try again in a moment.");
    } finally {
      setSavedBusy(false);
    }
  }, [savedViewer]);

  const savedDocx = useCallback(async () => {
    if (!savedViewer) return;
    const title = savedViewer.artifact.title || savedViewer.chatTitle || "document";
    setSavedBusy(true);
    try {
      const { downloadDocx } = await import("@/lib/docxBuild");
      await downloadDocx(savedViewer.artifact.html || "", title);
      flashDeliveryPill("Word file ban gayi! Downloads mein hai.", 5000);
    } catch {
      setError("Word file nahi bani — dobara koshish karein.");
    } finally {
      setSavedBusy(false);
    }
  }, [savedViewer]);

  const savedDownload = useCallback(async () => {
    if (!savedViewer) return;
    const title = savedViewer.artifact.title || savedViewer.chatTitle || "document";
    setSavedBusy(true);
    try {
      await exportArtifact({
        kind: "pdf",
        title,
        htmlArtifact: savedViewer.artifact,
        capture: {
          capturePages: async (scale = HIGH_RES_SCALE) =>
            (await savedCaptureRef.current?.capturePages(scale)) ||
            (await savedPreviewRef.current?.capturePages(scale)) ||
            [],
        },
      });
      flashDeliveryPill("PDF saved! Check your Downloads folder.", 5000);
    } catch {
      setError("The PDF didn't come through — try again in a moment.");
    } finally {
      setSavedBusy(false);
    }
  }, [savedViewer]);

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

  // THE STUCK-PILL WATCHDOG (#85, user mandate: "it's been 20 minutes still
  // showing sheet check ho rahi hai"): the "checking" state has a HARD
  // ceiling — 180s after it lights, whatever hung (the capture raster, the
  // VLM leg, a frozen tab) stops owning the pill and it stands down
  // honestly. No state can hold "checking" hostage anymore.
  useEffect(() => {
    if (vision.state !== "checking") return;
    const t = setTimeout(() => setVision({ state: "idle" }), 180_000);
    return () => clearTimeout(t);
  }, [vision.state, vision.issues]);

  useEffect(() => {
    const doc = session?.document;
    if (!isHtmlArtifact(doc) || sending) return;
    const mark = docEventKey(String(doc.doc_id), doc.current);
    // THE MARK'S REF MIRROR + chat scope: an old artifact re-opened from
    // the library — or another chat with the same restarted doc id — must
    // not silently burn a QA round.
    const qaMark = hl.markRef.current;
    if (!qaMark || !session || qaMark.sessionId !== session.id || qaMark.key !== mark) return;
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
        // Let the capture iframe finish laying out (late fonts, images),
        // and DEFER OUT OF THE ARRIVAL FRAME (found live 2026-11-17: the
        // capture ran while the arrival choreography painted — the page
        // froze ~1.5s on every landing). The QA round waits for the pop
        // to finish and skips itself while the tab is hidden.
        await new Promise((r) => setTimeout(r, 1600));
        if (cancelled) return;
        if (tabIsHidden()) {
          // THE HONEST EXIT (#85): a hidden tab skips its QA round — but the
          // pill must not keep pretending the check is running. Stand down;
          // the round re-runs when the mark/arrival re-arms the effect.
          setVision({ state: "idle" });
          return;
        }
        const shots =
          (await captureRef.current?.capturePages(1.0)) ||
          (await previewRef.current?.capturePages(1.0)) ||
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
          // effect; the mark keeps it from looping) — and GLOW it: the mark
          // is STATE now, so the fixed card lights the moment it paints.
          hl.markArrival(
            docEventKey(String(res.document.doc_id), res.document.current),
            session!.id
          );
          // THE TRANSCRIPT PATCH: the server persisted the vision_fixed
          // event, but this device's stream still held only the created
          // event — the card list, the newest law and the glow never saw
          // the fix until a full refetch. Append it (idempotent), and save
          // the patched session so the fix also survives a reload.
          setSession((prev) => {
            if (!prev || prev.id !== session!.id) return prev;
            return appendVisionFixedEvent(prev, res.document!);
          });
          saveLocalChat(appendVisionFixedEvent(session!, res.document!));
          setVision({ state: "fixed", issues: res.issues?.length || 0 });
          // The fixed card pops into the stream — point at it. THE LAST
          // match, never the first: two cards of one document share the
          // data-doc-card id, and the FIRST in DOM order is the OLD card.
          window.setTimeout(() => {
            const fixedCards = window.document.querySelectorAll(
              `[data-doc-card="${res.document?.doc_id}"]`
            );
            triggerGuidancePop(
              fixedCards.length ? fixedCards[fixedCards.length - 1] : null,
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

  // THE HOME RESET (#81): every state a chat owns dies here — shared by the
  // New button (which then pushes a clean "/" history entry) and the
  // popstate handler (which re-plays the URL the browser handed back).
  const resetToNewChat = useCallback(() => {
    // THE CLEAN-SLATE LAW (#90, user mandate: "+ new should remove this and
    // start from fresh… and asks again"): a New tap ON the scratch view (no
    // session id) is an explicit fresh start — the composer text and the
    // stored scratch draft die HERE. The old code self-stashed the draft
    // under "__new__" and instantly restored that very stash, so New was a
    // visual no-op; clearing the stored draft also keeps a post-New reload
    // from resurrecting the killed text (the #89 mount guard reads it).
    // New tapped from a REAL chat keeps the #51 law untouched — that chat's
    // draft stashes to itself and the scratch view restores its own older
    // bag (the detour protection). Either way the epoch bump remounts the
    // Essentials walk so it asks again from "Ek tap mein:".
    const leavingId = sessionIdRef.current;
    if (leavingId) {
      // #51: the draft typed in the chat being left stays THAT chat's —
      // stashed, restored on return; the new view gets its own bag.
      draftBagRef.current[leavingId] = {
        text: inputRef.current,
        files: pendingFilesRef.current,
      };
      // THE DRAFT GUARD (#89): the stash also lands in localStorage so a
      // reload, a crash or a phone call keeps the half-written ask.
      saveDraftLocal(leavingId, inputRef.current);
      const freshBag = draftBagRef.current["__new__"];
      const restoredNewText = freshBag?.text ?? loadDraftLocal("__new__");
      setInput(restoredNewText);
      if (restoredNewText && !freshBag) {
        draftBagRef.current["__new__"] = { text: restoredNewText, files: [] };
      }
      setPendingFiles(freshBag?.files ?? []);
    } else {
      // THE SCRATCH SLATE DIES: emptied bag + cleared localStorage draft —
      // the composer opens empty and stays empty across reloads.
      draftBagRef.current["__new__"] = { text: "", files: [] };
      clearDraftLocal("__new__");
      setInput("");
      setPendingFiles([]);
    }
    setFlowEpoch((e) => e + 1); // the walk restarts — it asks again
    setSession(null);
    setPaperOpen(false);
    setDocPaneOpen(false); // a new chat starts with the doc panel collapsed
    setError(null);
    setFailedSend(null);
    setPages(1);
    setSkillRows([]);
    setSkillPhase(null);
    // #51: chat-attached state never crosses into the new chat — a template
    // picked in chat A used to silently ride chat B's next turn, and the
    // pins marked on A's sheet rode with it.
    setPickedTemplateId(null);
    setSavedTemplateHtml(null); // a pick never crosses into the new chat
    setFormatOffer(null); // the copier's offer belongs to the old chat
    formatOfferRef.current = false;
    setReferenceOffer(null); // the reference card belongs to the old chat too
    referenceFetchedRef.current = "";
    setMarks([]);
    setMarkMode(false);
    setLiveTemplates(null);
    setLiveOnboarding(null);
    setLiveClarify(null);
    setClarifyAnswers({}); // the intake facts belong to the chat they were earned in
    // #92: a queued clarify answer NEVER cross-posts into another chat —
    // the switch cancels it (the #51 law, one stream, one chat).
    pendingClarifyRef.current = null;
    setClarifySending(false);
    setTurnIntake(null);
    setVoiceInterim(null);
    setVoiceThought("");
    setVoiceToolActive(false);
    setHeaderCitationsOpen("none");
    // THE STALE ARRIVAL LAW (the rewrite): a new chat is not a landing —
    // the arrival mark (chat-scoped), the flash and the pending return
    // choreography all die here (doc ids restart per chat; a carried mark
    // lit the FIRST card of the next conversation and could silently burn
    // a vision-QA round).
    hl.clearMark();
    setArrivalFx(null);
    pendingArrivalRef.current = null;
  }, []);

  const newPaper = useCallback(() => {
    resetToNewChat();
    setSidebarOpen(false);
    setUrlSession(null, "push");
  }, [resetToNewChat, setUrlSession]);

  const selectSession = useCallback(
    async (id: string, pushUrl = true) => {
      setSidebarOpen(false);
      if (session?.id === id) return;
      // #51: the draft stays with the chat it was typed in — stashed for the
      // chat being left, restored from the chat being opened. The old flow
      // carried chat A's half-typed message (and attachments) into chat B's
      // composer, one tap away from sending them to the wrong chat.
      draftBagRef.current[sessionIdRef.current ?? "__new__"] = {
        text: inputRef.current,
        files: pendingFilesRef.current,
      };
      saveDraftLocal(sessionIdRef.current ?? "__new__", inputRef.current);
      const bag = draftBagRef.current[id];
      // THE DRAFT GUARD (#89): the in-memory bag is the truth for this
      // session; localStorage covers the reload/crash case.
      const restoredText = bag?.text ?? loadDraftLocal(id);
      setInput(restoredText);
      if (restoredText && !bag) {
        draftBagRef.current[id] = { text: restoredText, files: [] };
      }
      setPendingFiles(bag?.files ?? []);
      // #51: template picks, sheet pins and the guided-flow cards belong to
      // their own chat — none of them may ride into the opened one.
      setPickedTemplateId(null);
      setSavedTemplateHtml(null); // a pick never crosses into the opened chat
      setFormatOffer(null); // the copier's offer belongs to the old chat
      formatOfferRef.current = false;
      setReferenceOffer(null); // the reference card is chat-scoped too (#71)
      referenceFetchedRef.current = "";
      setMarks([]);
      setMarkMode(false);
      setLiveTemplates(null);
      setLiveOnboarding(null);
      setLiveClarify(null);
      setClarifyAnswers({});
      // #92: a queued clarify answer never cross-posts into the opened
      // chat — the switch cancels it (the #51 law).
      pendingClarifyRef.current = null;
      setClarifySending(false);
      setTurnIntake(null); // the intake facts belong to the chat they were earned in
      setVoiceInterim(null);
      setVoiceThought("");
      setVoiceToolActive(false);
      setHeaderCitationsOpen("none");
      setError(null);
      setFailedSend(null);
      setPaperOpen(false);
      // THE STALE ARRIVAL LAW (the rewrite): an opened chat is not a fresh
      // landing — the mark (chat-scoped), the flash and the pending return
      // choreography die here; nothing replays an arrival on a restored
      // artifact, and no QA round burns.
      hl.clearMark();
      setArrivalFx(null);
      pendingArrivalRef.current = null;
      // THE LOCAL-FIRST PAINT (bug bounty fix — "chats loading late on
      // mobiles"): the device library paints INSTANTLY and the network
      // only REFRESHES in the background. The old await-first flow made
      // the teacher stare at a frozen chat for seconds (cold serverless
      // instance + the full record payload) before a single word showed.
      const local = loadLocalChat(id);
      if (local) {
        const localState: ComposeSessionState = {
          id: local.id,
          title: local.title,
          language: local.language || "sindhi",
          mode: (local.mode as ComposeSessionState["mode"]) || "chat",
          paper: local.paper,
          document: local.document,
          intake: local.intake ?? undefined,
          messages: local.messages,
          created_at: local.created_at ?? undefined,
          updated_at: local.updated_at ?? undefined,
        };
        setSession(localState);
        rememberSession(sessionSummaryOf(localState));
        setUrlSession(id, pushUrl ? "push" : "replace");
        fetchComposeSession(id)
          .then((s) => {
            setSession((cur) => (cur?.id === s.id ? s : cur));
            saveLocalChat(s); // refresh the device library copy
          })
          .catch(() => {
            /* the local copy stands — the rotation law below owns 404s */
          });
        return;
      }
      setSessionLoading(true);
      try {
        const s = await fetchComposeSession(id);
        setSession(s);
        saveLocalChat(s); // refresh the device library copy
        rememberSession(sessionSummaryOf(s));
        setUrlSession(id, pushUrl ? "push" : "replace");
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
          setUrlSession(id, pushUrl ? "push" : "replace");
          return;
        }
        forgetSession(id);
        void refreshSessions();
        setError("Woh chat gayab hai — naya chat shuru karein.");
      } finally {
        setSessionLoading(false);
      }
    },
    [session?.id, setUrlSession, refreshSessions]
  );

  // THE POPSTATE REPLAY (#81): the browser's Back/Forward now drives the
  // screen. Back out of a chat → home renders (the URL-only bug the user
  // hit); Back on home → the previous chat reopens from the library. The
  // replay NEVER pushes history of its own.
  useEffect(() => {
    const onPop = () => {
      const sid = new URLSearchParams(window.location.search).get("s");
      if (!sid) {
        if (sessionIdRef.current) resetToNewChat();
        return;
      }
      if (sessionIdRef.current === sid) return;
      void selectSession(sid, false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [resetToNewChat, selectSession]);

  // (#71) The sidebar's inline rename is GONE by mandate ("3 flat sections
  // only... avoiding hover-only delete/rename buttons") — titles are the
  // server's auto-names and the per-chat header. renameLocalChat /
  // renameComposeSession stay: the local-title derivation above still uses
  // them (unique naming lives on the device).

  const deleteSession = useCallback(
    async (id: string) => {
      // THE RESURRECTION GUARD (#51): a chat deleted while its turn is in
      // flight ENDS that turn and is marked so the landing can never save it
      // back into the library. The old flow let the stream land and
      // saveLocalChat() — the deleted chat came back on the shelf.
      deletedChatIdsRef.current.add(id);
      if (
        sendingRef.current &&
        (id === turnTargetIdRef.current || id === turnLaunchViewRef.current)
      ) {
        userCancelRef.current = true;
        sendAbortRef.current?.abort();
      }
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

  // ---- #71: THE ONE-TAP COPY + THE LEAN SURFACES ---------------------------

  /** DUPLICATE (the sidebar's [Copy] button, user mandate: "use clear
   *  buttons like Open or Duplicate... 'Make another test like last
   *  time'"): the old chat's paper, document, intake, transcript and title
   *  ride the CREATE call's restore payload into a BRAND-NEW chat — zero
   *  engine surgery, the same rotation-proof path the 404-rebuild uses.
   *  The copy opens immediately. */
  const duplicateSession = useCallback(
    async (id: string) => {
      setDuplicatingId(id);
      setSidebarOpen(false);
      try {
        let src: ComposeSessionState | null = null;
        try {
          src = await fetchComposeSession(id);
        } catch {
          const rec = loadLocalChat(id);
          if (rec) {
            src = {
              id: rec.id,
              title: rec.title,
              language: rec.language || "sindhi",
              mode: (rec.mode as ComposeMode) || "chat",
              paper: rec.paper,
              document: rec.document,
              intake: rec.intake ?? undefined,
              messages: rec.messages,
            };
          }
        }
        if (!src) {
          setError("Woh chat abhi khola nahi ja saka — dobara koshish karein.");
          return;
        }
        const base = restorePayloadOf(src as ComposeSessionState);
        const created = await createComposeSession(
          "", // no first message — the copy opens as-is, no turn is spent
          "chat",
          undefined,
          {
            ...base,
            title: `${(base.title || src.title || "Paper").slice(0, 200)} — Copy`,
          }
        );
        saveLocalChat(created);
        rememberSession(sessionSummaryOf(created));
        // The new chat REPLACES the view (a duplicate is not an open).
        setSession(null);
        setPaperOpen(false);
        setDocPaneOpen(false);
        setInput("");
        setPendingFiles([]);
        setError(null);
        setFailedSend(null);
        setSession(created);
        setUrlSession(created.id, "push");
        void refreshSessions();
        setToast("Copy ban gayi — nayi chat mein purana paper maujood hai.");
      } catch {
        setError("Copy nahi ban saki — dobara koshish karein.");
      } finally {
        setDuplicatingId(null);
      }
    },
    [setUrlSession, refreshSessions, setSession]
  );

  // THE TEACHER CONTEXT STRIP (#71): read on mount, re-read whenever a turn
  // lands (the profile learns AFTER every successful turn).
  useEffect(() => {
    let dead = false;
    getTeacherMemory().then((out) => {
      if (!dead && out?.profile) setTeacherMemory(out.profile);
    });
    return () => {
      dead = true;
    };
  }, [session?.updated_at]);

  // THE FIRST MEETING (#72): persist completion in localStorage too so returning
  // users are not trapped by onboarding after an ephemeral server restart.
  useEffect(() => {
    let dead = false;
    let seenLocally = false;
    try {
      seenLocally =
        window.localStorage.getItem("qb_onboarding_done") === "1" ||
        listLocalChats().length > 0;
    } catch {
      seenLocally = false;
    }
    getOnboardingStatus().then((out) => {
      if (dead) return;
      setOnboardingChecked(true);
      if (!seenLocally && out && !out.done && out.question) {
        setOnboardingQ(out.question);
      }
    });
    return () => {
      dead = true;
    };
  }, []);

  // THE WIZARD'S EXITS (#72): completion refreshes the memory strip from
  // the answer's own profile (zero extra fetches, honest and instant);
  // skip just clears the stage. The redo door re-opens the wizard floating.
  const handleOnboardingDone = useCallback(
    (profile: TeacherMemoryProfile | null) => {
      try {
        window.localStorage.setItem("qb_onboarding_done", "1");
      } catch {
        /* ignore */
      }
      setOnboardingQ(null);
      setOnboardingRedo(false);
      if (profile && typeof profile === "object") setTeacherMemory(profile);
      setToast("Settings aane wale papers ke liye save ho gayin ✓");
      window.setTimeout(() => setToast(null), 4000);
    },
    []
  );
  const handleOnboardingSkip = useCallback(() => {
    try {
      window.localStorage.setItem("qb_onboarding_done", "1");
    } catch {
      /* ignore */
    }
    setOnboardingQ(null);
    setOnboardingRedo(false);
    getTeacherMemory().then((out) => {
      if (out?.profile) setTeacherMemory(out.profile);
    });
  }, []);
  const handleRedoProfile = useCallback(() => {
    try {
      window.localStorage.removeItem("qb_onboarding_done");
    } catch {
      /* ignore */
    }
    setSettingsOpen(false);
    setOnboardingRedo(true);
    restartOnboarding().then((out) => {
      if (out && !out.done && out.question) {
        setOnboardingQ(out.question);
      } else {
        setOnboardingRedo(false); // nothing to re-ask — close honestly
      }
    });
  }, []);

  // THE REFERENCE CARD (#71, the lean web search): a landed paper fires ONE
  // on-demand lookup for its topic — open study PDFs + YouTube explainers,
  // metadata only, zero archive. Once per session+topic; documents skip
  // (the radar speaks exam, not letters). `paper` is the component's
  // existing derived session paper (declared with the derived state).
  useEffect(() => {
    const docArt = isHtmlArtifact(session?.document) ? session.document : null;
    if (!session || (!paper && !docArt)) return;
    const docLooksAcademic =
      Boolean(paper) ||
      Boolean(session.intake?.subject_name) ||
      /\b(exam|paper|test|quiz|worksheet|syllabus|notes|mcq|islamiat|sindhi|urdu|english|math|science|physics|chemistry|biology|history|geography|bsek|fbise)\b/i.test(
        `${docArt?.title || ""} ${docArt?.template || ""} ${session.intake?.topics || ""}`
      );
    if (!docLooksAcademic) return;
    const klass = (paper?.header?.class_or_grade || session.intake?.class_or_grade || "").trim();
    const subject = (paper?.header?.subject_name || session.intake?.subject_name || "").trim();
    const topic = (session.intake?.topics || subject || docArt?.title || "").trim();
    if (!topic || topic.length < 3) return;
    const key = `${session.id}::${topic}::${klass}`;
    if (referenceFetchedRef.current === key) return;
    referenceFetchedRef.current = key;
    setReferenceOffer({ topic, videos: [], pdfs: [], loading: true });
    let dead = false;
    fetchTopicRadar(topic, klass, subject)
      .then((out) => {
        if (dead) return;
        if (!out || out.status !== "ready" || (!out.videos?.length && !out.pdfs?.length)) {
          setReferenceOffer(null); // an empty radar shows nothing
          return;
        }
        setReferenceOffer({
          topic,
          videos: out.videos || [],
          pdfs: out.pdfs || [],
          loading: false,
          cached: out.cached,
        });
      })
      .catch(() => {
        if (!dead) setReferenceOffer(null);
      });
    return () => {
      dead = true;
    };
  }, [session, session?.id, paper, session?.document, session?.intake]);

  // ---- Attachments: photos & PDFs, NOTHING auto-sends ---------------------

  const readAsDataUrl = (f: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsDataURL(f);
    });

  /** THE ONE ATTACH VALIDATOR (#96): the paperclip, the camera and the NEW
   *  paste door all land here — accept every picked photo/PDF into the
   *  tray (user mandate: "add as many images or docs they wants… wait for
   *  user to send"). NOTHING is transmitted here — the tray empties only
   *  on Send. */
  const acceptPickedFiles = useCallback(
    async (picked: File[]): Promise<void> => {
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
      let docCount = pendingFiles.filter((f) => f.kind === "doc").length;
      const accepted: PendingAttachment[] = [];
      for (const f of picked.slice(0, room)) {
        const isPdf = f.type === "application/pdf";
        const isImage = f.type.startsWith("image/");
        // THE DOC DOOR (user mandate: "add urdu docs like txt and other doc
        // type input support and processing"): typed .txt/.docx documents
        // ride the SAME tray; the server extracts their FULL text (Urdu,
        // Sindhi, English — any encoding) as source material for the turn.
        const lowered = (f.name || "").toLowerCase();
        const isTxt = f.type === "text/plain" || lowered.endsWith(".txt") || lowered.endsWith(".text");
        const isDocx =
          lowered.endsWith(".docx") ||
          f.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (!isPdf && !isImage && !isTxt && !isDocx) {
          setError(`"${f.name}" — photos, PDFs and .txt/.docx documents only. (Sirf photos, PDF aur .txt/.docx files.)`);
          continue;
        }
        if (isTxt || isDocx) {
          if (docCount >= MAX_PDF_FILES) {
            setError(`Up to ${MAX_PDF_FILES} documents per message — send the rest in the next one.`);
            continue;
          }
          if (f.size > MAX_PDF_BYTES) {
            setError(`"${f.name}" is too large — the limit is 2.5MB per document.`);
            continue;
          }
          try {
            const dataUrl = await readAsDataUrl(f);
            if (!dataUrl.startsWith("data:")) {
              setError(`Couldn't read "${f.name}" — try again.`);
              continue;
            }
            accepted.push({ kind: "doc", name: f.name || (isDocx ? "document.docx" : "document.txt"), data_url: dataUrl });
            docCount += 1;
          } catch {
            setError(`Couldn't read "${f.name}" — try again.`);
          }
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

  const handleGalleryPick = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = "";
      await acceptPickedFiles(picked);
    },
    [acceptPickedFiles]
  );

  /** A camera capture lands in the same tray — it does NOT fire by itself
   *  (user mandate: wait for the teacher to press Send). */
  const handleCameraCapture = useCallback(
    (dataUrl: string) => {
      setCameraOpen(false);
      if (pendingFiles.length >= MAX_ATTACHMENTS) {
        setError(
          "Tray full hai — pehle yeh bhej dein, phir photo add karein."
        );
        return;
      }
      const next: PendingAttachment[] = [
        ...pendingFiles,
        { kind: "image", name: `photo-${pendingFiles.length + 1}.jpg`, data_url: dataUrl },
      ];
      if (next.reduce((n, a) => n + a.data_url.length, 0) > MAX_PAYLOAD_CHARS) {
        setError(
          "Yeh photo baqi photos ke sath bohat bari hai — pehle yeh bhej dein, phir photo bhejein."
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

  // THE LANDED INTAKE (#78): the last intake the transcript itself carries —
  // reopening an old chat restores its working facts (the strip never lies
  // by omission), a live turn's fresh facts ride on top.
  const landedIntake = useMemo<Record<string, unknown> | null>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const evs = (messages[i].meta?.tool_events || []) as Array<Record<string, unknown>>;
      for (let j = evs.length - 1; j >= 0; j--) {
        const ev = evs[j];
        if (ev?.type === "intake_saved" && ev.fields && typeof ev.fields === "object") {
          return ev.fields as Record<string, unknown>;
        }
      }
    }
    return null;
  }, [messages]);
  const currentIntake = useMemo<Record<string, unknown> | null>(() => {
    const merged = { ...(landedIntake || {}), ...(turnIntake || {}) };
    return Object.keys(merged).length ? merged : null;
  }, [landedIntake, turnIntake]);

  // THE AUTO-SPEAK (#73): when the teacher asked Settings for it ("Quill ki
  // awaaz"), every settled Quill reply is READ ALOUD the moment it lands —
  // the elder hears instead of squinting. Mid-turn bubbles, hidden tabs and
  // repeats never speak; documents never auto-read (the A4 sheet is visual,
  // the WORDS are what get spoken).
  const lastSpokenKeyRef = useRef<string>("");
  useEffect(() => {
    const last = messages[messages.length - 1];
    const key = last
      ? `${session?.id ?? "x"}::${messages.length}::${last.role}::${(last.text || "").slice(0, 24)}`
      : "";
    if (key === lastSpokenKeyRef.current) return;
    lastSpokenKeyRef.current = key;
    if (!last || last.role !== "assistant" || !last.text) return;
    if (sending) return;
    if (!getAutoSpeak()) return;
    if (window.document.hidden) return;
    speak(displayAssistantText(last.text));
  }, [messages, session?.id, sending]);

  // THE DOC HIGHLIGHT SYSTEM — THE COMPLETE REWRITE (2026-11-18): one hook
  // owns the newest-document law, the chat-scoped arrival mark (STATE — a
  // ref write never re-rendered, so the old glow only appeared when an
  // unrelated update happened to paint) and the fresh window. The glow
  // shows only where mark key, card key and newest key all agree, in the
  // landing chat, inside the window — nothing to clear, nowhere to race.
  const hl = useDocHighlight(messages, session?.id ?? null);

  // Track ONLY the newest message occurrence per doc_id across the entire transcript so
  // historical versions collapse into calm 1-line strips and duplicate same-version events never repeat cards.
  const newestKeyByDoc = useMemo(() => {
    const map = new Map<string, { msgIndex: number; key: string; version: number | undefined }>();
    for (let mi = 0; mi < messages.length; mi++) {
      const m = messages[mi];
      if (m.role !== "assistant") continue;
      for (const ev of m.meta?.tool_events || []) {
        if (
          (ev.type === "document_created" ||
            ev.type === "document_edited" ||
            ev.type === "vision_fixed") &&
          typeof ev.doc_id === "string"
        ) {
          const v = typeof ev.version === "number" ? ev.version : undefined;
          map.set(ev.doc_id, { msgIndex: mi, key: docEventKey(ev.doc_id, v), version: v });
        }
      }
    }
    return map;
  }, [messages]);
  const lastVoiceDocKeyRef = useRef<string>("");

  // THE FLASH ROW — derived at render time from the CURRENT transcript
  // (never a captured index): the row holding the newest document event
  // for a doc landing, else the last assistant row for a plain reply.
  const fxRow = arrivalFx ? arrivalRowIndex(messages, arrivalFx.openDoc) : -1;

  // (The newest-doc memo and the stale-mark clearing effect are GONE —
  // useDocHighlight owns both now: the newest key is scan-ordered (never
  // ts-ordered — a missing, stale or equal server timestamp used to
  // reorder the truth), and the glow expires by its own fresh window
  // instead of being cleared by four guards racing each other.)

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

  // THE FREE CLARITY anchor (#46): the last assistant message whose meta
  // carries clarify_shown — the card renders under that reply, and only
  // while it is still the tail of the conversation (answers welcome NOW;
  // any later message retires the card).
  const clarifyAnchor = useMemo<{ index: number; questions: ClarifyQuestion[] } | null>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const ev = (m.meta?.tool_events || []).find((e) => e.type === "clarify_shown");
      if (!ev) continue;
      const qs = ((ev.questions as Array<{ label?: string; placeholder?: string; options?: string[] }> | undefined) || [])
        .map((q) => {
          const opts = Array.isArray(q?.options)
            ? q.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 8)
            : undefined;
          return {
            label: String(q?.label || "").trim(),
            placeholder: String(q?.placeholder || "").trim(),
            ...(opts && opts.length ? { options: opts } : {}),
          };
        })
        .filter((q) => q.label)
        .slice(0, 3);
      if (!qs.length) continue;
      return { index: i, questions: qs };
    }
    return null;
  }, [messages]);
  const clarifyIsTail =
    !!clarifyAnchor && clarifyAnchor.index === messages.length - 1 && !sending;

  // THE GUIDED ONBOARDING anchor: the last assistant message whose meta
  // carries the structured onboarding card (carousel + at-most-7 fields).
  // THE TYPE QUESTION: an event with an EMPTY category and no questions is
  // the ask-first card — it anchors too (the grid IS the question).
  const onboardingAnchor = useMemo<{
    index: number;
    category: string;
    questions: ModalQuestion[];
    categoryLocked: boolean;
    prefilled: PrefilledValue[];
    questionSets: Record<string, OnboardingQuestionSet>;
  } | null>(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const ev = (m.meta?.tool_events || []).find(
        (e) =>
          e.type === "onboarding_shown" &&
          Array.isArray(e.questions) &&
          (e.questions.length > 0 || !e.category)
      );
      if (ev) {
        return {
          index: i,
          category: String(ev.category || ""),
          categoryLocked: ev.category_locked === true,
          questions: mapRawQuestions(ev.questions),
          prefilled: parsePrefilled(ev.prefilled),
          questionSets: mapQuestionSets(ev.question_sets),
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

  // ---- THE POP-UP QUESTION FLOW (the spec's Step 2) -------------------------

  /** The ACTIVE onboarding (live mid-stream beats the persisted anchor) —
   *  where the modal's questions come from. */
  const activeOnboarding: {
    category: string;
    questions: ModalQuestion[];
    categoryLocked: boolean;
    prefilled: PrefilledValue[];
    questionSets: Record<string, OnboardingQuestionSet>;
  } | null = liveOnboarding
    ? {
        category: liveOnboarding.category,
        questions: liveOnboarding.questions,
        categoryLocked: liveOnboarding.categoryLocked,
        prefilled: liveOnboarding.prefilled,
        questionSets: liveOnboarding.questionSets,
      }
    : onboardingAnchor
    ? {
        category: onboardingAnchor.category,
        questions: onboardingAnchor.questions,
        categoryLocked: onboardingAnchor.categoryLocked,
        prefilled: onboardingAnchor.prefilled,
        questionSets: onboardingAnchor.questionSets,
      }
    : null;

  /** A template was tapped in the guided flow: THE POP-UP OPENS and the AI
   *  asks ONE question at a time. Nothing is generated yet — strict rule.
   *  THE TYPE QUESTION (ask-first card): the tapped template's OWN category
   *  supplies the questions — from the card's intake-applied set when the
   *  event carried one, else the server catalog's set. The teacher's picked
   *  type is never asked with another category's fields. */
  const openQuestionModal = useCallback(
    (t: TemplateDef) => {
      if (sending) return;
      setPickedTemplateId(t.id);
      const ob = activeOnboarding;
      const set = ob?.questionSets?.[t.category];
      const sameCat = !!ob && ob.category === t.category;
      const serverSet = composeQuestionSet(t.category);
      const questions = set?.questions?.length
        ? set.questions
        : sameCat && ob?.questions.length
        ? ob.questions
        : serverSet?.length
        ? serverSet
        : sameCat
        ? ob?.questions || []
        : [];
      const prefilled = set
        ? set.prefilled
        : sameCat
        ? ob?.prefilled || []
        : [];
      setQuestionModal({ template: t, questions, prefilled });
    },
    [sending, activeOnboarding]
  );

  /** The modal's Generate: the pick + ALL answers leave as ONE turn. The
   *  modal flips to its honest generating state and stays put; when the
   *  document lands, the card MORPHS (glow → line → merge) into the new
   *  chat message. Notification permission rides this user gesture. */
  const submitQuestions = useCallback(
    (answersText: string) => {
      if (!questionModal || sending) return;
      void requestNotifyPermission(); // asked once, from this gesture
      void send(answersText, undefined, { template: questionModal.template.id }).then(
        (landed) => {
          if (!landed) {
            setQuestionModal(null); // nothing landed — the chat shows the error
            return;
          }
          // Let the document card paint, then run THE MORPH: glow → line →
          // merge into the new AI message holding the document.
          window.setTimeout(() => {
            const cards = window.document.querySelectorAll<HTMLElement>("[data-doc-card]");
            const target = cards.length ? cards[cards.length - 1] : null;
            void morphModalToChat(modalCardRef.current, target).then(() =>
              setQuestionModal(null)
            );
          }, 520);
        }
      );
    },
    [questionModal, sending, send]
  );

  /** The modal closed without generating — the picked design stays locked
   *  so reopening the flow keeps the teacher's place. */
  const closeQuestionModal = useCallback(() => setQuestionModal(null), []);

  /** The engine flagged its own last reply as failed → offer a retry that
   *  resends the teacher's last payload (words AND photo). */
  const engineError =
    !!lastMessage && lastMessage.role === "assistant" && lastMessage.meta?.engine_error === true;

  const [sidebarCountReady, setSidebarCountReady] = useState(false);
  useEffect(() => setSidebarCountReady(true), []);

  // THE DEV DEBUG WIRE: the apology turn's persisted RAW trace (class/code/
  // quota class/bounded body) — rendered ONLY when the dev flag is on.
  const devEngineDetail =
    sidebarCountReady && engineError && devErrorsVisible()
      ? (lastMessage?.meta?.engine_error_detail as Record<string, unknown> | undefined)
      : undefined;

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

  // The generic retry row is NEWS, not furniture: ten seconds, then it
  // leaves the stage on its own (the words ride back with the rose card's
  // exit, or the composer is one tap away).
  useEffect(() => {
    if (!retryPayload) {
      setRetryRowGone(false);
      return;
    }
    const t = window.setTimeout(() => setRetryRowGone(true), 10000);
    return () => window.clearTimeout(t);
  }, [retryPayload]);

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
  const empty =
    messages.length === 0 &&
    !sending &&
    !optimistic &&
    !voiceInterim &&
    !voiceToolActive &&
    !voiceThought.trim();
  // THE TURN-OWNERSHIP RENDER GATE (#51): while a turn runs for another chat
  // (the teacher switched mid-turn), the optimistic bubble, the skill rail,
  // the live draft and the retry dock belong to THAT other chat — none of
  // them may paint over the chat on screen.
  const turnOwned = turnOwnsView();

  useEffect(() => {
    // THE HERO STAYS PUT (found live at narrow/zoomed widths): auto-scroll
    // exists for the TRANSCRIPT; on the empty hero it yanked the intro line
    // above the fold on load. Empty chat = top, always.
    if (empty) return;
    scrollBottom();
  }, [empty, session, optimistic, optimisticImage, sending, voiceInterim, voiceToolActive, voiceThought, scrollBottom]);

  const [fileDlBusy, setFileDlBusy] = useState(false);
  const handleDownloadFile = useCallback((fileId: string, filename?: string) => {
    setFileDlBusy(true);
    downloadComposeFile(fileId, filename)
      .then(() => flashDeliveryPill("File saved to Downloads.", 4500))
      .catch(() =>
        setError("The file didn't come through — generate it again in chat.")
      )
      .finally(() => setFileDlBusy(false));
  }, []);

  const idleFiredRef = useRef<Set<string>>(new Set());

  const surfaceCoveredRef = useRef(false);
  useEffect(() => {
    surfaceCoveredRef.current = Boolean(
      docPaneOpen || savedOpen || savedViewer || recallView || questionModal
    );
  }, [docPaneOpen, savedOpen, savedViewer, recallView, questionModal]);

  useIdleWindow(() => {
    if (sending || surfaceCoveredRef.current) return;
    if (htmlArtifact && !idleFiredRef.current.has("doc")) {
      const cards = window.document.querySelectorAll<HTMLElement>("[data-doc-card]");
      const card = cards.length ? cards[cards.length - 1] : null;
      if (card) {
        idleFiredRef.current.add("doc");
        triggerGuidancePop(card, "Document ready — open, share, or export.", "emerald", {
          badgeId: "sd-badge-idle-doc",
          badgeMs: 6000,
        });
        return;
      }
    }
    if (!htmlArtifact && messages.length === 0 && !input.trim() && !idleFiredRef.current.has("empty")) {
      const prompt = window.document.querySelector<HTMLElement>(".sd-prompt");
      if (prompt) {
        idleFiredRef.current.add("empty");
        triggerGuidancePop(prompt, "Type a request or tap the voice pen to start.", "blue", {
          badgeId: "sd-badge-idle-empty",
          badgeMs: 6000,
        });
      }
    }
  }, isWide ? 22000 : 30000, true);

  // The sidebar body variants: the desktop rail has no close; the MOBILE
  // DRAWER carries the big obvious X (the menu must never trap anyone).
  // The device library's saved-document count (the sidebar badge) —
  // refreshed when the session moves or the panel opens (gated on
  // sidebarCountReady above so SSR matches initial hydration).
  // THE LIBRARY TICK (2026-11-17, #46 — the count used to re-parse EVERY
  // full chat record on every streaming message: on a phone that is a
  // multi-megabyte localStorage walk per turn). It now recomputes only when
  // the library actually changes (sd-library-change) or the panel moves.
  const [libraryTick, setLibraryTick] = useState(0);
  useEffect(() => {
    // #51: a cloud restore (Google login) saves chats into the device
    // library — the shelf must show them the moment they land, not after
    // the next unrelated mutation. One burst of restores = one debounced
    // refresh.
    let refreshTimer: number | null = null;
    const bump = () => {
      setLibraryTick((n) => n + 1);
      if (refreshTimer) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refreshSessions(), 350);
    };
    window.addEventListener("sd-library-change", bump);
    return () => {
      window.removeEventListener("sd-library-change", bump);
      if (refreshTimer) window.clearTimeout(refreshTimer);
    };
  }, [refreshSessions]);
  const savedDocsCount = useMemo(() => {
    if (!sidebarCountReady) return 0;
    void libraryTick; // the dependency that makes this honest
    try {
      return collectSavedDocs().length;
    } catch {
      return 0;
    }
  }, [savedOpen, libraryTick, sidebarCountReady]);
  // THE QUOTA TAP (2026-11-17, #46): when the device library is truly full
  // (localStorage evicted everything and STILL failed — the vault copy is
  // safe), say it once instead of failing silently.
  const quotaToastShownRef = useRef(false);
  useEffect(() => {
    const onQuota = () => {
      if (quotaToastShownRef.current) return;
      quotaToastShownRef.current = true;
      setToast(
        "Device storage full — the newest doc lives in the secure vault. Purani chats delete karke jagah banaein."
      );
      window.setTimeout(() => setToast(null), 6500);
    };
    window.addEventListener("sd-library-quota", onQuota);
    return () => window.removeEventListener("sd-library-quota", onQuota);
  }, []);

  // THE DESKTOP KEYBOARD LAYER (progressive enhancement — the jargon-sweep
  // chunk mandate): Esc closes the top-most app surface, Ctrl/Cmd+P prints
  // the OPEN A4 document (the exact preview iframe, never the app chrome).
  // Mobile stays 100% single-tap; Enter already works natively in the
  // Composer, the question modal and the essentials flow — nothing global
  // is added on top of typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // TOP-MOST FIRST — deterministic winner even if two ever stack.
        if (headerCitationsOpen !== "none") return setHeaderCitationsOpen("none");
        if (savedViewer) return setSavedViewer(null);
        if (docPaneOpen) return setDocPaneOpen(false);
        if (savedDoorOpen) return setSavedDoorOpen(false);
        if (questionModal) return closeQuestionModal();
        if (settingsOpen) return setSettingsOpen(false);
        if (sidebarOpen) return setSidebarOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        const preview = savedViewer ? savedPreviewRef.current : docPaneOpen ? previewRef.current : null;
        if (!preview) return; // no A4 open — the browser prints normally
        e.preventDefault();
        preview.print(); // the EXACT A4 preview, never the app chrome
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [headerCitationsOpen, savedViewer, docPaneOpen, savedDoorOpen, questionModal, settingsOpen, sidebarOpen]);

  useEffect(() => {
    if (headerCitationsOpen === "none") return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest("[data-citations-root]")) return;
      setHeaderCitationsOpen("none");
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [headerCitationsOpen]);

  // THE BRAINS MOVE OUT (the jargon-sweep chunk): the raw model pickers left
  // the sidebar — they live in Settings ▸ Advanced now. The chat brain and
  // the paper engine keep their state + persistence; the UI no longer faces
  // a teacher with "Flash-Lite / Gemma" dropdowns.

  const railSidebar = (
    <SessionSidebar
      sessions={sessions}
      activeId={session?.id ?? null}
      loading={sessionsLoading}
      onNew={newPaper}
      onSelect={(id) => void selectSession(id)}
      onDelete={(id) => void deleteSession(id)}
      onDuplicate={(id) => void duplicateSession(id)}
      duplicatingId={duplicatingId}
      onCollapse={() => setRailCollapsed(true)}
      onOpenSavedDocs={() => {
        setSavedOpen(true);
        setSidebarOpen(false);
      }}
      onOpenHelp={() => {
        setHelpOpen(true);
        setSidebarOpen(false);
      }}
      onOpenSettings={() => setSettingsOpen(true)}
      onOpenTemplates={() => {
        setSavedDoorOpen(true);
        setSidebarOpen(false);
      }}
      savedDocsCount={savedDocsCount}
      authUser={googleAccount.user}
    />
  );
  const drawerSidebar = (
    <SessionSidebar
      sessions={sessions}
      activeId={session?.id ?? null}
      loading={sessionsLoading}
      onNew={newPaper}
      onSelect={(id) => void selectSession(id)}
      onDelete={(id) => void deleteSession(id)}
      onDuplicate={(id) => void duplicateSession(id)}
      duplicatingId={duplicatingId}
      onClose={() => setSidebarOpen(false)}
      onOpenSavedDocs={() => {
        setSavedOpen(true);
        setSidebarOpen(false);
      }}
      onOpenHelp={() => {
        setHelpOpen(true);
        setSidebarOpen(false);
      }}
      onOpenSettings={() => {
        setSidebarOpen(false);
        setSettingsOpen(true);
      }}
      onOpenTemplates={() => {
        setSavedDoorOpen(true);
        setSidebarOpen(false);
      }}
      savedDocsCount={savedDocsCount}
      authUser={googleAccount.user}
    />
  );

  const executeAppTool = useCallback(
    async (call: {
      id: string;
      name: string;
      args: Record<string, unknown>;
    }): Promise<{ ok: boolean; summary: string }> => {
      const args = call.args || {};
      if (call.name === "open_view") {
        const view = String(args.view || "");
        if (view === "documents") {
          setDocPaneOpen(true);
          setVoiceStatus("Documents opened");
          return { ok: true, summary: "Documents opened" };
        }
        if (view === "preview") {
          setPaperOpen(true);
          setVoiceStatus("Preview opened");
          return { ok: true, summary: "Preview opened" };
        }
        if (view === "templates") {
          setSavedDoorOpen(true);
          setVoiceStatus("Templates opened");
          return { ok: true, summary: "Templates opened" };
        }
        if (view === "settings") {
          setSettingsOpen(true);
          setVoiceStatus("Settings opened");
          return { ok: true, summary: "Settings opened" };
        }
        return { ok: false, summary: `Unknown view '${view}'` };
      }
      if (call.name === "set_composer_draft") {
        const text = String(args.text ?? "");
        if (!text.trim()) return { ok: false, summary: "Draft text was empty" };
        setInput(text);
        setVoiceStatus("Updated draft");
        return { ok: true, summary: "Draft updated" };
      }
      if (call.name === "send_chat_message") {
        const text = String(args.text ?? "");
        if (!text.trim()) return { ok: false, summary: "Message was empty" };
        setInput(text);
        setVoiceStatus("Updating chat…");
        void send(text);
        return { ok: true, summary: "Sent to chat" };
      }
      if (call.name === "show_note") {
        const text = String(args.text ?? "");
        if (!text.trim()) return { ok: false, summary: "Note was empty" };
        setToast(text.slice(0, 300));
        window.setTimeout(() => setToast(null), 4800);
        return { ok: true, summary: "Note displayed" };
      }
      if (call.name === "export_document") {
        const format = String(args.format || "pdf").toLowerCase();
        const art = htmlArtifactRef.current;
        if (!art) {
          return { ok: false, summary: "No document is generated yet to export." };
        }
        if (format === "pdf") {
          setVoiceStatus("Preparing PDF…");
          void instantDownload(art);
          return { ok: true, summary: "Started PDF download." };
        }
        if (format === "word" || format === "docx") {
          setVoiceStatus("Preparing Word file…");
          void instantDocx(art);
          return { ok: true, summary: "Started Word (.docx) download." };
        }
        if (format === "image" || format === "png") {
          setVoiceStatus("Saving A4 images…");
          void instantSavePicture(art);
          return { ok: true, summary: "Saving high-resolution A4 page image." };
        }
        if (format === "whatsapp" || format === "share") {
          setVoiceStatus("Preparing WhatsApp share…");
          void instantShare(art);
          return { ok: true, summary: "Opened share sheet for PDF." };
        }
        if (format === "print") {
          setDocPaneOpen(true);
          window.setTimeout(() => {
            try {
              previewRef.current?.print();
            } catch {
              void instantDownload(art);
            }
          }, 250);
          return { ok: true, summary: "Opened print dialog." };
        }
        if (format === "open_preview") {
          setDocPaneOpen(true);
          return { ok: true, summary: "Opened full document preview." };
        }
        return { ok: false, summary: `Unknown export format '${format}'` };
      }
      if (call.name === "select_template") {
        const action = String(args.action || "open_picker").toLowerCase();
        const query = String(args.query || "").trim().toLowerCase();
        if (action === "open_picker" || !query) {
          setSavedDoorOpen(true);
          setVoiceStatus("Templates opened");
          return { ok: true, summary: "Opened Saved Templates picker." };
        }
        const savedMatch = shelfUserTemplates.find(
          (t) => t.title.toLowerCase().includes(query) || t.id.toLowerCase() === query
        );
        if (savedMatch) {
          setPickedTemplateId(`user:saved-${savedMatch.id}`);
          setSavedTemplateHtml(savedMatch.html || null);
          setToast(`Template selected: ${savedMatch.title}`);
          window.setTimeout(() => setToast(null), 4500);
          return { ok: true, summary: `Applied saved template "${savedMatch.title}".` };
        }
        const builtinMatch = templates.find(
          (t) =>
            t.name.toLowerCase().includes(query) ||
            t.category.toLowerCase().includes(query) ||
            t.id.toLowerCase() === query
        );
        if (builtinMatch) {
          setPickedTemplateId(builtinMatch.id);
          setSavedTemplateHtml(null);
          setToast(`Template selected: ${builtinMatch.name}`);
          window.setTimeout(() => setToast(null), 4500);
          return { ok: true, summary: `Applied template "${builtinMatch.name}".` };
        }
        setSavedDoorOpen(true);
        return { ok: true, summary: `Opened templates gallery so you can pick matching "${query}".` };
      }
      return { ok: false, summary: `Unknown app tool '${call.name}'` };
    },
    [send, templates, shelfUserTemplates, instantDownload, instantDocx, instantSavePicture, instantShare]
  );

  /* THE VIEWER, NOT AN ADJUSTER (user mandate): the old pinned edit bar
     ("Tell AI what to change…" + the share trio) is GONE from the pane —
     the right side is a document viewer and sender only; changes are
     asked for in the chat, anchored with the Mark tool. */

  // THE DEV DEBUG CAPTURE (2026-12 mandate: "first show me real errors"):
  // arms the console/window/fetch capture the moment the flag is on
  // (?dev=1 once, or localStorage qb_dev_debug=1). Idempotent and inert
  // for teachers — production stays silent without the flag.
  const liveSessionContext = useMemo(() => {
    const parts: string[] = [];
    if (teacherMemory) {
      const profileBits = [
        teacherMemory.teacher_name ? `Teacher: ${teacherMemory.teacher_name}` : "",
        teacherMemory.school_name ? `School: ${teacherMemory.school_name}` : "",
        teacherMemory.board ? `Board: ${teacherMemory.board}` : "",
        teacherMemory.class_level ? `Class: ${teacherMemory.class_level}` : "",
        teacherMemory.medium ? `Medium: ${teacherMemory.medium}` : "",
        teacherMemory.subjects?.length
          ? `Subjects: ${teacherMemory.subjects.slice(0, 6).join(", ")}`
          : "",
      ].filter(Boolean);
      if (profileBits.length) parts.push(`Profile — ${profileBits.join(" | ")}`);
    }
    const intake = session?.intake;
    if (intake) {
      const intakeBits = [
        intake.class_or_grade ? `Class: ${intake.class_or_grade}` : "",
        intake.subject_name ? `Subject: ${intake.subject_name}` : "",
        intake.exam_type ? `Type: ${intake.exam_type}` : "",
        intake.total_marks ? `Marks: ${intake.total_marks}` : "",
        intake.duration ? `Time: ${intake.duration}` : "",
        intake.topics ? `Topics: ${intake.topics}` : "",
        intake.question_style ? `Style: ${intake.question_style}` : "",
      ].filter(Boolean);
      if (intakeBits.length) parts.push(`Current Plan — ${intakeBits.join(" | ")}`);
    }
    if (htmlArtifact) {
      const plain = htmlArtifact.html
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      parts.push(
        `Active Paper on Screen — "${htmlArtifact.title || "Untitled"}" (v${htmlArtifact.current}, ${htmlArtifact.pages || 1} page(s)):\n${plain.slice(0, 750)}`
      );
    } else {
      parts.push("Active Paper on Screen — None yet.");
    }
    const recentMsgs = (session?.messages ?? [])
      .slice(-4)
      .map((m) => {
        const clean = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 160);
        return clean ? `${m.role === "teacher" ? "Teacher" : "Quill"}: ${clean}` : "";
      })
      .filter(Boolean);
    if (recentMsgs.length) {
      parts.push(`Recent Chat:\n${recentMsgs.join("\n")}`);
    }
    return parts.join("\n\n");
  }, [teacherMemory, session, htmlArtifact]);

  const voiceSessionHistory = useMemo(
    () =>
      (session?.messages ?? [])
        .slice(-16)
        .map((m) => ({
          role: m.role,
          text: m.role === "assistant" ? displayAssistantText(m.text) : m.text,
        }))
        .filter((m) => m.text.trim().length > 0),
    [session?.messages]
  );

  const voiceMemoryIndex = useMemo(
    () => buildMemoryIndex(session?.id ?? null),
    [session?.id, libraryTick, savedOpen]
  );

  const activeCitations = useMemo(() => {
    const map = new Map<string, { title: string; url: string; domain: string; kind?: string }>();
    const pushCite = (
      rawUrl?: string,
      rawTitle?: string,
      rawDomain?: string,
      rawKind?: string
    ) => {
      const url = String(rawUrl || "").trim();
      if (!/^https?:\/\//i.test(url)) return;
      const key = url.replace(/\/+$/, "").toLowerCase();
      if (map.has(key)) return;
      let domain = String(rawDomain || "").trim();
      if (!domain) {
        try {
          domain = new URL(url).hostname.replace(/^www\./i, "");
        } catch {
          domain = url;
        }
      }
      const title = String(rawTitle || domain || url).trim().slice(0, 120);

      const detectKind = (u: string, d: string, t: string): string => {
        const lowU = u.toLowerCase();
        const lowD = d.toLowerCase();
        const lowT = t.toLowerCase();
        if (lowU.includes("youtube.com") || lowU.includes("youtu.be")) return "YouTube";
        if (lowU.endsWith(".pdf") || lowU.includes(".pdf?") || lowU.includes("/pdf/")) return "PDF";
        if (
          lowD.includes("adamjee") ||
          lowD.includes("practicalcentre") ||
          lowD.includes("taleem360") ||
          lowD.includes("sindhstudy") ||
          lowD.includes("zahidnotes") ||
          lowD.includes("ilmkidunya") ||
          lowD.includes("taleemcity") ||
          lowD.includes("topstudyworld") ||
          lowT.includes("coaching") ||
          lowT.includes("notes")
        ) {
          return "Coaching";
        }
        if (lowD.includes("blogspot.com")) return "Blogspot";
        if (
          lowD.includes("bsek") ||
          lowD.includes("biek") ||
          lowD.includes("fbise") ||
          lowD.includes("bise") ||
          lowD.includes(".edu.pk")
        ) {
          return "Board";
        }
        return "Web";
      };

      const kind = rawKind
        ? rawKind.charAt(0).toUpperCase() + rawKind.slice(1).toLowerCase()
        : detectKind(url, domain, title);

      map.set(key, { title, url, domain, kind });
    };

    for (const c of htmlArtifact?.citations || []) {
      pushCite(c?.url, c?.title, c?.domain, c?.kind);
    }
    for (const m of messages) {
      if (m.role !== "assistant") continue;
      for (const ev of m.meta?.tool_events || []) {
        if (ev.type === "web_searched" && Array.isArray(ev.results)) {
          for (const r of ev.results as Array<{ url?: string; title?: string; kind?: string; domain?: string }>) {
            pushCite(r?.url, r?.title, r?.domain, r?.kind);
          }
        }
        if (ev.type === "source_found") {
          const r = ev as { url?: string; title?: string; domain?: string; kind?: string };
          pushCite(r.url, r.title, r.domain, r.kind);
        }
      }
    }
    return Array.from(map.values()).slice(0, 15);
  }, [htmlArtifact?.citations, messages]);

  const handleVoiceCommittedLine = useCallback(
    (line: { id: string; who: "you" | "quill"; text: string }) => {
      const cleanText = line.text.trim();
      if (!cleanText) return;
      setVoiceInterim((cur) => (cur && cur.who === line.who ? null : cur));
      const role: "teacher" | "assistant" = line.who === "you" ? "teacher" : "assistant";
      const existingId = sessionIdRef.current;
      const sid = existingId || `cmp-v-${Date.now().toString(36)}`;
      if (!existingId) {
        sessionIdRef.current = sid;
        setUrlSession(sid, "replace");
      }
      setSession((prev) => {
        const base: ComposeSessionState = prev
          ? { ...prev, id: prev.id || sid }
          : {
              id: sid,
              title: cleanText.slice(0, 60) || "Voice chat",
              language: sniffPaperLanguage(cleanText),
              mode: "chat",
              paper: null,
              document: null,
              messages: [],
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
        const prevMsgs = base.messages || [];
        if (prevMsgs.some((m) => m.meta?.voice_turn_id === line.id)) return base;
        const tail = prevMsgs[prevMsgs.length - 1];
        if (tail && tail.role === role && tail.text.trim() === cleanText) return base;
        const nextState: ComposeSessionState = {
          ...base,
          messages: [
            ...prevMsgs,
            {
              role,
              text: cleanText,
              meta: { voice_turn_id: line.id },
            },
          ],
          updated_at: new Date().toISOString(),
        };
        saveLocalChat(nextState);
        rememberSession(sessionSummaryOf(nextState));
        setSessions((p) => mergeSessionLists([sessionSummaryOf(nextState)], p));
        return nextState;
      });
    },
    [setUrlSession]
  );

  const handleVoiceToolProgress = useCallback(
    (ev: SkillEvent) => {
      if (ev.type === "status" && ev.phase === "idle") {
        setVoiceToolActive(false);
        setSkillRows([]);
        setSkillPhase(null);
        return;
      }
      if (ev.type === "final") {
        setVoiceToolActive(false);
        setSkillRows([]);
        setSkillPhase(null);
        return;
      }
      if (ev.type === "skill" || ev.type === "status" || ev.type === "paper") {
        setVoiceToolActive(true);
      }
      applySkillEvent(ev);
    },
    [applySkillEvent]
  );

  useEffect(() => {
    installDevCapture();
  }, []);

  return (
    // THE CLIP LAW (#85, user mandate — the screenshots showed content
    // pushed off-screen and the rail's search bar clipped): `overflow-clip`
    // instead of `overflow-hidden` — a clip container can NEVER be scrolled
    // (a hidden one can, programmatically: the browser's focus auto-scroll
    // and select-popups shifted the WHOLE app sideways/up). Nothing escapes
    // the viewport, and nothing can drag the frame.
    <AppErrorBoundary>
    <div className="h-dvh flex bg-white text-zinc-900 overflow-clip">
      {/* THE DEV DEBUG PANEL — floating, dev-only; renders nothing unless
          the flag is on. Raw engine traces / network bodies / console live
          here, tabbed, copyable. */}
      <DevDebugPanel />
      {/* Desktop rail — collapsed to a slim strip (user mandate: every
          surface can close) or the full quiet rail. */}
      {railCollapsed ? (
        <aside className="hidden lg:flex w-12 shrink-0 border-r border-zinc-200 bg-white flex-col items-center pt-2.5 pb-14 gap-2">
          <button
            onClick={() => setRailCollapsed(false)}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Show the sidebar"
            aria-label="Show the sidebar"
          >
            <PanelLeftOpen className="w-[18px] h-[18px]" />
          </button>
          <button
            onClick={newPaper}
            className="w-9 h-9 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white flex items-center justify-center transition"
            title="New chat"
            aria-label="New chat"
          >
            <Plus className="w-[17px] h-[17px]" />
          </button>
          <div className="flex-1" />
          <button
            onClick={() => setSavedOpen(true)}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Saved"
            aria-label="Saved documents"
          >
            <FolderOpen className="w-[17px] h-[17px]" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Settings"
            aria-label="Settings"
          >
            <Settings className="w-[17px] h-[17px]" />
          </button>
        </aside>
      ) : (
        <aside className="hidden lg:block w-72 shrink-0 border-r border-zinc-200 bg-white">
          {railSidebar}
        </aside>
      )}

      {/* Mobile drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-label="History">
          <button
            className="absolute inset-0 bg-black/30 animate-fade-in"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          />
          <div className="absolute left-0 top-0 bottom-0 w-[300px] max-w-[86vw] shadow-2xl animate-slide-in-left">
            {drawerSidebar}
          </div>
        </div>
      )}

      {/* The conversation column */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        <header className="relative z-30 h-12 shrink-0 flex items-center gap-1 sm:gap-2 px-1.5 sm:px-4 bg-white border-b border-zinc-200">
          <button
            onClick={() => setSidebarOpen(true)}
            className="lg:hidden w-9 h-9 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100 transition shrink-0"
            title="Purane kaam"
            aria-label="Purane kaam kholein"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <QuillMark className="h-6 w-6 sm:h-7 sm:w-7 shrink-0" />
            <div className="min-w-0">
              <h1 className="font-bold text-[14.5px] sm:text-[15px] leading-tight text-zinc-900 truncate">
                QuillBytes
              </h1>
              <p className="hidden sm:block text-[11.5px] text-zinc-600 leading-tight truncate">
                {session?.title ? session.title : "Aap ka A4 Paper Studio"}
              </p>
            </div>
          </div>

          {activeCitations.length > 0 && (
            <div className="relative shrink-0" data-citations-root>
              <button
                type="button"
                onClick={() =>
                  setHeaderCitationsOpen((cur) => (cur === "header" ? "none" : "header"))
                }
                aria-expanded={headerCitationsOpen === "header"}
                aria-label={`Research sources (${activeCitations.length})`}
                className="min-h-[36px] sm:min-h-[42px] px-2 sm:px-3 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-900 text-[12px] sm:text-[12.5px] font-semibold flex items-center gap-1 sm:gap-1.5 transition whitespace-nowrap cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="hidden sm:inline">Sources</span>
                <span className="tabular-nums font-bold">{activeCitations.length}</span>
                <ChevronDown
                  className={`hidden sm:block w-3.5 h-3.5 text-emerald-700 transition-transform ${
                    headerCitationsOpen === "header" ? "rotate-180" : ""
                  }`}
                />
              </button>
              {headerCitationsOpen === "header" && (
                <div
                  role="region"
                  aria-label="Grounded citations"
                  className="absolute right-0 top-full mt-1.5 z-50 w-80 max-w-[90vw] rounded-2xl border border-zinc-200 bg-white shadow-xl p-2 space-y-1 animate-fade-in"
                >
                  <div className="flex items-center justify-between px-2 py-1 border-b border-zinc-100">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
                      Grounded Sources ({activeCitations.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setHeaderCitationsOpen("none")}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
                      aria-label="Close sources"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto sd-chat-scroll divide-y divide-zinc-100">
                    {activeCitations.map((c) => (
                      <a
                        key={c.url}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-start gap-2 px-2 py-2 rounded-xl hover:bg-zinc-50 transition text-left"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-semibold text-zinc-900 line-clamp-2 leading-snug">
                            {c.title}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[11px] text-zinc-500 truncate">
                              {c.domain}
                            </span>
                            {c.kind && (
                              <span
                                className={`text-[9.5px] font-bold px-1.5 py-0.2 rounded-full uppercase tracking-wider shrink-0 ${
                                  c.kind.toLowerCase() === "youtube"
                                    ? "bg-red-50 text-red-700 border border-red-200"
                                    : c.kind.toLowerCase() === "coaching"
                                    ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                    : c.kind.toLowerCase() === "blogspot"
                                    ? "bg-amber-50 text-amber-700 border border-amber-200"
                                    : c.kind.toLowerCase() === "pdf"
                                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                                    : c.kind.toLowerCase() === "board"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : "bg-zinc-100 text-zinc-600 border border-zinc-200"
                                }`}
                              >
                                {c.kind}
                              </span>
                            )}
                          </div>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => {
              setSettingsOpen(false);
              setModelPickerOpen(true);
            }}
            className="min-h-[36px] w-9 sm:w-auto sm:min-h-[42px] sm:px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-800 text-[12.5px] font-semibold flex items-center justify-center sm:gap-1.5 transition shrink-0 whitespace-nowrap cursor-pointer"
            title="AI Model chunein"
            aria-label="AI Model chunein"
          >
            <Brain className="w-4 h-4 shrink-0" />
            <span suppressHydrationWarning className="hidden md:inline font-bold">
              {paperModelLabel(paperModel)}
            </span>
          </button>

          <button
            onClick={() => setSavedOpen(true)}
            className="min-h-[36px] w-9 sm:w-auto sm:min-h-[42px] sm:px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-800 text-[12.5px] font-semibold flex items-center justify-center sm:gap-1.5 transition shrink-0 whitespace-nowrap cursor-pointer"
            title="Saved papers"
            aria-label="Saved papers kholein"
          >
            <FolderOpen className="w-[18px] h-[18px]" />
            <span className="hidden sm:inline">Saved</span>
          </button>

          <button
            onClick={newPaper}
            className="min-h-[36px] w-9 sm:w-auto sm:min-h-[42px] sm:px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[12.5px] font-bold flex items-center justify-center sm:gap-1.5 transition shrink-0 whitespace-nowrap cursor-pointer"
            title="New paper shuru karein"
            aria-label="New paper shuru karein"
          >
            <Plus className="w-[18px] h-[18px]" />
            <span className="hidden sm:inline">New</span>
          </button>
        </header>

        {/* Transcript */}
        <main ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll">
          {sessionLoading && (
            <div
              className="sticky top-0 z-20 flex items-center justify-center gap-2 bg-white/85 backdrop-blur px-3 py-2 text-[12.5px] font-semibold text-zinc-600 border-b border-zinc-100"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
              Open ho raha hai…
            </div>
          )}
          {empty ? (
            <div className="min-h-full flex flex-col px-3 sm:px-4 py-5">
              <div className="my-auto flex flex-col items-center w-full">
                <QuillPen className="w-16 h-16 sm:w-[72px] sm:h-[72px] mb-1.5" />
                <h2 className="text-[20px] sm:text-[22px] font-bold text-zinc-900 text-center tracking-[-0.01em]">
                  Aaj kya banana hai?
                </h2>
                <p className="mt-1.5 text-[14px] sm:text-[15px] text-zinc-600 text-center max-w-md leading-relaxed">
                  Exam paper banwayein, purane page ki photo upload karein, ya bol kar print ke liye ready A4 paper banayen.
                </p>

                {/* The essentials pop-ups (user mandate: asked in chat,
                    shown as AI messages). The old green "Salam! Yahan
                    likhein" tip is GONE (#77): two teaching lines stacked
                    on the hero read as noise — the placeholder, the
                    subtitle and the tiles below already teach it. */}
                <div className="mt-5 w-full flex justify-center">
                  <EssentialsFlow key={flowEpoch} onCompose={handleEssentialsCompose} />
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-2xl mx-auto px-3 sm:px-4 py-3 space-y-3">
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
                const isLast = i === messages.length - 1;
                // THE ARRIVAL FX rides the row the transcript DERIVES as the
                // landing row (the newest document event for a doc, else the
                // last assistant row) — only in the chat the fx fired for.
                // (seq remounts replay; a captured index could be moved by
                // a staged turn or a late bubble — the old bug.)
                const fx =
                  arrivalFx &&
                  arrivalFx.sessionId === (session?.id ?? null) &&
                  i === fxRow &&
                  m.role === "assistant"
                    ? arrivalFx
                    : null;
                const inner = (
                  <>
                    {m.role === "assistant" && (
                      // WHO SPEAKS (one-Quill mandate): the name only — the
                      // one living Quill is the traveler above the
                      // composer, never a stamped face on every reply.
                      <div className="flex items-center mb-0.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                          Quill
                        </span>
                      </div>
                    )}
                    {m.text && (
                      <div
                        dir="auto"
                        className={
                          m.role === "teacher"
                            ? "max-w-[88%] bg-zinc-900 text-white rounded-2xl rounded-br-md px-3.5 py-2.5 text-[14px] sm:text-[15px] leading-relaxed whitespace-pre-wrap shadow-sm"
                            : "max-w-full bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[14px] sm:text-[15px] shadow-sm"
                        }
                      >
                        {m.role === "assistant" ? (
                          <AssistantText text={displayAssistantText(m.text)} />
                        ) : (
                          m.text
                        )}
                      </div>
                    )}

                    {/* Copy (prompt/reply) — user mandate: a copy button on
                        every message; quiet until the row is visited so the
                        transcript stays clean. */}
                    {m.text && (
                      <CopyButton
                        text={
                          m.role === "assistant" ? displayAssistantText(m.text) : m.text
                        }
                        className="mt-1 px-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-50 transition-opacity"
                      />
                    )}

                    {/* THE UNIVERSAL VOICE (#73): Quill's reply is not just
                        readable — it is LISTENABLE. The same quiet-until-
                        visited law as the copy button keeps the transcript
                        calm; the elder hears instead of squinting. */}
                    {m.role === "assistant" && m.text && (
                      <VoiceSpeakButton
                        text={displayAssistantText(m.text)}
                        className="mt-1 px-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-50 transition-opacity"
                      />
                    )}

                    {imgs.length > 0 && (
                      // Teacher photo turn — one thumbnail, or a grid when
                      // several photos rode the same message.
                      <div
                        className={`mt-1.5 flex flex-wrap gap-1.5 ${
                          imgs.length === 1 ? "" : "max-w-[85%]"
                        }`}
                      >
                        {imgs.map((u, ui) => (
                          <button
                            key={ui}
                            type="button"
                            onClick={() => setZoomImg(u)}
                            className="rounded-xl overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 cursor-zoom-in"
                            aria-label={`Photo ${ui + 1} zoom karein`}
                          >
                            <img
                              src={u}
                              alt={`Aap ki bheji hui photo (${ui + 1})`}
                              className={
                                imgs.length === 1
                                  ? "max-w-[60vw] sm:max-w-[280px] max-h-48 rounded-xl border border-zinc-200 shadow-sm block"
                                  : "w-20 h-20 object-cover rounded-xl border border-zinc-200 shadow-sm block"
                              }
                            />
                          </button>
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
                        {/* THE RIDE RECORD (the curated retry UI's quiet
                            aftermath): the codes this reply rode through —
                            honest chips, amber, only on the LAST reply. */}
                        {isLast && !sending && landedRetries.length > 0 && (
                          <RetryChips notices={landedRetries} />
                        )}
                        {/* THE ACTIVITY CHIPS — THE QUIET EXIT (user mandate:
                            statuses never persist): they ride the LAST reply
                            only and leave the screen on their own. History
                            messages stay clean. */}
                        {isLast && (
                          <AutoDismiss
                            ms={8000}
                            k={`chips-${i}-${(m.meta?.tool_events || []).length}-${messages.length}-${sending ? "s" : "d"}`}
                          >
                            {/* #51: only the STATUS layer auto-erases. The
                                ACTION buttons used to vanish with it — the
                                teacher reading the reply lost the PDF button
                                eight seconds later. */}
                            <ToolEventChips meta={m.meta ?? {}} busy={sending} mode="status" />
                          </AutoDismiss>
                        )}
                        {isLast && (
                          <ToolEventChips
                            meta={m.meta ?? {}}
                            busy={sending}
                            mode="actions"
                            pdfBusy={pdfBusy}
                            shareBusy={shareBusy}
                            fileBusy={fileDlBusy}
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
                              downloadComposePdf(session.id, session.title || "paper")
                                .then(() =>
                                  flashDeliveryPill("Ho gaya! File Downloads folder / notification mein hai.", 5000)
                                )
                                .catch(() =>
                                  setError("The PDF didn't come through — try again in a moment.")
                                );
                            }}
                            onShare={() => {
                              if (!session) return;
                              // THE ONE EXPORT DOOR (#96): an html artifact
                              // rides the capture engine (instantShare) —
                              // the server endpoint 409s html documents, so
                              // the direct call was a guaranteed red error.
                              if (htmlArtifact) {
                                void instantShare();
                                return;
                              }
                              shareComposePdf(session.id, session.title || "paper")
                                .then((how) => {
                                  if (how === "downloaded") {
                                    flashDeliveryPill("Ho gaya! File Downloads folder / notification mein hai.", 5000);
                                  } else if (how !== "cancelled") {
                                    flashDeliveryPill("Bhej diya!", 2500);
                                  }
                                })
                                .catch(() =>
                                  setError("Sharing didn't go through — try again in a moment.")
                                );
                            }}
                            onDownloadFile={handleDownloadFile}
                          />
                        )}
                        {/* THE RESEARCH BAR (user mandate: "make the seperate
                            bar to see citations and code executions"): the
                            turn's web sources and Python runs — persistent
                            with their message, expandable, monochrome. */}
                        <ResearchBar meta={m.meta ?? {}} />
                      </div>
                    )}

                    {/* The interrogation panel — pops up as part of the AI's
                        message; cards fill locally, nothing auto-sends. The
                        interrogate variant is the MANDATORY pre-creation
                        interrogation (user mandate) with the AI's personalized
                        intro. */}
                    {m.role === "assistant" && panels.length > 0 && (
                      // #51: the interrogation lives ONLY on the conversation's
                      // tail — an older panel collapses to an honest line, so
                      // a question form from turns ago can never be answered
                      // again (scrolling back used to leave every historical
                      // form alive and submittable).
                      i === messages.length - 1 ? (
                        panels.map((p, pi) => (
                          <QuestionPanel
                            key={`panel-${pi}`}
                            panel={p.data}
                            variant={p.variant}
                            busy={sending}
                            onSubmit={(txt) => void send(txt)}
                          />
                        ))
                      ) : (
                        <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-zinc-100 border border-zinc-200 px-3 py-1.5 text-[11px] font-semibold text-zinc-500 max-w-full">
                          Sawalat pooch liye the — jawab aap bhej chuke hain
                        </div>
                      )
                    )}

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
                        onClick={() => {
                          setPaperOpenInEdit(false);
                          setPaperOpen(true);
                        }}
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

                    {/* THE INLINE A4 DOCUMENT CARD — deduplicated per doc_id within each message
                        and across the transcript: ONLY the latest version of each document spawns
                        the full interactive card; earlier superseded versions collapse into a tidy,
                        one-tap history bar so the chat stays clean and uncluttered. */}
                    {m.role === "assistant" && (() => {
                      const rawDocEvents = (m.meta?.tool_events || []).filter(
                        (e) =>
                          (e.type === "document_created" ||
                            e.type === "document_edited" ||
                            e.type === "vision_fixed") &&
                          typeof e.doc_id === "string"
                      );
                      if (!rawDocEvents.length) return null;
                      // Keep only the LAST occurrence per doc_id within this single message
                      const dedupedInMsgMap = new Map<string, ComposeToolEvent>();
                      for (const ev of rawDocEvents) {
                        dedupedInMsgMap.set(String(ev.doc_id), ev);
                      }
                      const dedupedInMsg = Array.from(dedupedInMsgMap.values());
                      return dedupedInMsg.map((ev, di) => {
                        const docId = String(ev.doc_id);
                        const live =
                          htmlArtifact && docId === htmlArtifact.doc_id ? htmlArtifact : null;
                        const cardV = typeof ev.version === "number" ? ev.version : undefined;
                        const evKey = docEventKey(docId, cardV);
                        const newestInfo = newestKeyByDoc.get(docId);
                        const isNewestForDoc =
                          newestInfo?.msgIndex === i && newestInfo?.key === evKey;
                        const vHtml = live
                          ? ev.version === live.current
                            ? live.html
                            : (live.versions || []).find((vv) => vv.v === ev.version)?.html || live.html
                          : "";
                        if (!isNewestForDoc && vHtml && cardV !== undefined && newestInfo?.version === cardV) {
                          return null;
                        }
                        const justArrived = hl.isFresh(evKey);
                        const docTitle = String(
                          ev.title || live?.title || session?.title || "Aap ka document"
                        );

                        if (vHtml && isNewestForDoc) {
                          return (
                            <Fragment key={`doc-${docId}-${cardV ?? di}`}>
                              <DocumentCard
                                docId={docId}
                                version={typeof ev.version === "number" ? ev.version : live?.current || 1}
                                title={docTitle}
                                summary={docCardSummary(ev.summary)}
                                pages={
                                  typeof ev.pages === "number"
                                    ? ev.pages
                                    : live?.pages
                                }
                                madeAt={typeof ev.ts === "string" ? ev.ts : undefined}
                                html={vHtml}
                                busy={sending}
                                justArrived={justArrived}
                                onOpen={() =>
                                  void withCardVersion(cardV, () => setDocPaneOpen(true))
                                }
                                onEdit={() =>
                                  void withCardVersion(cardV, () => {
                                    setDocPaneOpen(false);
                                    setPaperOpenInEdit(true);
                                    setPaperOpen(true);
                                  })
                                }
                                onDownload={() =>
                                  void withCardVersion(cardV, () => void instantDownload())
                                }
                                onShare={() =>
                                  void withCardVersion(cardV, () => void instantShare())
                                }
                                onSavePicture={() =>
                                  void withCardVersion(cardV, () => void instantSavePicture())
                                }
                                shareBusy={shareBusy}
                                saveBusy={savePicBusy}
                                downloadBusy={pdfBusy}
                              />
                              {evKey === hl.newestKey && vision.state !== "idle" && (
                                <AutoDismiss
                                  ms={6000}
                                  k={`${evKey}:${vision.state}:${vision.issues ?? ""}`}
                                >
                                  <div
                                    role="status"
                                    aria-live="polite"
                                    className={`mt-2 inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-bold shadow-sm animate-pop-in ${
                                      vision.state === "fixed" || vision.state === "ready"
                                        ? "bg-emerald-50 border-emerald-400 text-emerald-800"
                                        : "bg-amber-50 border-amber-300 text-amber-800"
                                    }`}
                                  >
                                    {vision.state === "failed" && (
                                      <span className="w-3.5 h-3.5 border-2 border-current/30 border-t-current rounded-full animate-spin shrink-0" />
                                    )}
                                    {vision.state === "checking"
                                      ? "AI page layout check kar raha hai…"
                                      : vision.state === "fixed"
                                      ? `AI ne layout ke ${vision.issues || 1} issue${(vision.issues || 1) === 1 ? "" : "s"} khud fix kar diye ✓`
                                      : vision.state === "ready"
                                      ? "Page layout bilkul theek hai ✓"
                                      : "Auto-fix nahi ho saka — chat mein batayein"}
                                  </div>
                                </AutoDismiss>
                              )}
                            </Fragment>
                          );
                        }

                        // Compact 1-line history bar for older superseded versions or rotated HTML
                        return (
                          <button
                            key={`doc-hist-${docId}-${cardV ?? di}`}
                            onClick={() =>
                              void withCardVersion(cardV, () => setDocPaneOpen(true))
                            }
                            className="mt-1.5 min-h-[44px] max-w-full w-full flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 hover:border-zinc-400 px-3.5 py-2 text-left transition"
                          >
                            <FileText className="w-4 h-4 text-zinc-600 shrink-0" />
                            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-zinc-700">
                              {docTitle} · {cardV ? `Old version (v${cardV})` : "Purana document"} — dekhne ke liye tap karein
                            </span>
                          </button>
                        );
                      });
                    })()}

                    {/* The model's own <status_pop> badges (the vision-loop
                        protocol) — small progress chips under the reply.
                        THE QUIET EXIT: they show once, then leave. */}
                    {m.role === "assistant" &&
                      (m.meta?.tool_events || [])
                        .filter((e) => e.type === "status_pop")
                        .map((ev, pi) => (
                          <AutoDismiss key={`pop-${pi}`} ms={6000} k={`pop-${pi}-${String(ev.text || "")}`}>
                            <div
                              role="status"
                              className={`mt-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-bold animate-pop-in ${
                                ev.pop_type === "ready"
                                  ? "bg-emerald-50 border-emerald-400 text-emerald-800"
                                  : "bg-amber-50 border-amber-300 text-amber-800"
                              }`}
                            >
                                {humanizeEngineText(ev.text)}
                            </div>
                          </AutoDismiss>
                        ))}

                    {/* THE GUIDED FLOW CARD (Step 1 + Step 2 of the FIXED
                        flow, one card): the CATEGORY grid first — then ONLY
                        the picked category's 4 templates; a tap opens the
                        pop-up question modal. Closes when the flow produced
                        its document. */}
                    {m.role === "assistant" &&
                      onboardingAnchor &&
                      i === onboardingAnchor.index &&
                      i > docLandedIndex &&
                      !questionModal && (
                        <CategoryTemplateFlow
                          templates={templates}
                          categories={categories}
                          detectedCategory={onboardingAnchor.category}
                          categoryLocked={onboardingAnchor.categoryLocked}
                          pickedTemplateId={pickedTemplateId}
                          busy={sending}
                          onOpenQuestions={openQuestionModal}
                          onBuildOwn={buildOwnDesign}
                          userTemplates={shelfUserTemplates}
                          onPickUserTemplate={pickUserTemplate}
                          onUploadTemplate={uploadOwnTemplate}
                          onRemoveUserTemplate={removeUserTemplate}
                        />
                      )}

                    {/* THE FREE CLARITY CARD (#46, persisted): Quill's own
                        questions ride the message meta — the card answers
                        while it is the conversation's tail. */}
                    {m.role === "assistant" &&
                      clarifyAnchor &&
                      clarifyIsTail &&
                      i === clarifyAnchor.index && (
                        <ClarifyCard
                          questions={clarifyAnchor.questions}
                          busy={sending}
                          pending={clarifySending}
                          onSubmit={submitClarify}
                          answers={clarifyAnswers}
                          onAnswer={onClarifyAnswer}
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

                  </>
                );
                return (
                  <div
                    key={i}
                    className={`group flex flex-col animate-fade-up ${
                      m.role === "teacher" ? "items-end" : "items-start"
                    }`}
                  >
                    {fx ? (
                      <MessageArrivalFx key={fx.seq}>{inner}</MessageArrivalFx>
                    ) : (
                      inner
                    )}
                  </div>
                );
              })}

              {/* The LIVE GUIDED FLOW (the onboarding event arrived
                  mid-stream, before the final verdict pins it onto the
                  message meta). */}
              {sending && liveOnboarding && !questionModal && (
                <CategoryTemplateFlow
                  templates={templates}
                  categories={categories}
                  detectedCategory={liveOnboarding.category}
                  categoryLocked={liveOnboarding.categoryLocked}
                  pickedTemplateId={pickedTemplateId}
                  busy={sending}
                  onOpenQuestions={openQuestionModal}
                  onBuildOwn={buildOwnDesign}
                  userTemplates={shelfUserTemplates}
                  onPickUserTemplate={pickUserTemplate}
                  onUploadTemplate={uploadOwnTemplate}
                  onRemoveUserTemplate={removeUserTemplate}
                />
              )}

              {/* The LIVE FREE CLARITY CARD (#46): Quill's own questions for
                  a document that fits no shelf — the answers send as one
                  composed message.
                  #92 THE CARD THAT SURVIVES: it renders while the turn runs
                  (the questions arrived mid-stream) AND stays answerable
                  when the turn died without landing its meta (the old
                  `sending &&` gate erased the questions on every transport
                  hiccup — asked, then gone). With a landed anchor on the
                  tail, the landed copy below owns the turn and this one
                  stands down — never two cards. */}
              {liveClarify && (sending || !clarifyAnchor) && (
                <ClarifyCard
                  questions={liveClarify}
                  busy={sending}
                  pending={clarifySending}
                  onSubmit={submitClarify}
                  answers={clarifyAnswers}
                  onAnswer={onClarifyAnswer}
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
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full border border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500 hover:text-zinc-900 text-[13px] font-bold transition"
                    title="Yahi tafseelat se dobara naya paper banayen — purana version mehfooz rahega"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Dobara banayen
                  </button>
                </div>
              )}

              {/* THE LIVE THINKING STRIP (#58) */}
              {turnOwned && sending && liveThinking.trim() && (
                <div className="w-full max-w-[92%] animate-fade-up" aria-live="polite">
                  <button
                    onClick={() => setThinkingOpen((o) => !o)}
                    className="min-h-[36px] flex items-center gap-1.5 px-1 py-1 text-[12px] font-bold text-zinc-600 hover:text-zinc-900 transition"
                    aria-expanded={thinkingOpen}
                  >
                    <Brain className={thinkingOpen ? "w-4 h-4" : "w-4 h-4 opacity-70"} aria-hidden />
                    Thinking details
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${thinkingOpen ? "rotate-180" : ""}`}
                      aria-hidden
                    />
                  </button>
                  {thinkingOpen && (
                    <div className="mt-0.5 max-h-44 overflow-y-auto sd-chat-scroll rounded-xl border border-zinc-200 bg-zinc-50/80 px-3 py-2 text-[12.5px] leading-relaxed text-zinc-700 whitespace-pre-wrap">
                      {cleanThinking(liveThinking.trim())}
                      <span className="inline-block w-[2px] h-3 ml-0.5 align-middle bg-zinc-500 animate-pulse" aria-hidden />
                    </div>
                  )}
                </div>
              )}

              {!sending && landedThinking && (
                <LandedThinkingChip text={landedThinking} />
              )}

              {turnOwned && (optimistic || optimisticImage || optimisticFiles) && (
                <div className="flex flex-col items-end animate-fade-up">
                  {optimistic && (
                    <div className="max-w-[85%] bg-zinc-900 text-white rounded-2xl rounded-br-md px-4 py-3 text-[16px] leading-relaxed shadow-sm">
                      {optimistic}
                      {optimisticQueued && (
                        <div className="mt-1.5 text-[12px] font-medium text-zinc-300">
                          Queue mein hai — internet aane par khud bhej denge
                        </div>
                      )}
                    </div>
                  )}
                  {optimisticFiles && optimisticFiles.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1 justify-end">
                      {optimisticFiles.map((n, fi) => (
                        <span
                          key={fi}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold bg-zinc-100 border border-zinc-200 text-zinc-700 max-w-[220px]"
                        >
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{n}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {optimisticImage && (
                    <img
                      src={optimisticImage}
                      alt="Jo tasveer aap bhej rahe hain"
                      className="mt-1.5 max-w-[60%] max-h-56 rounded-xl border border-zinc-200 shadow-sm"
                    />
                  )}
                  <div className="w-full flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {skillRows.length > 0 || skillPhase ? (
                        <SkillRail
                          rows={skillRows}
                          phase={skillPhase}
                          elapsed={elapsed}
                          etaText={heartbeatMsg || workingPhrase(Boolean(optimisticImage))}
                        />
                      ) : (
                        <div className="mt-2 flex items-center gap-2 text-[13px] font-medium text-zinc-600 px-1">
                          <span className="w-3.5 h-3.5 border-2 border-zinc-300 border-t-zinc-800 rounded-full animate-spin shrink-0" />
                          <span className="min-w-0 truncate">
                            {heartbeatMsg || workingPhrase(Boolean(optimisticImage))}
                            {!heartbeatMsg && elapsed > 0 ? ` · ${elapsed}s` : ""}
                          </span>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={cancelSend}
                      className="mt-2 shrink-0 min-h-[42px] px-4 rounded-full border border-zinc-300 bg-white text-zinc-800 hover:border-red-500 hover:text-red-700 text-[13px] font-bold transition"
                      title="Yeh kaam rokein"
                    >
                      Rokein
                    </button>
                  </div>
                </div>
              )}

              {turnOwned && sending && liveDraft && (
                <div className="flex flex-col items-start animate-fade-up">
                  <div className="flex items-center mb-0.5">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
                      Quill
                    </span>
                  </div>
                  <div className="max-w-full bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[15px] shadow-sm">
                    <AssistantText text={draftDisplay(liveDraft)} />
                    <span
                      className="inline-flex items-center gap-1 mt-1.5 text-[12px] font-medium text-emerald-700"
                      aria-hidden
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                      Likh raha hoon…
                    </span>
                  </div>
                </div>
              )}

              {voiceActive && voiceThought.trim() && (
                <div className="flex flex-col items-start animate-fade-up">
                  <div className="w-full max-w-[92%] rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-[12.5px] text-zinc-700">
                    <div className="flex items-center gap-1.5 font-semibold text-zinc-600 mb-1">
                      <Brain className="w-3.5 h-3.5 shrink-0" />
                      <span>Voice Reasoning</span>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed line-clamp-4">
                      {cleanThinking(voiceThought)}
                    </p>
                  </div>
                </div>
              )}

              {voiceActive && voiceToolActive && (skillRows.length > 0 || skillPhase) && (
                <div className="flex flex-col items-start gap-2 animate-fade-up">
                  <SkillRail
                    rows={skillRows}
                    phase={skillPhase}
                    elapsed={voiceElapsed}
                    etaText={voiceStatus || "Voice action running…"}
                  />
                </div>
              )}

              {voiceActive && voiceInterim && voiceInterim.text.trim() && (
                <div
                  className={`flex flex-col ${
                    voiceInterim.who === "you" ? "items-end" : "items-start"
                  } animate-fade-up`}
                >
                  {voiceInterim.who === "quill" && (
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                        Quill
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                        Speaking…
                      </span>
                    </div>
                  )}
                  <div
                    dir="auto"
                    className={
                      voiceInterim.who === "you"
                        ? "max-w-[88%] bg-zinc-900/90 text-white rounded-2xl rounded-br-md px-3.5 py-2.5 text-[14px] sm:text-[15px] leading-relaxed shadow-sm"
                        : "max-w-full bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[14px] sm:text-[15px] leading-relaxed shadow-sm text-zinc-900"
                    }
                  >
                    {voiceInterim.text}
                  </div>
                </div>
              )}
            </div>
          )}
        </main>

        {/* Composer dock — one row, nothing that doesn't earn its place.
            MOBILE FIX: the bottom padding honors the safe-area inset so the
            iPhone home indicator never sits on top of the input. */}
        <footer
          className="shrink-0 relative z-10 bg-white px-2.5 sm:px-4 pt-1 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
        >
          <div className="relative max-w-2xl mx-auto space-y-1">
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
                        className="w-12 h-12 object-cover"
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
                className="w-full min-h-[44px] rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[13.5px] font-bold flex items-center justify-center gap-2 transition"
              >
                <Camera className="w-4 h-4" />
                Camera kholein — AI ne safhe ki tasveer mangi hai
              </button>
            )}

            {error && !sessionGone && (
              <div
                className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-[13px] font-semibold"
                role="alert"
              >
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0">{error}</span>
                <button
                  onClick={() => setError(null)}
                  className="shrink-0 w-10 h-10 rounded-lg flex items-center justify-center text-red-600 hover:text-red-900 hover:bg-red-100 transition"
                  title="Band karein"
                  aria-label="Band karein"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {turnOwned && (turnRetries.length > 0 || retryFailed) && (
              <div className="flex flex-col items-stretch gap-1.5">
                {turnRetries.map((n) => (
                  <RetryCard key={n.key} notice={n} onDismiss={hideRetry} />
                ))}
                {retryFailed && (
                  <RetryCard
                    notice={retryFailed}
                    onDismiss={() => setRetryFailed(null)}
                    onManualRetry={
                      failedSend && (failedSend.text || failedSend.files?.length)
                        ? () => {
                            const f = failedSend;
                            setRetryFailed(null);
                            setError(null);
                            setFailedSend(null);
                            void send(f.text, f.files);
                          }
                        : undefined
                    }
                  />
                )}
              </div>
            )}

            {turnOwned && retryPayload && !retryFailed && !retryRowGone && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-[13px] font-semibold">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="flex-1 min-w-0 truncate">
                  {engineError
                    ? "Engine mein thori si gadbad aayi."
                    : "Aap ka message nahi gaya."}
                </span>
                <button
                  onClick={() => void send(retryPayload.text, retryPayload.files)}
                  disabled={sending}
                  className="shrink-0 min-h-[38px] px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[12.5px] font-bold flex items-center gap-1.5 transition disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Dobara bhejein
                </button>
              </div>
            )}

            {/* THE DEV RAW TRACE — the persisted engine_error_detail (class,
                code, quota class, Google's asked wait, bounded raw body)
                under the retry card, dev-only. "First show me real errors."
                */}
            {devEngineDetail && (
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-[10px] leading-relaxed text-zinc-700">
{JSON.stringify(devEngineDetail, null, 2)}
              </pre>
            )}

            {sessionGone && (
              <button
                onClick={newPaper}
                className="w-full h-10 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition"
              >
                <Plus className="w-4 h-4" />
                Naya chat shuru karein
              </button>
            )}

            {/* THE TEACHER CONTEXT STRIP — RETIRED FROM THE CHAT (#85, user
                mandate: "quill's memory is shit and it shouldn't show here
                it should only show in settings"). The memory line no longer
                rides every turn of the conversation; the same truth (and
                the current chat's working facts) lives in Settings under
                "Quill ki yaad". The chat stays chat. */}

            {/* THE REFERENCE CARD (#71, the lean web search): after a paper
                lands, the topic's open study material — YouTube explainers
                + worksheets — one tap away INSIDE the workflow. Metadata
                only; the card leaves no archive. */}
            {referenceOffer && (
              <ReferenceCard
                topic={referenceOffer.topic}
                videos={referenceOffer.videos}
                pdfs={referenceOffer.pdfs}
                loading={referenceOffer.loading}
                cached={referenceOffer.cached}
                onDismiss={() => setReferenceOffer(null)}
              />
            )}

            {formatOffer && (
              <SaveFormatCard
                suggestion={formatOffer.suggestion}
                sourceImage={formatOffer.sourceImage ?? undefined}
                onSaved={(t) => {
                  // THE PICKER FIX: the save lands server-side — refresh the
                  // server shelf so the format LEADS the design picker (and
                  // every other shelf) without a reload. The server heal now
                  // guarantees every save carries a real design.
                  refreshSavedTemplates();
                  setToast(
                    `Format save ho gaya ("${t.name}") — ab design picker aur Saved Templates dono mein milega`
                  );
                  window.setTimeout(() => setToast(null), 5200);
                  setFormatOffer(null);
                  formatOfferRef.current = false;
                }}
                onDismiss={() => {
                  setFormatOffer(null);
                  formatOfferRef.current = false;
                }}
                onUseNow={(s) => {
                  if (s.base_html && s.base_html.trim()) {
                    setPickedTemplateId("user:saved-format");
                    setSavedTemplateHtml(s.base_html);
                  } else {
                    setToast("Design nahi bana — sirf format summary save hogi.");
                    window.setTimeout(() => setToast(null), 5200);
                  }
                  setFormatOffer(null);
                  formatOfferRef.current = false;
                }}
              />
            )}

            {/* THE TEMPLATE DOOR MOVED (the jargon-sweep chunk): the floating
                "Saved Templates" chip left the composer stack — it lives in
                the sidebar's quick actions now, where it can never overlap
                a document card or a chat bubble. */}

            {/* THE ONE VOICE DOOR (#81, rebuilt #108): the single floating
                Quill button — it hovers just ABOVE the prompt bar and OPENS
                IN PLACE as the Quill Live bubble. No "call" word anywhere
                (the #108 mandate), the browser-voice awaaz test runs first,
                and the model can drive the app via onAppTool. */}
            <OfflinePill />
            {voiceStatus && !/listening|muted|sun raha|mic band|soch raha/i.test(voiceStatus) && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-center gap-2 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[12.5px] font-semibold animate-fade-in"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700 shrink-0" />
                <span className="truncate">{voiceStatus}</span>
              </div>
            )}
            <QuillLive
              sessionId={session?.id ?? null}
              sessionTitle={session?.title ?? null}
              sessionContext={liveSessionContext}
              sessionHistory={voiceSessionHistory}
              intake={session?.intake ?? null}
              memoryIndex={voiceMemoryIndex}
              templateId={pickedTemplateId}
              templateBaseHtml={savedTemplateHtml}
              documentSnapshot={
                htmlArtifact
                  ? {
                      doc_id: htmlArtifact.doc_id,
                      title: htmlArtifact.title,
                      html: htmlArtifact.html,
                      current: htmlArtifact.current,
                      pages: htmlArtifact.pages,
                      language: htmlArtifact.language,
                    }
                  : null
              }
              chatModel={chatModel}
              paperModel={paperModel}
              voiceModel={voiceModel}
              thinkingLevel={thinkingLevel}
              includeThoughts={voiceShowThoughts}
              smartArgue={voiceSmartArgue}
              onLiveInterim={(who, text) =>
                setVoiceInterim(who && text.trim() ? { who, text } : null)
              }
              onCommittedLine={handleVoiceCommittedLine}
              onLiveThought={setVoiceThought}
              onToolProgress={handleVoiceToolProgress}
              onRecallSession={(id) => void selectSession(id)}
              onActiveChange={(active) => {
                setVoiceActive(active);
                if (!active) {
                  setVoiceInterim(null);
                  setVoiceThought("");
                  setVoiceToolActive(false);
                }
              }}
              onOpenSettings={() => {
                setSettingsInitialTab("aikey");
                setSettingsOpen(true);
              }}
              onStatusUpdate={(msg) => setVoiceStatus(msg)}
              onProfileSaved={(p) => setTeacherMemory(p)}
              onSessionRefresh={(sid) => {
                if (!sid) return;
                if (sessionIdRef.current && sessionIdRef.current !== sid) return;
                if (!sessionIdRef.current) sessionIdRef.current = sid;
                fetchComposeSession(sid)
                  .then((s) => {
                    if (sessionIdRef.current && sessionIdRef.current !== s.id) return;
                    setSession((cur) => {
                      const voiceOnly = (cur?.messages || []).filter(
                        (m) =>
                          typeof m.meta?.voice_turn_id === "string" &&
                          !(s.messages || []).some(
                            (sm) => sm.role === m.role && sm.text.trim() === m.text.trim()
                          )
                      );
                      const merged = voiceOnly.length
                        ? { ...s, messages: [...(s.messages || []), ...voiceOnly] }
                        : s;
                      saveLocalChat(merged);
                      setSessions((prev) => mergeSessionLists([sessionSummaryOf(merged)], prev));
                      return merged;
                    });
                    scrollBottom();
                  })
                  .catch(() => {
                    /* next turn refreshes */
                  });
              }}
              onDocument={(doc) => {
                const id = doc.session_id || sessionIdRef.current;
                if (!id) return;
                if (sessionIdRef.current && sessionIdRef.current !== id) return;
                if (!sessionIdRef.current) sessionIdRef.current = id;
                const dKey = docEventKey(
                  String(doc.doc_id || "doc_1"),
                  typeof doc.version === "number" ? doc.version : undefined
                );
                if (lastVoiceDocKeyRef.current === `${id}:${dKey}`) return;
                lastVoiceDocKeyRef.current = `${id}:${dKey}`;
                setToast("Document ready ✓");
                window.setTimeout(() => setToast(null), 4000);

                // Hydrate directly from landed payload first so stateless serverless instances never drop documents
                if (doc.document) {
                  const directDoc = doc.document;
                  setSession((prev) => {
                    const base: ComposeSessionState = prev
                      ? { ...prev, id }
                      : {
                          id,
                          title: directDoc.title || doc.title || "Voice document",
                          language: directDoc.language || "english",
                          mode: "chat",
                          paper: null,
                          document: directDoc,
                          messages: [],
                          created_at: new Date().toISOString(),
                          updated_at: new Date().toISOString(),
                        };
                    const mergedMsgs = [...(base.messages || [])];
                    for (const tm of doc.messages_tail || []) {
                      if (!mergedMsgs.some((m) => m.role === tm.role && m.text === tm.text)) {
                        mergedMsgs.push(tm);
                      }
                    }
                    const nextState: ComposeSessionState = {
                      ...base,
                      title: base.title || directDoc.title || doc.title || "Voice document",
                      document: directDoc,
                      messages: mergedMsgs,
                      updated_at: new Date().toISOString(),
                    };
                    saveLocalChat(nextState);
                    setSessions((p) => mergeSessionLists([sessionSummaryOf(nextState)], p));
                    return nextState;
                  });
                  hl.markArrival(docEventKey(directDoc.doc_id, directDoc.current), id);
                  scrollBottom();
                }

                fetchComposeSession(id)
                  .then((s) => {
                    if (sessionIdRef.current && sessionIdRef.current !== s.id) return;
                    let finalSession = s;
                    setSession((cur) => {
                      const voiceOnly = (cur?.messages || []).filter(
                        (m) =>
                          typeof m.meta?.voice_turn_id === "string" &&
                          !(s.messages || []).some(
                            (sm) => sm.role === m.role && sm.text.trim() === m.text.trim()
                          )
                      );
                      finalSession = voiceOnly.length
                        ? { ...s, messages: [...(s.messages || []), ...voiceOnly] }
                        : s;
                      saveLocalChat(finalSession);
                      setSessions((prev) =>
                        mergeSessionLists([sessionSummaryOf(finalSession)], prev)
                      );
                      return finalSession;
                    });
                    const art = isHtmlArtifact(finalSession.document)
                      ? finalSession.document
                      : null;
                    if (art) {
                      hl.markArrival(docEventKey(art.doc_id, art.current), finalSession.id);
                    }
                    scrollBottom();
                    if (googleAccount.user && art) {
                      void googleAccount.syncPaperToCloud({
                        paperId: String(art.doc_id || doc.doc_id),
                        title: art.title || doc.title || finalSession.title || "Untitled",
                        subject: finalSession.intake?.subject_name || undefined,
                        board: teacherMemory?.board || undefined,
                        contentHtml: art.html || "",
                      });
                    }
                  })
                  .catch(() => {
                    /* landed payload already hydrated above */
                  });
              }}
              onOpenPreview={() => {
                if (htmlArtifact || session?.document) {
                  setDocPaneOpen(true);
                } else {
                  setPaperOpen(true);
                }
              }}
              onSavePdf={() => void instantDownload()}
              onPrintDoc={() => {
                try {
                  previewRef.current?.print();
                } catch {
                  void instantDownload();
                }
              }}
              onHandoff={(text) => {
                setInput((prev) => (prev.trim() ? `${prev.replace(/\s+$/, "")}\n\n${text}` : text));
              }}
              onAppTool={executeAppTool}
            />

            <Composer
              value={input}
              onChange={(v) => {
                setInput(v);
                saveDraftLocal(sessionIdRef.current ?? "__new__", v);
              }}
              onSend={() => void send(input, pendingFiles)}
              sending={sending}
              suggestCamera={suggestCamera}
              onOpenCamera={() => setCameraOpen(true)}
              onAttach={(e) => void handleGalleryPick(e)}
              onPasteFiles={(files) => void acceptPickedFiles(files)}
              hasAttachments={pendingFiles.length > 0}
            />
          </div>
        </footer>
      </div>

      {/* THE TEMPLATE DOOR (P1): the saved formats open in ONE centered
          dialog — the backdrop tap and the X close it; the compact gallery
          lives inside, and its Use tap rides the pick. */}
      {savedDoorOpen && (
        <div
          className="fixed inset-0 z-[75]"
          role="dialog"
          aria-modal="true"
          aria-label="Saved Templates"
        >
          <button
            className="absolute inset-0 bg-black/50 animate-fade-in"
            onClick={() => setSavedDoorOpen(false)}
            aria-label="Panel band karein"
          />
          <div className="absolute inset-0 flex items-end sm:items-center justify-center pointer-events-none">
            <div className="relative pointer-events-auto w-full sm:w-[min(760px,94vw)] max-h-[85vh] rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl flex flex-col overflow-hidden animate-pop-in">
              <div className="shrink-0 flex items-center gap-2 px-4 h-12 border-b border-zinc-200">
                <LayoutTemplate className="w-4 h-4 text-zinc-500 shrink-0" />
                <span className="text-[14px] font-bold text-zinc-900 min-w-0 flex-1 truncate">
                  Saved Templates
                </span>
                <button
                  onClick={() => setSavedDoorOpen(false)}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                  title="Band karein"
                  aria-label="Panel band karein"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll p-3 sm:p-4">
                <TemplateGallery
                  compact
                  onUse={(t) => {
                    setPickedTemplateId(`user:saved-${t.id}`);
                    setSavedTemplateHtml(
                      t.base_html && t.base_html.trim() ? t.base_html : null
                    );
                    setSavedDoorOpen(false);
                    setToast(
                      `"${t.name}" format chun liya — ab jo bhi banen, yahi format banega`
                    );
                    window.setTimeout(() => setToast(null), 5200);
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* THE ONE DOC VIEWER — CENTER STAGE (#65, user mandate: "every
          doc should open from middle"): ONE centered dialog on EVERY
          device — no side column, no right slide-over. The sheet rises
          from the MIDDLE of the screen (dim backdrop + pop-in), the A4
          column keeps its 1:1 print contract, and the share trio sits on
          top on every device (the desktop column never had it). Backdrop
          tap, the X, the edge arrow and Escape all close it; the
          collapse/erect logic is ONE state everywhere. */}
      {htmlArtifact && docPaneOpen && (
        <div
          className="fixed inset-0 z-[55]"
          role="dialog"
          aria-modal="true"
          aria-label="Document preview — screen ke darmiyan"
        >
          <button
            className="absolute inset-0 bg-black/50 animate-fade-in"
            onClick={() => setDocPaneOpen(false)}
            aria-label="Document band karein"
          />
          <div className="absolute inset-0 flex items-center justify-center p-0 sm:p-6 pointer-events-none">
            <div className="relative pointer-events-auto w-full sm:w-[min(860px,94vw)] h-full sm:h-[calc(100vh-3rem)] sm:rounded-2xl bg-zinc-200 shadow-2xl flex flex-col overflow-hidden animate-pop-in">
              {/* The header wraps into two calm rows — identity up top,
                  the share trio below at full tap width (elder-friendly:
                  big labeled buttons, no bare glyphs). */}
              <div className="shrink-0 relative z-[60] bg-white border-b border-zinc-200">
                <div className="flex items-center gap-2 px-3 h-12">
                  <button
                    onClick={() => setDocPaneOpen(false)}
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                    title="Back to the chat"
                    aria-label="Document band karein"
                  >
                    <X className="w-5 h-5" />
                  </button>
                  <span className="text-[15px] font-bold text-zinc-900 truncate min-w-0 flex-1">
                    {htmlArtifact.title || "Document"}
                  </span>
                  {activeCitations.length > 0 && (
                    <div className="relative shrink-0" data-citations-root>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderCitationsOpen((cur) => {
                            const next = cur === "viewer" ? "none" : "viewer";
                            if (next === "viewer") dismissInspectorTip();
                            return next;
                          });
                        }}
                        aria-expanded={headerCitationsOpen === "viewer"}
                        aria-label={`Research sources (${activeCitations.length})`}
                        className="h-8 px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11.5px] font-semibold flex items-center gap-1 transition cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>Sources · {activeCitations.length}</span>
                        <ChevronDown
                          className={`w-3 h-3 text-emerald-700 transition-transform ${
                            headerCitationsOpen === "viewer" ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                      {headerCitationsOpen === "viewer" && (
                        <div
                          role="region"
                          aria-label="Document citations"
                          className="absolute right-0 top-full mt-1.5 z-[80] w-80 max-w-[85vw] rounded-2xl border border-zinc-200 bg-white shadow-xl p-2 space-y-1 animate-fade-in"
                        >
                          <div className="flex items-center justify-between px-2 py-1 border-b border-zinc-100">
                            <span className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
                              Document Sources ({activeCitations.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => setHeaderCitationsOpen("none")}
                              className="w-6 h-6 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
                              aria-label="Close document sources"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="max-h-72 overflow-y-auto sd-chat-scroll divide-y divide-zinc-100">
                            {activeCitations.map((c) => (
                              <a
                                key={c.url}
                                href={c.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-start gap-2 px-2 py-2 rounded-xl hover:bg-zinc-50 transition text-left"
                              >
                                <ExternalLink className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12.5px] font-semibold text-zinc-900 line-clamp-2 leading-snug">
                                    {c.title}
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className="text-[11px] text-zinc-500 truncate">
                                      {c.domain}
                                    </span>
                                    {c.kind && (
                                      <span
                                        className={`text-[9.5px] font-bold px-1.5 py-0.2 rounded-full uppercase tracking-wider shrink-0 ${
                                          c.kind.toLowerCase() === "youtube"
                                            ? "bg-red-50 text-red-700 border border-red-200"
                                            : c.kind.toLowerCase() === "coaching"
                                            ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                            : c.kind.toLowerCase() === "blogspot"
                                            ? "bg-amber-50 text-amber-700 border border-amber-200"
                                            : c.kind.toLowerCase() === "pdf"
                                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                                            : c.kind.toLowerCase() === "board"
                                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                            : "bg-zinc-100 text-zinc-600 border border-zinc-200"
                                        }`}
                                      >
                                        {c.kind}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-500 text-[10.5px] font-bold px-2 py-1">
                    Doc {String(htmlArtifact.doc_id).replace(/^doc_/, "")} · v{htmlArtifact.current}
                  </span>
                </div>
                {/* THE TEACHER-FRIENDLY SHARE TRIO (user mandate): WhatsApp
                    first — the big green button is the one the eyes go to. */}
                <div className="flex items-center gap-2 px-3 pb-2.5">
                  <button
                    onClick={() => void instantShare()}
                    disabled={sending || shareBusy}
                    className="flex-1 min-w-0 h-10 rounded-lg bg-green-600 hover:bg-green-700 text-white text-[12.5px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    title="WhatsApp par bhejein — asli PDF file"
                  >
                    {shareBusy ? (
                      <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin shrink-0" />
                    ) : (
                      <MessageCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">WhatsApp</span>
                  </button>
                  <button
                    onClick={() => void instantSavePicture()}
                    disabled={sending || savePicBusy}
                    className="flex-1 min-w-0 h-10 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    title="Photo save karein — gallery mein chali jayegi"
                  >
                    {savePicBusy ? (
                      <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin shrink-0" />
                    ) : (
                      <ImageDown className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">Gallery</span>
                  </button>
                  <button
                    onClick={() => void instantDownload()}
                    disabled={pdfBusy || sending}
                    className="flex-1 min-w-0 h-10 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[12.5px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    title="PDF save karein — bilkul yehi pages"
                  >
                    {pdfBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <FileDown className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">PDF</span>
                  </button>
                  {/* THE WORD EXPORT (#docx, user mandate) — a real .docx in
                      one tap: the same share doors, Word opens it clean,
                      RTL papers keep their bidi flags. */}
                  <button
                    onClick={() => void instantDocx()}
                    disabled={docxBusy || sending}
                    className="flex-1 min-w-0 h-10 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[12.5px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    title="Word (.docx) file save karein — MS Word mein khulegi"
                  >
                    {docxBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">Word</span>
                  </button>
                </div>
                {/* THE HONEST DOWNLOAD STRIP (#59, user mandate: "so the user
                    can tell when something is downloading") — the file build
                    is announced in one calm line right under the trio, gone
                    when the delivery pill takes over. */}
                {(shareBusy || savePicBusy || pdfBusy || docxBusy) && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-3 mb-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] font-semibold text-emerald-900"
                  >
                    <span className="w-3.5 h-3.5 border-2 border-emerald-300 border-t-emerald-700 rounded-full animate-spin shrink-0" />
                    <span className="min-w-0">
                      {shareBusy
                        ? "PDF ban rahi hai — WhatsApp ka share sheet khulega…"
                        : savePicBusy
                        ? "Photo ban rahi hai — save hone par gallery khulegi…"
                        : docxBusy
                        ? "Word file ban rahi hai…"
                        : "PDF file ban rahi hai — thori dair lag sakti hai…"}
                    </span>
                  </div>
                )}
              </div>
              <div className="relative flex-1 min-h-0 flex flex-col">
                <VisionPill state={vision.state} issues={vision.issues} />
                {/* THE BIG FRIENDLY TIP (user mandate) — shown once per
                    document the first time it opens, gone again in five
                    seconds. Positioned without any transform (a transform
                    here fought the pop-in animation and slid the banner
                    half off the phone screen). */}
                {inspectorTip && headerCitationsOpen !== "viewer" && (
                  <div
                    role="status"
                    className="absolute z-30 inset-x-2 mx-auto top-2 max-w-md rounded-2xl border-2 border-emerald-300 bg-emerald-50 shadow-lg px-4 py-3 animate-pop-in"
                  >
                    <div className="flex items-start gap-2.5">
                      <Bell className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                      <p className="flex-1 min-w-0 text-[13.5px] font-bold text-emerald-900 leading-snug">
                        Document khul gaya — upar diye gaye buttons se WhatsApp, Gallery ya PDF lein.
                      </p>
                      <button
                        onClick={dismissInspectorTip}
                        className="shrink-0 w-10 h-10 rounded-lg flex items-center justify-center text-emerald-700 hover:text-emerald-900 hover:bg-emerald-100 transition"
                        title="Samajh aa gaya"
                        aria-label="Band karein"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
                {sending && (
                  <div
                    className="absolute inset-0 z-20 bg-white/60 animate-pulse flex items-center justify-center pointer-events-none"
                    aria-hidden="true"
                  >
                    <span className="px-4 py-2 rounded-full bg-zinc-900/85 text-white text-[13px] font-bold">
                      A4 safha naye siray se tayyar ho raha hai…
                    </span>
                  </div>
                )}
                <A4Preview
                  ref={previewRef}
                  artifact={htmlArtifact}
                  busy={sending}
                  markMode={markMode}
                  marks={marks}
                  onEdit={() => {
                    // The pane (z-55) sits above PaperSheet (z-50) — close
                    // the pane first or the artifact view opens INVISIBLE
                    // underneath it. #95: an edit intent opens the editor
                    // DIRECTLY — no view-then-edit-again second tap.
                    setDocPaneOpen(false);
                    setPaperOpenInEdit(true);
                    setPaperOpen(true);
                  }}
                  onToggleMarks={() => setMarkMode((v) => !v)}
                  onAddMark={addMark}
                  onRemoveMark={removeMark}
                  onVersionChange={(v) => {
                    if (!session) return;
                    const sid = session.id;
                    selectDocumentVersion(sid, v)
                      .then((next) => {
                        // #51: the switched version applies only when THIS
                        // chat is still on screen — a version fetch resolving
                        // after a quick chat switch used to swap the chat.
                        setSession((cur) => (cur?.id === sid ? next : cur));
                        saveLocalChat(next);
                      })
                      .catch(() =>
                        setError("Woh version nahi khula — thori dair baad dobara koshish karein.")
                      );
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* THE CAPTURE ENGINE — the offscreen A4 renderer the vision QA and
          the instant PDF always use, whatever is open on screen. */}
      <A4CaptureHost ref={captureRef} artifact={htmlArtifact} />

      {/* THE EDGE ARROW (#65 retune): ONE toggle for the doc viewer,
          pinned to the right edge at the vertical center, on EVERY device
          for as long as a document exists. The viewer itself now rises
          from the CENTER of the screen; the arrow stays the fixed,
          always-findable handle — closed, the chevron points left (pull
          the document out); open, it points right (put it away). It sits
          ABOVE the open viewer, so it can never be lost behind it. */}
      {htmlArtifact && (
        <button
          onClick={() => setDocPaneOpen((v) => !v)}
          aria-expanded={docPaneOpen}
          aria-label={docPaneOpen ? "Document band karein" : "Document center mein kholein"}
          title={docPaneOpen ? "Document band karein" : "Document center mein kholein"}
          className="fixed right-0 top-1/2 -translate-y-1/2 z-[56] h-16 w-7 rounded-l-xl border border-r-0 border-zinc-300 bg-white/95 shadow-lg flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-white transition animate-fade-in"
        >
          {docPaneOpen ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
      )}

      {/* Overlays */}
      <CameraOverlay
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />
      {recallView && (
        <PaperSheet
          session={recallView}
          composing={false}
          pages={recallPages}
          onPagesChange={setRecallPages}
          onClose={() => setRecallView(null)}
          onArtifactSaved={setRecallView}
        />
      )}
      {paperOpen && session && hasArtifact && (
        <PaperSheet
          session={session}
          composing={false}
          pages={pages}
          onPagesChange={setPages}
          startInEdit={paperOpenInEdit}
          onClose={() => {
            setPaperOpen(false);
            setPaperOpenInEdit(false);
          }}
          onMakeMain={async (version) => {
            const sid = session.id;
            const next = await selectPaperVersion(sid, version);
            // #51: the switched paper applies only when THIS chat is still
            // on screen (the same law as the version chips).
            setSession((cur) => (cur?.id === sid ? next : cur));
          }}
          onArtifactSaved={(next) => {
            // THE IN-APP EDITOR's save door (#67): the edited sheet replaces
            // the live session only when THIS chat is still on screen — the
            // same ownership law as the version swap above.
            setSession((cur) => (cur?.id === next.id ? next : cur));
          }}
        />
      )}
      {turnOwned && sending && !optimistic && !optimisticImage && !optimisticFiles && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-4 py-2 rounded-full bg-zinc-900/90 text-white text-[13px] font-medium shadow-lg animate-pop-in max-w-[92vw]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span className="min-w-0 truncate">
            {workingPhrase(false)}
            {elapsed > 0 ? ` · ${elapsed}s` : ""}
          </span>
          <button
            onClick={cancelSend}
            className="shrink-0 min-h-[36px] px-3.5 rounded-full border border-white/40 text-white hover:bg-white/15 text-[12px] font-bold transition"
            title="Yeh kaam rokein"
          >
            Rokein
          </button>
        </div>
      )}

      {/* THE IN-APP NOTIFICATION (the spec's channel 2): a sleek toast when
          the app is being looked at; the NATIVE notification handled the
          hidden-tab case in the landing block.

          CHUNK 4 — THE PIN-TOAST LAW: while Mark mode is on, the toast
          moves to the BOTTOM slot (safe-area aware). The mark-mode bar's
          [Done] button lives at the pane's top edge; a top toast sat
          directly on it (z-[80] over the pane's z-[55]) and clumsy thumbs
          pressed "the toast" instead of Done. At the bottom it can never
          cover a control that matters. */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed left-1/2 -translate-x-1/2 z-[80] flex items-center gap-2 max-w-[92vw] px-4 py-2.5 rounded-full bg-zinc-900/92 text-white text-[13px] font-bold shadow-xl animate-pop-in ${
            markMode ? "" : "top-3"
          }`}
          style={
            markMode
              ? { bottom: "calc(0.75rem + env(safe-area-inset-bottom))" }
              : undefined
          }
        >
          <Bell className="w-4 h-4 shrink-0 text-emerald-300" />
          <span className="min-w-0 truncate">{toast}</span>
          <button
            onClick={() => setToast(null)}
            className="shrink-0 w-7 h-7 -mr-1 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition"
            title="Band karein"
            aria-label="Notification band karein"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* THE POP-UP QUESTION MODAL (the spec's Step 2): ONE question at a
          time; "Generate Now with Current Info" is the skip valve; when the
          document lands this card MORPHS into the glowing line that merges
          into the chat (lib/morph.ts). */}
      <TemplateQuestionModal
        open={!!questionModal}
        template={questionModal?.template || null}
        questions={questionModal?.questions || []}
        prefilled={questionModal?.prefilled || []}
        busy={sending}
        statusPhrase={sending ? workingPhrase(false) : null}
        cardRef={modalCardRef}
        onSubmit={submitQuestions}
        onClose={closeQuestionModal}
      />

      {/* (#56) THE CLAIM STRIP IS GONE with the whole auth stack — no
          login offer, no cloud chip; the library is local and the
          cross-device story is the Settings Backup file. */}

      {/* MY SAVED DOCUMENTS — the panel and the full viewer (view / re-share
          / re-download any past document, no file manager involved). */}
      <SavedDocsPanel
        open={savedOpen}
        onClose={() => setSavedOpen(false)}
        onOpenDoc={(row) => {
          setSavedViewer(row);
          setSavedOpen(false);
        }}
        onShare={(row) => {
          setSavedViewer(row);
          setSavedOpen(false);
          window.setTimeout(() => void savedShare(), 600);
        }}
      />

      {/* SETTINGS — profile + Bring your Own Key (one calm home). The model
          pickers ride along as the Advanced section (jargon-sweep chunk). */}
      {/* THE MODEL SELECTOR SHEET (#96): both brains, honest trade-offs,
          persisted through the SAME stores Settings uses. */}
      <ModelPickerSheet
        open={modelPickerOpen}
        chatModel={chatModel}
        paperModel={paperModel}
        voiceModel={voiceModel}
        thinkingLevel={thinkingLevel}
        onPickChat={(id) => {
          setChatModelState(id);
          setChatModel(id);
        }}
        onPickPaper={(id) => {
          setPaperModelState(id);
          setPaperModel(id);
        }}
        onPickVoice={(id) => {
          setVoiceModelState(id);
          setVoiceModel(id);
        }}
        onPickThinking={(id) => {
          setThinkingLevelState(id);
          setThinkingLevel(id);
        }}
        onClose={() => setModelPickerOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsInitialTab}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsInitialTab(undefined);
        }}
        onRedoProfile={handleRedoProfile}
        chatModel={chatModel}
        paperModel={paperModel}
        voiceModel={voiceModel}
        thinkingLevel={thinkingLevel}
        voiceShowThoughts={voiceShowThoughts}
        voiceSmartArgue={voiceSmartArgue}
        onChatModelChange={(id) => {
          setChatModelState(id);
          setChatModel(id);
        }}
        onPaperModelChange={(id) => {
          setPaperModelState(id);
          setPaperModel(id);
        }}
        onVoiceModelChange={(id) => {
          setVoiceModelState(id);
          setVoiceModel(id);
        }}
        onThinkingLevelChange={(id) => {
          setThinkingLevelState(id);
          setThinkingLevel(id);
        }}
        onVoiceShowThoughtsChange={(on) => {
          setVoiceShowThoughtsState(on);
          setVoiceShowThoughts(on);
        }}
        onVoiceSmartArgueChange={(on) => {
          setVoiceSmartArgueState(on);
          setVoiceSmartArgue(on);
        }}
        memoryProfile={teacherMemory}
        memoryCurrent={currentIntake}
        onMemoryChanged={(p) => setTeacherMemory(p)}
        authUser={googleAccount.user}
        authBusy={googleAccount.authBusy}
        authError={googleAccount.authError}
        cloudSyncing={googleAccount.cloudSyncing}
        cloudPapersCount={googleAccount.cloudPapersCount}
        lastSyncedAt={googleAccount.lastSyncedAt}
        onGoogleSignIn={() => void googleAccount.signIn()}
        onGoogleSignOut={() => void googleAccount.signOut()}
        onSyncCloud={() => void googleAccount.refreshCloud()}
        onProfileCloudSync={(partial) => void googleAccount.syncProfileToCloud(partial)}
      />

      {/* THE ONE VOICE DOOR (#81) — the call lives in the floating bubble
          above the composer (see QuillLive above); the old full-screen
          call room is GONE by mandate. */}

      {/* THE FIRST MEETING, FIRST TIME = THE FULL-SCREEN TAKEOVER (#74): the
          researched big-company pattern — nothing behind the wizard, one
          question per screen, the progress bar honest, back and skip both
          live. The redo door below keeps its floating sheet. */}
      {!onboardingRedo && onboardingChecked && onboardingQ && (
        <OnboardingFlow
          initialQuestion={onboardingQ}
          onDone={handleOnboardingDone}
          onSkip={handleOnboardingSkip}
        />
      )}

      {/* THE FIRST MEETING, REDO MODE (#72): the settings door re-opens the
          wizard as a floating sheet over whatever was on screen — the
          teacher fixes their profile without losing their place. */}
      {onboardingRedo && onboardingQ && (
        <OnboardingFlow
          floating
          initialQuestion={onboardingQ}
          onDone={handleOnboardingDone}
          onSkip={handleOnboardingSkip}
        />
      )}

      {/* THE PLAIN-LANGUAGE GUIDE (#71): one-tap from the sidebar's third
          section — four big steps, Roman Urdu, zero jargon. */}
      {helpOpen && <HelpSheet onClose={() => setHelpOpen(false)} />}
      {savedViewer && (
        <A4CaptureHost ref={savedCaptureRef} artifact={savedViewer.artifact} />
      )}
      {savedViewer && (
        <div
          className="fixed inset-0 z-[65] bg-zinc-200/97 backdrop-blur-sm flex flex-col items-center"
          role="dialog"
          aria-label="Saved document viewer"
        >
          <div className="w-full lg:max-w-[820px] lg:my-3 lg:rounded-2xl lg:overflow-hidden lg:shadow-2xl h-full flex flex-col bg-zinc-200">
            <div className="h-14 shrink-0 flex items-center gap-2 px-3 bg-white border-b border-zinc-200">
              <button
                onClick={() => setSavedViewer(null)}
                className="w-11 h-11 rounded-lg flex items-center justify-center text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100 transition"
                title="Wapas list par jayein"
                aria-label="Saved document band karein"
              >
                <X className="w-5 h-5" />
              </button>
              <span className="text-[15px] font-bold text-zinc-900 truncate min-w-0 flex-1">
                {savedViewer.artifact.title || savedViewer.chatTitle || "Document"}
              </span>
              <span className="shrink-0 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-600 text-[11.5px] font-bold px-2.5 py-1">
                Doc {String(savedViewer.artifact.doc_id).replace(/^doc_/, "")} · v
                {savedViewer.artifact.current}
              </span>
            </div>
            <div className="flex-1 min-h-0 flex flex-col">
              <A4Preview
                ref={savedPreviewRef}
                artifact={savedViewer.artifact}
                busy={false}
              />
            </div>
            <div className="shrink-0 bg-white border-t border-zinc-200 px-3 py-2.5 flex items-center gap-2">
              <button
                onClick={() => void savedShare()}
                disabled={savedBusy}
                className="flex-1 min-w-0 h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white text-[13.5px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                title="WhatsApp par bhejein — asli PDF file"
              >
                {savedBusy ? (
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                ) : (
                  <MessageCircle className="w-4 h-4" />
                )}
                WhatsApp
              </button>
              <button
                onClick={() => void savedPicture()}
                disabled={savedBusy}
                className="shrink-0 h-11 px-3.5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[13px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                title="Photo save karein — gallery mein chali jayegi"
              >
                {savedBusy ? (
                  <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin" />
                ) : (
                  <ImageDown className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Photo</span>
              </button>
              <button
                onClick={() => void savedDocx()}
                disabled={savedBusy}
                className="shrink-0 h-11 px-3.5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[13px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                title="Word (.docx) file save karein"
              >
                {savedBusy ? (
                  <span className="w-4 h-4 border-2 border-zinc-300 border-t-zinc-700 rounded-full animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Word</span>
              </button>
              <button
                onClick={() => void savedDownload()}
                disabled={savedBusy}
                className="shrink-0 h-11 px-3.5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[13px] font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                title="PDF dobara download karein"
              >
                <FileDown className="w-4 h-4" />
                <span className="hidden sm:inline">PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {zoomImg && (
        <div
          className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Photo Preview"
          onClick={() => setZoomImg(null)}
        >
          <div className="w-full max-w-3xl flex justify-end mb-3">
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="min-h-[44px] px-4 rounded-xl bg-white text-zinc-900 font-bold text-[14px] flex items-center gap-1.5 shadow-lg hover:bg-zinc-100 transition cursor-pointer"
              aria-label="Photo band karein"
            >
              <X className="w-4 h-4" />
              Band karein
            </button>
          </div>
          <img
            src={zoomImg}
            alt="Bari photo preview"
            className="max-w-full max-h-[82vh] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
    </AppErrorBoundary>
  );
}
