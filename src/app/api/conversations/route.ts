import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/conversations — list all chats with a one-line preview. */
export async function GET() {
  try {
    const conversations = await db.conversation.findMany({
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: {
        id: true,
        title: true,
        updatedAt: true,
        messages: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: { content: true },
        },
      },
    });
    return NextResponse.json({
      conversations: conversations.map((c) => ({
        id: c.id,
        title: c.title,
        updatedAt: c.updatedAt,
        preview: c.messages[0]?.content?.slice(0, 90) ?? "",
      })),
    });
  } catch (e) {
    console.error("[api/conversations] list failed", e);
    return NextResponse.json(
      { error: "Chats load nahi ho saki" },
      { status: 500 }
    );
  }
}

/** POST /api/conversations — create an empty chat. */
export async function POST() {
  try {
    const conv = await db.conversation.create({ data: { title: "New chat" } });
    return NextResponse.json({ id: conv.id, title: conv.title });
  } catch (e) {
    console.error("[api/conversations] create failed", e);
    return NextResponse.json(
      { error: "Naya chat ban nahi saka" },
      { status: 500 }
    );
  }
}
