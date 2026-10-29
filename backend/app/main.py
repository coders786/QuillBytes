from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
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
)
from app.api.institutions import router as institutions_router
from app.api.batches import router as batches_router, ALLOWED_LANGUAGES, ALLOWED_SUBJECTS
from app.api.memory import router as memory_router
from app.api.jobs import router as jobs_router
from app.api.google_docs import router as google_docs_router
from app.services.gemini_provider import GeminiDocumentProvider

# Ensure tables are created
Base.metadata.create_all(bind=engine)
from app.database import ensure_schema_upgrades
ensure_schema_upgrades()

app = FastAPI(
    title="SonarDocs API",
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

@app.get("/api/health")
def health_check():
    """HONEST engine health: reports whether a Gemini key is actually
    configured and which engine will really run — the UI labels never claim
    Gemini when the fallback is what will execute. Also publishes the
    whitelists the UI may offer for per-run model / thinking selection."""
    resolved_default = (
        settings.GEMINI_MODEL
        if settings.GEMINI_MODEL in GeminiDocumentProvider.ALLOWED_MODELS
        else next(iter(GeminiDocumentProvider.MODEL_REGISTRY))
    )
    gemini_configured = bool(settings.GEMINI_API_KEY and len(settings.GEMINI_API_KEY) > 20)
    if gemini_configured:
        active_engine = resolved_default
    elif settings.OCR_FALLBACK_ENABLED:
        active_engine = "glm-5v-turbo (local fallback — GEMINI_API_KEY not configured)"
    else:
        active_engine = "none (fallback disabled)"
    return {
        "status": "healthy",
        "service": "SonarDocs Backend",
        "gemini_configured": gemini_configured,
        "active_engine": active_engine,
        "gemini_model": resolved_default,
        "thinking_level": settings.GEMINI_THINKING_LEVEL,
        "code_execution": settings.GEMINI_ENABLE_CODE_EXECUTION,
        "fallback_enabled": settings.OCR_FALLBACK_ENABLED,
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
        "sindhi_script_ready": True
    }
