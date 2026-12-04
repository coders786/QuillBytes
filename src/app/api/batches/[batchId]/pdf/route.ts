import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  batch.status = "pdf_generated";
  batch.pdf_path = `/api/batches/${batchId}/download/html`;
  batch.updated_at = nowIso();
  return NextResponse.json(batch);
}
