import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/documents — all saved papers/letters/notes. */
export async function GET() {
  try {
    const documents = await db.document.findMany({
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        title: true,
        kind: true,
        version: true,
        createdAt: true,
        updatedAt: true,
        conversationId: true,
      },
    });
    return NextResponse.json({ documents });
  } catch (e) {
    console.error("[api/documents] list failed", e);
    return NextResponse.json(
      { error: "Papers load nahi ho saki" },
      { status: 500 }
    );
  }
}
