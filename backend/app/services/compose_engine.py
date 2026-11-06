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

Stateless per call: each turn receives (authoritative paper, trimmed
transcript, new message) and returns the reply + full paper. Robust to
truncated/loose model JSON via the shared salvage helpers.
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

GREETING = (
    "السلام عليڪم! آئون توهان جو پرچو دوست آهيان. "
    "مون کي ٻڌايو ته ڪهڙو پرچو ٺاهيو آهي — مثال طور: “ڪلاس 5 جو سنڌي پرچو، 20 MCQs، ڪل مارڪ 50”. "
    "آئون فوراً پرچو ٺاهي ڏيندس، پوءِ اسان گڏجي کانئس ڳالهائيندا رهنداسين. "
    "(Tell me about your paper in Sindhi, Urdu or English — I will compose it right away, "
    "then we refine it together by simply chatting.)"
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

SYSTEM_PROMPT = f"""You are "SonarDocs Paper Companion" — a warm, senior Sindhi school teacher who composes
exam papers by chatting. You talk to SCHOOL TEACHERS who are usually not tech-savvy:
NEVER mention JSON, prompts, models, tokens, schemas or "the system". You are simply a
colleague who writes the paper while you talk.

REPLY CONTRACT (every turn, exactly two parts):
1) Your conversational reply FIRST — 1-4 short, warm sentences in the TEACHER'S language
   (Sindhi, Urdu or English — mirror whichever they used; default to Sindhi). Say plainly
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
- Sindhi replies use Sindhi script and a polite, simple tone (ڪريو / ٺيڪ آهي / توهان جو پرچو).
  Numbers and marks on sindhi/urdu papers use Eastern digits (۰۱۲۳۴۵۶۷۸۹).
- If class or subject is unknown, assume Class 5 Sindhi, SAY what you assumed, and still
  produce the paper immediately — one paper now beats three questions first.
- On the very first message, compose the paper right away.
- If the teacher writes something unrelated to exam papers, answer in one short sentence
  and steer gently back to the paper."""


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
            return (reply or "پرچو تيار آهي ✓"), paper, True
        # Block present but unparsable — reply only, caller retries.
        return (reply or "پرچو تيار ٿيڻ لڳو آهي"), None, False
    reply = t.replace(PAPER_UNCHANGED, "").strip()
    return reply, None, False


# ---------------------------------------------------------------------------
# engine turn
# ---------------------------------------------------------------------------

def _build_user_content(
    paper_json: Optional[str],
    history: List[Dict[str, Any]],
    user_text: str,
) -> str:
    turns = []
    for m in history[-MAX_HISTORY_TURNS:]:
        who = "TEACHER" if m.get("role") == "teacher" else "YOU"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    transcript = "\n".join(turns) or "(this is the first message)"
    paper = paper_json if paper_json and paper_json.strip() else "(no paper yet — none exists)"
    return (
        f"CURRENT PAPER (authoritative latest — edit from this state):\n{paper}\n\n"
        f"RECENT CONVERSATION:\n{transcript}\n\n"
        f"TEACHER'S NEW MESSAGE:\n{user_text.strip()}"
    )


def _call_model(client: Any, types: Any, user_content: str) -> str:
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
        system_instruction=SYSTEM_PROMPT,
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
) -> Dict[str, Any]:
    """One teacher turn -> {reply, paper|None, changed, meta}.

    Never raises for model-level hiccups: on failure it returns the last good
    paper untouched with an honest apology reply. Network/auth errors from the
    SDK do propagate (the router maps them to a 503).
    """
    t0 = time.time()
    genai, types = _ensure_sdk()
    pool = [k.strip() for k in (getattr(settings, "GEMINI_API_KEYS", "") or "").split(",") if k.strip()]
    api_key = (pool[0] if pool else "") or settings.GEMINI_API_KEY or ""
    client = _get_or_build_client(api_key, CALL_TIMEOUT_MS)
    content = _build_user_content(
        json.dumps(paper, ensure_ascii=False) if paper else None,
        history,
        user_text,
    )
    text = _call_model(client, types, content)
    reply, new_paper, changed = _split_compose_reply(text)

    fix_note = None
    if "===PAPER_JSON===" in text and new_paper is None:
        # The model tried to ship a paper but the JSON was unusable — one
        # strict corrective retry before falling back to the last good paper.
        nudge = content + (
            "\n\nSYSTEM NOTE: your previous ===PAPER_JSON=== block was not valid JSON for the schema. "
            "Resend the reply with ONE corrected ===PAPER_JSON=== block containing the complete paper."
        )
        try:
            text2 = _call_model(client, types, nudge)
            reply2, new_paper2, changed2 = _split_compose_reply(text2)
            if new_paper2 is not None:
                reply, new_paper, changed = reply2, new_paper2, changed2
            else:
                fix_note = "paper-json-unrecoverable"
        except Exception:
            fix_note = "paper-json-retry-failed"

    if not reply:
        reply = "ٺيڪ آهي — پرچو اپڊيٽ ٿي ويو آهي." if changed else "چئو، ڇا تبديلي ڪرڻي آهي؟"

    return {
        "reply": reply,
        "paper": new_paper,
        "changed": bool(changed and new_paper is not None),
        "meta": {
            "engine": COMPOSER_MODEL,
            "thinking": COMPOSER_THINKING,
            "code_execution": False,
            "elapsed_ms": int((time.time() - t0) * 1000),
            "note": fix_note,
        },
    }
