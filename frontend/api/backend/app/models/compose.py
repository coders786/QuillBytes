from sqlalchemy import Column, String, DateTime, Integer, JSON, Text
from datetime import datetime, timezone
import uuid
from app.database import Base


class ComposeSession(Base):
    """One conversational exam-composer chat ("Chat Composer").

    Per-instance storage, same lifetime as batches: the session (chat history
    + current paper JSON) lives in the instance SQLite and does not survive a
    restart/redeploy — the UI carries the same honest 404 story.

    paper_json holds the authoritative latest paper, validated against the
    ExamPaperExtraction schema before it is ever stored — the chat never
    becomes the source of truth, the stored paper does.
    """
    __tablename__ = "compose_sessions"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    institution_id = Column(String(36), nullable=False, index=True)
    title = Column(String(255), default="New paper")
    language = Column(String(20), default="sindhi")  # sindhi, urdu, english
    # Engine v2 modes. "chat" (default) — free conversation that escalates
    # into the short intake once the teacher wants a paper (or sends a photo
    # of one). "instant" — compose on the very first message, state
    # assumptions (original behaviour). "interview" — conversational
    # interrogation first: the engine asks one question per turn and only
    # composes once the intake checklist is filled (or the teacher cuts it
    # short with "just make it").
    mode = Column(String(20), default="instant")  # chat | instant | interview
    # [{role: "teacher"|"assistant", text: str, meta: {...}|None}] — capped
    # in-app to the last MAX_STORED_MESSAGES entries.
    messages = Column(JSON, default=list)
    # Latest validated paper (ExamPaperExtraction-shaped dict) or None until
    # the model composes the first draft.
    paper_json = Column(JSON, nullable=True)
    # Latest validated school document (SchoolDocument-shaped dict — letter /
    # application / notice / certificate …) when the chat composes a template
    # document instead of an exam paper. At most ONE artifact is live per
    # session: asking for a letter after a paper replaces the artifact kind.
    document_json = Column(JSON, nullable=True)
    # Chat/interview tracking (engine v2: chat too): the structured intake
    # checklist captured so far —
    # {"class_or_grade": str|null, "subject_name": str|null, "exam_type":
    # str|null, "total_marks": str|null, "duration": str|null,
    # "question_style": str|null, "question_count": str|null, "topics":
    # str|null, "ready": bool}. Merged deterministically each turn — the
    # engine never loses an answered field.
    intake_json = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class ComposeFile(Base):
    """One PDF produced by the agent's manipulation skills (merge / extract /
    watermark) inside a compose chat.

    Per-instance storage, same lifetime as ComposeSession: the bytes live in
    the instance SQLite (base64 text) and die with the same restart/redeploy
    the sessions do — the chat's honest rotation story covers these too.
    Kept separate from the session row so a multi-megabyte produced file
    never rides inside the session JSON payload.
    """
    __tablename__ = "compose_files"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    institution_id = Column(String(36), nullable=False, index=True)
    session_id = Column(String(36), nullable=False, index=True)
    filename = Column(String(255), default="file.pdf")
    pages = Column(Integer, default=0)
    content_b64 = Column(Text, nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
