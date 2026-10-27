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
from app.api.batches import router as batches_router
from app.api.memory import router as memory_router

# Ensure tables are created
Base.metadata.create_all(bind=engine)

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

# Mount storage directory for document image viewing
if os.path.exists(settings.STORAGE_DIR):
    app.mount("/storage", StaticFiles(directory=settings.STORAGE_DIR), name="storage")

# Include API Routers
app.include_router(institutions_router, prefix="/api")
app.include_router(batches_router, prefix="/api")
app.include_router(memory_router, prefix="/api")

@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "service": "SonarDocs Backend",
        "gemini_model": settings.GEMINI_MODEL,
        "database": "sqlite" if settings.DATABASE_URL.startswith("sqlite") else "postgresql",
        "sindhi_script_ready": True
    }
