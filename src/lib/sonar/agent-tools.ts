import { db } from "@/lib/db";

/**
 * Sonar agent tools — the hands of the brain.
 * The brain (LLM) decides WHICH tool to run; this module is the ONLY place
 * that touches the database for agent actions, and every execution is logged
 * as an AgentEvent so the UI can show exactly what the agent did and what
 * it upgraded (the "activity feed" + "upgrades log").
 */

export type ToolCall = { name: string; args: Record<string, unknown> };

export type ExecutedTool = {
  name: string;
  summary: string; // Roman Urdu human line for the activity feed
  ok: boolean;
  data?: unknown; // compact result fed back to the brain
  clientAction?: { type: "open_chat" | "open_document"; id: string };
  change?: {
    kind: "document_created" | "document_updated" | "message_written";
    documentId?: string;
    chatId?: string;
    title?: string;
    version?: number;
    summary: string;
  };
};

const str = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v.trim() : fallback;

const asJson = (v: unknown) => {
  try {
    return JSON.stringify(v).slice(0, 2000);
  } catch {
    return undefined;
  }
};

async function logEvent(
  tool: string,
  summary: string,
  conversationId: string | null,
  detail?: unknown
) {
  try {
    await db.agentEvent.create({
      data: {
        tool,
        summary,
        conversationId: conversationId ?? null,
        detail: asJson(detail) ?? null,
      },
    });
  } catch (e) {
    console.error("[agent-tools] failed to log event", tool, e);
  }
}

/* ------------------------------------------------------------------ */
/* Document body generation (focused LLM call, separate from the brain) */
/* ------------------------------------------------------------------ */

const KIND_FORMAT: Record<string, string> = {
  paper:
    "An exam paper: school header line, subject/class line, Section A (short questions) and Section B (long questions), each question numbered with marks in brackets like (2) or (5).",
  worksheet:
    "A practice worksheet: title, name/date line, then numbered practice questions grouped by difficulty (Easy, Medium, Hard).",
  letter:
    "A formal application/letter: To line, school line, date, Subject line, respectful body (Salam, main request, reason, closing), and signature block (Name, Class).",
  notes:
    "Study notes: short heading, then numbered key points with one-line explanations a student can revise quickly.",
};

async function generateDocumentBody(
  title: string,
  kind: string,
  brief: string
): Promise<string> {
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();
  const format = KIND_FORMAT[kind] ?? KIND_FORMAT.paper;
  const completion = await zai.chat.completions.create({
    messages: [
      {
        role: "assistant",
        content:
          "You are the SonarDocs author engine for Pakistani school teachers. Write COMPLETE, print-ready school documents in clean plain text (no markdown symbols, no ** or #). Use numbered questions and clear ALL-CAPS section headings. Write in simple English unless the teacher's request is in Urdu/Roman Urdu — then match their language. Keep it one A4 page worth of content (300-450 words). Never add explanations about yourself.",
      },
      {
        role: "user",
        content: `Write the full document now.\nType: ${kind}\nTitle: ${title}\nFormat: ${format}\nTeacher's request: ${brief || title}`,
      },
    ],
    thinking: { type: "disabled" },
  });
  const body = completion.choices[0]?.message?.content ?? "";
  if (!body.trim()) throw new Error("Author engine returned empty content");
  return body.trim();
}

/* ------------------------------------------------------------------ */
/* Tool executor                                                       */
/* ------------------------------------------------------------------ */

export const TOOL_MANUAL = `
AVAILABLE TOOLS (use only these names):
- look_around            args: {} — see the whole app: how many chats, papers, recent items. Use FIRST when unsure.
- list_chats             args: {} — list recent chats (id, title, preview).
- read_chat              args: {"chat_id": "..."} — read a chat's full messages.
- write_to_chat          args: {"chat_id": "...", "text": "..."} — post a message INTO any chat (as Golu). Use to deliver summaries or follow-ups into another chat.
- search_all             args: {"query": "..."} — search across ALL chats and papers.
- create_document        args: {"title": "...", "kind": "paper|worksheet|letter|notes", "brief": "..."} — generate a COMPLETE new document (exam paper, worksheet, application letter, notes). The brief must carry every detail the user gave (class, subject, topics, marks, school, name...).
- read_document          args: {"doc_id": "..."} — read a paper's full content (read BEFORE editing).
- edit_document          args: {"doc_id": "...", "instruction": "..."} — change an existing paper per the instruction (creates a new version, nothing is lost).
- open_chat              args: {"chat_id": "..."} — open a chat on the user's screen.
- open_document          args: {"doc_id": "..."} — open a paper on the user's screen.
`.trim();

export async function executeTool(
  call: ToolCall,
  activeConversationId: string | null
): Promise<ExecutedTool> {
  const name = call.name;
  const args = call.args ?? {};
  try {
    switch (name) {
      case "look_around": {
        const [chatCount, docCount, recentChats, recentDocs] =
          await Promise.all([
            db.conversation.count(),
            db.document.count(),
            db.conversation.findMany({
              orderBy: { updatedAt: "desc" },
              take: 5,
              select: { id: true, title: true, updatedAt: true },
            }),
            db.document.findMany({
              orderBy: { updatedAt: "desc" },
              take: 5,
              select: {
                id: true,
                title: true,
                kind: true,
                version: true,
                updatedAt: true,
              },
            }),
          ]);
        const summary = `Poora app dekha — ${chatCount} chats, ${docCount} papers`;
        await logEvent("look_around", summary, activeConversationId, {
          chatCount,
          docCount,
        });
        return {
          name,
          ok: true,
          summary,
          data: { chatCount, docCount, recentChats, recentDocs },
        };
      }

      case "list_chats": {
        const chats = await db.conversation.findMany({
          orderBy: { updatedAt: "desc" },
          take: 20,
          select: {
            id: true,
            title: true,
            updatedAt: true,
            messages: {
              take: 1,
              orderBy: { createdAt: "desc" },
              select: { content: true },
            },
          },
        });
        const summary = `Sari chats list kin — ${chats.length} mili`;
        await logEvent("list_chats", summary, activeConversationId, {
          count: chats.length,
        });
        return {
          name,
          ok: true,
          summary,
          data: chats.map((c) => ({
            chat_id: c.id,
            title: c.title,
            updated: c.updatedAt,
            preview: c.messages[0]?.content?.slice(0, 80) ?? "",
          })),
        };
      }

      case "read_chat": {
        const chatId = str(args.chat_id);
        const conv = await db.conversation.findUnique({
          where: { id: chatId },
          include: { messages: { orderBy: { createdAt: "asc" }, take: 40 } },
        });
        if (!conv) {
          return {
            name,
            ok: false,
            summary: "Chat nahi mili",
            data: { error: `chat ${chatId} not found` },
          };
        }
        const summary = `Chat "${conv.title}" parhi`;
        await logEvent("read_chat", summary, activeConversationId, {
          chat_id: chatId,
        });
        return {
          name,
          ok: true,
          summary,
          data: {
            chat_id: conv.id,
            title: conv.title,
            messages: conv.messages.map((m) => ({
              role: m.role,
              content: m.content.slice(0, 500),
            })),
          },
        };
      }

      case "write_to_chat": {
        const chatId = str(args.chat_id);
        const text = str(args.text);
        const conv = await db.conversation.findUnique({
          where: { id: chatId },
        });
        if (!conv || !text) {
          return {
            name,
            ok: false,
            summary: "Chat ya message adhoora tha",
            data: { error: "chat_id or text missing/not found" },
          };
        }
        await db.message.create({
          data: { conversationId: chatId, role: "assistant", content: text },
        });
        await db.conversation.update({
          where: { id: chatId },
          data: { updatedAt: new Date() },
        });
        const summary = `Chat "${conv.title}" mein message likh diya`;
        await logEvent("write_to_chat", summary, activeConversationId, {
          chat_id: chatId,
          text: text.slice(0, 300),
        });
        return {
          name,
          ok: true,
          summary,
          change: {
            kind: "message_written",
            chatId,
            title: conv.title,
            summary: `Chat "${conv.title}" mein naya message`,
          },
          data: { written: true, chat_id: chatId },
        };
      }

      case "search_all": {
        const q = str(args.query);
        if (!q) {
          return {
            name,
            ok: false,
            summary: "Search khali tha",
            data: { error: "empty query" },
          };
        }
        const [chats, docs] = await Promise.all([
          db.conversation.findMany({
            where: { title: { contains: q } },
            take: 8,
            select: { id: true, title: true },
          }),
          db.document.findMany({
            where: {
              OR: [{ title: { contains: q } }, { content: { contains: q } }],
            },
            take: 8,
            select: { id: true, title: true, kind: true, version: true },
          }),
        ]);
        const summary = `"${q}" search kiya — ${chats.length} chats, ${docs.length} papers miley`;
        await logEvent("search_all", summary, activeConversationId, { query: q });
        return {
          name,
          ok: true,
          summary,
          data: { chats, documents: docs },
        };
      }

      case "create_document": {
        const title = str(args.title) || "Untitled paper";
        const kindRaw = str(args.kind, "paper").toLowerCase();
        const kind = KIND_FORMAT[kindRaw] ? kindRaw : "paper";
        const brief = str(args.brief) || title;
        const body = await generateDocumentBody(title, kind, brief);
        const doc = await db.document.create({
          data: {
            title,
            kind,
            content: body,
            conversationId: activeConversationId ?? null,
          },
        });
        // The brain attaches the doc card to the final reply message, so the
        // chat shows exactly ONE card per created paper.
        if (activeConversationId) {
          await db.conversation.update({
            where: { id: activeConversationId },
            data: { updatedAt: new Date() },
          });
        }
        const summary = `Naya ${kind} banaya: "${title}"`;
        await logEvent("create_document", summary, activeConversationId, {
          doc_id: doc.id,
          kind,
        });
        return {
          name,
          ok: true,
          summary,
          change: {
            kind: "document_created",
            documentId: doc.id,
            title,
            version: 1,
            summary: `Naya ${kind}: "${title}"`,
          },
          data: {
            doc_id: doc.id,
            title,
            kind,
            version: 1,
            words: body.split(/\s+/).length,
          },
        };
      }

      case "read_document": {
        const docId = str(args.doc_id);
        const doc = await db.document.findUnique({ where: { id: docId } });
        if (!doc) {
          return {
            name,
            ok: false,
            summary: "Paper nahi mila",
            data: { error: `document ${docId} not found` },
          };
        }
        const summary = `Paper "${doc.title}" parha`;
        await logEvent("read_document", summary, activeConversationId, {
          doc_id: docId,
        });
        return {
          name,
          ok: true,
          summary,
          data: {
            doc_id: doc.id,
            title: doc.title,
            kind: doc.kind,
            version: doc.version,
            content: doc.content.slice(0, 3000),
          },
        };
      }

      case "edit_document": {
        const docId = str(args.doc_id);
        const instruction = str(args.instruction);
        const doc = await db.document.findUnique({ where: { id: docId } });
        if (!doc || !instruction) {
          return {
            name,
            ok: false,
            summary: "Paper ya instruction adhoori thi",
            data: { error: "doc_id or instruction missing/not found" },
          };
        }
        const ZAI = (await import("z-ai-web-dev-sdk")).default;
        const zai = await ZAI.create();
        const completion = await zai.chat.completions.create({
          messages: [
            {
              role: "assistant",
              content:
                "You edit school documents for Pakistani teachers. Apply EXACTLY the requested change to the document. Keep everything else untouched, keep plain-text formatting (numbered questions, ALL-CAPS section headings). Return ONLY the full edited document text — nothing else.",
            },
            {
              role: "user",
              content: `CURRENT DOCUMENT:\n---\n${doc.content}\n---\nREQUESTED CHANGE: ${instruction}\n\nReturn the full edited document now.`,
            },
          ],
          thinking: { type: "disabled" },
        });
        const next = completion.choices[0]?.message?.content?.trim() ?? "";
        if (!next || next.length < 20) {
          return {
            name,
            ok: false,
            summary: "Editor engine ne khali jawab diya",
            data: { error: "editor returned empty content" },
          };
        }
        const updated = await db.document.update({
          where: { id: docId },
          data: { content: next, version: doc.version + 1 },
        });
        const summary = `Paper "${doc.title}" badal diya (v${updated.version})`;
        await logEvent("edit_document", summary, activeConversationId, {
          doc_id: docId,
          instruction: instruction.slice(0, 300),
          version: updated.version,
        });
        return {
          name,
          ok: true,
          summary,
          change: {
            kind: "document_updated",
            documentId: doc.id,
            title: doc.title,
            version: updated.version,
            summary: `"${doc.title}" update — ${instruction.slice(0, 60)}`,
          },
          data: { doc_id: doc.id, version: updated.version },
        };
      }

      case "open_chat": {
        const chatId = str(args.chat_id);
        const conv = await db.conversation.findUnique({
          where: { id: chatId },
        });
        if (!conv) {
          return {
            name,
            ok: false,
            summary: "Chat nahi mili",
            data: { error: "not found" },
          };
        }
        const summary = `Chat "${conv.title}" khola screen par`;
        await logEvent("open_chat", summary, activeConversationId, {
          chat_id: chatId,
        });
        return {
          name,
          ok: true,
          summary,
          clientAction: { type: "open_chat", id: chatId },
          data: { opened: true },
        };
      }

      case "open_document": {
        const docId = str(args.doc_id);
        const doc = await db.document.findUnique({ where: { id: docId } });
        if (!doc) {
          return {
            name,
            ok: false,
            summary: "Paper nahi mila",
            data: { error: "not found" },
          };
        }
        const summary = `Paper "${doc.title}" khola screen par`;
        await logEvent("open_document", summary, activeConversationId, {
          doc_id: docId,
        });
        return {
          name,
          ok: true,
          summary,
          clientAction: { type: "open_document", id: docId },
          data: { opened: true, title: doc.title },
        };
      }

      default:
        return {
          name,
          ok: false,
          summary: `Anjaan tool: ${name}`,
          data: { error: `unknown tool ${name}` },
        };
    }
  } catch (e) {
    console.error(`[agent-tools] tool ${name} failed`, e);
    return {
      name,
      ok: false,
      summary: `Tool ${name} fail hua`,
      data: { error: e instanceof Error ? e.message : "unknown error" },
    };
  }
}
