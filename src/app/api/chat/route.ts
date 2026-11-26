import { NextResponse } from "next/server";
import { runAgentTurn } from "@/lib/sonar/brain";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * ONE entry point for both typed chat and the live voice pipeline.
 * Body: { conversationId?, text, source?: "chat" | "voice" }
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const source = body?.source === "voice" ? "voice" : "chat";
    const conversationId =
      typeof body?.conversationId === "string" && body.conversationId
        ? body.conversationId
        : null;
    const chosenTemplate =
      typeof body?.chosenTemplate === "string" && body.chosenTemplate
        ? body.chosenTemplate
        : undefined;

    if (!text) {
      return NextResponse.json(
        { error: "Message khali hai — kuch likh ya bolein." },
        { status: 400 }
      );
    }

    const outcome = await runAgentTurn({
      text,
      conversationId,
      source: source as "chat" | "voice",
      chosenTemplate,
    });

    return NextResponse.json(outcome);
  } catch (e) {
    console.error("[api/chat] failed", e);
    return NextResponse.json(
      {
        error:
          "Golu sochne mein masla hua — dobara koshish karein. (Brain hiccup, aap ka data mehfooz hai)",
      },
      { status: 500 }
    );
  }
}
