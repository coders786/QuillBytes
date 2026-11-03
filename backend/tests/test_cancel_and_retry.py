"""USER CANCEL + manual retry hardening for the extraction pipeline.

User request (2026-11-03): "add cancel button or manual retry — don't just
send it again and again the request so the person can change the model."
These tests pin the four layers of that feature:

1. ocr_stream.request_cancel flags a running job (idempotent) and refuses
   terminal ones; 'cancelled' is a first-class terminal state that survives
   cold-registry recovery from the JSONL sidecar.
2. POST /api/jobs/{job_id}/cancel: 409 for unknown jobs (cancel can't reach
   another serverless instance) and finished jobs; 200 + 'cancelling' for
   live ones.
3. execute_batch_extraction stops BETWEEN pages when the flag is set: the
   current page's result is kept, no further engine dispatch happens, the
   batch ends failed with an honest 'Cancelled by user' message, and the
   job logs the terminal 'cancelled' event.
4. The Gemini provider raises BatchCancelled BEFORE any network dispatch
   when the cancel_check callback fires — it must pierce the retry loop's
   `except Exception` nets (hence BaseException), exactly like the deadline
   signal.
"""

import io

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import Base, engine, SessionLocal
from app.models.batch import Batch
from app.api.batches import execute_batch_extraction
from app.services import ocr_stream
from app.services.gemini_provider import (
    GeminiDocumentProvider,
    BatchCancelled,
    ExtractionResultPayload,
)
from app.schemas.extraction import ExamPaperExtraction

client = TestClient(app)

HEADERS = {"x-institution-id": "test-cancel"}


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


def _make_batch_via_api(title: str, n_pages: int = 1) -> str:
    files = [
        ("files", (f"page_{i:02d}.jpg", io.BytesIO(_synthetic_jpeg_bytes()), "image/jpeg"))
        for i in range(1, n_pages + 1)
    ]
    res = client.post(
        "/api/batches",
        data={"title": title, "template_type": "exam_paper"},
        files=files,
        headers=HEADERS,
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _stub_payload() -> ExtractionResultPayload:
    return ExtractionResultPayload(
        model_id="stub",
        prompt_version="test",
        thinking_level="low",
        execution_time_seconds=0.1,
        input_tokens=10,
        output_tokens=10,
        cost_usd_estimate=0.0,
        verbatim_transcription="stub",
        raw_response_text="stub",
        extraction=ExamPaperExtraction(),
        engine="stub",
    )


# ---------------------------------------------------------------------------
# 1. ocr_stream cancel flag semantics
# ---------------------------------------------------------------------------

def test_request_cancel_flags_running_job_and_is_idempotent():
    job = ocr_stream.new_job_id()
    ocr_stream.set_status(job, "running")

    assert ocr_stream.is_cancel_requested(job) is False
    assert ocr_stream.request_cancel(job) is True
    assert ocr_stream.is_cancel_requested(job) is True
    assert ocr_stream.get_status(job) == "cancelling"
    # idempotent — a second tap of the button must not duplicate events
    events_before = len(ocr_stream.full_log(job))
    assert ocr_stream.request_cancel(job) is True
    assert len(ocr_stream.full_log(job)) == events_before


def test_request_cancel_refuses_terminal_jobs():
    for terminal in ("done", "error", "cancelled"):
        job = ocr_stream.new_job_id()
        ocr_stream.set_status(job, terminal)
        assert ocr_stream.request_cancel(job) is False


def test_cancelled_state_survives_cold_registry(tmp_path):
    """Cold-restart recovery: the terminal 'cancelled' stage must be
    recoverable from the sidecar tail, exactly like done/error."""
    job = ocr_stream.new_job_id()
    ocr_stream.emit(job, "status", stage="cancelled", message="done for test")
    # simulate a cold in-memory registry
    ocr_stream._status.pop(job, None)
    assert ocr_stream.get_status(job) == "cancelled"


# ---------------------------------------------------------------------------
# 2. Cancel endpoint matrix
# ---------------------------------------------------------------------------

def test_cancel_endpoint_matrix():
    # unknown job → honest 409 (nothing on this instance)
    res = client.post("/api/jobs/deadbeef0000/cancel", headers=HEADERS)
    assert res.status_code == 409
    assert "could not reach" in res.json()["detail"] or "unknown" in res.json()["detail"].lower()

    # live job → accepted
    job = ocr_stream.new_job_id()
    ocr_stream.set_status(job, "running")
    ocr_stream.emit(job, "status", stage="queued", message="warm")
    res2 = client.post(f"/api/jobs/{job}/cancel", headers=HEADERS)
    assert res2.status_code == 200, res2.text
    body = res2.json()
    assert body["accepted"] is True
    assert body["status"] == "cancelling"

    # already-terminal job → 409
    job_done = ocr_stream.new_job_id()
    ocr_stream.set_status(job_done, "done")
    ocr_stream.emit(job_done, "status", stage="done", message="x")
    res3 = client.post(f"/api/jobs/{job_done}/cancel", headers=HEADERS)
    assert res3.status_code == 409
    assert "already finished" in res3.json()["detail"]


# ---------------------------------------------------------------------------
# 3. Worker stops BETWEEN pages on cancel — saved pages kept, nothing re-sent
# ---------------------------------------------------------------------------

def test_worker_stops_between_pages_on_cancel():
    batch_id = _make_batch_via_api("cancel between pages", n_pages=2)
    job_id = "canceltest01"
    ocr_stream.set_status(job_id, "running")

    calls = {"n": 0}

    class _CancelAfterFirstPageProvider:
        def __init__(self, *a, **k):
            pass

        def extract_document(self, *a, **k):
            calls["n"] += 1
            # user hits Cancel right after page 1's engine call finished
            ocr_stream.request_cancel(k.get("job_id"))
            return _stub_payload()

        def audit_document(self, image_path, structured, system_instruction, job_id=None, deadline=None, cancel_check=None):
            # audit round is a no-op stub here; the run is being cancelled
            # right after the engine call, so the first pass is kept.
            return None, None

    import app.api.batches as batches_mod

    original = batches_mod.GeminiDocumentProvider
    batches_mod.GeminiDocumentProvider = _CancelAfterFirstPageProvider
    try:
        execute_batch_extraction(
            batch_id=batch_id,
            institution_id="test-cancel",
            job_id=job_id,
        )
    finally:
        batches_mod.GeminiDocumentProvider = original

    db = SessionLocal()
    try:
        db.expire_all()
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b is not None
        # honest end state: failed with a cancellation message (not 'extracting')
        assert b.status == "failed"
        assert (b.error_message or "").startswith("Cancelled by user")
        # page 1 kept, page 2 never extracted (provider called exactly once)
        extracted = sorted(p.sequence_order for p in b.pages if p.extraction)
        assert extracted == [1]
        assert calls["n"] == 1
    finally:
        db.close()

    # job ends in the terminal 'cancelled' state with a visible event
    assert ocr_stream.get_status(job_id) == "cancelled"
    stages = [e.get("stage") for e in ocr_stream.full_log(job_id) if e.get("type") == "status"]
    assert "cancelled" in stages


def test_worker_cancel_with_nothing_saved_reports_zero_pages():
    """Cancel BEFORE the first dispatch (between-page guard) → 0 pages saved,
    still an honest cancelled end state."""
    batch_id = _make_batch_via_api("cancel before first page", n_pages=1)
    job_id = "canceltest02"
    ocr_stream.set_status(job_id, "running")
    # user cancels before the run even reaches the first page
    ocr_stream.request_cancel(job_id)

    class _MustNotBeCalledProvider:
        def __init__(self, *a, **k):
            pass

        def extract_document(self, *a, **k):
            raise AssertionError("engine must not be dispatched after a user cancel")

    import app.api.batches as batches_mod

    original = batches_mod.GeminiDocumentProvider
    batches_mod.GeminiDocumentProvider = _MustNotBeCalledProvider
    try:
        execute_batch_extraction(
            batch_id=batch_id,
            institution_id="test-cancel",
            job_id=job_id,
        )
    finally:
        batches_mod.GeminiDocumentProvider = original

    db = SessionLocal()
    try:
        db.expire_all()
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b.status == "failed"
        assert "Cancelled by user" in (b.error_message or "")
        assert all(p.extraction is None for p in b.pages)
    finally:
        db.close()
    assert ocr_stream.get_status(job_id) == "cancelled"


# ---------------------------------------------------------------------------
# 4. Provider raises BatchCancelled before any network dispatch
# ---------------------------------------------------------------------------

def test_provider_cancel_raises_before_network(tmp_path):
    img_path = tmp_path / "page.jpg"
    img_path.write_bytes(_synthetic_jpeg_bytes())

    provider = GeminiDocumentProvider(api_key="test-key-not-real", language="sindhi")
    with pytest.raises(BatchCancelled):
        provider.extract_document(
            image_path=str(img_path),
            system_instruction="master prompt stub",
            job_id=None,
            cancel_check=lambda: True,
        )


def test_batch_cancelled_is_base_exception_and_pierces_rescue_nets():
    """The rescue nets use broad `except Exception` — the cancel signal must
    NOT be caught by them (same contract as EngineDeadlineExceeded)."""
    try:
        raise BatchCancelled("user cancelled")
    except Exception:
        pytest.fail("BatchCancelled must not be catchable by `except Exception`")
    except BatchCancelled:
        pass
