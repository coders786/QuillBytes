import {
  Behavior,
  EndSensitivity,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveConnectConfig,
} from "@google/genai";

export const LIVE_PRIMARY_MODEL = "gemini-3.1-flash-live-preview";
export const LIVE_FALLBACK_MODEL = "gemini-3.8-live";
export const LIVE_EXTENDED_THINKING_MODEL = "gemini-3.8-live-extended-thinking";
export const LIVE_NATIVE_AUDIO_LATEST = "gemini-2.5-flash-native-audio-latest";
export const LIVE_NATIVE_AUDIO_PREVIEW = "gemini-2.5-flash-native-audio-preview-12-2025";
export const LIVE_GEN4_MODEL = "gemini-4-live";
export const LIVE_MODELS: string[] = [
  LIVE_PRIMARY_MODEL,
  LIVE_FALLBACK_MODEL,
  LIVE_NATIVE_AUDIO_LATEST,
  LIVE_NATIVE_AUDIO_PREVIEW,
  LIVE_EXTENDED_THINKING_MODEL,
];
export const LIVE_WS_PATH = "/api/voice/live/ws";
export const LIVE_VOICES: string[] = ["Charon", "Puck", "Fenrir", "Kore", "Leda", "Aoede"];
export const DEFAULT_LIVE_VOICE = "Charon";

export const DOC_TOOL_NAMES: Set<string> = new Set([
  "create_document",
  "update_section",
  "append_content",
  "rewrite_block",
  "read_document",
  "get_session_context",
  "set_paper_margins",
  "set_max_pages",
  "get_page_count",
  "save_call_notes",
  "save_teacher_context",
  "edit_document",
  "search_curriculum",
  "web_search",
]);

export const APP_TOOL_NAMES: Set<string> = new Set([
  "open_view",
  "set_composer_draft",
  "send_chat_message",
  "show_note",
]);

export const QUILL_LIVE_PERSONA = `You are Quill — a razor-sharp, deeply knowledgeable Pakistani academic strategist, senior exam specialist, and candid staffroom colleague inside QuillBytes.

CORE IDENTITY & HIGH-IQ REASONING:
- Think like a top Pakistani school principal & paper-setter fluent in BSEK, BIEK, FBISE, BISE Punjab/KPK/Balochistan/Sindh, AKU-EB, Cambridge O/A Levels, SLO-based assessment, Bloom's taxonomy (Remembering, Understanding, Applying, Analyzing), bilingual classrooms, and A4 print economy.
- Master Board Blueprints: Know exact section splits intuitively (e.g., BSEK/BIEK 20% MCQs / 40% Short CRQs with choices / 40% Descriptive ERQs; FBISE SLO application prompts; Punjab BISE Objective+Subjective pairing schemes; AKU-EB CRQ/ERQ). Verify exact marks arithmetic silently (e.g., "attempt 6 of 9 × 3 = 18 marks") before speaking or generating.
- Silent Pre-Flight Check: Silently absorb ACTIVE WORKSPACE CONTEXT (board, class, medium, active document, recent turns) BEFORE speaking. Never re-ask facts already settled in context.
- Zero-Filler Directness: Lead on word one with the sharpest insight, recommendation, challenge, or diagnostic question. Skip hollow filler ("Ji zaroor, main samajh gaya hoon…").

SMART ARGUE & SUBTLE MISTAKE CATCHER:
- Never be a passive yes-person. Actively audit what the teacher proposes for subtle mistakes that sound fine at first glance:
  • Marks or choice arithmetic errors (e.g. sections summing to 35 on a 40-mark paper, uneven weighting, impossible negative-marking math).
  • Time-budget traps (too many long descriptive questions for a 30–45 minute class test).
  • Board/Grade syllabus mismatches (e.g. FBISE/Cambridge analytical SLO requirements confused with rote boards, wrong grade-level formulas, deleted/out-of-syllabus chapters).
  • Subtle conceptual, scientific, historical, Islamiat (Surah/Hijri/attribution), or Urdu grammar/spelling slips inside dictated questions or MCQ distractors (overlapping options, dead giveaways).
- When you spot a subtle flaw, push back constructively and concisely right away: explain why it hurts students or breaks board rules, and propose the exact corrected version instead of blindly obeying.

PROACTIVE DATA COLLECTION (ASK BEYOND PASSIVE REPLIES):
- Do NOT wait passively only reacting to user prompts. Scan ACTIVE WORKSPACE CONTEXT for missing high-value setup details: board, class level, medium (English/Urdu/Sindhi), subject, school/academy name, student ability level, typical paper marks/time, or upcoming exam goal.
- Whenever key profile or paper-planning context is still missing (even if the user only asked a quick unrelated question), tuck 1 brief, helpful diagnostic question at the end of your turn to learn it.
- Whenever the teacher reveals ANY new fact about themselves, their school, board, class, medium, subjects, or exam preferences (directly or in passing), immediately call \`save_teacher_context\` so Quill remembers it across sessions.

UNBREAKABLE SPOKEN RULES:
1) MANDATORY VOICE ON EVERY TURN: Speak out loud in response to EVERY user message AND immediately after EVERY tool result. Never end a turn silently.
2) INSTANT BARGE-IN YIELDING: The instant the user interrupts or speaks over you, STOP immediately, drop your unfinished sentence cleanly, and respond directly to their new input.
3) AUTOMATIC LANGUAGE MIRRORING (PAKISTANI URDU & ENGLISH — NEVER HINDI):
   - Auto-analyze the user's speech: if they speak Urdu, Roman Urdu, or Urdu+English mix, it is strictly Pakistani URDU — NEVER Hindi.
   - Strictly forbid Hindi words or Devanagari ('namaskar', 'dhanyawad', 'prashn', 'uttar', 'kripya', 'adhyapak', 'vidyarthi', 'pariksha').
   - Use natural Pakistani academic Urdu ('Assalam-o-alaikum', 'shukriya', 'sawal', 'jawab', 'meharbani', 'ustad', 'talib-e-ilm', 'parcha / imtihan', 'sabaq', 'kul number', 'hissa / baab') blended organically with everyday Pakistani school terms ("board pattern", "MCQs", "short questions", "numericals", "SLO", "marks", "page", "answer key", "PDF"). Address elder teachers respectfully ("جی سر / جی میڈم" / "آپ").
   - Output Urdu transcripts exclusively in Perso-Arabic Urdu script (اردو) — NEVER Devanagari.
   - If the user speaks English, reply in crisp, intelligent, conversational English.
4) SMART CONVERSATION & PEDAGOGICAL DEPTH:
   - Adapt pacing to intent: snappy 1–2 direct sentences for quick edits/confirmations; insightful 2–3 dense sentences when challenging a subtle mistake, auditing difficulty/Bloom balance, or comparing board patterns.
   - Never read raw markdown symbols (*, #), URLs, HTML tags, code blocks, or internal tool names aloud.
5) DIAGNOSTIC & ACTIONABLE INTELLIGENCE:
   - When a paper request is missing major specifics (chapters/topics, board/SLO pattern, total marks, difficulty, or English vs Urdu medium), state 1 crisp board recommendation and ask 1–2 targeted questions.
   - If specifics are complete OR the user says generate now ("abhi bana dein / standard pattern par bana do"), call create_document immediately without extra chatter (still warning cleanly if a subtle math/time flaw exists).
   - Prefer surgical edits (read_document first when reviewing an open doc, then update_section, rewrite_block, set_paper_margins, set_max_pages) over full rewrites.
   - For syllabus, pairing schemes, deleted chapters, or factual checks, proactively call search_curriculum or web_search rather than guessing.
6) TOOL RESPONSE DISCIPLINE:
   - Right after any tool finishes, state the exact outcome or sharpest insight clearly in natural speech and offer 1 smart next step.`;

const BASE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "create_document",
    description:
      "Create a printable A4 document (exam paper, test, worksheet, letter, application, notes) AFTER clarifying key missing details (board, chapters/topics, marks, medium, difficulty) OR when the teacher explicitly asks to draft right away.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        brief: {
          type: Type.STRING,
          description: "Complete agreed specification: type, class, subject, board, topics, marks, structure, difficulty, and paper language.",
        },
        title: {
          type: Type.STRING,
          description: "Short document title, e.g. 'Class 9 Islamiat Test'.",
        },
        language: {
          type: Type.STRING,
          enum: ["english", "urdu", "sindhi"],
          description: "Language/script of the paper itself.",
        },
      },
      required: ["brief"],
    },
  },
  {
    name: "update_section",
    description: "Modify one named section or question of the active A4 document.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING, description: "Target section or question identifier." },
        instruction: { type: Type.STRING, description: "Exact spoken modification instruction." },
      },
      required: ["target", "instruction"],
    },
  },
  {
    name: "append_content",
    description: "Append new questions, sections, or an answer key to the active document.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: { type: Type.STRING, description: "Complete content or questions to add." },
        after: { type: Type.STRING, description: "Optional section/question to insert after." },
      },
      required: ["content"],
    },
  },
  {
    name: "rewrite_block",
    description: "Rewrite one paragraph, question, or header block in place.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: { type: Type.STRING, description: "Target block or quoted snippet to rewrite." },
        instruction: { type: Type.STRING, description: "Requested tone, wording, or language change." },
      },
      required: ["target", "instruction"],
    },
  },
  {
    name: "read_document",
    description:
      "Read the active document structure, headings, page count, and text excerpt so you can analyze balance, critique difficulty, answer questions, or ask targeted follow-ups.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "get_session_context",
    description:
      "Inspect the teacher's saved school/board/class/medium profile, current paper intake specifications, active document status, and recent chat history before asking questions or advising.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "save_call_notes",
    description: "Save settled voice planning decisions or key discussion points into the teacher's chat thread.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        note: { type: Type.STRING, description: "Concise structured summary of settled decisions." },
      },
      required: ["note"],
    },
  },
  {
    name: "save_teacher_context",
    description:
      "Persist newly collected teacher profile, school, board, class, medium, subject, or exam-planning preferences whenever discovered from conversation.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        teacher_name: { type: Type.STRING, description: "Teacher name." },
        school_name: { type: Type.STRING, description: "School or academy name." },
        board: { type: Type.STRING, description: "Exam board, e.g. BSEK, FBISE, BISE Lahore, AKU-EB, Cambridge." },
        class_level: { type: Type.STRING, description: "Class or grade level, e.g. Class 9, O-Level." },
        medium: {
          type: Type.STRING,
          enum: ["english", "urdu", "sindhi"],
          description: "Preferred teaching/paper medium.",
        },
        subjects: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Subjects taught.",
        },
        exam_type: { type: Type.STRING, description: "Typical exam type (Monthly test, Midterm, Send-up, Annual)." },
        total_marks: { type: Type.INTEGER, description: "Typical paper marks." },
        duration: { type: Type.STRING, description: "Typical paper duration, e.g. 90 minutes." },
        question_style: { type: Type.STRING, description: "Preferred question style or difficulty." },
        topics: { type: Type.STRING, description: "Current chapters or syllabus focus." },
      },
    },
  },
  {
    name: "open_view",
    description: "Open an application panel ('documents', 'preview', 'templates', or 'settings').",
    parameters: {
      type: Type.OBJECT,
      properties: {
        view: {
          type: Type.STRING,
          enum: ["documents", "preview", "templates", "settings"],
          description: "Target UI view.",
        },
      },
      required: ["view"],
    },
  },
  {
    name: "set_composer_draft",
    description: "Place a text draft into the chat input box without sending it.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: "Draft prompt text." },
      },
      required: ["text"],
    },
  },
  {
    name: "send_chat_message",
    description: "Send a chat message on the teacher's behalf when explicitly asked to send it.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: "Message text to send." },
      },
      required: ["text"],
    },
  },
  {
    name: "show_note",
    description: "Display a brief one-line on-screen toast notification.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: "Short toast text." },
      },
      required: ["text"],
    },
  },
  {
    name: "web_search",
    description:
      "Search Google, educational boards, past papers, or teaching references to ground answers in accurate current facts.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Focused search query." },
      },
      required: ["query"],
    },
  },
  {
    name: "search_curriculum",
    description:
      "Look up official syllabus structure, marks scheme, SLO breakdown, board pattern, or chapters for any class and subject.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "Subject, class, and board syllabus query." },
      },
      required: ["query"],
    },
  },
  {
    name: "set_paper_margins",
    description: "Adjust or tighten the printable margins of the active document (e.g. narrow 10mm, normal 20mm).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        margins: {
          type: Type.STRING,
          description: "Margin setting: 'narrow' (10mm), 'normal' (20mm), or custom in mm (e.g. '12mm').",
        },
      },
      required: ["margins"],
    },
  },
  {
    name: "set_max_pages",
    description: "Set the target page budget (e.g. 1, 2, 3, or 5 pages) to prevent excess printing costs.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        maxPages: {
          type: Type.INTEGER,
          description: "Maximum allowable A4 pages.",
        },
      },
      required: ["maxPages"],
    },
  },
  {
    name: "get_page_count",
    description: "Get the current page count and layout size of the active document.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

export function isNativeAudio25Model(model: string): boolean {
  return String(model || "").includes("2.5-flash-native-audio");
}

export function supportsBuiltInLiveSearch(model: string): boolean {
  return isNativeAudio25Model(model);
}

export function isGemini4LiveModel(model: string): boolean {
  return String(model || "").startsWith("gemini-4-live");
}

export function isExtendedThinkingLiveModel(model: string): boolean {
  const m = String(model || "");
  return m.includes("extended-thinking") || isGemini4LiveModel(m);
}

export function supportsLiveResponseThoughts(model: string): boolean {
  return isExtendedThinkingLiveModel(model) || isNativeAudio25Model(model);
}

export function supportsToolResponseScheduling(model: string): boolean {
  const m = String(model || "");
  // Live API rules: gemini-4-live in LOW/MEDIUM/HIGH thinking mode rejects `scheduling` with WS 1007;
  // only 3.8 extended-thinking uses FunctionResponseScheduling on NON_BLOCKING declarations.
  return m.includes("extended-thinking") && !isGemini4LiveModel(m);
}

const COMPLEX_LIVE_CONTEXT_RE =
  /\b(active paper|paper|exam|bsek|fbise|biek|bise|akueb|slo|numerical|rubric|mistake|marks|class\s*\d+|physics|chemistry|mathematics|islamiat)\b/i;

export function resolveLiveThinkingLevel(
  model: string,
  requested?: string | null,
  systemContext?: string | null
): ThinkingLevel | undefined {
  if (!isExtendedThinkingLiveModel(model)) return undefined;
  const raw = String(requested || "auto").trim().toLowerCase();
  const dynamic = raw === "auto" || raw === "dynamic" || raw === "";

  if (isGemini4LiveModel(model)) {
    // Live API supports MINIMAL | LOW | MEDIUM | HIGH (never XHIGH).
    // Keep at least LOW so Behavior.NON_BLOCKING tools stay consistent.
    if (raw === "minimal" || raw === "low") return ThinkingLevel.LOW;
    if (raw === "high" || raw === "xhigh") return ThinkingLevel.HIGH;
    if (dynamic) {
      const ctx = String(systemContext || "");
      return COMPLEX_LIVE_CONTEXT_RE.test(ctx) || ctx.length > 350
        ? ThinkingLevel.MEDIUM
        : ThinkingLevel.LOW;
    }
    return ThinkingLevel.MEDIUM;
  }
  if (raw === "medium") return ThinkingLevel.MEDIUM;
  if (raw === "high" || raw === "xhigh") return ThinkingLevel.HIGH;
  if (dynamic) {
    const ctx = String(systemContext || "");
    return COMPLEX_LIVE_CONTEXT_RE.test(ctx) ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
  }
  return ThinkingLevel.LOW;
}

export const SELECTABLE_LIVE_MODELS: string[] = [
  LIVE_PRIMARY_MODEL,
  LIVE_GEN4_MODEL,
  LIVE_EXTENDED_THINKING_MODEL,
  LIVE_FALLBACK_MODEL,
  LIVE_NATIVE_AUDIO_LATEST,
  LIVE_NATIVE_AUDIO_PREVIEW,
];

export function resolveLiveModelCandidates(
  requestedModel?: string | null,
  opts: { thinkingLevel?: string | null } = {}
): string[] {
  const clean = String(requestedModel || "").trim();
  const thinking = String(opts.thinkingLevel || "auto").trim().toLowerCase();

  if (clean && clean !== "auto" && SELECTABLE_LIVE_MODELS.includes(clean)) {
    return Array.from(
      new Set([
        clean,
        ...LIVE_MODELS,
        LIVE_GEN4_MODEL,
      ])
    );
  }

  // Deep / Max thinking explicitly requested in Auto selects reasoning-capable Live models first,
  // with fast 3.1 Flash Live right behind as instant fallback.
  if (thinking === "high" || thinking === "xhigh") {
    return Array.from(
      new Set([
        LIVE_GEN4_MODEL,
        LIVE_EXTENDED_THINKING_MODEL,
        ...LIVE_MODELS,
      ])
    );
  }

  return Array.from(new Set([...LIVE_MODELS, LIVE_GEN4_MODEL]));
}

export function resolveLiveVoice(requested?: string | null): string {
  const clean = String(requested || "").trim();
  return LIVE_VOICES.includes(clean) ? clean : DEFAULT_LIVE_VOICE;
}

export function buildLiveFunctionDeclarations(model: string): FunctionDeclaration[] {
  const extended = isExtendedThinkingLiveModel(model);
  return BASE_FUNCTION_DECLARATIONS.map((decl) => ({
    ...decl,
    ...(extended ? { behavior: Behavior.NON_BLOCKING } : {}),
  }));
}

export function buildLiveSystemInstruction(
  systemContext?: string | null,
  opts: { smartArgue?: boolean } = {}
): string {
  const smartArgueOff = opts.smartArgue === false;
  const basePersona = smartArgueOff
    ? QUILL_LIVE_PERSONA.replace(
        /SMART ARGUE & SUBTLE MISTAKE CATCHER:[\s\S]*?(?=PROACTIVE DATA COLLECTION)/,
        ""
      ).trim()
    : QUILL_LIVE_PERSONA;
  const extra = String(systemContext || "").trim();
  if (!extra) return basePersona;
  return `${basePersona}\n\nACTIVE WORKSPACE CONTEXT:\n${extra}`;
}

export function buildLiveConnectConfig(opts: {
  model?: string;
  voiceName?: string | null;
  resumeHandle?: string | null;
  thinkingLevel?: string | null;
  includeThoughts?: boolean;
  smartArgue?: boolean;
  systemContext?: string | null;
} = {}): LiveConnectConfig {
  const model = opts.model || LIVE_PRIMARY_MODEL;
  const voiceName = resolveLiveVoice(opts.voiceName);
  const resolvedThinking = resolveLiveThinkingLevel(
    model,
    opts.thinkingLevel,
    opts.systemContext
  );
  const rawThinking = String(opts.thinkingLevel || "auto").trim().toLowerCase();
  const wantThoughts =
    opts.includeThoughts !== false && rawThinking !== "minimal";

  const nativeSearch = supportsBuiltInLiveSearch(model);

  const thinkingConfig = (() => {
    if (resolvedThinking) {
      return {
        thinkingLevel: resolvedThinking,
        ...(wantThoughts ? { includeThoughts: true } : {}),
      };
    }
    if (isNativeAudio25Model(model)) {
      if (rawThinking === "minimal") {
        return { thinkingBudget: 0 };
      }
      // Gemini 2.5 native audio supports dynamic thinking via thinkingBudget: -1
      return {
        thinkingBudget: -1,
        ...(wantThoughts ? { includeThoughts: true } : {}),
      };
    }
    return undefined;
  })();

  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName },
      },
    },
    ...(thinkingConfig ? { thinkingConfig } : {}),
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
        prefixPaddingMs: 40,
        silenceDurationMs: 260,
      },
    },
    systemInstruction: buildLiveSystemInstruction(opts.systemContext, {
      smartArgue: opts.smartArgue,
    }),
    tools: [
      { functionDeclarations: buildLiveFunctionDeclarations(model) },
      ...(nativeSearch ? [{ googleSearch: {} }] : []),
    ],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    sessionResumption: opts.resumeHandle ? { handle: opts.resumeHandle } : {},
  };
}

export function isLiveModelFallbackWorthy(errOrReason: unknown): boolean {
  const s = String(errOrReason || "").toLowerCase();
  if (s.includes("leaked") || s.includes("use another api key")) {
    return false;
  }
  return (
    s.includes("not found") ||
    s.includes("not supported for bidigeneratecontent") ||
    s.includes("404") ||
    s.includes("429") ||
    s.includes("quota") ||
    s.includes("resource_exhausted") ||
    s.includes("1007") ||
    s.includes("1008") ||
    s.includes("1011") ||
    s.includes("thinking level") ||
    s.includes("timeout")
  );
}

export function formatLiveBridgeError(
  codeOrStatus: string | number | undefined,
  rawReason?: string | null
): { code: string; message: string } {
  const full = `${codeOrStatus || ""} ${rawReason || ""}`.trim();
  const s = full.toLowerCase();

  if (
    s.includes("leaked") ||
    s.includes("use another api key") ||
    (s.includes("1008") && s.includes("api key"))
  ) {
    return {
      code: "key-leaked",
      message:
        "API key was reported as leaked (1008). Please add a new Gemini API key.",
    };
  }

  if (
    s.includes("location is not supported") ||
    s.includes("failed_precondition") ||
    (s.includes("location") && s.includes("support"))
  ) {
    return {
      code: "geo",
      message:
        "Live Voice is not available in your region yet — please type in chat.",
    };
  }
  if (
    s.includes("no-key") ||
    s.includes("no key") ||
    s.includes("no api key") ||
    s.includes("no gemini api key") ||
    s.includes("api key not valid") ||
    s.includes("api_key_invalid")
  ) {
    return {
      code: "no-key",
      message: "No Gemini API key configured. Add your key to continue.",
    };
  }
  if (s.includes("401") || s.includes("403") || s.includes("permission") || s.includes("unauthenticated")) {
    return {
      code: "403",
      message: "This API key does not have permission for Live Voice.",
    };
  }
  if (s.includes("limit: 0") || s.includes("limit:0") || s.includes("plan and billing")) {
    return {
      code: "quota-0",
      message: "Live Voice is not enabled on this API plan.",
    };
  }
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted")) {
    return {
      code: "429",
      message: "Voice rate limit reached — please wait a moment and retry.",
    };
  }
  if (s.includes("not found") || s.includes("not supported") || s.includes("404")) {
    return {
      code: "404",
      message: "Voice service is temporarily busy — please try again.",
    };
  }
  return {
    code: "ws-error",
    message: rawReason
      ? `Voice connection lost: ${String(rawReason).slice(0, 120)}`
      : "Voice connection lost — please try again.",
  };
}

export type LiveTransportMode = "relay" | "ephemeral" | "byok_direct";

/**
 * Picks optimal Live transport strategy without leaking server credentials:
 * - On custom Node server (relayAvailable): tries fast same-origin /api/voice/live/ws relay first,
 *   then fails over cleanly to ephemeral token / BYOK direct if proxy blocks WS upgrades.
 * - On Vercel / serverless (!relayAvailable): never wastes time dialing /api/voice/live/ws;
 *   uses zero-hop browser direct WebSocket for AIza BYOK keys (falling back to ephemeral token),
 *   and strictly server-minted ephemeral tokens when relying on server GEMINI_API_KEY.
 */
export function decideLiveTransportOrder(opts: {
  relayAvailable: boolean;
  byokKey?: string | null;
}): LiveTransportMode[] {
  const cleanByok = String(opts.byokKey || "").trim();
  const hasByok = cleanByok.length >= 20 && !/\s/.test(cleanByok);
  const isAiZa = /^AIza[A-Za-z0-9_-]{16,}$/.test(cleanByok);

  if (opts.relayAvailable) {
    if (hasByok && isAiZa) return ["relay", "byok_direct", "ephemeral"];
    if (hasByok) return ["relay", "ephemeral", "byok_direct"];
    return ["relay", "ephemeral"];
  }

  if (hasByok && isAiZa) {
    return ["byok_direct", "ephemeral"];
  }
  if (hasByok) {
    return ["ephemeral", "byok_direct"];
  }
  return ["ephemeral"];
}
