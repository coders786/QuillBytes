"""#100 THE SECTIONED PAPER AUTHOR — the paper writes in sections and the
design is code.

The production law this module serves (the user's screenshots, 2026-11-26/27):
the single giant author call — full A4 html, 32k output tokens, the whole
constitution — is the ONE wire shape that still dies on a degraded Google
hour, so the teacher keeps staring at the honest failure card and not a
single paper ever lands ("still showing nothing, not a single paper"). The
#99 ping oracle proved the small plain shape answers even in that same hour.

Four connected laws, one pipeline:

1. THE PAPER WRITES IN SECTIONS — the blueprint (#99) already decomposes the
   paper into sections with exact marks. Each section is ONE small plain
   call (no tools, a few thousand output tokens, streamed) that returns ONLY
   the section's questions as JSON. Small calls ride the healthy wire shape;
   one slow section is retried on the engine chain without killing the paper.

2. THE DESIGN IS CODE — `build_sectioned_paper_html` renders the COMPLETE
   A4 (.page-contract) paper from the blueprint + the authored sections with
   ZERO design decisions left to the model: the header (school, exam title,
   class, subject, total marks, time allowed), the centered section titles
   carrying the exact marks arithmetic ("15 × 1 = 15"), the MCQ option
   letters attached in code, the ruled answer lines, the deterministic
   pagination. Symmetry, centering and the standardized layout are
   guaranteed by construction — the user mandate ("only use standardized
   layouts ... main headings should in center and in symmetry everything
   also must be in symmetry") can never again be lost to model mood.

3. THE ARITHMETIC IS ALWAYS CODE — the printed total is recomputed from the
   sections' ACTUAL items (never the model's claim, never the blueprint's
   hope): actual_count × per_question_marks, summed. A shortfall is printed
   honestly, never hidden.

4. THE PREDICTION IS CODE-LITE — an explicit guess/prediction ask no longer
   needs the code-execution wire shape (the sickest shape on the degraded
   wire, per the #99 oracle). `prediction_labels` computes the per-topic
   chance buckets IN CODE from the research digest's real text: count the
   topic's appearances, bucket the frequency. No digest, no claims — the
   honest skip the #99 wire law already taught.

PURE FUNCTIONS ONLY — no SDK imports, no network. The wire machinery
(clients, key rotation, the engine chain, the stall guards) stays in
compose_agent, its one owner; this module never touches it.
"""
import json
import re
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# localized labels — the paper's own chrome, per paper language
# ---------------------------------------------------------------------------

_LABELS: Dict[str, Dict[str, str]] = {
    "urdu": {
        "bismillah": "بسم الله الرحمن الرحيم",
        "school_fallback": "اسکول کا نام",
        "klass": "جماعت",
        "paper": "مضمون",
        "total": "کل نمبر",
        "time": "وقت",
        "marks": "نمبر",
        "section": "حصہ",
        "section_letters": ["الف", "ب", "ج", "د", "ہ", "و"],
        # THE ZERO-LATIN LAW (#8-a, user mandate: "no fucking use of any
        # english thing in an urdu langauge paper like islamiat or anything"):
        # the chrome itself carries NO Latin script — "(MCQs)" is GONE, the
        # Urdu word carries the section alone (معروضی سوالات).
        "sec_title_mcq": "معروضی سوالات",
        "sec_title_short": "مختصر جوابات کے سوالات",
        "sec_title_long": "تفصیلی جوابات کے سوالات",
        "sec_title_grammar": "گرامر اور زبان",
        "hours": "گھنٹے",
        "hour": "گھنٹہ",
        "minutes": "منٹ",
        "exam_annual": "سالانہ امتحان",
        "exam_final": "فائنل ٹرم امتحان",
        "exam_mid": "مڈ ٹرم امتحان",
        "exam_generic": "امتحان",
        "predict_box_title": "پریڈکشن سمری",
        "chance_high": "زیادہ امکان",
        "chance_medium": "درمیانہ امکان",
        "no_english_note": "کاغذ میں انگریزی الفاظ استعمال نہ کریں",
        "attempt_all": "تمام سوالات حل کرنا لازمی ہیں",
    },
    "sindhi": {
        "bismillah": "بسم الله الرحمن الرحيم",
        "school_fallback": "اسڪول جو نالو",
        "klass": "ڪلاس",
        "paper": "مضمون",
        "total": "ڪل نمبر",
        "time": "وقت",
        "marks": "نمبر",
        "section": "حصو",
        "section_letters": ["پهريون", "ٻيو", "ٽيون", "چوٿون", "پنجون", "ڇهون"],
        # THE ZERO-LATIN LAW (#8-a): the Sindhi twin too — no "(MCQs)" on a
        # Sindhi paper (معروضي سوال alone).
        "sec_title_mcq": "معروضي سوال",
        "sec_title_short": "ننڍن جوابن جا سوال",
        "sec_title_long": "تفصيلي جوابن جا سوال",
        "sec_title_grammar": "گرامر ۽ ٻولي",
        "hours": "ڪلاڪ",
        "hour": "ڪلاڪ",
        "minutes": "منٽ",
        "exam_annual": "سالانو امتحان",
        "exam_final": "فائنل ٽرم امتحان",
        "exam_mid": "مڊ ٽرم امتحان",
        "exam_generic": "امتحان",
        "predict_box_title": "پريڊڪشن خلاصو",
        "chance_high": "وڌيڪ امكان",
        "chance_medium": "وچولو امكان",
        "no_english_note": "ڪاغذ ۾ انگريزي لفظ استعمال نه ڪريو",
        "attempt_all": "سڀ سوال حل ڪرڻ لازمي آهن",
    },
    "english": {
        "bismillah": "",
        "school_fallback": "School Name",
        "klass": "Class",
        "paper": "Subject",
        "total": "Total Marks",
        "time": "Time",
        "marks": "Marks",
        "section": "Section",
        "section_letters": ["A", "B", "C", "D", "E", "F"],
        "sec_title_mcq": "Multiple Choice Questions (MCQs)",
        "sec_title_short": "Short Answer Questions",
        "sec_title_long": "Long / Detailed Questions",
        "sec_title_grammar": "Grammar & Language",
        "hours": "Hours",
        "hour": "Hour",
        "minutes": "Minutes",
        "exam_annual": "Annual Examination",
        "exam_final": "Final Term Examination",
        "exam_mid": "Mid Term Examination",
        "exam_generic": "Examination",
        "predict_box_title": "Prediction Summary",
        "chance_high": "High chance",
        "chance_medium": "Medium chance",
        "no_english_note": "",
        "attempt_all": "Attempt all questions",
    },
}

# MCQ option letters — attached IN CODE (the model returns bare options).
_OPTION_LETTERS_RTL = ["(الف)", "(ب)", "(ج)", "(د)", "(ھ)"]
_OPTION_LETTERS_LTR = ["(a)", "(b)", "(c)", "(d)", "(e)"]

_EASTERN = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def labels_for(language: Optional[str]) -> Dict[str, str]:
    lang = (language or "").strip().lower()
    return _LABELS.get(lang, _LABELS["english"])


def is_rtl_language(language: Optional[str]) -> bool:
    return (language or "").strip().lower() in ("urdu", "sindhi", "arabic")


# ---------------------------------------------------------------------------
# THE OFFICIAL BSEK PAPER CHROME (#104 — user mandate: "investigate the
# whole p1 pdf deeply and implement this scheme and layout because it's
# official"). The three header blocks, the meta row and the section wording
# below are the BOARD'S OWN lines from the NEW MODEL QUESTION PAPERS for
# S.S.C (ANNUAL) EXAMINATIONS document — rendered IN CODE so the official
# layout can never drift:
#     BOARD OF SECONDARY EDUCATION KARACHI          ← line 1, top center
#     NEW MODEL QUESTION PAPER  (underlined bold)   ← line 2
#     S.S.C. (ANNUAL) EXAMINATIONS {year}           ← line 3
#     {SUBJECT} PAPER-I  (underlined bold)          ← line 4
#     CLASS IX (SCIENCE GROUP)  (bold)              ← line 5
#     Time: 3 Hours (left)   |   (Marks: 60) (right) ← meta row (mirrored RTL)
# Urdu-medium papers carry the mirrored RTL masthead (وقت RIGHT, کل نمبر
# LEFT — the flex row's dir=rtl does the mirroring) and Urdu numerals.
# ---------------------------------------------------------------------------

_BSEK_LETTERS_UR = {"A": "الف", "B": "ب", "C": "ج", "D": "د", "E": "ہ", "F": "و"}
_BSEK_SECTION_PCT = ["20%", "40%", "40%"]
_BSEK_CLASS_UR = {9: "نہم", 10: "دہم"}
_BSEK_CLASS_EN = {9: "CLASS IX", 10: "CLASS X"}
# THE SINDHI-MEDIUM TWIN (#7-a): the board prints the same official layout
# in Sindhi script on its Sindhi-medium papers — the SAME five-line masthead
# structure, mirrored meta row and ( Page X of Y ) footer, with Sindhi
# letterforms (ڪ/ه) and Sindhi words. Never Urdu-on-Sindhi, never English
# chrome on an RTL paper — the blunder the mandate named.
_BSEK_CLASS_SD = {9: "نائون", 10: "ڏهون"}

_BSEK_IS_RTL = str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹")


def bsek_eastern(num: Any) -> str:
    """Eastern digits for the Urdu-medium BSEK chrome (۰-۹)."""
    try:
        return str(int(num)).translate(_BSEK_IS_RTL)
    except (TypeError, ValueError):
        return str(num)


def is_bsek_board(board_key: Any) -> bool:
    """True when the blueprint names the Board of Secondary Education
    Karachi — the official-scheme gate every BSEK renderer/prompt reads."""
    return str(board_key or "").strip().lower() == "bsek"


def bsek_header_lines(
    blueprint: Dict[str, Any],
    ctx: Dict[str, Any],
    language: str,
) -> List[str]:
    """The official masthead lines, top to bottom, for one BSEK paper —
    Urdu-medium rides the documented RTL masthead (بورڈ آف سیکنڈری
    ایجوکیشن، کراچی …), Sindhi-medium rides the SAME official structure in
    Sindhi script (#7-a), every other language rides the English board
    masthead (all are the board's own print)."""
    lang = (language or "").strip().lower()
    year = today_year()
    class_num = blueprint.get("class_num")
    subject = str(ctx.get("subject") or "").strip()
    if lang == "urdu":
        klass = _BSEK_CLASS_UR.get(class_num, "نہم")
        lines = [
            "بورڈ آف سیکنڈری ایجوکیشن، کراچی",
            "نیو ماڈل پیپر",
            f"سیکنڈری اسکول سرٹیفکیٹ امتحان {bsek_eastern(year)}ء (سالانہ)",
        ]
        if subject:
            lines.append(subject)
        lines.append(f'جماعت: {klass} "سائنس" گروپ')
        return lines
    if lang == "sindhi":
        # THE SINDHI-MEDIUM TWIN (#7-a): the board's own Sindhi print of the
        # SAME official masthead — Sindhi ڪ/ه letterforms, the Sindhi year
        # suffix ع, the Sindhi exam word (سالانو), Eastern digits throughout.
        klass = _BSEK_CLASS_SD.get(class_num, "نائون")
        lines = [
            "بورڊ آف سيڪنڊري ايجوڪيشن، ڪراچي",
            "نئون ماڊل پرچو",
            f"سيڪنڊري اسڪول سرٽيفڪيٽ امتحان {bsek_eastern(year)}ع (سالانو)",
        ]
        if subject:
            lines.append(subject)
        lines.append(f'جماعت: {klass} "سائنس" گروپ')
        return lines
    klass = _BSEK_CLASS_EN.get(class_num, "CLASS IX")
    lines = [
        "BOARD OF SECONDARY EDUCATION KARACHI",
        "NEW MODEL QUESTION PAPER",
        f"S.S.C. (ANNUAL) EXAMINATIONS {year}",
    ]
    if subject:
        lines.append(f"{subject.upper()} PAPER-I")
    lines.append(f"{klass} (SCIENCE GROUP)")
    return lines


def bsek_section_heading(
    section: Dict[str, Any],
    language: str,
    idx: int,
    actual_count: Optional[int] = None,
) -> str:
    """The official BSEK section heading — the board's exact wording:
    SECTION "A" (20%) MULTIPLE CHOICE QUESTIONS (MCQs) — (12 Marks), or the
    RTL حصہ "الف" (لازمی) shape for Urdu-medium papers / the حصو "الف"
    (لازمي) twin for Sindhi ones (#7-a) with Eastern digits and the printed
    marks. `actual_count` (what was really written) wins over the
    blueprint's hope, as everywhere in the honest renderer."""
    lang = (language or "").strip().lower()
    sindhi = lang == "sindhi"
    rtl = lang in ("urdu", "sindhi", "arabic")
    name = str(section.get("name") or "")
    kind = str(section.get("kind") or "short")
    attempt = int(section.get("attempt_count") or 0)
    # THE HONEST ARITHMETIC LAW (2026-12 regression fix): `actual_count`
    # was accepted for months and NEVER READ — the heading printed the
    # blueprint's spec marks even when the section came back short, and
    # the paper lied about its own arithmetic. Now the printed marks follow
    # the BSEK ATTEMPT LAW off the ACTUAL items: min(actual, attempt) x per
    # (a short section prints its honest smaller number; an over-delivered
    # one still caps at the attempt — students answer any N).
    _per = int(section.get("per_question_marks") or 1)
    if actual_count is not None:
        try:
            _got = int(actual_count)
        except (TypeError, ValueError):
            _got = int(section.get("question_count") or 0)
        eff = min(_got, attempt) if attempt else _got
        marks = max(0, eff) * _per
    else:
        marks = int(section.get("marks") or 0)
    pct = _BSEK_SECTION_PCT[idx] if idx < len(_BSEK_SECTION_PCT) else ""
    if rtl:
        # THE ZERO-LATIN LAW (#8-a, the mandate's own forbidden shape): the
        # Latin "(20%)" NEVER prints on an Urdu/Sindhi paper — the share
        # re-renders in Eastern digits with the ARABIC percent sign ٪
        # (۲۰٪), so the heading carries no Latin glyph at all.
        try:
            pct_rtl = bsek_eastern(int(pct.rstrip("%"))) + "٪"
        except (TypeError, ValueError):
            pct_rtl = pct.translate(_BSEK_IS_RTL)
        letter = _BSEK_LETTERS_UR.get(name, bsek_eastern(idx + 1))
        if sindhi:
            # THE SINDHI-MEDIUM TWIN (#7-a): the generic Sindhi labels the
            # app already owns — حصو, معروضي سوال, ڪل نمبر — Sindhi
            # letterforms, never Urdu chrome on a Sindhi paper.
            lbl_sd = labels_for("sindhi")
            sec_word = "حصو"
            marks_word = str(lbl_sd["total"])
            kind_title = {
                "mcq": str(lbl_sd["sec_title_mcq"]),
                "short": str(lbl_sd["sec_title_short"]),
                "long": str(lbl_sd["sec_title_long"]),
            }.get(kind, "سوال")
            compulsory = " (لازمي)" if attempt and attempt >= int(section.get("question_count") or 0) else ""
        else:
            sec_word = "حصہ"
            marks_word = "کل نمبر"
            # THE ZERO-LATIN LAW (#8-a): the board-heading twin keeps NO
            # "(MCQs)" tail and NO Latin percent shape beyond the digits —
            # the Urdu words carry the section alone.
            kind_title = {
                "mcq": "معروضی سوالات",
                "short": "مختصر جواب کے سوالات",
                "long": "تفصیلی جواب کے سوالات",
            }.get(kind, "سوالات")
            compulsory = " (لازمی)" if attempt and attempt >= int(section.get("question_count") or 0) else ""
        return (
            f'{sec_word} "{letter}"{compulsory} — {kind_title} '
            f"({pct_rtl}) ({marks_word}: {bsek_eastern(marks)})"
        )
    official = str(section.get("official_title") or "").strip()
    if official:
        return official
    letter = name or chr(65 + idx)
    kind_title = {
        "mcq": "MULTIPLE CHOICE QUESTIONS (MCQs)",
        "short": "SHORT ANSWER QUESTIONS",
        "long": "DESCRIPTIVE ANSWER QUESTIONS",
    }.get(kind, "QUESTIONS")
    return f'SECTION "{letter}" ({pct}) {kind_title} — ({marks} Marks)'


def bsek_section_instruction(
    section: Dict[str, Any],
    language: str,
    actual_count: Optional[int] = None,
) -> str:
    """The official instruction line under the heading — the EXACT board
    wording ("Q.1. 12 MCQs will be given from whole syllabus. Each carries
    1 Mark." / the RTL نوٽ line with Eastern digits — Urdu wording on Urdu
    papers, the Sindhi twin on Sindhi ones, #7-a). When the section came
    back SHORT, the honest shortfall clause rides too (never a silent lie)."""
    lang = (language or "").strip().lower()
    rtl = lang in ("urdu", "sindhi", "arabic")
    sindhi = lang == "sindhi"
    if rtl:
        base = str(section.get("instruction_sd" if sindhi else "instruction_ur") or "").strip()
        if not base:  # an older cached blueprint may predate the twin field
            base = str(section.get("instruction_ur") or "").strip()
        if not base:
            base = str(section.get("official_title") or "").strip()
    else:
        base = str(section.get("instruction") or "").strip()
        if not base:
            base = str(section.get("official_title") or "").strip()
    want = int(section.get("question_count") or 0)
    got = int(actual_count if actual_count is not None else want)
    if want and got < want:
        if sindhi:
            base += f" (يه پرچو ۾ {bsek_eastern(got)} سوال آهن — مڪمل {bsek_eastern(want)} نہيں)"
        elif rtl:
            base += f" (یہ کاغذ میں {bsek_eastern(got)} سوالات ہیں — مکمل {bsek_eastern(want)} نہیں)"
        else:
            base += f" (This paper carries {got} of the {want} questions.)"
    return base


def bsek_scheme_block(
    blueprint: Dict[str, Any],
    section: Optional[Dict[str, Any]] = None,
    language: Optional[str] = None,
) -> str:
    """THE SCHEME BLOCK (#104) — the text injected into the paper prompts so
    the author engine PHRASES the sections like the source of truth the
    blueprint actually rode: the board's official papers for coded tiers,
    or the LIVE RESEARCHED pattern (the 2026-12 audit: never stamp official
    GROUND-TRUTH authority onto facts the wire researched). Whole-scheme
    when `section` is None, one section's exact wording when given."""
    lang = (language or "").strip().lower()
    rtl = lang in ("urdu", "sindhi", "arabic")
    sindhi = lang == "sindhi"
    lines: List[str] = []
    scheme_label = str(blueprint.get("scheme_label") or "").strip()
    official = bool(blueprint.get("scheme_official"))
    researched = str(blueprint.get("scheme_source") or "") == "research"
    if researched:
        head = (
            "THE RESEARCHED BOARD SCHEME (parsed from LIVE past/model papers "
            "the research wire fetched for THIS board, class and subject — "
            "the sections, counts, attempt rules and wording below are what "
            "the actual board papers carry; follow the researched wording, "
            "never a generic paraphrase):"
        )
    else:
        head = (
            "THE OFFICIAL BSEK SCHEME (Board of Secondary Education Karachi — "
            "reverse-engineered from the board's official NEW MODEL QUESTION "
            "PAPERS for S.S.C. (ANNUAL) EXAMINATIONS document; treat it as "
            "GROUND TRUTH, not a suggestion):"
        )
    if scheme_label and not researched:
        head += f"\nTier: {scheme_label}"
        if not official:
            head += (
                " (scaled to the teacher's asked total — the official 20/40/40 "
                "shape is kept; this is NOT an official tier, say nothing "
                "about scaling in the paper itself)"
            )
    elif scheme_label:
        head += f"\nSource: {scheme_label}"
    lines.append(head)
    if not researched:
        lines.append(
            "Overall pattern: MCQs 20% · SHORT ANSWER QUESTIONS 40% · DESCRIPTIVE "
            "ANSWER QUESTIONS 40%. Time: 3 hours. Print ALL the questions the "
            "spec lists; the section note tells students how many to ATTEMPT."
        )
    for idx, s in enumerate(blueprint.get("sections") or []):
        if section is not None and str(s.get("name")) != str(section.get("name")):
            continue
        if section is not None:
            heading = bsek_section_heading(s, lang or "english", idx)
        else:
            heading = str(s.get("official_title") or s.get("title") or "")
        instr_key = "instruction_sd" if (rtl and sindhi) else (
            "instruction_ur" if rtl else "instruction"
        )
        instr = str(s.get(instr_key) or "").strip()
        if not instr and rtl:  # older cached blueprints predate the twin
            instr = str(s.get("instruction_ur") or s.get("instruction") or "").strip()
        block = f"{s.get('name')} — {heading or s.get('title')}"
        if instr:
            block += f"\nOFFICIAL INSTRUCTION (phrase it EXACTLY like this, in the paper's language): {instr}"
        attempt = s.get("attempt_count")
        if attempt and int(attempt) < int(s.get("question_count") or 0):
            block += (
                f"\nPRINT ALL {s.get('question_count')} questions of this section; "
                f"the note tells students to attempt any {attempt}."
            )
        lines.append(block)
    if rtl:
        # THE RTL SCHEME LAW — the documented Urdu-medium scheme rides Urdu
        # papers verbatim; Sindhi papers ride the SAME law in their own
        # words (#7-a: the حصو twin, Sindhi letterforms, Eastern digits).
        # THE ZERO-LATIN LAW (#8-a, the user's verbatim mandate: "no fucking
        # use of any english thing in an urdu langauge paper"): the law is
        # now ABSOLUTE — not "no stray English words" but NO Latin-script
        # words anywhere: no "(MCQs)", no "SECTION", no "Marks", no "OR";
        # the Urdu/Sindhi words (معروضی سوالات/معروضي سوال, حصہ/حصو,
        # نمبر, یا) carry them. Only math digits/symbols and single-letter
        # variables beside digits stay.
        if sindhi:
            lines.append(
                "RTL SCHEME LAW: the whole paper reads RIGHT-TO-LEFT — Eastern "
                "numerals (۰۱۲۳۴۵۶۷۸۹) everywhere inside question text, question "
                "numbers printed by the renderer as سوال نمبر ۱۔ سوال نمبر ۲۔, "
                'section labels exactly حصو "الف" / حصو "ب" / حصو "ج" in Sindhi '
                "script (ڪ/ه letterforms). "
                "ZERO-LATIN LAW (hard): the paper carries NO Latin-script word "
                "at all — never \"(MCQs)\", never \"SECTION\", never \"Marks\", "
                "never \"OR\"; write معروضي سوال, حصو, نمبر, يا instead. The only "
                "allowed exceptions: digits/math symbols, single-letter math "
                "variables beside digits/symbols, and abbreviated units (cm, kg, "
                "ml, °C). A proper noun with a Sindhi form is written in Sindhi "
                "script."
            )
        else:
            lines.append(
                "RTL SCHEME LAW: the whole paper reads RIGHT-TO-LEFT — Urdu "
                "numerals (۰۱۲۳۴۵۶۷۸۹) everywhere inside question text, question "
                "numbers as سوال نمبر ۱۔ سوال نمبر ۲۔, section labels exactly "
                'حصہ "الف" / حصہ "ب" / حصہ "ج". '
                "ZERO-LATIN LAW (hard): the paper carries NO Latin-script word "
                "at all — never \"(MCQs)\", never \"SECTION\", never \"Marks\", "
                "never \"OR\"; write معروضی سوالات, حصہ, نمبر, یا instead. The only "
                "allowed exceptions: digits/math symbols, single-letter math "
                "variables beside digits/symbols, and abbreviated units (cm, kg, "
                "ml, °C). A proper noun with an Urdu form is written in Urdu "
                "script."
            )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# THE UNIVERSAL HIGH-THINKING LAW (2026-12 audit fix — user verdict: "the
# shit web search is not able to think on full high because it's tailored to
# shit low and medium thinking"): the OLD gate handed HIGH only to lite
# variants and drove every other current engine to `default_level="low"`
# (legacy 2.5 non-lite got a 512 budget!) — the paper brain was literally
# configured to skim. Paper authoring is the app's hardest reasoning job:
# EVERY paper call thinks HIGH now, on every supported engine. Two wire
# realities shape the config:
#   - include_thoughts=True on level-speaking engines: thought summaries
#     STREAM during thinking, and the section wire's stall guard judges
#     progress by streamed chunks — with thoughts suppressed a high-thinking
#     call is SILENT for its entire thinking window and the 55s+ guard
#     killed it mid-thought (the hidden reason "high" never survived).
#     Text collectors already skip thought parts, so summaries never print.
#   - legacy 2.5 engines speak budgets (they reject thinking_level); the
#     old 512 non-lite budget is raised to the 24576 high band.
#   - gemma still rejects the knob outright (the #85 wire law).
# ---------------------------------------------------------------------------

def paper_thinking_config(
    model_name: str,
    types: Any,
    default_level: str = "high",
) -> Optional[Any]:
    """The ThinkingConfig for a PAPER call on `model_name` — HIGH thinking on
    every engine that speaks the knob (the audit mandate: paper creation is
    never tailored down to low/medium again). `types` is the google-genai
    module passed IN (this module stays SDK-free); None means 'omit the
    thinking knob' (gemma)."""
    name = (model_name or "").strip().lower()
    if name.startswith("gemma"):
        return None  # the #85 wire law: the knob 400s the gemma call
    if name.startswith("gemini-2.5"):
        # legacy budget shape — the 512 "low band" was the old non-lite
        # default and 8192 the lite-only exception; paper work rides the
        # full high band on BOTH now (thinking tokens live inside
        # max_output_tokens, so callers must keep that ceiling generous).
        return types.ThinkingConfig(
            thinking_budget=24576, include_thoughts=False
        )
    return types.ThinkingConfig(
        thinking_level="high", include_thoughts=True
    )


def eastern(num: Any, rtl: bool) -> str:
    s = str(num)
    return s.translate(_EASTERN) if rtl else s


def _karachi_today() -> datetime:
    return datetime.now(timezone(timedelta(hours=5)))  # Asia/Karachi +05:00


def today_line() -> str:
    now = _karachi_today()
    return now.strftime("%d-%m-%Y")


def today_year() -> int:
    return _karachi_today().year


# ---------------------------------------------------------------------------
# the exam title — the teacher's exam_type becomes the paper's heading
# ---------------------------------------------------------------------------

_EXAM_TYPE_MAP = {
    "final": "exam_final",
    "annual": "exam_annual",
    "yearly": "exam_annual",
    "salana": "exam_annual",
    "mid": "exam_mid",
    "first term": "exam_mid",
    "half yearly": "exam_mid",
    "monthly": "exam_generic",
    "weekly": "exam_generic",
    "test": "exam_generic",
}


def exam_title_for(ask: str, intake: Optional[Dict[str, Any]] = None, language: str = "urdu") -> str:
    lbl = labels_for(language)
    blob = f"{ask or ''} {str((intake or {}).get('exam_type') or '')}"
    low = blob.lower()
    key = "exam_annual"
    for needle, map_key in _EXAM_TYPE_MAP.items():
        if needle in low:
            key = map_key
            break
    return f"{lbl[key]} {today_year()}"


def duration_label(minutes: Any, language: str) -> str:
    lbl = labels_for(language)
    try:
        m = int(minutes)
    except (TypeError, ValueError):
        m = 90
    if m < 60:
        return f"{m} {lbl['minutes']}"
    h = m // 60
    rest = m % 60
    unit = lbl["hour"] if h == 1 else lbl["hours"]
    if rest:
        return f"{h} {unit} {rest} {lbl['minutes']}"
    return f"{h} {unit}"


# ---------------------------------------------------------------------------
# the per-section prompts — small, plain, JSON-only
# ---------------------------------------------------------------------------

_JSON_SHAPE = (
    'Reply with ONLY a JSON object (no markdown fences, no prose):\n'
    '{{"instructions": "<one short section instruction line in the paper\'s '
    'language>", "items": [\n'
    '  {{"q": "<question text>", "options": ["<opt>", "<opt>", "<opt>", "<opt>"], '
    '"marks": <n>}},   <- MCQ items carry exactly 4 options\n'
    '  {{"q": "<question text>", "marks": <n>}}                <- short/long items '
    'carry NO options\n'
    '  {{"q": "<group task text>", "sub_items": ["<part i>", "<part ii>", '
    '"<part iii>", "<part iv>"], "marks": <n>}}   <- a GROUPED question whose '
    'parts the official pattern prints sub-numbered (i-iv): use it ONLY when '
    'the researched/attached pattern shows that shape\n'
    ']}}\n'
    'Write exactly {count} items. The paper language is {lang_uc}: question text '
    'AND options in that language and its own digits — {lang_law}'
)


def section_system_prompt(language: Optional[str]) -> str:
    """The section writer's constitution — RESEARCH-FIRST (the 2026-12
    rewrite the mandate ordered: "i don't want you to write another
    enforcing for islamiat rule in system prompt i want you to rewrite to
    research it"). The writer is not handed a pile of subject rules to
    obey; it is handed EVIDENCE and told to match it: the researched board
    pattern, the attached source documents, the teacher's named topics.
    The design, structure, header, marks grid, pagination are all
    code-owned; the model writes questions, nothing else."""
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    lang_name = (language or "english").capitalize()
    lines = [
        f"You are an exam-paper section writer for school teachers. You write ONE "
        f"section of one question paper and reply ONLY with the JSON object the "
        f"user asks for — no HTML, no CSS, no layout, no headers (the app renders "
        f"the design itself).",
        # THE EVIDENCE-FIRST LAW — the whole constitution in three moves:
        "HOW YOU WRITE (the only method):",
        "1. READ THE EVIDENCE FIRST. The brief carries RESEARCHED PATTERN "
        "FACTS (real board model/past papers the system fetched and read), "
        "ATTACHED SOURCE MATERIAL (documents the teacher gave — schemes, "
        "notes, past papers, textbooks) and the teacher's named topics. Your "
        "questions are cut from that cloth: same question TYPES the evidence "
        "shows (translate-a-verse tasks, define-in-one-line, state-any-three, "
        "numericals with the evidence's notation), same section depth, same "
        "topic spread. When the evidence shows the board prints GROUPED "
        "questions (one task, sub-numbered parts i-iv), your items use "
        "sub_items to carry that exact shape.",
        "2. COPY VERBATIM WHAT THE EVIDENCE QUOTES. A Quranic verse, a "
        "hadith, a poem line, a law clause, a formula — every quoted text "
        "inside a question must be copied EXACTLY from the attached material "
        "or the researched facts, in its original script and diacritics "
        "(Arabic with full tashkeel where the evidence carries it). NEVER "
        "quote from memory: a garbled or invented verse is the one "
        "unforgivable output. When no provided source can verify the quote, "
        "write the topic question WITHOUT the verse text instead.",
        "3. STAY INSIDE THE NAMED COURSE. Topics come from the teacher's "
        "words, the attachments and the researched sources — never from "
        "generic imagination; never name a chapter, year, book or paper the "
        "brief did not give you.",
        "4. Write the number of questions the brief asks (the plan is the "
        "print baseline; the renderer recomputes the printed totals from "
        "your actual items).",
        "5. Board-realistic phrasing: the way BISE/board papers word "
        "questions (short verbs, marks-weighted depth) — mirror the "
        "evidence's wording, not a paraphrase habit.",
        "6. MCQ items: exactly 4 options, one unambiguously correct, plausible "
        "distractors, NO option labels ((الف)/(a) etc.) — the app attaches the "
        "letters itself.",
        "7. Marks: copy the per-question marks the user specifies — never invent "
        "or re-balance them.",
        "8. THE UNSOLVED LAW: write QUESTIONS ONLY — never an answer, never a "
        "model answer, never an answer hint, never a 'correct option' marker, "
        "never ruled answer lines (the renderer owns any layout).",
    ]
    if rtl:
        # THE ZERO-LATIN LAW (#8-a, the user's verbatim mandate: "no fucking
        # use of any english thing in an urdu langauge paper like islamiat or
        # anything"): the ONE home of this law (it used to ride four prompt
        # layers fighting each other) — an Urdu/Sindhi paper carries NO
        # Latin-script words. Quoted sacred text rides the evidence's own
        # script (Arabic ayat stay Arabic with their diacritics).
        lines.append(
            f"9. LANGUAGE LAW — ZERO-LATIN (hard): every question, option and "
            f"instruction is written FULLY in {lang_name} script "
            f"({lbl['no_english_note']}). The paper carries NO Latin-script word "
            f"at all: never \"(MCQs)\", never \"SECTION\", never \"Marks\", never "
            f"\"OR\", never \"Note\" — write معروضی/معروضي سوال, حصہ/حصو, نمبر, یا, "
            f"نوٹ instead. ONLY these survive: mathematical digits/symbols "
            f"(۰-۹, =, +, ×), single-letter math variables riding digits/symbols, "
            f"and abbreviated units (cm, m, kg, ml, °C, %). Quoted religious "
            f"text (Quranic verses, hadiths) rides its ORIGINAL Arabic script "
            f"with the evidence's own diacritics. A proper noun that has an "
            f"{lang_name} form is written in {lang_name} script. Use Eastern "
            f"digits (۰۱۲۳۴۵۶۷۸۹) inside question text."
        )
    else:
        lines.append(f"9. LANGUAGE LAW: every question and option in {lang_name}.")
    return "\n".join(lines)


def section_user_prompt(
    blueprint: Dict[str, Any],
    section: Dict[str, Any],
    ask: str,
    language: Optional[str],
    research_note: str = "",
    prediction_note: str = "",
    prior_sections: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """One section's writing brief: the plan's count × marks (ADVISORY per
    the 2026-12 audit — syllabus alignment and the researched pattern
    outrank the raw count; the renderer recomputes the printed totals from
    the actual items), the kind law, the teacher's own words (topics live
    there), the honest research context when the wire answered, and the
    sections ALREADY WRITTEN (the audit's Section-Blindness trap: without
    them each section re-tests the same concepts the last one covered)."""
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    lang = (language or "english").strip().lower() or "english"
    kind = str(section.get("kind") or "short")
    count = int(section.get("question_count") or 0)
    per = int(section.get("per_question_marks") or 1)
    shape = _JSON_SHAPE.format(
        count=count,
        lang_uc=lang.capitalize(),
        lang_law=(
            # THE ZERO-LATIN LAW (#8-a): the JSON shape's own language line is
            # absolute for BOTH RTL mediums — no Latin-script word survives.
            "an Urdu paper carries NO Latin-script word at all (zero English — "
            "use معروضی سوالات/حصہ/نمبر/یا; digits and math symbols only)"
            if lang == "urdu"
            else (
                "a Sindhi paper carries NO Latin-script word at all (zero English — "
                "use معروضي سوال/حصو/نمبر/يا; digits and math symbols only)"
                if lang == "sindhi"
                else f"a {lang} paper stays in {lang}"
            )
        ),
    )
    kind_law = {
        "mcq": (
            "These are OBJECTIVE MCQs: one correct answer, 4 options each, "
            "covering as many DIFFERENT named topics as possible (definitions, "
            "dates, authors, facts — the highest-yield objective facts)."
        ),
        "short": (
            "These are SHORT questions: 2-4 sentence answers expected; one "
            "focused task per question; cover the teacher's topics across the "
            "section. When the researched/attached evidence shows the board "
            "prints GROUPED tasks here (one task, sub-numbered parts), carry "
            "that exact shape with sub_items."
        ),
        "long": (
            "These are DETAILED questions: deeper multi-part tasks (explain, "
            "compare, summarize the named lesson/ghazal/chapter); fewer words "
            "per question is fine, the depth expectation is high. When the "
            "evidence shows grouped parts (i/ii/iii), carry that shape with "
            "sub_items."
        ),
    }.get(kind, "These are short questions.")
    parts = [
        f"Write {kind.upper()} section \"{section.get('name')}\" of a school paper.",
        # THE ADVISORY-PLAN LAW (2026-12 audit fix — the old 'SECTION SPEC:
        # exactly N questions x M marks' mad-libs mandate is gone): the
        # blueprint is the baseline distribution the paper will PRINT, but
        # syllabus alignment, the teacher's named topics and the researched
        # pattern outrank the raw number; the honest renderer recomputes
        # the printed totals from whatever the section actually carries.
        # Marks arithmetic still closes (per-question marks stay what the
        # plan says — the marks grid is code-owned).
        f"SECTION PLAN (baseline — hit this shape; the printed totals "
        f"recompute from your actual items): {count} questions x {per} "
        f"mark(s) each = {section.get('marks')} marks. {kind_law}",
        f"PAPER CONTEXT: board {blueprint.get('board')}, "
        f"{blueprint.get('class_num') or 'general'} class"
        + (f", paper language {language}" if language else "")
        + f", total paper {blueprint.get('total_marks')} marks.",
        # THE MANDATORY MATH LAW (user mandate, 2026-12: "the probability math
        # is also necessary" — the audit's Knob-2 finding, now taught IN the
        # brief): the section call carries a real Python code-execution tool.
        # Every computed number — the marks tally, the attempt-any arithmetic,
        # percentages, probability/statistics questions' own expected answers,
        # topic-frequency counts from the research — is RUN, not guessed. A
        # hallucinated 87% or a marks sum that does not close is a fabrication
        # the sandbox would have caught.
        "THE MANDATORY MATH LAW: a code-execution (Python) tool rides this "
        "call — USE IT for every computed number before you print it: tally "
        "your section's marks (count x per-mark must equal the plan), verify "
        "any attempt-any arithmetic, and when a question itself asks for "
        "probability/percentage/statistics, compute its correct answer with "
        "real code (and keep the printed answer exact). Never guess a number "
        "you could have computed.",
    ]
    # THE SECTION-AWARENESS LAW (2026-12 audit Trap 1 — Section Blindness):
    # the sections already written ride this brief so a later section never
    # re-tests the concepts, verses or definitions an earlier one covered.
    prior = prior_sections or []
    if prior:
        seen_bits: List[str] = []
        for ps in prior[:6]:
            for it in (ps.get("items") or [])[:24]:
                q = str(it.get("q") or "").strip()
                if q:
                    seen_bits.append(q[:140])
        if seen_bits:
            parts.append(
                "ALREADY WRITTEN IN THIS PAPER (do NOT repeat these concepts, "
                "facts, verses or definitions — every question below must test "
                "something NEW from the syllabus, in a different area of the "
                "course than these):\n- " + "\n- ".join(seen_bits[:30])
            )
    # THE OFFICIAL SCHEME BLOCK (#104, the user mandate: "teach the paper AI
    # this scheme because it's official"): a Board of Secondary Education
    # Karachi paper carries the BOARD'S OWN section titles, instruction
    # wording, attempt counts and the RTL/Urdu scheme — the section writer
    # must phrase its instruction line EXACTLY like the official pattern,
    # never a paraphrase.
    if is_bsek_board(blueprint.get("board_key")):
        _scheme_block = bsek_scheme_block(blueprint, section, language)
        # THE RESEARCHED-HONESTY LAW (2026-12 audit fix): the hard
        # 'OFFICIAL INSTRUCTION — never your own paraphrase' mandate rides
        # ONLY the coded official tiers. When the scheme came from live
        # research, the instruction line mirrors the RESEARCHED source's
        # wording (which the block already carries) — never stamp an
        # officiality the research did not prove.
        if str(blueprint.get("scheme_source") or "") == "research":
            parts.append(_scheme_block)
        else:
            parts.append(
                _scheme_block
                + "\nINSTRUCTION-LINE LAW: the `instructions` field of your JSON MUST "
                "be (a faithful translation of) the OFFICIAL INSTRUCTION above — the "
                "board's exact wording, never your own paraphrase."
            )
        if lang in ("urdu", "sindhi"):
            # THE RTL NUMBERING LAW (the official scheme's سوال نمبر run,
            # #7-a: it governs BOTH RTL mediums — the renderer prints the
            # numbers, the model writes bare text with Eastern digits).
            parts.append(
                "RTL QUESTION NUMBERING: the renderer prints the question "
                "numbers itself (سوال نمبر ۱۔ سوال نمبر ۲۔ …) — write the "
                "question text WITHOUT any number prefix, in Eastern numerals "
                "(۰-۹) wherever a number appears inside the text."
            )
    topics = (ask or "").strip()
    if topics:
        parts.append(
            "THE TEACHER'S OWN WORDS (topics and constraints live here — follow "
            "them; choose the best fit for THIS section from them):\n" + topics[:1600]
        )
    if research_note:
        # THE FULL-DIGEST LAW (2026-11-28 rigid-scheme fix — the old 800-char
        # cap amputated the research) + THE TEN-READ RIDE (2026-12: the wave
        # now READS the fetched pages; the digest rides WHOLE at 8000 chars
        # so the section actually reads the evidence sheet — scheme facts,
        # the board's own question shapes, quoted ayat with their tashkeel
        # included. Input is cheap, hallucination is not — and the section
        # call's output ceiling is the 65,536 wire max).
        parts.append(
            "RESEARCHED PATTERN FACTS (live web research — the system fetched "
            "and READ real board model papers, past papers and coach pages for "
            "THIS subject; this text is the section's primary evidence: the "
            "question shapes, wording and depth MIRROR it, and any "
            "verse/hadith/quote inside your questions is copied verbatim from "
            "it when it carries one):\n" + research_note[:8000]
        )
    if prediction_note:
        parts.append("PREDICTION CONTEXT (forum/coach guesses — mine the patterns, print no claim):\n" + prediction_note[:2000])
    parts.append(shape)
    return "\n\n".join(parts)


# ---------------------------------------------------------------------------
# the section reply — robust JSON extraction + honest normalization
# ---------------------------------------------------------------------------

def parse_section_json(raw: str) -> Optional[Dict[str, Any]]:
    """The model's section reply -> {"instructions": str, "items": [...]}.
    Tolerates code fences and prose wrappers; None when no JSON object with
    an items list survives."""
    if not raw:
        return None
    text = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw.strip()).strip()
    candidates: List[str] = []
    start = text.find("{")
    if start >= 0:
        # try the balanced-brace windows from the first { onward
        depth = 0
        for i in range(start, len(text)):
            ch = text[i]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    candidates.append(text[start:i + 1])
                    break
    candidates.append(text)
    for cand in candidates:
        try:
            data = json.loads(cand)
        except (ValueError, TypeError):
            continue
        if not isinstance(data, dict):
            continue
        items = data.get("items")
        if not isinstance(items, list):
            continue
        return data
    return None


def normalize_section_items(
    data: Optional[Dict[str, Any]],
    section: Dict[str, Any],
    language: Optional[str],
    allow_overrun: bool = False,
) -> List[Dict[str, Any]]:
    """The parsed items -> clean question dicts bounded by the blueprint:
    MCQ options capped at 4 and stripped of any model-attached letter
    prefixes, marks FORCED to the blueprint's per-question marks (the
    model's opinion on marks is never printed). THE OVERRUN LAW (2026-12
    audit Trap 2 fix): the old hard `[:spec_count]` amputation was a silent
    validator that strangled the researched pattern — a researched scheme
    may legitimately carry MORE printed questions than the coded plan did,
    so `allow_overrun` (rider: blueprint.scheme_source == 'research') keeps
    the model's extra items up to a sane 60-item ceiling; the honest
    renderer recomputes the printed totals either way. Coded plans keep the
    deterministic bound."""
    spec_count = int(section.get("question_count") or 0)
    per = section.get("per_question_marks")
    kind = str(section.get("kind") or "short")
    rtl = is_rtl_language(language)
    if not data or not isinstance(data.get("items"), list):
        return []
    letter_re = re.compile(r"^\s*[\(\[]?\s*(?:الف|ب|ج|د|ھ|ه|[a-dA-D])\s*[\)\].:\-]\s*")
    out: List[Dict[str, Any]] = []
    ceiling = 60 if allow_overrun else max(0, spec_count)
    for raw_item in data["items"][:ceiling]:
        if not isinstance(raw_item, dict):
            continue
        q = str(raw_item.get("q") or raw_item.get("question") or "").strip()
        if not q:
            continue
        item: Dict[str, Any] = {"q": q, "marks": per}
        if kind == "mcq":
            opts = []
            for o in (raw_item.get("options") or [])[:4]:
                if not isinstance(o, str):
                    continue
                clean = letter_re.sub("", o.strip())
                if clean:
                    opts.append(clean)
            item["options"] = opts
        else:
            # THE GROUPED-QUESTION SHAPE (2026-12, the official BSEK pattern:
            # "translate any TWO of the following four verses" prints the
            # task once with sub-numbered parts i-iv): a short/long item may
            # carry sub_items — the VERBATIM part texts the evidence quoted
            # (ayat with tashkeel, hadith text, poem lines). Capped at 8
            # parts, each at 400 chars; empty parts dropped.
            subs: List[str] = []
            for s in (raw_item.get("sub_items") or [])[:8]:
                if isinstance(s, str) and s.strip():
                    subs.append(s.strip()[:400])
            if subs:
                item["sub_items"] = subs
        out.append(item)
    return out


# ---------------------------------------------------------------------------
# the prediction-lite scorer — counts in code, never model math
# ---------------------------------------------------------------------------

def _topic_keywords(topics_text: str) -> List[str]:
    """The teacher's topic list -> searchable keywords. Best-effort, honest:
    fewer than two topics means no prediction story at all."""
    raw = re.split(r"[,،۔;\n]|\band\b|aur\b|اور|aneously", topics_text or "", flags=re.I)
    topics: List[str] = []
    stop = {
        "use", "with", "these", "topics", "also", "make", "paper", "class",
        "board", "marks", "total", "proper", "use", "only", "all", "aur",
        "ke", "ka", "ki", "ko", "sy", "se", "the", "a", "an", "of", "for",
    }
    for chunk in raw:
        words = [w for w in re.split(r"\s+", chunk.strip()) if w]
        words = [w for w in words if w.lower().strip(".,!?()[]") not in stop]
        if len(words) >= 1 and len(chunk.strip()) >= 3:
            topics.append(" ".join(words).strip()[:80])
    topics = [t for t in topics if t]
    return topics


def prediction_labels(
    topics_text: str,
    digest_text: str,
) -> Optional[List[Dict[str, Any]]]:
    """Per-topic chance buckets FROM THE COUNTS (the user mandate 'didn't
    calculated' — the calculation happens HERE, deterministically). A topic
    named 3+ times in the researched pattern text rides High; 1-2 times
    Medium; absent topics are NOT listed (absence of a pattern is never a
    claim). None when there are fewer than two topics or no digest text."""
    topics = _topic_keywords(topics_text)
    if len(topics) < 2:
        return None
    hay = (digest_text or "").lower()
    if not hay.strip():
        return None
    out: List[Dict[str, Any]] = []
    for t in topics:
        hits = 0
        for token in set(re.findall(r"[\w\u0600-\u06FF]{4,}", t.lower())):
            hits += hay.count(token)
        if hits >= 3:
            out.append({"topic": t, "bucket": "high", "hits": hits})
        elif hits >= 1:
            out.append({"topic": t, "bucket": "medium", "hits": hits})
    if not out:
        return None
    out.sort(key=lambda x: -x["hits"])
    return out


# ---------------------------------------------------------------------------
# THE DETERMINISTIC RENDERER — the complete A4 paper, zero model tokens
# ---------------------------------------------------------------------------

_PAPER_CSS = """
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { background: #e4e4e7; font-family: 'Amiri','Noto Naskh Arabic','Lateef','Jameel Noori Nastaleeq',Georgia,serif; color: #111; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 210mm; min-height: 297mm; background: #fff; padding: 12mm 14mm; margin: 0 auto; page-break-after: always; position: relative; }
.page:last-child { page-break-after: auto; }
.paper-head { text-align: center; }
.bismillah { font-weight: 700; font-size: 12.5pt; line-height: 1.5; }
.school-name { font-weight: 700; font-size: 16.5pt; line-height: 1.55; margin: 1pt 0 0; }
.exam-line { font-weight: 700; font-size: 12.5pt; line-height: 1.55; }
.meta-line { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 2.4em; font-size: 11.5pt; color: #222; }
.thick-rule { border: 0; border-bottom: 2.2pt solid #111; margin: 7pt 0 9pt; }
.predict-box { border: 1.4pt solid #111; border-radius: 4pt; padding: 6pt 10pt; margin: 0 0 9pt; font-size: 11pt; line-height: 1.7; break-inside: avoid; page-break-inside: avoid; }
.predict-box .predict-title { text-align: center; font-weight: 700; font-size: 11.5pt; margin: 0 0 3pt; }
.predict-box p { margin: 0; }
.section-title { text-align: center; font-weight: 700; font-size: 13pt; margin: 10pt 0 2pt; }
.section-instruction { text-align: center; font-weight: 700; font-size: 11pt; color: #333; margin: 0 0 6pt; }
.bsek-board { font-weight: 700; font-size: 14pt; line-height: 1.55; }
.bsek-paper-line { font-weight: 700; font-size: 12.5pt; line-height: 1.55; text-decoration: underline; }
.bsek-exam-line { font-weight: 700; font-size: 12pt; line-height: 1.55; }
.bsek-subject-line { font-weight: 700; font-size: 12.5pt; line-height: 1.55; text-decoration: underline; }
.bsek-class-line { font-weight: 700; font-size: 11.5pt; line-height: 1.55; }
.bsek-meta { display: flex; justify-content: space-between; font-weight: 700; font-size: 11.5pt; color: #111; margin: 3pt 0 0; }
.page-foot-bsek { position: absolute; bottom: 4mm; right: 12mm; font-size: 9pt; color: #333; }
.question { margin: 0 0 7pt; break-inside: avoid; page-break-inside: avoid; }
.q-line { margin: 0; font-size: 12pt; line-height: 1.8; }
.option-line { margin: 0 0 1pt; padding-inline-start: 1.4em; font-size: 11.5pt; line-height: 1.65; }
.sub-item-line { margin: 0 0 1pt; padding-inline-start: 1.8em; font-size: 11.5pt; line-height: 1.7; }
.cols-2 { columns: 2; column-gap: 16pt; }
.cols-2 .question { break-inside: avoid; page-break-inside: avoid; margin: 0 0 5pt; }
.rule-lines { margin-top: 2pt; }
.rule-lines span { display: block; border-bottom: 0.7pt solid #9aa0a6; height: 7.2mm; }
.answer-note { font-size: 10pt; color: #555; margin: 1pt 0 0; }
.paper-foot { margin-top: 10pt; border-top: 0.6pt solid #9aa0a6; padding-top: 4pt; text-align: center; color: #555; font-size: 8.5pt; }
@media print { body { background: #fff; } .page { margin: 0; page-break-after: always; } }
"""


def _bsek_header_html(
    blueprint: Dict[str, Any],
    ctx: Dict[str, Any],
    language: str,
    actual_total: Optional[int] = None,
) -> str:
    """THE OFFICIAL BSEK MASTHEAD (#104) — the board's own three header
    blocks in code: the board line, the underlined NEW MODEL QUESTION PAPER
    line, the S.S.C. (ANNUAL) EXAMINATIONS line, the subject PAPER-I line,
    the class line and the mirrored meta row (Time LEFT + Marks RIGHT on
    LTR papers; وقت RIGHT + کل نمبر LEFT on the RTL ones — the flex row
    inside dir=rtl mirrors naturally, the way the real Urdu papers print).
    THE HONEST ARITHMETIC LAW: `actual_total` (the code-recomputed sum of
    the ACTUAL sections — the BSEK attempt law applied) prints when given;
    the old code printed `blueprint['total_marks']` unconditionally, so a
    paper with a short section LIED about its own total (the 2026-12
    regression the shortfall pins caught)."""
    lines = bsek_header_lines(blueprint, ctx, language)
    lang = (language or "").strip().lower()
    rtl = lang in ("urdu", "sindhi", "arabic")
    class_css = ["bsek-board", "bsek-paper-line", "bsek-exam-line"]
    # THE INLINE CONTRACT (#106, the p1.pdf fidelity mandate: "the AI
    # hallucinates the layout and scheme"): the stylesheet rules do NOT
    # survive the vision-QA / architect rewrites — prod v2s rendered the
    # masthead at body defaults. Every contract line now carries its style
    # INLINE (the p1.pdf shapes verbatim): board 14pt bold, paper/exam/
    # subject lines bold with the official underline, class line bold —
    # a rewrite that keeps the markup keeps the layout.
    line_styles = {
        "bsek-board": "font-weight:700;font-size:14pt;line-height:1.55;",
        "bsek-paper-line": (
            "font-weight:700;font-size:12.5pt;line-height:1.55;"
            "text-decoration:underline;"
        ),
        "bsek-exam-line": "font-weight:700;font-size:12pt;line-height:1.55;",
        "bsek-subject-line": (
            "font-weight:700;font-size:12.5pt;line-height:1.55;"
            "text-decoration:underline;"
        ),
        "bsek-class-line": "font-weight:700;font-size:11.5pt;line-height:1.55;",
    }
    bits: List[str] = ['<div class="paper-head">']
    if rtl:
        bits.append(f'<div class="bismillah">{_esc(lbl_bismillah())}</div>')
    for i, line in enumerate(lines):
        css = class_css[i] if i < len(class_css) else (
            "bsek-subject-line" if i == len(lines) - 2 else "bsek-class-line"
        )
        bits.append(
            f'<div class="{css}" style="{line_styles[css]}">{_esc(line)}</div>'
        )
    # THE META ROW — same DOM order everywhere: [time, total]. The html
    # dir=rtl mirrors the flex row, so وقت sits RIGHT and کل نمبر LEFT on
    # Urdu papers exactly like the board's print (and Time left / Marks
    # right on the English ones).
    total = int(actual_total if actual_total is not None else (blueprint.get("total_marks") or 0))
    mins = int(blueprint.get("duration_min") or 180)
    hours = max(1, round(mins / 60))
    if rtl:
        if lang == "sindhi":
            # THE SINDHI-MEDIUM TWIN (#7-a): the generic Sindhi labels —
            # وقت stays وقت, hours are ڪلاڪ, total is ڪل نمبر (Sindhi ڪ).
            time_txt = f"وقت: {bsek_eastern(hours)} ڪلاڪ"
            marks_txt = f"ڪل نمبر: {bsek_eastern(total)}"
        else:
            time_txt = f"وقت: {bsek_eastern(hours)} گھنٹے"
            marks_txt = f"کل نمبر: {bsek_eastern(total)}"
    else:
        time_txt = f"Time: {hours} Hours"
        marks_txt = f"(Marks: {total})"
    # THE INLINE-STYLE LAW (#105, found live on prod): the artifact's
    # <style> rules do not survive the vision-QA / architect rewrites — v2
    # rendered .bsek-meta as a plain block (both spans clustered at the RTL
    # inline-start) because the stylesheet rule was dropped. The mirrored
    # meta row is CONTRACT, not style — it rides inline styles so the
    # spread survives every rewrite: وقت far RIGHT, کل نمبر far LEFT on the
    # RTL papers (the board's own print), Time left / Marks right on LTR.
    if rtl:
        meta_style = (
            "display:flex;justify-content:space-between;gap:1em;"
            "font-weight:700;font-size:11.5pt;color:#111;margin:3pt 0 0;"
        )
    else:
        meta_style = (
            "display:flex;justify-content:space-between;gap:1em;"
            "font-weight:700;font-size:11.5pt;color:#111;margin:3pt 0 0;"
            "direction:ltr;"
        )
    bits.append(
        f'<div class="bsek-meta" style="{meta_style}">'
        f"<span>{_esc(time_txt)}</span><span>{_esc(marks_txt)}</span>"
        "</div>"
    )
    bits.append('<div class="thick-rule"></div>')
    bits.append("</div>")
    return "".join(bits)


def lbl_bismillah() -> str:
    """The bismillah line the RTL mastheads open with."""
    return "بسم الله الرحمن الرحيم"


def _esc(s: str) -> str:
    return (
        str(s)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _sec_title(
    section: Dict[str, Any], language: str, idx: int,
    actual_count: Optional[int] = None,
) -> str:
    """Localized section title with the exact marks arithmetic attached:
    'حصہ الف — معروضی سوالات (15 × 1 = 15 نمبر)'. `actual_count` wins when
    the section came back short — the printed arithmetic is ALWAYS the
    real content's arithmetic, never the blueprint's hope."""
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    kind = str(section.get("kind") or "short")
    family = str((section.get("title") or "")).lower()
    if "grammar" in family:
        base = lbl["sec_title_grammar"]
    elif kind == "mcq":
        base = lbl["sec_title_mcq"]
    elif kind == "long":
        base = lbl["sec_title_long"]
    else:
        base = lbl["sec_title_short"]
    letters = lbl["section_letters"]
    letter = letters[idx] if idx < len(letters) else str(idx + 1)
    sec_word = lbl["section"]
    cnt = int(actual_count if actual_count is not None else (section.get("question_count") or 0))
    per = int(section.get("per_question_marks") or 1)
    m = cnt * per
    # the arithmetic rides the title — the teacher SEES the calculation
    if cnt and per:
        arith = f"{eastern(cnt, rtl)} × {eastern(per, rtl)} = {eastern(m, rtl)} {lbl['marks']}"
    else:
        arith = f"{eastern(m, rtl)} {lbl['marks']}"
    joiner = " — " if rtl else " — "
    return f"{sec_word} {letter}{joiner}{base} ({arith})"


def _question_html(
    item: Dict[str, Any],
    number: int,
    language: str,
    section: Dict[str, Any],
    answer_lines: bool = False,
    bsek: bool = False,
    mcq_sub: bool = False,
) -> str:
    """One question block: the number prefix, the text, MCQ options with
    code-attached letters, ruled answer lines for written questions.
    THE ANSWER-LINES DEFAULT LAW (#8-a, user mandate: "never default to
    answer lines in any case of a question paper of what ever subject or
    document until the users explicitly asks for one"): the default is now
    False for EVERY subject and every document — ruled lines render ONLY
    when the caller's ctx explicitly carried
    wants_answer_lines(ask)=True (paper_rules). THE UNSOLVED MODE (user
    mandate: "add unsolved paper question only without answer line"):
    `answer_lines=False` prints the QUESTION ONLY — the board-printed shape
    where students answer on their own sheet; no ruled lines, no writing
    space, no answers. THE BSEK MODE (#104): the official question
    numbering — سوال نمبر ۱۔ on the RTL Urdu papers (the number sits on the
    RIGHT, where the RTL reading starts), Q.{n}. on the English ones. THE
    OFFICIAL MCQ RUN (#7-a): all the MCQs ride the single Q.1 —
    `mcq_sub=True` prints each item SUB-numbered ((۱)…(۱۲) on RTL,
    (1)…(12) on English) exactly the way the board's own papers list the
    objective items inside Q.1."""
    rtl = is_rtl_language(language)
    lbl = labels_for(language)
    kind = str(section.get("kind") or "short")
    chunks: List[str] = []
    qtext = _esc(str(item.get("q") or "").strip())
    if bsek and mcq_sub:
        prefix = f"({bsek_eastern(number) if rtl else number}) "
    elif bsek and rtl:
        prefix = f"سوال نمبر {bsek_eastern(number)}۔ "
    elif bsek:
        prefix = f"Q.{number}. "
    else:
        prefix = f"{eastern(number, rtl)}. "
    chunks.append(f'<p class="q-line">{_esc(prefix)}{qtext}</p>')
    if kind == "mcq":
        letters = _OPTION_LETTERS_RTL if rtl else _OPTION_LETTERS_LTR
        for i, opt in enumerate(item.get("options") or []):
            L = letters[i] if i < len(letters) else f"({i + 1})"
            chunks.append(f'<p class="option-line">{_esc(L)} {_esc(str(opt))}</p>')
    else:
        # THE GROUPED-QUESTION SHAPE (2026-12): the item's sub_items print
        # sub-numbered (i. ii. iii. — the official pattern's own run),
        # indented, one per line. The roman run stays western here BY
        # DESIGN: the board's own papers print the i. ii. iii. run in
        # Latin numerals on every medium (the p1.pdf evidence: i. ii. iii.
        # iv. inside the Urdu paper).
        _ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii"]
        for i, sub in enumerate(item.get("sub_items") or []):
            r = _ROMAN[i] if i < len(_ROMAN) else str(i + 1)
            chunks.append(
                f'<p class="sub-item-line">{_esc(r + ".")} {_esc(str(sub))}</p>'
            )
        if answer_lines:
            per = int(section.get("per_question_marks") or 1)
            if kind == "long":
                lines = 10 if per >= 12 else 6
            else:
                lines = 3
            if lines:
                spans = "".join("<span></span>" for _ in range(lines))
                chunks.append(f'<div class="rule-lines">{spans}</div>')
    return '<div class="question">' + "".join(chunks) + "</div>"


def _rows_cost(
    item: Dict[str, Any], section: Dict[str, Any], answer_lines: bool = False
) -> int:
    """The deterministic pagination cost of one question block, in text
    rows (a row ≈ one 12pt/1.8 line across the page). Conservative: the
    estimator may waste a little page bottom, it never overflows a sheet.
    MCQs ride the 2-column block — their column-pair height is roughly half
    the full-width count, so the option lines cost a fraction. THE
    ANSWER-LINES DEFAULT LAW (#8-a): the default is False — a paper without
    explicitly-requested ruled lines costs the question text alone. The
    unsolved (question-only) mode drops the ruled-line rows entirely — more
    questions per sheet, the board's own economy."""
    kind = str(section.get("kind") or "short")
    qtext = str(item.get("q") or "")
    wrapped = max(1, (len(qtext) + 79) // 80)
    if kind == "mcq":
        return wrapped + max(1, len(item.get("options") or []) // 4)
    sub_rows = sum(
        max(1, (len(str(s)) + 79) // 80) for s in (item.get("sub_items") or [])
    )
    if not answer_lines:
        return wrapped + sub_rows + 1
    per = int(section.get("per_question_marks") or 1)
    ruled = (10 if per >= 12 else 6) if kind == "long" else 3
    return wrapped + ruled + sub_rows + 1


_ROWS_PER_PAGE = 44  # ≈ a 12pt/1.8 A4 content sheet after the header band


def build_sectioned_paper_html(
    blueprint: Dict[str, Any],
    sections_data: List[Dict[str, Any]],
    ctx: Dict[str, Any],
) -> str:
    """THE COMPLETE PAPER, IN CODE. `sections_data` = per-section
    {"instructions": str|None, "items": [...]} in blueprint order.
    `ctx` = {"school", "exam_title", "subject", "class_label", "language",
    "prediction": [...] | None, "auto_seed": bool, "answer_lines": bool,
    "unsolved": bool}. Renders the .page-contract A4 html with honest
    recomputed totals. THE ANSWER-LINES DEFAULT LAW (#8-a, user mandate:
    "never default to answer lines in any case of a question paper of what
    ever subject or document until the users explicitly asks for one"):
    ctx["answer_lines"] DEFAULTS False for EVERY subject and document —
    ruled lines render ONLY when the caller ran
    paper_rules.wants_answer_lines(ask) and the teacher's own words asked
    for them. THE UNSOLVED MODE: ctx["answer_lines"] False (or
    ctx["unsolved"] True) prints QUESTION ONLY — the board-ruled answer
    lines and any writing space never render, the way an unsolved board
    paper is actually printed."""
    language = str(ctx.get("language") or "urdu").strip().lower() or "english"
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    dir_attr = "rtl" if rtl else "ltr"
    lang_attr = {"urdu": "ur", "sindhi": "sd", "english": "en"}.get(language, "en")
    # THE ANSWER-LINES DEFAULT LAW (#8-a): DEFAULT OFF — every paper of
    # every subject renders questions only unless the teacher's words
    # explicitly asked for lines (the caller decides via paper_rules
    # .wants_answer_lines; this renderer just honors the flag).
    answer_lines = bool(ctx.get("answer_lines", False)) and not bool(ctx.get("unsolved"))
    # THE BSEK GATE (#104): the official Board of Secondary Education
    # Karachi scheme owns the masthead, the section headings, the official
    # instruction lines and the ( Page X of Y ) footer — all rendered in
    # code, never left to the model's mood.
    bsek = is_bsek_board(blueprint.get("board_key"))
    # THE QUESTIONS-ONLY LAW for the RTL BSEK papers (#7-a mandate: the
    # official scheme block's "QUESTIONS ONLY: unsolved, NO answer lines, NO
    # صحيح جواب boxes"): an Urdu/Sindhi BSEK paper never prints ruled answer
    # lines — students answer on the board's own answer script, exactly the
    # way the real S.S.C. papers print. (The model's items carry no answers
    # by the UNSOLVED LAW in the section prompt; paper_rules.is_answer_line
    # guards the OCR twin, paper_html.py.)
    if bsek and rtl:
        answer_lines = False

    school = str(ctx.get("school") or "").strip() or lbl["school_fallback"]
    exam_title = str(ctx.get("exam_title") or "").strip() or exam_title_for("", {}, language)
    klass = str(ctx.get("class_label") or "").strip()
    subject = str(ctx.get("subject") or "").strip()

    # ---- the honest arithmetic: totals recomputed from ACTUAL items ----
    # THE BSEK ATTEMPT LAW: an attempt-any section prints ALL its questions
    # but its marks are what students ATTEMPT — min(actual, attempt) x per
    # (a short section still prints its honest shortfall).
    sec_meta: List[Dict[str, Any]] = []
    for idx, (spec, data) in enumerate(zip(blueprint.get("sections") or [], sections_data)):
        items = list((data or {}).get("items") or [])
        per = int(spec.get("per_question_marks") or 1)
        if bsek:
            attempt = int(spec.get("attempt_count") or 0)
            eff = min(len(items), attempt) if attempt else len(items)
            actual = eff * per
        else:
            actual = len(items) * per
        sec_meta.append({"spec": spec, "items": items, "per": per, "marks": actual, "idx": idx})
    total = sum(m["marks"] for m in sec_meta)

    if bsek:
        header_html = _bsek_header_html(blueprint, ctx, language, actual_total=total)
    else:
        header_bits = [
            f'<div class="paper-head">',
        ]
        if rtl:
            header_bits.append(f'<div class="bismillah">{_esc(lbl["bismillah"])}</div>')
        header_bits.append(f'<h1 class="school-name">{_esc(school)}</h1>')
        header_bits.append(f'<div class="exam-line">{_esc(exam_title)}</div>')
        meta_spans: List[str] = []
        if klass:
            meta_spans.append(f"<span>{_esc(lbl['klass'])}: {_esc(klass)}</span>")
        if subject:
            meta_spans.append(f"<span>{_esc(lbl['paper'])}: {_esc(subject)}</span>")
        meta_spans.append(
            f"<span>{_esc(lbl['total'])}: {eastern(total, rtl)}</span>"
        )
        meta_spans.append(
            f"<span>{_esc(lbl['time'])}: {_esc(duration_label(blueprint.get('duration_min'), language))}</span>"
        )
        header_bits.append('<div class="meta-line">' + "".join(meta_spans) + "</div>")
        header_bits.append('<div class="thick-rule"></div>')
        header_html = "".join(header_bits) + "</div>"

    predict_html = ""
    prediction = ctx.get("prediction") or []
    if prediction:
        rows: List[str] = []
        for p in prediction[:6]:
            bucket = lbl["chance_high"] if p.get("bucket") == "high" else lbl["chance_medium"]
            rows.append(
                f"<p>• {_esc(str(p.get('topic') or ''))} — {_esc(bucket)}</p>"
            )
        predict_html = (
            '<div class="predict-box"><div class="predict-title">'
            + _esc(lbl["predict_box_title"]) + "</div>" + "".join(rows) + "</div>"
        )

    # ---- the body, paginated deterministically ----
    pages: List[List[str]] = [[]]
    page_cost = 0

    def _new_page() -> None:
        nonlocal page_cost
        pages.append([])
        page_cost = 0

    def _emit(block: str, cost: int, keep_with_next: bool = False) -> None:
        nonlocal page_cost
        if page_cost and page_cost + cost > _ROWS_PER_PAGE:
            _new_page()
        pages[-1].append(block)
        page_cost += cost

    head_cost = 9  # header band
    if predict_html:
        head_cost += 6
    first_block = header_html + (predict_html or "")
    pages[-1].append(first_block)
    page_cost = head_cost

    number = 0        # the generic papers' flat 1..N run
    bsek_qnum = 1     # the BSEK run: Q.1 belongs to the MCQ section
    sub_i = 0         # the MCQ sub-numbering inside Q.1 (resets per section)
    # THE INLINE CONTRACT (#106): section headings/instructions carry their
    # layout inline — centered bold title, centered bold instruction — so
    # vision-QA / architect rewrites cannot re-flow them (the stylesheet
    # does not survive; the inline contract does). p1.pdf: centered bold
    # section heads above centered instruction lines.
    _sec_title_style = (
        "text-align:center;font-weight:700;font-size:13pt;"
        "margin:10pt 0 2pt;"
    )
    _sec_instr_style = (
        "text-align:center;font-weight:700;font-size:11pt;"
        "color:#333;margin:0 0 6pt;"
    )
    for meta in sec_meta:
        spec = meta["spec"]
        items = meta["items"]
        if not items:
            continue
        sub_i = 0
        if bsek:
            title_html = (
                f'<h2 class="section-title" style="{_sec_title_style}">'
                + _esc(bsek_section_heading(spec, language, meta["idx"], actual_count=len(items)))
                + "</h2>"
            )
            # THE OFFICIAL INSTRUCTION IS CODE-OWNED (#104): the board's
            # exact wording rides from the blueprint — the model's own
            # `instructions` field is never printed on a BSEK paper.
            instr = bsek_section_instruction(spec, language, actual_count=len(items))
        else:
            title_html = (
                f'<h2 class="section-title" style="{_sec_title_style}">'
                + _esc(_sec_title(spec, language, meta["idx"], actual_count=len(items)))
                + "</h2>"
            )
            instr = str((sec_meta and (sections_data[meta["idx"]] or {}).get("instructions")) or "").strip()
        instr_html = (
            f'<p class="section-instruction" style="{_sec_instr_style}">{_esc(instr[:200])}</p>' if instr else ""
        )
        head_cost2 = 3
        if page_cost and page_cost + head_cost2 + 2 > _ROWS_PER_PAGE:
            _new_page()
        pages[-1].append(title_html + instr_html)
        page_cost += head_cost2

        is_mcq = str(spec.get("kind") or "") == "mcq"
        if is_mcq:
            open_block = '<div class="cols-2">'
            close_block = "</div>"
        else:
            open_block = ""
            close_block = ""
        if open_block:
            pages[-1].append(open_block)
        for item in items:
            # THE OFFICIAL NUMBERING (#7-a): a BSEK MCQ section rides the
            # single Q.1 — its items render SUB-numbered and consume NO
            # top-level number; the written sections then run Q.2, Q.3 …
            # (the board's own run: Q.1 MCQs, 2..13 short, 14..19 long on
            # the 60-mark tier). Generic papers keep the flat 1..N run.
            if bsek and is_mcq:
                qhtml = _question_html(
                    item, sub_i + 1, language, spec, answer_lines,
                    bsek=bsek, mcq_sub=True,
                )
            else:
                if bsek:
                    bsek_qnum += 1
                    number = bsek_qnum
                else:
                    number += 1
                qhtml = _question_html(item, number, language, spec, answer_lines, bsek=bsek)
            sub_i += 1
            cost = _rows_cost(item, spec, answer_lines)
            if is_mcq:
                # MCQs share the 2-col block; the block itself is atomic per
                # question via CSS break rules, so cost accounting stays.
                if page_cost + cost > _ROWS_PER_PAGE:
                    pages[-1].append(close_block)
                    _new_page()
                    pages[-1].append(open_block)
                pages[-1].append(qhtml)
                page_cost += cost
            else:
                _emit(qhtml, cost)
        if close_block:
            pages[-1].append(close_block)

    if bsek:
        # THE OFFICIAL FOOTER (#104): bottom-right on EVERY page — the
        # p1.pdf layout contract's own shape (parenthesised, absolute,
        # bottom 4mm / right 12mm). THE ZERO-LATIN LAW (#8-a, mandate: "no
        # fucking use of any english thing in an urdu langauge paper"): the
        # WORDS follow the paper's language — Urdu papers print
        # ( صفحہ X از Y ), Sindhi papers ( صفحو X از Y ), Eastern digits
        # throughout; English papers keep the board's own
        # "( Page X of Y )" verbatim. The layout shape never changes.
        n_pages = len(pages)
        page_divs: List[str] = []
        if language == "sindhi":
            foot_word_l, foot_word_r = "صفحو", "از"
        elif rtl:
            foot_word_l, foot_word_r = "صفحہ", "از"
        else:
            foot_word_l, foot_word_r = "Page", "of"
        for pi, blocks in enumerate(pages):
            if rtl:
                foot_txt = (
                    f"( {foot_word_l} {bsek_eastern(pi + 1)} {foot_word_r} "
                    f"{bsek_eastern(n_pages)} )"
                )
            else:
                foot_txt = f"( {foot_word_l} {pi + 1} {foot_word_r} {n_pages} )"
            foot_block = (
            '<div class="page-foot-bsek" '
            'style="position:absolute;bottom:4mm;right:12mm;font-size:9pt;color:#333;">'
            f"{_esc(foot_txt)}</div>"
        )
            page_divs.append('<div class="page">' + "".join(blocks) + foot_block + "</div>")
        body_pages = "".join(page_divs)
    else:
        body_pages = "".join(
            '<div class="page">' + "".join(blocks) + "</div>" for blocks in pages
        )
        foot = f'<div class="paper-foot">{_esc(school)}</div>'
        last_page_close = "</div>"
        # the footer joins the LAST page (never a stray footer-only sheet)
        if body_pages.endswith("</div>"):
            body_pages = body_pages[: -len(last_page_close)] + foot + last_page_close

    return (
        "<!DOCTYPE html>\n"
        f'<html lang="{lang_attr}" dir="{dir_attr}">\n'
        "<head>\n<meta charset=\"utf-8\">\n"
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{_esc(school)} — {_esc(exam_title)}</title>\n"
        f"<style>{_PAPER_CSS}</style>\n"
        "</head>\n<body>\n"
        + body_pages
        + "\n</body>\n</html>\n"
    )


def prediction_section_note(labels: Optional[List[Dict[str, Any]]]) -> str:
    """The prediction context riding a section prompt — honest buckets from
    the code scorer, never invented percentages."""
    if not labels:
        return ""
    bits = []
    for p in labels[:6]:
        bits.append(f"{p.get('topic')} -> {p.get('bucket')} ({p.get('hits')} pattern hits)")
    return "topic chances from the researched pattern text: " + "; ".join(bits)


# ---------------------------------------------------------------------------
# THE ZERO-LATIN CORRECTIVE PASS (#8-a, user mandate: "no fucking use of any
# english thing in an urdu langauge paper like islamiat or anything"): the
# DETERMINISTIC validator (paper_rules.latin_violations) catches the Latin
# runs a generated Urdu/Sindhi paper still carries; these pure helpers build
# the ONE corrective model prompt that feeds EXACTLY the violating strings,
# parse the rewrite reply and apply it. The pass DRIVER lives in
# compose_agent (the wire machinery stays in its one owner); this module
# never touches the wire.
# ---------------------------------------------------------------------------

def latin_rewrite_prompt(
    language: str,
    records: List[Dict[str, Any]],
    sections_spec: Optional[List[Dict[str, Any]]] = None,
) -> str:
    """The corrective pass's user prompt: the exact violating strings (the
    mandate: 'rewrite these items fully in Urdu/Sindhi script, zero Latin
    letters') with their section/index coordinates, the language law, and
    the JSON shape the driver parses. `sections_spec` carries the blueprint
    sections (name/kind) so the model knows which section each rewrite
    belongs to."""
    lang = (language or "urdu").strip().lower() or "urdu"
    lang_name = "Sindhi" if lang == "sindhi" else "Urdu"
    sindhi = lang == "sindhi"
    sec_word = "حصو" if sindhi else "حصہ"
    marks_word = "نمبر"
    or_word = "يا" if sindhi else "یا"
    mcq_word = "معروضي سوال" if sindhi else "معروضی سوالات"
    note_word = "نوٽ" if sindhi else "نوٹ"
    lines = [
        f"REWRITE TASK — ZERO-LATIN LAW: the paper is in {lang_name} script, but the "
        f"items below still carry Latin-script (English) words. Rewrite EVERY listed "
        f"string FULLY in {lang_name} script — ZERO Latin letters anywhere. "
        f"NO \"(MCQs)\" (write {mcq_word}), no \"SECTION\" ({sec_word}), no \"Marks\" "
        f"({marks_word}), no \"OR\" ({or_word}), no \"Note\" ({note_word}), no English "
        f"term of any kind. Allowed ONLY: digits (Eastern ۰-۹ inside the text), math "
        f"symbols, single-letter math variables beside digits/symbols, and abbreviated "
        f"units (cm, m, kg, ml, °C, %). A proper noun with a {lang_name} form is "
        f"written in {lang_name} script. Keep every question's meaning, topic and "
        f"difficulty EXACTLY — this is a language rewrite, not a content change.",
    ]
    spec_by_idx = {}
    for i, s in enumerate(sections_spec or []):
        if isinstance(s, dict):
            spec_by_idx[i] = s
    for rec in records:
        si = rec.get("section")
        spec = spec_by_idx.get(si) if isinstance(si, int) else None
        head = f"[section {si}]"
        if spec:
            head = f"[section {si} — {spec.get('name')} / {spec.get('kind')}]"
        lines.append(
            f"{head} field {rec.get('field')} item {rec.get('index')}: "
            f"VIOLATIONS {rec.get('violations')} — rewrite this exact string:\n"
            f"<<<{rec.get('text')}>>>"
        )
    lines.append(
        "Reply with ONLY a JSON object (no fences, no prose):\n"
        '{"rewrites": [{"section": <section int>, "index": <item int>, '
        '"field": "<the field name>", "text": "<the FULL rewritten string '
        'in ' + lang_name + ' script>"}]}\n'
        "One entry per listed string, same coordinates, complete rewritten text."
    )
    return "\n\n".join(lines)


def parse_latin_rewrites(raw: str) -> List[Dict[str, Any]]:
    """The corrective reply -> [{"section","index","field","text"}]. Tolerates
    fences/prose; every entry without usable coordinates or empty text is
    dropped — a partial rewrite is applied, a garbage one is ignored."""
    if not raw:
        return []
    text = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw.strip()).strip()
    start = text.find("{")
    if start < 0:
        return []
    depth = 0
    candidate = None
    for i in range(start, len(text)):
        ch = text[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                candidate = text[start:i + 1]
                break
    if candidate is None:
        candidate = text[start:]
    try:
        data = json.loads(candidate)
    except (ValueError, TypeError):
        return []
    if not isinstance(data, dict):
        return []
    items = data.get("rewrites")
    if not isinstance(items, list):
        return []
    out: List[Dict[str, Any]] = []
    for it in items:
        if not isinstance(it, dict):
            continue
        txt = it.get("text")
        if not isinstance(txt, str) or not txt.strip():
            continue
        try:
            si = int(it.get("section"))
            idx = int(it.get("index"))
        except (TypeError, ValueError):
            continue
        field = str(it.get("field") or "q")
        out.append({"section": si, "index": idx, "field": field, "text": txt.strip()})
    return out


def apply_latin_rewrites(
    sections_data: List[Dict[str, Any]],
    rewrites: List[Dict[str, Any]],
) -> int:
    """Apply the parsed rewrites in place onto the sections' items. Returns
    the number of fields actually replaced. Only the exact scanned fields
    (q/text/question_text_verbatim/translation/translation_verbatim/options[j])
    are touched; coordinates that do not exist are skipped silently (the
    re-validation after this pass is the honest judge)."""
    applied = 0

    def _target(items: List[Any], idx: int) -> Optional[Dict[str, Any]]:
        try:
            it = items[idx]
        except (IndexError, TypeError):
            return None
        return it if isinstance(it, dict) else None

    for rw in rewrites or []:
        try:
            si = int(rw.get("section"))
        except (TypeError, ValueError):
            continue
        if si < 0 or si >= len(sections_data or []):
            continue
        sec = sections_data[si]
        if not isinstance(sec, dict):
            continue
        field = str(rw.get("field") or "q")
        idx = rw.get("index")
        text = str(rw.get("text") or "").strip()
        if not text:
            continue
        if field == "instructions":
            sec["instructions"] = text
            applied += 1
            continue
        if field.startswith("options["):
            try:
                j = int(field[len("options["):-1])
            except ValueError:
                continue
            opts = sec.get("items")
            item = _target(opts if isinstance(opts, list) else [], int(idx) if idx is not None else -1)
            if item is None:
                continue
            cur = item.get("options")
            if isinstance(cur, list) and 0 <= j < len(cur):
                cur[j] = text
                applied += 1
            continue
        items = sec.get("items")
        item = _target(items if isinstance(items, list) else [], int(idx) if idx is not None else -1)
        if item is None:
            continue
        if field in ("q", "text", "question_text_verbatim", "translation", "translation_verbatim"):
            item[field] = text
            applied += 1
    return applied
