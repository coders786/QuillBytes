import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  const { memoryId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.memories.get(institutionId) || [];
  const item = list.find((m) => m.id === memoryId);
  if (!item) return NextResponse.json({ detail: "Memory rule not found" }, { status: 404 });
  return NextResponse.json(item);
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  const { memoryId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.memories.get(institutionId) || [];
  const idx = list.findIndex((m) => m.id === memoryId);
  if (idx < 0) return NextResponse.json({ detail: "Memory rule not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  list[idx] = { ...list[idx], ...body, updated_at: nowIso() };
  return NextResponse.json(list[idx]);
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  const { memoryId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.memories.get(institutionId) || [];
  store.memories.set(
    institutionId,
    list.filter((m) => m.id !== memoryId)
  );
  return new Response(null, { status: 204 });
}
