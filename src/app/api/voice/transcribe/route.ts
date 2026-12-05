import { NextResponse } from "next/server";
import { formatAiError, getAiClient } from "@/lib/server/ai/models";
import { transcribeAudioWorkflow } from "@/lib/server/ai/speechWorkflow";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const { ai } = getAiClient(req);
    const fd = await req.formData();
    const audio = fd.get("audio");
    const mimeRaw = String(fd.get("mime") || "").trim().toLowerCase();

    if (!(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json({ detail: "Audio clip khali thi." }, { status: 400 });
    }
    const buf = Buffer.from(await audio.arrayBuffer());
    const mimeType = mimeRaw || audio.type || "audio/webm";

    const text = await transcribeAudioWorkflow(ai, { buffer: buf, mimeType });
    return NextResponse.json({ text, lang: "auto" });
  } catch (err) {
    return NextResponse.json({ detail: formatAiError(err) }, { status: 502 });
  }
}
