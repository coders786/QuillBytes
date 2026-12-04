import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ templateId: string }> }
) {
  const { templateId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.savedTemplates.get(institutionId) || [];
  const idx = list.findIndex((t) => t.id === templateId);
  if (idx < 0) {
    return NextResponse.json({ detail: "Template not found" }, { status: 404 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  list[idx] = { ...list[idx], ...body, updated_at: nowIso() };
  return NextResponse.json({ template: list[idx], durable: false });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ templateId: string }> }
) {
  const { templateId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.savedTemplates.get(institutionId) || [];
  const next = list.filter((t) => t.id !== templateId);
  if (next.length === list.length) {
    return NextResponse.json({ detail: "Template not found" }, { status: 404 });
  }
  store.savedTemplates.set(institutionId, next);
  return NextResponse.json({ ok: true });
}
