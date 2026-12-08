import { GoogleGenAI, MediaResolution, ThinkingLevel } from "@google/genai";

export const MODELS = {
  PRIMARY: "gemini-4-hydrogen",
  FAST_LITE: "gemini-3.1-flash-lite",
  FLASH_LITE_NEXT: "gemini-3.5-flash-lite",
  SEARCH_LITE: "gemini-2.5-flash-lite",
  // Semantic workflow aliases mapped exclusively to verified working SDK models
  ORCHESTRATOR: "gemini-3.1-flash-lite",
  VISION_OCR_GROUNDING: "gemini-3.1-flash-lite",
  LITE_FALLBACK: "gemini-2.5-flash-lite",
  LIVE_PRIMARY: "gemini-3.1-flash-live-preview",
  LIVE_FALLBACK: "gemini-3.8-live",
  TRANSCRIBE: "gemini-3.5-transcribe",
  TTS: "gemini-3.8-flash-lite-tts",
} as const;

export const ALLOWED_CHAT_MODELS = new Set<string>([
  MODELS.PRIMARY,
  MODELS.FAST_LITE,
  MODELS.FLASH_LITE_NEXT,
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  MODELS.SEARCH_LITE,
]);

export type TaskStage =
  | "orchestrate"
  | "research_primary"
  | "research_secondary"
  | "candidate_extract"
  | "scheme_draft"
  | "html_compile"
  | "author"
  | "unified_author"
  | "quick_edit"
  | "vision"
  | "vision_ocr"
  | "vision_pdf"
  | "vision_qa_inspect"
  | "vision_qa_fix"
  | "detect_format"
  | "rewrite_selection"
  | "grounding"
  | "topic_radar";

export type TurnComplexity = "simple" | "standard" | "complex";
export type ThinkingModeOption = "auto" | "minimal" | "low" | "medium" | "high" | "xhigh";

export interface LiteSamplingProfile {
  temperature: number;
  topP: number;
  topK?: number;
}

export interface SmartModelSelection {
  model: string;
  fallbackChain: string[];
  thinkingLevel: ThinkingLevel;
  includeThoughts: boolean;
  mediaResolution?: MediaResolution;
  seed?: number;
  liteSampling: LiteSamplingProfile;
  complexity: TurnComplexity;
  parameterProfile: string;
  reason: string;
}

const VALID_THINKING_MODES = new Set<string>([
  "auto",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

export function sanitizeApiKey(raw?: string | null): string {
  if (!raw) return "";
  const clean = String(raw).trim().replace(/[\r\n\t]/g, "");
  if (clean.length >= 20 && !/\s/.test(clean)) {
    return clean;
  }
  return "";
}

export function extractApiKeyFromRequest(req?: Request | Headers | null): string {
  if (!req) return "";
  try {
    const headers =
      "headers" in req && req.headers instanceof Headers
        ? req.headers
        : (req as Headers);
    const key =
      headers.get("x-gemini-key") ||
      headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    return sanitizeApiKey(key);
  } catch {
    return "";
  }
}

/**
 * Resolves the Gemini API key:
 * 1. Sanitized client BYOK key (passed via X-Gemini-Key / query) if present.
 * 2. Server-side environment secrets (GEMINI_API_KEY / GEMINI_API_KEYS / GOOGLE_API_KEY).
 */
export function resolveServerApiKey(clientKey?: string | null): string {
  const custom = sanitizeApiKey(clientKey);
  if (custom) return custom;

  const direct = (process.env.GEMINI_API_KEY || "").trim();
  if (direct) return direct;

  const poolRaw = (process.env.GEMINI_API_KEYS || "").trim();
  if (poolRaw) {
    const first = poolRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .find(Boolean);
    if (first) return first;
  }

  return (
    (process.env.GOOGLE_API_KEY || "").trim() ||
    (process.env.GOOGLE_GENERATIVE_AI_API_KEY || "").trim()
  );
}

export function getAiClient(
  clientKeyOrReq?: string | Request | Headers | null
): { ai: GoogleGenAI; key: string } {
  const clientKey =
    typeof clientKeyOrReq === "string"
      ? clientKeyOrReq
      : extractApiKeyFromRequest(clientKeyOrReq);
  const key = resolveServerApiKey(clientKey);
  if (!key) {
    throw new Error(
      "No Gemini API key available. Please add your Gemini API key in Settings → AI Key."
    );
  }
  return {
    ai: new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    }),
    key,
  };
}

export function isGemini4Model(model: string): boolean {
  return String(model || "").startsWith("gemini-4-");
}

export function isThinkingSupportedModel(model: string): boolean {
  const m = String(model || "");
  return m.startsWith("gemini-4-") || m.startsWith("gemini-3");
}

export function isGemini36PlusModel(model: string): boolean {
  const m = String(model || "");
  return m === "gemini-3.6-flash" || m === "gemini-3.8-flash" || isGemini4Model(m);
}

export function supportsMinimalThinking(model: string): boolean {
  const m = String(model || "");
  return !isGemini4Model(m) && m !== "gemini-3.8-flash";
}

export function normalizeThinkingPreference(requested?: string | null): ThinkingModeOption {
  const raw = (requested || process.env.GEMINI_THINKING_LEVEL || "auto").trim().toLowerCase();
  return (VALID_THINKING_MODES.has(raw) ? raw : "auto") as ThinkingModeOption;
}

export function resolveThinkingLevel(
  requested?: string | null,
  model: string = MODELS.PRIMARY
): ThinkingLevel {
  const raw = (requested || process.env.GEMINI_THINKING_LEVEL || "medium").trim().toLowerCase();

  if (raw === "minimal") {
    return supportsMinimalThinking(model) ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  }
  if (raw === "low") return ThinkingLevel.LOW;
  if (raw === "high") return ThinkingLevel.HIGH;
  if (raw === "xhigh") {
    return model === MODELS.PRIMARY ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH;
  }
  return ThinkingLevel.MEDIUM;
}

export function resolveModelId(
  requested?: string | null,
  fallbackDefault: string = MODELS.PRIMARY
): string {
  const raw = (requested || "").trim();
  const candidate = !raw || raw === "auto" ? (process.env.GEMINI_MODEL || "").trim() : raw;
  if (!candidate || candidate === "auto") {
    return fallbackDefault;
  }
  return ALLOWED_CHAT_MODELS.has(candidate) ? candidate : fallbackDefault;
}

const COMPLEX_SIGNALS_RE =
  /\b(exam|paper|board|bsek|fbise|biek|bise|akueb|cambridge|syllabus|curriculum|stem|physics|chemistry|mathematics|calculus|probability|rubric|full\s*length|multi[- ]?page|rebuild|digitize|redesign|importants?|guess\s*paper|target\s*paper|islamiat|urdu|sindhi)\b/i;

const SEARCH_SIGNALS_RE =
  /\b(search|google|web|latest|current|recent|today|2024|2025|2026|2027|update|verify|fact|source|citation|syllabus|curriculum|board|bsek|fbise|bise|biek|akueb|cambridge|past\s*paper|model\s*paper|guess\s*paper|target\s*paper|importants?|important\s*questions?|potential\s*papers?|coaching|centre|center|adamjee|practical\s*centre|taleem360|sindhstudy|zahid\s*notes|ilmkidunya|taleem\s*city|youtube|video|blogspot|pdf|drive\.google\.com|https?:\/\/)\b/i;

const CODE_SIGNALS_RE =
  /\b(calculate|compute|sum|total\s*marks|marks?\s*breakdown|percentage|equation|formula|math|arithmetic|verify\s*marks|statistics|algebra|python|plot|graph)\b/i;

const RTL_SIGNALS_RE = /[\u0600-\u06FF]|\b(urdu|islamiat|islamiyat|sindhi|nazm|ghazal|ayat|hadith|ahadith)\b/i;

export function classifyTurnComplexity(opts: {
  text?: string;
  isOcr?: boolean;
  hasAttachments?: boolean;
  hasExistingDoc?: boolean;
  needsSearch?: boolean;
  needsCode?: boolean;
}): TurnComplexity {
  const clean = (opts.text || "").trim();
  if (opts.isOcr || opts.hasAttachments || opts.needsSearch || opts.needsCode) {
    return "complex";
  }
  if (COMPLEX_SIGNALS_RE.test(clean) || RTL_SIGNALS_RE.test(clean) || clean.length > 260) {
    return "complex";
  }
  if (!opts.hasExistingDoc && clean.length > 60) {
    return "standard";
  }
  if (opts.hasExistingDoc && clean.length < 100 && !COMPLEX_SIGNALS_RE.test(clean)) {
    return "simple";
  }
  return clean.length <= 45 ? "simple" : "standard";
}

export function detectTurnCapabilitiesNeeded(text: string): {
  needsSearch: boolean;
  needsCode: boolean;
  urls: string[];
} {
  const clean = (text || "").trim();
  const urls = Array.from(new Set(clean.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi) || [])).slice(
    0,
    10
  );
  return {
    needsSearch: SEARCH_SIGNALS_RE.test(clean) || urls.length > 0,
    needsCode: CODE_SIGNALS_RE.test(clean),
    urls,
  };
}

/**
 * Computes stage-calibrated Flash-Lite sampling & reproducibility parameters.
 * Never passed to Gemini 4 models (which reject temperature/topP/topK/maxOutputTokens).
 */
export function getStageLiteSampling(stage: TaskStage): {
  liteSampling: LiteSamplingProfile;
  seed?: number;
  profileName: string;
} {
  switch (stage) {
    case "candidate_extract":
    case "vision_qa_inspect":
    case "detect_format":
      return {
        liteSampling: { temperature: 0.1, topP: 0.8 },
        seed: 2026,
        profileName: "deterministic-structured",
      };
    case "rewrite_selection":
    case "html_compile":
      return {
        liteSampling: { temperature: 0.15, topP: 0.85 },
        seed: 2026,
        profileName: "precision-compile",
      };
    case "orchestrate":
    case "research_primary":
    case "research_secondary":
    case "grounding":
    case "topic_radar":
    case "quick_edit":
    case "vision_qa_fix":
      return {
        liteSampling: { temperature: 0.25, topP: 0.9 },
        profileName: "balanced-tool-routing",
      };
    case "scheme_draft":
    case "author":
    case "unified_author":
    case "vision":
    case "vision_ocr":
    case "vision_pdf":
    default:
      return {
        liteSampling: { temperature: 0.55, topP: 0.92 },
        profileName: "expressive-authoring",
      };
  }
}

/**
 * Selects optimal Smart Thinking Level + stream-thoughts toggle per (stage, complexity, targetModel, userOverride).
 */
export function selectSmartThinking(opts: {
  stage: TaskStage;
  complexity: TurnComplexity;
  model: string;
  requestedThinkingLevel?: string | null;
  hasImage?: boolean;
}): {
  thinkingLevel: ThinkingLevel;
  includeThoughts: boolean;
  alias: string;
} {
  const override = normalizeThinkingPreference(opts.requestedThinkingLevel);

  const stageIncludesThoughts =
    opts.stage === "orchestrate" ||
    opts.stage === "scheme_draft" ||
    opts.stage === "author" ||
    opts.stage === "unified_author" ||
    opts.stage === "vision" ||
    opts.stage === "vision_ocr";

  if (override !== "auto" && opts.stage !== "unified_author") {
    // Never start Gemini 4 Hydrogen at XHIGH on the first call — enforce HIGH first
    const cappedOverride =
      opts.model === MODELS.PRIMARY && override === "xhigh" ? "high" : override;
    return {
      thinkingLevel: resolveThinkingLevel(cappedOverride, opts.model),
      includeThoughts: cappedOverride !== "minimal" && stageIncludesThoughts,
      alias:
        opts.model === MODELS.PRIMARY && override === "xhigh"
          ? "override:high(from-xhigh)"
          : `override:${cappedOverride}`,
    };
  }

  let desired: "minimal" | "low" | "medium" | "high" | "xhigh" = "low";

  switch (opts.stage) {
    case "candidate_extract":
    case "rewrite_selection":
      desired = "minimal";
      break;
    case "research_secondary":
    case "topic_radar":
    case "vision_qa_inspect":
      desired = "low";
      break;
    case "quick_edit":
      desired = opts.complexity === "simple" ? "minimal" : "low";
      break;
    case "orchestrate":
      desired =
        opts.complexity === "complex"
          ? "medium"
          : opts.complexity === "standard"
          ? "low"
          : "minimal";
      break;
    case "research_primary":
    case "grounding":
      desired = opts.complexity === "complex" ? "medium" : "low";
      break;
    case "html_compile":
      desired = opts.complexity === "complex" ? "medium" : "low";
      break;
    case "detect_format":
      desired = opts.hasImage ? "medium" : "low";
      break;
    case "vision_qa_fix":
      desired = "medium";
      break;
    case "vision_pdf":
      desired = "medium";
      break;
    case "vision":
    case "vision_ocr":
      desired = opts.complexity === "complex" ? "high" : "medium";
      break;
    case "unified_author":
      desired = "high";
      break;
    case "scheme_draft":
    case "author":
    default:
      desired =
        opts.complexity === "complex"
          ? "high"
          : opts.complexity === "standard"
          ? "medium"
          : "low";
      break;
  }

  if (opts.stage === "unified_author") {
    // Always use HIGH thinking first on Gemini 4 Hydrogen (never XHIGH first)
    return {
      thinkingLevel: ThinkingLevel.HIGH,
      includeThoughts: true,
      alias: "unified:high",
    };
  }

  return {
    thinkingLevel: resolveThinkingLevel(desired, opts.model),
    includeThoughts: desired !== "minimal" && stageIncludesThoughts,
    alias: `smart:${desired}`,
  };
}

/**
 * Unified Smart Modeling + Smart Parametering + Smart Thinking router
 * strictly aligned with active @google/genai SDK models:
 * - Complex authoring, multi-source grounding, dense OCR/PDF vision, QA -> Gemini 4 Hydrogen
 * - Fast structured extraction, surgical selection edits, quick patches, simple turns -> Gemini 3.1 Flash-Lite
 */
export function selectSmartModel(opts: {
  requestedChatModel?: string | null;
  requestedPaperModel?: string | null;
  requestedThinkingLevel?: string | null;
  text?: string;
  language?: string;
  isOcr?: boolean;
  hasAttachments?: boolean;
  hasExistingDoc?: boolean;
  useSearch?: boolean;
  useCodeExecution?: boolean;
  stage: TaskStage;
}): SmartModelSelection {
  const complexity = classifyTurnComplexity({
    text: opts.text,
    isOcr: opts.isOcr,
    hasAttachments: opts.hasAttachments,
    hasExistingDoc: opts.hasExistingDoc,
    needsSearch: opts.useSearch,
    needsCode: opts.useCodeExecution,
  });

  const explicitPaper = (opts.requestedPaperModel || "").trim();
  const explicitChat = (opts.requestedChatModel || "").trim();

  let model: string = MODELS.FAST_LITE;
  let reason = "Fast & Free Studio engine ready";
  let mediaResolution: MediaResolution | undefined;

  const isVisionStage =
    opts.isOcr ||
    opts.stage === "vision" ||
    opts.stage === "vision_ocr" ||
    opts.stage === "vision_pdf" ||
    opts.stage === "vision_qa_inspect";

  const isPaperStage =
    opts.stage === "scheme_draft" ||
    opts.stage === "author" ||
    opts.stage === "html_compile" ||
    opts.stage === "quick_edit" ||
    opts.stage === "vision_qa_fix" ||
    opts.stage === "rewrite_selection";

  const hasExplicitPaper = Boolean(explicitPaper && explicitPaper !== "auto");
  const hasExplicitChat = Boolean(explicitChat && explicitChat !== "auto");
  const envDefaultModel = resolveModelId("auto", MODELS.FAST_LITE);
  const isSearchStage =
    opts.stage === "research_primary" ||
    opts.stage === "research_secondary" ||
    opts.stage === "grounding" ||
    opts.stage === "topic_radar";

  if (opts.stage === "unified_author") {
    model = MODELS.PRIMARY;
    reason = "Gemini 4 Hydrogen single-call research & authoring";
  } else if (isSearchStage) {
    // Verified: gemini-2.5-flash-lite on v1beta reliably provides Google Search & URL Context on free-tier keys
    model =
      hasExplicitChat && explicitChat === MODELS.SEARCH_LITE
        ? MODELS.SEARCH_LITE
        : MODELS.SEARCH_LITE;
    reason = "Live web search & curriculum lookup";
  } else if (isVisionStage) {
    model = hasExplicitPaper
      ? resolveModelId(explicitPaper, envDefaultModel)
      : envDefaultModel;
    mediaResolution = MediaResolution.MEDIA_RESOLUTION_HIGH;
    reason = "Reading uploaded page";
  } else if (opts.stage === "detect_format" && (opts.hasAttachments || opts.isOcr)) {
    model = hasExplicitPaper
      ? resolveModelId(explicitPaper, envDefaultModel)
      : envDefaultModel;
    mediaResolution = MediaResolution.MEDIA_RESOLUTION_HIGH;
    reason = "Reading sample layout";
  } else if (isPaperStage) {
    model = hasExplicitPaper
      ? resolveModelId(explicitPaper, envDefaultModel)
      : envDefaultModel;
    reason =
      model === MODELS.PRIMARY
        ? "Deep paper writing mode"
        : "Fast & free paper writing";
  } else {
    model = hasExplicitChat
      ? resolveModelId(explicitChat, envDefaultModel)
      : envDefaultModel;
    reason =
      model === MODELS.PRIMARY
        ? "Deep reasoning"
        : "Fast assistant";
  }

  const fallbackChain =
    opts.stage === "unified_author"
      ? [MODELS.PRIMARY]
      : Array.from(
          new Set(
            isSearchStage
              ? [MODELS.SEARCH_LITE, MODELS.FAST_LITE, MODELS.PRIMARY]
              : model === MODELS.PRIMARY
              ? [MODELS.PRIMARY, envDefaultModel, MODELS.FAST_LITE]
              : [model, envDefaultModel, MODELS.FAST_LITE, MODELS.PRIMARY]
          )
        ).slice(0, 3);

  const smartThinking = selectSmartThinking({
    stage: opts.stage,
    complexity,
    model,
    requestedThinkingLevel: opts.requestedThinkingLevel,
    hasImage: Boolean(opts.hasAttachments || opts.isOcr),
  });

  const { liteSampling, seed, profileName } = getStageLiteSampling(opts.stage);

  return {
    model,
    fallbackChain,
    thinkingLevel: smartThinking.thinkingLevel,
    includeThoughts: smartThinking.includeThoughts,
    ...(mediaResolution ? { mediaResolution } : {}),
    ...(seed !== undefined ? { seed } : {}),
    liteSampling,
    complexity,
    parameterProfile: `${profileName}/${smartThinking.alias}`,
    reason,
  };
}

/**
 * Strips deprecated sampling parameters and maxOutputTokens for Gemini 3.6+/4 models,
 * strips Google Search tools on gemini-3.5-flash-lite (unsupported on Free Tier),
 * injects stage-calibrated sampling parameters for earlier Flash-Lite models when missing,
 * and normalizes thinkingConfig levels cleanly per target candidate model.
 */
export function sanitizeConfigForModel(
  model: string,
  config?: Record<string, unknown>,
  opts?: {
    stage?: TaskStage;
    complexity?: TurnComplexity;
    requestedThinkingLevel?: string | null;
  }
): Record<string, unknown> | undefined {
  if (!config) return undefined;
  let copy: Record<string, unknown> = { ...config };

  if (isGemini4Model(model)) {
    delete copy.temperature;
    delete copy.topP;
    delete copy.topK;
    delete copy.candidateCount;
    delete copy.maxOutputTokens;
  } else if (isGemini36PlusModel(model)) {
    delete copy.temperature;
    delete copy.topP;
    delete copy.topK;
    delete copy.candidateCount;
    if (opts?.stage) {
      const { seed } = getStageLiteSampling(opts.stage);
      if (seed !== undefined && copy.seed === undefined) copy.seed = seed;
    }
  } else if (opts?.stage) {
    const { liteSampling, seed } = getStageLiteSampling(opts.stage);
    if (copy.temperature === undefined) copy.temperature = liteSampling.temperature;
    if (copy.topP === undefined) copy.topP = liteSampling.topP;
    if (seed !== undefined && copy.seed === undefined) copy.seed = seed;
  }

  // Gemini 3.5 Flash-Lite does not include Google Search Grounding on the Free Tier
  if (model === MODELS.FLASH_LITE_NEXT && hasSearchTools(copy)) {
    copy = stripSearchTools(copy) || copy;
  }

  if (!isThinkingSupportedModel(model)) {
    delete copy.thinkingConfig;
  } else if (copy.thinkingConfig && typeof copy.thinkingConfig === "object") {
    const tc = { ...(copy.thinkingConfig as Record<string, unknown>) };
    if (tc.thinkingLevel !== undefined) {
      tc.thinkingLevel = resolveThinkingLevel(String(tc.thinkingLevel), model);
    }
    delete tc.thinkingBudget;
    copy.thinkingConfig = tc;
  }

  return copy;
}

/**
 * Helper to materialize a complete GenerateContent config directly from a SmartModelSelection.
 */
export function buildSmartConfig(
  selection: SmartModelSelection,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const raw: Record<string, unknown> = {
    ...extra,
    ...(selection.seed !== undefined && extra.seed === undefined
      ? { seed: selection.seed }
      : {}),
    ...(selection.mediaResolution && extra.mediaResolution === undefined
      ? { mediaResolution: selection.mediaResolution }
      : {}),
  };

  if (isThinkingSupportedModel(selection.model) && !raw.thinkingConfig) {
    raw.thinkingConfig = {
      ...(selection.includeThoughts ? { includeThoughts: true } : {}),
      thinkingLevel: selection.thinkingLevel,
    };
  }

  if (!isGemini36PlusModel(selection.model)) {
    if (raw.temperature === undefined) raw.temperature = selection.liteSampling.temperature;
    if (raw.topP === undefined) raw.topP = selection.liteSampling.topP;
  }

  return sanitizeConfigForModel(selection.model, raw) || raw;
}

export function hasSearchTools(config?: Record<string, unknown>): boolean {
  if (!config || !Array.isArray(config.tools)) return false;
  return config.tools.some((t) => {
    if (!t || typeof t !== "object") return false;
    const obj = t as Record<string, unknown>;
    return Boolean(obj.googleSearch || obj.urlContext);
  });
}

export function hasBuiltInTools(config?: Record<string, unknown>): boolean {
  if (!config || !Array.isArray(config.tools)) return false;
  return config.tools.some((t) => {
    if (!t || typeof t !== "object") return false;
    const obj = t as Record<string, unknown>;
    return Boolean(obj.googleSearch || obj.urlContext || obj.codeExecution);
  });
}

/**
 * Strips web search & URL context tools while retaining codeExecution & custom
 * functionDeclarations so a quota-exhausted search tier never breaks tool calling.
 */
export function stripSearchTools(config?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!config) return undefined;
  const copy: Record<string, unknown> = { ...config };
  if (Array.isArray(copy.tools)) {
    const kept = copy.tools.filter((t) => {
      if (!t || typeof t !== "object") return false;
      const obj = t as Record<string, unknown>;
      return Boolean(obj.functionDeclarations || obj.codeExecution);
    });
    if (kept.length > 0) copy.tools = kept;
    else delete copy.tools;
  }
  return copy;
}

/**
 * Removes server-side built-in tools (googleSearch / urlContext / codeExecution)
 * and includeServerSideToolInvocations for graceful degradation if a fallback
 * model or tool combination rejects hybrid mode.
 */
export function stripBuiltInTools(config?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!config) return undefined;
  const copy: Record<string, unknown> = { ...config };
  if (Array.isArray(copy.tools)) {
    const kept = copy.tools.filter((t) => {
      if (!t || typeof t !== "object") return false;
      const obj = t as Record<string, unknown>;
      return Boolean(obj.functionDeclarations);
    });
    if (kept.length > 0) copy.tools = kept;
    else delete copy.tools;
  }
  if (copy.toolConfig && typeof copy.toolConfig === "object") {
    const tc = { ...(copy.toolConfig as Record<string, unknown>) };
    delete tc.includeServerSideToolInvocations;
    if (Object.keys(tc).length > 0) copy.toolConfig = tc;
    else delete copy.toolConfig;
  }
  return copy;
}

export function parseDataUrl(
  dataUrl: string
): { mimeType: string; base64: string; buffer: Buffer } | null {
  const s = (dataUrl || "").trim();
  const match = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(s);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, "");
  return { mimeType, base64, buffer: Buffer.from(base64, "base64") };
}

export interface QuotaErrorDiagnostics {
  model?: string;
  quotaMetric?: string;
  quotaId?: string;
  quotaValue?: string;
  limitZero: boolean;
  isDaily: boolean;
  isPerMinute: boolean;
  isSearchQuota: boolean;
  retryDelaySec?: number;
  errorReason?: string;
}

function unwrapErrorPayload(err: unknown): {
  status?: number;
  statusText?: string;
  message: string;
  details: Array<Record<string, unknown>>;
} {
  if (!err) return { message: "", details: [] };
  let status: number | undefined;
  let statusText = "";
  let message = "";
  const details: Array<Record<string, unknown>> = [];

  if (typeof err === "object") {
    const anyErr = err as {
      status?: unknown;
      code?: unknown;
      statusCode?: unknown;
      message?: unknown;
      error?: unknown;
      details?: unknown;
    };
    if (typeof anyErr.status === "number") status = anyErr.status;
    else if (typeof anyErr.statusCode === "number") status = anyErr.statusCode;
    else if (typeof anyErr.code === "number") status = anyErr.code;
    if (typeof anyErr.status === "string") statusText = anyErr.status;
    if (Array.isArray(anyErr.details)) {
      for (const d of anyErr.details) {
        if (d && typeof d === "object") details.push(d as Record<string, unknown>);
      }
    }

    if (anyErr.error && typeof anyErr.error === "object") {
      const inner = unwrapErrorPayload(anyErr.error);
      if (!status && inner.status) status = inner.status;
      if (!statusText && inner.statusText) statusText = inner.statusText;
      if (inner.message) message = inner.message;
      if (inner.details.length) details.push(...inner.details);
    }
    if (!message && anyErr.message !== undefined) {
      message = String(anyErr.message);
    }
  } else {
    message = String(err);
  }

  const trimmed = (message || String(err)).trim();
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart >= 0) {
    const candidate = trimmed.slice(jsonStart);
    try {
      const parsed = JSON.parse(candidate) as {
        error?: { code?: unknown; status?: unknown; message?: unknown; details?: unknown };
        code?: unknown;
        status?: unknown;
        message?: unknown;
        details?: unknown;
      };
      const inner = parsed.error ?? parsed;
      if (!status && typeof inner.code === "number") status = inner.code;
      if (!status && typeof inner.status === "number") status = inner.status;
      if (!statusText && typeof inner.status === "string") statusText = inner.status;
      if (typeof inner.message === "string" && inner.message.trim()) {
        message = inner.message.trim();
      }
      if (Array.isArray(inner.details)) {
        for (const d of inner.details) {
          if (d && typeof d === "object") details.push(d as Record<string, unknown>);
        }
      }
    } catch {
      /* fall through to regex heuristics */
    }
  }

  return { status, statusText, message: message || trimmed, details };
}

export function extractQuotaDetails(err: unknown): QuotaErrorDiagnostics {
  const { message, details } = unwrapErrorPayload(err);
  const rawBlob = `${message} ${JSON.stringify(details)}`;
  const low = rawBlob.toLowerCase();

  let model: string | undefined;
  let quotaMetric: string | undefined;
  let quotaId: string | undefined;
  let quotaValue: string | undefined;
  let retryDelaySec: number | undefined;
  let errorReason: string | undefined;

  for (const d of details) {
    if (typeof d.reason === "string" && !errorReason) {
      errorReason = d.reason;
    }
    if (typeof d.retryDelay === "string") {
      const m = /(\d+(?:\.\d+)?)s/i.exec(d.retryDelay);
      if (m) retryDelaySec = Math.ceil(Number(m[1]));
    }
    if (Array.isArray(d.violations)) {
      for (const v of d.violations) {
        if (!v || typeof v !== "object") continue;
        const vr = v as Record<string, unknown>;
        if (typeof vr.quotaMetric === "string" && !quotaMetric) quotaMetric = vr.quotaMetric;
        if (typeof vr.quotaId === "string" && !quotaId) quotaId = vr.quotaId;
        if (vr.quotaValue !== undefined && !quotaValue) quotaValue = String(vr.quotaValue);
        const dims = vr.quotaDimensions as Record<string, unknown> | undefined;
        if (dims && typeof dims.model === "string" && !model) model = dims.model;
      }
    }
  }

  if (!model) {
    const modelMatch = /\bmodel:\s*([a-z0-9._-]+)\b/i.exec(rawBlob);
    if (modelMatch) model = modelMatch[1];
  }
  if (!quotaMetric) {
    const metricMatch = /Quota exceeded for metric:\s*([^\s,]+)/i.exec(rawBlob);
    if (metricMatch) quotaMetric = metricMatch[1];
  }
  if (!quotaValue) {
    const limMatch = /\blimit:\s*(\d+)\b/i.exec(rawBlob);
    if (limMatch) quotaValue = limMatch[1];
  }
  if (retryDelaySec === undefined) {
    const delayMatch =
      /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(rawBlob) ||
      /retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/i.exec(rawBlob);
    if (delayMatch) retryDelaySec = Math.ceil(Number(delayMatch[1]));
  }

  const quotaMeta = `${quotaId || ""} ${quotaMetric || ""}`.toLowerCase();
  const explicitlyPerMinute = /perminute|per_minute|rpm|tpm|rate_limit_exceeded|too_many_requests|per-minute/i.test(
    `${quotaMeta} ${low}`
  );
  const limitZero =
    quotaValue === "0" ||
    /\blimit:\s*0\b/i.test(rawBlob) ||
    (low.includes("free_tier") && low.includes("limit: 0"));
  const isDaily =
    !explicitlyPerMinute &&
    (/perday|per_day|daily|rpd|quota_exceeded|requests per day/i.test(`${quotaMeta} ${low}`));
  const isSearchQuota =
    /search|grounding/i.test(`${quotaId || ""} ${quotaMetric || ""} ${low}`);
  const isPerMinute = !limitZero && !isDaily && explicitlyPerMinute;

  return {
    model,
    quotaMetric,
    quotaId,
    quotaValue,
    limitZero,
    isDaily,
    isPerMinute,
    isSearchQuota,
    retryDelaySec,
    errorReason,
  };
}

export function isHardQuotaExhausted(err: unknown): boolean {
  const status = extractStatusCode(err);
  if (status !== 429) return false;
  const q = extractQuotaDetails(err);
  return q.limitZero || q.isDaily;
}

export function extractStatusCode(err: unknown): number | undefined {
  const { status, message } = unwrapErrorPayload(err);
  if (typeof status === "number" && status >= 100 && status <= 599) return status;
  const prefixMatch = /^\s*(400|401|402|403|404|408|413|429|500|502|503|504)\b/.exec(message);
  if (prefixMatch) return Number(prefixMatch[1]);
  const labeledMatch =
    /(?:status|code|http|returned|error)[^\d]{0,14}\b(400|401|402|403|404|408|413|429|500|502|503|504)\b/i.exec(
      message
    );
  if (labeledMatch) return Number(labeledMatch[1]);
  const parensMatch = /\(\s*(400|401|402|403|404|408|413|429|500|502|503|504)\s*\)/.exec(message);
  return parensMatch ? Number(parensMatch[1]) : undefined;
}

export function extractRetryAfterMs(err: unknown): number | undefined {
  const q = extractQuotaDetails(err);
  if (q.retryDelaySec && Number.isFinite(q.retryDelaySec) && q.retryDelaySec > 0) {
    return Math.ceil(q.retryDelaySec * 1000);
  }
  const { message } = unwrapErrorPayload(err);
  const rawObj = err && typeof err === "object" ? JSON.stringify(err) : "";
  const haystack = `${message} ${rawObj}`;
  const delayMatch =
    /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(haystack) ||
    /retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)\b/i.exec(haystack);
  if (delayMatch) {
    const secs = Number(delayMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000);
    }
  }
  return undefined;
}

/**
 * Incrementing 5+ second retry wait schedule:
 * Retry 1 -> 6s, Retry 2 -> 11s, Retry 3 -> 16s (or longer if Google's retryDelay asks for more, capped at 60s).
 */
export function computeIncrementingRetryDelayMs(retryNumber: number, err?: unknown): number {
  const baseMs = 6000 + Math.max(0, retryNumber - 1) * 5000;
  const hintedMs = err ? extractRetryAfterMs(err) : undefined;
  if (hintedMs && hintedMs > baseMs) {
    return Math.min(60_000, hintedMs + 1000);
  }
  return baseMs;
}

export function isRetryableAiError(err: unknown): boolean {
  const unwrapped = unwrapErrorPayload(err);
  const status = extractStatusCode(err);
  const combined = `${unwrapped.statusText} ${unwrapped.message}`.trim();
  const low = combined.toLowerCase();

  if (
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404 ||
    status === 413
  ) {
    return false;
  }
  if (
    low.includes("reported as leaked") ||
    low.includes("api_key_invalid") ||
    low.includes("permission_denied") ||
    low.includes("unauthenticated") ||
    low.includes("no gemini api key")
  ) {
    return false;
  }
  // Never blindly retry hard 429s (limit: 0 free-tier block or daily RPD exhaustion) — retrying 3x wastes 33s and worsens project quota
  if (status === 429 || /resource_exhausted|quota/i.test(low)) {
    const q = extractQuotaDetails(err);
    if (q.limitZero || q.isDaily) {
      return false;
    }
    return true;
  }
  if (
    status === 408 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return true;
  }
  return /rate.?limit|too many requests|unavailable|high demand|overloaded|timed.?out|timeout|deadline_exceeded|failed to fetch|fetch failed|econnreset|socket|temporarily/i.test(
    combined
  );
}

export function formatAiError(err: unknown): string {
  if (
    err &&
    typeof err === "object" &&
    (err as { provider?: unknown }).provider === "groq"
  ) {
    const formatted = (err as { formattedMessage?: unknown }).formattedMessage;
    if (typeof formatted === "string" && formatted.trim()) {
      return formatted;
    }
    if (err instanceof Error && err.message.trim()) {
      return err.message;
    }
  }
  const unwrapped = unwrapErrorPayload(err);
  const status = extractStatusCode(err);
  const combined = `${unwrapped.statusText} ${unwrapped.message}`.trim();
  const low = combined.toLowerCase();
  const cleanDetail = unwrapped.message
    .replace(/^\{[\s\S]*\}$/, "")
    .replace(/\[(?:ClientError|ServerError|APIError|GoogleAPIError)[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  if (low.includes("gemini_api_key is missing") || low.includes("no gemini api key")) {
    return "No Gemini API key is configured yet. Add your Gemini API key in Settings to continue.";
  }
  if (
    low.includes("reported as leaked") ||
    low.includes("use another api key") ||
    low.includes("1008")
  ) {
    return "This Gemini API key was blocked or reported as leaked. Please replace it with a fresh key in Settings.";
  }
  if (
    status === 401 ||
    status === 403 ||
    /permission_denied|api_key_invalid|unauthenticated|forbidden/i.test(combined)
  ) {
    return cleanDetail
      ? `Server Gemini API key was rejected (${status || 403}): ${cleanDetail}`
      : "Server Gemini API key was rejected (401/403). Please verify the server secret key.";
  }
  if (
    status === 429 ||
    ((status === undefined || status >= 500) &&
      /resource_exhausted|quota\s*exceeded|rate.?limit|too many requests/i.test(combined))
  ) {
    const q = extractQuotaDetails(err);
    const modelTag = q.model ? ` [${q.model}]` : "";
    if (q.limitZero) {
      if (q.isSearchQuota) {
        return `Gemini Free Tier blocked Google Search grounding${modelTag} (429, limit: 0). Switch to a billed project key or use Gemini 2.5 Flash-Lite for free web search.`;
      }
      return `Gemini API project quota is 0 for${modelTag || " this model"} (429, limit: 0). Waiting won't reset a limit: 0 restriction — check AI Studio billing/project tier or switch models.`;
    }
    if (q.isDaily) {
      return `Daily Gemini quota exhausted${modelTag} (429${q.quotaId ? ` · ${q.quotaId}` : ""}). Daily RPD resets at midnight Pacific Time (PT), not 12h local.`;
    }
    const waitNote = q.retryDelaySec ? ` Retry after ~${q.retryDelaySec}s.` : "";
    return cleanDetail && !/^gemini quota limit reached/i.test(cleanDetail)
      ? `Gemini rate/quota limit (429)${modelTag}: ${cleanDetail}${waitNote}`
      : `Gemini rate/quota limit reached (429)${modelTag}.${waitNote || " Please wait a moment and try again."}`;
  }
  if (status === 503 || /unavailable|high demand|overloaded|spikes in demand/i.test(combined)) {
    return cleanDetail
      ? `Gemini model is experiencing temporary high demand (503): ${cleanDetail}`
      : "The AI model is experiencing temporary high demand right now. Please try again in a few moments.";
  }
  if (status === 408 || status === 504 || /timeout|timed.?out|deadline_exceeded/i.test(combined)) {
    return "The AI request took longer than expected and timed out. Please try again.";
  }
  if (status === 500 || status === 502 || /\binternal\b|bad gateway/i.test(combined)) {
    return "The AI service had a temporary hiccup. Please try your request again.";
  }
  if (status === 404 || /not_found/i.test(combined)) {
    return cleanDetail
      ? `Requested Gemini model was unavailable (404): ${cleanDetail}`
      : "Requested Gemini model was unavailable (404). Please try again.";
  }
  if (status === 400 || /failed_precondition|invalid_argument/i.test(combined)) {
    if (low.includes("location")) {
      return "This AI feature is not available in the current server region.";
    }
    return cleanDetail
      ? `The request format could not be processed by the AI model (400): ${cleanDetail}`
      : "The request format could not be processed by the AI model. Please rephrase slightly and try again.";
  }
  if (/failed to fetch|fetch failed|network|econnreset|socket/i.test(low)) {
    return "Network connection to the AI service dropped. Please check your connection and try again.";
  }

  return cleanDetail
    ? cleanDetail.slice(0, 220)
    : "The AI service could not complete this request right now. Please try again.";
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label = "Gemini API request"
): Promise<T> {
  if (!ms || ms <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Consumes an async iterable stream with an idle-stall timer that resets on every
 * received chunk plus an overall max deadline, preventing premature timeouts during
 * long multi-page exam paper & HTML generation.
 */
export async function streamWithIdleTimeout<T>(
  stream: AsyncIterable<T>,
  onChunk: (chunk: T) => void,
  opts: { idleMs?: number; maxMs?: number; label?: string } = {}
): Promise<void> {
  const idleMs = opts.idleMs ?? 45000;
  const maxMs = opts.maxMs ?? 150000;
  const label = opts.label || "Gemini stream";
  const iterator = stream[Symbol.asyncIterator]();
  const startedAt = Date.now();

  while (true) {
    const elapsed = Date.now() - startedAt;
    const remainingMax = maxMs - elapsed;
    if (remainingMax <= 0) {
      throw new Error(`${label} exceeded max duration (${maxMs}ms)`);
    }
    const step = await withTimeout(
      iterator.next(),
      Math.min(idleMs, remainingMax),
      `${label} idle`
    );
    if (step.done) break;
    onChunk(step.value);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type RetryNoticeCallback = (info: {
  attempt: number;
  maxRetries: number;
  delayMs: number;
  status?: number;
  model: string;
  reason: string;
}) => void;

export async function generateWithModelFallback(
  ai: GoogleGenAI,
  preferredModel: string,
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  fallbackChain: string[] = [preferredModel, MODELS.PRIMARY, MODELS.FAST_LITE],
  opts: {
    timeoutMs?: number;
    allowToolStripOn400?: boolean;
    maxRetries?: number;
    sleepFn?: (ms: number) => Promise<void>;
    onRetry?: RetryNoticeCallback;
    stage?: TaskStage;
    complexity?: TurnComplexity;
    requestedThinkingLevel?: string | null;
  } = {}
) {
  const candidates = Array.from(
    new Set(fallbackChain.filter((m) => ALLOWED_CHAT_MODELS.has(m) || m === preferredModel))
  );
  if (candidates.length === 0) candidates.push(MODELS.PRIMARY, MODELS.FAST_LITE);

  const timeoutMs = opts.timeoutMs ?? 95000;
  const maxRetriesOnLastCandidate = Math.max(0, opts.maxRetries ?? 3);
  const sleepFn = opts.sleepFn ?? sleep;
  let lastErr: unknown;
  let retriesExecuted = 0;

  for (let idx = 0; idx < candidates.length; idx++) {
    const model = candidates[idx];
    const hasNextCandidate = idx < candidates.length - 1;
    let configForAttempt = sanitizeConfigForModel(
      model,
      params.config as Record<string, unknown> | undefined,
      {
        stage: opts.stage,
        complexity: opts.complexity,
        requestedThinkingLevel: opts.requestedThinkingLevel,
      }
    );

    const maxAttemptsHere = hasNextCandidate ? 1 : 1 + maxRetriesOnLastCandidate;
    for (let attempt = 0; attempt < maxAttemptsHere; attempt++) {
      try {
        return await withTimeout(
          ai.models.generateContent({
            ...params,
            model,
            config: configForAttempt as Parameters<
              GoogleGenAI["models"]["generateContent"]
            >[0]["config"],
          }),
          timeoutMs,
          `generateContent(${model})`
        );
      } catch (err) {
        lastErr = err;
        const status = extractStatusCode(err);
        const msg = err instanceof Error ? err.message : String(err);

        // If 400 on mediaResolution or hybrid built-in tools, strip gracefully and retry once
        if (status === 400 && attempt === 0 && configForAttempt) {
          if (configForAttempt.mediaResolution) {
            const cleaned = { ...configForAttempt };
            delete cleaned.mediaResolution;
            configForAttempt = cleaned;
            continue;
          }
          if (opts.allowToolStripOn400 !== false && configForAttempt.tools) {
            configForAttempt = stripBuiltInTools(configForAttempt);
            continue;
          }
        }

        // Move cleanly to next candidate on 429 if fallback candidates remain (single attempt per candidate)
        if ((status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) && hasNextCandidate) {
          break;
        }

        const retryable = isRetryableAiError(err);
        if (!hasNextCandidate && retryable && retriesExecuted < maxRetriesOnLastCandidate) {
          retriesExecuted++;
          const delayMs = computeIncrementingRetryDelayMs(retriesExecuted, err);
          opts.onRetry?.({
            attempt: retriesExecuted,
            maxRetries: maxRetriesOnLastCandidate,
            delayMs,
            status,
            model,
            reason: formatAiError(err),
          });
          await sleepFn(delayMs);
          continue;
        }

        if (
          hasNextCandidate &&
          (status === 404 ||
            status === 400 ||
            status === 503 ||
            /timed out|not found|unsupported|not available|unknown model|unavailable/i.test(
              msg
            ))
        ) {
          break;
        }
        if (err && typeof err === "object") {
          (err as { retriesAttempted?: number }).retriesAttempted = retriesExecuted;
        }
        throw err;
      }
    }
  }
  if (lastErr && typeof lastErr === "object") {
    (lastErr as { retriesAttempted?: number }).retriesAttempted = retriesExecuted;
  }
  throw lastErr;
}

/**
 * Opens and consumes a streaming Gemini response.
 * - When `strictSingleCall: true`: sticks strictly to `preferredModel` with ZERO silent model
 *   switching and ZERO tool stripping, while performing up to 3 incrementing 5+ second retries
 *   (6s -> 11s -> 16s) on transient 429/503/network errors.
 */
export async function streamWithModelFallback(
  ai: GoogleGenAI,
  preferredModel: string,
  params: Omit<Parameters<GoogleGenAI["models"]["generateContentStream"]>[0], "model">,
  onChunk: (chunk: unknown) => void,
  fallbackChain: string[] = [preferredModel, MODELS.PRIMARY, MODELS.FAST_LITE],
  opts: {
    connectTimeoutMs?: number;
    idleMs?: number;
    maxMs?: number;
    allowToolStripOn400?: boolean;
    strictSingleCall?: boolean;
    maxRetries?: number;
    sleepFn?: (ms: number) => Promise<void>;
    onRetry?: RetryNoticeCallback;
    stage?: TaskStage;
    complexity?: TurnComplexity;
    requestedThinkingLevel?: string | null;
    label?: string;
    onRetryReset?: () => void;
  } = {}
): Promise<{ modelUsed: string; retriesExecuted: number }> {
  const candidates = opts.strictSingleCall
    ? [preferredModel]
    : Array.from(
        new Set(fallbackChain.filter((m) => ALLOWED_CHAT_MODELS.has(m) || m === preferredModel))
      );
  if (candidates.length === 0) candidates.push(MODELS.PRIMARY, MODELS.FAST_LITE);

  const connectTimeoutMs = opts.connectTimeoutMs ?? 30000;
  const idleMs = opts.idleMs ?? 45000;
  const maxMs = opts.maxMs ?? 150000;
  const maxRetries = Math.max(0, opts.maxRetries ?? 3);
  const sleepFn = opts.sleepFn ?? sleep;
  const label = opts.label || "generateContentStream";
  const explicitThinking = normalizeThinkingPreference(opts.requestedThinkingLevel);
  let lastErr: unknown;
  let retriesExecuted = 0;

  for (let idx = 0; idx < candidates.length; idx++) {
    const model = candidates[idx];
    const hasNextCandidate = idx < candidates.length - 1;
    let configForAttempt = sanitizeConfigForModel(
      model,
      params.config as Record<string, unknown> | undefined,
      {
        stage: opts.stage,
        complexity: opts.complexity,
        requestedThinkingLevel: opts.requestedThinkingLevel,
      }
    );

    // Prevent unbounded thinking latency on Flash-Lite stream fallbacks unless user forced deeper thinking
    if (model === MODELS.FAST_LITE && idx > 0 && explicitThinking === "auto") {
      const tc = {
        ...((configForAttempt?.thinkingConfig as Record<string, unknown> | undefined) || {}),
        thinkingLevel: resolveThinkingLevel("low", model),
      };
      configForAttempt = { ...(configForAttempt || {}), thinkingConfig: tc };
    }

    const maxAttemptsHere = hasNextCandidate ? 1 : 1 + maxRetries;
    for (let attempt = 0; attempt < maxAttemptsHere; attempt++) {
      let emittedAnyChunk = false;
      try {
        const stream = await withTimeout(
          ai.models.generateContentStream({
            ...params,
            model,
            config: configForAttempt as Parameters<
              GoogleGenAI["models"]["generateContentStream"]
            >[0]["config"],
          }),
          connectTimeoutMs,
          `${label}Connect(${model})`
        );

        await streamWithIdleTimeout(
          stream,
          (chunk) => {
            emittedAnyChunk = true;
            onChunk(chunk);
          },
          { idleMs, maxMs, label: `${label}(${model})` }
        );
        return { modelUsed: model, retriesExecuted };
      } catch (err) {
        lastErr = err;
        const status = extractStatusCode(err);
        const msg = err instanceof Error ? err.message : String(err);

        if (emittedAnyChunk) {
          opts.onRetryReset?.();
        }

        if (!opts.strictSingleCall && status === 400 && attempt === 0 && configForAttempt) {
          if (configForAttempt.mediaResolution) {
            const cleaned = { ...configForAttempt };
            delete cleaned.mediaResolution;
            configForAttempt = cleaned;
            continue;
          }
          if (opts.allowToolStripOn400 !== false && configForAttempt.tools) {
            configForAttempt = stripBuiltInTools(configForAttempt);
            continue;
          }
        }

        if (!opts.strictSingleCall && (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) && hasNextCandidate) {
          break;
        }

        const retryable = isRetryableAiError(err);
        if ((!hasNextCandidate || opts.strictSingleCall) && retryable && retriesExecuted < maxRetries) {
          retriesExecuted++;
          const delayMs = computeIncrementingRetryDelayMs(retriesExecuted, err);
          opts.onRetry?.({
            attempt: retriesExecuted,
            maxRetries,
            delayMs,
            status,
            model,
            reason: formatAiError(err),
          });
          await sleepFn(delayMs);
          continue;
        }

        if (
          !opts.strictSingleCall &&
          (status === 404 ||
            status === 400 ||
            status === 503 ||
            /timed out|not found|unsupported|not available|unknown model|unavailable/i.test(msg))
        ) {
          break;
        }

        if (err && typeof err === "object") {
          (err as { retriesAttempted?: number }).retriesAttempted = retriesExecuted;
        }
        throw err;
      }
    }
  }
  if (lastErr && typeof lastErr === "object") {
    (lastErr as { retriesAttempted?: number }).retriesAttempted = retriesExecuted;
  }
  throw lastErr;
}
