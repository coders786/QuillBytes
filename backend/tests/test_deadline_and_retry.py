"""Deadline + retry hardening for the serverless extraction pipeline.

Regression context (live 2026-11-02): a non-streaming Gemini call sat
'first byte pending' for 234s+, Vercel killed the lambda at ~300s, the
daemon thread died WITHOUT running any except — batch stuck 'extracting',
console 'running' forever, and every re-trigger 409'd. These tests pin the
three layers of the fix:

1. execute_batch_extraction honours its job budget and ends as a REAL
   failure (batch.status='failed' + error_message) via EngineDeadlineExceeded.
2. The Gemini provider raises EngineDeadlineExceeded BEFORE any network
   dispatch once the budget is gone (no silent burning of the cap window).
3. POST /extract-stream recovers stuck batches: fresh 'extracting' → 409
   unless retry=true; stale 'extracting' (>10 min) → auto-recovery.
"""

import io
import os
import time
from datetime import datetime, timezone, timedelta

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import Base, engine, SessionLocal
from app.models.batch import Batch, DocumentPage
from app.api.batches import execute_batch_extraction
from app.services.gemini_provider import GeminiDocumentProvider, EngineDeadlineExceeded

client = TestClient(app)

HEADERS = {"x-institution-id": "test-deadline"}


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=engine)
    yield


def _synthetic_jpeg_bytes() -> bytes:
    img = np.full((300, 300, 3), 255, dtype=np.uint8)
    cv2.putText(img, "Sindhi", (30, 150), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 2)
    ok, enc = cv2.imencode(".jpg", img)
    assert ok
    return enc.tobytes()


def _make_batch_via_api(title: str = "deadline test batch") -> str:
    files = [("files", ("page_01.jpg", io.BytesIO(_synthetic_jpeg_bytes()), "image/jpeg"))]
    res = client.post(
        "/api/batches",
        data={"title": title, "template_type": "exam_paper"},
        files=files,
        headers=HEADERS,
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _force_status(batch_id: str, status: str, age_minutes: float = 0.0) -> None:
    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        b.status = status
        if age_minutes:
            past = datetime.now(timezone.utc) - timedelta(minutes=age_minutes)
            b.updated_at = past
        db.commit()
    finally:
        db.close()


# ---------------------------------------------------------------------------
# 1. Job budget guard in the executor
# ---------------------------------------------------------------------------

def test_job_budget_guard_marks_batch_failed_honestly():
    batch_id = _make_batch_via_api("budget guard batch")
    past_deadline = time.time() - 1.0  # budget already exhausted

    # Should NOT raise — the signal is handled inside and turned into state.
    execute_batch_extraction(
        batch_id=batch_id,
        institution_id="test-deadline",
        job_id=None,
        deadline=past_deadline,
    )

    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b.status == "failed"
        assert "deadline" in (b.error_message or "").lower()
    finally:
        db.close()


def test_job_budget_partial_progress_is_resumable():
    """Pages that already carry an extraction are skipped — a retry resumes."""
    batch_id = _make_batch_via_api("resume batch")
    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        page = b.pages[0]
        from app.models.extraction import ExtractionResult

        db.add(
            ExtractionResult(
                page_id=page.id,
                model_id="stub",
                verbatim_transcription="x",
                structured_data={"header": {}, "sections": []},
                overall_confidence="high",
            )
        )
        db.commit()

        class _BoomProvider:
            def __init__(self, *a, **k):
                pass

            def extract_document(self, *a, **k):
                raise AssertionError("provider must not be called when every page is already extracted")

        import app.api.batches as batches_mod

        original = batches_mod.GeminiDocumentProvider
        batches_mod.GeminiDocumentProvider = _BoomProvider
        try:
            execute_batch_extraction(
                batch_id=batch_id,
                institution_id="test-deadline",
                job_id=None,
                deadline=time.time() - 1.0,
            )
            db.expire_all()
            b2 = db.query(Batch).filter_by(id=batch_id).first()
            # All pages were done before the deadline → the run completes.
            assert b2.status == "needs_review"
        finally:
            batches_mod.GeminiDocumentProvider = original
    finally:
        db.close()


# ---------------------------------------------------------------------------
# 2. Provider raises the deadline signal BEFORE any network dispatch
# ---------------------------------------------------------------------------

def test_provider_deadline_raises_before_network(tmp_path):
    img_path = tmp_path / "page.jpg"
    img_path.write_bytes(_synthetic_jpeg_bytes())

    provider = GeminiDocumentProvider(api_key="test-key-not-real", language="sindhi")
    with pytest.raises(EngineDeadlineExceeded):
        provider.extract_document(
            image_path=str(img_path),
            system_instruction="master prompt stub",
            job_id=None,
            deadline=time.time() - 5.0,
        )


# ---------------------------------------------------------------------------
# 3. extract-stream stuck-batch recovery matrix
# ---------------------------------------------------------------------------

@pytest.fixture()
def _no_network(monkeypatch):
    """Keep the endpoint deterministic: no runtime warmup, no real engine."""
    import app.services.gemini_provider as gp

    monkeypatch.setattr(gp, "warm_gemini_runtime", lambda *a, **k: {"seconds": 0, "clients": 0, "images": 0})

    class _StubProvider:
        def __init__(self, *a, **k):
            pass

        def extract_document(self, *a, **k):
            raise EngineDeadlineExceeded("stub — budget exhausted")

    import app.api.batches as batches_mod

    monkeypatch.setattr(batches_mod, "GeminiDocumentProvider", _StubProvider)


def test_fresh_extracting_conflicts_but_retry_wins(_no_network):
    batch_id = _make_batch_via_api("conflict batch")
    _force_status(batch_id, "extracting", age_minutes=0)

    # Fresh run without retry → 409 (protects genuinely-running jobs)
    res = client.post(f"/api/batches/{batch_id}/extract-stream", headers=HEADERS)
    assert res.status_code == 409
    assert "retry=true" in res.json()["detail"]

    # Explicit retry=true → accepted even while status says 'extracting'
    res2 = client.post(f"/api/batches/{batch_id}/extract-stream?retry=true", headers=HEADERS)
    assert res2.status_code == 200, res2.text
    assert res2.json()["job_id"]


def test_stale_extracting_auto_recovers(_no_network):
    batch_id = _make_batch_via_api("stale batch")
    _force_status(batch_id, "extracting", age_minutes=12)

    res = client.post(f"/api/batches/{batch_id}/extract-stream", headers=HEADERS)
    assert res.status_code == 200, res.text
    job_id = res.json()["job_id"]

    log = client.get(f"/api/jobs/{job_id}/log", headers=HEADERS)
    assert log.status_code == 200
    assert any("Stale run detected" in (e.get("message") or "") for e in log.json()["events"])


def test_failed_batch_retriggers_normally(_no_network):
    batch_id = _make_batch_via_api("failed batch")
    _force_status(batch_id, "failed", age_minutes=0)

    res = client.post(f"/api/batches/{batch_id}/extract-stream", headers=HEADERS)
    assert res.status_code == 200, res.text
