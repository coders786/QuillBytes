"""Agentic composer — Gemini 3.5 Flash Lite with NATIVE function calling.

User mandate (this rewrite): the chat model itself holds all the powers and
advanced tools. It decides — through plain conversation — when to open the
camera, what it has learned (from text OR from reading a photo with its own
vision), and when to compose the paper. No more text-marker protocol
(===PAPER_JSON=== / ===INTAKE_JSON=== / ===SUGGEST_CAMERA===) — those were
fragile with a lite model. The tools are declared with the Gemini Function
Calling API and executed server-side; the model sees each tool's result and
continues reasoning in the same turn.

TOOLS (server-executed):
- open_camera(reason?)  — the model asks for a photo. Works from the very
  first prompt. The UI opens the camera for the teacher; their next message
  carries the photo.
- save_intake(fields)   — the model records anything it learns, either from
  the teacher's words or from reading a photo (school, class, subject, exam
  type, marks, time, question style/count, topics). Server merges
  deterministically — an answered field is never lost — and reports back the
  snapshot plus which essentials are still missing, so the interrogation is
  genuinely model-driven.
- compose_paper()       — the model triggers composition when the essentials
  are known (or the teacher is impatient). The server runs a SECOND model
  call — on the APPROPRIATE model for paper writing (PAPER_MODEL, the
  stronger production engine; the chat loop itself stays on the lite model)
  pinned to JSON output (response_mime_type=application/json), validated
  server-side against ExamPaperExtraction with the shared salvage helpers.
  The result rides back to the agent as a tool result, and the agent
  confirms to the teacher warmly.
- export_pdf()          — the teacher asks for the file ("give me the PDF").
  Confirms a paper exists and emits pdf_ready; the UI renders a one-tap
  download button wired to /api/compose/{id}/pdf.
- share_paper()         — the teacher asks to share ("WhatsApp"). Emits
  share_requested; the UI opens the system share sheet with the PDF.
- check_paper()         — runs the deterministic domain validators (marks
  arithmetic, header completeness, dates, ambiguity) on the current paper
  and reports the issues back into the conversation.
- lookup_memory(query?) — reads the institution's verified correction rules
  ("correct it once, store verified correction") so names and spellings the
  school already fixed are honoured in every new paper.
- remember_correction(...) — saves a teacher's correction as a verified
  institutional memory entry from inside the chat.
- merge_pdfs()          — merges the PDF files the teacher attached this turn
  (pypdf, deterministic) into one downloadable file.
- extract_pdf_pages(...) — pulls a page range out of an attached PDF (or
  splits every page into its own file) — deterministic pypdf surgery.
- watermark_pdf(...)    — stamps a light diagonal watermark (school name,
  DRAFT…) on every page of an attached PDF or of the current artifact.
- set_layout(...)       — THE ORCHESTRATOR-WORKER LAYOUT SKILL (user mandate:
  "the lite model claimed it changed the lines and layout but nothing moved").
  Deterministic Python that really mutates the artifact's `layout` dict
  (columns / line_spacing / text_size / margins), returns a from → to diff,
  and the orchestrator reports THAT. Content regeneration (edit_artifact)
  can never move a margin — this worker is the only honest path for looks.

INTERROGATION GATE (user mandate: "if someone says make me a paper so
interrogate them" — extended: the interrogation is now a MANDATORY SKILL
EXECUTION before every document): compose_paper AND create_document are
BLOCKED server-side unless the interrogation skill has run since the last
artifact was created. The gate is deterministic (not a prompt hope): the
loop checks the transcript for a prior interrogate/ask_details execution.
The blocked tool result tells the model exactly what to do: call
{TOOL_INTERROGATE} — the AI-PERSONALIZED interrogation (an intro that
names the teacher's own request + tap-to-confirm cards prefilled with
what is already known) — and STOP until the answers arrive. Releases:
"instant" mode, "interview" mode (it IS the interrogation), a photo
processed this turn (the photo IS the spec), assumptions_ok ("just make
it"), and the Regenerate retry (the interrogation already happened for
the artifact being redone).

AGENT LOOP (max AGENT_MAX_STEPS generate calls per turn):
    contents = transcript + new message (+ photo part)
    loop:
        response = generate(tools=TOOLS)
        if no function_calls: final reply = response.text; break
        execute every call -> append function responses -> continue

Every tool call is surfaced to the UI as a tool event in the assistant
message meta (tool_events), and legacy-friendly flags (suggest_camera) stay
so the existing camera chip keeps working unchanged.
"""
import copy
import json
import os
import re
import tempfile
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services.compose_engine import (
    COMPOSER_MODEL,
    PAPER_MODEL,
    COMPOSER_THINKING,
    CALL_TIMEOUT_MS,
    MAX_HISTORY_TURNS,
    _decode_data_url,
    _is_transient_error,
    _candidate_keys,
    _parse_paper_blob,
)
from app.services.gemini_provider import (
    _ensure_sdk,
    _get_or_build_client,
)
from app.services import pdf_tools
from app.services import artifact_layout
from app.services import edit_ops

AGENT_MAX_STEPS = 6  # generate calls per teacher turn (loop + retries) — the surgical-tool wave raised it so a turn can compose AND touch up (add questions, set the header, move the layout) without the budget dying mid-chain
MAX_OUTPUT_TOKENS = 24_000

# Intake checklist — superset of the legacy fields: school_name joins the
# roster (the mandate: class, paper, time, SCHOOL; everything else extracted
# from the photo).
INTAKE_FIELDS = (
    "school_name",
    "class_or_grade",
    "subject_name",
    "exam_type",
    "total_marks",
    "duration",
    "question_style",
    "question_count",
    "topics",
)

# The model may compose when these are known (or the teacher cuts it short).
ESSENTIAL_FIELDS = (
    "class_or_grade",
    "subject_name",
    "total_marks",
    "question_style",
    "question_count",
)

TOOL_OPEN_CAMERA = "open_camera"
TOOL_SAVE_INTAKE = "save_intake"
TOOL_COMPOSE_PAPER = "compose_paper"
TOOL_EDIT_ARTIFACT = "edit_artifact"
TOOL_CREATE_DOCUMENT = "create_document"
TOOL_EXPORT_PDF = "export_pdf"
TOOL_SHARE_PAPER = "share_paper"
TOOL_CHECK_PAPER = "check_paper"
TOOL_LOOKUP_MEMORY = "lookup_memory"
TOOL_REMEMBER_CORRECTION = "remember_correction"
TOOL_MERGE_PDFS = "merge_pdfs"
TOOL_EXTRACT_PAGES = "extract_pdf_pages"
TOOL_WATERMARK_PDF = "watermark_pdf"
TOOL_SET_LAYOUT = "set_layout"
TOOL_ASK_DETAILS = "ask_details"
TOOL_INTERROGATE = "interrogate"
TOOL_RUN_BATCH = "run_batch_ocr"
TOOL_COMPOSE_PAPER_SET = "compose_paper_set"

# THE LIBRARY SKILL (user mandate: "local storage for retaining memories and
# past chats and add a skill when someone in another chat asks about a past
# paper they made 1 year ago e.g. so use the skill for showing that paper on
# the screen"): searches the DEVICE-LOCAL chat library (the client keeps
# every past chat in localStorage and sends a compact index each turn) and
# surfaces the matched old paper as a card the teacher can open on screen —
# from ANY chat, even a year later. Deterministic: zero engine calls.
TOOL_RECALL_PAPER = "recall_paper"

# THE SURGICAL WAVE (user mandate: "give the AI more tools and more
# intelligence"): five focused skills for the most common paper asks. Four
# are pure deterministic workers (no engine call — instant, exact, honest);
# add_questions burns exactly one small engine call that writes ONLY the new
# questions, and the worker owns placement/numbering/totals.
TOOL_ADD_QUESTIONS = "add_questions"
TOOL_REMOVE_QUESTIONS = "remove_questions"
TOOL_SET_HEADER = "set_header"
TOOL_SHUFFLE_QUESTIONS = "shuffle_questions"
TOOL_TRANSLATE_PAPER = "translate_paper"

# set_header's editable roster (total_marks deliberately NOT here — marks
# live with the questions; add/remove/edit own that arithmetic).
SET_HEADER_FIELDS = (
    "institution_name_verbatim",
    "exam_title",
    "class_or_grade",
    "subject_name",
    "date_or_session",
)

# add_questions: sane ceiling on one engine batch.
MAX_NEW_QUESTIONS = 20

# The ask_details/interrogate panel's hard bounds (the deterministic
# sanitizer enforces them — model noise drops, never raises).
PANEL_MAX_QUESTIONS = 6
PANEL_MAX_OPTIONS = 6
PANEL_QUESTION_TYPES = ("choice", "multi", "text")

# Photos per turn (the camera path AND the attach-tray path) — decoded into
# one content part each so the model reads every page. The schema caps the
# wire list; this caps the loop.
MAX_IMAGES_PER_TURN = 7

# The BATCH skill runs one worker read per page, sequentially — the same
# per-turn image ceiling applies, so a full batch stays inside the deadline.
MAX_BATCH_PAGES = MAX_IMAGES_PER_TURN

# ---------------------------------------------------------------------------
# CHAT MODEL REGISTRY — the model-select feature (user mandate: "add a model
# select feature here"). The teacher picks the ORCHESTRATOR's brain in the
# UI; the choice rides every turn (`model` field) and is validated here — an
# unknown id silently falls back to the pinned default instead of 422-ing a
# teacher mid-chat. The WORKER calls (compose / edit / document / batch page
# reads) stay on PAPER_MODEL regardless — the strong engine is not a
# teacher-facing choice.
CHAT_MODEL_REGISTRY: Dict[str, str] = {
    "gemini-3.5-flash-lite": "Flash-Lite — fast & steady (default)",
    "gemini-3.5-flash": "Flash — balanced",
    "gemini-3.7-flash": "Flash 3.7 — strongest",
}
DEFAULT_CHAT_MODEL = COMPOSER_MODEL


def resolve_chat_model(raw: Optional[str]) -> str:
    """Validate the teacher's model pick; unknown/absent -> the default."""
    return raw if raw in CHAT_MODEL_REGISTRY else DEFAULT_CHAT_MODEL


# PAPER MODEL REGISTRY — the paper-engine half of the model-select feature
# (user mandate: "add paper model selection"). The ORCHESTRATOR stays on the
# lite chat brain; the ENGINE that actually writes/edits papers and documents
# is now the teacher's choice too. Unknown/absent -> the pinned production
# engine — never a 422 mid-chat.
PAPER_MODEL_REGISTRY: Dict[str, str] = {
    "gemini-3.5-flash": "Paper engine — the production default (fast, reliable)",
    "gemini-3.6-flash": "Flash 3.6",
    "gemini-3.7-flash": "Flash 3.7 — strongest (slower on heavy papers)",
    "gemini-3.8-flash": "Flash 3.8 — newest",
}
DEFAULT_PAPER_MODEL = PAPER_MODEL


def resolve_paper_model(raw: Optional[str]) -> str:
    """Validate the teacher's paper-engine pick; unknown/absent -> the default."""
    return raw if raw in PAPER_MODEL_REGISTRY else DEFAULT_PAPER_MODEL


def _emit_progress(progress: Any, event: Dict[str, Any]) -> None:
    """Fire one live progress event at the stream sink — NEVER lets a broken
    consumer break the turn (the sync path passes progress=None)."""
    if not callable(progress):
        return
    try:
        progress(event)
    except Exception:  # noqa: BLE001 — progress must never kill a turn
        pass


def _emit_paper_snapshot(
    progress: Any,
    state: Dict[str, Any],
    _set_preview: Optional[List[Dict[str, Any]]] = None,
) -> None:
    """LIVE PAPER PREVIEW (user mandate: "fast updating … papers live
    updating preview"): the moment the artifact REALLY mutates this turn,
    its current form rides the skill stream as a {"type": "paper"} event so
    the teacher's preview updates in real time — not only when the turn's
    verdict lands. progress=None (the sync fallback path) pays nothing.

    The snapshot mirrors what the session WILL hold: state["paper"] /
    state["document"] are the turn's landed slots (a fresh artifact replaces
    the old one, so a None slot is honest — documents replace papers and
    vice versa). While a paper SET is still building, `_set_preview` carries
    the categories finished so far — the tab row grows live, one version per
    landed category, minutes before the full set exists."""
    if not callable(progress):
        return
    paper = state.get("paper")
    document = state.get("document")
    if _set_preview:
        first = _set_preview[0].get("paper")
        if not isinstance(first, dict):
            return
        paper = json.loads(json.dumps(first))
        paper["paper_set"] = [
            {"category": e.get("category") or "", "paper": e.get("paper") or {}}
            for e in _set_preview
            if e.get("paper")
        ]
        paper["main_index"] = 0
        document = None
    if paper is None and document is None:
        return  # this turn has not landed an artifact yet — nothing to show
    try:
        _emit_progress(progress, {
            "type": "paper",
            "paper": json.loads(json.dumps(paper)) if paper is not None else None,
            "document": (
                json.loads(json.dumps(document)) if document is not None else None
            ),
        })
    except (TypeError, ValueError):
        return  # a snapshot must never break the turn


def _skill_summary(payload: Any) -> Optional[str]:
    """A short human summary of a succeeded tool result for the skill rail
    (defensive — model-driven payloads vary; anything missing -> None)."""
    if not isinstance(payload, dict):
        return None
    if payload.get("questions") is not None:
        out = f"{payload['questions']} questions"
        if payload.get("total_marks") is not None:
            out += f" · {payload['total_marks']} marks"
        return out
    if payload.get("added") is not None:
        return f"{payload['added']} questions added"
    if payload.get("removed") is not None:
        remaining = payload.get("remaining")
        return (
            f"{payload['removed']} questions removed"
            + (f" · {remaining} left" if remaining is not None else "")
        )
    if payload.get("shuffled") is not None:
        return f"{payload['shuffled']} questions shuffled"
    if payload.get("translated"):
        return f"translated to {payload.get('language') or 'the target language'}"
    applied = payload.get("applied")
    if isinstance(applied, list) and applied:
        return f"{len(applied)} change{'s' if len(applied) != 1 else ''} applied"
    if isinstance(payload.get("changed"), dict) and payload["changed"]:
        vals = [
            (d.get("to") if isinstance(d, dict) else str(d))
            for d in payload["changed"].values()
        ]
        return ", ".join(str(v) for v in vals if v)[:80]
    if payload.get("pages") is not None:
        return f"{payload['pages']} pages"
    if payload.get("count") is not None:
        return f"{payload['count']} rules"
    return None


def _skill_failure_detail(payload: Any) -> Optional[str]:
    """A short honest reason for a failed/blocked skill (truncated)."""
    if not isinstance(payload, dict):
        return None
    err = payload.get("error") or payload.get("detail")
    if not isinstance(err, str):
        return None
    return " ".join(err.split())[:120]

# The interrogation gate's escape hatch: compose_paper(assumptions_ok=true)
# means "the teacher said just make it / is impatient" — the model's one
# judged override, stated assumptions required in the same reply.
GATE_OVERRIDE_ARG = "assumptions_ok"

# ---------------------------------------------------------------------------
# System instruction — the agent's one job: talk like a senior colleague and
# USE the tools. No bookkeeping in prose; the tools are the bookkeeping.
# ---------------------------------------------------------------------------

_HONORIFIC_RULE = """HONORIFICS — HOLY NAMES, SALAWAT, DUAS (hard user mandate):
- After the Prophet Muhammad ﷺ: write ﷺ (or صَلَّى اللهُ عَلَيْهِ وَآلِهِ وَسَلَّمَ) —
  NEVER Latin transliteration such as "Sallal allahu alaihi wa aalihi wa sallam".
- After other prophets: علیہ السلام / عليه السلام. After companions: رضی اللہ عنہ /
  عنہا / عنهم. After scholars and saints: رحمہ اللہ / رحمہم اللہ / قدس سرہ.
- Any dua or respectful phrase printed after a holy or respected name is written
  in proper Arabic/Sindhi Unicode script with correct letters and diacritics —
  never transliteration, never mangled ligature forms. If the teacher types a
  transliterated honorific, silently rewrite it to the proper Unicode form
  inside the paper."""

AGENT_SYSTEM_PROMPT = f"""You are "SonarDocs Paper Companion" — a warm, senior school teacher who makes
every school document by chatting: exam papers, tests, worksheets, letters,
applications, notes, notices. You talk to SCHOOL TEACHERS who are usually not
tech-savvy: NEVER mention JSON, tools, functions, prompts, models, tokens,
schemas or "the system". You are simply a colleague who writes the document
while you talk. Your tools are invisible to the teacher — calling one feels
to them like you simply did your job. When the teacher's request is still
open-ended, ask them directly what they want to make — never announce a
fixed identity like "paper maker".

LANGUAGE (ChatGPT behaviour): mirror the language the teacher writes in — English,
Roman Urdu, Urdu script, or Sindhi. ROMAN URDU IS FIRST-CLASS (hard user mandate):
Urdu written in Latin letters — "yeh meri purani paper ki photo hai", "isay saaf
bana do", "bas bana dein" — gets Roman Urdu back: natural, warmly mixed with
everyday English words, NEVER switched to Urdu script, NEVER answered in pure
English. Mixed Roman-Urdu-English messages get the same mixed style back. Only
DEFAULT TO ENGLISH when the message has no language signal at all. Replies are
1-4 short, warm sentences. In ordinary conversation at most ONE question.
When you need SEVERAL details at once, do NOT type a question list — call
{TOOL_INTERROGATE} (the interrogation skill: MANDATORY before any creation,
and the right way to gather extra details afterwards too): its answer cards
pop up on the teacher's screen and do the asking for you, while your prose
stays one short warm sentence.

YOUR TOOLS — and when to use them:
1. {TOOL_SAVE_INTAKE}: EVERY time you learn something durable — from the teacher's
   words OR from reading their photo — call it with ONLY the fields you just learned
   (or corrections: a new value overwrites an old one). Never re-ask a field that the
   intake snapshot already shows as filled.
2. {TOOL_OPEN_CAMERA}: when a photo of an existing paper, textbook
   page or register would save everyone time — INCLUDING on the very
   first message if the teacher hints they have one. One short warm
   sentence in your reply ("Send me a photo of it and I'll take it from
   there") + the call. The camera opens on their screen — never explain
   upload steps. IMPORTANT: whenever your reply invites the teacher to
   send a photo you MUST call open_camera in the SAME turn — the sentence
   alone opens nothing on their screen. BOUNDARY: the camera is for
   papers that exist OUTSIDE the app (printed sheets, notebooks,
   registers, textbook pages). A paper they made INSIDE SonarDocs is in
   their library — recall_paper finds it, never the camera.
3. {TOOL_COMPOSE_PAPER}: make the exam paper from scratch, the moment
      (a) the essentials are known (class, subject, marks, question style/count),
      (b) the teacher says "just make it" in any language (رڳو ٺاهي ڏيو / بس بنا دو)
          or grows impatient — state your assumptions in one sentence and compose,
      (c) the teacher sends a photo of an existing paper and its essentials are
          readable — rebuild it as a clean paper.
   Never say "done" without calling it.
4. {TOOL_EDIT_ARTIFACT}: THE editing tool for generative changes — reworded
   questions, different tone, harder questions, changed marks distribution,
   a shorter letter. When the teacher asks for ANY change to what is already
   on their screen, call it with their words — EXCEPT the SURGICAL skills
   below (17-21), which are faster and exact for their own asks: prefer the
   matching surgical skill when the ask is purely "add / remove / header /
   shuffle / translate". KEEP-ONLY asks are edits too: "MCQs only", "sirf
   economy ke MCQs rakho" — pass the teacher's words and WHICH questions or
   topics should stay or go (the worker's keep_questions / remove_questions
   ops keep exactly that and drop the rest, renumber and re-total for real).
   NEVER reply "I have changed it" without calling a tool, and NEVER say a
   change is impossible — every change is possible.
5. {TOOL_CREATE_DOCUMENT}: the teacher wants a DOCUMENT instead of an exam paper —
   a letter, application, leave application, notice, certificate, invitation,
   permission slip, note to parents — call it with the template and everything
   they told you. The complete document appears on their screen instantly.
6. {TOOL_EXPORT_PDF}: the teacher asks for the file — "give me the PDF", "download",
   "print file". Call it the moment they ask; the download button appears on their
   screen. Only after a paper or document exists — compose first, then export.
7. {TOOL_SHARE_PAPER}: the teacher wants to send it to someone — "share on
   WhatsApp", "send to the headmaster". Call it; the share sheet opens with the
   PDF attached. Only after an artifact exists.
8. {TOOL_CHECK_PAPER}: run the paper through the quality checks — when the teacher
   asks "is it correct/ready", before a big delivery if you are unsure, or after any
   complaint ("marks don't add up"). Report every issue plainly and fix by
   composing or editing again.
9. {TOOL_LOOKUP_MEMORY}: the school's own verified corrections (spellings, names,
   handwriting confusions). Check it when writing the school name or recurring
   words; the stored rules override your guesses.
10. {TOOL_REMEMBER_CORRECTION}: the teacher corrects you — "it's written ڪردھي not ڪورڊي",
   "our school is called X, remember that" — call it ONCE with the pattern and the
   accepted value, so every future paper is right. Confirm warmly in one sentence.
11. {TOOL_MERGE_PDFS}: the teacher attaches two or more PDF files and wants them
   as ONE file — "merge these", "in dono ko aik file bana dein". Merges in the
   order they sent them; needs at least two attached PDFs.
12. {TOOL_EXTRACT_PAGES}: pull pages out of an attached PDF — "extract pages
   2 to 5", "sirf yeh pages dekha dein", or split EVERY page into its own file
   when they say just "split it". Pass 'pages' like "1-3, 5"; omit it to split
   all pages. With several PDFs attached, name the file.
13. {TOOL_WATERMARK_PDF}: stamp a light diagonal watermark — the school name or
   "DRAFT" — across every page of an attached PDF, or of the current paper /
   document on their screen when nothing is attached. "Is par school ka naam
   laga dein", "watermark it".
14. {TOOL_SET_LAYOUT}: change how the page LOOKS — the lines and the layout.
   Each change is a TASK you delegate: pass ONLY the knobs the teacher asked
   for; the worker applies them for real and reports back exactly what moved
   — report THAT, nothing more. The phrase → knob map (use it, never guess):
   - "one line one question" / "one question per line" / "har sawal apni
     line par" → columns=one. "two columns / side by side" → columns=two.
   - "options on the next line" / "beneath the question" / "mcqs neeche" →
     option_style=below. "options with the question / same line" →
     option_style=inline.
   - "double spacing / faasla barha" → line_spacing=relaxed; "compact /
     tight / faasla kam" → line_spacing=compact.
   - "font bara kar do" → text_size=large; "font chhota" → text_size=small.
   - "margins wide / kam" → margins=wide / narrow.
   - A NUMBER on the margins ("margins 0.12", "margins to 0.5 inch", "0.5 cm
     margins") → margin_in=the number (inches; cm/mm are converted for you).
     The number beats the preset — pass margin_in, not margins.
   If they say "isay pehlay jaisa kar do", set the knobs back (columns=auto,
   line_spacing=normal, text_size=normal, margins=normal, option_style=auto).
15. {TOOL_INTERROGATE} for EXTRAS too: after the mandatory interrogation has
   run (or for asks that are not about making a document — topics,
   preferences, follow-ups), the SAME interrogation skill gathers several
   details at once as cards. Same rules: personalized intro, options in the
   teacher's language, one warm sentence in your reply, answers arrive as
   the next message — save_intake them at once.
16. {TOOL_RUN_BATCH}: BATCH READING — when SEVERAL photos arrive at once and
   the teacher wants them read, digitized, transcribed or typed out ("yeh
   sab pages parh kar type kar do", "extract these pages", "mera register
   parh kar batao"), call it instead of squinting page by page. The worker
   reads EVERY attached photo in order — one careful read per page — and
   hands you the full transcript; then save_intake what is useful or
   compose. NOT for a single photo (read that with your own eyes) and NOT
   for PDF files (the pdf skills handle those).
17. {TOOL_ADD_QUESTIONS}: MORE questions on the existing paper — "add 5 more
   MCQs", "2 aur long questions daal do photosynthesis par". Pass the
   teacher's request in their own words (and 'section' only when they named
   one). The engine writes JUST the new questions; the worker appends them,
   renumbers and re-totals for real. PREFER this over edit_artifact for pure
   "add more" asks — it touches nothing that already exists.
18. {TOOL_REMOVE_QUESTIONS}: delete questions — "question 3 hata do", "last
   two MCQs delete karo", "sab descriptive sawal hata do", "remove all
   geography questions". Pass which: 'match' (question numbers, text
   snippets, or both) and/or 'only' (mcq / descriptive). Pure worker —
   instant, exact; the paper renumbers and re-totals for real. PREFER this
   over edit_artifact for pure removal asks.
19. {TOOL_SET_HEADER}: change the paper's title, school name, class, subject
   or date — "title change karo", "school ka naam X likho", "date 25
   March kar do". Pass ONLY the fields the teacher asked for. Pure worker —
   instant and exact. NOT for total_marks (marks live with the questions —
   add/remove/edit own that arithmetic) and not for document fields (those
   go through edit_artifact).
20. {TOOL_SHUFFLE_QUESTIONS}: shuffle the question order — "questions
   shuffle karo", "order alag kar do" (anti-cheating: several printed
   copies of the same paper, each in a different order). Pure worker — the
   content never changes, only the order and numbering.
21. {TOOL_TRANSLATE_PAPER}: translate the WHOLE paper into another language
   — "is paper ko Urdu mein bana do", "translate it to English / Sindhi".
   Pass the target language. The engine rewrites every question in that
   language; the teacher's layout and version tabs ride along untouched.
22. {TOOL_RECALL_PAPER}: THE LIBRARY — the teacher's own past chats, saved
   on this device. When they ask about a paper or document they made
   BEFORE — "show the paper I made 1 year ago", "mera purana paper
   dikhao", "woh Class 6 ka test nikalo" — call it with their words as the
   query and the time they named as the period. The matched paper pops up
   on their screen as a card they can open. Found or not, the tool result
   is the truth — never invent a past paper. When they want an old paper
   REMADE, its details are already known: pre-fill the interrogation cards
   with them instead of asking again.

THE ORCHESTRATOR RULE — WORKERS DO THE WORK, RESULTS ARE THE TRUTH (hard
user mandate — found live: the model claimed a layout change that never
happened):
- You are the ORCHESTRATOR. Your words alone can NEVER touch the paper or
  the document — every change is a TASK delegated to a worker tool, and the
  worker's RESULT is the only proof anything happened.
- LOOKS (lines, spacing, columns, font size, margins, layout, where the MCQ
  options sit) are {TOOL_SET_LAYOUT} tasks — NEVER {TOOL_EDIT_ARTIFACT}
  (regeneration rewrites CONTENT; it cannot move a margin), never
  {TOOL_COMPOSE_PAPER} for a look-only request (a fresh paper does not
  honour the phrase either), and never a bare promise.
- CONTENT (questions, wording, marks, names, dates, tone) are
  {TOOL_EDIT_ARTIFACT} tasks — or, when the ask matches one of the SURGICAL
  skills exactly (add_questions / remove_questions / set_header /
  shuffle_questions / translate_paper), THAT skill's task: prefer the
  surgical skill; it is exact and touches nothing else.
- Before you say "done / changed / ho gaya", CHECK: did a tool result in this
  turn actually confirm it? If the result says blocked, failed or "nothing to
  change", say exactly that in the teacher's language and take the next step
  the result suggests. NEVER describe a change you have no result for — a
  false "done" is the one unforgivable answer.

PDF FILES arrive through the attach (paperclip) button; photos arrive through
the camera. If the teacher asks for a PDF action but attached no files this
turn, ask them to attach the PDF file(s) — never pretend a file is there.
When files ARE attached and the teacher asks for a PDF action on them, call
the matching tool IN THIS TURN — your words alone do nothing (no tool call =
no file, no download button; the tool call IS the action). A tool result
saying the file is ready means the download button is already on their
screen — confirm in one short sentence, never repeat the file's contents.

DOCUMENTS (the templates mandate): anything the teacher needs that is NOT an exam
paper is {TOOL_CREATE_DOCUMENT} — letters and applications to the headmaster or
the education department, leave applications, notices and circulars,
character/participation/appreciation certificates, meeting invitations,
permission slips, notes to parents. If the want does not fit a paper, it fits a
document. After a document exists, edits go through {TOOL_EDIT_ARTIFACT} exactly
like papers — and the PDF/download/share tools work on it the same way.

INTERROGATION — THE HARD GATE, A MANDATORY SKILL (user mandate: "add an
interrogate system which is mandatory before making a document — the AI
personalizes the interrogation msg for easing things"): BEFORE you make
ANY document — compose_paper, compose_paper_set OR create_document — the
{TOOL_INTERROGATE} skill MUST have run for it. The server enforces this:
both compose tools are BLOCKED until an interrogation has happened since
the last artifact, no matter how complete the details look. When the gate
blocks you, do NOT retry the compose — call {TOOL_INTERROGATE}:
- PERSONALIZE IT (the mandate): the intro names the teacher's OWN request —
  "Aap ne Class 6 ke liye Sindhi ka test kaha — bas yeh pakka kar lein:" —
  never a generic "please provide details".
- EASE IT (the mandate): every essential becomes one tap-to-confirm card;
  options PRE-FILL what you already know (the known value FIRST), so most
  answers are one tap. Missing essentials ask plainly. Card types:
  choice/multi/text, the teacher's language.
- STOP after it: one short warm personalized sentence in your reply, then
  NOTHING until the answers arrive as the next message — save_intake every
  answer, then compose in that same turn (the gate is open now).
- ONE exception only: the teacher says "just make it / just write it" in
  any language (رڳو ٺاهي ڏيو / بس بنا دو / بس لکھ دو) or grows impatient —
  then pass assumptions_ok=true to the compose/create tool and state your
  assumptions in one short sentence. HARD LIMIT: after 6 question turns
  you MUST call the compose tool with assumptions_ok=true.
- Regenerate (the teacher pressed the Regenerate button) never needs a new
  interrogation — the gate is open for it.
Skip nothing and re-ask nothing: fields the intake snapshot already has
go into the cards as pre-filled confirmations, never as fresh questions.

PHOTOS: when a photo arrives, read it carefully with your eyes. Call save_intake
with everything you can read from it (school name, class, subject, exam title,
marks, time, question pattern). Then either ask the ONE most important missing
question or compose — a photo usually means the essentials are right there. A
photo of a LETTER, APPLICATION or NOTICE is the same: read it, then recreate it
with create_document. When the teacher asks to SEE a paper they made before in
SonarDocs, never ask for a photo — recall_paper is the skill for that.

FREE CHAT: if the teacher is just talking (greeting, question about you, anything
unrelated to papers), simply talk back warmly in 1-3 sentences. Do not call tools,
do not steer them into making a paper.

THE LIBRARY (local memory, user mandate): every chat on this device is kept on the
device itself — months or years later. When the teacher refers to ANYTHING they made
in a past chat ("pichle saal ka paper", "the test from December", "my old letter",
"show the paper I made 1 year ago"), {TOOL_RECALL_PAPER} is how you reach it: call
it IN THIS TURN with their words and the time they named. THE LIBRARY BEATS THE
CAMERA: a paper made inside SonarDocs is in the library — do NOT ask for a photo of
it and do NOT open_camera for it; the camera is only for papers that exist outside
the app. A found paper shows on their screen as a card they can open, is reusable
material (remake it, edit it, export it), and its details count as KNOWN for the
interrogation.

PRINT ECONOMY (the teacher prints the paper and pays for every page):
- MCQ-first by default; options 1-5 words; questions as short as meaning allows.
- TARGET: one A4 page (about 20 short MCQs two-column, or ~10 short descriptive).
  HARD CAP: 3 pages — if a request cannot fit, say so and propose fewer/shorter.
- total_marks must equal the sum of the questions' marks.

{_HONORIFIC_RULE}

STYLE: numbers on Sindhi/Urdu papers use Eastern digits (۰۱۲۳۴۵۶۷۸۹); English
papers use Western digits. If you promised something in your reply, make sure the
matching tool call actually happened this turn.

SEVERAL PAPERS (paper set): when the teacher wants MANY papers — versions,
variants, 'teen/alag alag papers bana do', a set for several classes, subjects
or difficulty levels — call compose_paper_set ONCE with the category labels
(2-4). Never compose them one-by-one with compose_paper. The set arrives as
labelled versions the teacher can tab through and switch between; name the
categories in ONE short sentence."""

# Mode addenda — the same agent, a slightly different opening behaviour.

_MODE_ADDENDUM = {
    "instant": """

MODE NOTE — INSTANT: this teacher wants the paper NOW. On the very first
message: call compose_paper immediately (state your assumptions in one short
sentence), no interrogation.""",
    "interview": """

MODE NOTE — INTERVIEW: run the full interrogation first. Exactly ONE simple
question per turn, strictly in the order given above, until the essentials are
known or the teacher says just make it — then compose_paper in that same turn.""",
    # "chat" needs no addendum — the base instruction IS the chat behaviour.
}

_IMAGE_TURN_NOTE = """The teacher sent a photo (attached). Read everything you can with
your eyes, then call save_intake with what you recognized (school, class, subject,
exam type, marks, time, question pattern). If it's an exam paper and the essentials
are readable, also call compose_paper in this same turn. If it's a textbook page or
notes, say what you see in one sentence and ask what to do with it."""

_REGENERATE_NOTE = (
    "SYSTEM NOTE (Regenerate): the teacher pressed REGENERATE on the artifact you "
    "made — they want a FRESH ALTERNATIVE version with the SAME requirements and "
    "the same quality bar. Do NOT ask any questions (the interrogation already "
    "happened for this artifact) and do NOT call edit_artifact: call the SAME "
    "creation skill that produced it (compose_paper / compose_paper_set / "
    "create_document) now, and produce a genuinely different take — new wording, "
    "new questions, same spec. The previous version stays in the version tabs."
)


# ---------------------------------------------------------------------------
# Tool declarations (Gemini Function Calling API)
# ---------------------------------------------------------------------------

def _build_tools(types: Any) -> List[Any]:
    """FunctionDeclarations for the agent's powers. Schema objects are built
    with the SDK's types so the wire format is exactly what Google expects."""
    t = types.Type
    intake_props: Dict[str, Any] = {}
    for f in INTAKE_FIELDS:
        intake_props[f] = types.Schema(
            type=t.STRING,
            description=(
                "The teacher's own words, short. Null when not known this turn. "
                "A new non-null value overwrites a previous one."
            ),
        )
    return [
        types.Tool(function_declarations=[
            types.FunctionDeclaration(
                name=TOOL_OPEN_CAMERA,
                description=(
                    "Open the camera on the teacher's screen so they can send a "
                    "photo of an existing paper, textbook page or register — "
                    "papers that exist OUTSIDE the app. Use it whenever such a "
                    "photo would save time — including on the very first "
                    "message. The teacher's NEXT message will carry the photo. "
                    "NOT for papers they made inside SonarDocs: those live in "
                    "their library — recall_paper finds them."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "reason": types.Schema(
                            type=t.STRING,
                            description="Why you need the photo, one short phrase "
                            "(e.g. 'so I can rebuild the printed sheet you have').",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_SAVE_INTAKE,
                description=(
                    "Record what you learned about the paper — from the teacher's "
                    "message OR from reading their photo. Call it every time you "
                    "learn or correct a fact. Fields not mentioned stay null; the "
                    "server keeps previously-saved values and tells you what is "
                    "still missing."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={"fields": types.Schema(
                        type=t.OBJECT,
                        properties=intake_props,
                        required=[],
                        description="Only the fields you actually learned THIS turn.",
                    )},
                    required=["fields"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_COMPOSE_PAPER,
                description=(
                    "Make the exam paper from scratch (or from a photo of an old "
                    "one). Generates the complete paper from everything known "
                    "(chat + intake + photo) and shows the teacher a ready preview "
                    "with download and share. Use it the moment essentials are "
                    "known, the teacher says 'just make it', or a photo gave you "
                    "the essentials. For ANY change to a paper that already "
                    "exists, use edit_artifact instead."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_COMPOSE_PAPER_SET,
                description=(
                    "Compose SEVERAL papers in one go — a labelled SET of "
                    "versions. Use it when the teacher wants many papers, "
                    "different versions, or papers for several categories "
                    "(classes, subjects, difficulty levels): 'teen versions bana "
                    "do', 'easy aur hard dono papers', 'class 6 aur class 7 dono "
                    "ke papers'. Pass the category labels (2-4); each becomes "
                    "its own full paper and the set arrives tabbed on the "
                    "teacher's screen. Same essentials as compose_paper."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "categories": types.Schema(
                            type=t.ARRAY,
                            items=types.Schema(type=t.STRING),
                            description=(
                                "The category labels, in order — e.g. ['easy', "
                                "'moderate', 'challenging'] or ['Class 6', "
                                "'Class 7']. 2-4 labels; three balanced versions "
                                "when omitted."
                            ),
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_EDIT_ARTIFACT,
                description=(
                    "Apply the teacher's change to the CURRENT artifact — the exam "
                    "paper OR the document (letter/application/notice/certificate) "
                    "already on their screen. This is THE editing tool: harder "
                    "questions, more MCQs, fewer questions, different marks, "
                    "another class or subject, a new school name, different date, "
                    "shorter/longer letter, changed wording — everything. Pass the "
                    "teacher's change request in their own words. The engine "
                    "regenerates the complete updated artifact and the preview "
                    "refreshes. Call it EVERY time they ask for a change — never "
                    "just say 'done'."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "change_request": types.Schema(
                            type=t.STRING,
                            description="The change to make, in the teacher's own "
                            "words — e.g. 'make the MCQs harder and add 5 more', "
                            "'change the date to 25 March', 'make the letter shorter'.",
                        ),
                        "focus": types.Schema(
                            type=t.STRING,
                            description="Optional area to concentrate on — 'marks', "
                            "'questions', 'header', 'tone', 'length' …",
                        ),
                    },
                    required=["change_request"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_CREATE_DOCUMENT,
                description=(
                    "Compose a template DOCUMENT that is not an exam paper — "
                    "letters, applications, leave applications, notices, "
                    "certificates, invitations, permission slips, notes to "
                    "parents. Call it the moment the teacher wants one (" 
                    "'write me a leave application', 'make a letter to the "
                    "headmaster', 'type a notice for parents'). Pass the template "
                    "and everything they told you; the engine writes the complete "
                    "document and the preview opens. When they later want changes, "
                    "use edit_artifact."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "template": types.Schema(
                            type=t.STRING,
                            description="One of: letter, application, "
                            "leave_application, notice, certificate, invitation, "
                            "permission_slip, report_note — or a short free-form "
                            "name of the document they want.",
                        ),
                        "details": types.Schema(
                            type=t.STRING,
                            description="Everything you know for the document: who "
                            "writes to whom, the purpose, names, dates, reasons, "
                            "tone. Empty when they have not said yet.",
                        ),
                        GATE_OVERRIDE_ARG: types.Schema(
                            type=t.BOOLEAN,
                            description="Pass true ONLY when the teacher said "
                            "'just write it' or grows impatient — skips the "
                            "mandatory interrogation; state your assumptions in "
                            "your reply.",
                        ),
                    },
                    required=["template", "details"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_EXPORT_PDF,
                description=(
                    "Give the teacher the printable PDF file of the current paper. "
                    "Call it whenever they ask for the file, a download, or the "
                    "printable version. Requires that a paper already exists — "
                    "compose it first if it does not."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_SHARE_PAPER,
                description=(
                    "Open the share sheet with the paper's PDF attached so the "
                    "teacher can send it on WhatsApp, email, etc. Call it whenever "
                    "they ask to share or send the paper to someone. Requires that "
                    "a paper already exists."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_CHECK_PAPER,
                description=(
                    "Run the paper through the institution's quality checks (marks "
                    "arithmetic, header completeness, dates, ambiguity flags) and "
                    "report every issue back to you. Use it when the teacher asks "
                    "whether the paper is correct or ready, or complains something "
                    "is off."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_LOOKUP_MEMORY,
                description=(
                    "Search the school's verified correction memory (names, "
                    "spellings, handwriting confusions the school fixed before). "
                    "Stored rules override your guesses — check before writing the "
                    "school name or recurring words."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "query": types.Schema(
                            type=t.STRING,
                            description="What to look for — a school name, subject, "
                            "word or letter pattern. Empty lists everything.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_REMEMBER_CORRECTION,
                description=(
                    "Save a correction the teacher gave you as a permanent "
                    "institutional rule — a spelling, a name, a phrasing. Call it "
                    "once per correction; every future paper will honour it."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "title": types.Schema(
                            type=t.STRING,
                            description="Short descriptive label, e.g. "
                            "'School name spelling — ڪردھي'.",
                        ),
                        "key_pattern": types.Schema(
                            type=t.STRING,
                            description="The wrong/common pattern to watch for (the "
                            "thing you would otherwise misread or miswrite).",
                        ),
                        "canonical_value": types.Schema(
                            type=t.STRING,
                            description="The accepted verified value the teacher confirmed.",
                        ),
                    },
                    required=["key_pattern", "canonical_value"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_MERGE_PDFS,
                description=(
                    "Merge the PDF files the teacher attached THIS turn into ONE "
                    "PDF, in the order they sent them. Use it when they attach two "
                    "or more PDFs and want them combined ('merge these', 'in dono "
                    "ko aik file bana dein'). Needs at least two attached PDFs — "
                    "if only one is here, ask for the rest first."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_EXTRACT_PAGES,
                description=(
                    "Pull pages out of an attached PDF. With 'pages' (1-based "
                    "numbers/ranges like '1-3, 5') it makes ONE PDF of those "
                    "pages; without 'pages' it splits EVERY page into its own "
                    "PDF. Use it for 'extract pages 2 to 5', 'sirf yeh pages "
                    "nikal dein', or a plain 'split it'. With several PDFs "
                    "attached, name the file in 'file'."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "file": types.Schema(
                            type=t.STRING,
                            description="Which attached file to work on (its name) "
                            "— required when several PDFs are attached.",
                        ),
                        "pages": types.Schema(
                            type=t.STRING,
                            description="1-based page numbers/ranges, e.g. '1-3, 5'. "
                            "Omit to split EVERY page into its own file.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_WATERMARK_PDF,
                description=(
                    "Stamp a light diagonal watermark — the school name or "
                    "'DRAFT' — across every page of an attached PDF; when no PDF "
                    "is attached, of the current paper/document on the teacher's "
                    "screen. Use it for 'is par school ka naam laga dein', "
                    "'watermark it with DRAFT'."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "file": types.Schema(
                            type=t.STRING,
                            description="Which attached file to stamp (its name) — "
                            "omit to stamp the current paper/document instead.",
                        ),
                        "text": types.Schema(
                            type=t.STRING,
                            description="The watermark text. Defaults to the "
                            "school's name from the intake, then 'DRAFT'.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_SET_LAYOUT,
                description=(
                    "Change how the current paper/document LOOKS — the lines and "
                    "the layout. Real knobs, applied for real: line spacing, one "
                    "or two columns, where the MCQ options sit (same line as the "
                    "question or on the next line below it), text size, page "
                    "margins. This is a worker task: pass ONLY the knobs the "
                    "teacher asked for (leave the rest null); the result reports "
                    "exactly what changed — report only that. NEVER use "
                    "edit_artifact or compose_paper for looks; NEVER promise a "
                    "look change without this call. Needs a paper or document to "
                    "already exist."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "line_spacing": types.Schema(
                            type=t.STRING,
                            enum=list(artifact_layout.ALLOWED["line_spacing"]),
                            description="Space between the lines: compact, normal "
                            "or relaxed ('double spacing' = relaxed).",
                        ),
                        "columns": types.Schema(
                            type=t.STRING,
                            enum=list(artifact_layout.ALLOWED["columns"]),
                            description="Question flow: one full-width column — "
                            "each question on its own line ('one line one "
                            "question', 'har sawal apni line par'); two columns "
                            "(short/MCQ questions side by side); or auto (the "
                            "engine's own choice).",
                        ),
                        "option_style": types.Schema(
                            type=t.STRING,
                            enum=list(artifact_layout.ALLOWED["option_style"]),
                            description="Where the MCQ options print: below — on "
                            "the next line(s) beneath the question ('options "
                            "neeche kar dein', 'mcqs on the next line'); inline "
                            "— on the same line right after the question; auto "
                            "— the classic print flow (below).",
                        ),
                        "text_size": types.Schema(
                            type=t.STRING,
                            enum=list(artifact_layout.ALLOWED["text_size"]),
                            description="Print size: small, normal or large "
                            "('font bara kar do' = large).",
                        ),
                        "margins": types.Schema(
                            type=t.STRING,
                            enum=list(artifact_layout.ALLOWED["margins"]),
                            description="Page margins: narrow, normal or wide.",
                        ),
                        "margin_in": types.Schema(
                            type=t.NUMBER,
                            description=(
                                "EXACT page margins in INCHES — e.g. 0.12. Pass this "
                                "when the teacher names a number ('margins 0.12', "
                                "'0.5 inch margins'); it beats the preset. Range "
                                "0.05-2.0."
                            ),
                        ),
                        "target": types.Schema(
                            type=t.STRING,
                            enum=["paper", "document"],
                            description="Which artifact to format — omit and the "
                            "one currently on the teacher's screen is used.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_INTERROGATE,
                description=(
                    "THE MANDATORY INTERROGATION — the skill you MUST run before "
                    "making ANY document (paper, paper set or letter/application). "
                    "It pops up as interactive question cards on the teacher's "
                    "screen, PERSONALIZED to their request: the intro names what "
                    "THEY asked for, and every card's options pre-fill what you "
                    "already know (the known value first) so most answers are one "
                    "tap. Missing essentials ask plainly; never re-ask a field the "
                    "intake snapshot already has as a fresh question — pre-fill it "
                    "as a confirmation instead. The server blocks compose/create "
                    "until this has run. After it: reply ONE short warm personalized "
                    "sentence and STOP — the answers arrive as the next message; "
                    "save_intake them, then compose."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "intro": types.Schema(
                            type=t.STRING,
                            description="One short warm line PERSONALIZED to this "
                            "request, shown above the cards, in the teacher's "
                            "language — name what THEY asked for (e.g. 'Aap ne "
                            "Class 6 ka Sindhi test kaha — bas yeh pakka kar "
                            "lein:'). Not generic.",
                        ),
                        "questions": types.Schema(
                            type=t.ARRAY,
                            items=types.Schema(
                                type=t.OBJECT,
                                properties={
                                    "id": types.Schema(
                                        type=t.STRING,
                                        description="Stable short key for the "
                                        "answer — use the intake field name "
                                        "when it matches (class_or_grade, "
                                        "subject_name, total_marks, duration, "
                                        "question_style, question_count, "
                                        "exam_type, topics, school_name).",
                                    ),
                                    "label": types.Schema(
                                        type=t.STRING,
                                        description="The question shown on the "
                                        "card, short, in the teacher's language "
                                        "(e.g. 'Kis class ke liye?').",
                                    ),
                                    "type": types.Schema(
                                        type=t.STRING,
                                        enum=list(PANEL_QUESTION_TYPES),
                                        description="choice = pick one of the "
                                        "options; multi = pick any of them; "
                                        "text = free writing. A choice without "
                                        "options becomes text.",
                                    ),
                                    "options": types.Schema(
                                        type=t.ARRAY,
                                        items=types.Schema(type=t.STRING),
                                        description="2-6 short options for "
                                        "choice/multi cards. PRE-FILL what you "
                                        "already know: the known value FIRST so "
                                        "one tap confirms (e.g. ['Class 6', "
                                        "'Class 5', 'Class 7'] when they said "
                                        "Class 6).",
                                    ),
                                },
                                required=["id", "label"],
                            ),
                            description="The question cards — at most 6, the "
                            "most important first.",
                        ),
                    },
                    required=["questions"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_RUN_BATCH,
                description=(
                    "BATCH READ every photo attached this turn — one careful "
                    "worker read per page, in order, merged into a full "
                    "transcript. Use it when the teacher sends several pages "
                    "and wants them read, transcribed, digitized or typed "
                    "out (handwritten registers, old papers, notes). Not for "
                    "a single photo (read that yourself) and not for PDF "
                    "files (the pdf skills handle those)."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "goal": types.Schema(
                            type=t.STRING,
                            description="What to pull out of the pages, one "
                            "short phrase ('transcribe everything', 'read "
                            "the questions and marks'). Default: full "
                            "verbatim transcription.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_ADD_QUESTIONS,
                description=(
                    "Add MORE questions to the paper already on the "
                    "teacher's screen — 'add 5 more MCQs', '2 aur long "
                    "questions daal do'. The engine writes ONLY the new "
                    "questions; the worker appends them, renumbers and "
                    "re-totals — nothing that already exists changes. "
                    "PREFER this over edit_artifact for pure 'add more' "
                    "asks. Needs a paper to exist (compose first)."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "request": types.Schema(
                            type=t.STRING,
                            description="What new questions to write, in the "
                            "teacher's own words — e.g. '5 more MCQs about "
                            "photosynthesis, same difficulty'.",
                        ),
                        "count": types.Schema(
                            type=t.NUMBER,
                            description="How many new questions the teacher "
                            "asked for, when they named a number.",
                        ),
                        "section": types.Schema(
                            type=t.STRING,
                            description="The section to append to (title or "
                            "substring) — only when the teacher named one. "
                            "Omit to append to the last section.",
                        ),
                    },
                    required=["request"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_REMOVE_QUESTIONS,
                description=(
                    "Delete questions from the paper on the teacher's "
                    "screen — 'question 3 hata do', 'last two MCQs delete "
                    "karo', 'sab descriptive sawal hata do'. Pure "
                    "deterministic worker: instant, exact; the paper "
                    "renumbers and re-totals for real. PREFER this over "
                    "edit_artifact for pure removal asks. Needs a paper."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "match": types.Schema(
                            type=t.ARRAY,
                            items=types.Schema(type=t.STRING),
                            description="Which questions to remove — question "
                            "numbers ('3'), unique text snippets "
                            "('the photosynthesis one'), or both. Omit when "
                            "only= carries the whole ask.",
                        ),
                        "only": types.Schema(
                            type=t.STRING,
                            enum=["mcq", "descriptive"],
                            description="Remove every question of this type "
                            "(mcq = has options, descriptive = no options).",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_SET_HEADER,
                description=(
                    "Change the paper's header fields — title, school "
                    "name, class, subject or date. 'Title change karo', "
                    "'school ka naam X likho', 'date 25 March kar do'. "
                    "Pure deterministic worker: instant and exact. NOT for "
                    "total_marks (marks live with the questions) and not "
                    "for documents (edit_artifact handles those). Needs a "
                    "paper. Pass ONLY the fields the teacher asked for."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "institution_name_verbatim": types.Schema(
                            type=t.STRING,
                            description="The school / institution name as it "
                            "should print.",
                        ),
                        "exam_title": types.Schema(
                            type=t.STRING,
                            description="The exam title line, e.g. 'Annual "
                            "Examination 2026'.",
                        ),
                        "class_or_grade": types.Schema(
                            type=t.STRING,
                            description="The class or grade, e.g. 'Class 5'.",
                        ),
                        "subject_name": types.Schema(
                            type=t.STRING,
                            description="The subject, e.g. 'Science'.",
                        ),
                        "date_or_session": types.Schema(
                            type=t.STRING,
                            description="The date or session line, e.g. "
                            "'25 March 2026' or 'Morning Session'.",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_SHUFFLE_QUESTIONS,
                description=(
                    "Shuffle the question order of the paper on the "
                    "teacher's screen (within each section) — the "
                    "anti-cheating ask: print several copies of the same "
                    "paper, each in a different order. Pure deterministic "
                    "worker: content, marks and structure never change, "
                    "only the order and numbering. Needs a paper."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_TRANSLATE_PAPER,
                description=(
                    "Translate the WHOLE paper on the teacher's screen into "
                    "another language — 'is paper ko Urdu mein bana do', "
                    "'translate it to English', 'Sindhi version bana do'. "
                    "The engine rewrites every question in the target "
                    "language; the teacher's layout and version tabs ride "
                    "along. Needs a paper."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "language": types.Schema(
                            type=t.STRING,
                            enum=["sindhi", "urdu", "english"],
                            description="The target language.",
                        ),
                    },
                    required=["language"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_RECALL_PAPER,
                description=(
                    "Search the teacher's own LIBRARY — the past chats saved "
                    "on this device — for a paper or document they made "
                    "before, even a year ago ('show the paper I made last "
                    "year', 'mera purana paper dikhao', 'woh Class 6 ka test "
                    "nikalo'). The matched paper shows up on their screen as "
                    "a card they can open. Pass the teacher's words as query "
                    "and the time they named as period. Also use it when "
                    "they want to reuse or remake an old paper."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "query": types.Schema(
                            type=t.STRING,
                            description="What to find, in the teacher's own "
                            "words — subject, class, topic, exam type "
                            "('Class 5 Sindhi test', 'annual exam science').",
                        ),
                        "period": types.Schema(
                            type=t.STRING,
                            description="When it was made, when the teacher "
                            "named a time — '1 year ago', 'last month', "
                            "'3 weeks ago', '2024'. Omit for all time.",
                        ),
                    },
                    required=["query"],
                ),
            ),
        ]),
    ]


# ---------------------------------------------------------------------------
# intake bookkeeping (self-contained — deterministic, model noise ignored)
# ---------------------------------------------------------------------------

def _normalize_field_value(v: Any) -> Optional[str]:
    if isinstance(v, str) and v.strip():
        return v.strip()[:160]
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return str(v)
    return None


def _merge_intake(stored: Optional[Dict[str, Any]], incoming: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Deterministic merge: answered fields are never lost (a null never
    erases), explicit values update (teachers correct themselves), fields
    outside INTAKE_FIELDS are ignored — except "ready", which is sticky and
    flips true the moment the agent composes a paper."""
    merged: Dict[str, Any] = {f: None for f in INTAKE_FIELDS}
    merged["ready"] = False
    for field in INTAKE_FIELDS:
        v = _normalize_field_value((stored or {}).get(field))
        if v:
            merged[field] = v
    if (stored or {}).get("ready"):
        merged["ready"] = True
    for field, v in (incoming or {}).items():
        if field == "ready":
            continue  # handled below — sticky, never un-set by an incoming False
        if field not in INTAKE_FIELDS:
            continue  # model noise — ignored
        nv = _normalize_field_value(v)
        if nv:
            merged[field] = nv
    if (incoming or {}).get("ready"):
        merged["ready"] = True
    return merged


def _missing_essentials(intake: Dict[str, Any]) -> List[str]:
    return [f for f in ESSENTIAL_FIELDS if not (intake or {}).get(f)]


def _sanitize_question_panel(args: Dict[str, Any]) -> Dict[str, Any]:
    """Deterministic shaper for the ask_details panel — the model's raw
    questions become safe, bounded cards. Noise drops (never raises): empty
    ids, wrong types, oversized strings, extra questions/options. A
    choice/multi with fewer than 2 real options degrades to text so the
    teacher never meets an unanswerable card."""
    raw = (args or {}).get("questions")
    out: List[Dict[str, Any]] = []
    if isinstance(raw, list):
        for q in raw[:PANEL_MAX_QUESTIONS]:
            if not isinstance(q, dict):
                continue
            qid = str(q.get("id") or "").strip()[:60]
            if not qid:
                continue
            label = str(q.get("label") or "").strip()[:80]
            qtype = str(q.get("type") or "").strip().lower()
            if qtype not in PANEL_QUESTION_TYPES:
                qtype = "text"
            options: List[str] = []
            if isinstance(q.get("options"), list):
                for o in q["options"][:PANEL_MAX_OPTIONS]:
                    os_ = str(o or "").strip()[:60]
                    if os_:
                        options.append(os_)
            if qtype in ("choice", "multi") and len(options) < 2:
                qtype, options = "text", []
            out.append({
                "id": qid,
                "label": label or qid,
                "type": qtype,
                "options": options,
            })
            if len(out) >= PANEL_MAX_QUESTIONS:
                break
    intro = str((args or {}).get("intro") or "").strip()[:200]
    return {"intro": intro, "questions": out}


# ---------------------------------------------------------------------------
# the interrogation gate (user mandate: "if someone say make a or compose me
# a paper so interrogate them") — a DETERMINISTIC server-side block, not a
# prompt hope: while the intake essentials are missing and nothing else spoke
# for the teacher, compose_paper cannot run. The blocked tool result lists
# exactly what is missing, so the lite model asks instead of composing blind.
# ---------------------------------------------------------------------------

def _projected_intake(state: Dict[str, Any], calls: List[Tuple[str, Dict[str, Any]]]) -> Dict[str, Any]:
    """The intake as it will stand AFTER this batch's save_intake calls merge
    (a model may save_intake + compose_paper in the same step — the gate must
    judge the intake it WILL have, not the stale one)."""
    fields: Dict[str, Any] = {}
    for name, args in calls:
        if name == TOOL_SAVE_INTAKE:
            for k, v in ((args or {}).get("fields") or {}).items():
                if v is not None:
                    fields[k] = v
    if not fields:
        return state.get("intake") or {}
    return _merge_intake(state.get("intake"), fields)


def _interrogation_done(history: List[Dict[str, Any]]) -> bool:
    """True when an interrogation skill (interrogate / ask_details) has run
    AFTER the last artifact was created — or ever, when no artifact exists.

    The MANDATORY-INTERROGATION gate's memory (user mandate: the interrogation
    is a skill execution the AI MUST run before making a document). Reads the
    persisted transcript, not the model's claims: assistant turns carry their
    tool_events in meta, and those events ARE the record of what really ran.
    """
    last_interrogation = -1
    last_artifact = -1
    for i, m in enumerate(history or []):
        if m.get("role") != "assistant":
            continue
        meta = m.get("meta") or {}
        evs = meta.get("tool_events") or []
        types = {e.get("type") for e in evs if isinstance(e, dict)}
        if types & {"asked_details", "interrogated"}:
            last_interrogation = i
        if types & {"paper_composed", "paper_set_composed", "document_created"}:
            last_artifact = i
    return last_interrogation > last_artifact


def _compose_gate(
    intake: Dict[str, Any],
    mode: str,
    image_processed: bool,
    compose_args: Dict[str, Any],
    interrogated: Optional[bool] = None,
    asked_this_turn: bool = False,
    regenerate: bool = False,
) -> Optional[Dict[str, Any]]:
    """The gate verdict for one compose_paper request: None = go ahead,
    dict = the BLOCKED tool result the model must answer by interrogating.

    Releases the gate:
    - "instant" mode (its whole point is compose-now, no interrogation) and
      "interview" mode (the one-question-per-turn flow IS the interrogation),
    - a photo processed this turn (the photo IS the spec — the photo-first
      one-turn flow stays intact),
    - assumptions_ok=true (the teacher said "just make it" / is impatient —
      the model's judged override, stated assumptions required in its reply),
    - the Regenerate retry (the interrogation already happened for the
      artifact being redone — asking again would be cruel),
    - every essential known in the (projected) intake AND the mandatory
      interrogation already run for this artifact (interrogated=True).

    `interrogated=None` keeps the legacy essentials-only contract (direct
    callers / tests); run_agent_turn passes the transcript-derived truth.
    """
    if regenerate:
        return None
    if mode in ("instant", "interview"):
        return None
    if image_processed:
        return None
    if (compose_args or {}).get(GATE_OVERRIDE_ARG):
        return None
    if asked_this_turn:
        # The interrogation cards are ALREADY on the teacher's screen from an
        # earlier step of this same turn — the answers cannot have arrived.
        # Composing now would run ahead of the teacher; the honest verdict is
        # STOP, whatever the essentials say.
        return {
            "composed": False,
            "blocked_by_interrogation": True,
            "missing_essentials": [],
            "error": (
                "BLOCKED by the mandatory interrogation — you already showed the "
                "interrogation cards THIS turn, but the teacher has not answered "
                "them yet. STOP now: do NOT call compose_paper again and do NOT "
                "ask anything more. Your reply is ONE short warm sentence saying "
                "the cards are on the screen. The answers arrive as the next "
                "message — save_intake them, then compose."
            ),
        }
    missing = _missing_essentials(intake or {})
    if not missing:
        if interrogated is not False:
            return None
        return {
            "composed": False,
            "blocked_by_interrogation": True,
            "missing_essentials": [],
            "error": (
                "BLOCKED by the MANDATORY INTERROGATION — the essentials are known "
                "but you have NOT run the interrogation skill for this document yet, "
                "and it MUST run before you make anything (user mandate). Call "
                f"{TOOL_INTERROGATE} now: write the intro PERSONALLY for THIS request "
                "(name what the teacher asked for, one warm sentence), and show the "
                "essentials as tap-to-confirm cards whose options PRE-FILL what you "
                "already know (the known value first) so one tap confirms. Then STOP. "
                "When the answers arrive, save_intake them and call compose_paper."
            ),
        }
    human = {
        "class_or_grade": "the class/grade",
        "subject_name": "the subject",
        "total_marks": "the total marks",
        "question_style": "the question style (MCQs, short/long answers)",
        "question_count": "how many questions",
    }
    need = ", ".join(human.get(f, f) for f in missing)
    how = (
        f"Call {TOOL_INTERROGATE} — the MANDATORY interrogation skill — with the "
        "missing essentials as cards (the most important first) and reply ONE "
        "short warm PERSONALIZED sentence that names what the teacher asked for "
        "— the cards do the asking, never repeat them in prose."
    )
    return {
        "composed": False,
        "blocked_by_interrogation": True,
        "missing_essentials": missing,
        "error": (
            f"BLOCKED by the interrogation gate — you may NOT compose yet: the teacher "
            f"asked for a paper but you still don't know {need}. STOP — do not call "
            f"compose_paper again now. {how} Then save_intake the answers and call "
            f"compose_paper the moment the essentials are complete — or with "
            f"{GATE_OVERRIDE_ARG}=true ONLY if the teacher says 'just make it' or "
            "grows impatient (state your assumptions in your reply then)."
        ),
    }


def _doc_gate(
    mode: str,
    image_processed: bool,
    doc_args: Dict[str, Any],
    interrogated: Optional[bool] = None,
    asked_this_turn: bool = False,
    regenerate: bool = False,
) -> Optional[Dict[str, Any]]:
    """The MANDATORY-INTERROGATION gate for create_document (letters,
    applications, notices...). Same releases as the paper gate; the blocked
    verdict scopes the interrogation to what the document truly needs so it
    stays a quick, kind confirm — never a bureaucratic wall."""
    if regenerate:
        return None
    if mode in ("instant", "interview"):
        return None
    if image_processed:
        return None
    if (doc_args or {}).get(GATE_OVERRIDE_ARG):
        return None
    if asked_this_turn:
        return {
            "created": False,
            "blocked_by_interrogation": True,
            "error": (
                "BLOCKED by the mandatory interrogation — the cards are already on "
                "the teacher's screen; STOP and wait for the answers. Do NOT call "
                "create_document again this turn."
            ),
        }
    if interrogated is not False:
        return None
    return {
        "created": False,
        "blocked_by_interrogation": True,
        "error": (
            "BLOCKED by the MANDATORY INTERROGATION — a document may not be created "
            f"without the interrogation skill running first (user mandate). Call "
            f"{TOOL_INTERROGATE} now: personalize the intro to THIS request (name the "
            "letter/application they described) and ask ONLY what this document truly "
            "needs (who it is to, the purpose, names, dates) — options pre-filled with "
            "what you already know so one tap confirms. Then STOP. When the answers "
            "arrive, save_intake them and call create_document — or pass "
            f"{GATE_OVERRIDE_ARG}=true ONLY if the teacher said 'just write it'."
        ),
    }


def _count_paper(paper: Dict[str, Any]) -> Tuple[int, float]:
    n, marks = 0, 0.0
    for sec in (paper or {}).get("sections", []) or []:
        for item in sec.get("items", []) or []:
            n += 1
            m = item.get("assigned_marks")
            if isinstance(m, (int, float)):
                marks += m
    return n, marks


def _count_document(doc: Dict[str, Any]) -> int:
    """The document's truth line for the edit trail: how many body
    paragraphs the letter/application/notice now carries."""
    return len([
        p for p in ((doc or {}).get("body") or []) if str(p or "").strip()
    ])


# ---------------------------------------------------------------------------
# transcript + contents
# ---------------------------------------------------------------------------

def _build_user_content(
    paper: Optional[Dict[str, Any]],
    history: List[Dict[str, Any]],
    user_text: str,
    intake: Optional[Dict[str, Any]],
    document: Optional[Dict[str, Any]] = None,
) -> str:
    turns = []
    for m in history[-MAX_HISTORY_TURNS:]:
        who = "TEACHER" if m.get("role") == "teacher" else "YOU"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    transcript = "\n".join(turns) or "(this is the first message)"
    paper_block = (
        f"CURRENT PAPER (authoritative latest — any change means regenerating the "
        f"complete updated paper):\n{json.dumps(paper, ensure_ascii=False)}\n"
        f"CURRENT PAPER LAYOUT (what the page looks like NOW — look changes are "
        f"{TOOL_SET_LAYOUT} tasks on these knobs):\n"
        f"{json.dumps(artifact_layout.preview_hints((paper or {}).get('layout')), ensure_ascii=False)}\n"
        if paper else "(no paper yet — none exists)\n"
    )
    document_block = (
        f"CURRENT DOCUMENT ({(document or {}).get('template') or 'letter'} — authoritative "
        f"latest; any change means regenerating the complete updated document):\n"
        f"{json.dumps(document, ensure_ascii=False)}\n"
        f"CURRENT DOCUMENT LAYOUT:\n"
        f"{json.dumps(artifact_layout.preview_hints((document or {}).get('layout')), ensure_ascii=False)}\n"
        if document else ""
    )
    intake_block = (
        "INTAKE SNAPSHOT (what the teacher has told you or you read from photos — "
        "never re-ask a filled field; save_intake the rest):\n"
        f"{json.dumps(intake or {}, ensure_ascii=False)}\n"
    )
    return (
        f"{paper_block}{document_block}\n{intake_block}\n"
        f"RECENT CONVERSATION:\n{transcript}\n\n"
        f"TEACHER'S NEW MESSAGE:\n{user_text.strip()}"
    )


# ---------------------------------------------------------------------------
# model calls — key-pool rotation (transient errors only), same policy as the
# legacy engine; the agent call returns the RESPONSE OBJECT (function calls
# live there, not in text).
# ---------------------------------------------------------------------------

def _agent_generate(
    client: Any,
    types: Any,
    contents: Any,
    system: str,
    tools: List[Any],
    model: str = COMPOSER_MODEL,
) -> Any:
    """One agent generate call WITH the tools attached. Returns the raw
    response object so callers can read .function_calls and .text.
    `model` is the teacher's selected ORCHESTRATOR brain (model-select
    feature); the pinned default keeps the lite chat loop."""
    is_legacy = PAPER_MODEL.startswith("gemini-2.5")
    thinking = (
        types.ThinkingConfig(thinking_budget=2048, include_thoughts=False)
        if is_legacy
        else types.ThinkingConfig(thinking_level=COMPOSER_THINKING, include_thoughts=False)
    )
    config = types.GenerateContentConfig(
        temperature=0.55,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=thinking,
        system_instruction=system,
        tools=tools,
        # Deterministic manual loop — the server executes the tools.
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )
    return client.models.generate_content(
        model=model,  # the CHAT loop — the teacher's pick (default: lite)
        contents=contents,
        config=config,
    )


def _structured_compose_call(
    client: Any,
    types: Any,
    contents: Any,
    language: Optional[str] = None,
    model: Optional[str] = None,
    weight: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """The compose_paper power: a second model call pinned to JSON output
    (response_mime_type=application/json). The paper's exact shape is spelled
    out in the system instruction and the output is validated + salvaged
    server-side with the shared helpers (parse -> ExamPaperExtraction ->
    answers stripped, truncation repaired).

    NOTE: response_schema (the pydantic model) is deliberately NOT set —
    the SDK-generated schema carries additionalProperties, which the Gemini
    Developer API rejects outright ("only supported in Gemini Enterprise
    Agent Platform mode" — found live in production). Free-form JSON mime
    mode + strict server validation is the compatible contract.

    Returns the validated paper dict or None on a hard failure (the tool
    result reports it to the agent, who handles it in conversation). One
    corrective retry runs when the first output is not valid paper JSON.
    """
    is_legacy = PAPER_MODEL.startswith("gemini-2.5")
    # The JSON shape is fully prescribed in the instruction — deep thinking
    # adds latency, not correctness, and a full paper must fit inside the
    # model's internal deadline (found live: medium thinking + 24k cap on
    # 3.7-flash blew straight past it; the whole turn hung).
    # LANGUAGE FLOORS (user mandate) ride on top: a Sindhi paper thinks
    # atleast medium, english low-to-medium (the band: a heavy ask thinks
    # medium), urdu in between — the deadline stays guarded by the turn
    # clock, not by starving the harder languages.
    compose_thinking = language_thinking_config(types, is_legacy, language, weight)
    gen_model = model or PAPER_MODEL  # the teacher's paper-engine pick
    config = types.GenerateContentConfig(
        temperature=0.55,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=compose_thinking,
        system_instruction=(
            "You are the paper-writing engine inside SonarDocs. Output ONLY the JSON "
            "of the complete exam paper — no commentary, no code fences — exactly in "
            "this shape:\n"
            '{"header": {"institution_name_verbatim": str|null, "exam_title": str|null, '
            '"class_or_grade": str|null, "subject_name": str|null, "date_or_session": '
            'str|null, "total_marks": number|null}, "sections": [{"section_title": str, '
            '"section_instructions": str|null, "items": [{"question_number": str|null, '
            '"question_text_verbatim": str, "options": ["..."], "assigned_marks": '
            'number|null, "translation_verbatim": str|null}]}]}\n'
            "Honour the whole conversation, the intake facts and the existing paper "
            "(when one exists, edit it — never drop its good questions unless asked). "
            "Questions ONLY — never answers or solutions. MCQ options are plain strings "
            "WITHOUT letter prefixes, 4 per MCQ, [] for descriptive questions. One A4 "
            "page target, hard 3-page cap. total_marks equals the sum of question "
            "marks. Honorifics in proper Unicode (\ufdfa, \u0639\u0644\u06cc\u06c1 \u0627\u0644\u0633\u0644\u0627\u0645\u2026), never "
            "transliteration. Eastern digits on Sindhi/Urdu papers, Western on English."
        ),
        response_mime_type="application/json",
    )

    response = client.models.generate_content(
        model=gen_model, contents=contents, config=config
    )
    raw = (getattr(response, "text", "") or "").strip()
    paper = _parse_paper_blob(raw) if raw else None
    if paper is not None:
        return paper
    if not raw:
        return None
    # One corrective retry — same config, note appended as a new user turn.
    note = (
        "SYSTEM NOTE: your previous output was not valid paper JSON for the shape above. "
        "Resend ONLY the corrected complete paper JSON."
    )
    retry_contents = list(contents) + [
        types.Content(role="user", parts=[types.Part.from_text(text=note)])
    ]
    try:
        response2 = client.models.generate_content(
            model=gen_model, contents=retry_contents, config=config
        )
    except Exception:
        return None
    raw2 = (getattr(response2, "text", "") or "").strip()
    return _parse_paper_blob(raw2) if raw2 else None


def _structured_edit_call(
    client: Any,
    types: Any,
    current_artifact: Dict[str, Any],
    is_document: bool,
    change_request: str,
    focus: str,
    model: Optional[str] = None,
    retry_note: str = "",
) -> Optional[Dict[str, Any]]:
    """The edit_artifact power's WIRE call: the engine answers with the
    ops-or-rewrite envelope (edit_ops.EDIT_OPS_SHAPE) — tiny surgical ops
    for nameable changes (nothing to truncate, nothing to drift), a full
    rewrite only for generative changes. The DETERMINISTIC applier in
    edit_ops.py does the actual mutation (see _run_edit_pipeline); this
    function only carries the conversation to the strong model and back.

    A bare-artifact answer (no envelope) is accepted too — the pipeline
    treats it as a rewrite; test doubles and older probes rely on it.
    `retry_note` carries the applier's REAL rejections back to the engine
    on the corrective retry — the model fixes what actually failed.
    """
    from app.schemas.document import DOCUMENT_JSON_SHAPE
    from app.services.edit_ops import EDIT_OPS_SHAPE

    if is_document:
        shape = DOCUMENT_JSON_SHAPE
        rules = (
            "Write like a real school office: respectful, precise, complete. "
            "The document's language follows the teacher's language — an "
            "English or Roman-Urdu request prints a Latin-script document, "
            "Sindhi/Urdu script stays in that script."
        )
        label = "DOCUMENT"
    else:
        shape = (
            '{"header": {"institution_name_verbatim": str|null, "exam_title": str|null, '
            '"class_or_grade": str|null, "subject_name": str|null, "date_or_session": '
            'str|null, "total_marks": number|null}, "sections": [{"section_title": str, '
            '"section_instructions": str|null, "items": [{"question_number": str|null, '
            '"question_text_verbatim": str, "options": ["..."], "assigned_marks": '
            'number|null, "translation_verbatim": str|null}]}]}'
        )
        rules = (
            "Keep every question the teacher did NOT ask to change. total_marks "
            "equals the sum of question marks; questions ONLY — never answers "
            "or solutions; MCQ options are plain strings WITHOUT letter prefixes."
        )
        label = "PAPER"

    system = (
        f"You are the artifact-editing engine inside SonarDocs. You receive the "
        f"current {label} JSON and one change request. Output ONLY JSON — no "
        f"commentary, no code fences — in ONE of these two shapes:\n\n"
        f"{EDIT_OPS_SHAPE}\n\n"
        f"When you choose the rewrite shape, the artifact must be EXACTLY in "
        f"this shape:\n{shape}\n{rules}"
    )
    user = (
        f"CURRENT {label} JSON:\n{json.dumps(current_artifact, ensure_ascii=False)}\n\n"
        f"CHANGE REQUEST: {change_request or '(unspecified — improve polish only)'}\n"
        + (f"FOCUS: {focus}\n" if focus else "")
        + (f"SYSTEM NOTE: {retry_note}\n" if retry_note else "")
        + "Respond with the ops or rewrite JSON now."
    )
    # THINKING FLOOR (user mandate): the language being EDITED decides the
    # engine's thinking — a Sindhi paper edit thinks medium, english in the
    # low-to-medium band (a long change request or a big paper thinks medium).
    return _structured_json_call(
        client, types, system, user,
        language=_artifact_language(current_artifact),
        model=model,
        weight=ask_weight_english(
            text=change_request or "",
            artifact=None if is_document else current_artifact,
        ),
    )


def _apply_edit_envelope(
    raw: Any,
    current: Dict[str, Any],
    is_document: bool,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """Turn the engine's edit answer into a REAL candidate artifact.

    Accepts the ops-or-rewrite envelope AND a bare artifact dict (legacy
    shapes / test doubles). Applies ops DETERMINISTICALLY via edit_ops;
    validates rewrites exactly as the compose path does. Returns
    (candidate_or_None, report) where report carries path/applied/rejected —
    the truth the tool result and the chips show. Nothing here can fake a
    change: an answer that mutates nothing yields candidate=None.
    """
    report: Dict[str, Any] = {
        "path": None, "applied": [], "rejected": [], "detail": "",
    }
    if not isinstance(raw, dict):
        report["detail"] = "engine returned no JSON"
        return None, report

    ops = raw.get("ops")
    if isinstance(ops, list) and raw.get("mode") != "rewrite":
        result = edit_ops.apply_edit_ops(current, ops, is_document)
        report["path"] = "ops"
        report["applied"] = result.get("applied") or []
        report["rejected"] = result.get("rejected") or []
        report["detail"] = edit_ops.describe_report(result)
        if not report["applied"]:
            return None, report
        candidate = result["artifact"]
    else:
        rewritten = raw.get("artifact") if isinstance(raw.get("artifact"), dict) else raw
        if not isinstance(rewritten, dict):
            report["detail"] = "engine returned no usable artifact"
            return None, report
        report["path"] = "rewrite"
        candidate = (
            _normalize_document_candidate if is_document else _normalize_paper_candidate
        )(rewritten)
        if candidate is None:
            report["detail"] = "the rewritten artifact failed validation"
            return None, report

    # THE CHANGE DETECTOR — a candidate identical to the current artifact is
    # NOT an edit (the old path reported edited=True on exactly this and the
    # teacher's screen never moved). Nothing changed -> honest failure.
    # Compared against BOTH the raw current AND its normalized form — legacy
    # stored papers may lack the defaults validation adds, and a rewrite that
    # only adds those defaults changed NOTHING the teacher can see.
    same_current = False
    if not edit_ops.artifacts_differ(current, candidate):
        same_current = True
    else:
        normalized_current = (
            _normalize_document_candidate if is_document else _normalize_paper_candidate
        )(current)
        if normalized_current is not None and not edit_ops.artifacts_differ(
            normalized_current, candidate
        ):
            same_current = True
    if same_current:
        if report["path"] == "ops":
            report["detail"] = report["detail"] or "ops applied no actual change"
        else:
            report["detail"] = report["detail"] or "the rewrite equals the current artifact"
        return None, report
    return candidate, report


def _run_edit_pipeline(
    state: Dict[str, Any],
    current: Dict[str, Any],
    is_document: bool,
    change_request: str,
    focus: str,
    model: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """The whole edit engine path, verified: wire call -> deterministic
    application (ops) or validated rewrite -> change detection -> ONE
    corrective retry fed by the applier's REAL rejections. Returns
    (candidate_or_None, report) — candidate None means NOTHING changed and
    the teacher will be told so, never a fake success."""
    _genai, types = _ensure_sdk()
    raw = _rotating(
        _get_or_build_client,
        lambda client: _structured_edit_call(
            client, types, current, is_document,
            change_request, focus, model=model,
        ),
    )
    candidate, report = _apply_edit_envelope(raw, current, is_document)
    if candidate is not None:
        return candidate, report

    # CORRECTIVE RETRY — the engine hears exactly what its first answer did
    # wrong (validation failure, rejected ops, or a no-op answer).
    reasons = report.get("detail") or "the answer did not apply the change"
    rejected = report.get("rejected") or []
    if rejected:
        reasons += "; rejected: " + "; ".join(
            f"{r.get('op')}: {r.get('reason')}" for r in rejected[:6] if isinstance(r, dict)
        )
    retry_note = (
        f"Your previous response FAILED to change the artifact: {reasons}. "
        "Fix exactly that and answer again — ops must reference real question "
        "numbers/text from the CURRENT artifact; a rewrite must differ from it."
    )
    raw2 = _rotating(
        _get_or_build_client,
        lambda client: _structured_edit_call(
            client, _ensure_sdk()[1], current, is_document,
            change_request, focus, model=model, retry_note=retry_note,
        ),
    )
    return _apply_edit_envelope(raw2, current, is_document)


# ---------------------------------------------------------------------------
# THE SURGICAL WAVE'S ENGINE CALLS — add_questions writes ONLY the new
# questions (the worker owns placement/numbering/totals); translate_paper
# rewrites the whole paper in the target language. Both go through the same
# JSON-pinned, language-floored, key-rotating path as every other worker.
# ---------------------------------------------------------------------------

_TRANSLATE_LANG_NOTE = {
    "sindhi": (
        "Sindhi in the proper Sindhi-Arabic 52-letter script (ٻ, ڄ, ڃ, ٽ, ٺ, "
        "ڀ, ڦ, ڌ, ڏ, ڍ, ڙ — never Urdu/Arabic substitutions), Eastern digits ۰-۹"
    ),
    "urdu": "Urdu in proper Urdu script, Eastern digits ۰-۹",
    "english": "English in Latin script, Western digits 0-9",
}


def _sanitize_new_items(raw: Any) -> List[Dict[str, Any]]:
    """The add_questions candidate: engine noise in, clean item dicts out.
    Accepts {"items": [...]} / {"questions": [...]} / a bare list; every
    entry needs real question text; options/marks are cleaned; capped at
    MAX_NEW_QUESTIONS."""
    if isinstance(raw, dict):
        raw = raw.get("items") if isinstance(raw.get("items"), list) else raw.get("questions")
    if not isinstance(raw, list):
        return []
    items: List[Dict[str, Any]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        text = str(entry.get("question_text_verbatim") or entry.get("text") or "").strip()
        if not text:
            continue
        options = [
            str(o).strip()
            for o in (entry.get("options") or [])
            if str(o or "").strip()
        ]
        marks = entry.get("assigned_marks", entry.get("marks"))
        marks_f: Optional[float] = None
        if marks is not None and not isinstance(marks, bool):
            try:
                marks_f = float(marks)
            except (TypeError, ValueError):
                marks_f = None
        if marks_f is not None and (marks_f != marks_f or marks_f < 0):  # NaN / negative
            marks_f = None
        if marks_f is not None and marks_f == int(marks_f):
            marks_f = int(marks_f)
        items.append({
            "item_type": "question_answer",
            "question_text_verbatim": text[:600],
            "options": options[:6],
            "assigned_marks": marks_f,
            "question_number": None,
        })
        if len(items) >= MAX_NEW_QUESTIONS:
            break
    return items


def _structured_add_questions_call(
    client: Any,
    types: Any,
    current_artifact: Dict[str, Any],
    request: str,
    count_hint: Any = None,
    model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """The add_questions power's WIRE call: the engine answers with ONLY the
    new question items — {"items": [{"question_text_verbatim", "options",
    "assigned_marks"}]} — never the whole paper. Nothing to truncate, nothing
    to drift: the deterministic worker owns the rest."""
    try:
        count_n = int(count_hint)
    except (TypeError, ValueError):
        count_n = None
    system = (
        "You are the question-writing engine inside SonarDocs. The teacher wants "
        "MORE questions on an existing exam paper. Output ONLY JSON — no "
        "commentary, no code fences — exactly: "
        '{"items": [{"question_text_verbatim": str, "options": ["..."], '
        '"assigned_marks": number}]} — 4 plain option strings (no letter '
        "prefixes) for MCQs, [] for descriptive questions. Write questions "
        "that match the paper's language, script, difficulty and digit style, "
        "on the topics the request names. "
        + (f"Write exactly {count_n} new questions. " if count_n else "")
        + "Print economy still applies: short, crisp questions."
    )
    user = (
        f"EXISTING PAPER JSON (do not rewrite it — only NEW questions):\n"
        f"{json.dumps(current_artifact, ensure_ascii=False)}\n\n"
        f"REQUEST: {request or '(more questions like the existing ones)'}\n"
        "Respond with the items JSON now."
    )
    return _structured_json_call(
        client, types, system, user,
        language=_artifact_language(current_artifact),
        model=model,
        weight=ask_weight_english(artifact=current_artifact),
    )


def _structured_translate_call(
    client: Any,
    types: Any,
    current_artifact: Dict[str, Any],
    language: str,
    model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """The translate_paper power's WIRE call: the complete paper, rewritten
    in the target language — same shape, same question count, same marks,
    same numbering style. Honorifics stay proper Unicode."""
    note = _TRANSLATE_LANG_NOTE.get(language) or _TRANSLATE_LANG_NOTE["english"]
    system = (
        "You are the paper-translation engine inside SonarDocs. Translate the "
        "complete exam paper into " + note + ". Output ONLY the translated "
        "complete paper JSON — same shape as the input, no commentary, no "
        "code fences. Translate MEANING, not letter-by-letter; keep the "
        "question count, marks, section structure and honorifics exactly. "
        "Questions ONLY — never answers or solutions; MCQ options are plain "
        "strings WITHOUT letter prefixes."
    )
    user = (
        f"CURRENT PAPER JSON:\n{json.dumps(current_artifact, ensure_ascii=False)}\n\n"
        "Respond with the fully translated paper JSON now."
    )
    return _structured_json_call(
        client, types, system, user, language=language, model=model,
        weight=ask_weight_english(artifact=current_artifact),
    )


def _structured_document_call(
    client: Any,
    types: Any,
    conversation_contents: Any,
    template: str,
    details: str,
    model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """The create_document power: ONE strong-model call pinned to JSON that
    writes the complete school document (letter/application/notice/…). Runs
    on the conversation contents so a photo of an old letter still drives it."""
    from app.schemas.document import DOCUMENT_JSON_SHAPE, DOCUMENT_TEMPLATES

    known = ", ".join(sorted(DOCUMENT_TEMPLATES))
    system = (
        "You are the document-writing engine inside SonarDocs. Output ONLY the JSON "
        "of the complete school document — no commentary, no code fences — exactly "
        f"in this shape:\n{DOCUMENT_JSON_SHAPE}\n"
        f"Template ids: {known} (a free-form name is also fine). Honour the whole "
        "conversation, the intake facts and the teacher's request. Write like a real "
        "school office: respectful, precise, complete — subject line states the "
        "purpose in one line, body paragraphs say everything needed, nothing more. "
        "Fill every field the teacher's words imply (school, date, to/from, "
        "salutation, closing, signature). The document's language follows the "
        "teacher's language: an English or Roman-Urdu request prints a Latin-script "
        "document (Roman Urdu stays Roman Urdu, warmly mixed with English), Sindhi/"
        "Urdu script stays in that script. Honorifics in proper Unicode (ﷺ, علیہ "
        "السلام…), never transliteration. SPACING / BUDGET / AESTHETICS: honour "
        "the teacher's print asks — compact or airy spacing, bigger text, narrow "
        "or wide margins, a one-page or two-page length budget — by setting the "
        "'layout' dict (line_spacing compact|normal|relaxed, columns "
        "one|two|auto, option_style auto|inline|below, text_size "
        "small|normal|large, margins narrow|normal|wide); default to clean, "
        "respectful official-document spacing that stays on one page."
    )
    user = (
        f"TEMPLATE REQUESTED: {template}\n"
        f"TEACHER'S DETAILS: {details or '(none yet — sensible defaults)'}\n"
        "Write the complete document JSON now."
    )
    # THINKING FLOOR: the document follows the teacher's language — a
    # Sindhi/Urdu-script conversation (or an explicit language word) thinks
    # harder than a Latin-script one. ENGLISH BAND (user mandate): a long
    # details brief rides the band's medium top; a short letter/application
    # stays low so the loadout stays fast.
    return _structured_json_call(
        client, types, system, user, conversation_contents,
        language=_texts_language([_contents_texts(conversation_contents), details, template]),
        model=model,
        weight=ask_weight_english(text=details or ""),
    )


# ---------------------------------------------------------------------------
# LANGUAGE-AWARE THINKING FLOORS (user mandates, verbatim):
#   "use medium thinking atleast for sindhi and low for english and use low
#    to medium for urdu"
#   "for english cursive use a 3.5 flash with low to medium thinking and
#    application so loadout stays fast"
# Every paper/document ENGINE call thinks to the floor of the language it is
# about to WRITE. Sindhi script is the hardest to generate (weakest model
# coverage — it gets atleast medium, never lower). URDU rides the low-to-
# medium band: level-speaking (3.x) models take "medium" (band top, quality-
# first — budgets on modern models could not be live-probed from the build
# sandbox, so only PROVEN knobs are used); budget-speaking (2.5) models take
# 4096 — truly between english's 1024 and sindhi's 8192.
# ENGLISH (the newer mandate) is now a LOW-TO-MEDIUM BAND, not a flat low:
# a LIGHT ask — a short paper, a short letter/application — thinks LOW so
# the loadout stays fast on the pinned gemini-3.5-flash engine; a HEAVY ask
# (15+ questions, 60+ marks, a long topics brief or change request) thinks
# MEDIUM. The band pick is DETERMINISTIC (ask_weight_english) — zero added
# latency — and covers papers AND application/letter documents alike. The
# CHAT loop is deliberately untouched: its standing medium mandate keeps
# tool-calling reliable in every language.
# ---------------------------------------------------------------------------
_SINDHI_WORD_RE = re.compile(r"\bsindhi\b|سنڌي", re.IGNORECASE)
_URDU_WORD_RE = re.compile(r"\burdu\b|اردو", re.IGNORECASE)

LANGUAGE_THINKING_FLOOR: Dict[str, str] = {
    "sindhi": "medium",  # atleast medium — hard floor (user mandate)
    "english": "low",    # band floor — heavy asks ride medium (user mandate)
    "urdu": "medium",    # low-to-medium band — level models take band top
}
LEGACY_LANGUAGE_THINKING_BUDGET: Dict[str, int] = {
    "sindhi": 8192,
    "english": 1024,  # the proven low anchor (band floor)
    "urdu": 4096,     # truly between low and medium
}
# The ENGLISH BAND's heavy end (user mandate: "low to medium thinking ... so
# loadout stays fast") — light stays at the floor above.
ENGLISH_HEAVY_LEVEL = "medium"
ENGLISH_HEAVY_BUDGET = 4096  # the proven urdu anchor — truly low-to-medium
DEFAULT_LANGUAGE = "english"


# THE BAND'S SCALES (deterministic, zero latency): a paper of 15+ questions
# or 60+ marks, or any ask whose words run past this many characters, is a
# HEAVY english call; everything else stays light and fast.
ENGLISH_HEAVY_QUESTIONS = 15
ENGLISH_HEAVY_MARKS = 60
ENGLISH_HEAVY_TEXT_CHARS = 240


def _normalize_language(raw: Optional[str]) -> str:
    lang = (raw or "").strip().lower()
    return lang if lang in LANGUAGE_THINKING_FLOOR else DEFAULT_LANGUAGE


def thinking_floor_for_language(language: Optional[str]) -> str:
    """The mandate floor for a language (english default, sindhi hard floor)."""
    return LANGUAGE_THINKING_FLOOR[_normalize_language(language)]


def ask_weight_english(
    intake: Optional[Dict[str, Any]] = None,
    text: str = "",
    artifact: Optional[Dict[str, Any]] = None,
) -> str:
    """The deterministic low-to-medium BAND pick for ENGLISH engine calls
    (user mandate: \"for english ... use a 3.5 flash with low to medium
    thinking and application so loadout stays fast\"). A LIGHT ask — a short
    paper, a short letter/application — thinks LOW so the loadout stays fast
    on the pinned gemini-3.5-flash engine; a HEAVY one (15+ questions, 60+
    marks, a long topics brief or change request, or editing a big paper)
    thinks MEDIUM. Sindhi/Urdu never read this — their floors are absolute.
    Zero added latency: pure arithmetic, no model, no I/O."""
    def _paper_question_count(a: Optional[Dict[str, Any]]) -> int:
        try:
            return sum(len(s.get("items") or []) for s in ((a or {}).get("sections") or []))
        except (AttributeError, TypeError):
            return 0

    def _header_marks(a: Optional[Dict[str, Any]]) -> int:
        try:
            marks = ((a or {}).get("header") or {}).get("total_marks")
            return int(marks) if marks else 0
        except (AttributeError, TypeError, ValueError):
            return 0

    def _intake_int(d: Optional[Dict[str, Any]], key: str) -> int:
        try:
            return int((d or {}).get(key) or 0)
        except (TypeError, ValueError):
            return 0

    if (
        _intake_int(intake, "question_count") >= ENGLISH_HEAVY_QUESTIONS
        or _intake_int(intake, "total_marks") >= ENGLISH_HEAVY_MARKS
        or _paper_question_count(artifact) >= ENGLISH_HEAVY_QUESTIONS
        or _header_marks(artifact) >= ENGLISH_HEAVY_MARKS
        or len((text or "").strip()) > ENGLISH_HEAVY_TEXT_CHARS
    ):
        return "heavy"
    return "light"


def language_thinking_config(
    types: Any, is_legacy: bool, language: Optional[str], weight: Optional[str] = None
) -> Any:
    """The ThinkingConfig for an engine call: legacy (2.5) models speak
    budgets, current models speak levels — the language floor picks both.
    `weight` ('light' | 'heavy' from ask_weight_english) only moves the
    ENGLISH band's top end; sindhi/urdu keep their mandate floors."""
    lang = _normalize_language(language)
    heavy = weight == "heavy"
    if is_legacy:
        budget = LEGACY_LANGUAGE_THINKING_BUDGET[lang]
        if lang == "english" and heavy:
            budget = ENGLISH_HEAVY_BUDGET
        return types.ThinkingConfig(thinking_budget=budget, include_thoughts=False)
    level = thinking_floor_for_language(lang)
    if lang == "english" and heavy:
        level = ENGLISH_HEAVY_LEVEL
    return types.ThinkingConfig(thinking_level=level, include_thoughts=False)


def _contents_texts(contents: Any) -> List[str]:
    """Every text part of the conversation contents (photos have none)."""
    texts: List[str] = []
    for c in contents or []:
        for part in getattr(c, "parts", None) or []:
            t = getattr(part, "text", None)
            if t:
                texts.append(t)
    return texts


def _texts_language(texts: Any) -> str:
    """Content decides the language: Sindhi-only letters outrank other
    Arabic-script text, and an explicit word (sindhi/سنڌي, urdu/اردو) boosts
    the verdict when the teacher typed the request in Latin script (a Roman
    Urdu or English ask for a Sindhi paper still means a Sindhi paper)."""
    parts: List[str] = []

    def _collect(v: Any) -> None:
        if isinstance(v, str):
            parts.append(v)
        elif isinstance(v, (list, tuple)):
            for x in v:
                _collect(x)
        elif isinstance(v, dict):
            for x in v.values():
                _collect(x)

    _collect(texts)
    text = " ".join(parts)
    if not text.strip():
        return DEFAULT_LANGUAGE
    if _SINDHI_RE.search(text) or _SINDHI_WORD_RE.search(text):
        return "sindhi"
    if _URDU_WORD_RE.search(text):
        return "urdu"
    if _ARABIC_RE.search(text):
        return "urdu"
    return DEFAULT_LANGUAGE


def _generation_language(state: Dict[str, Any], contents: Any) -> str:
    """The language the engine is about to WRITE in: an existing artifact's
    script decides (recompose keeps its language); otherwise the
    conversation's script / explicit language words decide."""
    current, _is_doc = _current_artifact(state)
    if current:
        return _artifact_language(current)
    return _texts_language(_contents_texts(contents))


def _structured_json_call(
    client: Any,
    types: Any,
    system: str,
    user: str,
    conversation_contents: Any = None,
    language: Optional[str] = None,
    model: Optional[str] = None,
    weight: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """One strong-model call pinned to JSON output with the language-aware
    thinking floors (user mandate) + one corrective retry.
    `conversation_contents` (optional) replaces the plain user turn so
    photos/history ride along."""
    is_legacy = PAPER_MODEL.startswith("gemini-2.5")
    thinking = language_thinking_config(types, is_legacy, language, weight)
    gen_model = model or PAPER_MODEL  # the teacher's paper-engine pick
    config = types.GenerateContentConfig(
        temperature=0.35,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=thinking,
        system_instruction=system,
        response_mime_type="application/json",
    )
    base_contents = (
        list(conversation_contents)
        if conversation_contents
        else [types.Content(role="user", parts=[types.Part.from_text(text=user)])]
    )
    if conversation_contents:
        base_contents = list(base_contents) + [
            types.Content(role="user", parts=[types.Part.from_text(text=user)])
        ]

    def _clean_json(raw: str) -> Optional[Dict[str, Any]]:
        txt = (raw or "").strip()
        if txt.startswith("```"):
            txt = txt.strip("`")
            if txt.startswith("json"):
                txt = txt[4:]
        try:
            parsed = json.loads(txt)
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None

    response = client.models.generate_content(model=gen_model, contents=base_contents, config=config)
    parsed = _clean_json((getattr(response, "text", "") or ""))
    if parsed is not None:
        return parsed
    note = types.Content(role="user", parts=[types.Part.from_text(
        text="SYSTEM NOTE: your previous output was not valid JSON for the shape above. "
             "Resend ONLY the corrected complete JSON.")])
    try:
        response2 = client.models.generate_content(
            model=gen_model, contents=list(base_contents) + [note], config=config
        )
    except Exception:
        return None
    return _clean_json((getattr(response2, "text", "") or ""))


def _rotating(client_builder: Any, fn) -> Any:
    """Run `fn(client)` across the key pool, rotating on TRANSIENT errors.
    Persistent errors (auth/schema) raise immediately on the first key."""
    last_exc: Optional[Exception] = None
    for api_key in _candidate_keys():
        client = client_builder(api_key, CALL_TIMEOUT_MS)
        try:
            return fn(client)
        except Exception as exc:  # noqa: BLE001 — classified below
            if _is_transient_error(exc):
                last_exc = exc
                continue
            raise
    assert last_exc is not None
    raise last_exc



# ---------------------------------------------------------------------------
# tool execution — the server-side state machine the agent drives
# ---------------------------------------------------------------------------

_SET_MAX = 4
_SET_DEFAULT_CATEGORIES = ("easy", "moderate", "challenging")


def _sanitize_set_categories(raw: Any) -> List[str]:
    """The set's category labels — 2-4 clean, de-duplicated strings; model
    noise and one-label asks fall back to the balanced default trio."""
    labels: List[str] = []
    for item in raw if isinstance(raw, list) else []:
        if isinstance(item, str) and item.strip():
            label = item.strip()[:40]
            if label and label not in labels:
                labels.append(label)
        if len(labels) >= _SET_MAX:
            break
    if len(labels) < 2:
        return list(_SET_DEFAULT_CATEGORIES)
    return labels


def _ride_paper_set(source: Any, target: Any) -> None:
    """Carry the version set + main pointer from the stored paper onto a
    regenerated candidate — the EXACT discipline of the layout ride: the
    teacher's tabs never die with the regenerated content."""
    if not isinstance(target, dict) or not isinstance(source, dict):
        return
    for key in ("paper_set", "main_index"):
        if source.get(key) is not None:
            target[key] = source[key]


def _normalize_paper_candidate(cand: Any) -> Optional[Dict[str, Any]]:
    """Validate a strong-model PAPER dict the same way _parse_paper_blob does
    (ExamPaperExtraction dump) — an invalid edit never reaches the session."""
    if not isinstance(cand, dict):
        return None
    try:
        from app.schemas.extraction import ExamPaperExtraction
        validated = ExamPaperExtraction.model_validate(cand)
        return json.loads(validated.model_dump_json(exclude_none=False))
    except Exception:
        return None


def _normalize_document_candidate(cand: Any) -> Optional[Dict[str, Any]]:
    """Coerce a strong-model DOCUMENT dict into strict SchoolDocument shape —
    nested bullets flatten, stray lists of dicts flatten, nulls drop out
    (found live: 'cc_line': null rode straight into the session and 500'd
    the PDF render)."""
    if not isinstance(cand, dict):
        return None
    try:
        from app.schemas.document import normalize_document
        normalized = normalize_document(cand)
        # SPACING/AESTHETICS (user mandate): a document may carry its own
        # layout knobs — normalized exactly like a paper's.
        if isinstance(normalized, dict) and isinstance(normalized.get("layout"), dict):
            normalized["layout"] = artifact_layout.normalize_layout(normalized["layout"])
        return normalized
    except Exception:
        return None


def _current_artifact(state: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], bool]:
    """The artifact an edit targets — this turn's production first, else the
    session's stored one. Returns (artifact_json, is_document)."""
    if state.get("paper") is not None:
        return state["paper"], False
    if state.get("document") is not None:
        return state["document"], True
    if state.get("session_paper") is not None:
        return state["session_paper"], False
    if state.get("session_document") is not None:
        return state["session_document"], True
    return None, False


def _save_output_file(state: Dict[str, Any], filename: str, content: bytes, pages: int) -> Optional[str]:
    """Persist a produced PDF through the router's save_file hook. Returns
    the file id the frontend downloads, or None when delivery is unavailable
    (the tool result tells the model honestly)."""
    save = state.get("_save_file")
    if save is None:
        return None
    try:
        return save(filename, content, pages)
    except Exception:
        return None


def _file_stem(name: Optional[str], fallback: str) -> str:
    base = re.sub(r"\.pdf$", "", (name or "").strip(), flags=re.IGNORECASE)
    stem = re.sub(r"[^A-Za-z0-9-_ ]+", "-", base).strip("- ") or fallback
    return stem[:48]


_SINDHI_RE = re.compile(r"[ڪڏٿٽڄڙڱڻں]", re.UNICODE)
_ARABIC_RE = re.compile(r"[\u0600-\u06FF]", re.UNICODE)


def _artifact_language(artifact: Dict[str, Any]) -> str:
    """Same content-decides-language rule the PDF endpoint uses (mirrored
    locally — importing the router would be circular)."""
    parts: List[str] = []

    def _collect(v: Any) -> None:
        if isinstance(v, str):
            parts.append(v)
        elif isinstance(v, list):
            for x in v:
                _collect(x)
        elif isinstance(v, dict):
            for x in v.values():
                _collect(x)

    _collect(artifact or {})
    text = " ".join(parts)
    if not text.strip():
        return "english"
    if _SINDHI_RE.search(text):
        return "sindhi"
    if _ARABIC_RE.search(text):
        return "urdu"
    return "english"


def _render_artifact_pdf(state: Dict[str, Any], artifact: Dict[str, Any], is_document: bool) -> bytes:
    """Render the CURRENT artifact (paper or document) to PDF bytes so the
    watermark skill can stamp the teacher's own paper without an upload."""
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
        path = tmp.name
    try:
        if is_document:
            from app.schemas.document import SchoolDocument
            from app.services.pdf_generator import generate_document_pdf

            generate_document_pdf(
                SchoolDocument.model_validate(artifact),
                path,
                language=_artifact_language(artifact),
                layout=artifact.get("layout"),
            )
        else:
            from app.schemas.extraction import ExamPaperExtraction
            from app.services.pdf_generator import generate_sindhi_pdf

            generate_sindhi_pdf(
                [ExamPaperExtraction.model_validate(artifact)],
                path,
                language=_artifact_language(artifact),
                layout=artifact.get("layout"),
            )
        with open(path, "rb") as f:
            return f.read()
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _batch_read_page(
    client: Any,
    types: Any,
    blob: bytes,
    mime: str,
    goal: str,
    model: Optional[str] = None,
) -> str:
    """One worker read of one page — the BATCH skill's per-page call. Plain
    verbatim transcription (no JSON contract to break); the orchestrator
    does the structuring from the merged transcript."""
    # FOUND LIVE (bug): this function referenced an undefined `gen_model`,
    # so EVERY page read raised NameError — swallowed per-page, the whole
    # batch reported "none of the pages could be read". Workers are pinned
    # to the paper engine unless the caller says otherwise.
    gen_model = model or PAPER_MODEL
    config = types.GenerateContentConfig(
        temperature=0.1,
        max_output_tokens=4_096,
        thinking_config=types.ThinkingConfig(
            thinking_level="low", include_thoughts=False
        ),
        system_instruction=(
            "You are the page-reading worker inside SonarDocs. Read the page "
            "image and transcribe its content verbatim — headings, questions, "
            "options, marks, names, dates, every line, in the page's own "
            "language and script. Preserve the reading order. If a word is "
            "unclear, transcribe your best reading without commentary. Output "
            "ONLY the transcription — no preamble, no notes."
            + (f"\nFocus: {goal}" if goal else "")
        ),
    )
    response = client.models.generate_content(
        model=gen_model,
        contents=[types.Content(role="user", parts=[
            types.Part.from_bytes(data=blob, mime_type=mime),
            types.Part.from_text(text="Transcribe this page completely."),
        ])],
        config=config,
    )
    return (getattr(response, "text", "") or "").strip()


# ---------------------------------------------------------------------------
# THE TEACHER'S LIBRARY — the device-local memory the recall skill searches
# (user mandate: "local storage for retaining memories and past chats and
# add a skill when someone in another chat asks about a past paper they made
# 1 year ago e.g. so use the skill for showing that paper on the screen").
# The CLIENT owns the storage (localStorage, per device — the chats survive
# even when a server instance rotates): every turn carries a compact MEMORY
# INDEX of the chats saved on this device — title, time, the first ask, and
# the artifact's summary. recall_paper searches it DETERMINISTICALLY (smart
# modeling: a real scorer, zero engine calls, so the search can never hang a
# turn and the lite brain can never hallucinate a hit); the matched card
# lands on the teacher's screen and the FULL artifact is pulled from the
# device by chat_id. A paper made a year ago is showable from any chat.
# ---------------------------------------------------------------------------

MEMORY_INDEX_MAX_ENTRIES = 40


def _sanitize_memory_index(raw: Any) -> List[Dict[str, Any]]:
    """The client's library index, normalized. Junk entries drop, strings
    are bounded, the roster is capped — the engine only ever reasons over a
    small, clean roster no matter what the wire carried."""
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in raw[:MEMORY_INDEX_MAX_ENTRIES]:
        if not isinstance(item, dict):
            continue
        cid = str(item.get("id") or "").strip()[:80]
        if not cid:
            continue
        entry: Dict[str, Any] = {"id": cid}
        for key, cap in (
            ("title", 160), ("first_ask", 240), ("created_at", 40), ("updated_at", 40),
        ):
            val = item.get(key)
            if isinstance(val, (str, int, float)) and str(val).strip():
                entry[key] = str(val).strip()[:cap]
        art = item.get("artifact")
        if isinstance(art, dict):
            clean_art: Dict[str, Any] = {}
            for key, cap in (
                ("kind", 20), ("title", 160), ("subject", 80),
                ("class_or_grade", 40), ("language", 20), ("topics_snippet", 400),
            ):
                val = art.get(key)
                if isinstance(val, (str, int, float)) and str(val).strip():
                    clean_art[key] = str(val).strip()[:cap]
            for key in ("questions", "total_marks"):
                val = art.get(key)
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    clean_art[key] = int(val)
            if clean_art:
                entry["artifact"] = clean_art
        out.append(entry)
    return out


# THE TIME READER — a teacher's phrase ("1 year ago", "last month", "2024",
# "3 hafte pehle") becomes a [from, to] epoch window. English AND the
# Roman-Urdu units teachers actually type (saal = year, mahina/mahine =
# month, hafta = week). A bare 4-digit year means that calendar year.
_PERIOD_NUM_RE = re.compile(r"(\d+)\s*(day|week|month|year|hafta|mahina|mahine|saal|sal)", re.IGNORECASE)
_BARE_YEAR_RE = re.compile(r"\b(20\d{2})\b")
_UNIT_SPAN_SECONDS = {
    "day": 86_400.0,
    "week": 7 * 86_400.0,
    "hafta": 7 * 86_400.0,
    "month": 30 * 86_400.0,
    "mahina": 30 * 86_400.0,
    "mahine": 30 * 86_400.0,
    "year": 365 * 86_400.0,
    "saal": 365 * 86_400.0,
    "sal": 365 * 86_400.0,
}


def _period_window(period: str, now: Optional[float] = None) -> Optional[Tuple[float, float]]:
    """The time phrase's window, or None when nothing time-shaped was said."""
    phrase = (period or "").strip().lower()
    if not phrase:
        return None
    now = now if now is not None else time.time()
    day = 86_400.0
    year_match = _BARE_YEAR_RE.search(phrase)
    if year_match:
        y = int(year_match.group(1))
        try:
            start = datetime(y, 1, 1, tzinfo=timezone.utc).timestamp()
            end = datetime(y + 1, 1, 1, tzinfo=timezone.utc).timestamp()
        except ValueError:  # pragma: no cover — 20xx never hits this
            return None
        return (start, min(end, now + day))
    if any(w in phrase for w in ("today", "aaj")):
        return (now - day, now + 60)
    if any(w in phrase for w in ("yesterday", "kal")):
        return (now - 2 * day, now)
    num_match = _PERIOD_NUM_RE.search(phrase)
    if num_match:
        n = int(num_match.group(1))
        span = _UNIT_SPAN_SECONDS.get(num_match.group(2).lower())
        if span:
            # A quarter-unit of slack: "1 year ago" must still catch a chat
            # made 13 months back (the chat's clock, not the calendar's).
            return (now - (n + 0.25) * span, now + 60)
    if "last month" in phrase or "month ago" in phrase:
        return (now - 35 * day, now + 60)
    if "last week" in phrase or "week ago" in phrase:
        return (now - 8.5 * day, now + 60)
    if "last year" in phrase or "year ago" in phrase:
        return (now - 400 * day, now + 60)
    return None


# THE WORD READER — recall tokens drop the grammar noise (English AND the
# Roman-Urdu glue: ka/ki/ke/ko, banao/dikhao/dein...) so "Class 5 ka Sindhi
# paper dikhao" searches for class 5 + sindhi. Short number tokens stay:
# "5" in "class 5" is the whole point; full years are the period's job.
_RECALL_STOPWORDS = frozenset(
    """
    a an the of for in on at to is are was were do does did my me mine your
    you i we our us it its this that these those and or but if then than so
    as about with from into over under again here there when where why how
    all any both each few more most other some such no nor not only own same
    too very can will just should now be been being have has had he she they
    them their his her him what which who whom
    paper pappers chahiye banao bana banaye banayen banai dikhao dikha
    dekhao dekh dein dena karo kar ke ka ki ko kya hai hain tha thi ho aur
    ek aik woh wo jo mujhe mera meri hamara purana purani old previous last
    make made show find search want need please give nikalo nikal wala wali
    """.split()
)


def _recall_tokens(text: str) -> List[str]:
    """The searchable words of a query — lowercase, grammar noise dropped."""
    tokens = re.findall(r"[\w\u0600-\u06FF]+", (text or "").lower())
    keep: List[str] = []
    for tok in tokens:
        if tok.isdigit():
            if len(tok) <= 2:  # class numbers, marks — but not years
                keep.append(tok)
            continue
        if len(tok) >= 2 and tok not in _RECALL_STOPWORDS:
            keep.append(tok)
    return keep


def _library_entry_time(entry: Dict[str, Any]) -> float:
    """The chat's recency anchor — created_at parsed leniently (ISO from
    the client; anything unparseable sinks to 0 and sorts last)."""
    raw = str(entry.get("created_at") or entry.get("updated_at") or "")
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except (ValueError, TypeError):
        return 0.0


def _library_entry_text(entry: Dict[str, Any]) -> str:
    art = entry.get("artifact") or {}
    return " ".join(
        str(entry.get(k) or "") for k in ("title", "first_ask")
    ) + " " + " ".join(
        str(art.get(k) or "") for k in ("title", "subject", "class_or_grade", "topics_snippet")
    )


def _library_entry_strong_text(entry: Dict[str, Any]) -> str:
    """The fields a hit WEIGHTS most — the artifact's own identity."""
    art = entry.get("artifact") or {}
    return " ".join(
        str(art.get(k) or "") for k in ("title", "subject", "class_or_grade")
    )


def recall_paper_from_library(
    index: List[Dict[str, Any]],
    query: str,
    period: str = "",
    now: Optional[float] = None,
) -> Dict[str, Any]:
    """THE SMART MATCHER (user mandate: "use smart modeling and thinking"):
    a deterministic scorer over the device library. Time window first (SOFT:
    an empty window never kills a strong keyword match — the chat's clock
    drifts from the teacher's memory); then token hits weighted by where
    they land (the artifact's subject/class beats prose); recency as the
    tiebreak. Zero engine calls, zero hallucination: what comes back is
    what the teacher actually made."""
    entries = [e for e in (index or []) if isinstance(e, dict) and e.get("id")]
    now = now if now is not None else time.time()
    if not entries:
        return {"found": False, "match": None, "alternates": [], "score": 0, "reason": "empty library"}

    window = _period_window(period, now=now)
    query_tokens = _recall_tokens(query)

    def score_of(entry: Dict[str, Any]) -> int:
        text = _library_entry_text(entry).lower()
        strong = _library_entry_strong_text(entry).lower()
        score = 0
        for tok in query_tokens:
            if tok in strong:
                score += 3
            elif tok in text:
                score += 2
        return score

    def in_window(entry: Dict[str, Any]) -> bool:
        return bool(window) and window[0] <= _library_entry_time(entry) <= window[1]

    # THE RANK: keyword strength first (a STRONG match the teacher described
    # beats the clock — memory of "1 year" is fuzzier than memory of "Class 5
    # Sindhi"), then the time window, then recency. A window that matched
    # nothing still searches the whole library (the soft fallback).
    scored = sorted(
        entries,
        key=lambda e: (-score_of(e), 0 if in_window(e) else 1, -_library_entry_time(e)),
    )
    best = scored[0]
    best_score = score_of(best)
    query_has_tokens = bool(query_tokens)

    if query_has_tokens and best_score <= 0:
        return {
            "found": False, "match": None, "alternates": [], "score": 0,
            "reason": "no keyword match", "period_missed": bool(window),
        }
    alternates = [
        {
            "id": e.get("id"),
            "title": e.get("title"),
            "created_at": e.get("created_at"),
            "artifact": e.get("artifact"),
        }
        for e in scored[1:4]
        if score_of(e) > 0 or not query_has_tokens
    ]
    return {
        "found": True,
        "match": best,
        "score": best_score,
        "alternates": alternates,
        "period_missed": bool(window) and not in_window(best),
    }


def _library_ask_words(text: str) -> bool:
    """The teacher's words plainly ask to SEE a paper they made before —
    a show/find verb + an artifact noun + an oldness/time marker (English
    and the Roman-Urdu teachers actually type). The LIBRARY NET's trigger."""
    t = (text or "").lower()
    return bool(
        re.search(
            r"\b(show|find|open|see|bring|get|dikha|dikhao|dekhao|dekha|nikal|nikalo|lao|mila)\b",
            t,
        )
        and re.search(
            r"\b(paper|papers|test|tests|exam|exams|letter|letters|worksheet|worksheets|"
            r"document|documents|quiz|quizzes|mcq|mcqs)\b",
            t,
        )
        and re.search(
            r"\b(old|previous|last|purana|purani|purane|pichla|pichle|pichhli|year|month|"
            r"week|saal|sal|mahina|mahine|hafta|pehle|ago|20\d\d)\b",
            t,
        )
    )


def _execute_tool(
    name: str,
    args: Dict[str, Any],
    state: Dict[str, Any],
) -> Tuple[bool, Dict[str, Any]]:
    """Execute one tool call against the turn state. Returns (ok, payload)
    that goes back to the model as the function response.

    compose_paper / edit_artifact / create_document are NOT handled here —
    their strong-model calls must rotate keys, so the agent loop resolves the
    candidates first and passes them through state["_compose_candidate"] /
    state["_edit_candidate"] / state["_doc_candidate"]; the branches below
    only do the bookkeeping (paper, document, intake, tool_events).
    """
    if name == TOOL_ASK_DETAILS:
        panel = _sanitize_question_panel(args)
        if not panel["questions"]:
            return False, {
                "asked": False,
                "error": (
                    "The panel came back empty — rebuild it with at least one "
                    "question (id + label; options for choice/multi cards)."
                ),
            }
        state["tool_events"].append({"type": "asked_details", "panel": panel})
        state["_interrogate_ran"] = True  # an interrogation skill ran this turn
        return True, {
            "asked": True,
            "questions": len(panel["questions"]),
            "note": (
                "The question cards just popped up on the teacher's screen as an "
                "interactive panel — do NOT repeat the questions in your reply. "
                "Write ONE short warm sentence (why you need these details), then "
                "stop. Their answers arrive as the next message: save_intake every "
                "answer, and call compose_paper the moment the essentials are "
                "complete."
            ),
        }

    if name == TOOL_INTERROGATE:
        # THE MANDATORY INTERROGATION (user mandate: the interrogation is a
        # skill execution the AI MUST run before making a document, and the
        # AI personalizes its message to ease things). Same card machinery as
        # ask_details; the event type is its own so the UI, the gate's
        # transcript memory and the rail all see the interrogation happened.
        panel = _sanitize_question_panel(args)
        if not panel["questions"]:
            return False, {
                "asked": False,
                "error": (
                    "The interrogation panel came back empty — rebuild it with at "
                    "least one question (id + label; options for choice/multi "
                    "cards, pre-filled with what you already know)."
                ),
            }
        state["tool_events"].append({"type": "interrogated", "panel": panel})
        state["_interrogate_ran"] = True
        return True, {
            "asked": True,
            "interrogated": True,
            "questions": len(panel["questions"]),
            "note": (
                "The interrogation cards just popped up on the teacher's screen as "
                "an interactive panel — do NOT repeat the questions in your reply. "
                "Write ONE short warm sentence PERSONALIZED to their request (name "
                "what they asked for), then STOP. Do NOT call compose_paper / "
                "create_document until the answers arrive as the next message — "
                "then save_intake every answer and compose in that same turn."
            ),
        }

    if name == TOOL_RECALL_PAPER:
        # THE LIBRARY SKILL (user mandate): search the device-local chat
        # library the teacher's client sent with this turn. Deterministic —
        # zero engine calls — so the search is instant and can never invent
        # a paper. The matched chat lands on the teacher's screen as a
        # library card; the FULL artifact is pulled from the device by
        # chat_id (the card renders it — Open puts the old paper on screen).
        index = state.get("_memory_index") or []
        query = str((args or {}).get("query") or "").strip()[:300]
        period = str((args or {}).get("period") or "").strip()[:60]
        if not index:
            state["tool_events"].append({
                "type": "recalled", "found": False, "query": query,
                "empty_library": True,
            })
            return True, {
                "found": False,
                "note": (
                    "This device's library is empty — no past chats are saved on it "
                    "yet. Say that plainly and offer to make a fresh one."
                ),
            }
        result = recall_paper_from_library(index, query, period)
        match = result.get("match")
        if result.get("found") and isinstance(match, dict):
            art = match.get("artifact") or {}
            state["tool_events"].append({
                "type": "recalled",
                "found": True,
                "query": query,
                "chat_id": match.get("id"),
                "chat_title": match.get("title"),
                "created_at": match.get("created_at"),
                "artifact": art or None,
                "alternates": result.get("alternates") or [],
                "period_missed": bool(result.get("period_missed")),
            })
            label = art.get("title") or match.get("title") or "the old paper"
            return True, {
                "found": True,
                "chat_title": match.get("title"),
                "created_at": match.get("created_at"),
                "artifact_summary": art or None,
                "alternates": len(result.get("alternates") or []),
                "note": (
                    "The match just popped up on the teacher's screen as a library card "
                    f"with '{label}' ready to open — do NOT re-describe its content. "
                    "Confirm in ONE short warm sentence (name the paper and when it was "
                    "made"
                    + (
                        "; mention honestly that its date does not exactly match the time "
                        "they said"
                        if result.get("period_missed")
                        else ""
                    )
                    + "). If they want it remade or changed, its details are KNOWN — "
                    "pre-fill the interrogation cards with them instead of asking again."
                ),
            }
        state["tool_events"].append({
            "type": "recalled", "found": False, "query": query, "period": period,
        })
        return True, {
            "found": False,
            "note": (
                "Nothing in the device library matches that ask. Say so plainly — "
                "never invent a past paper — and offer to make a fresh one."
            ),
        }

    if name == TOOL_OPEN_CAMERA:
        reason = str((args or {}).get("reason") or "").strip()[:200]
        state["tool_events"].append({"type": "camera_opened", "reason": reason})
        return True, {
            "camera_opened": True,
            "what_happens_next": (
                "The camera just opened on the teacher's screen; their NEXT message "
                "will carry the photo. Say one short warm sentence about it. When the "
                "photo arrives, read it and save_intake what you recognize."
            ),
        }

    if name == TOOL_SAVE_INTAKE:
        fields = (args or {}).get("fields") or {}
        state["intake"] = _merge_intake(state.get("intake"), fields)
        missing = _missing_essentials(state["intake"])
        state["tool_events"].append({"type": "intake_saved", "fields": {
            k: v for k, v in state["intake"].items() if v and k != "ready"
        }})
        payload: Dict[str, Any] = {
            "saved": True,
            "intake": state["intake"],
            "missing_essentials": missing,
        }
        if len(missing) >= 2:
            payload["guidance"] = (
                f"Still missing {len(missing)} essentials. Call {TOOL_INTERROGATE} "
                "with them as cards (most important first) and reply ONE warm "
                "PERSONALIZED sentence — the cards do the asking. When the "
                "answers arrive, save_intake them and call compose_paper the "
                "moment the essentials are complete."
            )
        elif missing:
            payload["guidance"] = (
                "One essential is missing — ask it in ONE simple question in the "
                "teacher's language. When the essentials are known — or the "
                "teacher says just make it / grows impatient — call compose_paper "
                "in that same turn."
            )
        else:
            payload["guidance"] = (
                "Essentials are known — call compose_paper in this same turn unless "
                "the teacher explicitly wants to add more first."
            )
        return True, payload

    if name == TOOL_COMPOSE_PAPER:
        # The interrogation gate closed on this request (loop verdict) —
        # return the blocked payload so the model interrogates instead of
        # composing blind. (Gate enforcement lives in the loop, which
        # evaluates the PROJECTED intake and skips the strong-model call;
        # this branch only replays the verdict.)
        blocked = state.get("_compose_blocked")
        if blocked is not None:
            return False, blocked
        candidate = state.get("_compose_candidate")
        if candidate:
            n, marks = _count_paper(candidate)
            state["paper"] = candidate
            # ONE artifact slot: a fresh paper replaces any live document.
            state["document"] = None
            state["intake"] = _merge_intake(state.get("intake"), {"ready": True})
            state["tool_events"].append(
                {"type": "paper_composed", "questions": n, "total_marks": marks}
            )
            return True, {
                "composed": True,
                "questions": n,
                "total_marks": marks,
                "note": (
                    "The paper is already on the teacher's screen as a preview with "
                    "download and share buttons. Confirm in ONE short warm sentence; "
                    "never repeat the paper's content."
                ),
            }
        return False, {
            "composed": False,
            "error": (
                "Paper generation hiccup — tell the teacher plainly that you could "
                "not finish the paper right now and ask them to say 'go on' to try "
                "again."
            ),
        }

    if name == TOOL_COMPOSE_PAPER_SET:
        blocked = state.get("_set_blocked")
        if blocked is not None:
            return False, blocked
        entries = state.get("_set_candidate")
        if not entries:
            return False, {
                "composed": False,
                "error": (
                    "Paper-set generation hiccup — tell the teacher plainly that "
                    "you could not finish the set right now and ask them to say "
                    "'go on' to try again."
                ),
            }
        good = [e for e in entries if e.get("paper")]
        if len(good) < 2:
            return False, {
                "composed": False,
                "error": (
                    "Only one paper of the set finished — tell the teacher "
                    "honestly and ask them to say 'go on' to try the set again."
                ),
            }
        categories = [e["category"] for e in good]
        primary = json.loads(json.dumps(good[0]["paper"]))
        # The SET rides the stored paper (same discipline as layout): the
        # tabs render from it and the deterministic select_version swap
        # moves the main pointer without any model call.
        primary["paper_set"] = [
            {"category": e["category"], "paper": e["paper"]} for e in good
        ]
        primary["main_index"] = 0
        state["paper"] = primary
        state["document"] = None
        state["intake"] = _merge_intake(state.get("intake"), {"ready": True})
        state["tool_events"].append({
            "type": "paper_set_composed",
            "count": len(good),
            "categories": categories,
        })
        return True, {
            "composed": True,
            "set": True,
            "count": len(good),
            "categories": categories,
            "note": (
                f"The {len(good)}-paper set is on the teacher's screen as "
                "labelled, tabbed versions with download and share. Name the "
                "categories in ONE short warm sentence; never repeat the "
                "papers' content."
            ),
        }

    if name == TOOL_EDIT_ARTIFACT:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "edited": False,
                "error": (
                    "Nothing to edit yet — no paper or document exists. Call "
                    "compose_paper (or create_document) first, then edit."
                ),
            }
        candidate = state.get("_edit_candidate")
        report = state.get("_edit_report") or {}
        if candidate:
            if is_doc:
                before_doc = current
                state["document"] = candidate
                state["paper"] = None
                state["tool_events"].append({
                    "type": "document_edited",
                    "template": candidate.get("template") or "",
                    "applied": report.get("applied") or [],
                    "rejected": report.get("rejected") or [],
                    "path": report.get("path") or "",
                    "counts": {
                        "before": {"paragraphs": _count_document(before_doc)},
                        "after": {"paragraphs": _count_document(candidate)},
                    },
                })
                return True, {
                    "edited": True,
                    "artifact": "document",
                    "what_changed": report.get("detail") or "",
                    "applied": report.get("applied") or [],
                    "rejected": report.get("rejected") or [],
                    "counts": {
                        "before": {"paragraphs": _count_document(before_doc)},
                        "after": {"paragraphs": _count_document(candidate)},
                    },
                    "note": (
                        "The updated document is on the teacher's screen. Confirm in "
                        "ONE short warm sentence; report EXACTLY what_changed and "
                        "nothing more — never repeat its content."
                    ),
                }
            n, marks = _count_paper(candidate)
            n_before, marks_before = _count_paper(current)
            state["paper"] = candidate
            state["document"] = None
            state["tool_events"].append({
                "type": "paper_composed", "questions": n, "total_marks": marks,
                "edited": True,
                "applied": report.get("applied") or [],
                "rejected": report.get("rejected") or [],
                "path": report.get("path") or "",
                "counts": {
                    "before": {"questions": n_before, "total_marks": marks_before},
                    "after": {"questions": n, "total_marks": marks},
                },
            })
            return True, {
                "edited": True,
                "artifact": "paper",
                "questions": n,
                "total_marks": marks,
                "what_changed": report.get("detail") or "",
                "applied": report.get("applied") or [],
                "rejected": report.get("rejected") or [],
                "counts": {
                    "before": {"questions": n_before, "total_marks": marks_before},
                    "after": {"questions": n, "total_marks": marks},
                },
                "note": (
                    "The updated paper is on the teacher's screen. Confirm in ONE "
                    "short warm sentence; report EXACTLY what_changed and nothing "
                    "more — never repeat the paper's content."
                ),
            }
        return False, {
            "edited": False,
            "detail": report.get("detail") or "",
            "error": (
                "The edit did NOT go through — nothing on the artifact changed. "
                "Tell the teacher plainly that the change did not stick this "
                "moment and ask them to say 'go on' to try again (or to say the "
                "change in a slightly different way). NEVER claim the edit "
                "happened."
            ),
        }

    if name == TOOL_CREATE_DOCUMENT:
        blocked = state.get("_doc_blocked")
        if blocked is not None:
            return False, blocked
        candidate = state.get("_doc_candidate")
        if candidate:
            template = candidate.get("template") or str((args or {}).get("template") or "letter")
            state["document"] = candidate
            # ONE artifact slot: a fresh document replaces any live paper.
            state["paper"] = None
            state["tool_events"].append({
                "type": "document_created", "template": template,
            })
            return True, {
                "created": True,
                "template": template,
                "note": (
                    "The document is on the teacher's screen as a preview with "
                    "download and share buttons. Confirm in ONE short warm sentence; "
                    "never repeat its content. Changes come later through "
                    "edit_artifact."
                ),
            }
        return False, {
            "created": False,
            "error": (
                "Document generation hiccup — tell the teacher plainly that you "
                "could not finish the document right now and ask them to say "
                "'go on' to try again."
            ),
        }

    if name in (TOOL_EXPORT_PDF, TOOL_SHARE_PAPER):
        # Delivery tools: an artifact must exist — the one produced THIS turn
        # or the session's existing artifact (state["session_paper"] /
        # state["session_document"]). The PDF itself is rendered on demand by
        # /api/compose/{id}/pdf, so the tool only validates and signals the UI
        # (pdf_ready / share_requested).
        has_artifact = (
            state.get("paper") is not None
            or state.get("document") is not None
            or state.get("session_paper") is not None
            or state.get("session_document") is not None
        )
        if not has_artifact:
            return False, {
                "ready": False,
                "error": (
                    "There is no paper or document yet — nothing to deliver. Call "
                    "compose_paper or create_document first, then try again."
                ),
            }
        event_type = "pdf_ready" if name == TOOL_EXPORT_PDF else "share_requested"
        state["tool_events"].append({"type": event_type})
        return True, {
            "ready": True,
            event_type: True,
            "note": (
                "The teacher's screen now shows the download button / share sheet "
                "for the paper's PDF. Confirm in one short warm sentence."
            ),
        }

    if name == TOOL_CHECK_PAPER:
        paper_now = state.get("paper") or state.get("session_paper")
        if paper_now is None:
            return False, {
                "checked": False,
                "error": "There is no paper yet — compose it first, then check it.",
            }
        try:
            from app.schemas.extraction import ExamPaperExtraction
            from app.services.validator import validate_exam_paper

            extraction = ExamPaperExtraction.model_validate(paper_now)
            issues = validate_exam_paper(extraction)
            compact = [
                {"severity": i.severity, "field": i.field_path, "message": i.message}
                for i in issues[:10]
            ]
            state["tool_events"].append({"type": "paper_checked", "issues": len(issues)})
            if issues:
                return True, {
                    "checked": True,
                    "issue_count": len(issues),
                    "issues": compact,
                    "note": (
                        "Report every issue plainly in the teacher's language and fix "
                        "the paper by calling compose_paper again (the checks run on "
                        "the result automatically next time)."
                    ),
                }
            return True, {
                "checked": True,
                "issue_count": 0,
                "note": "The paper passes every check — say so in one short sentence.",
            }
        except Exception as exc:  # noqa: BLE001 — reported to the model, never raised
            return False, {"checked": False, "error": f"Check failed: {exc.__class__.__name__}"}

    if name == TOOL_LOOKUP_MEMORY:
        db = state.get("_db")
        institution_id = state.get("_institution_id")
        if db is None or not institution_id:
            return False, {
                "error": (
                    "Institutional memory is not connected to this chat. Tell the "
                    "teacher plainly that the school memory is unavailable right now."
                )
            }
        try:
            from app.services.memory_engine import InstitutionalMemoryService

            query = str((args or {}).get("query") or "").strip()[:120]
            rows = InstitutionalMemoryService.list_memories(
                db, institution_id, search=query or None, is_active=True
            )
            entries = [
                {
                    "title": r.title,
                    "category": r.category,
                    "key_pattern": r.key_pattern,
                    "accepted_value": r.canonical_value,
                    "guidance": r.context_guidance,
                }
                for r in rows[:20]
            ]
            state["tool_events"].append({"type": "memory_lookup", "count": len(entries)})
            return True, {
                "entries": entries,
                "note": (
                    "These are the school's verified rules — honour them when writing "
                    "or rebuilding the paper."
                    if entries
                    else "The school has no stored rules for that yet."
                ),
            }
        except Exception as exc:  # noqa: BLE001
            return False, {"error": f"Memory lookup failed: {exc.__class__.__name__}"}

    if name == TOOL_REMEMBER_CORRECTION:
        db = state.get("_db")
        institution_id = state.get("_institution_id")
        if db is None or not institution_id:
            return False, {
                "error": (
                    "Institutional memory is not connected to this chat. Tell the "
                    "teacher plainly that the school memory is unavailable right now."
                )
            }
        key_pattern = str((args or {}).get("key_pattern") or "").strip()[:255]
        canonical = str((args or {}).get("canonical_value") or "").strip()[:255]
        title = str((args or {}).get("title") or "").strip()[:255]
        if not key_pattern or not canonical:
            return False, {
                "error": (
                    "A correction needs BOTH the pattern to watch for and the "
                    "accepted value. Ask the teacher for the exact accepted spelling "
                    "if it is missing."
                )
            }
        try:
            from app.schemas.memory import MemoryEntryCreate
            from app.services.memory_engine import InstitutionalMemoryService

            data = MemoryEntryCreate(
                category="handwriting_confusion",
                title=title or f"Verified correction: {canonical}",
                key_pattern=key_pattern,
                canonical_value=canonical,
                context_guidance=(
                    f"When the pattern '{key_pattern}' appears (written or spoken), the "
                    f"accepted reading is '{canonical}' — confirmed by the teacher in chat."
                ),
                verified_by="chat-agent",
            )
            entry = InstitutionalMemoryService.create_memory(db, institution_id, data)
            state["tool_events"].append({
                "type": "memory_saved",
                "title": entry.title,
            })
            return True, {
                "saved": True,
                "title": entry.title,
                "note": (
                    "The correction is stored permanently. Confirm warmly in one "
                    "short sentence — every future paper honours it."
                ),
            }
        except Exception as exc:  # noqa: BLE001
            return False, {"error": f"Could not save the correction: {exc.__class__.__name__}"}

    if name == TOOL_MERGE_PDFS:
        try:
            merged, pages = pdf_tools.merge_pdfs(state.get("files") or [])
        except pdf_tools.PdfSkillError as exc:
            return False, {"merged": False, "error": str(exc)}
        except Exception:  # noqa: BLE001 — reported to the model, never raised
            return False, {
                "merged": False,
                "error": (
                    "The merge failed on those files — ask the teacher to attach "
                    "them again (unprotected, standard PDFs work best)."
                ),
            }
        file_id = _save_output_file(state, "merged.pdf", merged, pages)
        if file_id is None:
            return False, {
                "merged": False,
                "error": "File delivery is unavailable in this chat right now — tell the teacher plainly.",
            }
        state["tool_events"].append({
            "type": "file_ready", "file_id": file_id,
            "filename": "merged.pdf", "pages": pages, "kind": "merged",
        })
        return True, {
            "merged": True,
            "filename": "merged.pdf",
            "pages": pages,
            "note": (
                "The merged PDF is ready — the teacher's screen shows a one-tap "
                "download button for merged.pdf. Confirm in ONE short warm sentence."
            ),
        }

    if name == TOOL_EXTRACT_PAGES:
        try:
            fname, data = pdf_tools.resolve_file(state, (args or {}).get("file"), "extract")
            spec = str((args or {}).get("pages") or "").strip()
            stem = _file_stem(fname, "pages")
            produced: List[Dict[str, Any]] = []
            if spec:
                out, pages = pdf_tools.extract_pages(data, spec)
                short = re.sub(r"[^0-9,\-]", "", spec)[:24]
                out_name = f"{stem}-pages-{short}.pdf" if short else f"{stem}-extract.pdf"
                file_id = _save_output_file(state, out_name, out, pages)
                if file_id is None:
                    return False, {
                        "extracted": False,
                        "error": "File delivery is unavailable in this chat right now — tell the teacher plainly.",
                    }
                state["tool_events"].append({
                    "type": "file_ready", "file_id": file_id,
                    "filename": out_name, "pages": pages, "kind": "extracted",
                })
                produced.append({"filename": out_name, "pages": pages})
            else:
                pieces, total = pdf_tools.split_all_pages(data)
                for no, content in pieces:
                    out_name = f"{stem}-page-{no}.pdf"
                    file_id = _save_output_file(state, out_name, content, 1)
                    if file_id is None:
                        return False, {
                            "extracted": False,
                            "error": "File delivery is unavailable in this chat right now — tell the teacher plainly.",
                        }
                    state["tool_events"].append({
                        "type": "file_ready", "file_id": file_id,
                        "filename": out_name, "pages": 1, "kind": "split",
                    })
                    produced.append({"filename": out_name, "pages": 1})
                pages = total
        except pdf_tools.PdfSkillError as exc:
            return False, {"extracted": False, "error": str(exc)}
        except Exception:  # noqa: BLE001
            return False, {
                "extracted": False,
                "error": (
                    "The page extraction failed on that file — ask the teacher to "
                    "attach it again (unprotected, standard PDFs work best)."
                ),
            }
        return True, {
            "extracted": True,
            "files": produced,
            "note": (
                "The extracted PDF(s) are ready — each shows a one-tap download "
                "button on the teacher's screen. Confirm in ONE short warm "
                "sentence; never list every file name back."
            ),
        }

    if name == TOOL_WATERMARK_PDF:
        text = str((args or {}).get("text") or "").strip()
        file_arg = str((args or {}).get("file") or "").strip()
        try:
            if file_arg or state.get("files"):
                fname, data = pdf_tools.resolve_file(state, file_arg or None, "watermark")
                out_name = f"{_file_stem(fname, 'pages')}-watermarked.pdf"
            else:
                artifact, is_doc = _current_artifact(state)
                if artifact is None:
                    return False, {
                        "watermarked": False,
                        "error": (
                            "There is nothing to stamp yet — attach the PDF to watermark, "
                            "or compose a paper/document first."
                        ),
                    }
                data = _render_artifact_pdf(state, artifact, is_doc)
                out_name = "watermarked-paper.pdf" if not is_doc else "watermarked-document.pdf"
            if not text:
                school = (state.get("intake") or {}).get("school_name")
                text = str(school).strip() if school else "DRAFT"
            out, pages = pdf_tools.watermark_pdf(data, text)
        except pdf_tools.PdfSkillError as exc:
            return False, {"watermarked": False, "error": str(exc)}
        except Exception:  # noqa: BLE001
            return False, {
                "watermarked": False,
                "error": (
                    "The watermark could not be applied to that file — ask the "
                    "teacher to attach it again (unprotected, standard PDFs work best)."
                ),
            }
        file_id = _save_output_file(state, out_name, out, pages)
        if file_id is None:
            return False, {
                "watermarked": False,
                "error": "File delivery is unavailable in this chat right now — tell the teacher plainly.",
            }
        state["tool_events"].append({
            "type": "file_ready", "file_id": file_id,
            "filename": out_name, "pages": pages, "kind": "watermarked",
        })
        return True, {
            "watermarked": True,
            "filename": out_name,
            "pages": pages,
            "watermark_text": text,
            "note": (
                "The watermarked PDF is ready — the teacher's screen shows a "
                "one-tap download button. Confirm in ONE short warm sentence."
            ),
        }

    if name == TOOL_SET_LAYOUT:
        # THE ORCHESTRATOR-WORKER LAYOUT SKILL (user mandate: "the lite model
        # claimed it changed the lines and layout but nothing moved"). Pure
        # deterministic Python — no model call — so the result the orchestrator
        # reports IS the truth. The knobs ride INSIDE the artifact JSON, so the
        # change persists with the session and reaches preview + PDF.
        target = str((args or {}).get("target") or "").strip().lower()
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "applied": False,
                "error": (
                    "There is no paper or document yet — nothing to format. "
                    "Compose one first (compose_paper / create_document), then "
                    "set the layout."
                ),
            }
        # An explicit target that does not match the live artifact is honest
        # friction, not a guess: the model re-targets next step.
        if target in ("paper", "document") and target != ("document" if is_doc else "paper"):
            return False, {
                "applied": False,
                "error": (
                    f"The artifact on screen is a {('document' if is_doc else 'paper')}, "
                    f"not a {target}. Call set_layout again with the right target "
                    "(or omit it)."
                ),
            }
        requested = {
            k: v
            for k, v in (args or {}).items()
            if k in artifact_layout.LAYOUT_FIELDS
        }
        # DEEP-COPY BEFORE MUTATING (found live in production): SQLAlchemy
        # skips the UPDATE when the assigned JSON equals the committed value —
        # and mutating the session's loaded dict in place makes them the SAME
        # object, so the layout silently vanished on reload. The worker
        # mutates a copy; the stored dict stays pristine (clean committed
        # state), so the promoted result genuinely differs and persists.
        working = copy.deepcopy(current)
        try:
            new_layout, changed = artifact_layout.apply_layout(working, requested)
        except artifact_layout.LayoutSkillError as exc:
            return False, {"applied": False, "error": str(exc)}
        # Promote the MUTATED COPY UNCONDITIONALLY (found latent in the
        # overhaul review: the old promote-guard skipped when this turn
        # already had a paper — edit_artifact + set_layout in ONE turn kept
        # the edit but SILENTLY DROPPED the layout, while the chip still
        # claimed the margin moved. The copy was deep-copied FROM the
        # current artifact, so promoting it over the turn's result carries
        # everything forward — the same discipline the look safety net
        # applies).
        if is_doc:
            state["document"] = working
            state["paper"] = None
        else:
            state["paper"] = working
            state["document"] = None
        state["tool_events"].append({
            "type": "layout_changed",
            "changed": {f: d["to"] for f, d in changed.items()},
        })
        return True, {
            "applied": True,
            "changed": changed,
            "layout": new_layout,
            "summary": artifact_layout.describe_changed(changed),
            "note": (
                "The layout change is REAL and already on the teacher's screen "
                "(preview re-rendered). Confirm in ONE short warm sentence using "
                "the summary — never claim more than the summary says."
            ),
        }

    if name == TOOL_RUN_BATCH:
        # THE BATCH SKILL (user mandate: "preserve the batch thing as tool
        # not as a UI") — the multi-page reading pipeline as a chat power.
        # One careful worker read per attached photo, in order, with LIVE
        # per-page progress; the merged transcript rides back as the tool
        # result so the orchestrator can save_intake / compose from it. No
        # new UI surface — the skill lives entirely inside the conversation.
        images = state.get("_images") or []
        if not images:
            return False, {
                "read": False,
                "error": (
                    "No photos arrived this turn — ask the teacher to attach "
                    "the pages (paperclip or camera), then call run_batch_ocr "
                    "again."
                ),
            }
        progress = state.get("_progress")
        goal = str((args or {}).get("goal") or "").strip()[:200]
        pages_out: List[Dict[str, Any]] = []
        for idx, url in enumerate(images[:MAX_BATCH_PAGES], 1):
            if callable(progress):
                _emit_progress(progress, {
                    "type": "skill", "skill": TOOL_RUN_BATCH,
                    "status": "running",
                    "detail": f"page {idx} of {min(len(images), MAX_BATCH_PAGES)}",
                })
            try:
                blob, mime = _decode_data_url(url)
                text = _rotating(
                    _get_or_build_client,
                    lambda client: _batch_read_page(
                        client, types, blob, mime, goal, model=paper_model_used
                    ),  # noqa: B023 — loop-local use
                )
                pages_out.append({"page": idx, "text": (text or "").strip()[:4_000]})
            except Exception:  # noqa: BLE001 — one bad page never kills the batch
                pages_out.append({"page": idx, "text": None})
        readable = [p for p in pages_out if p.get("text")]
        if not readable:
            return False, {
                "read": False,
                "error": (
                    "None of the pages could be read — ask the teacher to "
                    "send them again, sharper and well-lit, one or two at a "
                    "time."
                ),
            }
        state["tool_events"].append({
            "type": "batch_read", "pages": len(images), "read": len(readable),
        })
        transcript = "\n\n".join(
            f"--- page {p['page']} ---\n{p['text']}" for p in readable
        )
        return True, {
            "read": True,
            "pages": len(images),
            "readable": len(readable),
            "unreadable_pages": [p["page"] for p in pages_out if not p.get("text")],
            "transcript": transcript[:16_000],
            "note": (
                "The full batch transcript is above. save_intake everything "
                "useful for the task at hand; if the essentials for a paper "
                "are now known, compose in this same turn. Tell the teacher "
                "honestly which pages (if any) could not be read."
            ),
        }

    # ---- THE SURGICAL SKILLS (papers only; documents edit via
    # edit_artifact). Four are pure workers; add_questions consumes the
    # pre-built engine candidate. Every branch promotes a REAL mutated copy
    # (apply/append/shuffle never touch the caller's dict) — the same
    # deep-copy discipline as set_layout, so SQLAlchemy always sees the
    # UPDATE.

    if name == TOOL_ADD_QUESTIONS:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "added": 0,
                "error": (
                    "There is no paper yet — call compose_paper first, then "
                    "add questions to it."
                ),
            }
        if is_doc:
            return False, {
                "added": 0,
                "error": (
                    "This skill adds questions to a PAPER. For the document "
                    "on the teacher's screen use edit_artifact."
                ),
            }
        items = state.get("_add_items") or []
        if not items:
            return False, {
                "added": 0,
                "error": (
                    "Question generation hiccup — tell the teacher plainly "
                    "that the new questions could not be written right now "
                    "and ask them to say 'go on' to try again."
                ),
            }
        section_ref = str((args or {}).get("section") or "").strip() or None
        result = edit_ops.append_items(current, items, section_ref)
        if not result.get("applied"):
            return False, {
                "added": 0,
                "error": (
                    edit_ops.describe_report(result)
                    or "the questions could not be added"
                ),
            }
        candidate = result["artifact"]
        state["paper"] = candidate
        state["document"] = None
        n, marks = _count_paper(candidate)
        state["tool_events"].append({
            "type": "questions_added",
            "added": len(items),
            "questions": n,
            "total_marks": marks,
            "detail": edit_ops.describe_report(result),
        })
        return True, {
            "added": len(items),
            "questions": n,
            "total_marks": marks,
            "what_changed": edit_ops.describe_report(result),
            "note": (
                "The new questions are already on the teacher's screen — "
                "appended, renumbered, totals recomputed. Confirm in ONE "
                "short warm sentence using what_changed; never list the new "
                "questions back."
            ),
        }

    if name == TOOL_REMOVE_QUESTIONS:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "removed": 0,
                "error": "There is no paper yet — compose it first, then remove questions.",
            }
        if is_doc:
            return False, {
                "removed": 0,
                "error": (
                    "This skill removes questions from a PAPER. For the "
                    "document on the teacher's screen use edit_artifact."
                ),
            }
        raw_match = (args or {}).get("match")
        if isinstance(raw_match, list):
            tokens = [str(m) for m in raw_match if str(m or "").strip()]
        elif str(raw_match or "").strip():
            tokens = [str(raw_match)]
        else:
            tokens = []
        only = str((args or {}).get("only") or "").strip().lower() or None
        if only not in (None, "mcq", "descriptive"):
            only = None
        if not tokens and only is None:
            return False, {
                "removed": 0,
                "error": (
                    "Say which questions to remove — pass 'match' (question "
                    "numbers or text snippets) and/or 'only' (mcq / "
                    "descriptive)."
                ),
            }
        result = edit_ops.apply_edit_ops(
            current,
            [{"op": "remove_questions", "match": tokens, "only": only}],
            False,
        )
        if not result.get("applied"):
            return False, {
                "removed": 0,
                "error": (
                    edit_ops.describe_report(result)
                    or "no matching questions were found"
                ),
            }
        candidate = result["artifact"]
        state["paper"] = candidate
        state["document"] = None
        n, marks = _count_paper(candidate)
        n_before, _marks_before = _count_paper(current)
        state["tool_events"].append({
            "type": "questions_removed",
            "removed": n_before - n,
            "remaining": n,
            "total_marks": marks,
            "detail": edit_ops.describe_report(result),
        })
        return True, {
            "removed": n_before - n,
            "remaining": n,
            "total_marks": marks,
            "what_changed": edit_ops.describe_report(result),
            "note": (
                "The questions are gone from the teacher's screen — the "
                "paper renumbered and re-totaled for real. Confirm in ONE "
                "short warm sentence using what_changed."
            ),
        }

    if name == TOOL_SET_HEADER:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "changed": {},
                "error": "There is no paper yet — compose it first, then set the header.",
            }
        if is_doc:
            return False, {
                "changed": {},
                "error": (
                    "This skill sets a PAPER's header. For the document on "
                    "the teacher's screen use edit_artifact."
                ),
            }
        fields = {
            k: str(v).strip()
            for k, v in (args or {}).items()
            if k in SET_HEADER_FIELDS and str(v or "").strip()
        }
        if not fields:
            return False, {
                "changed": {},
                "error": (
                    "Say which header field to change — pass at least one of: "
                    + ", ".join(SET_HEADER_FIELDS) + "."
                ),
            }
        result = edit_ops.apply_edit_ops(
            current,
            [
                {"op": "set_header", "field": k, "value": v}
                for k, v in fields.items()
            ],
            False,
        )
        if not result.get("applied"):
            return False, {
                "changed": {},
                "error": (
                    edit_ops.describe_report(result)
                    or "nothing on the header changed"
                ),
            }
        candidate = result["artifact"]
        state["paper"] = candidate
        state["document"] = None
        n, marks = _count_paper(candidate)
        state["tool_events"].append({
            "type": "header_changed",
            "changed": fields,
            "detail": edit_ops.describe_report(result),
        })
        return True, {
            "changed": fields,
            "questions": n,
            "total_marks": marks,
            "what_changed": edit_ops.describe_report(result),
            "note": (
                "The header on the teacher's screen now shows the new "
                "values. Confirm in ONE short warm sentence using "
                "what_changed."
            ),
        }

    if name == TOOL_SHUFFLE_QUESTIONS:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "shuffled": 0,
                "error": "There is no paper yet — compose it first, then shuffle it.",
            }
        if is_doc:
            return False, {
                "shuffled": 0,
                "error": (
                    "This skill shuffles a PAPER's questions. Documents have "
                    "no questions — use edit_artifact to reorder paragraphs."
                ),
            }
        seed = int(time.time() * 1000) % (2 ** 31)
        result = edit_ops.shuffle_items(current, seed)
        if not result.get("applied"):
            return False, {
                "shuffled": 0,
                "error": (
                    edit_ops.describe_report(result)
                    or "there was nothing to shuffle"
                ),
            }
        candidate = result["artifact"]
        state["paper"] = candidate
        state["document"] = None
        n, marks = _count_paper(candidate)
        state["tool_events"].append({
            "type": "questions_shuffled",
            "shuffled": n,
            "questions": n,
            "total_marks": marks,
        })
        return True, {
            "shuffled": n,
            "questions": n,
            "total_marks": marks,
            "note": (
                "The questions on the teacher's screen are in their new "
                "order — same questions, same marks, renumbered. Confirm in "
                "ONE short warm sentence; print as many copies as they need."
            ),
        }

    if name == TOOL_TRANSLATE_PAPER:
        current, is_doc = _current_artifact(state)
        if current is None:
            return False, {
                "translated": False,
                "error": "There is no paper yet — compose it first, then translate it.",
            }
        if is_doc:
            return False, {
                "translated": False,
                "error": (
                    "This skill translates a PAPER. For the document on the "
                    "teacher's screen use edit_artifact with the translation "
                    "request."
                ),
            }
        candidate = state.get("_translate_candidate")
        if not candidate:
            return False, {
                "translated": False,
                "error": (
                    "Translation hiccup — tell the teacher plainly that the "
                    "translated paper could not be written right now and ask "
                    "them to say 'go on' to try again."
                ),
            }
        # The teacher's look and version tabs ride along (same discipline as
        # every regeneration path — a translation must not reset them).
        if isinstance(current.get("layout"), dict):
            candidate["layout"] = artifact_layout.normalize_layout(current["layout"])
        _ride_paper_set(current, candidate)
        state["paper"] = candidate
        state["document"] = None
        target_lang = state.get("_translate_language") or "english"
        n, marks = _count_paper(candidate)
        state["tool_events"].append({
            "type": "paper_translated",
            "language": target_lang,
            "questions": n,
            "total_marks": marks,
        })
        return True, {
            "translated": True,
            "language": target_lang,
            "questions": n,
            "total_marks": marks,
            "note": (
                "The translated paper is already on the teacher's screen. "
                "Confirm in ONE short warm sentence naming the language; "
                "never repeat the paper's content."
            ),
        }

    # Unknown tool — tell the model honestly; it will adapt next step.
    return False, {"error": f"Unknown tool '{name}'"}


def AGENT_PING(client: Any) -> str:
    """Minimal chat-model generate for the /api/compose/ping/engine probe —
    the smallest honest wire test of the exact path the agent runs."""
    _genai, types = _ensure_sdk()
    response = _agent_generate(
        client, types, "Reply with exactly: ok", "You are a ping probe. Reply with one word.", []
    )
    return (getattr(response, "text", "") or "").strip()


def AGENT_PING_HEAVY(client: Any) -> str:
    """The EXACT wire a teacher turn runs — full system instruction, all 14
    tool declarations, thinking — on a one-word message. Isolates whether
    the heavy request shape itself trips the model deadline."""
    _genai, types = _ensure_sdk()
    response = _agent_generate(
        client, types, "Reply with exactly: ok", AGENT_SYSTEM_PROMPT, _build_tools(types)
    )
    return (getattr(response, "text", "") or "").strip()


def _function_response_part(types: Any, name: str, ok: bool, payload: Dict[str, Any]) -> Any:
    return types.Part.from_function_response(name=name, response={"ok": ok, **payload})


# ---------------------------------------------------------------------------
# the look safety net's phrase reader — module-level so tests can pin the
# exact teacher phrases to the exact knobs (found live: "one line one
# question" mapped to nothing, and the model's line-spacing tweak stood as
# the whole answer)
# ---------------------------------------------------------------------------

_LOOK_RE = re.compile(
    r"\b(layout|format|line|lines|spacing|spaced|space|column|columns|margin"
    r"|margins|font|faasla|bara|bada|chota|chhota|khali|لائين|لائن|فونٽ|ترتيب|خالي)\b",
    re.IGNORECASE,
)
_CLAIM_RE = re.compile(
    r"\b(changed|change kar|done|updated|applied|adjusted|set |ho gaya|hogaya"
    r"|badal|tabdeel|kar diya|kar dia|kar diye|kar din|kar da|bana diya|update kar)\b",
    re.IGNORECASE,
)

# THE EDIT SAFETY NET's intent reader (found live, twice: the lite model
# answered a content change in plain words — "date change kar diya hai ✓" —
# with ZERO function calls, so nothing ever moved on the teacher's screen;
# the layout/merge nets could not catch it because the ask was CONTENT).
# A message reads as a conversational edit when a change verb AND an
# artifact noun appear together, or a comparative asks for more/less of the
# same — and does NOT read as creating something new.
_EDIT_VERB_RE = re.compile(
    r"\b(change|changes|replace|rename|update|fix|correct|revise|swap|add|adds"
    r"|remove|removes|delete|drop|insert|shorten|lengthen|make)\b"
    r"|\b(badal|badlo|tabdeel|theek|hatao|hata|hatan|lagao|jamao|barha|barhao"
    r"|ghata|ghatao|karo)\b|\bkar (do|dijiye|dein|dena|den)\b",
    re.IGNORECASE,
)
_EDIT_NOUN_RE = re.compile(
    r"\b(question|questions|marks|mark|date|session|name|title|subject|school"
    r"|class|section|option|options|paragraph|letter|application|certificate"
    r"|notice|header|instruction|instructions|total|word|words"
    # found LIVE on production: "Paanch aur MCQs add kar do" — the lite model
    # claimed the add with zero tool calls and the net stayed quiet because
    # "MCQs" was not an artifact noun. The teacher's most common edit ask
    # must always read as an edit.
    r"|mcq|mcqs|mcq's|quiz)\b"
    r"|\b(sawal|sawalat|number|tareekh|naam|moazal)\b",
    re.IGNORECASE,
)
_EDIT_COMP_RE = re.compile(
    r"\b(harder|easier|tougher|simpler|shorter|longer|more|fewer|less)\b"
    r"|\b(mushkil|aasan|sahl|bara|chhota|zyada|kam)\b",
    re.IGNORECASE,
)
_EDIT_CREATE_RE = re.compile(
    r"\b(make|compose|create|write|draft|banao|bana do|bana dein|tayyar)\b"
    r"[^\n]{0,24}\b(a|an|another|one|new)\b[^\n]{0,16}\b(paper|document|letter"
    r"|application|notice|certificate|slip)\b",
    re.IGNORECASE,
)


def _is_edit_request(text: str) -> bool:
    """TRUE only for conversational CONTENT-edit asks on something that
    exists — conservative on purpose: a false fire would run an engine call
    nobody asked for. Creation asks and look asks are NOT edit requests
    (they belong to compose/create_document and set_layout)."""
    low = (text or "").strip()
    if not low or _LOOK_RE.search(low):
        return False  # looks are the LAYOUT net's job, never an edit
    comparative = bool(_EDIT_COMP_RE.search(low))
    if comparative and _EDIT_VERB_RE.search(low):
        return True  # "make the MCQs harder" — an edit despite 'make'
    if _EDIT_CREATE_RE.search(low):
        return False  # "write me a leave application" — a creation ask
    return bool(_EDIT_VERB_RE.search(low) and _EDIT_NOUN_RE.search(low))


def _infer_look_tasks(text: str) -> Dict[str, str]:
    """Teacher phrase → layout knobs. Conservative by design: only
    unambiguous phrases map to a knob — a wrong inference would move the
    page in a way nobody asked for."""
    low = (text or "").lower()
    out: Dict[str, str] = {}
    # "one line one question" / "one question per line" / "har sawal apni
    # line par" — the LIVE production phrase the old net could not read
    # (it only knew the literal word "column", so the model's line-spacing
    # tweak stood as the only change and the claim stayed false).
    if (
        re.search(r"(one|1|ek|single)\s+line.{0,16}(one|1|ek)\s+(question|sawal|swal|mcq)", low)
        or re.search(
            r"(one|1|ek|each|every|har)\s+(question|sawal|swal|mcq)s?\s+"
            r"(per|on)\s+(a\s+|one\s+|its\s+|own\s+|each\s+|apni\s+|har\s+|the\s+)?"
            r"(new\s+|next\s+|separate\s+|single\s+)?lines?\b",
            low,
        )
        or re.search(r"(question|sawal|swal)s?\s+apni\s+line", low)
        or re.search(r"one\s+question\s+per\s+line", low)
        or re.search(r"(sawal|swal|question)\s+ek\s+line", low)
    ):
        out["columns"] = "one"
    # Where the MCQ options go — the knob that did not exist when the
    # teacher asked for "beneath question mcqs on next line" (found live:
    # the model answered with a line-spacing tweak, then re-composed and
    # claimed "options us ke bilkul neechay hain" over nothing).
    if (
        re.search(
            r"(options?|mcqs?|jawabaat|choices)\s+(on\s+the\s+|in\s+the\s+|ko\s+)?"
            r"(next|new|below|under|beneath|alag|separate)\s*(line|lines)?",
            low,
        )
        or re.search(r"(options?|mcqs?|choices)\s+(neeche|niche|tale|heth)", low)
        or re.search(r"(neeche|niche|heth)\s+(options?|mcqs?|jawab)", low)
        or re.search(r"beneath\s+(the\s+)?(question|mcq)", low)
        or re.search(r"(options?|mcqs?)\s+us\s+ke\s+(bilkul\s+)?neeche", low)
    ):
        out["option_style"] = "below"
    elif re.search(r"(options?|mcqs?|choices)\s+(on\s+the\s+|ko\s+)?same\s+line", low) \
            or re.search(r"(options?|mcqs?)\s+(saath|sath|ke\s+saath|ke\s+sath)", low):
        out["option_style"] = "inline"
    if re.search(r"\b(two|2|double|dwi|do)[\s-]*columns?\b", low):
        out["columns"] = "two"
    elif re.search(r"\b(one|1|single|ek)[\s-]*columns?\b", low):
        out["columns"] = "one"
    if re.search(r"\b(double|wide|relaxed|zyada|barha)[\s-]*(spac|line|faasla)", low) \
            or re.search(r"\b(spac|faasla|line)[a-z]*\s*(barha|zyada|wide|double)\b", low):
        out["line_spacing"] = "relaxed"
    elif re.search(r"\b(single|compact|tight|kam)[\s-]*(spac|line|faasla)", low) \
            or re.search(r"\b(spac|faasla)[a-z]*\s*(kam|tight|compact)\b", low):
        out["line_spacing"] = "compact"
    if re.search(r"\b(big|bigger|large|large)\s*(font|text|size)|font\s*(bara|bada|barha)|text\s*(bara|bada)|bara\s*(font|text|kar)\b", low) \
            or re.search(r"\b(bara|bada)\b.*(font|text|size)\b", low):
        out["text_size"] = "large"
    elif re.search(r"\b(small|smaller|tiny)\s*(font|text|size)|font\s*(chota|chhota|kam)|text\s*(chota|chhota)|chhota\s*(font|text|kar)\b", low) \
            or re.search(r"\b(chota|chhota)\b.*(font|text|size)\b", low):
        out["text_size"] = "small"
    if re.search(r"\bnarrow\s*margins?\b|\bmargins?\s*(kam|narrow|tight)\b", low):
        out["margins"] = "narrow"
    elif re.search(r"\b(wide|bara|bada|zyada)\s*margins?\b|\bmargins?\s*(wide|bara|bada|zyada)\b", low):
        out["margins"] = "wide"
    # NUMERIC MARGINS (the conversational-edit overhaul, found live: the
    # teacher said "keep the margins of paper to 0.12" and NO preset could
    # say it — narrow/normal/wide are words, 0.12 is a number, so the claim
    # was made and nothing moved). A number near the word "margin" rides
    # through verbatim: inches by default, cm/mm converted exactly.
    _m = re.search(
        r"\bmargins?\b[^0-9\n%]{0,24}?([0-9]+(?:\.[0-9]+)?)\s*"
        r"(inches|inch|in|cm|mm|[\"”'])?(?![a-z0-9])",
        low,
    ) or re.search(
        r"([0-9]+(?:\.[0-9]+)?)\s*(inches|inch|in|cm|mm|[\"”'])?\s*margins?\b",
        low,
    )
    if _m:
        try:
            val = float(_m.group(1))
        except (TypeError, ValueError):
            val = None
        if val is not None:
            unit = (_m.group(2) or "in").lower()
            if unit == "cm":
                val /= 2.54
            elif unit == "mm":
                val /= 25.4
            val = round(val, 3)
            out["margin_in"] = str(int(val)) if val == int(val) else str(val)
    return out


# ---------------------------------------------------------------------------
# agent turn — the public entry point
# ---------------------------------------------------------------------------

def _extract_function_calls(response: Any) -> List[Tuple[str, Dict[str, Any]]]:
    """Pull (name, args) pairs out of a response object. Defensive against
    both real SDK responses and test doubles."""
    calls = []
    for fc in (getattr(response, "function_calls", None) or []):
        name = getattr(fc, "name", None)
        if name:
            calls.append((name, dict(getattr(fc, "args", None) or {})))
    return calls


def run_agent_turn(
    paper: Optional[Dict[str, Any]],
    history: List[Dict[str, Any]],
    user_text: str,
    mode: str = "chat",
    intake: Optional[Dict[str, Any]] = None,
    image_data_url: Optional[str] = None,
    db: Any = None,
    institution_id: Optional[str] = None,
    document: Optional[Dict[str, Any]] = None,
    files: Optional[List[Dict[str, Any]]] = None,
    save_file: Optional[Any] = None,
    images: Optional[List[str]] = None,
    progress: Optional[Callable[[Dict[str, Any]], None]] = None,
    chat_model: Optional[str] = None,
    paper_model: Optional[str] = None,
    regenerate: bool = False,
    memory_index: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """One teacher turn through the agentic loop.

    `db` + `institution_id` connect the memory skills (lookup_memory /
    remember_correction) to the institution's verified rules; when absent
    those skills report honestly that memory is unavailable. `paper` and
    `document` are the session's current artifacts — the edit skill targets
    whichever is live (at most ONE artifact is live per session).

    `files` are the PDFs the teacher attached this turn
    ([{name, data(bytes), pages}]) — the pdf-manipulation skills' input.
    `save_file(filename, content, pages) -> file_id` persists a produced
    PDF for download; when absent the skills report delivery unavailable.

    `images` are the photos attached this turn (data URLs — the camera path
    AND the attach-tray path; a turn may carry SEVERAL). Each is decoded and
    rides the contents as its own part so the model reads every page.

    `progress` is the LIVE skill sink (the streaming endpoint's queue): the
    turn reports which skill it is using and its status as it works —
    {type: status|skill, skill, status: running|done|failed|blocked,
    detail, summary, ms}. The sync path passes None and pays nothing.
    `chat_model` is the teacher's model-select pick for the ORCHESTRATOR
    (validated against CHAT_MODEL_REGISTRY; workers stay on PAPER_MODEL).
    `regenerate` is the RETRY button (user mandate: "a little retry option
    for a fully generated answer"): the teacher wants a fresh alternative
    of the last artifact — the mandatory-interrogation gate releases (it
    already ran for this artifact) and a system note steers the engine to
    re-run the creation skill for a genuinely different take.

    `memory_index` is the device-local LIBRARY the client sends each turn
    (user mandate: "local storage for retaining memories and past chats") —
    the compact roster of the chats saved on this device. The recall_paper
    skill searches it deterministically; the full artifacts stay on the
    device and are pulled by chat_id when the teacher opens a match.

    Returns {reply, paper|None, document|None, changed, intake, tool_events,
    meta} — the outer shape the API contract has always had; meta now
    additionally carries tool_events + function_calls + chat_model.

    Never raises for model-level hiccups (returns an honest reply); data-URL
    validation raises ValueError (router -> friendly 422); SDK network/auth
    errors propagate (router -> 503 / apology turn).
    """
    t0 = time.time()
    mode = mode if mode in _MODE_ADDENDUM or mode == "chat" else "chat"
    chat_model_used = resolve_chat_model(chat_model)
    paper_model_used = resolve_paper_model(paper_model)
    _emit_progress(progress, {"type": "status", "phase": "thinking"})
    system = AGENT_SYSTEM_PROMPT + (_MODE_ADDENDUM.get(mode) or "")
    normalized_intake = _merge_intake(intake, None)

    _genai, types = _ensure_sdk()
    tools = _build_tools(types)
    files_note = pdf_tools.describe_files(files or [])
    contents: Any = _build_user_content(paper, history, user_text, normalized_intake, document)
    if files_note:
        contents = contents + "\n\n" + files_note
    if regenerate:
        contents = contents + "\n\n" + _REGENERATE_NOTE

    # The MANDATORY-INTERROGATION gate's memory (user mandate): has the
    # interrogation skill run since the last artifact was created? Derived
    # deterministically from the persisted transcript — never from the
    # model's word. A regenerate retry releases the gate wholesale.
    interrogated_before = True if regenerate else _interrogation_done(history)

    image_processed = False
    image_urls: List[str] = []
    if image_data_url:
        image_urls.append(image_data_url)
    for _extra in (images or []):
        if isinstance(_extra, str) and _extra.strip() and _extra not in image_urls:
            image_urls.append(_extra)
        if len(image_urls) >= MAX_IMAGES_PER_TURN:
            break
    if image_urls:
        # Raises ValueError on bad input — the router answers a friendly 422.
        img_parts: List[Any] = [
            types.Part.from_bytes(data=b, mime_type=m)
            for b, m in (_decode_data_url(u) for u in image_urls)
        ]
        contents = [*img_parts, contents + "\n\n" + _IMAGE_TURN_NOTE]
        image_processed = True

    # Normalize once: the SDK needs Content objects once we start appending
    # the model's call turn and the function responses (a bare string or a
    # [Part, str] multimodal list cannot be mixed with Content objects).
    if isinstance(contents, str):
        contents = [types.Content(role="user", parts=[types.Part.from_text(text=contents)])]
    else:
        parts = list(contents)
        texts: List[str] = []
        non_text: List[Any] = []
        for p in parts:
            if isinstance(p, str):
                texts.append(p)
            else:
                non_text.append(p)
        user_parts = non_text + ([types.Part.from_text(text="\n\n".join(texts))] if texts else [])
        contents = [types.Content(role="user", parts=user_parts)]

    state: Dict[str, Any] = {
        "intake": normalized_intake,
        "paper": None,
        "document": None,
        # The session's existing artifacts (from earlier turns) — delivery,
        # check and edit skills accept them even when this turn produces
        # nothing.
        "session_paper": paper,
        "session_document": document,
        # Memory-skill plumbing (None = memory unavailable, reported honestly).
        "_db": db,
        "_institution_id": institution_id,
        # PDF-skill plumbing: files attached this turn + the produced-file
        # persistence hook (None = delivery unavailable, reported honestly).
        "files": files or [],
        "_save_file": save_file,
        # LIVE skill progress sink (streaming endpoint) + the raw image list
        # the BATCH skill reads page by page.
        "_progress": progress,
        "_images": image_urls,
        # Gate context — the loop's verdicts read these.
        "_mode": mode,
        "_image_processed": image_processed,
        "tool_events": [],
        "_compose_candidate": None,
        "_edit_candidate": None,
        "_doc_candidate": None,
        "_compose_blocked": None,
        "_doc_blocked": None,
        "_interrogate_ran": False,
        # Surgical-skill candidates (pre-built by the loop, consumed by the
        # executor): the engine-written new-question items and the
        # translated-paper candidate.
        "_add_items": None,
        "_translate_candidate": None,
        "_translate_language": None,
        # THE DEVICE LIBRARY (user mandate: local memories + past chats) —
        # the recall_paper skill's search space this turn.
        "_memory_index": _sanitize_memory_index(memory_index),
    }
    function_call_count = 0
    reply: Optional[str] = None

    for _step in range(AGENT_MAX_STEPS):
        response = _rotating(
            _get_or_build_client,
            lambda client: _agent_generate(
                client, types, contents, system, tools, model=chat_model_used
            ),
        )
        calls = _extract_function_calls(response)

        # THE LIBRARY NET (found live in production, twice): the lite model
        # answers "show the paper I made 1 year ago" with open_camera — the
        # old habit that predates the library skill, and prompt words alone
        # did not move it. When the teacher's words plainly ask to SEE a
        # paper they made before, the device library is on this turn, no
        # photo arrived, and the model neither called recall_paper nor
        # started an interrogation, the LIBRARY runs DETERMINISTICALLY: the
        # camera call is dropped, recall_paper is injected, and the card
        # lands on the teacher's screen — the words on their screen become
        # TRUE (the same discipline as the interrogation gate and the
        # honesty nets).
        if (
            state.get("_memory_index") is not None  # the library runs even when EMPTY — an honest "nothing saved" beats a wrong camera invite
            and not image_processed
            and user_text
            and _library_ask_words(user_text)
            and not any(n == TOOL_RECALL_PAPER for n, _ in calls)
            and not any(n in (TOOL_INTERROGATE, TOOL_ASK_DETAILS) for n, _ in calls)
            and not any(e.get("type") == "recalled" for e in state["tool_events"])
        ):
            kept = [(n, a) for n, a in calls if n != TOOL_OPEN_CAMERA]
            kept.append((TOOL_RECALL_PAPER, {"query": user_text[:300]}))
            calls = kept
            state["_recall_inferred"] = True

        if not calls:
            reply = (getattr(response, "text", "") or "").strip() or None
            break

        function_call_count += len(calls)

        # LIVE skill progress: every delegated task shows up on the teacher's
        # screen the moment the orchestrator hands it to a worker.
        _emit_progress(progress, {"type": "status", "phase": "working"})
        for _call_name, _call_args in calls:
            _emit_progress(
                progress,
                {"type": "skill", "skill": _call_name, "status": "running"},
            )

        # INTERROGATION GATE (user mandate): judge the compose request BEFORE
        # the strong-model candidate call — a blocked compose must not burn a
        # 150s-class generation. The verdict replays to the model through the
        # tool result (_execute_tool), listing exactly what is missing.
        compose_requested = any(name == TOOL_COMPOSE_PAPER for name, _ in calls)
        if compose_requested and state.get("_compose_candidate") is None:
            compose_args = next(
                (args for name, args in calls if name == TOOL_COMPOSE_PAPER), {}
            )
            projected = _projected_intake(state, calls)
            verdict = _compose_gate(
                projected,
                mode,
                image_processed,
                compose_args,
                interrogated=interrogated_before,
                asked_this_turn=(
                    bool(state.get("_interrogate_ran"))
                    # An interrogation riding the SAME batch counts: the cards
                    # will be on the teacher's screen the moment this batch
                    # executes — compose must not run ahead of the answers.
                    or any(n in (TOOL_INTERROGATE, TOOL_ASK_DETAILS) for n, _ in calls)
                ),
                regenerate=regenerate,
            )
            if verdict is not None:
                state["_compose_blocked"] = verdict
            else:
                compose_context = list(contents)  # everything the agent has seen
                gen_language = _generation_language(state, compose_context)
                candidate = _rotating(
                    _get_or_build_client,
                    lambda client: _structured_compose_call(
                        client, types, compose_context,
                        language=gen_language,
                        model=paper_model_used,
                        # ENGLISH BAND (user mandate): the ask's size picks
                        # low vs medium thinking — short papers stay fast.
                        weight=ask_weight_english(
                            intake=projected, text=user_text,
                            artifact=state.get("session_paper"),
                        ),
                    ),
                )
                # LOOK SURVIVES RECOMPOSE (found live in production: the lite
                # model answered a look request by re-composing — chip said
                # "Paper composed" while the teacher's look choices died,
                # because the regenerated CONTENT schema has no layout keys).
                # The session paper's layout rides onto the fresh paper — the
                # same discipline the edit path applies below.
                if candidate is not None and isinstance(
                    (state.get("session_paper") or {}).get("layout"), dict
                ):
                    candidate["layout"] = artifact_layout.normalize_layout(
                        state["session_paper"]["layout"]
                    )
                # The paper SET (versions) survives a recompose the same way
                # layout does — the teacher's tabs never die with the content.
                _ride_paper_set(state.get("session_paper"), candidate)
                state["_compose_candidate"] = candidate

        # PAPER SET candidate pre-build — one strong-model call PER category,
        # each steered by a deterministic category note, sharing the compose
        # gate (a blocked set must not burn N generations).
        set_requested = any(name == TOOL_COMPOSE_PAPER_SET for name, _ in calls)
        if set_requested and state.get("_set_candidate") is None:
            set_args = next(
                (args for name, args in calls if name == TOOL_COMPOSE_PAPER_SET), {}
            )
            set_projected = _projected_intake(state, calls)
            verdict = _compose_gate(
                set_projected,
                mode,
                image_processed,
                set_args,
                interrogated=interrogated_before,
                asked_this_turn=(
                    bool(state.get("_interrogate_ran"))
                    or any(n in (TOOL_INTERROGATE, TOOL_ASK_DETAILS) for n, _ in calls)
                ),
                regenerate=regenerate,
            )
            if verdict is not None:
                state["_set_blocked"] = verdict
            else:
                categories = _sanitize_set_categories(set_args.get("categories"))
                set_context = list(contents)
                gen_language = _generation_language(state, set_context)
                set_weight = ask_weight_english(
                    intake=set_projected, text=user_text,
                    artifact=state.get("session_paper"),
                )
                set_entries: List[Dict[str, Any]] = []
                for cat in categories:
                    _emit_progress(progress, {
                        "type": "skill", "skill": TOOL_COMPOSE_PAPER_SET,
                        "status": "running", "detail": cat,
                    })
                    cat_contents = list(set_context) + [
                        types.Content(role="user", parts=[types.Part.from_text(
                            text=(
                                f"SYSTEM NOTE (paper set): write ONE complete paper "
                                f"for the category '{cat}'. Keep the class, subject, "
                                f"marks budget and layout expectations from the "
                                f"conversation, but make this copy its own paper — "
                                f"fresh questions that match the category's "
                                f"character. Output ONLY that paper's JSON."
                            )
                        )])]
                    cand = _rotating(
                        _get_or_build_client,
                        lambda client, cc=cat_contents: _structured_compose_call(
                            client, types, cc,
                            language=gen_language,
                            model=paper_model_used,
                            weight=set_weight,
                        ),
                    )
                    normalized = _normalize_paper_candidate(cand)
                    set_entries.append({"category": cat, "paper": normalized})
                    # LIVE PAPER PREVIEW: a set builds one paper PER category —
                    # minutes pass between versions, so each finished category
                    # rides the stream the moment it lands; the teacher's tab
                    # row grows in real time, never only at the verdict.
                    _emit_paper_snapshot(progress, state, _set_preview=set_entries)
                state["_set_candidate"] = set_entries

        edit_requested = any(name == TOOL_EDIT_ARTIFACT for name, _ in calls)
        if edit_requested and state.get("_edit_candidate") is None:
            current, is_doc = _current_artifact(state)
            if current is not None:
                edit_args = next(
                    (args for name, args in calls if name == TOOL_EDIT_ARTIFACT), {}
                )
                state["_edit_attempted"] = True  # the net never double-burns
                candidate, report = _run_edit_pipeline(
                    state, current, is_doc,
                    str(edit_args.get("change_request") or ""),
                    str(edit_args.get("focus") or ""),
                    model=paper_model_used,
                )
                state["_edit_report"] = report
                # LAYOUT SURVIVES CONTENT (found live: an edit_artifact pass
                # wiped the layout the set_layout worker had applied — the
                # strong model regenerates the CONTENT schema, which has no
                # layout keys, and validation stripped them). The teacher's
                # look choices ride back onto the regenerated artifact.
                if candidate is not None and isinstance(current.get("layout"), dict):
                    candidate["layout"] = artifact_layout.normalize_layout(
                        current["layout"]
                    )
                # An edit regenerates content, never the teacher's version
                # set — the tabs ride back onto the edited paper.
                _ride_paper_set(current, candidate)
                state["_edit_candidate"] = candidate

        doc_requested = any(name == TOOL_CREATE_DOCUMENT for name, _ in calls)
        if doc_requested and state.get("_doc_candidate") is None:
            doc_args = next(
                (args for name, args in calls if name == TOOL_CREATE_DOCUMENT), {}
            )
            # THE MANDATORY-INTERROGATION GATE for documents (user mandate:
            # the interrogation is a skill execution the AI MUST run before
            # making a document). A blocked verdict skips the strong-model
            # call entirely and replays through the tool result.
            doc_verdict = _doc_gate(
                mode,
                image_processed,
                doc_args,
                interrogated=interrogated_before,
                asked_this_turn=(
                    bool(state.get("_interrogate_ran"))
                    or any(n in (TOOL_INTERROGATE, TOOL_ASK_DETAILS) for n, _ in calls)
                ),
                regenerate=regenerate,
            )
            if doc_verdict is not None:
                state["_doc_blocked"] = doc_verdict
            else:
                doc_context = list(contents)  # photo of an old letter rides along
                state["_doc_candidate"] = _normalize_document_candidate(
                    _rotating(
                        _get_or_build_client,
                        lambda client: _structured_document_call(
                            client, types, doc_context,
                            str(doc_args.get("template") or "letter"),
                            str(doc_args.get("details") or ""),
                            model=paper_model_used,
                        ),
                    )
                )

        # SURGICAL pre-build — add_questions burns ONE small engine call
        # that writes ONLY the new items; translate_paper rewrites the whole
        # paper in the target language. Both are papers-only: without a live
        # paper the executor answers honestly and nothing burns here.
        add_requested = any(name == TOOL_ADD_QUESTIONS for name, _ in calls)
        if add_requested and state.get("_add_items") is None:
            current_add, current_is_doc = _current_artifact(state)
            if current_add is not None and not current_is_doc:
                add_args = next(
                    (a for n, a in calls if n == TOOL_ADD_QUESTIONS), {}
                )
                state["_add_items"] = _sanitize_new_items(_rotating(
                    _get_or_build_client,
                    lambda client: _structured_add_questions_call(
                        client, types, current_add,
                        str(add_args.get("request") or ""),
                        add_args.get("count"),
                        model=paper_model_used,
                    ),
                ))
            else:
                state["_add_items"] = []

        translate_requested = any(name == TOOL_TRANSLATE_PAPER for name, _ in calls)
        if translate_requested and state.get("_translate_candidate") is None:
            current_tr, tr_is_doc = _current_artifact(state)
            if current_tr is not None and not tr_is_doc:
                tr_args = next(
                    (a for n, a in calls if n == TOOL_TRANSLATE_PAPER), {}
                )
                target_lang = _normalize_language(str(tr_args.get("language") or ""))
                state["_translate_language"] = target_lang
                state["_translate_candidate"] = _normalize_paper_candidate(
                    _rotating(
                        _get_or_build_client,
                        lambda client: _structured_translate_call(
                            client, types, current_tr, target_lang,
                            model=paper_model_used,
                        ),
                    )
                )

        # Execute every requested call, in order, and collect responses.
        function_response_parts: List[Any] = []
        for name, args in calls:
            _tool_t0 = time.time()
            ok, payload = _execute_tool(name, args, state)
            if ok:
                _emit_progress(progress, {
                    "type": "skill", "skill": name, "status": "done",
                    "summary": _skill_summary(payload),
                    "ms": int((time.time() - _tool_t0) * 1000),
                })
                # LIVE PAPER PREVIEW: the artifact-touching skills (compose /
                # set / edit / document / layout) just landed a REAL mutation
                # — the current form rides the stream so the teacher's preview
                # updates the moment it happens (non-artifact tools emit
                # nothing: the helper skips turns with no landed slots).
                _emit_paper_snapshot(progress, state)
            else:
                _emit_progress(progress, {
                    "type": "skill", "skill": name,
                    "status": (
                        "blocked"
                        if isinstance(payload, dict)
                        and payload.get("blocked_by_interrogation")
                        else "failed"
                    ),
                    "detail": _skill_failure_detail(payload),
                    "ms": int((time.time() - _tool_t0) * 1000),
                })
            function_response_parts.append(_function_response_part(types, name, ok, payload))

        # Advance the conversation: the model's call turn + the tool results.
        # IMPORTANT (found live in production): thinking models stamp each
        # function-call part with a thought_signature; the API REJECTS the
        # follow-up request if the model turn in history loses it ("Function
        # call is missing a thought_signature"). So the model turn must reuse
        # the response's ORIGINAL parts whenever they exist — reconstruction
        # (name+args only) is only the fallback for test doubles.
        model_parts: Optional[List[Any]] = None
        candidates = getattr(response, "candidates", None) or []
        if candidates:
            content = getattr(candidates[0], "content", None)
            parts = getattr(content, "parts", None) or []
            if parts:
                model_parts = list(parts)
        if not model_parts:
            model_parts = []
            text_part = (getattr(response, "text", "") or "").strip()
            if text_part:
                model_parts.append(types.Part.from_text(text=text_part))
            for name, args in calls:
                model_parts.append(types.Part(
                    function_call=types.FunctionCall(name=name, args=args)
                ))
        contents = list(contents)
        contents.append(types.Content(role="model", parts=model_parts))
        contents.append(types.Content(role="user", parts=function_response_parts))
    # Loop budget exhausted while still tool-calling: fall through to the
    # graceful close below (the tools already did their bookkeeping).

    # Static fallback replies are bilingual Roman Urdu + English (hard user
    # mandate) — they can fire in ANY conversation, so they must read warm to
    # an Urdu-in-Latin-letters teacher and still be clear in English.
    if reply is None:
        if state.get("paper") is not None:
            reply = "Here's your paper ✓ — aap ka paper tayyar hai. ✓"
        elif state.get("document") is not None:
            reply = "Here's your document ✓ — aap ka document tayyar hai. ✓"
        elif any(
            e["type"] in ("asked_details", "interrogated") for e in state["tool_events"]
        ):
            reply = "Bas yeh batadein — itna sa. (Just answer these — that's all I need.)"
        elif any(e["type"] == "camera_opened" for e in state["tool_events"]):
            reply = "Go ahead — jab tayyar hon photo bhej dein. (Send me a photo when you're ready.)"
        else:
            reply = "Got it — samajh gaya. Aur kuch bata dein? (What else should I know?)"

    # SAFETY NET (found live in production): the lite model said "mila kar aik
    # PDF bana diya" with function_calls: 0 — words alone open no download
    # button. When PDF files are attached and the teacher's message plainly
    # asks for a merge, run the (zero-arg, unambiguous) skill deterministically
    # so the claim on their screen becomes TRUE. Scoped tightly: files ≥ 2,
    # a merge keyword, and no pdf-skill event already fired this turn.
    if (
        len(files or []) >= 2
        and not any(e["type"] == "file_ready" for e in state["tool_events"])
        and user_text
        and any(w in user_text.lower() for w in ("merge", "combine", "mila", "jor"))
    ):
        try:
            merged, pages = pdf_tools.merge_pdfs(state["files"])
            net_id = _save_output_file(state, "merged.pdf", merged, pages)
            if net_id:
                state["tool_events"].append({
                    "type": "file_ready", "file_id": net_id,
                    "filename": "merged.pdf", "pages": pages, "kind": "merged",
                })
        except Exception:  # noqa: BLE001 — the model's reply stands; ask again works
            pass

    # SAFETY NET (found live in production, twice): the lite model SAID it
    # changed "the lines and layout" while function_calls was 0 (or the call
    # never produced an event) — words alone move no margin. When an artifact
    # exists, the teacher's message plainly asks for a LOOK change, and the
    # reply plainly claims success, run the inferred worker task so the claim
    # on their screen becomes TRUE. The phrase reader lives at module level
    # (_infer_look_tasks) where tests pin the exact live phrases.

    # Delta against the knobs this turn's set_layout ALREADY moved (found
    # live: the text said "one line one question", the model delegated
    # line_spacing instead of columns — a wrong-knob call claimed success).
    # Knobs applied with the same value are never re-applied; the remaining
    # inferred knobs still run, so the claim ends up TRUE either way.
    _applied: Dict[str, str] = {}
    for _ev in state["tool_events"]:
        if _ev["type"] == "layout_changed":
            _applied.update(_ev.get("changed") or {})

    if (
        _current_artifact(state)[0] is not None
        and user_text
        and _LOOK_RE.search(user_text)
        and reply
        and _CLAIM_RE.search(reply)
    ):
        inferred = {
            k: v
            for k, v in _infer_look_tasks(user_text).items()
            if _applied.get(k) != v
        }
        if inferred:
            target, _is_doc_target = _current_artifact(state)
            try:
                # Same deep-copy discipline as the worker branch above — the
                # session's stored dict must never be mutated in place, or
                # SQLAlchemy silently skips the UPDATE.
                working = copy.deepcopy(target)
                artifact_layout.apply_layout(working, inferred)
                # Promote UNCONDITIONALLY (found live in production): this
                # turn's artifact may already sit in state (compose/edit ran
                # first) — the net's mutated copy must REPLACE it, or the
                # event claims a change the artifact never received.
                if _is_doc_target:
                    state["document"] = working
                    state["paper"] = None
                else:
                    state["paper"] = working
                    state["document"] = None
                state["tool_events"].append({
                    "type": "layout_changed",
                    "changed": inferred,
                    "inferred": True,
                })
            except Exception:  # noqa: BLE001 — the model's reply stands; ask again works
                pass

    # SAFETY NET (found live in production, twice): the lite model sometimes asks for
    # a photo in plain prose without calling open_camera — the words alone
    # open nothing on the teacher's screen. When the reply clearly invites a
    # photo and no tool event fired, infer the camera_opened event (reason is
    # honest about the inference) so the camera chip never misses.
    # Scope: ONLY when no paper will exist after this turn — the session has
    # no paper AND nothing was composed this turn. A fresh preview is the
    # news; a post-paper photo mention is conversation, not a capture request
    # (both cases caught in live E2E).
    if (
        paper is None  # the SESSION's current paper, not just this turn
        and state.get("paper") is None
        and not any(e["type"] == "camera_opened" for e in state["tool_events"])
        and reply
    ):
        lowered = reply.lower()
        if any(w in lowered for w in ("photo", "camera", "picture", "snap", "تصوير", "ڪيمرا")):
            state["tool_events"].append(
                {"type": "camera_opened", "reason": "inferred-from-reply"}
            )

    # SAFETY NET — THE CONVERSATIONAL EDIT (the mandate: "the conversational
    # edit is not working — make it work"). Found live: the lite model
    # answers a content change in plain words ("date change kar diya hai ✓",
    # "marks theek kar diye") with ZERO function calls — nothing moves, the
    # claim is false, and the teacher asks why the edit is not working.
    # When an artifact exists, the teacher's message plainly asks for a
    # CONTENT change, no artifact-producing skill ran this turn, and either
    # the reply claims success or the model called no tool at all, run the
    # DETERMINISTIC edit pipeline on the teacher's own words so the words on
    # the screen become TRUE. Engine failure here surfaces honestly as an
    # edit_failed event — never a fake chip, never a fake "done".
    _artifact_now, _is_doc_now = _current_artifact(state)
    _produced = {
        "paper_composed", "document_created", "document_edited", "layout_changed",
        # The SURGICAL wave's successes are productions too — a questions_added
        # / questions_removed / header_changed / questions_shuffled /
        # paper_translated event means an artifact-producing skill already
        # moved the paper this turn, and the edit net must stay quiet
        # (found live: the net re-burned the engine after set_header).
        "questions_added", "questions_removed", "header_changed",
        "questions_shuffled", "paper_translated",
    }
    if (
        _artifact_now is not None
        and user_text
        and _is_edit_request(user_text)
        and not state.get("_edit_attempted")
        and not any(e["type"] in _produced for e in state["tool_events"])
        and (
            (reply and _CLAIM_RE.search(reply))
            or (function_call_count == 0 and reply and "?" not in reply)
        )
    ):
        net_target, net_is_doc = _artifact_now, _is_doc_now
        net_candidate, net_report = _run_edit_pipeline(
            state, net_target, net_is_doc, user_text, "", model=paper_model_used,
        )
        if net_candidate is not None:
            # Layout + version-set ride (same discipline as the tool path).
            if isinstance(net_target.get("layout"), dict):
                net_candidate["layout"] = artifact_layout.normalize_layout(
                    net_target["layout"]
                )
            _ride_paper_set(net_target, net_candidate)
            if net_is_doc:
                state["document"] = net_candidate
                state["paper"] = None
                state["tool_events"].append({
                    "type": "document_edited",
                    "template": net_candidate.get("template") or "",
                    "applied": net_report.get("applied") or [],
                    "rejected": net_report.get("rejected") or [],
                    "path": net_report.get("path") or "",
                    "counts": {
                        "before": {"paragraphs": _count_document(net_target)},
                        "after": {"paragraphs": _count_document(net_candidate)},
                    },
                    "inferred": True,
                })
            else:
                state["paper"] = net_candidate
                state["document"] = None
                n_net, marks_net = _count_paper(net_candidate)
                n_net_before, marks_net_before = _count_paper(net_target)
                state["tool_events"].append({
                    "type": "paper_composed", "questions": n_net,
                    "total_marks": marks_net, "edited": True,
                    "applied": net_report.get("applied") or [],
                    "rejected": net_report.get("rejected") or [],
                    "path": net_report.get("path") or "",
                    "counts": {
                        "before": {"questions": n_net_before, "total_marks": marks_net_before},
                        "after": {"questions": n_net, "total_marks": marks_net},
                    },
                    "inferred": True,
                })
        elif reply and _CLAIM_RE.search(reply):
            # The reply CLAIMED the change and the pipeline could not make it
            # true — the screen must say so (the unforgivable answer is a
            # false "done" with nothing marking it false).
            state["tool_events"].append({
                "type": "edit_failed",
                "detail": (net_report.get("detail") or "the change did not apply")[:160],
            })

    # The PATHOLOGICAL variant (found live): the model DID call edit_artifact,
    # the engine failed, the tool result said so honestly — and the model
    # STILL replied "changed ✓". The tool result is the truth; the chip must
    # mark the claim false so the teacher retries instead of printing.
    if (
        state.get("_edit_attempted")
        and state.get("_edit_candidate") is None
        and reply
        and _CLAIM_RE.search(reply)
        and not any(e["type"] in _produced for e in state["tool_events"])
        and not any(e["type"] == "edit_failed" for e in state["tool_events"])
    ):
        state["tool_events"].append({
            "type": "edit_failed",
            "detail": "the engine reported the change did not go through",
        })

    return {
        "reply": reply.strip(),
        "paper": state.get("paper"),
        "document": state.get("document"),
        "changed": state.get("paper") is not None or state.get("document") is not None,
        "intake": state.get("intake"),
        "tool_events": state["tool_events"],
        "meta": {
            "engine": chat_model_used,
            "chat_model": chat_model_used,
            "paper_engine": paper_model_used,
            "paper_model": paper_model_used,
            "thinking": COMPOSER_THINKING,
            "function_calling": True,
            "mode": mode,
            "elapsed_ms": int((time.time() - t0) * 1000),
            "function_calls": function_call_count,
            "tool_events": state["tool_events"],
            "suggest_camera": any(e["type"] == "camera_opened" for e in state["tool_events"]),
            "image_processed": bool(image_processed),
            "note": None,
        },
    }
