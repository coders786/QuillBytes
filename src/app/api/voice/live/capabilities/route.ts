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
  return NextResponse.json({
    supported: Boolean(key),
    direct_ws: false,
    relay: true,
    ws_path: LIVE_WS_PATH,
    live_model: LIVE_MODELS[0],
    fallback_model: LIVE_PRIMARY_MODEL || LIVE_FALLBACK_MODEL,
    audio_models: LIVE_MODELS,
    reason: key
      ? `Quill Live ready on ${LIVE_MODELS[0]} via server WebSocket bridge.`
      : "Server environment GEMINI_API_KEY is missing.",
    voices: LIVE_VOICES,
    default_voice: DEFAULT_LIVE_VOICE,
  });
}
