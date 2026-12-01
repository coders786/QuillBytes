"""api/aimodels — THE HONEST MODEL ROSTER endpoint (rebuilt 2026-12).

GET /api/ai/models -> the verified catalog from docs/research/ (the only
roster the UI is allowed to show), plus which key lanes are configured.
No secrets ride this response. The frontend no longer hardcodes model
lists and no longer offers engine pickers — it renders what the server
says, or nothing.
"""
from typing import Any, Dict

from fastapi import APIRouter

from app.ai import catalog
from app.ai.keys import GROQ_BYOK_KEY_VAR, BYOK_KEY_VAR
from app.config import settings

router = APIRouter(prefix="/ai", tags=["ai-models"])


@router.get("/models")
def ai_models() -> Dict[str, Any]:
    return {
        "ok": True,
        "source": "docs/research/gemini-api.md + docs/research/groq-api.md",
        "gemini": {
            "default_chat_model": catalog.DEFAULT_CHAT_MODEL,
            "default_paper_model": catalog.DEFAULT_PAPER_MODEL,
            "allowed": [
                {"id": mid, "label": label}
                for mid, label in catalog.GEMINI_MODEL_CATALOG.items()
            ],
            "banned": sorted(catalog.BANNED_MODEL_IDS),
            "byok_key_riding": bool((BYOK_KEY_VAR.get() or "").strip()),
            "env_key_configured": bool((settings.GEMINI_API_KEY or "").strip()),
        },
        "groq": {
            "model": catalog.GROQ_RESEARCH_MODEL,
            "fallback_model": catalog.GROQ_RESEARCH_FALLBACK,
            "reasoning_effort": settings.GROQ_REASONING_EFFORT,
            "byok_key_riding": bool((GROQ_BYOK_KEY_VAR.get() or "").strip()),
            "env_key_configured": bool((settings.GROQ_API_KEY or "").strip()),
        },
    }
