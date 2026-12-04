import { NextResponse } from "next/server";
import type { MemoryEntry } from "@/lib/types";
import { getInstitutionId, newId, nowIso, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const institutionId = getInstitutionId(req);
  const url = new URL(req.url);
  const search = (url.searchParams.get("search") || "").trim().toLowerCase();
  const category = (url.searchParams.get("category") || "").trim();

  let list = store.memories.get(institutionId) || [];
  if (category && category !== "all") {
    list = list.filter((m) => m.category === category);
  }
  if (search) {
    list = list.filter(
      (m) =>
        m.title.toLowerCase().includes(search) ||
        m.key_pattern.toLowerCase().includes(search) ||
        m.canonical_value.toLowerCase().includes(search)
    );
  }
  return NextResponse.json(list);
}

export async function POST(req: Request) {
  const institutionId = getInstitutionId(req);
  const body = (await req.json().catch(() => ({}))) as Partial<MemoryEntry>;
  const now = nowIso();
  const entry: MemoryEntry = {
    id: newId("mem-"),
    institution_id: institutionId,
    category: body.category || "handwriting_confusion",
    title: String(body.title || "Rule").slice(0, 160),
    key_pattern: String(body.key_pattern || ""),
    canonical_value: String(body.canonical_value || ""),
    context_guidance: body.context_guidance || undefined,
    is_active: true,
    verified_by: String(body.verified_by || "teacher"),
    created_at: now,
    updated_at: now,
  };
  const list = store.memories.get(institutionId) || [];
  list.unshift(entry);
  store.memories.set(institutionId, list);
  return NextResponse.json(entry, { status: 201 });
}
