import { NextResponse } from "next/server";
import type { SavedTemplateRecord } from "@/lib/api";
import { getInstitutionId, newId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  const all = store.savedTemplates.get(institutionId) || [];
  const filtered = kind ? all.filter((t) => t.kind === kind) : all;
  return NextResponse.json({
    templates: filtered,
    durable: false,
    count: filtered.length,
  });
}

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  const now = nowIso();
  const rec: SavedTemplateRecord = {
    id: newId("tpl-"),
    institution_id: institutionId,
    name: String(body.name || "Untitled Format").slice(0, 120),
    kind: body.kind === "document" ? "document" : "paper",
    header_json: body.header_json ?? null,
    fonts_json: body.fonts_json ?? null,
    sections_json: body.sections_json ?? null,
    styling_json: body.styling_json ?? null,
    base_html: body.base_html ?? null,
    source: body.source === "manual" ? "manual" : "copied",
    source_session_id: body.source_session_id ?? null,
    source_batch_id: body.source_batch_id ?? null,
    use_count: 0,
    last_used_at: null,
    created_at: now,
    updated_at: now,
  };
  const list = store.savedTemplates.get(institutionId) || [];
  list.unshift(rec);
  store.savedTemplates.set(institutionId, list);
  return NextResponse.json({ template: rec, durable: false }, { status: 201 });
}
