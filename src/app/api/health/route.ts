import { NextResponse } from "next/server";
import { LIVE_PRIMARY_MODEL } from "@/lib/server/ai/liveConfig";
import {
  MODELS,
  resolveModelId,
  resolveServerApiKey,
} from "@/lib/server/ai/models";

export const dynamic = "force-dynamic";

export async function GET() {
  const key = resolveServerApiKey();
  const geminiConfigured = Boolean(key && key.length > 10);
  const requested = (process.env.GEMINI_MODEL || "").trim() || null;
  const activeOrchestrator = resolveModelId(requested, MODELS.ORCHESTRATOR);

  return NextResponse.json({
    status: "healthy",
    service: "QuillBytes Backend",
    gemini_configured: geminiConfigured,
    active_engine: geminiConfigured ? activeOrchestrator : "server-key-missing",
    orchestrator_model: MODELS.ORCHESTRATOR,
    ocr_model: MODELS.VISION_OCR_GROUNDING,
    live_model: LIVE_PRIMARY_MODEL,
    gemini_model: activeOrchestrator,
    requested_model: requested || MODELS.ORCHESTRATOR,
    model_config_warning:
      requested && requested !== activeOrchestrator
        ? `Normalized ${requested} to ${activeOrchestrator}`
        : null,
    thinking_level: process.env.GEMINI_THINKING_LEVEL || "auto",
    search_grounding: true,
    thinking_streaming: true,
    code_execution: true,
    fallback_enabled: false,
    google_docs_oauth_configured: false,
    available_models: [
      {
        id: MODELS.FAST_LITE,
        label: "Gemini 3.1 Flash-Lite",
        status: "stable",
        note: "Free-tier default for chat, paper drafting, vision OCR, and fast layout edits",
      },
      {
        id: MODELS.SEARCH_LITE,
        label: "Gemini 2.5 Flash-Lite",
        status: "stable",
        note: "Verified free-tier Google Search & URL web research",
      },
      {
        id: MODELS.FLASH_LITE_NEXT,
        label: "Gemini 3.5 Flash-Lite",
        status: "stable",
        note: "Lightweight automatic backup model",
      },
      {
        id: MODELS.PRIMARY,
        label: "Gemini 4 Hydrogen",
        status: "stable",
        note: "Optional deep reasoning mode for complex papers and dense pages",
      },
    ],
    available_thinking_levels: ["auto", "minimal", "low", "medium", "high", "xhigh"],
    available_languages: ["english", "urdu", "sindhi"],
    available_subjects: [
      "Islamiat",
      "Sindhi",
      "Urdu",
      "English",
      "Mathematics",
      "Science",
      "Social Studies",
    ],
    database: "in-memory",
    durable_store: "browser-vault",
    saved_templates_ready: true,
    sindhi_script_ready: true,
  });
}
