import { NextResponse } from "next/server";
import type { ComposeIntake, SkillEvent } from "@/lib/api";
import { executeLiveVoiceToolWorkflow } from "@/lib/server/ai/liveToolWorkflow";
import { extractApiKeyFromRequest, formatAiError } from "@/lib/server/ai/models";
import { getInstitutionId } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const clientKey = extractApiKeyFromRequest(req);
  const callSessionId = (req.headers.get("x-call-session") || "").trim();
  const wantsNdjson = (req.headers.get("accept") || "").includes("application/x-ndjson");
  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    args?: Record<string, unknown>;
    session_id?: string;
    session_title?: string;
    document_snapshot?: {
      doc_id?: string;
      title?: string;
      html?: string;
      current?: number;
      pages?: number;
      language?: string;
    } | null;
    session_history?: Array<{ role: "teacher" | "assistant"; text: string }>;
    intake?: Partial<ComposeIntake> | null;
    memory_index?: Array<Record<string, unknown>>;
    template?: string | null;
    template_base_html?: string | null;
    model?: string;
    paper_model?: string;
    thinking_level?: string;
  };
  const name = (body.name || "").trim();
  const args = body.args || {};
  const targetSessionId = (body.session_id || callSessionId || "").trim();

  if (!name) {
    return NextResponse.json({ ok: false, error: "tool name required" }, { status: 400 });
  }

  const workflowOpts = {
    institutionId,
    targetSessionId,
    sessionTitle: body.session_title,
    documentSnapshot: body.document_snapshot,
    sessionHistory: body.session_history,
    intakeSnapshot: body.intake,
    memoryIndex: body.memory_index,
    templateId: body.template,
    templateBaseHtml: body.template_base_html,
    name,
    args,
    model: body.model,
    paperModel: body.paper_model,
    thinkingLevel: body.thinking_level,
    apiKey: clientKey,
  };

  if (wantsNdjson) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        const send = (obj: Record<string, unknown>) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
          } catch {
            closed = true;
          }
        };
        try {
          const res = await executeLiveVoiceToolWorkflow({
            ...workflowOpts,
            emit: (ev: SkillEvent) => send({ type: "progress", event: ev }),
          });
          send({ type: "result", payload: res });
        } catch (err) {
          send({ type: "error", ok: false, detail: formatAiError(err) });
        } finally {
          if (!closed) {
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  }

  try {
    const res = await executeLiveVoiceToolWorkflow(workflowOpts);
    if (res.ok === false && res.error) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { ok: false, detail: formatAiError(err) },
      { status: 503 }
    );
  }
}
