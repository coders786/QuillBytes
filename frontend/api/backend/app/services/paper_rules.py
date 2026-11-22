"""Shared QUESTION-PAPER content rules — single source of truth.

Every renderer (reportlab PDF, Google Docs export, CSV) imports from here so
the "questions only, never answers" mandate and the exam-paper style tokens
stay identical across artifacts.

Style reference: the Class-10 Sindhi board-style paper supplied by the user —
786 bismillah numeral, bold centered school / exam / class-paper-marks header,
a thick rule, centered section headings, bold numbered instructions, gray
printed translation lines, and a "{school} | page x of y" footer. The paper
carries QUESTIONS ONLY: solved/correct-answer boxes, awarded marks, examiner
notes and student identity never reach any export.
"""

import re
from typing import Dict, List, Tuple

# --- lines that carry SOLUTIONS on solved papers — never exported ----------
# "صحيح جواب: ..." (correct-answer box), "جواب: ..." (answer line),
# "Answer: ...". Question instructions like "صحيح جواب چونڊيو" start with
# "سوال" and never match (anchor is line start + the label ends the match).
ANSWER_LINE_RE = re.compile(
    r"^\s*(?:(?:صحيح|صحیح)\s*جواب|جواب|جوابہ|answer)\s*[:：]",
    re.IGNORECASE,
)
# "اردو: صحیح جواب: ..." — Urdu translation OF an answer
URDU_ANSWER_LINE_RE = re.compile(
    r"^\s*(?:اردو|اردُو|urdu)\s*[:：]\s*(?:صحيح|صحیح)?\s*جواب",
    re.IGNORECASE,
)
# "حاصل ڪيل مارڪون: 51" — marks awarded by the examiner
OBTAINED_MARKS_LINE_RE = re.compile(
    r"^\s*(?:حاصل\s*(?:ڪيل|کردہ|کیل)\s*(?:مارڪون|نمبر|مارکس)|marks\s+(?:obtained|awarded|got))\b",
    re.IGNORECASE,
)
# solved-paper explanation labels ("مفهوم: ...", "بند ۱ جي تشريح: ...")
EXPLANATION_LINE_RE = re.compile(
    r"^\s*(?:مفهوم|مفہوم)\s*[:：]|^\s*بند\s*[0-9٠-٩۰-۹]+\s*(?:جي|کی|کے)?\s*(?:تشريح|تشریح|سمجهاڻي|وضاحت)\s*[:：]?"
)
# printed running footer: "سر آغا خان ... | صفحو 1 از 9"
PAPER_FOOTER_RE = re.compile(r"صفحو\s*[0-9٠-٩۰-۹]+\s*(?:از|of)\s*[0-9٠-٩۰-۹]+")
# answer-space lines: pure dots / underscores / dashes ≥6 (inline blanks inside
# a sentence are question content and stay; standalone blank lines are not)
BLANK_FILL_LINE_RE = re.compile(r"^[\s._\-*ـ–—…]{6,}$")
# printed tick that marks the correct option on solved papers
CHECK_MARK_RE = re.compile(r"[✓✔⎷√☒☑]")
# option line: ")الف( ڏاچي" / "(a) ..." / ")1( ..." at line start
OPTION_LINE_RE = re.compile(r"^\s*[)(\[]\s*(?:الف|ب|ج|د|ا|پ|a|b|c|d|[0-9٠-٩۰-۹])\s*[)\]]", re.IGNORECASE)
# printed translation line: "اردو: ..." (kept — gray, smaller in exports)
TRANSLATION_LINE_RE = re.compile(r"^\s*(?:اردو|اردُو)\s*[:：]")
# "يا" choice separator between optional questions (Arabic + Farsi yeh forms)
OR_LINE_RE = re.compile(r"^\s*[\u064A\u06CC]\u0627\s*$")

_EASTERN_DIGIT_MAP = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def eastern_digits(s) -> str:
    """0-9 → ۰-۹ (Extended Arabic-Indic, the Sindhi/Urdu paper convention)."""
    return str(s).translate(_EASTERN_DIGIT_MAP)


def strip_check_marks(s) -> str:
    """Remove solved-paper correct-option ticks (✓ / تیک) from a line."""
    return CHECK_MARK_RE.sub("", str(s or "")).strip()


def is_answer_line(line: str) -> bool:
    """True when the line carries solution content that must never be exported."""
    t = str(line or "").strip()
    if not t:
        return False
    return bool(
        ANSWER_LINE_RE.match(t)
        or URDU_ANSWER_LINE_RE.match(t)
        or OBTAINED_MARKS_LINE_RE.match(t)
        or EXPLANATION_LINE_RE.match(t)
        or PAPER_FOOTER_RE.search(t)
        or BLANK_FILL_LINE_RE.match(t)
        or SINGLE_LETTER_FIELD_RE.match(t)
        or STUDENT_FIELD_LINE_RE.match(t)
        or SIGNATURE_LINE_RE.match(t)
    )


def is_or_line(line: str) -> bool:
    return bool(OR_LINE_RE.match(str(line or "").strip()))


def looks_like_option_line(line: str) -> bool:
    return bool(OPTION_LINE_RE.match(str(line or "").strip()))


# -------------------------------------------------------------------------
# THE CLEAN-PAPER MANDATE (#69): a question paper carries NO student-identity
# fields, NO signature/invigilator lines and NO invented school/brand names.
# "Products Paper RAZA   ط: _____________________" is junk, not paper — the
# questions ARE the paper. Field patterns anchor on the LINE START and require
# a blank run (3+ underscores/dots/dashes), so a printed label with a real
# value ("Class: 5") and a fill-in QUESTION ("هن جو مطلب ______") never match.
# -------------------------------------------------------------------------

# a ONE Arabic-letter label + colon + blank run — the mangled "ط: _______"
# name field seen in the wild. "مطلب: ______" never matches (multi-letter).
SINGLE_LETTER_FIELD_RE = re.compile(
    r"^[\u0621-\u064A]\s*[:\uFF1A]\s*[._\-\u0640\u2022\u2026\u00B7\u2013\u2014]{3,}"
)
# student-identity field line: "نام: ______", "نالو ____", "Name: ____",
# "Roll No: ____", "Seat No ____", "Student: ____", "اسٽ نمبر: ____"
STUDENT_FIELD_LINE_RE = re.compile(
    r"^\s*(?:نام|نالو|طالب|طلبہ|student|name|roll|seat|اسٽ)"
    r"\s*(?:نمبر|no\.?|number)?\s*[:\uFF1A]?\s*"
    r"[._\-\u0640\u2022\u2026\u00B7\u2013\u2014]{3,}",
    re.IGNORECASE,
)
# signature / invigilator line: "Signature: ____", "دستخط: ____",
# "Teacher's Signature ______", "Incharge ____", "Invigilator: ____" — up to
# two authority words may precede the label; the word-boundary guard keeps "assignments"
# from ever matching "sign".
_SIG_WORDS = r"(?:دستخط|sign(?:ature)?|incharge|invigilator|supervisor|انچارج|نگراني)"
_BLANK_RUN = r"[._\-\u0640\u2022\u2026\u00B7\u2013\u2014]{3,}"
SIGNATURE_LINE_RE = re.compile(
    r"^\s*(?:\S+\s+){0,2}?\b" + _SIG_WORDS + r"\b\s*[:\uFF1A]?\s*" + _BLANK_RUN,
    re.IGNORECASE,
)
# mid-line variants for composed BODY text — the label may ride after junk
# brand words ("Products Paper RAZA ط: ______"); multi-letter words like
# مطلب never match a single-letter field, and the name-vocab pattern stays
# line-anchored to protect real fill-in questions ("پنهنجو نالو لکو ______").
SIGNATURE_ANY_RE = re.compile(
    r"\b" + _SIG_WORDS + r"\b\s*[:\uFF1A]?\s*" + _BLANK_RUN, re.IGNORECASE
)
_MID_LETTER_FIELD_RE = re.compile(
    r"[\u0621-\u064A]\s*[:\uFF1A]\s*" + _BLANK_RUN
)


def is_student_field_line(line: str) -> bool:
    """True when the line is a student-identity fill-in field (never paper)."""
    t = str(line or "").strip()
    if not t:
        return False
    return bool(SINGLE_LETTER_FIELD_RE.match(t) or STUDENT_FIELD_LINE_RE.match(t))


def is_signature_line(line: str) -> bool:
    """True when the line is a signature/invigilator fill-in field."""
    t = str(line or "").strip()
    if not t:
        return False
    return bool(SIGNATURE_LINE_RE.match(t))


def clean_paper_text(s: str) -> str:
    """Drop student-field / signature / pure-blank junk lines from a text block
    and collapse the leftovers — questions stay, fields vanish."""
    out: List[str] = []
    for line in str(s or "").splitlines():
        t = line.strip()
        if not t:
            continue
        if (
            SINGLE_LETTER_FIELD_RE.match(t)
            or STUDENT_FIELD_LINE_RE.match(t)
            or SIGNATURE_LINE_RE.match(t)
            or BLANK_FILL_LINE_RE.match(t)
            or _MID_LETTER_FIELD_RE.search(t)
            or SIGNATURE_ANY_RE.search(t)
        ):
            continue
        out.append(line.rstrip())
    return "\n".join(out).strip()


def sanitize_generated_paper(paper: Dict) -> Tuple[Dict, List[str]]:
    """The deterministic hygiene pass over a COMPOSED paper (ExamPaperExtraction
    dump). Runs after every engine turn, before storage:
    - header: institution name (a brand/school the model must not invent) and
      examiner remarks are stripped — the app owns the header.
    - every item text loses student-field / signature / blank junk lines; an
      item left with NO text is a junk row and is dropped (its marks come off
      the total so the arithmetic stays honest).
    Returns (paper, change-codes). The digitizer path NEVER runs this — its
    mandate is verbatim transcription; export-time filters above handle junk."""
    changes: List[str] = []
    if not isinstance(paper, dict):
        return paper, changes
    header = paper.get("header")
    if isinstance(header, dict):
        for k in ("institution_name_verbatim", "institution_name_normalized"):
            if header.get(k):
                header[k] = None
                changes.append("header_brand_removed")
        if header.get("examiner_remarks"):
            header["examiner_remarks"] = None
            changes.append("header_remarks_removed")
    removed_marks = 0.0
    for sec in paper.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        items = sec.get("items") or []
        kept: List[Dict] = []
        for it in items:
            if not isinstance(it, dict):
                kept.append(it)
                continue
            for k in ("question_text_verbatim", "translation_verbatim"):
                v = it.get(k)
                if isinstance(v, str) and v:
                    c = clean_paper_text(v)
                    if c != v:
                        it[k] = c
                        if "field_line_stripped" not in changes:
                            changes.append("field_line_stripped")
            opts = it.get("options")
            if isinstance(opts, list) and opts:
                it["options"] = [
                    clean_paper_text(o) if isinstance(o, str) else o for o in opts
                ]
            if not str(it.get("question_text_verbatim") or "").strip():
                try:
                    removed_marks += float(it.get("assigned_marks") or 0)
                except (TypeError, ValueError):
                    pass
                changes.append("junk_item_removed")
            else:
                kept.append(it)
        sec["items"] = kept
    if removed_marks and isinstance(header, dict):
        tm = header.get("total_marks")
        try:
            if tm is not None:
                header["total_marks"] = float(tm) - removed_marks
                changes.append("total_marks_adjusted")
        except (TypeError, ValueError):
            pass
    return paper, changes
