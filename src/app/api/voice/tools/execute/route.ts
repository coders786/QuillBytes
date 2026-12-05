import { NextResponse } from "next/server";
import { executeLiveVoiceToolWorkflow } from "@/lib/server/ai/liveToolWorkflow";
import { extractApiKeyFromRequest, formatAiError } from "@/lib/server/ai/models";
import { getInstitutionId } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const clientKey = extractApiKeyFromRequest(req);
  const callSessionId = (req.headers.get("x-call-session") || "").trim();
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

  try {
    const res = await executeLiveVoiceToolWorkflow({
      institutionId,
      targetSessionId,
      sessionTitle: body.session_title,
      documentSnapshot: body.document_snapshot,
      name,
      args,
      model: body.model,
      paperModel: body.paper_model,
      thinkingLevel: body.thinking_level,
      apiKey: clientKey,
    });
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
