import { db } from "@/lib/db";
import {
  AUTHOR_SYSTEM,
  SCHEMA_NOTES,
  balancedJson,
  coerceSpec,
  computeTotalMarks,
  getTemplate,
  isPaperKind,
  looksLikeHtmlDoc,
  PAPER_TEMPLATES,
  renderPaperHtml,
  sanitizePaperHtml,
  stripAnswerSections,
  type GeneratedPaper,
  type PaperSpec,
  type PaperTemplateId,
} from "./templates";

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
  clientAction?: {
    type: "open_chat" | "open_document" | "show_templates";
    id?: string;
  };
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
/* Non-paper body generation (letters/notes keep the plain-text author) */
/* ------------------------------------------------------------------ */

const KIND_FORMAT: Record<string, string> = {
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
  const format = KIND_FORMAT[kind] ?? KIND_FORMAT.letter;
  const completion = await zai.chat.completions.create({
    messages: [
      {
        role: "assistant",
        content:
          "You are the SonarDocs author engine for Pakistani school teachers. Write COMPLETE, print-ready school documents in clean plain text (no markdown symbols, no ** or #). Use numbered points and clear ALL-CAPS section headings. Write in simple English unless the teacher's request is in Urdu/Roman Urdu — then match their language. Keep it one A4 page worth of content (300-450 words). Never add explanations about yourself.",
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
/* THE PAPER AUTHOR (server-side): research -> strict JSON -> render   */
/* ------------------------------------------------------------------ */

/** One web-search research shot (real model-paper structure). Wire-down = skip, never block. */
async function researchShot(brief: string): Promise<{ used: boolean; digest: string }> {
  try {
    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    const zai = await ZAI.create();
    const res = (await zai.functions.invoke("web_search", {
      query: `${brief.slice(0, 120)} model paper exam pattern Pakistan school`,
      num: 4,
    })) as Array<{ name?: string; snippet?: string }>;
    const lines = (Array.isArray(res) ? res : [])
      .slice(0, 4)
      .map((r) => `- ${String(r?.name ?? "").slice(0, 80)}: ${String(r?.snippet ?? "").slice(0, 140)}`)
      .filter((l) => l.length > 4);
    if (lines.length === 0) return { used: false, digest: "" };
    return { used: true, digest: lines.join("\n").slice(0, 900) };
  } catch {
    return { used: false, digest: "" };
  }
}

async function authorCall(
  templateId: PaperTemplateId,
  brief: string,
  research: string,
  retryNote = ""
): Promise<PaperSpec> {
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();
  const completion = await zai.chat.completions.create({
    messages: [
      { role: "assistant", content: AUTHOR_SYSTEM },
      {
        role: "user",
        content: `TEMPLATE: ${templateId}\nSCHEMA: ${SCHEMA_NOTES[templateId]}\n${
          research ? `RESEARCH NOTES (real model-paper references — follow the local pattern):\n${research}\n` : ""
        }${retryNote ? "YOUR PREVIOUS REPLY WAS NOT VALID JSON — return ONLY the JSON object now.\n" : ""}TEACHER'S REQUEST: ${brief}\n\nReturn the strict JSON paper spec now.`,
      },
    ],
    thinking: { type: "disabled" },
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const jsonStr = balancedJson(raw);
  if (!jsonStr) throw new Error("author returned no JSON object");
  const spec = coerceSpec(JSON.parse(jsonStr), templateId);
  if (!spec) throw new Error("author JSON failed validation");
  return spec;
}

/**
 * The full generation pipeline for one paper:
 * research (web search) -> strict JSON spec (retry once) -> code-rendered HTML.
 * Throws with honest messages; the tool layer turns failures into honest UI.
 */
export async function generatePaperHtml(
  templateId: PaperTemplateId,
  brief: string
): Promise<GeneratedPaper> {
  const research = await researchShot(brief);
  let spec: PaperSpec;
  try {
    spec = await authorCall(templateId, brief, research.digest);
  } catch {
    spec = await authorCall(templateId, brief, research.digest, "retry");
  }
  const html = stripAnswerSections(renderPaperHtml(templateId, spec));
  const { total } = computeTotalMarks(templateId, spec);
  return {
    html,
    questionCount: spec.questions.length,
    totalMarks: total,
    researchUsed: research.used,
  };
}

/* ------------------------------------------------------------------ */
/* Tool executor                                                       */
/* ------------------------------------------------------------------ */

const TEMPLATE_MANUAL = PAPER_TEMPLATES.map((t) => `  * ${t.id} — ${t.label}: ${t.desc}`).join("\n");

export function buildToolManual(): string {
  return `
AVAILABLE TOOLS (use only these names):
- look_around            args: {} — see the whole app: how many chats, papers, recent items. Use FIRST when unsure.
- list_chats             args: {} — list recent chats (id, title, preview).
- read_chat              args: {"chat_id": "..."} — read a chat's full messages.
- write_to_chat          args: {"chat_id": "...", "text": "..."} — post a message INTO any chat (as Golu).
- search_all             args: {"query": "..."} — search across ALL chats and papers.
- ask_template_selection args: {} — show the teacher the paper TEMPLATE picker chips on screen. CALL THIS FIRST for every new paper/worksheet when no template is known yet. It opens the choice chips; you just ask which one they want in "say".
- create_document        args: {"title": "...", "kind": "paper|worksheet|letter|notes", "brief": "...", "template": "<template_id>"} — generate a COMPLETE paper/document.
  TEMPLATE LAW: papers/worksheets REQUIRE a template. The teacher must have CHOSEN one (picked a chip, or clearly named the style in their words). If not chosen yet: call ask_template_selection FIRST — never create a paper without it.
- read_document          args: {"doc_id": "..."} — read a paper (read BEFORE editing).
- edit_document          args: {"doc_id": "...", "instruction": "..."} — change an existing paper per the instruction. The engine gets the paper's FULL current content and returns the FULL edited version (new version, nothing lost).
- open_chat              args: {"chat_id": "..."} — open a chat on the user's screen.
- open_document          args: {"doc_id": "..."} — open a paper on the user's screen.

PAPER TEMPLATES (pass this exact id as create_document "template"):
${TEMPLATE_MANUAL}

QUESTION-PAPER LAW (enforced everywhere): papers are QUESTION papers ONLY — never answer keys, never solved versions, never ruled writing lines. Blanks are written INLINE inside the question text as ____ (like real model papers).

CONVERSATIONAL EDIT LAW: when the teacher asks to change/add/remove anything in an existing paper, use edit_document — the engine carries the paper's full current content, so the teacher never has to repeat themselves.`.trim();
}

/** Per-turn execution state — the pipeline-level template door. */
export type TurnToolCtx = { templateAsked: boolean };

export async function executeTool(
  call: ToolCall,
  activeConversationId: string | null,
  turnCtx: TurnToolCtx = { templateAsked: false }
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

      case "ask_template_selection": {
        const summary = "Template chips screen par dikha diye";
        await logEvent("ask_template_selection", summary, activeConversationId, {
          templates: PAPER_TEMPLATES.map((t) => t.id),
        });
        turnCtx.templateAsked = true;
        return {
          name,
          ok: true,
          summary,
          clientAction: { type: "show_templates" },
          data: {
            question: "Kaunsa template chahiye?",
            hint: "STOP — chips are now on the teacher's screen. Do NOT call create_document this turn. In 'say', ask which template they want, then WAIT for their pick (next message).",
            templates: PAPER_TEMPLATES.map((t) => ({
              id: t.id,
              label: t.label,
              desc: t.desc,
            })),
          },
        };
      }

      case "create_document": {
        const title = str(args.title) || "Untitled paper";
        const kindRaw = str(args.kind, "paper").toLowerCase();
        const brief = str(args.brief) || title;

        /* PAPERS/WORKSHEETS: the template door is enforced by the pipeline,
           not just the prompt — no template chosen means NO paper. */
        if (isPaperKind(kindRaw)) {
          const templateId = str(args.template);
          const template = getTemplate(templateId);
          if (template && turnCtx.templateAsked) {
            /* The door swung BOTH ways: an ask fired this turn and no chip
               was picked yet — no paper until the teacher's next message. */
            return {
              name,
              ok: false,
              summary: "Template abhi chuna nahi gaya — teacher ki choice ka intezar",
              data: {
                error: "awaiting_teacher_choice",
                hint: "The template chips are on the teacher's screen. Do not create the paper this turn — ask which template they want in 'say' and wait for their next message.",
              },
            };
          }
          if (!template) {
            return {
              name,
              ok: false,
              summary: "Template chuna nahi gaya — pehle teacher se poochein",
              data: {
                error: "template_required",
                hint: "The teacher has not chosen a template yet. Call ask_template_selection first, then create_document with the chosen template id.",
                templates: PAPER_TEMPLATES.map((t) => ({
                  id: t.id,
                  label: t.label,
                })),
              },
            };
          }
          const paper = await generatePaperHtml(template.id, brief);
          const doc = await db.document.create({
            data: {
              title,
              kind: kindRaw,
              content: paper.html,
              conversationId: activeConversationId ?? null,
            },
          });
          if (activeConversationId) {
            await db.conversation.update({
              where: { id: activeConversationId },
              data: { updatedAt: new Date() },
            });
          }
          await logEvent(
            paper.researchUsed ? "web_search_research" : "author_no_research",
            paper.researchUsed
              ? `Model paper research web search se hui (${template.label})`
              : "Research wire down thi — template pattern se paper bana",
            activeConversationId,
            { doc_id: doc.id, template: template.id }
          );
          const summary = `Naya ${kindRaw} banaya (${template.label}): "${title}" — ${paper.questionCount} sawal`;
          await logEvent("create_document", summary, activeConversationId, {
            doc_id: doc.id,
            kind: kindRaw,
            template: template.id,
            questions: paper.questionCount,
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
              summary: `Naya ${kindRaw} (${template.label}): "${title}"`,
            },
            data: {
              doc_id: doc.id,
              title,
              kind: kindRaw,
              template: template.id,
              version: 1,
              questions: paper.questionCount,
              total_marks: paper.totalMarks,
              question_paper_only: true,
            },
          };
        }

        /* LETTERS/NOTES: plain-text author (unchanged behavior). */
        const kind = KIND_FORMAT[kindRaw] ? kindRaw : "letter";
        const body = await generateDocumentBody(title, kind, brief);
        const doc = await db.document.create({
          data: {
            title,
            kind,
            content: body,
            conversationId: activeConversationId ?? null,
          },
        });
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
            is_html_paper: looksLikeHtmlDoc(doc.content),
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

        const runEditor = async (retryNote: string): Promise<string> => {
          const ZAI = (await import("z-ai-web-dev-sdk")).default;
          const zai = await ZAI.create();
          const isHtml = looksLikeHtmlDoc(doc.content);
          const system = isHtml
            ? "You edit school question papers for Pakistani teachers. You receive the paper's COMPLETE current HTML and an instruction. Apply EXACTLY the requested change and return the COMPLETE edited HTML document — full marker comment, full <div class=\"sd-paper\">...</div>, same structure, styles and language, nothing summarized or truncated. Change only what the instruction requires. HARD LAW: keep it a QUESTION paper — never add an answer key, answers, or ruled writing lines; blanks stay inline as ____ inside question text. Return ONLY the HTML, nothing else."
            : "You edit school documents for Pakistani teachers. Apply EXACTLY the requested change to the document. Keep everything else untouched, keep plain-text formatting (numbered questions, ALL-CAPS section headings). Return ONLY the full edited document text — nothing else.";
          const completion = await zai.chat.completions.create({
            messages: [
              { role: "assistant", content: system },
              {
                role: "user",
                content: `CURRENT ${isHtml ? "HTML DOCUMENT" : "DOCUMENT"}:\n---\n${doc.content}\n---\nREQUESTED CHANGE: ${instruction}${retryNote}\n\nReturn the full edited ${isHtml ? "HTML" : "document"} now.`,
              },
            ],
            thinking: { type: "disabled" },
          });
          return (completion.choices[0]?.message?.content ?? "").trim();
        };

        /* The FULL previous content rides into the editor call above (no
           truncation). Validate the edited output before saving. */
        let next = await runEditor("");
        const isHtmlDoc = looksLikeHtmlDoc(doc.content);
        const validHtml =
          isHtmlDoc && next.includes("sd-paper") && next.length >= Math.min(300, doc.content.length / 4);
        const validText = !isHtmlDoc && next.length >= 20;
        if (!validHtml && !validText) {
          next = await runEditor(
            "\n(YOUR PREVIOUS REPLY WAS INCOMPLETE — return the COMPLETE document exactly as required, nothing else.)"
          );
        }
        const finalValid =
          (isHtmlDoc && next.includes("sd-paper") && next.length >= Math.min(300, doc.content.length / 4)) ||
          (!isHtmlDoc && next.length >= 20);
        if (!finalValid) {
          return {
            name,
            ok: false,
            summary: "Editor engine ne adhoora jawab diya",
            data: { error: "editor returned incomplete document" },
          };
        }
        const guarded = isHtmlDoc
          ? sanitizePaperHtml(stripAnswerSections(next))
          : next;
        const updated = await db.document.update({
          where: { id: docId },
          data: { content: guarded, version: doc.version + 1 },
        });
        const summary = `Paper "${doc.title}" badal diya (v${updated.version})`;
        await logEvent("edit_document", summary, activeConversationId, {
          doc_id: docId,
          instruction: instruction.slice(0, 300),
          version: updated.version,
          carried_full_html: isHtmlDoc,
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
