import pytest
from app.schemas.extraction import (
    ExamPaperExtraction,
    InstitutionHeader,
    ExamSection,
    ExamItem,
    ConfidenceBand,
)
from app.services.validator import validate_exam_paper

def test_validator_detects_total_math_mismatch():
    extraction = ExamPaperExtraction(
        header=InstitutionHeader(
            institution_name_verbatim="گورنمينٽ بوائز هاءِ اسڪول",
            total_marks=50.0,
            obtained_marks=45.0  # Claims 45
        ),
        sections=[
            ExamSection(
                section_title="حصو پهريون",
                items=[
                    ExamItem(assigned_marks=20.0, obtained_marks=15.0),
                    ExamItem(assigned_marks=30.0, obtained_marks=20.0), # Sum is 35, not 45
                ]
            )
        ]
    )
    issues = validate_exam_paper(extraction)
    error_paths = [i.field_path for i in issues if i.severity == "error"]
    assert "header.obtained_marks" in error_paths
    math_issue = next(i for i in issues if i.field_path == "header.obtained_marks")
    assert "35.0" in math_issue.message

def test_validator_detects_exceeded_marks_and_negative():
    extraction = ExamPaperExtraction(
        header=InstitutionHeader(institution_name_verbatim="علي رضا سيڪنڊري اسڪول"),
        sections=[
            ExamSection(
                section_title="حصو پهريون",
                items=[
                    ExamItem(assigned_marks=10.0, obtained_marks=12.0), # 12 > 10
                    ExamItem(assigned_marks=10.0, obtained_marks=-2.0), # Negative
                ]
            )
        ]
    )
    issues = validate_exam_paper(extraction)
    errors = [i for i in issues if i.severity == "error"]
    assert len(errors) == 2
    assert "exceed maximum assigned marks" in errors[0].message
    assert "Negative marks" in errors[1].message

def test_validator_surfaces_low_confidence_and_review_flags():
    extraction = ExamPaperExtraction(
        header=InstitutionHeader(institution_name_verbatim="بشير احمد اڪيڊمي"),
        sections=[
            ExamSection(
                section_title="حصو پهريون",
                items=[
                    ExamItem(
                        question_text_verbatim="سوال ۱",
                        student_answer_verbatim="غير واضح خط",
                        confidence=ConfidenceBand.LOW
                    ),
                    ExamItem(
                        question_text_verbatim="سوال ۲",
                        student_answer_verbatim="مٽجي ويل اکر",
                        review_flag=True,
                        flag_reason="Ink smudge over third word"
                    )
                ]
            )
        ]
    )
    issues = validate_exam_paper(extraction)
    warnings = [i for i in issues if i.severity == "warning"]
    assert len(warnings) >= 2
    assert any("Low OCR confidence" in w.message for w in warnings)
    assert any("Ink smudge" in w.message for w in warnings)

def test_validator_clean_exam_paper():
    extraction = ExamPaperExtraction(
        header=InstitutionHeader(
            institution_name_verbatim="زينب نور گرلز اسڪول",
            exam_title="ساليانو امتحان ۲۰۲۶",
            date_or_session="2026-10-27",
            total_marks=20.0,
            obtained_marks=18.0
        ),
        sections=[
            ExamSection(
                section_title="حصو پهريون",
                items=[
                    ExamItem(assigned_marks=10.0, obtained_marks=9.0, confidence=ConfidenceBand.HIGH),
                    ExamItem(assigned_marks=10.0, obtained_marks=9.0, confidence=ConfidenceBand.HIGH),
                ]
            )
        ]
    )
    issues = validate_exam_paper(extraction)
    errors = [i for i in issues if i.severity == "error"]
    assert len(errors) == 0
