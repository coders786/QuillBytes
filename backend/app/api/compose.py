"""Conversational exam composer API — POST /api/compose.

One chat session = one paper being composed. Sessions live in the
per-instance SQLite (same lifetime as batches). The engine is
gemini-3.5-flash-lite (medium thinking, code execution disabled) —
see app/services/compose_engine.py.
"""
from fastapi import APIRouter, Depends, HTTPException, Header, status
from sqlalchemy.orm import Session
from typing import Optional
import re

from app.database import get_db
from app.models.compose import ComposeSession
from app.schemas.compose import (
    ChatMessage,
    ComposeMessageIn,
    ComposeSessionCreate,
    ComposeSessionOut,
)
from app.services.compose_engine import (
    GREETING,
    INTERVIEW_GREETING,
    MAX_STORED_MESSAGES,
    run_compose_turn,
)

router = APIRouter(prefix="/compose", tags=["Compose"])

MODES = ("instant", "interview")

GONE_DETAIL = (
    "Compose session not found on this server instance — a restart or redeploy "
    "rotates isolated per-instance storage, so sessions created before it are "
    "gone. Please start a new paper (your chat and draft were on that instance)."
)

# Sindhi-specific letters (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ) — Urdu shares the Arabic block
# but not these; Latin script means English.
_SINDHI_CHARS = re.compile(r"[ڪڏٿٽڄڙڱڻں]", re.UNICODE)
_ARABIC_CHARS = re.compile(r"[\u0600-\u06FF]", re.UNICODE)


def get_current_institution_id(x_institution_id: Optional[str] = Header(None)) -> str:
    return x_institution_id or "default-institution"


def _sniff_language(text: str) -> str:
    if _SINDHI_CHARS.search(text or ""):
        return "sindhi"
    if _ARABIC_CHARS.search(text or ""):
        return "urdu"
    return "english"


def _to_out(s: ComposeSession) -> ComposeSessionOut:
    return ComposeSessionOut(
        id=s.id,
        title=s.title or "New paper",
        language=s.language or "sindhi",
        mode=s.mode if s.mode in MODES else "instant",
        paper=s.paper_json,
        intake=s.intake_json,
        messages=[ChatMessage.model_validate(m) for m in (s.messages or [])],
        created_at=s.created_at,
        updated_at=s.updated_at,
    )


def _engine_503(exc: Exception) -> HTTPException:
    """Honest 503: friendly message first, plus a compact technical hint so
    failures are diagnosable from the client (upstream quota/region errors
    otherwise vanish into a bare 503)."""
    hint = str(exc) or exc.__class__.__name__
    hint = " ".join(hint.split())[:180]
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            "The composer engine is temporarily unavailable — please try again in a moment. "
            f"[{exc.__class__.__name__}: {hint}]"
        ),
    )


def _get_session(db: Session, institution_id: str, session_id: str) -> ComposeSession:
    s = (
        db.query(ComposeSession)
        .filter(ComposeSession.id == session_id, ComposeSession.institution_id == institution_id)
        .first()
    )
    if not s:
        raise HTTPException(status_code=404, detail=GONE_DETAIL)
    return s


def _append(db: Session, s: ComposeSession, role: str, text: str, meta: Optional[dict] = None) -> None:
    msgs = list(s.messages or [])
    entry = {"role": role, "text": text}
    if meta:
        entry["meta"] = meta
    msgs.append(entry)
    s.messages = msgs[-MAX_STORED_MESSAGES:]
    s.updated_at = s.updated_at  # onupdate handles it


@router.post("", response_model=ComposeSessionOut, status_code=status.HTTP_201_CREATED)
def create_compose_session(
    dto: ComposeSessionCreate,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    """Create a chat session with the greeting; optionally compose the first
    draft immediately when `first_message` is present (one round trip for the
    teacher's very first action).

    mode="interview" starts the conversational interrogation instead: the
    greeting is the first question and the engine interviews one question
    per turn until the intake checklist is ready (or the teacher cuts it
    short) — then it composes.
    """
    mode = dto.mode if dto.mode in MODES else "instant"
    s = ComposeSession(institution_id=institution_id, messages=[], mode=mode)
    if dto.title:
        s.title = dto.title[:255]
    db.add(s)
    db.commit()
    db.refresh(s)
    _append(db, s, "assistant", INTERVIEW_GREETING if mode == "interview" else GREETING)

    if dto.first_message and dto.first_message.strip():
        first = dto.first_message.strip()[:4000]
        _append(db, s, "teacher", first)
        s.language = _sniff_language(first)
        try:
            result = run_compose_turn(None, [], first, mode=mode)
        except Exception as exc:
            raise _engine_503(exc)
        _append(db, s, "assistant", result["reply"], meta=result.get("meta"))
        if result.get("changed") and result.get("paper"):
            s.paper_json = result["paper"]
        if result.get("intake"):
            s.intake_json = result["intake"]
    db.commit()
    db.refresh(s)
    return _to_out(s)


@router.get("/{session_id}", response_model=ComposeSessionOut)
def get_compose_session(
    session_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    return _to_out(_get_session(db, institution_id, session_id))


@router.post("/{session_id}/messages", response_model=ComposeSessionOut)
def send_compose_message(
    session_id: str,
    dto: ComposeMessageIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    s = _get_session(db, institution_id, session_id)
    text = dto.text.strip()[:4000]
    prior = list(s.messages or [])
    _append(db, s, "teacher", text)
    if not s.language:
        s.language = _sniff_language(text)
    mode = s.mode if s.mode in MODES else "instant"
    try:
        result = run_compose_turn(s.paper_json, prior, text, mode=mode, intake=s.intake_json)
    except Exception as exc:
        raise _engine_503(exc)
    _append(db, s, "assistant", result["reply"], meta=result.get("meta"))
    if result.get("changed") and result.get("paper"):
        s.paper_json = result["paper"]
        hdr = (result["paper"].get("header") or {})
        label = hdr.get("exam_title") or hdr.get("subject_name")
        if label and (not s.title or s.title == "New paper"):
            s.title = str(label)[:255]
    if result.get("intake"):
        s.intake_json = result["intake"]
    db.commit()
    db.refresh(s)
    return _to_out(s)


@router.delete("/{session_id}")
def delete_compose_session(
    session_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    s = _get_session(db, institution_id, session_id)
    db.delete(s)
    db.commit()
    return {"ok": True}
