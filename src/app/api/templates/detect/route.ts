import { NextResponse } from "next/server";
import { detectFormatWorkflow } from "@/lib/server/ai/documentWorkflow";
import { extractStatusCode, formatAiError, getAiClient } from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    image_data_url?: string;
    text?: string;
    thinking_level?: string;
  };
  if (!(body.image_data_url || "").trim() && !(body.text || "").trim()) {
    return NextResponse.json(
      { detail: "Mujhe tasveer ya text dijiye — format copy karne ke liye ek cheez chahiye." },
      { status: 422 }
    );
  }

  try {
    const { ai } = getAiClient(req);
    const suggestion = await detectFormatWorkflow(ai, {
      image_data_url: body.image_data_url,
      text: body.text,
      thinkingLevel: body.thinking_level,
    });
    return NextResponse.json({ suggestion, engine: "model" });
  } catch (err) {
    const status = extractStatusCode(err) || 503;
    return NextResponse.json({ detail: formatAiError(err) }, { status });
  }
}
