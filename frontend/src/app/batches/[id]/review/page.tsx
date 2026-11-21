"use client";

import { useState, useEffect, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ZoomIn,
  ZoomOut,
  Maximize2,
  FileText,
  FileCheck,
  Save,
  Download,
  Database,
  Sparkles,
  Info,
  Terminal,
  ExternalLink,
  HardDriveUpload,
  BookOpen,
  Ban,
  RotateCcw,
  ScanSearch,
  BrainCircuit,
} from "lucide-react";
import {
  fetchBatch,
  fetchPageExtraction,
  updateFieldCorrection,
  startExtractStream,
  cancelJob,
  fetchHealth,
  approveBatch,
  generateBatchPdf,
  storageUrl,
  downloadBatchPdf,
  saveBatchPdfToDrive,
  detectFormat,
  fetchBatchExtractions,
} from "@/lib/api";
import { BackendImage } from "@/components/BackendImage";
import type { BackendHealth, ModelOption, FormatSuggestion } from "@/lib/api";
import LiveOcrConsole from "@/components/LiveOcrConsole";
import { UncertainText, UncertaintyPanel } from "@/components/UncertaintyLayer";
import GoogleDocsPanel from "@/components/GoogleDocsPanel";
import PaperPreview from "@/components/PaperPreview";
import SaveFormatCard from "@/components/chat/SaveFormatCard";
import { Batch, DocumentPage, ExamPaperExtraction, UncertaintyItem, ValidationIssue, CertaintyReport } from "@/lib/types";
import LegacyHeader from "@/components/chat/LegacyHeader";
import LegacyFooter from "@/components/chat/LegacyFooter";

/**
 * Fallback roster — mirrors the backend MODEL_REGISTRY (ai.google.dev roster,
 * researched). Normally the live list arrives from /api/health.
 * There is no bare gemini-3.1-flash text model — the 3.1 Flash tier ships as
 * -flash-lite. 2.5 models use thinking budgets (handled server-side).
 */
const FALLBACK_MODELS: ModelOption[] = [
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", status: "stable", note: "Newest Flash engine" },
  { id: "gemini-3.7-flash", label: "Gemini 3.7 Flash", status: "stable", note: "Production Flash engine — recommended" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", status: "stable", note: "" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", status: "stable", note: "" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", status: "stable", note: "" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", status: "stable", note: "3.1 Flash tier (no bare 3.1-flash exists)" },
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro (preview)", status: "preview", note: "Highest capability Pro tier" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", status: "stable", note: "Legacy — thinking via budget" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", status: "stable", note: "Legacy lite — thinking via budget" },
  { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", status: "stable", note: "Legacy Pro — thinking via budget" },
];

function modelLabel(m: ModelOption): string {
  return m.note ? `${m.id} — ${m.note}` : m.id;
}

/** THE APPROVED TRANSCRIPTION TEXT (P1): one page's extraction flattened
 *  into plain text — header lines, section titles + instructions, question
 *  texts with their marks. The format copier's detect endpoint reads THIS. */
function extractionToText(sd: ExamPaperExtraction | null | undefined): string {
  if (!sd) return "";
  const lines: string[] = [];
  const h = sd.header || ({} as ExamPaperExtraction["header"]);
  if (h.institution_name_verbatim) lines.push(String(h.institution_name_verbatim));
  if (h.exam_title) lines.push(String(h.exam_title));
  if (h.class_or_grade) lines.push(String(h.class_or_grade));
  if (h.subject_name) lines.push(String(h.subject_name));
  if (typeof h.total_marks === "number") lines.push(`Total marks: ${h.total_marks}`);
  for (const sec of sd.sections || []) {
    if (sec.section_title) lines.push(String(sec.section_title));
    if (sec.section_instructions) lines.push(String(sec.section_instructions));
    for (const it of sec.items || []) {
      const marks =
        typeof it.assigned_marks === "number" ? ` (${it.assigned_marks} marks)` : "";
      if (it.question_text_verbatim) lines.push(`${it.question_text_verbatim}${marks}`);
    }
  }
  return lines.join("\n");
}

/** PYTHON CERTAINTY (SURITY) REPORT panel — renders the deterministic
 *  0-100 score with its evidence factor breakdown. This is the app's OWN
 *  measurement (backend Python tooling), deliberately separate from the
 *  model's self-assessed confidence chips. */
/** WORD SURITY METER — one segment per word of the question text, colored by
 *  the model's per-word confidence (word_confidence[]). Emerald = certain ink
 *  (≥0.95), amber = judgment call (0.75-0.95), red = doubtful (<0.75, the word
 *  also appears in uncertainties[]). Hover a segment for the word + score. */
function WordSurityMeter({ text, conf }: { text: string; conf?: number[] | null }) {
  const words = (text || "").split(/\s+/).filter(Boolean);
  if (!words.length || !conf || conf.length === 0) return null;
  const color = (c: number) => (c >= 0.95 ? "bg-emerald-500" : c >= 0.75 ? "bg-amber-400" : "bg-red-500");
  return (
    <div className="flex flex-wrap items-center gap-1" dir="auto">
      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">surity</span>
      {words.map((w, i) => {
        const c = typeof conf[i] === "number" ? conf[i] : null;
        return (
          <span
            key={i}
            title={`${w} — ${c != null ? `${Math.round(c * 100)}% sure` : "unscored"}`}
            className={`inline-block h-1.5 rounded-full ${c != null ? color(c) : "bg-slate-300"}`}
            style={{ width: `${Math.max(6, Math.min(28, 6 + w.length * 2))}px` }}
          />
        );
      })}
    </div>
  );
}

function CertaintyPanel({ score, report }: { score: number; report?: CertaintyReport | null }) {
  const band = report?.band ?? (score >= 85 ? "high" : score >= 65 ? "medium" : "low");
  const bandCls =
    band === "high"
      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
      : band === "medium"
        ? "border-amber-300 bg-amber-50 text-amber-900"
        : "border-red-300 bg-red-50 text-red-900";
  const barCls = band === "high" ? "bg-emerald-600" : band === "medium" ? "bg-amber-500" : "bg-red-600";
  const factors = report?.factors ?? [];
  return (
    <div className={`rounded-lg border p-3 space-y-2 ${bandCls}`} data-testid="certainty-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5">
          <BrainCircuit className="w-3.5 h-3.5" />
          Python Certainty (Surity) Report — deterministic, computed by the app itself
        </span>
        <span className="text-xs font-bold tabular-nums">{Math.round(score)}/100 · {band.toUpperCase()}</span>
      </div>
      {/* Score bar */}
      <div className="h-1.5 w-full rounded-full bg-black/10 overflow-hidden">
        <div className={`h-full rounded-full ${barCls}`} style={{ width: `${Math.max(2, Math.min(100, score))}%` }} />
      </div>
      <p className="text-[11px] leading-snug opacity-80">
        Computed by Python tooling (never the model) from validator issues, review flags, per-word
        uncertainty confidences, item confidence bands and how many mistakes the AI audit round had to fix.
      </p>
      {factors.length > 0 && (
        <ul className="space-y-1 max-h-48 overflow-y-auto pr-1">
          {factors.map((f, i) => (
            <li key={i} className="text-[11px] flex items-start gap-2">
              <span
                className={`font-bold tabular-nums flex-shrink-0 ${f.penalty < 0 ? "text-emerald-700" : "text-red-700"}`}
              >
                {f.penalty < 0 ? "+" : "−"}
                {Math.abs(f.penalty)}
              </span>
              <span>
                <span className="font-semibold font-mono">{f.factor}</span>
                {typeof f.count === "number" && f.count > 0 ? ` ×${f.count}` : ""}
                {f.note ? ` — ${f.note}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function BatchReviewPage() {
  const params = useParams();
  const router = useRouter();
  const batchId = params.id as string;

  const [batch, setBatch] = useState<Batch | null>(null);
  const [selectedPageIndex, setSelectedPageIndex] = useState(0);
  const [pageExtraction, setPageExtraction] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  // USER CANCEL: true from the moment the cancel POST goes out until the
  // console reports the terminal 'cancelled' event (or an error/completion).
  const [cancelRequested, setCancelRequested] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [viewProcessed, setViewProcessed] = useState(true);
  const [activeTab, setActiveTab] = useState<"review" | "audit">("review");
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  // Neutral (non-red) informational banner — used for cancel confirmations
  // and guidance like "change the model, then Extract to resume".
  const [notice, setNotice] = useState<string | null>(null);
  // RUN OCR AGAIN (completed batches): two-step confirm — the first click
  // only ARMS the action; nothing is sent until the user confirms. No page
  // is ever re-extracted behind the user's back.
  const [rerunArmed, setRerunArmed] = useState(false);

  // Transparent job stream + honest engine health
  const [jobId, setJobId] = useState<string | null>(null);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [extractError, setExtractError] = useState<string | null>(null);
  // BATCH LOAD FAILURE: a 404/network failure while fetching the batch (e.g.
  // the batch lived on a serverless instance that a redeploy replaced —
  // per-instance storage) must NEVER hang the page on an eternal spinner;
  // the honest state is an error panel with a way back to the batches list.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Per-run engine selection ("" = engine default from deployment settings)
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [selectedThinking, setSelectedThinking] = useState<string>("");
  // HYPER-THINK MODE (manual toggle, never automatic): excessive integral
  // reasoning + more python tool calls + deep audit + python certainty score.
  // The engine forces thinking=high when this is on.
  const [hyperMode, setHyperMode] = useState(false);

  // Uncertainty highlight sync (image ↔ doc) + Google Docs export modal
  const [activeUid, setActiveUid] = useState<string | null>(null);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);

  // Save-PDF-to-Google-Drive action (A4 pages, backend-enforced)
  const [savingPdfToDrive, setSavingPdfToDrive] = useState(false);
  const [driveSaved, setDriveSaved] = useState<{ name: string; url: string; page_size?: string } | null>(null);

  // Field editing modal / state
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [originalValue, setOriginalValue] = useState("");
  const [promoteToMemory, setPromoteToMemory] = useState(false);
  const [memoryCategory, setMemoryCategory] = useState("handwriting_confusion");
  // THE FORMAT COPIER (P1): after approve, the approved transcription rides
  // detectFormat({text}) — one dismissible offer to save this paper's
  // format. Once per batch (the ref never re-arms for the same id).
  const [formatOffer, setFormatOffer] = useState<FormatSuggestion | null>(null);
  const [formatDetecting, setFormatDetecting] = useState(false);
  const [formatDetectError, setFormatDetectError] = useState<string | null>(null);
  const formatOfferBatchRef = useRef<string | null>(null);

  useEffect(() => {
    loadBatch();
    // Restore the last extraction job for this batch — the console's
    // log-first logic renders it safely whether it finished or not.
    try {
      const lastJob = window.sessionStorage.getItem(`sonar:lastJob:${batchId}`);
      if (lastJob) setJobId(lastJob);
    } catch {
      // sessionStorage unavailable — console still works for this session
    }
    fetchHealth().then((h) => setHealth(h));
  }, [batchId]);

  useEffect(() => {
    if (batch && batch.pages.length > 0) {
      const page = batch.pages[selectedPageIndex];
      if (page) {
        loadPageExtraction(page.id);
      }
    }
  }, [batch, selectedPageIndex]);

  async function loadBatch() {
    setLoading(true);
    try {
      const b = await fetchBatch(batchId);
      setBatch(b);
      // Surface the honest failure story the backend saved (deadline hit,
      // engine error, or a user cancel) — after a reload the live console
      // banners are gone, but the reason should not silently vanish.
      if (b.status === "failed" && b.error_message) {
        if (b.error_message.startsWith("Cancelled by user")) {
          setNotice(
            `${b.error_message} Pick a different model above if needed — already-extracted pages are skipped on the next run.`
          );
        } else if (b.error_message.includes("capacity")) {
          // Deadline burned out inside the 503/429 retry loop = Google-side
          // overload, not the user's document. Say so in plain words.
          setExtractError(
            "Google's AI service is overloaded right now (503/429) — the engine kept retrying until this run's time budget ran out. Nothing is wrong with your document. Wait a few minutes, then Retry, or switch model in Settings."
          );
        } else {
          setExtractError(b.error_message);
        }
      }
    } catch (e: any) {
      console.error(e);
      setLoadError(
        `${e?.message || "This batch could not be loaded"} — it may no longer exist on the current server instance (server instances keep isolated storage, so batches do not survive a redeploy). Head back to the Batches list and create a new one.`
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadPageExtraction(pageId: string) {
    try {
      const ext = await fetchPageExtraction(batchId, pageId);
      setPageExtraction(ext);
    } catch (e) {
      setPageExtraction(null);
    }
  }

  async function handleDownloadPdf() {
    try {
      await downloadBatchPdf(batchId);
    } catch (e: any) {
      setExtractError(e?.message || "PDF download failed");
    }
  }

  async function handleSavePdfToDrive() {
    if (!batch) return;
    setSavingPdfToDrive(true);
    setDriveSaved(null);
    try {
      const r = await saveBatchPdfToDrive(batch.id);
      setDriveSaved({
        name: r.name || "paper.pdf",
        url: r.url || (r.file_id ? `https://drive.google.com/file/d/${r.file_id}/view` : ""),
        page_size: r.page_size,
      });
    } catch (e: any) {
      setExtractError(e?.message || "Failed to save PDF to Google Drive");
    } finally {
      setSavingPdfToDrive(false);
    }
  }

  async function handleStartExtraction(fresh = false, overrides?: { model?: string }) {
    setExtracting(true);
    setExtractError(null);
    setNotice(null);
    setRerunArmed(false);
    try {
      // MANUAL RETRY, never automatic: force-retry ONLY when the console
      // actually declared the previous run dead (extractError set) while the
      // backend still says "extracting" — the stuck-run rescue path. A fresh
      // "extracting" status without an error is a live run: the backend 409s
      // honestly so the user can Cancel it (console button) instead of this
      // page silently re-sending the whole batch behind their back. Pages
      // already extracted are always skipped — a retry resumes from saved
      // progress instead of paying twice. `fresh` (Run OCR again on a
      // completed batch) is the ONLY path that re-extracts and replaces.
      const forceRetry = !fresh && !!extractError;
      const started = await startExtractStream(batchId, {
        model: (overrides?.model ?? selectedModel) || undefined,
        thinkingLevel: selectedThinking || undefined,
        mode: hyperMode ? "hyper" : undefined,
        retry: forceRetry,
        fresh,
      });
      try {
        window.sessionStorage.setItem(`sonar:lastJob:${batchId}`, started.job_id);
      } catch {
        // sessionStorage unavailable — console still works for this session
      }
      setJobId(started.job_id);
      setConsoleOpen(true);
      // extracting stays true until the console reports completion/failure
    } catch (e: any) {
      setExtractError(e.message || "Extraction trigger failed");
      setExtracting(false);
    }
  }

  /** USER CANCEL: stop the running extraction — no further engine requests
   *  will be sent once the current call finishes. The user keeps every
   *  already-extracted page and can change the model, then Extract again. */
  async function handleCancelExtraction() {
    if (!jobId || cancelRequested) return;
    setCancelRequested(true);
    try {
      await cancelJob(jobId);
    } catch (e: any) {
      setCancelRequested(false);
      setNotice(e?.message || "Cancel failed — the run may have already finished.");
    }
  }

  function handleExtractionCancelled() {
    setExtracting(false);
    setCancelRequested(false);
    setNotice(
      "Run cancelled — every page extracted so far is saved. Change the model or thinking level above, then Extract to resume."
    );
    const pageIdBefore = batch?.pages[selectedPageIndex]?.id;
    (async () => {
      try {
        const b = await fetchBatch(batchId);
        setBatch(b);
        const page =
          b.pages.find((p) => p.id === pageIdBefore) ?? b.pages[selectedPageIndex];
        if (page) await loadPageExtraction(page.id);
      } catch (e) {
        console.error(e);
      }
    })();
  }

  async function handleExtractionComplete() {
    setExtracting(false);
    setCancelRequested(false);
    setSaveSuccessMsg("Extraction complete — fresh fields loaded for review.");
    setTimeout(() => setSaveSuccessMsg(null), 4000);
    const pageIdBefore = batch?.pages[selectedPageIndex]?.id;
    try {
      const b = await fetchBatch(batchId);
      setBatch(b);
      const page =
        b.pages.find((p) => p.id === pageIdBefore) ?? b.pages[selectedPageIndex];
      if (page) {
        await loadPageExtraction(page.id);
      }
    } catch (e) {
      console.error(e);
    }
  }

  function handleExtractionError(message: string) {
    setExtracting(false);
    setCancelRequested(false);
    setExtractError(message);
  }

  async function handleFieldSave(fieldPath: string, origVal: string, newVal: string) {
    if (!batch) return;
    const page = batch.pages[selectedPageIndex];
    try {
      await updateFieldCorrection(batch.id, page.id, {
        field_path: fieldPath,
        original_value: origVal,
        corrected_value: newVal,
        promoted_to_memory: promoteToMemory,
        memory_category: memoryCategory,
        memory_title: `Correction: ${origVal} -> ${newVal}`,
      });
      setSaveSuccessMsg("Correction saved & institutional rule updated!");
      setTimeout(() => setSaveSuccessMsg(null), 3000);
      setEditingPath(null);
      await loadPageExtraction(page.id);
    } catch (e: any) {
      alert("Failed to save correction: " + e.message);
    }
  }

  async function handleApprove() {
    if (!batch) return;
    try {
      await approveBatch(batch.id);
      await loadBatch();
      void offerSavedFormat(batch.id); // the copier's offer — never blocks
      alert("Batch successfully approved! You can now generate the Sindhi PDF.");
    } catch (e: any) {
      alert(e.message);
    }
  }

  /** THE FORMAT COPIER (P1): right after a batch is approved, every page's
   *  approved extraction is concatenated and rides detectFormat({text}) —
   *  one honest offer to keep this paper's format ("aik dafa format save
   *  karein"). Fire-and-forget with a loading line; a 422 carries the
   *  friendly Roman Urdu detail and surfaces verbatim, never a crash. */
  async function offerSavedFormat(batchId: string) {
    if (formatOfferBatchRef.current === batchId || formatDetecting) return;
    formatOfferBatchRef.current = batchId;
    setFormatDetectError(null);
    setFormatDetecting(true);
    try {
      const pages = await fetchBatchExtractions(batchId);
      const text = (pages || [])
        .map((p) => extractionToText(p.structured_data))
        .filter((t) => t.trim().length > 0)
        .join("\n\n");
      if (!text.trim()) {
        setFormatDetectError("Is batch mein approved text nahi mila — format detect nahi ho saka.");
        return;
      }
      const suggestion = await detectFormat({ text });
      setFormatOffer(suggestion);
    } catch (e: unknown) {
      setFormatDetectError(
        e instanceof Error && e.message
          ? e.message
          : "Format detect nahi ho saka — dobara koshish karein."
      );
    } finally {
      setFormatDetecting(false);
    }
  }

  async function handleGeneratePdf() {
    if (!batch) return;
    try {
      await generateBatchPdf(batch.id);
      await loadBatch();
      alert("Publication-grade Sindhi PDF generated successfully!");
    } catch (e: any) {
      alert(e.message);
    }
  }

  /** Cross-surface navigation: clicking a highlight on ONE surface brings the
   *  counterpart into view (image rect ↔ doc mark). */
  function handleSelectUncertainty(u: UncertaintyItem, source: "image" | "doc" | "list") {
    setActiveUid(u.id || null);
    if (!u.id) return;
    if (source !== "image" && Array.isArray(u.bbox) && u.bbox.length === 4) {
      document.getElementById(`unc-rect-${u.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      document.querySelector(`mark[data-uid="${u.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50">
        <LegacyHeader />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="py-16 px-4 max-w-xl mx-auto text-center space-y-4">
            <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
            <h1 className="text-base font-bold text-slate-800">Batch unavailable</h1>
            <p className="text-xs text-slate-600 leading-relaxed break-words">{loadError}</p>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition"
            >
              Back to Batches
            </Link>
          </div>
        </main>
        <LegacyFooter />
      </div>
    );
  }

  if (loading || !batch) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50">
        <LegacyHeader />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="py-20 text-center text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="w-5 h-5 animate-spin" />
            Loading review workspace...
          </div>
        </main>
        <LegacyFooter />
      </div>
    );
  }

  const currentPage = batch.pages[selectedPageIndex];
  const structuredData: ExamPaperExtraction | null = pageExtraction?.structured_data || null;
  const validationFlags: ValidationIssue[] = pageExtraction?.validation_flags || [];
  const uncertainties: UncertaintyItem[] = Array.isArray(structuredData?.uncertainties)
    ? structuredData.uncertainties
    : [];

  const extractButtonLabel = health
    ? health.gemini_configured
      ? `Extract with ${health.gemini_model} (thinking ${health.thinking_level}${health.code_execution ? " + code execution" : ""})`
      : "Extract with local fallback VLM (no Gemini key)"
    : "Extract (engine status unknown)";

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <LegacyHeader />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="space-y-4">
      {/* Top Breadcrumb & Workflow Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/dashboard"
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 transition flex-shrink-0"
            aria-label="Back to batches"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-base font-bold text-slate-900 break-words min-w-0">{batch.title}</h1>
              <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                {batch.status}
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-medium border max-w-[280px] truncate ${
                  health
                    ? health.gemini_configured
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-amber-50 text-amber-800 border-amber-300"
                    : "bg-slate-100 text-slate-600 border-slate-200"
                }`}
                title={health ? health.active_engine : "engine status unknown"}
              >
                {health ? health.active_engine : "engine status unknown"}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Reviewing Page {selectedPageIndex + 1} of {batch.total_pages} &bull;{" "}
              {currentPage?.original_filename}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={() => setGoogleOpen(true)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 flex items-center gap-1.5 shadow-sm transition"
            title="Send this document to Google Docs (uncertainty highlights preserved)"
          >
            <ExternalLink className="w-4 h-4 text-emerald-600" />
            Google Docs
          </button>

          <button
            onClick={() => setPaperOpen(true)}
            className="px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 flex items-center gap-1.5 shadow-sm transition"
            title="Preview the board-style HTML/CSS question paper (questions only, print-ready A4)"
          >
            <BookOpen className="w-4 h-4 text-emerald-600" />
            Paper Preview
          </button>

          {/* FAILED batches keep the extraction UI visible: the user must be
              able to change the model/thinking level and manually retry
              (resume from saved pages) — hiding it after a failure or cancel
              was exactly the dead end this flow had. COMPLETED batches
              (needs_review / approved / pdf_generated) get the same selectors
              plus RUN OCR AGAIN: an explicit, confirmed, one-click MANUAL
              re-extraction that replaces the stored results (never automatic,
              never silently re-sent). */}
          {["preprocessed", "ordering_confirmed", "failed", "needs_review", "approved", "pdf_generated"].includes(batch.status) ? (
            <>
              {/* Per-run engine selection: model + thinking level */}
              <div
                className="hidden md:flex items-center gap-1.5 mr-1"
                aria-label="Engine selection"
              >
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  disabled={extracting}
                  title={`Model (engine default: ${health?.gemini_model ?? "deployment setting"})`}
                  aria-label="Model selection"
                  className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-2 py-1.5 shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50 max-w-[150px]"
                >
                  <option value="">
                    Model: default{health?.gemini_model ? ` (${health.gemini_model})` : ""}
                  </option>
                  {(health?.available_models ?? FALLBACK_MODELS).map((m) => (
                    <option key={m.id} value={m.id}>
                      {modelLabel(m)}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedThinking}
                  onChange={(e) => setSelectedThinking(e.target.value)}
                  disabled={extracting}
                  title={`Thinking level (engine default: ${health?.thinking_level ?? "deployment setting"})`}
                  aria-label="Thinking level selection"
                  className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-2 py-1.5 shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
                >
                  <option value="">
                    Thinking: default{health?.thinking_level ? ` (${health.thinking_level})` : ""}
                  </option>
                  {(health?.available_thinking_levels ?? ["low", "medium", "high"]).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              {/* Compact selectors for mobile — stacked under the button row */}
              <div className="flex md:hidden items-center gap-1.5">
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  disabled={extracting}
                  aria-label="Model selection"
                  className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-1.5 py-1.5 shadow-sm disabled:opacity-50 max-w-[120px]"
                >
                  <option value="">Model: default</option>
                  {(health?.available_models ?? FALLBACK_MODELS).map((m) => (
                    <option key={m.id} value={m.id}>
                      {modelLabel(m)}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedThinking}
                  onChange={(e) => setSelectedThinking(e.target.value)}
                  disabled={extracting}
                  aria-label="Thinking level selection"
                  className="text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-lg px-1.5 py-1.5 shadow-sm disabled:opacity-50"
                >
                  <option value="">Thinking: default</option>
                  {(health?.available_thinking_levels ?? ["low", "medium", "high"]).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              {/* HYPER-THINK MODE — one manual toggle for every breakpoint.
                  Commands the engine to think integrally (thinking forced to
                  high), make MORE python tool calls (6 code rounds / 20
                  crops + a mandatory crop-verification round), run a
                  deep-thinking audit, and compute a python certainty
                  (surity) score. Slower by design — user's call, never
                  automatic. */}
              <button
                type="button"
                onClick={() => setHyperMode((v) => !v)}
                disabled={extracting}
                aria-pressed={hyperMode}
                title="HYPER-THINK mode: excessive integral reasoning (thinking forced to high), more Python tool calls (6 code rounds / 20 crops + mandatory crop verification), deep-thinking audit round, and a Python-computed certainty (surity) score. Slower and heavier — use for hard pages."
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 shadow-sm transition disabled:opacity-50 ${
                  hyperMode
                    ? "border-violet-500 bg-violet-600 text-white hover:bg-violet-700"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <BrainCircuit className="w-4 h-4" />
                Hyper-Think
              </button>
              {!["needs_review", "approved", "pdf_generated"].includes(batch.status) ? (
                <button
                  onClick={() => handleStartExtraction()}
                  disabled={extracting}
                  className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-sm transition disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4" />
                  {extracting ? "Extracting — see AI Pipeline Console…" : extractButtonLabel}
                </button>
              ) : (
                /* RUN OCR AGAIN on a completed batch — two-step confirm:
                   the first click only arms; nothing is re-sent until the
                   user explicitly confirms the replacement. */
                !rerunArmed ? (
                  <button
                    onClick={() => {
                      setRerunArmed(true);
                      setNotice(
                        "Run OCR again: every page will be re-extracted (with a fresh audit round) and the CURRENT results replaced. Pick the model above first if you want a different engine."
                      );
                    }}
                    disabled={extracting}
                    className="px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-800 flex items-center gap-1.5 shadow-sm transition disabled:opacity-50"
                    title="Re-run OCR on every page with the selected model — replaces the current results after confirmation"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Run OCR again
                  </button>
                ) : (
                  <span className="flex items-center gap-1.5" role="group" aria-label="Confirm re-run">
                    <span className="hidden lg:inline text-[11px] font-medium text-amber-800 max-w-[190px]">
                      Re-extract all pages & replace results?
                    </span>
                    <button
                      onClick={() => handleStartExtraction(true)}
                      className="px-3 py-1.5 text-xs font-bold rounded-lg bg-red-600 hover:bg-red-700 text-white flex items-center gap-1.5 shadow-sm transition"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Confirm re-run
                    </button>
                    <button
                      onClick={() => {
                        setRerunArmed(false);
                        setNotice(null);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-600 shadow-sm transition"
                    >
                      Keep current
                    </button>
                  </span>
                )
              )}
              {/* USER CANCEL — only while a run this page started is live.
                  Stops the run after the current engine call; nothing is
                  re-sent automatically afterwards. */}
              {extracting && jobId && (
                <button
                  onClick={handleCancelExtraction}
                  disabled={cancelRequested}
                  title="Stop this run — no further requests will be sent. Already-extracted pages are kept; change the model, then Extract again."
                  aria-label="Cancel the running extraction"
                  className="px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-red-300 bg-white hover:bg-red-50 text-red-700 flex items-center gap-1.5 shadow-sm transition disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Ban className="w-4 h-4" />
                  {cancelRequested ? "Cancelling…" : "Cancel run"}
                </button>
              )}
            </>
          ) : null}

          {batch.status === "needs_review" && (
            <button
              onClick={handleApprove}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 shadow-sm transition"
            >
              <FileCheck className="w-4 h-4" />
              Approve Document Batch
            </button>
          )}

          {(batch.status === "approved" || batch.status === "pdf_generated") && (
            <button
              onClick={handleGeneratePdf}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 shadow-sm transition"
            >
              <FileText className="w-4 h-4" />
              {batch.status === "pdf_generated" ? "Re-generate PDF" : "Generate Sindhi PDF"}
            </button>
          )}

          {batch.status === "pdf_generated" && (
            <>
              <button
                onClick={handleDownloadPdf}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 shadow-sm transition"
              >
                <Download className="w-4 h-4" />
                Download PDF
              </button>
              <button
                onClick={handleSavePdfToDrive}
                disabled={savingPdfToDrive}
                title="Regenerate the A4 PDF and save it to the connected Google Drive"
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-sm transition disabled:opacity-50"
              >
                <HardDriveUpload className="w-4 h-4" />
                {savingPdfToDrive ? "Saving to Drive…" : "Save PDF to Drive"}
              </button>
            </>
          )}
        </div>
      </div>

      {saveSuccessMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{saveSuccessMsg}</span>
        </div>
      )}

      {driveSaved && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-bold">PDF saved to Google Drive</span> —{" "}
            <span className="break-words">{driveSaved.name}</span>
            {driveSaved.page_size && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                {driveSaved.page_size}
              </span>
            )}
            {driveSaved.url && (
              <a
                href={driveSaved.url}
                target="_blank"
                rel="noreferrer"
                className="ml-2 inline-flex items-center gap-0.5 font-semibold text-emerald-700 hover:text-emerald-800"
              >
                Open in Drive <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <button
            onClick={() => setDriveSaved(null)}
            className="ml-auto text-emerald-600 hover:text-emerald-800 font-bold px-1"
            aria-label="Dismiss"
          >
            &times;
          </button>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-300 text-slate-700 text-xs flex items-start gap-2" role="status">
          <Info className="w-4 h-4 flex-shrink-0 mt-0.5 text-slate-500" />
          <span className="min-w-0 break-words">{notice}</span>
          <button
            onClick={() => setNotice(null)}
            className="ml-auto text-slate-400 hover:text-slate-700 font-bold px-1"
            aria-label="Dismiss notice"
          >
            &times;
          </button>
        </div>
      )}

      {/* THE FORMAT COPIER (P1): after approval, one offer to keep this
          paper's format — the honest loading line, then the save card. */}
      {formatDetecting && (
        <div
          className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 text-xs flex items-center gap-2"
          role="status"
        >
          <RefreshCw className="w-4 h-4 animate-spin flex-shrink-0" />
          <span>Format parh rahe hain...</span>
        </div>
      )}
      {!formatDetecting && formatDetectError && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
          <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span className="min-w-0 break-words">{formatDetectError}</span>
          <button
            onClick={() => setFormatDetectError(null)}
            className="ml-auto text-amber-500 hover:text-amber-800 font-bold px-1"
            aria-label="Dismiss"
          >
            &times;
          </button>
        </div>
      )}
      {!formatDetecting && formatOffer && (
        <SaveFormatCard suggestion={formatOffer} onDismiss={() => setFormatOffer(null)} />
      )}

      {extractError && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-bold">Extraction error: </span>
            <span className="break-words">{extractError}</span>
            {/* CAPACITY-STORM SHORTCUT: when the run died to Google-side
                503/429 overload, the fastest honest fix is a different
                capacity pool — offer the model switch as ONE click instead
                of making the user find the selector and re-run by hand. */}
            {extractError.includes("capacity") &&
              !extracting &&
              (() => {
                const effective = selectedModel || health?.gemini_model || "";
                const alt = (health?.available_models ?? FALLBACK_MODELS).find(
                  (m) => m.id && m.id !== effective
                );
                return alt ? (
                  <button
                    onClick={() => {
                      setSelectedModel(alt.id);
                      handleStartExtraction(false, { model: alt.id });
                    }}
                    className="ml-2 underline font-semibold hover:text-red-950"
                  >
                    Retry on {modelLabel(alt)} →
                  </button>
                ) : null;
              })()}
          </div>
          <button
            onClick={() => setExtractError(null)}
            className="ml-auto text-red-500 hover:text-red-700 font-bold px-1"
            aria-label="Dismiss error"
          >
            &times;
          </button>
        </div>
      )}

      {/* AI Pipeline Console — transparent live extraction stream */}
      {jobId && (
        <section aria-label="AI Pipeline Console" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-slate-500" />
              AI Pipeline Console
              <span className="text-[10px] font-normal text-slate-400 normal-case tracking-normal hidden sm:inline">
                — every thought, AI-written script, crop and correction, streamed honestly
              </span>
            </h2>
            <button
              onClick={() => setConsoleOpen((o) => !o)}
              className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 border border-slate-200 rounded-md px-2 py-1 hover:bg-slate-50 transition"
            >
              {consoleOpen ? "Collapse" : "Expand"}
            </button>
          </div>
          {consoleOpen && (
            <LiveOcrConsole
              jobId={jobId}
              onComplete={handleExtractionComplete}
              onError={handleExtractionError}
              onCancelled={handleExtractionCancelled}
            />
          )}
        </section>
      )}

      {/* Main Dual-Pane Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 h-[calc(100vh-210px)] min-h-[580px]">
        {/* Left Pane: Image Viewer */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
          {/* Viewer toolbar */}
          <div className="p-2.5 border-b border-slate-100 flex items-center justify-between bg-slate-50 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Source Scan:</span>
              <button
                onClick={() => setViewProcessed(false)}
                className={`px-2 py-1 rounded ${
                  !viewProcessed ? "bg-white shadow-xs font-semibold text-slate-900" : "text-slate-500"
                }`}
              >
                Original
              </button>
              <button
                onClick={() => setViewProcessed(true)}
                className={`px-2 py-1 rounded ${
                  viewProcessed ? "bg-white shadow-xs font-semibold text-slate-900" : "text-slate-500"
                }`}
              >
                Preprocessed (Deskewed)
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={() => setZoomLevel((z) => Math.max(0.6, z - 0.2))}
                className="p-1 rounded hover:bg-slate-200 text-slate-600"
                title="Zoom Out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-mono px-1">{Math.round(zoomLevel * 100)}%</span>
              <button
                onClick={() => setZoomLevel((z) => Math.min(2.5, z + 0.2))}
                className="p-1 rounded hover:bg-slate-200 text-slate-600"
                title="Zoom In"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                onClick={() => setZoomLevel(1)}
                className="p-1 rounded hover:bg-slate-200 text-slate-600"
                title="Reset Zoom"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Image Canvas container */}
          <div className="flex-1 overflow-auto p-4 bg-slate-100 flex items-center justify-center">
            {currentPage ? (
              <div
                className="relative inline-block"
                style={{ transform: `scale(${zoomLevel})`, transformOrigin: "top center" }}
              >
                <BackendImage
                  path={
                    viewProcessed && currentPage.processed_file_path
                      ? currentPage.processed_file_path
                      : currentPage.file_path
                  }
                  alt="Document Scan"
                  className="max-w-full rounded shadow-md object-contain transition-transform duration-150"
                />
                {/* PAPER HIGHLIGHTING DISABLED (user directive): nothing is drawn
                    on the scan — uncertain LINES are highlighted only in the
                    digitized section, and the uncertainty list carries the
                    navigation signal. */}
                {/* <ImageUncertaintyOverlay
                  uncertainties={uncertainties}
                  activeId={activeUid}
                  onSelect={(u) => handleSelectUncertainty(u, "image")}
                /> */}
              </div>
            ) : (
              <div className="text-slate-400 text-xs">No image loaded</div>
            )}
          </div>

          {/* Bottom Thumbnail Strip */}
          <div className="p-2 border-t border-slate-100 bg-white flex items-center gap-2 overflow-x-auto">
            {batch.pages.map((p, idx) => (
              <button
                key={p.id}
                onClick={() => setSelectedPageIndex(idx)}
                className={`flex-shrink-0 px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition ${
                  selectedPageIndex === idx
                    ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                    : "border-slate-200 hover:bg-slate-50 text-slate-600"
                }`}
              >
                <span>Page {p.sequence_order}</span>
                {p.is_blurry && (
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Blur Warning" />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Right Pane: Structured Sindhi RTL Editor */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
          {/* Header tabs */}
          <div className="p-2.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab("review")}
                className={`px-3 py-1 rounded font-semibold ${
                  activeTab === "review"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                Structured Sindhi Fields
              </button>
              <button
                onClick={() => setActiveTab("audit")}
                className={`px-3 py-1 rounded font-semibold ${
                  activeTab === "audit"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                Verification & Audit History
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Confidence:</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-100 text-emerald-800">
                {pageExtraction?.overall_confidence || "Unextracted"}
              </span>
              {typeof pageExtraction?.certainty_score === "number" && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    pageExtraction.certainty_score >= 85
                      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                      : pageExtraction.certainty_score >= 65
                        ? "bg-amber-100 text-amber-800 border-amber-200"
                        : "bg-red-100 text-red-800 border-red-200"
                  }`}
                  title="Python certainty (surity) score — computed deterministically by the app from validator issues, review flags, uncertainty confidences and audit-round corrections. Independent of the model's self-assessment."
                >
                  Surity {Math.round(pageExtraction.certainty_score)}%
                </span>
              )}
            </div>
          </div>

          {/* Right Editor Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Deterministic Validation Alerts */}
            {validationFlags.length > 0 && (
              <div className="space-y-1.5">
                {validationFlags.map((flag, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-lg text-xs flex items-start gap-2 border ${
                      flag.severity === "error"
                        ? "bg-red-50 border-red-200 text-red-800"
                        : "bg-amber-50 border-amber-200 text-amber-800"
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold font-mono">[{flag.field_path}]</span>: {flag.message}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* AI-did-not-understand highlights — reviewable index (click to sync) */}
            <UncertaintyPanel
              uncertainties={uncertainties}
              activeId={activeUid}
              onSelect={(u) => handleSelectUncertainty(u, "list")}
            />

            {!pageExtraction ? (
              <div className="py-20 text-center text-slate-400 text-sm space-y-3">
                <FileText className="w-8 h-8 mx-auto text-slate-300" />
                <p>This page has not been extracted yet.</p>
                <button
                  onClick={() => handleStartExtraction()}
                  disabled={extracting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Sparkles className="w-4 h-4" />
                  {extracting ? "Extraction running — see console" : extractButtonLabel}
                </button>
              </div>
            ) : activeTab === "audit" ? (
              /* Audit Tab */
              <div className="space-y-3">
                {/* PYTHON CERTAINTY (SURITY) REPORT — deterministic, computed by
                    the app's own tooling, independent of the model's opinion */}
                {typeof pageExtraction?.certainty_score === "number" && (
                  <CertaintyPanel
                    score={pageExtraction.certainty_score}
                    report={pageExtraction?.certainty as CertaintyReport | null | undefined}
                  />
                )}
                {/* AI audit round — the model finding its own mistakes */}
                {structuredData?.audit_round ? (
                  <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-violet-800 flex items-center gap-1.5">
                        <ScanSearch className="w-3.5 h-3.5" />
                        AI Audit Round — the model re-read the page and hunted its own mistakes
                      </span>
                      <span className="flex items-center gap-1.5">
                        {typeof structuredData.audit_round.applied_corrections === "number" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-200">
                            {structuredData.audit_round.applied_corrections} self-correction{structuredData.audit_round.applied_corrections === 1 ? "" : "s"}
                          </span>
                        )}
                        {typeof structuredData.audit_round.boxes_grounded === "number" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                            {structuredData.audit_round.boxes_grounded} highlight box{structuredData.audit_round.boxes_grounded === 1 ? "" : "es"} re-grounded
                          </span>
                        )}
                        {structuredData.audit_round.revised && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                            article revised
                          </span>
                        )}
                      </span>
                    </div>
                    {structuredData.audit_round.findings?.length ? (
                      <ul className="space-y-1">
                        {structuredData.audit_round.findings.map((f, i) => (
                          <li
                            key={i}
                            dir="auto"
                            className="text-[11px] text-violet-900 break-words flex items-start gap-1.5"
                          >
                            <span className="text-violet-500 mt-0.5">•</span>
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-violet-700">
                        The audit round found nothing to change on this page.
                      </p>
                    )}
                  </div>
                ) : null}
                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Audit Trail of Human Corrections
                </h3>
                {pageExtraction.corrections?.length === 0 ? (
                  <p className="text-xs text-slate-400">No manual corrections made on this page.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {pageExtraction.corrections?.map((c: any, idx: number) => (
                      <div key={idx} className="py-2 text-xs space-y-1">
                        <div className="flex items-center justify-between text-slate-500">
                          <span className="font-mono font-bold text-slate-700">{c.field_path}</span>
                          <span>{new Date(c.created_at).toLocaleTimeString()}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="line-through text-red-600">{c.original_value}</span>
                          <span>&rarr;</span>
                          <span className="font-bold text-emerald-700 sindhi-text text-sm">
                            {c.corrected_value}
                          </span>
                        </div>
                        {c.promoted_to_memory && (
                          <span className="inline-flex items-center gap-1 text-[10px] bg-emerald-100 text-emerald-800 font-semibold px-2 py-0.5 rounded">
                            <Database className="w-3 h-3" /> Promoted to Institutional Memory
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* AI (vision-model) self-corrections audit */}
                <div className="border-t border-slate-200 pt-3 space-y-2">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    AI Corrections Audit (vision model)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Cases where the vision model caught and fixed its own OCR
                    reading during extraction.
                  </p>
                  {!structuredData?.corrections ||
                  structuredData.corrections.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400 space-y-1 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
                      <Sparkles className="w-5 h-5 mx-auto text-slate-300" />
                      <p>
                        No AI corrections were needed on this page — the first
                        pass matched the scan.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {structuredData.corrections.map((c, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                              Vision correction #{idx + 1}
                            </span>
                            {c.confidence && (
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                  c.confidence === "high"
                                    ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                    : c.confidence === "low"
                                      ? "bg-red-100 text-red-700 border-red-200"
                                      : "bg-amber-100 text-amber-800 border-amber-200"
                                }`}
                              >
                                confidence: {c.confidence}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span
                              dir="rtl"
                              className="line-through text-red-600 sindhi-text"
                            >
                              {c.original}
                            </span>
                            <span className="text-amber-600">&rarr;</span>
                            <span
                              dir="rtl"
                              className="font-bold text-emerald-700 sindhi-text"
                            >
                              {c.corrected}
                            </span>
                          </div>
                          {c.reason && (
                            <p
                              dir="auto"
                              className="text-[11px] text-amber-800 break-words"
                            >
                              {c.reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Structured Field Editor */
              <div className="space-y-6">
                {/* 1. Header Information */}
                {structuredData?.header && (
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-3">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                      Document / Exam Header
                    </span>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <span className="text-slate-500 block mb-1">School / Institution:</span>
                        <div dir="rtl" className="p-2 bg-white rounded border border-slate-200 sindhi-text text-sm font-semibold truncate">
                          {structuredData.header.institution_name_normalized || structuredData.header.institution_name_verbatim || "---"}
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-500 block mb-1">Paper / Exam:</span>
                        <div dir="rtl" className="p-2 bg-white rounded border border-slate-200 sindhi-text text-sm font-semibold truncate">
                          {structuredData.header.exam_title || "---"}
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-500 block mb-1">Class / Subject:</span>
                        <div dir="rtl" className="p-2 bg-white rounded border border-slate-200 sindhi-text text-sm truncate">
                          {[structuredData.header.subject_name, structuredData.header.class_or_grade].filter(Boolean).join(" — ") || "---"}
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-500 block mb-1">Date / Session:</span>
                        <div dir="rtl" className="p-2 bg-white rounded border border-slate-200 sindhi-text text-sm truncate">
                          {structuredData.header.date_or_session || "---"}
                        </div>
                      </div>

                      <div>
                        <span className="text-slate-500 block mb-1">Total Marks:</span>
                        <div className="p-2 bg-white rounded border border-slate-200 font-mono">
                          {structuredData.header.total_marks ?? "---"}
                        </div>
                      </div>

                      {structuredData.header.obtained_marks != null && (
                        <div>
                          <span className="text-slate-500 block mb-1">Obtained Marks (solved source — never exported):</span>
                          <div className="p-2 bg-white rounded border border-slate-200 font-mono font-bold text-emerald-700">
                            {structuredData.header.obtained_marks}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 2. Natural Exam Sections & Items */}
                {structuredData?.sections?.map((sec, secIdx) => (
                  <div key={secIdx} className="space-y-3">
                    <div className="border-b border-slate-200 pb-1.5 flex items-center justify-between">
                      <h4 className="text-sm font-bold text-slate-800 sindhi-text">
                        {sec.section_title}
                      </h4>
                      {sec.section_instructions && (
                        <span className="text-xs text-slate-500 sindhi-text">
                          {sec.section_instructions}
                        </span>
                      )}
                    </div>

                    <div className="space-y-3">
                      {sec.items?.map((item, itemIdx) => {
                        const fieldPath = `sections.${secIdx}.items.${itemIdx}.student_answer_verbatim`;
                        return (
                          <div
                            key={itemIdx}
                            className="p-3 rounded-lg border border-slate-200 hover:border-slate-300 bg-white space-y-2 text-xs transition"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-slate-800 sindhi-text text-sm">
                                {item.question_number || `Question ${itemIdx + 1}`}:{" "}
                                <UncertainText
                                  text={item.question_text_verbatim || ""}
                                  uncertainties={uncertainties}
                                  activeId={activeUid}
                                  onSelect={(u) => handleSelectUncertainty(u, "doc")}
                                />
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 font-mono text-[11px]">
                                {item.assigned_marks ?? "—"} Marks
                              </span>
                            </div>

                            {/* Per-word surity meter (word_confidence[]) */}
                            <WordSurityMeter
                              text={item.question_text_verbatim || ""}
                              conf={item.word_confidence}
                            />

                            {/* Printed option lines (question layer — exported to the paper) */}
                            {item.options && item.options.length > 0 && (
                              <div className="space-y-0.5 pr-3 border-r-2 border-slate-100">
                                {item.options.map((opt, oi) => (
                                  <div key={oi} dir="rtl" className="sindhi-text text-sm text-slate-700">
                                    <UncertainText
                                      text={opt}
                                      uncertainties={uncertainties}
                                      activeId={activeUid}
                                      onSelect={(u) => handleSelectUncertainty(u, "doc")}
                                    />
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Printed translation line (gray secondary layer, like the paper) */}
                            {item.translation_verbatim && (
                              <div dir="rtl" className="sindhi-text text-sm text-slate-500">
                                <UncertainText
                                  text={item.translation_verbatim}
                                  uncertainties={uncertainties}
                                  activeId={activeUid}
                                  onSelect={(u) => handleSelectUncertainty(u, "doc")}
                                />
                              </div>
                            )}

                            {/* Legacy solved-source answer (shown only when present —
                                question papers export questions only, never answers) */}
                            {item.student_answer_verbatim && (
                              <div className="space-y-1">
                                <span className="text-[11px] text-slate-500 block">Answer (solved source — excluded from paper export):</span>
                                <div
                                  onClick={() => {
                                    setEditingPath(fieldPath);
                                    setOriginalValue(item.student_answer_verbatim || "");
                                    setEditValue(item.student_answer_verbatim || "");
                                  }}
                                  className="p-2.5 bg-slate-50 hover:bg-white rounded border border-slate-200 hover:border-emerald-500 cursor-pointer sindhi-text text-sm text-slate-900"
                                >
                                  <UncertainText
                                    text={item.student_answer_verbatim}
                                    uncertainties={uncertainties}
                                    activeId={activeUid}
                                    onSelect={(u) => handleSelectUncertainty(u, "doc")}
                                  />
                                </div>
                              </div>
                            )}

                            {/* Alternative readings pill if present */}
                            {item.alternative_readings && item.alternative_readings.length > 0 && (
                              <div className="text-[11px] text-amber-700 bg-amber-50 p-2 rounded border border-amber-200 flex items-center gap-1.5">
                                <Info className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>
                                  Alternative reading:{" "}
                                  {item.alternative_readings.map((a) => `${a.reading} (${a.reason})`).join(", ")}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Field Correction Modal */}
      {editingPath && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="text-sm font-bold text-slate-900">
                Correct Extracted Field &bull; <span className="font-mono text-xs">{editingPath}</span>
              </h3>
              <button onClick={() => setEditingPath(null)} className="text-slate-400 hover:text-slate-600">
                &times;
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-slate-500 block mb-1">Original Transcription:</span>
                <div className="p-2 bg-slate-100 rounded text-slate-600 sindhi-text text-sm">
                  {originalValue || "(empty)"}
                </div>
              </div>

              <div>
                <span className="text-slate-700 font-semibold block mb-1">
                  Verified Correction (Sindhi RTL):
                </span>
                <textarea
                  rows={3}
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  className="w-full p-2.5 rounded-lg border border-slate-300 focus:ring-2 focus:ring-emerald-500 sindhi-text text-base"
                />
              </div>

              {/* Institutional Memory Promotion Toggle */}
              <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200 space-y-2">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-emerald-900">
                  <input
                    type="checkbox"
                    checked={promoteToMemory}
                    onChange={(e) => setPromoteToMemory(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Save this correction to Institutional Memory (ChatGPT-style)</span>
                </label>
                <p className="text-[11px] text-emerald-700">
                  Prevents the model from repeating this error on future exam papers for this institution.
                </p>

                {promoteToMemory && (
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Category:</label>
                    <select
                      value={memoryCategory}
                      onChange={(e) => setMemoryCategory(e.target.value)}
                      className="w-full text-xs p-1.5 rounded border border-slate-300 bg-white"
                    >
                      <option value="handwriting_confusion">Handwriting Confusion (Letter strokes)</option>
                      <option value="alias">Institution / Name Alias</option>
                      <option value="spelling_preference">Spelling Preference</option>
                      <option value="date_format">Date Format</option>
                    </select>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setEditingPath(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleFieldSave(editingPath, originalValue, editValue)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-sm"
              >
                <Save className="w-3.5 h-3.5" />
                Apply Correction
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Google Docs export panel (connection + send-to-docs) */}
      <GoogleDocsPanel batchId={batchId} open={googleOpen} onClose={() => setGoogleOpen(false)} />
      <PaperPreview
        batchId={batchId}
        open={paperOpen}
        onClose={() => setPaperOpen(false)}
        language={batch?.language || "sindhi"}
        title={batch?.title || ""}
      />
        </div>
      </main>
      <LegacyFooter />
    </div>
  );
}
