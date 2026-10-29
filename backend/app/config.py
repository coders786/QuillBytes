from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List
import os

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # API Security & Gemini
    GEMINI_API_KEY: str = Field(default="", description="Google Gemini API Key")
    GEMINI_API_KEYS: str = Field(default="", description="Optional comma-separated Gemini key pool — rotates on transient capacity errors")
    GEMINI_MODEL: str = Field(default="gemini-3.8-flash", description="Gemini model identifier (see GeminiDocumentProvider.MODEL_REGISTRY for the verified roster)")
    GEMINI_THINKING_LEVEL: str = Field(default="medium", description="Thinking level: low, medium, high (Gemini 3 knob)")
    GEMINI_ENABLE_CODE_EXECUTION: bool = Field(default=True, description="Enable code execution tool — available but budget-limited by the master prompt")
    GEMINI_MEDIA_RESOLUTION: str = Field(default="high", description="Image media resolution: low, medium, high (high = fine tiles, fewer crops needed)")

    # Fallback pipeline (local VLM via ocr-service) — used when Gemini is not
    # configured or fails; every fallback use is disclosed in the stream + UI.
    OCR_FALLBACK_ENABLED: bool = Field(default=True, description="Allow local VLM fallback when Gemini unavailable")
    OCR_SERVICE_URL: str = Field(default="http://127.0.0.1:3030", description="Local VLM ocr-service base URL")
    AGENTIC_MAX_ROUNDS: int = Field(default=5, description="Max agentic code->VIEW rounds in the fallback runtime")

    # Budget & Limits
    MAX_PAGES_PER_BATCH: int = Field(default=50, description="Maximum images allowed per batch")
    MAX_OUTPUT_TOKENS: int = Field(default=8192, description="Output token cap per page")
    MONTHLY_BUDGET_USD: float = Field(default=50.0, description="Monthly spending limit alert threshold")

    # Storage & DB
    DATABASE_URL: str = Field(default="sqlite:///./sonardocs.db", description="Database connection URL")
    STORAGE_DIR: str = Field(default="./storage/uploads", description="Directory for uploaded images")
    GENERATED_PDF_DIR: str = Field(default="./storage/pdfs", description="Directory for generated PDFs")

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

# Ensure storage directories exist
os.makedirs(settings.STORAGE_DIR, exist_ok=True)
os.makedirs(settings.GENERATED_PDF_DIR, exist_ok=True)
