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

TWO MODES:
- "instant" (default, original behaviour): compose on the very first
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
import json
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

COMPOSER_MODEL = "gemini-3.5-flash-lite"
COMPOSER_THINKING = "medium"  # user mandate: medium thinking
CALL_TIMEOUT_MS = 150_000
MAX_OUTPUT_TOKENS = 24_000
MAX_HISTORY_TURNS = 12  # transcript turns sent back to the model
MAX_STORED_MESSAGES = 60  # hard cap in the DB session

PAPER_START = "===PAPER_JSON==="
PAPER_END = "===END_PAPER_JSON==="
PAPER_UNCHANGED = "===PAPER_UNCHANGED==="

INTAKE_START = "===INTAKE_JSON==="
INTAKE_END = "===END_INTAKE_JSON==="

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
    "Hi! I'm your paper companion. Tell me about the paper you need — for example: "
    "\"Class 5 Sindhi, 20 MCQs, 50 marks total\". I'll compose it right away, and then we "
    "simply keep chatting to refine it. (Type in English, Sindhi or Urdu — I reply in the "
    "language you use.)"
)

# Interview mode: the greeting IS the first interrogation question — no
# model call is spent on it. Static, bilingual, asks for class first and
# tells the teacher they can dump everything at once.
INTERVIEW_GREETING = (
    "Hi! I'm your paper companion. I'll ask a few quick questions so the paper comes out "
    "exactly right — first one: which class is the paper for? (If you already know everything, "
    "just type it all at once — e.g. \"Class 5, Sindhi, annual exam, 20 MCQs, 50 marks\" — "
    "and I'll compose immediately.)"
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
# engine turn — key pool with rotation on TRANSIENT upstream errors
# ---------------------------------------------------------------------------
# The composer attaches no tools and uses no context caching, so unlike the
# OCR pipeline (which binds to the primary key for cache affinity) it can
# safely rotate through the key pool when a key's model tier is saturated
# (503 UNAVAILABLE / 429 RESOURCE_EXHAUSTED / 5xx). Persistent errors
# (400 FAILED_PRECONDITION, auth, schema) are NOT retried on other keys.

_TRANSIENT_MARKERS = ("unavailable", "resource_exhausted", "overloaded", "high demand", "rate limit", "quota")


def _candidate_keys() -> List[str]:
    pool = [k.strip() for k in (getattr(settings, "GEMINI_API_KEYS", "") or "").split(",") if k.strip()]
    if pool:
        return pool
    # no pool configured — single candidate, exactly the pre-rotation
    # behaviour (an empty string reaches the client builder and the SDK
    # raises its own auth error, which is persistent -> no rotation loop)
    return [(settings.GEMINI_API_KEY or "").strip()]


def _is_transient_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    if isinstance(code, int) and code in (429, 500, 502, 503):
        return True
    msg = str(exc).lower()
    return any(m in msg for m in _TRANSIENT_MARKERS)


def _call_model_rotating(
    client_builder: Any,
    types: Any,
    user_content: str,
    system_instruction: str,
) -> Tuple[str, Any]:
    """Try each pool key in order on transient errors. Returns
    (model_text, client_that_worked) so the corrective retry reuses the
    working key. Raises the last transient error if every key fails."""
    last_exc: Optional[Exception] = None
    for api_key in _candidate_keys():
        client = client_builder(api_key, CALL_TIMEOUT_MS)
        try:
            text = _call_model(client, types, user_content, system_instruction=system_instruction)
            return text, client
        except Exception as exc:  # noqa: BLE001 — classified below
            if _is_transient_error(exc):
                last_exc = exc
                continue
            raise
    assert last_exc is not None
    raise last_exc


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


def _call_model(client: Any, types: Any, user_content: str, system_instruction: str = SYSTEM_PROMPT) -> str:
    is_legacy = COMPOSER_MODEL.startswith("gemini-2.5")
    thinking = (
        types.ThinkingConfig(thinking_budget=2048, include_thoughts=False)
        if is_legacy
        else types.ThinkingConfig(thinking_level=COMPOSER_THINKING, include_thoughts=False)
    )
    config = types.GenerateContentConfig(
        temperature=0.55,
        max_output_tokens=MAX_OUTPUT_TOKENS,
        thinking_config=thinking,
        system_instruction=system_instruction,
        # NOTE: no tools — code execution is DISABLED for the composer.
    )
    response = client.models.generate_content(
        model=COMPOSER_MODEL,
        contents=[user_content],
        config=config,
    )
    return (getattr(response, "text", "") or "").strip()


def run_compose_turn(
    paper: Optional[Dict[str, Any]],
    history: List[Dict[str, Any]],
    user_text: str,
    mode: str = "instant",
    intake: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """One teacher turn -> {reply, paper|None, changed, intake|None, meta}.

    mode="interview" (and no paper yet) switches the system prompt to the
    interrogation contract: one question per turn, ===INTAKE_JSON=== report,
    compose when the checklist is ready. The moment a paper exists the
    interview is over — later turns use the standard refine prompt.

    Never raises for model-level hiccups: on failure it returns the last good
    paper untouched with an honest apology reply. Network/auth errors from the
    SDK do propagate (the router maps them to a 503).
    """
    t0 = time.time()
    interviewing = (mode == "interview") and not paper
    system_prompt = SYSTEM_PROMPT + _INTERVIEW_ADDENDUM if interviewing else SYSTEM_PROMPT
    if interviewing:
        intake = _merge_intake(intake, None)  # normalize the stored checklist

    genai, types = _ensure_sdk()
    content = _build_user_content(
        json.dumps(paper, ensure_ascii=False) if paper else None,
        history,
        user_text,
        intake=intake if interviewing else None,
    )
    text, client = _call_model_rotating(_get_or_build_client, types, content, system_prompt)

    # Intake block first — it is bookkeeping and must never leak into the
    # teacher-visible reply, whether or not a paper block follows it.
    if interviewing:
        text, incoming_intake = _extract_intake(text)
    else:
        incoming_intake = None
    reply, new_paper, changed = _split_compose_reply(text)

    fix_note = None
    if PAPER_START in text and new_paper is None:
        # The model tried to ship a paper but the JSON was unusable — one
        # strict corrective retry before falling back to the last good paper.
        nudge = content + (
            "\n\nSYSTEM NOTE: your previous ===PAPER_JSON=== block was not valid JSON for the schema. "
            "Resend the reply with ONE corrected ===PAPER_JSON=== block containing the complete paper."
        )
        try:
            text2 = _call_model(client, types, nudge, system_instruction=system_prompt)
            if interviewing:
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
    if interviewing:
        merged_intake = _merge_intake(intake, incoming_intake)
        # A paper composed this turn ends the interview, whatever the report said.
        if new_paper is not None:
            merged_intake["ready"] = True

    if not reply:
        if interviewing and new_paper is None:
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
            "mode": "interview" if interviewing else mode,
            "elapsed_ms": int((time.time() - t0) * 1000),
            "note": fix_note,
        },
    }
