import { NextResponse } from "next/server";
import { getInstitutionId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ templateId: string }> }
) {
  const { templateId } = await context.params;
  const institutionId = getInstitutionId(req);
  const list = store.savedTemplates.get(institutionId) || [];
  const rec = list.find((t) => t.id === templateId);
  if (!rec) {
    return NextResponse.json({ detail: "Template not found" }, { status: 404 });
  }
  rec.use_count = (rec.use_count || 0) + 1;
  rec.last_used_at = nowIso();
  rec.updated_at = nowIso();
  return NextResponse.json({ template: rec, durable: false });
}
