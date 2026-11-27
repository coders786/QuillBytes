"""Exam-paper PDF generator — board-style A4 question papers.

Style adopted from the user-supplied Class-10 Sindhi sample paper:

    ۷۸۶                                        ← bismillah numeral, centered
    سر آغا خان بوائز سيڪنڊري اسڪول               ← school, bold, centered, large
    ششماهي امتحان، سال ۲۰۲۵ع تا ۲۰۲۶ع           ← exam title + session, bold
    ڪلاس: ڏهن    پرچو: سنڌي    ڪل مارڪون: ۷۵     ← class / paper / total marks
    ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━    ← thick rule
    حصو الف: گھڻ چونڊائتا سوال                  ← section heading, centered bold
    سوال ۱: هيٺ ڏنل سوالن مان ... )۱۵ مارڪون(   ← instruction, centered bold
    ۱. پاڻ سڳورن صلى الله عليه وسلم ...          ← numbered question, RTL
    )الف( ڏاچي )ب( اٺ )ج( گهوڙي                  ← option lines
    ── footer: school | صفحو X از Y ──           ← every page, centered

QUESTIONS ONLY (user mandate): student answers, solved/correct-answer boxes,
awarded/obtained marks, examiner remarks and alternative OCR readings are
NEVER rendered — shared guards live in services/paper_rules.py. English
papers render LTR with Western digits; Sindhi/Urdu render shaped RTL with
Eastern numerals and the ۷۸۶ bismillah numeral.
"""

import os
import re
from html import escape
from typing import List, Optional, Tuple

from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_RIGHT, TA_CENTER, TA_LEFT
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    KeepTogether, HRFlowable,
)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily

import arabic_reshaper
from bidi.algorithm import get_display

from app.schemas.extraction import ExamPaperExtraction
from app.services.artifact_layout import normalize_layout
from app.services.paper_rules import (
    eastern_digits, is_answer_line, is_or_line, looks_like_option_line,
    strip_check_marks,
)

FONT_NAME = "QuillBytesSindhi"
FONT_NAME_BOLD = "QuillBytesSindhi-Bold"

# LAYOUT KNOBS (the set_layout worker's print side — user mandate: the
# teacher asked to change "the lines and layout of the page" and the chat
# claimed it while the PDF could not. Both renderers now honour the same
# five knobs. Values are the artifact_layout tokens.)
_MARGIN_PT = {"narrow": 20, "normal": 40, "wide": 58}
_TEXT_SCALE = {"small": 0.9, "normal": 1.0, "large": 1.14}
_GAP_SCALE = {"compact": 0.55, "normal": 1.0, "relaxed": 1.7}

# THE COLUMN ENGINE's tuning: the gutter between the two print columns and
# the safety slack subtracted when estimating how much a page can hold.
_COL_GAP_PT = 16.0
_PAGE_SLACK_PT = 12.0


def _resolve_margin_pt(layout: Optional[dict]) -> int:
    """The page margin in POINTS. The numeric `margin_in` knob (inches — the
    conversational-edit overhaul: 'margins 0.12' is a NUMBER the
    narrow/normal/wide presets cannot say) wins over any preset riding
    alongside it; 1in = 72pt, clamped to a printable band. Absent/invalid →
    the preset token resolves as before."""
    lay = normalize_layout(layout)
    mi = lay.get("margin_in")
    if mi is not None:
        try:
            pt = int(round(float(mi) * 72))
            return max(6, min(160, pt))
        except (TypeError, ValueError):
            pass
    return _MARGIN_PT.get(lay.get("margins") or "normal", 40)

# Option letters — the app prints (الف) (ب) (ج) (د) itself (the compose
# instruction says options arrive WITHOUT prefixes; the preview has always
# added them). The PDF does the same now, only when the option does not
# already carry a marker (OCR-verbatim options often arrive with their own).
_RTL_OPT_LETTERS = ("الف", "ب", "ج", "د")
_LTR_OPT_LETTERS = ("A", "B", "C", "D")
_HAS_OPT_MARKER = re.compile(r"^[A-Za-z0-9٠-٩۰-۹]\s*[.)،:]")

# Candidate fonts, in priority order. Amiri MUST come first: SIL Lateef maps
# ZERO Arabic Presentation Forms (fontTools-verified), so reshaped cursive
# Sindhi renders as .notdef tofu boxes with it. Amiri carries the full
# Presentation Forms-B block (140 glyphs) + Arabic Supplement (611) and full
# Sindhi letter coverage (ڪ ڊ ڏ ڌ ٺ ٽ ڀ پ ھ). Amiri-Bold gives real bold
# for the header block and section headings. Bundle dir (backend/app/assets)
# serves the serverless deploy where repo-root assets/ is not uploaded.
_HERE = os.path.dirname(os.path.abspath(__file__))
_BUNDLE_FONT_DIR = os.path.abspath(os.path.join(_HERE, "..", "assets"))
_REPO_FONT_DIR = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "assets", "fonts"))
FONT_CANDIDATES = [
    os.path.join(_BUNDLE_FONT_DIR, "Amiri-Regular.ttf"),
    os.path.join(_REPO_FONT_DIR, "Amiri-Regular.ttf"),
    os.path.join(_BUNDLE_FONT_DIR, "Lateef-Regular.ttf"),
    os.path.join(_REPO_FONT_DIR, "Lateef-Regular.ttf"),
]
BOLD_FONT_CANDIDATES = [
    os.path.join(_BUNDLE_FONT_DIR, "Amiri-Bold.ttf"),
    os.path.join(_REPO_FONT_DIR, "Amiri-Bold.ttf"),
]

_font_registered = False


def ensure_sindhi_font_registered():
    """Register the regular + bold faces once. When the bold file is missing
    the family maps bold→regular so <b> markup can never crash a render."""
    global _font_registered
    if not _font_registered:
        regular = None
        for _cand in FONT_CANDIDATES:
            if os.path.exists(_cand):
                try:
                    pdfmetrics.registerFont(TTFont(FONT_NAME, _cand))
                    regular = _cand
                    _font_registered = True
                    break
                except Exception:
                    continue
        if regular is None:
            win_arial = "C:/Windows/Fonts/arial.ttf"
            if os.path.exists(win_arial):
                pdfmetrics.registerFont(TTFont(FONT_NAME, win_arial))
                _font_registered = True
        bold = None
        for _cand in BOLD_FONT_CANDIDATES:
            if os.path.exists(_cand):
                try:
                    pdfmetrics.registerFont(TTFont(FONT_NAME_BOLD, _cand))
                    bold = FONT_NAME_BOLD
                    break
                except Exception:
                    continue
        registerFontFamily(
            FONT_NAME,
            normal=FONT_NAME,
            bold=bold or FONT_NAME,
            italic=FONT_NAME,
            boldItalic=bold or FONT_NAME,
        )


def is_rtl_text(text: str) -> bool:
    """Checks if string contains Arabic/Sindhi/Persian characters."""
    if not text:
        return False
    return bool(re.search(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]", text))


def shape_sindhi_text(text: Optional[str]) -> str:
    """Cursive glyph reshaping + bidi so RTL text renders joined right-to-left.
    Input is escaped first so a stray '<' in handwriting can never open markup."""
    if not text:
        return ""
    str_val = escape(str(text))
    if is_rtl_text(str_val):
        return get_display(arabic_reshaper.reshape(str_val))
    return str_val


# --- language-specific paper labels ----------------------------------------
_LABELS = {
    "sindhi": {
        "bismillah": "۷۸۶", "klass": "ڪلاس", "paper": "پرچو", "total": "ڪل مارڪون",
        "page": "صفحو", "of": "از", "fallback_school": "امتحاني پرچو",
        "fallback_exam": "ساليانو امتحان",
    },
    "urdu": {
        "bismillah": "۷۸۶", "klass": "جماعت", "paper": "پرچہ", "total": "کل نمبر",
        "page": "صفحہ", "of": "از", "fallback_school": "امتحانی پرچہ",
        "fallback_exam": "سالانہ امتحان",
    },
    "english": {
        "bismillah": "786", "klass": "Class", "paper": "Paper", "total": "Total Marks",
        "page": "Page", "of": "of", "fallback_school": "Question Paper",
        "fallback_exam": "Annual Examination",
    },
}
GAP = "\u00a0\u00a0\u00a0\u00a0"  # non-breaking gaps between meta segments


def _mk_style(name, size, leading, align, *, bold=False, color="#111111", space_before=0, space_after=0):
    return ParagraphStyle(
        name=name,
        fontName=FONT_NAME_BOLD if bold else FONT_NAME,
        fontSize=size,
        leading=leading,
        alignment=align,
        textColor=colors.HexColor(color),
        spaceBefore=space_before,
        spaceAfter=space_after,
    )


def _scaled_styles(is_rtl: bool, layout: Optional[dict] = None):
    """The paper styles under the artifact's layout: text_size scales every
    font size + leading, line_spacing scales the breathing room."""
    lay = normalize_layout(layout)
    size_f = _TEXT_SCALE[lay["text_size"]]
    gap_f = _GAP_SCALE[lay["line_spacing"]]

    def _mk(name, size, leading, align, *, bold=False, color="#111111", space_before=0, space_after=0):
        return _mk_style(name, round(size * size_f, 1), round(leading * size_f * (1 + (gap_f - 1) * 0.5), 1),
                         align, bold=bold, color=color,
                         space_before=round(space_before * gap_f, 1),
                         space_after=round(space_after * gap_f, 1))

    body_align = TA_RIGHT if is_rtl else TA_LEFT
    return {
        "bismillah": _mk("PapBismillah", 12, 16, TA_CENTER, bold=True, space_after=2),
        "school": _mk("PapSchool", 16, 22, TA_CENTER, bold=True),
        "exam": _mk("PapExam", 12.5, 18, TA_CENTER, bold=True, space_after=2),
        "meta": _mk("PapMeta", 11.5, 16, TA_CENTER, color="#222222", space_after=6),
        "section": _mk("PapSection", 13.5, 19, TA_CENTER, bold=True, space_before=8, space_after=3),
        "instruction": _mk("PapInstruction", 11.5, 17, TA_CENTER, bold=True, space_after=3),
        "question": _mk("PapQuestion", 12, 19, body_align, space_after=2),
        "option": _mk("PapOption", 11.5, 17, body_align, color="#1a1a1a", space_after=1),
        "translation": _mk("PapTranslation", 10.5, 15, body_align, color="#5f6368", space_after=2),
        "or_line": _mk("PapOr", 12, 18, TA_CENTER, bold=True, space_before=4, space_after=4),
        "cell": _mk("PapCell", 10, 14, body_align),
    }


def _build_styles(is_rtl: bool):
    body_align = TA_RIGHT if is_rtl else TA_LEFT
    return {
        "bismillah": _mk_style("PapBismillah", 12, 16, TA_CENTER, bold=True, space_after=2),
        "school": _mk_style("PapSchool", 16, 22, TA_CENTER, bold=True),
        "exam": _mk_style("PapExam", 12.5, 18, TA_CENTER, bold=True, space_after=2),
        "meta": _mk_style("PapMeta", 11.5, 16, TA_CENTER, color="#222222", space_after=6),
        "section": _mk_style("PapSection", 13.5, 19, TA_CENTER, bold=True, space_before=8, space_after=3),
        "instruction": _mk_style("PapInstruction", 11.5, 17, TA_CENTER, bold=True, space_after=3),
        "question": _mk_style("PapQuestion", 12, 19, body_align, space_after=2),
        "option": _mk_style("PapOption", 11.5, 17, body_align, color="#1a1a1a", space_after=1),
        "translation": _mk_style("PapTranslation", 10.5, 15, body_align, color="#5f6368", space_after=2),
        "or_line": _mk_style("PapOr", 12, 18, TA_CENTER, bold=True, space_before=4, space_after=4),
        "cell": _mk_style("PapCell", 10, 14, body_align),
    }


def _number_prefix(qnum: Optional[str]) -> str:
    """Logical-order prefix for a question line. Pure numerals become Eastern
    digits + '. ' (matches the sample's ۱. / .۱ rendering); 'سوال ۱'-style
    numbers join with ': '; anything else passes through as-is."""
    q = str(qnum or "").strip()
    if not q or is_or_line(q):
        return ""
    if re.fullmatch(r"[0-9٠-٩۰-۹]+[.):]?", q):
        return eastern_digits(re.sub(r"[.):]$", "", q)) + ". "
    if re.match(r"^(?:سوال|سؤال|question|q)\b", q, re.IGNORECASE):
        return q if q.endswith((":", "：")) else q + ": "
    return q + " "


def _lettered_options(options: List[str], is_rtl: bool) -> List[str]:
    """The printable option strings — (الف)/(A) prefixes added ONLY when the
    option does not already carry a marker (matches the preview exactly)."""
    letters = _RTL_OPT_LETTERS if is_rtl else _LTR_OPT_LETTERS
    out: List[str] = []
    for i, opt in enumerate(options):
        o = str(opt or "").strip()
        if not o:
            continue
        if looks_like_option_line(o) or _HAS_OPT_MARKER.match(o):
            out.append(o)
        else:
            out.append(f"({letters[i % 4]}) {o}")
    return out


def _question_flowables(
    item, styles, is_rtl, option_style: str = "auto"
) -> List:
    """One exam item → question line(s) + option lines + gray translation.
    Any answer-shaped line is dropped here too (defense in depth).

    option_style (the set_layout knob):
    - "auto"/"below" — each option on its own line beneath the question
      (the classic board print flow, the PDF's long-standing look),
    - "inline" — all options on ONE line right after the question (the
      compact print-economy look the preview shows for it).
    """
    shape = shape_sindhi_text if is_rtl else (lambda s: escape(str(s or "")))
    raw = strip_check_marks(item.question_text_verbatim or "")
    if not raw:
        return []

    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    clean_options = [strip_check_marks(o) for o in (item.options or []) if strip_check_marks(o)]
    if clean_options:
        # options live in their own field — never render them twice
        lines = [ln for ln in lines if not looks_like_option_line(ln)]
    provided_options = _lettered_options(clean_options, is_rtl)

    prefix = _number_prefix(item.question_number)
    flow: List = []
    for idx, ln in enumerate(lines):
        if is_answer_line(ln):
            continue
        txt = (prefix + ln) if (idx == 0 and prefix) else ln
        flow.append(Paragraph(shape(txt), styles["question"]))

    if option_style == "inline" and provided_options:
        # ONE line carrying every option — shaped as a whole (like the meta
        # line) so the bidi order matches the browser: first option at the
        # reading edge in RTL, natural left-to-right order in English.
        printable = [o for o in provided_options if not is_answer_line(o)]
        if printable:
            flow.append(Paragraph(shape("   ".join(printable)), styles["option"]))
    else:
        for opt in provided_options:
            if not is_answer_line(opt):
                flow.append(Paragraph(shape(opt), styles["option"]))

    tv = strip_check_marks(item.translation_verbatim or "").strip()
    if tv and not is_answer_line(tv):
        flow.append(Paragraph(shape(tv), styles["translation"]))

    return flow


def _meta_table_flowables(tbl, styles, is_rtl) -> List:
    """Marks/rubric tables — part of the question layer (grammar grids etc.),
    rendered as a clean black-bordered exam table like the sample's سوال ۴."""
    shape = shape_sindhi_text if is_rtl else (lambda s: escape(str(s or "")))
    cells: List[List[Paragraph]] = []
    if tbl.headers:
        cells.append([Paragraph(f"<b>{shape(h)}</b>", styles["cell"]) for h in tbl.headers])
    for row in tbl.rows:
        cells.append([Paragraph(shape(c.text_verbatim), styles["cell"]) for c in row])
    if not cells:
        return []
    num_cols = max(len(r) for r in cells)
    col_w = 515.0 / max(1, num_cols)
    grid = Table(cells, colWidths=[col_w] * num_cols, hAlign="CENTER")
    grid.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#111111")),
        ("INNERGRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#111111")),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    out: List = [Spacer(1, 4), grid, Spacer(1, 8)]
    if tbl.table_title:
        out.insert(0, Paragraph(shape(tbl.table_title), styles["instruction"]))
    return out


# ---------------------------------------------------------------------------
# THE COLUMN ENGINE (the two-column print, reworked from the ground up).
#
# Found live in production (the teacher's Urdu MCQ sheet): ReportLab's
# BalancedColumns treated EVERY question line and option as a loose
# flowable and split the stream anywhere — question numbers orphaned on
# their own lines ("۔12" under the text), option stacks scattered into the
# wrong column, and RTL reading order printed BACKWARDS (it always fills
# the left column first, but Sindhi/Urdu read the right column first).
#
# This engine fixes all three by construction:
# 1. ATOMIC — a question block (number + text + options + translation) is
#    one unit; chunks are page-sized Tables whose single row NEVER splits,
#    so a question can never shed its number or scatter its options.
# 2. MEASURED — every block is measured at column width; chunks are cut at
#    page capacity, so sheets stay compact instead of wasting half pages.
# 3. RTL-CORRECT — the first half goes into the RIGHT cell for RTL papers
#    (the reading edge), the left cell for LTR.
# ---------------------------------------------------------------------------


def _flowables_height(flows: List, width: float) -> float:
    """Measured drawn height of a flowable list laid out at `width` — the
    column engine's measuring stick. Frames collapse adjacent space (the
    gap between neighbours is max(spaceAfter(prev), spaceBefore(next))),
    and the measurement must match, or chunks overflow their page."""
    total = 0.0
    prev_after = 0.0
    for f in flows:
        try:
            _, h = f.wrap(width, 100000.0)
        except Exception:  # noqa: BLE001 — an unmeasurable flowable costs 0
            h = 0.0
        try:
            sb = f.getSpaceBefore() or 0
        except Exception:  # noqa: BLE001
            sb = 0
        try:
            sa = f.getSpaceAfter() or 0
        except Exception:  # noqa: BLE001
            sa = 0
        total += max(float(prev_after), float(sb)) + float(h)
        prev_after = sa
    return total


def _split_half(units: List, heights: List[float]) -> Tuple[List, List, float, float]:
    """Greedy height-balanced cut of one page-chunk into its two columns.
    Returns (first, second, h1, h2) — `first` reads FIRST. Never empty on
    both sides while more than one unit exists (at least one unit per
    column, so a cut can never strand a question outside the row)."""
    n = len(units)
    if n <= 1:
        return list(units), [], float(sum(heights)), 0.0
    total = float(sum(heights))
    acc = 0.0
    cut = n - 1
    for i, h in enumerate(heights):
        acc += float(h)
        if acc >= total / 2.0:
            cut = i + 1
            break
    cut = min(max(cut, 1), n - 1)
    h1 = float(sum(heights[:cut]))
    return list(units[:cut]), list(units[cut:]), h1, total - h1


def _column_chunk_table(first: List, second: List, col_w: float, gap_w: float,
                        is_rtl: bool) -> Table:
    """One page-chunk as a single-row Table [column, gutter, column]. A
    Table row never splits mid-cell, so every question in it stays WHOLE —
    its number, text, options and translation land together or not at all.
    RTL: the FIRST half goes in the RIGHT cell (read first); LTR: the left."""
    left = second if is_rtl else first
    right = first if is_rtl else second
    t = Table([[left, "", right]], colWidths=[col_w, gap_w, col_w], hAlign="CENTER")
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    return t


def _column_chunks(
    blocks: List[List],
    heights: List[float],
    col_w: float,
    caps: Tuple[float, float],
    is_rtl: bool,
) -> Tuple[List, List]:
    """Cut the atomic question blocks into page-sized balanced chunks.
    Returns (chunk_tables, overflow_flowables). `caps` is
    (first_page_capacity, full_page_capacity): the first chunk shares its
    page with the paper header + section head, later pages hold columns
    only. A single block taller than even a full page's column area can
    never sit in a column — it comes back as overflow to print full width
    (its flowables split across pages naturally, like the one-column flow).
    """
    first_cap, full_cap = caps
    tables: List = []
    overflow: List = []
    cur: List[Tuple[List, float]] = []
    cap = max(float(first_cap), 60.0)

    def _flush() -> None:
        nonlocal cur, cap
        if cur:
            units = [b for b, _ in cur]
            hs = [h for _, h in cur]
            a, b, _, _ = _split_half(units, hs)
            tables.append(_column_chunk_table(a, b, col_w, _COL_GAP_PT, is_rtl))
        cur = []
        cap = max(float(full_cap), 60.0)

    for blk, h in zip(blocks, heights):
        if h > full_cap:
            overflow.extend(blk)
            continue
        if cur:
            trial_hs = [x[1] for x in cur] + [h]
            _, _, ha, hb = _split_half([x[0] for x in cur] + [blk], trial_hs)
            if max(ha, hb) > cap:
                _flush()
        cur.append((blk, h))
    _flush()
    return tables, overflow


def _numbered_canvas_factory(footer_fmt, is_rtl: bool):
    """Two-pass canvas: after pagination every page gets the printed footer
    '{school} | page x of y' — exactly like the sample's صفحو X از Y line."""

    class _NumberedCanvas(pdfcanvas.Canvas):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._saved_page_states = []

        def showPage(self):
            self._saved_page_states.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self._saved_page_states)
            for state in self._saved_page_states:
                self.__dict__.update(state)
                self._draw_footer(total)
                pdfcanvas.Canvas.showPage(self)
            pdfcanvas.Canvas.save(self)

        def _draw_footer(self, total: int):
            page_no = getattr(self, "_pageNumber", 1)
            raw = footer_fmt(page_no, total)
            if not raw:
                return
            txt = shape_sindhi_text(raw) if is_rtl else str(raw)
            self.saveState()
            self.setFont(FONT_NAME, 8.5)
            self.setFillColor(colors.HexColor("#444444"))
            self.drawCentredString(A4[0] / 2.0, 22, txt)
            self.restoreState()

    return _NumberedCanvas


def generate_sindhi_pdf(
    extractions: List[ExamPaperExtraction],
    output_path: str,
    institution_title: Optional[str] = None,
    language: str = "sindhi",
    layout: Optional[dict] = None,
) -> str:
    """Generates the publication-grade board-style A4 question paper PDF from
    approved extraction data. Continuous flow (one document, numbered pages),
    questions only — answers are structurally impossible to render.

    LAYOUT (the set_layout worker's knobs, honoured for real):
    - margins: narrow / normal / wide page margins
    - text_size: small / normal / large — scales every font + leading
    - line_spacing: compact / normal / relaxed — scales leading + gaps
    - columns: "two" renders MCQ/short sections in two balanced columns
      (the reworked column engine: atomic question blocks, measured page
      chunks, RTL reads the right column first); "one" forces full width;
      "auto" keeps the classic single-column print flow unless a section
      is MCQ-heavy (≥4 MCQs — the preview's heuristic).
    """
    ensure_sindhi_font_registered()
    lay = normalize_layout(layout)
    lang = language if language in _LABELS else "sindhi"
    lbl = _LABELS[lang]
    is_rtl = lang in ("sindhi", "urdu")

    margin = _resolve_margin_pt(lay)
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        rightMargin=margin,
        leftMargin=margin,
        topMargin=max(30, margin - 10),
        bottomMargin=56,  # clears the printed page footer
    )
    styles = _scaled_styles(is_rtl, lay)
    gap_f = _GAP_SCALE[lay["line_spacing"]]
    item_gap = round(5 * gap_f)

    first = extractions[0] if extractions else None
    hdr = first.header if first else None

    school = (institution_title or (hdr.institution_name_normalized if hdr else None)
              or (hdr.institution_name_verbatim if hdr else None) or lbl["fallback_school"]).strip()
    exam_bits = [b.strip() for b in [(hdr.exam_title if hdr else None) or lbl["fallback_exam"],
                                     (hdr.date_or_session if hdr else None) or ""] if b and b.strip()]
    joiner = "، " if is_rtl else ", "
    exam_line = joiner.join(exam_bits)

    meta_bits = []
    if hdr:
        if hdr.class_or_grade:
            meta_bits.append(f"{lbl['klass']}: {hdr.class_or_grade}")
        if hdr.subject_name:
            meta_bits.append(f"{lbl['paper']}: {hdr.subject_name}")
        if hdr.total_marks is not None:
            tm = hdr.total_marks
            tm = int(tm) if float(tm).is_integer() else tm
            meta_bits.append(f"{lbl['total']}: {eastern_digits(tm) if is_rtl else tm}")
    meta_line = GAP.join(meta_bits)

    header_story = [
        Paragraph(f"<b>{shape_sindhi_text(lbl['bismillah'])}</b>", styles["bismillah"]) if is_rtl
        else Paragraph("<b>786</b>", styles["bismillah"])
    ]
    header_story.append(Paragraph(f"<b>{shape_sindhi_text(school)}</b>", styles["school"]))
    if exam_line:
        header_story.append(Paragraph(f"<b>{shape_sindhi_text(exam_line)}</b>", styles["exam"]))
    if meta_line:
        header_story.append(Paragraph(shape_sindhi_text(meta_line), styles["meta"]))
    header_story.append(Spacer(1, 2))
    header_story.append(HRFlowable(width="100%", thickness=1.6, color=colors.HexColor("#111111"), spaceBefore=2, spaceAfter=10))

    story: List = []
    story.extend(header_story)
    used_columns = False

    for extraction in extractions:
        for sec in extraction.sections:
            head: List = []
            if sec.section_title:
                head.append(Paragraph(f"<b>{shape_sindhi_text(sec.section_title)}</b>", styles["section"]))
            if sec.section_instructions:
                inst = strip_check_marks(sec.section_instructions)
                if inst and not is_answer_line(inst):
                    head.append(Paragraph(f"<b>{shape_sindhi_text(inst)}</b>", styles["instruction"]))

            item_blocks: List[List] = []
            for item in sec.items:
                if is_or_line(item.question_text_verbatim or "") or is_or_line(item.question_number or ""):
                    item_blocks.append([Paragraph(shape_sindhi_text("يا"), styles["or_line"])])
                    continue
                block = _question_flowables(item, styles, is_rtl, lay["option_style"])
                if block:
                    block.append(Spacer(1, item_gap))
                    item_blocks.append(block)

            if not head and not item_blocks:
                continue
            section_flows: List = []
            if item_blocks:
                section_flows.append(KeepTogether(head + item_blocks[0]))
                for block in item_blocks[1:]:
                    section_flows.extend(block)
            else:
                section_flows.extend(head)
            # columns="two" — the reworked column engine (see THE COLUMN
            # ENGINE comment above): atomic measured page-chunks, RTL reads
            # the RIGHT column first. "auto" follows the SAME MCQ heuristic
            # as the preview (≥4 MCQs in the section) — found live: the
            # preview showed a two-column one-pager while the download
            # printed a three-page single column. "one" keeps the classic
            # full-width flow ("one line one question").
            mcq_count = sum(
                1
                for it in sec.items
                if len([o for o in (it.options or []) if strip_check_marks(o)]) >= 2
            )
            want_two = lay["columns"] == "two" or (
                lay["columns"] == "auto" and mcq_count >= 4
            )
            if want_two and item_blocks:
                col_w = (doc.width - _COL_GAP_PT) / 2.0
                body_h = A4[1] - doc.topMargin - doc.bottomMargin
                first_cap = (
                    body_h
                    - _flowables_height(header_story, doc.width)
                    - _flowables_height(head, doc.width)
                    - _PAGE_SLACK_PT
                )
                full_cap = body_h - _PAGE_SLACK_PT
                blocks = [list(b) for b in item_blocks]
                heights = [_flowables_height(b, col_w) for b in blocks]
                col_tables, overflow = _column_chunks(
                    blocks, heights, col_w, (first_cap, full_cap), is_rtl
                )
                story.extend(head)
                story.extend(col_tables)
                if overflow:
                    story.extend(overflow)
                used_columns = True
            else:
                story.extend(section_flows)

        for tbl in extraction.tables:
            story.extend(_meta_table_flowables(tbl, styles, is_rtl))

    footer_fmt = (
        (lambda i, t: f"{school} | {lbl['page']} {eastern_digits(i)} {lbl['of']} {eastern_digits(t)}")
        if is_rtl else
        (lambda i, t: f"{school} | Page {i} of {t}")
    )
    try:
        doc.build(story, canvasmaker=_numbered_canvas_factory(footer_fmt, is_rtl))
    except Exception:
        if not used_columns:
            raise
        # HONEST FALLBACK: the two-column split refused this content —
        # rebuild once in the classic full-width flow (a valid one-column
        # PDF beats a crashed download; the preview still shows two).
        doc = SimpleDocTemplate(
            output_path,
            pagesize=A4,
            rightMargin=margin,
            leftMargin=margin,
            topMargin=max(30, margin - 10),
            bottomMargin=56,
        )
        fallback: List = []
        fallback.extend(header_story)
        for extraction in extractions:
            for sec in extraction.sections:
                head = []
                if sec.section_title:
                    head.append(Paragraph(f"<b>{shape_sindhi_text(sec.section_title)}</b>", styles["section"]))
                if sec.section_instructions:
                    inst = strip_check_marks(sec.section_instructions)
                    if inst and not is_answer_line(inst):
                        head.append(Paragraph(f"<b>{shape_sindhi_text(inst)}</b>", styles["instruction"]))
                blocks: List = []
                for item in sec.items:
                    if is_or_line(item.question_text_verbatim or "") or is_or_line(item.question_number or ""):
                        blocks.append([Paragraph(shape_sindhi_text("يا"), styles["or_line"])])
                        continue
                    block = _question_flowables(item, styles, is_rtl, lay["option_style"])
                    if block:
                        block.append(Spacer(1, item_gap))
                        blocks.append(block)
                if head and blocks:
                    fallback.append(KeepTogether(head + blocks[0]))
                    for block in blocks[1:]:
                        fallback.extend(block)
                else:
                    fallback.extend(head)
            for tbl in extraction.tables:
                fallback.extend(_meta_table_flowables(tbl, styles, is_rtl))
        doc.build(fallback, canvasmaker=_numbered_canvas_factory(footer_fmt, is_rtl))
    return output_path


# ---------------------------------------------------------------------------
# School documents (letters, applications, notices, certificates…) — the
# template-based artifacts the chat composes alongside exam papers. Field-
# driven rendering: any template renders, because only the FIELDS print.
# ---------------------------------------------------------------------------

def _scaled_doc_styles(is_rtl: bool, layout: Optional[dict] = None):
    """Document styles under the layout knobs — text_size scales every font
    + leading, line_spacing scales the breathing room (columns do not apply
    to letters/notices; a single flow is the letterhead form)."""
    lay = normalize_layout(layout)
    size_f = _TEXT_SCALE[lay["text_size"]]
    gap_f = _GAP_SCALE[lay["line_spacing"]]

    def _mk(name, size, leading, align, *, bold=False, color="#111111", space_before=0, space_after=0):
        return _mk_style(name, round(size * size_f, 1), round(leading * size_f * (1 + (gap_f - 1) * 0.5), 1),
                         align, bold=bold, color=color,
                         space_before=round(space_before * gap_f, 1),
                         space_after=round(space_after * gap_f, 1))

    body_align = TA_RIGHT if is_rtl else TA_LEFT
    far_align = TA_LEFT if is_rtl else TA_RIGHT
    return {
        "bismillah": _mk("DocBismillah", 12, 16, TA_CENTER, bold=True, space_after=2),
        "school": _mk("DocSchool", 16, 22, TA_CENTER, bold=True),
        "title": _mk("DocTitle", 13, 18, TA_CENTER, bold=True, space_before=10, space_after=6),
        "meta": _mk("DocMeta", 11.5, 17, far_align, color="#222222", space_after=2),
        "meta_near": _mk("DocMetaNear", 11.5, 17, body_align, color="#222222", space_after=2),
        "salutation": _mk("DocSalutation", 12, 18, body_align, space_before=10, space_after=4),
        "body": _mk("DocBody", 12, 19, body_align, space_after=7),
        "bullet": ParagraphStyle(
            name="DocBullet",
            fontName=FONT_NAME,
            fontSize=round(12 * size_f, 1),
            leading=round(18 * size_f * (1 + (gap_f - 1) * 0.5), 1),
            alignment=body_align,
            textColor=colors.HexColor("#111111"),
            spaceAfter=round(3 * gap_f, 1),
            leftIndent=0 if is_rtl else 18,
            rightIndent=18 if is_rtl else 0,
        ),
        "closing": _mk("DocClosing", 12, 18, body_align, space_before=12, space_after=2),
        "signature": _mk("DocSignature", 12, 18, body_align, space_before=16, space_after=1),
        "cc": _mk("DocCC", 10.5, 15, body_align, color="#5f6368", space_before=10),
    }


def generate_document_pdf(document, output_path: str, language: Optional[str] = None,
                          layout: Optional[dict] = None) -> str:
    """Render a SchoolDocument as a clean A4 letterhead document.

    `document` is a SchoolDocument (or a compatible dict). Print language:
    the explicit `language` argument wins, else the document's own content
    (sniffed) — mirroring how exam papers decide their print language.
    `layout` (the set_layout worker's knobs) drives margins / text size /
    line spacing exactly like the exam-paper render.
    """
    from app.schemas.document import SchoolDocument

    if not isinstance(document, SchoolDocument):
        document = SchoolDocument.model_validate(document)
    ensure_sindhi_font_registered()

    # Content decides: sniff the actual text, fall back to the stored hint.
    sniff = " ".join([document.title, document.subject_line, *document.body, *document.bullets])
    lang = language if language in ("sindhi", "urdu", "english") else (
        "sindhi" if re.search(r"[ڪڏٿٽڄڙڱڻ]", sniff) else
        "urdu" if re.search(r"[\u0600-\u06FF]", sniff) else
        document.language if document.language in ("sindhi", "urdu", "english") else "english"
    )
    is_rtl = lang in ("sindhi", "urdu")

    lay = normalize_layout(layout)
    margin = _resolve_margin_pt(lay) + 12  # letters breathe a little more
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    doc = SimpleDocTemplate(
        output_path, pagesize=A4,
        rightMargin=margin, leftMargin=margin,
        topMargin=max(34, margin - 12), bottomMargin=56,
    )
    styles = _scaled_doc_styles(is_rtl, lay)
    shape = shape_sindhi_text if is_rtl else (lambda s: escape(str(s or "")))

    story: List = []
    if is_rtl:
        story.append(Paragraph("<b>۷۸۶</b>", styles["bismillah"]))
    school = (document.school_name or "").strip()
    if school:
        story.append(Paragraph(f"<b>{shape(school)}</b>", styles["school"]))
        story.append(HRFlowable(width="100%", thickness=1.4, color=colors.HexColor("#111111"),
                                spaceBefore=4, spaceAfter=8))
    if (document.title or "").strip():
        story.append(Paragraph(f"<b>{shape(document.title.strip())}</b>", styles["title"]))

    # Date + recipient block: date sits on the far side of the reading
    # direction (right for LTR letters, left for RTL), recipient lines follow.
    if (document.date_line or "").strip():
        story.append(Paragraph(shape(document.date_line.strip()), styles["meta"]))
    for line in (document.to_line, document.from_line):
        if (line or "").strip():
            story.append(Paragraph(shape(line.strip()), styles["meta_near"]))
    if (document.subject_line or "").strip():
        story.append(Paragraph(f"<b>{shape(document.subject_line.strip())}</b>", styles["meta_near"]))

    if (document.salutation or "").strip():
        story.append(Paragraph(shape(document.salutation.strip()), styles["salutation"]))
    for para in document.body:
        if para.strip():
            story.append(Paragraph(shape(para.strip()), styles["body"]))
    for item in document.bullets:
        if item.strip():
            story.append(Paragraph("• " + shape(item.strip()), styles["bullet"]))

    if (document.closing or "").strip():
        story.append(Paragraph(shape(document.closing.strip()), styles["closing"]))
    if (document.signature_name or "").strip():
        story.append(Paragraph(shape(document.signature_name.strip()), styles["signature"]))
    if (document.signature_role or "").strip():
        story.append(Paragraph(shape(document.signature_role.strip()), styles["signature"]))
    if (document.cc_line or "").strip():
        story.append(Paragraph(shape("CC: " + document.cc_line.strip()), styles["cc"]))

    footer_fmt = (
        (lambda i, t: f"{school} | {eastern_digits(i)} | صفحو") if is_rtl else
        (lambda i, t: f"{school} | Page {i} of {t}" if t > 1 else "")
    )
    doc.build(story, canvasmaker=_numbered_canvas_factory(footer_fmt, is_rtl))
    return output_path
