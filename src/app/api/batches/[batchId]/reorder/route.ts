import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const b = store.batches.get(batchId);
  if (!b || b.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    pages?: Array<{ page_id: string; sequence_order: number }>;
  };
  const orderMap = new Map<string, number>();
  for (const p of body.pages || []) {
    orderMap.set(p.page_id, p.sequence_order);
  }
  b.pages = b.pages
    .map((p) => ({
      ...p,
      sequence_order: orderMap.get(p.id) ?? p.sequence_order,
    }))
    .sort((a, bPage) => a.sequence_order - bPage.sequence_order);
  b.updated_at = nowIso();
  return NextResponse.json(b);
}
