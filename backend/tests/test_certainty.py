"""PYTHON CERTAINTY TOOLS (surity layer).

User mandate (2026-11-03): "more tool calls of python … to be sure and
assign surity." Two deterministic tools live in app/services/certainty.py:

1. compute_page_quality_report — measures the exact image (resolution,
   sharpness, contrast, brightness) and emits a briefing injected into the
   task prompt: the model must KNOW where to distrust fluency.
2. compute_certainty_report — the app's OWN 0-100 certainty score,
   evidence-weighted from validator issues, review flags, uncertainty
   confidences, item bands and audit-round corrections. Deterministic:
   same inputs → same score, always.

These tests pin the scoring contract and the never-fatal behavior.
"""

import numpy as np
import pytest
import cv2
from PIL import Image

from app.schemas.extraction import ExamPaperExtraction, UncertaintyItem
from app.services.certainty import (
    compute_certainty_report,
    compute_page_quality_report,
)
from app.services.validator import ValidationIssue, validate_exam_paper


def _extraction(**overrides) -> ExamPaperExtraction:
    base = {
        "header": {"exam_title": "ٽيسٽ", "institution_name_verbatim": "اسڪول"},
        "sections": [{
            "section_title": "حصو",
            "items": [{
                "item_type": "question_answer",
                "question_number": "1",
                "question_text_verbatim": "سوال",
                "assigned_marks": 2,
                "confidence": "high",
                "review_flag": False,
            }],
        }],
        "tables": [],
        "uncertainties": [],
    }
    base.update(overrides)
    return ExamPaperExtraction.model_validate(base)


def _issue(severity: str = "warning") -> ValidationIssue:
    return ValidationIssue(
        field_path="test",
        severity=severity,
        message="test issue",
        observed_value=None,
        expected_rule="test rule",
    )


# ---------------------------------------------------------------------------
# TOOL 2 — certainty scoring
# ---------------------------------------------------------------------------

def test_clean_extraction_scores_100_high():
    report = compute_certainty_report(_extraction(), [])
    assert report["score"] == 100
    assert report["band"] == "high"
    assert report["factors"] == []
    assert report["computed_by"] == "python-certainty-v1"


def test_validator_errors_and_warnings_lower_score():
    extraction = _extraction()
    clean = compute_certainty_report(extraction, [])
    with_err = compute_certainty_report(extraction, [_issue("error")])
    with_warn = compute_certainty_report(extraction, [_issue("warning")])
    assert with_err["score"] == clean["score"] - 14
    assert with_warn["score"] == clean["score"] - 5


def test_low_confidence_and_review_flags_lower_score():
    extraction = _extraction(sections=[{
        "section_title": "s",
        "items": [
            {"item_type": "question_answer", "question_text_verbatim": "a", "confidence": "low", "review_flag": True},
            {"item_type": "question_answer", "question_text_verbatim": "b", "confidence": "medium", "review_flag": False},
        ],
    }])
    report = compute_certainty_report(extraction, [])
    # low item -6, medium item -2, review flag -3
    assert report["score"] == 100 - 6 - 2 - 3
    factors = {f["factor"]: f["penalty"] for f in report["factors"]}
    assert factors["low_confidence_items"] == 6.0
    assert factors["medium_confidence_items"] == 2.0
    assert factors["review_flagged_items"] == 3.0


def test_uncertainty_confidence_bands_weighted():
    extraction = _extraction(uncertainties=[
        {"quote": "q", "confidence": 0.3},   # guessed: -4
        {"quote": "w", "confidence": 0.6},   # judgment call: -2
        {"quote": "e", "confidence": None},  # unrated: -2
        {"quote": "r", "confidence": 0.9},   # fine: 0
    ])
    report = compute_certainty_report(extraction, [])
    assert report["score"] == 100 - 4 - 2 - 2
    factors = {f["factor"]: f["penalty"] for f in report["factors"]}
    assert factors["guessed_words"] == 4.0
    assert factors["judgment_call_words"] == 4.0


def test_penalties_are_capped_per_factor():
    # 20 low-confidence items would be -120 uncapped; cap is 18.
    items = [
        {"item_type": "question_answer", "question_text_verbatim": f"q{i}", "confidence": "low", "review_flag": False}
        for i in range(20)
    ]
    extraction = _extraction(sections=[{"section_title": "s", "items": items}])
    report = compute_certainty_report(extraction, [])
    factors = {f["factor"]: f["penalty"] for f in report["factors"]}
    assert factors["low_confidence_items"] == 18.0
    assert report["score"] == 100 - 18


def test_audit_corrections_lower_score_but_grounding_bonuses():
    extraction = _extraction()
    summary = {"applied_corrections": 2, "boxes_grounded": 3}
    report = compute_certainty_report(extraction, [], audit_summary=summary)
    # 2 corrections = -3, grounding bonus = +4 (net +1, capped at 100)
    assert report["score"] == 100
    factors = {f["factor"]: f["penalty"] for f in report["factors"]}
    assert factors["audit_self_corrections"] == 3.0
    assert factors["audit_grounding"] == -4.0


def test_hyper_mode_earns_verification_bonus_when_audit_ran():
    # Penalties keep the score below the 100 cap so the +2 bonus is observable.
    extraction = _extraction(sections=[{
        "section_title": "s",
        "items": [{"item_type": "question_answer", "question_text_verbatim": "a", "confidence": "low", "review_flag": False}],
    }])
    std = compute_certainty_report(extraction, [], audit_summary={"applied_corrections": 0, "boxes_grounded": 1}, mode="standard")
    hyper = compute_certainty_report(extraction, [], audit_summary={"applied_corrections": 0, "boxes_grounded": 1}, mode="hyper")
    assert std["score"] == 100 - 6 + 4  # low item -6, grounding +4
    assert hyper["score"] == std["score"] + 2


def test_empty_extraction_penalty_and_score_floor():
    empty = _extraction(sections=[], uncertainties=[])
    report = compute_certainty_report(empty, [_issue("error") for _ in range(10)])
    assert report["score"] >= 0
    factors = {f["factor"]: f["penalty"] for f in report["factors"]}
    assert factors["empty_extraction"] == 5.0


def test_bands_map_to_thresholds():
    assert compute_certainty_report(_extraction(), [])["band"] == "high"  # 100


def test_validator_integration_feed():
    """The certainty tool consumes real validator output end-to-end."""
    extraction = _extraction(header={})  # missing header → validator warning
    issues = validate_exam_paper(extraction)
    report = compute_certainty_report(extraction, issues)
    assert report["score"] < 100
    assert report["counts"]["validator_warnings"] >= 1


# ---------------------------------------------------------------------------
# TOOL 1 — page quality report
# ---------------------------------------------------------------------------

def _write_test_image(tmp_path, size=(2000, 1400), color=255, blur=False) -> str:
    img = np.full((size[1], size[0], 3), color, dtype=np.uint8)
    cv2.putText(img, "Sindhi Test 123", (60, size[1] // 2), cv2.FONT_HERSHEY_SIMPLEX, 1.6, (0, 0, 0), 3)
    if blur:
        img = cv2.GaussianBlur(img, (31, 31), 0)
    ok, enc = cv2.imencode(".jpg", img)
    assert ok
    p = tmp_path / "page.jpg"
    p.write_bytes(enc.tobytes())
    return str(p)


def test_quality_report_measures_real_image(tmp_path):
    p = _write_test_image(tmp_path)
    report = compute_page_quality_report(p)
    assert report["width"] == 2000
    assert report["height"] == 1400
    assert report["long_edge"] == 2000
    assert 0 <= report["sharpness"] <= 100
    assert "briefing" in report and "PAGE QUALITY REPORT" in report["briefing"]
    assert "computed_by" in report


def test_quality_report_flags_blurry_image(tmp_path):
    sharp = compute_page_quality_report(_write_test_image(tmp_path, blur=False))
    blurry = compute_page_quality_report(_write_test_image(tmp_path, blur=True))
    assert blurry["sharpness"] < sharp["sharpness"]
    # The blurry variant must carry a degraded-dimension flag or a softer verdict
    assert blurry["flags"] or blurry["sharpness"] < 45


def test_quality_report_flags_low_resolution(tmp_path):
    p = _write_test_image(tmp_path, size=(900, 700))
    report = compute_page_quality_report(p)
    assert "low_resolution" in report["flags"]
    assert "DEGRADED DIMENSIONS DETECTED" in report["briefing"]


def test_quality_report_never_raises_on_bad_input(tmp_path):
    report = compute_page_quality_report(str(tmp_path / "missing.jpg"))
    assert report.get("briefing") == ""
    assert "error" in report


def test_quality_report_handles_plain_pil_image(tmp_path):
    p = tmp_path / "plain.png"
    Image.new("RGB", (1800, 1200), (250, 250, 250)).save(p)
    report = compute_page_quality_report(str(p))
    assert report["width"] == 1800
    assert report.get("briefing")
