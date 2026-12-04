import { NextResponse } from "next/server";
import { sessionToOut } from "@/lib/server/ai/orchestratorWorkflow";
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

  const body = (await req.json().catch(() => ({}))) as { version?: number };
  const version = Number(body.version || 0);

  if (isDocumentArtifact(s.document)) {
    const match = (s.document.versions || []).find((v) => v.v === version);
    if (!match) {
      return NextResponse.json({ detail: "Version out of range" }, { status: 422 });
    }
    s.document = {
      ...s.document,
      html: match.html,
      current: match.v,
    };
    s.updated_at = nowIso();
    return NextResponse.json(sessionToOut(s));
  }

  return NextResponse.json({ detail: "No versioned document on this session" }, { status: 404 });
}
