"""THE QUOTA LEDGER ROW — one cooldown rest that must survive a serverless
cold start (see app/services/quota_cooldowns via
app/services/quota_persistence.py).

The deployed wire is serverless: a cold start spins a fresh process and
in-memory cooldown maps evaporate, so the next turn re-fires keys and
models into quota windows Google had ALREADY closed. This tiny table makes
the rest durable. The id embeds a HASHED key bucket — a raw Gemini key is
NEVER stored."""
from sqlalchemy import Column, Float, String

from app.database import Base


class QuotaCooldown(Base):
    __tablename__ = "quota_cooldowns"

    # "key:<sha16>" (hash bucket — never the raw key) or "model:<model id>".
    id = Column(String(120), primary_key=True)
    until_ts = Column(Float, nullable=False, default=0.0)
    # minute | day | dead — the classified quota class the rest came from.
    kind = Column(String(16), nullable=False, default="minute")
    updated_at = Column(Float, nullable=False, default=0.0)
