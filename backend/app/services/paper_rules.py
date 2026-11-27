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
from typing import Any, Dict, List, Tuple

# =========================================================================
# THE ANSWER-LINES DEFAULT LAW (#8-a, user mandate verbatim: "never default
# to answer lines in any case of a question paper of what ever subject or
# document until the users explicitly asks for one."):
# every question paper / document renders QUESTION ONLY by default — ruled
# answer lines, writing space and blank lines render ONLY when the teacher's
# OWN WORDS explicitly asked for them. The detector below is the ONE shared
# law: every renderer path (the sectioned author's ctx, the single-call
# author's constitution, the compose chat, the vision-QA fix) reads it, so
# the default can never drift back to True on one path while another
# flipped. DEFAULT = False when the ask is silent.
# =========================================================================

_ANSWER_LINES_ASK_RE = re.compile(
    r"\banswer\s*lines?\b"
    r"|\b ruled\s*lines?\b|\bruled?\s+(?:answer\s*)?lines?\b"
    r"|\bwriting\s*lines?\b"
    r"|\bblank\s*lines?\b"
    r"|\bwith\s+lines\s+to\s+write\b"
    r"|\blines?\s+to\s+write\b"
    r"|\bwrite\s+on\s+lines\b"
    r"|\banswer\s*space\b|\bwriting\s*space\b"
    r"|\blined\s*(?:paper|sheet)?\b"
    # Roman Urdu / Urdu / Sindhi: "answer lines chahiye", "jawab ki lakeeren",
    # "جواب کی لکیروں", "جوابي لڪيرن", "خطوط" (lines — the mandate's own word)
    r"|\banswers?\s*lines?\s*(?:chahiye|chaie|chahida|g?hinzan)?\b"
    r"|\bjawab(?:at)?\s*ki\s*(?:lakeer|likhai|lines?)\w*\b"
    r"|\blakeer\w*\s*(?:ke\s*sath|wala|wali|dal)\w*\b"
    r"|جواب(?:ات)?\s*(?:کی|كي|جي)?\s*(?:لکیروں|لکیرو|لڪيرن|لڪيرون|لائن)"
    r"|لکیروں|لڪيرون|لائنون"
    r"|خطوط"
    # the mandate's own Urdu keyword: "خطوط برای جواب" (lines for answers;
    # برائے is the proper Urdu form — both spellings count)
    r"|خطوط\s*(?:برای|برائے|براء)\s*جواب"
    # bare "with lines" / "add lines" (the mandate lists "with lines") —
    # guarded against the non-request reading "with lines 3 to 9" (a line
    # NUMBER reference never asks for ruled space)
    r"|\bwith\s+lines?\b(?!(?:\s*[0-9۰-۹]))"
    r"|\badd\s+(?:answer\s+|ruled\s+|writing\s+|some\s+)?lines?\b"
    # Sindhi "جوابي لڪيرن" / "لڪيرون ڏيون" shapes
    r"|لڪير\w*\s*(?:ڏي|گوڻن|سٺو|سان)",
    re.IGNORECASE,
)


def wants_answer_lines(*texts: Any) -> bool:
    """True ONLY when the teacher's own words explicitly asked for ruled
    answer lines / writing lines (#8-a mandate above). EVERY renderer path
    reads this one helper; a silent ask means False — never a default-on
    ruled sheet. Ride-along texts join the scan (the accumulated brief), so
    "add answer lines" on a follow-up turn flips the paper's renderer too.
    NOTE: the unsolved/question-only ask (`_UNSOLVED_ASK_RE` in
    compose_agent) still outranks this — an explicit "no answer lines"
    never renders lines."""
    blob = " ".join(str(t or "") for t in texts)
    return bool(_ANSWER_LINES_ASK_RE.search(blob))


# =========================================================================
# THE ZERO-LATIN LAW (#8-a, user mandate verbatim: "no fucking use of any
# english thing in an urdu langauge paper like islamiat or anything"):
# an Urdu/Sindhi (or Arabic) paper carries NO Latin-script words — not
# "(MCQs)", not "(20%)", not "SECTION", not "Marks", not "OR". The only
# allowed exceptions: mathematical digits/symbols, single-letter math
# variables riding digits/symbols (x, y beside =, +, ۰-۹), and the
# abbreviated units of the matric syllabus (cm, m, kg, ml, °C …).
# This validator is DETERMINISTIC and runs on every generated Urdu/Sindhi
# paper (question text, options, translations) — violations earn ONE
# corrective model pass (the driver lives in compose_agent; the scanning
# primitives live here so every path scans identically).
# =========================================================================

# any run of 2+ Latin letters — the violation candidate. Single letters are
# exempt by the pattern itself (math variables: "x + 2", "5 kg" — the unit
# whitelist below answers the two-letter ones).
_LATIN_RUN_RE = re.compile(r"[A-Za-z]{2,}")

# abbreviated units + the math/notation tokens a matric paper may keep.
# Everything else is a VIOLATION (the mandate names none besides these).
_LATIN_UNITS = {
    "cm", "mm", "km", "kg", "mg", "ml", "ms",
    "m", "g", "l", "s", "h",  # single-letter units (a 2+-run regex never
    # yields these, kept for callers that scan 1+ runs)
    "nc", "ac", "dc",  # electrical notation that rides digits (2V AC etc.)
    "ph",
}

# THE CHEMISTRY EXEMPTION (#8-a refinement): a Latin run DIRECTLY ADJACENT
# to a digit or math symbol is the mandate's own "adjacent to
# digits/symbols" exception carried to 2-letter runs — CO2, H2SO4, x2, 3V,
# 45° etc. are CONTENT (chemistry formulas, math expressions), never stray
# English. A run surrounded by spaces/letters stays a violation.
_ADJACENT_MATH_RE = re.compile(
    r"(?<=[0-9۰-۹=+×÷%°^])[A-Za-z]{2,}|[A-Za-z]{2,}(?=[0-9۰-۹=+×÷%°^])"
)

# an explicit "no English on the paper" whitelist is NONE beyond the units —
# proper nouns must be written in Urdu/Sindhi script (they have forms) or be
# rewritten by the corrective pass.


def latin_violations(text: str) -> List[str]:
    """The Latin runs in one string that the ZERO-LATIN LAW forbids —
    deduped, order-preserved. Whitelist: the abbreviated units above, and
    any run adjacent to a digit/math symbol (chemistry formulas and math
    expressions ride digits — CO2, x2, 3V are content, not English)."""
    out: List[str] = []
    seen: set = set()
    for m in _LATIN_RUN_RE.finditer(str(text or "")):
        tok = m.group(0).strip()
        if tok.lower() in _LATIN_UNITS:
            continue
        # the adjacency exemption: does a math/digit-adjacent occurrence of
        # THIS run exist anywhere in the text?
        if _ADJACENT_MATH_RE.search(str(text or "")) and tok in set(
            _ADJACENT_MATH_RE.findall(str(text or ""))
        ):
            continue
        if tok not in seen:
            seen.add(tok)
            out.append(tok)
    return out


def scan_section_items_latin(items: List[Any]) -> List[Dict[str, Any]]:
    """The ZERO-LATIN scan over one section's authored items ({q, options,
    translation?}). Returns one record per violating item:
    {"index", "field", "violations": [...], "text": <the exact offending
    string>} — the mandate (feed the corrective pass exactly the violating
    strings) needs the STRING ITSELF riding the record: the rewrite prompt
    prints `<<<{record['text']}>>>` verbatim, so a text-less record would
    order the model to rewrite `<<<None>>>` (the #8-a corrective pass was
    blind until this field landed)."""
    found: List[Dict[str, Any]] = []
    for i, it in enumerate(items or []):
        if not isinstance(it, dict):
            continue
        for field in ("q", "text", "question_text_verbatim", "translation", "translation_verbatim"):
            v = it.get(field)
            if isinstance(v, str) and v.strip():
                viol = latin_violations(v)
                if viol:
                    found.append({
                        "index": i, "field": field, "violations": viol,
                        "text": v[:600],
                    })
        opts = it.get("options")
        if isinstance(opts, list):
            for j, o in enumerate(opts):
                if isinstance(o, str) and o.strip():
                    viol = latin_violations(o)
                    if viol:
                        found.append({
                            "index": i, "field": f"options[{j}]", "violations": viol,
                            "text": o[:600],
                        })
    return found


def scan_sections_latin(sections_data: List[Any]) -> Dict[str, Any]:
    """The ZERO-LATIN scan over a whole authored paper's sections
    ([{"instructions","items"}]). Returns {"violations_before": N,
    "records": [...], "clean": bool} — N counts violation FIELDS (one field
    carrying 3 Latin runs counts once for the pass, but the runs list rides
    the record)."""
    records: List[Dict[str, Any]] = []
    for si, sec in enumerate(sections_data or []):
        if not isinstance(sec, dict):
            continue
        instr = sec.get("instructions")
        if isinstance(instr, str) and instr.strip():
            viol = latin_violations(instr)
            if viol:
                records.append({
                    "section": si, "field": "instructions", "violations": viol,
                    "text": instr[:600],
                })
        for rec in scan_section_items_latin(sec.get("items") or []):
            rec = dict(rec)
            rec["section"] = si
            records.append(rec)
    return {
        "violations_before": len(records),
        "records": records,
        "clean": not records,
    }


def scan_paper_latin(paper: Dict[str, Any]) -> Dict[str, Any]:
    """The ZERO-LATIN scan over a legacy JSON paper (the ExamPaperExtraction
    dump the compose chat carries): question_text / options / translation of
    every section's items. Same shape as scan_sections_latin."""
    records: List[Dict[str, Any]] = []
    for si, sec in enumerate((paper or {}).get("sections") or []):
        if not isinstance(sec, dict):
            continue
        for key in ("section_title", "section_instructions"):
            v = sec.get(key)
            if isinstance(v, str) and v.strip():
                viol = latin_violations(v)
                if viol:
                    records.append({
                        "section": si, "field": key, "violations": viol,
                        "text": v[:600],
                    })
        for rec in scan_section_items_latin(sec.get("items") or []):
            rec = dict(rec)
            rec["section"] = si
            records.append(rec)
    return {
        "violations_before": len(records),
        "records": records,
        "clean": not records,
    }


def latin_check_record(
    violations_before: int, fixed: bool, remaining: int
) -> Dict[str, Any]:
    """The honest validator log that rides the paper/section dict (the
    mandate: never silently ship an Urdu paper full of English — the log
    lands on the artifact metadata as `latin_check`)."""
    return {
        "violations_before": int(violations_before),
        "fixed": bool(fixed),
        "remaining": int(remaining),
    }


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
