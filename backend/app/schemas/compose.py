from pydantic import BaseModel, Field
from typing import Any, Dict, List, Optional
from datetime import datetime


class ChatMessage(BaseModel):
    role: str = Field(description="teacher | assistant")
    text: str
    meta: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Assistant-only transparency stamp: engine model, elapsed ms, whether the paper changed",
    )


class ComposeSessionCreate(BaseModel):
    first_message: Optional[str] = Field(
        default=None,
        description="Optional first teacher message — when present the engine composes immediately and the session returns with the first draft",
    )
    title: Optional[str] = None
    mode: Optional[str] = Field(
        default=None,
        description='"instant" (default) — compose on the first message, state assumptions. '
        '"interview" — conversational interrogation first: one question per turn until '
        "the intake checklist is filled or the teacher says just make it",
    )


class ComposeMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class ComposeSessionOut(BaseModel):
    id: str
    title: str
    language: str
    mode: str = "instant"  # instant | interview
    paper: Optional[Dict[str, Any]] = None
    intake: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Interview mode: the intake checklist captured so far (class, subject, "
        "exam type, marks, duration, question style/count, topics, ready)",
    )
    messages: List[ChatMessage] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
