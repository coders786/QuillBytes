import { NextResponse } from "next/server";
import { MODELS, resolveServerApiKey } from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET() {
  const hasKey = Boolean(resolveServerApiKey());
  return NextResponse.json({
    voices: [
      { id: "Charon", gender: "male", note: "Gehri, bharpoor awaaz — bharose wali (default)" },
      { id: "Puck", gender: "male", note: "Chulak aur josh wali awaaz" },
      { id: "Fenrir", gender: "male", note: "Seedhi, saaf aur wazay awaaz" },
      { id: "Kore", gender: "female", note: "Mazboot, wazay andaz ki awaaz (default)" },
      { id: "Leda", gender: "female", note: "Naram aur mulaim awaaz" },
      { id: "Aoede", gender: "female", note: "Halke, khule andaz ki awaaz" },
    ],
    default_voice: "Charon",
    tts_model: hasKey ? MODELS.TTS : null,
  });
}
