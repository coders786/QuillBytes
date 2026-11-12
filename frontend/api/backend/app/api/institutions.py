from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Optional
from pydantic import BaseModel, ConfigDict
from app.database import get_db
from app.models.institution import Institution

router = APIRouter(prefix="/institutions", tags=["Institutions"])

class InstitutionCreate(BaseModel):
    name: str
    code: Optional[str] = None
    description: Optional[str] = None

class InstitutionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    code: Optional[str] = None
    description: Optional[str] = None
    is_active: bool

@router.post("", response_model=InstitutionResponse, status_code=status.HTTP_201_CREATED)
def create_institution(dto: InstitutionCreate, db: Session = Depends(get_db)):
    inst = Institution(
        name=dto.name,
        code=dto.code,
        description=dto.description
    )
    db.add(inst)
    db.commit()
    db.refresh(inst)
    return inst

@router.get("", response_model=List[InstitutionResponse])
def list_institutions(db: Session = Depends(get_db)):
    return db.query(Institution).filter(Institution.is_active == True).all()

@router.get("/{institution_id}", response_model=InstitutionResponse)
def get_institution(institution_id: str, db: Session = Depends(get_db)):
    inst = db.query(Institution).filter(Institution.id == institution_id).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institution not found")
    return inst
