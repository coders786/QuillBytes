import pytest
from app.services.page_ordering import (
    parse_sindhi_or_western_numeral,
    detect_page_evidence,
    propose_batch_page_order,
)

def test_eastern_arabic_numeral_parsing():
    assert parse_sindhi_or_western_numeral("۱") == 1
    assert parse_sindhi_or_western_numeral("۲") == 2
    assert parse_sindhi_or_western_numeral("۳") == 3
    assert parse_sindhi_or_western_numeral("۱۰") == 10
    assert parse_sindhi_or_western_numeral("۲۵") == 25
    assert parse_sindhi_or_western_numeral("Page 4") == 4
    assert parse_sindhi_or_western_numeral("No digits here") is None

def test_detect_page_evidence_sindhi_explicit():
    res1 = detect_page_evidence("گورنمينٽ اسڪول - صفحو ۱", "scan_a.jpg")
    assert res1["suggested_page_number"] == 1
    assert res1["confidence"] == "high"

    res2 = detect_page_evidence("امتحان ۲۰۲۶، صفحو نمبر ۳ مان ۵", "photo_random.jpg")
    assert res2["suggested_page_number"] == 3
    assert res2["confidence"] == "high"

def test_detect_page_evidence_section_headings():
    res_sec1 = detect_page_evidence("حصو پهريون: لازمي سوالات", "unknown.jpg")
    assert res_sec1["suggested_page_number"] == 1
    assert res_sec1["confidence"] == "medium"

    res_sec2 = detect_page_evidence("حصو ٻيون: تفصيلي جواب", "unknown2.jpg")
    assert res_sec2["suggested_page_number"] == 2
    assert res_sec2["confidence"] == "medium"

def test_propose_batch_page_order_sorting():
    # Simulate unordered uploaded batch
    uploaded_batch = [
        {"id": "p3", "original_filename": "img_99.jpg", "text_hint": "حصو ٽيون: نتيجو"},
        {"id": "p1", "original_filename": "photo_x.jpg", "text_hint": "صفحو ۱: سنڌي لازمي"},
        {"id": "p2", "original_filename": "doc_a.jpg", "text_hint": "صفحو ۲: سوالات"},
    ]

    proposed = propose_batch_page_order(uploaded_batch)
    
    assert len(proposed) == 3
    # Check that p1 is first, p2 is second, p3 is third
    assert proposed[0]["page_id"] == "p1"
    assert proposed[0]["proposed_sequence_order"] == 1
    assert proposed[0]["order_confidence"] == "high"

    assert proposed[1]["page_id"] == "p2"
    assert proposed[1]["proposed_sequence_order"] == 2

    assert proposed[2]["page_id"] == "p3"
    assert proposed[2]["proposed_sequence_order"] == 3
