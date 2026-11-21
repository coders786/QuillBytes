"""THE BOOK RADAR CACHE (#66) — persistent API-side store for resolved web
sources.

User mandate: "add a web search capability of finding a book pdf of that
specific thing if pdf is not possible than sources from youtube about that
book or 5 year for that book and use that source and save that in cache of
API to lower recall price than use that source to answer queries or use it's
material to call functions or write docs."

One row = one resolved source bundle for one normalized book query. The
cache is the whole point: the FIRST teacher who asks about a book pays the
search/download/extract cost once; every later turn — any teacher, any
chat — reads the row (or the warm in-process copy) at ~zero cost and zero
latency. That is the "lower recall price".
"""
from sqlalchemy import Column, String, DateTime, Integer, JSON, Text
from datetime import datetime, timezone
import uuid
from app.database import Base


class SourceCache(Base):
    __tablename__ = "source_cache"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    # Normalized book query — the dedup key across institutions/chats.
    cache_key = Column(String(255), nullable=False, index=True)
    # The institution whose ask populated the row (audit only — the cache
    # itself is GLOBAL: a book is a book, every institution saves the cost).
    institution_id = Column(String(36), nullable=True, index=True)
    query = Column(String(400), default="")
    # pdf | youtube | papers | none
    source_kind = Column(String(20), default="none")
    # ready | empty (a negative cache: searches found nothing — stop re-burning)
    status = Column(String(20), default="ready")
    title = Column(String(400), default="")
    primary_url = Column(String(1000), default="")
    # The full bundle exactly as the resolver built it (urls, material items,
    # excerpts) — the DB copy of the in-process cache entry.
    payload = Column(JSON, nullable=True)
    # Extracted book text (truncated) — the raw material the digest feeds from.
    content_text = Column(Text, nullable=True)
    format_notes = Column(Text, nullable=True)
    # THE PRICE METER: how many times a cached row answered instead of a new
    # web search + download. This is the saved-cost story, counted live.
    hits = Column(Integer, default=0)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(
        DateTime,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
    expires_at = Column(DateTime, nullable=True, index=True)

    def to_bundle(self) -> dict:
        """The stored bundle (or a minimal rebuild from columns)."""
        if isinstance(self.payload, dict) and self.payload:
            return dict(self.payload)
        return {
            "cache_key": self.cache_key,
            "query": self.query,
            "source_kind": self.source_kind,
            "status": self.status,
            "title": self.title,
            "primary_url": self.primary_url,
            "content_text": self.content_text or "",
            "format_notes": self.format_notes or "",
            "material": [],
            "urls": [],
        }
