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
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-3.7-flash",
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

export function normalizeThinkingPreference(requested?: string | null): ThinkingModeOption {
  const raw = (requested || process.env.GEMINI_THINKING_LEVEL || "auto").trim().toLowerCase();
  return (VALID_THINKING_MODES.has(raw) ? raw : "auto") as ThinkingModeOption;
}

export function resolveThinkingLevel(
  requested?: string | null,
  model: string = MODELS.PRIMARY
): ThinkingLevel {
  const raw = (requested || process.env.GEMINI_THINKING_LEVEL || "medium").trim().toLowerCase();
  const isG4 = isGemini4Model(model);

  if (raw === "minimal") {
    return isG4 ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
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

  if (override !== "auto") {
    return {
      thinkingLevel: resolveThinkingLevel(override, opts.model),
      includeThoughts: override !== "minimal" && stageIncludesThoughts,
      alias: `override:${override}`,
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

  if (isSearchStage) {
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

  const fallbackChain = Array.from(
    new Set(
      isSearchStage
        ? [MODELS.SEARCH_LITE, envDefaultModel, MODELS.FAST_LITE, MODELS.FLASH_LITE_NEXT, "gemini-3.6-flash", MODELS.PRIMARY]
        : model === MODELS.PRIMARY
        ? [MODELS.PRIMARY, envDefaultModel, MODELS.FAST_LITE, MODELS.FLASH_LITE_NEXT, "gemini-3.6-flash"]
        : [model, envDefaultModel, MODELS.FAST_LITE, MODELS.FLASH_LITE_NEXT, "gemini-3.6-flash", MODELS.PRIMARY]
    )
  );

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
 * Strips deprecated sampling parameters and maxOutputTokens for Gemini 4 models,
 * injects stage-calibrated sampling parameters for Flash-Lite when missing,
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
  const copy: Record<string, unknown> = { ...config };

  if (isGemini4Model(model)) {
    delete copy.temperature;
    delete copy.topP;
    delete copy.topK;
    delete copy.candidateCount;
    delete copy.maxOutputTokens;
  } else if (!isGemini4Model(model) && opts?.stage) {
    const { liteSampling, seed } = getStageLiteSampling(opts.stage);
    if (copy.temperature === undefined) copy.temperature = liteSampling.temperature;
    if (copy.topP === undefined) copy.topP = liteSampling.topP;
    if (seed !== undefined && copy.seed === undefined) copy.seed = seed;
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

  if (!isGemini4Model(selection.model)) {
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

function unwrapErrorPayload(err: unknown): {
  status?: number;
  statusText?: string;
  message: string;
} {
  if (!err) return { message: "" };
  let status: number | undefined;
  let statusText = "";
  let message = "";

  if (typeof err === "object") {
    const anyErr = err as {
      status?: unknown;
      code?: unknown;
      statusCode?: unknown;
      message?: unknown;
      error?: unknown;
    };
    if (typeof anyErr.status === "number") status = anyErr.status;
    else if (typeof anyErr.statusCode === "number") status = anyErr.statusCode;
    else if (typeof anyErr.code === "number") status = anyErr.code;
    if (typeof anyErr.status === "string") statusText = anyErr.status;

    if (anyErr.error && typeof anyErr.error === "object") {
      const inner = unwrapErrorPayload(anyErr.error);
      if (!status && inner.status) status = inner.status;
      if (!statusText && inner.statusText) statusText = inner.statusText;
      if (inner.message) message = inner.message;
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
        error?: { code?: unknown; status?: unknown; message?: unknown };
        code?: unknown;
        status?: unknown;
        message?: unknown;
      };
      const inner = parsed.error ?? parsed;
      if (!status && typeof inner.code === "number") status = inner.code;
      if (!status && typeof inner.status === "number") status = inner.status;
      if (!statusText && typeof inner.status === "string") statusText = inner.status;
      if (typeof inner.message === "string" && inner.message.trim()) {
        message = inner.message.trim();
      }
    } catch {
      /* fall through to regex heuristics */
    }
  }

  return { status, statusText, message: message || trimmed };
}

export function extractStatusCode(err: unknown): number | undefined {
  const { status, message } = unwrapErrorPayload(err);
  if (typeof status === "number" && status >= 100 && status <= 599) return status;
  const m = /\b(400|401|403|404|408|413|429|500|502|503|504)\b/.exec(message);
  return m ? Number(m[1]) : undefined;
}

export function formatAiError(err: unknown): string {
  const unwrapped = unwrapErrorPayload(err);
  const status = extractStatusCode(err);
  const combined = `${unwrapped.statusText} ${unwrapped.message}`.trim();
  const low = combined.toLowerCase();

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
    return "Server Gemini API key was rejected (401/403). Please verify the server secret key.";
  }
  if (status === 429 || /resource_exhausted|quota|rate.?limit/i.test(combined)) {
    return "Gemini quota limit reached (429). Please wait a moment and try again.";
  }
  if (status === 503 || /unavailable|high demand|overloaded|spikes in demand/i.test(combined)) {
    return "The AI model is experiencing temporary high demand right now. Please try again in a few moments.";
  }
  if (status === 408 || status === 504 || /timeout|timed.?out|deadline_exceeded/i.test(combined)) {
    return "The AI request took longer than expected and timed out. Please try again.";
  }
  if (status === 500 || status === 502 || /\binternal\b|bad gateway/i.test(combined)) {
    return "The AI service had a temporary hiccup. Please try your request again.";
  }
  if (status === 404 || /not_found/i.test(combined)) {
    return "Requested Gemini model was unavailable (404). Please try again.";
  }
  if (status === 400 || /failed_precondition|invalid_argument/i.test(combined)) {
    if (low.includes("location")) {
      return "This AI feature is not available in the current server region.";
    }
    return "The request format could not be processed by the AI model. Please rephrase slightly and try again.";
  }
  if (/failed to fetch|fetch failed|network|econnreset|socket/i.test(low)) {
    return "Network connection to the AI service dropped. Please check your connection and try again.";
  }

  // Strip any leftover raw JSON wrapper before surfacing
  const cleaned = unwrapped.message
    .replace(/^\{[\s\S]*\}$/, "")
    .replace(/\[(?:ClientError|ServerError|APIError|GoogleAPIError)[\s\S]*$/i, "")
    .trim();
  return cleaned ? cleaned.slice(0, 220) : "The AI service could not complete this request right now. Please try again.";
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

export async function generateWithModelFallback(
  ai: GoogleGenAI,
  preferredModel: string,
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  fallbackChain: string[] = [preferredModel, MODELS.PRIMARY, MODELS.FAST_LITE],
  opts: {
    timeoutMs?: number;
    allowToolStripOn400?: boolean;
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
  let lastErr: unknown;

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

    for (let attempt = 0; attempt < 3; attempt++) {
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

        // On 429 quota/rate limits, try candidate models first with search, then strip search on exhausted quota
        if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
          if (hasNextCandidate) {
            break;
          }
          if (hasSearchTools(configForAttempt)) {
            configForAttempt = stripSearchTools(configForAttempt);
            continue;
          }
          if (attempt === 0) {
            await sleep(650);
            continue;
          }
          break;
        }

        // If 400 on mediaResolution or hybrid built-in tools, strip gracefully and retry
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

        // One short retry on transient 503 demand spikes before falling back to next model
        if (status === 503 && attempt === 0) {
          await sleep(600);
          continue;
        }

        if (
          status === 404 ||
          status === 400 ||
          status === 503 ||
          /timed out|not found|unsupported|not available|unknown model|unavailable/i.test(
            msg
          )
        ) {
          break;
        }
        throw err;
      }
    }
  }
  throw lastErr;
}

/**
 * Opens and consumes a streaming Gemini response with automatic model fallback
 * (e.g. Gemini 4 Hydrogen -> Gemini 3.1 Flash-Lite) and idle-resetting timeouts,
 * dynamically adapting parameters & thinking levels per candidate model.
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
    stage?: TaskStage;
    complexity?: TurnComplexity;
    requestedThinkingLevel?: string | null;
    label?: string;
    onRetryReset?: () => void;
  } = {}
): Promise<{ modelUsed: string }> {
  const candidates = Array.from(
    new Set(fallbackChain.filter((m) => ALLOWED_CHAT_MODELS.has(m) || m === preferredModel))
  );
  if (candidates.length === 0) candidates.push(MODELS.PRIMARY, MODELS.FAST_LITE);

  const connectTimeoutMs = opts.connectTimeoutMs ?? 30000;
  const idleMs = opts.idleMs ?? 45000;
  const maxMs = opts.maxMs ?? 150000;
  const label = opts.label || "generateContentStream";
  const explicitThinking = normalizeThinkingPreference(opts.requestedThinkingLevel);
  let lastErr: unknown;

  for (let idx = 0; idx < candidates.length; idx++) {
    const model = candidates[idx];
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

    for (let attempt = 0; attempt < 2; attempt++) {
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
        return { modelUsed: model };
      } catch (err) {
        lastErr = err;
        const status = extractStatusCode(err);
        const msg = err instanceof Error ? err.message : String(err);

        if (emittedAnyChunk) {
          opts.onRetryReset?.();
        }

        if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
          if (idx < candidates.length - 1) {
            break;
          }
          if (hasSearchTools(configForAttempt)) {
            configForAttempt = stripSearchTools(configForAttempt);
            continue;
          }
          if (attempt === 0) {
            await sleep(650);
            continue;
          }
          break;
        }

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

        if (status === 503 && attempt === 0) {
          await sleep(450);
          continue;
        }

        if (
          status === 404 ||
          status === 400 ||
          status === 503 ||
          /timed out|not found|unsupported|not available|unknown model|unavailable/i.test(
            msg
          )
        ) {
          break;
        }
        throw err;
      }
    }
  }
  throw lastErr;
}
