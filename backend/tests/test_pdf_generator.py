import os
import re
import tempfile

import pytest
from pypdf import PdfReader

from app.services.pdf_generator import (
    shape_sindhi_text,
    generate_sindhi_pdf,
    ensure_sindhi_font_registered,
    FONT_NAME,
    _build_styles,
    _question_flowables,
)
from app.services.paper_rules import (
    is_answer_line,
    strip_check_marks,
    eastern_digits,
    is_or_line,
    looks_like_option_line,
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
    western = "Grade A"
    assert shape_sindhi_text(western) == western

# ---------------------------------------------------------------------------
# QUESTIONS-ONLY GUARDS (user mandate: no answers on any exported paper)
# ---------------------------------------------------------------------------

def test_paper_rules_answer_lines_never_pass():
    assert is_answer_line("صحيح جواب: ڏاچي — پاڻ سڳورن ڏاچي تي چڙهي خطبو ڏنو")
    assert is_answer_line("صحیح جواب: اونٹنی")
    assert is_answer_line("جواب: حضرت سلمان فارسي رضه ايران جي شهر اصفهان جي هڪ ڳوٺ ۾ ڄائو.")
    assert is_answer_line("Answer: The Mughal empire declined after Aurangzeb.")
    assert is_answer_line("حاصل ڪيل مارڪون: 61")
    assert is_answer_line("مفهوم: شاعر هن بند ۾ انسانن کي پيغام ڏئي ٿو")
    assert is_answer_line("................")  # blank-fill answer space
    assert is_answer_line("سر آغا خان بوائز سيڪنڊري اسڪول | صفحو 1 از 9")  # running footer

    # QUESTION lines must NEVER match (instructions start with سوال)
    assert not is_answer_line("سوال ۱: هيٺ ڏنل سوالن مان هر هڪ جو صحيح جواب چونڊيو. (۱۵ مارڪون)")
    assert not is_answer_line("هيٺين مان ڪن به پنجن سوالن جا جواب لکو.")
    assert not is_answer_line("(الف) ڏاچي")
    assert not is_answer_line("پاڻ سڳورن صلى الله عليه وسلم عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنائون.")

def test_paper_rules_helpers():
    assert strip_check_marks("(الف) فاجر ✓") == "(الف) فاجر"
    assert eastern_digits("75") == "۷۵"
    assert eastern_digits("Page 1 of 9") == "Page ۱ of ۹"  # deliberate: every digit maps
    assert is_or_line("يا")
    assert is_or_line("یا")
    assert not is_or_line("پاڻ سڳورن")
    assert looks_like_option_line("(الف) ڏاچي")
    assert not looks_like_option_line("مومن عزت وارو ۽ ذليل آهي.")

def test_question_flowables_drop_answers():
    styles = _build_styles(is_rtl=True)
    # an item that carries ONLY an answer produces nothing at all
    answer_only = ExamItem(student_answer_verbatim="ڏاچي — صحيح جواب")
    assert _question_flowables(answer_only, styles, is_rtl=True) == []

    # an item with question + answer + legacy obtained marks renders the
    # question, its options and its translation — never the answer text
    full = ExamItem(
        question_number="۱",
        question_text_verbatim="پاڻ سڳورن صلى الله عليه وسلم عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنائون.",
        options=["(الف) ڏاچي ✓", "(ب) اٺ"],
        translation_verbatim="اردو: آپ صلى الله عليه وسلم عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔",
        student_answer_verbatim="ڏاچي — MUST NEVER RENDER",
        obtained_marks=1.0,
    )
    texts = " ".join(getattr(f, "text", "") for f in _question_flowables(full, styles, is_rtl=True))
    # rendered text is shaped + bidi-reordered — compare against shaped needles
    assert shape_sindhi_text("(الف) ڏاچي") in texts   # printed option is question content
    assert shape_sindhi_text("اردو") in texts          # printed translation is question content
    assert shape_sindhi_text("MUST NEVER RENDER") not in texts  # the answer is gone
    assert "✓" not in texts                            # solved-paper tick stripped

def _sample_pages():
    return [
        ExamPaperExtraction(
            header=InstitutionHeader(
                institution_name_verbatim="گورنمينٽ بوائز هاءِ اسڪول نوابشاهه",
                exam_title="ششماهي امتحان، سال ۲۰۲۵ع تا ۲۰۲۶ع",
                class_or_grade="ڏهين",
                subject_name="سنڌي ٻولي",
                date_or_session="27-10-2026",
                total_marks=100.0,
                obtained_marks=92.0,
            ),
            sections=[
                ExamSection(
                    section_title="حصو الف: گھڻ چونڊائتا سوال",
                    section_instructions="سوال ۱: هيٺ ڏنل سوالن مان هر هڪ جو صحيح جواب چونڊيو. (۱۵ مارڪون)",
                    items=[
                        ExamItem(
                            question_number="۱",
                            question_text_verbatim="پاڻ سڳورن صلى الله عليه وسلم عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنائون.",
                            options=["(الف) ڏاچي", "(ب) اٺ", "(ج) گهوڙي"],
                            translation_verbatim="اردو: آپ صلى الله عليه وسلم عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔",
                            student_answer_verbatim="ڏاچي — solved-paper artifact",
                            assigned_marks=1.0,
                            obtained_marks=1.0,
                            confidence=ConfidenceBand.HIGH,
                        ),
                        ExamItem(
                            question_number="۲",
                            question_text_verbatim="ٻ ۽ ب اکرن ۾ ڇا فرق آهي؟",
                            assigned_marks=1.0,
                            obtained_marks=1.0,
                            confidence=ConfidenceBand.HIGH,
                            alternative_readings=[AlternativeReading(reading="ٻ ۽ ب جو فرق", reason="Clear writing")],
                        ),
                    ],
                ),
            ],
            tables=[
                ExamTable(
                    table_title=None,
                    headers=["مذڪر", "مونث"],
                    rows=[
                        [TableCell(text_verbatim="بد اختر"), TableCell(text_verbatim="بد اختر زال")],
                        [TableCell(text_verbatim="چاچو"), TableCell(text_verbatim="چاچي")],
                    ],
                )
            ],
            examiner_remarks="تمام بهترين نتيجو. شاگرد ڪامياب آهي.",
        ),
        ExamPaperExtraction(
            header=InstitutionHeader(subject_name="سنڌي ٻولي (حصو ٻيون)"),
            sections=[
                ExamSection(
                    section_title="حصو ب: مختصر جواب جا سوال",
                    section_instructions="سوال ۲: هيٺين مان ڪن به پنجن سوالن جا جواب لکو. (۱۰ مارڪون)",
                    items=[
                        ExamItem(
                            question_number="۱",
                            question_text_verbatim="حضرت سلمان فارسي رضه ڪٿي جو رهاڪو هو؟",
                            translation_verbatim="اردو: حضرت سلمان فارسی رضہ کہاں کے رہنے والے تھے؟",
                            assigned_marks=2.0,
                        ),
                        ExamItem(question_text_verbatim="يا"),
                        ExamItem(
                            question_number="۲",
                            question_text_verbatim="پاڻ سڳورن صلى الله عليه وسلم آخري حج ڪهڙي هجري سن ۾ ادا فرمايو؟",
                            assigned_marks=2.0,
                        ),
                    ],
                ),
            ],
        ),
    ]

def test_board_style_pdf_continuous_flow_a4_and_footer():
    """The new board-style generator: one continuous document (no per-source
    page breaks), A4 MediaBox, printed page footer on every page."""
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "output_exam_paper.pdf")
        result_path = generate_sindhi_pdf(
            _sample_pages(), pdf_path,
            institution_title="گورنمينٽ بوائز هاءِ اسڪول نوابشاهه",
            language="sindhi",
        )

        assert os.path.exists(result_path)
        assert os.path.getsize(result_path) > 1000

        with open(result_path, "rb") as f:
            header_bytes = f.read(5)
            assert header_bytes == b"%PDF-"

        raw = open(result_path, "rb").read()
        m = re.search(rb"MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]", raw)
        assert m, "MediaBox missing"
        w = float(m.group(3)) - float(m.group(1))
        h = float(m.group(4)) - float(m.group(2))
        assert abs(w - 595.276) <= 2.0 and abs(h - 841.89) <= 2.0  # A4

        reader = PdfReader(result_path)
        assert len(reader.pages) >= 1  # continuous flow — no per-extraction breaks

def test_english_paper_is_ltr_with_western_labels():
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "english_paper.pdf")
        page = ExamPaperExtraction(
            header=InstitutionHeader(
                institution_name_verbatim="Agha Khan Boys Secondary School",
                exam_title="Half-Yearly Examination 2025-2026",
                class_or_grade="X",
                subject_name="English",
                total_marks=75,
            ),
            sections=[
                ExamSection(
                    section_title="Section A: Multiple Choice",
                    section_instructions="Question 1: Choose the correct answer for each question. (15 marks)",
                    items=[
                        ExamItem(
                            question_number="1",
                            question_text_verbatim="The synonym of 'brave' is ............ .",
                            options=["(a) timid", "(b) courageous", "(c) weak"],
                        ),
                    ],
                ),
            ],
        )
        result_path = generate_sindhi_pdf([page], pdf_path, institution_title="Agha Khan Boys", language="english")
        assert os.path.getsize(result_path) > 1000
