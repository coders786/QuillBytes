"""AI AUDIT ROUND + RUN-OCR-AGAIN (fresh) + clarity enhancement + output economy.

User request (2026-11-03): "the AI must run an audit round to find its own
mistakes — nothing is perfect; add an option to run OCR again if one is
completed; use python libraries to enhance the resolution and clarity of poor
photos; the article is incomplete and token-eating."

These tests pin:
1. _parse_audit_round_json / apply_audit_round: grounded boxes replace
   uncertainty bboxes (a failed re-grounding NULLS the old wrong box —
   no box is better than a wrong box), corrections merge deduped, a valid
   revised_json replaces the whole extraction, the audit_round summary is
   attached for the review workspace.
2. Worker integration: the audit result is what gets SAVED; a skipped audit
   keeps the first pass; fresh=True re-extracts and REPLACES the stored row
   in place (exactly one ExtractionResult per page — no orphans).
3. Trigger matrix: a COMPLETED batch (needs_review) accepts ?fresh=true and
   says so in the job log; fresh also bypasses a live 'extracting' 409.
4. enhance_for_clarity + _prepare_model_image: small photos are upscaled to
   the clarity floor; large photos keep their size.
5. Prompt contract: JSON-first output economy + reading discipline shipped
   in the prompts the engine actually loads.
"""

import io
import time

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import app
from app.database import Base, engine, SessionLocal
from app.models.batch import Batch
from app.models.extraction import ExtractionResult
from app.api.batches import execute_batch_extraction, load_system_instruction
from app.services import ocr_stream
from app.services.gemini_provider import (
    ExtractionResultPayload,
    apply_audit_round,
    rebuild_payload_after_audit,
    _parse_audit_round_json,
    _prepare_model_image,
)
from app.services.image_processing import enhance_for_clarity, process_page_image
from app.schemas.extraction import ExamPaperExtraction, UncertaintyItem

client = TestClient(app)

HEADERS = {"x-institution-id": "test-audit"}


@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=engine)
    yield


def _synthetic_jpeg_bytes(w: int = 300, h: int = 300) -> bytes:
    img = np.full((h, w, 3), 255, dtype=np.uint8)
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


def _rich_payload() -> ExtractionResultPayload:
    """A first-pass payload with one uncertain word whose box is WRONG
    (the situation the audit round exists to repair)."""
    extraction = ExamPaperExtraction.model_validate({
        "header": {"exam_title": "اول مقابلو", "institution_name_verbatim": "ٽيسٽ اسڪول"},
        "sections": [{
            "section_title": "حصو",
            "items": [{
                "item_type": "question_answer",
                "question_number": "سوال ۱",
                "question_text_verbatim": "هيءَ ٽيسٽ سوال آهي",
                "assigned_marks": 2,
            }],
        }],
        "uncertainties": [{
            "quote": "مقابلو",
            "bbox": [500, 500, 700, 900],  # implausible: taller than wide + huge
            "confidence": 0.4,
            "reason": "handwriting",
        }],
    })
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
        extraction=extraction,
        engine="stub",
    )


def _audit_fix_payload() -> dict:
    """Audit-round reply: grounds the box, fixes one reading, revises the
    article (new title AND a recovered question line)."""
    revised = {
        "header": {"exam_title": "آخري مقابلو", "institution_name_verbatim": "ٽيسٽ اسڪول"},
        "sections": [{
            "section_title": "حصو",
            "items": [{
                "item_type": "question_answer",
                "question_number": "سوال ۱",
                "question_text_verbatim": "هيءَ سڌريل سوال آهي",
                "assigned_marks": 2,
            }],
        }],
        "uncertainties": [{
            "quote": "مقابلو",
            "confidence": 0.4,
            "reason": "handwriting",
        }],
    }
    return {
        "corrections": [
            {"original": "اول مقابلو", "corrected": "آخري مقابلو", "reason": "seen آخري not اول", "confidence": "high"},
        ],
        "grounded": [
            {"quote": "مقابلو", "bbox": [120, 640, 170, 780]},  # tight, wider than tall
        ],
        "findings": ["title word fixed; line 3 was complete"],
        "revised_needed": True,
        "revised_json": revised,
    }


# ---------------------------------------------------------------------------
# 1. Pure audit functions
# ---------------------------------------------------------------------------

def test_parse_audit_round_json_fenced_and_fallback():
    fenced = "noise\n===AUDIT2===\n{\"corrections\":[],\"grounded\":[],\"findings\":[],\"revised_needed\":false,\"revised_json\":null}\n===END AUDIT2===\ntail"
    parsed = _parse_audit_round_json(fenced)
    assert parsed is not None and parsed.get("revised_needed") is False
    # no markers at all → balanced-object fallback still finds it
    fallback = 'prose {"grounded":[{"quote":"x","bbox":[1,2,3,4]}],"revised_needed":false} more'
    parsed2 = _parse_audit_round_json(fallback)
    assert parsed2 is not None and parsed2["grounded"][0]["quote"] == "x"
    assert _parse_audit_round_json("no json here") is None


def test_apply_audit_round_grounds_boxes_and_replaces_via_revised_json():
    payload = _rich_payload()
    structured = payload.extraction

    audited, summary = apply_audit_round(structured, _audit_fix_payload(), image_size=(1000, 1400))

    # revised_json replaced the article (title fixed by the audit)
    assert summary["revised"] is True
    assert audited.header.exam_title == "آخري مقابلو"
    # the grounded box replaced the implausible first-pass box
    unc = audited.uncertainties[0]
    assert unc.bbox is not None
    ymin, xmin, ymax, xmax = unc.bbox
    assert (xmax - xmin) > (ymax - ymin)  # wider than tall — a real word box
    assert 0 <= ymin < ymax <= 1000 and 0 <= xmin < xmax <= 1000
    # corrections merged + summary attached for the review workspace
    assert any(c.get("corrected") == "آخري مقابلو" for c in audited.corrections)
    assert audited.audit_round["boxes_grounded"] >= 1
    assert audited.audit_round["findings"]
    # rebuild_payload_after_audit refreshes the derived verbatim layer —
    # the REVISED question line (recovered by the audit) is what the reviewer
    # and exports now read
    rebuilt = rebuild_payload_after_audit(payload, audited)
    assert rebuilt.extraction.header.exam_title == "آخري مقابلو"
    assert "هيءَ سڌريل سوال آهي" in rebuilt.verbatim_transcription


def test_apply_audit_round_failed_grounding_nulls_the_wrong_box():
    payload = _rich_payload()
    audit = {
        "corrections": [],
        "grounded": [{"quote": "مقابلو", "bbox": [5, 5, 900, 950]}],  # still implausible
        "findings": [],
        "revised_needed": False,
        "revised_json": None,
    }
    audited, summary = apply_audit_round(payload.extraction, audit)
    # no box is better than a wrong box: the first-pass box is INVALIDATED
    assert audited.uncertainties[0].bbox is None
    assert summary["boxes_grounded"] == 0
    # the quote/confidence survive for document-side marks
    assert audited.uncertainties[0].quote == "مقابلو"


# ---------------------------------------------------------------------------
# 2. Worker integration (audit applied on save; fresh replaces in place)
# ---------------------------------------------------------------------------

class _AuditingProvider:
    """extract → first pass; audit → fixes the title + grounds the box."""

    def __init__(self, *a, **k):
        pass

    def extract_document(self, *a, **k):
        return _rich_payload()

    def audit_document(self, image_path, structured, system_instruction, job_id=None, deadline=None, cancel_check=None):
        return apply_audit_round(structured, _audit_fix_payload(), image_size=(1000, 1400))


class _NoAuditProvider:
    """extract succeeds; audit honestly unavailable (first pass kept)."""

    def __init__(self, *a, **k):
        pass

    def extract_document(self, *a, **k):
        return _rich_payload()

    def audit_document(self, image_path, structured, system_instruction, job_id=None, deadline=None, cancel_check=None):
        return None, None


def _with_provider(provider_cls, fn):
    import app.api.batches as batches_mod

    original = batches_mod.GeminiDocumentProvider
    batches_mod.GeminiDocumentProvider = provider_cls
    try:
        return fn()
    finally:
        batches_mod.GeminiDocumentProvider = original


def test_worker_saves_the_audited_result():
    batch_id = _make_batch_via_api("audit save batch")

    def run():
        execute_batch_extraction(
            batch_id=batch_id,
            institution_id="test-audit",
            job_id=None,
            deadline=time.time() + 30,
        )

    _with_provider(_AuditingProvider, run)

    db = SessionLocal()
    try:
        db.expire_all()
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b.status == "needs_review"
        page = b.pages[0]
        rows = db.query(ExtractionResult).filter_by(page_id=page.id).all()
        assert len(rows) == 1
        sd = rows[0].structured_data
        # the AUDIT layer is what got stored, not the first pass
        assert sd["header"]["exam_title"] == "آخري مقابلو"
        assert sd.get("audit_round", {}).get("revised") is True
        unc = sd["uncertainties"][0]
        assert unc["bbox"] is not None and (unc["bbox"][3] - unc["bbox"][1]) > (unc["bbox"][2] - unc["bbox"][0])
    finally:
        db.close()


def test_worker_fresh_rerun_replaces_the_stored_row_in_place():
    batch_id = _make_batch_via_api("fresh rerun batch")

    def run_first():
        execute_batch_extraction(
            batch_id=batch_id, institution_id="test-audit", job_id=None, deadline=time.time() + 30,
        )

    _with_provider(_AuditingProvider, run_first)

    def run_fresh_again():
        # second manual re-run: audit unavailable this time → first pass kept
        execute_batch_extraction(
            batch_id=batch_id, institution_id="test-audit", job_id=None,
            deadline=time.time() + 30, fresh=True,
        )

    _with_provider(_NoAuditProvider, run_fresh_again)

    db = SessionLocal()
    try:
        db.expire_all()
        b = db.query(Batch).filter_by(id=batch_id).first()
        assert b.status == "needs_review"
        page = b.pages[0]
        rows = db.query(ExtractionResult).filter_by(page_id=page.id).all()
        # replaced IN PLACE — exactly one row per page, never orphans/duplicates
        assert len(rows) == 1
        sd = rows[0].structured_data
        assert sd["header"]["exam_title"] == "اول مقابلو"  # back to first-pass reading
        assert not sd.get("audit_round")
    finally:
        db.close()


# ---------------------------------------------------------------------------
# 3. Trigger matrix — completed batches can Run OCR again (fresh)
# ---------------------------------------------------------------------------

@pytest.fixture()
def _stub_engine(monkeypatch):
    import app.services.gemini_provider as gp

    monkeypatch.setattr(gp, "warm_gemini_runtime", lambda *a, **k: {"seconds": 0, "clients": 0, "images": 0})
    monkeypatch.setattr(gp, "_prepare_model_image", lambda p: (b"jpg", 1))

    import app.api.batches as batches_mod

    monkeypatch.setattr(batches_mod, "GeminiDocumentProvider", _NoAuditProvider)


def _force_status(batch_id: str, status: str) -> None:
    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        b.status = status
        db.commit()
    finally:
        db.close()


def test_completed_batch_accepts_fresh_rerun(_stub_engine):
    batch_id = _make_batch_via_api("completed rerun batch")
    # give it a stored extraction, then complete it
    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        page = b.pages[0]
        db.add(ExtractionResult(
            page_id=page.id, model_id="stub", verbatim_transcription="old",
            structured_data={"header": {}, "sections": []}, overall_confidence="high",
        ))
        db.commit()
    finally:
        db.close()
    _force_status(batch_id, "needs_review")

    res = client.post(f"/api/batches/{batch_id}/extract-stream?fresh=true", headers=HEADERS)
    assert res.status_code == 200, res.text
    job_id = res.json()["job_id"]
    log = client.get(f"/api/jobs/{job_id}/log", headers=HEADERS)
    assert log.status_code == 200
    msgs = [e.get("message") or "" for e in log.json()["events"]]
    assert any("Run OCR again" in m for m in msgs)


def test_fresh_bypasses_live_extracting_409(_stub_engine):
    from datetime import datetime, timezone, timedelta

    batch_id = _make_batch_via_api("live fresh batch")
    db = SessionLocal()
    try:
        b = db.query(Batch).filter_by(id=batch_id).first()
        b.status = "extracting"
        b.updated_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()

    # a genuinely-live run still 409s without any override...
    res = client.post(f"/api/batches/{batch_id}/extract-stream", headers=HEADERS)
    assert res.status_code == 409
    # ...and an explicit fresh re-run wins, same as retry
    res2 = client.post(f"/api/batches/{batch_id}/extract-stream?fresh=true", headers=HEADERS)
    assert res2.status_code == 200, res2.text


# ---------------------------------------------------------------------------
# 4. Clarity enhancement (python libraries for poor photos)
# ---------------------------------------------------------------------------

def test_enhance_for_clarity_upscales_small_photos():
    small = Image.new("RGB", (900, 600), (200, 200, 205))
    enhanced, ops = enhance_for_clarity(small)
    assert max(enhanced.size) >= 1500  # clarity floor reached
    assert any("upscaled" in o for o in ops)


def test_enhance_for_clarity_keeps_large_photos_at_size():
    big = Image.new("RGB", (2400, 1600), (210, 210, 215))
    enhanced, ops = enhance_for_clarity(big)
    assert enhanced.size == big.size  # no blind blow-up of already-large pages
    assert not any("upscaled" in o for o in ops)


def test_prepare_model_image_applies_resolution_floor(tmp_path):
    img_path = tmp_path / "tiny.jpg"
    img_path.write_bytes(_synthetic_jpeg_bytes(w=800, h=600))
    payload_bytes, _orig = _prepare_model_image(str(img_path))
    with Image.open(io.BytesIO(payload_bytes)) as im:
        assert max(im.size) >= 1500  # the model never sees a tiny page


def test_process_page_image_pil_path_enhances(tmp_path, monkeypatch):
    """The serverless (no-OpenCV) path must genuinely enhance, not re-encode."""
    import app.services.image_processing as ip

    monkeypatch.setattr(ip, "CV_AVAILABLE", False)
    src = tmp_path / "src.jpg"
    src.write_bytes(_synthetic_jpeg_bytes(w=1000, h=1400))
    out = tmp_path / "out.jpg"
    result = process_page_image(str(src), str(out))
    with Image.open(result["processed_file_path"]) as im:
        assert max(im.size) >= 1500
    assert result["processed_width"] >= 1400
    assert any("upscaled" in t for t in result["transformations_applied"])


# ---------------------------------------------------------------------------
# 5. Prompt contract — output economy + reading discipline actually ship
# ---------------------------------------------------------------------------

def test_runtime_addendum_is_json_first():
    sys_prompt = load_system_instruction("sindhi", "general")
    assert "===JSON===" in sys_prompt
    assert "OUTPUT ECONOMY" in sys_prompt
    # JSON comes FIRST; the duplicated-prose sections are explicitly BANNED
    # (the strings may appear inside the ban rules — the contract is the ban,
    # not the absence of the literal token)
    assert "NO ###FINAL TRANSCRIPTION section" in sys_prompt
    assert "markdown uncertainty table (uncertainties[] inside the JSON carries it)" in sys_prompt
    # the model must complete the JSON to the last item — that is the
    # “uncompleted article” fix
    assert "complete to the last item" in sys_prompt or "complete to the last item".lower() in sys_prompt


def test_master_prompt_is_og_full_verbatim():
    """User directive: the ORIGINAL deep-research master prompt achieved the
    highest success rate — its commanding (52-letter ductus table, confusion
    atlas, morpho-syntactic engine) is restored verbatim; the condensed
    rule-list versions made the model guess by rules, not read with meaning."""
    sys_prompt = load_system_instruction("sindhi", "general")
    # OG deep-research structure is present and governing
    assert "Verified 52-Letter Sindhi Alphabet Reference" in sys_prompt
    assert "Visual Confusion Atlas" in sys_prompt
    assert "Morpho-Syntactic Engine" in sys_prompt
    assert "Practical Handwriting OCR Inspection Protocol" in sys_prompt
    # VERBATIM — the decoration compressor must NOT touch the OG master
    # (its exact wording and structure are the commanding that works)
    assert "\n\n" in sys_prompt  # blank lines survive
    assert "| \u0627 |" in sys_prompt or "الف (Alif)" in sys_prompt  # letter table rows intact
    # v4-only artifacts are gone from the active path
    assert "Situational Playbook" not in sys_prompt
    assert "Stage H" not in sys_prompt
    # audit expectation still ships via the runtime addendum
    assert "SEPARATE machine audit round" in sys_prompt


def test_think_predict_rule_ships_in_prompt():
    """User directive: fit into the main prompt, affecting the model's THINKING,
    that it must always predict the correct answer from general knowledge of
    Sindhi/Urdu for context betterment and context-aware reading — but NEVER
    write that predicted answer into the final output. The rule rides in the
    runtime addendum (R6); the OG master itself stays byte-untouched."""
    from app.api.batches import MASTER_OG_PATH, _read_file

    sys_prompt = load_system_instruction("sindhi", "general")
    # the rule is present in the assembled system prompt the engine loads
    assert "R6 — PREDICT IN THINKING, TRANSCRIBE THE PAGE" in sys_prompt
    assert "general knowledge of Sindhi and Urdu" in sys_prompt
    assert "Predict first, then verify" in sys_prompt
    # predictions may surface only as alternatives/uncertainties, never as output
    assert "alternatives[] or in uncertainties[]" in sys_prompt
    assert "NEVER write the predicted" in sys_prompt
    # intro ties thinking to prediction and output to the page
    assert "THINKING is prediction-driven" in sys_prompt
    assert "OUTPUT is page-faithful" in sys_prompt
    # the OG master file itself carries no addendum rules — verbatim contract intact
    og = _read_file(MASTER_OG_PATH)
    assert "R6" not in og
    assert "PREDICT IN THINKING" not in og


def test_few_shot_thinking_examples_ship_in_prompt():
    """User directive: add few-shot THINKING examples to the prompts — good and
    long, so the AI reasons deeper — while optimizing tokens (R1-R6 + the
    task-prompt constants were tightened to offset the new examples' cost).
    The examples live in addendum R7; the OG master stays few-shot-free."""
    from app.api.batches import MASTER_OG_PATH, _read_file

    sys_prompt = load_system_instruction("sindhi", "general")
    # the few-shot section ships in the assembled system prompt
    assert "R7 — WORKED THINKING EXAMPLES" in sys_prompt
    assert "Example A — doubtful word" in sys_prompt
    assert "Example B — doubtful numeral" in sys_prompt
    assert "ANTI-PATTERN" in sys_prompt
    assert "PREDICT from knowledge" in sys_prompt
    # the examples TEACH the disciplines they reference (R6 prediction, R1 crop,
    # honest calibration, flagging) — a trace that ends in evidence, not fluency
    assert "knowledge never overrides dot evidence" in sys_prompt
    assert "Long, evidenced thinking is the EXPECTED shape" in sys_prompt
    # the worked traces end in real JSON field outcomes (uncertainty entry shape)
    assert '"reason":"handwriting"' in sys_prompt
    # OG master itself remains byte-clean of the addendum few-shots
    og = _read_file(MASTER_OG_PATH)
    assert "R7" not in og
    assert "WORKED THINKING EXAMPLES" not in og
