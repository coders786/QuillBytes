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
        "sec_title_mcq": "معروضی سوالات (MCQs)",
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
        "sec_title_mcq": "معروضي سوال (MCQs)",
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
    ']}}\n'
    'Write exactly {count} items. The paper language is {lang_uc}: question text '
    'AND options in that language and its own digits — {lang_law}'
)


def section_system_prompt(language: Optional[str]) -> str:
    """The section writer's constitution — a FRACTION of the author's (the
    design, structure, header, marks grid, pagination are all code-owned
    now; the model writes questions, nothing else)."""
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    lang_name = (language or "english").capitalize()
    lines = [
        f"You are an exam-paper section writer for school teachers. You write ONE "
        f"section of one question paper and reply ONLY with the JSON object the "
        f"user asks for — no HTML, no CSS, no layout, no headers (the app renders "
        f"the design itself).",
        "CONTENT LAWS:",
        "1. Write the exact number of questions asked, each genuinely from the "
        "teacher's named topics/lessons (never off-syllabus filler).",
        "2. Board-realistic phrasing: the way BISE/board papers actually word "
        "questions (short verbs, marks-weighted depth).",
        "3. MCQ items: exactly 4 options, one unambiguously correct, plausible "
        "distractors, NO option labels ((الف)/(a) etc.) — the app attaches the "
        "letters itself.",
        "4. Marks: copy the per-question marks the user specifies — never invent "
        "or re-balance them.",
        "5. THE GROUNDING LAW (user mandate: 'don't invent scheme out of air or "
        "don't invent contents out of thin air everything required is grounding "
        "from web'): when RESEARCHED PATTERN FACTS ride the prompt, the section's "
        "topics, question shapes and depth come FROM those facts and the "
        "teacher's named topics — never from generic imagination. When no "
        "research rides, stay strictly inside the teacher's named topics and the "
        "board's standard course; never name a chapter, year, book or paper the "
        "prompt did not give you.",
    ]
    if rtl:
        lines.append(
            f"6. LANGUAGE LAW: every question and option in {lang_name} script "
            f"({lbl['no_english_note']}) — mathematical symbols and proper nouns "
            f"excepted. Use Eastern digits (۰۱۲۳۴۵۶۷۸۹) inside question text."
        )
    else:
        lines.append(f"6. LANGUAGE LAW: every question and option in {lang_name}.")
    return "\n".join(lines)


def section_user_prompt(
    blueprint: Dict[str, Any],
    section: Dict[str, Any],
    ask: str,
    language: Optional[str],
    research_note: str = "",
    prediction_note: str = "",
) -> str:
    """One section's writing brief: the exact count × marks, the kind law,
    the teacher's own words (topics live there), and the honest research
    context when the wire answered."""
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
            "an Urdu paper carries no English words" if lang == "urdu"
            else f"a {lang} paper stays in {lang}"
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
            "section."
        ),
        "long": (
            "These are DETAILED questions: deeper multi-part tasks (explain, "
            "compare, summarize the named lesson/ghazal/chapter); fewer words "
            "per question is fine, the depth expectation is high."
        ),
    }.get(kind, "These are short questions.")
    parts = [
        f"Write {kind.upper()} section \"{section.get('name')}\" of a school paper.",
        f"SECTION SPEC: exactly {count} questions x {per} mark(s) each "
        f"= {section.get('marks')} marks. {kind_law}",
        f"PAPER CONTEXT: board {blueprint.get('board')}, "
        f"{blueprint.get('class_num') or 'general'} class"
        + (f", paper language {language}" if language else "")
        + f", total paper {blueprint.get('total_marks')} marks.",
    ]
    topics = (ask or "").strip()
    if topics:
        parts.append(
            "THE TEACHER'S OWN WORDS (topics and constraints live here — follow "
            "them; choose the best fit for THIS section from them):\n" + topics[:1600]
        )
    if research_note:
        parts.append(
            "RESEARCHED PATTERN FACTS (live web research — past papers, model "
            "papers and coach videos for THIS subject; the GROUNDING LAW makes "
            "these the section's source of truth: prefer the question shapes and "
            "topics these sources name, never invent beyond them):\n" + research_note[:800]
        )
    if prediction_note:
        parts.append("PREDICTION CONTEXT:\n" + prediction_note[:600])
    parts.append(shape)
    if rtl:
        parts.append(lbl["no_english_note"] + ".")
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
) -> List[Dict[str, Any]]:
    """The parsed items -> clean question dicts bounded by the blueprint:
    at most question_count items, MCQ options capped at 4 and stripped of
    any model-attached letter prefixes, marks FORCED to the blueprint's
    per-question marks (the model's opinion on marks is never printed)."""
    spec_count = int(section.get("question_count") or 0)
    per = section.get("per_question_marks")
    kind = str(section.get("kind") or "short")
    rtl = is_rtl_language(language)
    if not data or not isinstance(data.get("items"), list):
        return []
    letter_re = re.compile(r"^\s*[\(\[]?\s*(?:الف|ب|ج|د|ھ|ه|[a-dA-D])\s*[\)\].:\-]\s*")
    out: List[Dict[str, Any]] = []
    for raw_item in data["items"][:max(0, spec_count)]:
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
.question { margin: 0 0 7pt; break-inside: avoid; page-break-inside: avoid; }
.q-line { margin: 0; font-size: 12pt; line-height: 1.8; }
.option-line { margin: 0 0 1pt; padding-inline-start: 1.4em; font-size: 11.5pt; line-height: 1.65; }
.cols-2 { columns: 2; column-gap: 16pt; }
.cols-2 .question { break-inside: avoid; page-break-inside: avoid; margin: 0 0 5pt; }
.rule-lines { margin-top: 2pt; }
.rule-lines span { display: block; border-bottom: 0.7pt solid #9aa0a6; height: 7.2mm; }
.answer-note { font-size: 10pt; color: #555; margin: 1pt 0 0; }
.paper-foot { margin-top: 10pt; border-top: 0.6pt solid #9aa0a6; padding-top: 4pt; text-align: center; color: #555; font-size: 8.5pt; }
@media print { body { background: #fff; } .page { margin: 0; page-break-after: always; } }
"""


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
    answer_lines: bool = True,
) -> str:
    """One question block: the number prefix, the text, MCQ options with
    code-attached letters, ruled answer lines for written questions.
    THE UNSOLVED MODE (user mandate: "add unsolved paper question only
    without answer line"): `answer_lines=False` prints the QUESTION ONLY —
    the board-printed shape where students answer on their own sheet; no
    ruled lines, no writing space, no answers."""
    rtl = is_rtl_language(language)
    lbl = labels_for(language)
    kind = str(section.get("kind") or "short")
    chunks: List[str] = []
    qtext = _esc(str(item.get("q") or "").strip())
    prefix = f"{eastern(number, rtl)}. "
    chunks.append(f'<p class="q-line">{_esc(prefix)}{qtext}</p>')
    if kind == "mcq":
        letters = _OPTION_LETTERS_RTL if rtl else _OPTION_LETTERS_LTR
        for i, opt in enumerate(item.get("options") or []):
            L = letters[i] if i < len(letters) else f"({i + 1})"
            chunks.append(f'<p class="option-line">{_esc(L)} {_esc(str(opt))}</p>')
    elif answer_lines:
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
    item: Dict[str, Any], section: Dict[str, Any], answer_lines: bool = True
) -> int:
    """The deterministic pagination cost of one question block, in text
    rows (a row ≈ one 12pt/1.8 line across the page). Conservative: the
    estimator may waste a little page bottom, it never overflows a sheet.
    MCQs ride the 2-column block — their column-pair height is roughly half
    the full-width count, so the option lines cost a fraction. The unsolved
    (question-only) mode drops the ruled-line rows entirely — more
    questions per sheet, the board's own economy."""
    kind = str(section.get("kind") or "short")
    qtext = str(item.get("q") or "")
    wrapped = max(1, (len(qtext) + 79) // 80)
    if kind == "mcq":
        return wrapped + max(1, len(item.get("options") or []) // 4)
    if not answer_lines:
        return wrapped + 1
    per = int(section.get("per_question_marks") or 1)
    ruled = (10 if per >= 12 else 6) if kind == "long" else 3
    return wrapped + ruled + 1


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
    recomputed totals. THE UNSOLVED MODE: ctx["answer_lines"] False (or
    ctx["unsolved"] True) prints QUESTION ONLY — the board-ruled answer
    lines and any writing space never render, the way an unsolved board
    paper is actually printed."""
    language = str(ctx.get("language") or "urdu").strip().lower() or "english"
    lbl = labels_for(language)
    rtl = is_rtl_language(language)
    dir_attr = "rtl" if rtl else "ltr"
    lang_attr = {"urdu": "ur", "sindhi": "sd", "english": "en"}.get(language, "en")
    answer_lines = bool(ctx.get("answer_lines", True)) and not bool(ctx.get("unsolved"))

    school = str(ctx.get("school") or "").strip() or lbl["school_fallback"]
    exam_title = str(ctx.get("exam_title") or "").strip() or exam_title_for("", {}, language)
    klass = str(ctx.get("class_label") or "").strip()
    subject = str(ctx.get("subject") or "").strip()

    # ---- the honest arithmetic: totals recomputed from ACTUAL items ----
    sec_meta: List[Dict[str, Any]] = []
    for idx, (spec, data) in enumerate(zip(blueprint.get("sections") or [], sections_data)):
        items = list((data or {}).get("items") or [])
        per = int(spec.get("per_question_marks") or 1)
        actual = len(items) * per
        sec_meta.append({"spec": spec, "items": items, "per": per, "marks": actual, "idx": idx})
    total = sum(m["marks"] for m in sec_meta)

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

    number = 0
    for meta in sec_meta:
        spec = meta["spec"]
        items = meta["items"]
        if not items:
            continue
        title_html = (
            f'<h2 class="section-title">'
            + _esc(_sec_title(spec, language, meta["idx"], actual_count=len(items)))
            + "</h2>"
        )
        instr = str((sec_meta and (sections_data[meta["idx"]] or {}).get("instructions")) or "").strip()
        instr_html = (
            f'<p class="section-instruction">{_esc(instr[:160])}</p>' if instr else ""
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
            number += 1
            qhtml = _question_html(item, number, language, spec, answer_lines)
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
