import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/voice/transcribe  { audio_base64 } -> { text }
 * Ears of Sonar Live (z-ai ASR, server-side).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const audioBase64 =
      typeof body?.audio_base64 === "string" ? body.audio_base64 : "";
    if (!audioBase64) {
      return NextResponse.json({ error: "Audio nahi mila" }, { status: 400 });
    }
    if (audioBase64.length > 8_000_000) {
      return NextResponse.json(
        { error: "Audio bohat lambi thi — thora kam bolein" },
        { status: 413 }
      );
    }

    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    const zai = await ZAI.create();
    const response = await zai.audio.asr.create({ file_base64: audioBase64 });
    const text = (response?.text ?? "").trim();

    return NextResponse.json({ text });
  } catch (e) {
    console.error("[api/voice/transcribe] failed", e);
    return NextResponse.json(
      { error: "Aap ki awaz samajh nahi aayi — thora saaf bolein" },
      { status: 500 }
    );
  }
}
