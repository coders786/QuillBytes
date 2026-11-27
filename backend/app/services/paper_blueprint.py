"""THE PAPER BLUEPRINT + THE PAST-CONTEXT CACHE (#99).

User mandate (verbatim): "it's not properly planning, doing calculations,
didn't researched that how the model paper looks etc etc so fix it. have a
past context cache."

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
import re
import hashlib
import json
from typing import Any, Dict, Optional, Tuple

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
    blob = f"{it_sub} {ask or ''}"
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
) -> Dict[str, Any]:
    """THE ARITHMETIC IS DONE HERE. Section A rides ~20% of the total at 1
    mark per MCQ; the remainder splits B/C by the family's shares with the
    per-question marks solved EXACTLY (no remainder exists to fold — the
    sections always sum to the printed total, by construction; no model
    math anywhere)."""
    band = class_band(class_num)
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

def blueprint_cache_key(board_key: str, class_num: Optional[int], family: str) -> str:
    return f"blueprint::{board_key}::{class_num if class_num else 'x'}::{family}"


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
) -> Dict[str, Any]:
    """Cache -> (enriched) blueprint, else build fresh and store. The
    deterministic build needs NO network and NO model — the cache is pure
    profit: the second teacher asking for the same board/class/subject
    skips straight to a remembered plan."""
    board_key, board_label = detect_board(ask, intake)
    class_num = detect_class(ask, intake)
    family = detect_family(ask, intake)
    total = detect_total(ask, intake) or _DEFAULT_TOTAL.get(class_band(class_num), 50)
    duration = detect_duration_min(ask)
    # Scope cached plans to the exact request and institution. A generic
    # board/class/family key can silently return the wrong marks or duration.
    request_key = json.dumps({"ask": ask, "intake": intake or {},
                              "institution_id": institution_id},
                             sort_keys=True, ensure_ascii=False, default=str)
    request_hash = hashlib.sha256(request_key.encode("utf-8")).hexdigest()
    key = blueprint_cache_key(board_key, class_num, family) + "::v2::" + request_hash

    cached = None
    try:
        cached = bs.cache_get(db, key)
    except Exception:  # noqa: BLE001 — the cache never kills a turn
        cached = None
    if cached and isinstance(cached.get("blueprint"), dict):
        bp = dict(cached["blueprint"])
        bp["source"] = "cache"
        bp["hits"] = cached.get("hits")
        # THE ENRICHMENT: fresh research facts refresh the memory — the
        # blueprint accumulates what the wire taught it, once per success.
        if research_bundle is not None and research_bundle.get("status") == "ready":
            facts = _research_facts(research_bundle)
            if facts and facts != str(bp.get("research_note") or ""):
                bp["research_note"] = facts
                bp["source"] = "cache+research"
                try:
                    bs.cache_put(db, key, _wrap(key, ask, bp), institution_id)
                except Exception:  # noqa: BLE001
                    pass
        return bp

    bp = build_blueprint(board_key, board_label, class_num, family, total, duration)
    if research_bundle is not None and research_bundle.get("status") == "ready":
        bp["research_note"] = _research_facts(research_bundle)
    try:
        bs.cache_put(db, key, _wrap(key, ask, bp), institution_id)
    except Exception:  # noqa: BLE001
        pass
    bp["source"] = "fresh"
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
    lines = [
        ("PAPER BLUEPRINT (source-cited plan; relevance and currency still need review):"
         if bp.get("source") == "research" else
         "PAPER BLUEPRINT (provisional code-generated plan; not a verified board scheme):"),
        f"Board: {bp.get('board')} · {cls} · Subject family: {bp.get('family')} · "
        f"Total: {bp.get('total_marks')} marks · Time: {bp.get('duration_min')} min.",
    ]
    for s in bp.get("sections") or []:
        lines.append(
            f"Section {s['name']} — {s['title']}: {s['question_count']} questions "
            f"x {s['per_question_marks']} mark(s) = {s['marks']} marks"
        )
    marks = [s["marks"] for s in bp.get("sections") or []]
    if marks:
        lines.append(
            f"CHECK: {' + '.join(str(m) for m in marks)} = {bp.get('total_marks')} ✓ "
            "(verified — do NOT re-derive or hand-calculate the marks anywhere)"
        )
    lines.append(
        "This plan is a proposal, not guaranteed board policy. Follow the "
        "teacher's explicit requirements and verified board scheme where available; "
        "do not present defaults as official. Verify the arithmetic after changes. "
        "If the necessary scheme is unknown, state that limitation."
    )
    note = str(bp.get("research_note") or "").strip()
    if note:
        lines.append(
            "UNVERIFIED RESEARCH SOURCE TITLES (not evidence of an official pattern): " + note
        )
    return "\n".join(lines)
