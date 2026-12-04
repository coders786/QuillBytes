import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ batchId: string; pageId: string }> }
) {
  const { batchId, pageId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const ext = batch.extractions[pageId];
  if (!ext) {
    return NextResponse.json({ detail: "Extraction not ready for this page" }, { status: 404 });
  }
  return NextResponse.json(ext);
}
