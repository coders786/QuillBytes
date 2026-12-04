import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  const { memoryId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.memories.get(institutionId) || [];
  const item = list.find((m) => m.id === memoryId);
  if (!item) return NextResponse.json({ detail: "Memory rule not found" }, { status: 404 });
  item.is_active = !item.is_active;
  item.updated_at = nowIso();
  return NextResponse.json(item);
}
