import { NextResponse } from "next/server";
import type { ComposeFilePayload, SkillEvent } from "@/lib/api";
import { extractGroqApiKeyFromRequest } from "@/lib/server/ai/groq";
import {
  extractApiKeyFromRequest,
  extractQuotaDetails,
  extractStatusCode,
  formatAiError,
} from "@/lib/server/ai/models";
import {
  runOrchestratedTurnWorkflow,
  sessionToOut,
} from "@/lib/server/ai/orchestratorWorkflow";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const GONE_DETAIL =
  "Compose session not found on this server instance — a restart or redeploy " +
  "rotates isolated per-instance storage, so sessions created before it are gone.";

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const session = store.sessions.get(sessionId);
  if (!session || session.institution_id !== institutionId) {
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

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (ev: SkillEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
        } catch {
          /* stream closed */
        }
      };

      try {
        const updated = await runOrchestratedTurnWorkflow({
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
          regenerate: body.regenerate,
          emit: send,
        });
        send({ type: "final", session: sessionToOut(updated) });
      } catch (err) {
        const upstream = extractStatusCode(err);
        const isGroqErr = Boolean(
          err &&
            typeof err === "object" &&
            (err as { provider?: unknown }).provider === "groq"
        );
        const keySource = isGroqErr
          ? extractGroqApiKeyFromRequest(req)
            ? "byok-groq"
            : "server-groq"
          : extractApiKeyFromRequest(req)
          ? "byok"
          : "server";
        const quota = upstream === 429 && !isGroqErr ? extractQuotaDetails(err) : undefined;
        const retriesAttempted =
          err && typeof err === "object" && typeof (err as { retriesAttempted?: unknown }).retriesAttempted === "number"
            ? (err as { retriesAttempted: number }).retriesAttempted
            : undefined;
        const msg = err instanceof Error ? err.message : String(err);
        const friendly = formatAiError(err);
        session.messages.push({
          role: "assistant",
          text: friendly,
          meta: {
            engine_error: true,
            engine_error_reason: msg.slice(0, 300),
            engine_error_detail: {
              status: upstream || 503,
              key_source: keySource,
              ...(quota ? { quota } : {}),
              message: msg.slice(0, 500),
              ...(retriesAttempted !== undefined ? { retries_attempted: retriesAttempted } : {}),
            },
          },
        });
        send({
          type: "error",
          status_code: upstream || 503,
          upstream_status: upstream,
          ...(retriesAttempted !== undefined ? { retries_attempted: retriesAttempted } : {}),
          detail: friendly,
          dev_debug: {
            status: upstream,
            key_source: keySource,
            ...(quota ? { quota } : {}),
            message: msg.slice(0, 500),
            ...(retriesAttempted !== undefined ? { retries_attempted: retriesAttempted } : {}),
          },
        });
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
}
