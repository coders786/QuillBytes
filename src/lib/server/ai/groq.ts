import { Groq } from "groq-sdk";
import type { DocumentArtifact, SkillEvent } from "@/lib/api";
import { paginateA4HtmlWithChromium } from "../pdfGenerator";
import { fetchUrlOrGdrivePdf } from "../pythonTools";
import type { VerifiedBoardScheme } from "./boardSchemes";
import {
  buildArchitectSystemPrompt,
  buildNextDocumentArtifact,
  detectClassMismatchLeak,
  extractArtifactTag,
  extractRequestedPageCount,
  extractSubjectResearchSpec,
  isMultiPageGuideOrBooklet,
  sanitizeHtmlMathSyntax,
} from "./documentWorkflow";
import {
  classifyCitationKind,
  refineCitationTitle,
  safeDomain,
  sniffLanguage,
  type A4AuditResult,
  type CodeExecutionSummary,
  type GroundingCitation,
  type GroundingSummary,
} from "./validators";

export const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_PAPER_MODEL = "openai/gpt-oss-120b";

export type GroqReasoningEffort = "low" | "medium" | "high";

export function isGroqPaperModel(model?: string | null): boolean {
  return String(model || "").trim() === GROQ_PAPER_MODEL;
}

export function sanitizeGroqApiKey(raw?: string | null): string {
  if (!raw) return "";
  const clean = String(raw).trim().replace(/[\r\n\t]/g, "");
  if (clean.length >= 20 && !/\s/.test(clean)) {
    return clean;
  }
  return "";
}

export function extractGroqApiKeyFromRequest(req?: Request | Headers | null): string {
  if (!req) return "";
  try {
    const headers =
      "headers" in req && req.headers instanceof Headers
        ? req.headers
        : (req as Headers);
    return sanitizeGroqApiKey(headers.get("x-groq-key"));
  } catch {
    return "";
  }
}

export function resolveGroqServerApiKey(clientKey?: string | null): string {
  const custom = sanitizeGroqApiKey(clientKey);
  if (custom) return custom;
  return sanitizeGroqApiKey(process.env.GROQ_API_KEY);
}

/**
 * Maps QuillBytes thinking preference to Groq GPT-OSS 120B's strictly supported set:
 * 'low' | 'medium' | 'high' (values outside this set return 400 on Groq).
 */
export function mapGroqReasoningEffort(requested?: string | null): GroqReasoningEffort {
  const raw = String(requested || "high").trim().toLowerCase();
  if (raw === "minimal" || raw === "low") return "low";
  if (raw === "medium") return "medium";
  return "high";
}

export class GroqApiError extends Error {
  readonly provider = "groq" as const;
  status?: number;
  code?: string;
  errorType?: string;
  retryAfterMs?: number;
  shouldRetryHeader?: string;
  retriesAttempted?: number;
  formattedMessage: string;

  constructor(
    message: string,
    opts?: {
      status?: number;
      code?: string;
      errorType?: string;
      retryAfterMs?: number;
      shouldRetryHeader?: string;
      retriesAttempted?: number;
    }
  ) {
    super(message);
    this.name = "GroqApiError";
    this.status = opts?.status;
    this.code = opts?.code;
    this.errorType = opts?.errorType;
    this.retryAfterMs = opts?.retryAfterMs;
    this.shouldRetryHeader = opts?.shouldRetryHeader;
    this.retriesAttempted = opts?.retriesAttempted;
    this.formattedMessage = formatGroqErrorMessage({
      status: opts?.status,
      message,
      code: opts?.code,
      retryAfterMs: opts?.retryAfterMs,
    });
  }
}

/**
 * Official Groq SDK retry-after parsing rules:
 * 1. Check `retry-after-ms` first (float ms)
 * 2. Else check `retry-after` (float seconds or HTTP date)
 * 3. Honor when 0 < delay <= 60s
 */
export function parseGroqRetryAfterMs(headers?: Headers | null): number | undefined {
  if (!headers) return undefined;
  const msHeader = headers.get("retry-after-ms");
  if (msHeader) {
    const ms = parseFloat(msHeader);
    if (Number.isFinite(ms) && ms > 0 && ms <= 60_000) {
      return Math.ceil(ms);
    }
  }
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const secs = parseFloat(retryAfter);
    if (Number.isFinite(secs)) {
      if (secs > 0 && secs <= 60) {
        return Math.ceil(secs * 1000);
      }
      return undefined;
    }
    const parsedDate = Date.parse(retryAfter);
    if (Number.isFinite(parsedDate)) {
      const diffMs = parsedDate - Date.now();
      if (diffMs > 0 && diffMs <= 60_000) {
        return Math.ceil(diffMs);
      }
    }
  }
  return undefined;
}

export function formatGroqErrorMessage(opts: {
  status?: number;
  message: string;
  code?: string;
  retryAfterMs?: number;
}): string {
  const status = opts.status;
  const detail = String(opts.message || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  const waitSec =
    opts.retryAfterMs && opts.retryAfterMs > 0
      ? Math.max(1, Math.ceil(opts.retryAfterMs / 1000))
      : undefined;

  if (status === 401 || /invalid_api_key|authentication/i.test(`${opts.code || ""} ${detail}`)) {
    return "Groq API key was rejected (401). Please check your gsk_... key in Settings → AI Key (BYOK).";
  }
  if (status === 403 || /permission_denied|forbidden/i.test(`${opts.code || ""} ${detail}`)) {
    return `Groq API access denied (403)${detail ? `: ${detail}` : ". Check your Groq organization access for openai/gpt-oss-120b."}`;
  }
  if (status === 404) {
    return `Groq model ${GROQ_PAPER_MODEL} was not found (404)${detail ? `: ${detail}` : "."}`;
  }
  if (status === 400 || status === 422) {
    return `Groq rejected the request (${status})${detail ? `: ${detail}` : "."}`;
  }
  if (status === 429) {
    const isDaily = /per\s*day|tpd|rpd|daily/i.test(detail);
    if (isDaily) {
      return `Groq daily quota reached for ${GROQ_PAPER_MODEL} (429)${detail ? `: ${detail}` : "."}`;
    }
    const waitNote = waitSec ? ` Retry after ~${waitSec}s.` : "";
    return `Groq rate limit reached for ${GROQ_PAPER_MODEL} (429).${waitNote}${detail ? ` ${detail}` : ""}`;
  }
  if (status !== undefined && status >= 500) {
    return `Groq service is temporarily unavailable (${status}). Please try again in a moment.`;
  }
  return detail || "Groq API request failed. Please try again.";
}

export function isRetryableGroqError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof GroqApiError) {
    if (err.shouldRetryHeader === "true") return true;
    if (err.shouldRetryHeader === "false") return false;
    const s = err.status;
    if (s === 400 || s === 401 || s === 403 || s === 404 || s === 422) {
      return false;
    }
    if (s === 429) {
      const low = err.message.toLowerCase();
      // Never tight-loop daily limits or single-request size rejections
      if (/per\s*day|\btpd\b|\brpd\b|daily|request too large|reduce your message/i.test(low)) {
        return false;
      }
      return true;
    }
    if (s === 408 || s === 409 || (s !== undefined && s >= 500)) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (/no groq api key|invalid_api_key|401|403|400|404|422/.test(msg)) {
    return false;
  }
  return /timeout|timed out|fetch failed|econnreset|socket|temporarily|network/.test(msg);
}

/**
 * Bounded Groq SDK retry schedule:
 * - Honors server `retry-after-ms` / `retry-after` (up to 60s) first
 * - Else short exponential backoff (1s -> 2s) with jitter (1 - 0.25*random)
 */
export function computeGroqRetryDelayMs(retryNumber: number, err?: unknown): number {
  const hinted =
    err instanceof GroqApiError && err.retryAfterMs && err.retryAfterMs > 0
      ? err.retryAfterMs
      : undefined;
  if (hinted) return Math.min(60_000, hinted);
  const base = 1000 * Math.pow(2, Math.max(0, retryNumber - 1));
  const jitter = 1 - 0.25 * Math.random();
  return Math.min(8000, Math.round(base * jitter));
}

export interface GroqExecutedToolRecord {
  index?: number;
  type?: string;
  arguments?: string;
  output?: string;
  search_results?: {
    results?: Array<{ title?: string; url?: string; content?: string; score?: number }>;
  };
}

export interface GroqAnnotationRecord {
  type?: string;
  url_citation?: {
    url?: string;
    title?: string;
  };
}

export function extractGroqToolsSummary(opts: {
  executedTools: GroqExecutedToolRecord[];
  annotations: GroqAnnotationRecord[];
  fallbackQuery?: string;
}): {
  grounding: GroundingSummary;
  codeExec: CodeExecutionSummary;
} {
  const queries: string[] = [];
  const querySeen = new Set<string>();
  const citations: GroundingCitation[] = [];
  const urlSeen = new Set<string>();

  const codeSnippets: string[] = [];
  const codeOutputs: string[] = [];
  let codeBlocksCount = 0;

  const addQuery = (raw: string) => {
    const q = raw.trim();
    if (q && !querySeen.has(q.toLowerCase())) {
      querySeen.add(q.toLowerCase());
      queries.push(q);
    }
  };

  const addUrl = (urlRaw: string, titleRaw?: string, via?: string) => {
    const url = String(urlRaw || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) return;
    const key = url.toLowerCase();
    if (urlSeen.has(key)) return;
    urlSeen.add(key);
    const domain = safeDomain(url) || undefined;
    const title = refineCitationTitle(url, titleRaw || domain || "Web source", domain);
    const kind = classifyCitationKind(url, domain, title);
    citations.push({
      title: title.slice(0, 140),
      url,
      domain,
      via: via || queries[0] || opts.fallbackQuery,
      kind,
    });
  };

  for (const tool of opts.executedTools) {
    if (!tool || typeof tool !== "object") continue;
    const toolType = String(tool.type || "").toLowerCase();
    let parsedArgs: Record<string, unknown> = {};
    if (typeof tool.arguments === "string" && tool.arguments.trim()) {
      try {
        parsedArgs = JSON.parse(tool.arguments) as Record<string, unknown>;
      } catch {
        parsedArgs = {};
      }
    }

    if (toolType === "browser_search" || toolType.includes("search") || toolType.includes("visit")) {
      if (typeof parsedArgs.query === "string") addQuery(parsedArgs.query);
      if (typeof parsedArgs.url === "string") addUrl(parsedArgs.url, undefined, "browser_search");

      const results = tool.search_results?.results;
      if (Array.isArray(results)) {
        for (const r of results) {
          if (r?.url) addUrl(r.url, r.title, typeof parsedArgs.query === "string" ? parsedArgs.query : "browser_search");
        }
      }
      if (typeof tool.output === "string" && tool.output) {
        const inlineUrls = tool.output.match(/https?:\/\/[^\s<>"{}|\\^`[\]()]+/gi) || [];
        for (const u of inlineUrls.slice(0, 10)) {
          addUrl(u, undefined, "browser_search");
        }
      }
    } else if (toolType === "code_interpreter" || toolType.includes("code") || toolType.includes("python")) {
      codeBlocksCount++;
      const code =
        typeof parsedArgs.code === "string"
          ? parsedArgs.code
          : typeof parsedArgs.script === "string"
          ? parsedArgs.script
          : typeof tool.arguments === "string"
          ? tool.arguments
          : "";
      if (code.trim()) codeSnippets.push(code.trim());
      if (typeof tool.output === "string" && tool.output.trim()) {
        codeOutputs.push(tool.output.trim());
      }
    }
  }

  for (const ann of opts.annotations) {
    if (ann?.url_citation?.url) {
      addUrl(ann.url_citation.url, ann.url_citation.title, "browser_search");
    }
  }

  return {
    grounding: {
      queries,
      citations,
      supportsCount: citations.length,
    },
    codeExec: {
      ran: codeBlocksCount > 0 || codeOutputs.length > 0,
      ok: true,
      blocksCount: codeBlocksCount,
      languages: codeBlocksCount > 0 ? ["PYTHON"] : [],
      codeSnippet: codeSnippets.join("\n---\n").slice(0, 1200),
      output: codeOutputs.join("\n").slice(0, 1200),
    },
  };
}

function mergeExecutedTools(
  target: Map<number, GroqExecutedToolRecord>,
  incoming: unknown
): void {
  if (!Array.isArray(incoming)) return;
  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i] as GroqExecutedToolRecord | undefined;
    if (!item || typeof item !== "object") continue;
    const idx = typeof item.index === "number" ? item.index : i;
    const prev = target.get(idx) || { index: idx };
    target.set(idx, {
      index: idx,
      type: item.type || prev.type,
      arguments:
        typeof item.arguments === "string"
          ? prev.arguments && !item.arguments.trim().startsWith("{")
            ? prev.arguments + item.arguments
            : item.arguments
          : prev.arguments,
      output:
        typeof item.output === "string"
          ? prev.output
            ? item.output.startsWith(prev.output)
              ? item.output
              : prev.output + item.output
            : item.output
          : prev.output,
      search_results: item.search_results || prev.search_results,
    });
  }
}

export async function parseGroqHttpError(res: Response): Promise<GroqApiError> {
  const retryAfterMs = parseGroqRetryAfterMs(res.headers);
  const shouldRetryHeader = res.headers.get("x-should-retry") || undefined;
  let message = `Groq API HTTP ${res.status}`;
  let code: string | undefined;
  let errorType: string | undefined;

  try {
    const raw = await res.text();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          error?: { message?: unknown; code?: unknown; type?: unknown };
          message?: unknown;
        };
        const inner = parsed.error || parsed;
        if (typeof inner.message === "string" && inner.message.trim()) {
          message = inner.message.trim();
        }
        if (typeof (inner as { code?: unknown }).code === "string") {
          code = (inner as { code: string }).code;
        }
        if (typeof (inner as { type?: unknown }).type === "string") {
          errorType = (inner as { type: string }).type;
        }
      } catch {
        message = raw.slice(0, 300);
      }
    }
  } catch {
    /* keep HTTP status fallback */
  }

  return new GroqApiError(message, {
    status: res.status,
    code,
    errorType,
    retryAfterMs,
    shouldRetryHeader,
  });
}

export function toGroqApiError(err: unknown): GroqApiError {
  if (err instanceof GroqApiError) return err;
  if (err instanceof Groq.APIError) {
    const hdrs = err.headers instanceof Headers ? err.headers : undefined;
    const retryAfterMs = parseGroqRetryAfterMs(hdrs);
    const shouldRetryHeader = hdrs?.get("x-should-retry") || undefined;
    const body = err.error as
      | { error?: { message?: unknown; code?: unknown; type?: unknown }; message?: unknown; code?: unknown; type?: unknown }
      | undefined;
    const inner = body?.error || body;
    const message =
      typeof inner?.message === "string" && inner.message.trim()
        ? inner.message.trim()
        : err.message;
    const code = typeof inner?.code === "string" ? inner.code : undefined;
    const errorType = typeof inner?.type === "string" ? inner.type : undefined;
    return new GroqApiError(message, {
      status: err.status,
      code,
      errorType,
      retryAfterMs,
      shouldRetryHeader,
    });
  }
  return new GroqApiError(err instanceof Error ? err.message : String(err));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GroqStreamResult {
  fullText: string;
  reasoningText: string;
  executedTools: GroqExecutedToolRecord[];
  annotations: GroqAnnotationRecord[];
  retriesExecuted: number;
}

export async function streamGroqChatCompletion(opts: {
  apiKey: string;
  model?: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  reasoningEffort?: GroqReasoningEffort;
  maxCompletionTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: string | string[] | null;
  tools?: Array<{ type: "browser_search" | "code_interpreter" }>;
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  onToken?: (delta: string) => void;
  onThinking?: (delta: string) => void;
  onToolActivity?: (toolType: string) => void;
  onRetry?: (info: { attempt: number; maxRetries: number; delayMs: number; status?: number; reason: string }) => void;
  onRetryReset?: () => void;
}): Promise<GroqStreamResult> {
  const apiKey = sanitizeGroqApiKey(opts.apiKey);
  if (!apiKey) {
    throw new GroqApiError(
      "No Groq API key provided. Add your gsk_... Groq API key in Settings → AI Key (BYOK).",
      { status: 401, code: "missing_api_key" }
    );
  }

  const fetchImpl = opts.fetchFn || fetch;
  const sleepImpl = opts.sleepFn || sleep;
  const maxRetries = Math.max(0, Math.min(2, opts.maxRetries ?? 2));
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const model = opts.model || GROQ_PAPER_MODEL;

  const groq = new Groq({
    apiKey,
    fetch: fetchImpl,
    timeout: timeoutMs,
    maxRetries: 0,
  });

  let retriesExecuted = 0;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let emittedAnyChunk = false;

    try {
      const chatCompletion = await groq.chat.completions.create(
        {
          messages: opts.messages,
          model,
          temperature: opts.temperature ?? 0.39,
          max_completion_tokens: opts.maxCompletionTokens ?? 65536,
          top_p: opts.topP ?? 1,
          stream: true,
          reasoning_effort: opts.reasoningEffort || "high",
          stop: opts.stop === undefined ? null : opts.stop,
          ...(opts.tools && opts.tools.length > 0 ? { tools: opts.tools } : {}),
        },
        { signal: ctrl.signal }
      );

      let fullText = "";
      let reasoningText = "";
      const executedToolsMap = new Map<number, GroqExecutedToolRecord>();
      const annotations: GroqAnnotationRecord[] = [];
      const seenToolTypes = new Set<string>();

      for await (const chunk of chatCompletion) {
        const choice = chunk.choices?.[0];
        const delta = choice?.delta as
          | {
              content?: string | null;
              reasoning?: string | null;
              executed_tools?: unknown;
              annotations?: GroqAnnotationRecord[];
            }
          | undefined;

        const rChunk = delta?.reasoning;
        if (typeof rChunk === "string" && rChunk) {
          emittedAnyChunk = true;
          reasoningText += rChunk;
          opts.onThinking?.(rChunk);
        }

        const tChunk = delta?.content;
        if (typeof tChunk === "string" && tChunk) {
          emittedAnyChunk = true;
          fullText += tChunk;
          opts.onToken?.(tChunk);
        }

        if (Array.isArray(delta?.executed_tools)) {
          mergeExecutedTools(executedToolsMap, delta.executed_tools);
          for (const ti of delta.executed_tools as Array<{ type?: string }>) {
            if (ti?.type && !seenToolTypes.has(ti.type)) {
              seenToolTypes.add(ti.type);
              opts.onToolActivity?.(ti.type);
            }
          }
        }

        if (Array.isArray(delta?.annotations)) {
          annotations.push(...delta.annotations);
        }
      }

      return {
        fullText,
        reasoningText,
        executedTools: Array.from(executedToolsMap.values()),
        annotations,
        retriesExecuted,
      };
    } catch (err) {
      lastErr = err;
      if (emittedAnyChunk) {
        opts.onRetryReset?.();
      }
      const wrapped = toGroqApiError(err);

      if (retriesExecuted < maxRetries && isRetryableGroqError(wrapped)) {
        retriesExecuted++;
        const delayMs = computeGroqRetryDelayMs(retriesExecuted, wrapped);
        opts.onRetry?.({
          attempt: retriesExecuted,
          maxRetries,
          delayMs,
          status: wrapped.status,
          reason: wrapped.formattedMessage,
        });
        await sleepImpl(delayMs);
        continue;
      }

      wrapped.retriesAttempted = retriesExecuted;
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
  }

  const finalErr = toGroqApiError(lastErr);
  finalErr.retriesAttempted = retriesExecuted;
  throw finalErr;
}

export async function testGroqKeyPing(
  apiKey: string,
  fetchFn: typeof fetch = fetch
): Promise<{
  ok: boolean;
  model: string;
  elapsed_ms: number;
  reply?: string;
  status_code?: number;
  error?: string;
}> {
  const cleanKey = sanitizeGroqApiKey(apiKey);
  const t0 = Date.now();
  if (!cleanKey) {
    return {
      ok: false,
      model: GROQ_PAPER_MODEL,
      elapsed_ms: Date.now() - t0,
      status_code: 401,
      error: "No Groq API key provided. Enter your gsk_... key first.",
    };
  }

  try {
    const groq = new Groq({
      apiKey: cleanKey,
      fetch: fetchFn,
      maxRetries: 0,
    });
    const data = await groq.chat.completions.create({
      model: GROQ_PAPER_MODEL,
      messages: [
        { role: "system", content: "Reply concisely with only ENGINE_OK." },
        { role: "user", content: "Reply with exactly: ENGINE_OK" },
      ],
      reasoning_effort: "low",
      max_completion_tokens: 64,
      stream: false,
    });
    const reply = String(data.choices?.[0]?.message?.content || "").trim().slice(0, 80);
    return {
      ok: true,
      model: GROQ_PAPER_MODEL,
      elapsed_ms: Date.now() - t0,
      reply: reply || "ENGINE_OK",
    };
  } catch (err) {
    const wrapped = toGroqApiError(err);
    return {
      ok: false,
      model: GROQ_PAPER_MODEL,
      elapsed_ms: Date.now() - t0,
      status_code: wrapped.status,
      error: wrapped.formattedMessage,
    };
  }
}

/**
 * Unified Single-Call Paper Generation via Groq (`openai/gpt-oss-120b`):
 * Used strictly for A4 paper / document generation when the teacher uses Groq BYOK.
 * Combines built-in `browser_search` + `code_interpreter` with `reasoning_effort` ("high" default).
 */
export async function generateGroqResearchedDocument(opts: {
  apiKey: string;
  thinkingLevel?: string;
  taskPrompt: string;
  combinedTeacherContext?: string;
  canonicalScheme?: VerifiedBoardScheme | null;
  language?: string;
  existingDoc?: DocumentArtifact | null;
  templateId?: string;
  templateBaseHtml?: string;
  templateName?: string;
  regenerate?: boolean;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  emit: (ev: SkillEvent) => void;
}): Promise<{
  fullText: string;
  title: string;
  language: string;
  doc: DocumentArtifact;
  audit: A4AuditResult;
  grounding: GroundingSummary;
  codeExec: CodeExecutionSummary;
  modelUsed: string;
  parameterProfile: string;
  elapsedMs: number;
}> {
  const startMs = Date.now();
  const effort: GroqReasoningEffort = "high";

  opts.emit({
    type: "status",
    phase: "working",
    heartbeat: true,
    message: "Groq GPT-OSS 120B researching & drafting your A4 paper...",
  });

  const docLang =
    opts.canonicalScheme?.language ||
    (opts.language === "urdu" || opts.language === "sindhi"
      ? opts.language
      : sniffLanguage(opts.taskPrompt));
  const isRtlPaper = docLang === "urdu" || docLang === "sindhi";

  const detectedUrls = Array.from(
    new Set((opts.taskPrompt.match(/https?:\/\/[^\s<>"{}|\\^`[\]()]+/gi) || []).slice(0, 4))
  );

  let preScrapedContext = "";
  const preScrapedCitations: GroundingCitation[] = [];

  if (detectedUrls.length > 0) {
    opts.emit({
      type: "status",
      phase: "working",
      heartbeat: true,
      message: "Unpacking linked pages & PDFs...",
    });
    const scrapedResults = await Promise.all(
      detectedUrls.slice(0, 3).map((u) =>
        fetchUrlOrGdrivePdf(u, {
          followPdf: true,
          maxLinks: 4,
          skipVisionOcr: true,
          keepScannedPdfBytes: false,
        })
      )
    );
    for (const sr of scrapedResults) {
      if (!sr.ok) continue;
      preScrapedCitations.push({
        title: sr.title || sr.url,
        url: sr.final_url || sr.url,
        via: "python_iframe_multilink",
        kind: sr.kind === "pdf" ? "pdf" : "web",
      });
      if (sr.text) {
        preScrapedContext += `\n=== UNPACKED SOURCE (${sr.title || sr.url}) ===\n${sr.text.slice(0, 6000)}\n`;
      }
    }
  }

  const researchSpec = extractSubjectResearchSpec(
    [opts.taskPrompt, opts.combinedTeacherContext].filter(Boolean).join("\n"),
    opts.canonicalScheme,
    docLang
  );

  const requestedPages = extractRequestedPageCount(opts.taskPrompt);
  const isExtendedMultiPage = isMultiPageGuideOrBooklet(opts.taskPrompt, opts.canonicalScheme);
  const targetPages = requestedPages || (isExtendedMultiPage ? 5 : null);

  const baseArchitectPrompt = buildArchitectSystemPrompt(
    opts.existingDoc ? "full_rewrite" : "quick_patch",
    docLang
  );

  const langContentGuidance =
    docLang === "sindhi"
      ? "Write 100% in pure Sindhi (سنڌي) using authentic Sindhi letters (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ ٻ ڀ ڃ ڦ ڳ ڍ ڌ ٺ), pure Sindhi labels (حصو الف/ب/ج، ڪل مارڪون، وقت، سوال نمبر، يا، نوٽ). ZERO Urdu, Hindi, or English labels."
      : docLang === "urdu"
      ? "Write in 100% pure Urdu with vocalized Arabic (اعراب) and Eastern digits (۰-۹). ZERO Hindi or English labels."
      : "Write clear, high-fidelity English exam questions or articles using clean HTML math formatting (NO raw $...$ LaTeX).";

  const schemeLock = opts.canonicalScheme
    ? `\nOFFICIAL BOARD SCHEME (${opts.canonicalScheme.label}):\n${opts.canonicalScheme.blueprintMarkdown}\n`
    : "";

  const systemPrompt = `${baseArchitectPrompt}

MANDATORY PAPER GENERATION PROTOCOL (GROQ openai/gpt-oss-120b):
Target Subject: ${researchSpec.subject}
Target Class/Grade: ${researchSpec.classLevel} (STRICT LOCK — never drift to Class 9 when Class 10 is requested!)
Target Board: ${researchSpec.board}
Target Session: ${researchSpec.examYear}

INSTRUCTIONS:
1. Use \`browser_search\` to verify authentic ${researchSpec.classLevel} ${researchSpec.subject} (${researchSpec.board}, ${researchSpec.examYear}) syllabus chapters, past papers, and question styles BEFORE drafting HTML.
2. Use \`code_interpreter\` (Python) to verify the exact total marks breakdown (Section A + Section B + Section C == requested total marks) and question counts.
3. Output a concise research summary citing ONLY real URLs found via search, immediately followed by ONE complete printable A4 HTML document wrapped in:
<document_artifact id="${opts.existingDoc?.doc_id || "doc_1"}" title="Short Clean Title">
<!DOCTYPE html><html dir="${isRtlPaper ? "rtl" : "ltr"}">...</html>
</document_artifact>
(${langContentGuidance} Zero placeholders, zero "..." truncation, zero wrong-class content.)
${schemeLock}
${targetPages && targetPages >= 4 ? `Target roughly ${targetPages} well-spaced A4 pages with main masthead ONLY on Page 1.` : ""}

SEARCH SEEDS:
${researchSpec.recommendedQueries.slice(0, 8).map((q, i) => `${i + 1}. ${q}`).join("\n")}`;

  const userPrompt = [
    `TASK: ${opts.taskPrompt}`,
    opts.existingDoc
      ? `\nEXISTING DOCUMENT TO REVISE (id="${opts.existingDoc.doc_id}", title="${opts.existingDoc.title}"):\n${opts.existingDoc.html.slice(0, 12000)}`
      : "",
    opts.combinedTeacherContext && opts.combinedTeacherContext !== opts.taskPrompt
      ? `\nCONTEXT:\n${opts.combinedTeacherContext.slice(0, 1500)}`
      : "",
    opts.canonicalScheme ? `\nBLUEPRINT:\n${opts.canonicalScheme.blueprintMarkdown}` : "",
    preScrapedContext ? `\nUNPACKED SOURCE TEXT:\n${preScrapedContext.slice(0, 8000)}` : "",
    !opts.existingDoc && opts.templateBaseHtml
      ? `\nVISUAL CSS / PRINT LAYOUT SKELETON ONLY (REPLACE 100% OF CONTENT WITH ${researchSpec.classLevel} ${researchSpec.subject} ${researchSpec.examYear}):\n${opts.templateBaseHtml.slice(0, 3500)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  let accumulatedText = "";
  let streamedVisible = "";
  let inArtifact = false;

  const streamRes = await streamGroqChatCompletion({
    apiKey: opts.apiKey,
    model: GROQ_PAPER_MODEL,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.39,
    maxCompletionTokens: 65536,
    topP: 1,
    reasoningEffort: effort,
    stop: null,
    tools: [{ type: "browser_search" }, { type: "code_interpreter" }],
    fetchFn: opts.fetchFn,
    sleepFn: opts.sleepFn,
    onThinking: (delta) => {
      opts.emit({ type: "thinking", text: delta });
    },
    onToolActivity: (toolType) => {
      opts.emit({
        type: "status",
        phase: "working",
        heartbeat: true,
        message:
          toolType === "code_interpreter"
            ? "Running Python marks check on Groq..."
            : "Searching web syllabus sources on Groq...",
      });
    },
    onToken: (delta) => {
      accumulatedText += delta;
      if (!inArtifact) {
        const openIdx = accumulatedText.indexOf("<document_artifact");
        if (openIdx >= 0) {
          inArtifact = true;
          const visibleBefore = accumulatedText.slice(0, openIdx).trim();
          if (visibleBefore.length > streamedVisible.length) {
            opts.emit({ type: "token", text: visibleBefore.slice(streamedVisible.length), reset: false });
            streamedVisible = visibleBefore;
          }
          opts.emit({
            type: "status",
            phase: "working",
            heartbeat: true,
            message: "A4 layout tayyar ho raha hai...",
          });
        } else {
          const safeLen = Math.max(0, accumulatedText.length - 20);
          if (safeLen > streamedVisible.length) {
            const vis = accumulatedText.slice(streamedVisible.length, safeLen);
            opts.emit({ type: "token", text: vis, reset: false });
            streamedVisible += vis;
          }
        }
      }
    },
    onRetry: ({ attempt, maxRetries, delayMs, status }) => {
      const waitSec = Math.max(1, Math.round(delayMs / 1000));
      opts.emit({
        type: "status",
        phase: "retry",
        status_code: status,
        attempt,
        max_attempts: maxRetries,
        label: GROQ_PAPER_MODEL,
        message: `Waiting ${waitSec}s before Groq retry ${attempt}/${maxRetries}...`,
      });
    },
    onRetryReset: () => {
      accumulatedText = "";
      streamedVisible = "";
      inArtifact = false;
    },
  });

  const fullText = streamRes.fullText;
  const { grounding, codeExec } = extractGroqToolsSummary({
    executedTools: streamRes.executedTools,
    annotations: streamRes.annotations,
    fallbackQuery: opts.taskPrompt,
  });

  if (preScrapedCitations.length > 0) {
    const existingUrls = new Set(grounding.citations.map((c) => c.url.toLowerCase()));
    for (const pc of preScrapedCitations) {
      if (!existingUrls.has(pc.url.toLowerCase())) {
        existingUrls.add(pc.url.toLowerCase());
        grounding.citations.push(pc);
      }
    }
  }

  const parsed = extractArtifactTag(fullText);
  let resolvedHtml = "";
  if (parsed?.html) {
    resolvedHtml = sanitizeHtmlMathSyntax(parsed.html);
  } else if (fullText.includes('<div class="page"')) {
    resolvedHtml = sanitizeHtmlMathSyntax(fullText);
  } else {
    throw new Error(
      "Groq GPT-OSS 120B did not return a complete <document_artifact> HTML document. Please try again."
    );
  }

  const classLeak = detectClassMismatchLeak(resolvedHtml, opts.taskPrompt, researchSpec.classLevel);
  if (classLeak.leaked) {
    throw new Error(classLeak.reason || "Generated paper drifted to the wrong class level.");
  }

  try {
    const paginated = await paginateA4HtmlWithChromium(
      resolvedHtml,
      parsed?.title || opts.canonicalScheme?.label || "Document"
    );
    resolvedHtml = paginated.html;
  } catch {
    /* keep resolvedHtml if Chromium pagination unavailable */
  }

  const cleanTitle =
    parsed?.title ||
    opts.canonicalScheme?.label ||
    opts.taskPrompt.replace(/^(?:make|create|generate|draft)\s+/i, "").slice(0, 72) ||
    "Document";

  const { doc, audit } = buildNextDocumentArtifact({
    existingDoc: opts.existingDoc || null,
    docId: parsed?.docId || opts.existingDoc?.doc_id || "doc_1",
    title: cleanTitle,
    html: resolvedHtml,
    templateId: opts.templateId,
    note: opts.existingDoc ? opts.taskPrompt || "Updated via Groq GPT-OSS 120B" : "Drafted via Groq GPT-OSS 120B",
    origin: opts.regenerate ? "regenerate" : "author",
  });

  if (grounding.citations.length > 0) {
    doc.citations = grounding.citations.slice(0, 30);
  }
  if (grounding.queries.length > 0) {
    doc.search_queries = grounding.queries.slice(0, 40);
  }

  return {
    fullText: parsed?.cleanReply || fullText,
    title: doc.title,
    language: docLang,
    doc,
    audit,
    grounding,
    codeExec,
    modelUsed: GROQ_PAPER_MODEL,
    parameterProfile: `groq-gpt-oss-120b (reasoning_effort: ${effort})`,
    elapsedMs: Date.now() - startMs,
  };
}
