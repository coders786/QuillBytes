"""PYTHON TOOLS LAYER — deterministic certainty machinery (user mandate:
"more tool calls of python … to be sure and assign surity").

Two real Python tools that run inside the extraction pipeline — no model
involved, every number reproducible:

1. compute_page_quality_report(image_path)
   Measures the EXACT image the model is about to receive: resolution,
   sharpness (cv2 Laplacian variance when OpenCV is installed, PIL edge
   energy otherwise), contrast and brightness. Produces a compact briefing
   injected into the task prompt so the model knows WHERE to distrust
   fluency (and where to spend its crops) — evidence, not guesswork.

2. compute_certainty_report(extraction, issues, audit_summary)
   Assigns the page's SURITY: a calibrated 0-100 certainty score computed
   from hard evidence — deterministic validator issues, review flags,
   per-word uncertainty confidences, item confidence bands and how many
   mistakes the AI audit round had to fix. Stored on the extraction row
   and surfaced in the UI next to the model's self-assessed confidence.

Both are deliberately dependency-soft: OpenCV upgrades sharpness measurement
when present, but every path works PIL-only (serverless bundle ships without
cv2 — see frontend/api/requirements.txt).
"""

from __future__ import annotations

import os
from typing import Any, Dict, List, Optional, Tuple

try:  # Optional heavy dependency — degrade cleanly on the serverless bundle.
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    CV_AVAILABLE = True
except Exception:  # pragma: no cover - import guard
    cv2 = None  # type: ignore[assignment]
    np = None  # type: ignore[assignment]
    CV_AVAILABLE = False

from PIL import Image, ImageFilter, ImageOps, ImageStat

from app.schemas.extraction import ExamPaperExtraction
from app.services.validator import ValidationIssue

CERTAINTY_VERSION = "python-certainty-v1"
QUALITY_VERSION = "python-quality-v1"

# ---------------------------------------------------------------------------
# TOOL 1 — PAGE QUALITY REPORT (Python measures the image before the model sees it)
# ---------------------------------------------------------------------------


def _sharpness_pil(gray) -> Tuple[float, float]:
    """PIL-only sharpness: mean edge energy (FIND_EDGES) + stddev of edges.
    Text pages typically land ~8-30 mean; blurry photos drop under ~6."""
    edges = gray.filter(ImageFilter.FIND_EDGES)
    stat = ImageStat.Stat(edges)
    mean_e = float(stat.mean[0])
    return round(mean_e, 2), 100.0


def _sharpness_cv(gray_arr) -> Tuple[float, float]:
    """cv2 sharpness: variance of the Laplacian (same measure the storage
    preprocessor uses). WhatsApp pages: ~80-300; crisp scans: 500+."""
    var = float(cv2.Laplacian(gray_arr, cv2.CV_64F).var())
    return round(var, 2), 100.0


def _sharpness_verdict(norm: float) -> str:
    if norm < 12:
        return "blurry"
    if norm < 25:
        return "soft"
    if norm < 45:
        return "moderate"
    return "crisp"


def _contrast_verdict(std: float) -> str:
    if std < 30:
        return "low contrast"
    if std < 50:
        return "moderate contrast"
    return "good contrast"


def _brightness_verdict(mean: float) -> str:
    if mean < 90:
        return "dark (shadow risk)"
    if mean > 215:
        return "very bright (wash-out risk on thin strokes)"
    return "well lit"


def compute_page_quality_report(image_path: str) -> Dict[str, Any]:
    """Measure the image the model will receive. Never raises — a quality
    report must never kill a page; on any failure returns a minimal honest
    report with an empty briefing (prompt stays unchanged)."""
    try:
        with Image.open(image_path) as im:
            im = ImageOps.exif_transpose(im)
            width, height = int(im.width), int(im.height)
            gray = im.convert("L")
            stat = ImageStat.Stat(gray)
            contrast = round(float(stat.stddev[0]), 1)
            brightness = round(float(stat.mean[0]), 1)

            method = "pil-edges"
            raw = 0.0
            if CV_AVAILABLE:
                try:
                    arr = np.asarray(gray)
                    raw, _ = _sharpness_cv(arr)
                    method = "cv2-laplacian"
                    norm = max(0.0, min(100.0, raw / 12.0))
                except Exception:
                    raw, norm = _sharpness_pil(gray)
                    method = "pil-edges"
            else:
                raw, norm = _sharpness_pil(gray)
            sharpness = round(max(0.0, min(100.0, norm)), 1)

        long_edge = max(width, height)
        megapixels = round(width * height / 1_000_000.0, 2)

        flags: List[str] = []
        if long_edge < 1200:
            flags.append("low_resolution")
        elif long_edge < 1600:
            flags.append("marginal_resolution")
        sharp_v = _sharpness_verdict(sharpness)
        if sharp_v == "blurry":
            flags.append("blurry")
        elif sharp_v == "soft":
            flags.append("soft_focus")
        contrast_v = _contrast_verdict(contrast)
        if contrast_v == "low contrast":
            flags.append("low_contrast")
        bright_v = _brightness_verdict(brightness)
        if bright_v != "well lit":
            flags.append("uneven_exposure")

        summary = (
            f"{width}x{height} ({megapixels}MP) · sharpness {int(sharpness)}/100 ({sharp_v}, {method}) · "
            f"{contrast_v} (std {contrast}) · {bright_v} (mean {brightness})"
        )

        degraded = [f for f in ("blurry", "soft_focus", "low_contrast", "low_resolution", "marginal_resolution", "uneven_exposure") if f in flags]
        if degraded:
            trust_line = (
                "DEGRADED DIMENSIONS DETECTED: " + ", ".join(degraded) + ". "
                "These are the regions where fluency lies — for every uncertain word in a degraded "
                "dimension, verify dots, teeth and digits with a crop+zoom BEFORE deciding. "
                "Do not trust a fluent reading the image quality cannot support."
            )
        else:
            trust_line = (
                "No degraded dimension detected — this page can support confident readings. "
                "Reserve crops for genuinely ambiguous dot clusters only."
            )

        briefing = (
            f"PAGE QUALITY REPORT — measured by QuillBytes Python tooling on THIS exact image "
            f"before you saw it (deterministic evidence, not a guess): {summary}. "
            + trust_line
        )

        return {
            "width": width,
            "height": height,
            "long_edge": long_edge,
            "megapixels": megapixels,
            "sharpness": sharpness,
            "sharpness_raw": raw,
            "sharpness_method": method,
            "contrast": contrast,
            "brightness": brightness,
            "flags": flags,
            "summary": summary,
            "briefing": briefing,
            "computed_by": QUALITY_VERSION,
        }
    except Exception as e:  # quality must never break extraction
        return {"briefing": "", "error": str(e)[:200], "computed_by": QUALITY_VERSION}


# ---------------------------------------------------------------------------
# TOOL 2 — CERTAINTY REPORT (Python assigns the page's SURITY)
# ---------------------------------------------------------------------------
# Evidence-weighted penalty model (all caps per factor so no single signal
# can sink a page alone). Deterministic: same inputs → same score, always.

_W_ERROR = 14.0
_W_ERROR_CAP = 40.0
_W_WARNING = 5.0
_W_WARNING_CAP = 20.0
_W_REVIEW_FLAG = 3.0
_W_REVIEW_FLAG_CAP = 15.0
_W_ITEM_LOW = 6.0
_W_ITEM_LOW_CAP = 18.0
_W_ITEM_MEDIUM = 2.0
_W_ITEM_MEDIUM_CAP = 8.0
_W_UNC_VERYLOW = 4.0  # confidence < 0.5 — an outright guess
_W_UNC_LOW = 2.0  # 0.5-0.74 — a judgment call
_W_UNC_CAP = 24.0
_W_AUDIT_FIX = 1.5  # each self-found correction (first pass had errors)
_W_AUDIT_FIX_CAP = 9.0
_BONUS_AUDIT_GROUNDED = 4.0  # audit round re-grounded highlight boxes
_BONUS_HYPER = 2.0  # hyper-think verification round survived
_PENALTY_EMPTY = 5.0  # no items and no tables — likely missing content

_BAND_HIGH = 85.0
_BAND_MEDIUM = 65.0


def _capped(factor_list: List[Dict[str, Any]], name: str, per: float, count: int, cap: float, note: str) -> float:
    if count <= 0:
        return 0.0
    penalty = round(min(cap, per * count), 1)
    factor_list.append(
        {
            "factor": name,
            "count": count,
            "penalty": penalty,
            "note": note if penalty >= per else f"{note} (capped)",
        }
    )
    return penalty


def compute_certainty_report(
    extraction: ExamPaperExtraction,
    issues: Optional[List[ValidationIssue]] = None,
    audit_summary: Optional[Dict[str, Any]] = None,
    mode: str = "standard",
) -> Dict[str, Any]:
    """Assign the page's certainty (surity) from hard evidence.

    `extraction`: the FINAL (post-audit) structured result.
    `issues`: deterministic validator findings.
    `audit_summary`: the AI audit round's summary (applied_corrections,
    boxes_grounded, findings) — corrections the model had to fix lower
    certainty; a grounding pass raises it.
    `mode`: "hyper" survives with a small bonus (an exhaustive verification
    round ran and nothing more was found)."""
    factors: List[Dict[str, Any]] = []
    score = 100.0

    issues = list(issues or [])
    n_err = sum(1 for i in issues if i.severity == "error")
    n_warn = sum(1 for i in issues if i.severity == "warning")
    score -= _capped(factors, "validator_errors", _W_ERROR, n_err, _W_ERROR_CAP, "deterministic validator found hard rule violations")
    score -= _capped(factors, "validator_warnings", _W_WARNING, n_warn, _W_WARNING_CAP, "deterministic validator warnings")

    items = [it for s in (extraction.sections or []) for it in (s.items or [])]
    cells = [c for t in (extraction.tables or []) for row in (t.rows or []) for c in (row or [])]
    n_review = sum(1 for it in items if it.review_flag) + sum(1 for c in cells if c.review_flag)
    score -= _capped(factors, "review_flagged_items", _W_REVIEW_FLAG, n_review, _W_REVIEW_FLAG_CAP, "items/cells the model itself flagged for human review")

    n_low = sum(1 for it in items if it.confidence == "low") + sum(1 for c in cells if c.confidence == "low")
    n_med = sum(1 for it in items if it.confidence == "medium") + sum(1 for c in cells if c.confidence == "medium")
    score -= _capped(factors, "low_confidence_items", _W_ITEM_LOW, n_low, _W_ITEM_LOW_CAP, "items whose confidence the model rated LOW")
    score -= _capped(factors, "medium_confidence_items", _W_ITEM_MEDIUM, n_med, _W_ITEM_MEDIUM_CAP, "items whose confidence the model rated MEDIUM")

    uncert = list(extraction.uncertainties or [])
    n_verylow = sum(1 for u in uncert if (u.confidence is not None and u.confidence < 0.5))
    n_unclow = sum(1 for u in uncert if (u.confidence is not None and 0.5 <= u.confidence < 0.75))
    n_unlisted = sum(1 for u in uncert if u.confidence is None)
    score -= _capped(factors, "guessed_words", _W_UNC_VERYLOW, n_verylow, _W_UNC_CAP, "words scored below 0.5 confidence (outright guesses)")
    score -= _capped(factors, "judgment_call_words", _W_UNC_LOW, n_unclow + n_unlisted, _W_UNC_CAP, "words in the 0.5-0.74 judgment-call band (or unrated)")

    applied = int((audit_summary or {}).get("applied_corrections") or 0)
    score -= _capped(factors, "audit_self_corrections", _W_AUDIT_FIX, applied, _W_AUDIT_FIX_CAP, "readings the AI audit round had to correct (first-pass errors)")

    grounded = int((audit_summary or {}).get("boxes_grounded") or 0)
    if grounded > 0:
        score += _BONUS_AUDIT_GROUNDED
        factors.append({"factor": "audit_grounding", "count": grounded, "penalty": -_BONUS_AUDIT_GROUNDED, "note": "AI audit round re-grounded highlight boxes onto the page"})
    if mode == "hyper" and (audit_summary or {}).get("applied_corrections") is not None:
        score += _BONUS_HYPER
        factors.append({"factor": "hyper_verification", "count": 1, "penalty": -_BONUS_HYPER, "note": "survived the HYPER-THINK exhaustive verification round"})

    if not items and not cells:
        score -= _PENALTY_EMPTY
        factors.append({"factor": "empty_extraction", "count": 1, "penalty": _PENALTY_EMPTY, "note": "no items and no tables extracted — missing-content risk"})

    score = int(round(max(0.0, min(100.0, score))))
    band = "high" if score >= _BAND_HIGH else ("medium" if score >= _BAND_MEDIUM else "low")

    return {
        "score": score,
        "band": band,
        "factors": factors,
        "counts": {
            "items": len(items),
            "table_cells": len(cells),
            "uncertainties": len(uncert),
            "validator_errors": n_err,
            "validator_warnings": n_warn,
            "review_flags": n_review,
            "audit_corrections": applied,
            "audit_boxes_grounded": grounded,
        },
        "computed_by": CERTAINTY_VERSION,
    }
