from sqlalchemy import Column, String, Integer, DateTime, Text, Boolean, Float, ForeignKey, JSON
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
import uuid
from app.database import Base

class ExtractionResult(Base):
    __tablename__ = "extraction_results"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    page_id = Column(String(36), ForeignKey("document_pages.id"), nullable=False, unique=True, index=True)
    
    # Model Run Metadata
    model_id = Column(String(100), default="gemini-3.5-flash")
    prompt_version = Column(String(50), default="sindhi_ocr_system_v1")
    thinking_level = Column(String(50), default="medium")
    execution_time_seconds = Column(Float, default=0.0)
    input_tokens = Column(Integer, default=0)
    output_tokens = Column(Integer, default=0)
    cost_usd_estimate = Column(Float, default=0.0)

    # Transcription & Natural Layout Structured Data
    verbatim_transcription = Column(Text, nullable=True)
    structured_data = Column(JSON, nullable=False, default=dict)
    
    # Confidence & Flags
    overall_confidence = Column(String(20), default="medium")  # high, medium, low
    # PYTHON CERTAINTY (surity) — deterministic 0-100 score + factor breakdown
    # computed by app/services/certainty.py from validator issues, review
    # flags, uncertainty confidences and audit-round corrections. Separate
    # from overall_confidence (the validator-severity band) and from the
    # model's self-assessed confidence: this is the app's own measurement.
    certainty_score = Column(Float, nullable=True)
    certainty_json = Column(JSON, nullable=True)
    validation_flags = Column(JSON, default=list)  # list of math, bounds, or ambiguity flags
    is_reviewed = Column(Boolean, default=False)
    reviewed_at = Column(DateTime, nullable=True)
    reviewed_by = Column(String(255), nullable=True)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    page = relationship("DocumentPage", back_populates="extraction")
    corrections = relationship("FieldCorrectionAudit", back_populates="extraction", cascade="all, delete-orphan")

class FieldCorrectionAudit(Base):
    __tablename__ = "field_correction_audits"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    extraction_id = Column(String(36), ForeignKey("extraction_results.id"), nullable=False, index=True)
    field_path = Column(String(255), nullable=False)
    original_value = Column(Text, nullable=True)
    corrected_value = Column(Text, nullable=False)
    reviewer_user_id = Column(String(255), nullable=True)
    promoted_to_memory = Column(Boolean, default=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    extraction = relationship("ExtractionResult", back_populates="corrections")
