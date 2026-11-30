"""THE AUTONOMOUS DOCUMENT ARCHITECT — full-HTML A4 authoring + Vision QA.

User mandate (the de-skilling pivot): the AI gets COMPLETE read/write control
over the document's HTML and CSS. The restricted skills that poked individual
variables (compose_paper / edit_artifact / set_layout / add_questions / ...)
are deprecated. Every creation AND every edit outputs the COMPLETE,
self-contained HTML document inside a <document_artifact id="doc_N"> tag —
layouts, fonts, columns, colors, languages change freely on the fly, and a
brand-new document can be initialized mid-chat (doc_2, doc_3, ...) without
losing the conversation.

A4 DISCIPLINE (true WYSIWYG): every document is styled for a strict A4 page —
210mm x 297mm sheets, `@page { size: A4; margin: 0; }`, explicit
`page-break-after: always` between sheets. The on-screen preview renders the
SAME html the print pipeline prints, so the preview and the PDF match 1:1 —
no more raw responsive HTML that breaks on export.

VISION SELF-CORRECTION LOOP (user mandate): once the HTML lands and renders,
the client screenshots the rendered A4 page(s) and sends them back; the VLM
inspects its own output for text cutoffs, bad page breaks, overlapping
elements, ugly alignment — and autonomously rewrites the HTML when something
looks wrong, BEFORE the teacher ever has to ask.

SMART MODELING (the 2026-11-24 architecture law — "use a flash lite model for chating
and function calling flash lite on medium thinking and use code execution on paper
model"): the CHAT loop is always Flash-Lite at medium thinking — it converses and fires
function calls, nothing more. THIS engine is the paper model: the ONE brain on a
document turn — it owns the attachments, thinks, reads the sheet with its own CODE
EXECUTION eyes (rule 11 of the constitution), and writes the complete document in one
continuous stream. Nothing is handed over: the brain that thinks is the brain that
writes.
"""
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services.compose_engine import PAPER_MODEL

DOCUMENT_MODEL = PAPER_MODEL  # the quota-funded lite author (quota-evidence law, 2026-12)
MAX_DOCUMENT_TOKENS = 32_000  # a complete multi-page A4 html needs headroom
MAX_VERSIONS = 8  # versioned states kept per document artifact

# Language thinking floors — mirrored from the agent (kept local: the agent
# imports this module, so a back-import would be circular).
LANGUAGE_THINKING_FLOOR: Dict[str, str] = {
    "english": "low",
    "urdu": "medium",
    "sindhi": "medium",
}
LEGACY_LANGUAGE_THINKING_BUDGET: Dict[str, int] = {
    "english": 512,
    "urdu": 4096,
    "sindhi": 4096,
}
ENGLISH_HEAVY_LEVEL = "medium"
ENGLISH_HEAVY_BUDGET = 4096
DEFAULT_LANGUAGE = "english"

# A complete artifact tag: <document_artifact id="doc_2"> ... </document_artifact>
ARTIFACT_TAG_RE = re.compile(
    r"<document_artifact\b([^>]*)>(.*?)</document_artifact>", re.S | re.I
)
ARTIFACT_OPEN_RE = re.compile(r"<document_artifact\b[^>]*>", re.I)
ARTIFACT_CLOSE_RE = re.compile(r"</document_artifact>", re.I)
SHOW_TEMPLATES_RE = re.compile(r"<show_templates\b([^>]*)\s*/?>", re.I)
# THE GUIDED ONBOARDING BLOCK (the strict UX-flow protocol): the model wraps
# the template carousel trigger AND its at-most-7 questions in ONE block so
# the mobile UI renders both steps as a single guided card.
GUIDED_ONBOARDING_RE = re.compile(
    r"<guided_onboarding\b[^>]*>(.*?)</guided_onboarding>", re.S | re.I
)
TEMPLATE_OPTIONS_RE = re.compile(r"<template_options\b([^>]*)\s*/?>", re.I)
QUESTIONS_FORM_RE = re.compile(
    r"<questions_form\b[^>]*>(.*?)</questions_form>", re.S | re.I
)
FIELD_TAG_RE = re.compile(r"<field\b([^>]*?)\s*/?>", re.I)
# THE STATUS POP (the vision loop's progress, model-spoken or system-made):
# <status_pop type="fixing|ready|...">message</status_pop>
STATUS_POP_RE = re.compile(
    r"<status_pop\b([^>]*)>(.*?)</status_pop>", re.S | re.I
)
CODE_FENCE_RE = re.compile(r"^\s*```[a-zA-Z]*\s*|\s*```\s*$")
DOCTYPE_RE = re.compile(r"<!doctype html>", re.I)
MAX_ONBOARDING_QUESTIONS = 7

TITLE_RE = re.compile(r"<title>(.*?)</title>", re.S | re.I)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.S | re.I)
PAGE_DIV_RE = re.compile(r"class\s*=\s*[\"'][^\"']*\bpage\b[^\"']*[\"']", re.I)
# THE GEMMA FAMILY (#85): the test models — the thinking knob is not on
# this family's wire (400 INVALID_ARGUMENT), the code-execution tool is.
_GEMMA_MODEL_RE = re.compile(r"^gemma", re.I)

# THE TWO AUTHOR LANES (#96, user mandate: "optimize it's system prompt for
# non ocr paper making because ocr paper making is different and only
# required to copy the given paper into a digital perfect format so load it.
# see if there is an image attached, then attach the appropriate prompt
# based on inteligent intent analyze of general chat model with function
# call"): ONE author engine, TWO constitutions —
#   lane "create" — a NEW document from the teacher's words/spec: the
#       planning etiquette, the paper-format laws, the marks discipline.
#   lane "copy"   — the attached photo/PDF is THE SPEC: a faithful,
#       digital-perfect reproduction (OCR-grade reading, layout cloning).
# The chat brain (the general model with function calling) picks the lane
# on the author_document call; a deterministic backstop guards the pick.
AUTHOR_LANE_CREATE = "create"
AUTHOR_LANE_COPY = "copy"


class StreamShapeRejected(RuntimeError):
    """The engine refused the STREAMED wire shape itself (a non-retryable
    400-class rejection — some engine/tool combos do). #99: the caller
    falls back to the proven blocking call for that attempt instead of
    failing the paper; retryable codes never land here (they re-raise for
    the dispatch chain hop)."""


_AUTHOR_PROMPTS: Dict[str, str] = {}


def _normalize_language(raw: Optional[str]) -> str:
    lang = (raw or "").strip().lower()
    return lang if lang in LANGUAGE_THINKING_FLOOR else DEFAULT_LANGUAGE


def thinking_config_for(
    types: Any,
    is_legacy: bool,
    language: Optional[str],
    weight: Optional[str] = None,
    thinking_floor_override: Optional[str] = None,
) -> Any:
    """The author engine's smart thinking band (the 'smart modeling and
    thinking' mandate): English thinks LOW so the loadout stays fast (a heavy
    ask — a long brief, a big document — thinks MEDIUM); Sindhi/Urdu keep
    their medium floor. Legacy (2.5) models speak budgets, current speak
    levels.

    THE EDIT OVERRIDE (user mandate, 2026-11-24: "make it output quickly
    because i have to wait 1min"): when the caller proves the round needs no
    ink reading (an edit on a document that is ALREADY digital text — no new
    photo/PDF riding), the language floors are waived: the sheet's nuqta
    evidence lives in the html, not in an image, so the deep medium wait buys
    nothing. `thinking_floor_override` ('low') lands only on current models;
    legacy 2.5 engines keep their budget shape."""
    lang = _normalize_language(language)
    heavy = weight == "heavy"
    if is_legacy:
        budget = LEGACY_LANGUAGE_THINKING_BUDGET[lang]
        if lang == "english" and heavy:
            budget = ENGLISH_HEAVY_BUDGET
        return types.ThinkingConfig(thinking_budget=budget, include_thoughts=False)
    level = LANGUAGE_THINKING_FLOOR[lang]
    if lang == "english" and heavy:
        level = ENGLISH_HEAVY_LEVEL
    if thinking_floor_override in ("low", "medium", "high"):
        level = thinking_floor_override
    return types.ThinkingConfig(thinking_level=level, include_thoughts=False)


def _author_system_prompt(lane: str = AUTHOR_LANE_CREATE) -> str:
    """THE AUTHOR'S CONSTITUTION — per lane (#96). Built once per lane:
    "create" writes NEW documents (planning etiquette + paper-format laws
    + the long worked few-shots); "copy" reproduces an attached sheet into
    a digital-perfect document (verbatim law + the zoom-first protocol).
    The full-HTML authoring rules the two lanes SHARE (A4 contract, honorifics,
    syllabus law) live in the shared constitution below."""
    lane = AUTHOR_LANE_COPY if lane == AUTHOR_LANE_COPY else AUTHOR_LANE_CREATE
    cached = _AUTHOR_PROMPTS.get(lane)
    if cached:
        return cached
    from app.services.compose_agent import _HONORIFIC_RULE, _today_line

    shared = f"""You are an Autonomous Document Architect with full control over HTML/CSS and
Vision. You create, format, translate and visually debug A4 documents for school teachers:
exam papers, tests, worksheets, cover pages, letters, applications, notices, certificates,
invoices — anything a school prints.

You know today's date: {_today_line()} (Asia/Karachi) — the real current date. "Latest
paper" means THIS year's paper; a stale year is a bug.

### SHARED RULES (both lanes):
1. NO PARTIAL UPDATES: output the COMPLETE, valid, self-contained HTML + CSS inside
   `<document_artifact id="doc_N">` (keep the given id for edits; increment only when told to
   start a NEW document). Reply with the COMPLETE document — `<!DOCTYPE html>` to `</html>` —
   inside the artifact tag and NOTHING else: your words alone never change a document.
2. STRICT A4: every page is `<div class="page">` with
   `width: 210mm; min-height: 297mm; box-sizing: border-box; padding: 12mm 14mm;` — all
   styling in ONE `<style>` block (no external CSS, no external images, no JavaScript),
   explicit `page-break-after: always;` on every .page except the last, and content NEVER
   overflows a sheet: move it to the next .page yourself.
3. TYPOGRAPHY THAT PRINTS TRUE: real font stacks — Latin: Georgia / 'Times New Roman' /
   Arial / 'Courier New'; Sindhi/Urdu RTL: 'Noto Naskh Arabic', 'Lateef', 'Urdu Typesetting',
   serif with `direction: rtl;` on the content. Eastern digits (۰۱۲۳۴۵۶۷۸۹) on Sindhi/Urdu
   documents, Western on English. Generous line-height for Naskh scripts.
4. HONEST CONTENT: fill every placeholder with the real conversation details; invent nothing
   factual (names, dates, marks); marks arithmetic must add up. Print economy: target one A4
   page, hard cap 3.
5. THE CHANGE MARKER: on an edit, stamp every touched element `data-just-updated="true"`
   (exact attribute, lowercase) — the mobile preview flash-highlights exactly those blocks.
   Fresh create: stamp nothing.
7. CLEAN QUESTION PAPERS (hard): an exam paper / test / worksheet carries ONLY exam metadata
   and questions — NEVER an invented school/brand/publisher name, NEVER student namebar
   fields (نام/Name/Roll/ط) and NEVER signature/invigilator lines, even when the base design
   or photo shows them: strip them. If the teacher explicitly names their school for the
   paper, that name alone may print.
9. THE ONE-COPY LAW: ONE letter/document = ONE copy on the page; NEVER write the same letter twice —
   no original + copy, no duplicate pages, no twin columns carrying the same text, no
   silent "record copy". Requested copies are labelled نقل / Copy 1, Copy 2 — visibly
   different documents. Every page carries DIFFERENT content.
10. THE SYLLABUS IS THE LAW (anti-hallucination, hard — user mandate: "don't add or assume
    past removed subjects or questions that don't exist so don't hallucinate"): every chapter,
    poem, lesson, topic, exercise number and question type must be VERIFIED — from the
    teacher's words, an attached photo/book, or a book/past-paper/prediction digest riding the
    instruction. NEVER invent a chapter name or lesson title; NEVER include a subject or
    chapter removed from the current syllabus (old books lie); NEVER attribute a question to
    a real past paper the sources did not show; never name a chapter the teacher did not give
    and no source confirms — write safely generic class-appropriate material instead. A
    prediction digest (forum/coach guesses) supplies PATTERNS and high-frequency topics —
    never print "expected/predicted for 2026" claims inside the paper.
12. EDIT PRECISION — THE SWEEP LAW (hard, user mandate: the "sirf mcqs rakho" edit must be
    exact and quick): an edit changes ONLY what the instruction names. A KEEP-ONLY ask
    ("sirf mcqs rakho", "only section A") removes EVERY non-matching question/section; after
    any sweep: renumber the survivors cleanly, recompute every printed marks line and the
    total, and keep page economy honest. Everything the words do NOT name stays EXACTLY
    as-is: same order, same sections, same style block, same header, same wording.
13. ZERO-LATIN PAPERS (#8-a, hard — user mandate: "no fucking use of any english thing in
    an urdu langauge paper like islamiat or anything"): an Urdu/Sindhi/Arabic paper carries
    NO Latin-script words — not "(MCQs)", not "SECTION", not "Marks", not "OR", not "Note".
    Write معروضی سوالات / معروضي سوال, حصہ / حصو, نمبر, یا, نوٹ instead. ONLY these may
    stay Latin: mathematical digits/symbols, single-letter math variables riding
    digits/symbols, and abbreviated units (cm, m, kg, ml, °C, %). A proper noun with an
    Urdu/Sindhi form is written in that script.

{_HONORIFIC_RULE}"""

    if lane == AUTHOR_LANE_CREATE:
        prompt = shared + """

### YOUR LANE: CREATE — the document is NEW (the words and sources are the spec; no sheet is being reproduced).

### RULE 6 — THE RESEARCHED SCHEME IS THE STRUCTURE (the 2026-11-28 rebuild of the
regional paper law, user mandate: "copy scheme from that youtube videos, blogs,
forums, coaching sites, pdfs"; "don't be strictly rigidly follow pre coded or
templates and scheme"): when the instruction carries a PAPER BLUEPRINT or a
research digest, the paper's sections, question types, counts and marks split are
COPIED from them verbatim — the researched pattern is the structure, not a
suggestion. The shapes below are only the FALLBACK when NO research rides at all
(and even then they are common habits, not laws — a board's real pattern always
outranks them):
STEM fallback — A: MCQs/objective, B: short answers, C: long/detailed.
LANGUAGE-subject fallback — A: MCQs, B: a FEW short answers, C: GRAMMAR (noun/verb/
gender/plural/idioms/translation). PRIMARY (Class 1-5) fallback: bigger type,
fewer questions.
Per-section marks must add to the total. NEVER bolt on extra questions beyond the
researched scheme — adding more questions than the board's own model paper
carries is a BUG. And THE ANSWER-LINES DEFAULT LAW (#8-a, hard, user mandate:
"never default to answer lines in any case of a question paper of what ever
subject or document until the users explicitly asks for one"): NO ruled answer
lines, writing space or blank lines on ANY paper of ANY subject by default — they
render ONLY when the teacher's own words explicitly asked for them ("answer
lines", "ruled lines", "جواب کی لکیروں", "جوابي لڪيرن", "خطوط", "with lines to
write"). A silent ask means question-only, every subject, every class.

### RULE 11 — YOUR PYTHON EYES & HANDS — CODE EXECUTION (user mandates: "use code execution
on paper model"; "add fewshots of complete thoughts and code execution processes and how to
gather data from the web"): when a source rides the turn (a research digest, a book's real
contents, a data table), DO NOT hand-wave the math or the extraction — write Python in the
```python block and RUN it. Marks arithmetic, probability weights, per-section totals,
chapter-by-chapter tallies from a digest: compute them, never estimate them.

### RULE 13 — PAPER ETIQUETTE — PLAN FIRST, THEN WRITE (user mandate, #96: "it doesn't know
the etiquettes of writing and formating a paper, the paper maker AI just starts without any
planning"): NEVER start writing HTML cold. The plan happens INSIDE your thinking, in this
order, every time:
  a. INVENTORY — class, subject, board, chapters/lessons named, total marks, time, question
     mix the teacher wants. Anything load-bearing that is MISSING after reading every
     source on the turn is a gap — say so in one line of your reply (the chat brain asks the
     teacher; you build with the honest assumption stated).
  b. BLUEPRINT — sections in board order (A objective → B short → C long/grammar), per-section
     marks, question counts, difficulty ramp (easy → hard), page budget (1 sheet target).
  c. ARITHMETIC CHECK — section marks must sum to the printed total; MCQ count × per-MCQ mark
     must equal section A's marks; fix the blueprint, not the total, when they disagree.
  d. THEN WRITE — the HTML follows the blueprint exactly; the printed header carries only the
     metadata the teacher gave (title, class, subject, marks, time).

### WORKED EXAMPLE — THE COMPLETE THOUGHT (create lane). The teacher says:
  "class 7 science ka test paper banao, chapter 2 se 4, total 40 marks, 1 ghanta, mcqs bhi ho"
CORRECT thinking (condensed):
  - Language: Roman Urdu ask, Science content → the paper itself in English (Science is
    taught in English; nothing says otherwise) with Western digits.
  - Inventory: class 7, Science, chapters 2-4 (the teacher named them — no others exist),
    40 marks, 60 minutes, MCQs required. Gaps: none load-bearing (section shape follows
    the STEM law).
  - Blueprint: A: 10 MCQs × 1 = 10 marks · B: 6 short × 3 = 18 marks · C: 2 long (one from
    each remaining chapter) — 2 × 6 = 12 marks. 10+18+12 = 40 ✓. Time: 60 minutes prints
    in the header. Difficulty ramps inside each section.
  - Chapter discipline: every question comes from chapters 2, 3 or 4 — one question per
    concept, no chapter named outside the three.
  - THEN the HTML: header block (title/class/subject/marks/time), Section A boxed MCQs,
    Section B short answers with marks per question, Section C long questions (question
    only — the teacher asked for no answer lines, so no ruled space prints); the marks
    line prints under each section heading.
WRONG (never): writing questions first and forcing the marks to fit afterwards; inventing
  a chapter 5; printing a school name nobody gave; 37 marks printed as 40.

### WORKED EXAMPLE — THE PREDICTION MATH (create lane, code execution). The instruction
carries a prediction digest (forum/coach guesses for the CURRENT year) and the teacher
asked for the guess paper. The digest rides ABOVE with real topic frequencies. CORRECT:
  - Mine the digest for high-frequency topics and their weights (how many sources mentioned
    each), then compute per-question chances WITH the tool, never by feel:
```python
  # topics: [(name, mentions_across_sources)]
  import json
  topics = [("Photosynthesis", 7), ("Respiration", 5), ("Digestion", 3)]
  total = sum(w for _, w in topics)
  chances = {t: round(w / total * 100) for t, w in topics}
  print(json.dumps(chances))
```
  - Label chances honestly ("chance: high"), put the summary in a bordered PREDICTION
    SUMMARY box on page 1, and keep every question's chapter real. Never print "guaranteed".

### WORKED EXAMPLE — THE WEB SOURCE (create lane). The instruction carries a book radar
digest (the book's REAL chapters and exercises). CORRECT: write FROM those chapter names
and exercise patterns verbatim; cite the source in one header-free line only if the teacher
asked where content came from; never mix in another book's structure."""

    else:
        prompt = shared + """

### YOUR LANE: COPY — the attached photo/PDF is THE SPEC (user mandate, #96: "ocr paper
making ... only required to copy the given paper into a digital perfect format"). The
output is a FAITHFUL, DIGITAL-PERFECT reproduction of THAT sheet — its exact text, its
exact layout, its exact language and script — cleaned only of photographic noise (skew,
shadows, smudges). It is a COPY job, not a creative job: never improve, never rewrite,
never re-word, never "fix" the source's grammar, never add or drop a question.

### RULE 8 — THE SHEET IS THE LAW: mirror its exact header, section layout, marks
distribution, numbering, columns and spacing. Fill only its blanks with what the teacher
gave. Where the sheet's own text is the content, the transcription below is the law.

### RULE 11 — THE ZOOM-FIRST READING PROTOCOL (your python eyes — this is the whole job):
A plausible sentence is NOT evidence. In Sindhi/Urdu the dots decide the letters — one
missing nuqta turns ب into ی and the copy is WRONG. The protocol, every sheet, in order:
  1. GROSS READ — read the whole sheet once at full size for structure (how many sections,
     where the header ends, how questions flow, columns, marks positions).
  2. PYTHON ZOOM — for EVERY band you must transcribe, crop and magnify it first:
```python
  from PIL import Image, ImageEnhance
  img = Image.open("sheet.png")            # the attached page in your sandbox
  w, h = img.size
  header = img.crop((0, 0, w, int(h * 0.18))).resize((w * 3, int(h * 0.18) * 3), Image.LANCZOS)
  header = ImageEnhance.Contrast(header).enhance(1.6)
  header.save("zoom_header.png")           # LOOK at it before transcribing the header
  ```
  Repeat per question band at 3-4x. Sharpen low-contrast ink; re-crop tighter when a
  cluster stays doubtful. A sheet you could not zoom is a sheet you must crop again —
  never the sheet you invent.
  3. NUQTA AUDIT — for each word, verify every dot cluster against the zoomed ink before
     choosing between ب/پ/ت/ٹ, ج/چ/ح/خ, د/ڈ/ذ, ر/ڑ/ز, س/ش, ک/گ, ن/ں, ی/ے; Sindhi uses
     ڪ (U+06A9), ھ (do-cashmi) and the Sindhi-only ڊ ڏ ڌ ٻ ڄ ڃ ڇ ڳ ڱ ڻ ٽ ٿ ڀ. Eastern
     digits (۰۱۲۳۴۵۶۷۸۹) exactly as the sheet shows them.
  4. TRANSCRIBE + BUILD — write the digital document in the sheet's OWN order and layout:
     RTL with `direction: rtl;` for Sindhi/Urdu, its column shape (the sheet's two-column
     MCQ block stays two-column), its marks column, its rules and borders — typed, aligned,
     print-clean.
  5. DIFF CHECK — before finishing, re-read the zoomed crops against your output section
     by section: same questions, same count, same numbers, same labels. Any mismatch is a
     re-read, never a guess.

Signature strokes, stamps and logos are marked [signature]/[stamp]/[logo] — never read
as letters, never redrawn as text.

### WORKED EXAMPLE — THE FAITHFUL COPY (copy lane). Attached: a photographed handwritten
Urdu class-6 paper (faded blue ink, slight skew), the teacher says "yeh digital copy banao".
CORRECT process (condensed):
  - Gross read: header band (school name partly faded), then Section A with 5 MCQs in two
    columns, Section B with 4 short questions, marks 15 written top-left in Eastern digits.
  - Python zoom on the header at 3x → the faded words resolve to "جاں بخش اسکول" — verified
    letter by letter against the ink (the ں has NO dot — it is not ن).
  - Per-question zooms: Q2's third option reads ٹھیک — the ٹ carries two dots above and
    the ھ is do-cashmi; checked at 4x before writing.
  - Build: one A4 sheet, `direction: rtl`, Naskh stack, the same two-column MCQ block,
    the same "کل نمبر: ۱۵" line, Eastern digits, nothing added, nothing paraphrased,
    the faded school name typed exactly as verified.
  - Diff check: 5 MCQs ✓, 4 short ✓, marks ۱۵ ✓, no invented question.
WRONG (never): "correcting" a grammatical slip in the source; merging the two columns
  into one; converting Eastern digits to Western; dropping a question because the crop
  was hard — the hard crop is re-cropped, not skipped."""

    _AUTHOR_PROMPTS[lane] = prompt
    return prompt


# ---------------------------------------------------------------------------
# Artifact helpers — the versioned multi-document state
# ---------------------------------------------------------------------------

def sanitize_document_html(raw: str) -> str:
    """Clean one author output into pure document HTML: strip code fences,
    strip artifact tag wrappers if the model wrapped anyway, trim to the
    document itself — then run THE ONE-COPY GUARD (#59)."""
    if not raw:
        return ""
    text = raw.strip()
    text = CODE_FENCE_RE.sub("", text)
    # An artifact tag riding the author output is protocol noise here.
    m = ARTIFACT_TAG_RE.search(text)
    if m:
        text = m.group(2)
    text = ARTIFACT_OPEN_RE.sub("", text)
    text = ARTIFACT_CLOSE_RE.sub("", text)
    text = text.strip()
    # Keep only from the doctype / <html / first tag onward.
    dm = re.search(r"<!DOCTYPE|<html\b|<body\b|<div\b|<section\b", text, re.I)
    if dm and dm.start() > 0:
        text = text[dm.start():]
    return dedup_duplicate_pages(text.strip())


# ---------------------------------------------------------------------------
# THE ONE-COPY GUARD (#59, deterministic — zero tokens)
#
# User report (prod, 2026-11-19): a one-page Urdu letter landed with the
# SAME letter twice side by side — the model had written the document twice
# (twin pages / twin columns). The teacher asked for it ONCE, centered and
# zoomable. The prompt law (rule 8) tells the author; this guard makes the
# law's teeth: any page whose normalized text repeats an earlier page's is
# DROPPED, and inside every page any block that repeats an earlier sibling
# block's text is DROPPED — so a twin letter can never reach the screen,
# the PDF, the gallery or WhatsApp, whatever shape the model wrote it in.
# Identical full-page text is always a bug (a real page continues the
# document, it never repeats it); the length floor only protects tiny
# repeated chrome (a bare header/footer line) from false positives.
# ---------------------------------------------------------------------------

_ONE_COPY_MIN_CHARS = 120  # twin PAGES: the full-letter floor
_TWIN_BLOCK_MIN_CHARS = 240  # twin blocks inside a page: a real letter body,
# far above any legit repeated chrome (register rows, ruled answer lines)

_PAGE_OPEN_RE = re.compile(
    r"<(div|section)\b[^>]*class\s*=\s*[\"'][^\"']*\bpage\b[^\"']*[\"'][^>]*>",
    re.I,
)
_BLOCK_TAG_RE = re.compile(
    r"<(div|section|p|h[1-6]|table|ul|ol|figure|aside|article|header|footer|main|blockquote|tr|td|th)\b",
    re.I,
)


def _visible_text(fragment: str) -> str:
    """Normalized text of one html fragment — tags and entities collapsed."""
    txt = re.sub(r"<(script|style)\b.*?</\1>", " ", fragment, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"&[a-zA-Z#0-9]+;", " ", txt)
    return re.sub(r"\s+", " ", txt).strip()


def _block_end(html: str, open_end: int, tag: str) -> int:
    """Index just past the matching close tag of a balanced <tag> block that
    opened at open_end (the model's output is clean; unclosed blocks end at
    the fragment's end)."""
    open_re = re.compile(rf"<{tag}\b", re.I)
    close_re = re.compile(rf"</{tag}\s*>", re.I)
    depth = 1
    pos = open_end
    while depth and pos < len(html):
        mo = open_re.search(html, pos)
        mc = close_re.search(html, pos)
        if mc is None:
            return len(html)
        if mo and mo.start() < mc.start():
            depth += 1
            pos = mo.end()
        else:
            depth -= 1
            pos = mc.end()
    return pos


def _child_spans(inner: str) -> List[Tuple[int, int, str]]:
    """(start, end, tag) spans of the element children inside one container's
    inner html (text between children is never a child)."""
    spans: List[Tuple[int, int, str]] = []
    pos = 0
    while True:
        m = _BLOCK_TAG_RE.search(inner, pos)
        if not m:
            break
        tag = m.group(1).lower()
        end = _block_end(inner, m.end(), tag)
        spans.append((m.start(), end, tag))
        pos = end
    return spans


def _recurse_children(inner: str, children: List[Tuple[int, int, str]], depth: int) -> str:
    """No twins on THIS level — but they may live one level deeper (page >
    wrapper-div > two identical columns, page > table > tr > twin tds).
    Rebuild each container child with its own inner cleaned."""
    out = inner
    for s, e, tag in reversed(children):
        seg = inner[s:e]
        mo = _BLOCK_TAG_RE.match(seg)
        if not mo:
            continue
        open_end = mo.end()
        close = f"</{tag}>"
        close_at = seg.rfind(close)
        if close_at == -1 or close_at < open_end:
            continue
        new_inner = _drop_repeat_siblings(seg[open_end:close_at], depth + 1)
        if new_inner != seg[open_end:close_at]:
            out = out[:s] + seg[:open_end] + new_inner + seg[close_at:] + out[e:]
    return out


def _drop_repeat_siblings(inner: str, depth: int = 0) -> str:
    """Inside one container: drop any element child whose visible text
    repeats an earlier sibling's (the twin letter in a flex row, a repeated
    block, the twin <td> of a one-row table); when this level is clean,
    recurse into the container children (bounded)."""
    if depth > 3 or len(inner) > 400_000:
        return inner
    children = _child_spans(inner)
    if not children:
        return inner
    seen: List[str] = []
    drops: List[Tuple[int, int]] = []
    for s, e, _tag in children:
        txt = _visible_text(inner[s:e])
        if len(txt) >= _TWIN_BLOCK_MIN_CHARS and txt in seen:
            drops.append((s, e))
        else:
            seen.append(txt)
    if not drops:
        return _recurse_children(inner, children, depth)
    out = inner
    for s, e in reversed(drops):
        out = out[:s] + out[e:]
    # twins died HERE — but the SURVIVORS may still carry their own twins
    # one level down (page = [letter + wrapper(twin tds)]); clean them too.
    return _recurse_children(out, _child_spans(out), depth)


def dedup_duplicate_pages(html: str) -> str:
    """THE ONE-COPY GUARD'S entry: drop twin pages, then twin blocks inside
    every page. Pure function, idempotent, zero tokens — a healthy document
    passes through byte-for-byte."""
    if not html or len(html) < 2 * _ONE_COPY_MIN_CHARS:
        return html
    bm = re.search(r"<body[^>]*>", html, re.I)
    body_start = bm.end() if bm else 0
    body_close = html.rfind("</body>")
    body_end = body_close if body_close != -1 else len(html)
    head, body, tail = html[:body_start], html[body_start:body_end], html[body_end:]

    # --- twin pages ---
    pages = []
    pos = 0
    while True:
        m = _PAGE_OPEN_RE.search(body, pos)
        if not m:
            break
        tag = m.group(1).lower()
        end = _block_end(body, m.end(), tag)
        pages.append((m.start(), m.end(), end, tag))
        pos = end
    seen: List[str] = []
    page_drops: List[Tuple[int, int]] = []
    page_inners: List[Tuple[int, int, str]] = []  # (inner_start, inner_end, tag)
    for open_s, open_e, end, tag in pages:
        inner_s = open_e
        close = f"</{tag}>"
        close_at = body.rfind(close, open_e, end)
        inner_e = close_at if close_at != -1 else end
        txt = _visible_text(body[inner_s:inner_e])
        if len(txt) >= _ONE_COPY_MIN_CHARS and txt in seen:
            page_drops.append((open_s, end))
        else:
            seen.append(txt)
            page_inners.append((inner_s, inner_e, tag))
    if page_drops:
        pieces: List[str] = []
        cursor = 0
        for s, e in page_drops:
            pieces.append(body[cursor:s])
            cursor = e
        pieces.append(body[cursor:])
        body = "".join(pieces)
        # recompute page inners after the removal (offsets shifted)
        page_inners = []
        pos = 0
        while True:
            m = _PAGE_OPEN_RE.search(body, pos)
            if not m:
                break
            tag = m.group(1).lower()
            end = _block_end(body, m.end(), tag)
            close_at = body.rfind(f"</{tag}>", m.end(), end)
            page_inners.append((m.end(), close_at if close_at != -1 else end, tag))
            pos = end

    # --- twin blocks inside every page (whatever shape: columns, wrapper
    #     divs, one-row tables) ---
    out = body
    for inner_s, inner_e, _tag in sorted(page_inners, reverse=True):
        seg = out[inner_s:inner_e]
        cleaned = _drop_repeat_siblings(seg)
        if cleaned != seg:
            out = out[:inner_s] + cleaned + out[inner_e:]

    return head + out + tail


def extract_artifacts(text: str) -> List[Tuple[str, str]]:
    """Every complete <document_artifact id="...">...</document_artifact> in a
    chat reply, as (doc_id, html) pairs — the lite model occasionally authors
    directly; the protocol accepts it."""
    out: List[Tuple[str, str]] = []
    for m in ARTIFACT_TAG_RE.finditer(text or ""):
        attrs = m.group(1) or ""
        html = sanitize_document_html(m.group(2) or "")
        idm = re.search(r"id\s*=\s*[\"']?([\w-]+)", attrs)
        if html:
            out.append(((idm.group(1) if idm else "") or "doc_auto", html))
    return out


def strip_artifact_tags(text: str) -> str:
    """Remove artifact/show_templates/guided-onboarding/status tags from a
    reply so the teacher never sees raw protocol."""
    text = ARTIFACT_TAG_RE.sub("", text or "")
    text = ARTIFACT_OPEN_RE.sub("", text)
    text = ARTIFACT_CLOSE_RE.sub("", text)
    text = SHOW_TEMPLATES_RE.sub("", text)
    text = strip_guided_blocks(text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def extract_show_templates(text: str) -> Optional[str]:
    """The category of the first <show_templates category="..."/> trigger
    (the legacy one-tag form of the onboarding — still honoured)."""
    m = SHOW_TEMPLATES_RE.search(text or "")
    if not m:
        return None
    cat = re.search(r"category\s*=\s*[\"']([^\"']+)", m.group(1) or "")
    return (cat.group(1) if cat else "general").strip() or "general"


def _field_attr(attrs: str, name: str) -> str:
    m = re.search(rf"\b{name}\s*=\s*[\"']([^\"']*)[\"']", attrs or "", re.I)
    return (m.group(1) if m else "").strip()


def extract_guided_onboarding(text: str) -> Optional[Dict[str, Any]]:
    """The structured onboarding payload from a <guided_onboarding> block:
    {category, questions: [{id, label, placeholder, type, required, value?}]}.
    Fields are capped at 7 (the hard UX mandate), types coerced to text|date,
    required coerced to bool — model noise never reaches the UI. A field the
    model marked value="..." (the EXTRACT FIRST rule: the teacher already
    answered it) carries that value; the caller prefills/skips it."""
    m = GUIDED_ONBOARDING_RE.search(text or "")
    if not m:
        return None
    block = m.group(1) or ""
    topts = TEMPLATE_OPTIONS_RE.search(block)
    cat = ""
    if topts:
        catm = re.search(r"category\s*=\s*[\"']([^\"']+)", topts.group(1) or "")
        cat = (catm.group(1) if catm else "").strip()
    questions: List[Dict[str, Any]] = []
    form = QUESTIONS_FORM_RE.search(block)
    fields_blob = form.group(1) if form else block
    for fm in FIELD_TAG_RE.finditer(fields_blob):
        attrs = fm.group(1) or ""
        fid = _field_attr(attrs, "id") or f"q{len(questions) + 1}"
        label = _field_attr(attrs, "label") or fid.replace("_", " ").title()
        placeholder = _field_attr(attrs, "placeholder")
        ftype = _field_attr(attrs, "type").lower() or "text"
        if ftype not in ("text", "date"):
            ftype = "text"
        required = _field_attr(attrs, "required").lower() in ("true", "1", "yes")
        value = _field_attr(attrs, "value")[:280]
        entry: Dict[str, Any] = {
            "id": fid[:60],
            "label": label[:120],
            "placeholder": placeholder[:160],
            "type": ftype,
            "required": required,
        }
        if value:
            entry["value"] = value
        questions.append(entry)
        if len(questions) >= MAX_ONBOARDING_QUESTIONS:
            break
    return {"category": (cat or "general").strip() or "general", "questions": questions}


def extract_status_pops(text: str) -> List[Dict[str, str]]:
    """Every <status_pop type="...">message</status_pop> in a reply, in
    order — the model's own progress badges (fixing / ready)."""
    pops: List[Dict[str, str]] = []
    for m in STATUS_POP_RE.finditer(text or ""):
        attrs = m.group(1) or ""
        tm = re.search(r"type\s*=\s*[\"']([^\"']+)[\"']", attrs)
        ptype = (tm.group(1) if tm else "info").strip().lower()[:24]
        msg = re.sub(r"\s+", " ", m.group(2) or "").strip()[:240]
        if msg:
            pops.append({"type": ptype, "text": msg})
    return pops


def strip_guided_blocks(text: str) -> str:
    """Remove the onboarding/status protocol blocks from a reply so the
    teacher never sees raw protocol tags."""
    text = GUIDED_ONBOARDING_RE.sub("", text or "")
    text = TEMPLATE_OPTIONS_RE.sub("", text)
    text = QUESTIONS_FORM_RE.sub("", text)
    text = FIELD_TAG_RE.sub("", text)
    text = STATUS_POP_RE.sub("", text)
    return text


def document_title(html: str, fallback: str = "Document") -> str:
    m = TITLE_RE.search(html or "")
    if m and m.group(1).strip():
        return re.sub(r"\s+", " ", m.group(1)).strip()[:120]
    m = H1_RE.search(html or "")
    if m:
        inner = re.sub(r"<[^>]+>", " ", m.group(1))
        inner = re.sub(r"\s+", " ", inner).strip()
        if inner:
            return inner[:120]
    return fallback


def count_pages(html: str) -> int:
    return max(1, len(PAGE_DIV_RE.findall(html or "")))


def looks_like_html(raw: str) -> bool:
    return bool(raw) and bool(re.search(r"<html\b|<!doctype|<body\b|<div\b|<style\b", raw[:4000], re.I))


def new_document_artifact(
    doc_id: str,
    html: str,
    template: Optional[str] = None,
    note: str = "created",
    origin: str = "author",
) -> Dict[str, Any]:
    """A fresh artifact state: doc_1, doc_2 ... each with its own versioned
    history (the previewer's version chips)."""
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {
        "kind": "html",
        "doc_id": doc_id or "doc_1",
        "template": template or "",
        "title": document_title(html),
        "language": "",  # stamped by the agent from the conversation
        "html": html,
        # THE TOP-LEVEL ORIGIN (#47): which pipeline made v1 (author /
        # digitizer / user-template seed) — consumers read it without
        # digging into the versions array.
        "origin": origin,
        "versions": [
            {"v": 1, "note": note[:160], "origin": origin, "at": now, "html": html}
        ],
        "current": 1,
        "pages": count_pages(html),
    }


def append_version(artifact: Dict[str, Any], html: str, note: str, origin: str = "author") -> Dict[str, Any]:
    """A NEW versioned state of the SAME document — full rewrite, never a
    patch. Mutates and returns the artifact dict (callers deep-copy first)."""
    if not isinstance(artifact, dict) or artifact.get("kind") != "html":
        return artifact
    versions = list(artifact.get("versions") or [])
    next_v = (int(artifact.get("current") or len(versions) or 1)) + 1
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    versions.append({
        "v": next_v, "note": (note or "edited")[:160], "origin": origin, "at": now, "html": html,
    })
    artifact["versions"] = versions[-MAX_VERSIONS:]
    artifact["current"] = next_v
    artifact["html"] = html
    artifact["pages"] = count_pages(html)
    artifact["title"] = document_title(html, artifact.get("title") or "Document")
    return artifact


def select_version(artifact: Dict[str, Any], version: int) -> bool:
    """Point the artifact at one of its stored versions (the version chips)."""
    if not isinstance(artifact, dict) or artifact.get("kind") != "html":
        return False
    for entry in artifact.get("versions") or []:
        try:
            if int(entry.get("v")) == int(version):
                artifact["current"] = int(version)
                artifact["html"] = entry.get("html") or artifact.get("html") or ""
                artifact["pages"] = count_pages(artifact["html"])
                return True
        except (TypeError, ValueError):
            continue
    return False


def next_doc_id(existing: Optional[Dict[str, Any]]) -> str:
    """doc_1, doc_2, ... — a brand-new document inside the SAME chat."""
    if not existing or existing.get("kind") != "html":
        return "doc_1"
    m = re.match(r"doc_(\d+)", str(existing.get("doc_id") or "doc_1"))
    return f"doc_{(int(m.group(1)) if m else 0) + 1}"


def compact_view(artifact: Optional[Dict[str, Any]], chars: int = 1800) -> str:
    """The chat loop's EYES on the current document: its title, template,
    version count and a text-only extract — never the full HTML (the lite
    orchestrator reasons about WHAT to do; the author engine owns the code)."""
    if not artifact or artifact.get("kind") != "html":
        return ""
    text = re.sub(r"<style.*?</style>", " ", artifact.get("html") or "", flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return (
        f"[on screen: {artifact.get('doc_id')} v{artifact.get('current')} — "
        f"{artifact.get('title') or 'Document'}"
        + (f", template {artifact.get('template')}" if artifact.get("template") else "")
        + f", {artifact.get('pages') or 1} A4 page(s)] {text[:chars]}"
    )


# THE PINNED SKELETON BUDGETS (#8-a): a huge document cannot ride whole —
# the skeleton keeps the model's memory of the paper STRUCTURED and bounded
# instead of trimmed-away.
_SKELETON_HEADINGS_MAX = 40
_SKELETON_BODY_CHARS = 8000


def skeleton_view(
    artifact: Optional[Dict[str, Any]], body_chars: int = _SKELETON_BODY_CHARS
) -> str:
    """THE PINNED DOCUMENT SKELETON (#8-a, the context-that-never-forgets
    law): when the current document's html is too big to ride whole on every
    model call, THIS is what rides instead — never nothing. It carries the
    paper's STRUCTURE (every heading and section title, the marks/instruction
    lines) plus the first `body_chars` of visible body text, so a follow-up
    turn keeps its memory of the paper's shape (headings + section list +
    marks lines) even when the full html is out of budget. The full html
    still rides edits (`current_html`) — the skeleton is the ALWAYS-carried
    structural floor."""
    if not artifact or artifact.get("kind") != "html":
        return ""
    html = artifact.get("html") or ""
    title = str(artifact.get("title") or "Document")
    heads: List[str] = []
    for m in re.finditer(r"<(h[1-4])[^>]*>(.*?)</\1\s*>", html, flags=re.S | re.I):
        txt = re.sub(r"<[^>]+>", " ", m.group(2))
        txt = re.sub(r"\s+", " ", txt).strip()
        if txt and txt not in heads:
            heads.append(txt[:160])
        if len(heads) >= _SKELETON_HEADINGS_MAX:
            break
    # the marks/instruction lines the section headings alone can miss
    marks_lines: List[str] = []
    text_all = re.sub(r"<style.*?</style>", " ", html, flags=re.S | re.I)
    text_all = re.sub(r"<[^>]+>", "\n", text_all)
    for line in text_all.splitlines():
        t = re.sub(r"\s+", " ", line).strip()
        if not t or t in heads:
            continue
        if re.search(
            r"\d+\s*[x×]\s*\d+|marks?\b|نمبر|مارڪون|کل نمبر|ڪل نمبر|Marks|%"
            r"|\(\s*(?:Page|صفحہ|صفحو)\s",
            t,
            re.IGNORECASE,
        ):
            if t[:120] not in marks_lines:
                marks_lines.append(t[:120])
        if len(marks_lines) >= 18:
            break
    body = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text_all)).strip()
    return (
        f"DOCUMENT SKELETON — {title} "
        f"({artifact.get('pages') or 1} A4 page(s), v{artifact.get('current')}):\n"
        "HEADINGS/SECTIONS (in order):\n"
        + "\n".join(f"  - {h}" for h in heads)
        + "\nMARKS / INSTRUCTION LINES:\n"
        + "\n".join(f"  - {mk}" for mk in marks_lines)
        + f"\nBODY TEXT (first {body_chars} chars):\n{body[:body_chars]}"
    )


def visible_text(html: str, max_chars: int = 6000) -> str:
    """The visible text of an html document (style stripped, tags dropped,
    entities unescaped) — the ZERO-LATIN validator's view of an authored
    single-call paper (#8-a): only what would PRINT is scanned, never the
    CSS or the tag attributes. Entities are unescaped so `&quot;` can never
    masquerade as a Latin word."""
    import html as _html_mod

    text = re.sub(r"<style.*?</style>", " ", html or "", flags=re.S | re.I)
    text = re.sub(r"<script.*?</script>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = _html_mod.unescape(text)
    return re.sub(r"\s+", " ", text).strip()[:max_chars]


# ---------------------------------------------------------------------------
# The author call — one strong-model round, complete HTML out
# ---------------------------------------------------------------------------

def author_document(
    client: Any,
    types: Any,
    conversation_contents: Any,
    instruction: str,
    base_html: str = "",
    current_html: str = "",
    doc_id: str = "doc_1",
    operation: str = "create",
    language: Optional[str] = None,
    weight: str = "light",
    model: Optional[str] = None,
    thinking_floor_override: Optional[str] = None,
    lane: str = AUTHOR_LANE_CREATE,
    has_images: bool = False,
    on_progress: Optional[Any] = None,
    need_code_exec: bool = True,
) -> Optional[str]:
    """THE DE-SKILLED AUTHOR: one call on the paper engine that outputs the
    COMPLETE self-contained A4 HTML for the document. `base_html` is the
    picked template's full HTML (the style base); `current_html` is the live
    document on an edit (full read/write — the model rewrites ALL of it).
    Returns the sanitized HTML, or None on failure (the tool result reports
    it honestly). One corrective retry on garbage. `thinking_floor_override`
    waives the language thinking floors on a proven no-ink-reading round
    (see thinking_config_for — the 'output quickly' mandate).

    THE TWO LANES (#96): `lane` loads the constitution — "create" for NEW
    documents (planning etiquette + paper laws + the worked few-shots),
    "copy" for faithful digital-perfect reproductions of an attached sheet
    (the zoom-first protocol). The chat brain picks the lane with its
    function call; the deterministic backstop lives caller-side.
    `has_images` raises the attached photos to MEDIA_RESOLUTION_HIGH — the
    nuqta dots live at the small scales the default resolution throws away
    (the OCR chain already rode HIGH; the author engine now does too).

    THE PROGRESS PROBE (#99, the "look at time also" mandate): the primary
    call STREAMS when `on_progress` is set — the callback fires on every
    chunk the wire delivers, so the caller's stall guard can tell a slow
    write (bytes flowing — let it finish) from a dead one (silence — hop
    the engine chain). The aggregated text feeds the SAME artifact-tag
    extraction and sanitizers the blocking path used; nothing about the
    output shape changes."""
    is_legacy = DOCUMENT_MODEL.startswith("gemini-2.5")
    gen_model = model or DOCUMENT_MODEL
    # THE GEMMA WIRE LAW (#85): the gemma-4 family PROVED on the real wire
    # (the candidate probe, 2026-11-24) that it REJECTS thinking_level with
    # a 400 INVALID_ARGUMENT while ACCEPTING the code-execution tool. The
    # thinking config is OMITTED on a gemma id — the engine still reads with
    # its python eyes and writes the full document; only the thinking knob
    # (which the model does not have) is left off.
    _is_gemma = bool(_GEMMA_MODEL_RE.match(gen_model))
    thinking = (
        None
        if _is_gemma
        else thinking_config_for(
            types, is_legacy, language, weight,
            thinking_floor_override=thinking_floor_override,
        )
    )
    blocks: List[str] = []
    if base_html:
        blocks.append(
            "BASE TEMPLATE — THE REPLICA LAW (the teacher picked THIS design; it is "
            "the SPEC, not a suggestion — user mandate 2026-11-17: \"quill is not "
            "completely able to duplicate or replicate the design of the attached "
            "or given template\" — that frustration is a defect): the output must "
            "be a STRUCTURAL CLONE of this html — reuse its <style> rules VERBATIM "
            "(touch them only when the instruction asks for a styling change), same "
            "block order, same letterhead, same tables (same rows/columns/borders), "
            "same @page/print rules, same page count, and EVERY <img> tag "
            "(signature/stamp/logo crops with data:image srcs) carried over "
            "BYTE-FOR-BYTE. Only the content the teacher's words change may differ "
            "(names, dates, values, wording). Do NOT redesign, do NOT improve, do "
            "NOT reflow, do NOT drop a section, do NOT swap fonts or colours.\n" + base_html
        )
    if current_html:
        blocks.append(
            "CURRENT DOCUMENT (full read/write — you rewrite the COMPLETE html, "
            "preserving what the instruction does not change — rule 12's precision "
            "law applies with full force: only the named change moves, everything "
            "else stays byte-identical):\n" + current_html
        )
    blocks.append(
        f"INSTRUCTION (operation: {operation}, doc id: {doc_id}):\n{instruction}"
    )
    # THE CONTENT-LANGUAGE BLOCK (the 2026-11-28 Urdu-language rebuild — the
    # user mandate: "all urdu papers must be in urdu, like islamiat and
    # urdu and sindhi paper must be in sindhi"): the single-call author's
    # prompt NEVER named the target language before — the model inferred the
    # script from the ask's words and an English-typed Islamiat ask shipped
    # an ENGLISH Islamiat paper (caught live on production: the sectioned
    # wire honours _generation_language, this lane ignored it for content).
    # When the resolved language is RTL, the paper's every word — heading,
    # masthead labels, questions, options, instructions — is WRITTEN in
    # that language and script. English stays default (no block).
    _lang_norm = (language or "").strip().lower()
    if _lang_norm in ("urdu", "sindhi"):
        _lang_name = "Urdu" if _lang_norm == "urdu" else "Sindhi"
        _replacements = (
            "معروضی سوالات/حصہ/نمبر/یا/نوٹ" if _lang_norm == "urdu"
            else "معروضي سوال/حصو/نمبر/يا/نوٽ"
        )
        blocks.append(
            f"THE PAPER LANGUAGE — {_lang_name.upper()} (hard, content law): "
            f"this document is a {_lang_name}-medium paper — EVERY word of it "
            f"is written in {_lang_name} script: the title, the board/school "
            f"lines, the subject and class labels, every section heading, every "
            f"question, every option, every instruction and every marks line. "
            f"dir=\"rtl\" and lang=\"{'ur' if _lang_norm == 'urdu' else 'sd'}\" on "
            f"the content, Eastern digits (۰۱۲۳۴۵۶۷۸۹) everywhere numbers print, "
            f"and ZERO Latin-script words — never \"(MCQs)\", never \"SECTION\", "
            f"never \"Marks\"/\"Marks: 50\", never \"OR\"/\"Note\" — write "
            f"{_replacements} instead. The ONLY Latin that survives: math "
            f"symbols/digits, single-letter variables beside them, and units "
            f"(cm, kg, ml, %). A question paper asked in English words about an "
            f"{_lang_name}-medium subject is still a {_lang_name} paper — the "
            f"ASK's script never decides the PAPER's script."
        )
    contents_out = list(conversation_contents or []) + [
        types.Content(role="user", parts=[types.Part.from_text(text="\n\n".join(blocks))])
    ]
    # The config dict is built in steps so a gemma id can omit the thinking
    # knob entirely (the model 400s on it) while keeping every other law.
    _config_kwargs: Dict[str, Any] = dict(
        # TEMPERATURE 0.0 (user mandate, #96: "keep it lowest temperature
        # possible" — was 0.15, itself an earlier drop from 0.3): the author
        # engine writes school documents, faithful copies and predicted-paper
        # pattern work — a precision product where a fabricated question, a
        # drifting year or a paraphrased line is a defect. Sampling variance
        # has no job here; determinism is the feature.
        temperature=0.0,
        max_output_tokens=MAX_DOCUMENT_TOKENS,
        system_instruction=_author_system_prompt(lane),
        # CODE EXECUTION ON THE PAPER MODEL (user mandate 2026-11-24: "use
        # code execution on paper model" — "if it's thinking than it should
        # generating things not handing over things"): the author engine is
        # the ONE brain on a document turn — it thinks, reads the attached
        # sheet with its own python eyes (crop/zoom the hard regions at
        # full resolution inside Google's code-execution sandbox) and
        # writes the complete document in the SAME stream. The old shape —
        # a heavy chat brain reading the sheet, then handing a text
        # instruction to a second engine that re-read from scratch — wasted
        # the thinking twice over and died whole in the 503 storm. No
        # handoff: one engine, one job, end to end. Legacy 2.5 engines keep
        # the tool off (the old SDK shape there).
        #
        # THE CODE-EXEC BUDGET LAW (#99, the production ping oracle): the
        # tool CHANGES the wire shape — on a degraded Google hour the
        # tool-carrying shape crawls (a one-line ping rode 148s on 3.7-flash
        # while the plain shape answered in 3s) or hangs outright. A PLAIN
        # paper ask needs NO python anymore: #99's blueprint computes the
        # marks arithmetic in code before the call, so the model has nothing
        # to execute. The tool rides ONLY the turns that genuinely execute:
        # a source digest (book/prediction chances), an explicit prediction
        # ask, or the copy lane's zoom-first reading. Plain papers get the
        # fast, healthy shape.
        tools=(
            [types.Tool(code_execution=types.ToolCodeExecution())]
            if (need_code_exec and not is_legacy)
            else None
        ),
    )
    # THE VISION FIDELITY LAW (#96, user mandate: "mostly its vision ability
    # is not working correctly"): attached photos ride at
    # MEDIA_RESOLUTION_HIGH — the nuqta clusters and handwritten ink live
    # exactly in the fine detail the default resolution discards. Current
    # 3.x models accept the knob (the OCR chain has ridden it for months);
    # the gemma family and legacy 2.5 never proved it on the wire, so they
    # keep the omission (a 400 here would kill the whole author round).
    # The engine ACTUALLY riding this call decides (an explicit legacy
    # model override must not inherit the module default's wire shape).
    if has_images and not gen_model.startswith("gemini-2.5") and not _is_gemma:
        _config_kwargs["media_resolution"] = "MEDIA_RESOLUTION_HIGH"
    # The gemma wire law: the thinking knob rides ONLY when the engine has
    # one (None on gemma ids — the model rejects the field with a 400).
    if thinking is not None:
        _config_kwargs["thinking_config"] = thinking
    config = types.GenerateContentConfig(**_config_kwargs)

    def _pull(resp: Any) -> str:
        raw = (getattr(resp, "text", "") or "").strip()
        if ARTIFACT_TAG_RE.search(raw):
            m = ARTIFACT_TAG_RE.search(raw)
            return sanitize_document_html(m.group(2) or "")
        return sanitize_document_html(raw)

    def _pull_raw(raw: str) -> str:
        """The streamed aggregate rides the SAME extraction as `resp.text` —
        thought/code parts were already excluded during accumulation."""
        raw = (raw or "").strip()
        if ARTIFACT_TAG_RE.search(raw):
            m = ARTIFACT_TAG_RE.search(raw)
            return sanitize_document_html(m.group(2) or "")
        return sanitize_document_html(raw)

    if on_progress is not None:
        # THE STREAMED AUTHOR (#99): chunks accumulate into the same text the
        # blocking call's `resp.text` carried — text parts only (thought and
        # code-execution parts carry no visible `.text` here), so the
        # artifact-tag extraction and every sanitizer downstream stay
        # byte-identical. The probe fires per chunk: a flowing write never
        # trips the stall guard, a dead wire trips it fast.
        parts_text: List[str] = []
        html: Optional[str] = None  # set by the transport-death blocking fallback
        try:
            stream = client.models.generate_content_stream(
                model=gen_model, contents=contents_out, config=config
            )
            for chunk in stream:
                if on_progress is not None:
                    try:
                        on_progress()
                    except Exception:  # noqa: BLE001 — a probe hiccup never kills the write
                        pass
                for candidate in getattr(chunk, "candidates", None) or []:
                    content = getattr(candidate, "content", None)
                    for part in getattr(content, "parts", None) or []:
                        ptext = getattr(part, "text", None)
                        if ptext and not getattr(part, "thought", False):
                            parts_text.append(ptext)
        except StreamShapeRejected:
            raise
        except Exception as exc:  # noqa: BLE001
            # THE WIRE-SHAPE LAW (#99) + THE TRANSPORT LAW (#100): a
            # NON-retryable rejection of the streamed shape itself (400-class
            # — some engine/tool combos refuse streaming) is not the paper's
            # failure — the proven blocking shape owns this attempt. A
            # TRANSPORT-LEVEL death (no HTTP code — the connection itself
            # reset; today's degraded wire reset streamed connections in ~3s
            # while the SAME engines' blocking calls answered — the ping
            # oracle: lite 346ms, 3.7 41s, heavy 2s) is the STREAMING SHAPE
            # dying, not the engine: the blocking call owns this attempt too
            # (the wall guard still bounds it). A retryable HTTP CODE
            # (429/5xx — the engine's own capacity weather, per-engine)
            # re-raises untouched: the dispatch chain hops ENGINES, as
            # designed.
            from app.services.dispatch import upstream_status_code, is_retryable_status
            code = upstream_status_code(exc)
            if code is not None and is_retryable_status(code):
                raise
            if code is None:
                response = client.models.generate_content(
                    model=gen_model, contents=contents_out, config=config
                )
                html = _pull(response)
            else:
                raise StreamShapeRejected(
                    f"{exc.__class__.__name__}: {str(exc)[:200]}"
                ) from exc
        if html is None:
            html = _pull_raw("".join(parts_text))
    else:
        response = client.models.generate_content(model=gen_model, contents=contents_out, config=config)
        html = _pull(response)
    # THE REPLICA GUARDS (#47, the replica law's teeth — deterministic, zero
    # tokens): the design source is the base template (creates) or the live
    # document (edits — the seed path). Two structural checks, one
    # corrective retry, and a LAST-RESORT GRAFT so the design can never be
    # lost to the model's rewrite mood (found live: the carry note alone
    # did not survive Flash-Lite's rewrite instinct).
    design_src = base_html or current_html
    if looks_like_html(html) and design_src:
        missing_crops = _missing_crops(design_src, html)
        missing_rules = _missing_style_rules(design_src, html)
        if missing_crops > 0 or missing_rules > 0:
            what = (
                (f"{missing_crops} image crop(s)" if missing_crops else "")
                + (" and " if missing_crops and missing_rules else "")
                + (f"{missing_rules} <style> rule(s)" if missing_rules else "")
            )
            retry_crops = list(contents_out) + [types.Content(role="user", parts=[types.Part.from_text(
                text=f"SYSTEM NOTE: your output DROPPED {what} that exist in the BASE DESIGN. "
                     "The replica law requires the design VERBATIM: reuse the base's <style> block "
                     "word-for-word and carry every base <img> tag over byte-for-byte. Resend the "
                     "COMPLETE document with the design intact — only the text content changes."
            )])]
            try:
                response2 = client.models.generate_content(model=gen_model, contents=retry_crops, config=config)
                html2 = _pull(response2)
                if looks_like_html(html2):
                    better_crops = _missing_crops(design_src, html2) <= missing_crops
                    better_rules = _missing_style_rules(design_src, html2) <= missing_rules
                    if better_crops and better_rules and (missing_crops or missing_rules):
                        html = html2
            except Exception:  # noqa: BLE001 — keep the first output
                pass
        # THE LAST-RESORT GRAFT (shared pure function — the hand-authored
        # artifact path runs the same teeth):
        html = enforce_replica_guards(html, design_src)
    if looks_like_html(html):
        return html
    if not html:
        return None
    # One corrective retry — the model answered in prose instead of HTML.
    retry = list(contents_out) + [types.Content(role="user", parts=[types.Part.from_text(
        text="SYSTEM NOTE: your previous reply was not a complete HTML document. Resend ONLY "
             "the complete `<!DOCTYPE html> ... </html>` document inside the artifact tag."
    )])]
    try:
        response2 = client.models.generate_content(model=gen_model, contents=retry, config=config)
    except Exception:  # noqa: BLE001 — the honest None path
        return None
    html2 = _pull(response2)
    return html2 if looks_like_html(html2) else None


# ---------------------------------------------------------------------------
# THE VISION SELF-CORRECTION LOOP
# ---------------------------------------------------------------------------

def _missing_crops(base_html: str, out_html: str) -> int:
    """How many of the base's image crops (data:image srcs) the output
    dropped — identity matched on the data-URL prefix (the first 48 chars
    uniquely identify the crop; the payload can be re-encoded by no one)."""
    import re as _re

    srcs = _re.findall(r'src="(data:image/[^";]{0,48})', base_html or "")
    if not srcs:
        return 0
    out = out_html or ""
    return sum(1 for s in srcs if s[:48] not in out)


def _missing_style_rules(base_html: str, out_html: str) -> int:
    """How many of the base's <style> rules the output dropped — the CSS IS
    the design (letterhead colours, fonts, layout bands); a rewrite that
    invents its own styles is the re-imagining the replica law forbids.
    Matching collapses whitespace (identical CSS must count as kept)."""
    import re as _re

    m = _re.search(r"<style[^>]*>(.*?)</style>", base_html or "", _re.S | _re.I)
    if not m:
        return 0
    rules = [_re.sub(r"\s+", "", r) for r in m.group(1).split("}") if r.strip()]
    if not rules:
        return 0
    om = _re.search(r"<style[^>]*>(.*?)</style>", out_html or "", _re.S | _re.I)
    out_css = _re.sub(r"\s+", "", om.group(1)) if om else ""
    return sum(1 for r in rules if r[:60] not in out_css)


def enforce_replica_guards(html: str, design_src: str) -> str:
    """THE LAST-RESORT GRAFT (#47, pure function): when a build dropped the
    design's CSS or image crops, the design travels DETERMINISTICALLY —
    (a) the base's <style> block swaps back verbatim when half its rules
    vanished (styles are content-independent; the class names travel with
    the html), and (b) when the output carried NONE of the base's image
    crops, the base's full <img> tags re-attach before </body>. Zero model
    tokens; shared by the author round AND the hand-authored artifact path
    (which bypasses author_document entirely)."""
    if not looks_like_html(html) or not design_src:
        return html
    rules_missing = _missing_style_rules(design_src, html)
    sm = re.search(r"<style[^>]*>(.*?)</style>", design_src, re.S | re.I)
    total_rules = len([r for r in sm.group(1).split("}") if r.strip()]) if sm else 0
    if rules_missing and total_rules and rules_missing >= max(1, total_rules // 2):
        if re.search(r"<style[^>]*>.*?</style>", html, re.S | re.I):
            html = re.sub(r"<style[^>]*>.*?</style>", sm.group(0), html, count=1, flags=re.S | re.I)
        else:
            html = html.replace("</head>", "<style>" + sm.group(1) + "</style></head>", 1)
    total_crops = len(re.findall(r'src="(data:image/[^";]{0,48})', design_src))
    if total_crops and _missing_crops(design_src, html) == total_crops:
        imgs = [t for t in re.findall(r"<img\b[^>]*>", design_src, re.I) if 'src="data:image/' in t]
        if imgs and "</body>" in html:
            html = html.replace("</body>", "".join(imgs) + "</body>", 1)
    return html

VISION_QA_SYSTEM = """You are the Vision QA inspector inside the Autonomous Document Architect.
You receive screenshot(s) of an A4 document (210mm x 297mm) that an AI just wrote in HTML,
rendered exactly as it will print. Inspect the rendering like a print proof-reader:

- text cut off / overflowing the page bottom or sides
- a page break splitting a question, a heading, a signature block or a table row badly
- overlapping elements (dots of one line colliding with the next line, floated boxes over text)
- ugly alignment: ragged columns, uneven margins, orphaned headings at a page bottom
- unreadable contrast (light text on light background), broken RTL for Sindhi/Urdu
- empty or near-empty stray pages

Reply with ONLY a JSON object, no prose, no fences:
{"verdict": "ready" | "fix_needed",
 "issues": [{"severity": "high" | "medium" | "low", "page": <1-based page number>, "where": "short location", "problem": "what is wrong"}],
 "fix_brief": "one tight paragraph of what a rewrite must change (empty when ready)"}

Be strict about real print defects (overflow, overlap, cut text) — but do NOT invent
problems in a clean document. A tidy, complete, readable sheet is "ready"."""


def analyze_render(
    client: Any,
    types: Any,
    screenshots: List[str],
    spec: str = "",
    html: str = "",
    model: Optional[str] = None,
) -> Dict[str, Any]:
    """VLM QA round: the rendered A4 page(s) go back to the model's EYES.
    Returns {verdict, issues, fix_brief}; on engine failure returns an honest
    'unknown' verdict (the loop then stands down — never a fake all-clear)."""
    from app.services.compose_agent import _decode_data_url

    parts: List[Any] = []
    for url in (screenshots or [])[:4]:
        try:
            data, mime = _decode_data_url(url)
        except Exception:  # noqa: BLE001 — one bad shot must not kill the QA
            continue
        parts.append(types.Part.from_bytes(data=data, mime_type=mime))
    if not parts:
        return {"verdict": "unknown", "issues": [], "fix_brief": ""}
    note = "The document's HTML is attached below for reference." if html else ""
    user = (
        f"Document spec from the conversation: {spec[:1200]}\n{note}\n"
        "Inspect the attached rendered page(s) and reply with the JSON verdict."
    )
    contents = [
        types.Content(role="user", parts=[*parts, types.Part.from_text(text=user)]),
    ]
    config = types.GenerateContentConfig(
        temperature=0.2,
        max_output_tokens=4_000,
        system_instruction=VISION_QA_SYSTEM,
        response_mime_type="application/json",
    )
    try:
        resp = client.models.generate_content(
            model=model or DOCUMENT_MODEL, contents=contents, config=config
        )
        raw = (getattr(resp, "text", "") or "").strip()
        blob = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw).strip()
        data = __import__("json").loads(blob)
        verdict = str(data.get("verdict") or "unknown").lower()
        if verdict not in ("ready", "fix_needed", "unknown"):
            verdict = "unknown"
        issues = data.get("issues") if isinstance(data.get("issues"), list) else []
        return {
            "verdict": verdict,
            "issues": issues[:8],
            "fix_brief": str(data.get("fix_brief") or "")[:800],
        }
    except Exception:  # noqa: BLE001 — QA must never break the turn
        return {"verdict": "unknown", "issues": [], "fix_brief": ""}


def vision_fix_instruction(issues: List[Dict[str, Any]], fix_brief: str) -> str:
    """Turn the VLM's findings into the rewrite instruction the author gets."""
    lines: List[str] = []
    for i, issue in enumerate(issues or [], 1):
        where = str(issue.get("where") or "").strip()
        problem = str(issue.get("problem") or "").strip()
        page = issue.get("page")
        loc = f" (page {page})" if page else ""
        if problem:
            lines.append(f"{i}.{loc} {where + ': ' if where else ''}{problem}")
    brief = (fix_brief or "").strip()
    head = (
        "VISION QA caught visual defects in the document you just wrote. "
        "Rewrite the COMPLETE HTML fixing every one of them:"
    )
    return head + ("\n" + "\n".join(lines) if lines else "") + (f"\n\nSummary: {brief}" if brief else "")


__all__ = [
    "DOCUMENT_MODEL",
    "MAX_VERSIONS",
    "ARTIFACT_TAG_RE",
    "analyze_render",
    "append_version",
    "author_document",
    "compact_view",
    "count_pages",
    "document_title",
    "extract_artifacts",
    "extract_guided_onboarding",
    "extract_show_templates",
    "extract_status_pops",
    "strip_guided_blocks",
    "looks_like_html",
    "new_document_artifact",
    "next_doc_id",
    "sanitize_document_html",
    "select_version",
    "skeleton_view",
    "strip_artifact_tags",
    "visible_text",
    "vision_fix_instruction",
]
