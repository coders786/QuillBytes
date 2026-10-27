import pytest
import os
from unittest.mock import MagicMock, patch
from app.services.gemini_provider import (
    GeminiDocumentProvider,
    GeminiAuthError,
    GeminiExtractionError,
    ExtractionResultPayload,
)
from app.schemas.extraction import ExamPaperExtraction, InstitutionHeader

def test_missing_api_key_raises_auth_error():
    provider = GeminiDocumentProvider(api_key="")
    with pytest.raises(GeminiAuthError) as exc_info:
        provider.extract_document(
            image_path="dummy.jpg",
            system_instruction="Do OCR"
        )
    assert "GEMINI_API_KEY is not configured" in str(exc_info.value)

def test_gemini_provider_mock_successful_extraction():
    provider = GeminiDocumentProvider(api_key="test-key-12345")
    assert provider.model_id == "gemini-3.5-flash"
    assert provider.thinking_level == "medium"
    assert provider.enable_code_execution is True

    # Test structured mock output serialization
    mock_json = """
    {
        "header": {
            "institution_name_verbatim": "گورنمينٽ ڪاليج حيدرآباد",
            "student_name": "سليم خان",
            "total_marks": 50.0,
            "obtained_marks": 45.0
        },
        "sections": [
            {
                "section_title": "حصو الف",
                "items": [
                    {
                        "question_number": "۱",
                        "question_text_verbatim": "سوال پهريون",
                        "student_answer_verbatim": "جواب پهريون",
                        "assigned_marks": 50.0,
                        "obtained_marks": 45.0,
                        "confidence": "high"
                    }
                ]
            }
        ]
    }
    """

    mock_response = MagicMock()
    mock_response.text = mock_json
    mock_response.usage_metadata.prompt_token_count = 1200
    mock_response.usage_metadata.candidates_token_count = 350

    mock_client = MagicMock()
    mock_client.models.generate_content.return_value = mock_response

    # Create dummy image
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tf:
        tf.write(b"fake image data")
        temp_img_path = tf.name

    try:
        with patch.object(provider, "_get_client", return_value=mock_client):
            payload = provider.extract_document(
                image_path=temp_img_path,
                system_instruction="Analyze handwritten Sindhi",
                institutional_context=["Alias: GCH for Govt College Hyderabad"]
            )

            assert isinstance(payload, ExtractionResultPayload)
            assert payload.extraction.header.student_name == "سليم خان"
            assert payload.input_tokens == 1200
            assert payload.output_tokens == 350
            assert payload.cost_usd_estimate > 0
            assert "سليم خان" in payload.verbatim_transcription
    finally:
        if os.path.exists(temp_img_path):
            os.remove(temp_img_path)
