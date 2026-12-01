"""app/ai/catalog.py — THE VERIFIED MODEL ROSTER (no invented ids, ever).

Source of truth: docs/research/gemini-api.md section 1 (fetched
2026-12-01 from ai.google.dev). Verdicts that matter:

> gemini-3.5-flash-lite — EXISTS (stable; own model page; "Free of charge"
>  pricing row) and is the official routing target for the deprecated
>  gemini-2.5-flash.
> gemini-3.6-flash / gemini-3.8-flash — EXIST, "Free of charge" rows.
> gemini-2.5-flash-lite — "not deprecated and will continue to be served".
> gemini-3.7-flash — DOES NOT EXIST (zero hits across all fetched pages).
> bare "gemini-3.8" — not a model code (only suffixed variants exist).
> gemini-2.5-flash / gemini-2.5-pro — deprecated Dec 1, 2026 (auto-route to
>  3.5-flash-lite / 3.8-flash): never send them.
> gemini-2.0-flash / gemini-3-pro-preview — "(Shut down)".

Groq (docs/research/groq-api.md section 3, official changelog):
> openai/gpt-oss-120b and openai/gpt-oss-20b officially REPLACE the
>  deprecated llama-3.1-8b / llama-3.3-70b / qwen3-32b / llama-4-scout on
>  free + developer tiers; 131K context; reasoning_effort only
>  'low'|'medium'|'high' ('medium' default) — out-of-set values -> 400.

Numeric free-tier RPM/TPM/RPD tables are registered MISSING (AI Studio
holds them) — request shapes stay conservative and the clients fail fast
with the provider's own error when a tier says no.
"""
from __future__ import annotations

from typing import Dict, Optional

# --- Gemini: verified ids with documented free-of-charge availability ---
GEMINI_MODEL_CATALOG: Dict[str, str] = {
    "gemini-3.5-flash-lite": "Flash-lite — fast, cheap, free-of-charge tier (default chat + paper brain)",
    "gemini-3.6-flash": "Flash 3.6 — free-of-charge tier, stronger than lite",
    "gemini-3.8-flash": "Flash 3.8 — free-of-charge tier, the strongest Flash in the docs",
    "gemini-2.5-flash-lite": "Legacy flash-lite — still served per its model page",
}

DEFAULT_CHAT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_PAPER_MODEL = "gemini-3.5-flash-lite"
DEFAULT_EXTRACTION_MODEL = "gemini-3.5-flash-lite"

# Ids the old pipeline invented or deprecated — hard-banned in resolve().
BANNED_MODEL_IDS = {
    "gemini-3.7-flash",  # nonexistent (0 hits in fetched docs)
    "gemini-3.8",  # not a model code
    "gemini-2.5-flash",  # deprecated 2026-12-01 (auto-routes)
    "gemini-2.5-pro",  # deprecated 2026-12-01 (auto-routes)
    "gemini-2.0-flash",  # shut down
    "gemini-3-pro-preview",  # shut down
}

# --- Groq: the durable free/developer-tier research models ---
GROQ_RESEARCH_MODEL = "openai/gpt-oss-120b"
GROQ_RESEARCH_FALLBACK = "openai/gpt-oss-20b"
GROQ_REASONING_EFFORT_DEFAULT = "medium"  # documented default; out-of-set -> 400
GROQ_REASONING_EFFORT_ALLOWED = ("low", "medium", "high")


def resolve_gemini_model(raw: Optional[str], default: str = DEFAULT_CHAT_MODEL) -> str:
    """Server-side resolve law: unknown/banned/absent ids fall back to the
    documented default. The resolve itself is honest — callers surface it
    in health/meta when a requested id was refused (never a silent hop
    inside a turn)."""
    mid = (raw or "").strip()
    if mid and mid in GEMINI_MODEL_CATALOG and mid not in BANNED_MODEL_IDS:
        return mid
    return default


def resolve_groq_model(raw: Optional[str]) -> str:
    """The research lane only ever rides the two documented GPT-OSS ids;
    anything else resolves to the primary."""
    mid = (raw or "").strip()
    if mid in (GROQ_RESEARCH_MODEL, GROQ_RESEARCH_FALLBACK):
        return mid
    return GROQ_RESEARCH_MODEL


def resolve_reasoning_effort(raw: Optional[str]) -> str:
    val = (raw or "").strip().lower()
    return val if val in GROQ_REASONING_EFFORT_ALLOWED else GROQ_REASONING_EFFORT_DEFAULT
