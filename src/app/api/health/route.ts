import { NextResponse } from "next/server";
import { GROQ_PAPER_MODEL, resolveGroqServerApiKey } from "@/lib/server/ai/groq";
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
  const groqConfigured = Boolean(resolveGroqServerApiKey());
  const requested = (process.env.GEMINI_MODEL || "").trim() || null;
  const activeOrchestrator = resolveModelId(requested, MODELS.ORCHESTRATOR);

  return NextResponse.json({
    status: "healthy",
    service: "QuillBytes Backend",
    gemini_configured: geminiConfigured,
    groq_configured: groqConfigured,
    groq_paper_model: GROQ_PAPER_MODEL,
    active_engine: geminiConfigured ? activeOrchestrator : "server-key-missing",
    orchestrator_model: activeOrchestrator,
    ocr_model: activeOrchestrator,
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
        label: "Gemini 3.1 Lite",
        status: "stable",
        note: "Default fast engine for chat, paper drafting, and vision OCR",
      },
      {
        id: MODELS.FLASH_LITE_NEXT,
        label: "Gemini 3.5 Lite",
        status: "stable",
        note: "High-throughput fast execution (Search disabled on Free Tier)",
      },
      {
        id: "gemini-3.6-flash",
        label: "Gemini 3.6",
        status: "stable",
        note: "Multi-section paper formatting",
      },
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8",
        status: "stable",
        note: "High-accuracy paper authoring",
      },
      {
        id: MODELS.SEARCH_LITE,
        label: "Gemini 2.5 Search",
        status: "stable",
        note: "Web research and syllabus lookup",
      },
      {
        id: MODELS.PRIMARY,
        label: "Gemini 4",
        status: "stable",
        note: "Deep reasoning mode for complex papers and dense pages",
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
