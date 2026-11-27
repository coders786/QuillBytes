"""Tests for the standalone board-style HTML question paper (paper_html.py).

Mandates under test:
  1. Board style adopted from the user's Class-10 Sindhi sample — ۷۸۶
     bismillah, bold centered school/exam header, class/paper/marks meta row,
     thick rule, centered section headings, stacked options, gray printed
     translation lines, or-line separators, black-bordered tables, footer.
  2. QUESTIONS ONLY — solved/answer content can never reach the document.
  3. All paper kinds — sindhi/urdu RTL with Eastern digits, english LTR (786).
"""

import pytest

from app.schemas.extraction import (
    ExamPaperExtraction,
    InstitutionHeader,
    ExamSection,
    ExamItem,
    ExamTable,
    TableCell,
)
from app.services.paper_html import build_paper_html


def _sindhi_extraction() -> ExamPaperExtraction:
    return ExamPaperExtraction(
        header=InstitutionHeader(
            institution_name_verbatim="سر آغا خان بوائز سيڪنڊري اسڪول",
            exam_title="ششماهي امتحان",
            date_or_session="سال ۲۰۲۴ع تا ۲۰۲۵ع",
            class_or_grade="ڏهن",
            subject_name="سنڌي",
            total_marks=75,
        ),
        sections=[
            ExamSection(
                section_title="حصو الف: گھڻ چونڊائتا سوال",
                section_instructions="هيٺ ڏنل سوالن مان هر هڪ جو صحيح جواب چونڊيو.",
                items=[
                    ExamItem(
                        question_number="1",
                        question_text_verbatim="پاڻ سڳورن صلى الله عليه وسلم عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنائون.",
                        options=["(الف) ڏاچي ✓", "(ب) اٺ", "(ج) گهوڙي"],
                        translation_verbatim="اردو: آپ صلى الله عليه وسلم عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔",
                    ),
                    ExamItem(
                        question_number="2",
                        question_text_verbatim="صحيح جواب: ڏاچي — پاڻ سڳورن ڏاچي تي چڙهي خطبو ڏنو.\nمومن عزت وارو ۽ ............ ذليل آهي.",
                    ),
                ],
            ),
            ExamSection(
                section_title="حصو ب",
                items=[
                    ExamItem(
                        question_number="3",
                        question_text_verbatim="حضرت سلمان فارسي رضه ڪٿي جو رهاڪو هو؟",
                        translation_verbatim="صحيح جواب: اونٹنی — solved line must be dropped",
                    ),
                ],
            ),
        ],
        tables=[
            ExamTable(
                table_title="مذڪر ۽ مونث",
                headers=["مذڪر", "مونث"],
                rows=[[TableCell(text_verbatim="چاچو"), TableCell(text_verbatim="چاچي")]],
            )
        ],
    )


def test_html_has_board_header_style_tokens():
    html = build_paper_html([_sindhi_extraction()], institution_title="سر آغا خان بوائز سيڪنڊري اسڪول")
    assert "۷۸۶" in html
    assert "سر آغا خان بوائز سيڪنڊري اسڪول" in html
    assert "ششماهي امتحان" in html
    # class / paper / total-marks meta row with Eastern numerals
    assert "ڪلاس: ڏهن" in html
    assert "پرچو: سنڌي" in html
    assert "ڪل مارڪون: ۷۵" in html
    # thick rule + section heading + RTL document
    assert 'class="thick-rule"' in html
    assert "حصو الف" in html
    assert 'dir="rtl"' in html
    # print-ready A4
    assert "@page" in html and "size: A4" in html


def test_html_questions_only_never_carries_answers():
    html = build_paper_html([_sindhi_extraction()])
    # ✓ tick stripped from options
    assert "✓" not in html
    # solved correct-answer line dropped, question stem kept
    assert "ڏاچي — پاڻ سڳورن ڏاچي تي چڙهي خطبو ڏنو" not in html
    assert "مومن عزت وارو ۽" in html
    # translation-of-an-answer dropped, question translation kept
    assert "solved line must be dropped" not in html
    assert "اردو: آپ صلى الله عليه وسلم عرفات" in html
    # stacked option lines present (الف)(ب)(ج)
    assert "(الف) ڏاچي" in html
    assert "(ج) گهوڙي" in html
    # black-bordered table
    assert "مذڪر" in html and "exam-table" in html


def test_english_paper_is_ltr_with_western_digits():
    ext = ExamPaperExtraction(
        header=InstitutionHeader(
            institution_name_verbatim="Greenwood High School",
            exam_title="Annual Examination",
            class_or_grade="Grade 8",
            subject_name="English",
            total_marks=50,
        ),
        sections=[
            ExamSection(
                section_title="Section A: Multiple Choice",
                items=[
                    ExamItem(
                        question_number="1",
                        question_text_verbatim="Choose the correct form: She ____ to school every day.",
                        options=["(a) go", "(b) goes", "(c) going"],
                    )
                ],
            )
        ],
    )
    html = build_paper_html([ext], language="english", institution_title="Greenwood High School")
    assert 'dir="ltr"' in html
    assert ">786<" in html
    assert "Class: Grade 8" in html
    assert "Total Marks: 50" in html
    assert "(b) goes" in html
    # footer labels are English
    assert "Page" in html


def test_or_line_separator_rendered():
    ext = _sindhi_extraction()
    ext.sections[1].items.append(ExamItem(question_number="يا", question_text_verbatim="يا"))
    html = build_paper_html([ext])
    assert '<p class="or-line">يا</p>' in html


def test_html_is_standalone_document():
    html = build_paper_html([_sindhi_extraction()])
    assert html.lstrip().startswith("<!DOCTYPE html>")
    assert "<style>" in html and "</style>" in html
    assert 'lang="sd"' in html
    # self-contained: no external script, fonts via standard link only
    assert "<script" not in html
