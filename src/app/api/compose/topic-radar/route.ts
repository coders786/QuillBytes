import { NextResponse } from "next/server";
import { runTopicRadarWorkflow } from "@/lib/server/ai/groundingWorkflow";
import { formatAiError, getAiClient } from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const topic = (url.searchParams.get("topic") || "").trim();
  const classLevel = (url.searchParams.get("class_level") || "").trim();
  const subject = (url.searchParams.get("subject") || "").trim();

  if (topic.length < 3) {
    return NextResponse.json({ status: "empty", videos: [], pdfs: [], cached: false });
  }

  if (!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()) {
    return NextResponse.json({ status: "unconfigured", videos: [], pdfs: [], cached: false });
  }

  try {
    const { ai } = getAiClient();
    const res = await runTopicRadarWorkflow(ai, { topic, classLevel, subject });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json(
      { status: "error", detail: formatAiError(err), videos: [], pdfs: [], cached: false },
      { status: 503 }
    );
  }
}
