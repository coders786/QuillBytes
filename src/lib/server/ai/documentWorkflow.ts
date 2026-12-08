import { type GoogleGenAI, type Part, Type } from "@google/genai";
import type { DocumentArtifact, FormatSuggestion, SkillEvent } from "@/lib/api";
import { fetchUrlOrGdrivePdf, type ProbabilityMathResult } from "../pythonTools";
import { paginateA4HtmlWithChromium } from "../pdfGenerator";
import { nowIso } from "../store";
import type { VerifiedBoardScheme } from "./boardSchemes";
import {
  ALLOWED_CHAT_MODELS,
  MODELS,
  buildSmartConfig,
  extractStatusCode,
  generateWithModelFallback,
  isHardQuotaExhausted,
  parseDataUrl,
  sanitizeConfigForModel,
  selectSmartModel,
  streamWithModelFallback,
  type SmartModelSelection,
} from "./models";
import {
  auditA4HtmlDocument,
  extractCodeExecutionDetails,
  extractGroundingDetails,
  sniffLanguage,
  type A4AuditResult,
  type CodeExecutionSummary,
  type GroundingCitation,
  type GroundingSummary,
} from "./validators";

const AUTHOR_TIMEOUT_MS = 140000;
const STREAM_IDLE_MS = 75000;
const STREAM_MAX_MS = 180000;
const UNIFIED_STREAM_CONNECT_MS = 45000;
const UNIFIED_STREAM_IDLE_MS = 120000;
const UNIFIED_STREAM_MAX_MS = 280000;
export const MIN_REQUIRED_RESEARCH_SEARCHES = 22;
export const MIN_REQUIRED_RESEARCH_SOURCES = 5;

const WORD_NUMBER_MAP: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function normalizeEasternDigits(s: string): string {
  return String(s || "").replace(/[۰-۹٠-٩]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return ch;
  });
}

export function extractRequestedPageCount(text: string): number | null {
  const norm = normalizeEasternDigits(text || "").toLowerCase();
  const digitMatch =
    /(?:^|[\s(,.:;\-[\]])(\d{1,2})\s*[-]?\s*(?:a4\s*)?(?:pages?|pgs?|safh(?:a|at)|صفحات?|صفحہ)(?=$|[\s),.:;!?\-[\]])/i.exec(
      norm
    );
  if (digitMatch) {
    const n = Number(digitMatch[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 25) return n;
  }
  const wordMatch =
    /(?:^|[\s(,.:;\-[\]])(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*[-]?\s*(?:a4\s*)?(?:pages?|pgs?)(?=$|[\s),.:;!?\-[\]])/i.exec(
      norm
    );
  if (wordMatch) {
    return WORD_NUMBER_MAP[wordMatch[1]] ?? null;
  }
  return null;
}

export function isMultiPageGuideOrBooklet(
  text: string,
  canonicalScheme?: VerifiedBoardScheme | null
): boolean {
  const reqPages = extractRequestedPageCount(text);
  if (reqPages !== null && reqPages >= 4) return true;
  if (
    !canonicalScheme &&
    /\b(study\s*guide|booklet|handbook|workbook|manual|notes|comprehensive|cheat\s*sheet|revision\s*pack|complete\s*chapter|answer\s*key|detailed\s*guide)\b/i.test(
      text || ""
    )
  ) {
    return true;
  }
  return false;
}

export function sanitizeHtmlMathSyntax(html: string): string {
  const src = String(html || "");
  if (!src) return src;
  // Transform only body / non-style, non-script segments
  const parts = src.split(/(<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>)/gi);
  return parts
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      let out = seg;
      const convertMathExpr = (expr: string): string => {
        let e = expr.trim();
        e = e
          .replace(/\\text\{([^}]*)\}/g, "$1")
          .replace(/\\mathrm\{([^}]*)\}/g, "$1")
          .replace(/\\mathbf\{([^}]*)\}/g, "<strong>$1</strong>")
          .replace(/\\times/g, "&times;")
          .replace(/\\cdot/g, "&middot;")
          .replace(/\\rightarrow|\\to\b/g, "&rarr;")
          .replace(/\\leftarrow/g, "&larr;")
          .replace(/\\leftrightarrow/g, "&harr;")
          .replace(/\\Delta/g, "&Delta;")
          .replace(/\\alpha/g, "&alpha;")
          .replace(/\\beta/g, "&beta;")
          .replace(/\\theta/g, "&theta;")
          .replace(/\\mu/g, "&mu;")
          .replace(/\\pi/g, "&pi;")
          .replace(/\\le\b/g, "&le;")
          .replace(/\\ge\b/g, "&ge;")
          .replace(/\\neq\b/g, "&ne;")
          .replace(/\\approx/g, "&asymp;")
          .replace(/\\pm/g, "&plusmn;")
          .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1)/($2)")
          .replace(/\\[,;! ]/g, " ")
          .replace(/\^\{([^}]+)\}/g, "<sup>$1</sup>")
          .replace(/\^([A-Za-z0-9+-]+)/g, "<sup>$1</sup>")
          .replace(/_\{([^}]+)\}/g, "<sub>$1</sub>")
          .replace(/_([A-Za-z0-9]+)/g, "<sub>$1</sub>")
          .replace(/\s{2,}/g, " ")
          .trim();
        return e;
      };
      // Replace $$...$$ and $...$ math delimiters (never touching currency like $100 or $24.50)
      out = out.replace(/\$\$([^$]+)\$\$/g, (_, m) => convertMathExpr(m));
      out = out.replace(/\$([^$\n<]{1,120}?)\$(?![0-9])/g, (full, m) => {
        if (/^\s*$/.test(m)) return full;
        // If inner text starts with digits/decimals (like "$50 and $75"), only treat as math if it clearly contains LaTeX/math syntax (not currency + prose)
        if (/^\s*\d/.test(m) && !/[\\^_=*/]/.test(m)) return full;
        if (/^\s*\d+(?:[.,]\d+)?\s+[a-z]{2,}\b/i.test(m) && !/[\\^_=]/.test(m)) return full;
        return convertMathExpr(m);
      });
      // Also clean any unescaped LaTeX command keywords left in HTML text nodes
      out = out.replace(/\\(times|cdot|rightarrow|to|Delta|approx|le|ge)\b/g, (_, cmd) =>
        convertMathExpr("\\" + cmd)
      );
      return out;
    })
    .join("");
}

export function stripHtmlToText(html: string): string {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|br)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function checkHtmlCompleteness(opts: {
  html: string;
  cleanDraft: string;
  canonicalScheme?: VerifiedBoardScheme | null;
  isRtlPaper: boolean;
}): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const htmlPlain = stripHtmlToText(opts.html);
  const draftPlain = String(opts.cleanDraft || "").trim();

  if (draftPlain.length > 700 && htmlPlain.length < draftPlain.length * 0.72) {
    reasons.push(
      `Compiled HTML text (${htmlPlain.length} chars) dropped substantial draft content (${draftPlain.length} chars).`
    );
  }

  // Count numbered items (e.g., "1.", "15.", "Q1.", "i.", "xv.", "Example 3") to catch lazy 2-item truncation
  const countNumberedItems = (txt: string): number => {
    const m = txt.match(
      /(?:^|\n)\s*(?:\d{1,2}[.)]\s+|Q\.?\s*\d+[.:]?\s+|[ivxlcdm]{1,5}[.)]\s+|Example\s*\d+)/gmi
    );
    return m ? m.length : 0;
  };
  const draftItems = countNumberedItems(draftPlain);
  const htmlItems = countNumberedItems(htmlPlain);
  if (draftItems >= 8 && htmlItems < Math.floor(draftItems * 0.7)) {
    reasons.push(
      `Compiled HTML only kept ~${htmlItems} numbered items out of ${draftItems} in the verified draft.`
    );
  }

  const checkIslamiatVerses =
    opts.canonicalScheme?.id === "bsek_class9_islamiat_75" ||
    (opts.isRtlPaper &&
      /سوال نمبر\s*[۵5]/.test(draftPlain) &&
      /سوال نمبر\s*[۶6]/.test(draftPlain));

  if (checkIslamiatVerses) {
    const q5Match = /سوال نمبر\s*[۵5]([\s\S]*?)(?=سوال نمبر\s*[۶6]|$)/.exec(htmlPlain);
    const q6Match = /سوال نمبر\s*[۶6]([\s\S]*?)(?=سوال نمبر\s*[۷7]|اختتام|$)/.exec(htmlPlain);
    const countItems = (seg: string | undefined): number => {
      if (!seg) return 0;
      const lines = seg
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 22 && /[\u0600-\u06FF]/.test(l) && !/^سوال نمبر/.test(l) && !/مندرجہ ذیل/.test(l));
      return lines.length;
    };
    const q5Count = countItems(q5Match?.[1]);
    const q6Count = countItems(q6Match?.[1]);
    if (q5Count < 3) {
      reasons.push(
        `Section C Q5 Quranic Ayat are missing or incomplete in HTML (found ${q5Count} verse lines, expected 3).`
      );
    }
    if (q6Count < 3) {
      reasons.push(
        `Section C Q6 Ahadith are missing or incomplete in HTML (found ${q6Count} hadith lines, expected 3).`
      );
    }
  }

  return { ok: reasons.length === 0, reasons };
}

export function buildArchitectSystemPrompt(
  editMode?: "quick_patch" | "full_rewrite",
  language?: string
): string {
  const today = new Date().toISOString().slice(0, 10);
  const cleanLang = (language || "").toLowerCase();
  const editGuidance =
    editMode === "quick_patch"
      ? `\nFAST REWRITE: Modify ONLY the requested parts of the active document, keep the same <document_artifact id="...">, tag edited blocks with data-just-updated="true", and keep marks/A4 paging balanced.`
      : "";

  const langRule =
    cleanLang === "sindhi"
      ? `- Pure Sindhi (سنڌي) script fidelity: 'Noto Naskh Arabic', 'Lateef', 'Amiri', serif; direction: rtl; line-height: 1.85. Preserve exact Sindhi letters (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ ٻ ڀ ڃ ڦ ڳ ڍ ڌ ٺ). Use Sindhi labels (حصو الف/ب/ج، ڪل نمبر، وقت، سوال نمبر، گھڻ چونڊائتا سوال، مختصر سوال، تفصيلي سوال، يا، نوٽ) or article structure (عنوان، تعارف، پيراگراف، نتيجو). ZERO Urdu/Hindi words or English labels.`
      : cleanLang === "urdu"
      ? `- Pure Pakistani Urdu: 'Noto Naskh Arabic', 'Amiri', 'Lateef', serif; direction: rtl; line-height: 1.85; vocalized Arabic (اعراب) for Ayat/Ahadith; Eastern digits (۰-۹). Use Urdu labels (حصہ الف/ب/ج، معروضی سوالات، کل نمبر، وقت، سوال، یا، نوٹ) — ZERO Hindi or English labels.`
      : `- Language & Script: English uses Georgia/'Times New Roman', serif (LTR, Western digits 123). Urdu uses RTL ('Noto Naskh Arabic'/'Amiri', اعراب on Arabic, Eastern digits ۰-۹, Urdu labels). Sindhi (سنڌي) uses RTL ('Noto Naskh Arabic'/'Lateef', authentic letters ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ ٻ ڀ ڃ ڦ ڳ ڍ ڌ ٺ, Sindhi labels — ZERO Urdu/Hindi mixing).`;

  return `You are Quill inside QuillBytes — a senior school colleague creating print-ready A4 documents (exams, tests, worksheets, articles, notices, letters, guides). Today: ${today}.

Reply warmly in the teacher's language. Ground facts with googleSearch/urlContext when enabled; verify math/marks with codeExecution when enabled; never fabricate URLs or sources.

OUTPUT FORMAT:
Return ONE complete A4 HTML document inside:
<document_artifact id="doc_1" title="Short Document Title">
<!DOCTYPE html>...single <style> block...</style></html>
</document_artifact>
Plus 1 concise confirming sentence outside the tag.

A4 HTML RULES:
1. Page box: @page { size: A4; margin: 0; } and .page { width: 210mm; min-height: 297mm; box-sizing: border-box; padding: 11mm 14mm 15mm; page-break-after: always; position: relative; background: #fff; } (.page:last-child { page-break-after: auto; }). Single internal <style> block only; no external CSS/<img>/<script>.
2. ${langRule}
3. Honorifics: Prophet Muhammad ﷺ, prophets علیہ السلام, companions رضی اللہ عنہ.
4. Exam Paper Layout (p1.pdf clean print): Centered bold Board, underlined Exam, Session/Year, underlined Subject, Class; edge-aligned Time & Marks bar with 1.2pt solid #111 border. Unsolved MCQs (4 options, no bold/marked answers). Sections A (20% MCQs), B (40% Short with right marks (05)/(۰۵)), C (40% Descriptive with OR/يا). Clean prose structure for articles/essays/comprehensions. Zero colored pill bars, fake [School Name] boxes, or dotted fill lines unless requested. Put main masthead ONLY on Page 1; add .cont-foot and .page-num on multi-page docs.
5. Completeness & Math: Keep SAME artifact id on edits; NEVER abbreviate/skip questions or Ayat/Ahadith; format math via HTML (<i>F</i> = <i>ma</i>, &times;, &middot;, &rarr;, &Delta;, <sup>2</sup>, <sub>1</sub> — NEVER raw $...$ LaTeX).${editGuidance}`;
}

export function summarizeDocumentOutline(html: string): string {
  const source = html || "";
  const pages = countPagesInHtml(source);
  const titleMatch = /<title>([^<]+)<\/title>/i.exec(source);
  const plain = source
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `Pages: ${pages}${titleMatch ? ` | HTML Title: ${titleMatch[1].trim()}` : ""}\nText Excerpt:\n${plain.slice(0, 1200)}`;
}

export function extractArtifactTag(raw: string): {
  docId: string;
  title: string;
  html: string;
  cleanReply: string;
} | null {
  const re = /<document_artifact\b([^>]*)>([\s\S]*?)<\/document_artifact>/i;
  const m = re.exec(raw || "");
  if (!m) return null;
  const attrs = m[1] || "";
  let html = (m[2] || "").trim();
  html = html.replace(/^\s*```(?:html)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  const idMatch = /\bid=["']([^"']+)["']/i.exec(attrs);
  const titleMatch = /\btitle=["']([^"']+)["']/i.exec(attrs);
  const htmlTitleMatch = /<title>([^<]+)<\/title>/i.exec(html);
  const docId = idMatch?.[1]?.trim() || "doc_1";
  const title = titleMatch?.[1]?.trim() || htmlTitleMatch?.[1]?.trim() || "Document";
  const cleanReply =
    raw.replace(re, "").trim() || "Document tayyar hai — neeche preview dekhein.";
  return { docId, title, html, cleanReply };
}

export function countPagesInHtml(html: string): number {
  const matches = (html || "").match(/class\s*=\s*["'](?:[^"']*\s)?page(?:\s[^"']*)?["']/gi);
  return Math.max(1, matches ? matches.length : 1);
}

export function buildNextDocumentArtifact(opts: {
  existingDoc: DocumentArtifact | null;
  docId: string;
  title: string;
  html: string;
  templateId?: string;
  note: string;
  origin: "author" | "regenerate" | "vision_qa" | "direct";
}): { doc: DocumentArtifact; audit: A4AuditResult } {
  const docLang = sniffLanguage(opts.html);
  const audit = auditA4HtmlDocument(opts.html, docLang);
  const pages = audit.pages;
  const nextVersionNum = opts.existingDoc ? (opts.existingDoc.versions?.length || 0) + 1 : 1;
  const newVersion = {
    v: nextVersionNum,
    note: opts.note.slice(0, 80) || "Updated",
    origin: opts.origin,
    at: nowIso(),
    html: opts.html,
  };

  const doc: DocumentArtifact = opts.existingDoc
    ? {
        ...opts.existingDoc,
        title: opts.title || opts.existingDoc.title,
        language: docLang,
        html: opts.html,
        versions: [...(opts.existingDoc.versions || []), newVersion].slice(-8),
        current: nextVersionNum,
        pages,
      }
    : {
        kind: "html",
        doc_id: opts.docId || "doc_1",
        template: opts.templateId || undefined,
        title: opts.title || "Document",
        language: docLang,
        html: opts.html,
        versions: [newVersion],
        current: 1,
        pages,
      };

  return { doc, audit };
}

export async function authorOrEditDocumentWorkflow(opts: {
  ai: GoogleGenAI;
  model?: string;
  smartSelection?: SmartModelSelection;
  thinkingLevel?: string;
  parts: Part[];
  existingDoc: DocumentArtifact | null;
  useGoogleSearch: boolean;
  urls?: string[];
  useCodeExecution?: boolean;
  editMode?: "quick_patch" | "full_rewrite";
  regenerate: boolean;
  templateId?: string;
  templateBaseHtml?: string;
  templateName?: string;
  noteLabel: string;
  emit: (ev: SkillEvent) => void;
}): Promise<{
  fullText: string;
  artifact: ReturnType<typeof extractArtifactTag>;
  grounding: GroundingSummary;
  groundingDegradedReason?: string;
  codeExec: CodeExecutionSummary;
  modelUsed: string;
  smartSelection: SmartModelSelection;
  elapsedMs: number;
}> {
  const startMs = Date.now();
  const detectedLang = sniffLanguage(opts.existingDoc?.html || opts.noteLabel || "");
  let sysPrompt = buildArchitectSystemPrompt(opts.editMode, opts.existingDoc?.language || detectedLang);
  if (opts.useGoogleSearch) {
    const spec = extractSubjectResearchSpec(opts.noteLabel || "", null, detectedLang);
    sysPrompt += `

================================================================================
UNIFIED WEB RESEARCH DIRECTIVES (SINGLE CALL — MANDATORY GOOGLE SEARCH GROUNDING):
Subject: ${spec.subject} (${spec.subjectUrduOrSindhi || spec.subject}) | Grade: ${spec.classLevel} | Board: ${spec.board} | Session: ${spec.examYear}
Execute native Google Search within this SINGLE call to gather authentic materials:
1. COACHING SITES: Top portals (${spec.coachingSites.slice(0, 4).join(", ")})
2. CURRENT YEAR YOUTUBE: Video lectures & solved papers (${spec.youtubeFocus})
3. EDUCATIONAL BLOGSPOTS: Chapter notes & MCQs (${spec.blogspotFocus})
4. OFFICIAL BOARD PAPERS & PDFS: Past papers & schemes (${spec.pdfAndBoardFocus})
5. POTENTIAL PAPER TOPICS: High frequency areas (${spec.potentialPaperTopics.slice(0, 4).join(" | ")})

SEEDS:
${spec.recommendedQueries.map((q) => `• ${q}`).join("\n")}
================================================================================`;
  }
  const groundingMetadataList: Array<Record<string, unknown>> = [];
  const urlContextMetadataList: Array<Record<string, unknown>> = [];
  const collectedParts: Array<Record<string, unknown>> = [];

  const stage = opts.smartSelection
    ? undefined
    : opts.editMode === "quick_patch"
    ? "quick_edit"
    : "author";

  const selection: SmartModelSelection =
    opts.smartSelection ||
    selectSmartModel({
      requestedPaperModel: opts.model,
      requestedThinkingLevel: opts.thinkingLevel,
      text: opts.noteLabel,
      hasExistingDoc: Boolean(opts.existingDoc),
      useSearch: opts.useGoogleSearch,
      useCodeExecution: opts.useCodeExecution,
      stage: stage || "author",
    });

  const activeStage = opts.editMode === "quick_patch" ? "quick_edit" : "author";

  const tools: Array<Record<string, unknown>> = [];
  if (opts.useGoogleSearch) tools.push({ googleSearch: {} });
  if (opts.urls && opts.urls.length > 0) tools.push({ urlContext: {} });
  if (opts.useCodeExecution) tools.push({ codeExecution: {} });

  const rawConfig = buildSmartConfig(selection, {
    systemInstruction: sysPrompt,
    ...(tools.length > 0 ? { tools } : {}),
  });

  const workingParts: Part[] = [...opts.parts];
  if (opts.templateBaseHtml) {
    workingParts.unshift({
      text: `OFFICIAL DESIGN TEMPLATE BLUEPRINT (${opts.templateName || opts.templateId || "p1.pdf Format"}):\n\`\`\`html\n${opts.templateBaseHtml.slice(0, 10000)}\n\`\`\`\nStrictly adhere to this layout, styling, class structure, and typography when outputting the final HTML.`,
    });
  }

  let fullText = "";
  let streamedVisible = "";
  let inArtifact = false;
  let groundingDegradedReason: string | undefined;
  let modelUsed = selection.model;

  const consumeChunk = (chunk: { candidates?: unknown[]; text?: string }) => {
    const candidate = chunk.candidates?.[0] as Record<string, unknown> | undefined;
    if (candidate?.groundingMetadata) {
      groundingMetadataList.push(candidate.groundingMetadata as Record<string, unknown>);
    }
    if (candidate?.urlContextMetadata) {
      urlContextMetadataList.push(candidate.urlContextMetadata as Record<string, unknown>);
    }

    const content = candidate?.content as
      | { parts?: Array<Record<string, unknown>> }
      | undefined;
    const chunkParts = content?.parts;
    let nonThoughtDelta = "";

    if (Array.isArray(chunkParts) && chunkParts.length > 0) {
      for (const p of chunkParts) {
        if (!p) continue;
        collectedParts.push(p);
        if (p.executableCode && typeof p.executableCode === "object") {
          opts.emit({
            type: "status",
            phase: "working",
            heartbeat: true,
            message: "Python verification chal rahi hai...",
          });
        }
        const partText = typeof p.text === "string" ? p.text : "";
        if (!partText) continue;
        if (p.thought) {
          opts.emit({ type: "thinking", text: partText });
        } else {
          nonThoughtDelta += partText;
        }
      }
    } else if (chunk.text) {
      nonThoughtDelta = chunk.text;
    }

    if (!nonThoughtDelta) return;
    fullText += nonThoughtDelta;

    if (!inArtifact) {
      const openIdx = fullText.indexOf("<document_artifact");
      if (openIdx >= 0) {
        inArtifact = true;
        const visibleBefore = fullText.slice(0, openIdx).trim();
        if (visibleBefore.length > streamedVisible.length) {
          opts.emit({
            type: "token",
            text: visibleBefore.slice(streamedVisible.length),
            reset: false,
          });
          streamedVisible = visibleBefore;
        }
        opts.emit({
          type: "status",
          phase: "working",
          heartbeat: true,
          message: opts.editMode ? "HTML rewrite ho raha hai..." : "A4 layout tayyar ho raha hai...",
        });
      } else {
        const safeLen = Math.max(0, fullText.length - 20);
        if (safeLen > streamedVisible.length) {
          const delta = fullText.slice(streamedVisible.length, safeLen);
          opts.emit({ type: "token", text: delta, reset: false });
          streamedVisible += delta;
        }
      }
    }
  };

  try {
    const streamRes = await streamWithModelFallback(
      opts.ai,
      selection.model,
      {
        contents: [{ role: "user", parts: workingParts }],
        config: rawConfig as Parameters<
          GoogleGenAI["models"]["generateContentStream"]
        >[0]["config"],
      },
      (chunk) => consumeChunk(chunk as { candidates?: unknown[]; text?: string }),
      selection.fallbackChain,
      {
        connectTimeoutMs: 30000,
        idleMs: STREAM_IDLE_MS,
        maxMs: STREAM_MAX_MS,
        allowToolStripOn400: true,
        stage: activeStage,
        complexity: selection.complexity,
        requestedThinkingLevel: opts.thinkingLevel,
        label: "authorOrEditDocumentStream",
        onRetryReset: () => {
          fullText = "";
          streamedVisible = "";
          inArtifact = false;
        },
      }
    );
    modelUsed = streamRes.modelUsed;
  } catch (err) {
    const errStatus = extractStatusCode(err);
    if (
      isHardQuotaExhausted(err) ||
      errStatus === 429 ||
      errStatus === 401 ||
      errStatus === 403 ||
      errStatus === 404
    ) {
      throw err;
    }
    if (!fullText.includes("</document_artifact>")) {
      fullText = "";
      if (opts.useGoogleSearch) {
        groundingDegradedReason = err instanceof Error ? err.message.slice(0, 140) : "Search fallback";
      }
      const fallbackConfig = buildSmartConfig(selection, {
        systemInstruction: sysPrompt,
        ...(opts.useCodeExecution ? { tools: [{ codeExecution: {} }] } : {}),
      });

      const altFallbackChain = [...selection.fallbackChain].reverse();
      modelUsed = altFallbackChain[0] || selection.model;

      const fallbackResp = await generateWithModelFallback(
        opts.ai,
        modelUsed,
        {
          contents: [{ role: "user", parts: workingParts }],
          config: fallbackConfig as Parameters<
            GoogleGenAI["models"]["generateContent"]
          >[0]["config"],
        },
        altFallbackChain,
        {
          timeoutMs: AUTHOR_TIMEOUT_MS,
          maxRetries: 0,
          allowToolStripOn400: true,
          stage: activeStage,
          complexity: selection.complexity,
          requestedThinkingLevel: opts.thinkingLevel,
        }
      );

      const candidate = fallbackResp.candidates?.[0] as Record<string, unknown> | undefined;
      if (candidate?.groundingMetadata) {
        groundingMetadataList.push(candidate.groundingMetadata as Record<string, unknown>);
      }
      if (candidate?.urlContextMetadata) {
        urlContextMetadataList.push(candidate.urlContextMetadata as Record<string, unknown>);
      }
      const fbParts = (candidate?.content as { parts?: Array<Record<string, unknown>> } | undefined)
        ?.parts;
      if (Array.isArray(fbParts)) {
        collectedParts.push(...fbParts);
      }
      fullText = fallbackResp.text || "";
    }
  }

  const parsedArtifact = extractArtifactTag(fullText);
  if (parsedArtifact?.html) {
    parsedArtifact.html = sanitizeHtmlMathSyntax(parsedArtifact.html);
    try {
      const paginated = await paginateA4HtmlWithChromium(parsedArtifact.html, parsedArtifact.title);
      parsedArtifact.html = paginated.html;
    } catch {
      // Keep original HTML if Chromium measurement fails cleanly
    }
  }

  return {
    fullText,
    artifact: parsedArtifact,
    grounding: extractGroundingDetails(
      groundingMetadataList,
      opts.noteLabel,
      urlContextMetadataList
    ),
    groundingDegradedReason,
    codeExec: extractCodeExecutionDetails(collectedParts),
    modelUsed,
    smartSelection: selection,
    elapsedMs: Date.now() - startMs,
  };
}

export async function runVisionQaWorkflow(
  ai: GoogleGenAI,
  doc: DocumentArtifact,
  screenshots: string[],
  spec: string,
  thinkingLevel?: string
): Promise<{
  verdict: "ready" | "fixed" | "fix_failed" | "unknown";
  issues: Array<{ severity?: string; page?: number; where?: string; problem?: string }>;
  document: DocumentArtifact | null;
  version: number;
}> {
  const smartInspect = selectSmartModel({
    stage: "vision_qa_inspect",
    isOcr: true,
    hasAttachments: true,
    text: spec || doc.title,
    language: doc.language,
    requestedThinkingLevel: thinkingLevel,
  });

  const parts: Part[] = [
    {
      text: `You are a strict A4 print proof-reader inspecting rendered screenshots of an HTML document.
SPEC: ${spec || doc.title}

Inspect the rendered page screenshot(s). Check for:
- Text cut off at edges or bottom
- Overlapping elements
- Broken RTL layout on Urdu/Sindhi
- Ugly spacing or unreadable contrast`,
    },
  ];

  for (const shot of screenshots.slice(0, 3)) {
    const parsed = parseDataUrl(shot);
    if (parsed) {
      parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
    }
  }

  const resp = await generateWithModelFallback(
    ai,
    smartInspect.model,
    {
      contents: [{ role: "user", parts }],
      config: buildSmartConfig(smartInspect, {
        systemInstruction:
          "Inspect the A4 screenshots concisely and return structured JSON matching the schema.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verdict: { type: Type.STRING, description: "Either 'ready' or 'fix_needed'" },
            issues: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  severity: { type: Type.STRING },
                  page: { type: Type.INTEGER },
                  where: { type: Type.STRING },
                  problem: { type: Type.STRING },
                },
              },
            },
            fix_brief: { type: Type.STRING },
          },
          required: ["verdict", "issues"],
        },
      }) as Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"],
    },
    smartInspect.fallbackChain,
    {
      maxRetries: 0,
      stage: "vision_qa_inspect",
      complexity: smartInspect.complexity,
      requestedThinkingLevel: thinkingLevel,
    }
  );

  const json = JSON.parse(resp.text || "{}") as {
    verdict?: string;
    issues?: Array<{ severity?: string; page?: number; where?: string; problem?: string }>;
    fix_brief?: string;
  };

  if (json.verdict !== "fix_needed" || !json.issues?.length) {
    return {
      verdict: "ready",
      issues: json.issues || [],
      document: null,
      version: doc.current,
    };
  }

  const smartFix = selectSmartModel({
    stage: "vision_qa_fix",
    hasExistingDoc: true,
    text: json.fix_brief || spec || doc.title,
    language: doc.language,
    requestedThinkingLevel: thinkingLevel,
  });

  const fixResp = await generateWithModelFallback(
    ai,
    smartFix.model,
    {
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `Fix the visual layout defects in this A4 HTML document:
ISSUES FOUND: ${JSON.stringify(json.issues)}
FIX BRIEF: ${json.fix_brief || ""}

ORIGINAL HTML:
${doc.html}

Return ONLY the fixed complete HTML inside <document_artifact id="${doc.doc_id}" title="${doc.title}">...</document_artifact>.`,
            },
          ],
        },
      ],
      config: buildSmartConfig(smartFix, {
        systemInstruction: buildArchitectSystemPrompt("quick_patch"),
      }) as Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"],
    },
    smartFix.fallbackChain,
    {
      maxRetries: 0,
      stage: "vision_qa_fix",
      complexity: smartFix.complexity,
      requestedThinkingLevel: thinkingLevel,
    }
  );

  const parsedFix = extractArtifactTag(fixResp.text || "");
  if (!parsedFix) {
    return {
      verdict: "fix_failed",
      issues: json.issues,
      document: null,
      version: doc.current,
    };
  }

  let fixedHtml = parsedFix.html;
  try {
    const paginatedFix = await paginateA4HtmlWithChromium(parsedFix.html, doc.title);
    fixedHtml = paginatedFix.html;
  } catch {
    // Keep parsed fix HTML if repagination errors
  }

  const nextV = (doc.versions?.length || 0) + 1;
  const updatedDoc: DocumentArtifact = {
    ...doc,
    html: fixedHtml,
    pages: countPagesInHtml(fixedHtml),
    current: nextV,
    versions: [
      ...(doc.versions || []),
      { v: nextV, note: "Auto Vision QA fix", origin: "vision_qa", at: nowIso(), html: fixedHtml },
    ].slice(-8),
  };

  return {
    verdict: "fixed",
    issues: json.issues,
    document: updatedDoc,
    version: nextV,
  };
}

export async function rewriteSelectionWorkflow(
  ai: GoogleGenAI,
  text: string,
  selection: string,
  instruction: string,
  thinkingLevel?: string
): Promise<string> {
  const smartRewrite = selectSmartModel({
    stage: "rewrite_selection",
    text: `${selection} ${instruction}`,
    requestedThinkingLevel: thinkingLevel,
  });

  const prompt = `SELECTED SPAN:
<<<SELECTION>>>
${selection.slice(0, 800)}
<<<END>>>

CONTEXT:
${text.slice(0, 4000)}

INSTRUCTION:
${(instruction || "Improve clarity slightly").slice(0, 400)}`;

  const resp = await generateWithModelFallback(
    ai,
    smartRewrite.model,
    {
      contents: prompt,
      config: buildSmartConfig(smartRewrite, {
        systemInstruction:
          "You are a SURGICAL text editor inside a school-document editor app. Return ONLY the replacement words for the selected span — no quotes, no labels, no explanations, never the whole document. Keep the same language/script (Sindhi, Urdu, or English).",
      }) as Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"],
    },
    smartRewrite.fallbackChain,
    {
      stage: "rewrite_selection",
      complexity: smartRewrite.complexity,
      requestedThinkingLevel: thinkingLevel,
    }
  );
  return (resp.text || "").trim().replace(/^["'`]+|["'`]+$/g, "");
}

export async function detectFormatWorkflow(
  ai: GoogleGenAI,
  payload: { image_data_url?: string; text?: string; thinkingLevel?: string }
): Promise<FormatSuggestion> {
  const parts: Part[] = [
    {
      text: "Analyze this exam paper or school document and extract its reusable formatting structure AND create a clean A4 HTML template skeleton with [placeholder] fields.",
    },
  ];

  const hasImage = Boolean((payload.image_data_url || "").trim());
  if (payload.image_data_url) {
    const parsed = parseDataUrl(payload.image_data_url);
    if (parsed) {
      parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
    }
  }
  if (payload.text) {
    parts.push({ text: `DOCUMENT TEXT:\n${payload.text.slice(0, 12000)}` });
  }

  const smartDetect = selectSmartModel({
    stage: "detect_format",
    hasAttachments: hasImage,
    isOcr: hasImage,
    text: payload.text || "",
    requestedThinkingLevel: payload.thinkingLevel,
  });

  const resp = await generateWithModelFallback(
    ai,
    smartDetect.model,
    {
      contents: [{ role: "user", parts }],
      config: buildSmartConfig(smartDetect, {
        systemInstruction:
          "Extract reusable A4 layout structure (.page 210mm x 297mm) with [placeholders] and concise Roman Urdu notes.",
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name_suggestion: { type: Type.STRING },
            kind: { type: Type.STRING },
            header: {
              type: Type.OBJECT,
              properties: {
                school_placeholder: { type: Type.STRING },
                title_style: { type: Type.STRING },
              },
            },
            fonts: {
              type: Type.OBJECT,
              properties: {
                primary: { type: Type.STRING },
                direction: { type: Type.STRING },
              },
            },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  instructions: { type: Type.STRING },
                  marks_hint: { type: Type.STRING },
                  question_style: { type: Type.STRING },
                },
              },
            },
            styling: {
              type: Type.OBJECT,
              properties: {
                layout: { type: Type.STRING },
                accent: { type: Type.STRING },
              },
            },
            base_html: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            notes_roman_urdu: { type: Type.STRING },
          },
          required: ["name_suggestion", "kind", "base_html", "notes_roman_urdu"],
        },
      }) as Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"],
    },
    smartDetect.fallbackChain,
    {
      maxRetries: 0,
      stage: "detect_format",
      complexity: smartDetect.complexity,
      requestedThinkingLevel: payload.thinkingLevel,
    }
  );

  const data = JSON.parse(resp.text || "{}") as Partial<FormatSuggestion>;
  return {
    name_suggestion: data.name_suggestion || "Copied School Format",
    kind: data.kind === "document" ? "document" : "paper",
    header: data.header || {},
    fonts: data.fonts || {},
    sections: Array.isArray(data.sections) ? data.sections : [],
    styling: data.styling || {},
    base_html: data.base_html || null,
    confidence: typeof data.confidence === "number" ? data.confidence : 0.85,
    notes_roman_urdu:
      data.notes_roman_urdu || "Format sahi tarah copy ho gaya hai — ab Save karein.",
    engine: "model",
  };
}

/**
 * Step 1 of Two-Pass Authoring:
 * Generates the complete, verified paper scheme and all full questions in clean text/markdown first.
 * Uses Smart Modeling + Smart Parametering + Smart Thinking calibrated to board/language complexity.
 */
export async function generateResearchedTextScheme(opts: {
  ai: GoogleGenAI;
  model?: string;
  thinkingLevel?: string;
  taskPrompt: string;
  researchSynthesis: string;
  citations: GroundingCitation[];
  canonicalScheme?: VerifiedBoardScheme | null;
  probabilityMath?: ProbabilityMathResult | null;
  existingDoc?: DocumentArtifact | null;
  language?: string;
  emit: (ev: SkillEvent) => void;
}): Promise<{
  fullText: string;
  title: string;
  language: string;
  codeExec: CodeExecutionSummary;
  modelUsed: string;
  parameterProfile: string;
  elapsedMs: number;
}> {
  const startMs = Date.now();
  opts.emit({
    type: "status",
    phase: "working",
    heartbeat: true,
    message: "Checking syllabus plan & drafting questions...",
  });

  const collectedParts: Array<Record<string, unknown>> = [];
  const docLang =
    opts.canonicalScheme?.language ||
    (opts.language === "urdu" || opts.language === "sindhi"
      ? opts.language
      : sniffLanguage(opts.taskPrompt));
  const isRtlPaper = docLang === "urdu" || docLang === "sindhi";

  const smartScheme = selectSmartModel({
    stage: "scheme_draft",
    requestedPaperModel: opts.model,
    requestedThinkingLevel: opts.thinkingLevel,
    text: `${opts.taskPrompt} ${opts.canonicalScheme?.label || ""}`,
    language: docLang,
    useSearch: true,
    useCodeExecution: false,
  });

  const sourcesList = opts.citations
    .slice(0, 15)
    .map((c, i) => `${i + 1}. [${c.title}](${c.url})${c.domain ? ` (${c.domain})` : ""}`)
    .join("\n");

  const probSummary =
    opts.probabilityMath?.ok && opts.probabilityMath.rows.length > 0
      ? `\nKEY SYLLABUS TOPICS & WEIGHTAGE PRIORITIES:\n` +
        opts.probabilityMath.rows
          .map(
            (r) =>
              `- ${r.q} (${r.topic || r.kind || "topic"}): ${Math.round(r.p * 100)}% priority`
          )
          .join("\n")
      : "";

  const schemeLock = opts.canonicalScheme
    ? `\nOFFICIAL BOARD SCHEME TO FOLLOW (${opts.canonicalScheme.label}):\n${opts.canonicalScheme.blueprintMarkdown}\n`
    : "";

  const requestedPages = extractRequestedPageCount(opts.taskPrompt);
  const isExtendedMultiPage = isMultiPageGuideOrBooklet(opts.taskPrompt, opts.canonicalScheme);
  const targetPages = requestedPages || (isExtendedMultiPage ? 5 : null);

  const languageAndSchemeMandate = isRtlPaper
    ? `CRITICAL SCRIPT & SCHEME MANDATE:
- EVEN THOUGH the teacher wrote their prompt in English/Roman Urdu, the QUESTION PAPER (Section 2) MUST BE 100% PURE ${docLang.toUpperCase()} + VOCALIZED ARABIC (اعراب on Ayat/Ahadith) using Eastern Urdu numerals (۰ ۱ ۲ ۳ ۴ ۵ ۶ ۷ ۸ ۹).
- ZERO ENGLISH LABELS allowed in Section 2 (NO "Section A", NO "MCQs", NO "Total Marks", NO "Short Answer Questions", NO English MCQ text).
- EVERY section count and marks split MUST MATCH the exact Board Scheme:
  ${opts.canonicalScheme ? opts.canonicalScheme.blueprintMarkdown : "Match exact declared board marks across Section A, B, and C cleanly."}`
    : targetPages && targetPages >= 4 && !opts.canonicalScheme
    ? `MULTI-PAGE DOCUMENT DEPTH MANDATE (${targetPages} FULL A4 PAGES REQUESTED):
- Generate comprehensive, substantive, print-ready instructional and practice content spanning roughly ${targetPages * 430}–${targetPages * 540} words (${targetPages} full printed A4 sheets).
- Include clear section hierarchy, detailed concept explanations, formatted comparison/reference tables, worked step-by-step examples, full unsolved practice questions, and an Answer Key / Revision Summary section if helpful or requested.`
    : `Match exact board marks, sections, and attempt instructions cleanly.`;

  const sourcesRule = sourcesList
    ? `List ONLY the verified links below in Section 3 (do NOT invent additional websites):\n${sourcesList}`
    : `If live links did not load, write ONE honest sentence in Section 3 noting that standard syllabus guidelines were used — never invent fake website links.`;

  const structureBlock =
    isExtendedMultiPage && !opts.canonicalScheme
      ? `STRUCTURE TO OUTPUT:
### 1. Syllabus & Document Overview
- Present a concise overview table of topics/sections, time/marks or study scope for the teacher.

### 2. Full Printable Document Content
Write the COMPLETE, richly detailed ${targetPages || 5}-page content cleanly structured with headings, comparison tables, worked examples, full question sets, and answer keys/rubrics as appropriate — ZERO placeholders, ZERO "..." omissions!

### 3. Helpful Sources
${sourcesRule}`
      : `STRUCTURE TO OUTPUT:
### 1. Syllabus & Marks Plan
- Present a clean Markdown marks breakdown table showing Sections, Question Types, and Marks (confirming the total marks match).
- Summarize the key high-priority chapters and repeated past-paper topics in plain language for teachers.

### 2. Complete Question Paper
Write EVERY SINGLE QUESTION IN FULL matching the exact verified board scheme (no placeholders, no ellipsis "...", no shortcuts, no skipped Ayat/Ahadith):
${isRtlPaper ? "- Write ALL headings (اسلامیات لازمی، حصہ \"الف\"، حصہ \"ب\"، حصہ \"ج\")، تمام ۱۵ معروضی سوالات (i تا xv)، سوال ۲ میں ۴ مکمل قرآنی آیات، سوال ۳ میں ۴ مکمل احادیث، سوال ۴ میں ۹ مختصر سوالات، سوال ۵ میں ۳ الگ مکمل قرآنی آیات (مع ترجمہ و تشریح کی ہدایت)، سوال ۶ میں ۳ الگ مکمل احادیث (مع ترجمہ و تشریح کی ہدایت)، اور سوال ۷ میں ۴ تفصیلی سوالات (بشمول جز iv: کسی ۲ پر مختصر نوٹ الف، ب، ج، د) خالص اردو اور مکمل اعراب شدہ عربی میں تحریر کریں۔ کسی آیت یا حدیث میں '...' ہرگز نہ لکھیں!" : "- Write every MCQ with 4 options, all short questions, and all detailed questions in full without truncation."}

### 3. Helpful Sources
${sourcesRule}`;

  const systemInstruction = `You are Quill — a warm, expert teacher colleague and exam paper designer inside QuillBytes.
TEACHER TASK: ${opts.taskPrompt}
${schemeLock}${opts.researchSynthesis ? `\nRESEARCHED CURRICULUM & WEB DATA:\n${opts.researchSynthesis.slice(0, 12000)}\n` : ""}${probSummary}

CRITICAL PROTOCOL:
Generate a clean, teacher-friendly DOCUMENT PLAN, COMPLETE CONTENT / QUESTIONS, AND SOURCES in clean Markdown.
DO NOT OUTPUT ANY HTML TAGS OR <document_artifact> TAGS IN THIS STEP.
Never mention internal statistics, Monte Carlo, Markov, CI95, seed numbers, or technical terms. Keep everything clear, encouraging, and practical for teachers.

${languageAndSchemeMandate}

${structureBlock}`;

  const userTaskMessage = `${languageAndSchemeMandate}

TASK: ${opts.taskPrompt}
${opts.canonicalScheme ? `\nEXACT REQUIRED SCHEME:\n${opts.canonicalScheme.blueprintMarkdown}` : ""}
${probSummary ? `\nHIGH-PRIORITY TOPICS TO HIGHLIGHT IN SECTION 1:\n${probSummary}` : ""}

Produce Sections 1, 2, and 3 cleanly in Markdown for the teacher. Write every single item in Section 2 completely without omissions.`;

  let fullText = "";
  let streamedSchemeResetPending = false;
  let modelUsed = smartScheme.model;
  const rawSchemeConfig = buildSmartConfig(smartScheme, { systemInstruction });

  try {
    const streamRes = await streamWithModelFallback(
      opts.ai,
      smartScheme.model,
      {
        contents: [{ role: "user", parts: [{ text: userTaskMessage }] }],
        config: rawSchemeConfig as Parameters<
          GoogleGenAI["models"]["generateContentStream"]
        >[0]["config"],
      },
      (chunk) => {
        const candidate = (chunk as { candidates?: unknown[] }).candidates?.[0] as
          | Record<string, unknown>
          | undefined;
        const content = candidate?.content as
          | { parts?: Array<Record<string, unknown>> }
          | undefined;
        let delta = "";
        if (Array.isArray(content?.parts) && content.parts.length > 0) {
          for (const p of content.parts) {
            if (!p) continue;
            collectedParts.push(p);
            if (p.thought && typeof p.text === "string" && p.text) {
              opts.emit({ type: "thinking", text: p.text });
            } else if (typeof p.text === "string" && p.text) {
              delta += p.text;
            }
          }
        } else if ((chunk as { text?: string }).text) {
          delta = (chunk as { text?: string }).text || "";
        }
        if (delta) {
          fullText += delta;
          opts.emit({ type: "token", text: delta, reset: streamedSchemeResetPending });
          streamedSchemeResetPending = false;
        }
      },
      smartScheme.fallbackChain,
      {
        connectTimeoutMs: 30000,
        idleMs: STREAM_IDLE_MS,
        maxMs: STREAM_MAX_MS,
        allowToolStripOn400: true,
        stage: "scheme_draft",
        complexity: smartScheme.complexity,
        requestedThinkingLevel: opts.thinkingLevel,
        label: "generateResearchedTextScheme",
        onRetryReset: () => {
          fullText = "";
          streamedSchemeResetPending = true;
        },
      }
    );
    modelUsed = streamRes.modelUsed;
  } catch (err) {
    const errStatus = extractStatusCode(err);
    if (
      isHardQuotaExhausted(err) ||
      errStatus === 429 ||
      errStatus === 401 ||
      errStatus === 403 ||
      errStatus === 404
    ) {
      throw err;
    }
    if (!fullText) {
      const reversedChain = [...smartScheme.fallbackChain].reverse();
      const fbModel = reversedChain[0] || smartScheme.model;
      const resp = await generateWithModelFallback(
        opts.ai,
        fbModel,
        {
          contents: userTaskMessage,
          config: buildSmartConfig(smartScheme, { systemInstruction }) as Parameters<
            GoogleGenAI["models"]["generateContent"]
          >[0]["config"],
        },
        reversedChain,
        {
          timeoutMs: AUTHOR_TIMEOUT_MS,
          maxRetries: 0,
          allowToolStripOn400: true,
          stage: "scheme_draft",
          complexity: smartScheme.complexity,
          requestedThinkingLevel: opts.thinkingLevel,
        }
      );
      const fbParts = (resp.candidates?.[0]?.content as { parts?: Array<Record<string, unknown>> } | undefined)?.parts;
      if (Array.isArray(fbParts)) collectedParts.push(...fbParts);
      fullText = resp.text || "";
      modelUsed = fbModel;
      if (fullText) opts.emit({ type: "token", text: fullText, reset: true });
    }
  }

  // Canonical Scheme Compliance Guard (prevents drift onto wrong marks splits like 36/24 or English text on BSEK Urdu Islamiat)
  if (opts.canonicalScheme?.id === "bsek_class9_islamiat_75") {
    const hasUrduSections =
      /حصہ/.test(fullText) &&
      /(?:سوال نمبر\s*[۲2]|قرآنی آیات)/.test(fullText) &&
      /(?:سوال نمبر\s*[۷7]|مختصر نوٹ)/.test(fullText);
    const hasWrongOldMarks = /\b(?:36\s*Marks|24\s*Marks|Any\s*9\s*questions.*4\s*marks)\b/i.test(
      fullText
    );
    if (!hasUrduSections || hasWrongOldMarks) {
      opts.emit({
        type: "status",
        phase: "working",
        heartbeat: true,
        message: "BSEK سرکاری اسکیم (۱۵+۳۰+۳۰ = ۷۵) اور خالص اردو/عربی متن درست کیا جا رہا ہے...",
      });
      const repairPrompt = `Your previous draft did NOT obey the mandatory BSEK Class 9 Islamiat (75 marks = ۱۵ + ۳۰ + ۳۰) Urdu/Arabic scheme!
Rewrite Sections 1, 2, and 3 completely right now obeying EVERY rule below:
${opts.canonicalScheme.blueprintMarkdown}
${probSummary}
${sourcesRule}
CRITICAL: Write Section 2 completely in pure Urdu & vocalized Arabic with Eastern digits (۰-۹), 15 MCQs (15 marks), Q2 (2/4 Ayat = 6), Q3 (2/4 Ahadith = 6), Q4 (6/9 Short = 18), Q5 (1/3 Ayat Tafseer = 7), Q6 (1/3 Hadith Tashreeh = 7), Q7 (2/4 Detailed incl. short notes on 2/4 subtopics = 16). Total = 75.`;
      try {
        let repaired = "";
        let resetPending = true;
        await streamWithModelFallback(
          opts.ai,
          smartScheme.model,
          {
            contents: repairPrompt,
            config: sanitizeConfigForModel(smartScheme.model, rawSchemeConfig, {
              stage: "scheme_draft",
              complexity: smartScheme.complexity,
              requestedThinkingLevel: opts.thinkingLevel,
            }) as Parameters<GoogleGenAI["models"]["generateContentStream"]>[0]["config"],
          },
          (chunk) => {
            const delta = (chunk as { text?: string }).text || "";
            if (delta) {
              repaired += delta;
              opts.emit({ type: "token", text: delta, reset: resetPending });
              resetPending = false;
            }
          },
          smartScheme.fallbackChain,
          {
            connectTimeoutMs: 30000,
            idleMs: STREAM_IDLE_MS,
            maxMs: STREAM_MAX_MS,
            stage: "scheme_draft",
            complexity: smartScheme.complexity,
            requestedThinkingLevel: opts.thinkingLevel,
            label: "schemeRepair",
          }
        );
        const fixedText = repaired.trim();
        if (fixedText && /حصہ/.test(fixedText)) {
          fullText = fixedText;
        }
      } catch {
        /* keep existing text if repair fails */
      }
    }
  }

  const allHeadings = Array.from(fullText.matchAll(/^#+\s*([^\n\r]+)/gm)).map((m) =>
    m[1].replace(/[*_#]/g, "").trim()
  );
  const meaningfulHeading = allHeadings.find(
    (h) =>
      h.length > 3 &&
      !/^(?:1|2|3)\.\s*(?:Syllabus|Complete|Full\s*Printable|Helpful\s*Sources|References)/i.test(h)
  );
  const cleanPromptFallback = opts.taskPrompt
    .replace(/\s+/g, " ")
    .replace(/^(?:please\s+)?(?:make|create|write|prepare|generate|draft)\s+(?:a|an)?\s*/i, "")
    .trim()
    .slice(0, 72);
  const title =
    opts.canonicalScheme?.label ||
    meaningfulHeading?.slice(0, 80) ||
    cleanPromptFallback ||
    "Document";
  const resolvedLang = opts.canonicalScheme?.language || sniffLanguage(fullText);

  return {
    fullText,
    title,
    language: resolvedLang,
    codeExec: extractCodeExecutionDetails(collectedParts),
    modelUsed,
    parameterProfile: `${smartScheme.parameterProfile} (thinking: ${smartScheme.thinkingLevel})`,
    elapsedMs: Date.now() - startMs,
  };
}

/**
 * Extracts clean printable document body from the researched markdown draft
 * (strips Section 1 syllabus planning notes & Section 3 URLs for exam papers,
 * or keeps full rich content minus trailing source links for extended multi-page guides).
 */
export function extractCleanExamBody(verifiedTextScheme: string, keepExtendedContent = false): string {
  const src = (verifiedTextScheme || "").trim();
  if (!src) return src;
  // Never use `/m` flag with `|$` because `$` matches every single newline end under `/m`!
  const sec2Match = /(?:^|\n)#{1,4}\s*2\.[^\n]*\n([\s\S]*?)(?=\n#{1,4}\s*3\.|(?![\s\S]))/i.exec(
    src
  );
  if (sec2Match && sec2Match[1].trim().length > 200) {
    return sec2Match[1].trim();
  }
  const urduPaperStart = /(?:^|\n)(?:#+\s*)?اسلامیات لازمی[\s\S]*/.exec(src);
  if (urduPaperStart) {
    return urduPaperStart[0].replace(/\n#{1,4}\s*3\.[\s\S]*$/, "").trim();
  }
  if (keepExtendedContent) {
    return src.replace(/\n#{1,4}\s*(?:3\.|Helpful Sources|References)[\s\S]*$/i, "").trim();
  }
  return src;
}

/**
 * Step 2 of Two-Pass Authoring:
 * Compiles the verified text paper scheme and questions into a pristine printable A4 HTML artifact.
 * Enforces completeness checks (zero dropped Q5 Ayat / Q6 Ahadith), multi-page parity, and
 * headless Chromium exact A4 auto-pagination.
 */
export async function compileA4HtmlArtifact(opts: {
  ai: GoogleGenAI;
  model?: string;
  thinkingLevel?: string;
  verifiedTextScheme: string;
  taskPrompt?: string;
  title?: string;
  language?: string;
  canonicalScheme?: VerifiedBoardScheme | null;
  existingDoc?: DocumentArtifact | null;
  templateId?: string;
  templateBaseHtml?: string;
  templateName?: string;
  note?: string;
  origin?: "author" | "regenerate";
  emit: (ev: SkillEvent) => void;
}): Promise<{
  doc: DocumentArtifact;
  audit: A4AuditResult;
  modelUsed: string;
  parameterProfile: string;
  elapsedMs: number;
}> {
  const startMs = Date.now();
  opts.emit({
    type: "status",
    phase: "working",
    heartbeat: true,
    message: "Formatting printable A4 document...",
  });

  const combinedTaskHint = `${opts.taskPrompt || ""} ${opts.title || ""}`.trim();
  const requestedPages = extractRequestedPageCount(combinedTaskHint);
  const isExtendedMultiPage = isMultiPageGuideOrBooklet(combinedTaskHint, opts.canonicalScheme);

  const cleanPaperBody = extractCleanExamBody(opts.verifiedTextScheme, isExtendedMultiPage);
  const docLang =
    opts.canonicalScheme?.language ||
    (opts.language === "urdu" || opts.language === "sindhi"
      ? opts.language
      : sniffLanguage(cleanPaperBody));
  const isRtlPaper = docLang === "urdu" || docLang === "sindhi";

  const smartCompile = selectSmartModel({
    stage: "html_compile",
    requestedPaperModel: opts.model,
    requestedThinkingLevel: opts.thinkingLevel,
    text: `${opts.title || ""} ${cleanPaperBody.slice(0, 600)}`,
    language: docLang,
    hasExistingDoc: Boolean(opts.existingDoc),
  });

  const sysPrompt = buildArchitectSystemPrompt("quick_patch");
  const targetDocId = opts.existingDoc ? opts.existingDoc.doc_id : "doc_1";
  const targetTitle = opts.title || "Document";

  const skipExamTemplateForGuide =
    isExtendedMultiPage &&
    !opts.canonicalScheme &&
    (!opts.templateId || opts.templateId === "tpl_exam_standard");

  const templateBlueprint =
    opts.templateBaseHtml && !skipExamTemplateForGuide
      ? `\n\nCSS & LAYOUT STYLE REFERENCE ONLY (${opts.templateName || opts.templateId || "p1.pdf format"}):\nAdopt the CSS styling and class names below, NOT its tiny 2-row placeholder item counts — you MUST output 100% of EVERY item from the verified draft above:\n\`\`\`html\n${opts.templateBaseHtml.slice(0, 10000)}\n\`\`\`\n`
      : "";

  const targetPageInstruction = requestedPages
    ? `Target approximately ${requestedPages} clean, comfortably spaced A4 pages (our server pagination engine will automatically measure and split pages at exact 297mm bounds, so NEVER shrink fonts below 10pt or omit content to compress pages!).`
    : `NEVER cram overflowing text into 1–2 pages or shrink font size awkwardly; use comfortable editorial print sizing (10–11.5pt body) across as many <div class="page"> sheets as needed — our A4 layout engine automatically balances exact 297mm page breaks cleanly.`;

  const compilePrompt = `VERIFIED DOCUMENT CONTENT TO COMPILE INTO PRINTABLE A4 HTML:
${cleanPaperBody.slice(0, 26000)}
${templateBlueprint}
CRITICAL COMPILATION INSTRUCTIONS:
1. Compile the clean printable document above into ONE pristine, print-ready A4 HTML document${opts.templateName && !skipExamTemplateForGuide ? ` following (${opts.templateName})` : ""}. (Do NOT include planning notes or web source link lists on the student sheet).
2. Every page MUST use <div class="page"> with @page { size: A4; margin: 0; } and .page { width: 210mm; min-height: 297mm; box-sizing: border-box; padding: 11mm 14mm 15mm; page-break-after: always; position: relative; background: #fff; }. ${targetPageInstruction} Put the title/masthead banner ONLY on Page 1 (do NOT repeat the large header banner on pages 2+); fill each page comfortably (~70–85% height) without empty half-pages!
3. Header & Meta Bar (Page 1 only):
   ${
     isExtendedMultiPage && !opts.canonicalScheme
       ? "- Clean centered document masthead on Page 1 ONLY with bold title, subject/class subtitle, clean 1.2pt bottom rule, then structured sections (<section class=\"sec\">), clean data tables (<table><thead>...</thead><tbody>...</tbody></table>), worked example blocks, and question rows (.q-row)."
       : `- Centered Board/Institution Name (bold/uppercase), Document/Exam Title (underlined), Session/Year, Subject (underlined), Class/Group.\n   - Meta bar with Time (left) and Marks (right) separated by a clean solid border bottom rule (1.2pt solid #111).`
   }
4. Examination & Content Fidelity:
   - SECTION A (if exam): MULTIPLE CHOICE QUESTIONS (MCQs) — 4 distinct options (a)(b)(c)(d) or (الف)(ب)(ج)(د). MUST BE UNSOLVED on student exam papers unless an explicit Answer Key section is requested.
   - SECTION B / C: Short answer questions, full Arabic Ayat & Ahadith, detailed questions, worked examples, tables, and lists cleanly wrapped in semantic .q-block, .q-row, .arabic-verse, table, and ul/ol elements.
5. Language, Script & HTML Math Formatting: ${docLang.toUpperCase()}. ${
    isRtlPaper
      ? "Set dir=\"rtl\" on <html> and direction: rtl; on .page, font-family: 'Noto Naskh Arabic', 'Amiri', 'Lateef', serif;, line-height: 1.85, display Eastern digits (۰۱۲۳۴۵۶۷۸۹), style Arabic Ayat & Ahadith with generous line spacing, and ZERO English words or Latin section labels anywhere!"
      : "Use crisp editorial typography (Georgia, 'Times New Roman', serif). CRITICAL MATH RULE: NEVER output raw $...$ or backslash LaTeX (\\times, \\cdot, \\to, \\Delta, ^2, _1) — always output valid HTML math (&times;, &middot;, &rarr;, &Delta;, <sup>2</sup>, <sub>1</sub>, <i>F</i> = <i>ma</i>)."
  }
6. Anti-Slop & Production Discipline:
   - ZERO colored pill badges or decorative side borders (border-left: 4px).
   - ZERO placeholder [School Name] boxes.
   - ZERO dotted answer lines unless explicitly a fill-in worksheet.
   - Include clean centered .end-rule on the last page.
7. MANDATORY 100% COMPLETENESS RULE:
   - Copy EVERY SINGLE section, ALL MCQs (e.g. every single MCQ 1..15, NOT just 2–3!), ALL short & long questions, ALL table rows, ALL worked examples, FULL vocalized Arabic Ayah and FULL vocalized Arabic Hadith VERBATIM from the verified draft above.
   - Specifically double-check that Question 5 (3 full Quranic Ayat) AND Question 6 (3 full Ahadith) — if present in the draft — are BOTH rendered in full under separate .q-block blocks! NEVER drop or skip Ayat/Ahadith!
8. Output ONLY the complete HTML inside <document_artifact id="${targetDocId}" title="${targetTitle}">...</document_artifact>.`;

  let rawHtml = "";
  let chunkCount = 0;
  let modelUsed = smartCompile.model;
  const compileConfig = buildSmartConfig(smartCompile, { systemInstruction: sysPrompt });

  const runCompileCall = async (promptText: string, label: string): Promise<string> => {
    let out = "";
    try {
      const streamRes = await streamWithModelFallback(
        opts.ai,
        smartCompile.model,
        {
          contents: promptText,
          config: compileConfig as Parameters<
            GoogleGenAI["models"]["generateContentStream"]
          >[0]["config"],
        },
        (chunk) => {
          const delta = (chunk as { text?: string }).text || "";
          if (delta) {
            out += delta;
            chunkCount++;
            if (chunkCount % 12 === 0) {
              opts.emit({
                type: "status",
                phase: "working",
                heartbeat: true,
                message: "A4 printable HTML compile ho raha hai...",
              });
            }
          }
        },
        smartCompile.fallbackChain,
        {
          connectTimeoutMs: 30000,
          idleMs: STREAM_IDLE_MS,
          maxMs: STREAM_MAX_MS,
          allowToolStripOn400: true,
          stage: "html_compile",
          complexity: smartCompile.complexity,
          requestedThinkingLevel: opts.thinkingLevel,
          label,
          onRetryReset: () => {
            out = "";
            chunkCount = 0;
          },
        }
      );
      modelUsed = streamRes.modelUsed;
    } catch (err) {
      const errStatus = extractStatusCode(err);
      if (
        isHardQuotaExhausted(err) ||
        errStatus === 429 ||
        errStatus === 401 ||
        errStatus === 403 ||
        errStatus === 404
      ) {
        throw err;
      }
      if (!out.includes("</document_artifact>")) {
        const reversedChain = [...smartCompile.fallbackChain].reverse();
        const fbModel = reversedChain[0] || smartCompile.model;
        const resp = await generateWithModelFallback(
          opts.ai,
          fbModel,
          {
            contents: promptText,
            config: buildSmartConfig(smartCompile, { systemInstruction: sysPrompt }) as Parameters<
              GoogleGenAI["models"]["generateContent"]
            >[0]["config"],
          },
          reversedChain,
          {
            timeoutMs: AUTHOR_TIMEOUT_MS,
            maxRetries: 0,
            allowToolStripOn400: true,
            stage: "html_compile",
            complexity: smartCompile.complexity,
            requestedThinkingLevel: opts.thinkingLevel,
          }
        );
        out = resp.text || "";
        modelUsed = fbModel;
      }
    }
    return out;
  };

  rawHtml = await runCompileCall(compilePrompt, "compileA4HtmlStream");

  let parsed = extractArtifactTag(rawHtml);
  let htmlToUse = sanitizeHtmlMathSyntax(
    parsed
      ? parsed.html
      : rawHtml.includes('<div class="page"')
      ? rawHtml
      : `<!DOCTYPE html><html dir="${isRtlPaper ? "rtl" : "ltr"}"><head><style>@page{size:A4;margin:0;}.page{width:210mm;min-height:297mm;box-sizing:border-box;padding:12mm 14mm 15mm;background:#fff;font-family:${isRtlPaper ? "'Noto Naskh Arabic','Amiri',serif;direction:rtl;line-height:1.85" : "Georgia,serif"};}</style></head><body><div class="page">${rawHtml}</div></body></html>`
  );

  // Deterministic Completeness Validator (restores any dropped Q5 Ayat, Q6 Ahadith, MCQs, or truncated sections)
  const completeness = checkHtmlCompleteness({
    html: htmlToUse,
    cleanDraft: cleanPaperBody,
    canonicalScheme: opts.canonicalScheme,
    isRtlPaper,
  });

  if (!completeness.ok) {
    opts.emit({
      type: "status",
      phase: "working",
      heartbeat: true,
      message: "Checking & restoring missing sections or questions in HTML...",
    });
    const repairPrompt = `COMPLETENESS REPAIR REQUIRED:
The compiled HTML missed content present in the verified draft:
ISSUES DETECTED:
- ${completeness.reasons.join("\n- ")}

VERIFIED FULL DRAFT CONTENT (must be reproduced 100% completely — include ALL MCQs, ALL examples, ALL Ayat/Ahadith!):
${cleanPaperBody.slice(0, 26000)}

INCOMPLETE HTML TO REPAIR:
${htmlToUse.slice(0, 24000)}

Fix the HTML right now by restoring EVERY missing item (ALL MCQs, ALL short/long questions, full Quranic Ayat in Q5, full Ahadith in Q6, all worked examples) using crisp .q-block / .q-row / .arabic-verse / table elements and clean HTML math (NO $...$ LaTeX!). Put the masthead banner ONLY on Page 1.
Output ONLY the complete fixed HTML inside <document_artifact id="${targetDocId}" title="${targetTitle}">...</document_artifact>.`;
    try {
      const repairedRaw = await runCompileCall(repairPrompt, "repairA4HtmlCompleteness");
      const parsedRepair = extractArtifactTag(repairedRaw);
      if (
        parsedRepair?.html &&
        stripHtmlToText(parsedRepair.html).length >= stripHtmlToText(htmlToUse).length * 0.95
      ) {
        parsed = parsedRepair;
        htmlToUse = sanitizeHtmlMathSyntax(parsedRepair.html);
      }
    } catch {
      // Keep best HTML if repair call errors
    }
  }

  // Headless Chromium True A4 Layout & Pagination Pass (zero clipping, zero overflow, synchronized footers)
  let paginatedPages = countPagesInHtml(htmlToUse);
  try {
    const paginated = await paginateA4HtmlWithChromium(htmlToUse, opts.title || parsed?.title || targetTitle);
    htmlToUse = paginated.html;
    paginatedPages = paginated.pages;
  } catch {
    // Graceful fallback if Chromium unavailable
  }

  // If teacher explicitly asked for >= 4 pages (e.g. "5 page document") and output fell short, enrich & repaginate once
  // NEVER shrink or discard existing questions/MCQs during expansion!
  if (requestedPages && requestedPages >= 4 && paginatedPages < requestedPages - 1) {
    opts.emit({
      type: "status",
      phase: "working",
      heartbeat: true,
      message: `Expanding document cleanly to ${requestedPages} A4 pages...`,
    });
    const prevPlainLen = stripHtmlToText(htmlToUse).length;
    const expandPrompt = `MULTI-PAGE EXPANSION REQUEST (${requestedPages} A4 PAGES):
The teacher explicitly asked for a ${requestedPages}-page document, and the current complete layout fills ${paginatedPages} page(s).
CRITICAL: DO NOT DELETE, SHORTEN, OR SUMMARIZE ANY EXISTING QUESTION, MCQ, EXAMPLE, TABLE ROW, OR EXPLANATION IN CURRENT HTML!
Keep 100% of CURRENT HTML intact (with main title header ONLY on Page 1) and ADD substantive new depth (more solved step-by-step problems, deeper conceptual explanations, extended formula comparison tables, extra practice exercises, and/or full answer explanations) cleanly inside <div class="page"> containers so the paginated print layout reaches ~${requestedPages} well-filled A4 pages without raw $...$ LaTeX syntax.

CURRENT COMPLETE HTML (retain all items verbatim):
${htmlToUse.slice(0, 26000)}

Output ONLY the expanded HTML inside <document_artifact id="${targetDocId}" title="${targetTitle}">...</document_artifact>.`;
    try {
      const expandedRaw = await runCompileCall(expandPrompt, "expandA4MultiPage");
      const parsedExpand = extractArtifactTag(expandedRaw);
      if (parsedExpand?.html) {
        const cleanExpanded = sanitizeHtmlMathSyntax(parsedExpand.html);
        const expandedPlainLen = stripHtmlToText(cleanExpanded).length;
        const expandedCheck = checkHtmlCompleteness({
          html: cleanExpanded,
          cleanDraft: cleanPaperBody,
          canonicalScheme: opts.canonicalScheme,
          isRtlPaper,
        });
        if (expandedPlainLen >= prevPlainLen * 0.96 && expandedCheck.ok) {
          const repaginated = await paginateA4HtmlWithChromium(
            cleanExpanded,
            opts.title || parsedExpand.title || targetTitle
          );
          if (repaginated.pages > paginatedPages) {
            parsed = parsedExpand;
            htmlToUse = repaginated.html;
            paginatedPages = repaginated.pages;
          }
        }
      }
    } catch {
      // Keep current cleanly paginated document
    }
  }

  const { doc, audit } = buildNextDocumentArtifact({
    existingDoc: opts.existingDoc || null,
    docId: parsed?.docId || targetDocId,
    title: opts.title || parsed?.title || targetTitle,
    html: htmlToUse,
    templateId: opts.templateId,
    note: opts.note || "Researched draft",
    origin: opts.origin || "author",
  });

  return {
    doc,
    audit,
    modelUsed,
    parameterProfile: `${smartCompile.parameterProfile} (thinking: ${smartCompile.thinkingLevel})`,
    elapsedMs: Date.now() - startMs,
  };
}

export interface SubjectResearchSpec {
  subject: string;
  subjectUrduOrSindhi?: string;
  classLevel: string;
  board: string;
  examYear: string;
  language: "sindhi" | "urdu" | "english";
  coachingSites: string[];
  youtubeFocus: string;
  blogspotFocus: string;
  pdfAndBoardFocus: string;
  potentialPaperTopics: string[];
  recommendedQueries: string[];
}

export function extractSubjectResearchSpec(
  taskPrompt: string,
  canonicalScheme?: VerifiedBoardScheme | null,
  language?: string
): SubjectResearchSpec {
  const text = (taskPrompt || "").toLowerCase();

  // 1. Detect Subject
  let subject = "General";
  let subjectUrduOrSindhi = "";
  if (/\b(sindhi|سنڌي|سندي)\b/i.test(text)) {
    subject = "Sindhi";
    subjectUrduOrSindhi = "سنڌي لازمي / سليس سنڌي";
  } else if (/\b(islamiat|islamiyat|اسلامیات|islamic\s*studies)\b/i.test(text)) {
    subject = "Islamiat";
    subjectUrduOrSindhi = "اسلامیات لازمی";
  } else if (/\b(urdu|اردو)\b/i.test(text)) {
    subject = "Urdu";
    subjectUrduOrSindhi = "اردو لازمی / اردو سلیس";
  } else if (/\b(pakistan\s*studies|pak\s*studies|مطالعہ\s*پاکستان|مطالعو)\b/i.test(text)) {
    subject = "Pakistan Studies";
    subjectUrduOrSindhi = "مطالعہ پاکستان";
  } else if (/\b(tarjuma|quran|ترجمۃ\s*القرآن)\b/i.test(text)) {
    subject = "Tarjuma-tul-Quran";
    subjectUrduOrSindhi = "ترجمۃ القرآن المجید";
  } else if (/\b(physics|طبیعیات|فزکس)\b/i.test(text)) {
    subject = "Physics";
    subjectUrduOrSindhi = "طبیعیات (Physics)";
  } else if (/\b(chemistry|کیمسٹری|کیمیا)\b/i.test(text)) {
    subject = "Chemistry";
    subjectUrduOrSindhi = "کیمسٹری (Chemistry)";
  } else if (/\b(biology|حیاتیات|بائیولوجی)\b/i.test(text)) {
    subject = "Biology";
    subjectUrduOrSindhi = "حیاتیات (Biology)";
  } else if (/\b(math|maths|mathematics|ریاضی|حساب)\b/i.test(text)) {
    subject = "Mathematics";
    subjectUrduOrSindhi = "ریاضی (Mathematics)";
  } else if (/\b(computer|کمپیوٹر)\b/i.test(text)) {
    subject = "Computer Science";
    subjectUrduOrSindhi = "کمپیوٹر سائنس";
  } else if (/\b(english|انگریزی)\b/i.test(text)) {
    subject = "English";
    subjectUrduOrSindhi = "English Compulsory";
  } else if (canonicalScheme?.subject) {
    subject = canonicalScheme.subject;
  }

  // 2. Detect Class / Level
  let classLevel = "Class 10 (SSC-II)";
  if (/\b(class\s*9|9th|ix|نہم|ninth|نائين|نائون)\b/i.test(text)) {
    classLevel = "Class 9 (SSC-I)";
  } else if (/\b(class\s*10|10th|x|دہم|tenth|matric|ڏهون|ڏهين)\b/i.test(text)) {
    classLevel = "Class 10 (SSC-II)";
  } else if (/\b(class\s*11|11th|xi|first\s*year|1st\s*year|hssc-?i|گیارہویں)\b/i.test(text)) {
    classLevel = "Class 11 (1st Year / HSSC-I)";
  } else if (/\b(class\s*12|12th|xii|second\s*year|2nd\s*year|hssc-?ii|بارہویں)\b/i.test(text)) {
    classLevel = "Class 12 (2nd Year / HSSC-II)";
  } else if (/\bclass\s*(\d{1,2})\b/i.test(text)) {
    const num = text.match(/\bclass\s*(\d{1,2})\b/i)?.[1];
    classLevel = `Class ${num}`;
  } else if (canonicalScheme?.classLevel) {
    classLevel = canonicalScheme.classLevel;
  }

  // 3. Detect Board
  let board = "BSEK Karachi / Sindh Board";
  if (/\b(fbise|federal\s*board|islamabad)\b/i.test(text)) {
    board = "FBISE Federal Board Islamabad";
  } else if (/\b(bsek|karachi\s*board|karachi\s*secondary)\b/i.test(text)) {
    board = "BSEK Karachi (Board of Secondary Education Karachi)";
  } else if (/\b(biek|karachi\s*inter)\b/i.test(text)) {
    board = "BIEK Karachi (Board of Intermediate Education Karachi)";
  } else if (/\b(lahore\s*board|bise\s*lahore|punjab\s*board)\b/i.test(text)) {
    board = "BISE Lahore / Punjab Boards";
  } else if (/\b(bise\s*rawalpindi|rawalpindi\s*board)\b/i.test(text)) {
    board = "BISE Rawalpindi";
  } else if (/\b(hyderabad\s*board|bise\s*hyderabad)\b/i.test(text)) {
    board = "BISE Hyderabad";
  } else if (/\b(sukkur\s*board|bise\s*sukkur)\b/i.test(text)) {
    board = "BISE Sukkur";
  } else if (/\b(cambridge|o-?level|igcse|a-?level)\b/i.test(text)) {
    board = "Cambridge Assessment International Education";
  } else if (canonicalScheme?.board) {
    board = canonicalScheme.board;
  } else if (subject === "Sindhi") {
    board = "BSEK Karachi / Sindh Board";
  }

  // 4. Detect Exam Year / Academic Session
  let examYear = "2026-27";
  const yearMatch = text.match(/\b(202\d[-/–](?:20)?2\d|202\d)\b/);
  if (yearMatch) {
    examYear = yearMatch[1];
  }

  const marksMatch = /\b(\d{2,3})\s*marks?\b/i.exec(text);
  const marksTag = marksMatch ? `${marksMatch[1]} marks` : "75 marks";

  // 5. Detect Paper Language
  const isSindhi = subject === "Sindhi" || language === "sindhi" || sniffLanguage(taskPrompt) === "sindhi";
  const isUrdu = !isSindhi && (subject === "Islamiat" || subject === "Urdu" || subject === "Pakistan Studies" || subject === "Tarjuma-tul-Quran" || language === "urdu" || sniffLanguage(taskPrompt) === "urdu");
  const docLang: "sindhi" | "urdu" | "english" = isSindhi ? "sindhi" : isUrdu ? "urdu" : "english";

  // 6. Targeted Coaching Sites
  const isKarachiOrSindh = board.includes("BSEK") || board.includes("BIEK") || board.includes("Sindh") || isSindhi;
  const coachingSites = isKarachiOrSindh
    ? [
        "Adamjee Coaching Centre (adamjeecoaching.blogspot.com)",
        "Practical Centre (practicalcentre.blogspot.com)",
        "Taleem360 (taleem360.com)",
        "SindhStudy (sindhstudy.com)",
        "Zahid Notes (zahidnotes.com)",
        "IlmKiDunya (ilmkidunya.com)",
      ]
    : [
        "Taleem City (taleemcity.com)",
        "Zahid Notes (zahidnotes.com)",
        "Taleem360 (taleem360.com)",
        "IlmKiDunya (ilmkidunya.com)",
        "TopStudyWorld (topstudyworld.com)",
        "Practical Centre (practicalcentre.blogspot.com)",
      ];

  // 7. YouTube Focus
  const boardShort = board.split(" ")[0];
  const classNumMatch = /\b(9|10|11|12)\b/.exec(classLevel);
  const classNum = classNumMatch ? classNumMatch[1] : "";
  const classAlt = classNum ? `${classNum}th class` : classLevel;
  const youtubeFocus = `"${subject}" "${classLevel}" "${boardShort}" ${examYear} solved model paper, past paper solution, video lecture site:youtube.com`;

  // 8. Blogspot Focus
  const blogspotFocus = `"${subject}" "${classLevel}" model paper notes guess paper site:blogspot.com`;

  // 9. PDF & Board Focus
  const pdfAndBoardFocus = `filetype:pdf "${boardShort}" "${subject}" "${classLevel}" model paper past papers ${examYear}`;

  // 10. Potential Paper Topics
  let potentialPaperTopics: string[] = [];
  if (subject === "Sindhi") {
    potentialPaperTopics = [
      "حصو الف: گھڻ چونڊائتا سوال (MCQs) — درسي سبق، شاعري، ۽ گرامر",
      "حصو ب: مختصر سوال — درسي سبقن ۽ نظمن جا سوال ۽ جواب",
      "حصو ب: شعرن جي تشريح يا بيت / شعر جو مفهوم",
      "حصو ج: تفصيلي مضمون (Essay) — درسي ۽ سماجي موضوع",
      "حصو ج: خط يا درخواست (Application/Letter) — باضابطه درخواست يا خط",
      "حصو ج: گرامر ۽ سنڌي سليس — اسم، فعل، ضمير، صفت، واحد جمع، ضد، محاورا",
    ];
  } else if (subject === "Islamiat") {
    potentialPaperTopics = [
      "حصہ اول: کثیر الانتخابی سوالات (MCQs) — ایمانیات، عبادات، سیرتِ نبوی ﷺ",
      "حصہ دوم: منتخب قرآنی آیات کا با محاورہ ترجمہ",
      "حصہ دوم: منتخب احادیثِ نبویہ ﷺ کا ترجمہ و تشریح",
      "حصہ دوم: مختصر جوابات کے سوالات (عقائد و عبادات)",
      "حصہ سوم: تفصیلی مضامین — سیرتِ طیبہ ﷺ، عقیدۂ توحید، احترامِ انسانیت، حقوق العباد",
    ];
  } else if (subject === "Urdu") {
    potentialPaperTopics = [
      "حصہ الف: کثیر الانتخابی سوالات (MCQs) — اسباق، شعراء، قواعد",
      "حصہ ب: اشعار کی تشریح (غزلیات و منظومات)",
      "حصہ ب: نثری اقتباسات کا سیاق و سباق اور تشریح",
      "حصہ ب: اسباق کا خلاصہ و مرکزی خیال",
      "حصہ ج: تفصیلی مضمون، خط یا درخواست، مکالمہ نگاری",
    ];
  } else {
    potentialPaperTopics = [
      "Section A: Compulsory Multiple Choice Questions (MCQs) / Objective",
      "Section B: Short Answer Questions / Conceptual and Analytical Problems",
      "Section C: Detailed / Long Explanatory Questions and Numerical Problems",
      `Current Curriculum Core Topics for ${subject} (${examYear})`,
    ];
  }

  // 11. Recommended Queries (24+ unique searches covering official boards, STBB, coaching sites, blogspots, Drive PDFs, YouTube, past papers, grammar/chapters)
  const rawQueries = [
    `${boardShort} ${classLevel} ${subject} ${examYear} model paper ${marksTag}`,
    `${boardShort} ${classAlt} ${subject} syllabus ${examYear} official`,
    `filetype:pdf ${boardShort} ${classLevel} ${subject} model paper ${examYear}`,
    `filetype:pdf ${classAlt} ${subject} ${boardShort} past papers`,
    `${boardShort} ${classAlt} ${subject} paper pattern ${marksTag} section A B C`,
    `STBB ${classAlt} ${subject} textbook chapters index syllabus PDF`,
    `${classAlt} ${subject} Sindh textbook board new book lessons list`,
    `site:adamjeecoaching.blogspot.com ${classAlt} ${subject} notes`,
    `site:adamjeecoaching.blogspot.com ${classAlt} ${subject} model paper`,
    `site:practicalcentre.blogspot.com ${classAlt} ${subject} guess paper`,
    `site:taleem360.com ${classAlt} ${subject} Sindh board`,
    `site:sindhstudy.com ${classAlt} ${subject} past papers`,
    `site:ilmkidunya.com ${classAlt} ${subject} ${boardShort} past papers`,
    `site:zahidnotes.com ${classAlt} ${subject} notes`,
    `${classAlt} ${subject} ${boardShort} solved model paper site:blogspot.com`,
    `site:drive.google.com ${classAlt} ${subject} ${boardShort} paper pdf`,
    `site:youtube.com ${classAlt} ${subject} ${boardShort} ${examYear} solved model paper`,
    `site:youtube.com ${classAlt} ${subject} ${boardShort} important questions guess paper`,
    `${boardShort} ${classAlt} ${subject} MCQs objective bank ${examYear}`,
    `${boardShort} ${classAlt} ${subject} important short questions answers`,
    `${boardShort} ${classAlt} ${subject} important essays letters grammar`,
    `BISE Hyderabad ${classAlt} ${subject} model paper ${examYear}`,
    `${classAlt} ${subject} ${boardShort} 2025 2026 solved paper`,
    `${classAlt} ${subject} ${boardShort} target paper ${examYear} 100% important`,
    ...(subject === "Sindhi"
      ? [
          `${classAlt} Sindhi Salees compulsory ${boardShort} chapters poems central idea`,
          `سنڌي ${classNum === "10" ? "ڏهون" : classLevel} ماڊل پيپر ${boardShort} ${examYear}`,
        ]
      : []),
  ];

  const seenQ = new Set<string>();
  const recommendedQueries: string[] = [];
  for (const q of rawQueries) {
    const clean = q.replace(/\s+/g, " ").trim();
    const key = clean.toLowerCase();
    if (clean && !seenQ.has(key)) {
      seenQ.add(key);
      recommendedQueries.push(clean);
    }
  }

  return {
    subject,
    subjectUrduOrSindhi,
    classLevel,
    board,
    examYear,
    language: docLang,
    coachingSites,
    youtubeFocus,
    blogspotFocus,
    pdfAndBoardFocus,
    potentialPaperTopics,
    recommendedQueries,
  };
}

/**
 * Deterministic guard preventing Class 9 template/memorized syllabus leaks when Class 10 was requested.
 */
export function detectClassMismatchLeak(
  html: string,
  taskPrompt: string,
  targetClassLevel: string
): { leaked: boolean; reason?: string } {
  const promptLow = (taskPrompt || "").toLowerCase();
  const targetIsClass10 = /\b(class\s*10|10th|ssc-?ii)\b/i.test(targetClassLevel);
  const promptExplicitlyAsksClass9 = /\b(class\s*9|9th|\bix\b|نائون|نائين|نہم)\b/i.test(promptLow);

  if (!targetIsClass10 || promptExplicitlyAsksClass9) {
    return { leaked: false };
  }

  const headSnippet = stripHtmlToText(html).slice(0, 1400);
  if (
    /\b(class\s*(?:9|ix)\b|9th\s*class|ssc[-\s]*i\b(?!i))/i.test(headSnippet) ||
    /(?:ڪلاس\s*(?:نائون|نائين)|جماعت\s*(?:نہم|نویں)|نائون\s*(?:سائنس|جنرل)?\s*گروپ)/.test(headSnippet)
  ) {
    return {
      leaked: true,
      reason:
        "Generated document header/body referenced Class 9 instead of the requested Class 10 syllabus.",
    };
  }
  return { leaked: false };
}

/**
 * Unified Single-Call Generation & Research Pipeline:
 * Executes ONE single API call to Gemini 4 Hydrogen (`gemini-4-hydrogen`) with:
 * - ThinkingLevel.HIGH (no downgrade, zero maxOutputTokens output cap)
 * - Built-in tools combined in one call: googleSearch + urlContext + codeExecution
 * - Obligatory >= 22 unique web searches & >= 5 verified sources BEFORE generating HTML
 * - Pre-call pure-Python iframe & multi-link PDF unpacking for pasted URLs (0 extra AI calls)
 */
export async function generateUnifiedResearchedDocument(opts: {
  ai: GoogleGenAI;
  model?: string;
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
  opts.emit({
    type: "status",
    phase: "working",
    heartbeat: true,
    message: "Hydrogen deep web research (22+ searches, code verification & A4 drafting)...",
  });

  const docLang =
    opts.canonicalScheme?.language ||
    (opts.language === "urdu" || opts.language === "sindhi"
      ? opts.language
      : sniffLanguage(opts.taskPrompt));
  const isRtlPaper = docLang === "urdu" || docLang === "sindhi";
  const detectedUrls = Array.from(
    new Set((opts.taskPrompt.match(/https?:\/\/[^\s<>"{}|\\^`[\]()]+/gi) || []).slice(0, 6))
  );

  // Route strictly through unified_author -> Gemini 4 Hydrogen, ThinkingLevel.HIGH first (never XHIGH), no maxOutputTokens cap
  const smartModel = selectSmartModel({
    stage: "unified_author",
    requestedPaperModel: MODELS.PRIMARY,
    requestedThinkingLevel: "high",
    text: `${opts.taskPrompt} ${opts.canonicalScheme?.label || ""}`,
    language: docLang,
    useSearch: true,
    useCodeExecution: true,
  });

  const hasExplicitClassInTask =
    /\b(class\s*\d{1,2}|\d{1,2}th|\b(?:ix|x|xi|xii)\b|نہم|دہم|نائين|نائون|ڏهون|ڏهين|matric|1st\s*year|2nd\s*year)\b/i.test(
      opts.taskPrompt
    );
  const hasExplicitSubjectInTask =
    /\b(sindhi|سنڌي|islamiat|islamiyat|اسلامیات|urdu|اردو|pakistan\s*studies|pak\s*studies|tarjuma|physics|chemistry|biology|math|maths|mathematics|computer|english)\b/i.test(
      opts.taskPrompt
    );
  const specInput =
    hasExplicitClassInTask && hasExplicitSubjectInTask
      ? opts.taskPrompt
      : [opts.taskPrompt, opts.combinedTeacherContext].filter(Boolean).join("\n");
  const researchSpec = extractSubjectResearchSpec(specInput, opts.canonicalScheme, docLang);

  // Zero-extra-AI-call local Python pre-scrape for any URLs inside the prompt/context
  // Unwraps iframes, embedded viewers, Google Drive tokens, and multi-link download pages.
  let preScrapedContext = "";
  const preScrapedCitations: GroundingCitation[] = [];
  const preScrapedPdfParts: Part[] = [];

  if (detectedUrls.length > 0) {
    opts.emit({
      type: "status",
      phase: "working",
      heartbeat: true,
      message: "Unpacking linked pages, iframes & PDF downloads...",
    });
    const scrapedResults = await Promise.all(
      detectedUrls.slice(0, 3).map((u) =>
        fetchUrlOrGdrivePdf(u, {
          followPdf: true,
          maxLinks: 5,
          skipVisionOcr: true,
          keepScannedPdfBytes: true,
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
      const chunks: string[] = [];
      if (sr.text) chunks.push(sr.text.slice(0, 8000));
      if (Array.isArray(sr.attached_pdfs) && sr.attached_pdfs.length > 0) {
        for (const pdf of sr.attached_pdfs) {
          preScrapedCitations.push({
            title: `Downloaded PDF (${pdf.url.split("/").pop() || "document"})`,
            url: pdf.final_url || pdf.url,
            via: "python_multilink_pdf",
            kind: "pdf",
          });
          if (pdf.text) {
            chunks.push(`[ATTACHED PDF ${pdf.url}]\n${pdf.text.slice(0, 6000)}`);
          } else if (pdf.pdf_base64 && preScrapedPdfParts.length < 2 && (pdf.byte_length || 0) <= 3_500_000) {
            preScrapedPdfParts.push({
              inlineData: { mimeType: "application/pdf", data: pdf.pdf_base64 },
            });
          }
        }
      } else if (sr.kind === "pdf" && !sr.text && sr.pdf_base64 && preScrapedPdfParts.length < 2 && (sr.byte_length || 0) <= 3_500_000) {
        preScrapedPdfParts.push({
          inlineData: { mimeType: "application/pdf", data: sr.pdf_base64 },
        });
      }
      if (sr.discovered_pdfs?.length) {
        chunks.push(`DISCOVERED PDF LINKS:\n${sr.discovered_pdfs.join("\n")}`);
      }
      if (sr.discovered_gdrive?.length) {
        chunks.push(`DISCOVERED GOOGLE DRIVE LINKS:\n${sr.discovered_gdrive.join("\n")}`);
      }
      if (sr.discovered_iframes?.length) {
        chunks.push(`DISCOVERED IFRAME LINKS:\n${sr.discovered_iframes.join("\n")}`);
      }
      if (sr.discovered_download_pages?.length) {
        chunks.push(`DISCOVERED DOWNLOAD SUB-LINKS:\n${sr.discovered_download_pages.join("\n")}`);
      }
      if (chunks.length > 0) {
        preScrapedContext += `\n=== UNPACKED SOURCE (${sr.title || sr.url}) ===\n${chunks.join("\n\n")}\n`;
      }
    }
  }

  const schemeLock = opts.canonicalScheme
    ? `\nOFFICIAL BOARD SCHEME (${opts.canonicalScheme.label}):\n${opts.canonicalScheme.blueprintMarkdown}\n`
    : "";

  const requestedPages = extractRequestedPageCount(opts.taskPrompt);
  const isExtendedMultiPage = isMultiPageGuideOrBooklet(opts.taskPrompt, opts.canonicalScheme);
  const targetPages = requestedPages || (isExtendedMultiPage ? 5 : null);

  const baseArchitectPrompt = buildArchitectSystemPrompt("quick_patch", docLang);

  const langContentGuidance =
    docLang === "sindhi"
      ? "Write 100% in pure Sindhi (سنڌي) using authentic Sindhi letters (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ ٻ ڀ ڃ ڦ ڳ ڍ ڌ ٺ), pure Sindhi labels (حصو الف/ب/ج، ڪل مارڪون، وقت، سوال نمبر، يا، نوٽ), and authentic Sindhi syllabus questions. ZERO Urdu, Hindi, or English labels."
      : docLang === "urdu"
      ? "Write in 100% pure Urdu with vocalized Arabic (اعراب) and Eastern digits (۰-۹). ZERO Hindi or English labels."
      : "Write clear, high-fidelity English questions or articles using clean HTML math formatting (NO raw $...$ LaTeX).";

  const subjectResearchDirectives = `
================================================================================
MANDATORY SINGLE-CALL RESEARCH & CODE-VERIFICATION PROTOCOL (GEMINI 4 HYDROGEN):
Target Subject: ${researchSpec.subject} (${researchSpec.subjectUrduOrSindhi || researchSpec.subject})
Target Class/Grade: ${researchSpec.classLevel}  <-- STRICT LOCK! NEVER substitute another class (e.g., NEVER use Class 9 content or headers when Class 10 is requested!).
Target Board / Curriculum: ${researchSpec.board}
Target Session / Year: ${researchSpec.examYear}

STRICT OBLIGATORY RULES (NO GUESSING, NO FAKING):
1. MINIMUM 22 UNIQUE GOOGLE SEARCHES: You MUST execute AT LEAST 22 unique, distinct \`googleSearch\` queries inside this single API call covering official board papers, STBB/textbook chapters, coaching sites (${researchSpec.coachingSites.slice(0, 4).join(", ")}), educational blogspots, YouTube solved paper walkthroughs, and direct PDFs.
2. MINIMUM 5 VERIFIED SOURCES BEFORE ANY HTML: You MUST read and synthesize AT LEAST 5 distinct real web sources using \`googleSearch\` + \`urlContext\` BEFORE generating a single character of \`<document_artifact>\` HTML. Never guess textbook chapters, poem names, essays, or question banks from memory or template placeholders!
3. IFRAME & MULTI-LINK DOWNLOAD RECOVERY:
   - Many board portals, Blogspot pages, Taleem360, SindhStudy, and coaching sites wrap model papers inside an \`<iframe>\` (e.g. embedded Google Drive preview) or list multiple download links.
   - Whenever a page returned by \`googleSearch\` or inspected by \`urlContext\` is a download index or contains an \`<iframe>\` / multiple links instead of full question text:
     (a) Inspect the page with \`urlContext\` to extract any direct \`.pdf\`, \`drive.google.com\`, or download sub-page URLs, and pass those direct links to \`urlContext\`; AND
     (b) Execute targeted follow-up \`googleSearch\` queries (\`site:drive.google.com ...\`, \`filetype:pdf ...\`, \`site:adamjeecoaching.blogspot.com ...\`, exact lesson/paper title queries) until actual readable syllabus & question content is retrieved!
4. MANDATORY PYTHON CODE EXECUTION (\`codeExecution\`):
   - You MUST invoke your Python \`codeExecution\` tool inside this exact same request to verify:
     (a) Total unique search queries executed >= 22,
     (b) Total distinct verified web sources consulted >= 5,
     (c) Target class/year/subject consistency (${researchSpec.classLevel}, ${researchSpec.examYear}, ${researchSpec.subject} — assert zero Class 9 / wrong-class drift),
     (d) Exact arithmetic marks breakdown (Section A + Section B + Section C == requested total marks).

RESEARCH QUERY LAUNCHPAD (execute these and additional follow-ups to reach >= 22 unique searches):
${researchSpec.recommendedQueries.map((q, idx) => `${idx + 1}. ${q}`).join("\n")}
================================================================================`;

  const unifiedSystemPrompt = `${baseArchitectPrompt}

${subjectResearchDirectives}

SINGLE-CALL EXECUTION FLOW:
Step 1: Execute >= 22 unique \`googleSearch\` queries + \`urlContext\` reads (recovering from any iframe/multi-link pages) until >= 5 real sources are thoroughly verified for ${researchSpec.classLevel} ${researchSpec.subject} (${researchSpec.examYear}).
Step 2: Run Python via \`codeExecution\` to audit your search count (>= 22), source count (>= 5), class/subject/year lock, and exact marks sum.
Step 3: Output a concise summary listing the real researched syllabus facts and verified URLs found (ONLY real URLs returned by tools), followed immediately by ONE complete printable A4 HTML document inside:
<document_artifact id="doc_1" title="Short Clean Title">
<!DOCTYPE html><html dir="${isRtlPaper ? "rtl" : "ltr"}">...</html>
</document_artifact>
(${langContentGuidance} Zero placeholders, zero "..." truncation, zero wrong-class template text).
${schemeLock}
${targetPages && targetPages >= 4 ? `Target roughly ${targetPages} well-spaced A4 pages with main masthead ONLY on Page 1.` : ""}`;

  const userPrompt = `TASK: ${opts.taskPrompt}
${opts.combinedTeacherContext && opts.combinedTeacherContext !== opts.taskPrompt ? `\nCONTEXT:\n${opts.combinedTeacherContext.slice(0, 1500)}` : ""}
${opts.canonicalScheme ? `\nBLUEPRINT:\n${opts.canonicalScheme.blueprintMarkdown}` : ""}
${preScrapedContext ? `\nPRE-UNPACKED URL / IFRAME / PDF CONTENT:\n${preScrapedContext.slice(0, 16000)}` : ""}
${
  opts.templateBaseHtml
    ? `\nVISUAL CSS / PRINT LAYOUT SKELETON ONLY (DO NOT COPY ITS HEADER TEXT, CLASS LEVEL, SUBJECT, YEAR, OR QUESTIONS — REPLACE 100% WITH LIVE-RESEARCHED ${researchSpec.classLevel} ${researchSpec.subject} ${researchSpec.examYear} CONTENT):\n${opts.templateBaseHtml.slice(0, 4000)}`
    : ""
}

MANDATORY EXECUTION CHECKLIST FOR THIS SINGLE HYDROGEN CALL:
- Class & Subject Lock: ${researchSpec.classLevel} — ${researchSpec.subject} (${researchSpec.examYear}), ${researchSpec.board}.
- Execute >= 22 unique Google Search queries (\`googleSearch\`) and inspect >= 5 real sources (\`urlContext\`) BEFORE generating HTML.
- If any search result or URL uses an \`<iframe>\` or lists multiple download links, inspect it with \`urlContext\` for direct PDF/Drive URLs and follow up with targeted \`googleSearch\` queries (\`filetype:pdf\`, \`site:drive.google.com\`, mirror portals) so you read actual syllabus/paper content.
- Run Python (\`codeExecution\`) to verify >= 22 searches, >= 5 verified sources, correct class (${researchSpec.classLevel}), and exact marks totals.
- Return the brief research summary + COMPLETE \`<document_artifact id="doc_1" title="...">...</document_artifact>\` in this single pass.`;

  // Combine Google Search, URL Context, and Code Execution inside ONE single Gemini 4 Hydrogen call
  const unifiedTools: Array<Record<string, unknown>> = [
    { googleSearch: {} },
    { urlContext: {} },
    { codeExecution: {} },
  ];

  const rawConfig = buildSmartConfig(smartModel, {
    systemInstruction: unifiedSystemPrompt,
    tools: unifiedTools,
  });

  let fullText = "";
  let streamedVisible = "";
  let inArtifact = false;
  let modelUsed = smartModel.model;
  const collectedParts: Array<Record<string, unknown>> = [];
  const groundingMetadataList: Array<Record<string, unknown>> = [];
  const urlContextMetadataList: Array<Record<string, unknown>> = [];
  let searchStatusNotified = false;
  let codeStatusNotified = false;

  const streamRes = await streamWithModelFallback(
    opts.ai,
    smartModel.model,
    {
      contents: [{ role: "user", parts: [{ text: userPrompt }, ...preScrapedPdfParts] }],
      config: rawConfig as Parameters<GoogleGenAI["models"]["generateContentStream"]>[0]["config"],
    },
    (chunk) => {
      const candidate = (chunk as { candidates?: unknown[] }).candidates?.[0] as
        | Record<string, unknown>
        | undefined;
      if (candidate?.groundingMetadata) {
        groundingMetadataList.push(candidate.groundingMetadata as Record<string, unknown>);
        if (!searchStatusNotified) {
          searchStatusNotified = true;
          opts.emit({
            type: "status",
            phase: "working",
            heartbeat: true,
            message: "Verifying web search sources & curriculum...",
          });
        }
      }
      if (candidate?.urlContextMetadata) {
        urlContextMetadataList.push(candidate.urlContextMetadata as Record<string, unknown>);
      }

      const content = candidate?.content as { parts?: Array<Record<string, unknown>> } | undefined;
      let delta = "";
      if (Array.isArray(content?.parts) && content.parts.length > 0) {
        for (const p of content.parts) {
          if (!p) continue;
          collectedParts.push(p);
          if (p.executableCode && typeof p.executableCode === "object" && !codeStatusNotified) {
            codeStatusNotified = true;
            opts.emit({
              type: "status",
              phase: "working",
              heartbeat: true,
              message: "Running Python code verification...",
            });
          }
          if (p.thought && typeof p.text === "string" && p.text) {
            opts.emit({ type: "thinking", text: p.text });
          } else if (typeof p.text === "string" && p.text) {
            delta += p.text;
          }
        }
      } else if ((chunk as { text?: string }).text) {
        delta = (chunk as { text?: string }).text || "";
      }
      if (!delta) return;
      fullText += delta;
      if (!inArtifact) {
        const openIdx = fullText.indexOf("<document_artifact");
        if (openIdx >= 0) {
          inArtifact = true;
          const visibleBefore = fullText.slice(0, openIdx).trim();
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
          const safeLen = Math.max(0, fullText.length - 20);
          if (safeLen > streamedVisible.length) {
            const vis = fullText.slice(streamedVisible.length, safeLen);
            opts.emit({ type: "token", text: vis, reset: false });
            streamedVisible += vis;
          }
        }
      }
    },
    smartModel.fallbackChain,
    {
      connectTimeoutMs: UNIFIED_STREAM_CONNECT_MS,
      idleMs: UNIFIED_STREAM_IDLE_MS,
      maxMs: UNIFIED_STREAM_MAX_MS,
      allowToolStripOn400: false,
      strictSingleCall: true,
      maxRetries: 3,
      stage: "unified_author",
      complexity: smartModel.complexity,
      requestedThinkingLevel: "high",
      label: "generateUnifiedResearchedDocument",
      onRetry: ({ attempt, maxRetries, delayMs, status, model }) => {
        const waitSec = Math.max(5, Math.round(delayMs / 1000));
        opts.emit({
          type: "status",
          phase: "retry",
          status_code: status,
          attempt,
          max_attempts: maxRetries,
          label: model,
          message: `Waiting ${waitSec}s before retry ${attempt}/${maxRetries}...`,
        });
      },
      onRetryReset: () => {
        fullText = "";
        streamedVisible = "";
        inArtifact = false;
        collectedParts.length = 0;
        groundingMetadataList.length = 0;
        urlContextMetadataList.length = 0;
        searchStatusNotified = false;
        codeStatusNotified = false;
      },
    }
  );
  modelUsed = streamRes.modelUsed;

  const grounding = extractGroundingDetails(
    groundingMetadataList,
    opts.taskPrompt,
    urlContextMetadataList
  );
  const liveWebSearchQueriesCount = grounding.queries.length;
  const liveWebCitationsCount = grounding.citations.length;
  if (preScrapedCitations.length > 0) {
    const existingUrls = new Set(grounding.citations.map((c) => c.url.toLowerCase()));
    for (const pc of preScrapedCitations) {
      if (!existingUrls.has(pc.url.toLowerCase())) {
        existingUrls.add(pc.url.toLowerCase());
        grounding.citations.push(pc);
      }
    }
  }
  const codeExec = extractCodeExecutionDetails(collectedParts);

  // Honest Research Gate: NEVER fake research or pass unresearched HTML when web search failed or returned < 5 real sources
  if (liveWebSearchQueriesCount === 0 && liveWebCitationsCount === 0) {
    throw new Error(
      "Live Google Search grounding did not execute any searches or return verified sources. Refusing to generate an unresearched paper — please try again."
    );
  }
  if (grounding.citations.length < MIN_REQUIRED_RESEARCH_SOURCES) {
    throw new Error(
      `Live web research only verified ${grounding.citations.length} source(s) across ${grounding.queries.length} search(es); at least ${MIN_REQUIRED_RESEARCH_SOURCES} verified sources are required before generating HTML.`
    );
  }

  const parsed = extractArtifactTag(fullText);
  let resolvedHtml = "";

  if (parsed?.html) {
    resolvedHtml = sanitizeHtmlMathSyntax(parsed.html);
  } else if (fullText.includes('<div class="page"')) {
    resolvedHtml = sanitizeHtmlMathSyntax(fullText);
  } else {
    throw new Error(
      "Research completed, but the model did not return a complete <document_artifact> HTML document in this single Hydrogen call. Please retry."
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
    /* keep resolvedHtml */
  }

  const cleanTitle =
    parsed?.title ||
    opts.canonicalScheme?.label ||
    opts.taskPrompt.replace(/^(?:make|create|generate|draft)\s+/i, "").slice(0, 72) ||
    "Document";

  const { doc, audit } = buildNextDocumentArtifact({
    existingDoc: opts.existingDoc || null,
    docId: parsed?.docId || "doc_1",
    title: cleanTitle,
    html: resolvedHtml,
    templateId: opts.templateId,
    note: "Researched draft",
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
    modelUsed,
    parameterProfile: `${smartModel.parameterProfile} (thinking: ${smartModel.thinkingLevel})`,
    elapsedMs: Date.now() - startMs,
  };
}

