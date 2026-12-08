import { NextResponse } from "next/server";
import type { ComposeFilePayload } from "@/lib/api";
import { extractGroqApiKeyFromRequest } from "@/lib/server/ai/groq";
import { extractApiKeyFromRequest, extractStatusCode, formatAiError } from "@/lib/server/ai/models";
import {
  runOrchestratedTurnWorkflow,
  sessionToOut,
} from "@/lib/server/ai/orchestratorWorkflow";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const GONE_DETAIL =
  "Compose session not found on this server instance — please start a new paper.";

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: GONE_DETAIL }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    text?: string | null;
    image_data_url?: string;
    images?: Array<{ data_url?: string }>;
    files?: ComposeFilePayload[];
    model?: string;
    paper_model?: string;
    thinking_level?: string;
    memory_index?: Array<Record<string, unknown>>;
    template?: string;
    template_base_html?: string;
    regenerate?: boolean;
  };

  const images: string[] = [];
  if (body.image_data_url) images.push(body.image_data_url);
  if (Array.isArray(body.images)) {
    for (const img of body.images) {
      if (img?.data_url && !images.includes(img.data_url)) images.push(img.data_url);
    }
  }
  const files = Array.isArray(body.files) ? body.files : [];
  const text = (body.text || "").trim();

  try {
    await runOrchestratedTurnWorkflow({
      session: s,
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
      regenerate: body.regenerate,
      emit: () => {},
    });
  } catch (err) {
    const code = extractStatusCode(err) || 503;
    const msg = err instanceof Error ? err.message : String(err);
    s.messages.push({
      role: "assistant",
      text: formatAiError(err),
      meta: {
        engine_error: true,
        engine_error_reason: msg.slice(0, 300),
        engine_error_detail: { status: code, message: msg.slice(0, 500) },
      },
    });
  }

  return NextResponse.json(sessionToOut(s));
}
