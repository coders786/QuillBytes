"""Zoom re-read merge + schema/cache/router unit tests — pure, no network."""
import pytest

from app.services.gemini_provider import (
    _EXTRACTION_RESPONSE_SCHEMA,
    _ROUTER_RESPONSE_SCHEMA,
    _ZOOM_RESPONSE_SCHEMA,
    _cache_registry_key,
    _merge_zoom_readings,
    _mime_for,
    _thinking_from_router_verdict,
)


BASE_EXTRACTION = {
    "header": {"institution_name_verbatim": None},
    "sections": [
        {
            "section_title": "حصو الف",
            "section_instructions": None,
            "items": [
                {
                    "item_type": "question_answer",
                    "question_number": "1",
                    "question_text_verbatim": "پاڻ سڳورن ڪٽاب جو نالو لکيو",
                    "options": [],
                    "translation_verbatim": None,
                    "assigned_marks": None,
                    "confidence": "medium",
                    "evidence_note": None,
                    "alternative_readings": [],
                    "review_flag": False,
                    "flag_reason": None,
                    "word_confidence": [0.9, 0.9, 0.4, 0.9, 0.9, 0.9],
                }
            ],
        }
    ],
    "tables": [],
    "examiner_remarks": None,
    "page_level_notes": None,
    "uncertainties": [
        {"quote": "ڪٽاب", "bbox": None, "confidence": 0.4, "reason": "handwriting", "alternatives": [], "id": "u1"}
    ],
}


def test_merge_replaces_quote_and_bumps_word_confidence():
    new, changed = _merge_zoom_readings(BASE_EXTRACTION, [{"id": "u1", "text": "ڪتاب", "confidence": 0.96}])
    assert changed == 1
    item = new["sections"][0]["items"][0]
    assert "ڪتاب" in item["question_text_verbatim"]
    assert "ڪٽاب" not in item["question_text_verbatim"]
    assert item["word_confidence"][2] == 0.96
    u = new["uncertainties"][0]
    assert u["quote"] == "ڪتاب"
    assert u["confidence"] == 0.96
    assert "zoom re-read corrected" in u["evidence_note"]


def test_merge_same_text_only_bumps_confidence():
    new, changed = _merge_zoom_readings(BASE_EXTRACTION, [{"id": "u1", "text": "ڪٽاب", "confidence": 0.9}])
    assert changed == 0
    assert new["uncertainties"][0]["confidence"] == 0.9
    assert new["sections"][0]["items"][0]["question_text_verbatim"] == BASE_EXTRACTION["sections"][0]["items"][0]["question_text_verbatim"]


def test_merge_unknown_id_is_noop():
    new, changed = _merge_zoom_readings(BASE_EXTRACTION, [{"id": "zz", "text": "جديد", "confidence": 0.99}])
    assert changed == 0
    assert new["uncertainties"][0]["quote"] == "ڪٽاب"


def test_merge_never_touches_surrounding_text():
    new, _ = _merge_zoom_readings(BASE_EXTRACTION, [{"id": "u1", "text": "ڪتاب", "confidence": 0.95}])
    assert new["sections"][0]["items"][0]["question_text_verbatim"] == "پاڻ سڳورن ڪتاب جو نالو لکيو"


def test_merge_source_dict_untouched():
    import copy
    src = copy.deepcopy(BASE_EXTRACTION)
    _merge_zoom_readings(src, [{"id": "u1", "text": "ڪتاب", "confidence": 0.95}])
    assert src["sections"][0]["items"][0]["question_text_verbatim"] == BASE_EXTRACTION["sections"][0]["items"][0]["question_text_verbatim"]


def test_extraction_response_schema_shape():
    props = _EXTRACTION_RESPONSE_SCHEMA["properties"]
    assert set(["header", "sections", "tables", "uncertainties"]).issubset(props)
    assert props["header"]["properties"]["total_marks"]["type"] == "number"
    section_obj = props["sections"]["items"]
    items_arr = section_obj["properties"]["items"]
    item_props = items_arr["items"]["properties"]
    assert item_props["word_confidence"]["type"] == "array"
    alts = item_props["alternative_readings"]["items"]
    assert set(alts["required"]) == {"reading", "reason"}
    assert set(_EXTRACTION_RESPONSE_SCHEMA["required"]) == {"header", "sections"}


def test_zoom_and_router_schemas_shape():
    assert set(_ZOOM_RESPONSE_SCHEMA["required"]) == {"readings"}
    r = _ZOOM_RESPONSE_SCHEMA["properties"]["readings"]["items"]
    assert set(r["required"]) == {"id", "text", "confidence"}
    assert set(_ROUTER_RESPONSE_SCHEMA["properties"]["difficulty"]["enum"]) == {"clean", "moderate", "messy", "damaged"}


def test_router_verdict_mapping():
    assert _thinking_from_router_verdict({"difficulty": "clean"}, None) == "low"
    assert _thinking_from_router_verdict({"difficulty": "clean"}, {"is_blurry": True}) == "medium"
    assert _thinking_from_router_verdict({"difficulty": "messy"}, None) is None
    assert _thinking_from_router_verdict({"difficulty": "damaged"}, None) is None
    assert _thinking_from_router_verdict(None, None) is None
    assert _thinking_from_router_verdict("garbage", None) is None
    assert _thinking_from_router_verdict({"difficulty": "clean"}, None) in ("low", "medium")


def test_cache_registry_key_stable_and_secret_safe():
    k1 = _cache_registry_key("AIzaSYAbcdefgHIJK", "gemini-3.7-flash", "master prompt", False)
    k2 = _cache_registry_key("AIzaSYAbcdefgHIJK", "gemini-3.7-flash", "master prompt", False)
    k3 = _cache_registry_key("AIzaSYAbcdefgHIJK", "gemini-3.7-flash", "OTHER prompt", False)
    k4 = _cache_registry_key("AIzaDIFFERENTKEY99", "gemini-3.7-flash", "master prompt", False)
    assert k1 == k2
    assert k1 != k3
    assert k1 != k4
    assert "AIzaSYAbcdefgHIJK" not in str(k1)  # full key never lands in the registry key


def test_mime_sniffing():
    assert _mime_for(b"\x89PNG\r\n\x1a\n" + b"0" * 16) == "image/png"
    assert _mime_for(b"\xff\xd8\xff\xe0" + b"0" * 16) == "image/jpeg"
    assert _mime_for(b"????") == "image/jpeg"
