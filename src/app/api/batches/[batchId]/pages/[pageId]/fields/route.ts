import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ batchId: string; pageId: string }> }
) {
  const { batchId, pageId } = await context.params;
  const institutionId = getInstitutionId(req);
  const batch = store.batches.get(batchId);
  if (!batch || batch.institution_id !== institutionId) {
    return NextResponse.json({ detail: "Batch not found" }, { status: 404 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    field_path?: string;
    corrected_value?: string;
  };
  const ext = batch.extractions[pageId];
  if (ext && body.field_path && body.corrected_value !== undefined) {
    const parts = body.field_path.split(".");
    let cur: any = ext.structured_data;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur && typeof cur === "object") cur = cur[parts[i]];
    }
    if (cur && typeof cur === "object") {
      cur[parts[parts.length - 1]] = body.corrected_value;
    }
    batch.updated_at = nowIso();
  }
  return NextResponse.json({ ok: true });
}
