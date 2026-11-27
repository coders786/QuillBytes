from sqlalchemy.orm import Session
from sqlalchemy import or_, and_
from typing import List, Optional, Dict, Any
from app.models.memory import InstitutionalMemoryEntry
from app.schemas.memory import MemoryEntryCreate, MemoryEntryUpdate

class InstitutionalMemoryService:
    @staticmethod
    def create_memory(
        db: Session,
        institution_id: str,
        data: MemoryEntryCreate
    ) -> InstitutionalMemoryEntry:
        """Creates a verified institutional memory entry with human provenance."""
        entry = InstitutionalMemoryEntry(
            institution_id=institution_id,
            category=data.category.value if hasattr(data.category, "value") else str(data.category),
            title=data.title,
            key_pattern=data.key_pattern,
            canonical_value=data.canonical_value,
            context_guidance=data.context_guidance or f"When visual strokes match '{data.key_pattern}', accepted reading is '{data.canonical_value}'",
            is_active=data.is_active,
            source_batch_id=data.source_batch_id,
            source_page_id=data.source_page_id,
            verified_by=data.verified_by
        )
        db.add(entry)
        db.commit()
        db.refresh(entry)
        return entry

    @staticmethod
    def list_memories(
        db: Session,
        institution_id: str,
        category: Optional[str] = None,
        search: Optional[str] = None,
        is_active: Optional[bool] = None
    ) -> List[InstitutionalMemoryEntry]:
        """Lists memory entries strictly scoped to the specified tenant."""
        query = db.query(InstitutionalMemoryEntry).filter(
            InstitutionalMemoryEntry.institution_id == institution_id
        )

        if category:
            query = query.filter(InstitutionalMemoryEntry.category == category)
        
        if is_active is not None:
            query = query.filter(InstitutionalMemoryEntry.is_active == is_active)

        if search:
            pattern = f"%{search}%"
            query = query.filter(
                or_(
                    InstitutionalMemoryEntry.title.ilike(pattern),
                    InstitutionalMemoryEntry.key_pattern.ilike(pattern),
                    InstitutionalMemoryEntry.canonical_value.ilike(pattern),
                    InstitutionalMemoryEntry.context_guidance.ilike(pattern)
                )
            )

        return query.order_by(InstitutionalMemoryEntry.created_at.desc()).all()

    @staticmethod
    def get_memory(
        db: Session,
        institution_id: str,
        memory_id: str
    ) -> Optional[InstitutionalMemoryEntry]:
        """Retrieves a single memory entry enforcing tenant isolation."""
        return db.query(InstitutionalMemoryEntry).filter(
            and_(
                InstitutionalMemoryEntry.id == memory_id,
                InstitutionalMemoryEntry.institution_id == institution_id
            )
        ).first()

    @staticmethod
    def update_memory(
        db: Session,
        institution_id: str,
        memory_id: str,
        data: MemoryEntryUpdate
    ) -> Optional[InstitutionalMemoryEntry]:
        """Updates a memory entry inline (ChatGPT-style edit)."""
        entry = InstitutionalMemoryService.get_memory(db, institution_id, memory_id)
        if not entry:
            return None

        if data.title is not None:
            entry.title = data.title
        if data.category is not None:
            entry.category = data.category.value if hasattr(data.category, "value") else str(data.category)
        if data.key_pattern is not None:
            entry.key_pattern = data.key_pattern
        if data.canonical_value is not None:
            entry.canonical_value = data.canonical_value
        if data.context_guidance is not None:
            entry.context_guidance = data.context_guidance
        if data.is_active is not None:
            entry.is_active = data.is_active

        db.commit()
        db.refresh(entry)
        return entry

    @staticmethod
    def toggle_active(
        db: Session,
        institution_id: str,
        memory_id: str
    ) -> Optional[InstitutionalMemoryEntry]:
        """Toggles active/inactive state of a memory rule."""
        entry = InstitutionalMemoryService.get_memory(db, institution_id, memory_id)
        if not entry:
            return None
        entry.is_active = not entry.is_active
        db.commit()
        db.refresh(entry)
        return entry

    @staticmethod
    def delete_memory(
        db: Session,
        institution_id: str,
        memory_id: str
    ) -> bool:
        """Deletes a memory card entry enforcing tenant isolation."""
        entry = InstitutionalMemoryService.get_memory(db, institution_id, memory_id)
        if not entry:
            return False
        db.delete(entry)
        db.commit()
        return True

    @staticmethod
    def promote_field_correction(
        db: Session,
        institution_id: str,
        batch_id: str,
        page_id: str,
        key_pattern: str,
        canonical_value: str,
        category: str = "handwriting_confusion",
        verified_by: str = "reviewer",
        title: Optional[str] = None
    ) -> InstitutionalMemoryEntry:
        """
        Promotes a verified field correction made by a human reviewer into permanent institutional memory.
        """
        title = title or f"Correction: {key_pattern} -> {canonical_value}"
        entry_data = MemoryEntryCreate(
            category=category,
            title=title,
            key_pattern=key_pattern,
            canonical_value=canonical_value,
            context_guidance=f"Institutional verified preference: '{key_pattern}' is correctly transcribed as '{canonical_value}'",
            is_active=True,
            source_batch_id=batch_id,
            source_page_id=page_id,
            verified_by=verified_by
        )
        return InstitutionalMemoryService.create_memory(db, institution_id, entry_data)

    @staticmethod
    def compile_active_context(
        db: Session,
        institution_id: str,
        limit: int = 25
    ) -> List[str]:
        """
        Compiles active memory rules for this institution to inject into the Gemini OCR system context.
        Strictly limits count to prevent prompt bloat.
        """
        active_entries = db.query(InstitutionalMemoryEntry).filter(
            and_(
                InstitutionalMemoryEntry.institution_id == institution_id,
                InstitutionalMemoryEntry.is_active == True
            )
        ).order_by(InstitutionalMemoryEntry.updated_at.desc()).limit(limit).all()

        context_lines = []
        for entry in active_entries:
            rule = f"[{entry.category.upper()}] {entry.title}: {entry.context_guidance or entry.canonical_value}"
            context_lines.append(rule)

        return context_lines
