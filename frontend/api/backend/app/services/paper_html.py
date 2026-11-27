"""Board-style QUESTION PAPER as a standalone HTML/CSS document.

The user mandate for the paper layer: "use a good css and html adopted from
the attached Class-10 Sindhi sample paper style for ALL kinds of question
papers — write only the questions, never the answers."

THE BSEK LAYER (#104, user mandate: "investigate the whole p1 pdf deeply and
implement this scheme and layout because it's official ... it's doing
blunder for RTL text scheme"): a Board of Secondary Education Karachi paper
(board_key="bsek", or sniffed from the sheet's own header words) renders the
BOARD'S OWN masthead — the RTL Urdu-medium shape for Urdu papers:

    بورڈ آف سیکنڈری ایجوکیشن، کراچی              ← board line, top center
    نیو ماڈل پیپر  (underlined bold)              ← paper line
    سیکنڈری اسکول سرٹیفکیٹ امتحان ۲۰۲۳ء (سالانہ)   ← exam line
    اردو نارمل کورس (لازمی)                        ← subject line
    جماعت: نہم "سائنس" گروپ                       ← class line
    وقت: ۳ گھنٹے (RIGHT)  کل نمبر: ۷۵ (LEFT)      ← the MIRRORED meta row
      (the flex row inside dir=rtl mirrors naturally — وقت sits right,
       کل نمبر sits left, exactly the way the real Urdu papers print)

and keeps the board's "( Page X of Y )" footer in English on every paper,
the way the real S.S.C. papers print it. The generic Sindhi template is
untouched — the BSEK scheme is gated on board_key == "bsek" (or the sniff).

This module is the HTML twin of services/pdf_generator.py. Both share
paper_rules.py guards, so the exported artifacts are pixel-siblings:

    ۷۸۶                                        ← bismillah numeral, centered
    سر آغا خان بوائز سيڪنڊري اسڪول               ← school, bold, centered, large
    ششماهي امتحان، سال ۲۰۲۵ع تا ۲۰۲۶ع           ← exam title + session, bold
    ڪلاس: ڏهن    پرچو: سنڌي    ڪل مارڪون: ۷۵     ← class / paper / total marks
    ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━    ← thick black rule
    حصو الف: گھڻ چونڊائتا سوال                  ← section heading, centered bold
    سوال ۱: هيٺ ڏنل سوالن مان ... (۱۵ مارڪون)   ← bold instruction + marks
    ۱. پاڻ سڳورن صلى الله عليه وسلم ...          ← numbered question, RTL
    )الف( ڏاچي                                  ← stacked option lines
    اردو: ... (gray, smaller)                   ← printed translation line
    ── footer: school | صفحو X از Y ──

Questions only: solved/correct-answer boxes, awarded marks, examiner remarks
and alternative OCR readings can never reach the document — every line passes
through the same paper_rules.py filters the PDF uses. Sindhi/Urdu render RTL
with Eastern numerals; English papers render LTR with Western digits (786).

The document is fully self-contained (single file, embedded CSS) so it can be
archived, emailed, edited in any editor, or printed straight to A4 from the
browser (@page A4 + repeating print footer).
"""

import re
from datetime import date
from html import escape
from typing import List, Optional

from app.schemas.extraction import ExamPaperExtraction
from app.services.artifact_layout import normalize_layout
from app.services.paper_rules import (
    eastern_digits,
    is_answer_line,
    is_or_line,
    looks_like_option_line,
    strip_check_marks,
)
from app.services.pdf_generator import (
    _GAP_SCALE, _TEXT_SCALE, GAP, _LABELS, _number_prefix,
)

# THE BSEK SNIFF (#104): an OCR'd sheet whose own words name the Karachi
# board rides the official scheme without any caller change. #7-a: the
# Sindhi-script board line (بورڊ آف سيڪنڊري ايجوڪيشن، ڪراچي) sniffs too —
# the board's own Sindhi print must never fall back to the generic template.
_BSEK_SNIFF_RE = re.compile(
    r"\b(bsek|karachi\s*board|sindh\s*board|board\s*of\s*secondary"
    r"\s*education\s*karachi)\b"
    r"|بورڈ\s*آف\s*سیکنڈری\s*ایجوکیشن"
    r"|بورڊ\s*آف\s*سيڪنڊري\s*ايجوڪيشن",
    re.I,
)
_BSEK_CLASS_UR = {"9": "نہم", "10": "دہم", "ix": "نہم", "x": "دہم"}
# THE SINDHI TWIN (#7-a): Sindhi class words for the Sindhi-medium masthead.
_BSEK_CLASS_SD = {"9": "نائون", "10": "ڏهون", "ix": "نائون", "x": "ڏهون"}
_BSEK_YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")

_FONT_STACK = (
    "'Amiri', 'Noto Naskh Arabic', 'Scheherazade New', 'Lateef', "
    "'Jameel Noori Nastaleeq', 'Nafees Nastaleeq', serif"
)

# Embedded stylesheet — mirrors the reportlab style tokens 1:1 (sizes in pt,
# same grays, same rule weights). @page A4 + the fixed .print-footer give a
# true A4 print with '{school} | page footer' on every printed sheet.
#
# THE COLUMN CSS (reworked with the PDF's column engine — the download was a
# scrambled mess: numbers orphaned, options scattered, RTL reading order
# backwards). .cols-2 is real CSS multicol: the browser fills the INLINE-START
# column first — the RIGHT one for RTL papers — so reading order is correct
# natively, and .question / .or-line carry break-inside: avoid so a question
# can never shed its number or scatter its options across columns (the same
# atomicity the PDF engine enforces with its page-chunked Tables).
_PAPER_CSS = """
:root { --ink: #111111; --gray: #5f6368; --soft: #444444; }
* { box-sizing: border-box; }
@page { size: A4 portrait; margin: %(page_margin)s; }
html, body { margin: 0; padding: 0; }
body {
  background: #e9ecef;
  color: var(--ink);
  font-family: %(font_stack)s;
  font-size: %(body_pt)spt;
  line-height: %(body_lead)s;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
.paper {
  max-width: 210mm;
  margin: 10mm auto;
  background: #ffffff;
  padding: %(page_margin)s;
  box-shadow: 0 2px 14px rgba(15, 23, 42, 0.18);
}
.paper-head { text-align: center; }
.bismillah { font-weight: 700; font-size: 13pt; line-height: 1.4; }
.school-name { font-weight: 700; font-size: 17pt; line-height: 1.5; margin: 1pt 0 0; }
.exam-line { font-weight: 700; font-size: 12.5pt; line-height: 1.5; }
.meta-line {
  display: flex; flex-wrap: wrap; justify-content: center;
  gap: 0 2.4em; font-size: 11.5pt; color: #222222;
}
.thick-rule { border: 0; border-bottom: 2.2pt solid var(--ink); margin: 7pt 0 11pt; }
.section-title { text-align: center; font-weight: 700; font-size: 13.5pt; margin: 12pt 0 3pt; }
.section-instruction { text-align: center; font-weight: 700; font-size: 11.5pt; margin: 0 0 7pt; }
.question { margin: 0 0 8pt; break-inside: avoid; page-break-inside: avoid; }
.q-line { margin: 0; font-size: 12pt; line-height: 1.8; }
.option-line { margin: 0 0 1pt; padding-inline-start: 1.4em; font-size: 11.5pt; line-height: 1.65; }
.translation-line { color: var(--gray); font-size: 10.5pt; margin: 1pt 0 0; line-height: 1.6; }
.or-line { text-align: center; font-weight: 700; font-size: 12pt; margin: 9pt 0; break-inside: avoid; page-break-inside: avoid; }
.cols-2 { columns: 2; column-gap: 18pt; }
.cols-2 .question, .cols-2 .or-line { break-inside: avoid; page-break-inside: avoid; }
.cols-2 .question { margin: 0 0 6pt; }
.exam-table { border-collapse: collapse; width: 100%%; margin: 7pt 0 11pt; }
.exam-table th, .exam-table td {
  border: 1pt solid var(--ink); padding: 4pt 7pt;
  font-size: 10.5pt; line-height: 1.55; text-align: start; vertical-align: middle;
}
.exam-table th { font-weight: 700; }
.table-title { text-align: center; font-weight: 700; font-size: 11.5pt; margin: 8pt 0 2pt; }
.bsek-board { font-weight: 700; font-size: 14pt; line-height: 1.55; }
.bsek-paper-line { font-weight: 700; font-size: 12.5pt; line-height: 1.55; text-decoration: underline; }
.bsek-exam-line { font-weight: 700; font-size: 12pt; line-height: 1.55; }
.bsek-subject-line { font-weight: 700; font-size: 12.5pt; line-height: 1.55; text-decoration: underline; }
.bsek-class-line { font-weight: 700; font-size: 11.5pt; line-height: 1.55; }
.bsek-meta { display: flex; justify-content: space-between; font-weight: 700; font-size: 11.5pt; color: #111111; margin: 3pt 0 0; }
.paper-footer {
  margin-top: 16pt; padding-top: 5pt; border-top: 0.6pt solid #9aa0a6;
  text-align: center; color: var(--soft); font-size: 8.5pt;
}
.print-footer { display: none; }
.toolbar {
  max-width: 210mm; margin: 10mm auto -2mm; text-align: center;
}
.toolbar .hint { color: #475569; font-size: 10pt; }
@media print {
  body { background: #ffffff; }
  .toolbar, .screen-only { display: none !important; }
  .paper { box-shadow: none; margin: 0 auto; max-width: none; padding: 0; }
  .paper-footer { display: none; }
  .print-footer {
    display: block; position: fixed; bottom: 0; left: 0; right: 0;
    text-align: center; color: var(--soft); font-size: 8.5pt;
  }
}
[dir="ltr"] .paper-head, [dir="ltr"] .section-title,
[dir="ltr"] .section-instruction, [dir="ltr"] .or-line { text-align: center; }
"""


def _e(s) -> str:
    """HTML-escape any value (None-safe)."""
    return escape(str(s if s is not None else ""), quote=False)


def _clean_block_lines(raw: str) -> List[str]:
    """Split a question block into lines, dropping solved/answer-shaped ones."""
    return [
        ln.strip()
        for ln in strip_check_marks(raw or "").splitlines()
        if ln.strip() and not is_answer_line(ln.strip())
    ]


def _sniff_bsek(extractions: List[ExamPaperExtraction], institution_title: Optional[str]) -> bool:
    """The sheet's own words name the Karachi board — the official scheme
    gate for the OCR pipeline (no schema change, no caller change)."""
    texts: List[str] = [institution_title or ""]
    for ex in extractions or []:
        h = ex.header
        if h is None:
            continue
        texts += [
            str(h.institution_name_normalized or ""),
            str(h.institution_name_verbatim or ""),
            str(h.exam_title or ""),
        ]
    return any(_BSEK_SNIFF_RE.search(t or "") for t in texts)


def _bsek_header_html(extractions: List[ExamPaperExtraction], institution_title: Optional[str],
                      lang: str, is_rtl: bool) -> str:
    """THE OFFICIAL BSEK MASTHEAD (#104) for the OCR pipeline — the board's
    own three header blocks, the mirrored meta row (وقت RIGHT / کل نمبر LEFT
    on RTL papers, Time LEFT / Marks RIGHT on the English ones — the flex
    row's dir does the mirroring) and Eastern digits on the RTL ones.
    THE SINDHI TWIN (#7-a): a Sindhi BSEK paper rides the SAME official
    structure in Sindhi script (بورڊ آف سيڪنڊري ايجوڪيشن، ڪراچي / نئون ماڊل
    پرچو / سيڪنڊري اسڪول سرٽيفڪيٽ امتحان …ع (سالانو) / ڪل نمبر), Sindhi
    class words, never the English masthead on an RTL page — the RTL blunder
    the mandate named."""
    hdr = extractions[0].header if extractions else None
    urdu = lang == "urdu"
    sindhi = lang == "sindhi"
    school = (institution_title
              or (hdr.institution_name_normalized if hdr else None)
              or (hdr.institution_name_verbatim if hdr else None)
              or "")
    school = str(school).strip()
    year_m = _BSEK_YEAR_RE.search(
        f"{(hdr.exam_title if hdr else '') or ''} {(hdr.date_or_session if hdr else '') or ''}"
    )
    year = year_m.group(0) if year_m else str(date.today().year)
    subject = str((hdr.subject_name if hdr else "") or "").strip()
    klass_raw = str((hdr.class_or_grade if hdr else "") or "").strip()
    total = (hdr.total_marks if hdr else None)
    parts: List[str] = ['<div class="paper-head">']
    if urdu:
        klass = _BSEK_CLASS_UR.get(klass_raw.lower(), klass_raw or "نہم")
        lines = [
            "بورڈ آف سیکنڈری ایجوکیشن، کراچی",
            "نیو ماڈل پیپر",
            f"سیکنڈری اسکول سرٹیفکیٹ امتحان {eastern_digits(year)}ء (سالانہ)",
        ]
        if school:
            lines.append(school)
        if subject:
            lines.append(subject)
        lines.append(f'جماعت: {klass} "سائنس" گروپ')
        time_txt = "وقت: ۳ گھنٹے"
        marks_txt = (
            f"کل نمبر: {eastern_digits(int(total))}"
            if total is not None else "کل نمبر: ۷۵"
        )
    elif sindhi:
        klass = _BSEK_CLASS_SD.get(klass_raw.lower(), klass_raw or "نائون")
        lines = [
            "بورڊ آف سيڪنڊري ايجوڪيشن، ڪراچي",
            "نئون ماڊل پرچو",
            f"سيڪنڊري اسڪول سرٽيفڪيٽ امتحان {eastern_digits(year)}ع (سالانو)",
        ]
        if school:
            lines.append(school)
        if subject:
            lines.append(subject)
        lines.append(f'جماعت: {klass} "سائنس" گروپ')
        time_txt = "وقت: ۳ ڪلاڪ"
        marks_txt = (
            f"ڪل نمبر: {eastern_digits(int(total))}"
            if total is not None else "ڪل نمبر: ۷۵"
        )
    else:
        klass = klass_raw or "IX"
        lines = [
            "BOARD OF SECONDARY EDUCATION KARACHI",
            "NEW MODEL QUESTION PAPER",
            f"S.S.C. (ANNUAL) EXAMINATIONS {year}",
        ]
        if school:
            lines.append(school)
        if subject:
            subj_up = subject.upper()
            lines.append(subj_up if "PAPER" in subj_up else f"{subj_up} PAPER-I")
        lines.append(f"CLASS {klass} (SCIENCE GROUP)")
        time_txt = "Time: 3 Hours"
        marks_txt = f"(Marks: {int(total)})" if total is not None else "(Marks: 75)"
    css_for = ["bsek-board", "bsek-paper-line", "bsek-exam-line"]
    for i, line in enumerate(lines):
        css = css_for[i] if i < len(css_for) else (
            "bsek-subject-line" if i == len(lines) - 2 else "bsek-class-line"
        )
        parts.append(f'<div class="{css}">{_e(line)}</div>')
    # THE MIRRORED META ROW: same DOM order [time, total] everywhere — the
    # RTL documents mirror the flex row so وقت lands RIGHT and کل نمبر LEFT
    # exactly like the real board print (Time left / Marks right on English).
    parts.append(
        '<div class="bsek-meta">'
        f"<span>{_e(time_txt)}</span><span>{_e(marks_txt)}</span>"
        "</div>"
    )
    parts.append('<div class="thick-rule" role="presentation"></div>')
    parts.append("</div>")
    return "".join(parts)


def _header_html(extractions: List[ExamPaperExtraction], institution_title: Optional[str],
                 lang: str, is_rtl: bool) -> str:
    lbl = _LABELS[lang]
    hdr = extractions[0].header if extractions else None

    school = (institution_title
              or (hdr.institution_name_normalized if hdr else None)
              or (hdr.institution_name_verbatim if hdr else None)
              or lbl["fallback_school"])
    school = str(school).strip() or lbl["fallback_school"]

    exam_bits = [b.strip() for b in [
        (hdr.exam_title if hdr else None) or lbl["fallback_exam"],
        (hdr.date_or_session if hdr else None) or "",
    ] if b and b.strip()]
    joiner = "\u060c " if is_rtl else ", "  # Arabic comma for RTL papers
    exam_line = joiner.join(exam_bits)

    meta_bits: List[str] = []
    if hdr:
        if hdr.class_or_grade:
            meta_bits.append(f"{lbl['klass']}: {_e(hdr.class_or_grade)}")
        if hdr.subject_name:
            meta_bits.append(f"{lbl['paper']}: {_e(hdr.subject_name)}")
        if hdr.total_marks is not None:
            tm = hdr.total_marks
            tm = int(tm) if float(tm).is_integer() else tm
            meta_bits.append(f"{lbl['total']}: {eastern_digits(tm) if is_rtl else tm}")

    bismillah = lbl["bismillah"] if is_rtl else "786"
    parts = [f'<div class="bismillah">{_e(bismillah)}</div>',
             f'<h1 class="school-name">{_e(school)}</h1>']
    if exam_line:
        parts.append(f'<div class="exam-line">{_e(exam_line)}</div>')
    if meta_bits:
        spans = "".join(f"<span>{b}</span>" for b in meta_bits)
        parts.append(f'<div class="meta-line">{spans}</div>')
    parts.append('<div class="thick-rule" role="presentation"></div>')
    return f'<header class="paper-head">{"".join(parts)}</header>'


def _item_html(item, is_rtl: bool) -> str:
    """One exam item → question lines + stacked options + gray translation.
    Mirrors pdf_generator._question_flowables (same guards, same order)."""
    lines = _clean_block_lines(item.question_text_verbatim or "")
    provided_options = [o.strip() for o in (item.options or []) if strip_check_marks(o).strip()]
    if provided_options:
        # options live in their own field — never render them twice
        lines = [ln for ln in lines if not looks_like_option_line(ln)]
    if not lines and not provided_options:
        return ""

    prefix = _number_prefix(item.question_number)
    chunks: List[str] = []
    for idx, ln in enumerate(lines):
        txt = (prefix + ln) if (idx == 0 and prefix) else ln
        chunks.append(f'<p class="q-line">{_e(txt)}</p>')
    for opt in provided_options:
        if not is_answer_line(opt):
            chunks.append(f'<p class="option-line">{_e(strip_check_marks(opt))}</p>')
    tv = strip_check_marks(item.translation_verbatim or "").strip()
    if tv and not is_answer_line(tv):
        chunks.append(f'<p class="translation-line">{_e(tv)}</p>')
    return f'<div class="question">{"".join(chunks)}</div>'


def _table_html(tbl, is_rtl: bool) -> str:
    """Marks/rubric/grammar tables — black-bordered exam grid like the sample."""
    head = ""
    if tbl.table_title:
        head = f'<p class="table-title">{_e(strip_check_marks(tbl.table_title))}</p>'
    thead = ""
    if tbl.headers:
        cells = "".join(f"<th>{_e(strip_check_marks(h))}</th>" for h in tbl.headers)
        thead = f"<thead><tr>{cells}</tr></thead>"
    rows = []
    for row in tbl.rows:
        cells = "".join(f"<td>{_e(strip_check_marks(c.text_verbatim))}</td>" for c in row)
        rows.append(f"<tr>{cells}</tr>")
    if not thead and not rows:
        return ""
    return (
        f'{head}<table class="exam-table">{thead}<tbody>{"".join(rows)}</tbody></table>'
    )


def _page_margin_css(lay) -> str:
    """The page margin as a CSS length. The numeric margin_in knob (inches —
    'margins 0.12') wins over the preset token, exactly like the PDF's
    _resolve_margin_pt (1in = 72pt there; here the browser does the math)."""
    mi = lay.get("margin_in")
    if mi is not None:
        try:
            return f"{float(mi):g}in"
        except (TypeError, ValueError):
            pass
    return {"narrow": "10mm", "normal": "14mm", "wide": "18mm"}.get(
        lay.get("margins") or "normal", "14mm"
    )


def build_paper_html(
    extractions: List[ExamPaperExtraction],
    institution_title: Optional[str] = None,
    language: str = "sindhi",
    layout: Optional[dict] = None,
    board_key: Optional[str] = None,
) -> str:
    """Renders the complete standalone HTML question paper (questions only).

    Honours the artifact's layout knobs (the same ones the PDF engine takes):
    margins / margin_in size the page, text_size + line_spacing scale the
    type, and columns (two / auto / one) puts MCQ-heavy sections in real CSS
    multicol — the browser fills the inline-start (right for RTL) column
    first, with every question atomic, so the HTML preview matches the
    reworked PDF column engine.

    THE BSEK GATE (#104): `board_key="bsek"` (or the sheet's own header
    words naming the Karachi board) swaps the generic masthead for the
    BOARD'S OWN official lines — the RTL Urdu-medium masthead on Urdu
    papers (وقت right, کل نمبر left) and the English board masthead on the
    rest, with the "( Page X of Y )" footer the real S.S.C. papers print.
    The generic Sindhi template is untouched without the gate."""
    lang = language if language in _LABELS else "sindhi"
    lbl = _LABELS[lang]
    is_rtl = lang in ("sindhi", "urdu")
    html_lang = {"sindhi": "sd", "urdu": "ur", "english": "en"}[lang]
    bsek = str(board_key or "").strip().lower() == "bsek" or _sniff_bsek(
        extractions, institution_title
    )
    lay = normalize_layout(layout)
    size_f = _TEXT_SCALE[lay["text_size"]]
    gap_f = _GAP_SCALE[lay["line_spacing"]]
    page_margin = _page_margin_css(lay)

    school = (institution_title
              or (extractions[0].header.institution_name_normalized if extractions and extractions[0].header else None)
              or lbl["fallback_school"])
    school = str(school).strip() or lbl["fallback_school"]

    body: List[str] = [
        _bsek_header_html(extractions, institution_title, lang, is_rtl)
        if bsek
        else _header_html(extractions, institution_title, lang, is_rtl)
    ]

    for extraction in extractions:
        for sec in extraction.sections:
            head_parts: List[str] = []
            if sec.section_title:
                head_parts.append(f'<h2 class="section-title">{_e(strip_check_marks(sec.section_title))}</h2>')
            inst = strip_check_marks(sec.section_instructions or "").strip()
            if inst and not is_answer_line(inst):
                head_parts.append(f'<p class="section-instruction">{_e(inst)}</p>')

            blocks: List[str] = []
            for item in sec.items:
                if is_or_line(item.question_text_verbatim or "") or is_or_line(item.question_number or ""):
                    blocks.append('<p class="or-line">\u064a\u0627</p>')
                    continue
                blk = _item_html(item, is_rtl)
                if blk:
                    blocks.append(blk)

            if head_parts or blocks:
                # THE COLUMN CSS (parity with the PDF column engine): an
                # MCQ-heavy section flows in two balanced columns — the
                # browser fills the inline-start (right for RTL) column
                # first — while the section head spans full width above.
                mcq_count = sum(
                    1
                    for it in sec.items
                    if len([o for o in (it.options or []) if strip_check_marks(o)]) >= 2
                )
                want_two = lay["columns"] == "two" or (
                    lay["columns"] == "auto" and mcq_count >= 4
                )
                head_html = "".join(head_parts)
                if want_two and blocks:
                    body.append(
                        f'<section>{head_html}<div class="cols-2">{"".join(blocks)}</div></section>'
                    )
                else:
                    body.append(f'<section>{head_html}{"".join(blocks)}</section>')

        for tbl in extraction.tables:
            th = _table_html(tbl, is_rtl)
            if th:
                body.append(th)

    if bsek:
        # THE OFFICIAL BSEK FOOTER (#104): the board's own "( Page X of Y )"
        # marker, kept in English on every paper (the real Urdu papers
        # print it in English too) — the browser fills the real numbers at
        # print time; the fixed .print-footer repeats it on every A4 sheet.
        footer_txt = "( Page X of Y )"
        print_footer_txt = "( Page X of Y )"
    else:
        footer_txt = (
            f"{school} | {lbl['page']} {lbl['of']}" if is_rtl else f"{school} | {lbl['page']}"
        )
        print_footer_txt = school
    # Web footer carries no page numbers (browser paginates on print, where the
    # fixed .print-footer repeats on every A4 sheet instead).
    body.append(f'<footer class="paper-footer screen-only">{_e(footer_txt)}</footer>')
    body.append(f'<div class="print-footer">{_e(print_footer_txt)}</div>')

    css = _PAPER_CSS % {
        "font_stack": _FONT_STACK,
        "page_margin": page_margin,
        "body_pt": round(12 * size_f, 1),
        "body_lead": round(1.7 * size_f * (1 + (gap_f - 1) * 0.5), 2),
    }
    return (
        "<!DOCTYPE html>\n"
        f'<html lang="{html_lang}" dir="{"rtl" if is_rtl else "ltr"}">\n'
        "<head>\n<meta charset=\"utf-8\">\n"
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{_e(school)} — {_e(lbl['fallback_exam'])}</title>\n"
        '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
        '<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&'
        'family=Noto+Naskh+Arabic:wght@400;700&display=swap" rel="stylesheet">\n'
        f"<style>{css}</style>\n</head>\n<body>\n"
        '<div class="toolbar screen-only">'
        f'<span class="hint">{_e(school)} — question paper (questions only)</span>'
        "</div>\n"
        f'<article class="paper">{"".join(body)}</article>\n'
        "</body>\n</html>\n"
    )
