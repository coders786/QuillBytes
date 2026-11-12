from sqlalchemy import Column, String, Integer, DateTime, Text, Boolean, Float, ForeignKey, JSON
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
import uuid
from app.database import Base

class Batch(Base):
    __tablename__ = "batches"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    institution_id = Column(String(36), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    template_type = Column(String(100), default="exam_paper")  # exam_paper, marksheet, attendance, natural
    # Paper language + subject select the OCR master prompt and situation
    # articles (see app/api/batches.py ALLOWED_LANGUAGES / ALLOWED_SUBJECTS).
    language = Column(String(50), default="sindhi")  # sindhi, urdu, english
    subject = Column(String(50), default="general")  # general, mathematics
    status = Column(String(50), default="uploaded", index=True) 
    # uploaded, preprocessed, ordering_confirmed, extracting, needs_review, approved, pdf_generated, failed
    total_pages = Column(Integer, default=0)
    pdf_path = Column(String(500), nullable=True)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    pages = relationship("DocumentPage", back_populates="batch", cascade="all, delete-orphan", order_by="DocumentPage.sequence_order")

class DocumentPage(Base):
    __tablename__ = "document_pages"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    batch_id = Column(String(36), ForeignKey("batches.id"), nullable=False, index=True)
    original_filename = Column(String(255), nullable=False)
    file_path = Column(String(500), nullable=False)
    processed_file_path = Column(String(500), nullable=True)
    file_size_bytes = Column(Integer, nullable=False)
    image_width = Column(Integer, default=0)
    image_height = Column(Integer, default=0)
    
    # Ordering
    sequence_order = Column(Integer, default=0)
    suggested_page_number = Column(Integer, nullable=True)
    order_confidence = Column(String(20), default="unconfirmed")  # high, medium, low, unconfirmed
    order_evidence = Column(Text, nullable=True)
    is_order_confirmed = Column(Boolean, default=False)

    # Quality & Preprocessing
    blur_score = Column(Float, default=0.0)
    skew_angle = Column(Float, default=0.0)
    is_blurry = Column(Boolean, default=False)
    is_duplicate = Column(Boolean, default=False)
    perceptual_hash = Column(String(64), nullable=True, index=True)
    preprocessing_log = Column(JSON, default=list)

    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    batch = relationship("Batch", back_populates="pages")
    extraction = relationship("ExtractionResult", back_populates="page", uselist=False, cascade="all, delete-orphan")
