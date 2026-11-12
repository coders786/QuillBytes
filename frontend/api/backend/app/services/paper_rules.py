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
    )


def is_or_line(line: str) -> bool:
    return bool(OR_LINE_RE.match(str(line or "").strip()))


def looks_like_option_line(line: str) -> bool:
    return bool(OPTION_LINE_RE.match(str(line or "").strip()))
