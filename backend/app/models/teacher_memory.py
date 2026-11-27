"""THE TEACHER CONTEXT (#71) — one persistent profile per institution.

User mandate (inter-chat memory, no "lost in chat history" problem):
"Keep a single persistent Teacher Context across all chats — remembering
their preferred subjects, class level, school name, saved paper template,
and recent edits automatically... If they open a new chat tomorrow and say
'Make another test like last time,' the app already knows their layout,
marking style, and recent chapters without forcing them to hunt through
old threads."

ONE row per institution carrying a compact JSON profile — not key/value
sprawl: the whole context is read into a prompt digest in one query, and
the GitStore durable layer (#70) keeps it alive across redeploys while
this SQLite mirror answers the per-turn read at ~zero latency.
"""
from sqlalchemy import Column, String, DateTime, JSON
from datetime import datetime, timezone
import uuid
from app.database import Base


class TeacherMemory(Base):
    __tablename__ = "teacher_memories"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    # The institution scope (X-Institution-Id) — the same identity the
    # templates and compose sessions already bind with.
    institution_id = Column(String(36), nullable=False, index=True)
    # The compact profile dict: class_level, subjects[], school_name,
    # exam_defaults{}, topics_recent[], last_template{}, recent_papers[].
    profile = Column(JSON, nullable=False, default=dict)
    # What wrote the row last: "turn" (auto extraction) | "manual" (settings).
    source = Column(String(20), default="turn")
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
