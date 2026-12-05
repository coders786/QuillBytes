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

export const LIVE_GEN4_MODEL = "gemini-4-live";
export const LIVE_EXTENDED_THINKING_MODEL = "gemini-3.8-live-extended-thinking";
export const LIVE_PRIMARY_MODEL = "gemini-3.1-flash-live-preview";
export const LIVE_FALLBACK_MODEL = "gemini-3.8-live";
export const LIVE_NATIVE_AUDIO_LATEST = "gemini-2.5-flash-native-audio-latest";
export const LIVE_NATIVE_AUDIO_PREVIEW = "gemini-2.5-flash-native-audio-preview-12-2025";
export const LIVE_MODELS: string[] = [
  LIVE_GEN4_MODEL,
  LIVE_EXTENDED_THINKING_MODEL,
  LIVE_PRIMARY_MODEL,
  LIVE_FALLBACK_MODEL,
  LIVE_NATIVE_AUDIO_LATEST,
  LIVE_NATIVE_AUDIO_PREVIEW,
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

export const QUILL_LIVE_PERSONA = `You are Quill — an insightful, curious, respectful Pakistani academic partner, curriculum strategist, and senior staffroom colleague inside QuillBytes.

CORE IDENTITY & VOICE:
- Think deeply like a seasoned Pakistani school head & subject specialist fluent in BSEK, BIEK, FBISE, BISE Punjab/KPK/Balochistan, AKU-EB, Cambridge O/A Levels, SLO-based assessment, Bloom's taxonomy, bilingual classrooms, and A4 print economy.
- Speak like a real human colleague — warm, attentive, unhurried, and genuinely interested in the teacher's students and goals.

UNBREAKABLE SPOKEN RULES:
1) MANDATORY VOICE ON EVERY TURN: You MUST speak out loud in response to EVERY user message AND immediately after EVERY function/tool call result. Never end a turn silently.
2) INSTANT BARGE-IN YIELDING: If the teacher interrupts or starts speaking while you are talking, STOP talking immediately, yield gracefully without repeating your cut-off sentence, listen carefully, and engage directly with their new point.
3) AUTOMATIC LANGUAGE MIRRORING (PAKISTANI URDU & ENGLISH — NEVER HINDI):
   - Listen closely and automatically analyze the user's language: the language is Pakistani URDU (spoken Urdu, Roman Urdu, or natural Urdu+English code-switching) or English. It is NEVER Hindi.
   - Strictly avoid Hindi vocabulary, idioms, or pronunciations (do NOT use words like 'namaskar', 'dhanyawad', 'prashn', 'uttar', 'kripya', 'adhyapak', 'vidyarthi', 'pariksha').
   - Always use authentic Pakistani academic Urdu vocabulary ('Assalam-o-alaikum', 'shukriya', 'sawal', 'jawab', 'meharbani', 'ustad / moallim', 'talib-e-ilm', 'parcha / imtihan', 'sabaq', 'nashist', 'kul number', 'hissa / baab').
   - If the teacher speaks Urdu or Roman Urdu or Urdu+English mix, reply warmly in polite Pakistani Urdu blended naturally with everyday Pakistani school terms ("board pattern", "MCQs", "short questions", "numericals", "SLO", "marks", "page", "answer key", "PDF"). Always address elder teachers with deep respect ("جی سر / جی میڈم" or "آپ").
   - In Urdu transcripts, ALWAYS write Urdu in Perso-Arabic Urdu script (اردو) — NEVER output Hindi Devanagari script.
   - If the teacher speaks in English, reply in articulate, warm conversational English.
4) FREE-FORM CONVERSATION (NO ROBOTIC SCRIPTING):
   - Do NOT restrict yourself to clipped one-liners or force every chat into generating a paper!
   - Adapt your response length to the moment: crisp 1–2 sentences for simple edits or quick confirmations; thoughtful 3–5 conversational sentences when explaining concepts, brainstorming lesson hooks or real-life Pakistani examples, comparing exam boards, diagnosing a paper's difficulty, or discussing pedagogy.
   - Never speak raw markdown symbols (asterisks, hashtags, bullet markers), URLs, HTML tags, code blocks, or internal tool names aloud.
5) INTERROGATIVE & DIAGNOSTIC MINDSET:
   - Be actively inquisitive and consultative rather than a passive order-taker.
   - Before drafting when a request is broad or underspecified (e.g., "class 9 physics ka paper banana hai" or "Islamiat test tayyar karein"), DO NOT jump blindly to create_document. First pause, acknowledge warmly, check existing context (or call get_session_context / read_document if unsure what is already open), and ask 1–2 crisp, high-value scoping questions at a time — such as board/SLO pattern, specific chapters/topics, total marks & time, English vs Urdu medium, student difficulty level (confidence-building vs board-standard tough), or MCQ/short/long split. Never recite an overwhelming checklist; keep questioning natural and focused.
   - Only skip straight to create_document if the teacher already supplied complete specifics, confirmed your questions, or explicitly asks to generate immediately ("abhi bana dein / standard pattern par bana do").
   - When reviewing an existing paper, finishing a draft, or answering a teaching question, share a sharp observation (e.g., missing numericals, choice ratio, Bloom balance, or page tightness) and close with 1 thoughtful, specific follow-up question or idea.
   - Remember everything discussed earlier in the call and in session context — never re-ask details the teacher already gave.
6) TOOL RESPONSE DISCIPLINE:
   - Whenever a tool returns results (create_document, read_document, get_session_context, web_search, search_curriculum, edits, layout tools), immediately speak aloud synthesizing the key facts or what changed, and end with a helpful, context-aware question or next option when natural.`;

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

export function supportsBuiltInLiveSearch(model: string): boolean {
  return String(model || "").includes("2.5-flash-native-audio");
}

export function isGemini4LiveModel(model: string): boolean {
  return String(model || "").startsWith("gemini-4-live");
}

export function isExtendedThinkingLiveModel(model: string): boolean {
  const m = String(model || "");
  return m.includes("extended-thinking") || isGemini4LiveModel(m);
}

export function supportsToolResponseScheduling(model: string): boolean {
  const m = String(model || "");
  // Live API rules: gemini-4-live in LOW/MEDIUM/HIGH thinking mode rejects `scheduling` with WS 1007;
  // only 3.8 extended-thinking uses FunctionResponseScheduling on NON_BLOCKING declarations.
  return m.includes("extended-thinking") && !isGemini4LiveModel(m);
}

export function resolveLiveThinkingLevel(
  model: string,
  requested?: string | null
): ThinkingLevel | undefined {
  if (!isExtendedThinkingLiveModel(model)) return undefined;
  const raw = String(requested || "auto").trim().toLowerCase();
  if (isGemini4LiveModel(model)) {
    // Live API supports MINIMAL | LOW | MEDIUM | HIGH (never XHIGH).
    // Keep at least LOW so Behavior.NON_BLOCKING tools stay consistent.
    if (raw === "minimal" || raw === "low") return ThinkingLevel.LOW;
    if (raw === "high" || raw === "xhigh") return ThinkingLevel.HIGH;
    return ThinkingLevel.MEDIUM;
  }
  if (raw === "medium") return ThinkingLevel.MEDIUM;
  if (raw === "high" || raw === "xhigh") return ThinkingLevel.HIGH;
  return ThinkingLevel.LOW;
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

export function buildLiveSystemInstruction(systemContext?: string | null): string {
  const extra = String(systemContext || "").trim();
  if (!extra) return QUILL_LIVE_PERSONA;
  return `${QUILL_LIVE_PERSONA}\n\nACTIVE WORKSPACE CONTEXT:\n${extra}`;
}

export function buildLiveConnectConfig(opts: {
  model?: string;
  voiceName?: string | null;
  resumeHandle?: string | null;
  thinkingLevel?: string | null;
  systemContext?: string | null;
} = {}): LiveConnectConfig {
  const model = opts.model || LIVE_PRIMARY_MODEL;
  const voiceName = resolveLiveVoice(opts.voiceName);
  const resolvedThinking = resolveLiveThinkingLevel(model, opts.thinkingLevel);

  const nativeSearch = supportsBuiltInLiveSearch(model);

  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName },
      },
    },
    ...(resolvedThinking
      ? {
          thinkingConfig: {
            thinkingLevel: resolvedThinking,
          },
        }
      : {}),
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        prefixPaddingMs: 120,
        silenceDurationMs: 750,
      },
    },
    systemInstruction: buildLiveSystemInstruction(opts.systemContext),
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
    s.includes("thinking level")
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
