from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List
import os

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # API Security & Gemini — THE ONE-KEY LAW (docs/research/gemini-api.md
    # section 2: "Rate limits are applied per project, not per API key" +
    # "Creating a new API key in the same project won't resolve the error").
    # The comma-separated key pool is DELETED — it bought zero quota and
    # every rotation was a second hit on the same project bucket. One env
    # key + the teacher's BYOK header are the only two keys in the system.
    GEMINI_API_KEY: str = Field(default="", description="Google Gemini API Key (the single platform key; teachers may instead send X-Gemini-Key per request)")
    GEMINI_MODEL: str = Field(default="gemini-3.5-flash-lite", description="Gemini model id — must be one of app/ai/catalog.GEMINI_MODEL_CATALOG (verified against fetched official docs; gemini-3.7-flash does NOT exist)")
    GEMINI_THINKING_LEVEL: str = Field(default="medium", description="Thinking level: low, medium, high (Gemini 3 knob)")
    GEMINI_ENABLE_CODE_EXECUTION: bool = Field(default=True, description="Enable code execution tool — available but budget-limited by the master prompt")
    GEMINI_MEDIA_RESOLUTION: str = Field(default="high", description="Image media resolution: low, medium, high (high = fine tiles, fewer crops needed)")

    # OCR STABILITY & SPEED PROGRAM (2026-02 research rollout)
    GEMINI_TEMPERATURE: float = Field(default=0.0, description="Transcription-pass sampling temperature — 0.0 maximizes run-to-run stability")
    GEMINI_RESPONSE_SCHEMA: bool = Field(default=True, description="Schema-constrained decoding for the transcription pass (responseSchema). Incompatible with the code-execution tool — when on, pass 1 runs tool-free and the deterministic zoom re-read covers crops")
    GEMINI_CONTEXT_CACHING: bool = Field(default=True, description="Explicit context caching of the master system prompt per (key, model, prompt-hash) — cuts input processing + cost per page")
    GEMINI_CONTEXT_CACHE_TTL_SECONDS: int = Field(default=3600, description="Context-cache TTL in seconds")
    GEMINI_THINKING_ROUTER: bool = Field(default=True, description="Small-AI page-difficulty router (flash-lite, minimal thinking) that picks thinking=low for clean pages, medium otherwise")
    GEMINI_ROUTER_MODEL: str = Field(default="gemini-3.5-flash-lite", description="Model used by the thinking router — must be a small, cheap one")
    GEMINI_ZOOM_REREAD: bool = Field(default=True, description="Uncertainty-driven zoom re-read: crop low-confidence regions at high resolution and re-read them deterministically")
    GEMINI_ZOOM_MAX_CROPS: int = Field(default=8, description="Max zoom re-read crops per page (cost cap)")
    MODEL_IMAGE_FORMAT: str = Field(default="png", description="Format of the model-facing page payload: png (nuqta-safe lossless) or jpeg (legacy)")

    # THE BOOK RADAR (#66, user mandate: web search a book's PDF, fall back
    # to YouTube lessons / 5-year past papers, CACHE it API-side so repeats
    # cost nothing). The chain runs once per normalized book query; every
    # later ask reads the cache.
    SOURCE_SEARCH_ENABLED: bool = Field(default=True, description="Enable the web book-source resolver (PDF -> YouTube -> past papers)")
    SOURCE_SEARCH_TIMEOUT_S: int = Field(default=9, description="Per-web-search timeout in seconds")
    SOURCE_FETCH_TIMEOUT_S: int = Field(default=15, description="Per-page/PDF fetch timeout in seconds")
    SOURCE_PDF_MAX_BYTES: int = Field(default=12_000_000, description="Max PDF download size (bytes)")
    SOURCE_PDF_MAX_PAGES: int = Field(default=30, description="Max PDF pages parsed for text extraction")
    SOURCE_PDF_MAX_CHARS: int = Field(default=14_000, description="Max extracted PDF text chars kept in cache")
    SOURCE_TTL_PDF_DAYS: int = Field(default=30, description="Cache TTL (days) for resolved book PDFs")
    SOURCE_TTL_YOUTUBE_DAYS: int = Field(default=14, description="Cache TTL (days) for YouTube source bundles")
    SOURCE_TTL_PAPERS_DAYS: int = Field(default=30, description="Cache TTL (days) for past-paper bundles")
    SOURCE_TTL_EMPTY_HOURS: int = Field(default=6, description="Negative-cache TTL (hours) — searches that found nothing")

    # THE GROQ RESEARCH ENGINE (2026-12, openai/gpt-oss-120b): one call does
    # web-grounded research + Python probability math + a strict JSON report
    # the app renders into a deterministic A4 sheet. The key NEVER enters the
    # repo or a client bundle — env at deploy time, or the teacher's own key
    # rides the X-Groq-Key header per request (the BYOK law, Groq flavor).
    # Research basis (docs/research/groq-api.md): limits are per-ORG — the
    # 429 fallback ladder is deleted (it burned the same org bucket); the
    # only sanctioned hop is a 404 not_found on the primary id.
    GROQ_API_KEY: str = Field(default="", description="Groq API key (server-side only; teachers may instead send X-Groq-Key per request)")
    GROQ_BASE_URL: str = Field(default="https://api.groq.com/openai/v1", description="Groq OpenAI-compatible base URL")
    GROQ_MODEL: str = Field(default="openai/gpt-oss-120b", description="Primary research engine (must be openai/gpt-oss-120b or openai/gpt-oss-20b)")
    GROQ_TEMPERATURE: float = Field(default=0.15, description="Low temperature — factual discipline and stable JSON (top_p is NOT sent: docs say alter one or the other, never both)")
    GROQ_REASONING_EFFORT: str = Field(default="medium", description="gpt-oss reasoning depth: low/medium/high (documented default medium; out-of-set values are rejected with 400)")
    # THE FREE-TIER TIGHTROPE: the spec ceiling for max_completion_tokens is
    # 32768 (under the 65,536 provider limit), but Groq's free tier sits at
    # ~8,000 TPM — a 32k completion cap + prompt would instant-429 every
    # call. The default below fits the free tier (input cap ~3k tokens +
    # ~4.5k completion tokens); paid deployments raise both via env.
    GROQ_MAX_COMPLETION_TOKENS: int = Field(default=4608, description="Completion ceiling — 32768 is the paid-tier spec value; free tier must stay under the TPM bucket")
    GROQ_INPUT_MAX_CHARS: int = Field(default=12_000, description="Max extracted attachment+question chars per call — the TPM free-tier guard")
    GROQ_TIMEOUT_S: int = Field(default=240, description="Per-call HTTP timeout — must stay under the Vercel 300s maxDuration")

    # Fallback pipeline (local VLM via ocr-service) — used when Gemini is not
    # configured or fails; every fallback use is disclosed in the stream + UI.
    OCR_FALLBACK_ENABLED: bool = Field(default=True, description="Allow local VLM fallback when Gemini unavailable")
    OCR_SERVICE_URL: str = Field(default="http://127.0.0.1:3030", description="Local VLM ocr-service base URL")
    AGENTIC_MAX_ROUNDS: int = Field(default=5, description="Max agentic code->VIEW rounds in the fallback runtime")

    # Budget & Limits
    MAX_PAGES_PER_BATCH: int = Field(default=50, description="Maximum images allowed per batch")
    MAX_OUTPUT_TOKENS: int = Field(default=65536, description="Output token cap per call (the Flash-family wire maximum — user mandate 2026-12: raise the cap to max)")
    MONTHLY_BUDGET_USD: float = Field(default=50.0, description="Monthly spending limit alert threshold")

    # Storage & DB
    DATABASE_URL: str = Field(default="sqlite:///./quillbytes.db", description="Database connection URL")
    STORAGE_DIR: str = Field(default="./storage/uploads", description="Directory for uploaded images")
    GENERATED_PDF_DIR: str = Field(default="./storage/pdfs", description="Directory for generated PDFs")

    # THE DURABLE STORE (P1, ROADMAP durability law): templates / bank /
    # reviews must survive a redeploy. The sandbox cannot provision managed
    # Postgres (the Vercel token is project-scoped; storage APIs are 403), so
    # the durable truth lives in GitHub: JSON scope documents on the
    # store-data branch of the main repo, written through the Contents API
    # with optimistic locking. The token is injected at DEPLOY time (from the
    # persistent credential store, the same way the Gemini pool rides) — it
    # never enters the repo. Empty token = GitStore disabled = local
    # SQLite-mirror-only mode (dev + tests), an honest degradation.
    GITHUB_STORE_TOKEN: str = Field(default="", description="PAT for the GitStore durable layer (deploy-time injected)")
    GITHUB_STORE_REPO: str = Field(default="", description="owner/name of the repo carrying the store-data branch")
    GITHUB_STORE_BRANCH: str = Field(default="store-data", description="branch holding the durable JSON documents")

    # Application
    SECRET_KEY: str = Field(default="development-secret-key-change-in-production", description="App secret key")
    ALLOWED_ORIGINS: str = Field(default="http://localhost:3000,http://127.0.0.1:3000", description="CORS allowed origins")

    # Google Docs Export (OAuth 2.0). Leave GOOGLE_REDIRECT_URI empty to derive
    # it from PUBLIC_BACKEND_URL at request time; both client id/secret must be
    # set for the consent flow, otherwise only manual token paste works.
    GOOGLE_CLIENT_ID: str = Field(default="", description="Google OAuth Client ID (Web application type)")
    GOOGLE_CLIENT_SECRET: str = Field(default="", description="Google OAuth Client Secret")
    GOOGLE_REDIRECT_URI: str = Field(default="", description="OAuth redirect URI registered in Google Cloud (empty = derive from PUBLIC_BACKEND_URL)")
    PUBLIC_BACKEND_URL: str = Field(default="", description="Public base URL of the FastAPI backend")
    PUBLIC_FRONTEND_URL: str = Field(default="", description="Public base URL of the Next.js frontend — OAuth callback redirects here")

    @property
    def cors_origins(self) -> List[str]:
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()]

settings = Settings()

# Ambient-environment guard: sandboxes and other tooling sometimes export a
# DATABASE_URL (e.g. file:/... for an unrelated app) that pydantic-settings
# would faithfully ingest and SQLAlchemy would choke on. A file: URL is never
# a valid SQLAlchemy URL, so it is NEVER ours — sanitize it to the local
# SQLite default. A proper env var set for THIS app always starts with
# sqlite:///, postgresql+asyncpg:// or postgres://.
if settings.DATABASE_URL.startswith("file:") or settings.DATABASE_URL.strip() == "":
    settings.DATABASE_URL = "sqlite:///./quillbytes.db"

# Ensure storage directories exist
os.makedirs(settings.STORAGE_DIR, exist_ok=True)
os.makedirs(settings.GENERATED_PDF_DIR, exist_ok=True)
