from sqlalchemy import Column, String, Integer, DateTime, Text
from datetime import datetime, timezone
from app.database import Base


class GoogleCredential(Base):
    """Single-row (id=1) store for the Google Docs export OAuth credentials.

    Two connection modes feed this row:
      - Manual paste: the user pastes an access token (and optionally a
        refresh token + client id/secret) in the UI.
      - Full OAuth: /api/google/auth/callback exchanges the consent code and
        stores access + refresh tokens (refresh requires the backend-level
        GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET settings or the pasted pair).

    Tokens never leave the server: the UI only sees connection status and the
    created document URL.
    """

    __tablename__ = "google_credentials"

    id = Column(Integer, primary_key=True)
    access_token = Column(Text, nullable=True)
    refresh_token = Column(Text, nullable=True)
    client_id = Column(Text, nullable=True)
    client_secret = Column(Text, nullable=True)
    token_expiry = Column(DateTime, nullable=True)
    scope = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
