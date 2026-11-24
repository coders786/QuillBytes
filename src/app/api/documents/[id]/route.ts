import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/documents/[id] — one full document. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const doc = await db.document.findUnique({ where: { id } });
    if (!doc) {
      return NextResponse.json({ error: "Paper nahi mila" }, { status: 404 });
    }
    return NextResponse.json(doc);
  } catch (e) {
    console.error("[api/documents/:id] failed", e);
    return NextResponse.json({ error: "Paper load nahi hua" }, { status: 500 });
  }
}
