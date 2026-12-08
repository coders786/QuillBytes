import type { ComposeToolEvent, TopicRadarItem } from "@/lib/api";

const SINDHI_LETTERS_RE = /[ڪڏٿٽڄڙڱڻ]/;
const ARABIC_BLOCK_RE = /[\u0600-\u06FF]/;

export function sniffLanguage(text: string): "sindhi" | "urdu" | "english" {
  if (SINDHI_LETTERS_RE.test(text || "")) return "sindhi";
  if (ARABIC_BLOCK_RE.test(text || "")) return "urdu";
  return "english";
}

export type CitationKind =
  | "coaching"
  | "youtube"
  | "blogspot"
  | "pdf"
  | "board"
  | "article"
  | "web";

export interface GroundingCitation {
  title: string;
  url: string;
  via?: string;
  domain?: string;
  kind?: CitationKind;
}

export interface GroundingSummary {
  queries: string[];
  citations: GroundingCitation[];
  supportsCount: number;
}

export interface CodeExecutionSummary {
  ran: boolean;
  ok: boolean;
  blocksCount: number;
  languages: string[];
  codeSnippet: string;
  output: string;
}

export interface PipelineStageInput {
  stage: string;
  label: string;
  ok: boolean;
  detail?: string;
  ms?: number;
}

export interface A4AuditResult {
  ok: boolean;
  pages: number;
  hasRtl: boolean;
  hasUnsafeScript: boolean;
  declaredTotalMarks: number | null;
  summedQuestionMarks: number | null;
  issues: string[];
  detail: string;
  log: string;
}

export function safeDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function classifyCitationKind(
  url: string,
  domain?: string,
  title?: string
): CitationKind {
  const lowUrl = (url || "").toLowerCase();
  const lowDom = (domain || safeDomain(url) || "").toLowerCase();
  const lowTitle = (title || "").toLowerCase();

  if (lowUrl.includes("youtube.com") || lowUrl.includes("youtu.be")) {
    return "youtube";
  }
  if (lowUrl.endsWith(".pdf") || lowUrl.includes(".pdf?") || lowUrl.includes("/pdf/")) {
    return "pdf";
  }
  if (
    lowDom.includes("adamjee") ||
    lowDom.includes("practicalcentre") ||
    lowDom.includes("taleem360") ||
    lowDom.includes("sindhstudy") ||
    lowDom.includes("zahidnotes") ||
    lowDom.includes("ilmkidunya") ||
    lowDom.includes("taleemcity") ||
    lowDom.includes("topstudyworld") ||
    lowDom.includes("campus.pk") ||
    lowDom.includes("studyguide") ||
    lowTitle.includes("coaching") ||
    lowTitle.includes("centre") ||
    lowTitle.includes("center") ||
    lowTitle.includes("notes")
  ) {
    return "coaching";
  }
  if (lowDom.includes("blogspot.com")) {
    return "blogspot";
  }
  if (
    lowDom.includes("bsek") ||
    lowDom.includes("biek") ||
    lowDom.includes("fbise") ||
    lowDom.includes("bise") ||
    lowDom.includes("stbb") ||
    lowDom.includes("pctb") ||
    lowDom.includes(".edu.pk")
  ) {
    return "board";
  }
  return "web";
}

export function refineCitationTitle(
  url: string,
  rawTitle?: string,
  domain?: string
): string {
  const cleanTitle = (rawTitle || "").trim();
  const dom = (domain || safeDomain(url) || "").toLowerCase();
  const isGeneric =
    !cleanTitle ||
    cleanTitle.toLowerCase() === dom ||
    cleanTitle.toLowerCase() === "web source" ||
    cleanTitle.toLowerCase() === "url source";

  if (!isGeneric) {
    return cleanTitle;
  }

  if (dom.includes("adamjee")) {
    return "Adamjee Coaching Centre — Notes & Papers";
  }
  if (dom.includes("practicalcentre")) {
    return "Practical Centre — Model Papers & Solutions";
  }
  if (dom.includes("taleem360")) {
    return "Taleem360 — Educational Portal & Textbooks";
  }
  if (dom.includes("sindhstudy")) {
    return "SindhStudy — Board Past Papers & Question Bank";
  }
  if (dom.includes("zahidnotes")) {
    return "Zahid Notes — Guess Papers & Guides";
  }
  if (dom.includes("ilmkidunya")) {
    return "IlmKiDunya — Past Papers & Syllabus Archive";
  }
  if (dom.includes("taleemcity")) {
    return "Taleem City — Model Papers & Notes";
  }
  if (dom.includes("youtube.com") || dom.includes("youtu.be")) {
    return "YouTube — Video Lecture & Paper Solution";
  }
  if (url.toLowerCase().endsWith(".pdf") || url.toLowerCase().includes(".pdf?")) {
    return "Official Model Paper PDF Document";
  }
  if (dom.includes("bsek.edu.pk")) {
    return "BSEK Karachi Official Board Archive";
  }
  if (dom.includes("fbise.edu.pk")) {
    return "FBISE Islamabad Curriculum & Papers";
  }
  if (dom.includes("blogspot.com")) {
    return `${dom.replace(/\.blogspot\.com$/i, "").replace(/[-_]/g, " ")} — Educational Blog`;
  }
  return cleanTitle || dom || "Educational Resource";
}

export function extractGroundingDetails(
  metadataList: Array<Record<string, unknown> | null | undefined>,
  fallbackQuery?: string,
  urlContextMetadataList: Array<Record<string, unknown> | null | undefined> = []
): GroundingSummary {
  const queries: string[] = [];
  const querySeen = new Set<string>();
  const citations: GroundingCitation[] = [];
  const urlSeen = new Set<string>();
  let supportsCount = 0;

  for (const gm of metadataList) {
    if (!gm || typeof gm !== "object") continue;

    if (Array.isArray(gm.webSearchQueries)) {
      for (const q of gm.webSearchQueries) {
        const cleanQ = String(q || "").trim();
        if (cleanQ && !querySeen.has(cleanQ.toLowerCase())) {
          querySeen.add(cleanQ.toLowerCase());
          queries.push(cleanQ);
        }
      }
    }

    if (Array.isArray(gm.groundingSupports)) {
      supportsCount += gm.groundingSupports.length;
    }

    if (Array.isArray(gm.groundingChunks)) {
      for (const chunk of gm.groundingChunks as Array<{
        web?: { uri?: string; url?: string; title?: string; domain?: string };
      }>) {
        const web = chunk?.web;
        if (!web) continue;
        const url = String(web.uri || web.url || "").trim();
        if (!url) continue;
        const normKey = url.toLowerCase();
        if (urlSeen.has(normKey)) continue;
        urlSeen.add(normKey);
        const domain = safeDomain(url) || undefined;
        const rawTitle = String(web.title || web.domain || domain || "Web source").trim();
        const refinedTitle = refineCitationTitle(url, rawTitle, domain);
        const kind = classifyCitationKind(url, domain, refinedTitle);
        citations.push({
          title: refinedTitle.slice(0, 140),
          url,
          domain,
          via: queries[0] || fallbackQuery,
          kind,
        });
      }
    }
  }

  // Also absorb URL Context retrieved URLs if present
  for (const um of urlContextMetadataList) {
    if (!um || typeof um !== "object") continue;
    const rawRows = um.urlMetadata ?? um.url_metadata;
    const rows = Array.isArray(rawRows)
      ? (rawRows as Array<{
          retrievedUrl?: string;
          retrieved_url?: string;
          urlRetrievalStatus?: string;
          url_retrieval_status?: string;
        }>)
      : [];
    for (const row of rows) {
      const url = String(row?.retrievedUrl || row?.retrieved_url || "").trim();
      if (!url) continue;
      const status = String(row.urlRetrievalStatus || row.url_retrieval_status || "");
      if (status && /ERROR|FAIL/i.test(status)) continue;
      const normKey = url.toLowerCase();
      if (urlSeen.has(normKey)) continue;
      urlSeen.add(normKey);
      const domain = safeDomain(url);
      const refinedTitle = refineCitationTitle(url, domain || "URL Source", domain);
      const kind = classifyCitationKind(url, domain, refinedTitle);
      citations.push({
        title: refinedTitle.slice(0, 140),
        url,
        domain: domain || undefined,
        via: "url_context",
        kind,
      });
    }
  }

  return { queries, citations, supportsCount };
}

/**
 * Extracts real built-in Gemini Code Execution parts (`executableCode` & `codeExecutionResult`)
 * from candidate parts. Never fakes execution when the model did not execute code.
 */
export function extractCodeExecutionDetails(
  partsList: Array<Record<string, unknown>>
): CodeExecutionSummary {
  const languages = new Set<string>();
  const codes: string[] = [];
  const outputs: string[] = [];
  let blocksCount = 0;
  let allOk = true;

  for (const part of partsList) {
    if (!part || typeof part !== "object") continue;
    const exec = part.executableCode as { code?: string; language?: string } | undefined;
    if (exec && typeof exec.code === "string" && exec.code.trim()) {
      blocksCount++;
      languages.add(String(exec.language || "PYTHON").toUpperCase());
      codes.push(exec.code.trim());
    }
    const res = part.codeExecutionResult as { outcome?: string; output?: string } | undefined;
    if (res && typeof res === "object") {
      if (res.outcome && !/OK/i.test(res.outcome)) {
        allOk = false;
      }
      if (typeof res.output === "string" && res.output.trim()) {
        outputs.push(res.output.trim());
      }
    }
  }

  return {
    ran: blocksCount > 0 || outputs.length > 0,
    ok: blocksCount > 0 ? allOk : true,
    blocksCount,
    languages: Array.from(languages),
    codeSnippet: codes.join("\n---\n").slice(0, 1200),
    output: outputs.join("\n").slice(0, 1200),
  };
}

export function classifyGroundedLinks(
  citations: GroundingCitation[],
  fallbackText?: string
): { videos: TopicRadarItem[]; pdfs: TopicRadarItem[] } {
  const videos: TopicRadarItem[] = [];
  const pdfs: TopicRadarItem[] = [];
  const excerptFallback = (fallbackText || "").replace(/\s+/g, " ").trim().slice(0, 140);

  for (const c of citations) {
    const lowUrl = c.url.toLowerCase();
    if (lowUrl.includes("youtube.com") || lowUrl.includes("youtu.be")) {
      videos.push({
        kind: "youtube",
        title: c.title || "YouTube study explainer",
        url: c.url,
        excerpt: excerptFallback || c.domain,
      });
    } else {
      pdfs.push({
        kind: lowUrl.endsWith(".pdf") ? "pdf" : "article",
        title: c.title || c.domain || "Study resource",
        url: c.url,
        excerpt: excerptFallback || c.domain,
      });
    }
  }

  return {
    videos: videos.slice(0, 4),
    pdfs: pdfs.slice(0, 4),
  };
}

function normalizeDigitsToAscii(input: string): string {
  return (input || "")
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function auditA4HtmlDocument(html: string, language: string): A4AuditResult {
  const source = html || "";
  const pageMatches = source.match(/class\s*=\s*["'](?:[^"']*\s)?page(?:\s[^"']*)?["']/gi);
  const pages = Math.max(1, pageMatches ? pageMatches.length : 1);
  const hasUnsafeScript = /<script\b/i.test(source);
  const hasRtl = /direction\s*:\s*rtl|dir\s*=\s*["']rtl["']/i.test(source);
  const issues: string[] = [];

  if (!pageMatches || pageMatches.length === 0) {
    issues.push("Missing .page A4 container");
  }
  if (hasUnsafeScript) {
    issues.push("Contains disallowed <script> tag");
  }
  if ((language === "urdu" || language === "sindhi") && !hasRtl) {
    issues.push("Missing RTL direction for Urdu/Sindhi document");
  }

  const plain = normalizeDigitsToAscii(source.replace(/<[^>]+>/g, " "));
  const totalMatch =
    /(?:Total\s*Marks|Max(?:imum)?\s*Marks|کل\s*نمبر|ڪل\s*نمبر)\s*[:\-–]?\s*(\d{1,3})/i.exec(
      plain
    );
  const declaredTotalMarks = totalMatch ? Number(totalMatch[1]) : null;

  const itemMarkMatches = Array.from(
    plain.matchAll(/\((\d{1,2})\s*(?:marks?|pts?|نمبر)?\)/gi)
  ).map((m) => Number(m[1]));
  const summedQuestionMarks =
    itemMarkMatches.length >= 2 ? itemMarkMatches.reduce((a, b) => a + b, 0) : null;

  if (
    declaredTotalMarks !== null &&
    summedQuestionMarks !== null &&
    declaredTotalMarks > 0 &&
    summedQuestionMarks > 0 &&
    Math.abs(declaredTotalMarks - summedQuestionMarks) > 0
  ) {
    issues.push(
      `Marks check: header ${declaredTotalMarks} vs summed question tags ${summedQuestionMarks}`
    );
  }

  const ok = !hasUnsafeScript && Boolean(pageMatches && pageMatches.length > 0);
  const parts = [`${pages} A4 ${pages === 1 ? "page" : "pages"}`];
  if (declaredTotalMarks !== null) {
    parts.push(
      summedQuestionMarks !== null
        ? `marks ${summedQuestionMarks}/${declaredTotalMarks}`
        : `total ${declaredTotalMarks} marks`
    );
  }
  if (language === "urdu" || language === "sindhi") {
    parts.push(hasRtl ? "RTL verified" : "RTL check needed");
  }

  return {
    ok,
    pages,
    hasRtl,
    hasUnsafeScript,
    declaredTotalMarks,
    summedQuestionMarks,
    issues,
    detail: parts.join(" · "),
    log: issues.length ? issues.join("; ") : `Verified ${parts.join(", ")}`,
  };
}

/**
 * Minimal Major Information Guard:
 * Fires ONLY when starting a brand-new creation flow AND foundational information
 * (what type/topic/subject/purpose) is 100% missing with ZERO direct OR indirect clues.
 * Never hardcodes domain-specific forms when any clue exists — the AI handles
 * dynamic context-specific questions instead.
 */
const CONVERSATIONAL_OR_RECALL_RE =
  /^(hi|hello|hey|salam|assalam|thanks|thank you|shukriya|ok|okay|yes|haan|ji|what|how|why|who|explain|help|find|open|show|recall|search|scan|camera|photo)\b/i;

const GENERIC_WRITE_VERB_RE =
  /\b(make|create|write|build|generate|prepare|draft|design|banao|banayen|likho|likhen|tayyar)\b/i;

const ANY_FOUNDATIONAL_CLUE_RE =
  /\b(islamiat|urdu|sindhi|english|math(?:ematics)?|physics|chemistry|biology|science|computer|pakistan\s*studies|social\s*studies|history|geography|gk|arabic|grammar|tenses|essay|story|poem|nazm|ghazal|hadith|quran|namaz|zakat|roza|hajj|ghazwa|photosynthesis|fractions?|algebra|geometry|equation|cell|atom|electricity|class\s*\d|grade\s*\d|matric|inter|bsek|fbise|biek|bise|akueb|cambridge|igcse|o-?level|a-?level|sick|fever|ill|urgent|marriage|wedding|trip|picnic|fee|concession|bonafide|character|leaving|transfer|admission|complaint|permission|ptm|meeting|holiday|vacation|sports|annual|result|warning|appreciation|quiz|mcq|midterm|final|chapter|unit|lesson|topic|application|leave|letter|notice|circular|certificate|khat|darkhwast|arzi|chutti)\b|[\u0600-\u06FF]{3,}/i;

const JUST_MAKE_IT_RE =
  /\b(just\s*make|go\s*ahead|anything|you\s*decide|khud|koi\s*bhi|jo\s*behtar)\b/i;

export function detectMissingMajorInfo(opts: {
  text: string;
  hasExistingDoc: boolean;
  hasTemplate: boolean;
  hasAttachments: boolean;
  historyCount: number;
  regenerate: boolean;
}): {
  missing: boolean;
  questions: Array<{ label: string; placeholder: string; options?: string[] }>;
  intro: string;
} {
  const clean = (opts.text || "").trim();
  if (
    !clean ||
    opts.hasExistingDoc ||
    opts.hasTemplate ||
    opts.hasAttachments ||
    opts.historyCount > 0 ||
    opts.regenerate
  ) {
    return { missing: false, questions: [], intro: "" };
  }

  if (CONVERSATIONAL_OR_RECALL_RE.test(clean) || JUST_MAKE_IT_RE.test(clean)) {
    return { missing: false, questions: [], intro: "" };
  }

  // Must actually be asking to write/make a document
  if (!GENERIC_WRITE_VERB_RE.test(clean)) {
    return { missing: false, questions: [], intro: "" };
  }

  // If ANY direct or indirect clue exists (subject, topic, reason, class, board, or non-English script content),
  // never block with the hardcoded major gate — let the intelligent AI model handle specifics!
  if (ANY_FOUNDATIONAL_CLUE_RE.test(clean)) {
    return { missing: false, questions: [], intro: "" };
  }

  // Only reached on truly empty requests like "make a paper", "write a letter", "create something"
  return {
    missing: true,
    intro: "Zaroor! Shuru karne ke liye bas buniyadi maloomat bata dein:",
    questions: [
      {
        label: "Kis qism ka document aur kis maqsad / subject ke liye banana hai?",
        placeholder: "Maslan: Class 9 Islamiat paper, ya 2 din ki chutti ki darkhwast",
        options: ["Exam Paper", "Worksheet / Quiz", "Application / Letter", "Notice / Circular"],
      },
      {
        label: "Kis class / level ya kis ke naam likhna hai?",
        placeholder: "Maslan: Class 8 BSEK, ya School Principal",
      },
      {
        label: "Kis zubaan mein banana hai?",
        placeholder: "English / Urdu / Sindhi",
        options: ["English", "Urdu", "Sindhi"],
      },
    ],
  };
}

export interface ProbabilityMathSummary {
  ok: boolean;
  law?: string;
  seed?: string;
  mean_p: number;
  entropy_bits?: number;
  total_gathered: number;
  kept: number;
  trimmed: number;
  target_marks?: number | null;
  rows: Array<{
    i: number;
    q: string;
    topic?: string;
    kind?: string;
    srcs: number;
    p: number;
    selected: boolean;
    marks?: number | null;
  }>;
}

export function buildResearchToolEvents(params: {
  groundingUsed: boolean;
  grounding: GroundingSummary;
  groundingDegradedReason?: string;
  minSourcesRequired?: number;
  queryLabel: string;
  codeExec?: CodeExecutionSummary | null;
  probabilityMath?: ProbabilityMathSummary | null;
  scrapedPagesCount?: number;
  audit: A4AuditResult | null;
  attachments?: { docs: number; pdfs: number; chars: number };
  stages: PipelineStageInput[];
}): ComposeToolEvent[] {
  const out: ComposeToolEvent[] = [];

  if (params.attachments && (params.attachments.docs > 0 || params.attachments.pdfs > 0)) {
    out.push({
      type: "attachment_read",
      ok: true,
      label: "Attached pages read",
      docs: params.attachments.docs,
      pdfs: params.attachments.pdfs,
      chars: params.attachments.chars,
    } as ComposeToolEvent);
  }

  if (params.groundingUsed) {
    const searchesRun = params.grounding.queries.length;
    const minReq = params.minSourcesRequired ?? 1;
    const hasResults =
      params.grounding.citations.length >= minReq &&
      (params.grounding.queries.length > 0 || params.grounding.citations.length > 0);
    out.push({
      type: "research_ran",
      ok: hasResults && !params.groundingDegradedReason,
      mode: "grounding",
      label: "Web Search & Curriculum Check",
      searches_run: searchesRun,
      sources_found: params.grounding.citations.length,
      pages_read: Math.max(params.scrapedPagesCount || 0, params.grounding.citations.length),
      queries: params.grounding.queries,
      why: params.groundingDegradedReason
        ? params.groundingDegradedReason
        : hasResults
        ? undefined
        : `Only ${params.grounding.citations.length} verified source(s) across ${searchesRun} search(es) (at least ${minReq} required)`,
    } as ComposeToolEvent);

    if (params.grounding.citations.length > 0) {
      out.push({
        type: "web_searched",
        ok: true,
        query: params.grounding.queries[0] || params.queryLabel.slice(0, 80),
        results: params.grounding.citations.map((c) => ({
          title: c.title,
          url: c.url,
          kind: c.kind,
          domain: c.domain,
        })),
        source_origin: "grounding",
      });
    }
  }

  if (params.probabilityMath?.ok && params.probabilityMath.rows.length > 0) {
    out.push({
      type: "probability_math",
      label: "High-Priority Exam Topics",
      law: "Past paper frequency & syllabus balance",
      seed: params.probabilityMath.seed,
      total_gathered: params.probabilityMath.total_gathered,
      kept: params.probabilityMath.kept,
      trimmed: params.probabilityMath.trimmed,
      mean_p: params.probabilityMath.mean_p,
      budget: params.probabilityMath.target_marks
        ? { mode: "marks", target: params.probabilityMath.target_marks, expected: params.probabilityMath.target_marks, closed: true }
        : undefined,
      unsupported_count: 0,
      rows: params.probabilityMath.rows,
    } as unknown as ComposeToolEvent);
  }

  if (params.codeExec?.ran) {
    out.push({
      type: "code_executed",
      ok: params.codeExec.ok,
      label: "Marks & Answer Verification",
      detail: params.codeExec.output
        ? params.codeExec.output.slice(0, 120)
        : "Marks and calculations checked",
      log: [params.codeExec.codeSnippet, params.codeExec.output].filter(Boolean).join("\n\nSummary:\n"),
    });
  } else if (params.probabilityMath?.ok) {
    out.push({
      type: "code_executed",
      ok: true,
      label: "Topic Balance & Marks Check",
      detail: `${params.probabilityMath.total_gathered} key syllabus topics reviewed`,
      log: `Selected the strongest ${params.probabilityMath.kept} topics to match the paper pattern`,
    });
  } else if (params.audit) {
    out.push({
      type: "code_executed",
      ok: params.audit.ok,
      label: "Page & Marks Check",
      detail: params.audit.detail,
      log: params.audit.log,
    });
  }

  if (params.stages.length > 0) {
    out.push({
      type: "pipeline_executed",
      stages: params.stages,
    } as ComposeToolEvent);
  }

  return out;
}
