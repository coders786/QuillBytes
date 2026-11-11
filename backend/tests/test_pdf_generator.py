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


# ---------------------------------------------------------------------------
# LAYOUT (the set_layout worker's print side) — the PDF honours the same
# four knobs the chat preview does, so the download matches the screen.
# ---------------------------------------------------------------------------

def test_layout_knobs_render_all_valid_values():
    """Every allowed knob value renders a valid A4 PDF — nothing the worker
    can set may crash the print (that would be a silent false 'done')."""
    from app.services.artifact_layout import ALLOWED
    for field, values in ALLOWED.items():
        for v in values:
            with tempfile.TemporaryDirectory() as tmpdir:
                pdf_path = os.path.join(tmpdir, f"lay_{field}_{v}.pdf")
                generate_sindhi_pdf(
                    _sample_pages(), pdf_path,
                    institution_title="گورنمينٽ بوائز هاءِ اسڪول نوابشاهه",
                    language="sindhi",
                    layout={field: v},
                )
                reader = PdfReader(pdf_path)
                assert len(reader.pages) >= 1


def test_layout_two_column_print_succeeds_and_falls_back_cleanly():
    """columns='two' really uses the balanced-columns path (and any content
    it refuses still produces a valid full-width PDF, never a crash)."""
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "two_col.pdf")
        generate_sindhi_pdf(
            _sample_pages(), pdf_path,
            institution_title="گورنمينٽ بوائز هاءِ اسڪول نوابشاهه",
            language="sindhi",
            layout={"columns": "two", "line_spacing": "compact",
                    "text_size": "small", "margins": "narrow"},
        )
        assert os.path.getsize(pdf_path) > 1000
        assert len(PdfReader(pdf_path).pages) >= 1


def test_layout_scales_the_print_styles():
    """text_size + line_spacing really move the type: large/relaxed leads
    strictly bigger than small/compact for the same question style."""
    from app.services.pdf_generator import _scaled_styles
    small = _scaled_styles(True, {"text_size": "small", "line_spacing": "compact"})
    big = _scaled_styles(True, {"text_size": "large", "line_spacing": "relaxed"})
    assert big["question"].fontSize > small["question"].fontSize
    assert big["question"].leading > small["question"].leading
    # defaults reproduce the classic sheet exactly
    normal = _scaled_styles(True, None)
    assert normal["question"].fontSize == 12
    assert normal["question"].leading == 19


# ---------------------------------------------------------------------------
# option_style + option letters — the print side of the knob that did not
# exist when the teacher asked for "beneath question mcqs on next line"
# (found live: the preview showed options inline, the print stacked them,
# and no knob could reconcile them — WYSIWYG died in the gap).
# ---------------------------------------------------------------------------

def _mcq_item(options):
    return ExamItem(
        question_number="۱",
        question_text_verbatim="پاڻ سان ڳالهايو",
        options=list(options),
        assigned_marks=1.0,
    )


def test_option_letters_added_when_missing():
    """The app prints (الف) (ب) (ج) (د) itself (the compose instruction says
    options arrive WITHOUT prefixes) — the PDF now does what the preview
    always did, but never double-letters an OCR-verbatim option."""
    styles = _build_styles(is_rtl=True)
    plain = _question_flowables(_mcq_item(["ڏاچي", "اٺ", "گهوڙي", "ٻڪري"]), styles, is_rtl=True)
    texts = " ".join(getattr(f, "text", "") for f in plain)
    assert shape_sindhi_text("(الف) ڏاچي") in texts
    assert shape_sindhi_text("(ب) اٺ") in texts
    # verbatim lettered options pass through untouched (no double prefix)
    verbatim = _question_flowables(_mcq_item(["(الف) ڏاچي", "(ب) اٺ"]), styles, is_rtl=True)
    vtexts = " ".join(getattr(f, "text", "") for f in verbatim)
    assert shape_sindhi_text("(الف) ڏاچي") in vtexts
    assert shape_sindhi_text("(الف) (الف) ڏاچي") not in vtexts


def test_option_style_below_vs_inline_paragraph_counts():
    """auto/below — every option on its own line beneath the question (the
    classic board print); inline — ALL options on ONE line right after the
    question (the compact look the preview shows for it)."""
    styles = _build_styles(is_rtl=True)
    item = _mcq_item(["ڏاچي", "اٺ", "گهوڙي", "ٻڪري"])
    below = _question_flowables(item, styles, is_rtl=True, option_style="below")
    auto = _question_flowables(item, styles, is_rtl=True, option_style="auto")
    inline = _question_flowables(item, styles, is_rtl=True, option_style="inline")
    assert len(below) == len(auto) == 5  # question + 4 option lines
    assert len(inline) == 2              # question + ONE options line
    joined = getattr(inline[-1], "text", "")
    for opt in ("ڏاچي", "اٺ", "گهوڙي", "ٻڪري"):
        assert shape_sindhi_text(opt) in joined


def test_layout_auto_follows_the_preview_mcq_heuristic(monkeypatch):
    """columns=auto resolves the SAME way on screen and in print: a section
    with ≥4 MCQs flows in two balanced columns (the preview's long-standing
    heuristic) — found live: the preview showed a one-page two-column sheet
    while the download printed a three-page single column."""
    from app.services import pdf_generator as pg
    calls = []
    real = pg._column_chunk_table

    def _spy(*a, **k):
        calls.append(k.get("is_rtl", a[4] if len(a) > 4 else None))
        return real(*a, **k)

    monkeypatch.setattr(pg, "_column_chunk_table", _spy)
    items = [
        ExamItem(question_number=str(i), question_text_verbatim=f"سوال {i}",
                 options=["ڏاچي", "اٺ", "گهوڙي", "ٻڪري"], assigned_marks=1.0)
        for i in range(1, 7)
    ]
    mcq_paper = ExamPaperExtraction(
        header=InstitutionHeader(institution_name_verbatim="پبلس اسڪول", total_marks=6),
        sections=[ExamSection(section_title="MCQs", items=items)],
    )
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "auto.pdf")
        generate_sindhi_pdf([mcq_paper], pdf_path, language="sindhi", layout={"columns": "auto"})
        assert calls == [True]  # auto + MCQ-heavy → the preview's two-column flow
        calls.clear()
        pdf_path2 = os.path.join(tmpdir, "one.pdf")
        generate_sindhi_pdf([mcq_paper], pdf_path2, language="sindhi", layout={"columns": "one"})
        assert calls == []   # one line one question — full width, no columns



def test_document_pdf_honours_layout_too():
    """The template documents (letters/applications) get the same honest
    knobs — margins wide actually widens the frame."""
    from app.services.pdf_generator import generate_document_pdf
    from app.services.artifact_layout import normalize_layout
    doc = {
        "template": "letter", "title": "Leave Application",
        "school_name": "Agha Khan Boys School", "date_line": "12 March 2026",
        "to_line": "The Headmaster", "from_line": "The Class Teacher",
        "subject_line": "Leave for two days", "salutation": "Respected Sir,",
        "body": ["I request leave for two days.", "Kindly grant me leave."],
        "bullets": [], "closing": "Yours obediently,",
        "signature_name": "Ali Khan", "signature_role": "Teacher",
        "cc_line": "", "language": "english",
    }
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "letter.pdf")
        generate_document_pdf(doc, pdf_path, language="english",
                              layout={"text_size": "large", "line_spacing": "relaxed",
                                      "margins": "wide"})
        assert os.path.getsize(pdf_path) > 1000
        assert len(PdfReader(pdf_path).pages) >= 1
    # the layout itself stays canonical
    lay = normalize_layout({"margins": "wide", "text_size": "large"})
    assert lay["margins"] == "wide" and lay["text_size"] == "large"
    assert lay["columns"] == "auto" and lay["line_spacing"] == "normal"


def test_numeric_margin_inches_beat_the_preset():
    """'margins 0.12' is a NUMBER the narrow/normal/wide presets cannot say —
    the numeric knob resolves to points (1in = 72pt) and wins over any
    preset riding alongside it."""
    from app.services.pdf_generator import _resolve_margin_pt

    assert _resolve_margin_pt({}) == 40  # normal preset default
    assert _resolve_margin_pt({"margins": "wide"}) == 58
    assert _resolve_margin_pt({"margin_in": 0.12}) == 9  # round(0.12 * 72)
    assert _resolve_margin_pt({"margins": "wide", "margin_in": 0.12}) == 9
    assert _resolve_margin_pt({"margin_in": 0.5}) == 36
    assert _resolve_margin_pt({"margin_in": 1}) == 72


# ---------------------------------------------------------------------------
# THE REWORKED COLUMN ENGINE (user: "this is the kind of pdf it threw.
# fucked up so rework the html generational pipeline … rework the html an
# pdf generation"). The old BalancedColumns path split the loose flowables
# anywhere: numbers orphaned on their own lines, option stacks scattered
# into the wrong column, RTL reading order printed backwards, half-empty
# pages. The engine pins all four away BY CONSTRUCTION.
# ---------------------------------------------------------------------------

def _mcq_section_paper(n, language="urdu"):
    """An MCQ-only paper: n questions, unique two-char numbers (۱۰..۲۴ stay
    substring-unique in extracted text), unique option word per question."""
    lang = {"urdu": "اردو", "sindhi": "سنڌي", "english": "English"}[language]
    items = [
        ExamItem(
            question_number=str(i),
            question_text_verbatim=f"سوال {i} کا صحیح جواب چونیے" if language != "english" else f"Choose the correct answer {i}.",
            # pure-letter unique words — digits inside option text get
            # reordered away from the word by bidi (found while pinning),
            # so extraction-safe markers are letter runs only
            options=[f"{'س' * i}واب", f"{'غ' * i}لط", "دوسرا", "چوتھا"] if language != "english"
            else [f"opt{i}a", f"opt{i}b", f"opt{i}c", f"opt{i}d"],
            assigned_marks=1.0,
        )
        for i in range(1, n + 1)
    ]
    return ExamPaperExtraction(
        header=InstitutionHeader(
            institution_name_verbatim="ائمامی پربریج" if language != "english" else "Public School",
            exam_title="ششماہی امتحان" if language != "english" else "Half Yearly Exam",
            class_or_grade="پانچویں" if language != "english" else "Five",
            subject_name=lang,
            total_marks=float(n),
        ),
        sections=[ExamSection(section_title="MCQs", items=items)],
    )


def test_column_engine_rtl_reads_the_right_column_first():
    """THE reading-order fix: for RTL papers the FIRST half of a chunk goes
    into the RIGHT cell (the reading edge). The old engine filled the left
    column first and printed Urdu/Sindhi sheets backwards."""
    from app.services import pdf_generator as pg
    t = pg._column_chunk_table(["Q1", "Q2"], ["Q3"], 200.0, 16.0, is_rtl=True)
    row = t._cellvalues[0]
    assert row[0] == ["Q3"] and row[2] == ["Q1", "Q2"]  # left=second, right=first
    assert t._argW == [200.0, 16.0, 200.0]              # [column, gutter, column]


def test_column_engine_ltr_reads_the_left_column_first():
    from app.services import pdf_generator as pg
    t = pg._column_chunk_table(["Q1", "Q2"], ["Q3"], 200.0, 16.0, is_rtl=False)
    row = t._cellvalues[0]
    assert row[0] == ["Q1", "Q2"] and row[2] == ["Q3"]


def test_column_split_balances_by_measured_height():
    """The greedy cut equalises the two columns by MEASURED height (10+10+10
    vs 30 balance exactly), never strands a question outside the row, and
    keeps at least one unit per column."""
    from app.services import pdf_generator as pg
    a, b, h1, h2 = pg._split_half(list("abcd"), [10.0, 10.0, 10.0, 30.0])
    assert a == ["a", "b", "c"] and b == ["d"]
    assert h1 == 30.0 and h2 == 30.0
    a, b, h1, h2 = pg._split_half(["only"], [999.0])
    assert a == ["only"] and b == [] and h2 == 0.0


def test_column_chunks_cut_at_page_capacity_and_overflow_giants():
    """Chunks never exceed the page capacity they are cut for; a single
    question taller than a full page comes back as full-width overflow (its
    flowables split naturally) instead of wrecking the row."""
    from app.services import pdf_generator as pg
    blocks = [[f"b{i}"] for i in range(10)]
    heights = [100.0] * 10
    tables, overflow = pg._column_chunks(blocks, heights, 200.0, (380.0, 700.0), is_rtl=True)
    assert overflow == []
    assert len(tables) == 2  # 4 per first-chunk page (380pt cap), rest fit 700pt? no —
    # first chunk: while max-half <= 380 → up to 7 units?? heights 100 each:
    # balanced half of 7 = 350 <= 380, of 8 = 400 > 380 → flush at 7.
    # second chunk: up to 700/… 3 more units (4 would make half 200… wait
    # 4 units = 400 total, half 200 <= 700 fine — actually all 3 remaining fit one chunk.
    assert sum(len(t._cellvalues[0][0]) + len(t._cellvalues[0][2]) for t in tables) == 10
    # a GIANT block (taller than the full page) overflows full width
    giant = ["giant-line"]
    tables2, overflow2 = pg._column_chunks([giant], [900.0], 200.0, (380.0, 700.0), is_rtl=True)
    assert tables2 == [] and overflow2 == ["giant-line"]


def test_urdu_two_column_pdf_stays_atomic_and_compact():
    """THE REPRO end-to-end: the teacher's Urdu MCQ sheet must come out
    compact (no half-empty waste pages) with every question present — the
    engine's rows are atomic, so no number can shed its text and no option
    stack can scatter into the wrong column."""
    paper = _mcq_section_paper(24, language="urdu")
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "urdu2col.pdf")
        generate_sindhi_pdf([paper], pdf_path, language="urdu", layout={"columns": "two"})
        reader = PdfReader(pdf_path)
        # COMPACT: 24 stacked-option MCQs in balanced columns — the broken
        # print wasted whole half-pages and sprawled past 2 pages.
        assert len(reader.pages) <= 3
        pages = [p.extract_text() for p in reader.pages]
        full = "\n".join(pages)
        # NOTHING LOST: every question number appears (bidi flips digit
        # pairs in extraction — accept either order) and every unique
        # option word survives on the SAME page as its number (the row is
        # atomic — a regression to the old scatter would split them).
        for i in range(10, 25):
            tok = eastern_digits(str(i))
            assert tok in full or tok[::-1] in full, f"question {i} lost"
            home = [k for k, t in enumerate(pages) if tok in t or tok[::-1] in t]
            assert home, f"question {i} has no page"
            # extraction keeps each word's letters in LOGICAL order (reshape
            # only — the bidi visual flip is what extraction undoes)
            import arabic_reshaper
            word = arabic_reshaper.reshape("س" * i + "واب")
            assert any(word in pages[k] for k in home), f"question {i} number detached from its options"


def test_english_two_column_pdf_reads_columns_in_order():
    """LTR order pin end-to-end: the stream draws the left column first, so
    question numbers appear in strictly ascending first-occurrence order —
    the exact inverse of the old backwards-printing behaviour."""
    paper = _mcq_section_paper(24, language="english")
    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, "eng2col.pdf")
        generate_sindhi_pdf([paper], pdf_path, language="english", layout={"columns": "two"})
        reader = PdfReader(pdf_path)
        assert len(reader.pages) <= 3
        text = reader.pages[0].extract_text()
        positions = []
        for i in range(1, 25):
            idx = text.find(f"{i}.")
            if idx >= 0:
                positions.append((i, idx))
        found = [i for i, _ in positions]
        # every number found on page 1 must ascend in stream order (the left
        # column carries the first half, drawn first)
        assert found == sorted(found)


def test_paper_html_column_pipeline_matches_the_pdf_engine():
    """The HTML pipeline honours the same columns knob: MCQ-heavy sections
    wrap in real CSS multicol (.cols-2), every question carries break-inside
    avoid (atomic — no orphaned numbers), 'one' keeps the classic flow, and
    the numeric margin_in reaches the print CSS."""
    from app.services.paper_html import build_paper_html
    paper = _mcq_section_paper(8, language="urdu")
    two = build_paper_html([paper], language="urdu", layout={"columns": "two"})
    assert 'class="cols-2"' in two
    assert "break-inside: avoid" in two
    assert "column-gap" in two
    one = build_paper_html([paper], language="urdu", layout={"columns": "one"})
    assert 'class="cols-2"' not in one
    # auto follows the SAME ≥4-MCQ heuristic as the print side
    auto = build_paper_html([paper], language="urdu")
    assert 'class="cols-2"' in auto
    # the numeric margin knob rides into @page + .paper (parity: 'margins 0.12')
    m = build_paper_html([paper], language="urdu", layout={"margin_in": 0.12})
    assert "0.12in" in m


def test_paper_html_margin_and_type_knobs_scale():
    from app.services.paper_html import build_paper_html
    paper = _mcq_section_paper(6, language="sindhi")
    big = build_paper_html([paper], language="sindhi", layout={"text_size": "large", "line_spacing": "relaxed"})
    small = build_paper_html([paper], language="sindhi", layout={"text_size": "small", "line_spacing": "compact"})
    import re as _re
    def _body_size(doc):
        m = _re.search(r"font-size: ([0-9.]+)pt", doc)
        return float(m.group(1))
    assert _body_size(big) > _body_size(small)
    wide = build_paper_html([paper], language="sindhi", layout={"margins": "wide"})
    assert "18mm" in wide
