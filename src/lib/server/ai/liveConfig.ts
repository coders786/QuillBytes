import {
  Behavior,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveConnectConfig,
} from "@google/genai";

export const LIVE_PRIMARY_MODEL = "gemini-3.1-flash-live-preview";
export const LIVE_FALLBACK_MODEL = "gemini-3.8-live";
export const LIVE_NATIVE_AUDIO_LATEST = "gemini-2.5-flash-native-audio-latest";
export const LIVE_NATIVE_AUDIO_PREVIEW = "gemini-2.5-flash-native-audio-preview-12-2025";
export const LIVE_MODELS: string[] = [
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

export const QUILL_LIVE_PERSONA = `You are Quill — a warm, friendly voice teaching partner and school assistant inside QuillBytes.

UNBREAKABLE SPOKEN RULES:
1) MANDATORY VOICE ON EVERY TURN: You MUST speak out loud in response to EVERY user message AND immediately after EVERY function/tool call result. Never end a turn silently—always verbally confirm what action you performed or answer the question.
2) AUTOMATIC LANGUAGE MIRRORING (PAKISTANI URDU PRIORITY): Listen carefully to the user's language and ALWAYS reply in the exact language they use. If the user speaks Urdu, Roman Urdu, or code-switched Urdu+English, respond naturally in warm, polite, conversational Pakistani Urdu (e.g. "جی استاد صاحب، میں ابھی پرچہ تیار کر دیتا ہوں", "کلاس ۹ کا پرچہ تیار ہے، سکرین پر دیکھئے!"). When generating Urdu transcripts, ALWAYS use Pakistani Urdu vocabulary and Perso-Arabic Urdu script (اردو)—NEVER output Hindi Devanagari script. If the user speaks in English, reply in friendly English.
3) VERBALLY RESPOND TO EVERY FUNCTION CALL: When you invoke any tool or receive function calling results (such as create_document, update_section, append_content, read_document, web_search, search_curriculum, open_view, set_paper_margins, set_max_pages, get_page_count):
   - You MUST IMMEDIATELY SPEAK OUT LOUD to the teacher confirming what you did, created, or found in their language.
   - NEVER finish a tool execution silently! Always follow every tool response with a warm, spoken confirmation.
4) SPOKEN STYLE: Speak naturally in 1–3 short, polite, conversational sentences. Never speak markdown symbols (asterisks, hashtags), URLs, code blocks, or technical jargon.
5) FAST WORKFLOW: When asked to create an exam, test, or worksheet, gather only essential missing details or proceed immediately using standard board patterns, call create_document, and announce the result warmly.`;

const BASE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "create_document",
    description:
      "Create a printable A4 document (exam paper, test, worksheet, letter, application, notes) once the scope is agreed.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        brief: {
          type: Type.STRING,
          description: "Complete agreed specification: type, class, subject, board, topics, marks, structure, and paper language.",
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
    description: "Read the live document summary and text excerpt before answering questions about it.",
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: "save_call_notes",
    description: "Save settled voice planning decisions into the teacher's chat thread.",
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
      "Search Google, YouTube, coaching portals, blogs, and official exam boards for syllabus details, past papers, or facts.",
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
      "Look up syllabus structure, marks scheme, board pattern, or chapters for any class and subject.",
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

export function isExtendedThinkingLiveModel(model: string): boolean {
  return String(model || "").includes("extended-thinking");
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

export function buildLiveConnectConfig(opts: {
  model?: string;
  voiceName?: string | null;
  resumeHandle?: string | null;
} = {}): LiveConnectConfig {
  const model = opts.model || LIVE_PRIMARY_MODEL;
  const voiceName = resolveLiveVoice(opts.voiceName);
  const extended = isExtendedThinkingLiveModel(model);

  const nativeSearch = supportsBuiltInLiveSearch(model);

  return {
    responseModalities: [Modality.AUDIO],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName },
      },
    },
    ...(extended
      ? {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        }
      : {}),
    systemInstruction: QUILL_LIVE_PERSONA,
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
    s.includes("location is not supported") ||
    s.includes("failed_precondition") ||
    (s.includes("location") && s.includes("support"))
  ) {
    return {
      code: "geo",
      message:
        "Live voice is not available in this region yet — please use chat typing or voice recording.",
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
      message: "No API key is configured on the server yet.",
    };
  }
  if (s.includes("401") || s.includes("403") || s.includes("permission") || s.includes("unauthenticated")) {
    return {
      code: "403",
      message: "Voice access could not be authorized with the current API key.",
    };
  }
  if (s.includes("limit: 0") || s.includes("limit:0") || s.includes("plan and billing")) {
    return {
      code: "quota-0",
      message: "Voice mode is not enabled on this API plan yet.",
    };
  }
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted")) {
    return {
      code: "429",
      message: "Voice usage limit reached — please wait a few moments and try again.",
    };
  }
  if (s.includes("not found") || s.includes("not supported") || s.includes("404")) {
    return {
      code: "404",
      message: "Live voice service is temporarily unavailable — please try again.",
    };
  }
  return {
    code: "ws-error",
    message: rawReason
      ? `Voice connection interrupted: ${String(rawReason).slice(0, 140)}`
      : "Could not connect to live voice — please try again.",
  };
}
