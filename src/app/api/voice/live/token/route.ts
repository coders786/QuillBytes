import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import {
  LIVE_MODELS,
  LIVE_PRIMARY_MODEL,
  formatLiveBridgeError,
} from "@/lib/server/ai/liveConfig";
import {
  extractApiKeyFromRequest,
  resolveServerApiKey,
} from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const clientKey = extractApiKeyFromRequest(req);
  const apiKey = resolveServerApiKey(clientKey);

  if (!apiKey) {
    const err = formatLiveBridgeError("no-key", "Missing GEMINI_API_KEY");
    return NextResponse.json(
      { ok: false, code: err.code, message: err.message },
      { status: 401 }
    );
  }

  try {
    // Ephemeral tokens require v1alpha on the Gemini Developer API
    const alphaAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1alpha",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

    const created = await alphaAi.authTokens.create({
      config: {
        uses: 5,
        expireTime,
        newSessionExpireTime,
      },
    });

    const tokenName = String(created?.name || "").trim();
    if (!tokenName) {
      return NextResponse.json(
        {
          ok: false,
          code: "ws-error",
          message: "Could not mint ephemeral live token.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      token: tokenName,
      expireTime,
      model: LIVE_PRIMARY_MODEL,
      models: LIVE_MODELS,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const formatted = formatLiveBridgeError("token", rawMsg);
    const status =
      formatted.code === "no-key" || formatted.code === "key-leaked"
        ? 401
        : formatted.code === "403" || formatted.code === "geo"
        ? 403
        : formatted.code === "429" || formatted.code === "quota-0"
        ? 429
        : 502;
    return NextResponse.json(
      {
        ok: false,
        code: formatted.code,
        message: formatted.message,
      },
      { status }
    );
  }
}
