import { NextResponse } from "next/server";
import {
  MODELS,
  buildSmartConfig,
  formatAiError,
  getAiClient,
  selectSmartModel,
} from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const modelParam = url.searchParams.get("model");
  const smartPing = selectSmartModel({
    stage: "rewrite_selection",
    requestedChatModel: modelParam || MODELS.ORCHESTRATOR,
    requestedPaperModel: modelParam || MODELS.ORCHESTRATOR,
    text: "ping",
  });
  const t0 = Date.now();

  try {
    const { ai } = getAiClient();
    const resp = await ai.models.generateContent({
      model: smartPing.model,
      contents: "Reply with exactly: ENGINE_OK",
      config: buildSmartConfig(smartPing, {
        systemInstruction: "Reply concisely with only ENGINE_OK.",
      }) as Parameters<typeof ai.models.generateContent>[0]["config"],
    });
    return NextResponse.json({
      ok: true,
      model: smartPing.model,
      profile: smartPing.parameterProfile,
      elapsed_ms: Date.now() - t0,
      reply: (resp.text || "").slice(0, 80),
    });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      model: smartPing.model,
      elapsed_ms: Date.now() - t0,
      error_class: err instanceof Error ? err.name : "Error",
      error: formatAiError(err),
    });
  }
}
