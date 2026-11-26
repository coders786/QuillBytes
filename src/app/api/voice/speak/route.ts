import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_CHUNK = 950;

/**
 * Sentence-enders include Urdu danda (۔), Arabic question mark (؟) and
 * Arabic comma (،) — otherwise a long Urdu reply never splits and rides
 * to TTS as one giant chunk (the "Urdu speaking breaks" failure).
 */
const SENTENCE_RE = /[^.!?۔؟]+[.!?۔؟]+["']?\s*|[^.!?۔؟]+$/g;

function splitForSpeech(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_CHUNK) return [clean];
  const sentences = clean.match(SENTENCE_RE) || [clean];
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if ((current + s).length <= MAX_CHUNK) {
      current += s;
    } else {
      if (current.trim()) chunks.push(current.trim());
      current = s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.slice(0, 5); // hard cap: spoken replies stay short
}

/**
 * POST /api/voice/speak  { text } -> { chunks: [base64 wav, ...] }
 * Voice of Sonar Live (z-ai TTS, server-side, WAV 24kHz).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) {
      return NextResponse.json({ error: "Text khali hai" }, { status: 400 });
    }

    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    const zai = await ZAI.create();

    const chunks = splitForSpeech(text.slice(0, 4000));
    const audioChunks: string[] = [];
    for (const chunk of chunks) {
      const response = await zai.audio.tts.create({
        input: chunk,
        voice: "tongtong",
        speed: 1.0,
        response_format: "wav",
        stream: false,
      });
      const arrayBuffer = await response.arrayBuffer();
      audioChunks.push(
        Buffer.from(new Uint8Array(arrayBuffer)).toString("base64")
      );
    }

    return NextResponse.json({ chunks: audioChunks, mime: "audio/wav" });
  } catch (e) {
    console.error("[api/voice/speak] failed", e);
    return NextResponse.json(
      { error: "Awaz banane mein masla hua" },
      { status: 500 }
    );
  }
}
