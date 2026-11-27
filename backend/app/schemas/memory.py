from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List
from datetime import datetime
from enum import Enum

class MemoryCategory(str, Enum):
    ALIAS = "alias"
    SPELLING_PREFERENCE = "spelling_preference"
    HANDWRITING_CONFUSION = "handwriting_confusion"
    DATE_FORMAT = "date_format"
    MARK_RULE = "mark_rule"
    GENERAL = "general"

class MemoryEntryCreate(BaseModel):
    category: MemoryCategory = Field(default=MemoryCategory.HANDWRITING_CONFUSION)
    title: str = Field(..., min_length=2, max_length=255, description="Short descriptive label")
    key_pattern: str = Field(..., min_length=1, max_length=255, description="Word, phrase, or letter combination to match")
    canonical_value: str = Field(..., min_length=1, description="Accepted verified value or rule")
    context_guidance: Optional[str] = Field(default=None, description="Prompt guidance for Gemini")
    is_active: bool = Field(default=True)
    source_batch_id: Optional[str] = None
    source_page_id: Optional[str] = None
    verified_by: str = Field(default="reviewer", description="User identity confirming this rule")

class MemoryEntryUpdate(BaseModel):
    category: Optional[MemoryCategory] = None
    title: Optional[str] = None
    key_pattern: Optional[str] = None
    canonical_value: Optional[str] = None
    context_guidance: Optional[str] = None
    is_active: Optional[bool] = None

class MemoryEntryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    institution_id: str
    category: MemoryCategory
    title: str
    key_pattern: str
    canonical_value: str
    context_guidance: Optional[str] = None
    is_active: bool
    source_batch_id: Optional[str] = None
    source_page_id: Optional[str] = None
    verified_by: str
    created_at: datetime
    updated_at: datetime

class MemorySearchQuery(BaseModel):
    search: Optional[str] = None
    category: Optional[MemoryCategory] = None
    is_active: Optional[bool] = None

