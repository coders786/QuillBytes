import type { ComposeIntake, SkillEvent } from "@/lib/api";
import { getOrCreateTeacherProfile } from "../onboarding";
import { isDocumentArtifact, newId, nowIso, store } from "../store";
import { runSearchGroundingWorkflow } from "./groundingWorkflow";
import { MODELS, getAiClient } from "./models";
import {
  emptyIntake,
  runOrchestratedTurnWorkflow,
  searchDeviceLibrary,
} from "./orchestratorWorkflow";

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
  sessionTitle?: string;
  documentSnapshot?: {
    doc_id?: string;
    title?: string;
    html?: string;
    current?: number;
    pages?: number;
    language?: string;
  } | null;
  sessionHistory?: Array<{ role: "teacher" | "assistant"; text: string }>;
  intakeSnapshot?: Partial<ComposeIntake> | null;
  memoryIndex?: Array<Record<string, unknown>>;
  templateId?: string | null;
  templateBaseHtml?: string | null;
  emit?: (ev: SkillEvent) => void;
  name: string;
  args: Record<string, unknown>;
  model?: string;
  paperModel?: string;
  thinkingLevel?: string;
  apiKey?: string | null;
}): Promise<Record<string, unknown>> {
  const {
    institutionId,
    targetSessionId,
    sessionTitle,
    documentSnapshot,
    sessionHistory,
    intakeSnapshot,
    memoryIndex,
    templateId,
    templateBaseHtml,
    emit: rawEmit,
    name,
    args,
    model,
    paperModel,
    thinkingLevel,
    apiKey,
  } = opts;
  const emit = rawEmit || (() => {});

  if (name === "search_curriculum" || name === "web_search") {
    const query = String(args.query || args.topic || args.prompt || "").trim();
    if (!query) {
      return { ok: false, error: "query required" };
    }
    const skillKey = name === "search_curriculum" ? "research_data" : "web_search";
    emit({
      type: "skill",
      skill: skillKey,
      status: "running",
      detail: query.slice(0, 72),
    });
    const { ai } = getAiClient(apiKey);
    const sr = await runSearchGroundingWorkflow(ai, {
      query,
      allowDegrade: true,
      requestedChatModel: MODELS.SEARCH_LITE,
    });
    emit({
      type: "skill",
      skill: skillKey,
      status: sr.ok ? "done" : "failed",
      summary: sr.ok ? `${sr.grounding.citations.length} source(s) checked` : sr.degradedReason,
      ms: sr.elapsedMs,
    });
    return {
      ok: sr.ok,
      name,
      result: {
        answer: sr.text,
        sources: sr.grounding.citations,
        queries: sr.grounding.queries,
        spoken_response_prompt:
          "Reply aloud naturally matching the teacher's spoken language (Pakistani Urdu+English mix, Sindhi, or English). Synthesize key syllabus/board insights clearly without reading raw URLs or markdown, and close with 1 smart follow-up question.",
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

  const snapshotDoc =
    documentSnapshot && typeof documentSnapshot.html === "string" && documentSnapshot.html.trim()
      ? {
          kind: "html" as const,
          doc_id: String(documentSnapshot.doc_id || "doc_1"),
          title: String(documentSnapshot.title || sessionTitle || "Untitled"),
          language: documentSnapshot.language || teacherProfile.medium || "english",
          html: documentSnapshot.html,
          versions: [
            {
              v: Number(documentSnapshot.current) || 1,
              html: documentSnapshot.html,
              origin: "restore",
            },
          ],
          current: Number(documentSnapshot.current) || 1,
          pages: Number(documentSnapshot.pages) || 1,
        }
      : null;

  if (!session || session.institution_id !== institutionId) {
    session = {
      id: targetSessionId || newId("cmp-"),
      institution_id: institutionId,
      title: String(args.title || sessionTitle || snapshotDoc?.title || "Voice document").slice(0, 120),
      language: snapshotDoc?.language || "english",
      mode: "chat",
      paper: null,
      document: snapshotDoc,
      intake: emptyIntake(),
      messages: [],
      template_picked: templateId || null,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    store.sessions.set(session.id, session);
  } else if (!session.document && snapshotDoc) {
    session.document = snapshotDoc;
  }

  // Hydrate history, intake, and picked template on cold/rotated serverless instances
  if (session.messages.length === 0 && Array.isArray(sessionHistory) && sessionHistory.length > 0) {
    session.messages = sessionHistory
      .slice(-24)
      .map((m) => ({
        role: m.role === "teacher" ? ("teacher" as const) : ("assistant" as const),
        text: String(m.text || "").trim().slice(0, 3000),
      }))
      .filter((m) => m.text);
  }
  if (intakeSnapshot && typeof intakeSnapshot === "object") {
    const targetIntake = session.intake || (session.intake = emptyIntake());
    const targetRec = targetIntake as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(intakeSnapshot)) {
      if (v !== undefined && v !== null && v !== "" && !targetRec[k]) {
        targetRec[k] = v;
      }
    }
  }
  if (templateId && !session.template_picked) {
    session.template_picked = templateId;
  }

  if (name === "recall_papers") {
    const query = String(args.query || "").trim();
    if (!query) {
      return { ok: false, error: "query required" };
    }
    emit({ type: "skill", skill: "recall_paper", status: "running", detail: query.slice(0, 64) });
    const recalled = searchDeviceLibrary(memoryIndex || [], query);
    emit({
      type: "skill",
      skill: "recall_paper",
      status: "done",
      summary: recalled.found ? String(recalled.artifact?.title || recalled.chat_title || "Found") : "No saved match",
    });
    return {
      ok: true,
      name,
      recalled_chat_id: recalled.found ? recalled.chat_id : undefined,
      recalled_title: recalled.found ? recalled.artifact?.title || recalled.chat_title : undefined,
      open_top: Boolean(args.open_top !== false && recalled.found),
      result: {
        found: recalled.found,
        empty_library: recalled.empty_library,
        chat_id: recalled.chat_id,
        title: recalled.artifact?.title || recalled.chat_title || null,
        alternates: recalled.alternates || [],
        spoken_response_prompt: recalled.found
          ? `Found saved paper "${recalled.artifact?.title || recalled.chat_title}". Confirm naturally and ask if they want edits or a new version.`
          : "Tell the teacher clearly that no matching saved paper was found in their library yet, and offer to draft a fresh one.",
      },
    };
  }

  if (name === "read_document") {
    emit({ type: "skill", skill: "check_paper", status: "running", detail: "Reading active A4 paper" });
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
    emit({ type: "skill", skill: "check_paper", status: "done", summary: `${session.document.pages} page(s)` });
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
    emit({ type: "skill", skill: "set_layout", status: "running", detail: "Adjusting A4 margins" });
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
        document: session.document,
        messages_tail: session.messages.slice(-4),
      };
    }
    emit({ type: "skill", skill: "set_layout", status: "done", summary: padding });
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
              document: doc,
              messages_tail: session.messages.slice(-4),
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
      memoryIndex: memoryIndex || [],
      template: templateId || undefined,
      templateBaseHtml: templateBaseHtml || undefined,
      emit,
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
            document: doc,
            messages_tail: updated.messages.slice(-4),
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

  if (name === "save_teacher_context") {
    const intake = session.intake || (session.intake = emptyIntake());
    const updatedFields: string[] = [];
    const teacherName = String(args.teacher_name || "").trim().slice(0, 80);
    const schoolName = String(args.school_name || "").trim().slice(0, 120);
    const board = String(args.board || "").trim().slice(0, 80);
    const classLevel = String(args.class_level || "").trim().slice(0, 60);
    const medium = String(args.medium || "").trim().toLowerCase().slice(0, 40);
    const subjectsRaw = Array.isArray(args.subjects)
      ? args.subjects.map((s) => String(s).trim().slice(0, 60)).filter(Boolean)
      : [];

    if (teacherName) {
      teacherProfile.teacher_name = teacherName;
      updatedFields.push("teacher_name");
    }
    if (schoolName) {
      teacherProfile.school_name = schoolName;
      intake.school_name = schoolName;
      updatedFields.push("school_name");
    }
    if (board) {
      teacherProfile.board = board;
      updatedFields.push("board");
    }
    if (classLevel) {
      teacherProfile.class_level = classLevel;
      intake.class_or_grade = classLevel;
      updatedFields.push("class_level");
    }
    if (medium === "english" || medium === "urdu" || medium === "sindhi") {
      teacherProfile.medium = medium;
      updatedFields.push("medium");
    }
    if (subjectsRaw.length) {
      const merged = Array.from(
        new Set([...(teacherProfile.subjects || []), ...subjectsRaw])
      ).slice(0, 15);
      teacherProfile.subjects = merged;
      if (!intake.subject_name) {
        intake.subject_name = subjectsRaw[0];
      }
      updatedFields.push("subjects");
    }
    const examType = String(args.exam_type || "").trim().slice(0, 60);
    if (examType) {
      intake.exam_type = examType;
      updatedFields.push("exam_type");
    }
    if (args.total_marks !== undefined && Number(args.total_marks) > 0) {
      intake.total_marks = String(Math.round(Number(args.total_marks)));
      updatedFields.push("total_marks");
    }
    const duration = String(args.duration || "").trim().slice(0, 40);
    if (duration) {
      intake.duration = duration;
      updatedFields.push("duration");
    }
    const questionStyle = String(args.question_style || "").trim().slice(0, 80);
    if (questionStyle) {
      intake.question_style = questionStyle;
      updatedFields.push("question_style");
    }
    const topics = String(args.topics || "").trim().slice(0, 200);
    if (topics) {
      intake.topics = topics;
      updatedFields.push("topics");
    }

    teacherProfile.updated_at = nowIso();
    session.updated_at = nowIso();
    emit({
      type: "skill",
      skill: "remember_correction",
      status: "done",
      summary: updatedFields.length ? updatedFields.join(", ") : "Context noted",
    });

    return {
      ok: true,
      name,
      profile_updated: teacherProfile,
      result: {
        status: "saved",
        session_id: session.id,
        saved_fields: updatedFields,
        teacher_profile: {
          teacher_name: teacherProfile.teacher_name || null,
          school_name: teacherProfile.school_name || null,
          board: teacherProfile.board || null,
          class_level: teacherProfile.class_level || null,
          medium: teacherProfile.medium || null,
          subjects: teacherProfile.subjects || [],
        },
        spoken_response_prompt:
          "Briefly acknowledge the saved teaching context naturally in the teacher's language and continue seamlessly.",
      },
    };
  }

  return {
    ok: true,
    name,
    result: { status: "acknowledged", session_id: session.id },
  };
}
