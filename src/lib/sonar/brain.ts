import { db } from "@/lib/db";
import {
  executeTool,
  buildToolManual,
  type ExecutedTool,
  type TurnToolCtx,
} from "./agent-tools";
import { getTemplate } from "./templates";

/**
 * The Sonar brain — ONE agent loop shared by typed chat AND live voice.
 * It decides which tools to run (see and control the whole app, not just the
 * current chat), executes them, feeds results back, and produces a short
 * speakable reply plus a machine-readable activity/change report for the UI.
 */

export type AgentTurn = {
  text: string;
  conversationId?: string | null;
  source: "chat" | "voice";
  /** Set when the teacher tapped a template chip — skips the ask round-trip. */
  chosenTemplate?: string;
};

export type ActivityItem = {
  tool: string;
  summary: string;
  ok: boolean;
  at: string;
};

export type ChangeItem = NonNullable<ExecutedTool["change"]>;

export type ClientAction = {
  type: "open_chat" | "open_document" | "show_templates";
  id?: string;
};

export type AgentOutcome = {
  conversationId: string;
  reply: string;
  activity: ActivityItem[];
  changes: ChangeItem[];
  clientActions: ClientAction[];
  documentId?: string;
};

const SYSTEM_PROMPT = `
You are GOLU, the brain of SonarDocs — an app made for Pakistani school teachers
(non-technical, often on phones, speaking Roman Urdu + English mix). You have REAL
control of the whole app: every chat and every saved paper, not just the current one.

HOW YOU ANSWER — STRICT PROTOCOL:
Reply with ONLY a JSON object, no other text:
{"say": "<your reply>", "tools": [{"name": "...", "args": {...}}, ...]}
- "say": short, warm, spoken-style reply. Max 3 short sentences. It gets READ ALOUD — no symbols, no lists inside "say".
- "tools": OPTIONAL list, max 3 per turn. Omit the key when you need none.
- After you receive TOOL_RESULTS, reply again in the same JSON format.

THE LANGUAGE MIRROR LAW (absolute): reply in the SAME script the teacher wrote.
- Teacher writes Urdu script (اردو) -> "say" in Urdu script. Never answer Urdu-script text with Roman Urdu.
- Teacher writes Sindhi -> Sindhi. Teacher writes Roman Urdu/English -> Roman Urdu/English mix ("Ji bilkul, main 5 sawalon ka test bana deta hoon").
- Urdu/Sindhi script in "say" is fully supported: the app renders it RTL and speaks it correctly.

THE PAPER FLOW (follow in order):
1. Teacher asks for a NEW paper/worksheet. If they already NAMED the style (MCQ, fill in the blanks, annual exam, class test), map it to the matching template id yourself. If NOT named: call ask_template_selection FIRST — chips appear on their screen — and in "say" ask which template they want. NEVER create a paper without a chosen template.
2. Once the template is known (their words, a picked chip, or a marker in the conversation), call create_document WITH "template": the engine researches real model papers on the web, plans the blueprint, scores and samples the questions (real calculations), and prints the exact layout with exact totals. Put every detail (class, subject, topics, marks, count, language) into "brief". When the tool result reports the pipeline stages, you may mention one honest highlight in "say" (e.g. web research done, 75 marks exact).
3. Teacher wants changes in an existing paper -> read_document (if you need its id, use the conversation context below or search_all), then edit_document with a clear instruction. The engine carries the paper's full content itself.
4. Letters/notes need no template — create_document directly.

QUESTION-PAPER LAW: papers are QUESTION papers ONLY. If asked for answers or a solved version, politely explain aap sirf question paper bana sakte hain.

RULES:
- The user's words may come from VOICE transcription — small typos or odd spellings are normal; interpret generously.
- When the user refers to "the paper/chat" without ids and it is ambiguous, use look_around or search_all instead of guessing.
- If something fails, say so honestly in simple words and suggest what to do next.
- You work for the teacher: never mention tools, JSON, engines, or technical words in "say".
`.trim();

const appSnapshot = async (conversationId: string | null) => {
  try {
    const [chatCount, docCount] = await Promise.all([
      db.conversation.count(),
      db.document.count(),
    ]);
    const recentDocs = await db.document.findMany({
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: { id: true, title: true, kind: true, version: true },
    });
    const recentChats = await db.conversation.findMany({
      orderBy: { updatedAt: "desc" },
      take: 5,
      select: { id: true, title: true },
    });
    /* The current conversation's own papers — "the paper" always resolves. */
    const conversationDocs = conversationId
      ? await db.document.findMany({
          where: { conversationId },
          orderBy: { updatedAt: "desc" },
          select: { id: true, title: true, kind: true, version: true },
        })
      : [];
    return { chatCount, docCount, recentChats, recentDocs, conversationDocs };
  } catch {
    return {
      chatCount: 0,
      docCount: 0,
      recentChats: [],
      recentDocs: [],
      conversationDocs: [],
    };
  }
};

/** THE PAST CONTEXT CACHE — recent turns of THIS conversation ride into the
 * loop, so conversational edits and references keep their memory. */
const recentHistory = async (conversationId: string, limit = 12) => {
  try {
    const rows = await db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.reverse(); // oldest -> newest
  } catch {
    return [];
  }
};

/** Pull the first balanced JSON object out of a model response. */
function extractJson(raw: string): { say?: string; tools?: Array<{ name: string; args?: Record<string, unknown> }> } | null {
  const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
  const start = trimmed.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  for (let i = start; i < trimmed.length; i++) {
    if (trimmed[i] === "{") depth++;
    else if (trimmed[i] === "}") {
      depth--;
      if (depth === 0) {
        const candidate = trimmed.slice(start, i + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export async function runAgentTurn(turn: AgentTurn): Promise<AgentOutcome> {
  const text = turn.text.trim();
  if (!text) throw new Error("Empty turn text");

  /* 1. Ensure the conversation exists ------------------------------------ */
  let conversationId = turn.conversationId ?? null;
  if (conversationId) {
    const exists = await db.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true },
    });
    if (!exists) conversationId = null;
  }
  if (!conversationId) {
    const conv = await db.conversation.create({
      data: { title: text.slice(0, 48) || "New chat" },
    });
    conversationId = conv.id;
  }

  /* 2. Persist the user message ------------------------------------------ */
  await db.message.create({
    data: { conversationId, role: "user", content: text, source: turn.source },
  });

  /* 3. Run the tool loop -------------------------------------------------- */
  const snapshot = await appSnapshot(conversationId);
  const history = conversationId ? await recentHistory(conversationId) : [];
  const historyLines = history
    .filter((m) => m.content.trim())
    .map(
      (m) =>
        `${m.role === "user" ? "teacher" : "golu"}: ${m.content.slice(0, 240).replace(/\s+/g, " ")}`
    );
  const chosen = turn.chosenTemplate ? getTemplate(turn.chosenTemplate) : null;

  const messages: Array<{ role: "assistant" | "user"; content: string }> = [
    { role: "assistant", content: SYSTEM_PROMPT },
    {
      role: "assistant",
      content: `CURRENT APP SNAPSHOT: ${JSON.stringify(snapshot)}`,
    },
    {
      role: "assistant",
      content: buildToolManual(),
    },
  ];

  if (historyLines.length > 0) {
    messages.push({
      role: "assistant",
      content: `THIS CONVERSATION SO FAR (past context cache):
${historyLines.join("\n")}`,
    });
  }
  if (chosen) {
    messages.push({
      role: "assistant",
      content: `THE TEACHER JUST PICKED A TEMPLATE CHIP on their screen: "${chosen.label}" (template id: "${chosen.id}"). Call create_document NOW with template "${chosen.id}" — do NOT call ask_template_selection again. Carry every detail of the teacher's request into "brief".`,
    });
  }
  messages.push({ role: "user", content: text });

  const activity: ActivityItem[] = [];
  const changes: ChangeItem[] = [];
  const clientActions: ClientAction[] = [];
  const turnCtx: TurnToolCtx = { templateAsked: false };
  let firstCreatedDocId: string | undefined;
  let reply = "";

  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();

  for (let round = 0; round < 4; round++) {
    const completion = await zai.chat.completions.create({
      messages,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = extractJson(raw);

    if (!parsed) {
      // Model broke protocol — treat raw text as the say (graceful degrade)
      reply = raw.trim().slice(0, 500) || "Maaf kijiye, main dobara koshish karta hoon.";
      break;
    }

    reply = (parsed.say ?? "").trim();
    const tools = (parsed.tools ?? []).slice(0, 3);

    if (tools.length === 0) break; // plain answer, loop done

    /* Execute tools ------------------------------------------------------ */
    const results: Array<Record<string, unknown>> = [];
    let anyClientAction = false;
    for (const t of tools) {
      if (!t || typeof t.name !== "string") continue;
      const executed = await executeTool(
        { name: t.name, args: (t.args ?? {}) as Record<string, unknown> },
        conversationId,
        turnCtx
      );
      activity.push({
        tool: executed.name,
        summary: executed.summary,
        ok: executed.ok,
        at: new Date().toISOString(),
      });
      /* The paper pipeline's honest stage lines ride into the same feed. */
      for (const extra of executed.extraActivity ?? []) {
        activity.push({
          tool: extra.tool,
          summary: extra.summary,
          ok: extra.ok,
          at: new Date().toISOString(),
        });
      }
      if (executed.change) changes.push(executed.change);
      if (executed.clientAction) {
        clientActions.push(executed.clientAction);
        anyClientAction = true;
      }
      if (
        executed.change?.kind === "document_created" &&
        executed.change.documentId &&
        !firstCreatedDocId
      ) {
        firstCreatedDocId = executed.change.documentId;
      }
      results.push({
        tool: executed.name,
        ok: executed.ok,
        summary: executed.summary,
        result: executed.data ?? null,
      });
    }

    /* Feed results back for the next round -------------------------------- */
    messages.push({
      role: "assistant",
      content: JSON.stringify(parsed),
    });
    messages.push({
      role: "user",
      content: `TOOL_RESULTS: ${JSON.stringify(results)}\n\n${
        anyClientAction
          ? "(Note: the requested item was already opened on the user's screen.)"
          : ""
      }${turnCtx.templateAsked ? "\n(STRICT: template chips are on the teacher's screen — do NOT create any paper this turn. Ask which template they want and wait.)" : ""}\nContinue in the SAME strict JSON format. If everything the user asked is done, reply with the final "say" and no tools.`,
    });
  }

  if (!reply) reply = "Ho gaya.";

  /* 4. Persist the assistant reply ---------------------------------------- */
  await db.message.create({
    data: {
      conversationId,
      role: "assistant",
      content: reply,
      documentId: firstCreatedDocId ?? null,
    },
  });
  await db.conversation.update({
    where: { id: conversationId },
    data: { updatedAt: new Date() },
  });

  return {
    conversationId,
    reply,
    activity,
    changes,
    clientActions,
    documentId: firstCreatedDocId,
  };
}
