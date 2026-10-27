from fastapi import APIRouter, Depends, HTTPException, Query, Header, status
from sqlalchemy.orm import Session
from typing import List, Optional
from app.database import get_db
from app.schemas.memory import (
    MemoryEntryCreate,
    MemoryEntryUpdate,
    MemoryEntryResponse,
    MemoryCategory,
)
from app.services.memory_engine import InstitutionalMemoryService

router = APIRouter(prefix="/memory", tags=["Institutional Memory"])

def get_current_institution_id(x_institution_id: Optional[str] = Header(None)) -> str:
    """Extracts tenant ID from header or falls back to default tenant."""
    return x_institution_id or "default-institution"

@router.post("", response_model=MemoryEntryResponse, status_code=status.HTTP_201_CREATED)
def create_memory_entry(
    dto: MemoryEntryCreate,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    return InstitutionalMemoryService.create_memory(db, institution_id, dto)

@router.get("", response_model=List[MemoryEntryResponse])
def list_memory_entries(
    category: Optional[MemoryCategory] = Query(None),
    search: Optional[str] = Query(None),
    is_active: Optional[bool] = Query(None),
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    cat_val = category.value if category else None
    return InstitutionalMemoryService.list_memories(
        db, institution_id, category=cat_val, search=search, is_active=is_active
    )

@router.get("/{memory_id}", response_model=MemoryEntryResponse)
def get_memory_entry(
    memory_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    entry = InstitutionalMemoryService.get_memory(db, institution_id, memory_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Memory rule not found or access denied")
    return entry

@router.patch("/{memory_id}", response_model=MemoryEntryResponse)
def update_memory_entry(
    memory_id: str,
    dto: MemoryEntryUpdate,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    updated = InstitutionalMemoryService.update_memory(db, institution_id, memory_id, dto)
    if not updated:
        raise HTTPException(status_code=404, detail="Memory rule not found or access denied")
    return updated

@router.post("/{memory_id}/toggle", response_model=MemoryEntryResponse)
def toggle_memory_active(
    memory_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    toggled = InstitutionalMemoryService.toggle_active(db, institution_id, memory_id)
    if not toggled:
        raise HTTPException(status_code=404, detail="Memory rule not found or access denied")
    return toggled

@router.delete("/{memory_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_memory_entry(
    memory_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    success = InstitutionalMemoryService.delete_memory(db, institution_id, memory_id)
    if not success:
        raise HTTPException(status_code=404, detail="Memory rule not found or access denied")
    return None
