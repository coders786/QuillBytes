"""AI-routing honesty at /api/health.

Pins (user mandate, 2026-11-08: "work on the handling of AI routing"):
1. A deployment whose GEMINI_MODEL is a known registry engine reports it
   plainly — no warning, requested_model === gemini_model.
2. A stale/mistyped/retired GEMINI_MODEL env value must NEVER hide behind a
   healthy-looking engine: health names the requested value, the actual
   fallback target, and carries model_config_warning for the UI.
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import get_db
from app.config import settings
from app.services.gemini_provider import GeminiDocumentProvider


@pytest.fixture()
def client(db_session):
    def _override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_db, None)


def test_health_reports_known_model_without_warning(client, monkeypatch):
    known = "gemini-3.5-flash-lite"
    assert known in GeminiDocumentProvider.ALLOWED_MODELS
    monkeypatch.setattr(settings, "GEMINI_MODEL", known)
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["requested_model"] == known
    assert body["gemini_model"] == known
    # active_engine depends on key presence (local fallback without one);
    # with a key it MUST be exactly the configured engine — never a reroute.
    if body["gemini_configured"]:
        assert body["active_engine"] == known
    assert body["model_config_warning"] is None


def test_health_warns_when_env_model_is_unknown(client, monkeypatch):
    # THE PINNED FALLBACK (#96): the registry leads with the Gemini 4
    # family now, so the stale-env fallback is the explicit DEFAULT_MODEL_ID
    # (the production Flash), never "whatever iteration order put first".
    fallback = GeminiDocumentProvider.DEFAULT_MODEL_ID
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-9.9-totally-retired")
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["requested_model"] == "gemini-9.9-totally-retired"
    # the model that WILL actually run is the registry fallback, never the lie
    assert body["gemini_model"] == fallback
    warning = body["model_config_warning"]
    assert isinstance(warning, str)
    assert "gemini-9.9-totally-retired" in warning
    assert fallback in warning
