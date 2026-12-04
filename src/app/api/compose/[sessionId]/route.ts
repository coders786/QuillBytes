import { NextResponse } from "next/server";
import { sessionToOut } from "@/lib/server/ai/orchestratorWorkflow";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const GONE_DETAIL =
  "Compose session not found on this server instance — a restart or redeploy " +
  "rotates isolated per-instance storage, so sessions created before it are " +
  "gone. Please start a new paper (your chat and draft were on that instance).";

export async function GET(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: GONE_DETAIL }, { status: 404 });
  }
  return NextResponse.json(sessionToOut(s));
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (!s || s.institution_id !== institutionId) {
    return NextResponse.json({ detail: GONE_DETAIL }, { status: 404 });
  }
  const body = (await req.json().catch(() => ({}))) as { title?: string };
  if (typeof body.title === "string" && body.title.trim()) {
    s.title = body.title.trim().slice(0, 255);
    s.updated_at = nowIso();
  }
  return NextResponse.json(sessionToOut(s));
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await context.params;
  const institutionId = getInstitutionId(req);
  const s = store.sessions.get(sessionId);
  if (s && s.institution_id === institutionId) {
    store.sessions.delete(sessionId);
  }
  return NextResponse.json({ ok: true });
}
