import pytest
import os
import sys

# Ensure backend root is on sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.database import Base, get_db

TEST_DATABASE_URL = "sqlite:///:memory:"

@pytest.fixture(scope="session")
def db_engine():
    engine = create_engine(TEST_DATABASE_URL, connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    yield engine
    Base.metadata.drop_all(bind=engine)

@pytest.fixture(scope="function")
def db_session(db_engine):
    connection = db_engine.connect()
    transaction = connection.begin()
    Session = sessionmaker(bind=connection)
    session = Session()

    yield session

    session.close()
    transaction.rollback()
    connection.close()


@pytest.fixture(autouse=True)
def _reset_wire_state_cooldowns():
    """THE WIRE STATE HYGIENE (the model-ledger round, 2026-12): the key
    cooldown and the MODEL quota ledger are process-global by design (the
    serverless wire's real cross-turn memory). A test that fakes a 429 must
    not silently reorder every later test's engine chain — both maps reset
    around each test so the suite stays order-independent."""
    from app.services import compose_engine as ce

    ce.reset_key_cooldowns()
    ce.reset_model_cooldowns()
    yield
    ce.reset_key_cooldowns()
    ce.reset_model_cooldowns()
