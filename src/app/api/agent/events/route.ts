import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/** GET /api/agent/events — the persistent "upgrades" log (what Golu did). */
export async function GET() {
  try {
    const events = await db.agentEvent.findMany({
      orderBy: { createdAt: "desc" },
      take: 40,
    });
    return NextResponse.json({ events });
  } catch (e) {
    console.error("[api/agent/events] failed", e);
    return NextResponse.json(
      { error: "Activity log load nahi hui" },
      { status: 500 }
    );
  }
}
