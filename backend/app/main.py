from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from typing import Optional
import os

from app.config import settings
from app.database import engine, Base
from app.models import (
    Institution,
    User,
    Batch,
    DocumentPage,
    ExtractionResult,
    FieldCorrectionAudit,
    InstitutionalMemoryEntry,
    SavedTemplate,
    TeacherMemory,
)
from app.api.institutions import router as institutions_router
from app.api.batches import router as batches_router, ALLOWED_LANGUAGES, ALLOWED_SUBJECTS
from app.api.memory import router as memory_router
from app.api.jobs import router as jobs_router
from app.api.google_docs import router as google_docs_router
from app.api.compose import router as compose_router
from app.api.templates import router as saved_templates_router
from app.api.teacher_memory import router as teacher_memory_router
from app.api.onboarding import router as onboarding_router
from app.api.voice import router as voice_router
from app.api.call import router as call_router
from app.api.tts import router as tts_router
from app.api.research import router as research_router
from app.services.gemini_provider import GeminiDocumentProvider
from app.services.compose_engine import COMPOSER_MODEL, COMPOSER_THINKING, PAPER_MODEL
from app.services.compose_agent import PAPER_MODEL_VISION, PAPER_MODEL_PLAIN

# Ensure tables are created
Base.metadata.create_all(bind=engine)
from app.database import ensure_schema_upgrades
ensure_schema_upgrades()

app = FastAPI(
    title="QuillBytes API",
    description="Handwritten Sindhi Document Automation & PDF Generation SaaS",
    version="1.0.0"
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount storage for document image/PDF viewing. The DB persists full paths
# like "<STORAGE_DIR>/uploads/<batch>/processed/x.jpeg" — i.e. relative to the
# PARENT of STORAGE_DIR — so the mount must expose that parent at /storage
# for URLs of the form /storage/uploads/... to resolve (STORAGE_DIR itself
# already ends in /uploads; mounting it directly would double the segment).
_storage_parent = os.path.dirname(os.path.abspath(settings.STORAGE_DIR))
if os.path.exists(_storage_parent):
    app.mount("/storage", StaticFiles(directory=_storage_parent), name="storage")

# Include API Routers
app.include_router(institutions_router, prefix="/api")
app.include_router(batches_router, prefix="/api")
app.include_router(memory_router, prefix="/api")
app.include_router(jobs_router, prefix="/api")
app.include_router(google_docs_router, prefix="/api")
app.include_router(compose_router, prefix="/api")
app.include_router(saved_templates_router, prefix="/api")
app.include_router(teacher_memory_router, prefix="/api")
app.include_router(onboarding_router, prefix="/api")
app.include_router(voice_router, prefix="/api")
app.include_router(call_router, prefix="/api")
app.include_router(tts_router, prefix="/api")
app.include_router(research_router, prefix="/api")

@app.get("/api/health")
def health_check():
    """HONEST engine health: reports whether a Gemini key is actually
    configured and which engine will really run — the UI labels never claim
    Gemini when the fallback is what will execute. Also publishes the
    whitelists the UI may offer for per-run model / thinking selection.

    AI-routing honesty: when the deployed GEMINI_MODEL is NOT a known
    registry engine, traffic silently reroutes to the registry default.
    That reroute is reported loudly here (model_config_warning) so a stale
    or mistyped env value can never hide behind a healthy-looking engine.
    """
    requested_model = settings.GEMINI_MODEL
    configured_known = requested_model in GeminiDocumentProvider.ALLOWED_MODELS
    # THE ZERO-ALLOCATION GUARD (2026-12, "different account, different API,
    # not in the same project, still the same snag"): a stale env naming a
    # zero-allocation engine (3.7/3.8/3.5-flash — absent from the quota page,
    # instant 429 on every project) is refused exactly like the provider's
    # own resolution refuses it — health must report the engine that will
    # REALLY run, never the one the env wished for.
    zero_alloc = configured_known and requested_model in GeminiDocumentProvider.ZERO_ALLOCATION_MODELS
    resolved_default = (
        GeminiDocumentProvider.DEFAULT_MODEL_ID
        if (not configured_known or zero_alloc)
        else requested_model
    )
    gemini_configured = bool(settings.GEMINI_API_KEY and len(settings.GEMINI_API_KEY) > 20)
    if gemini_configured:
        active_engine = resolved_default
    elif settings.OCR_FALLBACK_ENABLED:
        active_engine = "glm-5v-turbo (local fallback — GEMINI_API_KEY not configured)"
    else:
        active_engine = "none (fallback disabled)"
    model_config_warning = (
        None
        if (configured_known and not zero_alloc)
        else (
            (f"GEMINI_MODEL '{requested_model}' carries ZERO free-tier allocation "
             f"(absent from the quota page — instant 429 on every project); routing "
             f"fell back to '{resolved_default}'. Fix the deployment env.")
            if zero_alloc
            else (f"GEMINI_MODEL '{requested_model}' is not a known engine — model routing "
                  f"fell back to '{resolved_default}'. Fix the deployment env to stop the silent reroute.")
        )
    )
    return {
        "status": "healthy",
        "service": "QuillBytes Backend",
        "gemini_configured": gemini_configured,
        "active_engine": active_engine,
        "gemini_model": resolved_default,
        "requested_model": requested_model,
        "model_config_warning": model_config_warning,
        "thinking_level": settings.GEMINI_THINKING_LEVEL,
        "code_execution": settings.GEMINI_ENABLE_CODE_EXECUTION,
        # THE COMPOSE ARCHITECTURE (user mandate 2026-11-24: flash-lite for
        # chat — thinking free and sized to the ask (low plain talk, medium
        # when real work rides the turn); code execution on the paper model
        # — one brain reads, thinks and writes, no handoff): published so
        # the UI and support can verify the law is live.
        "compose_architecture": {
            "chat_model": COMPOSER_MODEL,
            "chat_thinking": COMPOSER_THINKING,
            "chat_function_calling": True,
            "paper_engine_default": PAPER_MODEL,
            "paper_engine_auto_route": {
                "vision": PAPER_MODEL_VISION,
                "plain": PAPER_MODEL_PLAIN,
            },
            "paper_engine_code_execution": True,
        },
        "fallback_enabled": settings.OCR_FALLBACK_ENABLED,
        # THE GROQ RESEARCH ENGINE (2026-12): availability truth for the
        # Settings pane — no key material ever rides this field.
        "groq_configured": bool((settings.GROQ_API_KEY or "").strip()),
        "groq_model": settings.GROQ_MODEL,
        "google_docs_oauth_configured": bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET),
        # Production-verified model roster with metadata so the UI can label
        # engine status honestly.
        "available_models": [
            {"id": mid, **meta} for mid, meta in GeminiDocumentProvider.MODEL_REGISTRY.items()
        ],
        "available_thinking_levels": list(GeminiDocumentProvider.ALLOWED_THINKING_LEVELS),
        "available_languages": list(ALLOWED_LANGUAGES),
        "available_subjects": list(ALLOWED_SUBJECTS),
        "database": "sqlite" if settings.DATABASE_URL.startswith("sqlite") else "postgresql",
        "durable_store": (
            "github:store-data" if settings.GITHUB_STORE_TOKEN else "local-only (no store token)"
        ),
        "saved_templates_ready": True,
        "sindhi_script_ready": True
    }


@app.get("/api/engine/test")
def engine_test(model: Optional[str] = None, tools: bool = False):
    """Minimal Gemini reachability probe. One tiny generateContent — no
    image, no tools (unless ?tools=1), LOW thinking, 64-token cap. Isolates
    transport/egress saturation from the heavy OCR request shape: if this
    returns ok while full extractions hang, the problem is the heavy request
    shape or big-workload capacity; if this also hangs, egress to
    generativelanguage.googleapis.com is down for this deployment."""
    import time
    from google import genai
    from google.genai import types

    resolved = (
        model
        if model in GeminiDocumentProvider.ALLOWED_MODELS
        else GeminiDocumentProvider.DEFAULT_MODEL_ID
    )
    key = settings.GEMINI_API_KEY
    if not key or len(key) < 20:
        return {"ok": False, "model": resolved, "error": "no Gemini key configured"}
    client = genai.Client(api_key=key, http_options={"timeout": 45000})
    # 2.5-generation models speak thinking_budget, not thinking_level (same
    # per-request translation the extraction provider performs).
    is_legacy = resolved.startswith("gemini-2.5")
    cfg_kwargs: dict = {"max_output_tokens": 64}
    if is_legacy:
        cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=512)
    else:
        cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_level="LOW")
    if tools:
        cfg_kwargs["tools"] = [types.Tool(code_execution=types.ToolCodeExecution())]
    t0 = time.time()
    try:
        resp = client.models.generate_content(
            model=resolved,
            contents="Reply with exactly: ENGINE_OK",
            config=types.GenerateContentConfig(**cfg_kwargs),
        )
        return {
            "ok": True,
            "model": resolved,
            "tools": tools,
            "latency_ms": int((time.time() - t0) * 1000),
            "reply": (resp.text or "")[:40],
        }
    except Exception as e:
        return {
            "ok": False,
            "model": resolved,
            "tools": tools,
            "latency_ms": int((time.time() - t0) * 1000),
            "error": str(e)[:300],
        }
