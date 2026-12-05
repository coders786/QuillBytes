import { NextResponse } from "next/server";
import { formatAiError, getAiClient } from "@/lib/server/ai/models";
import { synthesizeSpeechWorkflow } from "@/lib/server/ai/speechWorkflow";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    text?: string;
    voice?: string;
    style?: string;
  };
  const text = (body.text || "").trim().slice(0, 1200);
  if (!text) {
    return NextResponse.json(
      { detail: "Kuch likha hi nahi — bolne ke liye text chahiye." },
      { status: 422 }
    );
  }

  try {
    const { ai } = getAiClient(req);
    const { wav, voice, model } = await synthesizeSpeechWorkflow(ai, {
      text,
      voice: body.voice,
      style: body.style,
    });
    return new Response(new Uint8Array(wav), {
      headers: {
        "Content-Type": "audio/wav",
        "X-TTS-Voice": voice,
        "X-TTS-Model": model,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return NextResponse.json({ detail: formatAiError(err) }, { status: 503 });
  }
}
