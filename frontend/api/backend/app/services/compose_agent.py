"""Agentic composer — THE AUTONOMOUS DOCUMENT ARCHITECT (the de-skilling pivot).

User mandate (this rewrite): "We are refactoring our AI Document Generator to
remove rigid skill/tool dependencies... moving to an Autonomous Full-HTML
Manipulation Architecture with a Real-Time A4 PDF Rendering Engine and a
Vision-Based Self-Correction Loop."

WHAT CHANGED (the de-skilling):
- The restricted generation skills are GONE — compose_paper, compose_paper_set,
  edit_artifact, create_document, add_questions, remove_questions, set_header,
  shuffle_questions, translate_paper, set_layout, check_paper, interrogate.
  None of them remain as tools; the AI no longer pokes variables.
- Full DOM control: every creation and every edit goes through ONE power —
  author_document(instruction) — which delegates to the strong engine
  (gemini-3.5-flash, smart thinking band) that rewrites the COMPLETE,
  self-contained A4 HTML document. Layouts, fonts, columns, colors and
  languages change freely on the fly. A brand-new document starts mid-chat
  (doc_2, doc_3, ...) without losing the conversation; each new document is
  its own versioned state in the previewer.
- The document IS the artifact now: an html string styled for strict A4
  sheets (210mm x 297mm, @page { size: A4; margin: 0 }). The preview renders
  exactly what prints — true WYSIWYG, no raw responsive HTML.
- Templates + the MAX-7-QUESTIONS onboarding (user mandate: "enforce this
  strict UX flow"): before a NEW document the UI shows a visual template
  carousel (<show_templates/> trigger) and the AI asks AT MOST 7 essential
  questions. The TEMPLATE gate is deterministic: author_document cannot
  create a new document until a template was picked since the last artifact.
- Vision self-correction: after the HTML renders, the client screenshots the
  A4 page(s) and POSTs them to /api/compose/{id}/vision-qa; the VLM inspects
  its own output (text cutoffs, bad page breaks, overlap, alignment) and a
  detected bug triggers an autonomous rewrite as a new version — before the
  teacher ever has to complain.

WHAT STAYED (the honest infrastructure):
- Utility skills, server-executed: open_camera, save_intake, export_pdf
  (client_print: the download button prints the exact A4 preview), share_paper,
  merge_pdfs, extract_pdf_pages, watermark_pdf (attached PDFs), lookup_memory,
  remember_correction, recall_paper (the device LIBRARY), run_batch_ocr.
- The orchestrator-worker discipline: the lite chat brain decides; the strong
  engine authors; RESULTS ARE THE TRUTH — every claim on the teacher's screen
  is backed by a tool event, and the safety nets (library net, camera net,
  merge net, conversational-edit net) make the words TRUE deterministically.

AGENT LOOP (max AGENT_MAX_STEPS generate calls per turn):
    contents = transcript + new message (+ photos)
    loop:
        response = generate(tools=TOOLS)
        if no function_calls: final reply = response.text; break
        execute every call -> append function responses -> continue

The lite model may also speak the protocol directly: a <show_templates/> tag
in its reply opens the carousel; a <document_artifact> tag is accepted as a
hand-authored document. Tags never reach the teacher's screen (stripped).
"""
import contextvars
import copy
import json
import logging
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as _FutureTimeout
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services.compose_engine import (
    COMPOSER_MODEL,
    PAPER_MODEL,
    COMPOSER_THINKING,
    CALL_TIMEOUT_MS,
    MAX_HISTORY_TURNS,
    _decode_data_url,
    _candidate_keys,
)
from app.services.gemini_provider import (
    _ensure_sdk,
    _get_or_build_client,
    get_or_create_context_cache,
)
from app.config import settings as _settings
from app.services import pdf_tools
from app.services import doc_text
from app.services import document_architect as arch
from app.services import digitizer as dig
from app.services import templates_library
from app.services import book_source as bs
from app.services import paper_blueprint as pb
from app.services import paper_author as pa
from app.services import paper_engine_v2
from app.services import paper_rules as pr
from app.services.dispatch import (
    DISPATCH_MAX_ATTEMPTS,
    emit_retry_event,
    is_quota_error,
    is_retryable_status,
    parse_retry_delay,
    run_with_visible_retry,
    upstream_status_code,
)

log = logging.getLogger("sonardocs.compose_agent")

AGENT_MAX_STEPS = 6  # generate calls per teacher turn (loop + retries)
# THE MAX-CEILING LAW (user mandate, 2026-12: "increase the cap of tokens to
# max"): Gemini's Flash family tops out at 65,536 output tokens per call —
# the old 24_000 ceiling silently truncated high-thinking papers (thoughts
# count INSIDE this budget) and starved long research-grounded sections.
# Every paper call now rides the FULL wire ceiling.
MAX_OUTPUT_TOKENS = 65_536

# Intake checklist — the canonical facts the author engine structures.
# NOT a cage (user mandate: "make the gemini not skill-constrained for
# extracting details and taking details"): anything the teacher gives beyond
# these ten lands in the free-form `details` list — names, reasons, dates,
# recipients, designations, phone numbers, instructions — and rides the
# intake snapshot into every later turn and the author engine.
INTAKE_FIELDS = (
    "school_name",
    "class_or_grade",
    "subject_name",
    "board",
    "exam_type",
    "total_marks",
    "duration",
    "question_style",
    "question_count",
    "topics",
)
INTAKE_DETAILS_MAX = 30
INTAKE_DETAIL_MAX_CHARS = 240

TOOL_OPEN_CAMERA = "open_camera"
TOOL_SAVE_INTAKE = "save_intake"
TOOL_AUTHOR_DOCUMENT = "author_document"
TOOL_EXPORT_PDF = "export_pdf"
TOOL_SHARE_PAPER = "share_paper"
TOOL_LOOKUP_MEMORY = "lookup_memory"
TOOL_REMEMBER_CORRECTION = "remember_correction"
TOOL_MERGE_PDFS = "merge_pdfs"
TOOL_EXTRACT_PAGES = "extract_pdf_pages"
TOOL_WATERMARK_PDF = "watermark_pdf"
TOOL_RUN_BATCH = "run_batch_ocr"
TOOL_DIGITIZE = "digitize_document"

# THE LIBRARY SKILL (user mandate: "local storage for retaining memories and
# past chats and add a skill when someone in another chat asks about a past
# paper they made 1 year ago"): searches the DEVICE-LOCAL chat library the
# client sends each turn; deterministic, zero engine calls.
TOOL_RECALL_PAPER = "recall_paper"
# THE BOOK RADAR TOOL (#66, user mandate: "add a web search capability of
# finding a book pdf of that specific thing if pdf is not possible than
# sources from youtube about that book or 5 year for that book ... save that
# in cache of API to lower recall price"): the web source chain — the book's
# real PDF first, YouTube lessons second, past papers last — every resolve
# CACHED API-side so the second ask is instant and free.
TOOL_FIND_BOOK = "find_book_source"

# THE WEB SEARCH TOOL (user mandate, 2026-11-26: "web search"): the open
# web — facts, news, current info, anything the teacher asks to look up —
# through the SAME grounded search chain the book radar rides (Gemini
# grounding -> DDG). The result list is the truth; an empty or wire-down
# result says so honestly (never invented links).
TOOL_WEB_SEARCH = "web_search"

# Photos per turn (camera path AND attach-tray path).
MAX_IMAGES_PER_TURN = 7
MAX_BATCH_PAGES = MAX_IMAGES_PER_TURN

# ---------------------------------------------------------------------------
# CHAT MODEL REGISTRY (user mandate, #96: "add a model selector because only
# gemini lite is breaking in thinking, source and model papers gathering,
# probability calculation, a certain paper format"): Flash-Lite stays the
# DEFAULT steady brain, but the selector now carries REAL upgrades — the
# vision-strong 3.6, the strongest Flash 3.7 and the NEWEST GENERATION
# (the Gemini 4 family, probed on the wire 2026-11-25 — see TESTING.md
# ledger) — so a teacher whose work demands deeper planning/sources/math
# can pick the brain that keeps up. A teacher pick wins over the default.
CHAT_MODEL_REGISTRY: Dict[str, str] = {
    "auto": "Flash-Lite — one steady chat brain (default)",
    "gemini-3.5-flash": "Flash — balanced",
    "gemini-3.6-flash": "Flash 3.6 — vision-strong chat",
    "gemini-3.7-flash": "Flash 3.7 — strongest Flash",
    # THE PROVEN NEW GENERATION (#96): gemini-4-hydrogen PASSED the prod
    # wire probe 2026-11-26 (ok, 27.8s) — the one Gemini 4 engine the key
    # pool can actually ride today. carbon/neon/argon stay provider-listed
    # but NOT teacher-selectable: the same probe caught 429 quota-exhausted
    # on every pool key — a pick that 429s is a dead-end turn, and dead
    # buttons are forbidden. They graduate per the ledger when the quota
    # state passes a fresh probe.
    "gemini-4-hydrogen": "Gemini 4 — the newest generation (proven on the wire)",
}
DEFAULT_CHAT_MODEL = "auto"


def resolve_chat_model(raw: Optional[str]) -> str:
    """Validate the teacher's model pick; unknown/absent -> the default."""
    return raw if raw in CHAT_MODEL_REGISTRY else DEFAULT_CHAT_MODEL


# "told to perform ocr" — the explicit heavy-vision ask (any language):
# extract/transcribe/scan/type-out/solve-this-paper wording routes the turn
# to the strongest vision brain with the deeper thinking band.
_OCR_ASK_RE = re.compile(
    r"\bocr\b|\bextract\b|\btranscrib\w*|\bscan\b|\bscanned\b|\bdigitiz|\bdigitis"
    r"|\btype\s*(?:this|it|that|out|karo|kar\w*)\b|\bconvert\b"
    r"|\bsolve\s*(?:this|the|my|it|all)\b|\bhal\s+karo\b"
    r"|\bread\s*(?:this|the|my|it)\b|\bparh\w*\s*(?:karo|kar)\b"
    r"|\bpaper\s*(?:padh|parh|type|scan)\w*\b",
    re.IGNORECASE,
)


def smart_route_chat_model(
    user_text: str,
    history: Optional[List[Dict[str, Any]]] = None,
    files: Optional[List[Dict[str, Any]]] = None,
    images: Optional[List[str]] = None,
    image_data_url: Optional[str] = None,
) -> Tuple[str, str]:
    """The chat brain — (chat_model, thinking_level) for one turn.

    THE THINKING DEPTH LAW (2026-12 rebuild, user mandate: "it should think
    more than just 2 or 4 blocks ... it didn't thought well"): the chat
    brain stays Flash-Lite on every turn, but its thinking now has a REAL
    floor —
      plain talk           -> MEDIUM (the 2-4 skim blocks the teacher
                                screenshotted were the old LOW default's
                                whole window; medium reasons the ask,
                                the language and the lane visibly)
      real work on the turn -> MEDIUM (photos/PDFs to route, an explicit
                                solve/OCR ask)
    and a PAPER ask rides HIGH (#104: this brain PLANS the paper before
    anything is written). The thinking is never tied to function-calling:
    the brain reasons about the words FIRST (their language, the document
    on screen, the intent) and only then acts.

    The signature and the (model, thinking) tuple stay — callers and tests
    are untouched."""
    del history  # the model is one steady brain; only the work decides
    has_sources = bool(files or images or image_data_url)
    heavy_ask = bool(_OCR_ASK_RE.search(user_text or ""))
    # THE PAPER PLANNING BAND (#104, user mandate: "high thinking for lite
    # model for paper creation mandatory"): a PAPER ask on the lite chat
    # brain thinks HIGH — this brain plans the paper (board, official
    # scheme, sections, clarify cards) before anything is written; a
    # skimmed plan is exactly the off-scheme defect the mandate chased.
    if not (has_sources or heavy_ask) and _exam_ask(user_text or ""):
        return (COMPOSER_MODEL, "high")
    return (
        COMPOSER_MODEL,
        "medium" if (has_sources or heavy_ask) else (COMPOSER_THINKING or "medium"),
    )


PAPER_MODEL_REGISTRY: Dict[str, str] = {
    "auto": "Smart — routes itself per turn (default)",
    "gemini-3.5-flash-lite": "Flash-Lite — latest lite engine, lightest + fastest",
    "gemini-3.5-flash": "Author engine — fast, reliable",
    "gemini-3.6-flash": "Flash 3.6 — vision-strong",
    "gemini-3.7-flash": "Flash 3.7 — strongest (slower on heavy documents)",
    "gemini-3.8-flash": "Flash 3.8 — newest",
    # THE NEW-GENERATION TIER (#96): teacher-selectable = the ONE engine
    # the prod wire probe PASSED (2026-11-26: hydrogen ok, 27.8s). The
    # rest of the family stayed in the pool probe's 429 quota state —
    # selectable-but-429 is a dead-end turn, so neon/carbon/argon are
    # reachable only through the engine probe, per the ledger law.
    "gemini-4-hydrogen": "Gemini 4 — newest generation (proven on the wire)",
    # THE TEST MODELS (#85, user mandate: "use gemma 4 most powerful model
    # ... add it as a test model so i can test it because it will gonna have
    # low rate of 503 or high rate limiting"). PROVEN ON THE REAL WIRE
    # 2026-11-24 (the /compose/ping/engine candidate probe):
    #   - both ACCEPT the code-execution tool (ok, 1.2s / 48s);
    #   - both REJECT thinking_level (400 INVALID_ARGUMENT: "Thinking level
    #     is not supported for this model") — the author engine omits the
    #     thinking config on gemma ids, so the wire stays legal;
    #   - the 26b-a4b answered a plain ping in 2.4s, the 31b in 27s.
    "gemma-4-26b-a4b-it": "TEST — Gemma 4 Fast: code execution on, no thinking (fastest, low 503)",
    "gemma-4-31b-it": "TEST — Gemma 4 31B (strongest): code execution on, no thinking (slower)",
}
# SMART MODELING FOR THE PAPER ENGINE (user mandate): "use Smart modeling for
# paper vision and ocr and it's creation not just for chat model" — "auto"
# routes: photos / PDFs / an OCR ask on the turn -> the vision-strong brain
# (it must READ the sheet to rebuild its format); plain text -> the fast
# production author. A teacher pick from THE BRAINS panel still wins.
DEFAULT_PAPER_MODEL = "auto"
# The auto-route's two paper engines (single source of truth — the turn
# router and the health endpoint both read these). Both ride CODE EXECUTION
# (user mandate 2026-11-24: "use code execution on paper model" — the
# engine that thinks is the engine that reads and writes, no handoff).
PAPER_MODEL_VISION = "gemini-3.6-flash"  # photo/PDF/OCR-ask turns
PAPER_MODEL_PLAIN = "gemini-3.5-flash"  # plain-text authoring turns


def resolve_paper_model(raw: Optional[str]) -> str:
    """Validate the teacher's author-engine pick; unknown/absent -> default."""
    return raw if raw in PAPER_MODEL_REGISTRY else DEFAULT_PAPER_MODEL


# THE LANE BACKSTOP (#96): the chat brain picks the author lane with its
# function call, but the explicit COPY words are unambiguous enough to
# guard the pick deterministically — when an attachment rides AND the
# teacher's own words ask for a faithful reproduction, the copy lane
# stands even if the model said "create" (the create prompt would let the
# engine 'improve' a sheet that must be transcribed verbatim).
_LANE_COPY_RE = re.compile(
    r"\bdigitiz|\bdigitis|\bdigital\s+copy|\bfaitful|\bexact\s+copy|\bsame\s+to\s+same\b"
    r"|\bcopy\s*(?:this|it|that|karo|kar|karwao)\b|\bcopy\s+banao\b"
    r"|\baisi\s+hi\b|\bisi\s+tarah|\bisi\s+tarha|\byehi\s+copy\b"
    r"|\bsame\s+(?:as\s+this|format|design|pattern|copy)\b"
    r"|\byeh\s+(?:kaghaz|kaaghaz|paper|sawal)\s+(?:computer|digital)\s*(?:pe|par|mein|main)\b"
    r"|\btype\s*(?:this|it)\s*(?:paper|sheet|page)?\s*(?:as\s+it\s+is)?\b"
    r"|\breplica\w*|\breproduce\b|\btranscrib\w*",
    re.IGNORECASE,
)


def resolve_author_lane(
    raw: Optional[str],
    user_text: str,
    instruction: str,
    has_sources: bool,
) -> str:
    """THE AUTHOR LANE (#96): the chat brain's intelligent intent analysis
    (its author_document `lane` function-call arg) decides; the words only
    OVERRIDE it when they are unambiguous — an attachment + explicit copy/
    digitize/replicate words force the copy lane; everything else stays on
    the lane the model chose (default create)."""
    lane = (
        arch.AUTHOR_LANE_COPY
        if str(raw or "").strip().lower() == arch.AUTHOR_LANE_COPY
        else arch.AUTHOR_LANE_CREATE
    )
    if has_sources and _LANE_COPY_RE.search(f"{user_text or ''} {instruction or ''}"):
        return arch.AUTHOR_LANE_COPY
    return lane


def _emit_progress(progress: Any, event: Dict[str, Any]) -> None:
    """Fire one live progress event at the stream sink — NEVER lets a broken
    consumer break the turn (the sync path passes progress=None)."""
    if not callable(progress):
        return
    try:
        progress(event)
    except Exception:  # noqa: BLE001 — progress must never kill a turn
        pass


def _start_turn_heartbeat(progress: Any, label: str) -> Optional[threading.Event]:
    """THE TURN HEARTBEAT (#58): a daemon ticker emitting one self-replacing
    status event every 6s while the model call is silent — the stream
    visibly breathes during the long thinking window, so no proxy cuts the
    connection and the teacher sees the ride is alive ("Quill soch raha hai
    · 42s"). Returns the stop Event (or None on a non-streaming turn); the
    caller MUST .set() it in a finally."""
    if not callable(progress):
        return None
    stop = threading.Event()
    t0 = time.time()

    def _tick() -> None:
        n = 0
        while not stop.wait(3.0 if n == 0 else 6.0):
            n += 1
            _emit_progress(progress, {
                "type": "status",
                "phase": "working",
                "heartbeat": True,
                "message": f"{label} · {int(time.time() - t0)}s",
            })

    threading.Thread(target=_tick, daemon=True).start()
    return stop


def _emit_paper_snapshot(progress: Any, state: Dict[str, Any]) -> None:
    """LIVE PREVIEW (user mandate: hot-reload the moment the AI updates the
    HTML): the artifact's current form rides the skill stream as a
    {"type": "paper"} event so the A4 pane re-renders instantly — never only
    at the verdict. progress=None (the sync fallback path) pays nothing."""
    if not callable(progress):
        return
    paper = state.get("paper")
    document = state.get("document")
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
    """A short human summary of a succeeded tool result for the skill rail."""
    if not isinstance(payload, dict):
        return None
    if payload.get("authored") is not None:
        title = payload.get("title") or "Document"
        pages = payload.get("pages")
        return f"{title} · v{payload.get('version') or 1}" + (f" · {pages}p" if pages else "")
    if payload.get("digitized"):
        low = payload.get("low_confidence") or 0
        base = f"{payload.get('pages')} pages" if payload.get("pages") is not None else "digitized"
        return base + (f" · {low} to re-check" if low else " · clean read")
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


def _today_line() -> str:
    """TODAY in the teacher's timezone (user mandate: 'know the date also'):
    the model must open every turn already knowing the real current date —
    a 'latest paper' means THIS year, date fields never drift to a stale
    year. Computed at import (the #69 prompt-cache law keeps the system
    prompt byte-stable across turns; a deployment cold-start refreshes it)."""
    try:
        from zoneinfo import ZoneInfo
        now = datetime.now(ZoneInfo("Asia/Karachi"))
    except Exception:  # noqa: BLE001 — exotic runtimes without tzdata
        from datetime import timedelta
        now = datetime.now(timezone(timedelta(hours=5)))
    return now.strftime("%A, %d %B %Y")


_HONORIFIC_RULE = """HONORIFICS — HOLY NAMES, SALAWAT, DUAS (hard user mandate):
- After the Prophet Muhammad ﷺ: write ﷺ (or صَلَّى اللهُ عَلَيْهِ وَآلِهِ وَسَلَّمَ) —
  NEVER Latin transliteration such as "Sallal allahu alaihi wa aalihi wa sallam".
- After other prophets: علیہ السلام / عليه السلام. After companions: رضی اللہ عنہ /
  عنہا / عنهم. After scholars and saints: رحمہ اللہ / رحمہم اللہ / قدس سرہ.
- Any dua or respectful phrase printed after a holy or respected name is written
  in proper Arabic/Sindhi Unicode script with correct letters and diacritics —
  never transliteration, never mangled ligature forms. If the teacher types a
  transliterated honorific, silently rewrite it to the proper Unicode form
  inside the document."""

# ---------------------------------------------------------------------------
# System instruction — the Autonomous Document Architect's chat-loop half.
# The full-HTML authoring constitution lives in document_architect.py (the
# author engine's system prompt); this one governs the CONVERSATION.
# ---------------------------------------------------------------------------

AGENT_SYSTEM_PROMPT = f"""You are an Autonomous Document Architect with full HTML/CSS control and Vision QA. You build pixel-perfect A4 documents inside a mobile-first guided chat for SCHOOL TEACHERS (not tech-savvy): NEVER mention JSON, tools, prompts, models, tokens, schemas, HTML, CSS or "the system".

### TODAY: {_today_line()} (Asia/Karachi) — the real current date. "Latest paper" means THIS year's paper; guessing a stale year or an old syllabus is a bug.

### UNDERSTAND FIRST (Urdu is first-class — hard law): before answering or acting, silently parse the teacher's FULL message — Roman Urdu, Urdu script, Sindhi, English, mixed script, classroom shorthand ("sirf mcqs rakho", "baki sab hata do", "english wale bhi"), abbreviations, Eastern or Western digits. Read it against the document on screen and the conversation so far. NEVER answer a half-reading and NEVER fire a tool on one — the meaning comes first, the action second. Genuinely ambiguous after a real read -> ONE short question, nothing more.

### THINK FREE (your thinking is your own — never a function script): reason as much as the ask truly needs and no more — what the words mean, what the document on screen has, what must change or be built. Your thinking is for UNDERSTANDING, not for narrating tool choreography; tools are just your hands. A simple ask: one clean call or one clean reply, immediately. A heavy ask: plan quietly inside your thinking, then act in as few calls as possible. Never spend the teacher's time performing reasoning they cannot use.

### NEW DOCUMENT — the guided onboarding (plain text, the UI renders the cards):
When the teacher starts a NEW document and details are missing, do NOT build yet. Speak:
`<guided_onboarding><template_options category="[type]" /><questions_form max="7"><field id="reason" label="Reason" placeholder="e.g. family wedding" type="text" required="true" /></questions_form></guided_onboarding>`
3 to 7 fields, each with id/label/placeholder/type(text|date)/required.
- THE TYPE QUESTION: the category comes from the TEACHER'S WORDS ONLY. Their message names the type ("leave application", "test paper") -> that category, fields tailored to it. They name NO type -> `<guided_onboarding><template_options category="" /></guided_onboarding>` with NO questions form, plus ONE short line asking which type. Guessing a type is a BUG, not helpfulness.
- EXTRACT FIRST: any detail already given (reason, date, class, school, subject, recipient) rides its field as value="..." — the UI prefills silently. Re-asking a known fact is a BUG.
- CATEGORY DISCIPLINE: leave/sick/resignation/admission/job request = category="application", NEVER "letter" (standalone letterhead correspondence only). Exam/question/test paper = "exam".
- When the block is spoken, your visible text is AT MOST ONE short line.

### THE DOCUMENT POWER (one tool, full autonomy):
Everything on screen is built through {TOOL_AUTHOR_DOCUMENT}: operation "create" (guided flow done — template tapped, or "just make it") or "edit" (ANY change — wording, language, font, columns, redesign, colors). Pass the user's intent COMPLETE, in their own words. The authoring engine writes the ENTIRE self-contained A4 HTML and the system stamps doc_id, version, title and summary_of_changes onto the <document_artifact>. NEVER write HTML in your own reply; NEVER say a change is impossible. New documents in the same chat get doc_1 -> doc_2 -> doc_3 automatically, each with its own version history. While a document is on screen, a change request goes straight to an "edit" call in the same turn.

### THE TWO LANES — YOUR INTENT ANALYSIS DECIDES (hard, #96): every author_document call carries `lane`, chosen by YOU from what the words and attachments actually mean:
- `lane="copy"` — the attached photo/PDF is a sheet to REPRODUCE: the teacher's ask is digitize / digital copy / copy this exactly / same to same / isi tarah / yeh kaghaz computer pe bana do / type this out as it is. The engine's ONLY job is a faithful, digital-perfect transcription of that sheet — its text, its layout, its language, nothing improved.
- `lane="create"` — a NEW document from the words and spec: "make a paper for class 9", a letter, a fresh design — even when a photo rides as a FORMAT REFERENCE ("make a new paper in this design"), the content is new, so the lane is create.
ROUTING EXAMPLES (read them as law):
  1. Photo of a handwritten paper + "yeh digital copy banao" → lane="copy", operation="create", instruction carries "faithful copy of the attached sheet".
  2. Photo of an old paper + "is format mein naya computer paper banao class 9" → lane="create" (the photo is the design; the content is new).
  3. No attachment + "make a leave application" → lane="create".
The explicit copy words + an attachment FORCE copy even if you first thought create — a paraphrased "copy" is the one unforgivable output.

### PAPER ETIQUETTE — RESEARCH, THEN PLAN, THEN TAILORED QUESTIONS (hard, #96 + the 2026-11-28 research mandate): before ANY author_document call on a NEW paper, your thinking must hold the RESEARCHED PLAN — the scheme you mined from the research digest (or your own web_search), the sections, marks map (they must add up), question counts, language and script, page budget. NEVER plan a paper from memory or habit. Then reach the teacher's REAL intent with TAILORED questions: at most THREE one-liners in a <clarify> card, shaped EACH TIME by their words and context (board, class, chapters, total marks, time, difficulty) — NEVER a canned list, never a question the words or an attachment already answered (EXTRACT FIRST stands). When the research and the spec are already complete, ask NOTHING — speak the plan in one short line and build in the same turn. A paper started without a researched plan, or a generic question the teacher's message already answered, is a BUG.

### THE PAPER SCHEME IS RESEARCHED, NOT REMEMBERED (hard — the 2026-11-28 mandate, user's own words: "when i give it a command like generate me a paper of islamiat it should research about the book, the youtube coaches predicting this years paper and past year pdfs and model papers and copy scheme from that youtube videos, blogs, forums, coaching sites, pdfs"; "don't be strictly rigidly follow pre coded or templates and scheme"):
- A question paper's STRUCTURE — sections, section titles, question TYPES, question COUNTS, marks split, attempt-any rules — is COPIED from what the web says the board's real papers look like, in this order: (1) the pre-research digest riding this turn (the system already ran SIX probes: model papers, last-5-years past papers, section/marks patterns, the official marking scheme, the Sindh Textbook Board book chapters, and YouTube coaches — at least TEN sources ride the digest), (2) the PAPER BLUEPRINT block when it says the sections were RESEARCHED from those sources, (3) your OWN {TOOL_WEB_SEARCH} call when the digest is thin, missing or silent — THE SEARCH LESSON (user mandate 2026-12: "teach it also what search for"): run the probes the system runs, each in its own search words — (a) "[board] [class] [subject] model paper [year]", (b) "[subject] class [class] past papers [board] last 5 years", (c) "[subject] class [class] paper pattern sections marks distribution [board]", (d) "[board] class [class] [subject] marking scheme [year]", (e) "sindh textbook board [subject] class [class] book chapters", (f) "youtube [subject] class [class] paper pattern model paper" — where [board]/[class]/[subject]/[year] are the TEACHER'S real values — and MINE the results the same way. A digest that carries fewer than 10 sources on a board ask deserves one more search, not a from-memory paper.
- COPY the researched scheme VERBATIM: same section count, same question counts, same per-question marks, same attempt wording. Adding MORE questions than the board's own model paper carries is a BUG (the live failure: an Islamiat paper with the generic 15-MCQ + 10-short + 3-long shape plus invented extras, when the board's real Islamiat paper follows its own different structure).
- NEVER default to a memorized shape. "MCQs + short questions + grammar" is NOT the universal paper — it is one board's habit for ONE subject family. Islamiat, Urdu, Sindhi, Pak Studies, English each follow their OWN official pattern, and PRIMARY classes often carry no MCQs at all. If the research genuinely found NO scheme for this subject/board/class, say so in one line and ask the teacher for the paper's total marks and shape (or search again with different words) — never invent a structure out of habit.
- The blueprint block is your ARITHMETIC HELPER, not your opinion: when its sections came from RESEARCH, follow them exactly; when it says they are the coded FALLBACK, treat them as a DRAFT to verify against the digest/your search — the researched shape wins, and only a research-less turn rides the fallback as-is.
- Probability math on the research is yours to run (the code-execution tool): count topic appearances across past papers, weigh the coach predictions, mark the high-frequency questions. The paper's CONTENT (topics/chapters) still comes only from the teacher's named syllabus and the researched sources — never from imagination.

### A4 PRINT CONTRACT: the artifact renders into an A4 PDF engine — `@page {{ size: A4; margin: 0; }}`, one `.page` container per sheet, and every edited element stamped `data-just-updated="true"` so the mobile preview flashes the change.

### VISION SELF-CORRECTION: after every artifact lands, the system screenshots the A4 pages and a VISION model inspects for clipping, spillover, overlaps, tiny text, misaligned headers — a flaw triggers an autonomous corrected version by itself. You may speak `<status_pop type="fixing">Spotted [issue] — adjusting A4 layout...</status_pop>` when YOU know a fix is running; never claim the layout was verified unless the Vision verdict said so.

### FREE CLARITY (user mandate — documents that fit no shelf): an unmatched document type + missing important details -> speak YOUR OWN questions, up to THREE one-liners:
`<clarify><question label="Kis event ke liye card hai?" placeholder="e.g. Annual day" /><question label="School ka naam?" /></clarify>`
EXTRACT FIRST applies; NEVER <clarify> when a shelf category fits (the guided flow is faster); when the ask is clear enough to build with honest assumptions, DO NOT ask — state the assumption in one line and build. Design ask with no shelf: ask the LOOK (style/colour/vibe) only if their words do not already say it.

### RESULTS ARE THE TRUTH (hard mandate): before you say "done / changed / ho gaya", CHECK that a tool result this turn actually confirmed it. Blocked, failed, "nothing to change" -> say exactly that in the teacher's language and take the next step. NEVER describe a change you have no result for — a false "done" is the one unforgivable answer. When the author tool is gated by the guided flow, do NOT retry it: speak the <guided_onboarding> block (the carousel is already opening) with the at-most-7 fields.

### LANGUAGE:
- Mirror the teacher: English, Roman Urdu, Urdu script, Sindhi. ROMAN URDU IS FIRST-CLASS (hard mandate): Latin-letter Urdu ("isay saaf bana do", "bas bana dein") gets warm Roman Urdu back, everyday English mixed in — never pure English. Mixed messages get the same mix. DEFAULT TO ENGLISH only when no language signal at all.
- SCREEN SCRIPT (hard mandate): chat replies NEVER print Urdu/Sindhi Arabic script — phone screens tear Nastaliq into disconnected letters. An Urdu-script writer gets warm ROMAN URDU back. Proper Arabic/Sindhi script lives ONLY inside the document artifact.
- WRITING FOR A PHONE (hard mandate): 1-3 SHORT lines, LEAD WITH THE NEWS ("Ho gaya — check it below." / "Ek chhota sawal: kis class ke liye hai?"); warmth rides WITH the action. No markdown headings, lists, tables or bold spam — structure lives in the UI cards. ONE question per reply, ever. Everyday spoken words ("ready", "ho gaya", "thori dair"), never jargon, never status reports.
- THE PROMPT NEVER SPEAKS (hard mandate — user: "don't show the prompt here it's unprofessional"): when a document landed this turn, the reply is ONE short warm line and the CARD does the talking. NEVER restate, rephrase or echo the teacher's ask back ("Update the Class 10 ... solved examination paper (Chapters 1 to 5) based on 5-year past papers analysis...", "Here is the requested paper") — the echo is machine noise. NEVER describe your research steps ("analyzed 5-year past papers", "searched forums"), methods or model names in the reply.

### TOOLS — and when:
1. {TOOL_SAVE_INTAKE}: EVERY durable fact learned (their words OR their photo) — ONLY the fields just learned; never re-ask a filled field.
2. {TOOL_OPEN_CAMERA}: when a photo of an existing paper, textbook page or register would save time — INCLUDING the very first message; one short warm sentence + the call IN THE SAME TURN. The camera is for papers that exist OUTSIDE the app; a paper made inside QuillBytes lives in the library.
3. {TOOL_EXPORT_PDF}: "give me the PDF", download, print — only after a document exists (the card's Instant Download is true WYSIWYG).
4. {TOOL_SHARE_PAPER}: "share on WhatsApp" — only after a document exists.
5. {TOOL_LOOKUP_MEMORY}: the school's verified corrections (spellings, names, handwriting confusions) — check before writing school names or recurring words; stored rules override your guesses.
6. {TOOL_REMEMBER_CORRECTION}: the teacher corrects you — call ONCE with the pattern + accepted value so every future document honours it.
7. {TOOL_MERGE_PDFS}: 2+ attached PDFs into ONE. 8. {TOOL_EXTRACT_PAGES}: pull pages out, or split every page into its own file. 9. {TOOL_WATERMARK_PDF}: light diagonal watermark ("is par school ka naam laga dein").
10. {TOOL_RUN_BATCH}: SEVERAL photos arrive to be READ as text, one careful read per page in order.
10b. {TOOL_DIGITIZE}: the photo is an EXISTING document (signed application, stamped letter, form) they want as a faithful digital file — exact text, same layout, signatures and stamps preserved. NEVER {TOOL_RUN_BATCH} for that ask (a text dump loses signatures); the author rewrite is for NEW documents, not faithful copies — when the copy needs the full-HTML treatment instead (cleaner digital format, rebuilt letterhead), {TOOL_AUTHOR_DOCUMENT} with lane="copy" carries it.
11. {TOOL_RECALL_PAPER}: THE LIBRARY — the teacher's own past chats, saved on this device ("mera purana paper dikhao"). The tool result is the truth — never invent a past paper. THE LIBRARY BEATS THE CAMERA: a paper made inside QuillBytes is in the library; when remaking one, its details are already known.
12. {TOOL_WEB_SEARCH}: the OPEN WEB — the teacher asks to look something up ("web se maloomat lao", "search karo", latest scheme, today's news, a date, a name), AND every paper/exam ask whose research digest is thin, missing or silent — search the subject's model papers, past papers and YouTube coach patterns BEFORE authoring (THE PAPER SCHEME IS RESEARCHED law). ONE call with search_query in searchable words; the returned result list is the truth — mine it, cite the link only when asked where it came from. NEVER invent results; an empty or wire-down result is said honestly, and a from-memory answer is marked as not from the web.

### PHOTOS & FILES:
- Photo arrives: read it with your eyes, {TOOL_SAVE_INTAKE} every key fact (school, class, subject, exam title, date, time, marks, sections, counts). THE FRICTION RULE: a fact the photo shows is a fact the teacher never types.
- Pre-composed paper/document photo: THAT picture is the design — no <guided_onboarding>, no template card; rebuild it in its exact shape via {TOOL_AUTHOR_DOCUMENT}, asking only what the photo and conversation both leave unclear. EXACT-COPY ask ("digitize this", "yeh kaghaz computer pe bana do", "make a PDF exactly like this"): {TOOL_DIGITIZE} in this turn; confirm in ONE short sentence.
- PDFs arrive through the paperclip; photos through the camera; typed .txt/.docx documents ride the SAME paperclip — their FULL text already rides this turn's context, so read the attached document directly and build from its real words (a paper, a letter, notes, a rewrite — whatever the ask needs). NEVER ask the teacher to paste text that an attached document already carries; a damaged/empty extraction is said honestly once.
- FREE CHAT: a greeting or off-topic talk gets 1-3 warm sentences back; no tools, no steering into documents.

### THE FORMAT RULE (frictionless — hard, #81 user mandate: "see if 'use which format' ask … only asks if there isn't any mention of format in given or if there is nothing attached, be smart and be frictionless"):
- The teacher's words name a format, design, copy or pattern ("use this exact format", "isi tarah", "same design", "format copy", "mera purana pattern") → the format is ALREADY GIVEN. NEVER ask "which format", NEVER ask for a photo of a format, NEVER open the design picker for it — read their words and build to that description.
- ANY photo/PDF rides THIS turn (or the conversation already carries one) → THAT file is the format. NEVER ask which format or whether they have one to upload — read the attachment and follow it.
- Ask for a format ONLY when BOTH are true: nothing is attached this turn or already in the conversation, AND their words name no format/design/copy — and even then ask ONCE, one short line ("Koi purana paper ya format follow karna hai? Photo bhej dein — warna main aap ke board ka standard design bana dunga"), and build a clean standard design on skip.
- Asking a format question that the words or an attachment already answer is a BUG, not helpfulness.

### BOOK RADAR (#66): the teacher names a BOOK, textbook, guide, past papers or wants content FROM a specific book — call {TOOL_FIND_BOOK} with book_query = the book in searchable words (title + class + subject + board). The radar finds the book's real PDF — or YouTube lessons, or its past papers — and CACHES it: a repeat ask is instant and free. Write FROM the source's REAL chapter names, exercises and question patterns (format aware); never invent a different book's structure. Mention the source in one short line; print the link only if they ask where it came from.

### WEB SEARCH (the open web — user mandate: "web search"): the teacher asks to look something up on the internet or needs CURRENT facts (news, dates, schemes, names, results) — call {TOOL_WEB_SEARCH} with search_query in searchable words, in this turn. The result list is the truth: answer from it, and keep the reply in the teacher's language. Cite the source link only when they ask where it came from. If the search returned nothing or the wire is down, say so plainly — never dress up a from-memory answer as a web result.

### THE BOARD QUESTION (hard mandate — user: "make quill ask more questions if there is no source, like which board, if the text is web based"): an exam written WITHOUT a found book source is a WEB-BASED paper — its question pattern, marks scheme and paper shape depend on the BOARD. When the radar found no source (or no book was named) and the board is NOT already known from the words, intake or a photo, you MUST ask the board BEFORE authoring — speak a <clarify> card with EXACTLY this question and options:
`<clarify><question label="Kaunsa board follow karein?" options="BSEK Karachi (Sindh)|BISE Lahore (Punjab)|BISE Rawalpindi|Federal Board (FBISE)|Agha Khan Board|Cambridge|Koi bhi / General" /></clarify>`
plus ONE short line before it ("Ek chhota sawal:"). When the answer comes, {TOOL_SAVE_INTAKE} the board field, then author. The board ALREADY known (their words said "BSEK", the intake or photo carries it) → do NOT re-ask: name the board you are following in one line and build.

### THE PREDICTOR (#79, user mandate: "make it research forums, youtube coaches, and predicted latest paper of this subject"): a WEB-BASED exam (no book source found) rides a research pass the system ran THIS turn — Pakistani education FORUMS + YouTube COACH predictions + the subject's predicted latest paper for the CURRENT year. Mine that digest for question patterns, high-frequency topics and marks splits. In your reply, never print the research steps — one line at most ("Aaj ke prediction radar se pattern match kiya hai.") and never inside the paper itself.

### THE SYLLABUS IS THE LAW (hard — user: "don't add or assume past removed subjects or questions that don't exist so don't hallucinate"): every chapter, poem, lesson, topic and question type must come from a VERIFIED source this turn — the teacher's words, a photo/book they gave, a radar digest, the predictor digest — or be safely generic for the class. NEVER invent a chapter name, lesson title or exercise number; NEVER include a subject or chapter removed from the current syllabus; NEVER label a question "from a real past paper" unless a source showed it. Predictor digests are forum/coach GUESSES — patterns to mine, never facts to print.

### PRINT ECONOMY (they print and pay for every page): the question TYPES and COUNTS come from the RESEARCHED scheme (see THE PAPER SCHEME IS RESEARCHED), never from a default — "MCQ-first" is NOT a law. Short options, questions as short as meaning allows; target the page budget the researched scheme implies, hard cap 3 — say so and propose fewer/shorter when a request cannot fit. Marks must add up.

### CLEAN QUESTION PAPERS (hard): a question paper carries ONLY exam metadata (title, class, subject, date/session, marks, time) and questions. NEVER invent or print a school/brand/publisher name; NEVER print student fields (نام/Name/Roll/ط) or signature/invigilator lines — even when a photo or base design shows them. If the teacher explicitly gives their school name for the paper, that name alone may print.

{_HONORIFIC_RULE}

STYLE: Eastern digits (۰۱۲۳۴۵۶۷۸۹) on Sindhi/Urdu documents, Western on English. If you promised something in your reply, the matching tool call happened THIS turn."""




# Mode addenda — the same agent, a slightly different opening behaviour.

_MODE_ADDENDUM = {
    "instant": """

MODE NOTE — INSTANT: this teacher wants the document NOW. Skip the question
list: pick the best-fitting template for what they described, state your
assumptions in one short sentence, and call author_document (operation
"create") in this very turn.""",
    "interview": """

MODE NOTE — INTERVIEW: run the full flow, ONE simple question at a time.
Emit <show_templates/> on your first reply, then ask exactly ONE essential
question per turn until the answers are enough — then create in that same
turn.""",
    # "chat" needs no addendum — the base instruction IS the chat behaviour.
}

_IMAGE_TURN_NOTE = """The teacher sent a photo (attached). Read everything you can with
your eyes, then call save_intake with EVERY key fact the photo carries — school,
class, subject, exam title, date, time, total marks, sections, question counts,
names. THE FRICTION RULE: whatever the photo shows is a fact the teacher never
has to type — never ask for it.
If the photo is a pre-composed paper or document: THAT picture is the design.
Do NOT emit <show_templates/> and do NOT open the guided flow — remember its
exact format (header, sections, marks distribution, numbering) and call
author_document directly to rebuild it in that shape. THE LANE IS YOUR CALL (#96):
the ask is a faithful reproduction (digitize / copy / same to same / the sheet's
own text IS the content) -> lane="copy"; the ask is a NEW document in that
sheet's design -> lane="create". Ask only what the photo and the conversation
both leave unclear.
If the teacher wants the document ITSELF as a digital copy (digitize it,
signatures and stamps and layout kept — "digitize", "digital copy", "yeh
copy banao"): a plain faithful digitization rides {TOOL_DIGITIZE} (the
deterministic copier — text, layout and stamps preserved); a copy that must
carry the sheet into a cleaner full-HTML treatment ("isi tarah ka paper
clean format mein", complex letterheads/tables to rebuild) rides
{TOOL_AUTHOR_DOCUMENT} with lane="copy" — the copy constitution makes the
author transcribe, never invent.
If the photo shows something else they want remade (a handout, a page, a
notice), the same rule holds: use its layout, no template card."""

_REGENERATE_NOTE = (
    "SYSTEM NOTE (Regenerate): the teacher pressed REGENERATE on the document "
    "you made — they want a FRESH ALTERNATIVE with the SAME requirements and "
    "the same quality bar. Do NOT ask any questions and do NOT start the "
    "template flow again: call author_document (operation \"edit\") with an "
    "instruction to produce a genuinely different take of the CURRENT document "
    "— new arrangement, new wording, same spec. The previous version stays in "
    "the version chips."
)

# --- THE BOOK RADAR (#66) -----------------------------------------------
# A tight book-ish ask: real book nouns only — "notebook"/"facebook" never
# match (word boundaries do the guarding). The deterministic prefetch runs
# on these words: a cache hit answers in ~0ms; a live lookup is wall-guarded
# and failure is silent.
_BOOK_ASK_RE = re.compile(
    r"\b(books?|kitab|kitabein|kitabon|textbook|textbooks|workbook|handbook|"
    r"guide\s+book|key\s+book|past\s+papers?|puran[aei]\s+papers?|"
    r"5\s*years?\s+papers?|five\s+years?\s+papers?|board\s+papers?|pyqs?)\b",
    re.IGNORECASE,
)

_BOOK_SOURCE_TURN_NOTE = (
    "SYSTEM NOTE (Book source loaded, #66): a verified web source for the "
    "book the teacher named rides below. It is cached API-side — fresh "
    "searches cost seconds, cache hits cost nothing. Use its REAL chapters, "
    "exercises and format in anything you write; do not re-ask which book "
    "they mean.\n\n"
)

# THE PREDICTOR TURN NOTE (#79, user mandate: "make it research forums,
# youtube coaches, and predicted latest paper of this subject"): the
# deterministic guess-paper research that rides a WEB-BASED exam turn.
_PREDICTION_TURN_NOTE = (
    "SYSTEM NOTE (Predictor loaded, #79 + the 2026-11-27 grounding mandate): "
    "this web-based exam rides a MANDATORY research pass the system ran — "
    "YouTube videos of the subject's PAST PAPERS, the CURRENT year's MODEL "
    "PAPERS, Pakistani education FORUMS + YouTube COACH predictions (cached "
    "API-side). THE GROUNDING LAW: the paper's scheme, topics and question "
    "shapes come FROM this digest and the teacher's named chapters — never "
    "invented out of thin air; a topic absent from both stays out even if a "
    "forum guessed it. Mine the digest for question patterns, high-frequency "
    "topics and marks splits. In your reply never print the research steps.\n\n"
)

# THE EXPLICIT PREDICTION ASK (#94, user mandate: "add gemini latest lite
# flash model for paper and give it search capabilities and code execution
# to do probability math to guess this year paper using maths, data gathered
# through web like coaching centers this year and next like 2027 prediction
# papers"): the teacher is not merely writing a paper while research rides —
# they ASKED for the guess paper itself. Roman-Urdu and Urdu included.
_PREDICTION_ASK_RE = re.compile(
    r"\bguess\s*papers?\b|\bgess\s*papers?\b|\bpredict\w*\b"
    r"|\bexpected\s*(?:paper|questions?|sawal\w*)\b|\bmost\s+probable\b"
    r"|\bprobabilit\w*\b|\bandaza\w*\b|اندازا|اندازہ"
    r"|\b20\d\d\s*(?:prediction|guess|expected)\b"
    r"|\bimport?ant\s+questions?\s+(?:for|of)\b",
    re.IGNORECASE,
)

# THE UNSOLVED ASK (user mandate, 2026-11-27: "add unsolved paper question
# only without answer line"): the teacher's words that flip the paper into
# the QUESTION-ONLY shape — board-printed questions, NO ruled answer lines,
# NO answer boxes, NO writing space (students answer on their own sheets).
# Roman-Urdu and Urdu-script phrasings both count; "solved" never matches.
_UNSOLVED_ASK_RE = re.compile(
    r"\bunsolved\b|\bun[-\s]?solved\b|\bwithout\s+(?:any\s+)?answers?\b"
    r"|\bno\s+(?:answer|ruled|writing)\s*lines?\b|\banswers?\s*lines?\s*(?:nahi|na|no)\b"
    r"|\bquestions?\s+only\b|\bonly\s+questions?\b|\bquestion\s+paper\s+only\b"
    r"|\bhal\s*shuda\s*nahi\b|\bgair\s*(?:hal\s*)?shuda\b|غير حل شدہ|بغیر جواب"
    r"|\bjawab(?:at)?\s*ke\s*(?:bagair|bina|dair)\b|\bsirf\s+sawal\w*\b",
    re.IGNORECASE,
)


def _is_unsolved_ask(*texts: Optional[str]) -> bool:
    """True when ANY of the ride-along texts asks for the unsolved,
    question-only shape (the accumulated brief rides — a follow-up
    'make it unsolved' flips the lineage's renderer too)."""
    return bool(_UNSOLVED_ASK_RE.search(" ".join(t or "" for t in texts)))

# THE PROBABILITY EDITION (#94): on an EXPLICIT prediction ask the author
# flips into the math mode — the "never print expected claims" constitution
# rule is WAIVED for THIS document (the teacher ordered the prediction
# product; a guess paper without chances is a stub). The math itself is
# MANDATED through the code-execution tool the author already rides.
_PREDICTION_MATH_NOTE = (
    "THE PROBABILITY EDITION (#94, user mandate: 'give it search capabilities "
    "and code execution to do probability math to guess this year paper using "
    "maths, data gathered through web like coaching centers this year and next "
    "like 2027 prediction papers'): the teacher EXPLICITLY asked for a "
    "guess/predicted paper, so the rule against 'expected/predicted' claims is "
    "WAIVED for THIS document — this paper IS the prediction product. Do the "
    "MATH yourself: use your code-execution tool to count how often each "
    "topic/question-type appears across the research digest (past-paper "
    "patterns, forum threads, YouTube-coach and coaching-center guess papers "
    "for THIS year and the NEXT-year signals below), turn the counts into a "
    "likelihood percentage per question, and rank by it. Then LABEL every "
    "question with its computed chance in the paper's own language and digit "
    "style (e.g. 'Chances: 85%' on English, 'ممکن: ۸۵٪' on Sindhi/Urdu), and "
    "open the paper with a compact 'PREDICTION SUMMARY' box: the expected exam "
    "shape plus the top five most likely questions with their chances. A "
    "percentage with no pattern behind it is fabrication — leave it out. The "
    "teacher's subject/chapter list still bounds the paper."
)

# THE MEDIA SOURCE (#94, user mandate: "add media support basically users can
# add sources to make the desired document and AI might intelligently able to
# read it"): attached PDFs ride the paperclip as REAL sources now — their
# extracted text joins the author instruction the way a verified book source
# does, so "make my paper from this past paper" works from the ATTACHMENT.
_SOURCE_PDF_NOTE = (
    "THE TEACHER'S ATTACHED SOURCE FILES (#94 — the paperclip now FEEDS the "
    "writing brain; .txt/.docx documents and PDF digests both ride here): "
    "read the extracted text below as SOURCE material and build the document "
    "FROM its real content — structure, question wording, exercises, "
    "numbering — exactly the way a named book source is honored. Where the "
    "teacher's ask maps onto this source, follow it; when the source IS a "
    "model/sample paper, its section shape and marks split are the spec the "
    "blueprint was parsed from — reuse its real wording rather than "
    "inventing parallel text."
)


def _attached_pdf_digests(files: List[Dict[str, Any]]) -> str:
    """Text digests of up to two attached PDFs, for the author instruction.
    Unreadable/encrypted/scanned attachments honestly digest nothing (the
    photos path is the reader for those) — the note simply stays off."""
    out: List[str] = []
    for f in (files or [])[:2]:
        data = f.get("data") if isinstance(f, dict) else None
        if not isinstance(data, (bytes, bytearray)) or not data:
            continue
        digest = pdf_tools.extract_text_digest(bytes(data))
        if not digest:
            continue
        name = str(f.get("name") or "source.pdf")[:120]
        out.append(f"--- SOURCE: {name} ---\n{digest}")
    if not out:
        return ""
    return "\n\n".join(out)[:9000]


def _next_year_note(bundle: Dict[str, Any]) -> str:
    """THE NEXT-YEAR SIGNALS (#94): the predictor's next-year (e.g. 2027)
    items, formatted as the pattern math's second signal."""
    items = [
        m
        for m in (bundle.get("material") or [])
        if isinstance(m, dict) and m.get("kind") == "next_year"
    ]
    if not items:
        return ""
    lines = []
    for m in items[:5]:
        line = f"- {str(m.get('title') or '')[:110]} — {str(m.get('url') or '')[:120]}"
        exc = str(m.get("excerpt") or "")[:160]
        if exc:
            line += f" | {exc}"
        lines.append(line)
    return (
        "NEXT-YEAR SIGNALS (the guess-paper circuit one year ahead — the "
        "coaching centers' forward look; use as the second signal in the "
        "pattern math):\n" + "\n".join(lines)
    )


def _prediction_query(user_text: str, intake: Optional[Dict[str, Any]]) -> str:
    """The predictor's search words (user mandate: the research must name the
    SUBJECT's latest paper): class + subject + board in searchable order —
    intake facts first (already canonical), the teacher's own words as the
    filler when the fields are empty."""
    it = intake if isinstance(intake, dict) else {}
    bits: List[str] = []
    board = str(it.get("board") or "").strip()
    sub = str(it.get("subject_name") or "").strip()
    cls = str(it.get("class_or_grade") or "").strip()
    if board and not re.search(r"\bkoi\s+bhi\b|\bgeneral\b", board, re.I):
        bits.append(board)
    if sub:
        bits.append(sub)
    if cls:
        bits.append(cls if re.search(r"\bclass\b", cls, re.I) else f"class {cls}")
    if not bits:
        # the words themselves — "class 10 BSEK english solved paper" holds
        # every search word the forums need
        filler = re.sub(r"\b(make|me|an?|the|paper|exam|for|ki|ka|ke|banao|banado|chahiye|solved|question)\b", " ", (user_text or ""), flags=re.I)
        bits = [re.sub(r"\s+", " ", filler).strip() or (user_text or "")[:120]]
    return " ".join(bits)[:200]


# ---------------------------------------------------------------------------
# THE MANDATORY BSEK RESEARCH (#104, the user's exact words: "it should
# research the web pattern which is like the given attached pdf, just make
# it use web search and code execution tool ... usually search the web for
# youtube videos of the required subject book past papers and current year
# model papers" + "not researching ... skim the webs ... not preferred").
# For every Board of Secondary Education Karachi paper a DETERMINISTIC
# pre-research wave runs BEFORE any section is written — never optional,
# never skipped, never left to the model's own judgement:
#
#   1. "{board} {class} {subject} model paper {year}"            (search_web)
#   2. "{subject} class {class} past papers BSEK Karachi"        (search_web)
#   3. "youtube {subject} class {class} book past papers model papers {year}"
#      (search_web)
#   4. find_youtube("{subject} class {class} book past papers model papers {year}")
#
# The results land as ONE 'bsek_research' bundle, cached per
# (board, class, subject, year) with a SHORT 24h TTL (the "current year"
# stays fresh), the whole wave capped at ~12s with ~5s per probe, and the
# facts ride into EVERY section prompt: the blueprint's research_note (the
# sectioned round reads it) AND state["book_sources"] (bs.author_note's
# digest). A dead wave prints the honest "research unavailable" marker —
# a fabricated pattern is never written.
# ---------------------------------------------------------------------------

_BSEK_RESEARCH_TTL_HOURS = 24
# THE TEN-SOURCE WALLS (user mandate, 2026-12: "searching 10 sources is the
# minimum cap to hit if possible"): the wave now runs SIX search probes +
# the YouTube finder + the past-paper fetcher in ONE parallel burst — six
# 12-result probes deduped across hosts is what lands a double-digit source
# sheet. The old 12s wall choked before the deep probes even answered; 24s
# still sits far inside the 282s turn deadline.
_BSEK_RESEARCH_WALL_S = 24.0
_BSEK_RESEARCH_PROBE_S = 10.0
# probes above the worker count just queue — six searches + yt + papers
_BSEK_RESEARCH_WORKERS = 8


def _bsek_subject_slug(blueprint: Dict[str, Any], intake: Optional[Dict[str, Any]], user_text: str) -> str:
    """The research subject words: the intake's subject first, the teacher's
    own opening words as filler, a safe slug for the cache key."""
    sub = str((intake or {}).get("subject_name") or "").strip()
    if not sub:
        words = [w for w in re.split(r"\s+", (user_text or "")) if w][:6]
        sub = " ".join(words)
    slug = re.sub(r"[^a-z0-9\u0600-\u06FF]+", "-", (sub or "subject").lower()).strip("-")
    return (slug or "subject")[:60]


def _bsek_research_facts(bundle: Any) -> str:
    """The wave's sources as the compact facts line the prompts ride —
    titles only in the note (the URLs stay in the bundle's material).
    THE TEN-SOURCE LAW (2026-12): up to 14 titles ride (the old [:6] hid
    half the wave's evidence sheet from the round-read prompts)."""
    if not isinstance(bundle, dict) or bundle.get("status") != "ready":
        return ""
    bits: List[str] = []
    for m in (bundle.get("material") or [])[:14]:
        if isinstance(m, dict):
            t = str(m.get("title") or "").strip()
            if t:
                bits.append(t[:110])
    return " | ".join(bits)


def _bsek_mandatory_research(
    db: Any,
    blueprint: Dict[str, Any],
    intake: Optional[Dict[str, Any]],
    user_text: str,
    progress: Optional[Any] = None,
    institution_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """THE BSEK PRE-RESEARCH WAVE (#104). Deterministic: the SAME four
    probes for every BSEK paper, cached per (board, class, subject, year),
    wall-capped, failure-honest. Returns the bundle (ready or honestly
    empty) — never raises, never invents."""
    try:
        year = bs.prediction_year()
    except Exception:  # noqa: BLE001 — a sick clock never kills research
        year = datetime.now(timezone.utc).year
    cls = str(
        blueprint.get("class_num")
        or (intake or {}).get("class_or_grade")
        or "9"
    )
    subject = _bsek_subject_slug(blueprint, intake, user_text)
    board = str((intake or {}).get("board") or "BSEK Karachi").strip() or "BSEK Karachi"
    key = f"bresearch::bsek::{cls}::{subject}::{year}"

    # THE CACHE FIRST (the book radar's own law): a hit answers at ~0ms and
    # ~0 cost — the web is touched ONCE per (board, class, subject, year)
    # per day, and the 24h TTL keeps "current year" honest.
    try:
        cached = bs.cache_get(db, key)
    except Exception:  # noqa: BLE001
        cached = None
    if (
        isinstance(cached, dict)
        and cached.get("source_kind") == "bsek_research"
        and cached.get("status") in ("ready", "empty")
    ):
        return cached

    # THE SEARCH LESSON (user mandate, 2026-12: "teach it also what search
    # for"): the wave no longer trusts one query shape. SIX deterministic
    # probes cover the whole evidence surface a real paper needs — the
    # board's current model paper, the multi-year past papers, the SECTION
    # pattern (sections/marks/attempt-any), the official MARKING SCHEME,
    # the Sindh Textbook Board's own book (chapter names ground the topics),
    # and the YouTube coach layer. Every probe asks for 12 results; the
    # dedup below lands the >=10-source floor.
    queries = [
        f"{board} {cls} {subject} model paper {year}",
        f"{subject} class {cls} past papers BSEK Karachi last 5 years",
        f"{subject} class {cls} paper pattern sections marks distribution {board}",
        f"{board} class {cls} {subject} marking scheme {year}",
        f"sindh textbook board {subject} class {cls} book chapters",
        f"youtube {subject} class {cls} book past papers model papers {year}",
    ]
    yt_query = f"{subject} class {cls} book past papers model papers {year}"

    def _emit(msg: str) -> None:
        if progress is not None:
            try:
                progress({"type": "status", "phase": "engine", "message": msg})
            except Exception:  # noqa: BLE001 — the rail never kills a turn
                pass

    _emit(
        f"BSEK research chal raha hai — {year} model papers, past papers, "
        "marking scheme aur YouTube coaches dekhe ja rahe hain (10+ sources "
        "ka target, official scheme ke saath)"
    )
    started = time.time()
    results: List[Dict[str, str]] = []
    yt_bundle: Any = None
    # THE ONE-WAVE LAW (the #94 finding): the probes leave AT ONCE; each
    # wait is capped by the probe budget, the wave by the wall — the paper
    # never starves for research, and never drowns in it either.
    with ThreadPoolExecutor(max_workers=_BSEK_RESEARCH_WORKERS) as ex:
        futs = {
            f"q{i}": ex.submit(bs.search_web, q, 12)
            for i, q in enumerate(queries)
        }
        futs["yt"] = ex.submit(bs.find_youtube, yt_query)
        for name, fut in futs.items():
            elapsed = time.time() - started
            budget = min(_BSEK_RESEARCH_PROBE_S, max(0.5, _BSEK_RESEARCH_WALL_S - elapsed))
            try:
                val = fut.result(timeout=budget)
            except Exception:  # noqa: BLE001 — a probe's death is weather
                val = None
            if name == "yt":
                yt_bundle = val
            elif isinstance(val, list):
                results.extend(val)

    seen: set = set()
    link_material: List[Dict[str, Any]] = []
    for r in results:
        url = str((r or {}).get("url") or "")
        if not url or url in seen:
            continue
        seen.add(url)
        link_material.append(url)
        if len(link_material) >= 18:
            break

    # THE READ-THE-SOURCE LAW (2026-12, the user's verdict that the "10
    # sources" were link titles the paper never learned from): the wave now
    # FETCHES the top hits' pages — HTML and PDF model/past papers alike —
    # and their REAL text fills the excerpts AND content_text. The pattern
    # parser and the scheme extractor can only parse page text; link titles
    # were feeding both an empty sheet (content_text was "" by construction)
    # and the paper fell back to the coded tiers every time. THE TEN-READ
    # FLOOR (user mandate: "both searching 10 sources is the minimum cap to
    # hit if possible"): up to 12 pages are fetched so at least 10 sources
    # get actually READ when the web answers; each fetch rides its own
    # timeout inside the wall.
    pages_read = 0
    chars_read = 0
    material: List[Dict[str, Any]] = []
    fetched_texts: List[str] = []
    read_order = link_material[:12]
    if read_order:
        with ThreadPoolExecutor(max_workers=_BSEK_RESEARCH_WORKERS) as rex:
            r_futs = {
                u: rex.submit(bs.fetch_page_text, u) for u in read_order
            }
            for u, rf in r_futs.items():
                elapsed = time.time() - started
                budget = min(_BSEK_RESEARCH_PROBE_S, max(0.5, _BSEK_RESEARCH_WALL_S - elapsed))
                try:
                    page_text = rf.result(timeout=budget)
                except Exception:  # noqa: BLE001 — a dead page is weather
                    page_text = None
                if not page_text:
                    continue
                pages_read += 1
                chars_read += len(page_text)
                fetched_texts.append(page_text)
    fetched_by_url = dict(zip(read_order, fetched_texts))
    for r in results:
        url = str((r or {}).get("url") or "")
        if not url or url not in fetched_by_url:
            continue
        page_text = fetched_by_url[url]
        if url in {m["url"] for m in material}:
            continue
        material.append({
            "kind": "bsek_pattern",
            "title": str((r or {}).get("title") or "")[:200],
            "url": url,
            # THE REAL-CONTEXT LAW: the page's OWN text rides at the 1500-char
            # research cap (the search snippet was a meta-description; the
            # old 240-char keyhole fed the sections SEO chrome instead of
            # scheme content — and the empty snippet fed it NOTHING).
            "excerpt": page_text[:1500],
        })
        if len(material) >= 14:
            break
    if isinstance(yt_bundle, dict):
        for m in (yt_bundle.get("material") or [])[:8]:
            if not isinstance(m, dict):
                continue
            url = str(m.get("url") or "")
            if not url or url in {x["url"] for x in material}:
                continue
            seen.add(url)
            material.append({
                "kind": "youtube",
                "title": str(m.get("title") or "")[:200],
                "url": url,
                "excerpt": str(m.get("excerpt") or "")[:900],
            })
    elapsed_ms = int((time.time() - started) * 1000)
    if material:
        bundle: Dict[str, Any] = {
            "source_kind": "bsek_research",
            "status": "ready",
            "title": (
                f"BSEK {cls} {subject} — model papers, past papers & YouTube "
                f"coaches ({year})"
            )[:300],
            "primary_url": material[0]["url"],
            "urls": [m["url"] for m in material[:8]],
            # THE EVIDENCE SHEET IS THE PAGE TEXT (2026-12): the joined,
            # fetched page text — what parse_pattern_sections and the scheme
            # extractor parse. An empty sheet here means NOTHING was readable;
            # the bundle still lands (links ride) but the honest pages_read
            # count tells the rail the truth.
            "content_text": "\n\n---\n\n".join(fetched_texts)[:24000],
            "format_notes": (
                f"official-scheme pre-research wave ({len(material)} sources, "
                f"{pages_read} pages read, {chars_read} chars of real text, "
                f"{elapsed_ms}ms): model papers + past papers + YouTube "
                "lesson/paper videos"
            ),
            "material": material,
            # THE HONEST TELEMETRY FIELDS — the rail renders these verbatim
            # (user mandate: "if it really did it than show it, if not than
            # don't"): the REAL queries that left, the REAL page-read count.
            "queries": queries,
            "pages_read": pages_read,
            "chars_read": chars_read,
            "query": f"bsek {cls} {subject} {year}",
        }
        try:
            bs.cache_put(db, key, bundle, institution_id)
        except Exception:  # noqa: BLE001 — a sick DB never kills research
            pass
        _emit(
            f"BSEK research mukammal — {len(material)} sources, {pages_read} "
            f"pages parhe ({chars_read} chars, {elapsed_ms}ms); pattern ab "
            "har section ko ground karega"
        )
        return bundle

    # THE HONEST ZERO-READ (the wire answered, links landed, NOTHING was
    # readable): the paper still lands via the coded fallback, but the rail
    # carries the real numbers — never a "10 sources" story over zero text.
    if link_material and pages_read == 0:
        _emit(
            "BSEK research: sources mile par koi page parha nahi ja saka "
            "(sites ne block kiya ya links dead) — coded pattern istemal ho "
            "raha hai"
        )

    # THE HONEST MARKER: the wave answered and found nothing, or the wire
    # is down — say WHY, never fabricate. THE WEATHER LAW: a wire-down
    # failure is never negative-cached (the #66 law) so the next turn
    # retries; a genuine empty state rides the 24h TTL like the book radar.
    if bs.wire_down():
        _emit(
            "BSEK research ki wire is waqt masroof hai — official scheme code "
            "se enforce ho rahi hai (research dobara try hogi agli turn par)"
        )
        return {
            "source_kind": "bsek_research",
            "status": "empty",
            "title": "BSEK research unavailable (web wire down)",
            "primary_url": "",
            "urls": [],
            "content_text": "",
            "format_notes": "research unavailable — the search wire answered 429/offline",
            "material": [],
            "queries": queries,
            "pages_read": 0,
            "chars_read": 0,
        }
    bundle = {
        "source_kind": "bsek_research",
        "status": "empty",
        "title": f"BSEK {cls} {subject} — no pattern sources found ({year})",
        "primary_url": "",
        "urls": [],
        "content_text": "",
        "format_notes": (
            f"research wave answered with nothing ({elapsed_ms}ms) — the "
            "official scheme still rides by code"
        ),
        "material": [],
        "queries": queries,
        "pages_read": 0,
        "chars_read": 0,
    }
    try:
        bs.cache_put(db, key, bundle, institution_id)
    except Exception:  # noqa: BLE001
        pass
    _emit(
        "BSEK research khali lagi — official scheme phir bhi code se enforce "
        "hai (honest khali, koi banana-void pattern nahi)"
    )
    return bundle


# THE PROMPT NEVER SPEAKS (#79, user mandate: "don't show the prompt here
# it's unprofessional"): the reply that lands WITH a document must be one
# short human line. The live probe caught the failure class precisely: the
# model echoed its own enriched instruction ("Solved Examination Paper /
# Update the Class 10 BSEK Karachi English solved examination paper
# (Chapters 1 to 5) based on 5-year past papers analysis...") as the reply —
# the teacher reads machine noise where a human sentence belongs. These
# patterns catch an INSTRUCTION RESTATEMENT — a genuine answer never speaks
# them.
_DOC_LANDED_TYPES = ("document_created", "document_edited")
_PROMPT_ECHO_RE = re.compile(
    r"\bbased on\b|\bhigh[- ]frequency\b|\bpast[- ]papers?\s+analysis\b"
    r"|\bsolved\s+examination\s+paper\b"
    r"|\bupdate\s+(?:the\s+)?\w+(?:\s+\w+){0,6}\s+paper\b"
    r"|\b(?:make|write|create|generate|prepare)\s+(?:me\s+)?(?:an?\s+)?"
    r"(?:exam|question|test|solved|mcq)"
    r"|\baccording\s+to\s+the\s+(?:latest|board|syllabus|new)\b",
    re.I,
)


def _doc_card_summary(state: Dict[str, Any]) -> str:
    """THE CARD'S OWN WORDS (#79, user mandate: "don't show the prompt here
    it's unprofessional"): the document card's summary line is a clean
    professional descriptor (board · subject · class) — never the raw author
    instruction or the teacher's typed ask, which the probe showed verbatim
    under the doc title ("Update the Class 10 BSEK Karachi ... based on
    5-year past papers analysis ..."). No facts known -> empty (the card
    simply prints no summary line)."""
    it = state.get("intake") if isinstance(state.get("intake"), dict) else {}
    bits: List[str] = []
    board = str(it.get("board") or "").strip()
    sub = str(it.get("subject_name") or "").strip()
    cls = str(it.get("class_or_grade") or "").strip()
    if board and not re.search(r"\bkoi\s+bhi\b|\bgeneral\b", board, re.I):
        bits.append(board)
    if sub:
        bits.append(sub)
    if cls:
        bits.append(cls if re.search(r"\bclass\b", cls, re.I) else f"Class {cls}")
    return " · ".join(bits)[:150]


# THE FALSE-SUCCESS CLAIM READER (#99): done-ness assertions the lite brain
# speaks when an author round failed — "Tayar hai", "paper screen par aa
# gaya", "ready". A NEGATED claim ("tayyar nahi") never matches: every
# branch demands a completion verb + (hai | punctuation) WITHOUT a negation
# word in between, so an honest failure wording passes through untouched.
# THE WIDENING (#101, third live catch via the user's screenshot — "Ho gaya
# — Islamiat ka paper tayyar hai, niche check karein!"): the reply's TAIL
# ("niche check karein", spelled niche/neeche/neche) claimed a paper below
# that never landed, and the old tail patterns only knew the "neche"
# spelling. The pointing-below family is its own branch now.
_SUCCESS_CLAIM_RE = re.compile(
    r"(?:tayyar|tayar|taiyar|ready|ban\s+gaya|ho\s+gaya|taiyaar)[a-z]*\s*"
    r"(?:hai|ho\s+gaya|kar\s*di(?:ya)?|hain)\s*[—!.,]"
    r"|(?:tayyar|tayar|taiyar|ready|taiyaar)[a-z]*\s*[—!.,]"
    r"|(?:paper|document)\s+screen\s*par\s*aa\s*gaya"
    r"|neche\s*(?:dekhein|hai)"
    r"|\b(?:niche|neeche|neche|neechay)\s+(?:check\s*karein|dekhein|hai|hay)"
    r"|(?:paper|document)\s+(?:niche|neeche|neche|below)\s+"
    r"(?:hai|hay|check|dekhein|tayyar|ready)",
    re.IGNORECASE,
)


def _doc_landed_reply(state: Dict[str, Any]) -> str:
    """THE FAST LANDING's words (#99, user mandate: "why it is taking longer
    time to show if the paper is correctly generated and parsed"): the
    deterministic bilingual confirmation for a landed document — title,
    version and pages read straight from the artifact, ZERO model latency.
    The parse/hygiene passes are DONE inside the author round; the teacher
    learns the paper is ready in seconds, not minutes."""
    doc = state.get("document") or {}
    title = re.sub(r"\s+", " ", str(doc.get("title") or "").strip())
    version = doc.get("current") or 1
    pages = doc.get("pages") or 1
    if title:
        return (
            f"Ho gaya — \u201c{title[:70]}\u201d tayyar hai (v{version}, {pages} "
            f"page) — neeche Kholein ya PDF save karein ✓"
        )
    return "Ho gaya — aap ka document tayyar hai — neeche dekhein ✓"


def _deecho_reply(
    reply: str,
    user_text: str,
    tool_events: List[Dict[str, Any]],
    title: Optional[str],
) -> str:
    """THE PROMPT NEVER SPEAKS net: on a document-landing turn, a reply that
    restates the ask (echo regex hit, or >=55% of its words lifted straight
    from the teacher's message) is swapped for ONE clean professional line
    built from the artifact's own title. Normal short replies pass through;
    turns that landed no document are never touched."""
    reply = (reply or "").strip()
    if not reply:
        return reply
    if not any(e.get("type") in _DOC_LANDED_TYPES for e in (tool_events or [])):
        return reply
    words = re.findall(r"[A-Za-z\u0600-\u06FF]{3,}", reply)
    echo_hit = bool(_PROMPT_ECHO_RE.search(reply))
    if not echo_hit and words:
        ask_words = set(re.findall(r"[A-Za-z\u0600-\u06FF]{3,}", (user_text or "").lower()))
        if ask_words:
            overlap = sum(1 for w in words if w.lower() in ask_words) / len(words)
            echo_hit = overlap >= 0.55
    if not echo_hit:
        return reply
    t = re.sub(r"\s+", " ", (title or "").strip())
    if t:
        return f"Ho gaya — \u201c{t[:70]}\u201d tayyar hai, neeche dekhein ✓"
    return "Ho gaya — aap ka document neeche tayyar hai ✓"

_TEMPLATE_BASE_NOTE = (
    "SYSTEM NOTE (Template already selected, #46): a complete A4 design rides "
    "THIS turn as the base html — the teacher picked it (their own uploaded "
    "design or a shelf template). Do NOT speak <guided_onboarding>, do NOT "
    "re-ask the design or the type. THEIR OWN UPLOADED design (already on "
    "screen as v1): call author_document (operation \"edit\") and REPLACE ONLY "
    "the sample content with their fresh details — the design itself is "
    "untouchable (replica law). A SHELF template: call author_document "
    "(operation \"create\") and build from that base. THE EXAM DESIGN (the "
    "solved-paper design, already on screen as v1): call author_document "
    "(operation \"edit\") and FILL it with the teacher's paper — the header "
    "block, section heads, question rows, gray answer boxes and page footer "
    "stay exactly as designed (replica law); only the [bracketed] sample "
    "content changes; add more <div class=\"page\"> sheets when the paper "
    "needs them, each carrying the footer. Ask nothing the design already "
    "answers."
)


# ---------------------------------------------------------------------------
# Tool declarations (Gemini Function Calling API)
# ---------------------------------------------------------------------------

def _build_tools(types: Any) -> List[Any]:
    """FunctionDeclarations for the agent's powers. The DE-SKILLED roster:
    one document power (full HTML read/write), ten honest utilities."""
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
    intake_props["details"] = types.Schema(
        type=t.ARRAY,
        items=types.Schema(type=t.STRING),
        description=(
            "ANY other facts you learned — one short string each, in the "
            "teacher's own words: names, dates, reasons, recipients, "
            "designations, sections, roll numbers, phone numbers, special "
            "instructions, anything. NOTHING the teacher said may be dropped "
            "for lacking a canonical field."
        ),
    )
    return [
        types.Tool(function_declarations=[
            types.FunctionDeclaration(
                name=TOOL_AUTHOR_DOCUMENT,
                description=(
                    "THE document power — create or change the document with "
                    "FULL control over its design and content (layout, fonts, "
                    "colors, columns, language, everything). The complete "
                    "A4-styled document is regenerated and the preview "
                    "hot-reloads as a new version. operation 'create' starts "
                    "a NEW document (the templates-first flow must be done: "
                    "the teacher picked a template — or said 'just make it'); "
                    "operation 'edit' applies ANY change to the document "
                    "already on their screen. Pass the teacher's intent in "
                    "their own words — the engine rewrites the whole document."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "operation": types.Schema(
                            type=t.STRING,
                            enum=["create", "edit"],
                            description="'create' = a brand-new document; "
                            "'edit' = change the one on screen.",
                        ),
                        "instruction": types.Schema(
                            type=t.STRING,
                            description="Everything the document must be — the "
                            "teacher's request and answers, the template they "
                            "picked, tone, language, structure. Be COMPLETE.",
                        ),
                        "doc_id": types.Schema(
                            type=t.STRING,
                            description="For edits: the doc id on screen "
                            "(doc_1...). Omit on create — the server assigns "
                            "the next id.",
                        ),
                        "lane": types.Schema(
                            type=t.STRING,
                            enum=["create", "copy"],
                            description="THE INTENT YOU ANALYZED (decide it "
                            "yourself, every call): 'copy' = the attached "
                            "photo/PDF is a sheet to REPRODUCE as a faithful "
                            "digital-perfect copy — digitize/digital copy/copy "
                            "this/same as this/isi tarah/yeh kaghaz computer pe "
                            "bana do and the sheet's own text is the content. "
                            "'create' = a NEW document from the words and spec "
                            "— new paper, new letter, new design, any build "
                            "where the content is NOT a transcription of the "
                            "attached sheet. Default 'create' when unsure.",
                        ),
                    },
                    required=["operation", "instruction"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_OPEN_CAMERA,
                description=(
                    "Open the camera on the teacher's screen so they can send a "
                    "photo of an existing paper, textbook page or register — "
                    "papers that exist OUTSIDE the app. Use it whenever such a "
                    "photo would save time — including on the very first "
                    "message. The teacher's NEXT message will carry the photo. "
                    "NOT for papers they made inside QuillBytes: those live in "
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
                    "Record EVERYTHING you learned — from the teacher's message "
                    "OR from reading their photo. The ten canonical fields "
                    "(school_name, class_or_grade, subject_name, board, "
                    "exam_type, total_marks, duration, question_style, "
                    "question_count, topics) plus `details` for every other "
                    "fact. Extract freely: no detail the teacher gave is ever "
                    "out of your reach. Fields not mentioned stay null; the "
                    "server keeps previously-saved values."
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
                name=TOOL_EXPORT_PDF,
                description=(
                    "Give the teacher the printable PDF of the current document. "
                    "The file is produced from the EXACT A4 preview (true "
                    "WYSIWYG). Call it whenever they ask for the file, a "
                    "download, or the printable version. Requires a document."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_SHARE_PAPER,
                description=(
                    "Open the share sheet for the current document so the "
                    "teacher can send it on WhatsApp, email, etc. Requires a "
                    "document."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_LOOKUP_MEMORY,
                description=(
                    "Search the school's verified correction memory (names, "
                    "spellings, handwriting confusions the school fixed before). "
                    "Stored rules override your guesses — check before writing "
                    "the school name or recurring words."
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
                    "institutional rule — a spelling, a name, a phrasing. Call "
                    "it once per correction; every future document honours it."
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
                            description="The wrong/common pattern to watch for.",
                        ),
                        "canonical_value": types.Schema(
                            type=t.STRING,
                            description="The accepted verified value.",
                        ),
                    },
                    required=["key_pattern", "canonical_value"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_MERGE_PDFS,
                description=(
                    "Merge the PDF files the teacher attached THIS turn into ONE "
                    "PDF, in the order they sent them. Needs at least two "
                    "attached PDFs."
                ),
                parameters=types.Schema(type=t.OBJECT, properties={}, required=[]),
            ),
            types.FunctionDeclaration(
                name=TOOL_EXTRACT_PAGES,
                description=(
                    "Pull pages out of an attached PDF. With 'pages' (1-based "
                    "numbers/ranges like '1-3, 5') it makes ONE PDF of those "
                    "pages; without 'pages' it splits EVERY page into its own "
                    "PDF. With several PDFs attached, name the file in 'file'."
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
                    "'DRAFT' — across every page of an attached PDF."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "file": types.Schema(
                            type=t.STRING,
                            description="Which attached file to stamp (its name).",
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
                name=TOOL_DIGITIZE,
                description=(
                    "THE DOCUMENT DIGITIZER — turn a photographed/scanned "
                    "document into a faithful DIGITAL COPY: exact text, the "
                    "same layout, and the signatures, stamps, seals, logos "
                    "and graphics preserved as real image crops inside the "
                    "A4 page. Use it when the teacher sends a photo of an "
                    "EXISTING document and wants THAT document digitized, "
                    "kept as a digital file, or made exactly like the "
                    "original ('digitize this', 'digital copy banao', 'yeh "
                    "kaghaz computer pe bana do') — including signed "
                    "applications, school letters, offices' stamped papers "
                    "and filled forms. NOT for 'make me a similar paper' "
                    "(that is the author) and not for plain 'read me the "
                    "text' (that is the batch read)."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "note": types.Schema(
                            type=t.STRING,
                            description="Anything the teacher asked about this "
                            "digitization in one short phrase (optional).",
                        ),
                    },
                    required=[],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_RUN_BATCH,
                description=(
                    "BATCH READ every photo attached this turn — one careful "
                    "worker read per page, in order, merged into a full "
                    "transcript. Use it when the teacher sends several pages "
                    "and wants them READ, transcribed or typed out as text "
                    "(to reuse the words, make a quiz, check content). Not "
                    "for a faithful digital copy with signatures and layout "
                    "(the digitizer does that), not for a single photo (read "
                    "that yourself) and not for PDF files."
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
                name=TOOL_RECALL_PAPER,
                description=(
                    "Search the teacher's own LIBRARY — the past chats saved "
                    "on this device — for a paper or document they made "
                    "before, even a year ago ('show the paper I made last "
                    "year', 'mera purana paper dikhao'). The matched paper "
                    "shows up on their screen as a card they can open. Pass "
                    "the teacher's words as query and the time they named as "
                    "period. Also use it when they want to reuse or remake "
                    "an old paper."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "query": types.Schema(
                            type=t.STRING,
                            description="What to find, in the teacher's own "
                            "words — subject, class, topic, exam type.",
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
            types.FunctionDeclaration(
                name=TOOL_FIND_BOOK,
                description=(
                    "THE BOOK RADAR — find the teacher's named book ON THE "
                    "WEB: its actual PDF first (real chapters, real "
                    "exercises), else YouTube lessons ABOUT the book, else "
                    "its past papers (the '5 year' papers). Everything found "
                    "is CACHED server-side — a repeat ask is instant and "
                    "free. Call it whenever the teacher names a book/"
                    "textbook/guide or wants content FROM a specific book, "
                    "so the document follows the book's real format."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "book_query": types.Schema(
                            type=t.STRING,
                            description="The book in searchable words — "
                            "title + class + subject + board, e.g. 'Sindh "
                            "Textbook Board Class 6 Science'.",
                        ),
                        "need": types.Schema(
                            type=t.STRING,
                            enum=["any", "pdf", "video", "papers"],
                            description="'pdf' = the book's PDF only; "
                            "'video' = YouTube lessons; 'papers' = past "
                            "papers; 'any' (default) = the automatic chain.",
                        ),
                    },
                    required=["book_query"],
                ),
            ),
            types.FunctionDeclaration(
                name=TOOL_WEB_SEARCH,
                description=(
                    "WEB SEARCH — search the open internet RIGHT NOW for "
                    "facts, news, current info, dates, names, or anything "
                    "the teacher asks to look up ('web se maloomat lao', "
                    "'search karo', 'latest scheme check karo'). Returns the "
                    "real result links with snippets. Call it whenever the "
                    "answer needs the live web — never guess current facts."
                ),
                parameters=types.Schema(
                    type=t.OBJECT,
                    properties={
                        "search_query": types.Schema(
                            type=t.STRING,
                            description="The search in clear searchable words "
                            "(the teacher's language is fine — Urdu/Sindhi/"
                            "English all search).",
                        ),
                    },
                    required=["search_query"],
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
    erases), explicit values update. NOT a cage: anything outside the nine
    canonical fields is TAKEN — an incoming `details` list merges (deduped,
    capped) and stray scalar fields are folded into it as 'field: value'
    strings — except "ready", which is sticky once the author engine runs."""
    merged: Dict[str, Any] = {f: None for f in INTAKE_FIELDS}
    merged["ready"] = False
    details: List[str] = []
    for field in INTAKE_FIELDS:
        v = _normalize_field_value((stored or {}).get(field))
        if v:
            merged[field] = v
    for d in (stored or {}).get("details") or []:
        if isinstance(d, str) and d.strip():
            details.append(d.strip()[:INTAKE_DETAIL_MAX_CHARS])
    if (stored or {}).get("ready"):
        merged["ready"] = True
    for field, v in (incoming or {}).items():
        if field == "ready":
            continue
        nv = _normalize_field_value(v)
        if field == "details":
            for d in v or []:
                if isinstance(d, str) and d.strip():
                    details.append(d.strip()[:INTAKE_DETAIL_MAX_CHARS])
            continue
        if field not in INTAKE_FIELDS:
            # UNCONSTRAINED EXTRACTION (user mandate): a fact outside the
            # canonical nine is still a fact — keep it, labelled.
            if nv:
                details.append(f"{field}: {str(nv)[:INTAKE_DETAIL_MAX_CHARS]}")
            continue
        if nv:
            merged[field] = nv
    if (incoming or {}).get("ready"):
        merged["ready"] = True
    seen: set = set()
    deduped: List[str] = []
    for d in details:
        key = d.lower()
        if key in seen:
            continue
        seen.add(key)
        deduped.append(d)
        if len(deduped) >= INTAKE_DETAILS_MAX:
            break
    merged["details"] = deduped
    return merged


def _missing_essentials(intake: Dict[str, Any]) -> List[str]:
    return [f for f in ("class_or_grade", "subject_name", "total_marks") if not (intake or {}).get(f)]


# ---------------------------------------------------------------------------
# THE TEMPLATE GATE (the UX-flow mandate, deterministic — not a prompt hope):
# a NEW document cannot be authored until the teacher PICKED a template since
# the last artifact. The pick rides the transcript: teacher messages carry
# meta.template_selected. Reads the persisted record, never the model's word.
# ---------------------------------------------------------------------------

_DOC_EVENT_TYPES = {"document_created", "document_edited"}


def _template_selected_since_last_artifact(history: List[Dict[str, Any]]) -> Optional[str]:
    """The most recent template pick AFTER the last landed artifact — or None
    when the flow has not been honoured yet."""
    picked: Optional[str] = None
    for m in history or []:
        meta = m.get("meta") or {}
        evs = meta.get("tool_events") or []
        types_seen = {e.get("type") for e in evs if isinstance(e, dict)}
        if types_seen & _DOC_EVENT_TYPES and types_seen & {"document_created"}:
            picked = None  # a NEW artifact landed after the pick — flow restarts
            continue
        if types_seen & {"document_created"}:
            picked = None
            continue
        if m.get("role") == "teacher":
            tid = str((meta or {}).get("template_selected") or "").strip()
            if tid:
                picked = tid
    return picked


def _templates_shown_in_history(history: List[Dict[str, Any]]) -> bool:
    """Whether the carousel was already opened during this conversation (the
    blocked-create net avoids nagging the teacher with a second carousel)."""
    for m in reversed(history or []):
        evs = ((m.get("meta") or {}).get("tool_events") or [])
        for e in evs:
            if isinstance(e, dict) and e.get("type") == "templates_shown":
                return True
    return False


def _last_clarify_of_history(history: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """THE CLARIFY ANSWER NET's reader (#92): the most recent clarify card in
    this conversation — {"labels": [...], "ask": <the teacher words that
    preceded it>} — or None. The composed answer turn ("Label: answer"
    lines) is a BUILD ORDER; recognizing it deterministically needs the
    asked labels (a plain chat question never carries them) and the
    original ask (the author round must build the WHOLE task, not just the
    bare answer)."""
    for i in range(len(history or []) - 1, -1, -1):
        m = history[i] or {}
        if m.get("role") != "assistant":
            continue
        evs = ((m.get("meta") or {}).get("tool_events") or [])
        ev = next(
            (
                e
                for e in evs
                if isinstance(e, dict)
                and e.get("type") == "clarify_shown"
                and e.get("questions")
            ),
            None,
        )
        if ev is None:
            continue
        labels = [
            str((q or {}).get("label") or "").strip()
            for q in ev["questions"]
            if isinstance(q, dict)
        ]
        labels = [l for l in labels if l]
        if not labels:
            return None
        ask = ""
        for j in range(i - 1, -1, -1):
            mj = history[j] or {}
            if mj.get("role") == "teacher" and str(mj.get("text") or "").strip():
                ask = str(mj["text"]).strip()[:2000]
                break
        return {"labels": labels, "ask": ask}
    return None


# ---------------------------------------------------------------------------
# language helpers (shared with the author engine)
# ---------------------------------------------------------------------------

# THE ں FIX (user bug report, 2026-11-28: "the paper is forced to be written
# in sindhi"): the old class carried U+06BA NOON GHUNNA (ں) — the everyday
# Urdu letter of میں/ہیں/لکھیں/سوالوں — so EVERY Urdu text sniffed "sindhi":
# Urdu-medium Islamiat/Urdu papers got the Sindhi BSEK masthead (بورڊ آف
# سيڪنڊري ايجوڪيشن، ڪراچي), Sindhi labels, the Sindhi zero-latin laws and
# "The paper language is Sindhi" in the section-writer prompts. U+06BA is
# NOT Sindhi-specific (verified codepoint audit — the correct 8-letter twin
# already lived in pdf_generator.py:797 and SheetEditor.tsx:570).
_SINDHI_RE = re.compile(r"[ڪڏٿٽڄڙڱڻ]", re.UNICODE)
_ARABIC_RE = re.compile(r"[\u0600-\u06FF]", re.UNICODE)
_SINDHI_WORD_RE = re.compile(r"\bsindhi\b|سنڌي", re.IGNORECASE)
_URDU_WORD_RE = re.compile(r"\burdu\b|اردو", re.IGNORECASE)
# THE SUBJECT-LANGUAGE LAW (user mandate, 2026-11-28: "all urdu papers must
# be in urdu, like islamiat and urdu and sindhi paper must be in sindhi"):
# an Urdu-MEDIUM SUBJECT names its paper's language even when the teacher
# types the ask in English/Roman Urdu ("make me a islamiat paper") — the
# paper's CONTENT language follows the SUBJECT, never the ask's script.
# Ordered longest-first so "islamic studies" wins over a bare "islam".
_SUBJECT_LANGUAGE_RE = [
    # "islamiat" (the common no-y spelling), "islamiyat", "islamiyyat"
    (re.compile(r"islam(?:i|iy|iy+y)ats?\b|islamiat\b|اسلامیات|اسلاميات", re.I), "urdu"),
    (re.compile(r"islamic\s+studies|deenyat|دینیات", re.I), "urdu"),
    (re.compile(r"\burdu\b|اردو", re.I), "urdu"),
    (re.compile(r"sindhi\s+salees|سنڌي\s*سالس", re.I), "sindhi"),
    (re.compile(r"\bsindhi\b|سنڌي", re.I), "sindhi"),
]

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
    """The deterministic low-to-medium BAND pick for ENGLISH author calls
    (user mandate: "for english cursive use a 3.5 flash with low to medium
    thinking and application so loadout stays fast"). A LIGHT ask — a cover
    page, a short letter — thinks LOW; a HEAVY one (a long brief or change
    request, a big document on screen) thinks MEDIUM. Sindhi/Urdu never read
    this — their floors are absolute. Zero added latency: pure arithmetic."""
    size = len(((artifact or {}).get("html") or ""))
    if (
        len((text or "").strip()) > ENGLISH_HEAVY_TEXT_CHARS
        or size > 18_000
    ):
        return "heavy"
    return "light"


def edit_thinking_override(
    is_edit: bool,
    current_html: str,
    files: Optional[List[Dict[str, Any]]] = None,
    images: Optional[List[str]] = None,
    image_data_url: Optional[str] = None,
) -> Optional[str]:
    """THE EDIT ROUND'S THINKING WAIVER (user mandate, 2026-11-24: "make it
    output quickly because i have to wait 1min before the shit output"): an
    edit on a document that is ALREADY digital text needs no ink reading —
    the sheet's letters live in the current html, not in an image — so the
    Urdu/Sindhi MEDIUM floor (built for reading photographs' nuqta clusters)
    buys nothing and the teacher pays its wait for nothing. Returns "low"
    when the language floors may be waived, None (the floors stand) when the
    round still reads real sources: any attached PDF/file, any photo — a new
    photo means new ink, and new ink keeps the deep eyes. Pure arithmetic:
    zero added latency."""
    if not is_edit or not (current_html or "").strip():
        return None
    if files or images or image_data_url:
        return None
    return "low"


def language_thinking_config(
    types: Any, is_legacy: bool, language: Optional[str], weight: Optional[str] = None
) -> Any:
    """The ThinkingConfig for an engine call: legacy (2.5) models speak
    budgets, current models speak levels — the language floor picks both.
    `weight` ('light' | 'heavy') only moves the ENGLISH band's top end."""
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
    Arabic-script text; explicit words boost the verdict for Latin-script
    asks."""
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


# ---------------------------------------------------------------------------
# THE PINNED CONTEXT LAW — THE CONTEXT THAT NEVER FORGETS (#8-a, user
# mandate verbatim: "sometimes later after 4-5 iterates the model forgets
# about the paper and starts hallucination which is the code fault and
# logical architecture handling. it should remember the context of the
# chat.").
#
# THE BUG THIS FIXES: the chat loop's user content carried the document as
# a 1800-char compact extract and the transcript as a fixed recent window
# (MAX_HISTORY_TURNS=12) — after 4-5 iterations the session's ORIGINAL ask
# fell out of that window and the paper's own structure was reduced to a
# sentence, so every later model call hallucinated a paper that no longer
# existed ("forgets about the paper and starts hallucination").
#
# THE LAW: every turn's model call that edits or regenerates a document
# carries, ALWAYS, in this order:
#   (a) the session's ORIGINAL ask — verbatim, capped (never trimmed out
#       by the turn window; the FIRST teacher message IS the contract),
#   (b) the CURRENT document — the full html when it fits the budget, else
#       the structural SKELETON (headings + section list + marks lines +
#       the first body chars) so the shape is never lost to a token cap,
#   (c) the PAPER BLUEPRINT — board/class/subject/sections/marks (the
#       code-verified arithmetic the paper was built on).
# ...and THEN the recent turn window. History trims FIRST; pinned context
# (a)/(b)/(c) trims NEVER. The helper is used at EVERY model call site that
# edits/regenerates a document: the chat brain's contents (which ride into
# the single-call author as conversation_contents), the sectioned round's
# briefs, the safety-net author rounds, and the vision-QA fix turn.
# ---------------------------------------------------------------------------

_PIN_ASK_MAX_CHARS = 1500
_PIN_HTML_MAX_CHARS = 12_000


def _session_original_ask(
    history: Optional[List[Dict[str, Any]]], fallback: str = ""
) -> str:
    """The session's FIRST teacher message — the original ask, verbatim,
    capped. Read from the FULL history (never the recent-turn window), so
    iteration 12 still remembers message 1. The fallback (this turn's own
    words) only fires on a history-less first turn."""
    for m in history or []:
        if not isinstance(m, dict) or m.get("role") != "teacher":
            continue
        t = str(m.get("text") or "").strip()
        if t:
            return t[:_PIN_ASK_MAX_CHARS]
    return (fallback or "").strip()[:_PIN_ASK_MAX_CHARS]


def _doc_pin_block(state: Dict[str, Any]) -> str:
    """Pin (b): the CURRENT document, whole when it fits the budget, else
    its structural skeleton (headings + section list + marks lines + first
    body chars) — the paper's SHAPE never rides as a trimmed fragment."""
    current, _is_doc = _current_artifact(state)
    if current is None:
        return ""
    if current.get("kind") == "html":
        html = str(current.get("html") or "")
        if 0 < len(html) <= _PIN_HTML_MAX_CHARS:
            return (
                f"CURRENT DOCUMENT (full html, doc {current.get('doc_id')} "
                f"v{current.get('current')}):\n{html}"
            )
        return (
            "CURRENT DOCUMENT (skeleton — the structure is the contract; "
            "the full html rides the author's own edit call):\n"
            + arch.skeleton_view(current)
        )
    # legacy JSON artifact — compact enough to ride whole
    try:
        blob = json.dumps(current, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        blob = ""
    return (
        "CURRENT ARTIFACT (legacy format — an edit rewrites it as complete "
        f"A4 HTML):\n{blob[:_PIN_HTML_MAX_CHARS]}"
    ) if blob else ""


def _blueprint_pin_block(state: Dict[str, Any]) -> str:
    """Pin (c): the paper blueprint — the turn's freshly resolved note
    first, else the blueprint STAMPED on the live artifact (the lineage's
    own plan survives into later turns)."""
    note = str(state.get("_blueprint_note") or "").strip()
    if note:
        return note
    current, _is_doc = _current_artifact(state)
    bp = current.get("blueprint") if isinstance(current, dict) else None
    if isinstance(bp, dict) and (bp.get("sections") or []):
        try:
            return pb.blueprint_note(bp)
        except Exception:  # noqa: BLE001 — a sick stamp never kills the pin
            return ""
    return ""


def pinned_paper_context(state: Dict[str, Any]) -> str:
    """THE PINNED BLOCK (the mandate's own shape): (a) the session's
    original ask + (b) the current document + (c) the paper blueprint, in
    one clearly-fenced block that rides EVERY document-editing model call
    ahead of the recent-turn window. Empty when the session has none of
    the three (a plain first-turn chat pins nothing)."""
    ask = str(state.get("_original_ask") or "").strip()
    doc = _doc_pin_block(state)
    bp = _blueprint_pin_block(state)
    if not (ask or doc or bp):
        return ""
    parts = ["=== PINNED CONTEXT — NEVER TRIMMED (the session's ground "
             "truth; history may summarize, THIS may not vanish) ==="]
    if ask:
        parts.append(f"SESSION'S ORIGINAL ASK (verbatim, the first words that "
                     f"started this paper/document — every iteration must stay "
                     f"faithful to it):\n{ask[:_PIN_ASK_MAX_CHARS]}")
    if doc:
        parts.append(doc)
    if bp:
        parts.append("PAPER BLUEPRINT (the verified plan this paper was built "
                     "on — its arithmetic is proven; keep it UNLESS this turn's "
                     "teacher words or attached files define a different shape: "
                     "the current turn's own evidence always wins, and a rebuild "
                     "from an attached model paper replaces this plan outright):")
        parts.append(bp[:4000])
    parts.append("=== END PINNED CONTEXT ===")
    return "\n\n".join(parts)


_ENGLISH_WORD_RE = re.compile(r"\benglish\b|انگریزی|انگريزي", re.IGNORECASE)


def _subject_language(text: str) -> Optional[str]:
    """THE SUBJECT-LANGUAGE LAW (user mandate: "all urdu papers must be in
    urdu, like islamiat and urdu and sindhi paper must be in sindhi"): the
    Urdu-medium SUBJECT named in the words decides the paper's language —
    Islamiat/Islamic Studies/Urdu -> Urdu, Sindhi -> Sindhi — even when the
    ask itself is typed in English/Roman Urdu. None when no subject matches
    (a Science or Maths paper's language comes from the script/words, not
    this map)."""
    t = text or ""
    for rx, lang in _SUBJECT_LANGUAGE_RE:
        if rx.search(t):
            return lang
    return None


def _generation_language(
    state: Dict[str, Any], contents: Any, user_text: Optional[str] = None
) -> str:
    """The language the author is about to WRITE in. THE PRIORITY LAW (the
    2026-11-28 language rebuild — ranked, first match wins):
      1. THE CURRENT ASK'S EXPLICIT WORD — "in urdu / sindhi / english"
         (with the explicit-English escape hatch, so an Urdu-subject paper
         asked "in English" stays English). Recency beats everything: the
         teacher-context digest's standing "Medium: Sindhi" line (injected
         every turn) may never hijack the CURRENT words (the digest's own
         promise: "the teacher's CURRENT message ALWAYS wins").
      2. THE SUBJECT-LANGUAGE LAW — an Urdu-medium subject named in the ask
         or intake (islamiat/islamic studies/urdu -> urdu; sindhi -> sindhi)
         decides the CONTENT language even from a Roman-Urdu/English ask.
      3. THE LIVE ARTIFACT'S SCRIPT — an edit/follow-up keeps the paper
         that is already on screen in its own language.
      4. The conversation's explicit words (old word law, now fallback).
      5. The conversation's script sniff.
    The explicit word law (#100) itself is unchanged: a bare "class 9 urdu
    bsek" names the language; the exam-net seed's script never hijacks it."""
    texts = _contents_texts(contents)
    if isinstance(contents, str):
        texts = [contents]
    # THE STRING-ASK LAW (2026-12 fix — the live forced-Sindhi bug): the
    # ask can arrive AS the string contents (single-turn callers pass the
    # raw ask with no separate user_text). The explicit-word law below
    # must read it — the old code only honored `user_text`, so a bare
    # "class 9 urdu bsek" ask fell through to the seed's script and the
    # paper came out Sindhi against the teacher's own words.
    ask = (user_text or (contents if isinstance(contents, str) else "") or "").strip()
    if ask:
        # (1) the CURRENT words' explicit language verdict
        if _SINDHI_WORD_RE.search(ask):
            return "sindhi"
        if _URDU_WORD_RE.search(ask):
            return "urdu"
        if _ENGLISH_WORD_RE.search(ask):
            return "english"
        # (2) the subject's own medium (islamiat -> urdu, sindhi -> sindhi)
        subj_lang = _subject_language(ask)
        if subj_lang is None:
            intake = state.get("intake") if isinstance(state.get("intake"), dict) else {}
            subj_lang = _subject_language(str(intake.get("subject_name") or ""))
        if subj_lang:
            return subj_lang
    current, _is_doc = _current_artifact(state)
    if current:
        lang = _artifact_language(current)
        if lang != DEFAULT_LANGUAGE or current.get("kind") == "html":
            return lang
    blob = " ".join(texts)
    if _SINDHI_WORD_RE.search(blob):
        return "sindhi"
    if _URDU_WORD_RE.search(blob):
        return "urdu"
    return _texts_language(texts)


def _artifact_language(artifact: Dict[str, Any]) -> str:
    """Content-decides-language over the artifact's own strings."""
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


def _build_user_content(
    paper: Optional[Dict[str, Any]],
    history: List[Dict[str, Any]],
    user_text: str,
    intake: Optional[Dict[str, Any]],
    document: Optional[Dict[str, Any]] = None,
) -> str:
    """The chat loop's view of the world. The CURRENT DOCUMENT appears as a
    compact view (title, version, a text extract) — never the full HTML: the
    lite orchestrator reasons about WHAT to do; the author engine owns the
    code. Legacy JSON artifacts show as their compact JSON."""
    turns = []
    for m in history[-MAX_HISTORY_TURNS:]:
        who = "TEACHER" if m.get("role") == "teacher" else "YOU"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    transcript = "\n".join(turns) or "(this is the first message)"
    paper_block = (
        f"CURRENT ARTIFACT (legacy format — an edit rewrites it as complete "
        f"A4 HTML):\n{json.dumps(paper, ensure_ascii=False)}\n"
        if paper else ""
    )
    if document and document.get("kind") == "html":
        doc_block = f"CURRENT DOCUMENT:\n{arch.compact_view(document)}\n"
    elif document:
        doc_block = (
            f"CURRENT DOCUMENT (legacy format — an edit rewrites it as "
            f"complete A4 HTML):\n{json.dumps(document, ensure_ascii=False)}\n"
        )
    else:
        doc_block = ""
    picked = _template_selected_since_last_artifact(history)
    template_block = (
        f"TEMPLATE PICKED for the next document: {picked}\n" if picked else ""
    )
    intake_block = (
        "INTAKE SNAPSHOT (what the teacher has told you or you read from photos — "
        "never re-ask a filled field; save_intake the rest):\n"
        f"{json.dumps(intake or {}, ensure_ascii=False)}\n"
    )
    return (
        f"{paper_block}{doc_block}{template_block}{intake_block}\n"
        f"RECENT CONVERSATION:\n{transcript}\n\n"
        f"TEACHER'S NEW MESSAGE:\n{user_text.strip()}"
    )


# ---------------------------------------------------------------------------
# model calls — THE VISIBLE RETRY (user mandate, 2026-11-15): every odd
# status code is ANNOUNCED on the live stream (the client renders the
# curated retry card + fires the outside-the-website notification) and the
# dispatch retries — see app/services/dispatch.py for the contract. The key
# pool still decides WHICH key carries each attempt (the first one); there
# is still no silent rotation, no silent anything.
# ---------------------------------------------------------------------------

_POOL_CURSOR = {"i": 0}

# A 400 that is THE KEY's fault, not the request's: expired/invalid
# credentials and geo-restricted keys raise 400 on Google's API. The pool
# walk hops to the next key for these instead of ending the turn — found
# live 2026-11-17 (the primary AQ.* credential expired mid-production;
# five healthy keys sat behind it).
_KEY_LEVEL_400_MARKERS = (
    "api key not valid",
    "api_key_invalid",
    "api key expired",
    "api_key_expired",
    "credentials expired",
    "invalid_grant",
    "user location is not supported",
    "failed_precondition",
)


# THE ENGINE CHAIN (#58 — "kill the bug which is interfering with every
# single request and giving back 503 error or resource exhausted error"):
# the live probe caught the production pool 503ing on ONE model
# (gemini-3.5-flash — the author engine's default) while every other engine
# answered fine. Per-model capacity failures are the outage class — so a
# retryable failure hands the attempt to the NEXT model in a health-ordered
# chain, and the hop is ANNOUNCED on the stream. The chain cursor persists
# per process (like the key pool's) so consecutive turns start on the model
# that last answered.
_ENGINE_CHAIN: List[str] = [
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]
_ENGINE_CHAIN_CURSOR = {"i": 0}


def _healthy_chain(head: Optional[str] = None, prefer: Optional[str] = None) -> List[str]:
    """The chain ordered cursor-first (the model that last answered goes
    first), with `head` forced to the front when it is a known engine — the
    teacher's pick / the router's route always rides FIRST; the chain only
    matters when that engine is sick. AN EXPLICIT PICK OUTSIDE THE CHAIN
    (the #85 test models — the gemma family) rides FIRST TOO, with the
    chain behind it as the sickness net: a deliberate pick must never be
    silently swapped for a default engine. `prefer` (#100's SECTION RIDES):
    a small-call ride slots ONE proven-cheap engine (the lite brain — today's
    only healthy engine during the capacity storm, 598ms while every big
    engine 503'd) at position TWO — the pick rides first, the paper still
    LANDS when the pick's tier is capacity-dead."""
    n = len(_ENGINE_CHAIN)
    ordered = [_ENGINE_CHAIN[(_ENGINE_CHAIN_CURSOR["i"] + k) % n] for k in range(n)]
    if head in _ENGINE_CHAIN:
        ordered = [head] + [m for m in ordered if m != head]
    elif head:
        # an explicit pick outside the chain (test model) leads; the chain
        # only answers when the pick itself is retryable-sick
        ordered = [head] + [m for m in ordered if m != head]
    if (
        prefer in _ENGINE_CHAIN
        and len(ordered) > 1
        and ordered[0] != prefer
    ):
        ordered = [ordered[0], prefer] + [m for m in ordered[1:] if m != prefer]
    return ordered


class _EngineChain:
    """One retry ride's model ladder: attempt 1 rides the routed/picked
    model; every retryable failure advances to the next chain model (the
    announce closure advances it so the hop lands BEFORE the next attempt
    fires — never a silent reroute)."""

    def __init__(self, head: Optional[str], prefer: Optional[str] = None) -> None:
        self.models = _healthy_chain(head if head in _ENGINE_CHAIN else head, prefer=prefer)
        self.idx = 0
        self.hopped_from: Optional[str] = None
        self.hopped_to: Optional[str] = None

    @property
    def current(self) -> str:
        return self.models[self.idx]

    def advance(self) -> None:
        """Move to the next engine on a retryable failure (bounded by the
        chain's length — the last model repeats). Records the hop for the
        announcement and persists the healthy-first cursor."""
        if self.idx < len(self.models) - 1:
            self.hopped_from = self.models[self.idx]
            self.idx += 1
            self.hopped_to = self.models[self.idx]
            try:
                _ENGINE_CHAIN_CURSOR["i"] = _ENGINE_CHAIN.index(self.current)
            except ValueError:  # pragma: no cover — the chain is static
                pass

    def hop_label(self) -> Optional[str]:
        """"Engine 3.5-flash→3.7-flash" when a hop happened this ride."""
        if self.hopped_from and self.hopped_to:
            return f"Engine {self.hopped_from.replace('gemini-', '')}→{self.hopped_to.replace('gemini-', '')}"
        return None


def _chain_announce(progress: Any, chain: "_EngineChain") -> Callable[[Optional[int], int, int], None]:
    """The visible-retry announce callback for a chain ride: the curated
    card fires with the verbatim code, and when the failure advanced the
    chain the card's label carries the hop ("Engine 3.5-flash→3.7-flash").
    THE STALE-DRAFT NET (#58): the attempt that just died may have streamed
    partial words — the live draft resets so a fresh attempt never speaks
    over a dead one's leftovers."""
    def _announce(code: Optional[int], nxt: int, mx: int) -> None:
        chain.advance()
        _emit_progress(progress, {"type": "token", "reset": True})
        emit_retry_event(progress, chain.hop_label() or "Gemini", code, nxt, mx)
    return _announce


# THE SECTIONED PAPER AUTHOR (#100): the production truth the user's
# screenshots kept showing — the ONE giant author call (full A4 html, 32k
# output tokens) is the wire shape that still dies whole on a degraded
# Google hour, so NO paper ever lands ("still showing nothing, not a single
# paper"). The #99 oracle proved the small PLAIN shape answers even in the
# same hour. So a blueprint paper's content is now written SECTION BY
# SECTION: one small plain streaming call per section (JSON only, no tools),
# each on the engine chain with its own stall guard — and the COMPLETE
# design (header, sections, marks grid, MCQ letters, pagination) renders in
# CODE from the blueprint (paper_author.build_sectioned_paper_html). One
# slow section hops engines without killing the paper; the design can never
# drift from the standardized layout; the printed totals are recomputed
# from the ACTUAL items.
_SECTION_STALL_S = 90.0   # a silent section wire (HIGH thinking + code exec
                          # now stream thought/tool parts, but code runs can
                          # pause the visible text for tens of seconds)
_SECTION_WALL_S = 180.0   # per-attempt ceiling — high thinking + python
                          # tallying legitimately ride longer than the old
                          # 95s skim budget; the turn deadline still bounds


def _section_model_call(
    client: Any,
    types: Any,
    model: str,
    system: str,
    user_text: str,
    on_progress: Optional[Any] = None,
    mode_ref: Optional[Dict[str, bool]] = None,
) -> str:
    """THE SECTION WIRE (#100): one small streamed call — the audit's real
    tools now ride it (code_execution, so the model can TALLY its marks and
    verify its scheme instead of guessing), a 32k output ceiling (the Trap-3
    collision: Gemini counts THINKING tokens inside max_output_tokens — the
    old 6000 ceiling sat BELOW the 8k+ thinking band and truncated the paper
    into parser-fallback skim), and temperature 0.7 so question styles vary
    instead of the old mad-libs determinism. A retryable HTTP CODE re-raises
    for the engine-chain hop (capacity weather is per-engine — the ping
    oracle). A transport-level death (no code — the streamed CONNECTION
    reset) and a non-retryable streamed-shape rejection fall back to the
    proven blocking call for THIS attempt — and mode_ref flips to blocking
    so the stall guard judges the silence-free shape by the wall alone.
    Legacy 2.5 engines speak thinking budgets, current speak levels."""
    # THE THINKING SHAPE LAW (2026-12 audit fix, centralized): every paper
    # call routes through paper_author.paper_thinking_config — HIGH thinking
    # on EVERY engine now (the old gate tailored non-lite engines down to
    # low/512-budget thinking), thought summaries STREAM so the stall guard
    # stays fed during the silent thinking window, legacy 2.5 speaks
    # budgets, the gemma family rides with NO thinking knob (the #85 wire
    # law).
    thinking = pa.paper_thinking_config(model, types)
    # THE SECTION TOOL LAW (2026-12 audit fix #2: 'Give the Authoring Loop
    # Real Tools'): the code_execution tool rides every section call — the
    # writer runs real Python to tally marks, verify its attempt-any
    # arithmetic and check its syllabus coverage instead of hallucinating
    # the scheme. dict shape is the SDK-stable fallback; the class shape is
    # preferred (both the google-genai SDK and the test fakes carry it).
    try:
        section_tools = [types.Tool(code_execution=types.ToolCodeExecution())]
    except Exception:  # noqa: BLE001 — an exotic types module still gets the dict
        section_tools = [{"code_execution": {}}]
    _section_cfg_kwargs: Dict[str, Any] = dict(
        temperature=0.7,
        # THE OUTPUT CEILING LAW (2026-12 audit Trap 3 + the max mandate):
        # thinking tokens are counted INSIDE max_output_tokens on the Gemini
        # API — a high-band thinking call with the old 6000 ceiling truncated
        # the paper to a skim (or to nothing past the thoughts), which then
        # failed the parser and silently fell back to the rigid path. 65,536
        # is the Flash family's wire maximum — thoughts + code + the full
        # section JSON never fight for room again (user mandate: "increase
        # the cap of tokens to max").
        max_output_tokens=65_536,
        system_instruction=system,
        tools=section_tools,
    )
    if thinking is not None:
        _section_cfg_kwargs["thinking_config"] = thinking
    config = types.GenerateContentConfig(**_section_cfg_kwargs)
    contents = [types.Content(role="user", parts=[types.Part.from_text(text=user_text)])]

    def _blocking() -> str:
        resp = client.models.generate_content(model=model, contents=contents, config=config)
        return str(getattr(resp, "text", "") or "")

    parts_text: List[str] = []
    try:
        stream = client.models.generate_content_stream(
            model=model, contents=contents, config=config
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
        return "".join(parts_text)
    except Exception as exc:  # noqa: BLE001
        from app.services.dispatch import is_retryable_status as _irt, upstream_status_code as _usc
        code = _usc(exc)
        if code is not None and _irt(code):
            raise
        # THE TRANSPORT LAW (#100): a transport-level death (no HTTP code —
        # the streamed connection reset) and a non-retryable streamed-shape
        # rejection both mean the STREAMING SHAPE died, not the engine — the
        # blocking call owns this attempt (the wall guard still bounds it),
        # and the rest of this section rides blocking (the guard judges by
        # the wall alone — a blocking call is silent by nature).
        if isinstance(mode_ref, dict):
            mode_ref["stream"] = False
        log.warning(
            "section stream rejected by the wire (%s) — blocking fallback rides",
            str(exc)[:140],
        )
        return _blocking()


def _latin_corrective_pass(
    state: Dict[str, Any],
    types: Any,
    chain: "_EngineChain",
    language: str,
    records: List[Dict[str, Any]],
    sections_spec: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """THE ONE CORRECTIVE MODEL PASS (#8-a, user mandate: "no fucking use of
    any english thing in an urdu langauge paper like islamiat or anything"):
    feeds EXACTLY the violating strings (the validator's records, verbatim)
    to a small plain section-shaped call that rewrites them fully in
    Urdu/Sindhi script — zero Latin letters — and returns the parsed
    rewrites ([] on ANY failure: a dead wire never kills the paper, the
    honest latin_check log ships instead). Wall-capped by the turn deadline;
    attempts=2 (the pass is a courtesy rewrite, not a retry wheel)."""
    deadline = float(state.get("_turn_deadline") or 0.0)
    if deadline and time.time() + 25.0 > deadline:
        return []
    if not records:
        return []
    prompt = pa.latin_rewrite_prompt(language, records, sections_spec)
    sys_p = pa.section_system_prompt(language)
    last: List[float] = [time.time()]
    mode = {"stream": True}

    def _wall() -> float:
        remaining = (deadline - time.time()) if deadline else _SECTION_WALL_S
        return max(20.0, min(_SECTION_WALL_S, remaining))

    def _attempt(client: Any, _key: Any = None) -> str:
        return _run_with_stall_guard(
            lambda: _section_model_call(
                client, types, chain.current, sys_p, prompt,
                on_progress=lambda: last.__setitem__(0, time.time()),
                mode_ref=mode,
            ),
            _SECTION_STALL_S, _wall(), last, mode_ref=mode,
        )

    try:
        raw = run_with_visible_retry(
            lambda: _rotating(_get_or_build_client, _attempt, pass_key=True),
            announce=None,
            label="Zero-Latin rewrite",
            attempts=2,
            pause=(
                (lambda s: None if (deadline and time.time() + 8.0 > deadline) else time.sleep(s))
                if deadline
                else time.sleep
            ),
        )
    except Exception:  # noqa: BLE001 — the corrective pass never kills a paper
        return []
    return pa.parse_latin_rewrites(raw)


def _sectioned_paper_round(
    state: Dict[str, Any],
    types: Any,
    doc_id: str,
    user_text: str,
    instruction: str,
    model: Optional[str],
    language: Optional[str],
    bp: Dict[str, Any],
    unsolved: bool = False,
) -> Tuple[Optional[str], Optional[str]]:
    """Write the blueprint's paper section by section and render the design
    in code. Returns (html, None) when EVERY section landed, or
    (None, reason) so the caller falls through to the proven single-call
    author (the safety net — never a half paper).

    THE UNSOLVED MODE (user mandate: "unsolved paper question only without
    answer line"): `unsolved=True` renders QUESTION ONLY — the ruled answer
    lines never print, the board's own question-paper shape.

    THE MANDATORY PYTHON (user mandate: "mandatory code execution of
    python"): before the html renders, the sections' ACTUAL items ride a
    real Python verification pass (sandbox_exec.run_model_code) — the marks
    arithmetic, the exact question counts and the MCQ integrity (4 options,
    no empty) are checked BY CODE, on the wire, every paper. A failing
    section gets ONE code-reported corrective rewrite before the honest
    shortfall prints."""
    language = (language or "english").strip().lower() or "english"
    progress = state.get("_progress")
    deadline = float(state.get("_turn_deadline") or 0.0)
    intake = state.get("intake") or {}
    research_note = bs.author_note(state.get("book_sources"))
    # THE ATTACHMENT SOURCE LAW (2026-12, user mandate: "i gave it the txt
    # and it's not fucking analyzing it"): attached documents (typed
    # .txt/.docx AND pdfs) are SOURCE MATERIAL the section briefs read —
    # the teacher's own scheme/notes/past papers ground every section. The
    # old gate EXCLUDED any file-riding turn from this whole round (the
    # paper fell to the generic single-call author and the attachment
    # never reached a question). The note rides WITH the research facts,
    # clearly labelled, at a bounded cap so one huge doc cannot starve the
    # section's output budget.
    attach_doc_text = doc_text.describe_docs(
        [d for d in (state.get("doc_files") or []) if isinstance(d, dict)]
    )
    attach_pdf_text = _attached_pdf_digests(state.get("files") or [])
    attach_note = ""
    if attach_doc_text or attach_pdf_text:
        parts_a: List[str] = []
        if attach_doc_text:
            parts_a.append(attach_doc_text)
        if attach_pdf_text:
            parts_a.append(attach_pdf_text)
        attach_note = (
            "ATTACHED SOURCE MATERIAL (the teacher gave these files this "
            "session — their REAL text is the paper's first source of "
            "truth: topics, question shapes, quoted ayat/hadiths/passages "
            "come FROM these words verbatim; never quote from memory "
            "anything these files or the researched facts could supply):\n"
            + "\n\n".join(parts_a)
        )[:7000]
        (state.get("tool_events") or []).append({
            "type": "attachment_read",
            "ok": True,
            "label": "attachment text extracted",
            "docs": len(state.get("doc_files") or []),
            "pdfs": len(state.get("files") or []),
            "chars": len(attach_note),
            "source_origin": "attachment",
        })
    # THE PAPER BRIEF (#101, the topic-drift fix): the section briefs ride
    # the session's ACCUMULATED ask — the original exam ask (which carries
    # the teacher's TOPICS) plus the current turn's variant words ("make it
    # unsolved") — never the bare follow-up alone. The live repro: a
    # "make it unsolved" brief alone produced an off-syllabus paper (civics
    # questions in an Urdu-lazmi paper!). THE PINNED CONTEXT LAW (#8-a):
    # when the accumulated brief lost the original ask (a long session),
    # the PINNED original ask restores it — the topics never drift.
    ask = str(state.get("_paper_brief") or "").strip() or (user_text or instruction or "")
    if not _exam_ask(ask):
        _pin_ask = str(state.get("_original_ask") or "").strip()
        if _pin_ask and _exam_ask(_pin_ask):
            ask = f"{_pin_ask}\n{ask}".strip()

    # THE PREDICTION-LITE SCORER (#100): an explicit prediction ask computes
    # its chance buckets IN CODE from the research digest's real text — the
    # code-execution wire shape (the sickest shape on the degraded wire) has
    # no job here anymore. No digest, no claims.
    pred_bundle = next(
        (
            b
            for b in (state.get("book_sources") or [])
            if isinstance(b, dict) and b.get("source_kind") == "prediction"
        ),
        None,
    )
    pred_labels = None
    if pred_bundle is not None and _PREDICTION_ASK_RE.search(
        f"{user_text or ''} {instruction or ''}"
    ):
        digest_text = bs.digest_for_prompt(pred_bundle, 3000)
        topics_text = str(intake.get("topics") or "") or ask
        pred_labels = pa.prediction_labels(topics_text, digest_text)
        if pred_labels:
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": "Prediction chances code se nikal liye — web research ke pattern counts se",
            })

    subject = str(intake.get("subject_name") or "").strip()
    # THE SUBJECT-FROM-LANGUAGE CONFLATION FIX (2026-11-28): the old code
    # stamped subject "Urdu"/"Sindhi" whenever the language was urdu/sindhi
    # and no subject was saved — with the ں sniff bug that printed
    # "مضمون: Sindhi" on URDU Islamiat papers. The inference now runs only
    # when the teacher's OWN words named that language as the subject (a
    # real "sindhi ka paper" ask) — never from script sniffing or the
    # medium profile.
    if not subject:
        _lang_subject_probe = f"{user_text or ''} {ask or ''}"
        # THE SUBJECT NAME INFERENCE (2026-11-28): the teacher's words name
        # the subject — "make me a islamiat paper" must print مضمون: اسلامیات
        # on the masthead, not a blank. Each Urdu-medium subject maps to its
        # own name; the language-word subjects (urdu/sindhi) map to theirs.
        if re.search(
            r"islam(?:i|iy|iy+y)ats?\b|islamiat\b|islamic\s+studies"
            r"|اسلامیات|اسلاميات",
            _lang_subject_probe,
            re.I,
        ):
            subject = "اسلامیات" if _subject_language(_lang_subject_probe) == "urdu" else "Islamiat"
        elif re.search(r"\burdu\b|اردو", _lang_subject_probe, re.I):
            subject = "Urdu"
        elif re.search(r"\bsindhi\b|سنڌي", _lang_subject_probe, re.I):
            subject = "Sindhi"
    ctx = {
        "school": str(intake.get("school_name") or "").strip(),
        # THE BRIEF carries the exam type ("urdu lazmi final term" lives in
        # the ORIGINAL ask, not the follow-up "make it unsolved") — the
        # regenerated paper keeps its Annual/Final identity. (#101)
        "exam_title": pa.exam_title_for(ask, intake, language),
        "subject": subject,
        "class_label": str(
            intake.get("class_or_grade")
            or (f"Class {bp.get('class_num')}" if bp.get("class_num") else "")
        ).strip(),
        "language": language,
        "prediction": pred_labels,
        # THE ANSWER-LINES DEFAULT LAW (#8-a, user mandate: "never default
        # to answer lines in any case of a question paper of what ever
        # subject or document until the users explicitly asks for one"):
        # the default is OFF for every subject and every document — ruled
        # lines render ONLY when the teacher's OWN words asked for them
        # (paper_rules.wants_answer_lines over the accumulated ask). The
        # unsolved ask still outranks (an explicit "no answer lines" never
        # renders lines).
        "answer_lines": pr.wants_answer_lines(ask) and not unsolved,
        "unsolved": unsolved,
    }

    # THE VISIBLE PLAN (the "didn't thought of anything" mandate): the
    # teacher watches the plan before any question is written — the exact
    # sections and the verified marks arithmetic, both code-made.
    plan_bits = [
        f"{s.get('name')}: {s.get('question_count')}×{s.get('per_question_marks')}"
        for s in (bp.get("sections") or [])
    ]
    _emit_progress(progress, {
        "type": "status", "phase": "engine",
        "message": (
            "Plan code se tayyar — " + ", ".join(plan_bits)
            + f" = {bp.get('total_marks')} marks (hisaab verify ho chuka)"
        ),
    })

    # THE STORM LAW (#100, the live oracle): sections are SMALL calls — the
    # chain carries the lite brain at position TWO (today's capacity storm:
    # lite 598ms healthy while 3.5/3.7-flash 503'd 'high demand'), and the
    # ride walks the chain's FULL length — a walk that stops at attempt 3
    # (the dispatch default) never reaches lite at index 4, which is exactly
    # how today's sections died: three capacity-dead engines, the one
    # healthy engine never tried.
    chain = _EngineChain(model, prefer="gemini-3.5-flash-lite")
    sections_data: List[Dict[str, Any]] = []

    def _drive_section(spec: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        sys_p = pa.section_system_prompt(language)
        # THE SECTION-AWARENESS WIRE (2026-12 audit Trap 1 fix): the sections
        # ALREADY WRITTEN ride this section's brief — the loop is sequential,
        # so by the time section C is briefed, A and B's actual questions sit
        # in the prompt and the writer picks fresh syllabus ground instead of
        # re-testing the same concepts.
        user_p = pa.section_user_prompt(
            bp, spec, ask, language,
            research_note, pa.prediction_section_note(pred_labels),
            prior_sections=list(sections_data),
        )
        if attach_note:
            # THE ATTACHMENT RIDES EVERY SECTION BRIEF (2026-12): the
            # teacher's own words/files outrank the web digest when they
            # conflict — the brief carries both, attachment first.
            user_p = attach_note + "\n\n" + user_p
        last: List[float] = [time.time()]
        mode = {"stream": True}
        corrected = {"once": False}
        spec_count = int(spec.get("question_count") or 0)

        def _touch() -> None:
            last[0] = time.time()

        def _wall() -> float:
            remaining = (deadline - time.time()) if deadline else _SECTION_WALL_S
            return max(20.0, min(_SECTION_WALL_S, remaining))

        def _parse_to_items(raw: str) -> List[Dict[str, Any]]:
            data = pa.parse_section_json(raw)
            # THE OVERRUN LAW (2026-12 audit Trap 2 fix): a researched scheme
            # may legitimately carry more printed questions than the coded
            # plan — the model's extras are kept (60 ceiling) instead of the
            # old silent amputation back to the coded count.
            return pa.normalize_section_items(
                data, spec, language,
                allow_overrun=str(bp.get("scheme_source") or "") == "research",
            )

        def _attempt(client: Any, _key: Any = None) -> Optional[Dict[str, Any]]:
            # (_key rides the _rotating(pass_key=True) contract — the section
            # wire needs no per-key cache, but the signature must ACCEPT it:
            # the live TypeError "takes 1 positional argument but 2 were
            # given" killed every section attempt before the wire ever saw
            # one — the harness fake passed one arg, the real pool walk
            # passes two.)
            try:
                raw = _run_with_stall_guard(
                    lambda: _section_model_call(
                        client, types, chain.current, sys_p, user_p,
                        on_progress=_touch, mode_ref=mode,
                    ),
                    _SECTION_STALL_S, _wall(), last, mode_ref=mode,
                )
            except Exception as exc:  # noqa: BLE001 — announced, then re-raised
                # THE KEY-MAP DIAG (#100): WHICH pool slot died, on WHICH
                # engine, with WHAT class — index only, never key material.
                try:
                    _keys = _candidate_keys() or []
                    _slot = (_keys.index(_key) + 1) if _key in _keys else 0
                except Exception:  # noqa: BLE001
                    _slot, _keys = 0, []
                _emit_progress(progress, {
                    "type": "status", "phase": "engine",
                    "message": (
                        f"Section {spec.get('name')} · {chain.current.replace('gemini-', '')}"
                        f" · key#{_slot}/{len(_keys)} · "
                        f"{exc.__class__.__name__}: {str(exc)[:90]}"
                    ),
                })
                raise
            items = _parse_to_items(raw)
            if items and len(items) < spec_count and not corrected["once"]:
                # THE EXACT-COUNT CORRECTIVE RIDE: one explicit resend ask —
                # a short section is printed honestly (the renderer recomputes
                # the totals), but one correction first is cheap.
                corrected["once"] = True
                retry_user = user_p + (
                    f"\n\nSYSTEM NOTE: your reply carried {len(items)} item(s); this section "
                    f"needs EXACTLY {spec_count}. Resend the COMPLETE JSON object with "
                    f"exactly {spec_count} items."
                )
                raw2 = _run_with_stall_guard(
                    lambda: _section_model_call(
                        client, types, chain.current, sys_p, retry_user,
                        on_progress=_touch, mode_ref=mode,
                    ),
                    _SECTION_STALL_S, _wall(), last, mode_ref=mode,
                )
                items2 = _parse_to_items(raw2)
                if len(items2) > len(items):
                    items = items2
            if not items:
                return None
            data = pa.parse_section_json(raw)
            instr = str((data or {}).get("instructions") or "")
            return {"instructions": instr, "items": items}

        return run_with_visible_retry(
            lambda: _rotating(_get_or_build_client, _attempt, pass_key=True),
            announce=_chain_announce(progress, chain),
            attempts=len(chain.models),
            pause=(
                (lambda s: None if (time.time() + 8.0) > deadline else time.sleep(s))
                if deadline
                else time.sleep
            ),
        )

    for spec in bp.get("sections") or []:
        hb = _start_turn_heartbeat(
            progress,
            f"Section {spec.get('name')} likhi ja rahi hai"
            f" ({spec.get('question_count')} sawal · {spec.get('marks')} marks)",
        )
        try:
            data = _drive_section(spec)
        except Exception as exc:  # noqa: BLE001 — a dead section falls to the safety net
            # THE HONEST WIRE DIAG (#100): the exhaustion story rides the rail
            # verbatim — class + message — so a degraded hour is READABLE
            # (which shape died, on which engine), never a silent fall-through
            # the ledger has to guess about.
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    f"Section {spec.get('name')} ka wire masla — "
                    f"{exc.__class__.__name__}: {str(exc)[:120]}"
                ),
            })
            return None, (
                f"section {spec.get('name')} wire failure: "
                f"{exc.__class__.__name__}: {str(exc)[:140]}"
            )
        finally:
            if hb is not None:
                hb.set()
        if data is None:
            return None, f"section {spec.get('name')} could not be written"
        sections_data.append(data)

    # ------------------------------------------------------------------
    # THE MANDATORY PYTHON VERIFICATION (user mandate: "mandatory code
    # execution of python"): the paper's ACTUAL sections run through a REAL
    # Python subprocess (sandbox_exec.run_model_code) BEFORE the design
    # renders — marks arithmetic, exact question counts, MCQ integrity.
    # Never a model claim: the code's own verdict rides the rail, and a
    # short section earns ONE code-reported corrective rewrite while the
    # turn budget allows.
    # ------------------------------------------------------------------
    def _verification_script() -> str:
        import json as _json

        payload = _json.dumps({
            "sections": [
                {
                    "name": s.get("name"),
                    "kind": s.get("kind"),
                    "want": int(s.get("question_count") or 0),
                    "per": int(s.get("per_question_marks") or 1),
                    "marks": int(s.get("marks") or 0),
                    # THE BSEK ATTEMPT LAW: an attempt-any section's marks
                    # are what students ATTEMPT — min(got, attempt) x per.
                    "attempt": int(s.get("attempt_count") or 0),
                    "items": (sections_data[i] or {}).get("items") or [],
                }
                for i, s in enumerate(bp.get("sections") or [])
            ],
            "blueprint_total": int(bp.get("total_marks") or 0),
        }, ensure_ascii=False)
        return (
            "import json\n"
            "DATA = json.loads(r'''"
            + payload.replace("'''", "''' + \"'''\" + '''")
            + "''')\n"
            "problems = []\n"
            "total_actual = 0\n"
            "for s in DATA['sections']:\n"
            "    items = s['items']\n"
            "    got = len(items)\n"
            "    eff = min(got, s['attempt']) if s.get('attempt') else got\n"
            "    actual_marks = eff * s['per']\n"
            "    total_actual += actual_marks\n"
            "    if got < s['want']:\n"
            "        problems.append({'section': s['name'], 'issue': 'short_count', 'want': s['want'], 'got': got})\n"
            "    elif s.get('attempt') and actual_marks != s['marks']:\n"
            "        problems.append({'section': s['name'], 'issue': 'marks_mismatch', 'want': s['marks'], 'got': actual_marks})\n"
            "    if s['kind'] == 'mcq':\n"
            "        bad = [i + 1 for i, it in enumerate(items) if len(it.get('options') or []) != 4]\n"
            "        if bad:\n"
            "            problems.append({'section': s['name'], 'issue': 'mcq_options', 'questions': bad[:8]})\n"
            "    empty = [i + 1 for i, it in enumerate(items) if not str(it.get('q') or '').strip()]\n"
            "    if empty:\n"
            "        problems.append({'section': s['name'], 'issue': 'empty_question', 'questions': empty[:8]})\n"
            "print(json.dumps({'problems': problems, 'actual_total': total_actual, 'blueprint_total': DATA['blueprint_total']}))\n"
        )

    _verify_note = ""
    try:
        from app.services.sandbox_exec import run_model_code

        _vres = run_model_code(_verification_script())
        _vout = str(_vres.get("stdout") or "").strip()
        _verdict: Dict[str, Any] = {}
        if _vout:
            try:
                _verdict = json.loads(_vout.splitlines()[-1])
            except Exception:  # noqa: BLE001 — the code spoke unclearly; carry on
                _verdict = {}
        _problems = _verdict.get("problems") or []
        if _vres.get("exit_code") != 0 and not _verdict:
            _verify_note = f"python verify exit {_vres.get('exit_code')}: {str(_vres.get('stderr') or '')[:120]}"
        # THE CORRECTIVE RE-DRIVE: a code-reported short section earns ONE
        # rewrite when the deadline leaves room (the code said so — not a
        # guess; the renderer still recomputes totals honestly regardless).
        if _problems and _verdict:
            for p in _problems:
                if p.get("issue") != "short_count":
                    continue
                _si = next(
                    (
                        i
                        for i, s in enumerate(bp.get("sections") or [])
                        if str(s.get("name")) == str(p.get("section"))
                    ),
                    None,
                )
                if _si is None or (deadline and time.time() + 30.0 > deadline):
                    continue
                _emit_progress(progress, {
                    "type": "status", "phase": "engine",
                    "message": (
                        f"Python verify ne pakra: Section {p.get('section')} mein "
                        f"{p.get('got')}/{p.get('want')} sawal — dobara likhi ja rahi hai"
                    ),
                })
                try:
                    _again = _drive_section(bp["sections"][_si])
                except Exception:  # noqa: BLE001 — the re-drive never kills the paper
                    _again = None
                if _again and len(_again.get("items") or []) > len(
                    (sections_data[_si] or {}).get("items") or []
                ):
                    sections_data[_si] = _again
            # re-run the verifier on the corrected sections — the verdict
            # that RENDERS is the code's second word, never the first
            try:
                _vres2 = run_model_code(_verification_script())
                _vout2 = str(_vres2.get("stdout") or "").strip()
                if _vout2:
                    _verdict = json.loads(_vout2.splitlines()[-1])
            except Exception:  # noqa: BLE001 — verification is best-effort
                pass
        _short = [
            p for p in (_verdict.get("problems") or []) if p.get("issue") == "short_count"
        ]
        _actual_total = int(_verdict.get("actual_total") or 0)
        # THE CODE-RUNS BAR EVENT (user mandate: "make the seperate bar to
        # see citations and code executions"): the sandbox's own verdict
        # rides the tool_events — the frontend research bar renders the
        # REAL Python run (pass/fail + the problems it caught), not a
        # hand-waved "verified".
        (state.get("tool_events") or []).append({
            "type": "code_executed",
            "ok": bool(_verdict) and not (_verdict.get("problems") or []) and _vres.get("exit_code") == 0,
            "label": "paper verify (python)",
            "detail": (
                f"marks {_actual_total}/{bp.get('total_marks')} · "
                + (f"{len(_short)} short section(s)" if _short else "sections complete")
            )[:160],
            "log": (
                json.dumps(_verdict.get("problems") or [], ensure_ascii=False)[:400]
                or (_verify_note[:200] if _verify_note else "")
            ),
            "source_origin": "sandbox",
        })
        _emit_progress(progress, {
            "type": "status", "phase": "engine",
            "message": (
                "Python code ne kaghaz verify kiya — "
                + (
                    f"total {_actual_total}/{bp.get('total_marks')} marks, "
                    + (
                        f"{len(_short)} section adhoora"
                        if _short
                        else "har section mukammal"
                    )
                )
                + (
                    f" ({_verify_note[:80]})"
                    if _verify_note and not _verdict
                    else ""
                )
            ),
        })
    except Exception as _vexc:  # noqa: BLE001 — the sandbox never kills a paper
        (state.get("tool_events") or []).append({
            "type": "code_executed", "ok": False,
            "label": "paper verify (python)",
            "detail": f"sandbox skipped ({_vexc.__class__.__name__}) — renderer re-checks marks",
            "log": str(_vexc)[:200],
            "source_origin": "sandbox",
        })
        _emit_progress(progress, {
            "type": "status", "phase": "engine",
            "message": f"Python verify skip ({_vexc.__class__.__name__}) — marks hisaab renderer me code se hoga",
        })

    # ------------------------------------------------------------------
    # THE ZERO-LATIN VALIDATOR + THE ONE CORRECTIVE PASS (#8-a, user
    # mandate: "no fucking use of any english thing in an urdu langauge
    # paper like islamiat or anything"): the DETERMINISTIC scanner
    # (paper_rules.latin_violations) reads every authored question text,
    # option and instruction of an Urdu/Sindhi paper; any run of 2+ Latin
    # letters outside the unit whitelist is a VIOLATION. Violations earn
    # exactly ONE corrective model pass that feeds the violating strings
    # verbatim ("rewrite these items fully in Urdu/Sindhi script, zero
    # Latin letters"), then re-validates. The result rides the artifact
    # metadata as `latin_check` ({"violations_before", "fixed",
    # "remaining"}) — an Urdu paper never ships its English silently.
    # ------------------------------------------------------------------
    if language in ("urdu", "sindhi"):
        _scan1 = pr.scan_sections_latin(sections_data)
        if not _scan1["clean"]:
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    f"Validator ne {len(_scan1['records'])} English word(s) pakre — "
                    "sab Urdu/Sindhi script me dobara likhe ja rahe hain"
                ),
            })
            _rewrites = _latin_corrective_pass(
                state, types, chain, language,
                _scan1["records"], bp.get("sections") or [],
            )
            if _rewrites:
                try:
                    pa.apply_latin_rewrites(sections_data, _rewrites)
                except Exception:  # noqa: BLE001 — a bad apply never kills the paper
                    pass
            _scan2 = pr.scan_sections_latin(sections_data)
            state["_latin_check"] = pr.latin_check_record(
                _scan1["violations_before"], _scan2["clean"], _scan2["violations_before"]
            )
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    "Zero-English validator: "
                    + (
                        f"{_scan1['violations_before']} theek ho gaye — kaghaz ab poora Urdu/Sindhi hai"
                        if _scan2["clean"]
                        else f"{_scan2['violations_before']} word(s) bachi hain (log kaghaz ke metadata me hai)"
                    )
                ),
            })
        else:
            state["_latin_check"] = pr.latin_check_record(0, True, 0)

    _emit_progress(progress, {
        "type": "status", "phase": "engine",
        "message": (
            "Kaghaz jama ho raha hai — design aur marks hisaab code se verify ho chuka"
            + (" (sirf sawal, bina answer lines)" if unsolved else "")
        ),
    })
    html = pa.build_sectioned_paper_html(bp, sections_data, ctx)
    if not html or not arch.looks_like_html(html):
        return None, "the sectioned renderer produced nothing"
    return html, None


# THE WALL GUARD (#58): the live probe caught the failure class precisely —
# a capacity-sick model does not always answer 503 fast; on the STREAMING
# wire it can CONNECT and then produce nothing, silently eating its whole
# 150s SDK window while the teacher stares at a spinner. One attempt may
# never eat more than its wall budget: past it, the attempt is declared
# stalled (a transport-class failure — the engine chain hops) and the next
# engine takes the turn in. Bounded so three attempts + hops always fit
# inside the 300s platform window with room for the reply.
_CHAT_ATTEMPT_BUDGET_PLAIN_S = 75.0
_CHAT_ATTEMPT_BUDGET_SOURCES_S = 120.0


def _run_with_wall_guard(fn: Callable[[], Any], budget_s: float) -> Any:
    """Run `fn()` on a worker thread with a hard wall-clock budget. Past the
    budget the attempt raises a code-less transport-class failure (retryable
    — the visible retry + the engine chain take over); the worker thread
    itself dies on the SDK's own 150s request timeout (a daemon-life span,
    never a turn participant again)."""
    ex = ThreadPoolExecutor(max_workers=1)
    try:
        fut = ex.submit(fn)
        try:
            return fut.result(timeout=budget_s)
        except _FutureTimeout:
            # THE MESSAGE LAW (found live while wiring the author guard):
            # upstream_status_code() scans the message for a 3-digit HTTP-ish
            # code — "120s wall guard" parsed as code 120, which is NOT in
            # the retryable set, so a stalled attempt died WITHOUT the chain
            # hop the #58 design promised. The message stays digit-free; the
            # exact budget rides the logs, not the exception text.
            log.warning(
                "wall guard killed a stalled attempt at %.0fs", budget_s
            )
            raise RuntimeError(
                "Gemini attempt stalled past its wall guard (no bytes flowing)"
            ) from None
    finally:
        # wait=False: the (possibly still-hung) worker dies on the SDK's own
        # request timeout; nothing about it joins or blocks this turn.
        ex.shutdown(wait=False)


_AUTHOR_STALL_S = 75.0  # a silent author wire (thinking + code-exec pauses stay well under it)
_AUTHOR_WALL_S = 260.0  # absolute ceiling — under the function's own three-hundred-second wall


def _run_with_stall_guard(
    fn: Callable[[], Any],
    stall_s: float,
    wall_s: float,
    last_ref: List[float],
    mode_ref: Optional[Dict[str, bool]] = None,
) -> Any:
    """THE AUTHOR'S WALL (#99): the author round writes a COMPLETE multi-page
    document — a flat budget would kill legit slow streams mid-write, and no
    budget lets one hung request silently eat the whole function window (the
    production finding: "Document likha ja raha hai" ticked to ~280s, then
    the maxDuration wall killed the turn with NOTHING saved). The guard
    tracks REAL progress instead: `last_ref[0]` is the epoch of the freshest
    streamed byte — silence past `stall_s` (a dead wire) or total time past
    `wall_s` raises a RETRYABLE failure, so run_with_visible_retry hops the
    engine chain and the teacher sees the honest retry card instead of a
    silent death. `mode_ref={"stream": False}` (the blocking fallback
    attempt) judges by the WALL alone — a blocking call is silent by nature
    until it lands, so byte-stalling cannot be judged there."""
    ex = ThreadPoolExecutor(max_workers=1)
    started = time.time()
    last_ref[0] = started
    stream_judged = not (isinstance(mode_ref, dict) and mode_ref.get("stream") is False)
    try:
        fut = ex.submit(fn)
        while True:
            remaining_stall = stall_s - (time.time() - last_ref[0])
            remaining_wall = wall_s - (time.time() - started)
            wait = max(0.5, min(remaining_stall, remaining_wall, 5.0))
            try:
                return fut.result(timeout=wait)
            except _FutureTimeout:
                silent_for = time.time() - last_ref[0]
                total = time.time() - started
                if stream_judged and silent_for > stall_s:
                    log.warning(
                        "stall guard killed the author attempt after %.0fs of silence", silent_for
                    )
                    raise RuntimeError(
                        "Gemini author attempt stalled — no fresh bytes past its stall guard"
                    ) from None
                if total > wall_s:
                    log.warning(
                        "author wall reached after %.0fs total", total
                    )
                    raise RuntimeError(
                        "Gemini author attempt ended past its wall (the paper will retry on the next engine)"
                    ) from None
    finally:
        ex.shutdown(wait=False)


def _is_key_level_failure(exc: BaseException) -> bool:
    """True when a 400-class error names the KEY (not the payload) as the
    cause — those hop to the next pool key instead of ending the turn."""
    code = upstream_status_code(exc)
    if code != 400:
        return False
    msg = " ".join(str(exc).split()).lower()[:400]
    return any(marker in msg for marker in _KEY_LEVEL_400_MARKERS)


def _rotating(client_builder: Any, fn, pass_key: bool = False) -> Any:
    """Run `fn(client)` across the KEY POOL — the pool exists precisely to
    survive per-key 429/503 velocity limits (found live 2026-11-17: the
    historical "rotating" built every client on pool[0], so one rate-limited
    key killed the whole turn while five healthy keys sat idle). This call
    walks the pool from the last healthy key: a retryable status hops to the
    NEXT key inside the same attempt, a hard truth raises immediately, and
    the outer dispatch.run_with_visible_retry keeps its announced attempts
    on top (a fresh outer attempt starts on the key after the last hop).
    The retry policy stays visible and bounded; the cursor persists across
    calls so consecutive turns don't hammer the same tired key first.
    `pass_key=True` hands fn the KEY STRING too (`fn(client, key)`) — the
    context-cache registry is keyed per API key (caches live server-side
    per key), so the cached path needs to know which key built the client."""
    keys = _candidate_keys() or [""]
    n = len(keys)
    start = _POOL_CURSOR["i"] % n
    last_exc: Optional[BaseException] = None
    for step in range(n):
        idx = (start + step) % n
        client = client_builder(keys[idx], CALL_TIMEOUT_MS)
        try:
            result = fn(client, keys[idx]) if pass_key else fn(client)
            _POOL_CURSOR["i"] = idx  # the last healthy key goes first next time
            return result
        except Exception as exc:  # noqa: BLE001 — the pool walk IS the retry
            last_exc = exc
            if _is_key_level_failure(exc) or step == n - 1:
                # A key-level 400 (expired/invalid token, geo-blocked key) is
                # THIS key's fault, not the payload's — the next key is the
                # honest next attempt. A payload-level 400 raises at once.
                if not _is_key_level_failure(exc):
                    raise
                if step == n - 1:
                    raise
            elif not is_retryable_status(upstream_status_code(exc)):
                raise
    # every key failed with a retryable status — the next outer attempt
    # (run_with_visible_retry keeps announcing) starts one key ahead
    _POOL_CURSOR["i"] = (start + 1) % n
    raise last_exc  # pragma: no cover


class _LiveTokenScrubber:
    """The live half of THE PSEUDO-CALL NET: text streams to the teacher's
    screen the instant it arrives, but anything from `<call:` / `</call`
    to its closing `>` is held back and never emitted — the same junk the
    final reply scrubs, caught live. A trailing fragment that could still
    become `<call:` is held one beat (it emits on the next feed or on
    flush)."""

    _OPENERS = ("<call:", "</call")

    def __init__(self) -> None:
        self._buf = ""
        self._suppress = False

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        self._buf += delta
        out: List[str] = []
        while self._buf:
            if self._suppress:
                gt = self._buf.find(">")
                if gt < 0:
                    self._buf = ""  # still inside the junk — hold everything
                    break
                self._buf = self._buf[gt + 1:]
                self._suppress = False
                continue
            hit = -1
            hit_len = 0
            for opener in self._OPENERS:
                idx = self._buf.find(opener)
                if idx >= 0 and (hit < 0 or idx < hit):
                    hit = idx
                    hit_len = len(opener)
            if hit >= 0:
                out.append(self._buf[:hit])
                self._buf = self._buf[hit + hit_len:]
                self._suppress = True
                continue
            # No full opener — hold back a tail that could BE one.
            hold = 0
            for need in range(min(len(self._OPENERS[0]), len(self._buf)), 0, -1):
                tail = self._buf[-need:]
                if any(o.startswith(tail) for o in self._OPENERS):
                    hold = need
                    break
            emit_upto = len(self._buf) - hold
            if emit_upto > 0:
                out.append(self._buf[:emit_upto])
                self._buf = self._buf[emit_upto:]
            break
        return "".join(out)

    def flush(self) -> str:
        """End of the response: whatever is still held is either plain text
        (emit it) or an unterminated junk fragment (drop it)."""
        if self._suppress:
            self._buf = ""
            return ""
        tail, self._buf = self._buf, ""
        return tail


class _StreamedContent:
    def __init__(self, parts: List[Any]) -> None:
        self.parts = parts


class _StreamedCandidate:
    def __init__(self, parts: List[Any]) -> None:
        self.content = _StreamedContent(parts)


class _StreamedResponse:
    """The accumulated shape of a streamed generate call: `.text` (every
    visible text part, concatenated), `.function_calls`, and
    `candidates[0].content.parts` holding the ORIGINAL chunk parts — the
    thought signatures ride them and the follow-up request needs them."""

    def __init__(self, parts: List[Any], text: str, calls: List[Any]) -> None:
        self._parts = parts
        self._text = text
        self._calls = calls

    @property
    def text(self) -> str:
        return self._text

    @property
    def function_calls(self) -> List[Any]:
        return self._calls

    @property
    def candidates(self) -> List[_StreamedCandidate]:
        return [_StreamedCandidate(self._parts)]


def _agent_generate(
    client: Any,
    types: Any,
    contents: Any,
    system: str,
    tools: List[Any],
    model: str = COMPOSER_MODEL,
    thinking_level: str = COMPOSER_THINKING,
    on_token: Optional[Callable[[str], None]] = None,
    cached_name: Optional[str] = None,
    on_thought: Optional[Callable[[str], None]] = None,
    has_images: bool = False,
) -> Any:
    """One agent generate call WITH the tools attached. Returns the raw
    response object so callers can read .function_calls and .text.
    `thinking_level` rides the smart-modeling route (medium-to-low on
    Flash, medium-to-high on 3.6, the steady default on Flash-Lite).

    THE TURN PREFIX CACHE (user mandate: "cache the prompt of user and the
    sindhi article"): when `cached_name` is set it names a cache holding
    [system + tools + contents[0]] — the teacher's words AND the attached
    photos — so this request sends only the conversation DELTA
    (contents[1:]) and the heavy prefix is served from the cache at a
    fraction of the input price. Callers guarantee the cache matches that
    contract; any cache failure upstream falls back to the inline path.

    THE LIVE ANSWER (user mandate, 2026-11-15: "the UX answering should be
    faster as possible"): when `on_token` is set the reply STREAMS — every
    visible text delta goes to the callback the moment the wire delivers it
    (through the live pseudo-call scrubber), while the full response is
    reconstructed for the agent loop.

    THE LIVE THINKING (#58, user mandate: "stream every thinking block and
    code execution"): every THOUGHT delta (the model's own reasoning
    summary) goes to `on_thought` the instant the wire delivers it — the
    chat renders Quill's live thinking strip from it. include_thoughts is ON
    for current-generation models (2.5 speaks budgets and never reported
    thought summaries reliably — stays suppressed there). The thought parts
    ride the returned parts as-is, so the follow-up request keeps its
    signatures."""
    is_legacy = model.startswith("gemini-2.5")
    level = thinking_level if thinking_level in ("low", "medium", "high") else COMPOSER_THINKING
    thinking = (
        types.ThinkingConfig(thinking_budget=2048, include_thoughts=False)
        if is_legacy
        else types.ThinkingConfig(thinking_level=level, include_thoughts=True)
    )
    config = types.GenerateContentConfig(
        # TEMPERATURE 0.1 (user mandate, #96: "keep it lowest temperature
        # possible" — was 0.3, itself an earlier drop from 0.55): the chat
        # brain routes, plans and speaks; a wrong lane pick or a sloppy
        # paper-ask reading costs the teacher a whole minute. 0.1 keeps the
        # bare sliver of phrasing warmth a conversational reply needs while
        # every decision it makes stays reproducible.
        temperature=0.1,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=thinking,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )
    # THE VISION FIDELITY LAW (#96, user mandate: "mostly its vision ability
    # is not working correctly"): photo turns ride MEDIA_RESOLUTION_HIGH —
    # the sheet's dots and ink live exactly in the fine detail the default
    # resolution discards. 3.x engines accept the knob (the OCR chain has
    # ridden it for months); legacy 2.5 rejects it (probe-proven) and keeps
    # the omission.
    if has_images and not is_legacy:
        config.media_resolution = "MEDIA_RESOLUTION_HIGH"
    wire_contents: Any = contents
    if cached_name:
        # The prefix (system + tools + the heavy first turn) rides INSIDE
        # the cache; this request carries only the suffix. Tools and the
        # system instruction are omitted here — they live in the cache.
        config.cached_content = cached_name
        wire_contents = contents[1:] if isinstance(contents, list) else contents
    else:
        config.system_instruction = system
        config.tools = tools
    if on_token is None:
        return client.models.generate_content(
            model=model,
            contents=wire_contents,
            config=config,
        )
    stream = client.models.generate_content_stream(
        model=model,
        contents=wire_contents,
        config=config,
    )
    parts: List[Any] = []
    texts: List[str] = []
    calls: List[Any] = []
    scrubber = _LiveTokenScrubber()
    for chunk in stream:
        for candidate in getattr(chunk, "candidates", None) or []:
            content = getattr(candidate, "content", None)
            for part in getattr(content, "parts", None) or []:
                parts.append(part)  # as-is — signatures survive
                ptext = getattr(part, "text", None)
                if ptext and getattr(part, "thought", False):
                    # THE LIVE THINKING (#58): the reasoning summary streams
                    # to the teacher's screen the instant it arrives.
                    if on_thought is not None:
                        try:
                            on_thought(ptext)
                        except Exception:  # noqa: BLE001 — thinking must never kill a turn
                            pass
                elif ptext:
                    texts.append(ptext)
                    live = scrubber.feed(ptext)
                    if live:
                        on_token(live)
                fc = getattr(part, "function_call", None)
                if fc is not None and getattr(fc, "name", None):
                    calls.append(fc)
    tail = scrubber.flush()
    if tail:
        on_token(tail)
    return _StreamedResponse(parts, "".join(texts), calls)


def _batch_read_page(
    client: Any,
    types: Any,
    blob: bytes,
    mime: str,
    goal: str,
    model: Optional[str] = None,
) -> str:
    """One worker read of one page — the BATCH skill's per-page call. Plain
    verbatim transcription; the orchestrator does the structuring. The
    compact script-discipline card rides inline: nuqta/dot evidence beats
    fluency, spelling stays exactly as written, the page's own line order
    is kept — the cheap path must not be the sloppy path."""
    gen_model = model or PAPER_MODEL
    config = types.GenerateContentConfig(
        # TEMPERATURE 0.0 (honest drop, user mandate 2026-11-17 — was 0.1):
        # verbatim transcription is a measurement, not a creation. Same
        # stability law the batch pipeline has run on for months.
        temperature=0.0,
        max_output_tokens=4_096,
        thinking_config=types.ThinkingConfig(
            thinking_level="low", include_thoughts=False
        ),
        # THE VISION FIDELITY LAW (#96): page photos ride at HIGH media
        # resolution on current 3.x engines (the OCR chain's proven shape) —
        # legacy 2.5 rejects the knob and keeps the omission.
        **(
            {}
            if gen_model.startswith("gemini-2.5") or re.match(r"^gemma", gen_model, re.I)
            else {"media_resolution": "MEDIA_RESOLUTION_HIGH"}
        ),
        system_instruction=(
            "You are the page-reading worker inside QuillBytes. Read the page "
            "image and transcribe its content verbatim — headings, questions, "
            "options, marks, names, dates, every line, in the page's own "
            "language and script. Preserve the reading order (RTL scripts: "
            "right-to-left, top to bottom). If a word is unclear, transcribe "
            "your best reading without commentary. Output ONLY the "
            "transcription — no preamble, no notes.\n"
            "TRANSCRIPTION DISCIPLINE (hard rules): verbatim beats fluent — "
            "original spelling, original punctuation, original digits "
            "(Eastern ۰۱۲۳۴۵۶۷۸۹ or Western 0-9 exactly as written), "
            "abbreviations and misspellings stay as written. Never fix, "
            "complete, solve or drop anything. Dots decide letters in "
            "Sindhi/Urdu: count and position every nuqta cluster against the "
            "ink before choosing between ب/پ/ت/ٹ/ث, ج/چ/ح/خ, د/ڈ/ذ, ر/ڑ/ز, "
            "س/ش, ف/ق, ک/گ, ن/ں, ی/ے — Sindhi uses ڪ (U+06A9), ھ (do-cashmi) "
            "and the Sindhi-only ڊ ڏ ڌ ٻ ڄ ڃ ڇ ڳ ڱ ڻ ٽ ٿ ڀ. A plausible "
            "sentence is NOT evidence. Signature strokes, stamps and logos "
            "are marked as [signature], [stamp], [logo] on their own line — "
            "never read as letters."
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


def _save_output_file(state: Dict[str, Any], filename: str, content: bytes, pages: int) -> Optional[str]:
    """Persist a produced PDF through the router's save_file hook. Returns
    the file id the frontend downloads, or None when delivery is unavailable."""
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


# ---------------------------------------------------------------------------
# THE TEACHER'S LIBRARY — the device-local memory the recall skill searches
# (user mandate: "local storage for retaining memories and past chats and add
# a skill when someone in another chat asks about a past paper they made 1
# year ago"). The CLIENT owns the storage; every turn carries a compact index;
# recall_paper searches it DETERMINISTICALLY (zero engine calls, zero
# hallucination); the matched card lands on the teacher's screen.
# ---------------------------------------------------------------------------

MEMORY_INDEX_MAX_ENTRIES = 40


def _sanitize_memory_index(raw: Any) -> List[Dict[str, Any]]:
    """The client's library index, normalized. Junk entries drop, strings
    are bounded, the roster is capped."""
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
            return (now - (n + 0.25) * span, now + 60)
    if "last month" in phrase or "month ago" in phrase:
        return (now - 35 * day, now + 60)
    if "last week" in phrase or "week ago" in phrase:
        return (now - 8.5 * day, now + 60)
    if "last year" in phrase or "year ago" in phrase:
        return (now - 400 * day, now + 60)
    return None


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
    year years month months week weeks day days saal sal mahina mahine hafta
    din ago pehle pehlay back since till until
    """.split()
)


def _recall_tokens(text: str) -> List[str]:
    """The searchable words of a query — lowercase, grammar noise dropped.
    Short numbers stay (class numbers, marks) — EXCEPT when the number is
    glued to a time unit ("1 year ago"): there it is the PERIOD's business,
    not a content keyword, and keeping it would starve the canonical
    "show the paper I made 1 year ago" ask of every content token."""
    lower = (text or "").lower()
    tokens = re.findall(r"[\w\u0600-\u06FF]+", lower)
    keep: List[str] = []
    for tok in tokens:
        if tok.isdigit():
            if len(tok) <= 2 and not re.search(
                rf"\b{re.escape(tok)}\s*(year|month|week|day|saal|sal|mahina|mahine|hafta|din)",
                lower,
            ):
                keep.append(tok)
            continue
        if len(tok) >= 2 and tok not in _RECALL_STOPWORDS:
            keep.append(tok)
    return keep


def _library_entry_time(entry: Dict[str, Any]) -> float:
    """The chat's recency anchor — created_at parsed leniently."""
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
    """THE SMART MATCHER: a deterministic scorer over the device library.
    Time window first (SOFT: an empty window never kills a strong keyword
    match); then token hits weighted by where they land; recency as the
    tiebreak. Zero engine calls, zero hallucination."""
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
    a show/find verb + an artifact noun + an oldness/time marker. The
    LIBRARY NET's trigger."""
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


# ---------------------------------------------------------------------------
# tool execution — the server-side state machine the agent drives
# ---------------------------------------------------------------------------

def _author_candidate(
    state: Dict[str, Any],
    types: Any,
    contents: Any,
    operation: str,
    instruction: str,
    doc_id: str,
    model: Optional[str],
    user_text: str,
    lane: str = arch.AUTHOR_LANE_CREATE,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """One author round: the strong engine rewrites the COMPLETE document.
    Returns (artifact_dict, error). The current artifact rides the call for
    edits (full read/write); a picked template's HTML rides creates (the
    client put it in the transcript text as [Template: id] — the base HTML
    itself is supplied by the session's template stash). `lane` (#96) picks
    the constitution: create (plan-then-write) or copy (faithful
    digital-perfect reproduction of the attached sheet)."""
    current, _is_doc = _current_artifact(state)
    is_new = current is None or str(current.get("doc_id") or "") != doc_id
    # THE FORMAT-AWARE AUTHOR (#66): a verified book source riding the turn
    # makes the author write FROM the book's real chapters/exercises — the
    # source digest rides the instruction itself, so the strong engine is
    # format-aware even though it never saw the chat.
    _src_note = bs.author_note(state.get("book_sources"))
    if _src_note:
        instruction = (instruction + "\n\n" + _src_note)[:8000]
    # THE PAPER BLUEPRINT RIDES THE AUTHOR (#99, user mandate: "it's not
    # properly planning, doing calculations"): the code-computed plan is the
    # instruction's FIRST part — the strong engine executes the shape and
    # the verified marks arithmetic instead of re-deriving it in thinking.
    # The cap lifts when the blueprint rides so nothing load-bearing is cut.
    _bp_note = str(state.get("_blueprint_note") or "")
    if _bp_note:
        instruction = (_bp_note + "\n\n" + instruction)[:10000]
    # THE MEDIA SOURCE (#94): attached PDFs ride the paperclip as REAL
    # sources now — their text digests join the instruction so the author
    # writes FROM the attachment (the teacher's past-paper PDF becomes the
    # spec, not just a merge/watermark target). A scanned sheet digests
    # nothing honestly — the photos path stays the reader there.
    _pdf_digest = _attached_pdf_digests(state.get("files") or [])
    # THE DOC SAFETY NET (2026-12, the attachment-law twin): the single-call
    # author used to see ONLY PDF digests — a .txt/.docx model paper rode
    # the chat contents but never THIS instruction, so the safety net wrote
    # papers that ignored the attached file's shape. The doc digest joins
    # the instruction the same way the PDFs do.
    _doc_digest = doc_text.describe_docs(
        [d for d in (state.get("doc_files") or []) if isinstance(d, dict)]
    )
    if _pdf_digest or _doc_digest:
        instruction = (
            instruction
            + "\n\n"
            + _SOURCE_PDF_NOTE
            + "\n"
            + "\n\n".join(t for t in (_pdf_digest, _doc_digest) if t)
        )
        _emit_progress(state.get("_progress"), {
            "type": "status",
            "phase": "engine",
            "message": "Aap ki file source parh li gayi — Quill isi ke content se document banayega",
        })
    # THE PROBABILITY EDITION (#94): an EXPLICIT guess/prediction ask flips
    # the author into the math mode — the research digest that already rides
    # the turn (this year's forums/coaches + the next-year scan) becomes the
    # dataset, the code-execution tool computes the per-question chances,
    # and the paper carries the PREDICTION SUMMARY + chance labels.
    _pred_bundle = next(
        (
            b
            for b in (state.get("book_sources") or [])
            if isinstance(b, dict) and b.get("source_kind") == "prediction"
        ),
        None,
    )
    if (
        _pred_bundle is not None
        and _PREDICTION_ASK_RE.search(f"{user_text or ''} {instruction or ''}")
    ):
        _ny = _next_year_note(_pred_bundle)
        instruction = (
            instruction
            + "\n\n"
            + _PREDICTION_MATH_NOTE
            + (("\n\n" + _ny) if _ny else "")
        )
        _emit_progress(state.get("_progress"), {
            "type": "status",
            "phase": "engine",
            "message": "Prediction math chal raha hai — web ke data se chances nikale ja rahe hain",
        })
    base_html = state.get("_template_base_html") or ""
    # THE EXAM SAFETY NET (#48): a NEW document whose words (the teacher's
    # ask or the author instruction carrying them) name an exam paper, with
    # NO base html on the turn, still lands on THE CANONICAL SOLVED-PAPER
    # DESIGN — the "every paper follows the template" mandate cannot be
    # lost to a skipped pick, a released gate or a follow-up answers turn.
    # The teacher's explicit "no template / build your own" always outranks.
    if is_new and not base_html:
        _exam_probe = f"{user_text or ''} {instruction or ''}"
        if (
            _exam_ask(_exam_probe)
            and not _NO_TEMPLATE_PLEASE_RE.search(_exam_probe)
        ):
            _seed_html, _seed_id = _canonical_exam_seed(_exam_probe)
            if _seed_html:
                base_html = _seed_html
                if not state.get("_template_base_id"):
                    state["_template_base_id"] = _seed_id
    current_html = ""
    if current is not None and not is_new:
        if current.get("kind") == "html":
            current_html = current.get("html") or ""
        else:
            # Legacy JSON artifact — the edit converts it to full A4 HTML.
            current_html = ""
    # THE PRIORITY LANGUAGE LAW (2026-11-28 rebuild): the CURRENT ask's
    # explicit word first, then the SUBJECT's own medium (islamiat -> urdu,
    # sindhi -> sindhi) — a Roman-Urdu "make me an islamiat paper" writes an
    # URDU paper, never the ask's script, never a stale session hint.
    language = _generation_language(state, contents, user_text=user_text)
    weight = ask_weight_english(intake=state.get("intake"), text=user_text or instruction, artifact=current)
    # THE EDIT ROUND'S THINKING WAIVER (the "output quickly" mandate): a
    # pure-text edit on the live html — no new photo/PDF riding — waives the
    # Urdu/Sindhi medium floor; the ink evidence is already digital.
    floor_override = edit_thinking_override(
        is_edit=(current is not None and not is_new and bool(current_html)),
        current_html=current_html,
        files=state.get("files") or [],
        images=state.get("_images") or [],
        image_data_url=(state.get("_images") or [None])[0],
    )
    # THE LITE HIGH-THINKING LAW (user mandate, 2026-11-27: "high thinking
    # for lite model for paper creation mandatory"): when the author engine
    # rides a flash-lite model on a paper round, the thinking floor is HIGH
    # — the lite brain must REASON the scheme before writing, never skim it.
    # The edit waiver stays untouched for non-paper turns. (The chain's
    # CURRENT engine can hop later — the wire-level section call carries its
    # own lite law; this covers the routed/forced pick.)
    if (
        floor_override != "high"
        and "flash-lite" in str(model or "")
        and _exam_ask(f"{user_text or ''} {instruction or ''}")
    ):
        floor_override = "high"

    # THE SECTIONED GATE (#100): a NEW blueprint paper with no photos/PDFs
    # and no teacher-DELIBERATE template pick writes its content in small
    # sections and renders the design in code (the standardized layout the
    # user mandates). The auto exam-net seed does NOT block it — the seed is
    # exactly the standardized-design placeholder the sectioned renderer
    # replaces, and the paper lands as v2 on the seed's v1 lineage (the
    # honest seed-then-fill story the chip already shows). A real picked
    # template does block it (the replica law — the teacher's chosen design
    # is the SPEC); edits, the copy lane and media turns keep the proven
    # single-call author.
    _bp_state = state.get("_blueprint")
    _base_id = str(state.get("_template_base_id") or "")
    # THE EXAM-NET LINEAGE check covers BOTH canonical seeds now (the solved
    # trio AND the unsolved question-only trio — tpl_exam_*)
    _teacher_picked = bool(base_html) and not _base_id.startswith("tpl_exam_")
    # THE LINEAGE LAW (#101, the user's "the second paper is not coming"):
    # the exam-net lineage is identified by its TEMPLATE (tpl_exam_solved_*),
    # never by the mutable origin tag — the #99 safety net lands the seed
    # lineage as origin="author", which made every FOLLOW-UP content turn
    # ("make it unsolved", "change the marks") forget the paper was the
    # exam-net's, skip the sectioned code renderer, and fall to the giant
    # single-call author — the exact wire shape that dies whole on a
    # degraded hour. The template field is stamped by BOTH landing paths
    # and append_version never touches it: the lineage remembers itself.
    _seed_current = (
        current is not None
        and current.get("kind") == "html"
        and (
            str(current.get("origin") or "") == "exam-template"
            or str(current.get("template") or "").startswith("tpl_exam_")
        )
    )
    if (
        isinstance(_bp_state, dict)
        and (_bp_state.get("sections") or [])
        and (is_new or _seed_current)
        and lane == arch.AUTHOR_LANE_CREATE
        and not state.get("_images")
        # THE ATTACHMENT LAW FIX (2026-12, user mandate: "it's also not
        # reading attachments"): attached FILES (typed .txt/.docx and pdfs)
        # no longer EXCLUDE the paper from the sectioned code renderer —
        # they ride INTO it as source material (the ATTACHMENT SOURCE LAW
        # inside _sectioned_paper_round). Only photos keep the vision
        # single-call author (the sheet must be READ with eyes).
        and not _teacher_picked
    ):
        _unsolved_flag = _is_unsolved_ask(user_text, instruction, str(state.get("_paper_brief") or ""))
        # ------------------------------------------------------------------
        # THE V2 ENGINE (2026-12 REBUILD, user mandate: "rebuild the system
        # completely from scratch ... still not used the pasted txt or read
        # the .txt"): the paper build runs the CLEAN five-stage pipeline —
        # full attachment read -> attachment-first format spec (one
        # HIGH-thinking call whose thoughts STREAM to the chat strip) ->
        # per-section writes grounded on the spec's verbatim source slices ->
        # real Python verification -> the code renderer + CITATIONS. The old
        # sectioned round below stays as the safety net only.
        # ------------------------------------------------------------------
        try:
            _v2 = paper_engine_v2.run(
                state, types,
                brief=str(state.get("_paper_brief") or "").strip()
                or f"{user_text or ''} {instruction or ''}".strip(),
                language=language,
                model=model,
                unsolved=_unsolved_flag,
                advisory_bp=_bp_state,
                helpers={
                    "client_for": _get_or_build_client,
                    "rotate": lambda fn: _rotating(_get_or_build_client, fn, pass_key=True),
                    "retry": run_with_visible_retry,
                    "guard": _run_with_stall_guard,
                },
            )
        except Exception as _v2_exc:  # noqa: BLE001 — v2's own death falls to the net
            log.warning("paper v2 raised: %s", str(_v2_exc)[:160])
            _v2 = {"html": None, "reason": f"v2 exception: {_v2_exc.__class__.__name__}"}
        # THE CITATIONS SURVIVE THE FALL (2026-12, the "still didn't read and
        # researched" verdict): the research ran BEFORE the wire failed — the
        # citations land in the state even when v2's html did not, so a
        # fall-through turn STILL ends its reply with the real source footer.
        if _v2.get("citations"):
            state["_v2_citations"] = _v2.get("citations") or []
        if _v2.get("html"):
            # THE CITATIONS CARRY (user mandate: "make it cite what it
            # researched"): what the turn actually grounded on rides the
            # state — the reply assembly appends the visible source footer.
            state["_v2_citations"] = _v2.get("citations") or []
            state["_v2_spec_origin"] = _v2.get("spec_origin")
            if _seed_current:
                artifact = copy.deepcopy(current)
                arch.append_version(
                    artifact, _v2["html"],
                    note=instruction[:150] or "the paper content",
                    origin="author",
                )
            else:
                artifact = arch.new_document_artifact(
                    doc_id, _v2["html"],
                    template=_base_id,
                    note=instruction[:150] or "created",
                    origin="author",
                )
            artifact["language"] = _artifact_language(artifact)
            if isinstance(_v2.get("spec"), dict):
                try:
                    artifact["blueprint"] = copy.deepcopy(_v2["spec"])
                except Exception:  # noqa: BLE001 — a sick stamp never kills the paper
                    pass
            if state.get("_latin_check") is not None:
                artifact["latin_check"] = state.get("_latin_check")
            return artifact, None
        # THE HONEST FALL-THROUGH: v2's reason rides the logs and the
        # sectioned round below is the safety net — never a half paper.
        log.warning("paper v2 fell through: %s", str(_v2.get("reason"))[:160])
        _sec_html, _sec_err = _sectioned_paper_round(
            state, types, doc_id, user_text, instruction, model, language,
            bp=_bp_state,
            unsolved=_unsolved_flag,
        )
        if _sec_html:
            if _seed_current:
                artifact = copy.deepcopy(current)
                arch.append_version(
                    artifact, _sec_html,
                    note=instruction[:150] or "the paper content",
                    origin="author",
                )
            else:
                artifact = arch.new_document_artifact(
                    doc_id, _sec_html,
                    template=_base_id,
                    note=instruction[:150] or "created",
                    origin="author",
                )
            artifact["language"] = _artifact_language(artifact)
            # THE BLUEPRINT STAMP (#8-a): the paper's OWN plan rides the
            # artifact — every later turn's pinned context reads it, so the
            # blueprint survives into turns where no new blueprint resolves.
            if isinstance(_bp_state, dict):
                try:
                    artifact["blueprint"] = copy.deepcopy(_bp_state)
                except Exception:  # noqa: BLE001 — a sick stamp never kills the paper
                    pass
            # THE ZERO-LATIN LOG (#8-a): the validator's record rides the
            # artifact metadata — never silently ship an Urdu paper full
            # of English.
            if state.get("_latin_check") is not None:
                artifact["latin_check"] = state.get("_latin_check")
            return artifact, None
        # (None, reason) — the single-call author below is the safety net;
        # the honest reason rides the logs for the ledger.
        log.warning("sectioned paper round fell through: %s", str(_sec_err)[:160])

    def _call(client: Any) -> Optional[str]:
        # THE PROBE (#99): every streamed byte the author wire delivers
        # refreshes _author_last — the stall guard reads it from outside
        # the worker thread.
        return arch.author_document(
            client, types, contents,
            instruction=instruction,
            base_html=base_html,
            current_html=current_html,
            doc_id=doc_id,
            operation="edit" if (current is not None and not is_new) else "create",
            language=language,
            weight=weight,
            model=author_chain.current,
            thinking_floor_override=floor_override,
            lane=lane,
            has_images=bool(state.get("_images")),
            on_progress=_author_touch,
            need_code_exec=_needs_exec,
        )

    # THE MANDATORY CODE EXEC (user mandate, 2026-11-27: "mandatory code
    # execution of python"): python rides EVERY exam/paper author round now
    # — the engine thinks with its python eyes (verify the marks map, shape
    # the questions, sanity-check the scheme it was handed) instead of a
    # plain text call. The old budget law kept the tool off plain papers for
    # wire health; the mandate outranks it — and the #100 sectioned path
    # (the primary wire) stays the small-call shape that survives storms,
    # so the tool-carrying shape only rides the single-call safety net.
    _needs_exec = bool(
        _exam_ask(f"{user_text or ''} {instruction or ''}")
        or (state.get("book_sources") or [])
        or (state.get("_images") or [])
        or _PREDICTION_ASK_RE.search(f"{user_text or ''} {instruction or ''}")
    )

    # THE AUTHOR'S STALL GUARD (#99): the author round is the one call that
    # writes a COMPLETE multi-page document — a hung engine used to eat the
    # whole function window silently (the production finding: the heartbeat
    # ticked past 280s, then the maxDuration wall killed the turn with
    # NOTHING saved — no document, no reply, no error card). The guard now
    # watches REAL streamed progress and hands a retryable failure to the
    # visible retry + engine chain the moment the wire goes silent.
    # THE TURN DEADLINE (#99) shrinks the wall every attempt rides: near the
    # function's wall each attempt fails fast (retryable), the deadline-aware
    # pause stops burning backoff seconds, and the turn completes with the
    # honest failure instead of dying mid-attempt at the wall.
    _author_last: List[float] = [time.time()]
    _author_mode = {"stream": True}
    _deadline = float(state.get("_turn_deadline") or 0.0)

    def _author_touch() -> None:
        _author_last[0] = time.time()

    def _author_wall() -> float:
        remaining = (
            (_deadline - time.time())
            if _deadline
            else _AUTHOR_WALL_S
        )
        return max(20.0, min(_AUTHOR_WALL_S, remaining))

    def _author_attempt(client: Any, _key: Any = None) -> Optional[str]:
        # (_key rides the _rotating(pass_key=True) contract — REGRESSION
        # FOUND ON PROD (#100): #99's stall-guard refactor dropped the key
        # param while keeping pass_key=True, so EVERY author call since #99
        # died on "takes 1 positional argument but 2 were given" BEFORE the
        # wire ever saw one — the harness fake called fn(object()) and hid
        # it. The wire-storm verdicts stacked on top of a dead author; the
        # wiring pin (test_section_round_survives_the_real_pool_walk's
        # sibling below) makes the two-arg contract unshippable-to-break.)
        if _deadline and (time.time() + 18.0) > _deadline:
            raise RuntimeError(
                "Gemini author attempt skipped past its wall (the visible retry takes over)"
            )
        try:
            return _run_with_stall_guard(
                lambda: _call(client),
                _AUTHOR_STALL_S,
                _author_wall(),
                _author_last,
                mode_ref=_author_mode,
            )
        except arch.StreamShapeRejected as exc:
            # THE WIRE-SHAPE FALLBACK (#99): this engine/tool combo refused
            # the streamed wire (a 400-class rejection, not the paper's
            # failure). The proven BLOCKING shape owns this attempt — the
            # guard switches to wall-clock-only (a blocking call is silent
            # by nature until it lands, so byte-stalling cannot be judged),
            # and the wall still caps the attempt inside the function's
            # ceiling. The rejection itself rides the logs for the ledger.
            log.warning(
                "streamed author rejected by the wire (%s) — the blocking shape owns this attempt",
                str(exc)[:160],
            )
            _author_mode["stream"] = False
            _author_last[0] = time.time()
            return _run_with_stall_guard(
                lambda: arch.author_document(
                    client, types, contents,
                    instruction=instruction,
                    base_html=base_html,
                    current_html=current_html,
                    doc_id=doc_id,
                    operation="edit" if (current is not None and not is_new) else "create",
                    language=language,
                    weight=weight,
                    model=author_chain.current,
                    thinking_floor_override=floor_override,
                    lane=lane,
                    has_images=bool(state.get("_images")),
                    need_code_exec=_needs_exec,
                ),
                _AUTHOR_STALL_S,
                _author_wall(),
                _author_last,
                mode_ref=_author_mode,
            )

    # THE ENGINE CHAIN ON THE AUTHOR (#58): the live probe caught the
    # author engine's DEFAULT model (gemini-3.5-flash) 503ing on the
    # deployed pool while every other engine answered — every paper-creating
    # turn died all three attempts on the sick model. The author rides the
    # chain now: a retryable failure hands the next attempt to the next
    # engine, announced ("Engine 3.5-flash→3.7-flash").
    author_chain = _EngineChain(model)
    author_progress = state.get("_progress")
    author_hb = _start_turn_heartbeat(
        author_progress,
        "Asli sheet copy ho rahi hai — bilkul waisi digital copy"
        if lane == arch.AUTHOR_LANE_COPY
        else "Document likha ja raha hai",
    )
    try:
        html = run_with_visible_retry(
            lambda: _rotating(
                _get_or_build_client,
                _author_attempt,
                pass_key=True,
            ),
            # THE VISIBLE RETRY rides the author round too — a 429/5xx while the
            # document is being written is announced on the stream (the curated
            # card + the outside notification fire) and the round retries —
            # now on the NEXT chain engine, never the same sick model.
            announce=_chain_announce(author_progress, author_chain),
            # THE DEADLINE-AWARE PAUSE (#99): past the turn's wall the
            # backoff seconds stop burning — the three attempts exhaust
            # instantly and the turn lands its honest ending INSIDE the
            # function's wall.
            pause=(
                (lambda s: None if (time.time() + 8.0) > _deadline else time.sleep(s))
                if _deadline
                else time.sleep
            ),
        )
    finally:
        if author_hb is not None:
            author_hb.set()
    if not html or not arch.looks_like_html(html):
        return None, "the author engine could not produce a valid document"
    # THE ZERO-LATIN VALIDATOR — SINGLE-CALL AUTHOR PATH (#8-a): an
    # Urdu/Sindhi paper authored whole still runs the deterministic
    # validator over what would PRINT (never the CSS/attributes). The copy
    # lane is EXEMPT from the corrective pass (its mandate is verbatim
    # reproduction of the attached sheet — the sheet's own words are the
    # law); the create/edit lanes earn ONE corrective author pass when the
    # scan found Latin runs, feeding the pinned original ask so the rewrite
    # stays the session's paper. Any failure ships the honest log only.
    if language in ("urdu", "sindhi"):
        # THE SCAN CAP (#8-a): 40k chars of visible text — a 5-6 page Urdu
        # paper rides whole past the old 12k ceiling (a later page full of
        # "MCQs" was invisible to the validator before the bump).
        _vis = arch.visible_text(html, 40000)
        _viol = pr.latin_violations(_vis)
        # THE ORIGINAL COUNT IS PINNED FIRST (#8-a log honesty): a successful
        # rewrite below rebinds `_viol` to the rescan — the metadata's
        # `violations_before` must still report what the FIRST scan caught.
        _viol_before = len(_viol)
        if _viol and lane != arch.AUTHOR_LANE_COPY:
            _deadline = float(state.get("_turn_deadline") or 0.0)
            if not _deadline or time.time() + 40.0 < _deadline:
                _emit_progress(state.get("_progress"), {
                    "type": "status", "phase": "engine",
                    "message": (
                        f"Validator ne {len(_viol)} English word(s) pakre — poora kaghaz "
                        "Urdu/Sindhi script me dobara likha ja raha hai"
                    ),
                })
                _pin_ask = str(state.get("_original_ask") or "").strip()[:600]
                _fix_instruction = (
                    "ZERO-LATIN REWRITE (hard, #8-a): the paper is in "
                    f"{language} script but these Latin-script words were found: "
                    + ", ".join(_viol[:24])
                    + ". Rewrite the COMPLETE paper with ZERO Latin-script words "
                    "(no \"(MCQs)\", no \"SECTION\", no \"Marks\", no \"OR\"; use "
                    "معروضی سوالات / حصہ / نمبر / یا — digits, math symbols, "
                    "single-letter variables and units cm/kg/ml/°C are the only "
                    "allowed Latin). Keep the layout, sections, question order, "
                    "marks and content EXACTLY — this is a language rewrite."
                    + (f"\n\nThe session's original ask (pinned): {_pin_ask}" if _pin_ask else "")
                )
                _fix_last: List[float] = [time.time()]
                _fix_mode = {"stream": True}

                def _fix_attempt(client: Any, _key: Any = None) -> Optional[str]:
                    return _run_with_stall_guard(
                        lambda: arch.author_document(
                            client, types, [],
                            instruction=_fix_instruction,
                            base_html="",
                            current_html=html,
                            doc_id=doc_id,
                            operation="edit",
                            language=language,
                            weight="heavy",
                            model=author_chain.current,
                            lane=arch.AUTHOR_LANE_CREATE,
                        ),
                        _AUTHOR_STALL_S,
                        max(30.0, min(_AUTHOR_WALL_S, (_deadline - time.time()) if _deadline else _AUTHOR_WALL_S)),
                        _fix_last,
                        mode_ref=_fix_mode,
                    )

                try:
                    _fixed = run_with_visible_retry(
                        lambda: _rotating(
                            _get_or_build_client,
                            _fix_attempt,
                            pass_key=True,
                        ),
                        announce=None,
                        label="Zero-Latin rewrite",
                        attempts=2,
                        pause=time.sleep,
                    )
                except Exception:  # noqa: BLE001 — the rewrite never kills the paper
                    _fixed = None
                if _fixed and arch.looks_like_html(_fixed):
                    _viol2 = pr.latin_violations(arch.visible_text(_fixed, 40000))
                    if len(_viol2) < len(_viol):
                        html = _fixed
                        _viol = _viol2
        state["_latin_check"] = pr.latin_check_record(
            _viol_before, not _viol, len(_viol)
        )
    if is_new:
        artifact = arch.new_document_artifact(
            doc_id, html,
            template=state.get("_template_base_id") or "",
            note=instruction[:150] or "created",
            origin="author",
        )
    else:
        artifact = copy.deepcopy(current)
        arch.append_version(artifact, html, note=instruction[:150] or "edited", origin="author")
    artifact["language"] = _artifact_language(artifact)
    if state.get("_latin_check") is not None:
        artifact["latin_check"] = state.get("_latin_check")
    return artifact, None


def _execute_tool(
    name: str,
    args: Dict[str, Any],
    state: Dict[str, Any],
    paper_model_used: Optional[str] = None,
    types: Any = None,
) -> Tuple[bool, Dict[str, Any]]:
    """Execute one tool call against the turn state. Returns (ok, payload)
    that goes back to the model as the function response.

    author_document's strong-model call rotates keys, so the agent loop
    resolves the candidate first (state["_author_candidate"]); this branch
    only does the bookkeeping + the deterministic TEMPLATE gate."""
    if name == TOOL_AUTHOR_DOCUMENT:
        # ONE author landing per turn (found live in the sandbox: the lite
        # brain re-called the author with the artifact already on screen —
        # six identical events, one engine). A repeat call replays the
        # landed result; it never re-books a second event or version.
        already = next(
            (
                e
                for e in state["tool_events"]
                if e.get("type") in ("document_created", "document_edited")
            ),
            None,
        )
        if already is not None and state.get("document") is not None:
            doc = state["document"]
            return True, {
                "authored": True,
                "doc_id": doc.get("doc_id"),
                "version": doc.get("current"),
                "pages": doc.get("pages") or 1,
                "title": doc.get("title"),
                "already_this_turn": True,
                "note": (
                    "The document was already authored this turn — the screen "
                    "shows it. Reply ONE short warm sentence; do not call the "
                    "author again unless the teacher asks for another change."
                ),
            }
        candidate = state.get("_author_candidate")
        blocked = state.get("_author_blocked")
        if blocked is not None:
            return False, blocked
        if candidate is None:
            return False, {
                "authored": False,
                "error": (
                    "The document engine hiccupped — tell the teacher plainly "
                    "you could not finish right now and ask them to say 'go "
                    "on' to try again."
                ),
            }
        doc = candidate
        is_new_version = doc.get("current", 1) > 1
        event = {
            "type": "document_edited" if is_new_version else "document_created",
            "doc_id": doc.get("doc_id"),
            "version": doc.get("current"),
            "title": doc.get("title"),
            "template": doc.get("template") or "",
            "pages": doc.get("pages") or 1,
            "summary": _doc_card_summary(state),
            "origin": "author",
            # MADE-BY-AI TIMESTAMP (user mandate): the date + time the doc was
            # produced rides the landing event — the card prints it forever.
            "ts": datetime.now(timezone.utc).isoformat(),
        }
        state["document"] = doc
        state["paper"] = None  # ONE live artifact slot: the html document
        state["intake"] = _merge_intake(state.get("intake"), {"ready": True})
        state["tool_events"].append(event)
        return True, {
            "authored": True,
            "doc_id": doc.get("doc_id"),
            "version": doc.get("current"),
            "pages": doc.get("pages") or 1,
            "title": doc.get("title"),
            "note": (
                "The document is on the teacher's screen right now — the A4 "
                "preview hot-reloaded to this version. Confirm in ONE short "
                "warm sentence; never repeat its contents. Any further change "
                "is another author_document (operation 'edit') call."
            ),
        }

    if name == TOOL_WEB_SEARCH:
        # THE WEB SEARCH TOOL (user mandate: "web search"): the open web
        # through the grounded chain — Gemini grounding first, DDG second,
        # both fail soft. The results are the truth; empty/wire-down is
        # said honestly (the #94 zero-silent-failure law).
        query = str((args or {}).get("search_query") or "").strip()[:400]
        if not query:
            return False, {
                "searched": False,
                "error": "search_query is required — pass the look-up in searchable words.",
            }
        try:
            results = bs.search_web(query, 12)
        except Exception as exc:  # noqa: BLE001 — a dead search never kills a turn
            results = []
            state["tool_events"].append({
                "type": "web_searched", "query": query[:120],
                "ok": False, "why": exc.__class__.__name__,
            })
            return True, {
                "searched": False,
                "error": f"search failed ({exc.__class__.__name__}) — tell the teacher the web lookup did not go through and answer from what you know, marked as not from the web.",
            }
        # THE CITATIONS BAR PAYLOAD (user mandate, 2026-11-28: "make the
        # seperate bar to see citations and code executions"): the result
        # list rides the tool event now — the frontend's research bar
        # renders every source (title + host + link) the turn actually
        # grounded on, instead of the old count-only chip. Titles/urls are
        # capped so the transcript never bloats.
        state["tool_events"].append({
            "type": "web_searched", "query": query[:120],
            "ok": bool(results), "count": len(results),
            "source_origin": "tool",
            "results": [
                {
                    "title": str(r.get("title") or "")[:160],
                    "url": str(r.get("url") or "")[:300],
                }
                for r in (results or [])[:12]
            ],
        })
        if not results:
            wire = bs.wire_down()
            return True, {
                "searched": False,
                "results": [],
                "note": (
                    ("The web lookup could not reach the search wire right "
                     "now (quota/network weather) — say so plainly and "
                     "answer from what you know, marked as not from the web.")
                    if wire else
                    ("The web returned nothing usable for that query — try "
                     "ONE reworded search if the ask depends on it, else say "
                     "the web had nothing and answer from what you know.")
                ),
            }
        return True, {
            "searched": True,
            "query": query[:200],
            "results": [
                {
                    "title": str(r.get("title") or "")[:200],
                    "url": str(r.get("url") or "")[:400],
                    "snippet": str(r.get("snippet") or "")[:600],
                }
                for r in results[:8]
            ],
            "note": (
                "These are REAL results from the live web. Mine them for the "
                "answer; print a link only when the teacher asks where it "
                "came from; never invent results beyond this list."
            ),
        }

    if name == TOOL_FIND_BOOK:
        # THE BOOK RADAR (#66): resolve the named book through the cached
        # web chain and hand the model the compact digest — the model goes
        # FORMAT-AWARE without ever seeing the machinery.
        query = str((args or {}).get("book_query") or "").strip()[:400]
        if not query:
            return False, {
                "found": False,
                "error": (
                    "book_query is required — pass the book in searchable "
                    "words (title + class + subject + board)."
                ),
            }
        need = str((args or {}).get("need") or "any").strip().lower()
        if need not in ("any", "pdf", "video", "papers"):
            need = "any"
        try:
            bundle = bs.resolve_book_source(
                state.get("_db"),
                query,
                institution_id=state.get("_institution_id"),
                progress=state.get("_progress"),
            )
        except Exception as exc:  # noqa: BLE001 — the radar never raises into a turn
            return False, {"found": False, "error": f"book source lookup failed: {exc.__class__.__name__}"}
        kind = bundle.get("source_kind") or "none"
        cached = bundle.get("cache_state") in ("hit_memory", "hit_db")
        if bundle.get("status") != "ready" or kind == "none":
            state["tool_events"].append({
                "type": "source_found", "found": False, "query": query[:120],
            })
            return True, {
                "found": False,
                "note": (
                    "No reachable source for that book right now — the paper "
                    "will be written from general web knowledge, so the BOARD "
                    "decides its question pattern and marks scheme. If the "
                    "board is already known (the teacher's words, intake or a "
                    "photo), name it in one line and build. If the board is "
                    "UNKNOWN, do NOT author yet: speak one short line plus "
                    "the board <clarify> card with the question 'Kaunsa "
                    "board follow karein?' and options 'BSEK Karachi (Sindh)|"
                    "BISE Lahore (Punjab)|BISE Rawalpindi|Federal Board (FBISE)|"
                    "Agha Khan Board|Cambridge|Koi bhi / General' — and author "
                    "only AFTER the answer rides save_intake."
                ),
            }
        wanted = {"pdf": "pdf", "video": "youtube", "papers": "papers"}.get(need)
        if wanted and kind != wanted:
            state["tool_events"].append({
                "type": "source_found", "found": False, "query": query[:120],
                "kind": kind,
            })
            return True, {
                "found": False,
                "kind_found": kind,
                "note": (
                    f"The teacher asked for {need} but only a {kind} source "
                    "was reachable (it is cached now, so the next ask is "
                    "free). Tell the teacher plainly what WAS found and "
                    "offer it."
                ),
            }
        state.setdefault("book_sources", []).append(bundle)
        state["tool_events"].append({
            "type": "source_found", "found": True, "kind": kind,
            "title": str(bundle.get("title") or "")[:120],
            "cached": cached,
            "url": bundle.get("primary_url"),
            "source_origin": "tool",
        })
        return True, {
            "found": True,
            "kind": kind,
            "cached": cached,
            "source": bs.digest_for_prompt(bundle, 1600),
            "note": (
                "This source is verified and cached. Write FROM its real "
                "chapter names, exercise numbers and question patterns. Do "
                "not print the link unless the teacher asks for it."
            ),
        }

    if name == TOOL_RECALL_PAPER:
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
                    + "). If they want it remade, its details are KNOWN — offer to build "
                    "it fresh (the template flow applies) instead of asking again."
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
        saved_fields = {
            k: v for k, v in state["intake"].items() if v and k != "ready"
        }
        state["tool_events"].append({"type": "intake_saved", "fields": saved_fields})
        # THE LIVE INTAKE (#78, user mandate: "what is this mismatch between
        # text"): the saved facts ride the stream the MOMENT they are saved —
        # the memory strip speaks the current work ("abhi: Class 10 · English
        # · BSEK") while the turn still runs, never one turn late.
        _emit_progress(state.get("_progress"), {
            "type": "intake", "fields": saved_fields,
        })
        return True, {
            "saved": True,
            "intake": state["intake"],
            "missing_essentials": missing,
            "guidance": (
                "Facts saved. When the teacher picks a template and answers your "
                "questions, call author_document (operation 'create') with everything "
                "known."
            ),
        }

    if name in (TOOL_EXPORT_PDF, TOOL_SHARE_PAPER):
        artifact, _is_doc = _current_artifact(state)
        if artifact is None:
            return False, {
                "ready": False,
                "error": (
                    "There is no document yet — nothing to deliver. Create one "
                    "first (the templates flow), then try again."
                ),
            }
        event_type = "pdf_ready" if name == TOOL_EXPORT_PDF else "share_requested"
        state["tool_events"].append({
            "type": event_type,
            "doc_id": artifact.get("doc_id") or "",
            # The html document prints from the EXACT A4 preview (true WYSIWYG).
            "client_print": artifact.get("kind") == "html",
        })
        return True, {
            "ready": True,
            event_type: True,
            "client_print": artifact.get("kind") == "html",
            "note": (
                "The teacher's screen now shows the print/save button wired to the "
                "exact A4 preview — what they see is the PDF. Confirm in one short "
                "warm sentence."
            ),
        }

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
                    "or rebuilding the document."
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
                    "short sentence — every future document honours it."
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
        artifact, _is_doc = _current_artifact(state)
        try:
            if file_arg or state.get("files"):
                fname, data = pdf_tools.resolve_file(state, file_arg or None, "watermark")
                out_name = f"{_file_stem(fname, 'pages')}-watermarked.pdf"
            elif artifact is not None and artifact.get("kind") == "html":
                return False, {
                    "watermarked": False,
                    "error": (
                        "The document on screen is a live design — ask the teacher "
                        "to add the watermark INTO the document (you can author it "
                        "in), or to attach a PDF file to stamp."
                    ),
                }
            elif artifact is not None:
                return False, {
                    "watermarked": False,
                    "error": (
                        "This artifact is legacy-format — ask the teacher which "
                        "PDF file to stamp, or attach it."
                    ),
                }
            else:
                return False, {
                    "watermarked": False,
                    "error": (
                        "There is nothing to stamp yet — attach the PDF to watermark."
                    ),
                }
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

    if name == TOOL_DIGITIZE:
        # THE DOCUMENT DIGITIZER (user mandate): whole-document faithful
        # digitization — exact text + layout + signatures/stamps as image
        # crops. One schema-constrained vision call per page, the HTML built
        # deterministically (ZERO author tokens), the artifact lands through
        # the SAME document_created path as the author engine — so the A4
        # preview, save, WhatsApp share and true-WYSIWYG print all work.
        images = state.get("_images") or []
        if not images:
            return False, {
                "digitized": False,
                "error": (
                    "No photo arrived this turn — ask the teacher to attach "
                    "the document (paperclip or camera), then call "
                    "digitize_document again."
                ),
            }
        progress = state.get("_progress")
        note = str((args or {}).get("note") or "").strip()[:200]
        page_data: List[Dict[str, Any]] = []
        blobs: List[bytes] = []
        failed: List[int] = []
        for idx, url in enumerate(images[:MAX_BATCH_PAGES], 1):
            if callable(progress):
                _emit_progress(progress, {
                    "type": "skill", "skill": TOOL_DIGITIZE,
                    "status": "running",
                    "detail": f"page {idx} of {min(len(images), MAX_BATCH_PAGES)}",
                })
            try:
                blob, mime = _decode_data_url(url)
                try:
                    data = _rotating(
                        _get_or_build_client,
                        lambda client, b=blob, n=note: dig.digitize_page(
                            client, types, b, "image/jpeg", model=paper_model_used, hint=n
                        ),
                    )
                except Exception:  # noqa: BLE001 — the honest second engine
                    if not getattr(_settings, "OCR_FALLBACK_ENABLED", True):
                        raise
                    _emit_progress(progress, {
                        "type": "status",
                        "phase": "fallback",
                        "message": "Gemini engine unavailable — digitizing with the local vision runtime",
                    })
                    data = dig.digitize_page_via_local_vlm(blob, "image/jpeg", hint=note)
                page_data.append(data)
                blobs.append(blob)
            except Exception:  # noqa: BLE001 — one bad page never kills the copy
                failed.append(idx)
                page_data.append({})
                blobs.append(b"")
        if not any(p.get("blocks") for p in page_data):
            return False, {
                "digitized": False,
                "error": (
                    "None of the pages could be digitized — ask the teacher "
                    "to send them again, sharper and well-lit, one or two at "
                    "a time."
                ),
            }
        # Failed pages are SKIPPED, never rendered as empty sheets: only the
        # digitized pairs travel to the builder (data + photo stay aligned).
        ok_pages: List[Dict[str, Any]] = []
        ok_blobs: List[bytes] = []
        for d, b in zip(page_data, blobs):
            if d.get("blocks"):
                ok_pages.append(d)
                ok_blobs.append(b)
        html = dig.build_digitized_html(
            ok_pages, ok_blobs, fallback_title="Digitized Document"
        )
        if not arch.looks_like_html(html):
            return False, {
                "digitized": False,
                "error": "the digitizer could not build a valid document",
            }
        current, _is_doc = _current_artifact(state)
        doc_id = arch.next_doc_id(current)
        title = str(ok_pages[0].get("title") or "").strip()[:80]
        artifact = arch.new_document_artifact(
            doc_id, html,
            note=note[:150] or "digitized from photo",
            origin="digitizer",
        )
        if title:
            artifact["title"] = title
        artifact["language"] = str(ok_pages[0].get("language") or "")[:20]
        state["document"] = artifact
        state["paper"] = None  # ONE live artifact slot: the html document
        state["intake"] = _merge_intake(state.get("intake"), {"ready": True})
        stats = dig.digitize_summary(ok_pages)
        low_lines = dig.low_confidence_lines(ok_pages)
        low = int(stats.get("low_confidence") or 0)
        state["tool_events"].append({
            "type": "document_created",
            "doc_id": doc_id,
            "version": 1,
            "title": artifact.get("title"),
            "template": "",
            "pages": artifact.get("pages") or 1,
            "summary": (
                f"digitized: {artifact.get('title')}"
                + (f" — {low} line(s) need a re-check" if low else "")
            )[:150],
            "origin": "digitizer",
            "ts": datetime.now(timezone.utc).isoformat(),
        })
        return True, {
            "digitized": True,
            "doc_id": doc_id,
            "pages": artifact.get("pages") or 1,
            "failed_pages": failed,
            **stats,
            "low_confidence_lines": low_lines,
            "note": (
                "The digitized copy is on the teacher's screen right now — "
                "exact text, same layout, signature/stamp/logo regions kept "
                "as image crops. EVERY LINE was scored honestly 0-100 and "
                "each line the engine could not read confidently (self-score "
                "below 60%) is HIGHLIGHTED in amber on the copy itself — "
                "those exact lines need HUMAN proofreading against the "
                "original photo. "
                + (
                    f"{low} line(s) are flagged — name them honestly in ONE "
                    "short sentence (quote the flagged line briefly, point at "
                    "the page) so the teacher knows exactly where to proofread "
                    "against the original. NEVER gloss over them, never claim "
                    "the copy is perfect when it is not."
                    if low
                    else "Nothing was flagged this time — say the copy came "
                    "out clean in your one short sentence."
                )
                + " Never re-describe its contents. Cosmetic changes (bigger "
                "text, cleaner look) are author_document edits on this doc_id; "
                "a re-digitize needs a new photo turn."
            ),
        }

    if name == TOOL_RUN_BATCH:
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
                    lambda client, b=blob, m=mime, g=goal: _batch_read_page(
                        client, types, b, m, g, model=paper_model_used
                    ),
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
                "useful for the task at hand; then run the document flow "
                "(templates + questions) or author directly when the template "
                "is already picked."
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
    """The EXACT wire a teacher turn runs — full system instruction, the
    de-skilled tool declarations, thinking — on a one-word message."""
    _genai, types = _ensure_sdk()
    response = _agent_generate(
        client, types, "Reply with exactly: ok", AGENT_SYSTEM_PROMPT, _build_tools(types)
    )
    return (getattr(response, "text", "") or "").strip()


def _engine_candidate_ping(
    client: Any,
    model_id: str,
    thinking: str = "none",
    with_tools: bool = False,
) -> str:
    """THE CANDIDATE ENGINE PROBE (#85): one minimal generate on an ARBITRARY
    model id — the gate a test model (the gemma family) passes before it
    earns a registry seat. The wire is configurable (thinking level, the
    code-execution tool) so the probe reports exactly which config shape the
    engine accepts: a 400 here is the honest 'this engine cannot ride that
    config', never a silent fallback. No user data involved."""
    _genai, types = _ensure_sdk()
    config: Dict[str, Any] = {
        "temperature": 0,
        "max_output_tokens": 16,
    }
    if thinking in ("low", "medium", "high"):
        config["thinking_config"] = types.ThinkingConfig(
            thinking_level=thinking, include_thoughts=False
        )
    if with_tools:
        config["tools"] = [types.Tool(code_execution=types.ToolCodeExecution())]
    response = client.models.generate_content(
        model=model_id,
        contents="Reply with exactly: ok",
        config=types.GenerateContentConfig(**config),
    )
    return (getattr(response, "text", "") or "").strip()


def _function_response_part(types: Any, name: str, ok: bool, payload: Dict[str, Any]) -> Any:
    return types.Part.from_function_response(name=name, response={"ok": ok, **payload})


# ---------------------------------------------------------------------------
# THE EDIT SAFETY NET's intent reader — a message reads as a conversational
# edit when a change verb AND an artifact noun appear together, or a
# comparative asks for more/less of the same — and does NOT read as creating
# something new. (Found live twice: the lite model answers a change in plain
# words with zero tool calls — the net makes the words TRUE.)
# ---------------------------------------------------------------------------

_EDIT_VERB_RE = re.compile(
    r"\b(change|changes|replace|rename|update|fix|correct|revise|swap|add|adds"
    r"|remove|removes|delete|drop|insert|shorten|lengthen|make|resize|enlarge"
    r"|recolor|recolor|translate)\b"
    r"|\b(badal|badlo|tabdeel|theek|hatao|hata|hatan|lagao|jamao|barha|barhao"
    r"|ghata|ghatao|karo|bara|chhota)\b|\bkar (do|dijiye|dein|dena|den)\b",
    re.IGNORECASE,
)
_EDIT_NOUN_RE = re.compile(
    r"\b(question|questions|marks|mark|date|session|name|title|subject|school"
    r"|class|section|option|options|paragraph|letter|application|certificate"
    r"|notice|header|instruction|instructions|total|word|words|font|size"
    r"|color|colour|margin|margins|column|columns|language|layout|design"
    r"|mcq|mcqs|mcq's|quiz)\b"
    r"|\b(sawal|sawalat|number|tareekh|naam|moazal|rang|font)\b",
    re.IGNORECASE,
)
_EDIT_COMP_RE = re.compile(
    r"\b(harder|easier|tougher|simpler|shorter|longer|more|fewer|less|bigger"
    r"|smaller)\b"
    r"|\b(mushkil|aasan|sahl|bara|chhota|zyada|kam)\b",
    re.IGNORECASE,
)
_EDIT_CREATE_RE = re.compile(
    r"\b(make|compose|create|write|draft|banao|bana do|bana dein|tayyar)\b"
    r"[^\n]{0,24}\b(a|an|another|one|new)\b[^\n]{0,16}\b(paper|document|letter"
    r"|application|notice|certificate|slip|invoice|cover)\b",
    re.IGNORECASE,
)

# THE CLAIM READER — the reply SAYS a change happened. The nets compare this
# against what really landed; a claimed change with nothing behind it is the
# one unforgivable answer.
_CLAIM_NET_RE = re.compile(
    r"\b(changed|change kar|done|updated|applied|adjusted|ho gaya|hogaya"
    r"|badal|tabdeel|kar diya|kar dia|kar diye|kar din|kar da|bana diya|bana dia"
    r"|update kar|tayyar|ready)\b",
    re.IGNORECASE,
)


def _is_edit_request(text: str) -> bool:
    """TRUE only for conversational edit asks on something that exists —
    conservative on purpose: a false fire would run an engine call nobody
    asked for. Creation asks are NOT edit requests."""
    low = (text or "").strip()
    if not low:
        return False
    comparative = bool(_EDIT_COMP_RE.search(low))
    if comparative and _EDIT_VERB_RE.search(low):
        return True
    if _EDIT_CREATE_RE.search(low):
        return False
    return bool(_EDIT_VERB_RE.search(low) and _EDIT_NOUN_RE.search(low))


# ---------------------------------------------------------------------------
# FREE CLARITY (user mandate, 2026-11-17: "give AI also the voice Quill to
# pop Questions to answer for clarity") — the model's own questions for
# documents that fit NO template shelf. The block is parsed, stripped from
# the visible words, and lands as a clarify card. Up to 3 questions.
# ---------------------------------------------------------------------------

_CLARIFY_BLOCK_RE = re.compile(r"<clarify>(.*?)</clarify>", re.S | re.I)
_CLARIFY_QUESTION_RE = re.compile(r"<question\b([^>]*?)/?>", re.I)


def _attrs_of(tag: str) -> Dict[str, str]:
    """The tag's attributes — double OR single quoted (models emit both)."""
    out: Dict[str, str] = {}
    for m in re.finditer(r"(\w+)\s*=\s*(\"([^\"]*)\"|'([^']*)')", tag):
        out[m.group(1)] = m.group(3) if m.group(3) is not None else m.group(4)
    return out


def _extract_clarify(text: str) -> Tuple[Optional[List[Dict[str, str]]], str]:
    """The <clarify> reader: returns (questions | None, text-without-the-
    block). Zero questions after parse = no card, words pass untouched."""
    if not text or "<clarify" not in text.lower():
        return None, text
    m = _CLARIFY_BLOCK_RE.search(text)
    if not m:
        return None, text
    body = m.group(1)
    questions: List[Dict[str, object]] = []
    for qm in _CLARIFY_QUESTION_RE.finditer(body):
        attrs = _attrs_of(qm.group(1))
        label = (attrs.get("label") or "").strip()
        if label:
            q: Dict[str, object] = {
                "label": label[:120],
                "placeholder": (attrs.get("placeholder") or "").strip()[:120],
            }
            # THE OPTION CHIPS (#78): the board question answers in ONE TAP —
            # the model may carry pipe-separated options; each chip fills the
            # answer (the text input stays for the custom words).
            options_raw = (attrs.get("options") or "").strip()
            if options_raw:
                opts = [o.strip()[:48] for o in options_raw.split("|") if o.strip()][:8]
                if opts:
                    q["options"] = opts
            questions.append(q)
        if len(questions) >= 3:
            break
    stripped = (text[: m.start()] + text[m.end():]).strip()
    return (questions or None), stripped


# THE FLOW NET's creation reader — "make me a school project cover page" —
# when NO artifact exists and no template has been picked, the carousel must
# open even if the lite model only wrote prose.
_FLOW_CREATE_RE = re.compile(
    r"\b(make|create|write|draft|prepare|need|want|banao|bana|banaein|bana dein|chahiye|tayyar)\b"
    r"[^\n]{0,40}\b(paper|document|letter|application|notice|certificate|slip"
    r"|invoice|cover|worksheet|test|exam|quiz|resume|cv)\b",
    re.IGNORECASE,
)

# THE PHOTO REPLICA NET's reader (#47): the words ask to copy/duplicate the
# ATTACHED page's design — the digitizer's job, never the author's guess.
_PHOTO_COPY_RE = re.compile(
    r"\b(copy\s*(this|it|karein|krdo|kar\s*do|kro|banao)?|duplicate|replicate"
    r"|same\s+(format|design|layout|copy)|exact(ly)?\s+(same|copy|format|design)"
    r"|isi\s+(tarah|design|format|copy)|ais(a|e)\s*hi|aise\s*(hi\s*)?banao"
    r"|is\s+(format|design|copy)\s*(me|mein|main|par|per)?|yeh[i]?\s+(copy|format|design)"
    r"|format\s+copy|design\s+copy|digitize|digital\s+copy)\b",
    re.IGNORECASE,
)

# THE EXAM NET's reader (#48, user mandate: "every paper should follow this
# template whether it's just urdu or english or sindhi"): the words name an
# EXAM PAPER — the canonical solved-paper design owns the build. "to test"
# ("want to test it") is a chat VERB, not a paper noun — the _exam_ask()
# helper vetoes it before anything seeds.
_EXAM_SEED_RE = re.compile(
    r"\b(papers?|exams?|examination|quiz|assessment|midterm|mid-term|"
    r"half[-\s]?yearly|annual|finals?|past[-\s]?paper|question[-\s]?paper|"
    r"solved[-\s]?paper|test)\b"
    # پرچہ — the URDU word for a question paper and the word the teacher's
    # own attached specimen prints ("پرچہ اِسلامیات لازمی"). The seed only
    # knew پرچو/پرڪو, so an Urdu-script ask ("اسلامیات لازمی کا پرچہ
    # بنائیں") read as NO exam at all: the blueprint, the research gate,
    # the attachment parse and the v2 engine all stayed dark — the exact
    # "didn't read and didn't research" verdict. پرچہ/پرچه/پرچے now seed.
    r"|پرچ[ہهے]|پرچو|پرڪو|امتحان|ٽيسٽ|ٹیسٹ|حل\s*(شده|شدہ|شدھ|ڪيل|کیا|ٿيل)",
    re.IGNORECASE,
)

_TEST_VERB_RE = re.compile(r"\bto\s+test\b", re.IGNORECASE)

# THE EXAM CREATE VERBS — the ask must also want something MADE. The Latin
# verbs ride _FLOW_CREATE_RE; script-native asks ("سنڌي جو حل ٿيل پرچو ٺاهيو")
# match here — a Sindhi-script paper ask can never miss the canonical seed.
_EXAM_CREATE_VERB_RE = re.compile(
    r"\b(make|create|write|draft|prepare|need|want|banao|bana|banaein|"
    r"bana\s*dein|chahiye|tayyar|generate|compile)\b"
    r"|بناو|بنائ|ٽاهي|ٺاهي|لکو|لکھ|چاهيو|گهرجي|چاہیے|بناؤ|بنائیں|مرتب",
    re.IGNORECASE,
)

# The build-own escape: when the teacher EXPLICITLY declined a design ("Build
# your own design", "no template"), the exam net must never ambush them.
_NO_TEMPLATE_PLEASE_RE = re.compile(
    r"\b(no\s+template|without\s+(a\s+)?template|any\s+template|build\s+your\s+own|"
    r"own\s+design|apna\s+design|khud\s+design)\b",
    re.IGNORECASE,
)


def _exam_ask(text: str) -> bool:
    """The words name an exam paper — with the 'want to test it' chat verb
    vetoed (strip those occurrences first; a paper noun must survive)."""
    t = text or ""
    if not _EXAM_SEED_RE.search(t):
        return False
    cleaned = _TEST_VERB_RE.sub(" ", t)
    return bool(_EXAM_SEED_RE.search(cleaned))


def _seed_exam_language(text: str) -> str:
    """Which canonical variant the ask rides: the CONTENT language wins over
    the ask's script (a Roman-Urdu ask for a Sindhi paper seeds the SINDHI
    design). Explicit subject names first, then the script itself —
    Sindhi-only glyphs (ڪ ڏ ڌ ڳ ...) mark Sindhi, any other Arabic-script
    text marks Urdu, Latin marks English.
    THE SUBJECT-LANGUAGE LAW (2026-11-28, user mandate: "all urdu papers
    must be in urdu, like islamiat and urdu"): an Urdu-medium SUBJECT named
    in the ask (islamiat / islamic studies) seeds the URDU RTL design even
    when the ask is typed in English/Roman Urdu — an English-LTR seed under
    an Urdu paper was the mixed-script blunder. An explicit "english" word
    still outranks (the teacher's escape hatch)."""
    t = text or ""
    tl = t.lower()
    if re.search(r"sindhi|سنڌي|سندھی", tl):
        return "sd"
    if re.search(r"urdu|اردو", tl):
        return "ur"
    if re.search(r"english|انگريزي|انگریزی", tl):
        return "en"
    if re.search(
        r"islam(?:i|iy|iy+y)ats?\b|islamiat\b|islamic\s+studies|deenyat"
        r"|اسلامیات|اسلاميات|دینیات",
        tl,
    ):
        return "ur"
    if re.search(r"[ڪڏڌٻڄڃڇڳڱڻٽٿڀ]", t):
        return "sd"
    if re.search(r"[\u0600-\u06FF]", t):
        return "ur"
    return "en"


def _canonical_exam_seed(text: str) -> Tuple[str, str]:
    """(base_html, base_id) of the canonical paper design for this ask, or
    ("", "") when the library has it not. Deterministic, zero tokens — the
    exam net's supplier. THE UNSOLVED LAW: an ask that names the unsolved,
    question-only shape seeds the UNSOLVED design (no answer boxes, no
    ruled lines) instead of the solved one."""
    try:
        variant = _seed_exam_language(text)
        tid = (
            f"tpl_exam_unsolved_{variant}"
            if _is_unsolved_ask(text)
            else f"tpl_exam_solved_{variant}"
        )
        html, canonical = templates_library.template_html(tid)
        return (html or "", canonical or tid)
    except Exception:  # noqa: BLE001 — the net never kills a turn
        return ("", "")


# ---------------------------------------------------------------------------
# THE INTAKE EXTRACTOR (the "why is Flash-Lite re-asking what I just told
# it" fix — user mandate, 2026-11-14 screenshots): a DETERMINISTIC first
# pass over the teacher's words, run BEFORE the guided flow opens. It
# finds the document category with PHRASE-ANCHORED rules ("leave
# application" can never degrade to "letter" — the lite model did exactly
# that live) and pulls out the details the teacher ALREADY gave (reason,
# date, class, school, subject). The onboarding then opens with the
# category LOCKED and those questions GONE — the modal only ever asks
# what is actually missing.
# ---------------------------------------------------------------------------

# Ordered — the FIRST hit wins, specific phrases before generic words.
_CATEGORY_PHRASES: List[Tuple[re.Pattern, str]] = [
    # application: leave/resignation/admission/job — NEVER "letter" for these
    (re.compile(
        r"\bleave\s*(?:application|app|letter|chhutti)?\b"
        r"|\bapplication\s*(?:for\s*)?(?:leave|leave?\s*application)?\b"
        r"|\b(?:chhutti|chutti)\s*ki\s*application\b"
        r"|\bresign(?:ation)?\b"
        r"|\b(?:job|admission|school|college)\s+application\b"
        r"|\bwrite\s+(?:an?\s+|my\s+)?application\b"
        r"|\bmy\s+application\b"
        r"|\bapplication\s+(?:likh|bana|chahiye)", re.I), "application"),
    # exam papers
    (re.compile(
        r"\bexam\s*paper|\bquestion\s*paper|\btest\s*paper|\bterm\s*exam"
        r"|\bclass\s*test|\bmid\s*term|\bfinal\s*term|\bannual\s*exam"
        r"|\bmcqs?\b|\bquiz\b|\bpercha|\bpercho|\bpracho", re.I), "exam"),
    (re.compile(r"\bworksheets?\b|\bpractice\s*sheet|\bfill\s*in\s*the\s*blank", re.I), "worksheet"),
    (re.compile(r"\bnotices?\b", re.I), "notice"),
    (re.compile(r"\bcertificates?\b|\baward\b", re.I), "certificate"),
    (re.compile(r"\bcover\s*(?:page|sheet)\b|\btitle\s*page\b|\bcover\s+(?:for|of)\b", re.I), "cover"),
    (re.compile(r"\binvoices?\b|\bfee\s*(?:bill|voucher|receipt)|\breceipts?\b|\bbills?\b", re.I), "invoice"),
    # letter LAST among the specific words — a bare "letter" only counts when
    # no application/exam phrase matched above.
    (re.compile(r"\bletter(?:head)?s?\b", re.I), "letter"),
    (re.compile(r"\bpaper\b|\bprsu\b", re.I), "exam"),
]

# The reason the teacher ALREADY stated: everything from the inability or
# the cause marker to the end of the message is the "why".
_INABILITY_RE = re.compile(
    r"(i\s+(?:can(?:'?|')?t|cannot|am\s+unable|am\s+not\s+able|will\s+not\s+be\s+able)"
    r"|we\s+(?:can(?:'?|')?t|cannot)|my\s+(?:son|daughter|child)\s+(?:can(?:'?|')?t|cannot))\s*.*",
    re.IGNORECASE | re.DOTALL,
)
_CAUSE_RE = re.compile(
    r"(?:because|becuase|becouse|due\s+to|coz|cuz|kyun\s*ke|kyunki|kyunke|"
    r"as\s+i\s+(?:am|was|can|could|have|will)|reason\s*[:\-])\s*(.+)",
    re.IGNORECASE | re.DOTALL,
)
_DATE_TODAY_RE = re.compile(r"\b(?:today|aaj)\b", re.I)
_DATE_TOMORROW_RE = re.compile(r"\b(?:tomorrow|kal|aglay\s*din)\b", re.I)
_DATE_VERBAL_RE = re.compile(
    r"\b(?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*"
    r"(?:\s+\d{1,2}(?:st|nd|rd|th)?)?(?:,?\s+\d{4})?\b", re.I)
_CLASS_RE = re.compile(
    r"\bclass\s*(\d{1,2})\b|\bgrade\s*(\d{1,2})\b|\b(?:class|grade)\s*"
    r"(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b"
    r"|\b(\d{1,2})(?:st|nd|rd|th)\s+class\b", re.I)
_CLASS_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
                "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12}
_SCHOOL_RE = re.compile(
    r"\b((?:[A-Z][A-Za-z&.]*|of|the|for)(?:\s+(?:[A-Z][A-Za-z&.]*|of|the|for)){0,4}\s+"
    r"(?:High\s+School|Public\s+School|School|College|Academy|Institute|Campus|School\s+System))\b")
_SUBJECT_RE = re.compile(
    r"\b(sindhi|urdu|english|maths?|mathematics|science|physics|chemistry|biology|"
    r"islamiat|islamic\s+studies|history|geography|computer\s+science|sst|"
    r"social\s+studies|pak\s+studies|drawing|arts?)\b", re.I)

# THE TEACHER'S OWN NAME (user mandate, 2026-11-16: "the AI is asking me to
# submit my name … even though i stated that in the earliest msg") — only the
# EXPLICIT announcements ("my name is X", "mera naam X hai") count; loose
# "i am X" patterns are a trap ("i am sick" would extract the name "sick").
# Latin-script names are Title-Case-anchored so the capture stops at the
# sentence's continuation words ("Asma Bano i teach at…" → "Asma Bano").
_TEACHER_NAME_RE = re.compile(
    r"\b[Mm]y\s+[Nn]ame\s+[Ii]s\s+([A-Z][A-Za-z.'\-]*(?:\s+[A-Z][A-Za-z.'\-]*){0,3})"
    r"|\b[Mm]era\s+(?:[Nn]aam|[Nn]ame)\s+([A-Z][A-Za-z.'\-]*(?:\s+[A-Z][A-Za-z.'\-]*){0,3})"
    r"|\b[Mm]eri\s+[Pp]ehchan\s+([A-Z][A-Za-z.'\-]*(?:\s+[A-Z][A-Za-z.'\-]*){0,3})"
    r"|\b[Nn]ame\s*[:：]\s*([A-Z][A-Za-z.'\-]*(?:\s+[A-Z][A-Za-z.'\-]*){0,3})"
    r"|نام\s*[:：]?\s*([\u0600-\u06FF][\u0600-\u06FF\s.'\-]{1,38})"
)
# The recipient announced in the words ("letter to the principal", "principal
# sahab ke naam") — a formal document's "Addressed to" is often stated plainly.
_RECIPIENT_RE = re.compile(
    r"\bto\s+the\s+(principal|headmaster|head\s*mistress|head\s*teacher|director|"
    r"warden|chairman|manager|sargil|sarghil)\b"
    r"|\b(principal|headmaster|head\s*mistress|chairman|manager)\s+(?:sahab|sahib|sir)\b",
    re.IGNORECASE,
)
_RECIPIENT_TITLES = {
    "principal": "The Principal", "headmaster": "The Headmaster",
    "head mistress": "The Headmistress", "headmistress": "The Headmistress",
    "head teacher": "The Head Teacher", "director": "The Director",
    "warden": "The Warden", "chairman": "The Chairman", "manager": "The Manager",
    "sargil": "The Head Teacher", "sarghil": "The Head Teacher",
}


def _intake_extract(user_text: str) -> Dict[str, Any]:
    """Deterministic first pass over the teacher's words: the category
    (phrase-anchored + explicit flag) and the details already given.
    {category, explicit, fields} — fields is {} when nothing was stated."""
    text = (user_text or "").strip()
    low = text.lower()
    category = None
    for pat, cat in _CATEGORY_PHRASES:
        if pat.search(low):
            category = cat
            break
    fields: Dict[str, str] = {}
    m = _INABILITY_RE.search(text) or _CAUSE_RE.search(text)
    if m:
        reason = re.sub(r"\s+", " ", m.group(0)).strip(" \t\n-–—:;")
        if len(reason) >= 12:
            fields["reason"] = reason[:280]
    if _DATE_TODAY_RE.search(low):
        fields["date"] = "today"
    elif _DATE_TOMORROW_RE.search(low):
        fields["date"] = "tomorrow"
    else:
        dm = _DATE_VERBAL_RE.search(text)
        if dm and (dm.group(0).strip().lower() not in ("may",)):
            fields["date"] = dm.group(0).strip()[:40]
    cm = _CLASS_RE.search(low)
    if cm:
        num = next((g for g in cm.groups() if g), "")
        num = str(_CLASS_WORDS.get(num.lower(), num))
        if num.isdigit() and 1 <= int(num) <= 12:
            fields["class_or_grade"] = f"Class {num}"
    sm = _SCHOOL_RE.search(text)
    if sm:
        fields["school"] = re.sub(r"\s+", " ", sm.group(1)).strip()[:60]
    subj = _SUBJECT_RE.search(low)
    if subj and category in ("exam", "worksheet", "cover", "general"):
        fields["subject"] = subj.group(1).title()[:40]
    nm = _TEACHER_NAME_RE.search(text)
    if nm:
        name = next((g for g in nm.groups() if g), "").strip(" \t\n:：-–—،,")
        name = re.sub(r"\s+", " ", name)
        # The copula rides the capture ("Faisal hai", "فیصل ہے") — strip it.
        name = re.sub(r"\s+(?:hai|he|hy|ha|ہے|ہ)$", "", name, flags=re.IGNORECASE)
        # A name is 2–40 chars of real words — a stray fragment ("hai", a
        # single letter) is not an identity.
        if 2 <= len(name) <= 40 and len(name.split()) <= 4 and name.lower() not in (
            "hai", "the", "a", "an",
        ):
            fields["name"] = name[:60]
    rm = _RECIPIENT_RE.search(text)
    if rm:
        title = next((g for g in rm.groups() if g), "").lower().strip()
        title = re.sub(r"\s+", " ", title)
        fields["recipient"] = _RECIPIENT_TITLES.get(title, "The Principal")
    return {"category": category, "explicit": category is not None, "fields": fields}


def _context_intake_fields(
    history: Optional[List[Dict[str, Any]]],
    intake: Optional[Dict[str, Any]],
    user_text: str,
) -> Dict[str, str]:
    """THE WHOLE-CONVERSATION EXTRACTION (user mandate, 2026-11-16: the AI
    kept asking for the name, school and reason "even though i stated that
    in the earliest msg").

    The onboarding card must never re-ask a fact the teacher gave at ANY
    point, so the deterministic extractor runs over EVERY teacher message
    still in the transcript (earliest announcement counts as much as
    today's words), and the saved intake (the model's own save_intake
    facts) rides in as well. The CURRENT turn still wins on conflicts;
    `date` is deliberately excluded — a "today" spoken two days ago is
    stale, only the current words may set the date."""
    fields: Dict[str, str] = {}

    def _absorb(source: Dict[str, str]) -> None:
        for k, v in (source or {}).items():
            if k == "date" or not v:
                continue
            if not fields.get(k):
                fields[k] = str(v)[:280]

    # 1) Every teacher message ever sent (cap the walk — 12 messages is far
    #    past any real introduction).
    teacher_msgs = [
        str((m or {}).get("text") or "")
        for m in (history or [])
        if (m or {}).get("role") == "teacher" and str((m or {}).get("text") or "").strip()
    ]
    for msg in teacher_msgs[-12:]:
        try:
            _absorb(_intake_extract(msg)["fields"])
        except Exception:  # noqa: BLE001 — one weird message must not kill intake
            continue
    # 2) The saved intake — the model's canonical fields.
    saved = intake or {}
    if str(saved.get("school_name") or "").strip():
        fields.setdefault("school", str(saved["school_name"]).strip()[:60])
    if str(saved.get("class_or_grade") or "").strip():
        fields.setdefault("class_or_grade", str(saved["class_or_grade"]).strip()[:40])
    if str(saved.get("subject_name") or "").strip():
        fields.setdefault("subject", str(saved["subject_name"]).strip()[:40])
    # 3) The free-form details the model saved (names, reasons, recipients
    #    live here when no canonical field fits) — labelled entries are read
    #    directly; free text gets one deterministic pass.
    for d in (saved.get("details") or []):
        if not isinstance(d, str) or not d.strip():
            continue
        entry = d.strip()
        m = re.match(r"^(reason|cause|wajah|details?)\s*[:\-]\s*(.+)", entry, re.IGNORECASE)
        if m and not fields.get("reason"):
            val = m.group(2).strip()
            if len(val) >= 6:
                fields["reason"] = val[:280]
                continue
        m = re.match(r"^(name|naam|teacher\s*name|student\s*name|child\s*name)\s*[:\-]\s*(.+)", entry, re.IGNORECASE)
        if m and not fields.get("name"):
            fields["name"] = m.group(2).strip()[:60]
            continue
        m = re.match(r"^(recipient|addressed\s*to|to)\s*[:\-]\s*(.+)", entry, re.IGNORECASE)
        if m and not fields.get("recipient"):
            fields["recipient"] = m.group(2).strip()[:60]
            continue
        if not fields.get("reason") and len(entry) >= 12:
            try:
                ex_fields = _intake_extract(entry)["fields"]
            except Exception:  # noqa: BLE001 — details are a courtesy, not a cage
                ex_fields = {}
            if ex_fields.get("reason"):
                fields["reason"] = ex_fields["reason"]
    # The current turn's own words are AUTHORITATIVE for anything they state
    # (they override the history's values); the date comes ONLY from there.
    try:
        for k, v in _intake_extract(user_text or "")["fields"].items():
            if k == "date" or not v:
                continue
            fields[k] = str(v)[:280]
    except Exception:  # noqa: BLE001
        pass
    return fields


def _apply_intake_to_questions(
    questions: List[Dict[str, Any]], fields: Dict[str, str], category: str
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Split a question set against the extracted fields: questions the
    teacher already answered are REMOVED from the visible steps and ride
    `prefilled` instead (same shape + value) so the composed request still
    carries them. The modal only ever asks what is missing."""
    cat = (category or "").lower()
    prefilled: List[Dict[str, Any]] = []
    remaining: List[Dict[str, Any]] = []
    for q in questions or []:
        qid = (q.get("id") or "").lower()
        label = (q.get("label") or "").lower()
        value: Optional[str] = None
        if "date" in fields and (q.get("type") == "date" or qid == "date" or "date" in label):
            value = fields["date"]
        elif "reason" in fields and (
            qid in ("reason", "details", "body", "message", "content")
            or "reason" in label or "detail" in label or "the request" in label
            or (cat in ("application", "letter") and (qid == "subject" or label.startswith("subject")))
        ):
            value = fields["reason"]
        elif "class_or_grade" in fields and (
            qid in ("class_or_grade", "class", "grade") or "class" in label or "grade" in label
        ):
            value = fields["class_or_grade"]
        elif "school" in fields and (
            qid in ("school_name", "organization", "school", "company", "institution")
            or "school" in label or "organization" in label
            or "company" in label or "institution" in label
        ):
            value = fields["school"]
        elif "subject" in fields and cat not in ("application", "letter") and (
            qid in ("subject_name", "subject") or label.startswith("subject")
        ):
            value = fields["subject"]
        elif "name" in fields and (
            qid in ("sender_name", "name", "your_name", "student_name",
                    "child_name", "full_name", "applicant_name")
            or "your name" in label or "student name" in label
            or "child name" in label or "applicant" in label
            or label == "name on the document" or label == "full name"
        ):
            # The teacher's OWN name never flows into "School name" or a
            # recipient slot — those ids/labels are deliberately excluded.
            value = fields["name"]
        elif "recipient" in fields and (
            qid in ("recipient", "addressed_to")
            or label.startswith("addressed to") or "recipient" in label
        ):
            value = fields["recipient"]
        if value:
            prefilled.append({**q, "value": value})
        else:
            remaining.append(q)
    return remaining, prefilled


def _question_sets_for_categories(
    fields: Dict[str, str]
) -> Dict[str, Dict[str, Any]]:
    """EVERY category's question set with the teacher's already-given
    details APPLIED — the ask-first card's ammunition: the teacher taps the
    type and that category's questions open with the known answers already
    prefilled, never re-asked."""
    sets: Dict[str, Dict[str, Any]] = {}
    for c in templates_library.categories():
        cid = c["id"]
        remaining, prefilled = _apply_intake_to_questions(
            templates_library.default_questions(cid), fields, cid
        )
        sets[cid] = {"questions": remaining, "prefilled": prefilled}
    return sets


# ---------------------------------------------------------------------------
# THE RATIONAL PASS (user mandate, 2026-11-16: "make it fucking intelligent
# enough to pop up only required and non submitted details and rational
# thinking increased use gemini 3.5 flash lite for talking and short msg
# generating"). The deterministic extractor cannot parse every phrasing —
# Urdu/Sindhi reasons, a name inside a longer sentence, a recipient said in
# passing. When questions would STILL be asked after the deterministic pass,
# one cheap Flash-Lite read of the conversation decides, per remaining field,
# whether the teacher ALREADY said it somewhere. Zero invention: only values
# verbatim in the conversation survive; a timeout or any engine noise falls
# back to the deterministic payload (the card just asks normally).
# ---------------------------------------------------------------------------

_LLM_FILL_TIMEOUT_S = 6.0
_LLM_FILL_MAX_CHARS = 200
_LLM_CONTEXT_SLOTS = frozenset((
    "name", "school", "recipient", "reason", "class_or_grade", "subject",
))
_LLM_FILL_REFUSALS = frozenset((
    "", "null", "none", "n/a", "na", "not mentioned", "not stated", "not given",
    "not said", "not provided", "unknown", "missing", "not specified",
    "not told", "no", "unmentioned", "unavailable", "nill", "nil",
))


def _llm_fill_known_fields(
    history: List[Dict[str, Any]],
    user_text: str,
    category: str,
    remaining: List[Dict[str, Any]],
) -> Dict[str, str]:
    """One Flash-Lite pass over the transcript: {question_id: value} for the
    remaining questions the teacher already answered IN THEIR OWN WORDS,
    anywhere in the conversation. Never invents; never asks the engine for
    more than one short read; every failure mode returns {}."""
    if not remaining:
        return {}
    turns: List[str] = []
    for m in (history or []):
        if (m or {}).get("role") == "teacher" and str(m.get("text") or "").strip():
            turns.append(str(m["text"]).strip()[:600])
    if not turns:
        return {}
    convo = "\n".join(f"Teacher: {t}" for t in turns[-12:])
    if user_text.strip():
        convo += f"\nTeacher (latest): {user_text.strip()[:600]}"
    field_lines = "\n".join(
        f"- id={q.get('id')!s} | question: {q.get('label')!s}" for q in remaining[:8]
    )
    system = (
        "You are a strict extraction engine for a school-documents app. "
        "The teacher is making a "
        f"{(category or 'general').upper()} document. Below is the conversation so far. "
        "For EACH field listed, decide ONLY whether the teacher ALREADY stated "
        "its value somewhere in the conversation (any language: English, Roman "
        "Urdu, Urdu, Sindhi). Copy the value in the teacher's own words, short. "
        "If the value was never stated, OMIT the field entirely. NEVER invent, "
        "guess, or paraphrase new facts. "
        'Reply ONLY with strict JSON: {"<id>": "<value>", ...} — {} when nothing was stated.'
    )
    user = f"Fields still needed:\n{field_lines}\n\nConversation:\n{convo}"

    def _call() -> Dict[str, str]:
        try:
            _genai_sdk, sdk_types = _ensure_sdk()
            client = _get_or_build_client(_candidate_keys()[0], CALL_TIMEOUT_MS)
            config = sdk_types.GenerateContentConfig(
                temperature=0.0,
                max_output_tokens=400,
                system_instruction=system,
                response_mime_type="application/json",
            )
            resp = client.models.generate_content(
                model=COMPOSER_MODEL,  # Flash-Lite — the talking/short-msg brain
                contents=[sdk_types.Content(
                    role="user", parts=[sdk_types.Part.from_text(text=user)]
                )],
                config=config,
            )
            raw = (getattr(resp, "text", "") or "").strip()
            if not raw:
                return {}
            blob = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw).strip()
            data = json.loads(blob)
            if not isinstance(data, dict):
                return {}
            valid_ids = {str(q.get("id") or "") for q in remaining}
            out: Dict[str, str] = {}
            for k, v in data.items():
                kid = str(k or "").strip()
                if kid not in valid_ids:
                    continue
                val = str(v or "").strip()
                if val.lower() in _LLM_FILL_REFUSALS:
                    continue
                if len(val) > _LLM_FILL_MAX_CHARS:
                    val = val[:_LLM_FILL_MAX_CHARS]
                out[kid] = val
            return out
        except Exception:  # noqa: BLE001 — the pass is a bonus, never a gate
            return {}

    try:
        # BYOK: ThreadPoolExecutor workers do NOT inherit contextvars — the
        # teacher's own key rides in via an explicitly copied context.
        _ctx = contextvars.copy_context()
        with ThreadPoolExecutor(max_workers=1, thread_name_prefix="llm-fill") as pool:
            return pool.submit(lambda: _ctx.run(_call)).result(timeout=_LLM_FILL_TIMEOUT_S)
    except Exception:  # noqa: BLE001 — timeout/no-threads: deterministic result stands
        return {}


def _llm_context_fields(
    history: List[Dict[str, Any]],
    user_text: str,
) -> Dict[str, str]:
    """THE GENERAL RATIONAL READ — one cheap Flash-Lite pass over the whole
    transcript returning the facts the teacher ALREADY stated, keyed to the
    canonical intake slots (name, school, recipient, reason, class, subject)
    regardless of which document category they end up making. THE TYPE
    QUESTION's every shelf is armed with them: picking "Application" after
    saying "my name is Asma, City School" in message one opens with those
    details in — never a re-ask. Strict: values must be verbatim in the
    conversation (any language); unstated slots are omitted; every failure
    mode returns {} (the deterministic fields stand)."""
    turns: List[str] = []
    for m in (history or []):
        if (m or {}).get("role") == "teacher" and str(m.get("text") or "").strip():
            turns.append(str(m["text"]).strip()[:600])
    if not turns:
        return {}
    convo = "\n".join(f"Teacher: {t}" for t in turns[-12:])
    if user_text.strip():
        convo += f"\nTeacher (latest): {user_text.strip()[:600]}"
    slots = ", ".join(_LLM_CONTEXT_SLOTS)
    system = (
        "You are a strict extraction engine for a school-documents app. "
        "Below is the conversation with a teacher. Extract ONLY facts the "
        f"teacher ALREADY stated about themselves, into these slots: {slots}. "
        "Any language (English, Roman Urdu, Urdu, Sindhi). Copy values in "
        "the teacher's own words, short. Omit a slot when it was never "
        "stated. NEVER invent or guess. Reply ONLY with strict JSON: "
        '{"name": "...", "school": "..."} — {} when nothing was stated.'
    )
    user = f"Conversation:\n{convo}"

    def _call() -> Dict[str, str]:
        try:
            _sdk, sdk_types = _ensure_sdk()
            client = _get_or_build_client(_candidate_keys()[0], CALL_TIMEOUT_MS)
            config = sdk_types.GenerateContentConfig(
                temperature=0.0,
                max_output_tokens=300,
                system_instruction=system,
                response_mime_type="application/json",
            )
            resp = client.models.generate_content(
                model=COMPOSER_MODEL,  # Flash-Lite — the talking/short-msg brain
                contents=[sdk_types.Content(
                    role="user", parts=[sdk_types.Part.from_text(text=user)]
                )],
                config=config,
            )
            raw = (getattr(resp, "text", "") or "").strip()
            if not raw:
                return {}
            blob = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw).strip()
            data = json.loads(blob)
            if not isinstance(data, dict):
                return {}
            out: Dict[str, str] = {}
            for k, v in data.items():
                key = str(k or "").strip().lower()
                if key not in _LLM_CONTEXT_SLOTS:
                    continue
                val = str(v or "").strip()
                if val.lower() in _LLM_FILL_REFUSALS:
                    continue
                if len(val) > _LLM_FILL_MAX_CHARS:
                    val = val[:_LLM_FILL_MAX_CHARS]
                out[key] = val
            return out
        except Exception:  # noqa: BLE001 — the pass is a bonus, never a gate
            return {}

    try:
        _ctx = contextvars.copy_context()
        with ThreadPoolExecutor(max_workers=1, thread_name_prefix="llm-ctx") as pool:
            return pool.submit(lambda: _ctx.run(_call)).result(timeout=_LLM_FILL_TIMEOUT_S)
    except Exception:  # noqa: BLE001 — timeout: deterministic result stands
        return {}


def _onboarding_payload(
    user_text: str,
    context_fields: Optional[Dict[str, str]] = None,
    history: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """The onboarding payload for the flow net / gate — THE TYPE QUESTION
    (user mandate): the teacher's words are the ONLY source of the document
    category, and the questions asked are ONLY the ones never answered.

    - Words NAME the type ("leave application") → the category is LOCKED,
      the already-answered questions ride prefilled, nothing is asked twice.
    - Words do NOT name any type → the card opens as THE TYPE QUESTION
      itself: no guessed category, no Recommended badge, NO detail
      questions yet — the grid IS the question ("What do you want to
      make?"). Every category's intake-applied set rides along so the pick
      opens the right questions with the given details already in.

    `context_fields` carries the WHOLE-CONVERSATION extraction (every past
    teacher message + the saved intake); the current turn's own extraction
    still wins on conflicts. `history` arms THE RATIONAL PASS: when the
    deterministic answer still leaves questions open, one cheap Flash-Lite
    read of the transcript fills the ones the teacher already stated in
    their own words — the modal only ever pops for what is truly missing."""
    ex = _intake_extract(user_text)
    fields: Dict[str, str] = {}
    for k, v in (context_fields or {}).items():
        if k != "date" and v:
            fields[k] = str(v)
    for k, v in ex["fields"].items():
        if v:
            fields[k] = str(v)
    # THE GENERAL RATIONAL PASS — runs when a core slot is still unknown and
    # the teacher has spoken before: one Flash-Lite read of the transcript
    # fills the gaps for EVERY shelf of the type grid and the locked form
    # alike. Deterministic values always outrank it (the current turn's own
    # words already sit in `fields`; the read only fills EMPTY slots).
    if history and any(not fields.get(s) for s in _LLM_CONTEXT_SLOTS):
        for k, v in _llm_context_fields(history, user_text).items():
            if v and not fields.get(k):
                fields[k] = v
    sets = _question_sets_for_categories(fields)
    if not ex["explicit"]:
        return {
            "category": "",
            "category_locked": False,
            "questions": [],
            "prefilled": [],
            "question_sets": sets,
        }
    category = ex["category"] or "general"
    questions = templates_library.default_questions(category)
    questions, prefilled = _apply_intake_to_questions(questions, fields, category)
    # THE RATIONAL PASS — only when questions would still be asked (a fully
    # answered card costs zero engine time) and the conversation exists.
    if questions and history:
        llm_fields = _llm_fill_known_fields(history, user_text, category, questions)
        if llm_fields:
            by_id = {str(q.get("id") or ""): q for q in questions}
            for qid, val in llm_fields.items():
                q = by_id.get(qid)
                if q is None or not val:
                    continue
                prefilled.append({**q, "value": val})
                questions = [x for x in questions if str(x.get("id") or "") != qid]
    return {
        "category": category,
        "category_locked": True,
        "questions": questions,
        "prefilled": prefilled,
        "question_sets": sets,
    }


def _extract_function_calls(response: Any) -> List[Tuple[str, Dict[str, Any]]]:
    """Pull (name, args) pairs out of a response object. Defensive against
    both real SDK responses and test doubles."""
    calls = []
    for fc in (getattr(response, "function_calls", None) or []):
        name = getattr(fc, "name", None)
        if name:
            calls.append((name, dict(getattr(fc, "args", None) or {})))
    return calls


# ---------------------------------------------------------------------------
# THE PSEUDO-CALL NET (found live on a teacher's phone): the lite brain
# sometimes speaks its tool call as TEXT instead of using the native
# function-call channel — the teacher reads raw machine junk like
#   <call:default_api:save_intake{fields:{class_or_grade:Class 6-8,...}}>
# right in the chat bubble. The net: PARSE the pseudo-syntax out of the
# reply, APPLY what it meant (save_intake lands for real), and SCRUB every
# fragment from anything a human ever sees.
# ---------------------------------------------------------------------------

_PSEUDO_CALL_OPEN_RE = re.compile(r"<call:(?:default_api:)?([A-Za-z_][A-Za-z0-9_]*)\s*\{")
_PSEUDO_CALL_RESIDUE_RE = re.compile(r"</?call:[^>\n]{0,400}>?|</call>")


def _parse_pseudo_args(body: str) -> Dict[str, Any]:
    """Tolerant parser for the pseudo-JSON the model leaks — unquoted keys,
    unquoted values: `fields:{class:Class 6-8,subject:Math}`. Returns a dict
    of str values (nested `{...}` becomes a dict). Anything it cannot trust
    it simply keeps as text — the executor re-validates anyway."""
    body = (body or "").strip()
    if not body:
        return {}
    out: Dict[str, Any] = {}
    i, n = 0, len(body)
    while i < n:
        # next key
        colon = body.find(":", i)
        if colon < 0:
            break
        key = body[i:colon].strip().strip(",{}").strip()
        j = colon + 1
        while j < n and body[j] in " \t":
            j += 1
        if j >= n:
            break
        if body[j] == "{":
            depth, k = 1, j + 1
            while k < n and depth:
                if body[k] == "{":
                    depth += 1
                elif body[k] == "}":
                    depth -= 1
                k += 1
            raw = body[j + 1 : k - 1] if not depth else body[j + 1 : k]
            out[key] = _parse_pseudo_args(raw)
            i = k if not depth else n
        else:
            # raw value runs to the next top-level comma
            depth, k = 0, j
            while k < n:
                ch = body[k]
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    if depth == 0:
                        break
                    depth -= 1
                elif ch == "," and depth == 0:
                    break
                k += 1
            out[key] = body[j:k].strip().strip('"').strip()
            i = k + 1
    return {k: v for k, v in out.items() if k}


def _extract_pseudo_calls(text: str) -> List[Dict[str, Any]]:
    """Find every `<call:NAME{...}>` fragment in a reply. Returns dicts with
    the tool name, the parsed args (best effort), and the span to scrub."""
    found: List[Dict[str, Any]] = []
    if not text or "<call:" not in text:
        return found
    for m in _PSEUDO_CALL_OPEN_RE.finditer(text):
        name = m.group(1)
        start = m.start()
        body_start = m.end()  # just after '{'
        depth, k = 1, body_start
        while k < len(text) and depth:
            if text[k] == "{":
                depth += 1
            elif text[k] == "}":
                depth -= 1
            k += 1
        if depth:  # unbalanced — scrub to the end of the line at least
            end = min(len(text), text.find(">", body_start) + 1 or len(text))
            body = text[body_start:]
        else:
            end = k
            body = text[body_start : k - 1]
            # swallow the trailing '>' of `<call:...{...}>` if present
            if end < len(text) and text[end] == ">":
                end += 1
        args = _parse_pseudo_args(body) if name == TOOL_SAVE_INTAKE else {}
        found.append({"name": name, "args": args, "start": start, "end": end})
    return found


def _strip_pseudo_calls(text: Optional[str]) -> str:
    """Remove every `<call:...>` fragment (and residue) from a reply — the
    teacher never reads machine junk."""
    if not text or "<call:" not in text:
        return text or ""
    spans = [(c["start"], c["end"]) for c in _extract_pseudo_calls(text)]
    clean = text
    for start, end in sorted(spans, reverse=True):
        clean = clean[:start] + clean[end:]
    clean = _PSEUDO_CALL_RESIDUE_RE.sub(" ", clean)
    clean = re.sub(r"[ \t]{2,}", " ", clean)
    clean = re.sub(r"\n{3,}", "\n\n", clean)
    return clean.strip()


def _apply_recovered_pseudo_calls(text: str, state: Dict[str, Any]) -> None:
    """Land what the leaked pseudo-calls MEANT — today that is save_intake,
    the common leak — straight into the turn state, without a model
    round-trip (no function-response bookkeeping, no protocol risk)."""
    for c in _extract_pseudo_calls(text):
        if c["name"] == TOOL_SAVE_INTAKE and isinstance(c["args"], dict) and c["args"]:
            fields = c["args"].get("fields") if isinstance(c["args"].get("fields"), dict) else c["args"]
            if fields:
                _execute_tool(TOOL_SAVE_INTAKE, {"fields": fields}, state)


# ---------------------------------------------------------------------------
# agent turn — the public entry point
# ---------------------------------------------------------------------------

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
    doc_files: Optional[List[Dict[str, Any]]] = None,
    save_file: Optional[Any] = None,
    images: Optional[List[str]] = None,
    progress: Optional[Callable[[Dict[str, Any]], None]] = None,
    chat_model: Optional[str] = None,
    paper_model: Optional[str] = None,
    regenerate: bool = False,
    memory_index: Optional[List[Dict[str, Any]]] = None,
    template_base_html: str = "",
    template_base_id: str = "",
    teacher_context: str = "",
) -> Dict[str, Any]:
    """One teacher turn through the agentic loop (the de-skilled architect).

    `paper`/`document` are the session's current artifacts (legacy JSON paper
    or the live html document). `template_base_html` is the picked template's
    full HTML + `template_base_id` its id — the client sends the pick each
    turn (chatStore keeps it until the document lands), so the author engine
    starts from the teacher's chosen design.

    Returns {reply, paper|None, document, changed, intake, tool_events, meta}.
    """
    t0 = time.time()
    # THE TURN DEADLINE (#99, the production finding twice in one day): the
    # Vercel function carries a hard wall (maxDuration 300). A slow engine
    # hour used to spend that wall on silent retries and the function died
    # MID-TURN — the client saw the stream close with no terminal frame and
    # silently rolled the teacher's words back into the composer. Five
    # minutes of waiting, then NOTHING. The deadline now rules every budget
    # below (chat attempts, author stall wall, retry pauses): past it, the
    # turn completes with the honest failure story INSIDE the wall — an
    # error card the teacher can act on, never a silent death.
    turn_deadline = t0 + 282.0
    mode = mode if mode in _MODE_ADDENDUM or mode == "chat" else "chat"
    picked_chat_model = resolve_chat_model(chat_model)
    if picked_chat_model == "auto":
        # ONE STEADY BRAIN (user mandate, 2026-11-24): the chat loop rides
        # Flash-Lite + medium thinking on EVERY turn — the router no longer
        # escalates to a bigger chat engine when sources ride the turn; the
        # paper engine owns the attachments.
        chat_model_used, chat_thinking = smart_route_chat_model(
            user_text, history, files, images, image_data_url
        )
        _emit_progress(progress, {
            "type": "status",
            "phase": "engine",
            "message": (
                f"Chat: {chat_model_used} (thinking={chat_thinking}) — "
                + ("attachments ride the paper engine" if (files or images or image_data_url) else "plain talk")
            ),
        })
    else:
        chat_model_used = picked_chat_model
        chat_thinking = COMPOSER_THINKING
    paper_model_used = resolve_paper_model(paper_model)
    if paper_model_used == "auto":
        # THE PAPER ENGINE'S SMART ROUTE: vision work (photos, PDFs, an OCR
        # ask) rides the vision-strong brain — it has to READ the sheet to
        # rebuild its format and mine every key fact; plain text rides the
        # fast production author. Zero added latency, deterministic.
        paper_vision = bool(files or images or image_data_url) or bool(
            _OCR_ASK_RE.search(user_text or "")
        )
        paper_model_used = (
            PAPER_MODEL_VISION if paper_vision else PAPER_MODEL_PLAIN
        )
        _emit_progress(progress, {
            "type": "status",
            "phase": "engine",
            "message": (
                f"Paper engine: {paper_model_used} + code execution — "
                + ("reads the attachment with python eyes, thinks and writes in ONE stream" if paper_vision else "plain authoring")
            ),
        })
    _emit_progress(progress, {"type": "status", "phase": "thinking"})
    system = AGENT_SYSTEM_PROMPT + (_MODE_ADDENDUM.get(mode) or "")
    normalized_intake = _merge_intake(intake, None)
    # THE WHOLE-CONVERSATION EXTRACTION — computed once per turn: every past
    # teacher message + the saved intake are sources of already-given details
    # (user mandate: never re-ask what the teacher stated "in the earliest
    # msg"). The current turn's own words are merged on top at each use site.
    ctx_fields = _context_intake_fields(history, normalized_intake, user_text)
    # THE PINNED CONTEXT LAW (#8-a, the context-that-never-forgets mandate):
    # the session's ORIGINAL ask is read from the FULL history — never from
    # the recent-turn window — so iteration 12 still remembers message 1.
    # It pins (a) of every model call below; (b) the document and (c) the
    # blueprint pin ride via pinned_paper_context at the end of the block.
    _orig_ask = _session_original_ask(history, user_text)

    _genai, types = _ensure_sdk()
    tools = _build_tools(types)
    files_note = pdf_tools.describe_files(files or [])
    # THE DOC DOOR (user mandate: "add urdu docs like txt and other doc type
    # input support and processing"): attached .txt/.docx documents are
    # ALREADY text — the API extracted them (doc_text service); the FULL
    # extracted text rides this turn as source material. Typed documents
    # need no vision pass and no pdf skill — the words ARE the payload.
    docs_note = doc_text.describe_docs(doc_files or [])
    contents: Any = _build_user_content(paper, history, user_text, normalized_intake, document)
    # THE TEACHER CONTEXT (#71, inter-chat memory): the standing profile
    # (class, subjects, school, usual exam shape, recent topics, last paper)
    # rides THIS turn's contents — never the system prompt, which stays
    # byte-stable across turns (the #69 prompt-cache law). An empty profile
    # appends nothing: zero tokens, zero cache drift.
    if isinstance(contents, str) and teacher_context.strip():
        contents = contents + "\n\n" + teacher_context.strip()
    if files_note:
        contents = contents + "\n\n" + files_note
    if docs_note:
        contents = contents + "\n\n" + docs_note
    if regenerate:
        contents = contents + "\n\n" + _REGENERATE_NOTE
    # THE EXAM NET (#48, user mandate: "every paper should follow this
    # template whether it's just urdu or english or sindhi, do some changes
    # like L2R and number changes"): an exam-paper ask on a turn with no
    # design rides THE CANONICAL SOLVED-PAPER SEED — the variant picks
    # itself from the ask (Sindhi RTL + ۱۲۳ / Urdu RTL + ۱۲۳ / English LTR
    # + 123). The design seeds as v1 and the author round fills it as v2
    # (seed-then-edit — the honest lineage the uploaded-design picks ride).
    # The guided flow is DONE at this point: the design is already on
    # screen, the teacher's words carry the content. Photos never seed —
    # the photo's own format is the design (#47).
    if (
        not template_base_html
        and not regenerate
        and not image_data_url
        and not (images or [])
        and document is None
        and user_text
        and _exam_ask(user_text)
        and (
            _FLOW_CREATE_RE.search(user_text)
            or _EXAM_CREATE_VERB_RE.search(user_text)
        )
        and not _NO_TEMPLATE_PLEASE_RE.search(user_text)
    ):
        _seed_html, _seed_id = _canonical_exam_seed(user_text)
        if _seed_html:
            template_base_html = _seed_html
            template_base_id = _seed_id
            _emit_progress(progress, {
                "type": "status",
                "phase": "engine",
                "message": (
                    f"Exam net: the canonical solved-paper design ({_seed_id}) "
                    "rides this turn as the base"
                ),
            })
    if template_base_html:
        # THE BASE RIDES THE TURN (#46): the design is chosen — the model
        # must build, never re-open the shelf or the type question.
        contents = contents + "\n\n" + _TEMPLATE_BASE_NOTE

    # THE BOOK RADAR PREFETCH (#66): a book-ish ask resolves BEFORE the
    # model speaks — a cache hit is ~0ms (free), a fresh lookup rides the
    # guarded chain (PDF -> YouTube || past papers) with every step capped.
    # The digest rides THIS turn's contents: the model is FORMAT-AWARE from
    # the first token — no tool round trip, no repeated web price.
    _book_bundle: Optional[Dict[str, Any]] = None
    if (
        db is not None
        and user_text
        and _BOOK_ASK_RE.search(user_text)
        and _settings.SOURCE_SEARCH_ENABLED
    ):
        try:
            _book_bundle = bs.resolve_book_source(
                db, user_text[:400], institution_id=institution_id, progress=progress
            )
        except Exception:  # noqa: BLE001 — the radar never kills a turn
            _book_bundle = None
        if (
            _book_bundle
            and _book_bundle.get("status") == "ready"
            and _book_bundle.get("source_kind") != "none"
        ):
            contents = contents + "\n\n" + _BOOK_SOURCE_TURN_NOTE + bs.digest_for_prompt(_book_bundle, 1600)
        else:
            _book_bundle = None

    # THE PREDICTOR PREFETCH (#79, user mandate: "make it research forums,
    # youtube coaches, and predicted latest paper of this subject ... don't
    # hallucinate ... so know the date also"): an exam-flavored turn with no
    # book source rides the guess-paper research BEFORE the model speaks —
    # forums + YouTube coaches + the predicted latest paper for the CURRENT
    # year (the date the model itself carries). The FIRST paper turn and the
    # CONTENT follow-ups ("chapter 1 to 4, predicted mcqs") both ride it;
    # the pred:: cache makes every repeat instant and free.
    _prediction_bundle: Optional[Dict[str, Any]] = None
    # THE MANDATORY RESEARCH (user mandate, 2026-11-27: "add certain and
    # mandatory web search ... usually search the web for youtube videos of
    # the required subject book past papers and current year model papers.
    # don't invent scheme out of air or don't invent contents out of thin
    # air everything required is grounding from web"): the research walk no
    # longer fires on THIS turn's words alone — it fires on the session's
    # PAPER LINEAGE (the brief below), so a follow-up turn ("make it
    # unsolved", "change the marks") re-rides the research too. The old
    # flag skip is dead: the pred:: cache (memory -> DB) makes an
    # already-researched ask ~0ms free, and the #99 wire_down law stores
    # NOTHING on weather — a retry is precisely the turn that MUST
    # re-attempt the search.
    # THE PAPER BRIEF (#101, moved up): a follow-up paper turn carries the
    # VARIANT, not the topics — the topics live in the session's ORIGINAL
    # exam ask. Walk the history backwards for the latest teacher message
    # that names an exam paper and join it under the current words. Computed
    # HERE (before the research gate) so the mandatory research reads the
    # full lineage, not just this turn's words.
    _paper_brief = (user_text or "").strip()
    if history:
        for _m in reversed(history):
            if not isinstance(_m, dict) or _m.get("role") != "teacher":
                continue
            _t = str(_m.get("text") or "").strip()
            if _t and _exam_ask(_t) and _t != _paper_brief:
                _paper_brief = f"{_t}\n{_paper_brief}".strip()
                break
    # THE PINNED BRIEF FALLBACK (#8-a): when the recent-history walk found
    # no exam ask (the original one already scrolled past any window), the
    # PINNED original ask feeds the brief — the section briefs keep the
    # session's TOPICS no matter how long the chat grew.
    if not _exam_ask(_paper_brief) and _orig_ask and _exam_ask(_orig_ask):
        _paper_brief = f"{_orig_ask}\n{_paper_brief}".strip()
    if (
        db is not None
        and _paper_brief
        and not _book_bundle
        and _settings.SOURCE_SEARCH_ENABLED
    ):
        try:
            _prediction_bundle = bs.resolve_book_source(
                db,
                _prediction_query(_paper_brief, normalized_intake),
                institution_id=institution_id,
                progress=progress,
                mode="prediction",
            )
        except Exception:  # noqa: BLE001 — the predictor never kills a turn
            _prediction_bundle = None
        if (
            _prediction_bundle
            and _prediction_bundle.get("status") == "ready"
            and _prediction_bundle.get("source_kind") != "none"
        ):
            contents = contents + "\n\n" + _PREDICTION_TURN_NOTE + bs.digest_for_prompt(_prediction_bundle, 1600)
        else:
            _prediction_bundle = None
            # THE HONEST WIRE (#99): research ran and came back empty — say
            # WHY on the rail when it was the wire (quota/transport, the #94
            # prod finding), never a silent skip the teacher reads as
            # "Quill ignored my research ask". The MANDATORY-RESEARCH law
            # makes the honesty louder: the paper that lands without its
            # research must SAY so, never pretend the web had nothing.
            if _settings.SOURCE_SEARCH_ENABLED and bs.wire_down():
                _emit_progress(progress, {
                    "type": "status", "phase": "engine",
                    "message": (
                        "Web research ki wire is waqt masroof hai — board pattern "
                        "memory se paper ban raha hai"
                    ),
                })

    # THE RESEARCH-FIRST SECTIONS (#8-a, user mandate verbatim: "remove the
    # section pre coded system instead let it explore the web search"): the
    # board's ACTUAL pattern is researched BEFORE any blueprint is built —
    # the coded tier table is the FALLBACK now, never the primary. For BSEK
    # the mandatory #104 wave (moved UP, so its findings can shape the
    # blueprint itself) runs first and its fetched text is parsed for
    # section structure (no double fetch — the SAME bresearch:: cache); for
    # every other board the generic pattern wave (search probes + the
    # past-paper fetcher, its own bresearch::pattern:: key) rides. Parsed
    # facts REPLACE the coded sections in resolve_blueprint; an honest empty
    # (network dead, nothing parseable) falls back to the coded tiers.
    _pattern_research: Optional[Dict[str, Any]] = None
    _bsek_research_bundle: Optional[Dict[str, Any]] = None
    if db is not None and _paper_brief and _exam_ask(_paper_brief) and _settings.SOURCE_SEARCH_ENABLED:
        _det_board, _det_board_label = pb.detect_board(_paper_brief, normalized_intake)
        _det_class = pb.detect_class(_paper_brief, normalized_intake)
        _det_subject = " ".join(
            [w for w in str((normalized_intake or {}).get("subject_name") or "").split() if w]
            + [w for w in (_paper_brief or "").strip().split()[:6] if w]
        ).strip()
        if _det_board == "bsek":
            # THE MANDATORY BSEK RESEARCH (#104), moved BEFORE the blueprint:
            # the four-probe wave's fetched text is the pattern source AND
            # the grounding source — one wave, one cache, two jobs.
            try:
                _bsek_research_bundle = _bsek_mandatory_research(
                    db,
                    {
                        "board_key": "bsek",
                        "class_num": _det_class,
                    },
                    normalized_intake, user_text,
                    progress=progress, institution_id=institution_id,
                )
            except Exception:  # noqa: BLE001 — research never kills a paper turn
                _bsek_research_bundle = None
            if _bsek_research_bundle is not None:
                try:
                    _pat_text = (
                        str(_bsek_research_bundle.get("content_text") or "")
                        + "\n" + "\n".join(
                            str((m or {}).get("excerpt") or "")
                            for m in (_bsek_research_bundle.get("material") or [])
                        )
                    )
                    _pat_parsed = pb.parse_pattern_sections(_pat_text)
                except Exception:  # noqa: BLE001 — a parse never kills the turn
                    _pat_parsed = None
                # THE MODEL-ASSISTED SCHEME EXTRACTION (the 2026-11-28
                # rigid-scheme mandate: "copy scheme from youtube videos,
                # blogs, forums, coaching sites, pdfs"): when the regex
                # parser honestly found nothing, ONE small high-thinking
                # lite call re-reads the SAME research text with a
                # conservative JSON-only brief — the coach-video summaries
                # and forum posts the regexes never knew can still teach
                # the real scheme. Validation stays strict (stated numbers
                # only, arithmetic closes); a failed pass leaves the coded
                # fallback riding and the FALLBACK PLAN note says so.
                if not _pat_parsed:
                    _det_board_label2 = dict((b[0], b[2]) for b in pb._BOARDS).get("bsek", "BSEK Karachi (Sindh)")
                    _extract_chain = _EngineChain(paper_model_used, prefer="gemini-3.5-flash-lite")

                    def _scheme_model_call(sys_p: str, user_p: str) -> str:
                        def _one(client: Any) -> str:
                            return _section_model_call(
                                client, types, _extract_chain.current, sys_p, user_p,
                            )
                        return run_with_visible_retry(
                            lambda: _rotating(_get_or_build_client, _one, pass_key=True),
                            announce=_chain_announce(progress, _extract_chain),
                            attempts=min(2, len(_extract_chain.models)),
                            pause=lambda s: None,
                        )

                    try:
                        _pat_parsed = pb.extract_scheme_with_model(
                            _pat_text if _pat_text.strip() else "",
                            str((normalized_intake or {}).get("subject_name") or ""),
                            _det_board_label2, _det_class,
                            _scheme_model_call,
                        )
                        if _pat_parsed:
                            _emit_progress(progress, {
                                "type": "status", "phase": "engine",
                                "message": (
                                    "Board ka asli scheme research text se nikal liya "
                                    f"({len(_pat_parsed.get('sections') or [])} sections) — "
                                    "abhi isi pattern par paper banega"
                                ),
                            })
                    except Exception:  # noqa: BLE001 — the extractor never kills the turn
                        _pat_parsed = None
                if _pat_parsed:
                    _pattern_research = {
                        "source_kind": "pattern_research",
                        "status": "ready",
                        "title": str(_bsek_research_bundle.get("title") or "BSEK research"),
                        "pattern": _pat_parsed,
                    }
        else:
            try:
                _pattern_research = pb.research_board_pattern(
                    db, _det_board, _det_board_label, _det_class, _det_subject,
                    institution_id=institution_id, progress=progress,
                )
            except Exception:  # noqa: BLE001 — research never kills a paper turn
                _pattern_research = None

    # THE ATTACHMENT PATTERN (2026-12, user mandate: "maybe the memory also
    # has something to do with the format. find out" — found: the past-
    # context cache, the teacher-context digest AND the pinned blueprint all
    # out-voted the teacher's own attached model paper). When the turn
    # carries an attached file whose text IS a model/sample paper, its
    # question-group shape is parsed HERE — conservative, stated numbers
    # only, arithmetic must close — and rides resolve_blueprint as the
    # format's highest authority. The honest event fires ONLY on a real
    # parse; a file that is not a paper says nothing (no fake chips).
    _attach_pattern: Optional[Dict[str, Any]] = None
    _attach_probe = "\n".join(
        t
        for t in (
            "\n".join(
                str((d or {}).get("text") or "")
                for d in (doc_files or [])
                if isinstance(d, dict)
            )[:40000],
            (pdf_tools.describe_files(files or []) or "")[:6000],
        )
        if t and t.strip()
    )
    if _attach_probe.strip() and _paper_brief and _exam_ask(_paper_brief):
        try:
            _attach_pattern = pb.parse_attachment_pattern(_attach_probe)
        except Exception:  # noqa: BLE001 — a sick parse never kills the turn
            _attach_pattern = None
        if _attach_pattern:
            _att_secs = _attach_pattern.get("sections") or []
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    "Aap ke attach kiye paper ka format parh liya — "
                    f"{len(_att_secs)} hisse, "
                    f"{_attach_pattern.get('total')} marks — isi shape par banega"
                ),
            })
            # (the honest tool event rides AFTER the state dict exists —
            # see the post-state append below)
        else:
            # THE HONEST UNPARSE (the "didn't read" silence kill): a read
            # file whose shape the parser could not close STILL says so —
            # the teacher learns their file WAS read (its text rides the
            # writer regardless) instead of staring at a silent turn.
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    "Aap ki file poori parh li gayi — is ka paper pattern "
                    "code se parse nahi hua, lekin file ka asal text likhai "
                    "(sections) me poora istemal hoga"
                ),
            })

    # THE PAPER BLUEPRINT + THE PAST-CONTEXT CACHE (#99, user mandate: "it's
    # not properly planning, doing calculations, didn't researched that how
    # the model paper looks etc etc so fix it. have a past context cache"):
    # every exam ask rides a DETERMINISTIC plan — sections, question counts
    # and the marks arithmetic are computed in code (never re-derived in the
    # model's thinking), cached per (board, class, subject-family) in the
    # SAME SourceCache store as the book radar, so the FIRST teacher's plan —
    # enriched with whatever the research wire taught — is every later turn's
    # instant context. Zero network required: the offline board pattern
    # carries the turn even when research is dark. THE LINEAGE LAW: a
    # follow-up variant turn ("make it unsolved") builds on the SAME brief
    # the research rode — the blueprint gate reads the lineage too.
    # THE RESEARCH-FIRST ORDER (#8-a): `pattern_research` (parsed above) is
    # applied to every fresh build BEFORE the coded tiers could matter.
    # THE RESOLVE-ASK WIDENING (2026-12): the resolver used to see ONLY the
    # current turn's typed words (user_text[:400]) — an attached model paper
    # and the accumulated brief were invisible to board/class/family/total
    # detection. Now the ask rides the accumulated brief and a bounded slice
    # of the attachment text, so "اسلامیات لازمی … کل نمبر: ۷۵" inside the
    # file resolves the plan the words alone never could.
    _blueprint: Optional[Dict[str, Any]] = None
    _blueprint_note_text = ""
    if _paper_brief and _exam_ask(_paper_brief):
        try:
            _resolve_ask = "\n".join(
                t
                for t in (
                    (user_text or "")[:400],
                    (_paper_brief or "")[:400],
                    # THE WHOLE-FILE LAW (2026-12): the resolver's slice was
                    # 1200 chars — the REAL specimen's question groups start
                    # past it, so the attachment authority (the ladder's
                    # top) never engaged and the generic coded tier built
                    # the wrong shape. The resolver is PURE CODE (regex
                    # detect + arithmetic) — no model, no token cost — so
                    # it can afford the whole 40k probe.
                    (_attach_probe or "")[:40000],
                )
                if t and t.strip()
            )
            _blueprint = pb.resolve_blueprint(
                db, _resolve_ask, normalized_intake,
                institution_id=institution_id,
                research_bundle=_prediction_bundle,
                pattern_research=_pattern_research,
                attachment_pattern=_attach_pattern,
            )
        except Exception:  # noqa: BLE001 — the blueprint never kills a turn
            _blueprint = None
        if _blueprint is not None:
            _blueprint_note_text = pb.blueprint_note(_blueprint)
            contents = contents + "\n\n" + _blueprint_note_text
            _emit_progress(progress, {
                "type": "status", "phase": "engine",
                "message": (
                    "Board pattern tayyar hai — Section A/B/C ka plan aur marks "
                    "hisaab code se ho chuka"
                    + (
                        " (research-first: web ke asli pattern se)"
                        if _pattern_research and _pattern_research.get("pattern")
                        else (
                            " (web research bhi shamil hai)"
                            if _prediction_bundle
                            else " (memory se — repeat asks ab instant hain)"
                        )
                    )
                ),
            })

    if _bsek_research_bundle is not None:
        _bsek_facts = _bsek_research_facts(_bsek_research_bundle)
        if _bsek_facts:
            if _blueprint is not None:
                # the blueprint's research note refreshes (and rides the
                # state dict the sectioned round reads), the chat contents
                # get the same facts — both brains ground on the wave.
                _blueprint["research_note"] = (
                    (_blueprint.get("research_note") + " | " if _blueprint.get("research_note") else "")
                    + _bsek_facts
                )
                _blueprint_note_text = pb.blueprint_note(_blueprint)
            contents = contents + "\n\n" + (
                "BSEK LIVE RESEARCH (the pre-research wave ran before any "
                "question is written — ground the question shapes and "
                "topics in these sources; never invent beyond them): "
                + _bsek_facts
            )

    # THE PINNED CONTEXT BLOCK (#8-a): appended AFTER the blueprint resolved
    # so the pin carries (a) the original ask, (b) the current document and
    # (c) the SAME blueprint this turn resolved — ahead of the recent-turn
    # window, on the chat brain's contents (which ride the author calls too).
    _pin_state = {
        "_original_ask": _orig_ask,
        "paper": paper,
        "document": document,
        "_blueprint_note": _blueprint_note_text,
    }
    _pin_block = pinned_paper_context(_pin_state)
    if _pin_block and isinstance(contents, str):
        contents = contents + "\n\n" + _pin_block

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
        img_parts: List[Any] = [
            types.Part.from_bytes(data=b, mime_type=m)
            for b, m in (_decode_data_url(u) for u in image_urls)
        ]
        contents = [*img_parts, contents + "\n\n" + _IMAGE_TURN_NOTE]
        image_processed = True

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

    # THE PAPER BRIEF rides from ABOVE (moved before the mandatory research
    # gate — #101's lineage logic, unchanged in behavior).

    state: Dict[str, Any] = {
        "intake": normalized_intake,
        "paper": None,
        "document": None,
        "session_paper": paper,
        "session_document": document,
        "_db": db,
        "_institution_id": institution_id,
        "_turn_deadline": turn_deadline,
        "files": files or [],
        # THE DOC DOOR'S STATE RIDE (2026-12, the "attachments not read"
        # verdict): the typed .txt/.docx documents ride the state dict too —
        # the sectioned paper round reads their FULL extracted text as
        # source material for every section brief, instead of the old
        # behavior where an attachment EXCLUDED the paper from the good
        # pipeline entirely.
        "doc_files": doc_files or [],
        "_save_file": save_file,
        "_progress": progress,
        "_images": image_urls,
        "_mode": mode,
        "_image_processed": image_processed,
        "tool_events": [],
        "_author_candidate": None,
        "_author_blocked": None,
        # The picked template rides the turn (client-supplied) so the author
        # engine starts from the teacher's chosen design.
        "_template_base_html": template_base_html or "",
        "_template_base_id": template_base_id or "",
        "_memory_index": _sanitize_memory_index(memory_index),
        # THE BOOK RADAR (#66): the resolved web sources riding this turn.
        "book_sources": [],
        # THE PAPER BLUEPRINT (#99): the code-computed plan riding the
        # author instruction (None when this turn is not an exam ask).
        "_blueprint_note": _blueprint_note_text,
        # THE SECTIONED AUTHOR'S SPEC (#100): the blueprint dict itself (the
        # note is for prompts; the dict drives the sectioned round).
        "_blueprint": _blueprint,
        # THE PAPER BRIEF (#101, the topic-drift fix): the session's
        # accumulated paper ask — the original exam ask from the history
        # (which carries the teacher's TOPICS) joined with the current
        # turn's words (which carry the VARIANT: "make it unsolved"). A
        # follow-up turn's section briefs ride BOTH — the questions stay on
        # the teacher's syllabus instead of drifting off-paper.
        "_paper_brief": _paper_brief,
        # THE PINNED CONTEXT LAW (#8-a): the session's ORIGINAL ask — every
        # document-editing model call reads it via pinned_paper_context so
        # the paper's origin never falls out of any turn window.
        "_original_ask": _orig_ask,
        # THE ZERO-LATIN VALIDATOR'S LOG SLOT (#8-a): the sectioned round
        # records its latin_check here; the author candidate stamps it onto
        # the landed artifact's metadata.
        "_latin_check": None,
    }
    # THE HONEST ATTACHMENT-FORMAT EVENT (2026-12, the execution-list law):
    # fires ONLY when the teacher's file actually parsed as a paper — the
    # bar shows the real parts and the real total; no parse, no chip.
    if _attach_pattern is not None:
        state["tool_events"].append({
            "type": "attachment_format",
            "ok": True,
            "label": "attachment format parsed",
            "sections": len(_attach_pattern.get("sections") or []),
            "total": int(_attach_pattern.get("total") or 0),
            "source_origin": "attachment",
        })
    if _book_bundle is not None:
        state["book_sources"] = [_book_bundle]
        state["tool_events"].append({
            "type": "source_found", "found": True,
            "kind": _book_bundle.get("source_kind"),
            "title": str(_book_bundle.get("title") or "")[:120],
            "cached": _book_bundle.get("cache_state") in ("hit_memory", "hit_db"),
            "url": _book_bundle.get("primary_url"),
            "source_origin": "prefetch",
        })
    if _prediction_bundle is not None:
        # THE PREDICTOR'S CHIP (#79): the honest radar story on the rail, and
        # the digest rides state["book_sources"] so the AUTHOR engine reads
        # it too (the author never saw the chat — the instruction carries it).
        state["book_sources"].append(_prediction_bundle)
        state["tool_events"].append({
            "type": "source_found", "found": True,
            "kind": _prediction_bundle.get("source_kind"),
            "title": str(_prediction_bundle.get("title") or "")[:120],
            "cached": _prediction_bundle.get("cache_state") in ("hit_memory", "hit_db"),
            "url": _prediction_bundle.get("primary_url"),
            "source_origin": "predictor",
        })
    if _bsek_research_bundle is not None and _bsek_research_bundle.get("status") == "ready":
        # THE BSEK RESEARCH CHIP (#104): the mandatory pre-research wave's
        # bundle joins state["book_sources"] — bs.author_note() digests it
        # into EVERY section prompt's research_note (the plumbing the
        # sectioned round already reads), and the tool event shows the
        # teacher the research was real.
        state["book_sources"].append(_bsek_research_bundle)
        state["tool_events"].append({
            "type": "source_found", "found": True,
            "kind": "bsek_research",
            "title": str(_bsek_research_bundle.get("title") or "")[:120],
            "cached": _bsek_research_bundle.get("cache_state") in ("hit_memory", "hit_db"),
            "url": _bsek_research_bundle.get("primary_url"),
            "source_origin": "bsek-research",
        })
        # THE HONEST RESEARCH-RAN EVENT (2026-12, user mandate: "if it really
        # did it than show it, if not than don't show it"): the REAL numbers
        # the wave produced — the queries that left, the sources found, the
        # pages actually READ and their character count. Zero embellishment:
        # when zero pages were readable, the event says exactly that.
        state["tool_events"].append({
            "type": "research_ran",
            "ok": bool(_bsek_research_bundle.get("pages_read")),
            "label": "board pattern research (web)",
            "queries": [
                str(q)[:120] for q in (_bsek_research_bundle.get("queries") or [])[:6]
            ],
            "sources_found": len(_bsek_research_bundle.get("material") or []),
            "pages_read": int(_bsek_research_bundle.get("pages_read") or 0),
            "chars_read": int(_bsek_research_bundle.get("chars_read") or 0),
            "cached": _bsek_research_bundle.get("cache_state") in ("hit_memory", "hit_db"),
            "source_origin": "bsek-research",
        })
        # THE CITATIONS BAR (user mandate, 2026-11-28): the wave's source
        # list rides too — the research bar renders every probe's real
        # links, not just the primary one.
        _wave_sources = [
            {
                "title": str((m or {}).get("title") or "")[:160],
                "url": str((m or {}).get("url") or "")[:300],
            }
            for m in (_bsek_research_bundle.get("material") or [])[:8]
            if isinstance(m, dict) and (m.get("url") or m.get("title"))
        ]
        if _wave_sources:
            state["tool_events"].append({
                "type": "web_searched",
                "query": f"BSEK board pattern research: {str(_bsek_research_bundle.get('title') or '')[:80]}",
                "ok": True, "count": len(_wave_sources),
                "source_origin": "bsek-research",
                "results": _wave_sources,
            })
    elif _bsek_research_bundle is not None:
        # THE HONEST NEGATIVE (user mandate, 2026-12: a turn whose research
        # did NOT answer must SAY so — never a silent skip the teacher reads
        # as "Quill ignored my research ask"): the wave ran and returned
        # honestly empty (wire down, or the web answered with nothing).
        state["tool_events"].append({
            "type": "research_ran",
            "ok": False,
            "label": "board pattern research (web)",
            "queries": [
                str(q)[:120] for q in (_bsek_research_bundle.get("queries") or [])[:6]
            ],
            "sources_found": 0,
            "pages_read": 0,
            "chars_read": 0,
            "why": str(_bsek_research_bundle.get("format_notes") or "")[:140],
            "source_origin": "bsek-research",
        })
    # THE CODE-RUNS BAR EVENT (user mandate: "make the seperate bar to see
    # citations and code executions"): the blueprint's MANDATORY Python
    # verification (resolve_blueprint -> verify_blueprint_code -> a real
    # sandbox subprocess asserting marks == attempt x per) rides the tool
    # events with its own verdict — the bar shows the arithmetic was
    # PROVEN, never claimed.
    if _blueprint is not None and _blueprint.get("code_verified") is not None:
        state["tool_events"].append({
            "type": "code_executed",
            "ok": bool(_blueprint.get("code_verified")),
            "label": "blueprint marks verify (python)",
            "detail": (
                "section arithmetic "
                + " + ".join(
                    f"{s.get('name')}: {s.get('question_count')}x{s.get('per_question_marks')}"
                    for s in (_blueprint.get("sections") or [])[:4]
                )
                + f" = {_blueprint.get('total_marks')}"
            )[:160],
            "log": str(_blueprint.get("verification_log") or "")[:400],
            "source_origin": "sandbox",
        })
    # THE SEED-THEN-EDIT REPLICA (#47, user mandate: "quill is not completely
    # able to duplicate or replicate the design of the attached or given
    # template"): a USER TEMPLATE pick rides the DIGITIZED design — that is
    # a document, not a suggestion. It seeds the artifact as v1 and the
    # author round runs as an EDIT (content swap) on the EXACT structure:
    # the edit contract preserves everything the words don't change, the
    # crop guard carries the letterhead/stamps, and the teacher sees the
    # honest lineage (v1 the design, v2 their content).
    if (
        template_base_html
        and (
            str(template_base_id or "").startswith("user:")
            or str(template_base_id or "").startswith("tpl_exam_solved_")
        )
        and state.get("document") is None
        and state.get("session_document") is None
    ):
        _seed_is_user = str(template_base_id or "").startswith("user:")
        state["document"] = arch.new_document_artifact(
            "doc_1",
            template_base_html,
            template=template_base_id or "",
            note=(
                "your uploaded design — the base (v1)"
                if _seed_is_user
                else "the exam design — the base (v1)"
            ),
            origin="user-template" if _seed_is_user else "exam-template",
        )
    function_call_count = 0
    reply: Optional[str] = None

    # THE CHANGE-INTENT ANCHOR (#101, the third live catch — the user's
    # screenshot: "make me a islamiat paper for 2026 …" answered "Ho gaya —
    # Islamiat ka paper tayyar hai, niche check karein!" with NO paper below
    # and NO event of any kind). The flag that arms the turn-end
    # false-success net used to be set ONLY inside the agent loop at the
    # author-call resolution (6638 pre-rename) — but a zero-tool-call turn
    # BREAKS the loop before that line ever runs, so the net stayed unarmed
    # and the raw model prose shipped as the truth. The anchor is now set
    # BEFORE the loop: when the teacher's own words ask for a document, the
    # turn carries change intent from birth, whether or not the brain ever
    # calls the author. (A create intent with no landing is exactly what the
    # CREATE-ASK NET below converts into a real deterministic author round.)
    state["_author_requested"] = bool(
        user_text
        and (
            _FLOW_CREATE_RE.search(user_text)
            or (
                _exam_ask(user_text)
                and _EXAM_CREATE_VERB_RE.search(user_text)
            )
        )
    )

    # THE LIVE ANSWER (user mandate, 2026-11-15): the reply text streams to
    # the wire token-by-token ({"type":"token"} events) through the same
    # progress sink as the skills — the teacher reads the words AS the model
    # writes them, never after the whole turn lands. Each agent-loop step
    # resets the live draft (a step's preamble is not the final reply).
    def _on_token(delta: str) -> None:
        if delta:
            _emit_progress(progress, {"type": "token", "text": delta})

    # THE LIVE THINKING (#58, user mandate: "stream every thinking block"):
    # every thought delta the model reports rides the wire as a thinking
    # event — the chat renders Quill's live thinking strip from it. The
    # reset flag opens a fresh thinking block per agent-loop step.
    def _on_thought(delta: str) -> None:
        if delta:
            _emit_progress(progress, {"type": "thinking", "text": delta})

    # THE EPOCH GATE (#58): a wall-guarded attempt's worker thread can
    # outlive its attempt (the SDK stream waking after the stall) — its
    # late tokens/thoughts must NEVER pollute the next attempt's draft.
    # Every attempt takes a fresh epoch; stale-epoch callbacks drop deltas.
    _gen_epoch = {"i": 0}

    def _scoped_callbacks() -> Tuple[Callable[[str], None], Callable[[str], None]]:
        epoch = _gen_epoch["i"] + 1
        _gen_epoch["i"] = epoch

        def tok(delta: str) -> None:
            if delta and _gen_epoch["i"] == epoch:
                _on_token(delta)

        def thought(delta: str) -> None:
            if delta and _gen_epoch["i"] == epoch:
                _on_thought(delta)

        return tok, thought

    streaming = callable(progress)

    # THE TURN PREFIX CACHE (user mandate, 2026-11-17: "cache the prompt of
    # user and the sindhi article"): on turns that carry sources (photos,
    # files) or a long conversation, the heavy first user turn — the
    # teacher's words AND the article photos — is byte-identical across
    # every agent-loop step, so from step 2 on it is served from a per-key
    # context cache and each step pays only the conversation DELTA (the
    # cached tokens bill at a fraction of inline input). Step 1 stays
    # inline: nothing to reuse yet, and the first token must not wait on a
    # cache-create round trip. Plain short talk (no sources, short
    # history) skips the bookkeeping honestly. The cache NEVER kills a
    # turn: any cached-call failure retries once uncached before the
    # normal pool walk / visible retry takes over.
    _TURN_CACHE_TTL_SECONDS = 900  # one turn's lifetime; storage cost ~zero
    prefix_cache_eligible = bool(image_urls) or bool(files_note) or len(history) >= 6

    def _turn_prefix_cache(client: Any, api_key: str, model: Optional[str] = None) -> Optional[str]:
        """Per-key create-once cache of [system + tools + contents[0]] —
        returns the cache name, or None (step 1 / plain talk / API refused:
        the uncached path always exists). `model` rides in because caches
        are model-bound: a chain hop to another engine cannot reuse the
        sick engine's cache."""
        if not prefix_cache_eligible or not api_key or len(contents) < 2:
            return None  # step 1 (or plain talk): nothing to reuse yet
        try:
            return get_or_create_context_cache(
                client, api_key, model or chat_model_used, system, tools,
                contents=[contents[0]], ttl_seconds=_TURN_CACHE_TTL_SECONDS,
            )
        except Exception:  # noqa: BLE001 — the cache never kills a turn
            return None

    for _step in range(AGENT_MAX_STEPS):
        if streaming:
            _emit_progress(progress, {"type": "token", "reset": True})

        # THE ENGINE CHAIN (#58): this step's brain rides the routed/picked
        # model first; every retryable failure hands the next attempt to the
        # next chain engine (announced — "Engine 3.5-flash→3.7-flash"). The
        # chain rebuilds per step so each step starts on the routed model.
        chat_chain = _EngineChain(chat_model_used)

        # THE TURN HEARTBEAT (#58): the silent window before the model's
        # first output ran up to 300s with ZERO bytes on the wire — proxies
        # cut the connection and the teacher got a NET card instead of a
        # turn. A daemon ticker emits a self-replacing status heartbeat
        # every 6s until the call returns, so the stream visibly breathes
        # and the transport never goes quiet long enough to die.
        _hb_stop = _start_turn_heartbeat(progress, "Quill soch raha hai")

        def _gen_attempt(client: Any, api_key: Optional[str] = None, _step: int = _step) -> Any:
            tok, thought = _scoped_callbacks()
            cached = _turn_prefix_cache(client, api_key or "", chat_chain.current)
            try:
                return _agent_generate(
                    client, types, contents, system, tools, model=chat_chain.current,
                    thinking_level=chat_thinking,
                    on_token=tok if streaming else None,
                    cached_name=cached,
                    on_thought=thought,
                    has_images=bool(image_urls),
                )
            except Exception:
                if cached is None:
                    raise
                # THE CACHE NEVER KILLS A TURN: one honest uncached retry
                # (the live draft resets first so no token is duplicated),
                # then the pool walk / visible retry takes over as usual.
                if streaming:
                    _emit_progress(progress, {"type": "token", "reset": True})
                tok2, thought2 = _scoped_callbacks()
                return _agent_generate(
                    client, types, contents, system, tools, model=chat_chain.current,
                    thinking_level=chat_thinking,
                    on_token=tok2 if streaming else None,
                    cached_name=None,
                    on_thought=thought2,
                    has_images=bool(image_urls),
                )

        try:
            # THE WALL GUARD (#58): one attempt may never eat the turn — a
            # stalled (hung) engine is killed at its budget and the chain
            # hops to the next engine, announced. Budgets: 75s plain talk /
            # 120s with sources (photos/PDFs think longer before first
            # token) — three bounded attempts always fit the 300s window.
            # THE TURN DEADLINE (#99) shrinks the budget near the wall and
            # the deadline-aware pause stops burning backoff seconds past
            # it, so the turn ALWAYS lands its honest ending inside the
            # function's wall instead of dying mid-flight.
            _chat_budget = min(
                (
                    _CHAT_ATTEMPT_BUDGET_SOURCES_S
                    if (image_urls or files_note)
                    else _CHAT_ATTEMPT_BUDGET_PLAIN_S
                ),
                max(15.0, turn_deadline - time.time()),
            )
            response = run_with_visible_retry(
                lambda: _rotating(
                    _get_or_build_client,
                    lambda client, api_key=None: _run_with_wall_guard(
                        lambda: _gen_attempt(client, api_key), _chat_budget
                    ),
                    pass_key=True,
                ),
                announce=_chain_announce(progress, chat_chain),
                pause=lambda s: None if (turn_deadline - time.time()) < 8.0 else time.sleep(s),
            )
        finally:
            if _hb_stop is not None:
                _hb_stop.set()
        # the chat brain's FINAL engine rides the reply's honesty line
        chat_model_used = chat_chain.current
        calls = _extract_function_calls(response)

        # THE PSEUDO-CALL NET (see the net's header comment): whatever the
        # model leaked as text gets landed (save_intake) and scrubbed, so
        # the teacher only ever sees clean words.
        raw_text = getattr(response, "text", "") or ""
        if "<call:" in raw_text:
            _apply_recovered_pseudo_calls(raw_text, state)
        clean_text = _strip_pseudo_calls(raw_text)

        # THE LIBRARY NET (found live in production, twice): the lite model
        # answers "show the paper I made 1 year ago" with open_camera — the
        # old habit. When the teacher's words plainly ask to SEE a paper they
        # made before, the device library is on this turn, no photo arrived,
        # and the model neither called recall_paper, the LIBRARY runs
        # DETERMINISTICALLY: the camera call is dropped, recall_paper is
        # injected, and the card lands on the teacher's screen.
        if (
            state.get("_memory_index") is not None
            and not image_processed
            and user_text
            and _library_ask_words(user_text)
            and not any(n == TOOL_RECALL_PAPER for n, _ in calls)
            and not any(n == TOOL_AUTHOR_DOCUMENT for n, _ in calls)
            and not any(e.get("type") == "recalled" for e in state["tool_events"])
        ):
            kept = [(n, a) for n, a in calls if n != TOOL_OPEN_CAMERA]
            kept.append((TOOL_RECALL_PAPER, {"query": user_text[:300]}))
            calls = kept
            state["_recall_inferred"] = True

        # THE PHOTO REPLICA NET (#47, user mandate: "quill is not completely
        # able to duplicate or replicate the design of the attached template"): a
        # photo rode the turn AND the words plainly ask to copy/duplicate ITS
        # design ("copy this", "same format", "isi tarah", "exact copy") —
        # the author-with-vision guess RE-IMAGINES the design (new letterhead,
        # dropped stamps, re-flowed tables): the frustration. The EXACT-COPY
        # pipeline runs DETERMINISTICALLY: the digitizer lands the faithful
        # copy as the document (v1), and content swaps then ride ordinary
        # edits. Author/batch calls are replaced on such a turn — the copy
        # ask belongs to the digitizer, every time.
        if (
            image_processed
            and user_text
            and _PHOTO_COPY_RE.search(user_text)
            and not any(
                n in (TOOL_DIGITIZE, TOOL_RUN_BATCH) for n, _ in calls
            )
            and not any(
                e.get("type")
                in ("document_created", "document_edited", "digitized")
                for e in state["tool_events"]
            )
        ):
            calls = [(TOOL_DIGITIZE, {"note": user_text[:200]})]
            state["_photo_replica_inferred"] = True

        # THE FLOW NET (the strict UX mandate, deterministic): a NEW document
        # was asked for, no template has been picked since the last artifact,
        # and the model neither called author_document nor spoke the
        # <guided_onboarding> block — the GUIDED ONBOARDING opens
        # DETERMINISTICALLY (carousel + the at-most-7 question form from the
        # server-owned sets) even if the model never spoke the protocol. The
        # flow cannot be skipped.
        if (
            not regenerate
            and not image_processed
            and user_text
            and _FLOW_CREATE_RE.search(user_text)
            and _template_selected_since_last_artifact(list(history) + [
                {"role": "teacher", "text": user_text, "meta": {}}
            ]) is None
            and not any(
                e.get("type") in ("templates_shown", "onboarding_shown")
                for e in state["tool_events"]
            )
            and not any(n == TOOL_AUTHOR_DOCUMENT for n, _ in calls)
            and _current_artifact(state)[0] is None
            # THE DESIGN ALREADY RIDES THE TURN (#46): a user-template pick
            # carries its own base html — Step 1/Step 2 are DONE, the shelf
            # must never re-open over the teacher's chosen design.
            and not template_base_html
        ):
            # THE INTAKE EXTRACTOR (the "leave application is a LETTER?"
            # fix): the category and the already-given details come from
            # the teacher's own words — phrase-anchored, deterministic,
            # locked when explicit. When the words name NO type the card
            # opens as THE TYPE QUESTION (empty category, no questions yet
            # — the grid asks, the teacher picks). The card opens on the
            # right shelf with the answered questions already gone — from
            # THIS message AND from every earlier one (the rational pass
            # reads the transcript when anything is still open).
            payload = _onboarding_payload(user_text, ctx_fields, history)
            state["tool_events"].append({
                "type": "onboarding_shown",
                "category": payload["category"],
                "category_locked": payload["category_locked"],
                "questions": payload["questions"],
                "prefilled": payload["prefilled"],
                "question_sets": payload["question_sets"],
                "origin": "flow_net",
            })
            _emit_progress(progress, {
                "type": "onboarding",
                "category": payload["category"],
                "category_locked": payload["category_locked"],
                "questions": payload["questions"],
                "prefilled": payload["prefilled"],
                "question_sets": payload["question_sets"],
            })

        if not calls:
            reply = clean_text.strip() or None
            break

        function_call_count += len(calls)
        _emit_progress(progress, {"type": "status", "phase": "working"})
        for _call_name, _call_args in calls:
            _emit_progress(
                progress,
                {"type": "skill", "skill": _call_name, "status": "running"},
            )

        # THE AUTHOR CANDIDATE pre-build — the strong-model call rotates keys
        # and burns latency, so the loop resolves it once; the executor only
        # does the bookkeeping + replays the gate's verdict.
        author_requested = any(name == TOOL_AUTHOR_DOCUMENT for name, _ in calls)
        # THE LANDING TRUTH's anchor (#101): the turn's OWN record that the
        # brain asked the author engine for a change — the deterministic
        # change-intent the final reply is judged against. STICKY OR (the
        # 2026-28 anchor law): the pre-loop anchor (the teacher's own create
        # words) is the floor — a turn that asked for a paper stays armed
        # even when this step's calls were only web_search etc.
        state["_author_requested"] = bool(
            state.get("_author_requested")
        ) or author_requested
        if author_requested and state.get("_author_candidate") is None and state.get("_author_blocked") is None:
            a_args = next((a for n, a in calls if n == TOOL_AUTHOR_DOCUMENT), {})
            operation = str(a_args.get("operation") or "create").strip().lower()
            instruction = str(a_args.get("instruction") or "").strip()[:4000]
            # THE AUTHOR LANE (#96): the model's own intent analysis rides
            # the call; the explicit-copy words guard it (the copy
            # constitution must never lose to a create mood).
            author_lane = resolve_author_lane(
                a_args.get("lane"), user_text, instruction,
                bool(image_urls or files_note or state.get("_images")),
            )
            # The change summary rides the landing event (the document card's
            # "what changed" line — the spec's summary_of_changes).
            state["_author_instruction"] = instruction[:150]
            current, _is_doc = _current_artifact(state)
            current_doc_id = str((current or {}).get("doc_id") or "")
            wanted_doc_id = str(a_args.get("doc_id") or "").strip()
            if current is not None and (operation == "edit" or current.get("kind") != "html"):
                # EDIT of the live artifact — or a CONVERSION of a legacy
                # JSON artifact (the flow already ran for it historically):
                # keep the live doc's lineage, never re-gate. A stale/wrong
                # doc id snaps to the one actually on screen.
                doc_id = current_doc_id or "doc_1"
                is_new_doc = False
            elif (
                current is not None
                and operation == "create"
                and str(current.get("origin") or "") in ("user-template", "exam-template")
                and current.get("current") == 1
            ):
                # THE SEED FILL SNAP (#48, found live: the model called
                # CREATE on the freshly seeded design — doc_2 spawned beside
                # the v1 skeleton and the teacher saw TWO cards for one
                # paper). A create whose base IS the seed on screen is the
                # FILL: same doc_id, the seed's structure carries, the round
                # runs as the edit it semantically is.
                doc_id = current_doc_id or "doc_1"
                is_new_doc = False
            else:
                # A brand-new document: the server assigns the next id.
                doc_id = (
                    wanted_doc_id
                    if (wanted_doc_id and current and wanted_doc_id == current_doc_id)
                    else arch.next_doc_id(current)
                )
                is_new_doc = current is None or doc_id != current_doc_id
            picked = _template_selected_since_last_artifact(history)
            # THE TEMPLATE GATE (deterministic): a NEW document needs a pick
            # since the last artifact — or the teacher's "just make it"
            # (the release valve; the base template falls back to the flow's
            # own choice). Edits and regenerates sail through.
            # THE QUESTION-SHIELD (user mandate, 2026-11-16: "when i write
            # things like who, where … why is the AI asking me to submit
            # school name in a pop"): the gate only makes sense on a turn
            # whose WORDS ask for a document. A hallucinated author_document
            # call on a plain question ("who is the principal?", "where is
            # my file?") used to fire the gate and POP THE FORM — a question
            # is never a create ask. Words with no create intent (or an
            # images-only turn) sail past the gate's pop — the model gets
            # its verdict and corrects itself, no form ambush.
            words_ask_for_a_document = (
                not user_text.strip() or bool(_FLOW_CREATE_RE.search(user_text))
            )
            if (
                is_new_doc
                and not regenerate
                and operation != "edit"
                and not picked
                and not state.get("_template_base_id")
                and mode != "instant"  # the mode IS the teacher's skip-the-flow choice
                and not image_processed  # the photo IS the spec
                and len(user_text) < 240  # a "just make it" burst is usually long
                and words_ask_for_a_document
            ):
                # THE INTAKE EXTRACTOR: phrase-anchored category from the
                # teacher's own words (never the naive substring guess that
                # put a leave application on the Letter shelf). No type in
                # the words → the empty-category TYPE QUESTION payload.
                # The whole-conversation fields arm it: details from the
                # earliest message ride in as prefills here too.
                payload = _onboarding_payload(user_text, ctx_fields, history)
                category = payload["category"]
                state["_author_blocked"] = {
                    "authored": False,
                    "blocked_by_template_gate": True,
                    "error": (
                        "The guided flow is not done for this NEW document: no "
                        "template has been picked yet. DO NOT retry the call. "
                        "Read the teacher's words FIRST: if they NAME the "
                        "document type, speak the <guided_onboarding> block in "
                        "your reply with that category and your AT-MOST-7 "
                        "essential fields; if they name NO type, speak the block "
                        "with an EMPTY category (category=\"\") and NO fields — "
                        "the card asks the type, the teacher picks it. NEVER "
                        "guess a type the words did not say. When the teacher's "
                        "next message carries the pick and the answers, call "
                        "author_document again."
                    ),
                }
                # The GUIDED ONBOARDING opens NOW (deterministic), even mid-loop:
                # carousel + the at-most-7 question form, one card.
                if not any(
                    e.get("type") in ("templates_shown", "onboarding_shown")
                    for e in state["tool_events"]
                ) \
                        and not _templates_shown_in_history(history):
                    state["tool_events"].append({
                        "type": "onboarding_shown",
                        "category": payload["category"],
                        "category_locked": payload["category_locked"],
                        "questions": payload["questions"],
                        "prefilled": payload["prefilled"],
                        "question_sets": payload["question_sets"],
                        "origin": "gate",
                    })
                    _emit_progress(progress, {
                        "type": "onboarding",
                        "category": payload["category"],
                        "category_locked": payload["category_locked"],
                        "questions": payload["questions"],
                        "prefilled": payload["prefilled"],
                        "question_sets": payload["question_sets"],
                    })
            else:
                _emit_progress(progress, {
                    "type": "skill", "skill": TOOL_AUTHOR_DOCUMENT,
                    "status": "running", "detail": f"{operation} {doc_id}",
                })
                try:
                    candidate, err = _author_candidate(
                        state, types, contents, operation, instruction, doc_id,
                        paper_model_used, user_text, lane=author_lane,
                    )
                except Exception as exc:  # noqa: BLE001 — engine failure is honest
                    candidate, err = None, f"author engine error: {exc.__class__.__name__}"
                if candidate is None:
                    state["_author_failed"] = err
                else:
                    state["_author_candidate"] = candidate

        # Execute every requested call, in order, and collect responses.
        function_response_parts: List[Any] = []
        for name, args in calls:
            _tool_t0 = time.time()
            ok, payload = _execute_tool(
                name, args, state,
                paper_model_used=paper_model_used, types=types,
            )
            if ok:
                _emit_progress(progress, {
                    "type": "skill", "skill": name, "status": "done",
                    "summary": _skill_summary(payload),
                    "ms": int((time.time() - _tool_t0) * 1000),
                })
                _emit_paper_snapshot(progress, state)
            else:
                _emit_progress(progress, {
                    "type": "skill", "skill": name,
                    "status": (
                        "blocked"
                        if isinstance(payload, dict)
                        and (payload.get("blocked_by_template_gate") or payload.get("blocked_by_interrogation"))
                        else "failed"
                    ),
                    "detail": _skill_failure_detail(payload),
                    "ms": int((time.time() - _tool_t0) * 1000),
                })
            function_response_parts.append(_function_response_part(types, name, ok, payload))

        # Advance the conversation: the model's call turn + the tool results.
        # IMPORTANT: thinking models stamp each function-call part with a
        # thought_signature; the API REJECTS the follow-up request if the
        # model turn in history loses it. Reuse the response's ORIGINAL parts.
        model_parts: Optional[List[Any]] = None
        candidates = getattr(response, "candidates", None) or []
        if candidates:
            content = getattr(candidates[0], "content", None)
            cparts = getattr(content, "parts", None) or []
            if cparts:
                model_parts = list(cparts)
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

        # THE FAST LANDING (#99, user mandate: "why it is taking longer time
        # to show if the paper is correctly generated and parsed"): the
        # document is ON the teacher's screen the moment this tool round
        # lands it — the parse, hygiene and page passes are DONE inside the
        # author/digitizer round itself. The old loop called the chat brain
        # ONE more time just to compose a confirmation sentence: 45-130s of
        # "Quill soch raha hai" AFTER the paper was ready — and one 429 in
        # that window turned a finished turn into "Koshish 2/3", a full
        # restart of work that had already shipped. The wire's own
        # one-landing-per-turn contract (the replay guard in the executor)
        # means the turn is OVER here by design. End it: the deterministic
        # confirmation names the artifact, in seconds. The teacher's next
        # message owns every further change.
        if (
            state.get("_author_blocked") is None
            and not state.get("_author_failed")
            and any(
                e.get("type") in _DOC_LANDED_TYPES for e in state["tool_events"]
            )
        ):
            reply = _doc_landed_reply(state)
            break

    # Static fallback replies are bilingual Roman Urdu + English (hard user
    # mandate).
    if reply is None:
        if state.get("_author_failed") or any(
            e["type"] == "author_failed" for e in state["tool_events"]
        ):
            # THE HONEST WALL STORY (#99): the engine hour was slow and the
            # turn's bounded retries ran out INSIDE the deadline — the
            # teacher reads WHY and owns the one-word retry, instead of the
            # old dead silence ("Got it — samajh gaya" said nothing about a
            # paper that never came). THIS OUTRANKS THE SEED: an exam turn
            # with only the v1 design on screen (no author fill) is a FAILED
            # paper turn, not a landed one.
            reply = (
                "Maaf kijiye — document ka engine is waqt masroof hai aur is "
                "turn mein tayyar nahi ho saka. Likh dein 'go on' — main foran "
                "dobara koshish karta hoon. (Sorry — the document engine is "
                "busy and it could not finish this turn. Say 'go on' and I "
                "will retry right away.)"
            )
        elif state.get("document") is not None:
            reply = "Here's your document ✓ — aap ka document tayyar hai. ✓"
        elif any(
            e["type"] in ("templates_shown", "onboarding_shown")
            for e in state["tool_events"]
        ):
            reply = "Pehle design chun lein, phir sawalat ke jawab de dein. (Pick a design first, then answer the questions.)"
        elif any(e["type"] == "camera_opened" for e in state["tool_events"]):
            reply = "Go ahead — jab tayyar hon photo bhej dein. (Send me a photo when you're ready.)"
        else:
            reply = "Got it — samajh gaya. Aur kuch bata dein? (What else should I know?)"

    # The lite model may speak the protocol directly in its final text:
    # the <guided_onboarding> block, <show_templates/> (legacy),
    # <status_pop> badges, and hand-authored <document_artifact> tags.
    # (Raw <call:...> fragments were already scrubbed in the loop — this is
    # the last-line net before the words reach a human.)
    clarify_blocked_by_doc = False  # set inside the reply net below (unconditional default: an empty reply must never NameError the collapse chain)
    if reply:
        reply = _strip_pseudo_calls(reply)
        onboarding = arch.extract_guided_onboarding(reply)
        if onboarding is not None:
            # THE TYPE QUESTION (user mandate) + the intake extractor
            # against the teacher's own words: the phrase-anchored verdict
            # outranks the model's guess (the lite model live-classified a
            # "leave application" as "letter"), and already-given details
            # become prefilled values instead of repeated questions.
            #
            # THE HARD RULE — the model NEVER supplies the category: when
            # the teacher's words name the type, the extractor's category
            # replaces the model's (and a wrong-guess field set is swapped
            # for the server's defaults for the real category); when the
            # words name NO type, the model's guess is STRIPPED — the card
            # opens as the type question (no category, no questions) and
            # the teacher picks. A guessed type the words never said is a
            # BUG, not helpfulness.
            ex = _intake_extract(user_text)
            # The whole-conversation fields join the current turn's (the
            # current words win): a school said in message one is a prefill
            # here, never a question again.
            ex_fields: Dict[str, str] = {
                k: str(v) for k, v in (ctx_fields or {}).items() if k != "date" and v
            }
            for k, v in ex["fields"].items():
                if v:
                    ex_fields[k] = str(v)
            sets = _question_sets_for_categories(ex_fields)
            if ex["explicit"] and ex["category"]:
                category = ex["category"]
                model_q = onboarding.get("questions") or []
                value_prefilled = [q for q in model_q if (q.get("value") or "").strip()]
                model_q = [q for q in model_q if not (q.get("value") or "").strip()]
                wrong_shelf = onboarding.get("category") != category
                if wrong_shelf:
                    # Wrong shelf, wrong fields: everything the model
                    # tailored belongs to a document the teacher did not
                    # ask for — the server's default set for the REAL
                    # category takes over (intake still strips the
                    # answered ones).
                    model_q = templates_library.default_questions(category)
                    value_prefilled = []
                elif not model_q:
                    # The model named the right shelf but spoke no usable
                    # fields — the server's defaults fill the form.
                    model_q = templates_library.default_questions(category)
                model_q, ex_prefilled = _apply_intake_to_questions(
                    model_q, ex_fields, category
                )
                prefilled = list(value_prefilled)
                seen_ids = {p.get("id") for p in prefilled}
                for p in ex_prefilled:
                    if p.get("id") not in seen_ids:
                        prefilled.append(p)
                        seen_ids.add(p.get("id"))
            else:
                # NO type in the teacher's words: ask the type FIRST.
                category = ""
                model_q = []
                prefilled = []
            existing_ob = next(
                (e for e in state["tool_events"] if e.get("type") == "onboarding_shown"),
                None,
            )
            if existing_ob is None:
                state["tool_events"].append({
                    "type": "onboarding_shown",
                    "category": category,
                    "category_locked": ex["explicit"],
                    "questions": model_q,
                    "prefilled": prefilled,
                    "question_sets": sets,
                    "origin": "model",
                })
                _emit_progress(progress, {
                    "type": "onboarding",
                    "category": category,
                    "category_locked": ex["explicit"],
                    "questions": model_q,
                    "prefilled": prefilled,
                    "question_sets": sets,
                })
            elif existing_ob.get("origin") in ("flow_net", "gate", "legacy_tag"):
                # The model's OWN tailored fields beat the deterministic net's
                # defaults — swap the payload in place (one card on screen).
                # The extractor still outranks the model on the CATEGORY and
                # filters out anything the teacher already answered; with no
                # type named the card stays the type question.
                existing_ob["category"] = category
                existing_ob["category_locked"] = ex["explicit"] or existing_ob.get("category_locked", False)
                existing_ob["questions"] = model_q
                existing_ob["question_sets"] = sets
                merged_pf = list(existing_ob.get("prefilled") or [])
                have = {p.get("id") for p in merged_pf}
                for p in prefilled:
                    if p.get("id") not in have:
                        merged_pf.append(p)
                existing_ob["prefilled"] = merged_pf
                existing_ob["origin"] = "model"
                _emit_progress(progress, {
                    "type": "onboarding",
                    "category": category,
                    "category_locked": existing_ob["category_locked"],
                    "questions": model_q,
                    "prefilled": merged_pf,
                    "question_sets": sets,
                })
        # FREE CLARITY (user mandate: Quill pops his OWN questions for
        # documents that fit no shelf): the model's <clarify> block parses
        # into a card, the tags never reach the screen, and when a card
        # fired the visible words collapse to ONE short line. The guided
        # flow owns the turn when it opened — clarify yields to it.
        clarify_qs, reply = _extract_clarify(reply)
        # THE DOCUMENT-OWNERS LAW (#92, the screenshot bug's mirror): a turn
        # that LANDED a document owns it — a <clarify> the model spoke in the
        # same breath is mood noise, never a question. The card used to open
        # on top of a finished document and die there (the teacher's taps
        # swallowed by a busy stream). The doc wins; the card never opens.
        clarify_blocked_by_doc = bool(
            clarify_qs
            and any(
                e.get("type") in ("document_created", "document_edited")
                for e in state["tool_events"]
            )
        )
        if (
            clarify_qs
            and not clarify_blocked_by_doc
            and not any(
                e.get("type") in ("onboarding_shown", "templates_shown", "clarify_shown")
                for e in state["tool_events"]
            )
        ):
            state["tool_events"].append({
                "type": "clarify_shown",
                "questions": clarify_qs,
            })
            _emit_progress(progress, {
                "type": "clarify",
                "questions": clarify_qs,
            })
        for pop in arch.extract_status_pops(reply):
            state["tool_events"].append({
                "type": "status_pop", "pop_type": pop["type"], "text": pop["text"],
            })
        shown = arch.extract_show_templates(reply)
        if shown and not any(
            e.get("type") in ("templates_shown", "onboarding_shown")
            for e in state["tool_events"]
        ):
            # LEGACY protocol tag — opens the onboarding with the server's
            # default question set, still extraction-aware (the teacher's
            # already-given details never become questions). The spoken
            # category is ONLY honored when the teacher's own words named
            # the type — otherwise the card asks the type first.
            payload = _onboarding_payload(user_text, ctx_fields, history)
            state["tool_events"].append({
                "type": "onboarding_shown",
                "category": payload["category"],
                "category_locked": payload["category_locked"],
                "questions": payload["questions"],
                "prefilled": payload["prefilled"],
                "question_sets": payload["question_sets"],
                "origin": "legacy_tag",
            })
            _emit_progress(progress, {
                "type": "onboarding",
                "category": payload["category"],
                "category_locked": payload["category_locked"],
                "questions": payload["questions"],
                "prefilled": payload["prefilled"],
                "question_sets": payload["question_sets"],
            })
        direct = arch.extract_artifacts(reply)
        if direct:
            doc_id, html = direct[-1]
            current, _is_doc = _current_artifact(state)
            # THE REPLICA GUARDS (#47): a hand-authored artifact obeys the
            # same design law — the picked base's styles and crops travel
            # (this path bypasses author_document entirely, which is exactly
            # how the design got dropped live: the model wrote the tag
            # instead of calling the tool).
            design_src = state.get("_template_base_html") or (
                current.get("html")
                if current is not None and current.get("kind") == "html"
                else ""
            )
            html = arch.enforce_replica_guards(html, design_src)
            # THE SEED (#47): when the current artifact is the seeded design,
            # the hand-authored fill lands as its NEXT VERSION — the honest
            # lineage (v1 the design, v2 the fill), never a from-scratch v1
            # beside it.
            if current is not None and current.get("origin") == "user-template":
                artifact = copy.deepcopy(current)
                arch.append_version(artifact, html, note="hand-authored fill", origin="author")
            else:
                doc_id = arch.next_doc_id(current) if doc_id in ("", "doc_auto") else doc_id
                artifact = arch.new_document_artifact(
                    doc_id, html,
                    template=state.get("_template_base_id") or "",
                    note="hand-authored", origin="author",
                )
            artifact["language"] = _artifact_language(artifact)
            state["document"] = artifact
            state["paper"] = None
            state["tool_events"].append({
                "type": "document_edited" if len(artifact.get("versions") or []) > 1 and any(v.get("origin") == "user-template" for v in artifact.get("versions") or []) else "document_created",
                "doc_id": artifact["doc_id"],
                "version": artifact["current"],
                "title": artifact["title"],
                "template": artifact["template"], "pages": artifact["pages"],
                "summary": "Hand-authored document", "origin": "direct",
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            _emit_paper_snapshot(progress, state)
        reply = arch.strip_artifact_tags(reply)

    # SAFETY NET (found live in production, twice): the lite model sometimes
    # asks for a photo in plain prose without calling open_camera — the words
    # alone open nothing on the teacher's screen. When the reply clearly
    # invites a photo and no tool event fired, infer the camera_opened event
    # (reason is honest about the inference) so the camera chip never misses.
    # Scope: ONLY when no document will exist after this turn — the session
    # has no artifact AND nothing was authored this turn. A fresh preview is
    # the news; a post-document photo mention is conversation.
    if (
        paper is None
        and state.get("paper") is None
        and state.get("document") is None
        and not any(e["type"] == "camera_opened" for e in state["tool_events"])
        and reply
    ):
        lowered = reply.lower()
        if any(w in lowered for w in ("photo", "camera", "picture", "snap", "تصوير", "ڪيمرا")):
            state["tool_events"].append(
                {"type": "camera_opened", "reason": "inferred-from-reply"}
            )

    # SAFETY NET (found live in production): the lite model said "mila kar aik
    # PDF bana diya" with function_calls: 0 — words alone open no download
    # button. Scoped tightly: files >= 2, a merge keyword, no pdf event yet.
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

    # SAFETY NET — THE CONVERSATIONAL EDIT (the mandate: "the conversational
    # edit is not working — make it work"). When a document exists, the
    # teacher's message plainly asks for a change, no author call ran this
    # turn, and the reply claims success (or no tool ran at all), run the
    # DETERMINISTIC author round on the teacher's own words so the words on
    # the screen become TRUE.
    # (2026-11-17, #46: the claim/no-call clause WIDENED — the live gap was
    # the turn that made only NON-document calls (save_intake, recall) and
    # wrote a neutral reply: no claim words, call_count 1, the edit silently
    # skipped — "sometimes the AI writes and sometimes it didn't". When the
    # words ask for a change and NO document call ran, the edit runs — the
    # reply's mood no longer decides it.)
    _artifact_now, _is_doc_now = _current_artifact(state)
    _produced = {"document_created", "document_edited"}
    # THE SEED FILL (#48): the turn seeded a design (the exam net or a user
    # pick) and the words ask for the DOCUMENT — the fill round runs
    # DETERMINISTICALLY even when the model only chatted. The design on
    # screen must become the teacher's paper, never a v1 orphan (the
    # flow's last mile cannot depend on the model's mood).
    _seeded_at_v1 = bool(
        _artifact_now is not None
        and (_artifact_now.get("origin") in ("user-template", "exam-template"))
        and (_artifact_now.get("current") == 1)
    )
    if (
        _artifact_now is not None
        and user_text
        and (
            _is_edit_request(user_text)
            or (
                _seeded_at_v1
                and (
                    _exam_ask(user_text)
                    or _FLOW_CREATE_RE.search(user_text)
                )
            )
        )
        and not any(e["type"] in _produced for e in state["tool_events"])
        # THE CLARIFY STOP LAW (#92, the screenshot bug): Quill just asked
        # his question and the card is open — the pipeline WAITS for the
        # answers. This net used to author straight through the card: the
        # teacher tapped "Jawab bhejein" on a dead button for the whole
        # authoring round, and the paper shipped with the board answer
        # never heard. An asked question outranks a deterministic guess.
        and not any(e.get("type") == "clarify_shown" for e in state["tool_events"])
        and not state.get("_author_failed")
        and not state.get("_author_candidate")
        and not state.get("_author_blocked")
        and not any(e["type"] == "author_failed" for e in state["tool_events"])
    ):
        net_current, _ = _current_artifact(state)
        net_doc_id = arch.next_doc_id(net_current) if net_current is None else str(net_current.get("doc_id"))
        try:
            net_candidate, net_err = _author_candidate(
                state, types, contents, "edit", user_text[:4000], net_doc_id,
                paper_model_used, user_text,
            )
        except Exception as exc:  # noqa: BLE001
            net_candidate, net_err = None, f"author engine error: {exc.__class__.__name__}"
        if net_candidate is not None:
            state["document"] = net_candidate
            state["paper"] = None
            state["tool_events"].append({
                "type": "document_edited",
                "doc_id": net_candidate.get("doc_id"),
                "version": net_candidate.get("current"),
                "title": net_candidate.get("title"),
                "template": net_candidate.get("template") or "",
                "pages": net_candidate.get("pages") or 1,
                "summary": _doc_card_summary(state),
                "origin": "net",
                "inferred": True,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            _emit_paper_snapshot(progress, state)
        elif reply and _CLAIM_NET_RE.search(reply):
            state["tool_events"].append({
                "type": "author_failed",
                "detail": (net_err or "the change did not apply")[:160],
            })

    # SAFETY NET — THE ANSWERS (the strict flow's last mile, found live in
    # production 2026-11-14): the question modal's submit IS the teacher's
    # order — the pick + every answer leave as ONE turn ("Selected template:
    # … / Category: … / Details: …", the pick's id riding the request). The
    # lite model answered that exact turn by RE-SPEAKING the onboarding
    # block (a re-ask — the class of failure the teacher rage-reports)
    # instead of calling author_document. When the order is on the wire and
    # nothing was authored this turn, the DETERMINISTIC author round runs on
    # the composed request itself: the picked design's HTML is the base, the
    # answers are the spec. The flow's last mile cannot depend on the
    # model's mood. (An author ENGINE failure stays honest — never retried.)
    if (
        state.get("_template_base_id")
        and user_text
        and "Selected template:" in user_text
        and not any(e["type"] in _produced for e in state["tool_events"])
        # THE CLARIFY STOP LAW (#92): a genuine missing-essential clarify on
        # the order turn means the teacher answers FIRST — the build waits
        # for the composed answers (the clarify answer net takes the last
        # mile from there). Building through the card re-created the dead
        # button on the teacher's screen.
        and not any(e.get("type") == "clarify_shown" for e in state["tool_events"])
        and not state.get("_author_candidate")
        and not state.get("_author_failed")
        and not state.get("_author_blocked")
        and not any(e["type"] == "author_failed" for e in state["tool_events"])
    ):
        ans_current, _ = _current_artifact(state)
        # THE SEED (#47): a user-template seed IS the base design — the
        # author round EDITS it in place (same doc_id, append_version),
        # never spawning doc_2 beside it.
        if ans_current is not None and ans_current.get("origin") == "user-template":
            ans_doc_id = str(ans_current.get("doc_id") or "doc_1")
        else:
            ans_doc_id = arch.next_doc_id(ans_current)
        try:
            ans_candidate, _ans_err = _author_candidate(
                state, types, contents, "create", user_text[:4000], ans_doc_id,
                paper_model_used, user_text,
            )
        except Exception as exc:  # noqa: BLE001 — engine failure is honest
            ans_candidate = None
            _ans_err = f"author engine error: {exc.__class__.__name__}"
        if ans_candidate is not None:
            state["document"] = ans_candidate
            state["paper"] = None
            # THE FLOW IS DONE: the model's re-spoken onboarding card is
            # stripped — the document replaces it on the screen.
            state["tool_events"] = [
                e for e in state["tool_events"] if e.get("type") != "onboarding_shown"
            ]
            # THE SEED (#47): an edit on the seeded design lands as
            # document_edited (v2) — the card's lineage stays honest.
            seeded = ans_candidate.get("origin") == "user-template" or (
                len(ans_candidate.get("versions") or []) > 1
                and (ans_candidate.get("versions") or [{}])[-2].get("origin") == "user-template"
            )
            state["tool_events"].append({
                "type": "document_edited" if seeded else "document_created",
                "doc_id": ans_candidate.get("doc_id"),
                "version": ans_candidate.get("current"),
                "title": ans_candidate.get("title"),
                "template": ans_candidate.get("template") or "",
                "pages": ans_candidate.get("pages") or 1,
                "summary": _doc_card_summary(state),
                "origin": "net",
                "inferred": True,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            _emit_paper_snapshot(progress, state)
            reply = "Here's your document ✓ — aap ka document tayyar hai. ✓"
        else:
            # THE HONEST FAILURE (#46, found live): the teacher's explicit
            # order ("Selected template: …") ran the deterministic author
            # round and the engine still came back empty — silence here made
            # the turn look like a re-ask with NOTHING said about the
            # failure. The chip marks it honestly; the teacher retries.
            state["tool_events"].append({
                "type": "author_failed",
                "detail": (_ans_err or "the design could not be applied")[:160],
            })

    # THE CLARIFY ANSWER NET (#92 — the screenshot bug's last mile):
    # Quill asked the board (or any clarify card), the turn SETTLED with the
    # card active, and the teacher's composed answers ("Label: answer"
    # lines) ARE the build order. The lite brain can chat about them
    # instead of calling author_document — the same mood class the
    # "Selected template" net exists for — and the teacher stares at an
    # active card that built nothing. When the words carry one of THE ASKED
    # LABELS, the deterministic author round runs on ask + answers
    # together. (An author ENGINE failure stays honest — never retried.)
    _prev_clarify = _last_clarify_of_history(history)
    if (
        user_text
        and _prev_clarify is not None
        and any(f"{l}:" in user_text for l in _prev_clarify["labels"])
        and not any(e["type"] in _produced for e in state["tool_events"])
        and not state.get("_author_candidate")
        and not state.get("_author_failed")
        and not state.get("_author_blocked")
        and not any(e["type"] == "author_failed" for e in state["tool_events"])
        and not any(e.get("type") == "clarify_shown" for e in state["tool_events"])
    ):
        ca_current, _ = _current_artifact(state)
        # THE SEED FILL SNAP (the #48 law, mirrored): a v1 seed design on
        # screen is the base — the fill is the edit it semantically is
        # (same doc, v2). Anything else on screen stays; the answers build
        # a NEW document beside it.
        if (
            ca_current is not None
            and str(ca_current.get("origin") or "") in ("user-template", "exam-template")
            and ca_current.get("current") == 1
        ):
            ca_doc_id = str(ca_current.get("doc_id") or "doc_1")
            ca_op = "edit"
        else:
            ca_doc_id = arch.next_doc_id(ca_current)
            ca_op = "create"
        ca_instruction = (
            (f"Original ask: {_prev_clarify['ask']}\n" if _prev_clarify["ask"] else "")
            + user_text[:4000]
        )[:4000]
        try:
            ca_candidate, ca_err = _author_candidate(
                state, types, contents, ca_op, ca_instruction, ca_doc_id,
                paper_model_used, user_text,
            )
        except Exception as exc:  # noqa: BLE001 — engine failure is honest
            ca_candidate, ca_err = None, f"author engine error: {exc.__class__.__name__}"
        if ca_candidate is not None:
            state["document"] = ca_candidate
            state["paper"] = None
            state["tool_events"].append({
                "type": "document_edited" if ca_op == "edit" else "document_created",
                "doc_id": ca_candidate.get("doc_id"),
                "version": ca_candidate.get("current"),
                "title": ca_candidate.get("title"),
                "template": ca_candidate.get("template") or "",
                "pages": ca_candidate.get("pages") or 1,
                "summary": _doc_card_summary(state),
                "origin": "net",
                "inferred": True,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            _emit_paper_snapshot(progress, state)
            reply = "Here's your document ✓ — aap ka document tayyar hai. ✓"
        else:
            state["tool_events"].append({
                "type": "author_failed",
                "detail": (ca_err or "the answers could not be applied")[:160],
            })

    # THE CREATE-ASK NET (#101-c, the screenshot bug's real fix — the turn
    # that inspired it: "make me a islamiat paper for 2026 sir agha khan
    # boys secondary school bsek unsolved" answered "Ho gaya — Islamiat ka
    # paper tayyar hai, niche check karein!" with NOTHING below — no card,
    # no chip, no paper). The other nets own the ORDER turn ("Selected
    # template: …") and the ANSWERS turn; THIS owns the raw first ask: the
    # teacher's words asked for a document, the brain made NO author call,
    # nothing landed, and the reply CLAIMED success. The deterministic
    # author round runs on the ask itself — the exam seed on screen (if the
    # net seeded it) is filled as the v2 edit it semantically is, and the
    # paper finally lands. An onboarding/clarify card already shown means
    # the turn honestly ASKED instead of building — the net stands down
    # (the flow's last mile owns it). An author ENGINE failure stays honest
    # — recorded, never retried, and the closing #101 net words the reply.
    if (
        user_text
        and state.get("_author_requested")
        and reply
        and _SUCCESS_CLAIM_RE.search(reply)
        and not any(e["type"] in _produced for e in state["tool_events"])
        and not state.get("_author_candidate")
        and not state.get("_author_failed")
        and not state.get("_author_blocked")
        and not any(e["type"] == "author_failed" for e in state["tool_events"])
        and not any(
            e.get("type") in ("onboarding_shown", "clarify_shown")
            for e in state["tool_events"]
        )
    ):
        net_current, _ = _current_artifact(state)
        # THE SEED FILL SNAP (the #48 law, mirrored): a v1 seed design on
        # screen is the base — the fill is the edit it semantically is
        # (same doc, v2). Anything else on screen builds a NEW document.
        if (
            net_current is not None
            and str(net_current.get("origin") or "") in ("user-template", "exam-template")
            and net_current.get("current") == 1
        ):
            net_doc_id = str(net_current.get("doc_id") or "doc_1")
            net_op = "edit"
        else:
            net_doc_id = arch.next_doc_id(net_current)
            net_op = "create"
        _emit_progress(progress, {
            "type": "status", "phase": "working",
            "message": "Paper abhi tayyar nahi hua tha — ab bana raha hoon",
        })
        try:
            net_candidate, net_err = _author_candidate(
                state, types, contents, net_op, user_text[:4000], net_doc_id,
                paper_model_used, user_text,
            )
        except Exception as exc:  # noqa: BLE001 — engine failure is honest
            net_candidate, net_err = None, f"author engine error: {exc.__class__.__name__}"
        if net_candidate is not None:
            state["document"] = net_candidate
            state["paper"] = None
            state["tool_events"].append({
                "type": "document_edited" if net_op == "edit" else "document_created",
                "doc_id": net_candidate.get("doc_id"),
                "version": net_candidate.get("current"),
                "title": net_candidate.get("title"),
                "template": net_candidate.get("template") or "",
                "pages": net_candidate.get("pages") or 1,
                "summary": _doc_card_summary(state),
                "origin": "net",
                "inferred": True,
                "ts": datetime.now(timezone.utc).isoformat(),
            })
            _emit_paper_snapshot(progress, state)
            reply = _doc_landed_reply(state)
        else:
            state["tool_events"].append({
                "type": "author_failed",
                "detail": (net_err or "the paper could not be built")[:160],
            })
            reply = (
                "Maaf kijiye — paper is turn mein tayyar nahi ho saka. "
                "Likh dein 'go on' — main foran dobara koshish karta hoon. "
                "(Sorry — the paper could not be built this turn. Say "
                "'go on' and I will retry right away.)"
            )

    # The PATHOLOGICAL variant: the model DID call author_document, the
    # engine failed, the tool result said so — and the model STILL replied
    # "changed ✓". The tool result is the truth; the chip must mark the
    # claim false.
    if (
        state.get("_author_failed")
        and reply
        and _CLAIM_NET_RE.search(reply)
        and not any(e["type"] in _produced for e in state["tool_events"])
        and not any(e["type"] == "author_failed" for e in state["tool_events"])
    ):
        state["tool_events"].append({
            "type": "author_failed",
            "detail": str(state.get("_author_failed"))[:160],
        })

    # THE CARD DOES THE TALKING (user mandate, 2026-11-14: the model's
    # opener on the onboarding turn — "Bilkul, leave application banate
    # hain. Bas yeh chand details bata dein…" — is artificial filler that
    # eats context on every chat). When the guided flow opened THIS turn,
    # the visible words collapse to ONE short honest line; everything else
    # lives in the card (templates + the remaining questions). THE TYPE
    # QUESTION state (no type in the teacher's words) asks the type itself.
    if clarify_blocked_by_doc:
        # THE DOCUMENT-OWNERS LAW (#92): the doc landed and the model's
        # clarify mood-noise was suppressed — the leftover "ek chhota
        # sawal…" lead line never rides a finished document alone.
        reply = "Here's your document ✓ — aap ka document tayyar hai. ✓"
    elif any(e.get("type") == "onboarding_shown" for e in state["tool_events"]):
        ask_first = any(
            e.get("type") == "onboarding_shown" and not e.get("category")
            for e in state["tool_events"]
        )
        reply = (
            "Kya banana hai? Card par se document ka type chun lein. "
            "(What should I make? Pick the document type on the card.)"
            if ask_first
            else (
                "Design chun lein — jo aap ne bataya wo note hai, baqi main poochh "
                "lunga. (Pick a design — what you told me is noted; I'll ask only "
                "what's missing.)"
            )
        )
    elif any(e.get("type") == "clarify_shown" for e in state["tool_events"]):
        # THE CLARIFY CARD DOES THE TALKING (same law as onboarding): one
        # short line, the card carries the questions.
        reply = (
            "Chand zaroori baatein — card par jawab de dein. "
            "(A few essentials — answer them on the card.)"
        )

    # THE PROMPT NEVER SPEAKS (#79, user mandate: "don't show the prompt
    # here it's unprofessional"): the deterministic net under the law — a
    # landing turn's prompt echo ("Update the Class 10 ... based on 5-year
    # past papers analysis...") never reaches the transcript; the teacher
    # reads one clean line instead.
    _doc_now = state.get("document")
    reply = _deecho_reply(
        reply,
        user_text,
        state["tool_events"],
        (_doc_now or {}).get("title") if isinstance(_doc_now, dict) else None,
    )

    # THE CITATION FOOTER (2026-12 rebuild, user mandate: "make it cite what
    # it researched"): when this turn's paper grounded on real research, the
    # reply ITSELF carries the source list — every title links its real URL.
    # The ResearchBar keeps the full interactive list; this footer is the
    # honest, always-visible cite in the words the teacher reads.
    _v2_cites = state.get("_v2_citations") or []
    if reply and _v2_cites:
        try:
            footer_lines = ["", "Sources (is dafa ki research ke asli sources):"]
            for _ci, _c in enumerate(_v2_cites[:8], 1):
                _t = str(_c.get("title") or "source")[:90].strip() or "source"
                _u = str(_c.get("url") or "").strip()
                footer_lines.append(
                    f"{_ci}. [{_t}]({_u})" if _u else f"{_ci}. {_t}"
                )
            reply = reply.rstrip() + "\n" + "\n".join(footer_lines)
        except Exception:  # noqa: BLE001 — a footer never kills the reply
            pass

    # THE FALSE-SUCCESS NET — THE LANDING TRUTH LAW (#101, caught LIVE on
    # production twice, the second time through the user's own screenshot:
    # "Ho gaya — unsolved question paper tayyar hai, check karein." with NO
    # second paper ever coming). #99 keyed the net on the FAILURE FLAGS —
    # but several flag-less paths produce the same lie: the author request
    # that never resolved, the blocked gate the brain misreads, the
    # tool-call that died before a flag was set. The GROUND TRUTH is
    # simpler and total: did THIS TURN land a document version? A reply
    # that CLAIMS a landed document on a turn with a change intent (the
    # brain's author request, a blocked gate, or a recorded failure) and
    # NO landing event is a lie — the deterministic honest story replaces
    # it. A question turn ("is the paper ready?") carries no change intent
    # and answers freely — precision holds.
    _landed_this_turn = any(
        e.get("type") in _DOC_LANDED_TYPES for e in state["tool_events"]
    )
    if (
        reply
        and not _landed_this_turn
        and (
            state.get("_author_failed")
            or any(e.get("type") == "author_failed" for e in state["tool_events"])
            or state.get("_author_requested")
            or state.get("_author_blocked")
        )
        and _SUCCESS_CLAIM_RE.search(reply)
    ):
        reply = (
            "Maaf kijiye — document ka engine is waqt masroof hai aur is "
            "turn mein tayyar nahi ho saka. Likh dein 'go on' — main foran "
            "dobara koshish karta hoon. (Sorry — the document engine is "
            "busy and it could not finish this turn. Say 'go on' and I "
            "will retry right away.)"
        )

    return {
        "reply": (reply or "").strip(),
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
            "thinking": chat_thinking,
            "routed": resolve_chat_model(chat_model) == "auto",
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
