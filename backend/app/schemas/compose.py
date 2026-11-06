from pydantic import BaseModel, Field, model_validator
from typing import Any, Dict, List, Optional
from datetime import datetime


class ChatMessage(BaseModel):
    role: str = Field(description="teacher | assistant")
    text: str
    meta: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Per-message stamp. Assistant turns carry the engine meta "
        "(model, mode, elapsed ms, suggest_camera, image_processed, engine_error); "
        "teacher photo turns carry the image data URL",
    )


class ComposeSessionCreate(BaseModel):
    first_message: Optional[str] = Field(
        default=None,
        description="Optional first teacher message — when present the engine composes immediately and the session returns with the first draft",
    )
    title: Optional[str] = None
    mode: Optional[str] = Field(
        default=None,
        description='"chat" (default) — free conversation that escalates into a short intake '
        "once the teacher wants a paper (or sends a photo of one). "
        '"instant" — compose on the first message, state assumptions. '
        '"interview" — conversational interrogation first: one question per turn until '
        "the intake checklist is filled or the teacher says just make it",
    )


class ComposeMessageIn(BaseModel):
    text: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=4000,
        description="Teacher's message (optional when a photo is sent)",
    )
    image_data_url: Optional[str] = Field(
        default=None,
        max_length=9_000_000,
        description="Optional photo as a data:image/...;base64,... URL (PNG/JPEG/WebP, max 6MB decoded)",
    )

    @model_validator(mode="after")
    def _text_or_photo(self) -> "ComposeMessageIn":
        has_text = bool(self.text and self.text.strip())
        has_photo = bool(self.image_data_url and self.image_data_url.strip())
        if not has_text and not has_photo:
            raise ValueError("Send a message or a photo")
        return self


class ComposeSessionOut(BaseModel):
    id: str
    title: str
    language: str
    mode: str = "chat"  # chat | instant | interview
    paper: Optional[Dict[str, Any]] = None
    intake: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Chat/interview tracking: the intake checklist captured so far (class, subject, "
        "exam type, marks, duration, question style/count, topics, ready)",
    )
    messages: List[ChatMessage] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ComposeSessionSummary(BaseModel):
    """Sidebar row for the session list — light payload, no messages/paper."""

    id: str
    title: str
    mode: str
    has_paper: bool = Field(description="True once the engine has composed a draft")
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ComposeSessionRename(BaseModel):
    title: str = Field(min_length=1, max_length=255)
