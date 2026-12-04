import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const ordered = [...batch.pages]
    .sort((a, b) => a.sequence_order - b.sequence_order)
    .map((p) => ({
      page_id: p.id,
      sequence_order: p.sequence_order,
      structured_data: batch.extractions[p.id]?.structured_data || null,
    }));
  return NextResponse.json(ordered);
}
