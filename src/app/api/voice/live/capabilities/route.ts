import { NextResponse } from "next/server";
import {
  DEFAULT_LIVE_VOICE,
  LIVE_FALLBACK_MODEL,
  LIVE_MODELS,
  LIVE_PRIMARY_MODEL,
  LIVE_VOICES,
  LIVE_WS_PATH,
} from "@/lib/server/ai/liveConfig";
import { extractApiKeyFromRequest, resolveServerApiKey } from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const clientKey = extractApiKeyFromRequest(req);
  const key = resolveServerApiKey(clientKey);
  const g = globalThis as unknown as { __QUILL_LIVE_RELAY_ACTIVE__?: boolean };
  const isServerless = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY
  );
  const relayActive = !isServerless && Boolean(g.__QUILL_LIVE_RELAY_ACTIVE__);

  return NextResponse.json({
    supported: Boolean(key),
    direct_ws: true,
    relay: relayActive,
    ws_path: LIVE_WS_PATH,
    token_path: "/api/voice/live/token",
    live_model: LIVE_PRIMARY_MODEL || LIVE_MODELS[0],
    fallback_model: LIVE_FALLBACK_MODEL,
    audio_models: LIVE_MODELS,
    reason: key
      ? relayActive
        ? `Quill Live ready on ${LIVE_PRIMARY_MODEL} via Node WebSocket bridge.`
        : `Quill Live ready on ${LIVE_PRIMARY_MODEL} via direct secure Live WebSocket.`
      : "No Gemini API key configured. Add your key in Settings -> AI Key.",
    voices: LIVE_VOICES,
    default_voice: DEFAULT_LIVE_VOICE,
  });
}
