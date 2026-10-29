from pydantic import BaseModel, Field, ConfigDict
from typing import List, Optional, Dict, Any
from datetime import datetime

class PageReorderItem(BaseModel):
    page_id: str
    sequence_order: int

class PageReorderRequest(BaseModel):
    pages: List[PageReorderItem]

class DocumentPageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    batch_id: str
    original_filename: str
    file_path: str
    processed_file_path: Optional[str] = None
    file_size_bytes: int
    image_width: int
    image_height: int
    sequence_order: int
    suggested_page_number: Optional[int] = None
    order_confidence: str
    order_evidence: Optional[str] = None
    is_order_confirmed: bool
    blur_score: float
    skew_angle: float
    is_blurry: bool
    is_duplicate: bool
    preprocessing_log: List[str] = []
    created_at: datetime

class BatchCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    institution_id: str = Field(default="default-institution")
    template_type: str = Field(default="exam_paper")

class BatchResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    institution_id: str
    title: str
    template_type: str
    language: str = "sindhi"
    subject: str = "general"
    status: str
    total_pages: int
    pdf_path: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    pages: List[DocumentPageResponse] = []

class FieldCorrectionRequest(BaseModel):
    field_path: str = Field(..., description="Path to edited field e.g. header.student_name or sections.0.items.1.obtained_marks")
    original_value: Optional[str] = None
    corrected_value: str
    promoted_to_memory: bool = False
    memory_category: Optional[str] = "handwriting_confusion"
    memory_title: Optional[str] = None
