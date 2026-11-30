"""THE PERSISTENT QUOTA LEDGER — cooldowns that survive serverless cold
starts (the research round, 2026-12).

THE PROBLEM THIS SOLVES: the key/model cooldown maps are process memory.
The deployed wire is serverless — a cold start spins a fresh process and
every rest it had learned evaporates, so the next turn re-fires Gemini keys
and chain models into quota windows Google had ALREADY closed (per-minute
velocity and the per-DAY / limit-0 class). That re-probing is the exact
"constantly showing rate limiting" the teacher kept reading even after the
in-turn rest laws landed.

THE LAW: every 429 rest writes through to a tiny SQLite table (hashed key
buckets — a raw Gemini key is NEVER stored), and a fresh process rehydrates
the still-open windows on first use. Google's documented reset governs the
day class: a per-day window persists until the next Pacific midnight
(capped at 24h).

Best-effort everywhere: a ledger hiccup must never break the wire — every
helper swallows and returns empty/false."""

import hashlib
import time
from typing import Dict, List, Optional

_SCHEMA_READY = False


def key_bucket(key: str) -> str:
    """A stable, secret-free bucket id for an API key: sha256[:16]. All
    cooldown maps (memory + ledger) use the bucket, never the raw key."""
    raw = (key or "").strip()
    if not raw:
        return "nokey"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def persist_until(kind: str, now_ts: Optional[float] = None) -> float:
    """The wall-clock until_ts a rest of this kind deserves in the ledger.
    minute/dead → the caller's own short rest (they pass it); day →
    Google's documented reset: the next midnight Pacific (capped at 24h
    ahead)."""
    import datetime as _dt

    now_ts = float(now_ts if now_ts is not None else time.time())
    if kind != "day":
        return now_ts
    try:
        from zoneinfo import ZoneInfo

        now_pt = _dt.datetime.now(ZoneInfo("America/Los_Angeles"))
        nxt = (now_pt + _dt.timedelta(days=1)).replace(
            hour=0, minute=0, second=0, microsecond=0
        )
        ts = nxt.timestamp()
    except Exception:  # noqa: BLE001 — no tz db on the box: a 6h rest
        ts = now_ts + 6 * 3600.0
    return min(ts, now_ts + 24 * 3600.0)


def _ensure_schema() -> bool:
    """Create the ledger table on demand (app startup's create_all covers
    it too; this keeps tests and bare scripts honest). The create rides
    the ACTIVE session's bind — the test suite's patched in-memory engine
    gets the table too, not just the app's own engine."""
    global _SCHEMA_READY
    if _SCHEMA_READY:
        return True
    try:
        from app.database import Base, SessionLocal
        from app.models.quota_cooldown import QuotaCooldown

        db = SessionLocal()
        try:
            Base.metadata.create_all(
                bind=db.get_bind(), tables=[QuotaCooldown.__table__]
            )
            _SCHEMA_READY = True
            return True
        finally:
            db.close()
    except Exception:  # noqa: BLE001
        return False


def save_cooldown(scope: str, bucket: str, until_ts: float, kind: str = "minute") -> None:
    """Upsert one rest. A LONGER new rest wins; a shorter one never erases
    an already-learned window."""
    if not _ensure_schema():
        return
    try:
        from app.database import SessionLocal
        from app.models.quota_cooldown import QuotaCooldown

        rid = f"{scope}:{bucket}"
        db = SessionLocal()
        try:
            row = db.get(QuotaCooldown, rid)
            if row is None:
                db.add(QuotaCooldown(
                    id=rid,
                    until_ts=float(until_ts),
                    kind=str(kind or "minute"),
                    updated_at=time.time(),
                ))
            else:
                if float(until_ts) > float(row.until_ts or 0.0):
                    row.until_ts = float(until_ts)
                row.kind = str(kind or row.kind or "minute")
                row.updated_at = time.time()
            db.commit()
        finally:
            db.close()
    except Exception:  # noqa: BLE001 — the ledger must never break the wire
        pass


def load_cooldowns() -> List[Dict[str, object]]:
    """Every still-open ledger row (expired rows are swept on the way out)."""
    if not _ensure_schema():
        return []
    try:
        from app.database import SessionLocal
        from app.models.quota_cooldown import QuotaCooldown

        db = SessionLocal()
        try:
            now = time.time()
            out: List[Dict[str, object]] = []
            for row in db.query(QuotaCooldown).all():
                until = float(row.until_ts or 0.0)
                if until > now:
                    out.append({
                        "id": row.id,
                        "until_ts": until,
                        "kind": row.kind or "minute",
                    })
                else:
                    db.delete(row)
            db.commit()
            return out
        finally:
            db.close()
    except Exception:  # noqa: BLE001
        return []


def purge_cooldown(scope: str, bucket: Optional[str] = None) -> None:
    """Drop one bucket (scope+bucket) or a whole scope (bucket=None)."""
    if not _ensure_schema():
        return
    try:
        from sqlalchemy import delete

        from app.database import SessionLocal
        from app.models.quota_cooldown import QuotaCooldown

        db = SessionLocal()
        try:
            if bucket is None:
                db.execute(
                    delete(QuotaCooldown).where(QuotaCooldown.id.like(f"{scope}:%"))
                )
            else:
                db.execute(
                    delete(QuotaCooldown).where(QuotaCooldown.id == f"{scope}:{bucket}")
                )
            db.commit()
        finally:
            db.close()
    except Exception:  # noqa: BLE001
        pass


def purge_non_dead_key_cooldowns() -> None:
    """Lift every 'minute' key rest while keeping the 'dead' ones — a
    sibling key's success proves the PROJECT window is open again (Google's
    quota is per project), but it proves nothing about an invalid token."""
    if not _ensure_schema():
        return
    try:
        from sqlalchemy import delete

        from app.database import SessionLocal
        from app.models.quota_cooldown import QuotaCooldown

        db = SessionLocal()
        try:
            db.execute(
                delete(QuotaCooldown).where(
                    QuotaCooldown.id.like("key:%"),
                    QuotaCooldown.kind != "dead",
                )
            )
            db.commit()
        finally:
            db.close()
    except Exception:  # noqa: BLE001
        pass
