import { NextResponse } from "next/server";
import { getInstitutionId, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const { batchId } = await context.params;
  const institutionId = getInstitutionId(req);
  const b = store.batches.get(batchId);
  if (!b || b.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found on this server instance" }, { status: 404 });
  }
  return NextResponse.json(b);
}
