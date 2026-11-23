"""api/teacher_memory — THE TEACHER CONTEXT endpoints (#71).

GET    /api/teacher-memory          -> {profile, durable, digest}
PUT    /api/teacher-memory          -> manual pins (school/teacher name), returns profile
DELETE /api/teacher-memory          -> forget everything (the reset door)

The digest rides compose turns server-side; these endpoints exist for the
UI's honest "Quill yaad rakhta hai" strip and the settings reset. Same
X-Institution-Id identity the rest of the app binds with.
"""
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import teacher_memory as tm

router = APIRouter(prefix="/teacher-memory", tags=["teacher-memory"])


def _inst(x_institution_id: Optional[str] = Header(None)) -> str:
    return (x_institution_id or "default-institution").strip() or "default-institution"


class ManualPatch(BaseModel):
    school_name: Optional[str] = None
    teacher_name: Optional[str] = None
    reset: bool = False


@router.get("")
def get_teacher_memory(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    profile, durable = tm.snapshot(db, institution_id)
    return {
        "profile": profile,
        "durable": durable,
        "digest_chars": len(tm.digest_for_prompt(profile)),
    }


@router.put("")
def patch_teacher_memory(
    patch: ManualPatch,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    profile = tm.manual_update(db, institution_id, patch.model_dump())
    return {"profile": profile, "ok": True}


@router.delete("")
def forget_teacher_memory(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    tm.forget_all(db, institution_id)
    return {"ok": True, "forgotten": True}
