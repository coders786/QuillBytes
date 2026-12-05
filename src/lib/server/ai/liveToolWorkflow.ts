import { getOrCreateTeacherProfile } from "../onboarding";
import { isDocumentArtifact, newId, nowIso, store } from "../store";
import { runSearchGroundingWorkflow } from "./groundingWorkflow";
import { MODELS, getAiClient } from "./models";
import { emptyIntake, runOrchestratedTurnWorkflow } from "./orchestratorWorkflow";

function extractHtmlHeadings(html: string): string[] {
  const out: string[] = [];
  const matches = html.matchAll(/<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi);
  for (const m of matches) {
    const clean = String(m[1] || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (clean) out.push(clean.slice(0, 120));
    if (out.length >= 12) break;
  }
  return out;
}

export async function executeLiveVoiceToolWorkflow(opts: {
  institutionId: string;
  targetSessionId: string;
  name: string;
  args: Record<string, unknown>;
  model?: string;
  paperModel?: string;
  thinkingLevel?: string;
  apiKey?: string | null;
}): Promise<Record<string, unknown>> {
  const { institutionId, targetSessionId, name, args, model, paperModel, thinkingLevel, apiKey } = opts;

  if (name === "search_curriculum" || name === "web_search") {
    const query = String(args.query || args.topic || args.prompt || "").trim();
    if (!query) {
      return { ok: false, error: "query required" };
    }
    const { ai } = getAiClient(apiKey);
    const sr = await runSearchGroundingWorkflow(ai, {
      query,
      allowDegrade: true,
      requestedChatModel: MODELS.SEARCH_LITE,
    });
    return {
      ok: sr.ok,
      name,
      result: {
        answer: sr.text,
        sources: sr.grounding.citations,
        queries: sr.grounding.queries,
        spoken_response_prompt:
          "Reply aloud naturally matching the teacher's spoken language (Pakistani Urdu+English mix or English). Synthesize the key syllabus/board insights clearly without reading raw URLs or markdown, and close with 1 smart follow-up question tailored to their class or paper plan.",
        ...(sr.degradedReason ? { note: sr.degradedReason } : {}),
      },
    };
  }

  let session = targetSessionId ? store.sessions.get(targetSessionId) : undefined;
  const teacherProfile = getOrCreateTeacherProfile(institutionId);

  if (name === "get_session_context") {
    const hasDoc = !!(session && isDocumentArtifact(session.document));
    const doc = hasDoc && isDocumentArtifact(session?.document) ? session.document : null;
    const plain = doc
      ? doc.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      : "";
    const recentMessages = (session?.messages || [])
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 220),
      }))
      .filter((m) => m.text);

    return {
      ok: true,
      name,
      result: {
        session_id: session?.id || targetSessionId || null,
        session_title: session?.title || null,
        language: session?.language || teacherProfile.medium || "english",
        teacher_profile: {
          teacher_name: teacherProfile.teacher_name || null,
          school_name: teacherProfile.school_name || null,
          board: teacherProfile.board || null,
          class_level: teacherProfile.class_level || null,
          medium: teacherProfile.medium || null,
          subjects: teacherProfile.subjects || [],
        },
        intake: session?.intake || null,
        has_document: hasDoc,
        document: doc
          ? {
              doc_id: doc.doc_id,
              title: doc.title,
              version: doc.current,
              pages: doc.pages,
              headings: extractHtmlHeadings(doc.html),
              excerpt: plain.slice(0, 1400),
            }
          : null,
        recent_messages: recentMessages,
        spoken_response_prompt:
          "Use these exact teacher profile, active paper, and chat context facts silently to give a sharp, tailored spoken response. Do not recite raw JSON; connect naturally to what the teacher already has open and ask 1 relevant clarifying or next-step question if helpful.",
      },
    };
  }

  if (!session || session.institution_id !== institutionId) {
    session = {
      id: targetSessionId || newId("cmp-"),
      institution_id: institutionId,
      title: String(args.title || "Voice document").slice(0, 120),
      language: "english",
      mode: "chat",
      paper: null,
      document: null,
      intake: emptyIntake(),
      messages: [],
      template_picked: null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.sessions.set(session.id, session);
  }

  if (name === "read_document") {
    if (!isDocumentArtifact(session.document)) {
      return {
        ok: true,
        name,
        result: {
          has_document: false,
          session_id: session.id,
          teacher_profile: {
            board: teacherProfile.board || null,
            class_level: teacherProfile.class_level || null,
            medium: teacherProfile.medium || null,
            subjects: teacherProfile.subjects || [],
          },
          summary: "No document created yet in this session.",
          spoken_response_prompt:
            "Tell the teacher naturally in their spoken language that no paper is open on screen yet, and ask 1–2 smart questions to help plan what they want to create or discuss.",
        },
      };
    }
    const plain = session.document.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const headings = extractHtmlHeadings(session.document.html);
    return {
      ok: true,
      name,
      result: {
        has_document: true,
        session_id: session.id,
        doc_id: session.document.doc_id,
        title: session.document.title,
        version: session.document.current,
        pages: session.document.pages,
        headings,
        text_excerpt: plain.slice(0, 3600),
        spoken_response_prompt: `Document "${session.document.title}" has ${session.document.pages} page(s). Give an insightful spoken summary matching the teacher's language, point out one useful strength or potential gap (difficulty, marks split, choice, or page balance), and ask 1 targeted follow-up question.`,
      },
    };
  }

  if (name === "get_page_count") {
    if (!isDocumentArtifact(session.document)) {
      return {
        ok: true,
        name,
        result: {
          has_document: false,
          session_id: session.id,
          page_count: 0,
          spoken_response_prompt:
            "Tell the teacher aloud in their language that no document is open yet, and ask what paper or topic they would like to work on.",
        },
      };
    }
    return {
      ok: true,
      name,
      result: {
        has_document: true,
        session_id: session.id,
        title: session.document.title,
        page_count: session.document.pages,
        spoken_response_prompt: `The document currently has ${session.document.pages} page(s). State the exact page count naturally matching the teacher's language, and ask if they want to tighten margins or adjust content to fit fewer pages.`,
      },
    };
  }

  if (name === "set_paper_margins") {
    const margins = String(args.margins || "normal").trim().toLowerCase();
    const mmMatch = margins.match(/(\d+(?:\.\d+)?)\s*mm/);
    const padding = mmMatch
      ? `${mmMatch[1]}mm`
      : margins.includes("narrow")
      ? "10mm"
      : "20mm";

    let landedDoc: Record<string, unknown> | undefined;
    if (isDocumentArtifact(session.document)) {
      session.document.html = session.document.html.replace(
        /padding:\s*[^;]+;/g,
        `padding: ${padding};`
      );
      const nextV = session.document.current + 1;
      session.document.current = nextV;
      session.messages.push({
        role: "assistant",
        text: `Updated document margins to ${padding}.`,
        meta: { voice_action: "set_paper_margins" },
      });
      session.updated_at = nowIso();
      landedDoc = {
        doc_id: session.document.doc_id,
        title: session.document.title,
        version: session.document.current,
        pages: session.document.pages,
        session_id: session.id,
      };
    }
    return {
      ok: true,
      name,
      ...(landedDoc ? { landed: landedDoc } : {}),
      result: {
        margins: padding,
        session_id: session.id,
        spoken_response_prompt: `Margins set to ${padding}. Confirm aloud matching the teacher's language and ask if the spacing looks right on screen.`,
      },
    };
  }

  if (name === "set_max_pages") {
    const maxPages = Math.max(1, Math.min(20, Number(args.maxPages) || 1));
    session.messages.push({
      role: "assistant",
      text: `Set target page budget to ${maxPages} page${maxPages === 1 ? "" : "s"}.`,
      meta: { voice_action: "set_max_pages", maxPages },
    });
    session.updated_at = nowIso();
    const doc = isDocumentArtifact(session.document) ? session.document : null;
    return {
      ok: true,
      name,
      ...(doc
        ? {
            landed: {
              doc_id: doc.doc_id,
              title: doc.title,
              version: doc.current,
              pages: doc.pages,
              session_id: session.id,
            },
          }
        : {}),
      result: {
        maxPages,
        session_id: session.id,
        spoken_response_prompt: `Target page limit set to ${maxPages}. Confirm aloud matching the teacher's language and ask whether to trim questions or tighten margins if needed.`,
      },
    };
  }

  if (
    name === "create_document" ||
    name === "edit_document" ||
    name === "update_section" ||
    name === "append_content" ||
    name === "rewrite_block"
  ) {
    let instruction = String(
      args.brief ||
        args.instruction ||
        args.prompt ||
        args.spec ||
        args.description ||
        args.content ||
        ""
    ).trim();

    if (name === "create_document") {
      const titleHint = args.title ? `Title: ${String(args.title).trim()}. ` : "";
      const langHint = args.language ? `Paper language: ${String(args.language).trim()}. ` : "";
      instruction = `${titleHint}${langHint}${instruction || String(args.title || "").trim()}`.trim();
    } else if (name === "update_section" || name === "rewrite_block") {
      const target = String(args.target || "").trim();
      const details = String(args.instruction || "").trim();
      instruction = `${target ? `Target: ${target}. ` : ""}${details}`.trim();
    } else if (name === "append_content") {
      const after = String(args.after || "").trim();
      const content = String(args.content || "").trim();
      instruction = `Append this new content${after ? ` after "${after}"` : " at the end of the document"}:\n${content}`.trim();
    }

    if (!instruction) {
      return { ok: false, error: "Document instruction required" };
    }

    const updated = await runOrchestratedTurnWorkflow({
      session,
      text: instruction,
      model: model || "auto",
      paperModel: paperModel || "auto",
      thinkingLevel: thinkingLevel || "auto",
      apiKey,
      images: [],
      files: [],
      emit: () => {},
    });

    const rawReply = String(updated.messages[updated.messages.length - 1]?.text || "");
    const doc = isDocumentArtifact(updated.document) ? updated.document : null;
    return {
      ok: true,
      name,
      landed: doc
        ? {
            doc_id: doc.doc_id,
            title: doc.title,
            version: doc.current,
            pages: doc.pages,
            session_id: updated.id,
          }
        : undefined,
      result: {
        status: doc ? "landed" : "replied",
        session_id: updated.id,
        doc_id: doc?.doc_id,
        title: doc?.title,
        version: doc?.current,
        pages: doc?.pages,
        spoken_response_prompt: doc
          ? `Document "${doc.title || "paper"}" (${doc.pages} page(s)) is now visible on screen. Briefly confirm what landed in warm natural speech matching the teacher's language (no markdown or reading the whole paper), highlight 1 thoughtful detail (like marks/sections or page fit), and ask 1 helpful follow-up question (e.g., whether to tweak difficulty, swap a question, adjust margins, or add an answer key).`
          : "Update applied in chat. Respond naturally matching the teacher's language and ask 1 crisp clarifying or next-step question.",
        reply: rawReply.slice(0, 480),
      },
    };
  }

  if (name === "save_call_notes") {
    const note = String(args.note || args.summary || "").trim();
    if (!note) {
      return { ok: false, error: "note required" };
    }
    session.messages.push({
      role: "assistant",
      text: note,
      meta: { voice_note: true },
    });
    session.updated_at = nowIso();
    return {
      ok: true,
      name,
      result: {
        status: "saved",
        session_id: session.id,
        note,
        spoken_response_prompt:
          "Note saved to chat. Confirm naturally matching the teacher's language and ask what they would like to refine or build next.",
      },
    };
  }

  return {
    ok: true,
    name,
    result: { status: "acknowledged", session_id: session.id },
  };
}
