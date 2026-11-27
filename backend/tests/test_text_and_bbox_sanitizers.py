"""Typography-hygiene + bbox-repair hardening (user reports 2026-11-03:
highlights landed on wrong coordinates, and verbatim text carried stray
symbols / ragged whitespace). Covers:

1. _sanitize_verbatim_text — whitespace/punctuation/decoration hygiene
2. _parse_extraction — hygiene is applied at the single ingestion point and
   uncertainty quotes stay copy-paste identical to the cleaned corpus
3. _repair_bbox — fraction/pixel normalization, axis-order repair
   (horizontal-text rule), implausible-box rejection
4. _sanitize_uncertainties — corpus matching, confidence clamp, duplicates
"""

import pytest

from app.schemas.extraction import ExamPaperExtraction
from app.services.gemini_provider import (
    _parse_extraction,
    _repair_bbox,
    _sanitize_uncertainties,
    _sanitize_verbatim_text,
)


# ---------------------------------------------------------------------------
# 1. Text hygiene
# ---------------------------------------------------------------------------

def test_sanitize_text_collapses_whitespace_and_punct_spacing():
    assert _sanitize_verbatim_text("هريو  مسلمان   بني    مسلمان") == "هريو مسلمان بني مسلمان"
    assert _sanitize_verbatim_text("جواب ۔") == "جواب۔"
    assert _sanitize_verbatim_text("ڪريو ،  پڙهو ۔۔") == "ڪريو، پڙهو۔"
    assert _sanitize_verbatim_text("خالي ....") == "خالي..."


def test_sanitize_text_strips_decoration_and_normalizes_blanks():
    assert _sanitize_verbatim_text("* سوال ۱") == "سوال ۱"
    assert _sanitize_verbatim_text("• جواب ڏيو") == "جواب ڏيو"
    assert _sanitize_verbatim_text("**اهتمام**") == "اهتمام"
    assert _sanitize_verbatim_text("حو _____ آهي") == "حو ______ آهي"
    assert _sanitize_verbatim_text("_ _ _ _ _") == "______"
    # Sindhi orthography preserved (ZWNJ, Arabic letters untouched)
    assert _sanitize_verbatim_text("مسلمان \u200c بني") == "مسلمان \u200c بني"


def test_sanitize_text_handles_none_and_empty():
    assert _sanitize_verbatim_text(None) is None
    assert _sanitize_verbatim_text("") == ""


# ---------------------------------------------------------------------------
# 2. Parse-time hygiene + quote/corpus consistency
# ---------------------------------------------------------------------------

def _raw_json_with_messy_fields() -> str:
    return """
===JSON===
{"header":{"institution_name_verbatim": "گورنمينٽ  اسڪول","exam_title":null,"class_or_grade":null,
"subject_name":"* سنڌي ","date_or_session":null,"total_marks":50,"obtained_marks":null},
"sections":[{"section_title":"حصو  پهريون","section_instructions":null,"items":[
{"item_type":"question_answer","question_number":"سوال  ۱","question_text_verbatim":"هريو مسلمان بني مسلمان حو ________ آهي ۔",
"options":["(الف) ڏاچي","(ب)  اٺ"],"translation_verbatim":null,"student_answer_verbatim":null,
"student_answer_normalized":null,"assigned_marks":5,"obtained_marks":null,"confidence":"high",
"evidence_note":null,"alternative_readings":[],"review_flag":false,"flag_reason":null}]}],
"tables":[],"examiner_remarks":null,"page_level_notes":null,
"uncertainties":[{"quote":"حو ________ آهي ۔","bbox":[640,85,780,140],"confidence":1.7,
"reason":"blurry","alternatives":["حو ________ آهي"]}],
"corrections":[]}
===END JSON===
""".strip()


def test_parse_extraction_applies_hygiene_and_keeps_quotes_matched():
    ex = _parse_extraction(_raw_json_with_messy_fields())
    assert ex.header.institution_name_verbatim == "گورنمينٽ اسڪول"
    assert ex.header.subject_name == "سنڌي"
    assert ex.sections[0].section_title == "حصو پهريون"
    assert ex.sections[0].items[0].question_number == "سوال ۱"
    # blank normalized to one tidy blank + no space before ۔
    assert ex.sections[0].items[0].question_text_verbatim == "هريو مسلمان بني مسلمان حو ______ آهي۔"
    assert ex.sections[0].items[0].options == ["(الف) ڏاچي", "(ب) اٺ"]
    # uncertainty quote sanitized identically → still locatable in the corpus
    assert ex.uncertainties[0].quote == "حو ______ آهي۔"
    unc = _sanitize_uncertainties(ex)
    assert len(unc) == 1
    assert unc[0]["confidence"] == 1.0  # clamped
    # model emitted the swapped reading [640,85,780,140] — repaired to wider-than-tall
    assert unc[0]["bbox"] == [85.0, 640.0, 140.0, 780.0]


def test_sanitize_uncertainties_drops_unmatched_quotes_and_duplicates():
    ex = _parse_extraction(_raw_json_with_messy_fields())
    ex.uncertainties.append(
        type(ex.uncertainties[0])(
            quote="ڪو به اصل متن ۾ ناهي", bbox=[10, 10, 30, 90], confidence=0.5, reason="blurry"
        )
    )
    ex.uncertainties.append(type(ex.uncertainties[0])(quote="حصو پهريون", bbox=None))
    unc = _sanitize_uncertainties(ex)
    # first entry kept once; bogus quote dropped; null-bbox duplicate quote kept (distinct key)
    assert sum(1 for u in unc if u["quote"] == "حو ______ آهي۔") == 1
    assert all("اصل متن" not in u["quote"] for u in unc)
    assert any(u["quote"] == "حصو پهريون" and u["bbox"] is None for u in unc)


# ---------------------------------------------------------------------------
# 3. Bbox repair
# ---------------------------------------------------------------------------

def test_repair_bbox_keeps_documented_order():
    assert _repair_bbox([85, 640, 140, 780]) == [85.0, 640.0, 140.0, 780.0]


def test_repair_bbox_fixes_swapped_axes():
    # model returned [xmin,ymin,xmax,ymax] — the wider-than-tall rule repairs it
    assert _repair_bbox([640, 85, 780, 140]) == [85.0, 640.0, 140.0, 780.0]


def test_repair_bbox_scales_fractions():
    assert _repair_bbox([0.085, 0.64, 0.14, 0.78]) == [85.0, 640.0, 140.0, 780.0]


def test_repair_bbox_scales_pixels_with_known_dims():
    # prepared model image 714x1599; the word's y pixels exceed 1000, which is
    # the unambiguous pixel signature (permille values can never exceed 1000).
    # word at x 400-560px, y 1200-1260px
    out = _repair_bbox([1200, 400, 1260, 560], img_w=714, img_h=1599)
    assert out is not None
    y0, x0, y1, x1 = out
    assert abs(x0 - 400 / 714 * 1000) < 1.0
    assert abs(x1 - 560 / 714 * 1000) < 1.0
    assert abs(y0 - 1200 / 1599 * 1000) < 1.0
    assert abs(y1 - 1260 / 1599 * 1000) < 1.0


def test_repair_bbox_rejects_implausible_boxes():
    assert _repair_bbox([5, 5, 995, 995]) is None          # ~99% of the page
    assert _repair_bbox([100, 100, 100, 300]) is None       # zero height
    assert _repair_bbox([float("nan"), 0, 1, 2]) is None    # NaN
    assert _repair_bbox([1, 2, 3]) is None                  # wrong arity


def test_repair_bbox_uniform_pixel_fallback_without_dims():
    # no dims: scale by max so values land in permille range
    out = _repair_bbox([200, 500, 230, 560])
    assert out is not None
    assert all(0 <= v <= 1000 for v in out)
