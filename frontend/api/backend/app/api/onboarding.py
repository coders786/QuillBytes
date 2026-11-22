"""api/onboarding — THE FIRST MEETING endpoints (#72, #74).

GET    /api/onboarding/status   -> {done, question, profile, durable}
POST   /api/onboarding/answer   {question_id, value} -> next question or done
POST   /api/onboarding/back     -> one step back: the last answer unwrites
POST   /api/onboarding/skip     -> done (an honest skip, never a lie)
POST   /api/onboarding/restart  -> the redo door (the wizard re-opens)

Same X-Institution-Id identity as every other surface. The branching lives
in services/onboarding.py; this router is a thin honest door over it.
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import onboarding as ob

router = APIRouter(prefix="/onboarding", tags=["onboarding"])


def _inst(x_institution_id: Optional[str] = Header(None)) -> str:
    return (x_institution_id or "default-institution").strip() or "default-institution"


class AnswerBody(BaseModel):
    question_id: str
    value: Any = None  # str for single/text, List[str] for multi


@router.get("/status")
def onboarding_status(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    return ob.status(db, institution_id)


@router.post("/answer")
def onboarding_answer(
    body: AnswerBody,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    value: Any = body.value
    if isinstance(value, str) and len(value) > 200:
        value = value[:200]
    if isinstance(value, list):
        value = [str(v)[:80] for v in value if str(v).strip()][:20]
    return ob.answer(db, institution_id, body.question_id, value)


@router.post("/skip")
def onboarding_skip(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    return ob.skip(db, institution_id)


@router.post("/back")
def onboarding_back(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    return ob.back(db, institution_id)


@router.post("/restart")
def onboarding_restart(
    db: Session = Depends(get_db),
    institution_id: str = Depends(_inst),
) -> Dict[str, Any]:
    return ob.restart(db, institution_id)
