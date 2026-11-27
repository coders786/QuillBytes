# -*- coding: utf-8 -*-
"""#69 THE CLEAN-PAPER MANDATE — deterministic hygiene tests.

"Products Paper RAZA   ط: _____________________" is junk, not paper:
- composed papers never store an invented school/brand name
- student fields (نام/Name/Roll/ط) and signature lines never survive
- legit fill-in QUESTIONS and printed labels with real values stay
- render-time filters (is_answer_line) strip the same junk from
  digitized-paper exports
"""
import pytest

from app.services.paper_rules import (
    clean_paper_text,
    is_answer_line,
    is_signature_line,
    is_student_field_line,
    sanitize_generated_paper,
)


def test_single_letter_field_line_is_junk():
    # the exact junk from the wild: a mangled name field
    assert is_student_field_line("ط: _____________________")
    assert is_student_field_line(" ط : ____________")
    assert is_student_field_line("ن: ______")


def test_student_field_lines_are_junk():
    assert is_student_field_line("نام: _____________________")
    assert is_student_field_line("Name: ______")
    assert is_student_field_line("Roll No: ______")
    assert is_student_field_line("ROLL NUMBER ______")
    assert is_student_field_line("Student: ______")
    assert is_student_field_line("اسٽ نمبر: ____________")
    assert is_student_field_line("نالو __________")


def test_signature_lines_are_junk():
    assert is_signature_line("Signature: ______________")
    assert is_signature_line("دستخط: ______________")
    assert is_signature_line("Teacher's Signature ________")
    assert is_signature_line("Incharge __________")
    assert is_signature_line("Invigilator: ______")


def test_legit_content_never_matches():
    # a printed label with a REAL value stays
    assert not is_student_field_line("Class: 5")
    assert not is_student_field_line("Roll No: 27")
    # fill-in QUESTIONS embed the label mid-sentence — they stay
    assert not is_student_field_line("هن لفظ جو مطلب: ______")
    assert not is_student_field_line("پنهنجو پسنديده مضمون جو نام لکو ______")
    assert not is_student_field_line("Write the name of your city: ______")
    # question text with a blank in the middle stays
    assert not is_student_field_line("شاهه عبداللطيف ڀٽائيءَ جو جنم ______ ۾ ٿيو.")
    assert not is_signature_line("امتحان جو وقت: ٽن ڪلاڪ")


def test_clean_paper_text_drops_junk_keeps_questions():
    text = (
        "ط: _____________________\n"
        "نام: _____________________\n"
        "دستخط: ______________\n"
        "Products Paper RAZA ط: _____________________\n"
        "سوال ۱: سنڌي ٻوليءَ جا ڪل ڪيترا اکر آهن؟\n"
        "سوال ۲: پاڪستان جو گاديءَ جو هنڌ ڪير آهي؟"
    )
    cleaned = clean_paper_text(text)
    assert "ط:" not in cleaned
    assert "نام:" not in cleaned
    assert "دستخط" not in cleaned
    assert "Products Paper RAZA" not in cleaned
    assert "ڪيترا اکر آهن" in cleaned
    assert "گاديءَ جو هنڌ" in cleaned


def test_sanitize_strips_brand_and_fields_from_composed_paper():
    paper = {
        "header": {
            "institution_name_verbatim": "Products Paper RAZA",
            "institution_name_normalized": "Products Paper RAZA",
            "exam_title": "ساليانو امتحان ۲۰۲۶",
            "class_or_grade": "ڏهين",
            "subject_name": "سنڌي",
            "total_marks": 20,
            "examiner_remarks": "Signature: ______",
        },
        "sections": [
            {
                "section_title": "حصو ۱",
                "section_instructions": None,
                "items": [
                    {
                        "question_number": "سوال ۱",
                        "question_text_verbatim": "ط: _____________________\nسنڌي ٻوليءَ جا ڪل ڪيترا اکر آهن؟",
                        "translation_verbatim": "Urdu: سنڌي زبان میں کل کتنا حروف ہیں؟",
                        "assigned_marks": 2,
                    },
                    {
                        "question_number": "سوال ۲",
                        "question_text_verbatim": "نام: ______________",
                        "assigned_marks": 3,
                    },
                ],
            }
        ],
    }
    cleaned, changes = sanitize_generated_paper(paper)
    assert "header_brand_removed" in changes
    assert "header_remarks_removed" in changes
    assert "field_line_stripped" in changes
    assert "junk_item_removed" in changes
    assert cleaned["header"]["institution_name_verbatim"] is None
    assert cleaned["header"]["institution_name_normalized"] is None
    assert cleaned["header"]["examiner_remarks"] is None
    # the junk-only second item vanished and its marks came off the total
    assert len(cleaned["sections"][0]["items"]) == 1
    assert cleaned["header"]["total_marks"] == 17.0
    # the surviving question lost its field line, kept its question
    assert "ط:" not in cleaned["sections"][0]["items"][0]["question_text_verbatim"]
    assert "ڪيترا اکر آهن" in cleaned["sections"][0]["items"][0]["question_text_verbatim"]


def test_sanitize_leaves_a_clean_paper_untouched():
    paper = {
        "header": {
            "exam_title": "Monthly Test",
            "class_or_grade": "Class 5",
            "subject_name": "Sindhi",
            "total_marks": 10,
        },
        "sections": [
            {
                "section_title": "Section A",
                "items": [
                    {
                        "question_number": "Q1",
                        "question_text_verbatim": "Pakistan's national animal is ______.",
                        "options": ["Markhor", "Deer", None, None],
                        "assigned_marks": 5,
                    }
                ],
            }
        ],
    }
    import copy

    before = copy.deepcopy(paper)
    cleaned, changes = sanitize_generated_paper(paper)
    assert changes == []
    assert cleaned == before


def test_render_filter_strips_fields_from_digitized_exports():
    # the export-time guard (is_answer_line) covers the same junk for
    # verbatim digitized papers — student identity never reaches any export
    assert is_answer_line("نام: _____________________")
    assert is_answer_line("ط: _____________________")
    assert is_answer_line("Signature: ______________")
    assert is_answer_line("______________________")
    assert not is_answer_line("سوال ۱: سنڌي ٻوليءَ جا ڪل ڪيترا اکر آهن؟")
    assert not is_answer_line("Class: 5")


def test_engine_prompt_carries_the_clean_paper_law():
    from app.services.compose_engine import SYSTEM_PROMPT

    assert "CLEAN PAPER" in SYSTEM_PROMPT
    assert "no student fields" in SYSTEM_PROMPT
    # the composed-paper schema no longer teaches an institution field
    assert "institution_name_verbatim" not in SYSTEM_PROMPT
    # the diet kept the pinned behaviour anchors
    assert "HARD CAP: 3 pages" in SYSTEM_PROMPT
    assert "Questions ONLY" in SYSTEM_PROMPT


def test_agent_and_author_prompts_carry_the_clean_paper_law():
    from app.services import compose_agent as ca
    from app.services import document_architect as arch

    assert "CLEAN QUESTION PAPERS" in ca.AGENT_SYSTEM_PROMPT
    assert "ط" in ca.AGENT_SYSTEM_PROMPT
    assert "CLEAN QUESTION PAPERS" in arch._author_system_prompt()
    # and the diet kept the pinned anchors on both
    assert "unforgivable" in ca.AGENT_SYSTEM_PROMPT
    assert "ROMAN URDU" in ca.AGENT_SYSTEM_PROMPT
    assert "NO PARTIAL UPDATES" in arch._author_system_prompt()
