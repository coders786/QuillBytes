import pytest
import os
from app.schemas.extraction import (
    ExamPaperExtraction,
    InstitutionHeader,
    ExamSection,
    ExamItem,
    ConfidenceBand,
)
from app.schemas.memory import MemoryEntryCreate, MemoryCategory
from app.models.institution import Institution
from app.models.batch import Batch, DocumentPage
from app.models.memory import InstitutionalMemoryEntry

def test_sindhi_ocr_system_prompt_exists():
    prompt_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "prompts", "sindhi_ocr_system.md"))
    assert os.path.exists(prompt_path), f"Prompt file missing at {prompt_path}"
    with open(prompt_path, "r", encoding="utf-8") as f:
        content = f.read()
    
    assert "Sindhi-Arabic script" in content
    assert "Rules for Visual Evidence" in content
    assert "Faithful transcription takes priority over fluent-looking output" in content
    assert "Never invent missing text" in content

def test_natural_exam_paper_schema_serialization():
    header = InstitutionHeader(
        institution_name_verbatim="گورنمينٽ بوائز هاءِ اسڪول حيدرآباد",
        exam_title="ساليانو امتحان ۲۰۲۶",
        class_or_grade="نائين",
        subject_name="سنڌي لازمي",
        total_marks=100.0,
        obtained_marks=88.5,
    )
    section1 = ExamSection(
        section_title="حصو پهريون: مختصر سوال",
        section_instructions="ڪي به چار سوال حل ڪريو",
        items=[
            ExamItem(
                question_number="سوال ۱",
                question_text_verbatim="شاهه عبداللطيف ڀٽائيءَ جو جنم ڪڏهن ٿيو؟",
                student_answer_verbatim="شاهه صاحب ۱۶۸۹ عيسوي ۾ ڀٽ شاهه لڳ ڄائو.",
                assigned_marks=10.0,
                obtained_marks=10.0,
                confidence=ConfidenceBand.HIGH,
            ),
            ExamItem(
                question_number="سوال ۲",
                question_text_verbatim="سنڌي ٻوليءَ جا ڪل ڪيترا اکر آهن؟",
                student_answer_verbatim="سنڌي الفابيٽ جا ۵۲ اکر آهن.",
                assigned_marks=10.0,
                obtained_marks=9.0,
                confidence=ConfidenceBand.HIGH,
            ),
        ]
    )
    extraction = ExamPaperExtraction(header=header, sections=[section1])
    data = extraction.model_dump()
    assert data["header"]["exam_title"] == "ساليانو امتحان ۲۰۲۶"
    assert "student_name" not in data["header"] and "roll_number" not in data["header"]
    assert len(data["sections"][0]["items"]) == 2
    assert data["sections"][0]["items"][0]["assigned_marks"] == 10.0

def test_database_models_creation(db_session):
    inst = Institution(name="Govt Comprehensive High School Sukkur", code="GCHS-SUK")
    db_session.add(inst)
    db_session.commit()

    batch = Batch(institution_id=inst.id, title="Sindhi Exam Batch 2026")
    db_session.add(batch)
    db_session.commit()

    page = DocumentPage(
        batch_id=batch.id,
        original_filename="page_01.jpg",
        file_path="/storage/page_01.jpg",
        file_size_bytes=102400,
        sequence_order=1
    )
    db_session.add(page)
    db_session.commit()

    memory = InstitutionalMemoryEntry(
        institution_id=inst.id,
        category="handwriting_confusion",
        title="Distinguish ڄ from ج",
        key_pattern="ڄ vs ج",
        canonical_value="Check 2 extra horizontal dots inside loop",
        verified_by="chief_examiner"
    )
    db_session.add(memory)
    db_session.commit()

    saved_inst = db_session.query(Institution).filter_by(id=inst.id).first()
    assert saved_inst is not None
    assert saved_inst.name == "Govt Comprehensive High School Sukkur"

    saved_batch = db_session.query(Batch).filter_by(id=batch.id).first()
    assert len(saved_batch.pages) == 1
    assert saved_batch.pages[0].original_filename == "page_01.jpg"

    saved_mem = db_session.query(InstitutionalMemoryEntry).filter_by(institution_id=inst.id).first()
    assert saved_mem.title == "Distinguish ڄ from ج"


def test_alternative_readings_coercion_survives_storm_shapes():
    """PRODUCTION STORM FIX regression: the model emitted plain strings in
    alternative_readings[] — pydantic rejected every page that carried an
    alternative and the corrective retry repeated the shape, so no JSON ever
    parsed. The validator must coerce every plausible shape and never fail."""
    from app.schemas.extraction import ExamPaperExtraction
    import json

    base = {
        "header": {}, "sections": [], "tables": [],
        "uncertainties": [], "corrections": [],
    }
    # Shape 1: plain strings (the live storm)
    raw = dict(base)
    raw["sections"] = [{"section_title": "حصو ۱", "items": [
        {"question_text_verbatim": "هن ڪتاب ۾", "alternative_readings": ["ڪتاب", "كتاب"]},
    ]}]
    parsed = ExamPaperExtraction.model_validate_json(json.dumps(raw))
    ar = parsed.sections[0].items[0].alternative_readings
    assert len(ar) == 2 and all(a.reading and a.reason for a in ar)

    # Shape 2: dicts missing reason
    raw["sections"][0]["items"][0]["alternative_readings"] = [{"reading": "ڪتاب"}]
    parsed = ExamPaperExtraction.model_validate_json(json.dumps(raw))
    assert parsed.sections[0].items[0].alternative_readings[0].reason == "unspecified"

    # Shape 3: dict with alternate key names
    raw["sections"][0]["items"][0]["alternative_readings"] = [
        {"text": "ڪتاب", "why": "dot count"}]
    parsed = ExamPaperExtraction.model_validate_json(json.dumps(raw))
    assert parsed.sections[0].items[0].alternative_readings[0].reading == "ڪتاب"

    # Shape 4: junk dropped, page still parses
    raw["sections"][0]["items"][0]["alternative_readings"] = [42, None, {"reading": ""}]
    parsed = ExamPaperExtraction.model_validate_json(json.dumps(raw))
    assert parsed.sections[0].items[0].alternative_readings == []

    # Shape 5: uncertainties.alternatives with dict junk coerced to strings
    raw["sections"][0]["items"][0]["alternative_readings"] = []
    raw["uncertainties"] = [{"quote": "۱۵", "alternatives": ["۱۵۰", {"reading": "۱۵۰"}]}]
    parsed = ExamPaperExtraction.model_validate_json(json.dumps(raw))
    assert parsed.uncertainties[0].alternatives == ["۱۵۰", "۱۵۰"]
