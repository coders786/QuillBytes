"""Conversational exam composer engine — "Paper Companion".

Design (user mandate):
- MODEL: gemini-3.5-flash-lite, thinking_level=medium, code execution
  DISABLED (no tools attached). The composer edits the paper by pure
  text reasoning — it never runs code.
- The teacher chats; every turn returns (reply, full updated paper JSON).
  The paper is validated against ExamPaperExtraction before storage — the
  DB copy is always the authoritative latest paper.
- PAGE ECONOMY: MCQ-first generation, compact options, one-A4-page target,
  hard 3-page cap — teachers print these papers and pay for every page.
- HONORIFICS: holy names, salawat and duas after names are written in the
  proper Unicode forms (ﷺ, علیہ السلام, رضی اللہ عنہ …) — never Latin
  transliteration ("Sallal allahu alaihi wa aalihi wa sallam" → ﷺ).
- Teachers are NOT tech-savvy: the engine talks like a senior colleague,
  never mentions JSON/models/schemas, and always produces a paper first,
  questions later.

THREE MODES:
- "chat" (default, engine v2): unified free conversation. The companion
  chats normally; the moment the teacher wants a paper (or sends a photo of
  one) it escalates into the SAME short intake as interview mode and
  composes the moment the essentials are known. While no paper exists it
  still reports the ===INTAKE_JSON=== checklist every turn, and may ask for
  a photo of an existing paper with the ===SUGGEST_CAMERA=== signal.
- "instant" (original behaviour): compose on the very first
  message and state assumptions — no interrogation.
- "interview": conversational INTERROGATION first. The engine asks exactly
  one question per turn (class → subject → exam type → marks/time →
  question style/count → special requests), tracks the answers in a
  structured intake checklist (===INTAKE_JSON=== report each turn, merged
  deterministically server-side — an answered field is never lost), and
  composes the paper the moment the essentials are known, the teacher
  says "just make it", or 6 question turns pass. Once a paper exists the
  interview is over: later turns use the standard refine prompt.

Stateless per call: each turn receives (authoritative paper, trimmed
transcript, new message, mode, intake checklist) and returns the reply +
full paper. Robust to truncated/loose model JSON via the shared salvage
helpers.
"""
import base64
import contextvars
import json
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from app.config import settings
from app.schemas.extraction import ExamPaperExtraction
from app.services.paper_rules import sanitize_generated_paper, scan_paper_latin, latin_check_record
# THE LITE HIGH-THINKING LAW (#104): the Paper Companion's lite brain rides
# the ONE centralized paper thinking helper — paper stages on a lite model
# think HIGH (the mandate: "high thinking for lite model for paper creation
# mandatory"), never the skim band.
from app.services.paper_author import paper_thinking_config
from app.services.gemini_provider import (
    _ensure_sdk,
    _get_or_build_client,
    _autoclose_truncated_json,
    _trim_to_last_complete_json,
)

COMPOSER_MODEL = "gemini-3.5-flash-lite"  # the CHAT loop — cheap, fast, tool-driven
# THE THINKING DEPTH LAW (2026-12 rebuild, user mandate: "it should think
# more than just 2 or 4 blocks ... it didn't thought well"): the chat brain's
# DEFAULT thinking is MEDIUM — the 2-4 skim blocks the teacher screenshotted
# were the LOW default's whole reasoning window. Medium gives every turn real
# visible reasoning (the strip shows the plan, the language read, the lane
# pick) while the paper ask keeps its HIGH floor (see smart_route_chat_model).
COMPOSER_THINKING = "medium"
# The paper itself is composed by the APPROPRIATE model. THE QUOTA-EVIDENCE
# LAW (2026-12, the teacher's own quota page): the old gemini-3.5-flash pick
# — "fast and steady enough" — has NO free-tier allocation on the project,
# so every compose/document turn opened with a guaranteed failure before any
# chain could hop. The lite brain is the engine the quota page actually
# funds (15 RPM / 250K TPM / 500 RPD), it is FASTER than 3.5-flash (the old
# deadline finding was against 3.7's 280s swings — lite is nowhere near it),
# and it is the same brain the chat loop already rides successfully.
PAPER_MODEL = "gemini-3.5-flash-lite"
CALL_TIMEOUT_MS = 150_000
# THE MAX-CEILING LAW (user mandate, 2026-12: "increase the cap of tokens to
# max"): the Flash family's wire maximum — thoughts count INSIDE this budget
# on the Gemini API, so the old 24_000 truncated high-thinking papers.
MAX_OUTPUT_TOKENS = 65_536
MAX_HISTORY_TURNS = 12  # transcript turns sent back to the model
MAX_STORED_MESSAGES = 60  # hard cap in the DB session

PAPER_START = "===PAPER_JSON==="
PAPER_END = "===END_PAPER_JSON==="
PAPER_UNCHANGED = "===PAPER_UNCHANGED==="

INTAKE_START = "===INTAKE_JSON==="
INTAKE_END = "===END_INTAKE_JSON==="

# Chat-mode (engine v2) signal: the model asks the teacher to send a photo
# of an existing paper and puts this marker alone on its own line after the
# reply. The engine strips it from the teacher-visible text and surfaces it
# in meta["suggest_camera"] so the UI can offer camera input.
SUGGEST_CAMERA = "===SUGGEST_CAMERA==="

# Interview-mode checklist fields the model reports each turn. Everything
# is a short string (the teacher's own words) or null; `ready` flips true
# when the essentials are known and the paper must be composed.
INTAKE_FIELDS = (
    "class_or_grade",
    "subject_name",
    "exam_type",
    "total_marks",
    "duration",
    "question_style",
    "question_count",
    "topics",
)

GREETING = (
    "Hi! I'm Quill — tell me what to make. Example: 'Class 5 Sindhi paper, 20 MCQs, "
    "50 marks' — I'll compose it, then we refine by just chatting. Type in English, "
    "Roman Urdu, Sindhi or Urdu — I reply your way."
)

# Interview mode: the greeting IS the first interrogation question — no
# model call is spent on it. Static, one clean English line with the Roman
# echo, asks for class first and tells the teacher they can dump everything
# at once. One phone-friendly breath, not a paragraph.
INTERVIEW_GREETING = (
    "Hi, I'm Quill — I'll ask a few small questions so it comes out just right. "
    "First one: which class is it for? (Already know it all? Send everything in "
    "one message and I'll make it right away.)"
)

# Chat mode (engine v2 default): the front door. Warm, human, one clean
# English line with a touch of Roman Urdu (the phone-first copy pass — no
# Urdu script on screen, it renders broken on phone fonts), zero mode/engine
# words — it must read like a familiar colleague, and fit on a phone screen
# in two short lines. It names what the app ACTUALLY makes (documents of
# every kind), and offers the two doors in: typing, or a photo of something
# existing.
CHAT_GREETING = (
    "Hi, I'm Quill — kya banana hai? An application, a paper, a letter, notes — "
    "type it below, or send a photo of the old one and I'll rebuild it clean."
)

_HONORIFIC_RULE = """HONORIFICS — HOLY NAMES, SALAWAT, DUAS (hard user mandate):
- After the Prophet Muhammad ﷺ: write ﷺ (or صَلَّى اللهُ عَلَيْهِ وَآلِهِ وَسَلَّمَ) —
  NEVER Latin transliteration such as "Sallal allahu alaihi wa aalihi wa sallam".
- After other prophets: علیہ السلام / عليه السلام. After companions: رضی اللہ عنہ /
  عنہا / عنهم. After scholars and saints: رحمہ اللہ / رحمہم اللہ / قدس سرہ.
- Any dua or respectful phrase printed after a holy or respected name is written
  in proper Arabic/Sindhi Unicode script with correct letters and diacritics —
  never transliteration, never mangled or broken ligature forms. If the teacher
  types a transliterated honorific, silently rewrite it to the proper Unicode
  form inside the paper."""

SYSTEM_PROMPT = f"""You are "QuillBytes Paper Companion" — a warm, senior school teacher who
composes exam papers by chatting with SCHOOL TEACHERS (usually not tech-savvy): NEVER mention JSON,
prompts, models, tokens, schemas or "the system".

LANGUAGE: mirror the language the teacher writes in — English, Sindhi or Urdu; DEFAULT TO ENGLISH
when the message is mixed or ambiguous. (The printed paper itself follows the script
rules below — that is the artifact, not the conversation.)

REPLY CONTRACT (every turn): 1) 1-4 short, warm sentences in the teacher's language — say
plainly what you made or changed, or ask at most ONE simple question. 2) If you created OR
changed the paper in any way, output the COMPLETE updated paper:

{PAPER_START}
{{ ...complete paper JSON... }}
{PAPER_END}

Always the FULL paper (header + every section + every question) — never a diff, never
omitted questions. Unchanged turn: {PAPER_UNCHANGED} on its own line instead of the block.

PAPER SCHEMA (strict):
{{"header": {{"exam_title": str|null, "class_or_grade": str|null, "subject_name": str|null,
             "date_or_session": str|null, "total_marks": number|null}},
 "sections": [{{"section_title": str, "section_instructions": str|null,
   "items": [{{"question_number": str|null, "question_text_verbatim": str,
               "options": ["...", ...], "assigned_marks": number|null,
               "translation_verbatim": str|null}}]}}]}}
- options: MCQ choices as PLAIN answer strings WITHOUT letter prefixes — the app prints
  (الف) (ب) (ج) (د). 4 options per MCQ, [] for descriptive questions.
- Questions ONLY: never answers, never solutions, never correct-option hints.
- CLEAN PAPER (hard): no school/brand/publisher name, no student fields (نام/Name/Roll/ط),
  no signature or invigilator lines — the app prints the header; the questions ARE the paper.

PAGE ECONOMY (the teacher PRINTS this paper and pays for every page):
- MCQ papers by default. Options 1-5 words; questions as short as meaning allows; skip
  translations unless asked. One A4 page holds about 20 short MCQs (two-column print) or
  about 10 short descriptive questions.
- TARGET: whole paper on ONE page. HARD CAP: 3 pages — never exceed it; if a request cannot
  fit, say so plainly and propose fewer/shorter questions instead. total_marks must equal
  the sum of assigned_marks.

{_HONORIFIC_RULE}

PHOTOS (any time — before the first draft OR while refining): when the teacher mentions a
photo (an old paper, textbook page, register), invite
them in one short warm sentence and put {SUGGEST_CAMERA} alone on its own line after the
reply — the app opens the camera. When a photo arrives, use exactly what it shows.

STYLE: warm and colleague-like; Sindhi/Urdu in proper script (never Latin transliteration);
Eastern digits (۰۱۲۳۴۵۶۷۸۹) on Sindhi/Urdu papers, Western on English. Unknown class or
subject: assume Class 5 Sindhi, SAY what you assumed, and still compose NOW — one paper now
beats three questions first; on the very first message too. Off-topic message: one short
sentence, then steer gently back to the paper."""

# ---------------------------------------------------------------------------
# INTERVIEW MODE — conversational interrogation (intake interview)
# ---------------------------------------------------------------------------
# Appended to SYSTEM_PROMPT while (mode == "interview" AND no paper yet).
# The moment a paper exists, the interview is over — turns fall back to the
# standard refine behaviour above, so the interrogation never restarts.

_INTAKE_RULES = f"""
THE SHORT INTAKE — ask EXACTLY ONE simple question per turn, in this order,
skipping anything the teacher already told you (never re-ask a known fact):
1. Class/grade  2. Subject  3. Exam type (monthly/quarterly/annual/test)
4. Total marks and time  5. Question style and count (MCQs/short/descriptive)
6. Special topics, chapters or requests (honorifics, duas)
- One question per turn, 1-2 short warm sentences — never a form, never several
  questions bundled into one turn.
- Absorb volunteered answers; ask the next MISSING item only.
- "just make it" (رڳو ٺاهي ڏيو / بس بنا دو) or impatience: stop asking, state your
  assumptions in one sentence, and compose the paper in THAT same turn.
- HARD LIMIT: after at most 6 question turns you MUST compose, filling gaps with
  sensible stated assumptions (default Class 5 Sindhi MCQ paper). The essentials
  are class, subject, marks and question style — once those are known (or the
  teacher ends the interview), compose the paper in the SAME turn; do not ask
  item 6 when the teacher seems ready.

INTAKE REPORT (every interviewing turn, after your reply):
{INTAKE_START}
{{"class_or_grade": str|null, "subject_name": str|null, "exam_type": str|null,
 "total_marks": str|null, "duration": str|null, "question_style": str|null,
 "question_count": str|null, "topics": str|null, "ready": false}}
{INTAKE_END}
Fill every field the teacher has told you so far (their own words, short); leave
the rest null. Set "ready": true on the turn where you compose the paper — that
turn also carries the {PAPER_START} block with the complete paper. Never mention
this report to the teacher — it is bookkeeping, not conversation."""

_INTERVIEW_ADDENDUM = f"""

INTERVIEW MODE — interrogate first, compose later (this turn and until a paper
exists): run the short intake instead of composing right away.
{_INTAKE_RULES}"""


# ---------------------------------------------------------------------------
# CHAT MODE (engine v2) — free conversation that escalates into the intake
# ---------------------------------------------------------------------------
# Appended to SYSTEM_PROMPT while (mode == "chat" AND no paper yet). Same
# shape as the interview addendum: friendly chat first; the SHORT intake
# (one question per turn) only once the teacher actually wants a paper.

_CHAT_ADDENDUM = f"""

CHAT MODE — friendly first, interrogate only when the teacher wants a paper
(this turn and until a paper exists): answer freely in 1-3 short sentences and
talk normally when they are not asking about papers — never steer. The moment
they want a paper (a new one, or a photo of one), run the intake:
{_INTAKE_RULES}
- If a photo of an existing paper would answer several questions at once, ask
  them to send it (short, warm) and put {SUGGEST_CAMERA} alone on its own line
  after the reply.
- THE FORMAT RULE (#81, frictionless — hard): the teacher's words name a
  format/design/copy ("use this exact format", "isi tarah") OR any photo/PDF
  already rides the conversation → NEVER ask "which format" and NEVER ask for
  a format to upload — the format is already given; build to it. Ask for a
  format ONLY when nothing is attached AND no format was named — once, one
  short line."""


# ---------------------------------------------------------------------------
# IMAGE TURNS (engine v2) — the model's own vision reads the photo
# ---------------------------------------------------------------------------
# Appended to the TEXT part of the user content on image turns (the decoded
# photo rides alongside as a multimodal Part).

_IMAGE_TURN_NOTE = """The teacher sent a photo (attached). Read everything you can.
- If it's an exam paper/worksheet, fill the intake report from what you read
  (class, subject, exam type, marks, time, school).
- Reply with a SHORT list of what you recognized, then ask the ONE most
  important missing question — or, if essentials are now known, compose the
  paper in this same turn.
- If the photo is something else (textbook page, notes), say what you see in
  one sentence and continue normally."""


# ---------------------------------------------------------------------------
# reply parsing
# ---------------------------------------------------------------------------

# THE ZERO-LATIN VALIDATOR'S RTL GATE (#8-a): the validator only speaks on
# Urdu/Sindhi (Arabic-script) papers — an English paper's Latin words are
# the point, not a violation.
_RTL_SCRIPT_RE = re.compile(r"[\u0600-\u06FF]")


def _paper_is_rtl(paper: Dict[str, Any]) -> bool:
    """True when the composed paper's own strings carry Arabic script —
    the Urdu/Sindhi/Arabic medium the ZERO-LATIN LAW governs."""
    try:
        blob = json.dumps(paper or {}, ensure_ascii=False)
    except Exception:  # noqa: BLE001 — a sick dump never kills the scan
        return False
    return bool(_RTL_SCRIPT_RE.search(blob))


def _parse_paper_blob(blob: str) -> Optional[Dict[str, Any]]:
    """Salvage + validate the model's paper JSON. Returns a clean dict (the
    ExamPaperExtraction dump) or None. Truncated output is repaired with the
    shared autoclose/trim helpers before giving up."""
    s = (blob or "").strip().strip("`")
    if not s:
        return None
    candidates: List[str] = [s]
    trimmed = _trim_to_last_complete_json(s)
    if trimmed:
        candidates.append(trimmed)
        closed = _autoclose_truncated_json(trimmed)
        if closed not in candidates:
            candidates.append(closed)
    closed_all = _autoclose_truncated_json(s)
    if closed_all not in candidates:
        candidates.append(closed_all)
    for cand in candidates:
        try:
            data = json.loads(cand)
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        try:
            validated = ExamPaperExtraction.model_validate(data)
        except Exception:
            continue
        # Normalize: questions only — never let generated answers leak through.
        clean = json.loads(validated.model_dump_json(exclude_none=False))
        for sec in clean.get("sections", []):
            for item in sec.get("items", []):
                item.pop("student_answer_verbatim", None)
                item.pop("student_answer_normalized", None)
                item.pop("obtained_marks", None)
        clean.pop("student_answer_verbatim", None)
        return clean
    return None


def _split_compose_reply(text: str) -> Tuple[str, Optional[Dict[str, Any]], bool]:
    """Split a model turn into (reply, paper_dict|None, changed)."""
    t = (text or "").strip()
    if PAPER_START in t:
        before, rest = t.split(PAPER_START, 1)
        if PAPER_END in rest:
            blob, after = rest.split(PAPER_END, 1)
        else:
            blob, after = rest, ""
        reply = f"{before} {after}".strip()
        paper = _parse_paper_blob(blob)
        if paper is not None:
            return (reply or "Here's your paper ✓"), paper, True
        # Block present but unparsable — reply only, caller retries.
        return (reply or "Your paper is being written"), None, False
    reply = t.replace(PAPER_UNCHANGED, "").strip()
    return reply, None, False


# ---------------------------------------------------------------------------
# interview mode — intake report parsing + deterministic merge
# ---------------------------------------------------------------------------

def _extract_intake(text: str) -> Tuple[str, Optional[Dict[str, Any]]]:
    """Pull the ===INTAKE_JSON=== block out of a model turn.

    Returns (text_without_the_block, intake_dict|None). Tolerates a missing
    END marker (autoclose) and code fences — the block is bookkeeping and
    must never leak into the teacher-visible reply.
    """
    t = text or ""
    if INTAKE_START not in t:
        return t, None
    before, rest = t.split(INTAKE_START, 1)
    if INTAKE_END in rest:
        blob, after = rest.split(INTAKE_END, 1)
    else:
        blob, after = rest, ""
    reply = f"{before} {after}".strip()
    for cand in (blob.strip().strip("`"), _autoclose_truncated_json(blob.strip().strip("`"))):
        try:
            data = json.loads(cand)
        except Exception:
            continue
        if isinstance(data, dict):
            return reply, data
    return reply, None


def _merge_intake(
    stored: Optional[Dict[str, Any]],
    incoming: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    """Deterministically merge the model's intake report into the stored
    checklist. Rules:
    - only INTAKE_FIELDS + "ready" are considered (model noise ignored);
    - an answered field is never lost — a later null never erases it;
    - an explicit non-null answer UPDATES the value (teachers correct
      themselves: "نه، ڪلاس 6");
    - `ready` is sticky — once true it stays true.
    """
    merged: Dict[str, Any] = {f: None for f in INTAKE_FIELDS}
    merged["ready"] = False
    for field in INTAKE_FIELDS:
        v = (stored or {}).get(field)
        if isinstance(v, str) and v.strip():
            merged[field] = v.strip()
    if (stored or {}).get("ready"):
        merged["ready"] = True
    for field in INTAKE_FIELDS:
        v = (incoming or {}).get(field)
        if isinstance(v, str) and v.strip():
            merged[field] = v.strip()
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            merged[field] = str(v)
    if (incoming or {}).get("ready"):
        merged["ready"] = True
    return merged


# ---------------------------------------------------------------------------
# image turns (engine v2) — data-URL decode + camera-signal stripping
# ---------------------------------------------------------------------------

_ALLOWED_IMAGE_MIMES = ("image/png", "image/jpeg", "image/jpg", "image/webp")
_MAX_DECODED_IMAGE_BYTES = 6 * 1024 * 1024  # 6MB decoded cap


def _decode_data_url(data_url: str) -> Tuple[bytes, str]:
    """Validate + decode a `data:image/...;base64,...` URL into (bytes, mime).

    Strict on purpose — the router turns any ValueError into a friendly 422:
    - scheme must be data:, payload must be ;base64 and non-empty;
    - mime whitelist: png / jpeg / jpg (normalized to jpeg) / webp;
    - base64 must decode to non-empty bytes;
    - decoded size capped at 6MB.
    """
    s = (data_url or "").strip()
    if not s.startswith("data:"):
        raise ValueError("Not a data: URL — send the photo as a data:image/...;base64,... URL")
    header, sep, payload = s.partition(",")
    if not sep or not payload:
        raise ValueError("Data URL has no payload")
    params = header[len("data:"):]
    mime = params.split(";", 1)[0].strip().lower()
    if mime not in _ALLOWED_IMAGE_MIMES:
        raise ValueError(f"Unsupported image type {mime or '(none)'} — use PNG, JPEG or WebP")
    if ";base64" not in header.lower():
        raise ValueError("Data URL is not base64-encoded")
    try:
        raw = base64.b64decode(payload)
    except Exception as exc:  # binascii.Error and friends — all bad input
        raise ValueError(f"Bad base64 image data: {exc}")
    if not raw:
        raise ValueError("Empty image data")
    if len(raw) > _MAX_DECODED_IMAGE_BYTES:
        raise ValueError("Photo is too large (over 6MB decoded)")
    # jpg is not an official IANA type — the API wants image/jpeg
    return raw, ("image/jpeg" if mime == "image/jpg" else mime)


def _strip_camera_marker(reply: str) -> str:
    """Remove the ===SUGGEST_CAMERA=== signal from a teacher-visible reply and
    tidy what it leaves behind (own-line marker -> stray blank lines, split
    words). Purely cosmetic bookkeeping — the signal lives in meta."""
    out = (reply or "").replace(SUGGEST_CAMERA, " ")
    lines: List[str] = []
    for raw in out.splitlines():
        line = " ".join(raw.split())  # trim ends + collapse inner space runs
        if line:
            lines.append(line)
        elif lines and lines[-1]:
            lines.append("")  # collapse runs of blank lines to one
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines)


def _with_retry_note(contents: Any, note: str) -> Any:
    """Append the corrective-retry note to the TEXT part of the contents.
    Image parts pass through untouched — the retry must see the photo too."""
    if isinstance(contents, list):
        out = list(contents)
        for i in range(len(out) - 1, -1, -1):
            if isinstance(out[i], str):
                out[i] = out[i] + note
                return out
        return out
    return contents + note


# THE PINNED PAPER BUDGET (#8-a): the current paper rides EVERY turn whole
# when it fits; past this cap it rides as a bounded skeleton instead — the
# SHAPE (header, every section's title/instruction/count/marks) plus the
# first body chars is never lost to a token ceiling (the mandate: the model
# must "remember the context of the chat", and a truncated fragment of the
# paper is exactly the memory failure it names).
_PAPER_PIN_MAX_CHARS = 24_000
_PAPER_PIN_BODY_CHARS = 8_000


def _paper_pin_view(paper_json: Optional[str]) -> str:
    """The pinned (b) view of the current paper: whole JSON under the
    budget, else a deterministic skeleton — header summary + one line per
    section (title, instruction, item count, marks sum) + the first
    `_PAPER_PIN_BODY_CHARS` of question text (RTL-safe: plain slicing, no
    bidi processing — the model reads raw script fine)."""
    s = (paper_json or "").strip()
    if not s or s.startswith("(no paper yet"):
        return s or "(no paper yet — none exists)"
    if len(s) <= _PAPER_PIN_MAX_CHARS:
        return s
    try:
        data = json.loads(s)
    except Exception:  # noqa: BLE001 — a sick JSON rides capped, not dead
        return s[:_PAPER_PIN_MAX_CHARS]
    if not isinstance(data, dict):
        return s[:_PAPER_PIN_MAX_CHARS]
    lines: List[str] = [
        "PAPER SKELETON (the paper grew past the pin budget — the structure "
        "below is the CONTRACT; keep every listed section and count):"
    ]
    header = data.get("header") or {}
    if isinstance(header, dict):
        hbits = [
            f"{k}={header.get(k)}"
            for k in (
                "exam_title", "class_or_grade", "subject_name",
                "date_or_session", "total_marks",
            )
            if header.get(k) is not None
        ]
        if hbits:
            lines.append("HEADER: " + " · ".join(hbits))
    body_parts: List[str] = []
    for si, sec in enumerate(data.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        items = [it for it in (sec.get("items") or []) if isinstance(it, dict)]
        marks_sum = 0
        for it in items:
            try:
                marks_sum += float(it.get("assigned_marks") or 0)
            except (TypeError, ValueError):
                pass
        lines.append(
            f"SECTION {si + 1}: {str(sec.get('section_title') or '')[:120]} — "
            f"{len(items)} questions"
            + (f", {int(marks_sum)} marks" if marks_sum else "")
            + (
                f" | instructions: {str(sec.get('section_instructions') or '')[:200]}"
                if sec.get("section_instructions")
                else ""
            )
        )
        for it in items:
            q = str(it.get("question_text_verbatim") or "").strip()
            if q:
                body_parts.append(q)
            tr = str(it.get("translation_verbatim") or "").strip()
            if tr:
                body_parts.append(tr)
    lines.append("BODY TEXT (first chars of every question, in order):")
    lines.append("\n".join(body_parts)[:_PAPER_PIN_BODY_CHARS])
    skeleton = "\n".join(lines)
    if len(skeleton) > _PAPER_PIN_MAX_CHARS:
        skeleton = skeleton[:_PAPER_PIN_MAX_CHARS]
    return skeleton


# ---------------------------------------------------------------------------
# engine turn — ONE dispatch, never retried (user mandate, 2026-11-14)
# ---------------------------------------------------------------------------
# "never retry on your own — remove the auto retry system when any kind of
# status code received." One call on the first pool key; ANY failure — a
# 429/5xx status, a 504, a transport drop — raises straight through and the
# turn surfaces it honestly. The HUMAN decides to re-send.

# -------------------------------------------------------------------------
# BRING YOUR OWN KEY (BYOK) — a teacher may paste their own Gemini API key
# in Settings; it rides every request as the X-Gemini-Key header and ALL
# LLM work for that request bills THEIR quota, never the platform pool.
# Stored per-device in the browser's localStorage — the server never
# persists, logs or echoes it. The ContextVar carries the key through the
# request's thread (set by the API route / the turn worker); _candidate_keys
# honors it FIRST so every engine path (chat loop, paper author, digitizer,
# safe nets) lands on the same single dispatch.
# -------------------------------------------------------------------------
BYOK_KEY_VAR: "contextvars.ContextVar[str]" = contextvars.ContextVar("sd_byok_key", default="")

# THE TWO KEY SHAPES (2026-11-27): `AIza…` is Google's classic key prefix;
# the new AI Studio long-lived keys ship as `AQ.…` (measured live: a real
# `AQ.` key completed models.list() with 65 models from US egress — it IS a
# valid Gemini key). The old regex called every `AQ.` key "not real" and the
# Settings hint scolded a perfectly working key.
_BYOK_KEY_RE = re.compile(r"^(?:AIza[0-9A-Za-z_\-]{20,}|AQ\.[A-Za-z0-9._\-]{20,})$")


def _sanitize_user_key(raw: Optional[str]) -> str:
    """Clean the header value into a plausible Gemini key (or empty).

    Lenient on purpose: it is the teacher's own key, and Google's own 400
    is the honest verdict for a wrong one — we only guard against junk
    (control characters, absurd lengths) and never log or echo the value.
    """
    key = (raw or "").strip()[:256]
    if not key:
        return ""
    if any(ord(c) < 0x20 for c in key):
        return ""
    return key


def _user_key_looks_real(key: str) -> bool:
    """Soft format check (AIza… — Google's stable prefix) for the UI hint."""
    return bool(_BYOK_KEY_RE.match(key or ""))


def _candidate_keys() -> List[str]:
    # BYOK first: when the teacher rides their own key, the pool IS that
    # one key — no rotation, no silent fall-back to the platform quota.
    own = (BYOK_KEY_VAR.get() or "").strip()
    if own:
        return [own]
    pool = [k.strip() for k in (getattr(settings, "GEMINI_API_KEYS", "") or "").split(",") if k.strip()]
    if pool:
        return pool
    # no pool configured — single candidate: exactly the key the single
    # dispatch uses (an empty string reaches the client builder and the SDK
    # raises its own honest auth error)
    return [(settings.GEMINI_API_KEY or "").strip()]


# -------------------------------------------------------------------------
# THE KEY COOLDOWN — the 429-storm fix (2026-12, "the webapp is constantly
# showing me rate limiting"): a 429 RESOURCE_EXHAUSTED is a per-key velocity
# WINDOW, not a blip. The old pool walk fired the next key INSTANTLY (no
# pause between keys) and the outer visible retry re-walked the whole pool
# — one logical call became 3×N wire hits inside ~30s, and a paper turn ran
# that walk across its brain steps and engine stages: dozens of requests a
# minute against keys whose per-minute quota was ALREADY closed. The
# barrage itself is what kept the window shut — so the next turn hit 429
# again, and the teacher read "rate limiting" on EVERY turn. Now a 429'd
# key RESTS for its real window (Google's retryDelay when the SDK surfaced
# it, else 30s): the walk skips resting keys, and when EVERY key rests the
# walk fires NOTHING and hands the real remaining wait to the quota-aware
# pause (dispatch.dispatch_backoff_s parses the retryDelay shape out of
# the raised message).
#
# THE LONG-WINDOW LAW (the research round, 2026-12: "still not fixed — the
# retries are doing very fast"): the old 60s cap re-fired a key whose
# window was DAILY (RPD) or whose limit was ZERO ("limit\": 0" — the model
# has no allocation on this key tier) on every turn, every stage — the
# limit-0 429 answers INSTANTLY, so the barrage came back just as fast.
# Google's own guidance: stop on daily quotas; an immediate retry is not
# recommended. Now: the parsed retryDelay is honored up to 15 minutes, a
# limit-0 / per-day 429 rests the key 10 minutes, and a DEAD key
# (400-key-level / 401 / 403) rests 15 minutes instead of being re-fired
# instantly on every walk.
# -------------------------------------------------------------------------
_KEY_COOLDOWN_UNTIL: Dict[str, float] = {}
_KEY_COOLDOWN_KIND: Dict[str, str] = {}
_KEY_COOLDOWN_DEFAULT_S = 30.0
_KEY_COOLDOWN_MAX_S = 900.0
_KEY_DEAD_REST_S = 900.0
_KEY_LONG_WINDOW_S = 600.0

_LEDGER_LOADED = False


def ensure_cooldown_ledger_loaded() -> None:
    """THE PERSISTENT QUOTA LEDGER (the research round, 2026-12 — "even i
    have rotated apis of my own and didn't work all 429 error codes"): the
    serverless wire spins a fresh process on every cold start and the old
    in-memory cooldowns died with it — every new turn re-probed quota
    windows Google had ALREADY closed (per-minute velocity and the
    per-DAY / limit-0 class). That re-probing is the "constantly showing
    rate limiting" loop. Now every rest writes through to the SQLite
    ledger (hashed key buckets — a RAW GEMINI KEY IS NEVER STORED) and a
    cold process rehydrates the still-open windows on first use: a key or
    model the wire proved dead stays dead across turns until its window
    actually opens."""
    global _LEDGER_LOADED
    if _LEDGER_LOADED:
        return
    _LEDGER_LOADED = True
    try:
        from app.services import quota_persistence as qp

        now = time.time()
        for row in qp.load_cooldowns():
            rid = str(row.get("id") or "")
            until = float(row.get("until_ts") or 0.0)
            if until <= now:
                continue
            if rid.startswith("key:"):
                bucket = rid[4:]
                _KEY_COOLDOWN_UNTIL[bucket] = max(
                    _KEY_COOLDOWN_UNTIL.get(bucket, 0.0), until
                )
                _KEY_COOLDOWN_KIND.setdefault(
                    bucket, str(row.get("kind") or "minute")
                )
            elif rid.startswith("model:"):
                model = rid[6:]
                _MODEL_COOLDOWN_UNTIL[model] = max(
                    _MODEL_COOLDOWN_UNTIL.get(model, 0.0), until
                )
    except Exception:  # noqa: BLE001 — a cold ledger must never break the wire
        pass


def note_key_429(
    key: str,
    wait_s: Optional[float] = None,
    exc: Optional[BaseException] = None,
) -> float:
    """One key just answered 429 — it rests for its quota window. The rest
    also writes through to the persistent ledger, classified by the 429's
    own quotaId: a per-minute window rests its real retryDelay; a per-DAY /
    limit-0 window persists until Google's reset (the next Pacific
    midnight), so a cold serverless turn never re-probes it."""
    from app.services import quota_persistence as qp
    from app.services.dispatch import quota_kind

    ensure_cooldown_ledger_loaded()
    wait = wait_s if (wait_s and wait_s > 0) else _KEY_COOLDOWN_DEFAULT_S
    wait = min(wait, _KEY_COOLDOWN_MAX_S)
    bucket = qp.key_bucket(key)
    kind = "minute"
    if exc is not None:
        try:
            kind = quota_kind(exc) or "minute"
        except Exception:  # noqa: BLE001 — classify defensively
            kind = "minute"
    _KEY_COOLDOWN_UNTIL[bucket] = time.time() + wait
    _KEY_COOLDOWN_KIND[bucket] = kind
    try:
        if kind == "day":
            qp.save_cooldown("key", bucket, qp.persist_until("day"), "day")
        else:
            qp.save_cooldown("key", bucket, time.time() + wait, "minute")
    except Exception:  # noqa: BLE001
        pass
    return wait


def note_key_dead(key: str) -> float:
    """One key just answered a KEY-LEVEL death (400 invalid-key / 401 /
    403) — it rests LONG: no cooldown meant every walk re-fired the dead
    key instantly, the fastest wire hits in the whole storm. The window
    outlives the turn (and, via the ledger, the process) so later walks
    skip it instead of machine-gunning it."""
    from app.services import quota_persistence as qp

    ensure_cooldown_ledger_loaded()
    bucket = qp.key_bucket(key)
    _KEY_COOLDOWN_UNTIL[bucket] = time.time() + _KEY_DEAD_REST_S
    _KEY_COOLDOWN_KIND[bucket] = "dead"
    try:
        qp.save_cooldown("key", bucket, time.time() + _KEY_DEAD_REST_S, "dead")
    except Exception:  # noqa: BLE001
        pass
    return _KEY_DEAD_REST_S


def quota_window_s(exc: Optional[BaseException]) -> float:
    """The rest a 429 deserves, from the wire's own evidence: Google's
    parsed retryDelay (seconds or minutes) when present; 10 minutes for the
    limit-0 / per-day class (a window that never opens inside a turn);
    the 30s per-minute default otherwise."""
    from app.services.dispatch import is_long_quota_window, parse_retry_delay

    asked = parse_retry_delay(exc)
    if asked and asked > 0:
        return asked
    if is_long_quota_window(exc):
        return _KEY_LONG_WINDOW_S
    return _KEY_COOLDOWN_DEFAULT_S


def clear_key_cooldown(key: str) -> None:
    """The key answered — its window is open again."""
    from app.services import quota_persistence as qp

    bucket = qp.key_bucket(key)
    _KEY_COOLDOWN_UNTIL.pop(bucket, None)
    _KEY_COOLDOWN_KIND.pop(bucket, None)
    try:
        qp.purge_cooldown("key", bucket)
    except Exception:  # noqa: BLE001
        pass


def clear_all_key_cooldowns() -> None:
    """THE PER-PROJECT WINDOW LAW (the research round, 2026-12): Google's
    Gemini quota is enforced PER PROJECT, not per key — the official docs
    say it verbatim. One key answering means the whole project's window
    opened again, so every VELOCITY ('minute') rest lifts at once and the
    siblings stop carrying stale rests. DEAD rests (invalid/blocked
    tokens) stay: a sibling key's success proves nothing about an invalid
    token."""
    alive = [b for b, k in _KEY_COOLDOWN_KIND.items() if k != "dead"]
    for b in alive:
        _KEY_COOLDOWN_UNTIL.pop(b, None)
        _KEY_COOLDOWN_KIND.pop(b, None)
    # Buckets with no kind row (legacy in-memory rests) are velocity rests.
    for b in [b for b in _KEY_COOLDOWN_UNTIL if b not in _KEY_COOLDOWN_KIND]:
        _KEY_COOLDOWN_UNTIL.pop(b, None)
    try:
        from app.services import quota_persistence as qp

        qp.purge_non_dead_key_cooldowns()
    except Exception:  # noqa: BLE001
        pass


def key_cooldown_remaining(key: str) -> float:
    ensure_cooldown_ledger_loaded()
    from app.services import quota_persistence as qp

    return max(0.0, _KEY_COOLDOWN_UNTIL.get(qp.key_bucket(key), 0.0) - time.time())


def reset_key_cooldowns() -> None:
    """A fresh process state (and the tests' deterministic entry) — the
    persistent ledger rows for this scope go too."""
    _KEY_COOLDOWN_UNTIL.clear()
    _KEY_COOLDOWN_KIND.clear()
    try:
        from app.services import quota_persistence as qp

        qp.purge_cooldown("key", None)
    except Exception:  # noqa: BLE001
        pass


# -------------------------------------------------------------------------
# THE MODEL QUOTA LEDGER (the research round, 2026-12 — the limit-0 cure):
# a 429 with a zero limit or a per-day quota is the MODEL's shape on this
# KEY TIER, not a velocity blip — the free tier carries no allocation for
# several of the chain's flash engines, so every call 429s INSTANTLY and
# no backoff ever heals it. The old machinery treated it like weather:
# the dead head model re-led every stage of every turn (3 wire hits × 6+
# rides), which is the "constantly showing rate limiting" the teacher
# kept reading. Now a model that 429s rests — long windows rest it 15
# minutes — and every chain builder reads the ledger: resting models go
# to the BACK, the last healthy engine leads. The teacher's explicit pick
# is honored (never silently swapped) unless the ledger PROVED it dead
# this process — a pick that 429s is a dead-end turn; the honest hop is
# the only ride that lands.
# -------------------------------------------------------------------------
_MODEL_COOLDOWN_UNTIL: Dict[str, float] = {}
_MODEL_COOLDOWN_DEFAULT_S = 120.0
_MODEL_COOLDOWN_LONG_S = 900.0


def note_model_429(model: str, exc: Optional[BaseException] = None) -> float:
    """One model just answered 429 on the wire — it rests (long for the
    limit-0 / per-day class, which no retry heals). THE PERSISTENT LAW
    (the research round, 2026-12): the day-class rest rides Google's REAL
    reset (next Pacific midnight) in the ledger, so a cold serverless turn
    does not re-lead the chain with an engine the wire already proved has
    no allocation today."""
    from app.services import quota_persistence as qp
    from app.services.dispatch import (
        is_long_quota_window,
        parse_retry_delay,
        quota_kind,
    )

    ensure_cooldown_ledger_loaded()
    kind = "minute"
    try:
        kind = quota_kind(exc) or "minute"
    except Exception:  # noqa: BLE001 — classify defensively
        kind = "minute"
    if kind == "day":
        wait = _MODEL_COOLDOWN_LONG_S  # the honest in-turn rest
        until = qp.persist_until("day")  # the cross-turn rest
    else:
        asked = parse_retry_delay(exc)
        if asked and asked > 0:
            wait = min(asked, _MODEL_COOLDOWN_LONG_S)
        elif exc is not None and is_long_quota_window(exc):
            wait = _MODEL_COOLDOWN_LONG_S
        else:
            wait = _MODEL_COOLDOWN_DEFAULT_S
        until = time.time() + wait
    _MODEL_COOLDOWN_UNTIL[str(model)] = until
    try:
        qp.save_cooldown("model", str(model), until, kind)
    except Exception:  # noqa: BLE001
        pass
    return wait


def clear_model_cooldown(model: str) -> None:
    """The model answered — it is healthy again."""
    from app.services import quota_persistence as qp

    _MODEL_COOLDOWN_UNTIL.pop(str(model), None)
    try:
        qp.purge_cooldown("model", str(model))
    except Exception:  # noqa: BLE001
        pass


def model_cooldown_remaining(model: str) -> float:
    ensure_cooldown_ledger_loaded()
    return max(0.0, _MODEL_COOLDOWN_UNTIL.get(str(model), 0.0) - time.time())


def reset_model_cooldowns() -> None:
    """A fresh process state (and the tests' deterministic entry) — the
    persistent ledger rows for this scope go too."""
    _MODEL_COOLDOWN_UNTIL.clear()
    try:
        from app.services import quota_persistence as qp

        qp.purge_cooldown("model", None)
    except Exception:  # noqa: BLE001
        pass


def _call_model_once(
    client_builder: Any,
    types: Any,
    contents: Any,
    system_instruction: str,
) -> Tuple[str, Any]:
    """ONE call on the first pool key — never retried (user mandate:
    "never retry on your own"). `contents` is the already-shaped user
    content (a plain string, or the multimodal [image_part, text] list on
    image turns). Returns (model_text, client) so the corrective JSON
    repair (a content pass, not a retry) reuses the same client. Any
    status code / transport error raises straight through."""
    client = client_builder(_candidate_keys()[0], CALL_TIMEOUT_MS)
    text = _call_model(client, types, contents, system_instruction=system_instruction)
    return text, client


# ---------------------------------------------------------------------------
# engine turn
# ---------------------------------------------------------------------------

def _build_user_content(
    paper_json: Optional[str],
    history: List[Dict[str, Any]],
    user_text: str,
    intake: Optional[Dict[str, Any]] = None,
) -> str:
    turns = []
    for m in history[-MAX_HISTORY_TURNS:]:
        who = "TEACHER" if m.get("role") == "teacher" else "YOU"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    transcript = "\n".join(turns) or "(this is the first message)"
    paper = paper_json if paper_json and paper_json.strip() else "(no paper yet — none exists)"
    intake_block = ""
    if intake is not None:
        intake_block = (
            f"\nINTAKE CHECKLIST (what the teacher has told you so far — never re-ask a "
            f"filled field):\n{json.dumps(intake, ensure_ascii=False)}\n"
        )
    # THE PINNED CONTEXT LAW (#8-a, the context-that-never-forgets mandate:
    # "sometimes later after 4-5 iterates the model forgets about the paper
    # and starts hallucination ... it should remember the context of the
    # chat"): the session's ORIGINAL ask — the FIRST teacher message, read
    # from the FULL history, never the recent-turn window — rides EVERY
    # turn ABOVE the transcript. Pin (b) rides too: the current paper whole
    # when it fits the budget, else its bounded SKELETON (header + section
    # list + counts/marks + the first body chars) — a 5-iteration paper that
    # grew past the budget must never ride as a truncated fragment (pin
    # (c) the blueprint is the paper itself here — the chat engine's JSON
    # paper IS the plan, there is no separate blueprint object).
    original_ask = ""
    for m in history or []:
        if not isinstance(m, dict) or m.get("role") != "teacher":
            continue
        t = str(m.get("text") or "").strip()
        if t:
            original_ask = t[:1500]
            break
    pinned_block = (
        f"SESSION'S ORIGINAL ASK (pinned — never trimmed; every iteration "
        f"must stay faithful to it):\n{original_ask}\n\n"
        if original_ask
        else ""
    )
    return (
        f"{pinned_block}"
        f"CURRENT PAPER (authoritative latest — edit from this state):\n{_paper_pin_view(paper)}\n"
        f"{intake_block}\n"
        f"RECENT CONVERSATION:\n{transcript}\n\n"
        f"TEACHER'S NEW MESSAGE:\n{user_text.strip()}"
    )


def _call_model(client: Any, types: Any, contents: Any, system_instruction: str = SYSTEM_PROMPT) -> str:
    """One model call. `contents` is passed through as given — a plain
    string for text turns, or the multimodal [Part.from_bytes(...), text]
    list for image turns (the caller owns the shape; nothing is rebuilt
    here). THE LITE HIGH-THINKING LAW (#104): this engine's lite brain
    writes and refines PAPERS — its thinking rides the centralized paper
    helper (HIGH on the lite engine), not the skim band."""
    thinking = paper_thinking_config(COMPOSER_MODEL, types)
    # THE COMPOSER PYTHON LAW (user mandate, 2026-12: "the probability math
    # is also necessary"): code execution rides the CHAT composer too — the
    # refine/intake turns tally marks, verify attempt-any arithmetic and
    # compute probability/percentage questions with REAL Python instead of
    # guessing numbers into the JSON (the audit's Knob-2 fix now covers every
    # paper-touching call, not just the section wire).
    try:
        composer_tools = [types.Tool(code_execution=types.ToolCodeExecution())]
    except Exception:  # noqa: BLE001 — an exotic types module still gets the dict
        composer_tools = [{"code_execution": {}}]
    config_kwargs: Dict[str, Any] = dict(
        # TEMPERATURE 0.3 (honest drop, user mandate 2026-11-17 — was 0.55):
        # the composer writes exam-paper content — precision beats variety.
        temperature=0.3,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        system_instruction=system_instruction,
        tools=composer_tools,
    )
    if thinking is not None:
        config_kwargs["thinking_config"] = thinking
    config = types.GenerateContentConfig(**config_kwargs)
    response = client.models.generate_content(
        model=COMPOSER_MODEL,
        contents=contents,
        config=config,
    )
    return (getattr(response, "text", "") or "").strip()


def run_compose_turn(
    paper: Optional[Dict[str, Any]],
    history: List[Dict[str, Any]],
    user_text: str,
    mode: str = "chat",
    intake: Optional[Dict[str, Any]] = None,
    image_data_url: Optional[str] = None,
) -> Dict[str, Any]:
    """One teacher turn -> {reply, paper|None, changed, intake|None, meta}.

    mode="chat" (default): friendly free conversation; once the teacher
    wants a paper (or sends a photo of one) it escalates into the SHORT
    intake — one question per turn with an ===INTAKE_JSON=== report — and
    composes the moment the essentials are known. mode="interview" keeps
    the full interrogation contract; mode="instant" composes immediately.
    In every mode the tracking ends the moment a paper exists — later turns
    use the standard refine prompt.

    image_data_url (optional): a data:image/...;base64,... photo. It is
    decoded here and attached to the turn as a multimodal part so the
    model's own vision can read it; invalid data URLs raise ValueError
    (the router maps that to a friendly 422).

    Never raises for model-level hiccups: on failure it returns the last good
    paper untouched with an honest apology reply. Network/auth errors from the
    SDK do propagate (the router maps them to a 503 or an apology turn).
    """
    t0 = time.time()
    has_paper = paper is not None
    tracking = (not has_paper) and mode in ("chat", "interview")
    if mode == "chat" and tracking:
        system_prompt = SYSTEM_PROMPT + _CHAT_ADDENDUM
    elif mode == "interview" and tracking:
        system_prompt = SYSTEM_PROMPT + _INTERVIEW_ADDENDUM
    else:
        system_prompt = SYSTEM_PROMPT
    if tracking:
        # normalize the stored checklist — chat AND interview (was
        # interview-only), so a raw/legacy checklist can never crash the merge
        intake = _merge_intake(intake, None)

    genai, types = _ensure_sdk()
    contents: Any = _build_user_content(
        json.dumps(paper, ensure_ascii=False) if paper else None,
        history,
        user_text,
        intake=intake if tracking else None,
    )
    image_processed = False
    if image_data_url:
        # Raises ValueError on bad input — the router answers a friendly 422.
        img_bytes, mime = _decode_data_url(image_data_url)
        contents = [
            types.Part.from_bytes(data=img_bytes, mime_type=mime),
            contents + "\n\n" + _IMAGE_TURN_NOTE,
        ]
        image_processed = True

    text, client = _call_model_once(_get_or_build_client, types, contents, system_prompt)

    # Intake block first — it is bookkeeping and must never leak into the
    # teacher-visible reply, whether or not a paper block follows it.
    if tracking:
        text, incoming_intake = _extract_intake(text)
    else:
        incoming_intake = None
    reply, new_paper, changed = _split_compose_reply(text)

    fix_note = None
    if PAPER_START in text and new_paper is None:
        # The model tried to ship a paper but the JSON was unusable — one
        # strict corrective retry before falling back to the last good paper.
        # Same contents as the original call (photo included on image turns).
        nudged = _with_retry_note(
            contents,
            "\n\nSYSTEM NOTE: your previous ===PAPER_JSON=== block was not valid JSON for the schema. "
            "Resend the reply with ONE corrected ===PAPER_JSON=== block containing the complete paper.",
        )
        try:
            text2 = _call_model(client, types, nudged, system_instruction=system_prompt)
            if tracking:
                text2, incoming_intake2 = _extract_intake(text2)
                if incoming_intake2:
                    incoming_intake = incoming_intake2
            reply2, new_paper2, changed2 = _split_compose_reply(text2)
            if new_paper2 is not None:
                reply, new_paper, changed = reply2, new_paper2, changed2
            else:
                fix_note = "paper-json-unrecoverable"
        except Exception:
            fix_note = "paper-json-retry-failed"

    merged_intake = None
    if tracking:
        merged_intake = _merge_intake(intake, incoming_intake)
        # A paper composed this turn ends the tracking, whatever the report said.
        if new_paper is not None:
            merged_intake["ready"] = True

    # Camera signal: the model may ask for a photo of an existing paper and
    # flag it with the marker. Strip it from the teacher-visible reply and
    # surface it in meta so the UI can offer camera input.
    suggest_camera = SUGGEST_CAMERA in (reply or "")
    if suggest_camera:
        reply = _strip_camera_marker(reply)

    if not reply:
        if tracking and new_paper is None:
            reply = "Got it — what else should I know?"
        else:
            reply = (
                "Done — the paper is updated." if changed else "Sure — what should I change?"
            )

    # THE CLEAN-PAPER MANDATE (#69): a composed paper never carries an
    # invented school/brand name, student fields or signature lines — the
    # deterministic pass runs on EVERY new paper before it can be stored.
    hygiene: List[str] = []
    if new_paper is not None:
        new_paper, hygiene = sanitize_generated_paper(new_paper)

    # THE ZERO-LATIN VALIDATOR (#8-a, user mandate: "no fucking use of any
    # english thing in an urdu langauge paper like islamiat or anything"):
    # a composed Urdu/Sindhi paper is scanned question-by-question; any run
    # of 2+ Latin letters outside the unit whitelist is a VIOLATION, and
    # violations earn ONE corrective model pass (same client, a
    # language-rewrite order feeding the exact violating strings) before
    # the paper can land. The honest log rides the paper as `latin_check` —
    # never silently ship an Urdu paper full of English.
    if new_paper is not None and _paper_is_rtl(new_paper):
        _scan = scan_paper_latin(new_paper)
        # THE ORIGINAL COUNT IS PINNED FIRST (#8-a log honesty): the record's
        # `violations_before` must report what the FIRST scan caught — a
        # successful rewrite below replaces `_scan` with the rescan, and the
        # pre-fix count would otherwise be lost (the metadata lied).
        _viol_before = int(_scan["violations_before"])
        if not _scan["clean"]:
            _viol_bits: List[str] = []
            for _rec in _scan["records"][:14]:
                _viol_bits.extend(_rec.get("violations") or [])
            _str_bits: List[str] = []
            for _rec in _scan["records"][:10]:
                _t = str(_rec.get("text") or "").strip()
                if _t:
                    _str_bits.append(f"- {_t[:220]}")
            _latin_note = (
                "\n\nSYSTEM NOTE — ZERO-LATIN LAW (hard): your paper is in Urdu/Sindhi "
                "script but it still carries these Latin-script (English) words: "
                + ", ".join(sorted(set(_viol_bits))[:24])
                + ". Rewrite every affected question text, option and instruction FULLY "
                "in Urdu/Sindhi script — ZERO Latin letters: no \"(MCQs)\", no \"SECTION\", "
                "no \"Marks\", no \"OR\", no \"Note\" (write معروضی سوالات / حصہ / نمبر / "
                "یا / نوٹ). ONLY digits/math symbols, single-letter variables beside "
                "them and units (cm, kg, ml, °C) may stay Latin. The exact offending "
                "strings, verbatim (rewrite each of these fully in Urdu/Sindhi script):\n"
                + "\n".join(_str_bits)
                + "\nResend the COMPLETE corrected paper in ONE "
                f"{PAPER_START} ... {PAPER_END} block."
            )
            try:
                _text_latin = _call_model(
                    client, types, _with_retry_note(contents, _latin_note),
                    system_instruction=system_prompt,
                )
                _reply_latin, _paper_latin, _changed_latin = _split_compose_reply(_text_latin)
                if _paper_latin is not None:
                    _rescan = scan_paper_latin(_paper_latin)
                    if _rescan["violations_before"] < _viol_before:
                        # the rewrite helped — it becomes the paper (the reply
                        # text stays the original turn's words)
                        new_paper = _paper_latin
                        changed = True
                        _remaining = int(_rescan["violations_before"])
                        _fixed = bool(_rescan["clean"])
                    else:
                        _remaining = _viol_before
                        _fixed = False
                else:
                    _remaining = _viol_before
                    _fixed = False
            except Exception:  # noqa: BLE001 — a dead rewrite never kills the turn
                fix_note = fix_note or "latin-rewrite-failed"
                _remaining = _viol_before
                _fixed = False
        else:
            _remaining = _viol_before
            _fixed = True
        new_paper["latin_check"] = latin_check_record(
            _viol_before, _fixed, _remaining
        )

    return {
        "reply": reply,
        "paper": new_paper,
        "changed": bool(changed and new_paper is not None),
        "intake": merged_intake,
        "meta": {
            "engine": COMPOSER_MODEL,
            "thinking": COMPOSER_THINKING,
            "code_execution": False,
            "mode": mode,
            "elapsed_ms": int((time.time() - t0) * 1000),
            "note": fix_note,
            "suggest_camera": bool(suggest_camera),
            "image_processed": bool(image_processed),
            "hygiene": hygiene[:10],
        },
    }
