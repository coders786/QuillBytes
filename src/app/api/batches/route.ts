import { NextResponse } from "next/server";
import type { DocumentPage } from "@/lib/types";
import { getInstitutionId, newId, nowIso, store, type ServerBatch } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const rows = Array.from(store.batches.values())
    .filter((b) => b.institution_id === institutionId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return NextResponse.json(rows);
}

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const fd = await req.formData();
  const title = String(fd.get("title") || "Untitled Batch").slice(0, 200);
  const language = String(fd.get("language") || "sindhi");
  const subject = String(fd.get("subject") || "General");
  const templateType = String(fd.get("template_type") || "exam_paper");
  const files = fd.getAll("files").filter((f): f is File => f instanceof File);

  if (!files.length) {
    return NextResponse.json({ detail: "Please upload at least one page image." }, { status: 422 });
  }

  const batchId = newId("batch-");
  const now = nowIso();
  const pages: DocumentPage[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const pageId = newId("page-");
    const bytes = Buffer.from(await file.arrayBuffer());
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || `page_${i + 1}.jpg`;
    const storageKey = `uploads/${batchId}/${pageId}_${safeName}`;
    store.storageBlobs.set(storageKey, {
      bytes,
      mime: file.type || "image/jpeg",
    });
    const publicPath = `/storage/${storageKey}`;
    pages.push({
      id: pageId,
      batch_id: batchId,
      original_filename: file.name,
      file_path: publicPath,
      processed_file_path: publicPath,
      file_size_bytes: bytes.length,
      image_width: 0,
      image_height: 0,
      sequence_order: i + 1,
      suggested_page_number: i + 1,
      order_confidence: "high",
      is_order_confirmed: true,
      blur_score: 100,
      skew_angle: 0,
      is_blurry: false,
      is_duplicate: false,
      preprocessing_log: [],
      created_at: now,
    });
  }

  const batch: ServerBatch = {
    id: batchId,
    institution_id: institutionId,
    title,
    template_type: templateType,
    language,
    subject,
    status: "uploaded",
    total_pages: pages.length,
    created_at: now,
    updated_at: now,
    pages,
    extractions: {},
  };

  store.batches.set(batchId, batch);
  return NextResponse.json(batch, { status: 201 });
}
