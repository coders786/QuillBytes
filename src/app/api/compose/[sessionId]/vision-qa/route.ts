import { NextResponse } from "next/server";
import { runVisionQaWorkflow } from "@/lib/server/ai/documentWorkflow";
import { formatAiError, getAiClient } from "@/lib/server/ai/models";
import { getInstitutionId, isDocumentArtifact, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Compose session not found on this server instance" }, { status: 404 });
  }
  if (!isDocumentArtifact(s.document)) {
    return NextResponse.json({ detail: "No live A4 document on this session" }, { status: 404 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    doc_id?: string;
    screenshots?: string[];
    thinking_level?: string;
  };
  if (body.doc_id && s.document.doc_id !== body.doc_id.trim()) {
    return NextResponse.json({ detail: "That document is not the live one anymore" }, { status: 409 });
  }

  const screenshots = Array.isArray(body.screenshots) ? body.screenshots : [];
  if (!screenshots.length) {
    return NextResponse.json({
      verdict: "ready",
      issues: [],
      document: null,
      version: s.document.current,
    });
  }

  try {
    const { ai } = getAiClient(req);
    const teacherAsk = s.messages
      .filter((m) => m.role === "teacher")
      .map((m) => m.text)
      .slice(0, 2)
      .join(" ");

    const result = await runVisionQaWorkflow(
      ai,
      s.document,
      screenshots,
      teacherAsk,
      body.thinking_level
    );
    if (result.verdict === "fixed" && result.document) {
      s.document = result.document;
      s.updated_at = nowIso();
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({
      verdict: "unknown",
      issues: [],
      document: null,
      version: s.document.current,
      detail: formatAiError(err),
    });
  }
}
