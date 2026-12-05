import { NextResponse } from "next/server";
import { rewriteSelectionWorkflow } from "@/lib/server/ai/documentWorkflow";
import { extractStatusCode, formatAiError, getAiClient } from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    text?: string;
    selection?: string;
    instruction?: string | null;
    language?: string | null;
    thinking_level?: string | null;
  };
  const selection = (body.selection || "").trim();
  if (!selection) {
    return NextResponse.json({ detail: "Selection khali hai." }, { status: 422 });
  }

  try {
    const { ai } = getAiClient(req);
    const replacement = await rewriteSelectionWorkflow(
      ai,
      body.text || "",
      selection,
      body.instruction || "",
      body.thinking_level || undefined
    );
    if (!replacement) {
      return NextResponse.json({ detail: "Replacement tayyar nahi ho saka." }, { status: 422 });
    }
    return NextResponse.json({ replacement });
  } catch (err) {
    const status = extractStatusCode(err) || 503;
    return NextResponse.json({ detail: formatAiError(err) }, { status });
  }
}
