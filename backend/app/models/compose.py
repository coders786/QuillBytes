from sqlalchemy import Column, String, DateTime, JSON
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
    title = Column(String(255), default="نئون پرچو")
    language = Column(String(20), default="sindhi")  # sindhi, urdu, english
    # [{role: "teacher"|"assistant", text: str, meta: {...}|None}] — capped
    # in-app to the last MAX_STORED_MESSAGES entries.
    messages = Column(JSON, default=list)
    # Latest validated paper (ExamPaperExtraction-shaped dict) or None until
    # the model composes the first draft.
    paper_json = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
