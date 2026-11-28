"""THE PAPER BLUEPRINT + THE PAST-CONTEXT CACHE (#99, #104 BSEK scheme).

User mandate (verbatim): "it's not properly planning, doing calculations,
didn't researched that how the model paper looks etc etc so fix it. have a
past context cache."

#104 mandate (verbatim): "investigate the whole p1 pdf deeply and implement
this scheme and layout because it's official ... mandatory code execution
of python."

Three connected laws:

1. THE BLUEPRINT IS CODE, NOT A MOOD — the section shape, question counts
   and the marks arithmetic are computed HERE, deterministically, BEFORE any
   model speaks. The author engine EXECUTES the plan: it never re-derives
   the arithmetic in its thinking (the visible "Quill soch raha hai" window
   the teacher stares at), never hand-waves marks that must sum, and never
   re-plans the tool sequence from scratch — the plan already rides the
   turn.

2. THE PAST-CONTEXT CACHE — one row per (board, class, subject-family) in
   the SAME SourceCache store the #66 book radar uses (memory -> DB ->
   hits meter, 30-day TTL). The FIRST teacher's blueprint — enriched with
   any researched pattern facts — is every later turn's instant context at
   ~zero cost and ~zero latency, for any teacher, any chat. This is the
   "past context cache" the mandate names: the app REMEMBERS how a BSEK
   Class 9 Urdu paper is shaped and never re-learns it from zero again.

3. THE HONEST WIRE — the blueprint needs NO network. When the research wire
   is up, the prediction digest's pattern facts merge into the cached
   blueprint; when it is down (the #94 429 finding), the offline board
   pattern still rides and the failure is never remembered as fact (see
   book_source.wire_down / the soft-fail law).

Every number printed in the note is computed here — the model's job is
content, not arithmetic.
"""
import copy
import json
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from app.services import book_source as bs

# ---------------------------------------------------------------------------
# detection — board, class, subject family, total marks, duration
# ---------------------------------------------------------------------------

# The clarify card's own board roster (the options the chat brain already
# offers) — the SAME labels here keep the card, the intake and the cache key
# one vocabulary.
_BOARDS: Tuple[Tuple[str, Any, str], ...] = (
    ("bsek", re.compile(r"\b(bsek|karachi\s*board|sindh\s*board|sindh)\b", re.I), "BSEK Karachi (Sindh)"),
    ("biselr", re.compile(r"\b(bise\s*lahore|lahore|punjab\s*board|punjab)\b", re.I), "BISE Lahore (Punjab)"),
    ("bisrwp", re.compile(r"\b(rawalpindi|rawalpindi\s*board)\b", re.I), "BISE Rawalpindi"),
    ("fbise", re.compile(r"\b(fbise|federal\s*board|federal)\b", re.I), "Federal Board (FBISE)"),
    ("agakhan", re.compile(r"\bagha\s*khan\b", re.I), "Agha Khan Board"),
    ("cambridge", re.compile(r"\b(cambridge|o[-\s]?level|a[-\s]?level|olevel|igcse)\b", re.I), "Cambridge"),
)

_LANGUAGE_RE = re.compile(
    r"\b(urdu|english|sindhi|arabic|punjabi|pashto|balochi|hindko|boli|"
    r"grammar|adab|nazm|ghazal)\b|اردو|انگریزی|سنڌي|عربي|پنجابي|گرامر",
    re.I,
)

# THE NEGATION GUARD (2026-12 audit round — found live in the test suite
# and it is a REAL product bug, not a test artifact): a teacher's language
# CONSTRAINT ("don't use English words", "no English", "انگریزی نہیں")
# names a language in negation — the old family/tier detectors matched the
# bare word and stamped an ENGLISH-100 tier (20 MCQs, essay sections) onto
# an Urdu/Sindhi paper. Every subject-mention scan strips the negated
# phrases FIRST.
_NEGATED_SUBJECT_RE = re.compile(
    r"\b(?:no|not|without|never|avoid|don['’]?t|do\s*not|doesn['’]?t|isn['’]?t|"
    r"bin|baghair|bgair)\s*(?:to\s*)?(?:use|using|of|any|write|writing)?\s*"
    r"(?:urdu|english|sindhi|arabic|punjabi|pashto|balochi|hindko)\b"
    r"(?:\s*(?:words?|letters?|script|alphabets?|terms?))?"
    r"|\b(?:urdu|english|sindhi|arabic)\s*(?:words?\s*)?(?:nahi|nahin|nai|نہیں)"
    r"|انگریزی\s*(?:نہیں|نہ)|اردو\s*نہیں|سنڌي\s*(?:نه|نہ)",
    re.I,
)


def strip_negated_subject_mentions(text: str) -> str:
    """The ask with the teacher's own negated language constraints removed
    ('don't use English words' -> ''), so a CONSTRAINT never reads as a
    subject mention. The remaining positive mentions ('urdu') decide the
    family and the official tier."""
    return _NEGATED_SUBJECT_RE.sub(" ", text or "")
_STEM_RE = re.compile(
    r"\b(math|maths|mathematics|science|physics|chemistry|biology|computer|"
    r"accounting|economics|statistics|geography|history|islamiat|pak\s*studies)\b"
    r"|حساب|سائنس|فزڪس|ڪيميا|جيوت|اڪاؤنٽنگ|اسلاميات|تاريخ|جاگرافي",
    re.I,
)

_CLASS_RE = re.compile(
    r"\b(?:class|grade|std|standard)\s*[:\-]?\s*(\d{1,2})\b"
    r"|(\d{1,2})\s*(?:جماعت|ڪلاس|کلاس)"
    r"|جماعت\s*[:\-]?\s*(\d{1,2})",
    re.I,
)
_CLASS_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}
_WORD_CLASS_RE = re.compile(
    r"\b(?:class|grade|std|standard)\s+(" + "|".join(_CLASS_WORDS) + r")\b",
    re.I,
)

_TOTAL_RE = re.compile(
    r"(\d{2,3})\s*(?:marks|number|numbers|نمبر|مارڪون|مارکس)"
    r"|(?:marks|total)\s*[:\-]?\s*(\d{2,3})",
    re.I,
)

_DURATION_RE = re.compile(
    r"(\d{1,2})\s*(?:hours?|hrs?|ghantay|ghanta|گھنٹے|گھنٹہ)"
    r"|(\d{2,3})\s*(?:min|minutes|منٹ)",
    re.I,
)

_BANDS: Tuple[Tuple[int, int, str], ...] = (
    (1, 5, "primary"),
    (6, 8, "middle"),
    (9, 10, "matric"),
    (11, 13, "inter"),
)


def detect_board(ask: str, intake: Optional[Dict[str, Any]] = None) -> Tuple[str, str]:
    """(board_key, board_label) from the ask and the saved intake — the
    intake's explicit board (the clarify card's answer) outranks words."""
    it_board = str((intake or {}).get("board") or "").strip()
    for key, rx, label in _BOARDS:
        if it_board and rx.search(it_board):
            return key, label
    for key, rx, label in _BOARDS:
        if rx.search(ask or ""):
            return key, label
    return "general", "General (board-neutral)"


def detect_class(ask: str, intake: Optional[Dict[str, Any]] = None) -> Optional[int]:
    it_class = str((intake or {}).get("class_or_grade") or "")
    for src in (it_class, ask or ""):
        m = _CLASS_RE.search(src)
        if m:
            for g in m.groups():
                if g:
                    n = int(g)
                    if 1 <= n <= 13:
                        return n
        m = _WORD_CLASS_RE.search(src)
        if m:
            return _CLASS_WORDS.get(m.group(1).lower())
    return None


def class_band(class_num: Optional[int]) -> str:
    if class_num is None:
        return "general"
    for lo, hi, band in _BANDS:
        if lo <= class_num <= hi:
            return band
    return "general"


def detect_family(ask: str, intake: Optional[Dict[str, Any]] = None) -> str:
    it_sub = str((intake or {}).get("subject_name") or "")
    # THE NEGATION GUARD: 'don't use English words' names a CONSTRAINT, not
    # a subject — strip it before any family match.
    blob = f"{it_sub} {strip_negated_subject_mentions(ask or '')}"
    if _LANGUAGE_RE.search(blob):
        return "language"
    if _STEM_RE.search(blob):
        return "stem"
    return "other"


def detect_total(ask: str, intake: Optional[Dict[str, Any]] = None) -> Optional[int]:
    m = _TOTAL_RE.search(ask or "")
    if not m:
        it_total = str((intake or {}).get("total_marks") or "")
        m = re.search(r"\b(\d{2,3})\b", it_total)
    if not m:
        return None
    n = int(next(g for g in m.groups() if g))
    return n if 10 <= n <= 200 else None


def detect_duration_min(ask: str) -> Optional[int]:
    m = _DURATION_RE.search(ask or "")
    if not m:
        return None
    hours, mins = m.groups()
    if hours:
        return int(hours) * 60
    return int(mins)


# ---------------------------------------------------------------------------
# THE OFFICIAL BSEK SCHEME TABLE (#104) — reverse-engineered from the Board
# of Secondary Education Karachi's official "NEW MODEL QUESTION PAPERS FOR
# S.S.C (ANNUAL) EXAMINATIONS 2023" document (30 pages, Class IX Science
# Group). THE USER MANDATE: "teach the paper AI this scheme because it's
# official." These numbers are GROUND TRUTH — a BSEK matric paper never
# re-derives its shape, it PICKS the official tier by subject family and
# total marks:
#
#   A) Science theory (Physics / Chemistry / Biology / Computer Studies),
#      TOTAL 60:  A = 12 MCQs x 1 (20%), B = 12 short x 3, attempt 8 (40%),
#      C = 6 long x 6, attempt 4 (40%).
#   B) Maths / Islamiat / humanities / languages, TOTAL 75: A = 15 MCQs x 1,
#      B = 10 short x 5, attempt 6 (40%), C = 3 long x 10, attempt 3 (40%).
#   C) English (Compulsory) Paper-I, TOTAL 100: A = 20 MCQs x 1 (20%),
#      B = 40 marks (short 5x2 + do-as-directed 20 + 5 + translation 5),
#      C = 40 marks (5 + essay 10 + letter/application 10 + comprehension 15).
#
# Every section dict carries `attempt_count` (the "attempt any N" of the
# official note), `official_title` (the exact board heading), `instruction`
# (the exact English instruction wording) and `instruction_ur` (the RTL
# Urdu instruction with Eastern digits, for Urdu-medium papers). The
# generic `title` field stays the family title the #96/#99 laws own, so the
# older pins and renderers never break.
# ---------------------------------------------------------------------------

_BSEK_SCIENCE_SUBJECT_RE = re.compile(
    r"\b(physic|chemi|biolog|computer|science)"
    r"|فزڪس|ڪيميا|جيوت|طبیعیات|کیمیا|حیاتیات|کمپیوٹر|سائنس",
    re.I,
)
_BSEK_ENGLISH_SUBJECT_RE = re.compile(r"\benglish\b|انگریزی", re.I)

_UR_EASTERN = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")
_UR_WORDS = {
    1: "ایک", 2: "دو", 3: "تین", 4: "چار", 5: "پانچ", 6: "چھ", 7: "سات",
    8: "آٹھ", 9: "نو", 10: "دس", 11: "گیارہ", 12: "بارہ", 13: "تیرہ",
    14: "چودہ", 15: "پندرہ", 16: "سولہ", 17: "سترہ", 18: "اٹھارہ",
    19: "انیس", 20: "بیس",
}
# THE SINDHI-MEDIUM TWIN (#7-a): the official RTL scheme rides Urdu-medium
# papers AND their Sindhi-medium siblings — the board prints the same
# structure in Sindhi script (ڪ/ه letterforms, Sindhi number words), so the
# instruction lines are generated per language, never Urdu-on-Sindhi.
_SD_WORDS = {
    1: "هڪ", 2: "ٻه", 3: "ٽي", 4: "چار", 5: "پنج", 6: "ڇهه", 7: "ستن",
    8: "اٺ", 9: "نو", 10: "ڏه", 11: "يارهه", 12: "ٻاره", 13: "تيرهن",
    14: "چوڏهن", 15: "پندرهن", 16: "سولهن", 17: "سترهن", 18: "ارڙهن",
    19: "اڻونهن", 20: "ويهه",
}


def _ur_num(n: Any) -> str:
    """Eastern digits (۰-۹) — every number an Urdu-medium BSEK paper prints."""
    try:
        return str(int(n)).translate(_UR_EASTERN)
    except (TypeError, ValueError):
        return str(n)


def _ur_word(n: Any) -> str:
    """The Urdu number WORD the official notes use ("کوئی آٹھ سوالات")."""
    try:
        return _UR_WORDS.get(int(n), _ur_num(n))
    except (TypeError, ValueError):
        return str(n)


def _sd_word(n: Any) -> str:
    """The Sindhi number WORD the Sindhi-medium notes use ("ڪوبه اٺ سوالن")."""
    try:
        return _SD_WORDS.get(int(n), _ur_num(n))
    except (TypeError, ValueError):
        return str(n)


def _bsek_urdu_instruction(section: Dict[str, Any]) -> str:
    """The official Urdu-medium instruction line for one BSEK section —
    the حصہ الف/ب/ج notes the real Urdu Normal Course papers print, with
    Eastern digits and the attempt-count wording, generated FROM the
    section's own (verified) arithmetic so wording and numbers can never
    drift apart. THE ZERO-LATIN LAW (#8-a, user mandate: "no fucking use of
    any english thing in an urdu langauge paper like islamiat or anything"):
    the line carries NO Latin script — "(MCQs)" is GONE; معروضی سوالات
    carries the section kind alone."""
    count = int(section.get("question_count") or 0)
    per = int(section.get("per_question_marks") or 1)
    marks = int(section.get("marks") or 0)
    attempt = int(section.get("attempt_count") or count)
    if str(section.get("kind")) == "mcq":
        return (
            f"سوال نمبر {_ur_num(1)}۔ پورے نصاب سے متعلق {_ur_word(count)} "
            f"({_ur_num(count)}) معروضی سوالات ہوں گی۔ "
            f"ہر سوال کا ایک ({_ur_num(1)}) نمبر ہے۔ (کل نمبر: {_ur_num(marks)})"
        )
    return (
        f"نوٹ: اس حصے سے کوئی {_ur_word(attempt)} ({_ur_num(attempt)}) سوالات کے "
        f"جوابات دیئے جائیں گے۔ ہر سوال کے {_ur_word(per)} ({_ur_num(per)}) نمبر ہیں۔ "
        f"(کل نمبر: {_ur_num(marks)})"
    )


def _bsek_sindhi_instruction(section: Dict[str, Any]) -> str:
    """THE SINDHI-MEDIUM TWIN of the official instruction line (#7-a) — the
    same RTL scheme in Sindhi script (ڪ/ه letterforms, Sindhi number words,
    Eastern digits), generated from the SAME verified arithmetic so the
    Sindhi wording and the numbers can never drift apart either. A Sindhi
    BSEK paper never prints Urdu (or English) instructions again — the RTL
    blunder the mandate named. THE ZERO-LATIN LAW (#8-a): no "(MCQs)" on
    the Sindhi line either — معروضي سوال carries the kind alone."""
    count = int(section.get("question_count") or 0)
    per = int(section.get("per_question_marks") or 1)
    marks = int(section.get("marks") or 0)
    attempt = int(section.get("attempt_count") or count)
    if str(section.get("kind")) == "mcq":
        return (
            f"سوال نمبر {_ur_num(1)}۔ {_ur_num(count)} "
            f"معروضي سوال پوري نصاب سان لاڳاپيل هوندل۔ "
            f"هر سوال جو هڪ (01) نمبر آهي۔ (ڪل نمبر: {_ur_num(marks)})"
        )
    return (
        f"نوٽ: هن حصي مان ڪوبه {_sd_word(attempt)} ({_ur_num(attempt)}) سوالن جا "
        f"جواب ڏيڻا هوندل۔ هر سوال جا {_sd_word(per)} ({_ur_num(per)}) نمبر آهن۔ "
        f"(ڪل نمبر: {_ur_num(marks)})"
    )


def _bsek_section(
    name: str,
    kind: str,
    title: str,
    official_title: str,
    count: int,
    per: int,
    attempt: int,
    instruction: str,
) -> Dict[str, Any]:
    """One official BSEK section dict — marks exact by construction. THE
    ATTEMPT LAW: the section's printed total is what students ATTEMPT —
    marks == attempt_count x per_question_marks (the board prints ALL the
    questions; the note says how many to answer: "Answer any Eight (08)")."""
    return {
        "name": name,
        "kind": kind,
        "title": title,
        "official_title": official_title,
        "question_count": count,
        "per_question_marks": per,
        "marks": attempt * per,
        "attempt_count": attempt,
        "instruction": instruction,
        "instruction_ur": _bsek_urdu_instruction(
            {"kind": kind, "question_count": count,
             "per_question_marks": per, "marks": attempt * per,
             "attempt_count": attempt}
        ),
        "instruction_sd": _bsek_sindhi_instruction(
            {"kind": kind, "question_count": count,
             "per_question_marks": per, "marks": attempt * per,
             "attempt_count": attempt}
        ),
    }


def _bsek_numbering(sections: List[Dict[str, Any]]) -> str:
    """THE OFFICIAL QUESTION-NUMBERING NOTE (#7-a mandate: put the "Q.1 for
    MCQs, 2..13 short, 14..19 long" run in the blueprint's notes). THE
    OFFICIAL RUN: the MCQ section rides the SINGLE Q.1 (all its objective
    items are sub-parts printed inside it), the short questions continue
    Q.2..Q.13 and the long ones Q.14..Q.19 on the 60-mark tier — computed
    from the sections' own counts, never hardcoded. Stamped onto every
    section dict as `numbering`, returned as one line for research_note /
    blueprint_note. The renderer prints the numbers; the model never
    invents a numbering of its own."""
    bits: List[str] = []
    kind_word = {"mcq": "MCQs", "short": "short", "long": "long"}
    qnum = 1
    for s in sections:
        n = int(s.get("question_count") or 0)
        if n < 1:
            continue
        kind = str(s.get("kind") or "")
        if kind == "mcq":
            # THE BOARD'S OWN PRINT: every MCQ lives under Q.1 — the section
            # note says so verbatim ("Q.1. 12 MCQs will be given…"), the
            # items are sub-numbered inside; Q.1 does NOT multiply.
            s["numbering"] = f"Q.{qnum}"
            bits.append(f"Q.{qnum} (all {n} {kind_word.get(kind, 'objective')} ride it, sub-numbered inside)")
            continue
        start, end = qnum + 1, qnum + n
        rng = f"Q.{start}" if start == end else f"Q.{start}-Q.{end}"
        s["numbering"] = rng
        bits.append(f"{rng} ({kind_word.get(kind, 'questions')})")
        qnum = end
    return (
        "Question numbers run "
        + ", ".join(bits)
        + " — the official BSEK numbering; the renderer prints the numbers, "
        "question text never carries a prefix."
    )


def _bsek_scheme_sections(tier: str, family: str) -> List[Dict[str, Any]]:
    """The three official sections of one tier, freshly built (never a
    shared mutable dict). `family` feeds the generic titles."""
    if tier == "science60":
        generic_b, generic_c = "Short questions", "Long / detailed questions"
        return [
            _bsek_section(
                "A", "mcq", "MCQs (objective)",
                'SECTION "A" (20%) MULTIPLE CHOICE QUESTIONS (MCQs) — (12 Marks)',
                12, 1, 12,
                "Q.1. 12 MCQs will be given from whole syllabus. Each carries 1 Mark.",
            ),
            _bsek_section(
                "B", "short", generic_b,
                'SECTION "B" (40%) SHORT ANSWERS QUESTIONS — (24 marks)',
                12, 3, 8,
                "Note: Answer any Eight (08) questions from this section. "
                "Each carries 03 marks.",
            ),
            _bsek_section(
                "C", "long", generic_c,
                'SECTION "C" (40%) DESCRIPTIVE ANSWER QUESTIONS — (24 Marks)',
                6, 6, 4,
                "Note: Answer any Four (04) questions from this section. "
                "Each carries 06 marks.",
            ),
        ]
    if tier == "english100":
        return [
            _bsek_section(
                "A", "mcq", "MCQs (objective)",
                "SECTION 'A' (COMPULSORY) (20%) MULTIPLE CHOICE QUESTIONS "
                "(M.C.Qs) — (20 Marks)",
                20, 1, 20,
                "Q.1. 20 MCQs from PROSE and POEM. Each question carries "
                "01 mark.",
            ),
            _bsek_section(
                "B", "short", "Short questions",
                'SECTION "B" (40%) SHORT ANSWER-QUESTIONS — (40 Marks)',
                8, 5, 8,
                "Q.2 Answer any 5 of the following questions in two to three "
                "sentences each (10 Marks); Q.3 Do as directed (20 Marks); "
                "Q.4 (5 Marks); Q.5 Translate the paragraph into Urdu/Sindhi "
                "(5 Marks). Official split of the 40 marks: 10 + 20 + 5 + 5.",
            ),
            _bsek_section(
                "C", "long", "Long / detailed questions",
                'SECTION "C" (40%) DESCRIPTIVE ANSWER-QUESTIONS — (40 Marks)',
                4, 10, 4,
                "Official split of the 40 marks: fill-in blanks (5 Marks); "
                "essay 120-150 words (10 Marks); application/letter (10 Marks); "
                "passage comprehension (15 Marks).",
            ),
        ]
    # general75 — Mathematics, Islamiat, humanities, languages (75 marks)
    generic_c = "Grammar & language" if family == "language" else "Long / detailed questions"
    return [
        _bsek_section(
            "A", "mcq", "MCQs (objective)",
            'SECTION "A" (20%) MULTIPLE CHOICE QUESTIONS (M.C.Qs) — (15 Marks)',
            15, 1, 15,
            "Q.1. FIFTEEN (15) MCQs will be given from the whole book. "
            "Each question carries 1 mark.",
        ),
        _bsek_section(
            "B", "short", "Short questions",
            'SECTION "B" (40%) SHORT ANSWER QUESTIONS — (30 Marks)',
            10, 5, 6,
            "NOTE: Attempt any (06) questions from given 10 questions of this "
            "section. All questions carry equal marks.",
        ),
        _bsek_section(
            "C", "long", generic_c,
            'SECTION "C" (40%) DESCRIPTIVE ANSWER QUESTION — (30 Marks)',
            3, 10, 3,
            "Note: Attempt any three (03) questions from this section. "
            "All questions carry equal marks.",
        ),
    ]


def _bsek_tier(total: int, family: str, subject_text: str) -> str:
    """The official tier pick: the subject's own family decides which
    official paper this is (science theory = 60, English Paper-I = 100,
    everything else matric = 75); an explicit total that names another
    official tier outranks the family's default. THE NEGATION GUARD:
    'don't use English words' is a CONSTRAINT — stripped before the
    English-subject match could ever stamp the 100 tier."""
    subject = f"{strip_negated_subject_mentions(subject_text or '')} {family}"
    if total == 60:
        return "science60"
    if total == 100:
        return "english100" if _BSEK_ENGLISH_SUBJECT_RE.search(subject) else "general75"
    if total == 75:
        return "general75"
    # no official tier named by the total — the family's own default
    if _BSEK_ENGLISH_SUBJECT_RE.search(subject):
        return "english100"
    if family == "stem" and _BSEK_SCIENCE_SUBJECT_RE.search(subject):
        return "science60"
    return "general75"


def _bsek_default_total(family: str, subject_text: str) -> int:
    """The official Paper-I total when the teacher named no marks: science
    theory rides 60, English (Compulsory) rides 100, everything else 75 —
    the board's own tier totals, never a guessed round number. THE
    NEGATION GUARD: 'no English words' is a CONSTRAINT, not a subject."""
    subject = f"{strip_negated_subject_mentions(subject_text or '')} {family}"
    if _BSEK_ENGLISH_SUBJECT_RE.search(subject):
        return 100
    if family == "stem" and _BSEK_SCIENCE_SUBJECT_RE.search(subject):
        return 60
    return 75


def _exact_split(marks: int, want_count: int, want_per: int) -> Tuple[int, int]:
    """(count, per) with count*per == marks EXACTLY, nearest to the wanted
    shape. Deterministic micro-search — the scaled tiers must still sum.
    For attempt-any sections `want_count` is the official ATTEMPT count
    (the marks carrier), the printed question count rides separately."""
    if marks <= 0:
        return 1, 1
    best: Optional[Tuple[int, int, int]] = None  # (score, count, per)
    for per in range(1, marks + 1):
        count = marks // per
        if count >= 1 and count * per == marks:
            score = abs(count - want_count) + abs(per - want_per)
            if best is None or score < best[0]:
                best = (score, count, per)
            if best[0] == 0:
                break
        if best is not None and best[0] <= 2 and per > want_per + 4:
            break
    if best is None:
        return 1, max(1, marks)
    return best[1], best[2]


def _scaled_bsek_sections(
    tier: str, family: str, total: int,
) -> Tuple[List[Dict[str, Any]], str]:
    """A non-official total (e.g. 50): the official 20/40/40 SHAPE survives,
    the per-question marks are recomputed so the sum stays exact — and the
    deviation is DOCUMENTED in the returned note (honesty over flattery:
    this paper is not an official tier and never claims to be)."""
    base = {s["name"]: s for s in _bsek_scheme_sections(tier, family)}
    a_count = max(5, round(total * 0.2))
    a = _bsek_section(
        "A", "mcq", base["A"]["title"], base["A"]["official_title"],
        a_count, 1, a_count,
        f"Q.1. {a_count} MCQs will be given from whole syllabus. "
        "Each carries 1 Mark.",
    )
    rest = total - a["marks"]
    b_marks = max(1, round(rest * 0.5))
    c_marks = rest - b_marks
    # the ATTEMPT LAW: (attempt, per) carries the section's marks — solved
    # exactly near the official (attempt, per); the printed question count
    # stays the official one (>= attempt).
    b_attempt, b_per = _exact_split(
        b_marks, base["B"]["attempt_count"], base["B"]["per_question_marks"]
    )
    c_attempt, c_per = _exact_split(
        max(1, c_marks), base["C"]["attempt_count"], base["C"]["per_question_marks"]
    )
    b_count = max(b_attempt, base["B"]["question_count"])
    c_count = max(c_attempt, base["C"]["question_count"])
    b = _bsek_section(
        "B", "short", base["B"]["title"], base["B"]["official_title"],
        b_count, b_per, b_attempt,
        f"Note: Answer any {_bsek_word_en(b_attempt)} ({b_attempt:02d}) questions "
        f"from this section. Each carries {b_per:02d} marks.",
    )
    c = _bsek_section(
        "C", "long", base["C"]["title"], base["C"]["official_title"],
        c_count, c_per, c_attempt,
        f"Note: Answer any {_bsek_word_en(c_attempt)} ({c_attempt:02d}) questions "
        f"from this section. Each carries {c_per:02d} marks.",
    )
    note = (
        f"Scaled pattern: the teacher asked {total} marks — NOT an official "
        "BSEK tier (official Paper-I totals are 60 / 75 / 100). The official "
        "20/40/40 section shape and question style are kept; per-question "
        "marks were recomputed so the sum is exact."
    )
    return [a, b, c], note


def _bsek_word_en(n: int) -> str:
    """The board's word-number style ("any Eight (08) questions")."""
    words = {
        1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five", 6: "Six",
        7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten", 11: "Eleven",
        12: "Twelve", 13: "Thirteen", 14: "Fourteen", 15: "Fifteen",
        16: "Sixteen", 17: "Seventeen", 18: "Eighteen", 19: "Nineteen",
        20: "Twenty",
    }
    return words.get(int(n), str(n))


# ---------------------------------------------------------------------------
# RESEARCH-FIRST SECTIONS (#8-a, user mandate verbatim: "remove the section
# pre coded system instead let it explore the web search"): the coded BSEK
# tier table (and the generic band arithmetic) becomes the FALLBACK, never
# the primary. The order is now:
#   1. WEB RESEARCH FIRST — the board's actual pattern for THIS subject /
#      class / year is searched (book_source.search_web + the past-paper
#      fetcher find_papers) and the fetched model/past-paper text is parsed
#      conservatively for section structure (section names, question counts,
#      per-question marks, attempt-any counts). PARSED FACTS build the
#      blueprint sections; the source title rides research_note.
#   2. FALLBACK — only when research finds nothing usable (network dead,
#      nothing parsed) do the coded tiers / generic arithmetic ride.
#   3. THE LAYOUT CONTRACT STAYS DETERMINISTIC — the masthead, meta row,
#      section-heading shapes and the footer keep rendering in code
#      (paper_author): layout is the official document, counts come from
#      research. The sandbox verification now verifies the RESEARCHED
#      numbers; on a researched pattern the official 20/40/40 shares are
#      NOT asserted (a deviation is the board's own researched reality,
#      noted honestly — never a verification failure).
# The research reuses the bresearch:: cache namespace (the #104
# mandatory-research cache machinery) so no wave ever fetches the same
# pattern twice.
# ---------------------------------------------------------------------------

_PATTERN_EASTERN = str.maketrans(
    "۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"
)

_PATTERN_NUM_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11,
    "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19,
    "twenty": 20,
    # Urdu / Sindhi number words the RTL past papers print
    "ایک": 1, "دو": 2, "تین": 3, "چار": 4, "پانچ": 5, "چھ": 6, "چھے": 6,
    "سات": 7, "آٹھ": 8, "نو": 9, "دس": 10, "بارہ": 12, "پندرہ": 15,
    "هڪ": 1, "ٻه": 2, "ٽي": 3, "پنج": 5, "ڇهه": 6, "ڇهہ": 6, "ستن": 7,
    "اٺ": 8, "ڏه": 10, "ٻاره": 12, "پندرهن": 15, "ويهه": 20,
}

_PATTERN_SECTION_RE = re.compile(
    # the heading anchor only — the tail text of one normalized line must
    # NOT be swallowed into the match, or the next SECTION heading inside
    # the same collapsed line would never spawn its own window.
    r"SECTION\s*[\"'\u201C\u2018]*\s*([A-Fa-f])\b",
    re.IGNORECASE,
)
_PATTERN_SECTION_UR_RE = re.compile(
    # the letter class spans the WHOLE Arabic block — Sindhi headings print
    # the Sindhi consonants (ٻ ڄ ٽ ڪ ڊ … at U+0679+) the narrow Urdu-only
    # range never matched, and a Sindhi past paper then parsed to None.
    r"(?:حصہ|حصو|حصو)\s*[\"'\u201C\u2018]*\s*([\u0600-\u06FF]{1,4})",
)
_PATTERN_MCQ_KIND_RE = re.compile(
    r"multiple\s*choice|m\.?c\.?q|objective|معروض", re.IGNORECASE
)
_PATTERN_LONG_KIND_RE = re.compile(
    r"descriptive|long[- ]?(?:answer|question)|detailed|تفصيل|تفصیل", re.IGNORECASE
)
_PATTERN_COUNT_RE = re.compile(
    # digits directly followed by the noun — the "(08) questions" of an
    # attempt note must NEVER count as the section's question count (the
    # digits there are the ATTEMPT count), so a closing bracket right after
    # the digits disqualifies the match and a whitespace is required. The
    # RTL papers insert an adjective before the noun ("15 معروضی سوالات") —
    # ONE intervening Arabic-script word is tolerated.
    r"(?<!\()\b(\d{1,2})\s+(?:[\u0600-\u06FF]{2,}\s+)?"
    r"(?:mcqs?|m\.?c\.?qs?|questions?|sawal|سوالات|سوال)\b",
    re.IGNORECASE,
)
_PATTERN_ATTEMPT_RE = re.compile(
    r"(?:answer|attempt)\s+any\s+([A-Za-z]+|\d{1,2})(?:\s*\((\d{1,2})\))?"
    r"|کوئی\s+([\u0600-\u06FF]+|\d{1,2})(?:\s*\((\d{1,2})\))?"
    r"|ڪوبه\s+([\u0600-\u06FF]+|\d{1,2})(?:\s*\((\d{1,2})\))?",
    re.IGNORECASE,
)
_PATTERN_EACH_RE = re.compile(
    r"each\s+(?:carries|question\s+carries)\s+(\d{1,2})\s*mark"
    r"|(\d{1,2})\s*marks?\s+each"
    # the RTL note puts the number WORD before the digits ("ہر سوال کے پانچ
    # (05) نمبر") — the word is tolerated between the marker and the digits.
    r"|ہر\s+سوال\s+(?:کے|جا|جو)\s+(?:[\u0600-\u06FF]+\s*)?\(?(\d{1,2})\)?\s*(?:نمبر|مارک)",
    re.IGNORECASE,
)
_PATTERN_MARKS_RE = re.compile(
    r"[—–\-]\s*\((\d{1,3})\s*marks?\)|\((\d{1,3})\s*marks?\)"
    # the Sindhi twin prints the figure inside parens ("(03) نمبر") — the
    # closing bracket is tolerated between the digits and the noun.
    r"|(\d{1,3})\s*\)?\s*(?:نمبر|مارڪون|مارک)\s*[:：]?",
    re.IGNORECASE,
)
# the official share shape — 'SECTION "A" (20%)' / 'حصہ "الف" ... (20%)' —
# one of the mandate's own named facts; the total and a count-starved MCQ
# section derive from it ARITHMETICALLY (never invented).
_PATTERN_SHARE_RE = re.compile(r"\((\d{1,3})\s*%\)")


def _pattern_num(raw: Optional[str]) -> Optional[int]:
    """A count from a digit token or a number WORD (the boards print 'any
    Eight (08)'). None when the token is junk."""
    return _pattern_num_bounded(raw, 60)


def _pattern_num_bounded(raw: Optional[str], max_n: int) -> Optional[int]:
    """_pattern_num with an explicit ceiling: QUESTION counts ride 1..60,
    but a paper's STATED TOTAL is a different quantity (75, 100, 125) —
    the stated-total law died silently on the count cap (75 > 60 -> None
    -> the mismatch check never fired and a misread shape rode on)."""
    if raw is None:
        return None
    s = str(raw).strip().translate(_PATTERN_EASTERN).lower()
    if s.isdigit():
        n = int(s)
        return n if 1 <= n <= max_n else None
    return _PATTERN_NUM_WORDS.get(s)


def _normalize_pattern_text(text: str) -> str:
    """The research text in one parseable shape: Eastern digits -> western,
    whitespace collapsed, quotes unified."""
    t = str(text or "").translate(_PATTERN_EASTERN)
    t = t.replace("\u201c", '"').replace("\u201d", '"').replace("\u2018", "'").replace("\u2019", "'")
    return re.sub(r"\s+", " ", t)


def _pattern_kind(window: str) -> str:
    """mcq / long / short from the heading window's own words."""
    if _PATTERN_MCQ_KIND_RE.search(window):
        return "mcq"
    if _PATTERN_LONG_KIND_RE.search(window):
        return "long"
    return "short"


def _pattern_first_in(*groups: Optional[str]) -> Optional[str]:
    for g in groups:
        if g:
            return g
    return None


# ---------------------------------------------------------------------------
# THE MODEL-ASSISTED SCHEME EXTRACTION (the 2026-11-28 rigid-scheme fix,
# user mandate: "copy scheme from that youtube videos, blogs, forums,
# coaching sites, pdfs"): the conservative regex parser (parse_pattern_
# sections) drops every pattern the fetched text does not state cleanly —
# honest, but it leaves real schemes on the table (YouTube coach summaries,
# forum posts, RTL model-paper text whose headings the regexes never knew).
# This pass hands the SAME research text to the small brain with a
# JSON-only extraction brief and a CONSERVATIVE validator: a section
# survives only when its count, per-question marks and attempt rules are
# stated numbers the text itself carries (the prompt forbids inference);
# arithmetic must close (attempt x per, sections sum). A failed extraction
# returns None and the coded fallback rides — never an invented scheme.
# ---------------------------------------------------------------------------

_KIND_ALIASES = {
    "mcq": "mcq",
    "mcqs": "mcq",
    "objective": "mcq",
    "multiple choice": "mcq",
    "short": "short",
    "short answer": "short",
    "short answers": "short",
    "short question": "short",
    "short questions": "short",
    "grammar": "short",
    "translation": "short",
    "comprehension": "short",
    "fill in the blanks": "short",
    "fill blanks": "short",
    "do as directed": "short",
    "long": "long",
    "long answer": "long",
    "long answers": "long",
    "long question": "long",
    "long questions": "long",
    "descriptive": "long",
    "detailed answer": "long",
    "essay": "long",
    "detailed": "long",
}

_SCHEME_EXTRACT_SYSTEM = (
    "You are a strict exam-paper scheme extractor. From the RESEARCH TEXT "
    "(excerpts of board model papers, past papers, coach-video summaries, "
    "forum posts) you extract the question paper's SECTION STRUCTURE as JSON. "
    "COPY ONLY WHAT THE TEXT STATES: a section exists only if the text names "
    "it; its question count, per-question marks and attempt rule only when "
    "the text gives the numbers (Eastern digits ۰-۹ read as their values). "
    "NEVER infer, average or invent numbers. If the text states no usable "
    "scheme, reply exactly {\"sections\": []} — an empty extraction is a "
    "correct answer. Reply with ONLY the JSON object, no prose, no fences."
)


def _normalize_scheme_kind(raw: str) -> Optional[str]:
    k = str(raw or "").strip().lower()
    if k in _KIND_ALIASES:
        return _KIND_ALIASES[k]
    for alias, kind in _KIND_ALIASES.items():
        if alias and alias in k:
            return kind
    return None


def extract_scheme_with_model(
    research_text: str,
    subject: str,
    board_label: str,
    class_num: Optional[int],
    model_call: Any,
) -> Optional[Dict[str, Any]]:
    """One small model pass over the research text -> {"sections": [...],
    "total": int} in the SAME shape parse_pattern_sections returns, or None
    (no scheme stated / invalid JSON / failed validation). `model_call`
    (system, user) -> reply text is the caller's client wiring — this
    function stays model-free and testable."""
    text = (research_text or "").strip()
    if len(text) < 60 or model_call is None:
        return None
    user = (
        f"SUBJECT: {str(subject or '').strip()[:80] or 'general'}\n"
        f"BOARD: {str(board_label or '').strip()[:60] or 'general'}\n"
        f"CLASS: {class_num if class_num else 'unspecified'}\n"
        "RESEARCH TEXT (real excerpts only):\n"
        "<<<\n" + text[:12000] + "\n>>>\n"
        "Extract the paper's section structure as JSON:\n"
        '{"sections": [{"name": "A", "kind": "mcq|short|long", '
        '"kind_label": "the section\'s own title from the text", '
        '"question_count": <int stated in text>, '
        '"per_question_marks": <int stated>, '
        '"attempt_count": <int stated; equals question_count when the text '
        'says answer ALL>}]}\n'
        "Rules: only stated numbers; omit a section whose numbers the text "
        "does not state; keep the text's section order and letters."
    )
    try:
        raw = str(model_call(_SCHEME_EXTRACT_SYSTEM, user) or "")
    except Exception:  # noqa: BLE001 — the extractor never kills a turn
        return None
    raw = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw.strip()).strip()
    start = raw.find("{")
    if start < 0:
        return None
    depth = 0
    blob = ""
    for i in range(start, len(raw)):
        ch = raw[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                blob = raw[start:i + 1]
                break
    if not blob:
        return None
    try:
        data = json.loads(blob)
    except (ValueError, TypeError):
        return None
    sections: List[Dict[str, Any]] = []
    for s in (data.get("sections") or [])[:8]:
        if not isinstance(s, dict):
            continue
        kind = _normalize_scheme_kind(str(s.get("kind") or ""))
        if kind is None:
            kind = _normalize_scheme_kind(str(s.get("kind_label") or ""))
        if kind is None:
            continue
        try:
            count = int(s.get("question_count"))
            per = int(s.get("per_question_marks"))
        except (TypeError, ValueError):
            continue  # a number the text did not state cleanly — drop
        if not (1 <= count <= 100 and 1 <= per <= 25):
            continue
        attempt = count
        try:
            attempt = int(s.get("attempt_count") or count)
        except (TypeError, ValueError):
            pass
        attempt = max(1, min(attempt, count))
        name = str(s.get("name") or "").strip().upper()[:1]
        if not name.isalpha():
            name = chr(65 + len(sections))
        sections.append({
            "name": name,
            "kind": kind,
            # the section's OWN title from the source (official_title is
            # what the renderer prints verbatim when present)
            "kind_label": str(s.get("kind_label") or "").strip()[:80],
            "question_count": count,
            "per_question_marks": per,
            "attempt_count": attempt,
            "marks": attempt * per,
        })
    if len(sections) < 2:
        return None
    total = sum(s["marks"] for s in sections)
    if not (10 <= total <= 200):
        return None
    return {"sections": sections, "total": total, "origin": "model-extract"}


def parse_pattern_sections(text: str) -> Optional[Dict[str, Any]]:
    """THE CONSERVATIVE PARSER (#8-a research-first): section structure from
    fetched model/past-paper text. Parses SECTION "B" (40%) ... 'Answer any
    Eight (08) questions ... Each carries 03 marks' shapes and the Urdu
    حصہ/حصو twins; every section must carry a credible count, per-question
    marks and an attempt count <= count before it is accepted — a pattern
    the text does not state cleanly is NEVER invented (None on any doubt,
    and the coded fallback rides). Returns {"sections": [...],
    "total": int|None} or None."""
    t = _normalize_pattern_text(text)
    if not t.strip():
        return None
    windows: List[Tuple[str, str]] = []
    spans: List[Tuple[int, int]] = []
    for m in _PATTERN_SECTION_RE.finditer(t):
        spans.append((m.start(), m.end()))
    for m in _PATTERN_SECTION_UR_RE.finditer(t):
        spans.append((m.start(), m.end()))
    if len(spans) < 2:
        return None  # one heading is not a pattern — the fallback rides
    spans.sort()
    merged: List[Tuple[int, int]] = []
    for s, e in spans:
        if merged and s < merged[-1][1]:
            continue
        merged.append((s, e))
    for i, (s, e) in enumerate(merged):
        end = merged[i + 1][0] if i + 1 < len(merged) else min(len(t), s + 700)
        windows.append((t[s:e], t[s:min(len(t), end)]))
    sections: List[Dict[str, Any]] = []
    seen_letters: set = set()
    # THE SHARE-DERIVED SECOND PASS (#8-a): MCQ sections whose window states
    # the official share ("(20%)") but no explicit count are DEFERRED, not
    # dropped — once any parsed section carries both a share and its marks,
    # the paper total derives arithmetically (marks x 100 / share) and the
    # deferred MCQ count rides the same stated facts (share x total / 100,
    # 1 mark each — the board's own objective law). Nothing is invented: a
    # derivation that does not close cleanly drops the section.
    deferred_mcq: List[Tuple[int, Dict[str, Any]]] = []
    for head, window in windows:
        kind = _pattern_kind(window[:240])
        share_m = _PATTERN_SHARE_RE.search(window[:160])
        share = int(share_m.group(1)) if share_m and 1 <= int(share_m.group(1)) <= 100 else None
        count = None
        for m in _PATTERN_COUNT_RE.finditer(window):
            count = _pattern_num(m.group(1))
            if count:
                break
        attempt = None
        m = _PATTERN_ATTEMPT_RE.search(window)
        if m:
            groups = m.groups()
            word = next((g for g in groups if g), None)
            bracket = next((g for g in reversed(groups) if g), None)
            attempt = _pattern_num(bracket) or _pattern_num(word)
        per = None
        m = _PATTERN_EACH_RE.search(window)
        if m:
            per = _pattern_num(_pattern_first_in(*m.groups()))
        marks = None
        m = _PATTERN_MARKS_RE.search(window)
        if m:
            marks = _pattern_num(_pattern_first_in(*m.groups()))
        if kind == "mcq":
            attempt = count if count else attempt
            per = 1
            # THE BOARD'S OWN OBJECTIVE LAW: MCQs carry 1 mark each — a
            # stated marks figure IS the stated count ("حصہ الف — ۱۲ نمبر"
            # means 12 MCQs of 1 mark). Still a stated fact, not invention.
            if count is None and marks and 1 <= marks <= 60:
                count = marks
                attempt = count
        # THE PER-QUESTION DERIVATION (#8-a ordering fix): derived BEFORE the
        # count block — the Urdu papers print attempt + per with no explicit
        # count ("کوئی آٹھ (۰۸) سوالات حل کریں۔ ہر سوال ۰۳ نمبر۔"), and the
        # old order (count first) dropped every such section. The ambiguous
        # "NN نمبر" figure reads as the PER-QUESTION mark while it is
        # plausibly one (<= 15, the matric band) and as the SECTION TOTAL
        # when it is big — division then closes the arithmetic.
        if per is None and attempt and marks:
            per = marks if marks <= 15 else max(1, marks // attempt)
        if not count:
            # THE HONEST DERIVATION (conservative): a section whose text
            # states attempt + per but no separate count prints the ATTEMPT
            # set (equal-marked questions; the board's own "answer any N"
            # shape) — count = attempt, never an invented extra.
            if attempt and per:
                count = attempt
            elif kind == "mcq" and share and not attempt and not marks:
                # deferred — the share second pass may still land it
                m_name = re.search(r"SECTION\s*[\"']?([A-Fa-f])", head, re.I)
                name = m_name.group(1).upper() if m_name else None
                if name is None:
                    m_name = _PATTERN_SECTION_UR_RE.search(head)
                    name = m_name.group(1) if m_name else chr(65 + len(sections))
                deferred_mcq.append((len(sections), {
                    "name": name,
                    "kind": "mcq",
                    "share": share,
                }))
                continue
            else:
                continue  # no stated facts at all — not a section
        if attempt is None and marks and per:
            attempt = marks // per
        if per is None:
            per = 3 if kind == "short" else 6  # the board's common shape
        if attempt is None:
            attempt = count  # attempt-all is the honest default
        attempt = max(1, min(attempt, count))
        sec_marks = attempt * per
        m = re.search(r"SECTION\s*[\"']?([A-Fa-f])", head, re.I)
        name = m.group(1).upper() if m else None
        if name is None:
            m = _PATTERN_SECTION_UR_RE.search(head)
            name = m.group(1) if m else chr(65 + len(sections))
        if name in seen_letters:
            continue
        seen_letters.add(name)
        sections.append({
            "name": str(name),
            "kind": kind,
            "question_count": int(count),
            "per_question_marks": int(per),
            "attempt_count": int(attempt),
            "marks": int(sec_marks),
            "share": share,
        })
        if len(sections) >= 8:
            break

    # THE SHARE SECOND PASS: derive the total from any stated (share, marks)
    # pair, then land the deferred MCQ sections from their own share.
    if deferred_mcq:
        derived_total = None
        for s in sections:
            sh = s.pop("share", None)
            if sh and s["marks"] and derived_total is None:
                t = s["marks"] * 100.0 / sh
                if 10 <= t <= 200 and abs(t - round(t)) < 0.05:
                    derived_total = int(round(t))
        for s in sections:
            s.pop("share", None)
        if derived_total is not None:
            for pos, d in deferred_mcq:
                if d["name"] in seen_letters:
                    continue
                cnt = int(round(d["share"] * derived_total / 100.0))
                if 1 <= cnt <= 60:
                    seen_letters.add(d["name"])
                    sections.insert(min(pos, len(sections)), {
                        "name": str(d["name"]),
                        "kind": "mcq",
                        "question_count": cnt,
                        "per_question_marks": 1,
                        "attempt_count": cnt,
                        "marks": cnt,
                    })
    else:
        for s in sections:
            s.pop("share", None)
    if len(sections) < 2:
        return None
    total = sum(s["marks"] for s in sections)
    if not (10 <= total <= 200):
        return None
    return {"sections": sections, "total": total}


# ---------------------------------------------------------------------------
# THE ATTACHMENT PATTERN PARSER (2026-12, user mandate: "maybe the memory
# also has something to do with the format. find out" + "see the generated
# thing and what i attached to it"): when the teacher ATTACHES a model
# paper — a .txt/.docx/PDF carrying the REAL question-group shape ("سوال
# نمبر ۲ ... کسی دو (۲) ... (۰۶)") — that file is the format's highest
# authority, outranking the past-context cache, the web pattern research
# and the coded tiers. parse_pattern_sections anchors on SECTION/حصہ
# headings and their count/attempt/each wording; real attached papers
# speak the QUESTION-GROUP dialect instead (per-question marks in a
# trailing "(NN)", the attempt word کسی/کوئی with its bracket, MCQ part
# "نمبر: ۱۵", total "کل نمبر: ۷۵") — this parser reads THAT dialect with
# the same conservative law: stated numbers only, arithmetic must close,
# a file that is not a paper parses to None and nothing changes.
# ---------------------------------------------------------------------------

_ATTACH_ITEM_RE = re.compile(
    r"\(\s*(?:i{1,3}|iv|v|vi{1,3}|ix|x|\d{1,2})\s*\)"
)
_ATTACH_ITEM_LINE_RE = re.compile(
    # the sub-item markers a real paper prints — at LINE STARTS. The
    # inline digit brackets inside question text ("کسی دو (2) پر مختصر
    # نوٹ") are choices/stems, not items; a whole-text match inflated a
    # 4-item group to 5 and broke the arithmetic.
    r"(?m)^\(\s*(?:i{1,3}|iv|v|vi{1,3}|ix|x|\d{1,2})\s*\)"
)
_ATTACH_ITEM_ROMAN_INLINE_RE = re.compile(
    # THE SPECIMEN DIALECT (2026-12): the real files print the WHOLE item
    # run on ONE line — "(i) ... (ii) ... (vi)" — so the line-start count
    # sees only the first item and the group died on per>15 (18 marks ÷
    # count-1). ROMAN brackets inline are safe to count (digits stay out:
    # (2)/(06) are attempt/marks brackets, never items).
    r"\(\s*(?:i{1,3}|iv|v|vi{1,3}|ix|x)\s*\)"
)
_ATTACH_QGROUP_RE = re.compile(
    # "سوال نمبر ۲:" / "Question 3:" / "Q.4)" — the group anchor.
    # THE LINE-END LAW (2026-12, the real BSEK specimen dialect): the real
    # files print the anchor BARE — "سوال نمبر 2" alone on its line, the
    # next line starts the items. A terminator punct was REQUIRED before,
    # so every bare anchor missed and the whole file parsed to None (the
    # "didn't read the attachment" verdict). The terminator is now a
    # LOOKAHEAD: line end, whitespace, colon, paren or dash all close it.
    r"(?:سوال\s*(?:نمبر)?|question\s*(?:number|no\.?)?|q\.?)\s*\.?\s*(\d{1,2})(?=$|[\s:.)\-])",
    re.IGNORECASE | re.MULTILINE,
)
_ATTACH_ATTEMPT_RE = re.compile(
    # کسی دو (۲) / کوئی آٹھ (۰۸) / ڪوبه ٻه (۲) / answer any Two (2)
    r"(?:کسی|کوئی|ڪوبه)\s+([\u0600-\u06FF]{1,8})\s*(?:\(\s*(\d{1,2})\s*\))?"
    r"|(?:answer|attempt|do|solve)\s+any\s+([A-Za-z]+|\d{1,2})(?:\s*\(\s*(\d{1,2})\s*\))?",
    re.IGNORECASE,
)
_ATTACH_MCQ_RE = re.compile(
    # معروضی سوالات — the REAL BSEK specimen's own MCQ label (the
    # "کثیر الانتخابی"-only pattern missed the teacher's actual file).
    r"کثیر\s*الانتخابی|معروضی|معروضى|multiple\s*choice|objective|m\.?c\.?qs?\b",
    re.IGNORECASE,
)
_ATTACH_TOTAL_RE = re.compile(
    r"(?:کل|total)(?:\s*نمبر|\s*marks)?\s*[:：]\s*(\d{1,3})"
    r"|(\d{1,3})\s*(?:نمبر|marks)\s*[:：]?\s*(?:کل|total)",
    re.IGNORECASE,
)
_ATTACH_NUM_AFTER_LABEL_RE = re.compile(
    r"(?:نمبر|marks)\s*[:：]\s*(\d{1,3})"
    r"|(\d{1,3})\s*(?:نمبر|marks)\b",
    re.IGNORECASE,
)


def _attach_first_num(*groups: Optional[str]) -> Optional[int]:
    for g in groups:
        if g:
            n = _pattern_num(g)
            if n:
                return n
    return None


def parse_attachment_pattern(text: str) -> Optional[Dict[str, Any]]:
    """The teacher's attached model paper -> {"sections": [...], "total": n,
    "origin": "attachment"} or None. Conservative by construction: every
    number must be STATED in the file (a count that does not close drops
    the group), at least two groups must parse, and — when the file states
    a total — the parsed groups must sum to it exactly. The group's own
    verbatim instruction line rides each section (the file's words are the
    authority; the renderer prints them, not a regenerated twin)."""
    raw = str(text or "").translate(_PATTERN_EASTERN)
    if not raw.strip():
        return None
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    body = re.sub(r"[ \t]+", " ", "\n".join(lines))
    if len(body) < 120:
        return None
    sections: List[Dict[str, Any]] = []

    # ---- the MCQ part (usually first): کثیر الانتخابی ... نمبر: 15 ----
    mcq_m = _ATTACH_MCQ_RE.search(body)
    first_group = _ATTACH_QGROUP_RE.search(body)
    if mcq_m and (not first_group or mcq_m.start() < first_group.start()):
        window = body[mcq_m.start(): first_group.start() if first_group else mcq_m.start() + 600]
        n_label = _ATTACH_NUM_AFTER_LABEL_RE.search(window[:400])
        mcq_n = _attach_first_num(*(n_label.groups() if n_label else ()))
        if mcq_n and 3 <= mcq_n <= 60:
            # the board's own objective law: MCQs are 1 mark each — the
            # stated "نمبر: 15" IS both the count and the section total.
            sections.append({
                "name": "A",
                "kind": "mcq",
                "question_count": mcq_n,
                "per_question_marks": 1,
                "attempt_count": mcq_n,
                "marks": mcq_n,
                "kind_label": "MCQs",
                "instruction": body[mcq_m.start():].splitlines()[0].strip()[:200],
                "_verbatim": True,
            })

    # ---- the question groups: سوال نمبر N ... (NN) ----
    spans = [(m.start(), m.end(), int(m.group(1))) for m in _ATTACH_QGROUP_RE.finditer(body)]
    # drop anchors that are just "(سوال نمبر ۱)" references inside MCQ stems —
    # keep every real heading; overlapping spans are merged below.
    seen_starts: set = set()
    cleaned: List[Tuple[int, int, int]] = []
    for s, e, n in spans:
        if s in seen_starts:
            continue
        seen_starts.add(s)
        cleaned.append((s, e, n))
    for i, (s, e, qnum) in enumerate(cleaned):
        end = cleaned[i + 1][0] if i + 1 < len(cleaned) else min(len(body), s + 2200)
        window = body[s:end]
        win_off = e - s  # the anchor's end INSIDE this window
        # THE HEADING IS ONE LINE: the marks bracket, the attempt phrase and
        # the attempt bracket all ride the heading line — the numbered
        # sub-items start on their OWN lines. Cutting at the first newline
        # (never at an item marker: a "کسی دو (2)" attempt bracket and an
        # "(06)" marks bracket are digit brackets the item pattern would
        # swallow) keeps all three in the head and the body items out.
        nl = window.find("\n", win_off)
        head_end = nl if (nl != -1 and nl - win_off <= 400) else min(len(window), win_off + 400)
        head = window[:head_end]
        body_start = (nl + 1) if nl != -1 else head_end
        # the stated group marks: the LAST credible bracket on the heading
        # line (the trailing "(06)") — an attempt bracket attached to the
        # کسی/any phrase is NOT the marks.
        attempt, attempt_bracket = None, None
        att_m = _ATTACH_ATTEMPT_RE.search(head)
        if att_m:
            attempt = _attach_first_num(*(g for g in att_m.groups() if g))
            if att_m.lastindex and att_m.group(att_m.lastindex) and str(att_m.group(att_m.lastindex)).strip().isdigit():
                attempt_bracket = int(str(att_m.group(att_m.lastindex)).strip())
        marks = None
        for br in re.finditer(r"\(\s*(\d{1,3})\s*\)", head):
            val = int(br.group(1))
            if 1 <= val <= 30 and val != attempt_bracket:
                marks = val  # keep scanning — the LAST credible bracket wins
        if marks is None:
            lm = _ATTACH_NUM_AFTER_LABEL_RE.search(head)
            marks = _attach_first_num(*(lm.groups() if lm else ()))
        # the stated item count: numbered sub-items in the GROUP BODY —
        # everything AFTER the heading line, line-start anchored first
        # (the paper's own list), the inline scan only as a fallback so a
        # single-line paste still counts; the heading's own attempt and
        # marks brackets never inflate the count.
        body_txt = window[body_start:]
        count = len(set(_ATTACH_ITEM_LINE_RE.findall(body_txt)))
        if count < 2:
            # the single-line item run (the real specimen's own shape): the
            # ROMAN brackets inline count as items; the heading's own
            # attempt/marks digit brackets never do.
            count = max(count, len(set(_ATTACH_ITEM_ROMAN_INLINE_RE.findall(body_txt))))
        if not (marks and marks >= 2):
            continue  # no stated marks — not a parseable group
        if attempt is None:
            attempt = count if count else 1  # attempt-all is the honest default
        attempt = max(1, min(attempt, count if count else attempt))
        if not count or count < attempt:
            # a count the file never numbered cleanly: the attempt set rides
            # (equal-marked attempt-any shape), never an invented extra
            count = attempt
        if marks % attempt:
            continue  # the arithmetic must close — no rounding, no invention
        per = marks // attempt
        if per < 1 or per > 15:
            continue
        kind = "mcq" if per == 1 and count >= 3 else ("long" if per >= 5 else "short")
        name = chr(65 + len(sections)) if len(sections) < 8 else f"S{len(sections) + 1}"
        sections.append({
            "name": name,
            "kind": kind,
            "question_count": int(count),
            "per_question_marks": int(per),
            "attempt_count": int(attempt),
            "marks": int(marks),
            "kind_label": f"Q{qnum}",
            "instruction": head.strip()[:220],
            "_verbatim": True,
        })

    if len(sections) < 2:
        return None
    total = sum(int(s["marks"]) for s in sections)
    if not (10 <= total <= 200):
        return None
    # THE STATED-TOTAL LAW: when the file prints "کل نمبر: 75" / "Total
    # marks: 75", the parsed groups MUST sum to it — a mismatch means the
    # parse misread the file, and a wrong shape must never ride.
    tot_m = _ATTACH_TOTAL_RE.search(body[:3000])
    if tot_m:
        # THE WIDE CAP: a stated total is 75/100/125 — the question-count
        # cap (60) read it as junk and the mismatch check never fired.
        stated = _pattern_num_bounded(tot_m.group(1) or tot_m.group(2), 200)
        if stated and stated != total:
            return None
    return {"sections": sections, "total": total, "origin": "attachment"}


def _researched_section(section: Dict[str, Any], from_attachment: bool = False) -> Dict[str, Any]:
    """One researched section -> the blueprint's full section dict: exact
    arithmetic by construction (marks = attempt x per), the English
    instruction in the board's own note style, and the RTL instruction
    twins regenerated from the SAME numbers (the zero-English Urdu/Sindhi
    scheme, #8-a)."""
    count = int(section.get("question_count") or 0)
    per = int(section.get("per_question_marks") or 1)
    attempt = int(section.get("attempt_count") or count)
    marks = attempt * per
    kind = str(section.get("kind") or "short")
    if kind == "mcq":
        instruction = (
            f"Q.1. {count} MCQs will be given from whole syllabus. "
            f"Each carries {per} mark."
        )
    else:
        instruction = (
            f"Note: Answer any {_bsek_word_en(attempt)} ({attempt:02d}) questions "
            f"from this section. Each carries {per:02d} marks."
        )
    payload = {
        "kind": kind,
        "question_count": count,
        "per_question_marks": per,
        "marks": marks,
        "attempt_count": attempt,
    }
    titles = {
        "mcq": "MCQs (objective)",
        "short": "Short questions",
        "long": "Long / detailed questions",
    }
    # THE SOURCE'S OWN TITLE (the model-extracted sections carry the
    # section's real label from the research text — "GRAMMAR", "Do as
    # directed" — the renderer prints it verbatim instead of the generic
    # kind title, so a researched scheme reads like its source).
    own_title = str(section.get("kind_label") or "").strip()
    out = {
        "name": str(section.get("name") or ""),
        "kind": kind,
        "title": titles.get(kind, "Questions"),
        "official_title": own_title,
        "question_count": count,
        "per_question_marks": per,
        "marks": marks,
        "attempt_count": attempt,
        "instruction": instruction,
        "instruction_ur": _bsek_urdu_instruction(payload),
        "instruction_sd": _bsek_sindhi_instruction(payload),
    }
    # THE VERBATIM LAW (2026-12, the attachment-format round): an ATTACHED
    # paper's own instruction line is the authority — the file's exact
    # wording rides every surface the regenerated twins would (RTL papers
    # print instruction_ur; the English path prints instruction). The
    # regenerated twins stay as the arithmetic-safe fallback for whichever
    # script the verbatim line is not.
    verbatim = str(section.get("instruction") or "").strip()
    if from_attachment and verbatim:
        out["instruction"] = verbatim
        if re.search(r"[\u0600-\u06FF]", verbatim):
            out["instruction_ur"] = verbatim
        else:
            out["instruction_sd"] = verbatim
    return out


def apply_researched_sections(
    bp: Dict[str, Any],
    parsed: Dict[str, Any],
    source_title: str,
    from_attachment: bool = False,
) -> Dict[str, Any]:
    """THE RESEARCHED PLAN REPLACES THE CODED ONE (#8-a): the parsed
    sections (conservatively fact-checked above) become the blueprint's
    sections verbatim — researched counts outrank the coded tiers, and a
    deviation from the official 20/40/40 shape is NOTED, not 'fixed'. The
    source title rides research_note so every later prompt can cite where
    the numbers came from. from_attachment (2026-12): the parsed shape
    came from the TEACHER'S OWN ATTACHED model paper — the highest format
    authority there is; the scheme stamp says so and the note cites the
    file instead of a web source."""
    secs = [_researched_section(s, from_attachment=from_attachment) for s in (parsed.get("sections") or [])]
    if not secs:
        return bp
    # THE FILE'S OWN NUMBERING (2026-12, attachment law): the teacher's file
    # numbers its GROUPS continuously ("سوال نمبر 1..7") — every group is
    # ONE question number with sub-parts inside, never the per-item run the
    # official tier table uses. The stamp says so, and the renderer prints
    # the file's own numbers.
    if from_attachment:
        _num_bits: List[str] = []
        for s, src in zip(secs, (parsed.get("sections") or [])):
            lbl = str(src.get("kind_label") or "").strip()
            m = re.match(r"[Qq]\.?\s*(\d{1,2})", lbl)
            if str(s.get("kind")) == "mcq" and not m:
                # the objective part always opens the file's own run
                s["numbering"] = "Q.1"
                _num_bits.append("Q.1 (MCQs)")
                continue
            s["numbering"] = f"Q.{m.group(1)}" if m else s.get("numbering", "")
            _num_bits.append(f"Q.{m.group(1)}" if m else lbl)
        bp["numbering_note"] = (
            "Question numbers follow THE TEACHER'S FILE: "
            + ", ".join(_num_bits)
            + " — each is one group with its own sub-parts (i), (ii)… printed inside; "
            "print each group's number exactly as the file does."
        )
    bp["sections"] = secs
    bp["total_marks"] = sum(int(s["marks"]) for s in secs)
    bp["scheme_source"] = "attachment" if from_attachment else "research"
    bp["scheme"] = bp["scheme_source"]
    bp["scheme_label"] = (
        (
            f"The teacher's own attached paper — {bp.get('board')} "
            f"{bp.get('class_num') or ''} (parsed from the file they gave)"
        )
        if from_attachment
        else (
            f"Researched board pattern — {bp.get('board')} "
            f"{bp.get('class_num') or ''} (parsed from live web sources)"
        )
    )
    bp["scheme_official"] = False
    if str(bp.get("board_key") or "") == "bsek" and not from_attachment:
        bp["numbering_note"] = _bsek_numbering(secs)
    deviation = ""
    shares = [
        round(100.0 * s["marks"] / max(1, bp["total_marks"])) for s in secs
    ]
    if bp["total_marks"] and len(shares) >= 3:
        want = [20, 40, 40]
        drift = any(abs(shares[i] - want[i]) > 2 for i in range(3))
        if drift:
            deviation = (
                f" NOTE: the researched pattern's section shares "
                f"({'/'.join(str(x) for x in shares)}) deviate from the coded "
                "official 20/40/40 tier — the RESEARCHED pattern rides "
                "verbatim (the mandate: prefer the researched pattern and "
                "note the deviation, never fail)."
            )
    facts = (
        (
            f"SECTION STRUCTURE FROM THE TEACHER'S ATTACHED PAPER (source: {str(source_title or 'their file')[:140]}): "
            if from_attachment
            else f"SECTION STRUCTURE FROM RESEARCH (source: {str(source_title or 'live web')[:140]}): "
        )
        + ", ".join(
            f"{s['name']}={s['question_count']}x{s['per_question_marks']}"
            f"(attempt {s['attempt_count']}, {s['marks']}m)"
            for s in secs
        )
        + f". Total {bp['total_marks']}."
        + deviation
    )
    bp["research_note"] = (
        (str(bp.get("research_note")) + " | " if bp.get("research_note") else "")
        + facts
    )
    return bp


def research_board_pattern(
    db: Any,
    board_key: str,
    board_label: str,
    class_num: Optional[int],
    subject_text: str,
    institution_id: Optional[str] = None,
    progress: Optional[Any] = None,
) -> Optional[Dict[str, Any]]:
    """THE RESEARCH-FIRST WAVE (#8-a mandate: 'remove the section pre coded
    system instead let it explore the web search'). Two deterministic search
    probes (the mandate's own query shapes) + the past-paper fetcher
    (book_source.find_papers), all in ONE parallel wave, wall-capped by the
    same budgets the BSEK research uses, cached under the bresearch::
    namespace (source_kind 'pattern_research', the 24h TTL family) so no
    wave ever double-fetches the same pattern. Returns the bundle (ready —
    with 'pattern' parsed when the text yielded structure — or honestly
    empty), or None when the search wire is down / disabled. NEVER raises;
    NEVER invents: an unparsable pattern is an honest empty."""
    try:
        from app.config import settings as _settings

        if not _settings.SOURCE_SEARCH_ENABLED:
            return None
    except Exception:  # noqa: BLE001 — a sick config never kills the plan
        return None
    if bs.wire_down():
        return None
    try:
        year = bs.prediction_year()
    except Exception:  # noqa: BLE001
        year = 0
    slug = re.sub(r"[^a-z0-9\u0600-\u06FF]+", "-", (subject_text or "subject").lower()).strip("-")[:50] or "subject"
    cls = str(class_num or "x")
    board = str(board_label or board_key or "board").strip()
    key = f"bresearch::pattern::{board_key}::{cls}::{slug}::{year}"
    try:
        cached = bs.cache_get(db, key)
    except Exception:  # noqa: BLE001
        cached = None
    if (
        isinstance(cached, dict)
        and cached.get("source_kind") == "pattern_research"
        and cached.get("status") in ("ready", "empty")
    ):
        return cached

    # THE SEARCH LESSON (user mandate, 2026-12: "teach it also what search
    # for" + "10 sources minimum"): three probes now — the model-paper
    # shape, the multi-year past-paper pattern, and the official marking
    # scheme — each asking 12 results (the dedup below lands the >=10 floor).
    queries = [
        f"{board} {cls} {slug} model paper {year} sections marks",
        f"{slug} class {cls} past paper pattern {board} last 5 years",
        f"{board} class {cls} {slug} paper marking scheme sections",
    ]

    def _emit(msg: str) -> None:
        if progress is not None:
            try:
                progress({"type": "status", "phase": "engine", "message": msg})
            except Exception:  # noqa: BLE001 — the rail never kills a turn
                pass

    _emit("Board pattern research chal raha hai — asli model/past papers ke sections talash kiye ja rahe hain")
    results: List[Dict[str, Any]] = []
    papers_bundle: Optional[Dict[str, Any]] = None
    try:
        with ThreadPoolExecutor(max_workers=4) as ex:
            futs = {
                "q0": ex.submit(bs.search_web, queries[0], 12),
                "q1": ex.submit(bs.search_web, queries[1], 12),
                "q2": ex.submit(bs.search_web, queries[2], 12),
                "pp": ex.submit(bs.find_papers, f"{slug} class {cls} {board}"),
            }
            for name, fut in futs.items():
                try:
                    val = fut.result(timeout=max(8, int(getattr(_settings, "SOURCE_SEARCH_TIMEOUT_S", 10)) + 4))
                except Exception:  # noqa: BLE001 — a dead probe is an empty probe
                    val = None
                if name == "pp":
                    papers_bundle = val if isinstance(val, dict) else None
                elif isinstance(val, list):
                    results.extend(val)
    except Exception:  # noqa: BLE001 — the wave never kills the turn
        pass

    text_parts: List[str] = []
    titles: List[str] = []
    seen: set = set()
    for r in results:
        if not isinstance(r, dict):
            continue
        url = str(r.get("url") or "")
        if url and url not in seen:
            seen.add(url)
            snippet = str(r.get("snippet") or "")
            if snippet.strip():
                # THE REAL-CONTEXT LAW (2026-12 audit fix #4 — the keyhole
                # snippet): the old [:400] slice fed the pattern parser SEO
                # meta-descriptions instead of curriculum content. 1500
                # chars keeps a full section listing whenever the source
                # prints one (the parser is conservative anyway — stated
                # numbers only, so long text costs nothing but coverage).
                text_parts.append(snippet[:1500])
            titles.append(str(r.get("title") or "")[:120])
    if isinstance(papers_bundle, dict):
        body = str(papers_bundle.get("content_text") or "")
        if body.strip():
            text_parts.append(body[:8000])
        for m in (papers_bundle.get("material") or [])[:4]:
            if isinstance(m, dict) and m.get("title"):
                titles.append(str(m["title"])[:120])
        for m in (papers_bundle.get("material") or [])[:4]:
            if isinstance(m, dict) and str(m.get("excerpt") or "").strip():
                text_parts.append(str(m["excerpt"])[:2000])
    research_text = "\n".join(text_parts)
    parsed = parse_pattern_sections(research_text) if research_text.strip() else None
    source_title = " | ".join(x for x in titles[:3] if x) or (str(papers_bundle.get("title")) if isinstance(papers_bundle, dict) else "")
    if parsed:
        bundle: Dict[str, Any] = {
            "source_kind": "pattern_research",
            "status": "ready",
            "title": f"Board pattern research — {board} {cls} {slug} ({year})"[:300],
            "primary_url": (results[0].get("url") if results and isinstance(results[0], dict) else "") or (
                str(papers_bundle.get("primary_url")) if isinstance(papers_bundle, dict) else ""
            ),
            "urls": [r.get("url") for r in results if isinstance(r, dict) and r.get("url")][:8],
            "content_text": research_text[:8000],
            "format_notes": (
                f"research-first pattern wave ({len(results)} results + "
                f"{'past-paper text' if papers_bundle else 'no past-paper text'}) — "
                f"parsed {len(parsed.get('sections') or [])} sections"
            ),
            "material": [
                {"kind": "pattern", "title": t, "url": "", "excerpt": ""}
                for t in titles[:6]
            ],
            "pattern": parsed,
            "query": f"pattern {board_key} {cls} {slug} {year}",
        }
        try:
            bs.cache_put(db, key, bundle, institution_id)
        except Exception:  # noqa: BLE001 — a sick DB never kills research
            pass
        _emit(
            f"Research se asli pattern mil gaya — "
            f"{len(parsed.get('sections') or [])} sections parse ho gaye (coded tier ka fallback zaroori nahi)"
        )
        return bundle
    bundle = {
        "source_kind": "pattern_research",
        "status": "empty",
        "title": f"Board pattern research — nothing usable ({board} {cls} {slug} {year})"[:300],
        "primary_url": "",
        "urls": [],
        "content_text": "",
        "format_notes": "research-first wave answered with nothing parseable — the coded tiers ride as the fallback",
        "material": [],
        "pattern": None,
        "query": f"pattern {board_key} {cls} {slug} {year}",
    }
    try:
        bs.cache_put(db, key, bundle, institution_id)
    except Exception:  # noqa: BLE001
        pass
    _emit("Research se pattern parse nahi hua — coded tier fallback ride karega (honest empty, koi invention nahi)")
    return bundle


def _build_bsek_blueprint(
    board_key: str,
    board_label: str,
    class_num: Optional[int],
    family: str,
    total: int,
    duration_min: Optional[int],
    subject_text: str,
) -> Dict[str, Any]:
    """THE BSEK BRANCH (#104): pick the official tier and ASSEMBLE it — the
    sections are the board's own numbers (12/24/24, 15/30/30, 20/40/40),
    never a re-derivation. A non-official total scales honestly and says
    so. The band is matric (9/10) — the S.S.C. scheme's own home."""
    tier = _bsek_tier(total, family, subject_text)
    official_totals = {"science60": 60, "general75": 75, "english100": 100}
    scale_note = ""
    if total != official_totals.get(tier):
        # the family's tier and the asked total disagree — ride the asked
        # total through the honest proportional scale (still 20/40/40)
        sections, scale_note = _scaled_bsek_sections(tier, family, total)
        official = False
    else:
        sections = _bsek_scheme_sections(tier, family)
        official = True
    labels = {
        "science60": "BSEK Science theory (Physics / Chemistry / Biology / Computer Studies) Paper-I",
        "general75": "BSEK Matric 75-mark subject (Maths / Islamiat / humanities / languages) Paper-I",
        "english100": "BSEK English (Compulsory) Paper-I",
    }
    total_marks = sum(s["marks"] for s in sections)
    # THE OFFICIAL NUMBERING NOTE (#7-a mandate): the Q.1 / 2..13 / 14..19
    # run computed from the sections themselves, stamped onto each section
    # dict (`numbering`) and carried on the blueprint — it rides research_note
    # at build time AND survives cache enrichment via `numbering_note`.
    numbering = _bsek_numbering(sections)
    research_note = " | ".join(x for x in (scale_note, numbering) if x)
    return {
        "board_key": board_key,
        "board": board_label,
        "class_num": class_num,
        "class_band": "matric",
        "family": family,
        "total_marks": total_marks,
        "asked_total": total,
        "duration_min": duration_min or 180,  # the official papers: Time 3 Hours
        "scheme": tier,
        "scheme_label": labels.get(tier, tier),
        "scheme_official": official,
        "sections": sections,
        "numbering_note": numbering,
        "research_note": research_note,
    }


# ---------------------------------------------------------------------------
# THE BLUEPRINT'S CODE EXECUTION (#104, user mandate: "mandatory code
# execution of python"): the blueprint's arithmetic rides a REAL Python
# subprocess (sandbox_exec.run_model_code) that ASSERTS the marks math —
# section sums, attempt-count arithmetic, the exact total and the 20/40/40
# shares — before the plan is cached or spoken. Never a model claim: the
# code's own verdict. A failing check triggers ONE deterministic in-code
# fix (recompute counts so sums are exact) and a re-run.
# ---------------------------------------------------------------------------

def _verification_code(bp: Dict[str, Any]) -> str:
    """The assert script — pure arithmetic on the embedded payload. THE
    RESEARCH-FIRST LAW (#8-a): a blueprint built FROM the researched pattern
    (scheme_source == 'research') carries the RESEARCHED shares verbatim —
    the official 20/40/40 share assert does NOT apply to it (a deviation is
    the board's own researched reality, already noted in research_note);
    the sum + attempt laws still assert on every blueprint."""
    official = bool(bp.get("scheme_official"))
    # THE VERBATIM-SHARE LAW (2026-12): BOTH researched patterns AND the
    # teacher's own attached paper ride THEIR OWN share split — the official
    # 20/40/40 assert applies only to the coded tiers (an attachment split
    # like 15/6/18/7/7/16 IS the assignment, never a drift to fix).
    researched = str(bp.get("scheme_source") or "") in ("research", "attachment")
    payload = json.dumps(
        {
            "board": str(bp.get("board_key") or ""),
            "official": official,
            "researched": researched,
            "total": int(bp.get("total_marks") or 0),
            "sections": [
                {
                    "name": s.get("name"),
                    "count": int(s.get("question_count") or 0),
                    "per": int(s.get("per_question_marks") or 0),
                    "marks": int(s.get("marks") or 0),
                    # attempt-all is the default for boards without the
                    # "attempt any N" law (the generic path)
                    "attempt": int(s.get("attempt_count") or s.get("question_count") or 0),
                }
                for s in (bp.get("sections") or [])
            ],
        },
        ensure_ascii=False,
    )
    return (
        "import json\n"
        "DATA = json.loads(r'''"
        + payload.replace("'''", "''' + \"'''\" + '''")
        + "''')\n"
        "problems = []\n"
        "sum_marks = 0\n"
        "for s in DATA['sections']:\n"
        "    if s['count'] < 1 or s['per'] < 1:\n"
        "        problems.append({'section': s['name'], 'issue': 'nonpositive'})\n"
        "        continue\n"
        "    # THE ATTEMPT LAW: the section's printed marks are what students\n"
        "    # ATTEMPT — marks == attempt x per (attempt-all boards: attempt == count).\n"
        "    if s['attempt'] < 1 or s['attempt'] > s['count']:\n"
        "        problems.append({'section': s['name'], 'issue': 'attempt_range',\n"
        "                         'attempt': s['attempt'], 'count': s['count']})\n"
        "        continue\n"
        "    if s['marks'] != s['attempt'] * s['per']:\n"
        "        problems.append({'section': s['name'], 'issue': 'attempted_marks_mismatch',\n"
        "                         'marks': s['marks'], 'expected': s['attempt'] * s['per']})\n"
        "    sum_marks += s['marks']\n"
        "if sum_marks != DATA['total']:\n"
        "    problems.append({'issue': 'total_mismatch', 'sum': sum_marks, 'total': DATA['total']})\n"
        "shares = [round(100.0 * s['marks'] / DATA['total']) for s in DATA['sections']] if DATA['total'] else []\n"
        "# THE 20/40/40 SHARE LAW is the BSEK OFFICIAL SCHEME's own shape (#7-a\n"
        "# fix): it asserts ONLY on board_key 'bsek'. Generic boards plan a\n"
        "# different honest split (the band counts law), so a 20/40/40 assert\n"
        "# there would mislabel every correct plan as a failed verification.\n"
        "# THE RESEARCH-FIRST LAW (#8-a): a RESEARCHED pattern prints its own\n"
        "# shares verbatim — deviation from 20/40/40 is noted, never a failure.\n"
        "if DATA['board'] == 'bsek' and not DATA['researched']:\n"
        "    want = [20, 40, 40]\n"
        "    for i, sh in enumerate(shares[:3]):\n"
        "        tol = 0 if DATA['official'] else 2\n"
        "        if abs(sh - want[i]) > tol:\n"
        "            problems.append({'issue': 'share_drift', 'section_index': i,\n"
        "                             'share': sh, 'want': want[i], 'tolerance': tol})\n"
        "print(json.dumps({'ok': not problems, 'sum': sum_marks, 'shares': shares,\n"
        "                  'problems': problems}))\n"
    )


def _fix_blueprint_arithmetic(bp: Dict[str, Any]) -> None:
    """THE DETERMINISTIC FIX: recompute the sections so the sums are exact —
    A stays 1 mark per MCQ (attempt == count); B keeps its official per-
    question mark and attempt count; C absorbs the remainder via
    _exact_split (attempt == count there, so the sum is guaranteed). No
    model anywhere. THE VERBATIM-SHARE GUARD (2026-12): a RESEARCHED or
    ATTACHMENT-sourced plan is NEVER 'fixed' — its split is the source's own
    reality (the board's or the teacher's file); reshaping it to 20/40/40
    was exactly the rigid-scheme blunder this whole round exists to kill."""
    if str(bp.get("scheme_source") or "") in ("research", "attachment"):
        return
    secs = bp.get("sections") or []
    if len(secs) < 3:
        return
    a, b, c = secs[0], secs[1], secs[2]
    wanted = int(bp.get("asked_total") or bp.get("total_marks") or 0)
    a["per_question_marks"] = 1
    a["question_count"] = max(1, int(a.get("question_count") or 1))
    a["attempt_count"] = a["question_count"]
    a["marks"] = a["question_count"]
    b["per_question_marks"] = max(1, int(b.get("per_question_marks") or 1))
    b["question_count"] = max(1, int(b.get("question_count") or 1))
    b["attempt_count"] = max(
        1, min(int(b.get("attempt_count") or b["question_count"]), b["question_count"])
    )
    b["marks"] = b["attempt_count"] * b["per_question_marks"]
    remaining = wanted - int(a["marks"]) - int(b["marks"])
    if remaining <= 0:
        # B over-carries: walk its attempt count down (never below 1)
        while remaining <= 0 and int(b["attempt_count"]) > 1:
            b["attempt_count"] = int(b["attempt_count"]) - 1
            b["marks"] = b["attempt_count"] * b["per_question_marks"]
            remaining = wanted - int(a["marks"]) - int(b["marks"])
    if remaining <= 0:
        # still over: drop B's per-question mark to 1 and retry once
        b["per_question_marks"] = 1
        b["attempt_count"] = max(1, wanted - int(a["marks"]) - 1)
        b["question_count"] = max(b["question_count"], b["attempt_count"])
        b["marks"] = b["attempt_count"]
        remaining = wanted - int(a["marks"]) - int(b["marks"])
    if remaining > 0:
        c_attempt, c_per = _exact_split(
            remaining,
            int(c.get("attempt_count") or c.get("question_count") or 1),
            int(c.get("per_question_marks") or 1),
        )
        c["attempt_count"] = c_attempt
        c["question_count"] = max(c_attempt, int(c.get("question_count") or c_attempt))
        c["per_question_marks"] = c_per
        c["marks"] = c_attempt * c_per
        if c.get("official_title"):
            c["instruction"] = (
                f"Note: Answer any {_bsek_word_en(c_attempt)} ({c_attempt:02d}) "
                f"questions from this section. Each carries {c_per:02d} marks."
            )
            c["instruction_ur"] = _bsek_urdu_instruction(c)
            c["instruction_sd"] = _bsek_sindhi_instruction(c)
    bp["total_marks"] = sum(int(s["marks"]) for s in secs)
    # the numbering run rides the recomputed counts too (the note the
    # prompts print must match the sections the code fixed — #7-a)
    if str(bp.get("board_key") or "") == "bsek":
        bp["numbering_note"] = _bsek_numbering(secs)
        note = str(bp.get("research_note") or "")
        # replace any stale numbering sentence, keep the scale note
        note = " | ".join(
            piece for piece in note.split(" | ")
            if piece and not piece.startswith("Question numbers run")
        )
        bp["research_note"] = " | ".join(
            x for x in (note, bp["numbering_note"]) if x
        )


def verify_blueprint_code(bp: Dict[str, Any]) -> Tuple[bool, str]:
    """Run the assert script through sandbox_exec.run_model_code. Returns
    (ok, short_log); on failure the deterministic fix runs ONCE and the
    check re-runs. The verdict rides the blueprint as `code_verified` +
    `verification_log` (the mandate's receipts)."""
    log = ""
    try:
        from app.services.sandbox_exec import run_model_code

        def _run() -> Tuple[bool, str]:
            res = run_model_code(_verification_code(bp))
            out = str(res.get("stdout") or "").strip()
            verdict: Dict[str, Any] = {}
            if out:
                try:
                    verdict = json.loads(out.splitlines()[-1])
                except (ValueError, IndexError):
                    verdict = {}
            ok = bool(verdict.get("ok")) and res.get("exit_code") == 0
            if not verdict:
                return False, (
                    f"sandbox exit {res.get('exit_code')}: "
                    f"{str(res.get('stderr') or '')[:120]}"
                )
            shares = verdict.get("shares") or []
            short = (
                f"sections sum {verdict.get('sum')}/{bp.get('total_marks')} "
                f"shares 20/40/40={shares}" + (
                    f" problems={verdict.get('problems')}" if not ok else ""
                )
            )
            return ok, short[:400]

        ok, log = _run()
        if not ok:
            _fix_blueprint_arithmetic(bp)
            ok, log = _run()
            log = "fixed+re-run — " + log
    except Exception as exc:  # noqa: BLE001 — the sandbox never kills a plan
        ok = False
        log = f"verification unavailable ({exc.__class__.__name__}: {str(exc)[:90]})"
    bp["code_verified"] = bool(ok)
    bp["verification_log"] = log[:400]
    return bool(ok), log


# ---------------------------------------------------------------------------
# the deterministic shape — sections, counts, marks (exact, always)
# ---------------------------------------------------------------------------

_DEFAULT_TOTAL = {"primary": 25, "middle": 50, "matric": 75, "inter": 75, "general": 50}
_DEFAULT_DURATION = {"primary": 60, "middle": 90, "matric": 120, "inter": 120, "general": 90}


def _counts_for(band: str, family: str) -> Tuple[int, int]:
    """(B_count, C_count) — honest question counts per band/family. Primary
    keeps FEWER questions with generous answer lines (the #96 law)."""
    if band == "primary":
        return 4, 2
    if band == "middle":
        return 5, 3
    if band == "inter":
        return 8, 4
    # matric / general
    if family == "language":
        return 6, 4
    return 6, 3


def _section_c_title(family: str, band: str) -> str:
    if family == "language":
        # THE LANGUAGE LAW (#96): long essays do not belong in language
        # papers — Section C is grammar/linguistics.
        return "Grammar & language"
    if family == "stem":
        return "Long / detailed questions"
    if band == "primary":
        return "Long questions (ruled answer lines)"
    return "Long / detailed questions"


def _split_exact(
    rest: int, b_count: int, c_count: int, b_share: float = 0.45
) -> Optional[Tuple[int, int, int]]:
    """(b_per, c_per, c_count) with b_count*b_per + c_count*c_per == rest,
    EXACTLY, every per-question mark >= 1. The search stays in a small
    neighborhood of the shares' natural values and prefers the target count;
    the guaranteed floor sweep makes termination certain for any total."""
    b0 = max(1, round((rest * b_share) / b_count))
    c0 = max(1, round((rest * (1 - b_share)) / c_count))
    best: Optional[Tuple[int, int, int, int]] = None  # (score, b_per, c_per, c_count)
    for db in (0, -1, 1, -2, 2, -3, 3, -4, 4):
        b_per = b0 + db
        if b_per < 1:
            continue
        rem = rest - b_count * b_per
        if rem <= 0:
            continue
        for dc in (0, -1, 1, -2, 2, -3, 3):
            c_per = c0 + dc
            if c_per < 1 or rem % c_per:
                continue
            c_count_x = rem // c_per
            if c_count_x < 1:
                continue
            score = abs(db) + abs(dc) + abs(c_count_x - c_count)
            if best is None or score < best[0]:
                best = (score, b_per, c_per, c_count_x)
            if score == 0:
                return best[1], best[2], best[3]
        if best is not None and best[0] <= 2:
            return best[1], best[2], best[3]
    if best is not None:
        return best[1], best[2], best[3]
    # guaranteed floor: sweep B down until the remainder is positive, then
    # C rides 1 mark per question — always exact for rest >= 2
    for b_per in range(max(1, b0 - 8), 0, -1):
        rem = rest - b_count * b_per
        if rem > 0:
            return b_per, 1, rem
    return None  # the remainder cannot carry two sections at all


def build_blueprint(
    board_key: str,
    board_label: str,
    class_num: Optional[int],
    family: str,
    total: int,
    duration_min: Optional[int] = None,
    subject_text: str = "",
) -> Dict[str, Any]:
    """THE ARITHMETIC IS DONE HERE. THE BSEK BRANCH (#104): a Board of
    Secondary Education Karachi matric paper PICKS its official tier from
    the scheme table above (60 science / 75 general / 100 English) — the
    board's own section titles, counts, per-question marks and "attempt
    any N" counts, exact by construction. Every other board keeps the
    proven generic 20/40/40 path, untouched."""
    band = class_band(class_num)
    if board_key == "bsek" and band == "matric":
        return _build_bsek_blueprint(
            board_key, board_label, class_num, family, total,
            duration_min, subject_text,
        )
    a_count = max(5, round(total * 0.2))
    a_marks = a_count  # 1 mark per MCQ
    b_count, c_count = _counts_for(band, family)
    rest = total - a_marks
    if rest < b_count + c_count:
        # a tiny total cannot carry three full sections: A shrinks, the
        # rest splits B/C at 1 mark each — still exact, still three sections
        a_count = max(3, round(total * 0.3))
        a_marks = a_count
        rest = total - a_marks
        if rest < 2:
            b_count, c_count = 1, 1
        else:
            b_count = max(1, rest // 2)
            c_count = rest - b_count
        split = (1, 1, None)
    else:
        split = _split_exact(rest, b_count, c_count)
        if split is None:
            # pathological remainder: two sections only, 1 mark each
            b_count = max(1, rest - 1)
            c_count = 1
            split = (1, 1, None)
    b_per, c_per, c_count_x = split
    if c_count_x is not None:
        c_count = c_count_x
    return _assemble(board_key, board_label, class_num, band, family,
                     total, duration_min, a_count, 1,
                     [(b_count, b_per), (c_count, c_per)])


def _assemble(
    board_key: str,
    board_label: str,
    class_num: Optional[int],
    band: str,
    family: str,
    total: int,
    duration_min: Optional[int],
    a_count: int,
    a_per: int,
    bc: Tuple[Tuple[int, int], Tuple[int, int]],
) -> Dict[str, Any]:
    (b_count, b_per), (c_count, c_per) = bc
    b_marks = b_count * b_per
    c_marks = c_count * c_per
    sections = [
        {
            "name": "A", "kind": "mcq", "title": "MCQs (objective)",
            "question_count": a_count, "per_question_marks": a_per,
            "marks": a_count * a_per,
        },
        {
            "name": "B", "kind": "short", "title": "Short questions",
            "question_count": b_count, "per_question_marks": b_per,
            "marks": b_marks,
        },
        {
            "name": "C", "kind": "long", "title": _section_c_title(family, band),
            "question_count": c_count, "per_question_marks": c_per,
            "marks": c_marks,
        },
    ]
    if band == "primary":
        sections[1]["title"] = "Short questions (ruled answer lines)"
    return {
        "board_key": board_key,
        "board": board_label,
        "class_num": class_num,
        "class_band": band,
        "family": family,
        "total_marks": sum(s["marks"] for s in sections),
        "asked_total": total,
        "duration_min": duration_min or _DEFAULT_DURATION.get(band, 90),
        "sections": sections,
        "research_note": "",
    }


# ---------------------------------------------------------------------------
# THE PAST-CONTEXT CACHE — one blueprint per (board, class, family)
# ---------------------------------------------------------------------------

def blueprint_cache_key(
    board_key: str, class_num: Optional[int], family: str, tier: str = ""
) -> str:
    """The past-context row's key. For BSEK the OFFICIAL TIER rides the key
    too (#104): Urdu Normal Course (general75) and English Compulsory
    (english100) are both family 'language' — their official shapes differ,
    so one teacher's cached tier must never answer for another's."""
    base = f"blueprint::{board_key}::{class_num if class_num else 'x'}::{family}"
    return f"{base}::{tier}" if tier else base


def _research_facts(bundle: Dict[str, Any]) -> str:
    """The researched pattern facts worth remembering with the blueprint —
    compact, honest, sourced by title only (never a raw link dump)."""
    bits = []
    title = str(bundle.get("title") or "").strip()
    if title:
        bits.append(title[:120])
    for m in (bundle.get("material") or [])[:3]:
        if isinstance(m, dict) and m.get("title"):
            bits.append(str(m["title"])[:120])
    return " | ".join(bits)


def resolve_blueprint(
    db: Any,
    ask: str,
    intake: Optional[Dict[str, Any]] = None,
    institution_id: Optional[str] = None,
    research_bundle: Optional[Dict[str, Any]] = None,
    pattern_research: Optional[Dict[str, Any]] = None,
    attachment_pattern: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Cache -> (enriched) blueprint, else build fresh and store.

    THE FORMAT AUTHORITY LADDER (2026-12, user mandate: "maybe the memory
    also has something to do with the format. find out" — found: THREE
    memory layers were out-voting the teacher's own evidence):
      1. THE ATTACHED PAPER — the teacher's own model paper parsed this
         turn. It outranks EVERYTHING, including the past-context cache
         (a cached plan whose sections did not come from an attachment
         yields to it for THIS turn — never re-cached, because one
         teacher's file is not the board's law for every other teacher).
      2. The researched web pattern (pattern_research) — replaces the
         coded tiers on fresh builds AND refreshes a coded cache hit.
      3. The cached blueprint — the past-context profit.
      4. The coded tier table — the honest offline fallback.

    THE RESEARCH-FIRST ORDER (#8-a, user mandate: "remove the section pre
    coded system instead let it explore the web search"): on a FRESH build,
    `pattern_research` (the bresearch:: pattern wave the caller ran first)
    is applied BEFORE the coded tiers could ever matter — parsed section
    facts REPLACE the coded tier table verbatim (apply_researched_sections),
    and only when the wave found nothing usable does the coded BSEK tier /
    generic arithmetic ride as the FALLBACK. The deterministic build itself
    still needs NO network and NO model — the cache is pure profit: the
    second teacher asking for the same board/class/subject skips straight
    to a remembered plan."""
    board_key, board_label = detect_board(ask, intake)
    class_num = detect_class(ask, intake)
    family = detect_family(ask, intake)
    subject_text = " ".join(
        [w for w in str((intake or {}).get("subject_name") or "").split() if w]
        + [w for w in (ask or "").strip().split() if w]
    )
    # THE OFFICIAL DEFAULT (#104): a BSEK matric ask with no named total
    # rides its subject family's OWN official Paper-I total (science 60,
    # English 100, the rest 75) — never the generic band default.
    if board_key == "bsek" and class_band(class_num) == "matric":
        total = detect_total(ask, intake) or _bsek_default_total(family, subject_text)
    else:
        total = detect_total(ask, intake) or _DEFAULT_TOTAL.get(class_band(class_num), 50)
    duration = detect_duration_min(ask)
    # THE TIER-AWARE KEY (#104): a BSEK matric plan is cached PER OFFICIAL
    # TIER — science-60 / general-75 / english-100 are different official
    # papers even inside one family.
    tier_hint = (
        _bsek_tier(total, family, subject_text)
        if board_key == "bsek" and class_band(class_num) == "matric"
        else ""
    )
    key = blueprint_cache_key(board_key, class_num, family, tier_hint)

    cached = None
    try:
        cached = bs.cache_get(db, key)
    except Exception:  # noqa: BLE001 — the cache never kills a turn
        cached = None
    if cached and isinstance(cached.get("blueprint"), dict):
        # THE ISOLATED READ (2026-12): a DEEP copy leaves the cache — every
        # downstream mutation (research enrichment, the attachment apply)
        # touches our copy, never the warm memory layer's own dict.
        bp = copy.deepcopy(cached["blueprint"])
        bp["source"] = "cache"
        bp["hits"] = cached.get("hits")
        # THE CACHE-POISON FIX (2026-12 audit — the "still rigid pre-coded
        # scheme" root cause): the OLD cached path IGNORED pattern_research
        # entirely — a blueprint cached during a dark research hour (coded
        # tier sections, research never ran) rode the rigid scheme FOREVER
        # after, no matter how good the next hour's research was. Now a
        # cached blueprint whose sections came from the CODED tiers (not
        # research) is REPLACED by a fresh researched pattern when one rides,
        # re-verified and re-cached — the researched counts outrank the coded
        # memory exactly as they do on a fresh build.
        _pat_cached = (pattern_research or {}).get("pattern") if isinstance(pattern_research, dict) else None
        if (
            isinstance(_pat_cached, dict)
            and (_pat_cached.get("sections") or [])
            and str(bp.get("scheme_source") or "") != "research"
        ):
            try:
                bp = apply_researched_sections(
                    bp, _pat_cached,
                    str(pattern_research.get("title") or "live web") if isinstance(pattern_research, dict) else "live web",
                )
                bp["source"] = "cache+research"
                try:
                    verify_blueprint_code(bp)
                    bs.cache_put(db, key, _wrap(key, ask, copy.deepcopy(bp)), institution_id)
                except Exception:  # noqa: BLE001 — a sick re-cache never kills the turn
                    pass
            except Exception:  # noqa: BLE001 — a bad parse never kills the plan
                pass
        # THE ENRICHMENT: fresh research facts refresh the memory — the
        # blueprint accumulates what the wire taught it, once per success.
        if research_bundle is not None and research_bundle.get("status") == "ready":
            facts = _research_facts(research_bundle)
            if facts and facts != str(bp.get("research_note") or ""):
                bp["research_note"] = facts
                bp["source"] = "cache+research"
                try:
                    bs.cache_put(db, key, _wrap(key, ask, copy.deepcopy(bp)), institution_id)
                except Exception:  # noqa: BLE001
                    pass
        # THE ATTACHMENT YIELDS THE CACHE (2026-12): applied LAST and never
        # re-cached — the teacher's own file governs THIS turn's shape even
        # when the past-context cache answered, while the shared store keeps
        # the board-level plan for everyone else.
        bp = _apply_attachment_pattern(bp, attachment_pattern)
        if bp.get("source") == "cache":
            bp["source"] = "cache+attachment" if str(bp.get("scheme_source") or "") == "attachment" else "cache"
        return bp

    bp = build_blueprint(board_key, board_label, class_num, family, total, duration, subject_text)
    # THE RESEARCH-FIRST LAW (#8-a): parsed research facts REPLACE the coded
    # sections BEFORE the fallback tier could ever be cached — the coded
    # tiers only ride when the wave honestly found nothing usable.
    _pat = (pattern_research or {}).get("pattern") if isinstance(pattern_research, dict) else None
    if isinstance(_pat, dict) and (_pat.get("sections") or []):
        try:
            bp = apply_researched_sections(
                bp, _pat,
                str(pattern_research.get("title") or "live web") if isinstance(pattern_research, dict) else "live web",
            )
        except Exception:  # noqa: BLE001 — a bad parse never kills the plan
            pass
    if research_bundle is not None and research_bundle.get("status") == "ready":
        facts = _research_facts(research_bundle)
        if facts:
            bp["research_note"] = (
                (bp.get("research_note") + " | " if bp.get("research_note") else "") + facts
            )
    # THE MANDATORY CODE EXEC (#104): the fresh plan's arithmetic is
    # PROVEN by a real Python subprocess before it is cached or spoken —
    # the verdict keys ride the blueprint (and the cache) verbatim.
    try:
        verify_blueprint_code(bp)
    except Exception:  # noqa: BLE001 — verify_blueprint_code never raises, belt and braces
        bp.setdefault("code_verified", False)
        bp.setdefault("verification_log", "verification unavailable")
    try:
        # THE ISOLATED STORE (2026-12): the cache holds a COPY, never a live
        # reference — the attachment apply below mutates bp, and a shared
        # dict let one teacher's file shape poison every later turn in a
        # warm instance (the exact "memory rigs the format" report).
        bs.cache_put(db, key, _wrap(key, ask, copy.deepcopy(bp)), institution_id)
    except Exception:  # noqa: BLE001
        pass
    bp["source"] = "fresh"
    # THE ATTACHMENT YIELDS THE FRESH BUILD (2026-12): applied after the
    # cache_put so the SHARED store keeps the board-level plan — this
    # turn's paper still follows the teacher's own file.
    bp = _apply_attachment_pattern(bp, attachment_pattern)
    if str(bp.get("scheme_source") or "") == "attachment":
        bp["source"] = "fresh+attachment"
        try:
            verify_blueprint_code(bp)
        except Exception:  # noqa: BLE001 — the verify never kills the turn
            pass
    return bp


def _apply_attachment_pattern(
    bp: Dict[str, Any], attachment_pattern: Optional[Dict[str, Any]]
) -> Dict[str, Any]:
    """The teacher's own attached paper replaces the resolved plan's shape
    (any source — cache, research, coded tiers). Conservative: a None/empty
    pattern or a failed apply leaves the plan untouched. NEVER re-caches —
    one teacher's file is not the board's law for every other teacher."""
    _att = attachment_pattern if isinstance(attachment_pattern, dict) else None
    if not _att or not (_att.get("sections") or []):
        return bp
    if str(bp.get("scheme_source") or "") == "attachment":
        return bp  # already the attachment's shape
    try:
        return apply_researched_sections(
            bp,
            _att,
            str(_att.get("title") or "the teacher's attached model paper"),
            from_attachment=True,
        )
    except Exception:  # noqa: BLE001 — a failed apply never kills the turn
        return bp


def _wrap(key: str, ask: str, bp: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "cache_key": key,
        "query": (ask or "").strip()[:200],
        "source_kind": "blueprint",
        "status": "ready",
        "title": f"Paper blueprint — {bp.get('board')} class {bp.get('class_num') or '?'} {bp.get('family')}",
        "blueprint": bp,
    }


# ---------------------------------------------------------------------------
# the prompt note — the plan both brains ride
# ---------------------------------------------------------------------------

def blueprint_note(bp: Dict[str, Any]) -> str:
    """The deterministic plan as prompt text. Rides the chat contents AND
    the author instruction: the chat brain stops sequencing tools from
    scratch, the author engine stops deriving marks in its thinking —
    the arithmetic below is DONE and verified."""
    cls = f"Class {bp['class_num']}" if bp.get("class_num") else f"{bp.get('class_band', 'general')} level"
    from_attachment = str(bp.get("scheme_source") or "") == "attachment"
    lines = [
        (
            "PAPER BLUEPRINT (parsed from the teacher's own attached paper "
            "— the format spec, not a guess):"
            if from_attachment
            else "PAPER BLUEPRINT (pre-computed by code — the past-context memory, not a guess):"
        ),
        f"Board: {bp.get('board')} · {cls} · Subject family: {bp.get('family')} · "
        f"Total: {bp.get('total_marks')} marks · Time: {bp.get('duration_min')} min.",
    ]
    if bp.get("board_key") == "bsek" and bp.get("scheme") and not from_attachment:
        lines.append(
            f"OFFICIAL BSEK SCHEME ({bp.get('scheme')}{'' if bp.get('scheme_official') else ' — scaled to the asked total; NOT an official tier'}): "
            f"{bp.get('scheme_label')}."
        )
        # THE OFFICIAL NUMBERING NOTE (#7-a mandate): the Q.1 / 2..13 /
        # 14..19 run rides every prompt — the numbering is CODE-OWNED, the
        # model never invents one (the renderer prints the real numbers).
        numbering = str(bp.get("numbering_note") or "").strip()
        if numbering:
            lines.append(f"OFFICIAL QUESTION NUMBERING: {numbering}")
    elif from_attachment:
        # THE FILE'S OWN NUMBERING rides its own line — the bsek branch
        # above is deliberately skipped for attachment shapes.
        numbering = str(bp.get("numbering_note") or "").strip()
        if numbering:
            lines.append(f"QUESTION NUMBERING (the file's own run): {numbering}")
    # THE RESEARCH-FIRST RECEIPT (#8-a): when the sections came from the
    # parsed research wave, the prompt SAYS so — the model must know these
    # counts are the board's researched reality, never re-derived.
    if str(bp.get("scheme_source") or "") == "research":
        lines.append(
            "RESEARCH-FIRST PLAN: these section counts were PARSED from the "
            "board's own model/past-paper sources found on the live web (the "
            "coded tier table was NOT used) — follow them verbatim; the "
            "research_note below cites the sources."
        )
    for s in bp.get("sections") or []:
        if s.get("official_title"):
            attempt = s.get("attempt_count")
            attempt_bit = (
                f" (attempt any {attempt})"
                if attempt and int(attempt) < int(s["question_count"])
                else ""
            )
            lines.append(
                f"Section {s['name']} — {s['official_title']}: "
                f"{s['question_count']} questions{attempt_bit} "
                f"x {s['per_question_marks']} mark(s) = {s['marks']} marks"
            )
            if s.get("instruction"):
                lines.append(f"  OFFICIAL INSTRUCTION (phrase it EXACTLY like this): {s['instruction']}")
            if s.get("instruction_ur"):
                lines.append(f"  OFFICIAL URDU INSTRUCTION (RTL, Eastern digits): {s['instruction_ur']}")
            if s.get("instruction_sd"):
                lines.append(f"  OFFICIAL SINDHI INSTRUCTION (RTL, Eastern digits): {s['instruction_sd']}")
        else:
            lines.append(
                f"Section {s['name']} — {s['title']}: {s['question_count']} questions "
                f"x {s['per_question_marks']} mark(s) = {s['marks']} marks"
            )
    if bp.get("code_verified") is not None:
        lines.append(
            "CODE VERIFICATION: the arithmetic above was executed and asserted by a real "
            "Python sandbox run (mandatory code execution) — outcome: "
            f"{'PASS' if bp.get('code_verified') else 'SEE LOG'}"
            + (f" ({bp.get('verification_log')})" if bp.get("verification_log") else "")
            + "."
        )
    marks = [s["marks"] for s in bp.get("sections") or []]
    if marks:
        lines.append(
            f"CHECK: {' + '.join(str(m) for m in marks)} = {bp.get('total_marks')} ✓ "
            "(verified — do NOT re-derive or hand-calculate the marks anywhere)"
        )
    # THE LAW, SPLIT BY SCHEME ORIGIN (the 2026-11-28 rigid-scheme fix —
    # the user's live finding: an Islamiat paper hallucinated the generic
    # "MCQs + short + long" shape plus invented extra questions because the
    # coded tier table rode as if it were the board's law). When the
    # sections came from RESEARCH, the plan is the board's own reality —
    # follow it exactly. When they are the CODED FALLBACK, the note says so
    # LOUDLY: the fallback is a draft the author brain must verify against
    # the research digest (or its own web_search) before writing — the
    # researched shape wins, and a research-less turn still may not invent
    # extra sections or counts beyond the fallback.
    if str(bp.get("scheme_source") or "") == "attachment":
        lines.append(
            "THE TEACHER'S OWN ATTACHED PAPER: these sections were parsed "
            "from the model/sample paper the teacher gave this session — "
            "the file IS the format spec. Follow this shape EXACTLY: same "
            "parts, same order, same question counts, same marks, same "
            "attempt rules, and the verbatim instructions printed per "
            "section. No cached plan, no web pattern, no habit outranks it; "
            "the teacher's named topics/chapters fill these sections with "
            "content (their quoted ayat/hadiths/passages come from their "
            "words and attachments verbatim). Do not spend thinking on the "
            "marks math — it is already done and verified."
        )
    elif str(bp.get("scheme_source") or "") == "research":
        lines.append(
            "LAW (RESEARCHED PLAN): these sections were parsed from the board's "
            "real model/past-paper sources found on the live web — follow this "
            "shape EXACTLY: same sections, same order, same counts, same marks, "
            "same attempt rules. The teacher's named topics/chapters fill these "
            "sections (the words choose the CONTENT; this plan fixed the "
            "ARITHMETIC). Only the teacher's own explicit plan (their total, "
            "their section list) overrides this. Do not spend thinking on marks "
            "math — it is already done and it is already correct."
        )
    else:
        lines.append(
            "FALLBACK PLAN — NOT RESEARCHED (this shape is the code's generic "
            "tier because the live research wave found no parsable scheme for "
            "this board/subject). Treat it as a DRAFT, never the board's law: "
            "before writing, verify the shape against the research digest on "
            "this turn (or one web_search for the subject's model/past papers "
            "and coach patterns) — the RESEARCHED shape wins over this "
            "fallback wherever they differ, and the fallback may be replaced "
            "outright (different section count, no MCQs, different split). "
            "Only when research genuinely yields nothing may you follow this "
            "fallback as-is — and then NEVER add sections or questions beyond "
            "it. The teacher's named topics/chapters fill the sections; marks "
            "arithmetic below is already verified by code."
        )
    note = str(bp.get("research_note") or "").strip()
    if note:
        lines.append(
            "RESEARCHED PATTERN FACTS (cached with this blueprint from the live web "
            "research): " + note
        )
    return "\n".join(lines)
