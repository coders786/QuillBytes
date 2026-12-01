import pytest
import os
from unittest.mock import patch
from app.services.gemini_provider import (
    GeminiDocumentProvider,
    GeminiAuthError,
    GeminiExtractionError,
    _parse_extraction,
)
from app.config import settings
from app.schemas.extraction import ExamPaperExtraction, InstitutionHeader

def test_missing_api_key_raises_auth_error():
    # ENV ISOLATION: this test pins the "no key anywhere" contract, so the
    # ambient env key is silenced for its run (a real dispatch with fake
    # bytes would 400 instead of surfacing the auth truth).
    with patch.object(settings, "GEMINI_API_KEY", ""):
        provider = GeminiDocumentProvider(api_key="")
    # auth must be checked before the image is even opened — use a real temp
    # file and disable the local VLM fallback so the GeminiAuthError surfaces
    # deterministically (current contract: key missing + fallback disabled →
    # GeminiAuthError)
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tf:
        tf.write(b"fake image data")
        temp_img_path = tf.name
    try:
        with patch.object(settings, "OCR_FALLBACK_ENABLED", False):
            with pytest.raises(GeminiAuthError) as exc_info:
                provider.extract_document(
                    image_path=temp_img_path,
                    system_instruction="Do OCR"
                )
            assert "GEMINI_API_KEY is not configured" in str(exc_info.value)
    finally:
        if os.path.exists(temp_img_path):
            os.remove(temp_img_path)

def test_gemini_provider_mock_successful_extraction():
    provider = GeminiDocumentProvider(api_key="test-key-12345")
    # THE VERIFIED DEFAULT (rebuilt 2026-12): gemini-3.7-flash does not
    # exist (docs/research/gemini-api.md) — the provider rides the catalog
    # default and reports the env refusal through model_config_warning.
    assert provider.model_id == GeminiDocumentProvider.DEFAULT_MODEL_ID
    assert provider.thinking_level == "medium"
    assert provider.enable_code_execution is True

    # Parse-level test against the REAL ===JSON=== extraction seam: the model
    # output arrives wrapper-prefixed (the historical parse failure) and the
    # header carries ONLY institutional metadata. A stale student_name key
    # from old-schema output must be silently dropped (extra ignored).
    mock_output = """Some reviewer prose.
===JSON===
{"header":{"institution_name_verbatim":"گورنمينٽ ڪاليج حيدرآباد","exam_title":"ساليانو امتحان ۲۰۲۶","student_name":"سليم خان","total_marks":50.0,"obtained_marks":45.0},"sections":[{"section_title":"حصو الف","items":[{"question_number":"۱","question_text_verbatim":"سوال پهريون","student_answer_verbatim":"جواب پهريون","assigned_marks":50.0,"obtained_marks":45.0,"confidence":"high"}]}],"tables":[],"examiner_remarks":null,"page_level_notes":null,"uncertainties":[],"corrections":[]}
===END JSON===
"""

    structured = _parse_extraction(mock_output)
    assert isinstance(structured, ExamPaperExtraction)
    assert structured.header.institution_name_verbatim == "گورنمينٽ ڪاليج حيدرآباد"
    assert structured.header.total_marks == 50.0
    assert structured.header.obtained_marks == 45.0
    # student identity fields no longer exist on the schema — institutional only
    assert not hasattr(structured.header, "student_name")
    assert not hasattr(structured.header, "roll_number")
    assert not hasattr(structured.header, "father_name")
    assert structured.sections[0].items[0].question_text_verbatim == "سوال پهريون"
