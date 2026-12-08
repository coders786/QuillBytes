import { NextResponse } from "next/server";
import type { ComposeFilePayload, ComposeRestorePayload } from "@/lib/api";
import { extractGroqApiKeyFromRequest } from "@/lib/server/ai/groq";
import {
  extractApiKeyFromRequest,
  extractStatusCode,
  formatAiError,
} from "@/lib/server/ai/models";
import {
  emptyIntake,
  runOrchestratedTurnWorkflow,
  sessionToOut,
} from "@/lib/server/ai/orchestratorWorkflow";
import { sniffLanguage } from "@/lib/server/ai/validators";
import {
  getInstitutionId,
  newId,
  nowIso,
  store,
  type ServerComposeSession,
} from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const rows = Array.from(store.sessions.values())
    .filter((s) => s.institution_id === institutionId)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  return NextResponse.json({
    sessions: rows.map((s) => ({
      id: s.id,
      title: s.title || "New paper",
      mode: s.mode || "chat",
      has_paper: Boolean(s.paper || s.document),
      created_at: s.created_at,
      updated_at: s.updated_at,
    })),
  });
}

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = (await req.json().catch(() => ({}))) as {
    first_message?: string | null;
    mode?: string;
    image_data_url?: string;
    images?: Array<{ data_url?: string }>;
    files?: ComposeFilePayload[];
    restore?: ComposeRestorePayload;
    model?: string;
    paper_model?: string;
    thinking_level?: string;
    memory_index?: Array<Record<string, unknown>>;
    template?: string;
    template_base_html?: string;
  };

  const now = nowIso();
  const restore = body.restore;

  const session: ServerComposeSession = {
    id: newId("cmp-"),
    institution_id: institutionId,
    title: restore?.title || "Nayi chat",
    language: restore?.language || sniffLanguage(body.first_message || ""),
    mode: body.mode || "chat",
    paper: restore?.paper ?? null,
    document: restore?.document ?? null,
    intake: restore?.intake ?? emptyIntake(),
    messages: Array.isArray(restore?.history)
      ? restore.history.map((m) => ({ role: m.role, text: m.text, meta: m.meta || null }))
      : [],
    template_picked: body.template || null,
    created_at: now,
    updated_at: now,
  };

  store.sessions.set(session.id, session);

  const images: string[] = [];
  if (body.image_data_url) images.push(body.image_data_url);
  if (Array.isArray(body.images)) {
    for (const img of body.images) {
      if (img?.data_url && !images.includes(img.data_url)) images.push(img.data_url);
    }
  }
  const files = Array.isArray(body.files) ? body.files : [];
  const text = (body.first_message || "").trim();

  if (text || images.length > 0 || files.length > 0) {
    try {
      await runOrchestratedTurnWorkflow({
        session,
        text,
        images,
        files,
        model: body.model,
        paperModel: body.paper_model,
        thinkingLevel: body.thinking_level,
        apiKey: extractApiKeyFromRequest(req),
        groqApiKey: extractGroqApiKeyFromRequest(req),
        memoryIndex: body.memory_index,
        template: body.template,
        templateBaseHtml: body.template_base_html,
        emit: () => {},
      });
    } catch (err) {
      const code = extractStatusCode(err) || 503;
      const msg = err instanceof Error ? err.message : String(err);
      session.messages.push({
        role: "assistant",
        text: formatAiError(err),
        meta: {
          engine_error: true,
          engine_error_reason: msg.slice(0, 300),
          engine_error_detail: { status: code, message: msg.slice(0, 500) },
        },
      });
    }
  }

  return NextResponse.json(sessionToOut(session), { status: 201 });
}
