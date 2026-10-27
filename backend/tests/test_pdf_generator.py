import pytest
import os
import tempfile
from pypdf import PdfReader
from app.services.pdf_generator import (
    shape_sindhi_text,
    generate_sindhi_pdf,
    ensure_sindhi_font_registered,
    FONT_NAME,
)
from app.schemas.extraction import (
    ExamPaperExtraction,
    InstitutionHeader,
    ExamSection,
    ExamItem,
    ExamTable,
    TableCell,
    ConfidenceBand,
    AlternativeReading,
)

def test_sindhi_font_registered_successfully():
    ensure_sindhi_font_registered()
    from reportlab.pdfbase import pdfmetrics
    assert FONT_NAME in pdfmetrics.getRegisteredFontNames()

def test_sindhi_shaping_and_bidi_handling():
    # Sindhi phrase containing 4-dot characters
    sindhi_text = "شاهه عبداللطيف ڀٽائيءَ جو جنم ۱۶۸۹ عيسوي ۾ ٿيو"
    shaped = shape_sindhi_text(sindhi_text)
    assert len(shaped) > 0
    assert shaped != sindhi_text  # Arabic reshaping changes glyph codes to presentation forms

    # Pure western numbers/latin preserved
    western = "Roll # 1045 - Grade A"
    assert shape_sindhi_text(western) == western

def test_generate_sindhi_pdf_structure_and_pages():
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "output_exam_paper.pdf")

        # Page 1
        page1 = ExamPaperExtraction(
            header=InstitutionHeader(
                institution_name_verbatim="گورنمينٽ بوائز هاءِ اسڪول نوابشاهه",
                exam_title="ساليانو امتحاني نتيجو ۲۰۲۶",
                student_name="محمد علي سومرو",
                roll_number="۸۸",
                class_or_grade="ڏهين",
                subject_name="سنڌي ٻولي",
                date_or_session="27-10-2026",
                total_marks=100.0,
                obtained_marks=92.0
            ),
            sections=[
                ExamSection(
                    section_title="حصو پهريون: مختصر سوال جواب",
                    section_instructions="ڪي به پنج سوال حل ڪريو",
                    items=[
                        ExamItem(
                            question_number="سوال ۱",
                            question_text_verbatim="سنڌي الفابيٽ ۾ ڪل ڪيترا اکر آهن؟",
                            student_answer_verbatim="سنڌي الفابيٽ ۾ ڪل ۵۲ اکر آهن جن مان ۱۶ اکر خاص سنڌي جا آهن.",
                            assigned_marks=10.0,
                            obtained_marks=10.0,
                            confidence=ConfidenceBand.HIGH
                        ),
                        ExamItem(
                            question_number="سوال ۲",
                            question_text_verbatim="ٻ ۽ ب اکرن ۾ ڇا فرق آهي؟",
                            student_answer_verbatim="ٻ اکر جي پيٽ ۾ ٻه افقي نقطا هوندا آهن جڏهن ته ب جي هيٺان هڪ نقطو هوندو آهي.",
                            assigned_marks=10.0,
                            obtained_marks=9.0,
                            confidence=ConfidenceBand.HIGH,
                            alternative_readings=[AlternativeReading(reading="ٻ ۽ ب جو فرق", reason="Clear writing")]
                        )
                    ]
                )
            ],
            tables=[
                ExamTable(
                    table_title="سبجيڪٽ وائيز مارڪون",
                    headers=["مضمون", "ڪل مارڪون", "حاصل ڪيل", "گريڊ"],
                    rows=[
                        [TableCell(text_verbatim="سنڌي لازمي"), TableCell(text_verbatim="100"), TableCell(text_verbatim="92"), TableCell(text_verbatim="A-1")],
                        [TableCell(text_verbatim="پاڪستان اسٽڊيز"), TableCell(text_verbatim="50"), TableCell(text_verbatim="45"), TableCell(text_verbatim="A-1")],
                    ]
                )
            ],
            examiner_remarks="تمام بهترين نتيجو. شاگرد ڪامياب آهي."
        )

        # Page 2 (Multi-page test)
        page2 = ExamPaperExtraction(
            header=InstitutionHeader(
                student_name="محمد علي سومرو",
                roll_number="۸۸",
                subject_name="سنڌي ٻولي (حصو ٻيون)"
            ),
            sections=[
                ExamSection(
                    section_title="حصو ٻيون: تفصيلي مضمون",
                    items=[
                        ExamItem(
                            question_number="سوال ۳",
                            question_text_verbatim="منهنجو پسنديده استاد يا اسڪول تي مضمون لکو.",
                            student_answer_verbatim="منهنجو اسڪول سنڌ جو هڪ تاريخي ۽ اعليٰ تعليمي ادارو آهي جتي بهترين استاد پڙهائين ٿا.",
                            assigned_marks=20.0,
                            obtained_marks=18.0
                        )
                    ]
                )
            ]
        )

        # Build PDF with both pages
        result_path = generate_sindhi_pdf([page1, page2], pdf_path)

        assert os.path.exists(result_path)
        assert os.path.getsize(result_path) > 1000

        # Verify PDF validity with PyPDF
        reader = PdfReader(result_path)
        assert len(reader.pages) == 2
        
        # Verify PDF header
        with open(result_path, "rb") as f:
            header_bytes = f.read(5)
            assert header_bytes == b"%PDF-"
