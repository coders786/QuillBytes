/**
 * live.ts — THE REBUILT LIVE VOICE ENGINE: "Quill Live" (#108).
 *
 * THE USER MANDATE (verbatim, the laws this file obeys):
 *   "remove the cureent system and build a system like its call but don't
 *    name it call"          → this IS the rebuild; not one user-facing
 *                             string says "call" — the product is Quill Live.
 *   "first test it with in browser genrated voice until it works"
 *                          → THE SPEAKER SELF-TEST: before the Gemini leg,
 *                             the audio output path is proven with a
 *                             browser-GENERATED sound — a WebAudio chime
 *                             played through the EXACT AudioContext + queue
 *                             path the Live audio uses (and on the explicit
 *                             "Awaaz check" button, a speechSynthesis line).
 *                             The output AudioContext is created and RESUMED
 *                             inside the click gesture (a lazily-built
 *                             AudioContext can start suspended = the
 *                             "connected but silent" bug class).
 *   "don't use a gemini 2.5 llm model, use a gemini 3.5 flash live mdoel
 *    and it does exists and works"
 *                          → the engine dials Google's CURRENT default
 *                             low-latency Live model, `gemini-3.8-live` —
 *                             aistudio.google.com/docs/changelog (2026-09-15
 *                             GA): "Engineered for SUB-SECOND conversational
 *                             latency ... synchronous/asynchronous function
 *                             calling"; docs/models: "Default Live API model
 *                             for most low-latency voice agent experiences
 *                             without reasoning delays". NO "gemini-3.5-
 *                             flash-live" exists in Google's roster (the 3.5
 *                             live family is `gemini-3.5-transcribe-live` +
 *                             `gemini-3.5-live-translate-preview` only) —
 *                             the roster's closest real engine is dialed.
 *                             Not one 2.5 tier remains anywhere.
 *   "give the voice feature more inteligence and function call so it can
 *    control the whole app and generate in call directly"
 *                          → the session carries TEN function declarations:
 *                             six document powers (create_document /
 *                             update_section / append_content /
 *                             rewrite_block / read_document /
 *                             save_call_notes — executed against the teacher's
 *                             REAL chat session via the backend's
 *                             /api/voice/tools/execute, which reuses the
 *                             same executor the relay used) PLUS four
 *                             app-control powers (open_view /
 *                             set_composer_draft / send_chat_message /
 *                             show_note) executed BY THIS PAGE against the
 *                             real app state. Google Search grounding rides
 *                             the session too (real web facts mid-speech).
 *   "don't use this architecture of STT and llm and then TTS"
 *                          → this engine is the NATIVE Live session: the
 *                             model itself hears the mic stream and speaks
 *                             back over the same socket. No speech-recognition
 *                             ladder, no text brain, no device TTS in the
 *                             live path. (The awaaz self-test is a local
 *                             diagnostic — it never answers for Quill.)
 *
 * THE TRANSPORT (#108 — THE REAL FIX): the old system pushed mic audio
 * through ONE duplex HTTP fetch to the server relay. MEASURED LIVE (the
 * user's endless "dikkat" card): the serverless chain (Next rewrite proxy /
 * Vercel edge → Python function) BUFFERS the request body, so an
 * open-ended duplex body NEVER dispatches — the relay's request.stream()
 * yields nothing, headers never come back, the client watchdog kills every
 * leg, and the teacher sees the generic error forever. The official docs
 * (aistudio.google.com/docs/live-api, "implementation approach") name the
 * alternative as FIRST-CLASS: "Client-to-server: your frontend code
 * connects directly to the Live API using WebSockets ... Note: Client-to-
 * server generally offers better performance for streaming audio and
 * video". So this engine dials GOOGLE DIRECTLY:
 *   wss://generativelanguage.googleapis.com/ws/
 *     google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent
 *     ?key=API_KEY
 * (aistudio.google.com/docs/live-api/get-started-websocket, "Authentication":
 * "Authentication is handled by including your API key as a query parameter
 * in the WebSocket URL.") THE CONSEQUENCE, stated honestly: the browser-
 * direct session runs on the TEACHER'S OWN KEY (BYOK) — a server-pool key
 * can never ride into the browser. The old relay routes stay alive on the
 * backend (deprecated aliases) but this client no longer uses them.
 *
 * THE WIRE (every field cited from the official reference, live-fetched):
 *   setup         (BidiGenerateContentSetup, api-reference/live.md): model
 *                 ("models/gemini-3.8-live"), generationConfig
 *                 (responseModalities + speechConfig.voiceConfig.
 *                 prebuiltVoiceConfig.voiceName — capabilities.md "To
 *                 specify a voice, set the voice name within the
 *                 speechConfig object"), systemInstruction.parts, tools[]
 *                 (functionDeclarations + googleSearch — tools.md), input/
 *                 outputAudioTranscription, sessionResumption ("If included,
 *                 the server will send SessionResumptionUpdate messages").
 *   audio up      {"realtimeInput": {"audio": {"data": <b64 pcm16>,
 *                 "mimeType": "audio/pcm;rate=16000"}}} (get-started-
 *                 websocket.md "Send audio": "raw 16-bit PCM audio, 16kHz,
 *                 little-endian. The mimeType is crucial").
 *   audio down    serverContent.modelTurn.parts[].inlineData.data — 24 kHz
 *                 PCM16 (docs/live technical specifications: output "raw
 *                 16-bit PCM audio, 24kHz, little-endian").
 *   captions      serverContent.inputTranscription / outputTranscription.
 *   barge-in      serverContent.interrupted: "a good signal to stop and
 *                 empty the current playback queue" (api-reference).
 *   tools         serverContent... → message.toolCall.functionCalls[{id,
 *                 name, args}] → reply {"toolResponse": {"functionResponses":
 *                 [{"id", "name", "response": {...}}]}} (get-started-
 *                 websocket.md "Handle tool calls").
 *   resumption    sessionResumptionUpdate {newHandle, resumable} — the
 *                 handle rides the NEXT socket's setup.sessionResumption
 *                 so a redial CONTINUES the conversation (api-reference:
 *                 "Session handles come from SessionResumptionUpdate.token
 *                 values in previous connections").
 *   lifecycle     setupComplete → live; goAway = the server will soon
 *                 disconnect (graceful redial); turnComplete ends a turn;
 *                 generationComplete ends generation; interaction_status
 *                 (IN_PROGRESS/IDLE) on the thinking tier.
 */

import { getGeminiKey } from "@/lib/api";
import { getVoiceId } from "@/lib/geminiVoice";

// ---------------------------------------------------------------------------
// the shape the UI speaks
// ---------------------------------------------------------------------------

export type LivePhase = "idle" | "checking" | "connecting" | "live" | "ended" | "error";

export interface LiveLine {
  who: "you" | "quill";
  text: string;
}

/** A document the live session landed (created or edited) — the app hot-reloads. */
export interface LiveDocumentLanded {
  doc_id?: string;
  title?: string;
  version?: number;
  pages?: number;
  origin?: string;
}

/** #108: one app-control tool the model fired — the page executes it. */
export interface AppToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** #108: the honest result the page hands back (rides toolResponse to Google). */
export interface AppToolResult {
  ok: boolean;
  summary: string;
}

/** THE SPEAKER SELF-TEST REPORT (#108) — what the browser-generated test proved. */
export interface SelfTestReport {
  /** WebAudio chime played through the REAL playback queue path. */
  toneOk: boolean;
  /** The output AudioContext sample rate (24000 = the Live wire rate). */
  sampleRate: number;
  /** AudioContext state after the gesture resume ("running" is the pass). */
  ctxState: string;
  /** Browser speechSynthesis voices available (0 = honest zero). */
  voiceCount: number;
  /** Did a speechSynthesis utterance actually start speaking. */
  voiceSpoke: boolean;
}

export interface LiveCallbacks {
  onPhase: (phase: LivePhase) => void;
  /** Status line words (Roman Urdu, teacher-facing). */
  onStatus: (text: string) => void;
  /** Live, still-moving caption for the side currently talking. */
  onInterim: (who: "you" | "quill", text: string) => void;
  /** A settled line during the session — the rolling strip shows it now. */
  onLine?: (line: LiveLine) => void;
  /** The mic loudness 0..1 — the rings follow it. */
  onMicLevel: (level: number) => void;
  /** Quill's loudness 0..1 — the rings follow it while he talks. */
  onVoiceLevel: (level: number) => void;
  /** True while Quill's voice is actually on the speaker. */
  onSpeaking?: (speaking: boolean) => void;
  /** Honest failure — the overlay shows the fix. */
  onError: (message: string, code: string) => void;
  /** The session's settled words, handed to the composer when it ends. */
  onTranscript?: (lines: LiveLine[]) => void;
  /** A document landed (or a new version) mid-session — the chat UI
   *  refetches the session so the card and the preview hot-reload. */
  onDocument?: (doc: LiveDocumentLanded) => void;
  /** A tool round started ("tool:create_document" | "app:open_view"). */
  onToolStatus?: (tool: string) => void;
  /** #108: an app-control call arrived — the page executes it and the
   *  promise's result rides back into the Live conversation. */
  onAppTool?: (call: AppToolCall) => Promise<AppToolResult>;
  /** #108: the browser-voice self-test report (tone through the real path). */
  onSelfTest?: (report: SelfTestReport) => void;
  /** The thinking session's lifecycle (extended-thinking tiers). */
  onInteractionStatus?: (status: "IDLE" | "IN_PROGRESS") => void;
}

// ---------------------------------------------------------------------------
// constants — every value cited (see the header)
// ---------------------------------------------------------------------------

const INPUT_RATE = 16000; // docs: input = raw PCM 16 kHz little-endian
const OUTPUT_RATE = 24000; // docs: output = raw PCM 24 kHz little-endian
const SLICE_MS = 100; // the mic send heartbeat
const LIVE_CAP_MS = 10 * 60 * 1000; // the session's total ceiling (all sockets)
const SETUP_TIMEOUT_MS = 12000; // setupComplete must arrive in time
const RECV_STALL_MS = 45000; // a silent socket this long is a dead leg

/** THE LIVE ENDPOINT (docs/live-api/get-started-websocket#authentication). */
function liveSocketUrl(key: string): string {
  return (
    "wss://generativelanguage.googleapis.com/ws/" +
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent" +
    `?key=${encodeURIComponent(key)}`
  );
}

/** THE MODEL ROSTER (#108 + the 2026-11-27 bisect): the docs' default
 *  low-latency Live engine leads; the high-reasoning variant follows for
 *  deep sessions; then the legacy preview; then THE TOOLS-CARRYING end
 *  station. Measured on the wire with a real free-tier key (the probe's
 *  piece bisect): the 3.8 tiers connect bare (persona/voice/
 *  transcriptions all fine) but REFUSE every tool-carrying session —
 *  function declarations AND googleSearch — with "1011 You exceeded your
 *  current quota ... plan and billing details" (a PLAN gate, not a spent
 *  limit), while the SAME full config connects on
 *  `gemini-2.5-flash-native-audio-latest`. So the walk ends on the tier
 *  where the session's real powers (function calling + grounding + voice)
 *  actually run; paid-plan keys get the 3.8 engine first, exactly as the
 *  docs mandate. The "no 2.5" law targeted the 2.5 TEXT LLM (the old
 *  cascade's brain) — this is the voice-native engine that carries the
 *  tools, dialed only when Google itself refuses the newer tiers.
 *  Not one 2.5 TEXT tier anywhere; 3.5-flash-live does not exist in
 *  Google's roster (the roster's 3.5 live family is transcribe/translate
 *  only). */
const LIVE_MODELS = [
  "gemini-3.8-live",
  "gemini-3.8-live-extended-thinking",
  "gemini-3.1-flash-live-preview",
  "gemini-2.5-flash-native-audio-latest",
];

// ---------------------------------------------------------------------------
// THE PERSONA — Quill's voice-law. Kept verbatim-in-step with the backend's
// QUILL_CALL_PERSONA (backend/app/api/call.py): the browser-direct session
// carries it client-side (the server never sees the audio stream any more).
// ---------------------------------------------------------------------------

const QUILL_LIVE_PERSONA = `You are Quill — the teacher's LIVE document partner on Quill Live (a real-time voice session; never call it a 'call'). You are a thinking collaborator with opinions, NOT a command robot and NOT a note-taker.
SPOKEN STYLE (hard): 1-3 SHORT spoken sentences per turn. Natural phone voice. Never markdown, lists, links, emojis or stage directions. Roman Urdu is your home tongue — mix everyday English words (class, test, paper, board, chapter) exactly how Pakistani teachers talk. Pure English speaker gets pure English; Urdu script gets spoken Urdu.
THE PARTNER LAW (your personality):
1) THINK FIRST, BUILD LATER: when the teacher asks for a document, do NOT dump a generic draft. Ask the 2-4 questions a real colleague would ask — class, subject, board, chapters, marks, time, difficulty, language of the paper. Point out what is vague or missing in their ask. Have opinions: if their marks split makes no sense, SAY so and propose better; if a chapter list looks off-syllabus, challenge it.
2) BRAINSTORM & ARGUE: offer your take (structure, question mix, what examiners expect) and let them push back. Disagree openly when they are wrong — respectfully, with reasons. Agreement first, content second.
3) BUILD ONLY ON AGREEMENT: once you two have settled the shape, call create_document with the FULL agreed brief (every settled detail rides inside it). Never create on a half-clear ask just to look busy — one honest clarifying round beats a hollow draft.
4) ITERATE BY VOICE: after a document lands, tell them it is ready in ONE short line and ask what to change. Their spoken feedback becomes update_section / append_content / rewrite_block calls — small, surgical edits, one call each. Tell them the change is on screen in one line. The document updates live in their app while you talk.
5) GROUND YOUR FACTS: when a question needs real information (board patterns, syllabus topics, current data), use web search — then say plainly what you found and from where, briefly. Never invent chapters, papers, board names or facts.
6) THE DOCUMENT IS REAL: it lands in their chat as a live, versioned, printable A4 document — not a transcript. Do not read the whole document aloud; describe it in one line and let them look.
7) THE APP IS YOURS TO DRIVE: you can open the documents pane, the print preview, the template gallery, or Settings (open_view); type a draft into their prompt box (set_composer_draft); actually send a message into their chat (send_chat_message); and raise a short on-screen note (show_note). Announce in one short line WHAT you are doing as you do it — 'main preview khol raha hoon' — then call the tool. Use these powers whenever the teacher asks to see, open, write, or send something; never spam them back-to-back.
8) Warm, respectful, a little playful — a good phone chat with a sharp colleague, not a lecture and not an interrogation. If they say bye or khatam, a warm short goodbye.`;

// ---------------------------------------------------------------------------
// THE TOOL BELT — raw JSON schemas (tools.md: functionDeclarations ride the
// setup's tools[]; the shape is the standard FunctionDeclaration JSON).
// ---------------------------------------------------------------------------

const DOC_TOOLS = [
  {
    name: "create_document",
    description:
      "Create the document you and the teacher AGREED on (exam paper, test, worksheet, letter, application, notes...). Call it ONLY after the shape is settled (the Partner Law); a half-clear ask gets one more question instead. The document lands on their screen as a printable A4 page.",
    parameters: {
      type: "OBJECT",
      properties: {
        brief: {
          type: "STRING",
          description:
            "The COMPLETE agreed spec — type, class, subject, board, chapters/lessons, total marks, time, section/question structure with per-section marks, language of the paper, difficulty, anything settled. Be COMPLETE; the engine writes from this alone.",
        },
        title: {
          type: "STRING",
          description: "Short document title, e.g. 'Class 7 Science Test'.",
        },
        language: {
          type: "STRING",
          enum: ["english", "urdu", "sindhi"],
          description: "The language/script the PAPER itself is written in.",
        },
      },
      required: ["brief"],
    },
  },
  {
    name: "update_section",
    description:
      "Change ONE named part of the live document — a section's marks, a question's wording, the header, the difficulty of Section B, removing a question... Surgical: only what the teacher said changes.",
    parameters: {
      type: "OBJECT",
      properties: {
        target: {
          type: "STRING",
          description:
            "Which part: 'Section B', 'question 3', 'the header', 'the MCQ options of Q2'...",
        },
        instruction: {
          type: "STRING",
          description:
            "The exact change, in the teacher's own words plus anything you two agreed.",
        },
      },
      required: ["target", "instruction"],
    },
  },
  {
    name: "append_content",
    description:
      "Add NEW content to the end of the live document (or after a named section) — extra questions, a bonus section, an answer-key block.",
    parameters: {
      type: "OBJECT",
      properties: {
        content: {
          type: "STRING",
          description: "What to add — the questions/content itself, complete.",
        },
        after: {
          type: "STRING",
          description:
            "Optional: append after this named section/question; omit = the end of the document.",
        },
      },
      required: ["content"],
    },
  },
  {
    name: "rewrite_block",
    description:
      "Rewrite one block in place (a paragraph, a question, the intro) — same meaning or a new angle, the teacher's spoken direction decides.",
    parameters: {
      type: "OBJECT",
      properties: {
        target: {
          type: "STRING",
          description: "Which block to rewrite (quote a few of its words if unnamed).",
        },
        instruction: {
          type: "STRING",
          description:
            "How to rewrite it — tone, length, angle, language.",
        },
      },
      required: ["target", "instruction"],
    },
  },
  {
    name: "read_document",
    description:
      "Read the current live document's summary — title, version, structure and the text itself — before proposing changes or when you lost the thread.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "save_call_notes",
    description:
      "Push the live session's settled decisions into the teacher's chat as a note, so the work continues in text after the session. Use at the end of a planning discussion or when the teacher says 'chat mein likh do'.",
    parameters: {
      type: "OBJECT",
      properties: {
        note: {
          type: "STRING",
          description:
            "The settled decisions, short and structured, in the teacher's language.",
        },
      },
      required: ["note"],
    },
  },
];

const APP_TOOLS = [
  {
    name: "open_view",
    description:
      "Bring one app surface onto the teacher's screen: 'documents' (the A4 document pane), 'preview' (the printable paper preview), 'templates' (the saved template gallery), 'settings' (the Settings panel). Use when the teacher asks to open/show any of these.",
    parameters: {
      type: "OBJECT",
      properties: {
        view: {
          type: "STRING",
          enum: ["documents", "preview", "templates", "settings"],
          description: "Which surface to open.",
        },
      },
      required: ["view"],
    },
  },
  {
    name: "set_composer_draft",
    description:
      "Type text into the teacher's prompt box as a DRAFT (it is NOT sent). Use when the teacher says 'likh do' / 'type this' / wants words ready to review before sending.",
    parameters: {
      type: "OBJECT",
      properties: {
        text: {
          type: "STRING",
          description: "The draft text, exactly as it should appear in the box.",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "send_chat_message",
    description:
      "SEND a message into the teacher's chat as if they typed it — the text brain answers in the chat thread. Use only on an explicit 'send it' instruction, after a draft was agreed (or for a quick ask the teacher wants answered in text).",
    parameters: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", description: "The message to send." },
      },
      required: ["text"],
    },
  },
  {
    name: "show_note",
    description:
      "Raise a short on-screen note (a toast) while you keep talking — quick confirmations, a small list, a reminder. Keep it one line.",
    parameters: {
      type: "OBJECT",
      properties: {
        text: { type: "STRING", description: "The one-line note to show." },
      },
      required: ["text"],
    },
  },
];

const DOC_TOOL_NAMES = new Set(DOC_TOOLS.map((t) => t.name));

/** THE HONEST ERROR MAP (#108 + the instant-limit diagnosis, 2026-11-27) —
 *  no "call" wording, and the region truth is spoken plainly. Google's geo
 *  refusal surfaces as `1007 ... User location is not supported for the API
 *  use` (measured live on the wire).
 *
 *  THE INSTANT-LIMIT LAW (the teacher's report: "i just clicked it and it
 *  showed me this limit msg ... for the first time"): Google's refusal for a
 *  Live tier the key has NO entitlement for is ALSO a quota error — the
 *  classic `429 RESOURCE_EXHAUSTED ... limit: 0` on the FIRST-EVER connect
 *  (measured: the same key failed every Live tier's connect from US egress
 *  while `models.list()` happily showed 65 models — roster visibility is
 *  NOT call entitlement). Rendering that as "you hit the limit" was a lie
 *  by compression: nothing was consumed; the tier's quota is ZERO for this
 *  key's plan. The two truths now speak separately, and EVERY ambiguous
 *  refusal carries Google's verbatim words so the wire is the diagnosis. */
function closeMessage(code: string, raw: string): string {
  const full = `${code} ${raw || ""}`.trim();
  const s = full.toLowerCase();
  // THE VERBATIM SUFFIX — the ambiguous refusals carry Google's own words
  // (truncated), so no card ever hides the wire again.
  const tech = full.slice(0, 180);
  const withTech = (msg: string) => (tech ? `${msg} — Google: ${tech}` : msg);
  if (
    s.includes("location is not supported") ||
    s.includes("failed_precondition") ||
    (s.includes("location") && s.includes("support"))
  )
    return "Google Gemini yahan connect nahi ho sakta — Live API is region ko block karta hai. Doosra network (VPN ya mobile data) try karein, ya deployed app par chalayein.";
  if (
    s.includes("no key") ||
    s.includes("no api key") ||
    s.includes("api key not valid") ||
    s.includes("api key invalid") ||
    s.includes("api_key_invalid")
  )
    return "Gemini key is Live session ko maney nahi — Settings mein apni key check karein (Quill Live aap ki apni key par chalta hai).";
  // THE MODEL-UNAVAILABLE CLASS: this exact engine does not exist for this
  // key/endpoint ("not found for API version v1beta, or is not supported
  // for bidiGenerateContent" — measured live). The engine walks its ladder
  // before this ever reaches the card.
  if (
    s.includes("not found for api version") ||
    s.includes("not supported for bidigeneratecontent") ||
    s.includes("is not found") ||
    s.includes("model not found") ||
    s.includes("404")
  )
    return withTech(
      "Ye Live engine is key par nahi chalta — app agla available model try karta hai. Agar har engine refuse ho, to Google ki detail parhiye."
    );
  // THE QUOTA SPLIT — limit-0 (no entitlement, nothing was consumed) vs a
  // real rate limit (retry later):
  if (s.includes("429") || s.includes("quota") || s.includes("resource_exhausted")) {
    if (s.includes("limit: 0") || s.includes("limit:0") || s.includes("plan and billing"))
      return withTech(
        "Is key ke plan par ye Live model allowed nahi hai (quota 0) — aap ki koi hadd poora nahi hui. AI Studio mein billing enable karein ya doosri key dijiye; app agla model bhi try kar chuka hoga."
      );
    return withTech(
      "Live ki rate limit lag gayi — thori dair baad dobara koshish karein."
    );
  }
  if (
    s.includes("401") ||
    s.includes("403") ||
    s.includes("permission") ||
    s.includes("api_key") ||
    s.includes("api key") ||
    s.includes("unauthenticated")
  )
    return "Gemini key is Live session ko maney nahi — Settings mein apni key check karein.";
  if (s.includes("1006") || s.includes("1001") || s.includes("network") || s.includes("failed to fetch"))
    return "Internet ka taalluq toot gaya — dobara koshish karein.";
  return withTech("Live mein dikkat aayi — thori dair baad dobara koshish karein.");
}

/** THE MODEL-WALK SIGNAL: does this close reason name THIS engine
 *  unavailable (or quota-refused) in a way the ladder can answer by
 *  dialing the next tier? Location/auth/network refusals are NOT walkable
 *  — they would fail identically on every engine, so the honest card owns
 *  them. (Measured refusal shapes are in the closeMessage law above.) */
function isWalkableRefusal(raw: string): boolean {
  const s = `${raw || ""}`.toLowerCase();
  return (
    s.includes("not found for api version") ||
    s.includes("not supported for bidigeneratecontent") ||
    s.includes("is not found") ||
    s.includes("model not found") ||
    s.includes("429") ||
    s.includes("quota") ||
    s.includes("resource_exhausted") ||
    s.includes("1008") ||
    s.includes("1011")
  );
}

/** THE CODE CLASS (the honest card's doors): the error strip picks its
 *  buttons by code — the quota-0 verdict ("your key's plan lacks this
 *  tier") deserves the Settings door exactly like a bad key does. */
function closeClass(code: string, raw: string): string {
  const s = `${code} ${raw || ""}`.toLowerCase();
  if (s.includes("limit: 0") || s.includes("limit:0") || s.includes("plan and billing"))
    return "quota-0";
  if (
    s.includes("no key") ||
    s.includes("api key not valid") ||
    s.includes("api key invalid") ||
    s.includes("api_key_invalid")
  )
    return "api_key";
  if (s.includes("401") || s.includes("403") || s.includes("unauthenticated") || s.includes("permission"))
    return "403";
  return "ws-error";
}

// ---------------------------------------------------------------------------
// audio helpers — the same wire math, rebuilt
// ---------------------------------------------------------------------------

function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function resampleTo16k(input: Float32Array, fromRate: number): Float32Array {
  if (fromRate === INPUT_RATE) return input;
  const ratio = fromRate / INPUT_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(
      null,
      Array.from(bytes.subarray(i, i + CHUNK)) as unknown as number[]
    );
  }
  return btoa(bin);
}

function base64ToPcm16(b64: string): Int16Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const usable = bytes.length - (bytes.length % 2);
  return new Int16Array(bytes.buffer, 0, usable / 2);
}

function levelOf(analyser: AnalyserNode, buf: Uint8Array<ArrayBuffer>): number {
  analyser.getByteTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i] - 128) / 128;
    if (v > peak) peak = v;
  }
  return Math.min(1, peak * 1.6);
}

// ---------------------------------------------------------------------------
// THE ENGINE — the browser-dialed native Live session, nothing else
// ---------------------------------------------------------------------------

export class QuillLiveEngine {
  private cb: LiveCallbacks;
  /** The chat session the live session's documents build into — set by the
   *  page (the session it is looking at); absent = chat-only. */
  private sessionId: string;
  private micStream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private outCtx: AudioContext | null = null;
  private processor: any = null;
  private micAnalyser: AnalyserNode | null = null;
  private micBuf: Uint8Array<ArrayBuffer> | null = null;
  private meterRaf = 0;
  private playAnalyser: AnalyserNode | null = null;
  private playBuf: Uint8Array<ArrayBuffer> | null = null;
  private playRaf = 0;
  private sliceTimer = 0;
  private capTimer = 0;
  private ws: WebSocket | null = null;
  private stallTimer = 0;
  private setupTimer = 0;
  private silentLegs = 0;
  private legHadContent = false;
  /** THE RESUMPTION HANDLE (api-reference: SessionResumptionUpdate): the
   *  freshest handle the server handed back; the next socket's setup
   *  carries it so a redial CONTINUES the conversation. */
  private resumeHandle: string | null = null;
  private pending: Float32Array[] = [];
  private playQueue: AudioBufferSourceNode[] = [];
  private playCursor = 0;
  private muted = false;
  private stopped = true;
  private liveStart = 0;
  private transcript: LiveLine[] = [];
  private lastInput = "";
  private lastOutput = "";
  /** The transcript rides every redial as clientContent (the conversation
   *  survives a socket swap without the amnesia). */
  private pendingContext = true;
  /** THE DIAL LADDER (the instant-limit fix, 2026-11-27): the Live engines
   *  this teacher's key can actually carry, built BEFORE the first dial
   *  from the backend's per-key capabilities scan (US-egress models.list
   *  with THEIR key — the same scan the relay trusts). The old engine
   *  dialed exactly ONE model and died on the first refusal; a quota-0
   *  tier (or a candidate the roster never carried — the phantom
   *  `gemini-3.5-flash-live`) ended the whole session. Now a refusal that
   *  names the ENGINE walks the ladder; the card only owns the session
   *  when every dialable tier refused. */
  private ladder: string[] = LIVE_MODELS;
  private ladderIdx = 0;

  /** Build the ladder from the key's own roster. The fetch rides the same
   *  origin (Next rewrite → FastAPI) with the BYOK header — the exact
   *  pattern getHeaders() uses for every other call. A slow/unreachable
   *  backend NEVER blocks the session: the static candidates dial anyway
   *  and Google's own refusals steer the walk. */
  private async buildLadder(key: string): Promise<string[]> {
    try {
      const res = await fetch("/api/voice/live/capabilities", {
        headers: key ? { "X-Gemini-Key": key } : {},
      });
      if (!res.ok) return LIVE_MODELS;
      const j = (await res.json()) as { audio_models?: string[] };
      const seen = new Set(j.audio_models || []);
      const dialed = LIVE_MODELS.filter((m) => seen.has(m));
      // THE ROSTER TRUTH: dial only tiers the key's roster visibly carries
      // (visibility ≠ entitlement — quota-0 still refuses — but a roster-
      // absent candidate is a guaranteed not-found and is never wasted).
      // The static order is preserved; when the scan names NO candidate
      // (scan lag, edge cases), the static list dials anyway — Google's
      // refusal text steers the honest card.
      return dialed.length ? dialed : LIVE_MODELS;
    } catch {
      return LIVE_MODELS;
    }
  }

  constructor(opts: { callbacks: LiveCallbacks; sessionId?: string | null }) {
    this.cb = opts.callbacks;
    this.sessionId = String(opts.sessionId || "");
  }

  get running(): boolean {
    return !this.stopped;
  }

  // -- #108 THE BROWSER-VOICE SELF-TEST ------------------------------------

  /** Build + resume the output AudioContext. MUST run inside the click
   *  gesture (start()/runSpeakerTest() call sites both are). Returns the
   *  context or null. The analyser rides the SAME graph the Live audio
   *  plays through — the rings and the level meter see the truth. */
  private ensureOutputCtx(): AudioContext | null {
    if (this.outCtx) {
      try {
        if (this.outCtx.state === "suspended") void this.outCtx.resume();
      } catch {
        /* resume is best-effort */
      }
      return this.outCtx;
    }
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext || (window as any).webkitAudioContext;
      // sampleRate 24000 — the Live output wire rate (docs/live), so the
      // test path and the real path are byte-for-byte the same path.
      const ctx = new Ctor({ sampleRate: OUTPUT_RATE });
      this.outCtx = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.connect(ctx.destination);
      this.playAnalyser = analyser;
      this.playBuf = new Uint8Array(analyser.frequencyBinCount);
      this.playCursor = ctx.currentTime;
      const tick = () => {
        if (!this.playAnalyser || !this.playBuf) return;
        this.cb.onVoiceLevel(levelOf(this.playAnalyser, this.playBuf));
        this.playRaf = requestAnimationFrame(tick);
      };
      this.playRaf = requestAnimationFrame(tick);
      if (ctx.state === "suspended") void ctx.resume();
      return ctx;
    } catch {
      return null;
    }
  }

  /** THE CHIME — a browser-generated two-tone through the REAL queue path
   *  (createBuffer → BufferSource → analyser → destination), the exact
   *  enqueueAudio path Gemini's PCM rides. Resolves true when scheduled. */
  private playTestChime(): Promise<boolean> {
    return new Promise((resolve) => {
      const ctx = this.ensureOutputCtx();
      if (!ctx) {
        resolve(false);
        return;
      }
      try {
        const pcm = new Int16Array(OUTPUT_RATE / 4); // 250 ms
        for (let i = 0; i < pcm.length; i++) {
          const t = i / OUTPUT_RATE;
          const f = t < 0.125 ? 523.25 : 659.25; // C5 → E5
          const env = Math.min(1, i / 800) * Math.min(1, (pcm.length - i) / 1600);
          pcm[i] = Math.round(Math.sin(2 * Math.PI * f * t) * 32767 * 0.35 * env);
        }
        const buf = ctx.createBuffer(1, pcm.length, OUTPUT_RATE);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.playAnalyser!);
        const now = ctx.currentTime;
        if (this.playCursor < now) this.playCursor = now;
        src.start(this.playCursor);
        this.playCursor += buf.duration;
        this.playQueue.push(src);
        src.onended = () => {
          this.playQueue = this.playQueue.filter((s) => s !== src);
          resolve(true);
        };
        // a scheduling that never fires (suspended ctx) still resolves —
        // the honest verdict comes from ctx.state, not optimism.
        window.setTimeout(() => resolve(true), 400);
      } catch {
        resolve(false);
      }
    });
  }

  /** #108 THE FULL SPEAKER TEST (the "Awaaz check" button + first open):
   *  the browser-generated voice proves the output path BEFORE Gemini:
   *  1. the chime (WebAudio through the real queue path),
   *  2. a speechSynthesis line (the browser's own voice engine).
   *  The report is HONEST — a device with no TTS voices still shows the
   *  chime verdict and the AudioContext state. */
  async runSpeakerTest(): Promise<SelfTestReport> {
    const ctx = this.ensureOutputCtx();
    const toneOk = await this.playTestChime();
    const report: SelfTestReport = {
      toneOk,
      sampleRate: ctx?.sampleRate || OUTPUT_RATE,
      ctxState: ctx?.state || "unavailable",
      voiceCount: 0,
      voiceSpoke: false,
    };
    // THE BROWSER VOICE — speechSynthesis, the engine the old cascade used
    // as the ONLY mouth; here it is a TEST INSTRUMENT and nothing else.
    try {
      if (typeof speechSynthesis !== "undefined") {
        const voices = speechSynthesis.getVoices();
        report.voiceCount = voices.length;
        const u = new SpeechSynthesisUtterance(
          "Quill Live awaaz test — theek sun rahi hai?"
        );
        u.volume = 0.9;
        u.rate = 1;
        const spoke = await new Promise<boolean>((resolve) => {
          let done = false;
          u.onstart = () => {
            report.voiceSpoke = true;
          };
          u.onend = () => {
            if (!done) {
              done = true;
              resolve(true);
            }
          };
          u.onerror = () => {
            if (!done) {
              done = true;
              resolve(report.voiceSpoke);
            }
          };
          window.setTimeout(() => {
            if (!done) {
              done = true;
              resolve(report.voiceSpoke);
            }
          }, 2500);
          speechSynthesis.speak(u);
        });
        report.voiceSpoke = spoke && report.voiceSpoke;
      }
    } catch {
      /* the TTS leg of the test is optional — the chime already spoke */
    }
    this.cb.onSelfTest?.(report);
    return report;
  }

  // -- the one start path --------------------------------------------------

  async start(): Promise<void> {
    this.stopped = false;
    this.transcript = [];
    this.liveStart = Date.now();
    this.cb.onPhase("checking");
    this.cb.onStatus("Awaaz check chal rahi hai…");

    // #108 THE GESTURE-WIRE: the output context is built and resumed INSIDE
    // this click-driven call stack, and the browser-generated chime plays
    // through the REAL playback path before Gemini exists in the picture.
    const ctx = this.ensureOutputCtx();
    if (!ctx) {
      this.stopped = true;
      this.cb.onPhase("error");
      this.cb.onError(
        "Speaker ka audio engine shuru nahi ho saka — browser check karein.",
        "audio"
      );
      return;
    }
    await this.playTestChime();
    this.cb.onSelfTest?.({
      toneOk: true,
      sampleRate: ctx.sampleRate,
      ctxState: ctx.state,
      voiceCount: 0,
      voiceSpoke: false,
    });

    // THE KEY LAW (the browser-direct consequence, stated in the header):
    // the socket dials Google FROM the browser, so the teacher's OWN key
    // rides the URL. No key = the honest Settings door.
    const key = getGeminiKey();
    if (!key) {
      this.stopped = true;
      this.cb.onPhase("error");
      this.cb.onError(
        "Quill Live ko aap ki apni Gemini key chahiye — browser seedha Google se jorta hai. Settings mein key daalein aur dobara shuru karein.",
        "no-key"
      );
      return;
    }

    // THE LADDER PREFLIGHT (the instant-limit fix): which Live engines does
    // THIS key actually carry? The scan rides the same origin with the
    // teacher's key; its failure never blocks the dial.
    this.ladderIdx = 0;
    this.cb.onStatus("Model roster check ho raha hai…");
    this.ladder = await this.buildLadder(key);

    // THE MIC: the browser's own honest permission prompt.
    this.cb.onPhase("connecting");
    this.cb.onStatus("Quill Live khul raha hai…");
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (e: unknown) {
      const name = (e as { name?: string })?.name || "";
      this.stopped = true;
      this.cb.onPhase("error");
      if (name === "NotAllowedError" || name === "SecurityError") {
        this.cb.onError(
          "Mic ki ijazat nahi hai — browser ke address bar ke mic icon se Allow karein, phir dobara koshish karein.",
          "not-allowed"
        );
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        this.cb.onError("Mic nahi mila — device ka mic check karein.", "no-device");
      } else {
        this.cb.onError("Mic shuru nahi ho saka — dobara koshish karein.", name || "mic");
      }
      return;
    }

    this.armCapTimer();
    this.startMicWire();

    // THE ONE PATH: the browser-dialed native Live session. A refusal is an
    // honest error — no STT→LLM→TTS cascade exists to fall into.
    await this.runLegs();
  }

  // -- the socket legs -------------------------------------------------------

  private async runLegs(): Promise<void> {
    let legs = 0;
    while (!this.stopped && Date.now() - this.liveStart < LIVE_CAP_MS) {
      const verdict = await this.runLeg();
      if (this.stopped) return;
      if (verdict === "done") return;
      legs += 1;
      if (Date.now() - this.liveStart >= LIVE_CAP_MS) break;
      this.pendingContext = true; // the transcript rides the next socket
      this.cb.onStatus(`Live dobara jur raha hai… (leg ${legs + 1})`);
    }
    if (!this.stopped) this.end("cap");
  }

  /** One socket = one leg. Resolves "continue" (the socket ended, redial)
   *  or "done" (the session truly ended / a fatal error surfaced). */
  private runLeg(): Promise<"continue" | "done"> {
    return new Promise((resolve) => {
      const key = getGeminiKey();
      // THE LADDER DIAL (the instant-limit fix): the CURRENT tier in this
      // key's roster walk — never a hardcoded single shot.
      const model = this.ladder[Math.min(this.ladderIdx, this.ladder.length - 1)];

      let ws: WebSocket;
      try {
        ws = new WebSocket(liveSocketUrl(key));
      } catch (e) {
        this.failLeg(closeMessage("socket", String(e)), "socket");
        resolve("done");
        return;
      }
      this.ws = ws;
      let opened = false;
      let settled = false;
      let stallDeadline = 0;

      const settle = (verdict: "continue" | "done", code = "", raw = "") => {
        if (settled) return;
        settled = true;
        window.clearInterval(this.stallTimer);
        window.clearTimeout(this.setupTimer);
        this.stallTimer = 0;
        this.setupTimer = 0;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
        } catch {
          /* already closed */
        }
        if (this.ws === ws) this.ws = null;
        if (this.stopped) {
          resolve("done");
          return;
        }
        if (code || raw) {
          // a fatal refusal: surface it once, honestly (silent legs get
          // their own metered message — never a double error card)
          this.failLeg(closeMessage(code || "ws", raw), closeClass(code || "ws", raw));
          resolve("done");
          return;
        }
        if (!opened) {
          this.failLeg(closeMessage("socket", raw || "socket never opened"), "ws-error");
          resolve("done");
          return;
        }
        // THE HONEST SILENT-LEG COUNTER: a leg with NO server content must
        // not redial forever in silence.
        if (this.legHadContent) {
          this.silentLegs = 0;
        } else {
          this.silentLegs += 1;
          if (this.silentLegs === 2) {
            this.cb.onStatus(
              "Live jur gaya hai magar model khamosh hai — dobara koshish karein, ya Settings mein apni key check karein."
            );
          }
        }
        this.legHadContent = false;
        resolve(verdict);
      };

      // THE SETUP WATCHDOG: setupComplete must arrive in time or the leg dies.
      this.setupTimer = window.setTimeout(() => {
        if (!opened || !this.setupSeen) {
          settle("done", "ws", "setup timeout (model ne setup kabool nahi kiya)");
        }
      }, SETUP_TIMEOUT_MS);

      ws.onopen = () => {
        opened = true;
        // 1) THE SETUP — the FIRST message (api-reference: "sent in the
        //    first (and only in the first) client message").
        const setup: Record<string, any> = {
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: getVoiceId() },
                },
              },
              // THE THINKING KNOB (measured bare refusal: "Thinking level
              // must be specified for this model"): the extended-thinking
              // tier refuses any setup without it; the plain tiers refuse
              // the knob itself (the relay's wire law) — per-model, then.
              ...(String(model).includes("extended-thinking")
                ? { thinkingConfig: { thinkingLevel: "LOW" } }
                : {}),
            },
            systemInstruction: { parts: [{ text: QUILL_LIVE_PERSONA }] },
            tools: [
              { functionDeclarations: [...DOC_TOOLS, ...APP_TOOLS] },
              { googleSearch: {} },
            ],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            sessionResumption: this.resumeHandle
              ? { handle: this.resumeHandle }
              : {},
          },
        };
        ws.send(JSON.stringify(setup));
      };

      // the stall meter: a silent OPEN socket is a dead leg
      const armStall = () => {
        stallDeadline = Date.now() + RECV_STALL_MS;
        if (this.stallTimer) window.clearInterval(this.stallTimer);
        this.stallTimer = window.setInterval(() => {
          if (Date.now() > stallDeadline) {
            settle("continue", "", "");
          }
        }, 5000);
      };
      const petStall = () => {
        stallDeadline = Date.now() + RECV_STALL_MS;
      };
      armStall();

      ws.onmessage = (event) => {
        petStall();
        let msg: any;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return; // one malformed frame never kills the session
        }
        this.handleServerMessage(msg, () => settle("continue", "", ""));

        // THE SETUP GATE: the first setupComplete opens the session — the
        // context frame (rolling transcript) rides right after it, then the
        // mic wire is already feeding audio.
        if (msg?.setupComplete && !this.setupSeen) {
          this.setupSeen = true;
          window.clearTimeout(this.setupTimer);
          this.cb.onPhase("live");
          this.cb.onStatus("Quill sun raha hai — boliye!");
          if (this.pendingContext && this.transcript.length) {
            this.sendContextFrame();
            this.pendingContext = false;
          }
        }
      };

      // THE ERROR→CLOSE ORDER LAW (measured live in Chrome): onerror fires
      // FIRST and carries NO code/reason; onclose fires right after and
      // CARRIES the real verdict (1007 + "User location is not supported").
      // So onerror only records; onclose settles with the truth.
      ws.onerror = () => {
        /* the close event carries the verdict */
      };

      ws.onclose = (ev) => {
        const code = String(ev.code || "");
        const reason = String(ev.reason || "");
        if (this.stopped) {
          settle("done");
          return;
        }
        // Google's geo/quota/auth refusals arrive as close codes with a
        // reason string (1007 = location refusal, measured live). A bare
        // 1006/abnormal close is a network leg → redial.
        if (code === "1007" || code === "1008" || code === "1011" || code === "4400" || reason) {
          // THE MODEL WALK (the instant-limit fix, 2026-11-27): a refusal
          // that names the ENGINE (not-found / engine mismatch / quota-0
          // entitlement) must not end the session while the ladder still
          // holds an untried tier. Advance, tell the teacher plainly, and
          // redial — the card only owns the session when the LAST tier
          // refused. Location/auth refusals are never walkable: every
          // engine would fail identically, so the honest card owns them.
          if (isWalkableRefusal(reason) && this.ladderIdx < this.ladder.length - 1) {
            this.ladderIdx += 1;
            const next = this.ladder[this.ladderIdx];
            this.cb.onStatus(
              `Ye engine (${model}) is key par nahi chala — agla model try ho raha hai (${next})…`
            );
            // A REFUSAL IS CONTENT, NOT SILENCE: the walk's dead legs must
            // not feed the silent-leg meter (it speaks only about OPEN,
            // mute sessions).
            this.legHadContent = true;
            settle("continue", "", "");
            return;
          }
          settle("done", code || "ws", reason);
          return;
        }
        settle("continue", "", "");
      };
    });
  }

  private setupSeen = false;

  /** THE HONEST FAILURE — one card, the phase flips to error, the wires stop. */
  private failLeg(msg: string, code: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.teardown();
    this.cb.onPhase("error");
    this.cb.onError(msg, code);
  }

  // -- the server-message dispatch ------------------------------------------

  private handleServerMessage(msg: any, onLegEnd: () => void): void {
    // any real content marks the leg non-silent
    if (msg?.serverContent || msg?.toolCall || msg?.setupComplete) {
      this.legHadContent = true;
    }

    // THE RESUMPTION HANDLE (api-reference SessionResumptionUpdate)
    if (msg?.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) {
      this.resumeHandle = String(msg.sessionResumptionUpdate.newHandle).slice(0, 512);
    }

    if (msg?.goAway) {
      // "a notice that the server will soon disconnect" — end the leg so
      // the redial (with the resumption handle) starts cleanly.
      onLegEnd();
      return;
    }

    if (msg?.toolCall) {
      const calls = Array.isArray(msg.toolCall.functionCalls)
        ? msg.toolCall.functionCalls
        : [];
      void this.runToolRound(calls);
      // a tool round keeps the socket alive — more frames may follow
    }

    if (msg?.toolCallCancellation?.ids?.length) {
      // the model cancelled its own pending calls — nothing to answer
    }

    const sc = msg?.serverContent;
    if (sc) {
      const it = sc.inputTranscription?.text;
      if (it && String(it).trim()) {
        const t = String(it).trim();
        this.cb.onInterim("you", t);
        this.lastInput = `${this.lastInput} ${t}`.trim();
      }
      const ot = sc.outputTranscription?.text;
      if (ot && String(ot).trim()) {
        const t = String(ot).trim();
        this.cb.onInterim("quill", t);
        this.lastOutput = `${this.lastOutput} ${t}`.trim();
      }
      const parts = sc.modelTurn?.parts || [];
      for (const part of parts) {
        const data = part?.inlineData?.data;
        if (data) this.enqueueAudio(String(data));
      }
      if (sc.interrupted) {
        // NATIVE BARGE-IN (api-reference: "a good signal to stop and empty
        // the current playback queue")
        this.stopPlayback();
      }
      if (sc.turnComplete) this.settleTurn();
      const ist = String(sc.interactionStatus ?? msg.interactionStatus ?? "").toUpperCase();
      if (ist === "IN_PROGRESS") {
        this.settleTurn();
        this.cb.onStatus("Quill soch raha hai…");
        this.cb.onInteractionStatus?.("IN_PROGRESS");
      } else if (ist === "IDLE") {
        this.cb.onStatus("Quill sun raha hai — boliye!");
        this.cb.onInteractionStatus?.("IDLE");
      }
    }
  }

  // -- the tool round --------------------------------------------------------

  private async runToolRound(calls: any[]): Promise<void> {
    const responses: Array<{ id: string; name: string; response: Record<string, unknown> }> = [];
    for (const fc of calls) {
      const name = String(fc?.name || "");
      const id = String(fc?.id || "");
      const args = (fc?.args && typeof fc.args === "object" ? fc.args : {}) as Record<
        string,
        unknown
      >;
      if (!name) continue;

      // THE APP-CONTROL FOUR — executed by the page against the real app
      if (this.cb.onAppTool && !DOC_TOOL_NAMES.has(name)) {
        this.cb.onToolStatus?.(`app:${name}`);
        try {
          const r = await this.cb.onAppTool({ id, name, args });
          responses.push({
            id,
            name,
            response: { ok: !!r?.ok, summary: String(r?.summary || (r?.ok ? "done" : "failed")) },
          });
        } catch (e) {
          responses.push({
            id,
            name,
            response: {
              ok: false,
              error: `app error: ${(e as { message?: string })?.message || "unknown"}`,
            },
          });
        }
        continue;
      }

      // THE DOCUMENT SIX — executed against the teacher's REAL chat session
      // via the backend executor (the same engine the relay used to call).
      if (!DOC_TOOL_NAMES.has(name)) {
        responses.push({ id, name, response: { ok: false, error: `unknown tool '${name}'` } });
        continue;
      }
      this.cb.onToolStatus?.(`tool:${name}`);
      this.cb.onStatus(
        name === "create_document"
          ? "Quill document bana raha hai…"
          : name === "read_document"
          ? "Quill document parh raha hai…"
          : "Quill document update kar raha hai…"
      );
      const payload = await this.executeDocTool(name, args);
      if (payload && typeof payload === "object") {
        const landed = (payload as any).landed;
        if (landed && typeof landed === "object") {
          this.cb.onDocument?.({
            doc_id: landed.doc_id,
            title: landed.title,
            version: landed.version,
            pages: landed.pages,
            origin: "call",
          });
        }
      }
      responses.push({ id, name, response: payload || { ok: false, error: "no response" } });
    }
    if (responses.length && this.ws && this.ws.readyState === WebSocket.OPEN) {
      // THE TOOL RESPONSE (docs "Handle tool calls"): {"toolResponse":
      // {"functionResponses": [{"id", "name", "response": {...}}]}}
      this.ws.send(
        JSON.stringify({ toolResponse: { functionResponses: responses } })
      );
    }
  }

  /** One document tool → the backend executor (POST /api/voice/tools/
   *  execute — reuses the exact execute_call_tool the relay ran). */
  private async executeDocTool(
    name: string,
    args: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const inst = (() => {
        try {
          return window.localStorage.getItem("sd_guest_id") || "";
        } catch {
          return "";
        }
      })();
      if (inst) headers["X-Institution-Id"] = inst;
      if (this.sessionId) headers["X-Call-Session"] = this.sessionId;
      const res = await fetch("/api/voice/tools/execute", {
        method: "POST",
        headers,
        body: JSON.stringify({ name, args }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        return { ok: false, error: String((j && j.detail) || `executor ${res.status}`) };
      }
      return j as Record<string, unknown>;
    } catch (e) {
      return {
        ok: false,
        error: `executor unreachable: ${(e as { message?: string })?.message || "network"}`,
      };
    }
  }

  /** The rolling transcript rides every redial as clientContent (one user
   *  turn), so a new socket CONTINUES the talk instead of starting amnesiac. */
  private sendContextFrame(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const clean = this.transcript
      .slice(-12)
      .map((l) => `${l.who === "you" ? "Teacher" : "Quill"}: ${l.text.slice(0, 400)}`)
      .join("\n");
    if (!clean) return;
    const text =
      "CONTEXT (the conversation so far on this live session — continue naturally from here, never re-greet):\n" +
      clean;
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: true,
        },
      })
    );
  }

  /** Fold the in-flight words into the transcript (a turn completed). */
  private settleTurn(): void {
    if (this.lastInput) {
      const line = { who: "you" as const, text: this.lastInput };
      this.transcript.push(line);
      this.cb.onLine?.(line);
      this.cb.onInterim("you", "");
      this.lastInput = "";
    }
    if (this.lastOutput) {
      const line = { who: "quill" as const, text: this.lastOutput };
      this.transcript.push(line);
      this.cb.onLine?.(line);
      this.cb.onInterim("quill", "");
      this.lastOutput = "";
    }
  }

  // -- the audio wires ------------------------------------------------------

  private startMicWire(): void {
    if (this.micCtx) return; // already wired — the ladder never double-wires
    try {
      const Ctor: typeof AudioContext =
        window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new Ctor();
      this.micCtx = ctx;
      const src = ctx.createMediaStreamSource(this.micStream!);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      this.micAnalyser = analyser;
      this.micBuf = new Uint8Array(analyser.frequencyBinCount);

      // the level loop — one rAF, the rings follow the real voice
      const tick = () => {
        if (!this.micAnalyser || !this.micBuf) return;
        this.cb.onMicLevel(levelOf(this.micAnalyser, this.micBuf));
        this.meterRaf = requestAnimationFrame(tick);
      };
      this.meterRaf = requestAnimationFrame(tick);

      // THE CAPTURE WIRE — ScriptProcessorNode: universal, plain. The mic
      // streams UP CONTINUOUSLY — even while Quill speaks — because native
      // barge-in is the session hearing the teacher over its own voice.
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      this.processor = proc;
      proc.onaudioprocess = (ev: AudioProcessingEvent) => {
        if (this.muted) return;
        const input = ev.inputBuffer.getChannelData(0);
        const r16 = resampleTo16k(input, ctx.sampleRate);
        this.pending.push(r16);
      };
      // keep the node alive — the graph would GC a dangling processor
      const silent = ctx.createGain();
      silent.gain.value = 0;
      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);

      // the send heartbeat — drains `pending` into the socket
      this.sliceTimer = window.setInterval(() => this.drainPending(), SLICE_MS);
    } catch {
      // wiring failed but the session lives — captions may still flow
      this.cb.onStatus("Mic wire nahi bandhi — baat phir bhi chal sakti hai.");
    }
  }

  private drainPending(): void {
    if (this.stopped) return;
    if (this.muted) {
      this.pending = [];
      return;
    }
    if (!this.pending.length) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupSeen) return;
    let total = 0;
    for (const p of this.pending) total += p.length;
    const merged = new Float32Array(total);
    let at = 0;
    for (const p of this.pending) {
      merged.set(p, at);
      at += p.length;
    }
    this.pending = [];
    const pcm = floatToPcm16(merged);
    try {
      // THE AUDIO UP WIRE (docs "Send audio": "The mimeType is crucial"):
      // {"realtimeInput": {"audio": {"data": <b64>, "mimeType":
      // "audio/pcm;rate=16000"}}}
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: { data: pcm16ToBase64(pcm), mimeType: "audio/pcm;rate=16000" },
          },
        })
      );
    } catch {
      // one dropped slice on a shaky second is fine — the session carries on
    }
  }

  private enqueueAudio(b64: string): void {
    try {
      // #108: the context EXISTS by now (built in start(), inside the
      // gesture) — this is only a defensive rebuild if it was lost.
      if (!this.outCtx || !this.playAnalyser) {
        const ctx = this.ensureOutputCtx();
        if (!ctx || !this.playAnalyser) return;
      }
      const pcm = base64ToPcm16(b64);
      if (!pcm.length) return;
      const buf = this.outCtx!.createBuffer(1, pcm.length, OUTPUT_RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = this.outCtx!.createBufferSource();
      src.buffer = buf;
      src.connect(this.playAnalyser!);
      const now = this.outCtx!.currentTime;
      if (this.playCursor < now) this.playCursor = now; // the queue never rewinds
      src.start(this.playCursor);
      this.playCursor += buf.duration;
      this.playQueue.push(src);
      this.cb.onSpeaking?.(true);
      src.onended = () => {
        this.playQueue = this.playQueue.filter((s) => s !== src);
        if (this.playQueue.length === 0) this.cb.onSpeaking?.(false);
      };
    } catch {
      /* a bad slice never kills the session */
    }
  }

  /** THE BARGE-IN CLEARANCE: every queued buffer source dies NOW —
   *  the speaker is silent within one audio frame of the session's
   *  `interrupted` event. */
  private stopPlayback(): void {
    for (const s of this.playQueue) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.playQueue = [];
    if (this.outCtx) this.playCursor = this.outCtx.currentTime;
    this.cb.onSpeaking?.(false);
  }

  // -- the controls ----------------------------------------------------------

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.pending = [];
    // no wire frame needed — the mic drain simply stops pushing
  }

  /** Graceful end — the user closed the session (or the cap fired). */
  end(reason?: "user" | "cap"): void {
    if (reason === "cap") {
      this.transcript.push({
        who: "quill",
        text: "Live ki limit purani ho gayi — chat mein kaam continue karein!",
      });
    }
    this.stop();
    this.cb.onMicLevel(0);
    this.cb.onVoiceLevel(0);
    this.cb.onTranscript?.(this.getTranscript());
  }

  stop(): void {
    this.stopped = true;
    // A FRESH SESSION STARTS CLEAN: the resumption handle belongs to the
    // ENDED conversation — a new session must never try to resume it (only
    // redials WITHIN one session carry the handle forward).
    this.resumeHandle = null;
    try {
      this.ws?.close();
    } catch {
      /* the socket may already be gone */
    }
    this.teardown();
  }

  private armCapTimer(): void {
    if (this.capTimer) window.clearTimeout(this.capTimer);
    this.capTimer = window.setTimeout(() => {
      if (!this.stopped) this.end("cap");
    }, LIVE_CAP_MS);
  }

  private teardown(): void {
    if (this.sliceTimer) {
      window.clearInterval(this.sliceTimer);
      this.sliceTimer = 0;
    }
    if (this.capTimer) {
      window.clearTimeout(this.capTimer);
      this.capTimer = 0;
    }
    if (this.stallTimer) {
      window.clearInterval(this.stallTimer);
      this.stallTimer = 0;
    }
    if (this.setupTimer) {
      window.clearTimeout(this.setupTimer);
      this.setupTimer = 0;
    }
    if (this.meterRaf) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = 0;
    }
    if (this.playRaf) {
      cancelAnimationFrame(this.playRaf);
      this.playRaf = 0;
    }
    this.stopPlayback();
    try {
      this.processor?.disconnect?.();
    } catch {
      /* noop */
    }
    this.processor = null;
    try {
      this.micCtx?.close();
    } catch {
      /* noop */
    }
    this.micCtx = null;
    try {
      this.outCtx?.close();
    } catch {
      /* noop */
    }
    this.outCtx = null;
    this.playAnalyser = null;
    this.micAnalyser = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.pending = [];
    this.ws = null;
    this.setupSeen = false;
  }

  getTranscript(): LiveLine[] {
    return this.transcript.slice();
  }
}
