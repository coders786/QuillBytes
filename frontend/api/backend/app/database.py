from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker, Session
from typing import Generator
from app.config import settings

connect_args = {}
if settings.DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = create_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_schema_upgrades() -> None:
    """Lightweight additive migration for columns added after first deploy.
    create_all does not alter existing tables — add missing columns here."""
    from sqlalchemy import inspect, text
    try:
        insp = inspect(engine)
        cols = [c["name"] for c in insp.get_columns("batches")]
        with engine.begin() as conn:
            if "language" not in cols:
                conn.execute(text("ALTER TABLE batches ADD COLUMN language VARCHAR(50) DEFAULT 'sindhi'"))
            if "subject" not in cols:
                conn.execute(text("ALTER TABLE batches ADD COLUMN subject VARCHAR(50) DEFAULT 'general'"))
        # extraction_results: python certainty (surity) columns (hyper-think release)
        ext_cols = [c["name"] for c in insp.get_columns("extraction_results")]
        with engine.begin() as conn:
            if "certainty_score" not in ext_cols:
                conn.execute(text("ALTER TABLE extraction_results ADD COLUMN certainty_score FLOAT"))
            if "certainty_json" not in ext_cols:
                conn.execute(text("ALTER TABLE extraction_results ADD COLUMN certainty_json JSON"))
        # compose_sessions: interview mode + intake checklist (interrogation release)
        compose_cols = [c["name"] for c in insp.get_columns("compose_sessions")]
        with engine.begin() as conn:
            if "mode" not in compose_cols:
                conn.execute(text("ALTER TABLE compose_sessions ADD COLUMN mode VARCHAR(20) DEFAULT 'instant'"))
            if "intake_json" not in compose_cols:
                conn.execute(text("ALTER TABLE compose_sessions ADD COLUMN intake_json JSON"))
    except Exception:
        pass
