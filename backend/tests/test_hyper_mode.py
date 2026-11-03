"""HYPER-THINK MODE — excessive integral reasoning + more python tool calls
+ certainty (surity) assignment.

User mandate (2026-11-03): "add a mode for excessive hyper thinking and more
tools — commands the AI to think integrally and make more tool calls of
python, to be sure and assign surity."

Pinned here:
1. Provider mode: mode="hyper" ESCALATES thinking to high, flips the raised
   python tool budget (6 rounds / 20 crops) and stays "standard" otherwise.
2. API plumbing: ?mode=hyper reaches the worker/provider and is announced in
   the job log; an unknown mode is an honest 400 (never silently ignored).
3. Worker integration: the python CERTAINTY score is computed and stored on
   the ExtractionResult for every page (standard AND hyper), and the page
   quality report is computed per page.
"""

import io
import time

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import Base, engine, SessionLocal
from app.models.batch import Batch
from app.models.extraction import ExtractionResult
from app.api.batches import execute_batch_extraction
from app.services import ocr_stream
from app.services.gemini_provider import (
    ExtractionResultPayload,
    GeminiDocumentProvider,
    _HYPER_TOOL_BUDGET,
    _HYPER_TOOL_DIRECTIVE,
    _STANDARD_TOOL_BUDGET,
)
from app.schemas.extraction import ExamPaperExtraction

client = TestClient(app)

HEADERS = {"x-institution-id": "test-hyper"}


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


def _make_batch_via_api(title: str) -> str:
    files = [("files", ("page_01.jpg", io.BytesIO(_synthetic_jpeg_bytes()), "image/jpeg"))]
    res = client.post(
        "/api/batches",
        data={"title": title, "template_type": "exam_paper"},
        files=files,
        headers=HEADERS,
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


# ---------------------------------------------------------------------------
# 1. Provider mode semantics
# ---------------------------------------------------------------------------

def test_hyper_mode_escalates_thinking_and_budget():
    p = GeminiDocumentProvider(api_key="k", thinking_override="low", mode="hyper")
    assert p.mode == "hyper"
    assert p.thinking_level == "high"  # escalated from low
    assert p.hyper_thinking_escalated is True
    assert p.tool_budget == _HYPER_TOOL_BUDGET
    assert p.tool_budget == (6, 20)


def test_standard_mode_keeps_defaults():
    p = GeminiDocumentProvider(api_key="k", thinking_override="low")
    assert p.mode == "standard"
    assert p.thinking_level == "low"  # untouched
    assert p.hyper_thinking_escalated is False
    assert p.tool_budget == _STANDARD_TOOL_BUDGET
    assert p.tool_budget == (2, 6)


def test_junk_mode_falls_back_to_standard_silently_at_provider_level():
    # The API layer 400s junk modes; the provider itself is lenient.
    p = GeminiDocumentProvider(api_key="k", mode="not-a-mode")
    assert p.mode == "standard"


def test_hyper_tool_directive_carries_raised_budget():
    assert "6 code rounds and 20 crops" in _HYPER_TOOL_DIRECTIVE
    assert "VERIFICATION ROUND" in _HYPER_TOOL_DIRECTIVE


# ---------------------------------------------------------------------------
# 2. API plumbing
# ---------------------------------------------------------------------------

def test_extract_stream_accepts_hyper_mode_and_announces_it():
    batch_id = _make_batch_via_api("hyper banner batch")
    res = client.post(f"/api/batches/{batch_id}/extract-stream?mode=hyper&retry=true", headers=HEADERS)
    assert res.status_code == 200, res.text
    job_id = res.json()["job_id"]
    log = client.get(f"/api/jobs/{job_id}/log", headers=HEADERS)
    assert log.status_code == 200
    messages = " | ".join((e.get("message") or "") for e in log.json()["events"])
    assert "HYPER-THINK MODE requested" in messages


def test_extract_stream_rejects_unknown_mode_with_400():
    batch_id = _make_batch_via_api("bad mode batch")
    res = client.post(f"/api/batches/{batch_id}/extract-stream?mode=ultra", headers=HEADERS)
    assert res.status_code == 400
    assert "standard" in res.json()["detail"] and "hyper" in res.json()["detail"]


def test_legacy_extract_accepts_hyper_mode():
    """The legacy non-stream endpoint validates mode too (no 500s)."""
    batch_id = _make_batch_via_api("legacy hyper batch")
    res = client.post(f"/api/batches/{batch_id}/extract?mode=HYPER", headers=HEADERS)
    # The worker thread may fail on network in CI, but the trigger itself must accept the mode.
    assert res.status_code == 200, res.text


# ---------------------------------------------------------------------------
# 3. Worker integration — certainty (surity) stored + mode reaches provider
# ---------------------------------------------------------------------------

def _stub_provider_factory(captured: dict):
    class _StubProvider:
        def __init__(self, *a, **k):
            captured["init_kwargs"] = k
            captured["mode"] = k.get("mode")
            self.mode = k.get("mode") or "standard"

        def extract_document(self, *a, **k):
            captured["extract_kwargs"] = k
            extraction = ExamPaperExtraction.model_validate({
                "header": {"exam_title": "ٽيسٽ", "institution_name_verbatim": "اسڪول"},
                "sections": [{
                    "section_title": "حصو",
                    "items": [{
                        "item_type": "question_answer",
                        "question_text_verbatim": "سوال",
                        "assigned_marks": 2,
                        "confidence": "high",
                        "review_flag": False,
                    }],
                }],
                "tables": [],
                "uncertainties": [],
            })
            return ExtractionResultPayload(
                model_id="stub",
                prompt_version="test",
                thinking_level="high",
                execution_time_seconds=0.1,
                input_tokens=10,
                output_tokens=10,
                cost_usd_estimate=0.0,
                verbatim_transcription="stub",
                raw_response_text="stub",
                extraction=extraction,
                engine="stub",
            )

        def audit_document(self, *a, **k):
            return None, None

    return _StubProvider


def test_worker_computes_and_stores_certainty_score(monkeypatch):
    batch_id = _make_batch_via_api("certainty storage batch")
    captured: dict = {}
    import app.api.batches as batches_mod

    monkeypatch.setattr(batches_mod, "GeminiDocumentProvider", _stub_provider_factory(captured))
    execute_batch_extraction(
        batch_id=batch_id,
        institution_id="test-hyper",
        job_id=None,
        deadline=time.time() + 60.0,
    )

    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b.status == "needs_review"
        page = b.pages[0]
        assert page.extraction is not None
        assert page.extraction.certainty_score is not None
        assert page.extraction.certainty_score >= 85  # clean stub extraction
        report = page.extraction.certainty_json
        assert report and report["band"] == "high"
        assert report["computed_by"] == "python-certainty-v1"
    finally:
        db.close()

    # The worker also ran the PYTHON page-quality tool and passed it to the engine
    assert captured["extract_kwargs"].get("page_quality") is not None
    assert "briefing" in captured["extract_kwargs"]["page_quality"]


def test_worker_passes_hyper_mode_to_provider_and_scores_certainty(monkeypatch):
    batch_id = _make_batch_via_api("hyper worker batch")
    captured: dict = {}
    import app.api.batches as batches_mod

    monkeypatch.setattr(batches_mod, "GeminiDocumentProvider", _stub_provider_factory(captured))
    execute_batch_extraction(
        batch_id=batch_id,
        institution_id="test-hyper",
        job_id=None,
        deadline=time.time() + 60.0,
        mode="hyper",
    )
    assert captured["mode"] == "hyper"

    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        page = b.pages[0]
        assert page.extraction.certainty_score is not None
        # hyper bonus (+2) on a clean grounded-audit-less run → 102 capped to 100
        assert page.extraction.certainty_score <= 100
    finally:
        db.close()


def test_worker_certainty_event_streamed_to_console(monkeypatch):
    batch_id = _make_batch_via_api("certainty event batch")
    captured: dict = {}
    import app.api.batches as batches_mod

    monkeypatch.setattr(batches_mod, "GeminiDocumentProvider", _stub_provider_factory(captured))

    job_id = ocr_stream.new_job_id()
    ocr_stream.set_status(job_id, "running")
    execute_batch_extraction(
        batch_id=batch_id,
        institution_id="test-hyper",
        job_id=job_id,
        deadline=time.time() + 60.0,
    )
    log = ocr_stream.full_log(job_id)
    certainty_events = [e for e in log if e.get("type") == "certainty"]
    assert len(certainty_events) == 1
    ev = certainty_events[0]
    assert ev["band"] == "high"
    assert ev["score"] >= 85
