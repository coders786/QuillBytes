from sqlalchemy import Column, String, DateTime, Text, Boolean, ForeignKey
from datetime import datetime, timezone
import uuid
from app.database import Base

class InstitutionalMemoryEntry(Base):
    __tablename__ = "institutional_memories"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    institution_id = Column(String(36), ForeignKey("institutions.id"), nullable=False, index=True)
    
    # Categorization: alias, spelling_preference, handwriting_confusion, date_format, mark_rule, general
    category = Column(String(50), default="handwriting_confusion", index=True)
    title = Column(String(255), nullable=False)
    
    # Matching and Replacement / Guidance Rule
    key_pattern = Column(String(255), nullable=False, index=True)
    canonical_value = Column(Text, nullable=False)
    context_guidance = Column(Text, nullable=True)  # Prompt guidance injected into Gemini
    
    # State & Audit Provenance
    is_active = Column(Boolean, default=True, index=True)
    source_batch_id = Column(String(36), nullable=True)
    source_page_id = Column(String(36), nullable=True)
    verified_by = Column(String(255), nullable=False)
    
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
