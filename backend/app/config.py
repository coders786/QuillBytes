from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List
import os

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # API Security & Gemini
    GEMINI_API_KEY: str = Field(default="", description="Google Gemini API Key")
    GEMINI_MODEL: str = Field(default="gemini-3.5-flash", description="Gemini model identifier")
    GEMINI_THINKING_LEVEL: str = Field(default="medium", description="Thinking budget level: low, medium, high")
    GEMINI_ENABLE_CODE_EXECUTION: bool = Field(default=True, description="Enable code execution tool for vision crops")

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

    # Google Drive Export
    GOOGLE_CLIENT_ID: str = Field(default="", description="Google OAuth Client ID")
    GOOGLE_CLIENT_SECRET: str = Field(default="", description="Google OAuth Client Secret")
    GOOGLE_REDIRECT_URI: str = Field(default="http://localhost:8000/api/auth/google/callback", description="OAuth callback URL")

    @property
    def cors_origins(self) -> List[str]:
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()]

settings = Settings()

# Ensure storage directories exist
os.makedirs(settings.STORAGE_DIR, exist_ok=True)
os.makedirs(settings.GENERATED_PDF_DIR, exist_ok=True)
