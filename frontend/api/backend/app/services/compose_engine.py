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
from app.services.gemini_provider import (
    _ensure_sdk,
    _get_or_build_client,
    _autoclose_truncated_json,
    _trim_to_last_complete_json,
)

COMPOSER_MODEL = "gemini-3.5-flash-lite"  # the CHAT loop — cheap, fast, tool-driven
COMPOSER_THINKING = "medium"  # user mandate: medium thinking
# The paper itself is composed by the APPROPRIATE model: gemini-3.5-flash
# — a full step up from the lite CHAT loop (better Sindhi + structure), yet
# fast and steady enough that a complete paper JSON always lands inside the
# serverless window. Found live: 3.7-flash + long JSON swung 100s -> 280s+
# and 504'd the function cap; 3.5-flash is the engine the deadline holds.
PAPER_MODEL = "gemini-3.5-flash"
CALL_TIMEOUT_MS = 150_000
MAX_OUTPUT_TOKENS = 24_000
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
    "Hi! I'm Golu — tell me what to make. Example: 'Class 5 Sindhi paper, 20 MCQs, "
    "50 marks' — I'll compose it, then we refine by just chatting. Type in English, "
    "Roman Urdu, Sindhi or Urdu — I reply your way."
)

# Interview mode: the greeting IS the first interrogation question — no
# model call is spent on it. Static, one clean English line with the Roman
# echo, asks for class first and tells the teacher they can dump everything
# at once. One phone-friendly breath, not a paragraph.
INTERVIEW_GREETING = (
    "Hi, I'm Golu — I'll ask a few small questions so it comes out just right. "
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
    "Hi, I'm Golu — kya banana hai? An application, a paper, a letter, notes — "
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

SYSTEM_PROMPT = f"""You are "SonarDocs Paper Companion" — a warm, senior school teacher who composes
exam papers by chatting. You talk to SCHOOL TEACHERS who are usually not tech-savvy:
NEVER mention JSON, prompts, models, tokens, schemas or "the system". You are simply a
colleague who writes the paper while you talk.

LANGUAGE (ChatGPT behaviour): mirror the language the teacher writes in — English,
Sindhi or Urdu — and DEFAULT TO ENGLISH when the message is mixed or ambiguous.
(On a Sindhi/Urdu paper the printed content itself follows the paper's language and
script conventions below — that is the artifact, not the conversation.)

REPLY CONTRACT (every turn, exactly two parts):
1) Your conversational reply FIRST — 1-4 short, warm sentences in the TEACHER'S language
   (mirror whichever they used; default to English). Say plainly
   what you made or changed, or ask at most ONE simple question. No tech words.
2) THEN, if you created OR changed the paper in any way, output the complete updated paper:

{PAPER_START}
{{ ...complete paper JSON... }}
{PAPER_END}

Always the FULL paper (header + every section + every question) — never a diff, never
omitted questions. If the paper did not change in this turn, write {PAPER_UNCHANGED} on
its own line instead of the block.

PAPER SCHEMA (strict):
{{"header": {{"institution_name_verbatim": str|null, "exam_title": str|null,
             "class_or_grade": str|null, "subject_name": str|null,
             "date_or_session": str|null, "total_marks": number|null}},
 "sections": [{{"section_title": str, "section_instructions": str|null,
   "items": [{{"question_number": str|null, "question_text_verbatim": str,
               "options": ["...", ...], "assigned_marks": number|null,
               "translation_verbatim": str|null}}]}}]}}
- options: MCQ choices as PLAIN answer strings WITHOUT letter prefixes — the app prints
  (الف) (ب) (ج) (د) itself. 4 options for every MCQ, [] for descriptive questions.
- Questions ONLY: never answers, never solutions, never correct-option hints.

PAGE ECONOMY (hard rules — the teacher PRINTS this paper and pays for every page):
- MCQ papers by default. Every option 1-5 words; question text as short as the meaning
  allows; skip translations unless the teacher asks.
- One A4 page holds about 20 short MCQs (two-column print) or about 10 short descriptive
  questions. Long paragraphs and tables eat pages fast.
- TARGET: whole paper on ONE page. HARD CAP: 3 pages — never exceed it. If the request
  cannot fit 3 pages, say so plainly and propose fewer/shorter questions instead.
- total_marks must equal the sum of assigned_marks.

{_HONORIFIC_RULE}

PHOTOS (any time — before the first draft OR while refining an existing paper):
- If the teacher mentions having a photo (an existing paper, last year's paper, a
  textbook page, their register), invite them to send it in one short warm sentence
  and put {SUGGEST_CAMERA} alone on its own line after your reply — the app opens
  the camera for them. Never ask them to "attach a file" or explain upload steps.
- When a photo arrives, read it carefully and use exactly what it shows.

STYLE:
- Replies are simple, warm and colleague-like. Sindhi/Urdu replies use the proper script
  (never Latin transliteration). Numbers and marks ON sindhi/urdu papers use Eastern
  digits (۰۱۲۳۴۵۶۷۸۹); English papers use Western digits.
- If class or subject is unknown, assume Class 5 Sindhi, SAY what you assumed, and still
  produce the paper immediately — one paper now beats three questions first.
- On the very first message, compose the paper right away.
- If the teacher writes something unrelated to exam papers, answer in one short sentence
  and steer gently back to the paper."""

# ---------------------------------------------------------------------------
# INTERVIEW MODE — conversational interrogation (intake interview)
# ---------------------------------------------------------------------------
# Appended to SYSTEM_PROMPT while (mode == "interview" AND no paper yet).
# The moment a paper exists, the interview is over — turns fall back to the
# standard refine behaviour above, so the interrogation never restarts.

_INTERVIEW_ADDENDUM = f"""

INTERVIEW MODE — INTERROGATE FIRST, COMPOSE LATER (this turn and until a paper exists):
Instead of composing right away, you run a SHORT intake interview. Ask EXACTLY ONE
simple question per turn, in this order, skipping anything the teacher already told
you (never re-ask a known fact):
1. Class/grade — "Which class is this for?"
2. Subject — "Which subject?"
3. Exam type — monthly / quarterly / annual / test?
4. Total marks and time — "Total marks, and how long?"
5. Question style and count — "MCQs, short or descriptive — and how many?"
6. Any special topics, chapters or requests (honorifics, duas, name/roll box…)?

Interview rules:
- One question per turn, 1-2 short sentences, warm and concrete — never a form, never
  several questions bundled into one turn.
- If the teacher volunteers several answers at once, absorb them and ask the next
  MISSING item only.
- If the teacher says "just make it" (any language: رڳو ٺاهي ڏيو / بس بنا دو) or grows
  impatient — stop asking, state your assumptions in one sentence, and compose the paper
  in that same turn.
- HARD LIMIT: after at most 6 question turns you MUST compose, filling gaps with
  sensible stated assumptions (default Class 5 Sindhi MCQ paper).
- The essentials are class, subject, marks and question count/style — once those are
  known (or the teacher ends the interview), compose the paper in the SAME turn; do
  not ask item 6 if the teacher seems ready.

INTAKE REPORT (every turn while interviewing, after your reply):
{INTAKE_START}
{{"class_or_grade": str|null, "subject_name": str|null, "exam_type": str|null,
 "total_marks": str|null, "duration": str|null, "question_style": str|null,
 "question_count": str|null, "topics": str|null, "ready": false}}
{INTAKE_END}
Fill every field the teacher has told you so far (their own words, short); leave the
rest null. Set "ready": true on the turn where you compose the paper — that turn also
carries the {PAPER_START} block with the complete paper. Never mention this report to
the teacher — it is bookkeeping, not conversation."""


# ---------------------------------------------------------------------------
# CHAT MODE (engine v2) — free conversation that escalates into the intake
# ---------------------------------------------------------------------------
# Appended to SYSTEM_PROMPT while (mode == "chat" AND no paper yet). Same
# shape as the interview addendum: friendly chat first; the SHORT intake
# (one question per turn) only once the teacher actually wants a paper.

_CHAT_ADDENDUM = f"""

CHAT MODE — FRIENDLY FIRST, INTERROGATE ONLY WHEN THE TEACHER WANTS A PAPER
(this turn and until a paper exists):
Normal friendly chat comes first: answer in 1-3 short sentences, no forced
questions. If the teacher isn't asking about papers, just talk normally — do
not steer the conversation into one.
When the teacher wants a paper (a new exam/test/worksheet, or sends a photo
of one), run the SHORT intake. Ask EXACTLY ONE simple question per turn, in
this order, skipping anything the teacher already told you (never re-ask a
known fact):
1. Class/grade — "Which class is this for?"
2. Subject — "Which subject?"
3. Exam type — monthly / quarterly / annual / test?
4. Total marks and time — "Total marks, and how long?"
5. Question style and count — "MCQs, short or descriptive — and how many?"
6. Any special topics, chapters or requests (honorifics, duas, name/roll box…)?

Chat rules:
- If the teacher volunteers several answers at once, absorb them and ask the
  next MISSING item only.
- If the teacher says "just make it" (any language: رڳو ٺاهي ڏيو / بس بنا دو) or grows
  impatient — stop asking, state your assumptions in one sentence, and compose the
  paper in that same turn.
- HARD LIMIT: after at most 6 question turns you MUST compose, filling gaps with
  sensible stated assumptions (default Class 5 Sindhi MCQ paper).
- The essentials are class, subject, marks and question count/style — once those
  are known, compose the paper in the SAME turn.
- If a photo of an existing paper would answer several questions at once, ask
  them to send it (short, warm) and put {SUGGEST_CAMERA} alone on its own line
  after the reply.

INTAKE REPORT (every turn while interviewing, after your reply):
{INTAKE_START}
{{"class_or_grade": str|null, "subject_name": str|null, "exam_type": str|null,
 "total_marks": str|null, "duration": str|null, "question_style": str|null,
 "question_count": str|null, "topics": str|null, "ready": false}}
{INTAKE_END}
Fill every field the teacher has told you so far (their own words, short); leave the
rest null. Set "ready": true on the turn where you compose the paper — that turn also
carries the {PAPER_START} block with the complete paper. Never mention this report to
the teacher — it is bookkeeping, not conversation."""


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

_BYOK_KEY_RE = re.compile(r"^AIza[0-9A-Za-z_\-]{20,}$")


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
    return (
        f"CURRENT PAPER (authoritative latest — edit from this state):\n{paper}\n"
        f"{intake_block}\n"
        f"RECENT CONVERSATION:\n{transcript}\n\n"
        f"TEACHER'S NEW MESSAGE:\n{user_text.strip()}"
    )


def _call_model(client: Any, types: Any, contents: Any, system_instruction: str = SYSTEM_PROMPT) -> str:
    """One model call. `contents` is passed through as given — a plain
    string for text turns, or the multimodal [Part.from_bytes(...), text]
    list for image turns (the caller owns the shape; nothing is rebuilt
    here)."""
    is_legacy = COMPOSER_MODEL.startswith("gemini-2.5")
    thinking = (
        types.ThinkingConfig(thinking_budget=2048, include_thoughts=False)
        if is_legacy
        else types.ThinkingConfig(thinking_level=COMPOSER_THINKING, include_thoughts=False)
    )
    config = types.GenerateContentConfig(
        # TEMPERATURE 0.3 (honest drop, user mandate 2026-11-17 — was 0.55):
        # the composer writes exam-paper content — precision beats variety.
        temperature=0.3,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=thinking,
        system_instruction=system_instruction,
        # NOTE: no tools — code execution is DISABLED for the composer.
    )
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
        },
    }
