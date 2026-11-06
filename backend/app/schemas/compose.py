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


class ComposeMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class ComposeSessionOut(BaseModel):
    id: str
    title: str
    language: str
    paper: Optional[Dict[str, Any]] = None
    messages: List[ChatMessage] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
