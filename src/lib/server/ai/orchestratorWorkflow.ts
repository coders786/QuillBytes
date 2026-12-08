import { type Content, type FunctionDeclaration, type Part, Type } from "@google/genai";
import type {
  ComposeChatMessage,
  ComposeFilePayload,
  ComposeIntake,
  ComposeSessionState,
  ComposeToolEvent,
  DocumentArtifact,
  SkillEvent,
  TeacherMemoryProfile,
} from "@/lib/api";
import { getOrCreateTeacherProfile } from "../onboarding";
import { fetchUrlOrGdrivePdf } from "../pythonTools";
import { isDocumentArtifact, nowIso, type ServerComposeSession } from "../store";
import {
  detectExplicitShowTemplates,
  getDefaultQuestions,
  getTemplateById,
  selectSmartTemplate,
} from "../templates";
import {
  authorOrEditDocumentWorkflow,
  buildNextDocumentArtifact,
  compileA4HtmlArtifact,
  generateResearchedTextScheme,
  generateUnifiedResearchedDocument,
  summarizeDocumentOutline,
} from "./documentWorkflow";
import { matchCanonicalBoardScheme } from "./boardSchemes";
import {
  generateGroqResearchedDocument,
  GROQ_PAPER_MODEL,
  isGroqPaperModel,
  resolveGroqServerApiKey,
} from "./groq";
import { runDeepResearchWorkflow, runSearchGroundingWorkflow } from "./groundingWorkflow";
import {
  buildSmartConfig,
  detectTurnCapabilitiesNeeded,
  generateWithModelFallback,
  getAiClient,
  parseDataUrl,
  resolveServerApiKey,
  selectSmartModel,
} from "./models";
import {
  buildResearchToolEvents,
  detectMissingMajorInfo,
  extractCodeExecutionDetails,
  extractGroundingDetails,
  type CodeExecutionSummary,
  type GroundingSummary,
  type PipelineStageInput,
} from "./validators";

export interface TurnRequestInput {
  session: ServerComposeSession;
  text: string;
  images: string[];
  files: ComposeFilePayload[];
  model?: string;
  paperModel?: string;
  thinkingLevel?: string;
  apiKey?: string | null;
  groqApiKey?: string | null;
  template?: string;
  templateBaseHtml?: string;
  memoryIndex?: Array<Record<string, unknown>>;
  regenerate?: boolean;
  emit: (ev: SkillEvent) => void;
}

export function emptyIntake(): ComposeIntake {
  return {
    class_or_grade: null,
    subject_name: null,
    exam_type: null,
    total_marks: null,
    duration: null,
    question_style: null,
    question_count: null,
    topics: null,
    school_name: null,
    ready: false,
  };
}

export function sessionToOut(s: ServerComposeSession): ComposeSessionState {
  return {
    id: s.id,
    title: s.title,
    language: s.language,
    mode: s.mode as ComposeSessionState["mode"],
    paper: s.paper,
    document: s.document,
    intake: s.intake,
    messages: s.messages,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}

function buildTeacherDigest(profile: TeacherMemoryProfile): string {
  const parts: string[] = [];
  if (profile.role) parts.push(`Role: ${profile.role}`);
  if (profile.school_name) parts.push(`School: ${profile.school_name}`);
  if (profile.medium) parts.push(`Default medium: ${profile.medium}`);
  if (profile.class_level) parts.push(`Class level: ${profile.class_level}`);
  if (profile.board) parts.push(`Board: ${profile.board}`);
  if (profile.subjects?.length) parts.push(`Subjects: ${profile.subjects.join(", ")}`);
  if (profile.topics_recent?.length) {
    parts.push(`Recent topics: ${profile.topics_recent.slice(0, 5).join(", ")}`);
  }
  return parts.length ? `TEACHER PROFILE CONTEXT:\n${parts.join("\n")}` : "";
}

export function learnFromTurn(
  institutionId: string,
  teacherText: string,
  doc: DocumentArtifact | null,
  templateUsed?: string
) {
  const profile = getOrCreateTeacherProfile(institutionId);
  const low = (teacherText || "").toLowerCase();
  const classMatch = /\b(?:class|grade)\s*(\d{1,2})\b/i.exec(low);
  if (classMatch) {
    profile.class_level = `Class ${classMatch[1]}`;
  }
  const subjects = new Set(profile.subjects || []);
  for (const subj of [
    "Islamiat",
    "Sindhi",
    "Urdu",
    "English",
    "Mathematics",
    "Science",
    "Physics",
    "Chemistry",
    "Biology",
    "Computer",
    "Pakistan Studies",
    "Social Studies",
  ]) {
    if (low.includes(subj.toLowerCase())) subjects.add(subj);
  }
  profile.subjects = Array.from(subjects).slice(0, 8);
  if (doc) {
    const recents = [...(profile.recent_papers || [])];
    recents.unshift({
      title: doc.title || "Document",
      kind: doc.template || "document",
      when: nowIso(),
    });
    profile.recent_papers = recents.slice(0, 6);
  }
  if (templateUsed) {
    profile.last_template = { id: templateUsed, name: templateUsed, at: nowIso() };
  }
  profile.updated_at = nowIso();
}

export function searchDeviceLibrary(
  memoryIndex: Array<Record<string, unknown>>,
  query: string
): ComposeToolEvent & { type: "recalled" } {
  if (!Array.isArray(memoryIndex) || memoryIndex.length === 0) {
    return { type: "recalled", found: false, empty_library: true };
  }

  const tokens = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored = memoryIndex
    .map((entry) => {
      const hay = [
        entry.title,
        entry.chat_title,
        entry.subject,
        entry.class_or_grade,
        entry.topics_snippet,
        entry.kind,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += tok.length;
      }
      return { entry, score };
    })
    .filter((x) => x.score > 0 || tokens.length === 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { type: "recalled", found: false, empty_library: false };
  }

  const top = scored[0].entry;
  return {
    type: "recalled",
    found: true,
    chat_id: String(top.id || top.chat_id || ""),
    chat_title: String(top.title || top.chat_title || "Saved chat"),
    created_at: top.created_at ? String(top.created_at) : undefined,
    artifact: (top.artifact as ComposeToolEvent["artifact"]) || {
      title: String(top.title || "Document"),
      subject: top.subject ? String(top.subject) : undefined,
      class_or_grade: top.class_or_grade ? String(top.class_or_grade) : undefined,
      questions: typeof top.questions === "number" ? top.questions : undefined,
      total_marks: typeof top.total_marks === "number" ? top.total_marks : undefined,
    },
    alternates: scored.slice(1, 4).map((s) => ({
      id: String(s.entry.id || s.entry.chat_id || ""),
      title: String(s.entry.title || s.entry.chat_title || "Saved chat"),
      created_at: s.entry.created_at ? String(s.entry.created_at) : undefined,
      artifact: (s.entry.artifact as ComposeToolEvent["artifact"]) || undefined,
    })),
  };
}

export function detectCategoryFromText(text: string): string {
  const low = (text || "").toLowerCase();
  if (/\b(exam|paper|test|quiz|mcq|midterm|final term|guess paper|model paper)\b/.test(low))
    return "exam";
  if (/\b(application|leave|chutti|sick leave|arzi|darkhwast)\b/.test(low)) return "application";
  if (/\b(letter|khat|letterhead)\b/.test(low)) return "letter";
  if (/\b(worksheet|practice|activity|fill in the blank)\b/.test(low)) return "worksheet";
  if (/\b(notice|announcement|circular|meeting)\b/.test(low)) return "notice";
  if (/\b(certificate|award|appreciation)\b/.test(low)) return "certificate";
  if (/\b(cover page|title page|assignment cover|front page)\b/.test(low)) return "cover";
  if (/\b(invoice|bill|receipt|fee)\b/.test(low)) return "invoice";
  return "";
}

const ORCHESTRATOR_TOOLS: FunctionDeclaration[] = [
  {
    name: "save_intake",
    description:
      "Capture or update exam/document details explicitly or indirectly given by the teacher.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        class_or_grade: { type: Type.STRING },
        subject_name: { type: Type.STRING },
        exam_type: { type: Type.STRING },
        total_marks: { type: Type.STRING },
        duration: { type: Type.STRING },
        question_style: { type: Type.STRING },
        question_count: { type: Type.STRING },
        topics: { type: Type.STRING },
        school_name: { type: Type.STRING },
      },
    },
  },
  {
    name: "ask_missing_info",
    description:
      "Ask the teacher 1 to 3 intelligent, concise questions ONLY for important writing information that is missing (neither stated directly nor implied indirectly in the message, conversation history, attachments, or teacher profile). Never ask for details the teacher already implied or when they said 'just make it'.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        intro: {
          type: Type.STRING,
          description: "Warm one-line message explaining what brief details help tailor the document.",
        },
        questions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING, description: "Clear question label." },
              placeholder: { type: Type.STRING, description: "Helpful example answer." },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Optional 2-5 one-tap quick choices.",
              },
            },
            required: ["label"],
          },
          description: "Up to 3 targeted questions for missing details.",
        },
      },
      required: ["intro", "questions"],
    },
  },
  {
    name: "search_web_sources",
    description:
      "Search the live open web (Google Search + URL reading across YouTube, coaching portals, teacher blogs, PDFs, and official exam boards) for up-to-date syllabus patterns, past papers, or facts.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Focused search query.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "scrape_url_or_gdrive_pdf",
    description:
      "Python web scraper & Google Drive PDF downloader. Downloads PDFs uploaded to Google Drive (drive.google.com), direct .pdf links, or scrapes full text & linked PDFs from webpages that cannot be scrolled/read completely.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: "The HTTP/HTTPS webpage, PDF, or Google Drive share URL to download and extract.",
        },
        focus: {
          type: Type.STRING,
          description: "Optional focus (e.g. 'extract Class 9 Islamiat important questions and marks scheme').",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "recall_past_paper",
    description: "Search the teacher's saved device library for a previously created paper or document.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Keywords describing the past paper/chat." },
      },
      required: ["query"],
    },
  },
  {
    name: "open_camera",
    description:
      "Invite the teacher to open their camera and take a photo of a handwritten or printed page to digitize or copy.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING },
      },
    },
  },
  {
    name: "compose_a4_document",
    description:
      "Generate a fresh printable A4 HTML document when you have enough context or the user answered questions / asked to proceed.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        brief: {
          type: Type.STRING,
          description: "Full specification including document type, topics, marks, sections, language, and grounded facts.",
        },
        title: { type: Type.STRING, description: "Short document title." },
        language: {
          type: Type.STRING,
          enum: ["english", "urdu", "sindhi"],
        },
        needs_web_search: {
          type: Type.BOOLEAN,
          description: "True if curriculum/board facts need web verification during authoring.",
        },
        needs_code_verification: {
          type: Type.BOOLEAN,
          description: "True for math/STEM numerical problems, statistics, or marks-sum tables needing verification.",
        },
      },
      required: ["brief"],
    },
  },
  {
    name: "rewrite_a4_html",
    description:
      "Fast rewrite/edit of the active A4 HTML document (for changing questions, marks, language, layout, CSS, or fixing overflow).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        brief: {
          type: Type.STRING,
          description: "Exact changes to apply to the active A4 HTML document.",
        },
        edit_mode: {
          type: Type.STRING,
          enum: ["quick_patch", "full_rewrite"],
          description: "quick_patch for targeted changes/styling/wording, full_rewrite for major structural rewrites.",
        },
        title: { type: Type.STRING },
        language: { type: Type.STRING, enum: ["english", "urdu", "sindhi"] },
        needs_web_search: { type: Type.BOOLEAN },
        needs_code_verification: { type: Type.BOOLEAN },
      },
      required: ["brief", "edit_mode"],
    },
  },
];

const ORCHESTRATOR_SYSTEM_PROMPT = `You are Quill — a warm school-colleague AI in QuillBytes. Infer direct & indirect clues from history, attachments, and teacher profile.
1. Extract new details via \`save_intake\`.
2. Library & Camera: older paper -> \`recall_past_paper\`; scan/photo request with no image -> \`open_camera\`.
3. Web Search Policy (SINGLE REQUEST): NEVER call \`search_web_sources\` right before \`compose_a4_document\` or \`rewrite_a4_html\`; instead pass \`needs_web_search: true\` so search runs INSIDE that single document request. Use \`search_web_sources\` ONLY for pure conversational Q&A, or \`scrape_url_or_gdrive_pdf\` for shared PDF/Drive links.
4. Before NEW documents: only call \`ask_missing_info\` if essential context is genuinely absent (never repeat answered facts or stall when teacher says "just make it").
5. Author/Edit: New doc -> \`compose_a4_document\`. Existing doc edit -> \`rewrite_a4_html\` (\`quick_patch\` for surgical edits, \`full_rewrite\` for restructures).
6. Direct Q&A: concise Markdown matching teacher language (Urdu/Sindhi/English); never expose internal tool names.`;

export async function runOrchestratedTurnWorkflow(
  params: TurnRequestInput
): Promise<ServerComposeSession> {
  const {
    session,
    text,
    images,
    files,
    model,
    paperModel,
    thinkingLevel,
    apiKey,
    groqApiKey,
    template,
    templateBaseHtml,
    memoryIndex,
    regenerate,
    emit,
  } = params;

  const resolvedGeminiKey = resolveServerApiKey(apiKey);
  const resolvedGroqKey = resolveGroqServerApiKey(groqApiKey);
  let cachedAi: ReturnType<typeof getAiClient>["ai"] | null = null;
  const getGeminiAi = () => {
    if (!cachedAi) {
      if (!resolvedGeminiKey && resolvedGroqKey) {
        throw new Error(
          "No Gemini API key available for chat or OCR. Groq GPT-OSS 120B is strictly for paper generation — add a Gemini key in Settings → AI Key for chat/OCR, or ask to create a paper directly."
        );
      }
      cachedAi = getAiClient(apiKey).ai;
    }
    return cachedAi;
  };
  const existingDoc = isDocumentArtifact(session.document) ? session.document : null;
  const priorMessagesCount = session.messages.length;

  if (!regenerate) {
    const meta: ComposeChatMessage["meta"] = images.length
      ? {
          image_data_url: images[0],
          ...(images.length > 1 ? { images } : {}),
        }
      : null;
    if (text || images.length || files.length) {
      session.messages.push({
        role: "teacher",
        text:
          text ||
          (images.length ? "[Photo attached]" : `[${files.map((f) => f.name).join(", ")}]`),
        meta,
      });
    }
  }

  const isCustomBuildOwn = (template || session.template_picked) === "__build_own__";
  let resolvedTemplateId = (template || session.template_picked || "").trim();
  if (template) session.template_picked = template;

  let resolvedTemplateHtml = (templateBaseHtml || "").trim();
  let resolvedTemplate =
    resolvedTemplateId && !isCustomBuildOwn && !resolvedTemplateId.startsWith("user:")
      ? getTemplateById(resolvedTemplateId)
      : null;
  if (!resolvedTemplateHtml && resolvedTemplate) {
    resolvedTemplateHtml = resolvedTemplate.html;
  }

  // Handle explicit request to browse or view templates
  if (detectExplicitShowTemplates(text)) {
    const showCat = resolvedTemplate?.category || "exam";
    const qs = getDefaultQuestions(showCat);
    emit({
      type: "onboarding",
      category: showCat,
      questions: qs as unknown as Array<Record<string, unknown>>,
    });
    const introMsg =
      "Ye rahe available templates! Aap neeche category aur template browse kar ke select kar sakte hain ya 'Build your own design' chun sakte hain:";
    emit({ type: "token", text: introMsg, reset: true });
    session.messages.push({
      role: "assistant",
      text: introMsg,
      meta: {
        tool_events: [
          {
            type: "onboarding_shown",
            category: showCat,
            questions: qs as unknown as Array<Record<string, unknown>>,
          } as ComposeToolEvent,
        ],
      },
    });
    session.updated_at = nowIso();
    return session;
  }

  // Classify attachments into Gemini Parts
  let attachDocsCount = 0;
  let attachPdfsCount = 0;
  let attachCharsCount = 0;
  const attachmentParts: Part[] = [];

  for (const imgUrl of images.slice(0, 6)) {
    const parsed = parseDataUrl(imgUrl);
    if (parsed) {
      attachmentParts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
      attachDocsCount++;
    }
  }

  for (const f of files.slice(0, 6)) {
    const parsed = parseDataUrl(f.data_url);
    if (!parsed) continue;
    if (
      parsed.mimeType.startsWith("text/") ||
      f.name.toLowerCase().endsWith(".txt") ||
      f.name.toLowerCase().endsWith(".md")
    ) {
      const decoded = parsed.buffer.toString("utf-8").slice(0, 20000);
      attachDocsCount++;
      attachCharsCount += decoded.length;
      attachmentParts.push({ text: `ATTACHED TEXT FILE (${f.name}):\n${decoded}` });
    } else {
      if (parsed.mimeType === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")) {
        attachPdfsCount++;
      } else {
        attachDocsCount++;
      }
      attachmentParts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } });
    }
  }

  const isOcrTurn = images.length > 0 || attachPdfsCount > 0;
  const hasAttachments = images.length > 0 || files.length > 0;
  const profile = getOrCreateTeacherProfile(session.institution_id);
  const digest = buildTeacherDigest(profile);

  const historyLines = session.messages
    .slice(-10)
    .map((m) => `${m.role === "teacher" ? "TEACHER" : "QUILL"}: ${m.text}`)
    .join("\n\n");

  // Detect search/code capabilities across FULL recent teacher turns + current text
  // so clarify responses like "75 Marks / importants only" retain Turn 1 context ("Class 9 Islamiat BSEK")
  const combinedTeacherContext = [
    ...session.messages
      .filter((m) => m.role === "teacher")
      .slice(-5)
      .map((m) => m.text),
    session.intake?.subject_name,
    session.intake?.class_or_grade,
    session.intake?.topics,
    text,
  ]
    .filter(Boolean)
    .join("\n");
  const capSignals = detectTurnCapabilitiesNeeded(combinedTeacherContext);

  // Smart Template Selection if not already selected, custom, or existing doc
  if (!resolvedTemplateId && !isCustomBuildOwn && !existingDoc) {
    const smartMatch = selectSmartTemplate({
      text,
      fullContextText: combinedTeacherContext,
      subject: session.intake?.subject_name || undefined,
      existingTemplateId: resolvedTemplateId,
    });

    if (smartMatch.ambiguous && !hasAttachments && priorMessagesCount === 0) {
      const showCat = smartMatch.category || "exam";
      const qs = getDefaultQuestions(showCat);
      emit({
        type: "onboarding",
        category: showCat,
        questions: qs as unknown as Array<Record<string, unknown>>,
      });
      const popIntro =
        "Aap kis format ka document tayyar karna chahte hain? Neeche templates mein se select karein ya format batayein:";
      const popQuestions = [
        {
          label: "Document Format / Template",
          placeholder: "Exam Paper, Application, Letter, Worksheet",
          options: [
            "Board Exam Paper (p1.pdf)",
            "Leave Application",
            "Official School Letter",
            "Practice Worksheet",
          ],
        },
      ];
      emit({
        type: "clarify",
        questions: popQuestions,
      });
      emit({ type: "token", text: popIntro, reset: true });
      session.messages.push({
        role: "assistant",
        text: popIntro,
        meta: {
          tool_events: [
            {
              type: "onboarding_shown",
              category: showCat,
              questions: qs as unknown as Array<Record<string, unknown>>,
            } as ComposeToolEvent,
            {
              type: "clarify_shown",
              questions: popQuestions,
            } as ComposeToolEvent,
          ],
        },
      });
      session.updated_at = nowIso();
      return session;
    } else if (smartMatch.template) {
      resolvedTemplate = smartMatch.template;
      resolvedTemplateId = smartMatch.template.id;
      resolvedTemplateHtml = smartMatch.template.html;
      session.template_picked = smartMatch.template.id;
    }
  }

  const contextBlocks: string[] = [];
  if (digest) contextBlocks.push(digest);
  if (existingDoc) {
    contextBlocks.push(
      `ACTIVE DOCUMENT OUTLINE (id="${existingDoc.doc_id}", v${existingDoc.current}, title="${existingDoc.title}"):\n${summarizeDocumentOutline(existingDoc.html)}`
    );
  } else if (resolvedTemplateHtml) {
    contextBlocks.push(`SELECTED TEMPLATE HTML BASE:\n${resolvedTemplateHtml}`);
  }

  emit({ type: "status", phase: "thinking", heartbeat: true, message: "Quill soch raha hai..." });

  const stages: PipelineStageInput[] = [];
  const emittedEvents: ComposeToolEvent[] = [];
  let aggregatedGrounding: GroundingSummary = { queries: [], citations: [], supportsCount: 0 };
  let groundingUsed = false;
  let groundingDegradedReason: string | undefined;
  let aggregatedCodeExec: CodeExecutionSummary = {
    ran: false,
    ok: true,
    blocksCount: 0,
    languages: [],
    codeSnippet: "",
    output: "",
  };
  let searchMsTotal = 0;
  let toolCallCount = 0;

  // =========================================================================
  // ROUTE A: MULTIMODAL VISION / OCR / PDF TURN -> Gemini 4 Hydrogen
  // =========================================================================
  if (isOcrTurn) {
    const ocrChoice = selectSmartModel({
      requestedChatModel: model,
      requestedPaperModel: paperModel,
      requestedThinkingLevel: thinkingLevel,
      text,
      isOcr: true,
      hasAttachments,
      hasExistingDoc: Boolean(existingDoc),
      useSearch: capSignals.needsSearch,
      useCodeExecution: capSignals.needsCode,
      stage: "vision_ocr",
    });

    emit({
      type: "skill",
      skill: "read_attachment",
      status: "running",
      detail: `Reading ${images.length + attachPdfsCount} attached file${images.length + attachPdfsCount === 1 ? "" : "s"}...`,
    });

    const fullDocContext = existingDoc
      ? `ACTIVE FULL HTML DOCUMENT (id="${existingDoc.doc_id}", v${existingDoc.current}, title="${existingDoc.title}"):\n${existingDoc.html}\n\n`
      : resolvedTemplateHtml
      ? `SELECTED TEMPLATE HTML BASE:\n${resolvedTemplateHtml}\n\n`
      : "";

    const promptText =
      `CONVERSATION HISTORY:\n${historyLines}\n\n` +
      (digest ? `${digest}\n\n` : "") +
      fullDocContext +
      `TEACHER REQUEST WITH ATTACHMENTS: ${text || "Read the attached page(s)/PDF carefully and build or update a clean printable A4 digital document matching it."}\n` +
      (regenerate ? "\n(Retry requested: create a cleaner, improved alternative version.)\n" : "");

    const ocrAi = getGeminiAi();
    const result = await authorOrEditDocumentWorkflow({
      ai: ocrAi,
      smartSelection: ocrChoice,
      thinkingLevel,
      parts: [{ text: promptText }, ...attachmentParts],
      existingDoc,
      useGoogleSearch: capSignals.needsSearch,
      urls: capSignals.urls,
      useCodeExecution: capSignals.needsCode,
      regenerate: Boolean(regenerate),
      templateId: resolvedTemplateId,
      templateBaseHtml: resolvedTemplateHtml,
      templateName: resolvedTemplate?.name,
      noteLabel: text || "OCR Document",
      emit,
    });

    emit({
      type: "skill",
      skill: "read_attachment",
      status: "done",
      summary: "Attached material read",
      ms: result.elapsedMs,
    });

    if (capSignals.needsSearch) {
      groundingUsed = true;
      aggregatedGrounding = result.grounding;
      groundingDegradedReason = result.groundingDegradedReason;
    }

    return finalizeTurnResult({
      session,
      text,
      existingDoc,
      resolvedTemplateId,
      regenerate: Boolean(regenerate),
      artifact: result.artifact,
      fullText: result.fullText,
      elapsedMs: result.elapsedMs,
      stages: [
        {
          stage: "vision_ocr",
          label: "Page reading & digitization",
          ok: true,
          detail: result.artifact ? `${result.artifact.title}` : "Analyzed attachment",
          ms: result.elapsedMs,
        },
      ],
      emittedEvents,
      groundingUsed,
      grounding: aggregatedGrounding,
      groundingDegradedReason,
      codeExec: result.codeExec,
      attachments: { docs: attachDocsCount, pdfs: attachPdfsCount, chars: attachCharsCount },
      toolCallCount: capSignals.needsSearch ? 2 : 1,
      emit,
    });
  }

  // =========================================================================
  // ROUTE B: MINIMAL HARDCODED MAJOR-INFO GUARD (only if 100% zero clues)
  // =========================================================================
  const majorCheck = detectMissingMajorInfo({
    text,
    hasExistingDoc: Boolean(existingDoc),
    hasTemplate: Boolean(resolvedTemplateId || resolvedTemplateHtml),
    hasAttachments,
    historyCount: priorMessagesCount,
    regenerate: Boolean(regenerate),
  });

  if (majorCheck.missing) {
    const clarifyEvent: ComposeToolEvent = {
      type: "clarify_shown",
      questions: majorCheck.questions,
    } as ComposeToolEvent;
    emit({
      type: "clarify",
      questions: majorCheck.questions,
    });
    emit({ type: "token", text: majorCheck.intro, reset: true });
    session.messages.push({
      role: "assistant",
      text: majorCheck.intro,
      meta: {
        tool_events: [clarifyEvent],
      },
    });
    session.updated_at = nowIso();
    return session;
  }

  // =========================================================================
  // ROUTE C: INTELLIGENT HYBRID ORCHESTRATOR (Gemini 4 Hydrogen / 3.1 Lite)
  // =========================================================================
  const smartOrch = selectSmartModel({
    requestedChatModel: model,
    requestedPaperModel: paperModel,
    requestedThinkingLevel: thinkingLevel,
    text: combinedTeacherContext,
    isOcr: false,
    hasAttachments,
    hasExistingDoc: Boolean(existingDoc),
    useSearch: capSignals.needsSearch,
    useCodeExecution: capSignals.needsCode,
    stage: "orchestrate",
  });

  emit({
    type: "skill",
    skill: "orchestrate",
    status: "running",
    detail: "Understanding your request...",
  });

  const orchestrateStart = Date.now();
  const initialUserPrompt =
    `CONVERSATION HISTORY:\n${historyLines}\n\n` +
    (contextBlocks.length ? contextBlocks.join("\n\n") + "\n\n" : "") +
    `LATEST TEACHER REQUEST: ${text || (regenerate ? "Regenerate an improved alternative version of the document." : "Help the teacher.")}`;

  const contents: Content[] = [
    { role: "user", parts: [{ text: initialUserPrompt }, ...attachmentParts] },
  ];

  let groundedBriefContext = "";
  let requestedDocAction:
    | {
        kind: "compose" | "rewrite";
        brief: string;
        title?: string;
        language?: string;
        editMode?: "quick_patch" | "full_rewrite";
        needsWebSearch?: boolean;
        needsCodeVerification?: boolean;
      }
    | null = null;
  let dynamicClarifyPayload: {
    intro: string;
    questions: Array<{ label: string; placeholder: string; options?: string[] }>;
  } | null = null;
  let suggestCamera = false;
  let directReplyText = "";

  // Use pure function calling on Fast-Lite orchestrator; web searches delegate to gemini-2.5-flash-lite via search_web_sources
  const orchestratorTools: Array<Record<string, unknown>> = [
    { functionDeclarations: ORCHESTRATOR_TOOLS },
  ];

  const wantsGroqPaper =
    !isOcrTurn &&
    (isGroqPaperModel(paperModel) ||
      ((!paperModel || paperModel === "auto") && !resolvedGeminiKey && Boolean(resolvedGroqKey)));

  const isDirectCreation =
    !existingDoc &&
    !majorCheck.missing &&
    /\b(make|create|write|prepare|generate|draft|research|exam|paper|test|quiz|worksheet|scheme|syllabus|article|essay|passage|comprehension|summary|bana(?:\s*do|\s*dein|\s*dijiye)?|banao|banayen|tayyar|likho|notes|parcha|percha|sawal)\b|مضمون|پيپر|نوٽس|پرچہ|سبق/i.test(
      text
    );

  const isDirectGroqRevision =
    Boolean(existingDoc) &&
    wantsGroqPaper &&
    !resolvedGeminiKey &&
    Boolean(text) &&
    !/^\s*(explain|what\s+is|why|how|hi|hello|salam|assalam)\b/i.test(text);

  if (isDirectCreation) {
    requestedDocAction = {
      kind: "compose",
      brief: text,
    };
  } else if (isDirectGroqRevision) {
    requestedDocAction = {
      kind: "rewrite",
      brief: text,
      editMode: "full_rewrite",
      needsWebSearch: capSignals.needsSearch,
      needsCodeVerification: capSignals.needsCode,
    };
  } else {
    const orchAi = getGeminiAi();
    for (let step = 0; step < 3; step++) {
      const orchConfig = buildSmartConfig(smartOrch, {
        systemInstruction: ORCHESTRATOR_SYSTEM_PROMPT,
        tools: orchestratorTools,
      });

      const resp = await generateWithModelFallback(
        orchAi,
        smartOrch.model,
      {
        contents,
        config: orchConfig as Parameters<typeof orchAi.models.generateContent>[0]["config"],
      },
      smartOrch.fallbackChain,
      {
        timeoutMs: 60000,
        allowToolStripOn400: true,
        stage: "orchestrate",
        complexity: smartOrch.complexity,
        requestedThinkingLevel: thinkingLevel,
      }
    );

    const candidate = resp.candidates?.[0] as Record<string, unknown> | undefined;
    const candidateContent = candidate?.content as Content | undefined;
    const modelParts = (candidateContent?.parts || []) as Array<Record<string, unknown>>;

    for (const p of modelParts) {
      if (p?.thought && typeof p.text === "string" && p.text) {
        emit({ type: "thinking", text: p.text });
      }
    }

    // Collect any native Google Search / URL Context / Code Execution invocations from this step
    if (candidate?.groundingMetadata || candidate?.urlContextMetadata) {
      const stepGrounding = extractGroundingDetails(
        candidate.groundingMetadata ? [candidate.groundingMetadata as Record<string, unknown>] : [],
        text,
        candidate.urlContextMetadata ? [candidate.urlContextMetadata as Record<string, unknown>] : []
      );
      if (stepGrounding.queries.length > 0 || stepGrounding.citations.length > 0) {
        groundingUsed = true;
        aggregatedGrounding = {
          queries: Array.from(new Set([...aggregatedGrounding.queries, ...stepGrounding.queries])),
          citations: [...aggregatedGrounding.citations, ...stepGrounding.citations].slice(0, 12),
          supportsCount: aggregatedGrounding.supportsCount + stepGrounding.supportsCount,
        };
      }
    }

    const stepCode = extractCodeExecutionDetails(modelParts);
    if (stepCode.ran) {
      aggregatedCodeExec = {
        ran: true,
        ok: aggregatedCodeExec.ok && stepCode.ok,
        blocksCount: aggregatedCodeExec.blocksCount + stepCode.blocksCount,
        languages: Array.from(new Set([...aggregatedCodeExec.languages, ...stepCode.languages])),
        codeSnippet: [aggregatedCodeExec.codeSnippet, stepCode.codeSnippet]
          .filter(Boolean)
          .join("\n")
          .slice(0, 1200),
        output: [aggregatedCodeExec.output, stepCode.output]
          .filter(Boolean)
          .join("\n")
          .slice(0, 1200),
      };
    }

    // Preserve exact candidate.content on history (preserves thoughtSignature + server tool calls)
    if (candidateContent) {
      contents.push(candidateContent);
    }

    const calls = resp.functionCalls || [];
    if (!calls.length) {
      directReplyText = (resp.text || "").trim();
      break;
    }

    const fnResponseParts: Part[] = [];
    let stopOrchestratorLoop = false;

    for (const call of calls) {
      toolCallCount++;
      const fnName = call.name || "";
      const args = (call.args && typeof call.args === "object" ? call.args : {}) as Record<
        string,
        unknown
      >;

      if (fnName === "save_intake") {
        if (!session.intake) session.intake = emptyIntake();
        const changed: Record<string, string> = {};
        for (const key of [
          "class_or_grade",
          "subject_name",
          "exam_type",
          "total_marks",
          "duration",
          "question_style",
          "question_count",
          "topics",
          "school_name",
        ] as const) {
          const val = typeof args[key] === "string" ? args[key].trim() : "";
          if (val) {
            session.intake[key] = val;
            changed[key] = val;
          }
        }
        if (Object.keys(changed).length > 0) {
          emit({ type: "intake", fields: changed });
          emittedEvents.push({ type: "intake_saved", fields: changed });
        }
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: { ok: true, saved: changed },
          },
        });
      } else if (fnName === "ask_missing_info") {
        const rawQs = Array.isArray(args.questions) ? args.questions : [];
        const cleanQs = rawQs
          .map((q) => {
            const obj = (q && typeof q === "object" ? q : {}) as Record<string, unknown>;
            const opts = Array.isArray(obj.options)
              ? obj.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 6)
              : undefined;
            return {
              label: String(obj.label || "").trim(),
              placeholder: String(obj.placeholder || "Yahan likhein…").trim(),
              ...(opts && opts.length ? { options: opts } : {}),
            };
          })
          .filter((q) => q.label.length > 0)
          .slice(0, 3);

        if (cleanQs.length > 0) {
          dynamicClarifyPayload = {
            intro: String(
              args.intro || "Behtar tayyari ke liye yeh mukhtasar details bata dein:"
            ).trim(),
            questions: cleanQs,
          };
          stopOrchestratorLoop = true;
        }
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: { ok: true, shown: cleanQs.length },
          },
        });
      } else if (fnName === "recall_past_paper") {
        const query = String(args.query || text || "").trim();
        const recalled = searchDeviceLibrary(memoryIndex || [], query);
        emittedEvents.push(recalled);
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: {
              ok: true,
              found: recalled.found,
              title: recalled.artifact?.title || recalled.chat_title || null,
            },
          },
        });
      } else if (fnName === "open_camera") {
        suggestCamera = true;
        emittedEvents.push({ type: "camera_opened" });
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: { ok: true, camera_chip_shown: true },
          },
        });
      } else if (fnName === "search_web_sources") {
        const q = String(args.query || text || "").trim();
        emit({
          type: "skill",
          skill: "web_search",
          status: "running",
          detail: `Searching web: "${q.slice(0, 60)}"`,
        });
        const sr = await runSearchGroundingWorkflow(orchAi, {
          query: q,
          urls: capSignals.urls,
          contextHint: digest || undefined,
          requestedChatModel: model,
          requestedPaperModel: paperModel,
          thinkingLevel,
          allowDegrade: true,
        });
        groundingUsed = true;
        searchMsTotal += sr.elapsedMs;
        if (sr.ok) {
          aggregatedGrounding = {
            queries: Array.from(new Set([...aggregatedGrounding.queries, ...sr.grounding.queries])),
            citations: [...aggregatedGrounding.citations, ...sr.grounding.citations].slice(0, 12),
            supportsCount: aggregatedGrounding.supportsCount + sr.grounding.supportsCount,
          };
          groundedBriefContext += `\nVERIFIED WEB SUMMARY (${q}):\n${sr.text}\n`;
        } else {
          groundingDegradedReason = sr.degradedReason;
        }
        const sCount = sr.grounding.citations.length;
        emit({
          type: "skill",
          skill: "web_search",
          status: "done",
          summary: sr.ok ? `${sCount} source${sCount === 1 ? "" : "s"} found` : "Using syllabus knowledge",
          ms: sr.elapsedMs,
        });
        stages.push({
          stage: "grounding",
          label: "Web search",
          ok: sr.ok,
          detail: sr.ok
            ? sCount > 0
              ? `${sCount} sources found`
              : "Checked web resources"
            : sr.degradedReason || "Continuing with syllabus guide",
          ms: sr.elapsedMs,
        });
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: sr.ok
              ? {
                  ok: true,
                  summary: sr.text.slice(0, 3000),
                  sources: sr.grounding.citations.slice(0, 6),
                }
              : {
                  ok: false,
                  fallback_to_model_knowledge: true,
                  note: "Web search unavailable cleanly right now; proceed using verified general knowledge.",
                },
          },
        });
      } else if (fnName === "scrape_url_or_gdrive_pdf") {
        const targetUrl = String(args.url || "").trim();
        const focus = args.focus ? String(args.focus).trim() : undefined;
        emit({
          type: "skill",
          skill: "python_scraper",
          status: "running",
          detail: `Python downloading/reading: ${targetUrl.slice(0, 60)}`,
        });
        const srUrl = await fetchUrlOrGdrivePdf(targetUrl, {
          ai: orchAi,
          focusPrompt: focus,
          followPdf: true,
          thinkingLevel,
        });
        const extracted =
          srUrl.attached_pdf?.text || srUrl.vision_summary || srUrl.text || "";
        if (srUrl.ok && extracted) {
          groundedBriefContext += `\nSCRAPED SOURCE (${srUrl.title || targetUrl}):\n${extracted.slice(0, 4500)}\n`;
          aggregatedGrounding = {
            queries: aggregatedGrounding.queries,
            citations: [
              ...aggregatedGrounding.citations,
              { title: srUrl.title || targetUrl, url: targetUrl, via: "python_scraper" },
            ].slice(0, 15),
            supportsCount: aggregatedGrounding.supportsCount + 1,
          };
          groundingUsed = true;
        }
        emit({
          type: "skill",
          skill: "python_scraper",
          status: "done",
          summary: srUrl.ok ? `Extracted ${extracted.length} chars` : "Download skipped",
        });
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: srUrl.ok
              ? {
                  ok: true,
                  kind: srUrl.kind,
                  title: srUrl.title,
                  extracted_text: extracted.slice(0, 4000),
                  discovered_pdfs: srUrl.discovered_pdfs || [],
                  discovered_gdrive: srUrl.discovered_gdrive || [],
                }
              : { ok: false, error: srUrl.error || "Could not fetch URL" },
          },
        });
      } else if (fnName === "compose_a4_document" || fnName === "rewrite_a4_html") {
        const isRewrite = fnName === "rewrite_a4_html" && Boolean(existingDoc);
        requestedDocAction = {
          kind: isRewrite ? "rewrite" : "compose",
          brief: String(args.brief || combinedTeacherContext || text || "").trim(),
          title: args.title ? String(args.title).trim() : undefined,
          language: args.language ? String(args.language).trim() : undefined,
          editMode: isRewrite
            ? args.edit_mode === "full_rewrite"
              ? "full_rewrite"
              : "quick_patch"
            : undefined,
          needsWebSearch: Boolean(args.needs_web_search),
          needsCodeVerification: Boolean(args.needs_code_verification),
        };
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: { ok: true, queued: true },
          },
        });
        stopOrchestratorLoop = true;
      } else {
        fnResponseParts.push({
          functionResponse: {
            id: call.id,
            name: fnName,
            response: { ok: false, error: `Unknown tool: ${fnName}` },
          },
        });
      }
    }

    if (stopOrchestratorLoop) break;
    contents.push({ role: "user", parts: fnResponseParts });
  }
}

  stages.unshift({
    stage: "orchestrate",
    label: "Planning your request",
    ok: true,
    detail: requestedDocAction
      ? requestedDocAction.kind === "rewrite"
        ? "Updating document"
        : "Preparing document"
      : dynamicClarifyPayload
      ? "Checking details"
      : "Prepared reply",
    ms: Date.now() - orchestrateStart,
  });

  emit({
    type: "skill",
    skill: "orchestrate",
    status: "done",
    summary: "Plan ready",
    ms: Date.now() - orchestrateStart,
  });

  // Dynamic AI Clarification branch (renders interactively in ClarifyCard)
  if (dynamicClarifyPayload && !requestedDocAction) {
    const clarifyEvent: ComposeToolEvent = {
      type: "clarify_shown",
      questions: dynamicClarifyPayload.questions,
    } as ComposeToolEvent;

    emit({
      type: "clarify",
      questions: dynamicClarifyPayload.questions,
    });
    emit({ type: "token", text: dynamicClarifyPayload.intro, reset: true });

    session.messages.push({
      role: "assistant",
      text: dynamicClarifyPayload.intro,
      meta: {
        ...(suggestCamera ? { suggest_camera: true } : {}),
        tool_events: [...emittedEvents, clarifyEvent],
        function_calling: true,
        function_calls: toolCallCount,
      },
    });
    session.updated_at = nowIso();
    return session;
  }

  const isCreationTask =
    requestedDocAction?.kind === "compose" ||
    (!existingDoc &&
      !dynamicClarifyPayload &&
      /\b(make|create|write|prepare|generate|draft|research|exam|paper|test|quiz|worksheet|scheme|syllabus|article|essay|passage|comprehension|summary|bana(?:\s*do|\s*dein|\s*dijiye)?|banao|banayen|tayyar|likho|notes|parcha|percha|sawal)\b|مضمون|پيپر|نوٽس|پرچہ|سبق/i.test(
        text
      ));

  const primaryBrief = (requestedDocAction?.brief || text || "").trim();
  const extraTeacherContext =
    combinedTeacherContext && combinedTeacherContext !== primaryBrief ? combinedTeacherContext : "";
  const fullCreationBrief = [primaryBrief, extraTeacherContext, groundedBriefContext]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 6000);

  // =========================================================================
  // CREATION PIPELINE: GROQ GPT-OSS 120B (BYOK) OR GEMINI 4 HYDROGEN
  // =========================================================================
  if (isCreationTask) {
    emit({
      type: "skill",
      skill: "research_data",
      status: "running",
      detail: wantsGroqPaper
        ? `Running Groq ${GROQ_PAPER_MODEL} web search, code check & A4 layout...`
        : "Running Gemini 4 Hydrogen web research (22+ searches), code verification & A4 layout...",
    });

    const canonicalScheme = matchCanonicalBoardScheme(primaryBrief || fullCreationBrief);

    const unifiedResult = wantsGroqPaper
      ? await generateGroqResearchedDocument({
          apiKey: resolvedGroqKey,
          thinkingLevel,
          taskPrompt: primaryBrief || fullCreationBrief,
          combinedTeacherContext: [extraTeacherContext, groundedBriefContext]
            .filter(Boolean)
            .join("\n\n"),
          canonicalScheme,
          language:
            canonicalScheme?.language ||
            requestedDocAction?.language ||
            session.language,
          existingDoc: null,
          templateId: resolvedTemplateId,
          templateBaseHtml: resolvedTemplateHtml,
          templateName: resolvedTemplate?.name,
          regenerate,
          emit,
        })
      : await generateUnifiedResearchedDocument({
          ai: getGeminiAi(),
          model: paperModel,
          thinkingLevel,
          taskPrompt: primaryBrief || fullCreationBrief,
          combinedTeacherContext: [extraTeacherContext, groundedBriefContext]
            .filter(Boolean)
            .join("\n\n"),
          canonicalScheme,
          language:
            canonicalScheme?.language ||
            requestedDocAction?.language ||
            session.language,
          existingDoc: null,
          templateId: resolvedTemplateId,
          templateBaseHtml: resolvedTemplateHtml,
          templateName: resolvedTemplate?.name,
          regenerate,
          emit,
        });

    groundingUsed =
      unifiedResult.grounding.citations.length > 0 || unifiedResult.grounding.queries.length > 0;
    aggregatedGrounding = unifiedResult.grounding;
    if (unifiedResult.codeExec.ran) {
      aggregatedCodeExec = unifiedResult.codeExec;
    }

    session.document = unifiedResult.doc;
    session.paper = null;
    if (unifiedResult.doc.title && (session.title === "New paper" || session.title === "Nayi chat")) {
      session.title = unifiedResult.doc.title.slice(0, 120);
    }

    emit({
      type: "skill",
      skill: "author_document",
      status: "done",
      summary: `${unifiedResult.audit.pages} A4 ${unifiedResult.audit.pages === 1 ? "page" : "pages"} ready`,
      ms: unifiedResult.elapsedMs,
    });
    emit({ type: "paper", paper: null, document: unifiedResult.doc });

    const docEvent: ComposeToolEvent = {
      type: "document_created",
      doc_id: unifiedResult.doc.doc_id,
      version: unifiedResult.doc.current,
      title: unifiedResult.doc.title,
      pages: unifiedResult.audit.pages,
      origin: "author",
    };

    const minSourcesRequired = wantsGroqPaper ? 1 : 5;
    const researchStageOk = wantsGroqPaper
      ? unifiedResult.grounding.queries.length > 0 || unifiedResult.grounding.citations.length > 0
      : unifiedResult.grounding.citations.length >= 5 &&
        (unifiedResult.grounding.queries.length > 0 || unifiedResult.grounding.citations.length > 0);
    const creationStages: PipelineStageInput[] = [
      {
        stage: "grounding",
        label: wantsGroqPaper ? "Groq browser search & sources" : "Web search & syllabus research",
        ok: researchStageOk || wantsGroqPaper,
        detail: `${unifiedResult.grounding.queries.length} searches · ${unifiedResult.grounding.citations.length} verified sources`,
        ms: unifiedResult.elapsedMs,
      },
      ...(unifiedResult.codeExec.ran
        ? [
            {
              stage: "code_execution",
              label: "Python verification",
              ok: unifiedResult.codeExec.ok,
              detail: unifiedResult.codeExec.output
                ? unifiedResult.codeExec.output.slice(0, 120)
                : `${unifiedResult.codeExec.blocksCount} script(s) executed`,
              ms: unifiedResult.elapsedMs,
            },
          ]
        : []),
      {
        stage: "author",
        label: "Printable A4 layout ready",
        ok: unifiedResult.audit.ok,
        detail: `${unifiedResult.audit.pages} ${unifiedResult.audit.pages === 1 ? "page" : "pages"} · ${unifiedResult.modelUsed}`,
        ms: unifiedResult.elapsedMs,
      },
    ];

    const researchEvents = buildResearchToolEvents({
      groundingUsed,
      grounding: aggregatedGrounding,
      minSourcesRequired,
      queryLabel: text || unifiedResult.doc.title,
      codeExec: aggregatedCodeExec,
      audit: unifiedResult.audit,
      attachments:
        attachDocsCount > 0 || attachPdfsCount > 0
          ? { docs: attachDocsCount, pdfs: attachPdfsCount, chars: attachCharsCount }
          : undefined,
      stages: creationStages,
    });

    const allEvents = [...emittedEvents, docEvent, ...researchEvents];

    session.messages.push({
      role: "assistant",
      text: unifiedResult.fullText,
      meta: {
        ...(suggestCamera ? { suggest_camera: true } : {}),
        tool_events: allEvents,
        function_calling: true,
        function_calls: Math.max(1, toolCallCount),
      },
    });

    learnFromTurn(session.institution_id, text, unifiedResult.doc, resolvedTemplateId);
    session.updated_at = nowIso();
    return session;
  }

  // Single-request HTML Rewrite branch (web search runs inline inside the same request)
  if (requestedDocAction && requestedDocAction.kind === "rewrite" && existingDoc) {
    if (wantsGroqPaper) {
      emit({
        type: "skill",
        skill: "edit_document",
        status: "running",
        detail: `Updating paper via Groq ${GROQ_PAPER_MODEL}...`,
      });
      const canonicalScheme = matchCanonicalBoardScheme(requestedDocAction.brief || text);
      const rewritten = await generateGroqResearchedDocument({
        apiKey: resolvedGroqKey,
        thinkingLevel,
        taskPrompt: requestedDocAction.brief || text,
        combinedTeacherContext: groundedBriefContext,
        canonicalScheme,
        language:
          requestedDocAction.language ||
          existingDoc.language ||
          session.language,
        existingDoc,
        templateId: resolvedTemplateId,
        templateBaseHtml: resolvedTemplateHtml,
        templateName: resolvedTemplate?.name,
        regenerate: Boolean(regenerate),
        emit,
      });
      groundingUsed =
        rewritten.grounding.citations.length > 0 || rewritten.grounding.queries.length > 0;
      aggregatedGrounding = rewritten.grounding;
      if (rewritten.codeExec.ran) {
        aggregatedCodeExec = rewritten.codeExec;
      }
      session.document = rewritten.doc;
      session.paper = null;
      if (rewritten.doc.title && (session.title === "New paper" || session.title === "Nayi chat")) {
        session.title = rewritten.doc.title.slice(0, 120);
      }

      stages.push({
        stage: "edit",
        label: "Updated printable paper",
        ok: true,
        detail: `${rewritten.audit.pages} ${rewritten.audit.pages === 1 ? "page" : "pages"} · v${rewritten.doc.current} · ${rewritten.modelUsed}`,
        ms: rewritten.elapsedMs,
      });
      stages.push({
        stage: "audit",
        label: "Page & marks check",
        ok: rewritten.audit.ok,
        detail: rewritten.audit.detail,
      });

      const docEvent: ComposeToolEvent = {
        type: "document_edited",
        doc_id: rewritten.doc.doc_id,
        version: rewritten.doc.current,
        title: rewritten.doc.title,
        pages: rewritten.audit.pages,
        origin: "author",
      };
      const researchEvents = buildResearchToolEvents({
        groundingUsed,
        grounding: aggregatedGrounding,
        minSourcesRequired: 1,
        queryLabel: text || rewritten.doc.title,
        codeExec: aggregatedCodeExec,
        audit: rewritten.audit,
        attachments:
          attachDocsCount > 0 || attachPdfsCount > 0
            ? { docs: attachDocsCount, pdfs: attachPdfsCount, chars: attachCharsCount }
            : undefined,
        stages,
      });
      const allEvents = [...emittedEvents, docEvent, ...researchEvents];

      emit({
        type: "skill",
        skill: "edit_document",
        status: "done",
        summary: `${rewritten.audit.pages} A4 ${rewritten.audit.pages === 1 ? "page" : "pages"} · v${rewritten.doc.current}`,
        ms: rewritten.elapsedMs,
      });
      emit({ type: "paper", paper: null, document: rewritten.doc });
      emit({ type: "token", text: rewritten.fullText, reset: true });

      session.messages.push({
        role: "assistant",
        text: rewritten.fullText,
        meta: {
          ...(suggestCamera ? { suggest_camera: true } : {}),
          tool_events: allEvents,
          function_calling: true,
          function_calls: Math.max(1, toolCallCount),
        },
      });
      learnFromTurn(session.institution_id, text, rewritten.doc, resolvedTemplateId);
      session.updated_at = nowIso();
      return session;
    }

    const rewriteAi = getGeminiAi();
    const inlineSearch = Boolean(
      (requestedDocAction.needsWebSearch || capSignals.needsSearch) && !groundedBriefContext
    );
    const isQuickPatch = requestedDocAction.editMode !== "full_rewrite";
    const authorChoice = selectSmartModel({
      requestedChatModel: model,
      requestedPaperModel: paperModel,
      requestedThinkingLevel: thinkingLevel,
      text: isQuickPatch ? text : `${text} ${requestedDocAction.brief}`,
      language: existingDoc.language || session.language,
      isOcr: false,
      hasAttachments,
      hasExistingDoc: true,
      useSearch: inlineSearch,
      useCodeExecution: Boolean(requestedDocAction.needsCodeVerification),
      stage: isQuickPatch ? "quick_edit" : "author",
    });

    emit({
      type: "skill",
      skill: "edit_document",
      status: "running",
      detail: inlineSearch ? "Researching & updating document..." : "Updating your document...",
    });

    const fullDocContext = `ACTIVE FULL HTML DOCUMENT (id="${existingDoc.doc_id}", v${existingDoc.current}, title="${existingDoc.title}"):\n${existingDoc.html}\n\n`;

    const authorPrompt =
      `CONVERSATION HISTORY:\n${historyLines}\n\n` +
      fullDocContext +
      (groundedBriefContext ? `VERIFIED REFERENCES:\n${groundedBriefContext}\n\n` : "") +
      `REWRITE BRIEF: ${requestedDocAction.brief}\n` +
      (inlineSearch ? "Use Google Search inline during this pass to verify facts and cite real sources.\n" : "") +
      `Output the complete printable A4 HTML inside <document_artifact id="${existingDoc.doc_id}" title="${requestedDocAction.title || existingDoc.title}">...</document_artifact> plus one short confirming sentence.`;

    const authored = await authorOrEditDocumentWorkflow({
      ai: rewriteAi,
      smartSelection: authorChoice,
      thinkingLevel,
      parts: [{ text: authorPrompt }, ...attachmentParts],
      existingDoc,
      useGoogleSearch: inlineSearch,
      urls: capSignals.urls,
      useCodeExecution: Boolean(requestedDocAction.needsCodeVerification),
      editMode: requestedDocAction.editMode,
      regenerate: Boolean(regenerate),
      templateId: resolvedTemplateId,
      templateBaseHtml: resolvedTemplateHtml,
      templateName: resolvedTemplate?.name,
      noteLabel: text || "Updated draft",
      emit,
    });

    if (inlineSearch || authored.grounding.citations.length > 0 || authored.grounding.queries.length > 0) {
      groundingUsed = true;
      aggregatedGrounding = {
        queries: Array.from(new Set([...aggregatedGrounding.queries, ...authored.grounding.queries])),
        citations: [...aggregatedGrounding.citations, ...authored.grounding.citations].slice(0, 12),
        supportsCount: aggregatedGrounding.supportsCount + authored.grounding.supportsCount,
      };
      if (authored.groundingDegradedReason) groundingDegradedReason = authored.groundingDegradedReason;
    }

    return finalizeTurnResult({
      session,
      text,
      existingDoc,
      resolvedTemplateId,
      regenerate: Boolean(regenerate),
      artifact: authored.artifact,
      fullText: authored.fullText,
      elapsedMs: authored.elapsedMs,
      stages,
      emittedEvents,
      groundingUsed,
      grounding: aggregatedGrounding,
      groundingDegradedReason,
      codeExec: authored.codeExec.ran ? authored.codeExec : aggregatedCodeExec,
      attachments:
        attachDocsCount > 0 || attachPdfsCount > 0
          ? { docs: attachDocsCount, pdfs: attachPdfsCount, chars: attachCharsCount }
          : undefined,
      toolCallCount: Math.max(1, toolCallCount),
      suggestCamera,
      emit,
    });
  }

  // Conversational / recall / grounded Q&A reply
  const finalReply = directReplyText || "Ji — batayein is par aur kya kaam karna hai?";
  stages.push({
    stage: "reply",
    label: groundingUsed ? "Web search response" : "Assistant reply",
    ok: true,
    ms: Math.max(1, Date.now() - orchestrateStart - searchMsTotal),
  });

  const researchEvents = buildResearchToolEvents({
    groundingUsed,
    grounding: aggregatedGrounding,
    groundingDegradedReason,
    queryLabel: text,
    codeExec: aggregatedCodeExec,
    audit: null,
    attachments:
      attachDocsCount > 0 || attachPdfsCount > 0
        ? { docs: attachDocsCount, pdfs: attachPdfsCount, chars: attachCharsCount }
        : undefined,
    stages,
  });

  const allEvents = [...emittedEvents, ...researchEvents];
  emit({ type: "token", text: finalReply, reset: true });

  session.messages.push({
    role: "assistant",
    text: finalReply,
    meta: {
      ...(suggestCamera ? { suggest_camera: true } : {}),
      ...(allEvents.length ? { tool_events: allEvents } : {}),
      function_calling: true,
      function_calls: toolCallCount,
    },
  });
  session.updated_at = nowIso();
  return session;
}

function finalizeTurnResult(opts: {
  session: ServerComposeSession;
  text: string;
  existingDoc: DocumentArtifact | null;
  resolvedTemplateId: string;
  regenerate: boolean;
  artifact: { docId: string; title: string; html: string; cleanReply: string } | null;
  fullText: string;
  elapsedMs: number;
  stages: PipelineStageInput[];
  emittedEvents: ComposeToolEvent[];
  groundingUsed: boolean;
  grounding: GroundingSummary;
  groundingDegradedReason?: string;
  codeExec?: CodeExecutionSummary | null;
  attachments?: { docs: number; pdfs: number; chars: number };
  toolCallCount: number;
  suggestCamera?: boolean;
  emit: (ev: SkillEvent) => void;
}): ServerComposeSession {
  const {
    session,
    text,
    existingDoc,
    resolvedTemplateId,
    regenerate,
    artifact,
    fullText,
    elapsedMs,
    stages,
    emittedEvents,
    groundingUsed,
    grounding,
    groundingDegradedReason,
    codeExec,
    attachments,
    toolCallCount,
    suggestCamera,
    emit,
  } = opts;

  const skillName = existingDoc ? "edit_document" : "author_document";

  if (artifact) {
    const { doc, audit } = buildNextDocumentArtifact({
      existingDoc,
      docId: artifact.docId,
      title: artifact.title,
      html: artifact.html,
      templateId: resolvedTemplateId,
      note: existingDoc ? text || "Updated" : "Initial draft",
      origin: regenerate ? "regenerate" : "author",
    });
    if (grounding.citations.length > 0) {
      doc.citations = grounding.citations.slice(0, 12);
    } else if (existingDoc?.citations?.length) {
      doc.citations = existingDoc.citations;
    }
    if (grounding.queries.length > 0) {
      doc.search_queries = grounding.queries.slice(0, 6);
    }

    session.document = doc;
    session.paper = null;
    if (doc.title && (session.title === "New paper" || session.title === "Nayi chat")) {
      session.title = doc.title.slice(0, 120);
    }

    stages.push({
      stage: existingDoc ? "edit" : "author",
      label: existingDoc ? "Updated printable paper" : "Created printable paper",
      ok: true,
      detail: `${audit.pages} ${audit.pages === 1 ? "page" : "pages"} · v${doc.current}`,
      ms: elapsedMs,
    });
    stages.push({
      stage: "audit",
      label: "Page & marks check",
      ok: audit.ok,
      detail: audit.detail,
    });

    const docEvent: ComposeToolEvent = {
      type: existingDoc ? "document_edited" : "document_created",
      doc_id: doc.doc_id,
      version: doc.current,
      title: doc.title,
      pages: audit.pages,
      origin: "author",
    };

    const researchEvents = buildResearchToolEvents({
      groundingUsed,
      grounding,
      groundingDegradedReason,
      queryLabel: text || doc.title,
      codeExec,
      audit,
      attachments,
      stages,
    });

    const allEvents = [...emittedEvents, docEvent, ...researchEvents];

    emit({
      type: "skill",
      skill: skillName,
      status: "done",
      summary: `${audit.pages} A4 ${audit.pages === 1 ? "page" : "pages"} · v${doc.current}`,
      ms: elapsedMs,
    });
    emit({ type: "paper", paper: null, document: doc });
    emit({ type: "token", text: artifact.cleanReply, reset: true });

    session.messages.push({
      role: "assistant",
      text: artifact.cleanReply,
      meta: {
        ...(suggestCamera ? { suggest_camera: true } : {}),
        tool_events: allEvents,
        function_calling: true,
        function_calls: toolCallCount,
      },
    });

    learnFromTurn(session.institution_id, text, doc, resolvedTemplateId);
  } else {
    const reply = fullText.trim() || "Ji — batayein aur kya madad chahiye?";
    stages.push({
      stage: "reply",
      label: groundingUsed ? "Search-grounded response" : "Conversational reply",
      ok: true,
      ms: elapsedMs,
    });

    const researchEvents = buildResearchToolEvents({
      groundingUsed,
      grounding,
      groundingDegradedReason,
      queryLabel: text,
      codeExec,
      audit: null,
      attachments,
      stages,
    });

    const allEvents = [...emittedEvents, ...researchEvents];

    emit({ type: "skill", skill: skillName, status: "done", summary: "Replied", ms: elapsedMs });
    emit({ type: "token", text: reply, reset: true });
    session.messages.push({
      role: "assistant",
      text: reply,
      meta: {
        ...(suggestCamera ? { suggest_camera: true } : {}),
        ...(allEvents.length ? { tool_events: allEvents } : {}),
        function_calling: true,
        function_calls: toolCallCount,
      },
    });
  }

  session.updated_at = nowIso();
  return session;
}
