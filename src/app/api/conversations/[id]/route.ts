import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/conversations/[id] — full thread + linked papers. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const conv = await db.conversation.findUnique({
      where: { id },
      include: {
        messages: { orderBy: { createdAt: "asc" }, take: 100 },
        documents: {
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            title: true,
            kind: true,
            version: true,
            updatedAt: true,
          },
        },
      },
    });
    if (!conv) {
      return NextResponse.json({ error: "Chat nahi mili" }, { status: 404 });
    }
    return NextResponse.json(conv);
  } catch (e) {
    console.error("[api/conversations/:id] failed", e);
    return NextResponse.json(
      { error: "Chat load nahi ho saki" },
      { status: 500 }
    );
  }
}
