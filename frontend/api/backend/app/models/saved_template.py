from sqlalchemy import Column, String, DateTime, Text, Integer
from datetime import datetime, timezone
import uuid
from app.database import Base


class SavedTemplate(Base):
    """THE SAVED TEMPLATE (P1) — the durable teacher asset.

    The LOCAL MIRROR of the GitStore scope document (services/git_store.py):
    per-instance SQLite keeps list views instant and carries dev/test mode;
    the durable truth is the store-data branch of the main repo. All column
    types are portable (String/Text/Integer/DateTime) so a future managed
    Postgres DATABASE_URL adopts this table unchanged — the ROADMAP law.
    """
    __tablename__ = "saved_templates"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    institution_id = Column(String(64), nullable=False, index=True, default="default-institution")
    name = Column(String(255), nullable=False)
    kind = Column(String(20), nullable=False, default="paper")  # paper | document
    # Format summary (ROADMAP P1 schema): header / fonts / sections / styling.
    header_json = Column(Text, nullable=True)
    fonts_json = Column(Text, nullable=True)
    sections_json = Column(Text, nullable=True)
    styling_json = Column(Text, nullable=True)
    # The load-bearing extra: the copied A4 skeleton — rides the turn as
    # template_base_html (the #46 user-template pipeline) on "Use".
    base_html = Column(Text, nullable=True)
    source = Column(String(20), nullable=False, default="manual")  # manual | copied
    source_session_id = Column(String(36), nullable=True)
    source_batch_id = Column(String(36), nullable=True)
    use_count = Column(Integer, nullable=False, default=0)
    last_used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
