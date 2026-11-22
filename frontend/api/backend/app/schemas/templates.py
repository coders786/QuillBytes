"""Pydantic DTOs for the saved-templates API (P1)."""
from typing import Any, Dict, Optional
from pydantic import BaseModel, Field


class SavedTemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    kind: str = Field(default="paper", description="paper | document")
    header_json: Optional[Dict[str, Any]] = None
    fonts_json: Optional[Dict[str, Any]] = None
    sections_json: Optional[Any] = None
    styling_json: Optional[Dict[str, Any]] = None
    base_html: Optional[str] = None
    source: str = Field(default="manual", description="manual | copied")
    source_session_id: Optional[str] = None
    source_batch_id: Optional[str] = None


class SavedTemplatePatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    kind: Optional[str] = None
    header_json: Optional[Dict[str, Any]] = None
    fonts_json: Optional[Dict[str, Any]] = None
    sections_json: Optional[Any] = None
    styling_json: Optional[Dict[str, Any]] = None
    base_html: Optional[str] = None


class DetectIn(BaseModel):
    """The format copier's input: a photo of a past paper, or its OCR text
    (the digitizer review screen already holds the approved transcription)."""
    image_data_url: Optional[str] = None
    text: Optional[str] = None
