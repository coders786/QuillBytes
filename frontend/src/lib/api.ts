import { Batch, MemoryEntry, MemoryCategory } from "./types";
import type { ExamPaperExtraction } from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api";
const DEFAULT_INSTITUTION_ID = "default-institution";

const GUEST_ID_STORAGE_KEY = "sd_guest_id";

/**
 * Stable per-device guest id (localStorage) — used as the institution id for
 * every request until real sign-in exists, so a teacher's chats stay scoped
 * to their own device. SSR-safe: on the server the default institution id is
 * returned instead (all API calls happen in the browser anyway).
 */
export function getGuestId(): string {
  if (typeof window === "undefined") return DEFAULT_INSTITUTION_ID;
  try {
    const existing = window.localStorage.getItem(GUEST_ID_STORAGE_KEY);
    if (existing) return existing;
    const fresh =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `guest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(GUEST_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return DEFAULT_INSTITUTION_ID;
  }
}

// ---------------------------------------------------------------------------
// Paper language sniffing
// ---------------------------------------------------------------------------

/**
 * Sindhi-specific letters (ڪ ڏ ٿ ٽ ڄ ڙ ڱ ڻ) — Urdu shares the Arabic block
 * but not these. ﷺ (U+FDFA) lives OUTSIDE the Arabic block, so an English
 * paper carrying the honorific still sniffs as English.
 */
const SINDHI_LETTERS = /[ڪڏٿٽڄڙڱڻں]/;
const ARABIC_BLOCK = /[\u0600-\u06FF]/;

/**
 * The paper's own content decides its language — NOT the session hint
 * (which defaults to "sindhi" and is sniffed only once from the first chat
 * message). An English conversation that produces an English paper must not
 * print Sindhi option letters / RTL layout, and vice versa.
 */
export function sniffPaperLanguage(
  paper: unknown
): "sindhi" | "urdu" | "english" {
  const parts: string[] = [];
  const collect = (v: unknown) => {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === "object") Object.values(v).forEach(collect);
  };
  collect(paper);
  const text = parts.join(" ");
  if (SINDHI_LETTERS.test(text)) return "sindhi";
  if (ARABIC_BLOCK.test(text)) return "urdu";
  return "english";
}

/**
 * Serialize ALL backend requests through a single-flight queue.
 *
 * Why: on serverless hosting (Vercel Hobby) concurrent requests can be
 * routed to separate function instances, each with its own ephemeral
 * storage — parallel calls then read different databases. Strict
 * sequencing keeps every call on the warm instance that owns the
 * session's data, so batches, uploads, extractions and PDFs stay
 * consistent. Request latency impact is negligible (requests are
 * short; the queue is FIFO).
 */
let queueTail: Promise<unknown> = Promise.resolve();
export function queuedFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const run = () => fetch(input, init);
  const result = queueTail.then(run, run);
  queueTail = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

// NO AUTO-RETRY (user mandate, 2026-11-14): "never retry on your own —
// remove the auto retry system when any kind of status code received." The
// old queuedFetchRetry re-sent 404/502/503 reads silently; it is GONE. Every
// response surfaces exactly as the server returned it — the HUMAN retries.
const queuedFetchRetry = queuedFetch;

export function getHeaders(customHeaders: Record<string, string> = {}) {
  return {
    "x-institution-id": getGuestId(),
    // BRING YOUR OWN KEY — a Gemini key saved in Settings rides EVERY api
    // call; the backend bills that teacher's own quota for all LLM work
    // and never stores it server-side.
    ...byokHeaders(),
    ...customHeaders,
  };
}

// ---------------------------------------------------------------------------
// Settings: profile + Bring your Own Key (BYOK) — localStorage per device.
// The Gemini key never touches our servers' storage: it is sent only as the
// X-Gemini-Key header on each request and used for that request's model
// calls. See backend compose_engine.BYOK_KEY_VAR.
// ---------------------------------------------------------------------------

const BYOK_KEY_STORAGE = "sd_byok_gemini";
const PROFILE_STORAGE_KEY = "sd_profile";

export interface TeacherProfile {
  name: string;
  school: string;
}

export function getGeminiKey(): string {
  if (typeof window === "undefined") return "";
  try {
    return (window.localStorage.getItem(BYOK_KEY_STORAGE) || "").trim();
  } catch {
    return "";
  }
}

export function saveGeminiKey(key: string): boolean {
  try {
    const clean = key.trim();
    if (clean) window.localStorage.setItem(BYOK_KEY_STORAGE, clean);
    else window.localStorage.removeItem(BYOK_KEY_STORAGE);
    return true;
  } catch {
    // #51: private mode / full storage — the caller must know the save did
    // NOT happen (the UI used to flash "Saved" over a vanished key).
    return false;
  }
}

export function getProfile(): TeacherProfile {
  if (typeof window === "undefined") return { name: "", school: "" };
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return { name: "", school: "" };
    const p = JSON.parse(raw) as Partial<TeacherProfile>;
    return { name: String(p.name || "").slice(0, 80), school: String(p.school || "").slice(0, 120) };
  } catch {
    return { name: "", school: "" };
  }
}

export function saveProfile(profile: TeacherProfile): boolean {
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
    // #56: the sidebar's account chip re-reads the profile live on this
    // event — a name saved in Settings shows on the chip without a reload.
    window.dispatchEvent(new CustomEvent("sd-profile-change"));
    return true;
  } catch {
    return false; // #51: the caller says so honestly
  }
}

/** Loose AIza… check — matches Google's stable key shape, for the UI hint. */
export function geminiKeyLooksValid(key: string): boolean {
  return /^AIza[0-9A-Za-z_-]{20,}$/.test(key.trim());
}

function byokHeaders(): Record<string, string> {
  const key = getGeminiKey();
  return key ? { "X-Gemini-Key": key } : {};
}

// ---------------------------------------------------------------------------
// Transparent job stream (AI Transparency Console) — same-origin paths proxied
// to the FastAPI backend via next.config.ts rewrites.
// ---------------------------------------------------------------------------

/** Loose shape of one event on the extraction job stream (see /api/jobs/{id}/events). */
export interface JobEvent {
  seq: number;
  ts: number;
  type: string;
  // type: "status"
  stage?: "queued" | "engine" | "prompt" | "page" | "python" | "done" | "error" | string;
  message?: string;
  page_no?: number;
  total_pages?: number;
  filename?: string;
  result?: { elapsed_seconds?: number; pages?: number };
  // type: "thought"
  text?: string;
  // type: "python" / "python_result"
  round?: number;
  block?: number;
  code?: string;
  interpreter?: string;
  exit_code?: number;
  stdout?: string;
  stderr?: string;
  files?: string[];
  duration_ms?: number;
  code_repaired?: boolean;
  transport_fixes?: string[];
  parse_error?: string | null;
  transport_note?: string;
  // type: "crop"
  url?: string;
  label?: string;
  source?: "sandbox" | "agentic" | string;
  // type: "correction"
  original?: string;
  corrected?: string;
  reason?: string;
  confidence?: string;
  // type: "validator"
  severity?: "info" | "warning" | "error" | string;
  // type: "usage"
  input_tokens?: number;
  output_tokens?: number;
  model?: string;
  engine?: string;
  // type: "certainty" — python certainty (surity) score, deterministic
  score?: number;
  band?: string;
  // forward-compatible catch-all for new fields
  [key: string]: unknown;
}

/** Response of POST /api/batches/{batch_id}/extract-stream. */
export interface JobStartResponse {
  job_id: string;
  batch_id: string;
  status_url: string;
  log_url: string;
}

/** Options for starting an extraction job — per-run engine selection. */
export interface ExtractStreamOptions {
  /** Whitelisted Gemini model id (e.g. "gemini-3.7-flash"). Omit for engine default. */
  model?: string;
  /** Thinking level: low | medium | high. Omit for engine default. */
  thinkingLevel?: string;
  /** HYPER-THINK mode: excessive integral reasoning (thinking forced to
   *  high), RAISED python tool budget (6 code rounds / 20 crops), a
   *  deep-thinking audit round, a python page-quality report and a
   *  deterministic certainty (surity) score. Slower by design. */
  mode?: string;
  /** Force (re)start when the batch is stuck in "extracting" from a
   *  silently-killed run (serverless cap). Pages already extracted are
   *  skipped server-side — a retry resumes from saved progress. */
  retry?: boolean;
  /** Run OCR again on a COMPLETED batch: re-extract every page and REPLACE
   *  the stored results (with audit round). Manual action only — never sent
   *  automatically. */
  fresh?: boolean;
}

/** Starts a transparent streaming extraction job for a batch. */
export async function startExtractStream(
  batchId: string,
  opts?: ExtractStreamOptions
): Promise<JobStartResponse> {
  const params = new URLSearchParams();
  if (opts?.model) params.append("model", opts.model);
  if (opts?.thinkingLevel) params.append("thinking_level", opts.thinkingLevel);
  if (opts?.mode) params.append("mode", opts.mode);
  if (opts?.retry) params.append("retry", "true");
  if (opts?.fresh) params.append("fresh", "true");
  const qs = params.toString();
  const res = await queuedFetch(`/api/batches/${batchId}/extract-stream${qs ? `?${qs}` : ""}`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to start extraction job" }));
    throw new Error(err.detail || "Failed to start extraction job");
  }
  return res.json();
}

/** SSE endpoint URL for a job's live event stream. */
export function jobEventsUrl(jobId: string): string {
  return `/api/jobs/${jobId}/events`;
}

/** Full replay of a job's event log (used to render finished/restarted jobs). */
export async function fetchJobLog(
  jobId: string
): Promise<{ job_id: string; status: string; events: JobEvent[] }> {
  const res = await queuedFetch(`/api/jobs/${jobId}/log`, { headers: getHeaders() });
  if (!res.ok) throw new Error("Failed to load job log");
  return res.json();
}

/** USER CANCEL: ask a running extraction job to stop sending requests.
 *  Cooperative — the backend stops BEFORE dispatching anything new (the
 *  engine call already in flight is kept), so the user can change the model
 *  and manually retry. Throws with the server's honest detail on 409
 *  (already finished / cancel signal couldn't reach the running instance). */
export async function cancelJob(
  jobId: string
): Promise<{ job_id: string; status: string; accepted: boolean; note: string }> {
  const res = await queuedFetch(`/api/jobs/${jobId}/cancel`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to cancel the run" }));
    throw new Error(err.detail || "Failed to cancel the run");
  }
  return res.json();
}

/** One selectable model as published by /api/health (verified model cards). */
export interface ModelOption {
  id: string;
  label?: string;
  status?: string;
  note?: string;
}

export interface BackendHealth {
  status: string;
  gemini_configured: boolean;
  active_engine: string;
  gemini_model: string;
  thinking_level: string;
  code_execution: boolean;
  fallback_enabled?: boolean;
  available_models?: ModelOption[];
  available_thinking_levels?: string[];
  /** The GEMINI_MODEL value as deployed (before any routing fallback). */
  requested_model?: string;
  /** Honest routing warning: set when the deployed GEMINI_MODEL is not a
   *  known engine and traffic silently reroutes to a registry fallback. */
  model_config_warning?: string;
}

/**
 * HONEST engine health. Never throws — on network failure returns an
 * "unreachable" sentinel so the UI can show "engine status unknown".
 */
export async function fetchHealth(): Promise<BackendHealth> {
  const unreachable: BackendHealth = {
    status: "unreachable",
    gemini_configured: false,
    active_engine: "unknown (backend unreachable)",
    gemini_model: "unknown",
    thinking_level: "unknown",
    code_execution: false,
  };
  try {
    const res = await queuedFetch("/api/health");
    if (!res.ok) return unreachable;
    const data = await res.json();
    return {
      status: data.status ?? "unknown",
      gemini_configured: Boolean(data.gemini_configured),
      active_engine: data.active_engine ?? "unknown",
      gemini_model: data.gemini_model ?? "unknown",
      thinking_level: data.thinking_level ?? "unknown",
      code_execution: Boolean(data.code_execution),
      fallback_enabled: data.fallback_enabled,
      available_models: Array.isArray(data.available_models)
        ? data.available_models
            .map((m: ModelOption | string) =>
              typeof m === "string" ? { id: m } : m
            )
            .filter((m: ModelOption) => typeof m?.id === "string" && m.id)
        : undefined,
      available_thinking_levels: Array.isArray(data.available_thinking_levels)
        ? data.available_thinking_levels
        : undefined,
      requested_model: typeof data.requested_model === "string" ? data.requested_model : undefined,
      model_config_warning:
        typeof data.model_config_warning === "string" && data.model_config_warning
          ? data.model_config_warning
          : undefined,
    };
  } catch {
    return unreachable;
  }
}

/**
 * Resolve a backend-served artifact path. Paths already starting with
 * /storage or /api are passed through unchanged (next.config rewrites proxy
 * them to the backend); any other URL is left untouched.
 */
export function storageUrl(p: string): string {
  if (typeof p !== "string") return p;
  if (p.startsWith("/storage") || p.startsWith("/api")) return p;
  // Serverless deployments persist ABSOLUTE storage paths in the database
  // (e.g. "/tmp/sonardocs/storage/uploads/..."). Extract the /storage/…
  // portion so the browser hits the same-origin proxy instead of treating
  // the server path as a protocol-relative URL (host "tmp").
  const idx = p.indexOf("/storage/");
  if (idx > 0) return p.slice(idx);
  if (p.startsWith("/storage")) return p;
  return p;
}

/** Object-URL cache for backend artifacts fetched through the queue. */
const objectUrlCache = new Map<string, string>();

/**
 * Fetches a backend artifact (image/PDF bytes) through the serialized queue
 * and returns a browser object URL. See BackendImage for why artifacts must
 * not be loaded via plain <img src>.
 */
export async function fetchStorageObjectUrl(url: string): Promise<string> {
  const cached = objectUrlCache.get(url);
  if (cached) return cached;
  const res = await queuedFetch(url);
  if (!res.ok) throw new Error(`Artifact unavailable (${res.status})`);
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  objectUrlCache.set(url, objUrl);
  return objUrl;
}

/** Download a batch PDF (or any /api artifact) via the queue as a file. */
export async function downloadBatchPdf(batchId: string): Promise<void> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/download/pdf`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("PDF download failed");
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = `sonardocs-${batchId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
}

export async function fetchBatches(): Promise<Batch[]> {
  const res = await queuedFetchRetry(`${API_BASE}/batches`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load batches");
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function fetchBatch(batchId: string): Promise<Batch> {
  const res = await queuedFetchRetry(`${API_BASE}/batches/${batchId}`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load batch details");
  return res.json();
}

export async function createBatch(formData: FormData): Promise<Batch> {
  const res = await queuedFetch(`${API_BASE}/batches`, {
    method: "POST",
    headers: getHeaders(),
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Upload failed" }));
    throw new Error(err.detail || "Upload failed");
  }
  return res.json();
}

export async function reorderBatchPages(
  batchId: string,
  pageOrders: { page_id: string; sequence_order: number }[]
): Promise<Batch> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/reorder`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ pages: pageOrders }),
  });
  if (!res.ok) throw new Error("Failed to save page order");
  return res.json();
}

export async function triggerExtraction(batchId: string): Promise<Batch> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/extract`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Extraction trigger failed" }));
    throw new Error(err.detail || "Extraction trigger failed");
  }
  return res.json();
}

export async function fetchPageExtraction(batchId: string, pageId: string) {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/pages/${pageId}/extraction`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Extraction not ready for this page");
  return res.json();
}

export async function updateFieldCorrection(
  batchId: string,
  pageId: string,
  payload: {
    field_path: string;
    original_value?: string;
    corrected_value: string;
    promoted_to_memory?: boolean;
    memory_category?: string;
    memory_title?: string;
  }
) {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/pages/${pageId}/fields`, {
    method: "PATCH",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to save field correction");
  return res.json();
}

export async function approveBatch(batchId: string): Promise<Batch> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/approve`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to approve batch");
  return res.json();
}

export async function generateBatchPdf(batchId: string): Promise<Batch> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/pdf`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to generate PDF");
  return res.json();
}

export async function fetchMemories(search?: string, category?: string): Promise<MemoryEntry[]> {
  const params = new URLSearchParams();
  if (search) params.append("search", search);
  if (category && category !== "all") params.append("category", category);

  const res = await queuedFetch(`${API_BASE}/memory?${params.toString()}`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load institutional memory");
  return res.json();
}

export async function createMemory(payload: {
  category: MemoryCategory;
  title: string;
  key_pattern: string;
  canonical_value: string;
  context_guidance?: string;
}): Promise<MemoryEntry> {
  const res = await queuedFetch(`${API_BASE}/memory`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to create memory rule");
  return res.json();
}

export async function updateMemory(
  id: string,
  payload: Partial<MemoryEntry>
): Promise<MemoryEntry> {
  const res = await queuedFetch(`${API_BASE}/memory/${id}`, {
    method: "PATCH",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to update memory rule");
  return res.json();
}

export async function toggleMemoryActive(id: string): Promise<MemoryEntry> {
  const res = await queuedFetch(`${API_BASE}/memory/${id}/toggle`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to toggle memory rule");
  return res.json();
}

export async function deleteMemory(id: string): Promise<void> {
  const res = await queuedFetch(`${API_BASE}/memory/${id}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to delete memory rule");
}

// ---------------------------------------------------------------------------
// Google Docs export — connection status, manual token paste, full OAuth and
// batch → Google Doc export (uncertainty highlights are preserved in the doc).
// ---------------------------------------------------------------------------

export interface GoogleDocsStatus {
  connected: boolean;
  oauth_configured: boolean;
  expires_at?: string | null;
  has_refresh: boolean;
}

export interface GoogleDocsPdfResult {
  saved?: boolean;
  file_id?: string;
  name?: string;
  url?: string;
  size_bytes?: number;
  page_size?: string;
  error?: string;
}

export interface GoogleDocsExportResult {
  document_id: string;
  url: string;
  title: string;
  pages: number;
  uncertainties_highlighted: number;
  page_size?: { a4: boolean; width_pt: number | null; height_pt: number | null };
  pdf?: GoogleDocsPdfResult;
}

export async function fetchGoogleStatus(): Promise<GoogleDocsStatus> {
  const res = await queuedFetch(`${API_BASE}/google/status`, { headers: getHeaders() });
  if (!res.ok) throw new Error("Failed to read Google connection status");
  return res.json();
}

export async function saveGoogleCredentials(payload: {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}): Promise<GoogleDocsStatus> {
  const res = await queuedFetch(`${API_BASE}/google/credentials`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to save Google credentials" }));
    throw new Error(err.detail || "Failed to save Google credentials");
  }
  return res.json();
}

export async function disconnectGoogle(): Promise<GoogleDocsStatus> {
  const res = await queuedFetch(`${API_BASE}/google/credentials`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to disconnect Google account");
  return res.json();
}

export async function exportBatchToGoogleDocs(
  batchId: string
): Promise<GoogleDocsExportResult> {
  const res = await queuedFetch(`${API_BASE}/google/export/${batchId}`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Google Docs export failed" }));
    throw new Error(err.detail || "Google Docs export failed");
  }
  return res.json();
}

/**
 * Regenerates the batch's publication PDF (A4 pages, guaranteed by the
 * backend MediaBox guardrail) and saves it to the connected Google Drive.
 */
export async function saveBatchPdfToDrive(
  batchId: string
): Promise<GoogleDocsPdfResult & { batch_id?: string }> {
  const res = await queuedFetch(`${API_BASE}/google/save-pdf/${batchId}`, {
    method: "POST",
    headers: getHeaders(),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to save PDF to Google Drive" }));
    throw new Error(err.detail || "Failed to save PDF to Google Drive");
  }
  return res.json();
}

/** One page's structured extraction in batch print order (paper preview). */
export interface BatchPageExtraction {
  page_id: string;
  sequence_order: number;
  structured_data: import("./types").ExamPaperExtraction | null;
}

/** Fetch every page's structured extraction, ordered like the printed paper. */
export async function fetchBatchExtractions(batchId: string): Promise<BatchPageExtraction[]> {
  const res = await queuedFetchRetry(`${API_BASE}/batches/${batchId}/extractions`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Failed to load paper extractions");
  return res.json();
}

/** Download the standalone board-style HTML question paper (questions only). */
export async function downloadBatchHtml(batchId: string): Promise<void> {
  const res = await queuedFetch(`${API_BASE}/batches/${batchId}/download/html`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("HTML paper download failed");
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = `sonardocs-${batchId}.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
}

// ---------------------------------------------------------------------------
// Conversational Exam Composer ("Chat Composer") — POST /api/compose.
// The AGENTIC engine (compose_agent.py): gemini-3.5-flash-lite with native
// function calling — the model itself opens the camera, records what it
// learns, and composes. Sessions live on the serving instance.
// ---------------------------------------------------------------------------

/** One server-side tool event — every skill the agent ran this turn,
 *  surfaced in order. Defined standalone so the recalled card and the
 *  chips can name the exact shape. */
export interface ComposeToolEvent {
  type:
    | "camera_opened"
    | "intake_saved"
    | "paper_composed"
    | "document_created"
    | "document_edited"
    | "pdf_ready"
    | "share_requested"
    | "paper_checked"
    | "memory_lookup"
    | "memory_saved"
    | "file_ready"
    | "layout_changed"
    | "asked_details"
    | "interrogated"
    | "paper_set_composed"
    | "batch_read"
    | "edit_failed"
    | "author_failed"
    | "vision_fixed"
    | "templates_shown"
    | "onboarding_shown"
    | "clarify_shown"
    | "status_pop"
    | "questions_added"
    | "questions_removed"
    | "header_changed"
    | "questions_shuffled"
    | "paper_translated"
    | "recalled";
  reason?: string;
  fields?: Record<string, string>;
  /** legacy events — the question COUNT; onboarding_shown — the fields. */
  questions?: number | Array<Record<string, unknown>>;
  /** onboarding_shown — the document category; status_pop — fixing|ready. */
  pop_type?: string;
  /** the one-line change summary the document card shows. */
  summary?: string;
  total_marks?: number;
    issues?: number;
    count?: number;
    title?: string;
    template?: string;
    edited?: boolean;
    /** questions_added — how many NEW questions the worker appended. */
    added?: number;
    /** questions_removed — how many the sweep removed / how many remain. */
    removed?: number;
    remaining?: number;
    /** questions_shuffled — how many questions moved into a new order. */
    shuffled?: number;
    /** header_changed / paper_translated — the fields that moved / the
     *  target language. */
    changed?: Record<string, string | { from?: string; to?: string }>;
    language?: string;
    /** paper_composed(edited) / document_edited — the ops that REALLY applied
     *  (the deterministic worker's report; length = the honest change count). */
    applied?: Array<{ op?: string; detail?: string }>;
    /** paper_composed(edited) — the ops the worker honestly REJECTED, with
     *  the reason each (the EditTrail shows them; the teacher stops
     *  downloading to discover what did not happen). */
    rejected?: Array<{ op?: string; reason?: string }>;
    /** paper_composed(edited) — the REAL before/after counts (questions +
     *  marks for papers, paragraphs for documents): the truth line the
     *  EditTrail renders so no one has to download to check. */
    counts?: {
      before?: { questions?: number; total_marks?: number; paragraphs?: number };
      after?: { questions?: number; total_marks?: number; paragraphs?: number };
    };
    /** paper_composed(edited) — which application path ran (ops | rewrite). */
    path?: string;
    /** edit_failed — the honest reason the claimed change did not apply. */
    detail?: string;
    /** file_ready — a PDF the agent's manipulation skills produced. */
    file_id?: string;
    filename?: string;
    pages?: number;
    kind?: "merged" | "extracted" | "split" | "watermarked";
    /** layout_changed — true when the honesty net applied it on the model's behalf. */
    inferred?: boolean;
    /** asked_details / interrogated — the interrogation panel the teacher
     *  answers inline (interrogated = the MANDATORY pre-creation skill). */
    panel?: PanelData;
    /** batch_read — pages that actually read (out of `pages` attached). */
    read?: number;
    /** recalled — THE LIBRARY (user mandate: a past paper shows on screen
     *  from any chat). The card pulls the FULL artifact from this device's
     *  localStorage by chat_id; `artifact` is only the search summary. */
    found?: boolean;
    chat_id?: string;
    chat_title?: string;
    created_at?: string;
    artifact?: RecalledArtifactSummary | null;
    alternates?: Array<{
      id?: string;
      title?: string;
      created_at?: string;
      artifact?: RecalledArtifactSummary;
    }>;
    /** The teacher named a time the match's date doesn't exactly fit — the
     *  card says so honestly. */
    period_missed?: boolean;
    /** The device sent no library at all (nothing saved yet). */
    empty_library?: boolean;
    /** templates_shown — the visual template carousel opens under the AI's
     *  message (the strict UX flow: templates first, then max-7 questions).
     *  onboarding_shown — the detected category; "" = THE TYPE QUESTION
     *  (the teacher's words named no type — the grid asks, no badge). */
    category?: string;
    /** onboarding_shown — true when the teacher's OWN words named the type
     *  (Step 1 skipped, the card opens on that category's shelf). */
    category_locked?: boolean;
    /** onboarding_shown — every category's intake-applied question set: the
     *  ask-first card opens the picked type's questions from here. */
    question_sets?: Record<
      string,
      { questions?: Array<Record<string, unknown>>; prefilled?: unknown[] }
    >;
    /** document_created / document_edited (the Architect artifact) — the
     *  doc id, the version that just landed, its title and page count, and
     *  what produced it (author | direct | net | regenerate). */
    doc_id?: string;
    version?: number;
    origin?: string;
    /** pdf_ready — the html artifact prints from the EXACT A4 preview. */
    client_print?: boolean;
    /** Forward-compatible: the engine may attach other fields. */
  [key: string]: unknown;
}

/** The recalled artifact's SEARCH summary — metadata only; the full
 *  artifact is pulled from the device's localStorage by chat_id. */
export interface RecalledArtifactSummary {
  kind?: string;
  title?: string;
  subject?: string;
  class_or_grade?: string;
  language?: string;
  questions?: number;
  total_marks?: number;
  topics_snippet?: string;
}

/** Extra structured data the composer can attach to a chat message. */
export interface ComposeMessageMeta {
  /** Photo the teacher sent (downscaled JPEG data URL), rendered inline.
   *  Multi-photo turns also carry `images` — the full list in order. */
  image_data_url?: string;
  /** ALL photos of a multi-photo turn (attach tray) — image_data_url
   *  duplicates the first for the older render paths. */
  images?: string[];
  /** Assistant hint: invite the teacher to send a photo (camera chip).
   *  Set by the agent's open_camera tool call. */
  suggest_camera?: boolean;
  /** The engine failed to process this turn — the UI offers a retry. */
  engine_error?: boolean;
  /** Agentic engine (native function calling): the model itself opened the
   *  camera, saved intake facts, and/or composed the paper this turn. */
  function_calling?: boolean;
  /** How many tool calls the agent made this turn. */
  function_calls?: number;
  /** Server-side tool events in order — every skill surfaces here;
   *  delivery events render one-tap download / share actions,
   *  interrogated renders the interactive question panel, recalled renders
   *  the LIBRARY card. */
  tool_events?: ComposeToolEvent[];
  /** Forward-compatible: the engine may attach other fields. */
  [key: string]: unknown;
}

export interface ComposeChatMessage {
  role: "teacher" | "assistant";
  text: string;
  meta?: ComposeMessageMeta | null;
}

/** Interview mode: the structured intake checklist the engine fills while
 *  interrogating the teacher (one question per turn). Null = not asked yet. */
export interface ComposeIntake {
  class_or_grade: string | null;
  subject_name: string | null;
  exam_type: string | null;
  total_marks: string | null;
  duration: string | null;
  question_style: string | null;
  question_count: string | null;
  topics: string | null;
  /** Agentic engine: the model may capture the school (from words or the photo). */
  school_name?: string | null;
  ready: boolean;
}

export type ComposeMode = "instant" | "interview" | "chat";

/** A template school document (letter/application/notice/certificate…) the
 *  chat composes instead of an exam paper. Flat, printable fields — mirrors
 *  backend app/schemas/document.py SchoolDocument. */
/** The set_layout worker's knobs — they ride INSIDE the artifact JSON and
 *  drive BOTH renderers (this preview + the server-side PDF). Values mirror
 *  backend/app/services/artifact_layout.py. */
export interface PaperLayout {
  columns?: "auto" | "one" | "two";
  line_spacing?: "compact" | "normal" | "relaxed";
  text_size?: "small" | "normal" | "large";
  margins?: "narrow" | "normal" | "wide";
  /** Where MCQ options print: below — on the next line(s) under the
   *  question (the classic print flow, also the "auto" default); inline —
   *  on the same line right after the question. Mirrors the backend. */
  option_style?: "auto" | "inline" | "below";
  /** EXACT page margins in inches (the numeric margin knob — "margins
   *  0.12"). When set it beats the margins preset in BOTH renderers. */
  margin_in?: number | null;
}

export interface SchoolDocument {
  template: string;
  title: string;
  school_name: string;
  date_line: string;
  to_line: string;
  from_line: string;
  subject_line: string;
  salutation: string;
  body: string[];
  bullets: string[];
  closing: string;
  signature_name: string;
  signature_role: string;
  cc_line: string;
  language: string;
  /** The live layout (set_layout skill) — rendered by DocumentPaper and the PDF. */
  layout?: PaperLayout | null;
}

// ---------------------------------------------------------------------------
// THE AUTONOMOUS DOCUMENT ARCHITECT artifact (the de-skilling pivot):
// the document IS a complete self-contained A4 HTML string, versioned.
// ---------------------------------------------------------------------------

/** One versioned state of an A4 html document — the previewer's chips. */
export interface DocumentVersion {
  v: number;
  note?: string;
  origin?: "author" | "direct" | "net" | "regenerate" | "vision_qa" | string;
  at?: string;
  html: string;
}

/** The live document artifact: strict A4 sheets the preview renders exactly
 *  as they print (true WYSIWYG), with the full version history on board. */
export interface DocumentArtifact {
  kind: "html";
  doc_id: string;
  template?: string;
  title: string;
  language?: string;
  /** The CURRENT version's html (fast path — no version lookup needed). */
  html: string;
  versions: DocumentVersion[];
  current: number;
  pages?: number;
}

export type LiveDocument = SchoolDocument | DocumentArtifact;

export function isHtmlArtifact(d: LiveDocument | null | undefined): d is DocumentArtifact {
  return !!d && (d as DocumentArtifact).kind === "html" && typeof (d as DocumentArtifact).html === "string";
}

/** A visual template of the carousel (server-owned library) — the metadata
 *  AND the complete A4 html: the thumbnail renders the real document. */
export interface TemplateDef {
  id: string;
  name: string;
  category: string;
  description: string;
  accent: string;
  html: string;
}

export interface ComposeSessionState {
  id: string;
  title: string;
  language: string;
  mode?: ComposeMode; // instant (default) | interview
  paper: ExamPaperExtraction | null;
  /** The live artifact: the legacy SchoolDocument JSON OR the Architect's
   *  html A4 artifact (kind === "html") — discriminate with isHtmlArtifact. */
  document?: LiveDocument | null;
  intake?: ComposeIntake | null; // interview mode only
  messages: ComposeChatMessage[];
  created_at?: string;
  updated_at?: string;
}

async function composeJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = "Composer request failed";
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") {
        detail = body.detail;
      } else if (Array.isArray(body?.detail)) {
        // FastAPI validation dump (array of pydantic errors) — surface the
        // first human-readable message instead of "[object Object]".
        const first = body.detail[0]?.msg;
        detail = first ? `The request was rejected: ${first}` : detail;
      } else if (body?.detail) {
        detail = String(body.detail);
      }
    } catch {
      /* keep default */
    }
    const err = new Error(detail) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

/** One PDF file attached to a chat turn — the pdf-manipulation skills'
 *  (merge / extract / watermark) input. Max 6 files, ~2.5MB decoded each
 *  (serverless body-limit reality, mirrored from the backend schema). */
export interface ComposeFilePayload {
  name: string;
  data_url: string;
}

// ---------------------------------------------------------------------------
// Model select — SMART MODELING (user mandate, 2026-11-14): the default is
// "auto" — the brain routes itself per message on the backend: NO sources ->
// Flash-Lite; Urdu/English WITH sources -> Flash (thinking low/medium);
// Sindhi WITH sources or an explicit OCR ask -> Flash 3.6 (thinking
// medium/high). A teacher pick from THE BRAINS panel overrides the router.
// Mirrors the backend's compose_agent.CHAT_MODEL_REGISTRY (unknown ids fall
// back server-side).
// ---------------------------------------------------------------------------

export interface ChatModelOption {
  id: string;
  label: string;
  desc: string;
}

export const CHAT_MODELS: ChatModelOption[] = [
  { id: "auto", label: "Smart", desc: "har message pe khud chunta hai (default)" },
  { id: "gemini-3.5-flash-lite", label: "Flash-Lite", desc: "tez aur bharosemand" },
  { id: "gemini-3.5-flash", label: "Flash", desc: "balanced" },
  { id: "gemini-3.7-flash", label: "Flash 3.7", desc: "sab se strong" },
];

export const DEFAULT_CHAT_MODEL = CHAT_MODELS[0].id;
// The OLD seeded default (before smart modeling) — a stored value of this id
// was almost never a deliberate pick, so it migrates to the Smart router.
const LEGACY_DEFAULT_CHAT_MODEL = "gemini-3.5-flash-lite";

const CHAT_MODEL_KEY = "sd_chat_model";

/** The device's selected chat model (SSR-safe). */
export function getChatModel(): string {
  if (typeof window === "undefined") return DEFAULT_CHAT_MODEL;
  try {
    const v = window.localStorage.getItem(CHAT_MODEL_KEY);
    if (v === LEGACY_DEFAULT_CHAT_MODEL) {
      // one-time migration: the old seed default becomes the Smart router
      window.localStorage.setItem(CHAT_MODEL_KEY, DEFAULT_CHAT_MODEL);
      return DEFAULT_CHAT_MODEL;
    }
    return CHAT_MODELS.some((m) => m.id === v) ? (v as string) : DEFAULT_CHAT_MODEL;
  } catch {
    return DEFAULT_CHAT_MODEL;
  }
}

export function setChatModel(id: string): void {
  try {
    if (CHAT_MODELS.some((m) => m.id === id)) window.localStorage.setItem(CHAT_MODEL_KEY, id);
  } catch {
    /* best-effort — storage may be full or partitioned */
  }
}

export function chatModelLabel(id: string): string {
  return CHAT_MODELS.find((m) => m.id === id)?.label ?? id;
}

/** DETERMINISTIC paper-set version switch (the tabs' 'Make main') — the
 *  backend swaps the stored paper for real; no model call involved. */
export async function selectPaperVersion(
  sessionId: string,
  version: number
): Promise<ComposeSessionState> {
  const res = await fetch(`${API_BASE}/compose/${sessionId}/select_version`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ version }),
  });
  return composeJson<ComposeSessionState>(res);
}

// ---------------------------------------------------------------------------
// PAPER model select (user mandate: "add paper model selection") — the
// teacher ALSO picks the brain that WRITES/EDITS papers and documents; the
// chat orchestrator stays on its own picker above. Mirrors the backend's
// compose_agent.PAPER_MODEL_REGISTRY (unknown ids fall back server-side).
// ---------------------------------------------------------------------------

export const PAPER_MODELS: ChatModelOption[] = [
  { id: "auto", label: "Smart", desc: "har turn pe khud chunta hai (default)" },
  { id: "gemini-3.5-flash", label: "Paper 3.5", desc: "tez, bharosemand" },
  { id: "gemini-3.6-flash", label: "Paper 3.6", desc: "vision-strong" },
  { id: "gemini-3.7-flash", label: "Paper 3.7", desc: "strongest, slower" },
  { id: "gemini-3.8-flash", label: "Paper 3.8", desc: "newest" },
];

export const DEFAULT_PAPER_MODEL = PAPER_MODELS[0].id;

const PAPER_MODEL_KEY = "sd_paper_model";

/** The device's selected paper-engine model (SSR-safe). */
export function getPaperModel(): string {
  if (typeof window === "undefined") return DEFAULT_PAPER_MODEL;
  try {
    const v = window.localStorage.getItem(PAPER_MODEL_KEY);
    return PAPER_MODELS.some((m) => m.id === v) ? (v as string) : DEFAULT_PAPER_MODEL;
  } catch {
    return DEFAULT_PAPER_MODEL;
  }
}

export function setPaperModel(id: string): void {
  try {
    if (PAPER_MODELS.some((m) => m.id === id)) window.localStorage.setItem(PAPER_MODEL_KEY, id);
  } catch {
    /* best-effort — storage may be full or partitioned */
  }
}

export function paperModelLabel(id: string): string {
  return PAPER_MODELS.find((m) => m.id === id)?.label ?? id;
}

// ---------------------------------------------------------------------------
// VOICE model select (#57, rebuilt #62 — THE ONE WIRE): the brain behind
// Golu's hands-free voice. The old two-family picker (LIVE + the relay
// trio) is gone: every pick is the Gemini Live API now, and the BACKEND
// owns the model name + the credential (the bootstrap mints an ephemeral
// token; the browser only opens the socket it configures). "auto" rides
// the backend's deployed default (gemini-3.8-live — the teacher's pick);
// the explicit entry is the same wire spelled out. Unknown ids fall back
// to Auto on read. A change applies from the NEXT voice session.
// ---------------------------------------------------------------------------

export const VOICE_MODELS: ChatModelOption[] = [
  { id: "auto", label: "Live 3.8 (Golu)", desc: "naya real-time live dimagh — default" },
  { id: "gemini-3.8-live", label: "Live 3.8", desc: "gemini-3.8-live — same wire, explicit pick" },
];
// THE ONE WIRE (#62): the old relay trio (transcribe → converse → speak)
// and the retired Live names are gone — every pick is the Gemini Live API;
// "auto" resolves to the backend's deployed default (gemini-3.8-live), the
// explicit entry is the same wire spelled out. The BACKEND owns the model
// name and the key now — the browser only opens the socket the bootstrap
// configures, so a retired name can never strand a session again.

export const DEFAULT_VOICE_MODEL = VOICE_MODELS[0].id;

const VOICE_MODEL_KEY = "sd_voice_model";

/** #62: every pick is the Live wire now — kept for call-site compat. */
export function voiceModelIsLive(_id: string): boolean {
  return true;
}

/** The device's selected voice brain (SSR-safe). */
export function getVoiceModel(): string {
  if (typeof window === "undefined") return DEFAULT_VOICE_MODEL;
  try {
    const v = window.localStorage.getItem(VOICE_MODEL_KEY);
    return VOICE_MODELS.some((m) => m.id === v) ? (v as string) : DEFAULT_VOICE_MODEL;
  } catch {
    return DEFAULT_VOICE_MODEL;
  }
}

export function setVoiceModel(id: string): void {
  try {
    if (VOICE_MODELS.some((m) => m.id === id)) {
      window.localStorage.setItem(VOICE_MODEL_KEY, id);
      // The engines' pick is read at session start; the event lets any
      // live listener (a future in-session indicator) re-read instantly.
      window.dispatchEvent(new CustomEvent("sd-voice-model-change"));
    }
  } catch {
    /* best-effort — storage may be full or partitioned */
  }
}

export function voiceModelLabel(id: string): string {
  return VOICE_MODELS.find((m) => m.id === id)?.label ?? id;
}

/** The wire body of one teacher turn — shared by the sync and streaming
 *  send paths. A photo-only turn (empty composer) must send text: null —
 *  the literal empty string hit the backend's field-level min_length and
 *  422'd with a raw pydantic dump (the exact "upload an image threw an
 *  error" bug). Attachments ride -> text nulls. The first photo also rides
 *  image_data_url (the single-camera contract). `regenerate` is the RETRY
 *  button (user mandate: a retry option for a fully generated answer) — the
 *  backend re-runs the creation skill for a fresh alternative of the last
 *  artifact and releases the mandatory-interrogation gate for it.
 *  `memoryIndex` is THE DEVICE LIBRARY (user mandate: local memories + past
 *  chats) — the compact roster the recall_paper skill searches; the full
 *  artifacts stay in localStorage and are pulled by chat_id on open. */
export function composeTurnBody(
  text: string,
  images?: string[],
  files?: ComposeFilePayload[],
  model?: string,
  paperModel?: string,
  regenerate?: boolean,
  memoryIndex?: Array<Record<string, unknown>>,
  template?: string,
  /** THE USER TEMPLATE (#46): the uploaded design's own html — rides only
   *  when the pick is `user:<id>` (the library can never know that id). */
  templateHtml?: string
): Record<string, unknown> {
  const hasImages = !!images && images.length > 0;
  const hasFiles = !!files && files.length > 0;
  const base: Record<string, unknown> =
    hasImages || hasFiles
      ? {
          text: text || null,
          ...(hasImages ? { image_data_url: images![0] } : {}),
          ...(hasImages && images!.length > 1
            ? { images: images!.slice(1).map((u) => ({ data_url: u })) }
            : {}),
          ...(hasFiles ? { files } : {}),
        }
      : { text: text || (regenerate ? null : text) };
  const withModels = {
    ...base,
    ...(model ? { model } : {}),
    ...(paperModel ? { paper_model: paperModel } : {}),
    ...(regenerate ? { regenerate: true } : {}),
    ...(memoryIndex && memoryIndex.length ? { memory_index: memoryIndex } : {}),
    // THE TEMPLATE PICK (the strict UX flow): the tapped card's id — the
    // author engine starts from that design. Rides until a document lands.
    ...(template ? { template } : {}),
    // THE USER TEMPLATE'S OWN HTML (#46) — outranks the library resolution.
    ...(template && template.startsWith("user:") && templateHtml
      ? { template_base_html: templateHtml }
      : {}),
  };
  return withModels;
}

/** One question card of the ask_details interrogation panel — the agent's
 *  ask_details tool call, sanitized server-side. Answers ride back to the
 *  engine as a normal "Label: answer" message (the model save_intakes them). */
export interface PanelQuestion {
  id: string;
  label: string;
  type: "choice" | "multi" | "text";
  options: string[];
}

export interface PanelData {
  intro?: string;
  questions: PanelQuestion[];
}

/** Client-held session state sent back when the serving instance rotated
 *  (send -> 404 "not found on this server instance"): the backend rebuilds
 *  the conversation, paper and intake from this payload and runs the pending
 *  turn in the SAME request — the rotation stays invisible to the teacher. */
export interface ComposeRestorePayload {
  history: Array<{
    role: "teacher" | "assistant";
    text: string;
    meta?: ComposeMessageMeta | null;
  }>;
  paper?: ExamPaperExtraction | null;
  document?: LiveDocument | null;
  intake?: ComposeIntake | null;
  language?: string | null;
  title?: string | null;
}

/** True when an API error is the honest "instance rotated" 404 — the active
 *  chat can rebuild itself from client state (see createComposeSession). */
export function isSessionGoneError(e: unknown): boolean {
  if (e && typeof e === "object" && (e as { status?: number }).status === 404) return true;
  const msg = e instanceof Error ? e.message.toLowerCase() : "";
  return msg.includes("not found on this server instance");
}

/** Create a session; pass the first teacher message to compose immediately
 *  (instant mode), or mode="interview" to start the conversational
 *  interrogation — the engine asks one question per turn and composes once
 *  the intake checklist is ready.
 *  A photo-first start passes imageDataUrl here so create + first turn are
 *  ONE request (rotation-proof); restore rebuilds a rotated session. */
/** Hard client-side cap on the long agent calls. The serverless function
 *  budget is 300s (vercel.json maxDuration) — abort a tick before it so a
 *  hung connection NEVER leaves the teacher staring at "working…" forever.
 *  Stays inside the FIFO queue; the signal rides the init through it.
 *  The error message is bilingual Roman Urdu + English (user mandate). */
const AGENT_TURN_TIMEOUT_MS = 300_000;

async function agentTurnFetch(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, AGENT_TURN_TIMEOUT_MS);
  const onExternalAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", onExternalAbort);
  }
  try {
    return await queuedFetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      // THE SLOW-TURN LAW (#51): the client watchdog fired while the server
      // may STILL be running the turn — a plain retryable error here made
      // the visible-retry loop RE-SEND the same turn (a second reply, a
      // second document version). The timeout lands as an engine-seen
      // error: honest card, no silent re-send.
      if (timedOut && !signal?.aborted) {
        throw new StreamTurnError(agentTurnError().message, { engine: true });
      }
      throw agentTurnError();
    }
    throw e;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}

function agentTurnError(): Error {
  return new Error(
    "The engine took too long on that one — please send it again. " +
      "(Engine ko waqt zyada laga — meharbani kar ke dobara bhej dein.)"
  );
}

export async function createComposeSession(
  firstMessage?: string,
  mode?: ComposeMode,
  imageDataUrl?: string,
  restore?: ComposeRestorePayload,
  files?: ComposeFilePayload[],
  images?: string[],
  model?: string,
  paperModel?: string,
  memoryIndex?: Array<Record<string, unknown>>,
  template?: string
): Promise<ComposeSessionState> {
  const res = await agentTurnFetch(`${API_BASE}/compose`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      first_message: firstMessage || null,
      mode: mode || "instant",
      ...(imageDataUrl ? { image_data_url: imageDataUrl } : {}),
      ...(images && images.length ? { images: images.map((u) => ({ data_url: u })) } : {}),
      ...(restore ? { restore } : {}),
      ...(files && files.length ? { files } : {}),
      ...(model ? { model } : {}),
      ...(paperModel ? { paper_model: paperModel } : {}),
      ...(memoryIndex && memoryIndex.length ? { memory_index: memoryIndex } : {}),
      ...(template ? { template } : {}),
    }),
  });
  return composeJson<ComposeSessionState>(res);
}

export async function fetchComposeSession(
  sessionId: string
): Promise<ComposeSessionState> {
  const res = await queuedFetch(`${API_BASE}/compose/${sessionId}`, {
    headers: getHeaders(),
  });
  if (!res.ok) {
    // carry the status so callers can tell "gone" (instance rotated) from
    // a transient failure and prune their local registry accordingly
    const err = new Error("That chat isn't available right now.") as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return composeJson<ComposeSessionState>(res);
}

/** One row of the sidebar's chat list — the server rows (GET /api/compose)
 *  and the device library rows share this shape; the library adds the
 *  snippet + artifact label the server list does not carry. */
export interface ComposeSessionSummary {
  id: string;
  title: string;
  mode: string;
  has_paper: boolean;
  created_at: string | null;
  updated_at: string | null;
  /** Device-library extras (absent on server rows): the sidebar shows them
   *  under the title — the last words spoken and what was made. */
  last_snippet?: string;
  artifact_label?: string;
  /** True when the row came from this device's library. */
  local?: boolean;
}

/** List every compose session for this device, newest activity first.
 *  Accepts BOTH wire shapes — the API returns {"sessions": [...]}; a bare
 *  array is tolerated defensively (integration E2E caught the mismatch:
 *  the sidebar was permanently "No chats yet"). */
export async function listComposeSessions(): Promise<ComposeSessionSummary[]> {
  const res = await queuedFetch(`${API_BASE}/compose`, {
    headers: getHeaders(),
  });
  const data = await composeJson<unknown>(res);
  const rows = Array.isArray(data)
    ? data
    : (data as { sessions?: unknown[] } | null | undefined)?.sessions;
  return Array.isArray(rows) ? (rows as ComposeSessionSummary[]) : [];
}

// ---------------------------------------------------------------------------
// Device-local session registry
// ---------------------------------------------------------------------------

const SESSION_REGISTRY_KEY = "sd_session_registry";
const REGISTRY_CAP = 50;

function readRegistry(): ComposeSessionSummary[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SESSION_REGISTRY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is ComposeSessionSummary => !!x && typeof (x as ComposeSessionSummary).id === "string")
      : [];
  } catch {
    return [];
  }
}

function writeRegistry(list: ComposeSessionSummary[]): void {
  try {
    window.localStorage.setItem(SESSION_REGISTRY_KEY, JSON.stringify(list.slice(0, REGISTRY_CAP)));
  } catch {
    /* best-effort — storage may be full or partitioned */
  }
}

/** Remember/refresh a session this device created or opened. The sidebar
 *  merges this with the server list: on serverless per-instance storage a
 *  list call can land on a lambda that has never seen this device's
 *  sessions — the registry keeps them reachable from this device. */
export function rememberSession(s: ComposeSessionSummary): void {
  if (typeof window === "undefined") return;
  writeRegistry([s, ...readRegistry().filter((x) => x.id !== s.id)]);
}

/** Drop a session from the device registry (deleted, or 404-gone). */
export function forgetSession(id: string): void {
  if (typeof window === "undefined") return;
  writeRegistry(readRegistry().filter((x) => x.id !== id));
}

/** The device registry as-is (used to seed the sidebar before/without the
 *  server list). */
export function listLocalSessions(): ComposeSessionSummary[] {
  return readRegistry();
}

/** Server rows give freshness; the DEVICE LIBRARY rows give the unique
 *  local titles + snippets (the mandate: unique naming, local memory).
 *  On conflict the local row's title wins — the teacher named this chat.
 *  The merge sorts by last activity — a year-old chat never hides just
 *  because the server forgot it. */
export function mergeSessionLists(
  server: ComposeSessionSummary[],
  local: ComposeSessionSummary[]
): ComposeSessionSummary[] {
  const byId = new Map<string, ComposeSessionSummary>();
  for (const s of server) byId.set(s.id, { ...s, local: false });
  for (const l of local) {
    const existing = byId.get(l.id);
    byId.set(l.id, existing ? { ...existing, ...l, local: true } : { ...l, local: true });
  }
  const recency = (s: ComposeSessionSummary) =>
    new Date(s.updated_at || s.created_at || 0).getTime() || 0;
  return [...byId.values()].sort((a, b) => recency(b) - recency(a));
}

/** Derive a sidebar row from a full session payload (after create/send/
 *  rename turns) so the registry stays fresh without an extra request. */
export function sessionSummaryOf(s: ComposeSessionState): ComposeSessionSummary {
  return {
    id: s.id,
    title: s.title || "New paper",
    mode: s.mode ?? "chat",
    has_paper: !!s.paper || !!s.document,
    created_at: s.created_at ?? null,
    updated_at: s.updated_at ?? null,
  };
}

/** Rename a chat (sidebar ⋯ menu). Returns the refreshed session. */
export async function renameComposeSession(
  sessionId: string,
  title: string
): Promise<ComposeSessionState> {
  const res = await queuedFetch(`${API_BASE}/compose/${sessionId}`, {
    method: "PATCH",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ title }),
  });
  return composeJson<ComposeSessionState>(res);
}

/** Send a teacher turn. Attach ANY number of photos (downscaled JPEG data
 *  URLs — camera captures AND picked images ride the same list) and/or PDF
 *  files (the pdf-manipulation skills' input) — text may be empty when only
 *  attachments are sent. `model` is the model-select pick (rides the turn;
 *  validated server-side). */
export async function sendComposeMessage(
  sessionId: string,
  text: string,
  images?: string[],
  files?: ComposeFilePayload[],
  model?: string,
  paperModel?: string,
  signal?: AbortSignal,
  regenerate?: boolean,
  memoryIndex?: Array<Record<string, unknown>>,
  template?: string
): Promise<ComposeSessionState> {
  const res = await agentTurnFetch(
    `${API_BASE}/compose/${sessionId}/messages`,
    {
      method: "POST",
      headers: getHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(
        composeTurnBody(text, images, files, model, paperModel, regenerate, memoryIndex, template)
      ),
    },
    signal
  );
  return composeJson<ComposeSessionState>(res);
}

// ---------------------------------------------------------------------------
// LIVE SKILL STREAM (user mandate: "show what skills being used and their
// progress and current status") — NDJSON events from
// POST /compose/{id}/messages/stream while the turn runs.
// ---------------------------------------------------------------------------

/** One live event of the streaming turn. type=status carries the coarse
 *  phase (thinking|working|retry); type=skill carries one skill's live status
 *  (running with detail — e.g. "page 2 of 5" — then done with summary, or
 *  failed/blocked with an honest reason); type=token carries one live slice
 *  of the reply text (the answer renders AS the model writes it); type=final
 *  carries the full session; type=error carries a bilingual failure
 *  (engine=true means the turn already ran server-side — never silently
 *  re-send it). */
export interface SkillEvent {
  type: "status" | "skill" | "paper" | "final" | "error" | "templates" | "onboarding" | "clarify" | "token" | "thinking";
  phase?: string;
  skill?: string;
  status?: "running" | "done" | "failed" | "blocked";
  detail?: string;
  summary?: string;
  ms?: number;
  session?: ComposeSessionState;
  /** paper events — the LIVE artifact snapshot: the paper/document the
   *  moment a skill REALLY mutated it (real-time preview — the artifact
   *  lands on screen mid-turn, never only at the verdict). A null slot is
   *  honest: documents replace papers and vice versa. While a paper set is
   *  still building, paper.paper_set holds the categories finished so far. */
  paper?: ExamPaperExtraction | null;
  document?: LiveDocument | null;
  /** templates events — the LEGACY carousel trigger (old sessions); the
   *  current protocol sends the onboarding event instead. */
  category?: string;
  /** onboarding events — THE GUIDED ONBOARDING opens (the deterministic
   *  flow net or the model's <guided_onboarding> block): the template
   *  carousel + the at-most-7 question form render as one card under the
   *  streaming reply. category_locked: the teacher's own words named the
   *  document type — Step 1 is skipped. prefilled: the details they
   *  ALREADY gave — never re-asked, they ride into the request. */
  questions?: Array<Record<string, unknown>>;
  category_locked?: boolean;
  prefilled?: Array<Record<string, unknown>>;
  /** onboarding events — every category's intake-applied question set: the
   *  ask-first card (empty category) opens the picked type's form from it. */
  question_sets?: Record<
    string,
    { questions?: Array<Record<string, unknown>>; prefilled?: Array<Record<string, unknown>> }
  >;
  /** clarify events — THE FREE CLARITY CARD (#46): Golu's OWN questions
   *  for documents that fit no template shelf (the model's <clarify> block,
   *  parsed server-side; up to 3). label + optional placeholder each. */
  clarify_questions?: Array<{ label?: string; placeholder?: string }>;
  /** error events — the honest HTTP-ish code (404 rotation, 422, 503). */
  status_code?: number;
  /** error events — the REAL upstream engine code (429/503/…) when one
   *  surfaced; the client's curated retry/failure UI badges it verbatim. */
  upstream_status?: number;
  /** token events — one live slice of the reply (reset=true clears the
   *  live draft: a new agent step is speaking). */
  text?: string;
  reset?: boolean;
  /** status/phase=retry events — THE VISIBLE RETRY: the engine announced a
   *  code (429/5xx/network) and is retrying; the client renders the curated
   *  card in-chat AND fires the outside-the-website notification. */
  attempt?: number;
  max_attempts?: number;
  label?: string;
  /** status/heartbeat events (#58) — the engine's self-replacing liveness
   *  tick ("Golu soch raha hai · 42s") during the silent thinking window. */
  heartbeat?: boolean;
  /** status/heartbeat events — the ticker's current words. */
  message?: string;
  /** thinking events (#58, "stream every thinking block") — one live delta
   *  of the model's reasoning summary; the strip accumulates them. */
  thinking?: boolean;
}

/** An error from the streaming path. `status` set = the server answered
 *  with a real HTTP status (404 → the instance rotated; the caller's
 *  restore path handles it). `engine=true` = the turn already ran (or its
 *  apology was persisted) server-side — re-sending would duplicate it.
 *  `upstream` = the REAL code the engine hit (429/503/…) for the badge. */
export class StreamTurnError extends Error {
  status?: number;
  engine: boolean;
  upstream?: number;
  constructor(message: string, opts?: { status?: number; engine?: boolean; upstream?: number }) {
    super(message);
    this.status = opts?.status;
    this.engine = opts?.engine ?? false;
    this.upstream = opts?.upstream;
  }
}

// THE VISIBLE RETRY — the transport half (user mandate, 2026-11-15): when
// the network itself fails (the stream POST answered with an odd code, or
// died before it started), the client announces the code in-chat (curated
// card) + outside the website (native notification + title pulse) and
// re-sends — bounded, every attempt announced. Engine codes are the
// BACKEND's half: the server announces + retries inside the stream.
export const RETRY_MAX_ATTEMPTS = 3;
const RETRYABLE_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

/** undefined (a network death — no status at all) counts as retryable. */
export function isRetryableStatus(status?: number): boolean {
  return status === undefined || RETRYABLE_STATUSES.has(status);
}

/** Stream one teacher turn with LIVE skill events. Not on the FIFO queue —
 *  the stream IS the long call, and blocking the queue behind it would
 *  freeze every other request for the whole turn. `onToken` receives the
 *  reply text AS the model writes it (THE LIVE ANSWER — the answer bubble
 *  grows on screen while the turn is still running). */
export async function streamComposeTurn(
  sessionId: string,
  body: Record<string, unknown>,
  onEvent: (ev: SkillEvent) => void,
  signal?: AbortSignal,
  onToken?: (text: string, reset: boolean) => void
): Promise<ComposeSessionState> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, AGENT_TURN_TIMEOUT_MS);
  const onExternalAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", onExternalAbort);
  }
  let started = false;
  try {
    const res = await fetch(`${API_BASE}/compose/${sessionId}/messages/stream`, {
      method: "POST",
      headers: getHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "The live turn failed" }));
      throw new StreamTurnError(err.detail || "The live turn failed", { status: res.status });
    }
    started = true;
    const reader = res.body?.getReader();
    if (!reader) {
      throw new StreamTurnError("Streaming is not supported in this browser");
    }
    const decoder = new TextDecoder();
    let buf = "";
    let finalSession: ComposeSessionState | null = null;
    const handle = (ev: SkillEvent) => {
      if (ev.type === "token") {
        // THE LIVE ANSWER — never reaches the rail; the draft bubble eats it.
        if (onToken) onToken(ev.text || "", ev.reset === true);
        return;
      }
      if (ev.type === "final" && ev.session) finalSession = ev.session;
      onEvent(ev);
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let ev: SkillEvent;
        try {
          ev = JSON.parse(line) as SkillEvent;
        } catch {
          continue; // a torn line — the next chunk re-syncs on the newline
        }
        handle(ev);
        if (ev.type === "error") {
          throw new StreamTurnError(ev.detail || "The turn failed", {
            status: ev.status_code ?? 503,
            engine: true,
            upstream: ev.upstream_status,
          });
        }
      }
    }
    // THE FLUSH (found live in the sandbox): a final line without its
    // trailing newline (a proxy or a re-chunked body can strip it) must
    // still count — the last event IS the verdict.
    const tailLine = buf.trim();
    if (tailLine) {
      try {
        const ev = JSON.parse(tailLine) as SkillEvent;
        handle(ev);
      } catch {
        /* a torn tail — the timeout verdict below stands */
      }
    }
    if (!finalSession) {
      throw new StreamTurnError("The turn ended without a result", {
        engine: true,
        status: 503,
      });
    }
    return finalSession;
  } catch (e) {
    if (e instanceof StreamTurnError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") {
      // THE SLOW-TURN LAW (#51): the 300s watchdog fired while the server
      // may STILL be running the turn — the old plain error counted as
      // retryable and the visible-retry loop re-sent it (a duplicate reply
      // for one ask). Engine-seen = never silently re-sent.
      if (timedOut && !signal?.aborted) {
        throw new StreamTurnError(agentTurnError().message, { engine: true });
      }
      throw agentTurnError();
    }
    // A network death AFTER the stream started means the turn may already
    // have run server-side — mark it so the caller never silently re-sends.
    throw new StreamTurnError(
      e instanceof Error ? e.message : "The live turn failed",
      { engine: started }
    );
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}

/** Download the session's rendered paper as a PDF blob. */
export async function fetchComposePdf(sessionId: string): Promise<Blob> {
  const res = await queuedFetch(`${API_BASE}/compose/${sessionId}/pdf`, {
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("The paper file is not ready yet");
  return res.blob();
}

/** Download a PDF the agent's pdf-manipulation skills produced (merged /
 *  extracted / split / watermarked) as a blob. */
export async function fetchComposeFile(fileId: string): Promise<Blob> {
  const res = await queuedFetch(`${API_BASE}/compose/files/${fileId}`, {
    headers: getHeaders(),
  });
  if (!res.ok) {
    throw new Error(
      "That file isn't available right now — produce it again in the chat."
    );
  }
  return res.blob();
}

export async function deleteComposeSession(sessionId: string): Promise<void> {
  const res = await queuedFetch(`${API_BASE}/compose/${sessionId}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (!res.ok) throw new Error("Could not delete the compose session");
}

// ---------------------------------------------------------------------------
// VOICE — THE LIVE SESSION AUTHORITY (#62): the browser opens the socket
// the backend's bootstrap configures (gemini-3.8-live, thinking off, the
// two document tools on). The API key itself stays server-side: the
// bootstrap answers with an EPHEMERAL TOKEN (uses=1); when the token
// endpoint refuses, a BYOK key may ride back (it is already the teacher's)
// — and with neither, kind "none" arms the turn mode, whose brain and
// voice run server-side. NO platform key ever reaches the browser (#63).
// ---------------------------------------------------------------------------

/** The wire shape of POST /voice/session. */
export interface VoiceSessionBootstrap {
  model: string;
  /** The LiveConnectConfig — sent on ai.live.connect() verbatim. */
  setup: Record<string, unknown>;
  /** "token" = the ephemeral mint; "key" = the teacher's own BYOK key
   *  (never the platform's); "none" = no browser credential — the engine
   *  arms STRAIGHT into the one-call turn mode (#63). */
  credential: { value: string; kind: "token" | "key" | "none" };
  /** The SDK's apiVersion law — "v1alpha" for ephemeral tokens, null for
   *  the key passthrough and the none kind (the SDK default applies). */
  api_version: string | null;
  expires_at: string | null;
}

/** The voice session's brain facts — the bootstrap weaves them into Golu's
 *  prompt and the tools' bookkeeping. */
export interface VoiceSessionFacts {
  language: string;
  session_title?: string | null;
  paper_language?: string | null;
  panel?: Array<{ label: string; options: string[] }> | null;
  intakes?: Array<{ label: string; value: string }>;
}

/** One bootstrap -> the full Live session contract. Throws with the
 *  teacher-friendly reason on any failure (503 body is honest Roman Urdu). */
export async function startVoiceSession(facts: VoiceSessionFacts): Promise<VoiceSessionBootstrap> {
  const res = await fetch(`${API_BASE}/compose/voice/session`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      language: facts.language,
      session_title: facts.session_title || null,
      paper_language: facts.paper_language || null,
      panel: facts.panel?.length ? facts.panel : null,
      intakes: facts.intakes || [],
    }),
  });
  if (!res.ok) {
    let detail = `voice session refused (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      /* the status line carries the rest */
    }
    throw new Error(detail);
  }
  const body = (await res.json()) as VoiceSessionBootstrap;
  if (!body?.credential?.value || !body?.model || !body?.setup) {
    throw new Error("voice session ne adhoora jawab diya");
  }
  return body;
}

/** One Live function call -> its response (rides back into
 *  sendToolResponse). Deterministic + stateless: the call carries the
 *  panel/intakes as the browser knows them; the backend merges and
 *  returns the new state. */
export async function runVoiceTool(payload: {
  name: string;
  args: Record<string, unknown>;
  panel?: Array<{ label: string; options: string[] }> | null;
  intakes?: Array<{ label: string; value: string }>;
}): Promise<Record<string, unknown>> {
  const res = await fetch(`${API_BASE}/compose/voice/tool`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      name: payload.name,
      args: payload.args || {},
      panel: payload.panel?.length ? payload.panel : null,
      intakes: payload.intakes || [],
    }),
  });
  if (!res.ok) {
    let detail = `voice tool refused (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      /* keep the status line */
    }
    throw new Error(detail);
  }
  return (await res.json()) as Record<string, unknown>;
}

/** The wire-2 one-call turn's response: the reply text AND its voice come
 *  back inline (the TTS rode the same request server-side). */
export interface VoiceTurnResult {
  reply: string;
  audio_wav_b64: string;
  /** The words the brain heard — wire 2's rebuild of wire 1's input
   *  transcription (the teacher's own words on screen, #63). */
  heard?: string | null;
  intakes?: Array<{ label: string; value: string }>;
  ready?: boolean;
  request_text?: string | null;
}

/** THE ONE-CALL TURN (wire 2, the geo-honest fallback): one buffered VAD
 *  utterance -> the audio-in brain (same function-calling tools, thinking
 *  off) -> tool calls executed server-side -> the reply spoken inline.
 *  One POST for the whole conversational turn. */
export async function voiceTurn(payload: {
  audio_data_url: string;
  language: string;
  session_title?: string | null;
  paper_language?: string | null;
  panel?: Array<{ label: string; options: string[] }> | null;
  intakes?: Array<{ label: string; value: string }>;
  history?: Array<{ role: string; text: string }>;
}): Promise<VoiceTurnResult> {
  const res = await fetch(`${API_BASE}/compose/voice/turn`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      audio_data_url: payload.audio_data_url,
      language: payload.language,
      session_title: payload.session_title || null,
      paper_language: payload.paper_language || null,
      panel: payload.panel?.length ? payload.panel : null,
      intakes: payload.intakes || [],
      history: (payload.history || []).slice(-8),
    }),
  });
  if (!res.ok) {
    let detail = `Golu ka dimagh busy hai (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      /* the status line carries the rest */
    }
    throw new Error(detail);
  }
  return (await res.json()) as VoiceTurnResult;
}

// ---------------------------------------------------------------------------
// THE TEMPLATE LIBRARY (the strict UX flow) + THE VISION SELF-CORRECTION LOOP
// ---------------------------------------------------------------------------

let templatesCache: TemplateDef[] | null = null;
let categoriesCache: ComposeCategory[] | null = null;
/** THE SERVER-OWNED QUESTION SETS (the /templates payload's `question_sets`):
 *  category id → that category's default fields. The ask-first card opens
 *  the picked type's questions from here — the client never invents fields. */
let questionSetsCache: Record<string, TemplateQuestionSeed[]> | null = null;

/** A raw question row exactly as the server ships it. */
export interface TemplateQuestionSeed {
  id: string;
  label: string;
  placeholder: string;
  type: string; // text | date
  required: boolean;
}

/** The picked category's default question set from the server catalog (null
 *  when the catalog hasn't loaded or the category is unknown). */
export function composeQuestionSet(categoryId: string): TemplateQuestionSeed[] | null {
  if (!categoryId) return null;
  return questionSetsCache?.[categoryId] || null;
}

/** A DOCUMENT CATEGORY (Stage 1 of the fixed flow) — the grid the teacher
 *  picks from before any template is shown. */
export interface ComposeCategory {
  id: string;
  label: string;
  blurb?: string;
}

/** The client-side fallback (matches the server's canonical order) — used
 *  when an older backend hasn't learned categories yet. */
const FALLBACK_CATEGORIES: ComposeCategory[] = [
  { id: "application", label: "Application", blurb: "Leave, resign, request — to a principal or an HR office" },
  { id: "exam", label: "Exam Paper", blurb: "Class tests and term exams with marks and sections" },
  { id: "letter", label: "Letter", blurb: "Official school letters on a letterhead" },
  { id: "worksheet", label: "Worksheet", blurb: "Practice sheets, fill-in-the-blanks, activities" },
  { id: "notice", label: "Notice", blurb: "Announcements for parents, staff or the notice board" },
  { id: "certificate", label: "Certificate", blurb: "Appreciation and participation awards" },
  { id: "cover", label: "Cover Page", blurb: "Project and assignment cover sheets" },
  { id: "invoice", label: "Invoice / Bill", blurb: "Fee bills, receipts and payment records" },
  { id: "general", label: "Other / General", blurb: "Any other A4 document — clean starting points" },
];

/** The categories catalog (GET /compose/templates) — the canonical, ordered
 *  Stage-1 list. Falls back to the built-in set, and (worst case) to the
 *  distinct categories found in the templates themselves. */
export async function fetchComposeCategories(): Promise<ComposeCategory[]> {
  if (categoriesCache && categoriesCache.length) return categoriesCache;
  try {
    await fetchComposeTemplates(); // warms both caches in one request
  } catch {
    /* the fallback below still gives a usable grid */
  }
  if (categoriesCache && categoriesCache.length) return categoriesCache;
  if (templatesCache && templatesCache.length) {
    const seen: ComposeCategory[] = [];
    for (const t of templatesCache) {
      if (!seen.some((c) => c.id === t.category)) {
        const fb = FALLBACK_CATEGORIES.find((c) => c.id === t.category);
        seen.push(fb || { id: t.category, label: t.category, blurb: "4 designs" });
      }
    }
    return seen;
  }
  return FALLBACK_CATEGORIES;
}

/** The server-owned visual template catalog (GET /compose/templates) —
 *  metadata AND each template's complete A4 html: the carousel thumbnail
 *  renders the real document the teacher will get. Fetched once, cached in
 *  memory; a failure surfaces to the carousel (the flow needs the cards). */
export async function fetchComposeTemplates(): Promise<TemplateDef[]> {
  if (templatesCache && templatesCache.length) return templatesCache;
  const res = await queuedFetch(`${API_BASE}/compose/templates`, {
    headers: getHeaders(),
  });
  const body = await composeJson<{
    version: number;
    categories?: ComposeCategory[];
    templates: TemplateDef[];
    question_sets?: Record<string, TemplateQuestionSeed[]>;
  }>(res);
  templatesCache = Array.isArray(body.templates) ? body.templates : [];
  categoriesCache = Array.isArray(body.categories) && body.categories.length
    ? body.categories
    : null;
  questionSetsCache =
    body.question_sets && typeof body.question_sets === "object"
      ? body.question_sets
      : null;
  return templatesCache;
}

/** THE VISION QA verdict shape (POST /compose/{id}/vision-qa): "ready" —
 *  the rendering is clean; "fixed" — the VLM caught a defect and the
 *  self-heal round landed a new version; "fix_failed" — a bug was seen but
 *  the rewrite failed; "unknown" — the QA engine hiccuped (stand down,
 *  never a fake all-clear). */
export interface VisionQAResult {
  verdict: "ready" | "fixed" | "fix_failed" | "unknown";
  issues: Array<{ severity?: string; page?: number; where?: string; problem?: string }>;
  document?: DocumentArtifact | null;
  version?: number;
}

/** The Vision-Based Self-Correction Loop's client half: the rendered A4
 *  page screenshots go back to the VLM; a detected visual bug triggers an
 *  autonomous rewrite server-side and the corrected artifact comes back for
 *  a seamless hot-swap. */
export async function runVisionQA(
  sessionId: string,
  docId: string,
  screenshots: string[]
): Promise<VisionQAResult> {
  const res = await agentTurnFetch(`${API_BASE}/compose/${sessionId}/vision-qa`, {
    method: "POST",
    headers: getHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ doc_id: docId, screenshots }),
  });
  return composeJson<VisionQAResult>(res);
}

/** Deterministically point the live document at one of its stored versions
 *  (the version chips) — no model call, a real persisted mutation. */
export async function selectDocumentVersion(
  sessionId: string,
  version: number
): Promise<ComposeSessionState> {
  return selectPaperVersion(sessionId, version);
}
