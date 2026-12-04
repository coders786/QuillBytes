import { isDocumentArtifact, newId, nowIso, store } from "../store";
import { runSearchGroundingWorkflow } from "./groundingWorkflow";
import { MODELS, getAiClient } from "./models";
import { emptyIntake, runOrchestratedTurnWorkflow } from "./orchestratorWorkflow";

export async function executeLiveVoiceToolWorkflow(opts: {
  institutionId: string;
  targetSessionId: string;
  name: string;
  args: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const { institutionId, targetSessionId, name, args } = opts;

  if (name === "search_curriculum" || name === "web_search") {
    const query = String(args.query || args.topic || args.prompt || "").trim();
    if (!query) {
      return { ok: false, error: "query required" };
    }
    const { ai } = getAiClient();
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
        spoken_response_prompt: "Speak to the teacher in warm Urdu summarizing what was found on the web.",
        ...(sr.degradedReason ? { note: sr.degradedReason } : {}),
      },
    };
  }

  let session = targetSessionId ? store.sessions.get(targetSessionId) : undefined;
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
        result: { has_document: false, summary: "No document created yet in this session." },
      };
    }
    const plain = session.document.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return {
      ok: true,
      name,
      result: {
        has_document: true,
        doc_id: session.document.doc_id,
        title: session.document.title,
        version: session.document.current,
        pages: session.document.pages,
        text_excerpt: plain.slice(0, 2500),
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
      model: MODELS.FAST_LITE,
      paperModel: MODELS.FAST_LITE,
      thinkingLevel: "low",
      images: [],
      files: [],
      emit: () => {},
    });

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
        spoken_response_prompt: doc
          ? `Document "${doc.title || "paper"}" is ready on screen. Speak out loud in warm Urdu telling the teacher that the paper is created and ready for review.`
          : "The requested update has been applied on screen. Speak out loud in warm Urdu confirming the change.",
        reply: updated.messages[updated.messages.length - 1]?.text || "",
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
      result: { status: "saved", session_id: session.id, note },
    };
  }

  return {
    ok: true,
    name,
    result: { status: "acknowledged" },
  };
}
