import { NextResponse } from "next/server";
import {
  extractGroqApiKeyFromRequest,
  GROQ_PAPER_MODEL,
  resolveGroqServerApiKey,
  testGroqKeyPing,
} from "@/lib/server/ai/groq";
import {
  buildSmartConfig,
  extractApiKeyFromRequest,
  extractQuotaDetails,
  extractStatusCode,
  formatAiError,
  getAiClient,
  selectSmartModel,
} from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const modelParam = url.searchParams.get("model");
  const providerParam = url.searchParams.get("provider");

  if (providerParam === "groq" || modelParam === GROQ_PAPER_MODEL) {
    const headerKey = extractGroqApiKeyFromRequest(req);
    const resolvedKey = resolveGroqServerApiKey(headerKey);
    const ping = await testGroqKeyPing(resolvedKey);
    return NextResponse.json({
      ...ping,
      provider: "groq",
      key_source: headerKey ? "byok" : "server",
    });
  }

  const hasByok = Boolean(extractApiKeyFromRequest(req));
  const smartPing = selectSmartModel({
    stage: "rewrite_selection",
    requestedChatModel: modelParam || "auto",
    requestedPaperModel: modelParam || "auto",
    text: "ping",
  });
  const t0 = Date.now();

  try {
    const { ai } = getAiClient(req);
    const resp = await ai.models.generateContent({
      model: smartPing.model,
      contents: "Reply with exactly: ENGINE_OK",
      config: buildSmartConfig(smartPing, {
        systemInstruction: "Reply concisely with only ENGINE_OK.",
      }) as Parameters<typeof ai.models.generateContent>[0]["config"],
    });
    return NextResponse.json({
      ok: true,
      provider: "gemini",
      model: smartPing.model,
      key_source: hasByok ? "byok" : "server",
      thinking_level: smartPing.thinkingLevel,
      profile: smartPing.parameterProfile,
      elapsed_ms: Date.now() - t0,
      reply: (resp.text || "").slice(0, 80),
    });
  } catch (err) {
    const statusCode = extractStatusCode(err);
    const quota = statusCode === 429 ? extractQuotaDetails(err) : undefined;
    return NextResponse.json({
      ok: false,
      provider: "gemini",
      model: smartPing.model,
      key_source: hasByok ? "byok" : "server",
      thinking_level: smartPing.thinkingLevel,
      status_code: statusCode,
      quota,
      elapsed_ms: Date.now() - t0,
      error_class: err instanceof Error ? err.name : "Error",
      error: formatAiError(err),
    });
  }
}
