"""api/templates — SAVED TEMPLATES + FORMAT COPIER (P1).

The teacher's durable assets: CRUD + one-tap Use + the format-detector that
turns a past paper (photo or OCR text) into a savable format record.
Roman Urdu copy on every teacher-facing message — the UI speaks the way the
product speaks.
"""
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas.templates import DetectIn, SavedTemplateCreate, SavedTemplatePatch
from app.services import format_copier, template_store
from app.ai.keys import BYOK_KEY_VAR, sanitize_user_key as _sanitize_user_key
from app.ai.sdk import ensure_sdk as _ensure_sdk
from app.services.compose_agent import _get_or_build_client, _rotating

router = APIRouter(prefix="/templates", tags=["Saved Templates"])


def _institution(x_institution_id: Optional[str] = Header(None)) -> str:
    return x_institution_id or "default-institution"


@router.get("")
def list_saved_templates(
    kind: Optional[str] = None,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_institution),
):
    recs, durable = template_store.list_templates(db, institution_id, kind=kind)
    return {"templates": recs, "durable": durable, "count": len(recs)}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_saved_template(
    dto: SavedTemplateCreate,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_institution),
):
    rec, durable = template_store.create_template(
        db,
        institution_id,
        {
            "name": dto.name,
            "kind": dto.kind,
            "header_json": dto.header_json,
            "fonts_json": dto.fonts_json,
            "sections_json": dto.sections_json,
            "styling_json": dto.styling_json,
            "base_html": dto.base_html,
            "source": dto.source,
            "source_session_id": dto.source_session_id,
            "source_batch_id": dto.source_batch_id,
        },
    )
    return {"template": rec, "durable": durable}


@router.post("/detect")
def detect_format_endpoint(
    dto: DetectIn,
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """The format copier's brain: photo or OCR text -> format summary + A4
    skeleton. BYOK honored (the teacher's own key pays when present)."""
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    if not (dto.image_data_url or "").strip() and not (dto.text or "").strip():
        raise HTTPException(
            status_code=422,
            detail="Mujhe tasveer ya text dijiye — format copy karne ke liye ek cheez chahiye.",
        )
    genai, types = _ensure_sdk()
    try:
        summary = format_copier.detect_format(
            _get_or_build_client,
            types,
            _rotating,
            image_data_url=dto.image_data_url,
            text=dto.text,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    if summary.get("kind") == "unknown":
        raise HTTPException(
            status_code=422,
            detail="Ye paper ka format samajh nahi aya — saaf tasveer ya mukammal text bhejein.",
        )
    return {"suggestion": summary, "engine": summary.get("engine") or "model"}


@router.patch("/{template_id}")
def patch_saved_template(
    template_id: str,
    dto: SavedTemplatePatch,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_institution),
):
    out = template_store.update_template(db, institution_id, template_id, dto.model_dump(exclude_none=False))
    if out is None:
        raise HTTPException(status_code=404, detail="Template not found")
    rec, durable = out
    return {"template": rec, "durable": durable}


@router.delete("/{template_id}")
def delete_saved_template(
    template_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_institution),
):
    ok = template_store.delete_template(db, institution_id, template_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Template not found")
    return {"ok": True}


@router.post("/{template_id}/use")
def use_saved_template(
    template_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(_institution),
):
    """One-tap Use: bumps the counters and returns the full record — the
    client sends its base_html with the next message (the #46 pipeline)."""
    out = template_store.mark_used(db, institution_id, template_id)
    if out is None:
        raise HTTPException(status_code=404, detail="Template not found")
    rec, durable = out
    return {"template": rec, "durable": durable}
