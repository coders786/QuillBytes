"""onboarding — THE FIRST MEETING, REBUILT TO TWO STEPS (Chunk A, user mandate).

OLD SHAPE (the screenshots' 5/7 bug): an 8-node branching tree (role →
school-type → school → level → board → medium → subjects → name) whose step
math counted turn-learned facts as answered — a first-time teacher opened
the wizard at "SAWAL 5/7" with Advocate/Typist cards they never asked for.

THE NEW LAW (verbatim mandate): "Replace the 7-step onboarding interrogation
with a clean, optional 2-step setup starting strictly at Step 1 of 2
(1: 'Who are you?' — Teacher / Tuition / Parent / Student; 2: 'Default
Medium & School Name (Optional)'), with a prominent [Skip / Abhi Paper
Banayen] button and < Wapas button."

THE TWO NODES:
  1. `who`   — four honest personas. The typist/advocate/other shelves are
              GONE from the wizard; every deeper fact (class, board,
              subjects) keeps coming from the TURNS (learn_from_turn), which
              is where the teacher's real vocabulary lives anyway.
  2. `setup` — one calm screen: default MEDIUM (English/Urdu/Sindhi chips)
               + SCHOOL NAME (optional text). Both optional — a blank setup
               advances honestly (nothing junk is stored).

EVERYTHING ELSE KEPT: zero model calls; answers land through the same
tm.apply_onboarding mirror + durable + memo path; "Abhi paper banayen"
(skip) is first-class; the already-working teacher is auto-done; the ledger
never learns junk; Back unwrites honestly.

STEP MATH THAT CANNOT LIE ANYMORE: two applicable nodes → 1/2, 2/2. No
pre-learned fact can ever open the wizard at "5/7" again.
"""
from typing import Any, Callable, Dict, List, Optional

from app.services import teacher_memory as tm

# ---------------------------------------------------------------------------
# the answer vocabulary (UI shows Roman Urdu; stored values are English-honest)
# ---------------------------------------------------------------------------

ROLES = tm.ROLE_OPTIONS
MEDIUMS = tm.MEDIUM_OPTIONS
MEDIUM_LABEL = tm.MEDIUM_LABEL
ROLE_LABEL = tm.ROLE_LABEL

# The wizard's FOUR personas (the mandate's Teacher / Tuition / Parent /
# Student — filtered from the wider vocabulary; typist/lawyer/other keys
# stay VALID in stored profiles, they are simply no longer offered here).
WIZARD_ROLES: List[tuple] = [
    (v, l) for (v, l) in ROLES if v in ("school_teacher", "academy_ustad", "home_tutor", "student")
]


def _txt(value: Any, profile: Dict[str, Any]) -> str:
    """A node's prompt/hint may be a plain string OR a callable of the
    profile — one node, many voices."""
    return str(value(profile)) if callable(value) else str(value)


# ---------------------------------------------------------------------------
# the tree — two nodes, no branches to get lost in
# ---------------------------------------------------------------------------

class _Node:
    __slots__ = ("id", "field", "prompt", "hint", "kind", "options", "applies", "store")

    def __init__(
        self,
        node_id: str,
        field: str,
        prompt: Any,
        hint: Any,
        kind: str,
        options: Any,
        applies: Callable[[Dict[str, Any]], bool],
        store: Optional[Callable[[Any], Any]] = None,
    ) -> None:
        self.id = node_id
        self.field = field          # the Teacher Context field this answer feeds
        self.prompt = prompt        # Roman Urdu, shown big (str or fn(profile))
        self.hint = hint            # one calm explaining line (str or fn(profile))
        self.kind = kind            # single | setup
        self.options = options      # [(value, label)]
        self.applies = applies      # profile -> show this node?
        self.store = store          # raw answer -> stored value (default: raw)


_NODE_BY_ID: Dict[str, _Node] = {
    # STEP 1/2 — WHO THEY ARE. Four big cards, one easy tap.
    "who": _Node(
        "who", "role",
        "Aap kaun hain?",
        "Quill isi hisaab se aap ki har document tayyar karega.",
        "single", WIZARD_ROLES,
        applies=lambda p: True,
    ),
    # STEP 2/2 — DEFAULT MEDIUM + SCHOOL NAME (both optional, one screen).
    # The medium decides what language every paper is WRITTEN in; the school
    # name is what documents print on their header. Blank = honest skip of
    # the detail, not of the step.
    "setup": _Node(
        "setup", "medium",
        "Default medium aur school ka naam?",
        "Papers isi zubaan mein banenge (English / Urdu / Sindhi) — school ka naam documents par chapta hai. Dono optional hain.",
        "setup", MEDIUMS,
        applies=lambda p: True,
    ),
}

_NODES = [_NODE_BY_ID["who"], _NODE_BY_ID["setup"]]


# ---------------------------------------------------------------------------
# the walk
# ---------------------------------------------------------------------------

def _answered(profile: Dict[str, Any], node: _Node) -> bool:
    ob = profile.get("onboarding") or {}
    if node.id in (ob.get("answered") or []):
        return True
    val = profile.get(node.field)
    return bool(str(val or "").strip())


def _first_question(profile: Dict[str, Any]) -> Optional[_Node]:
    for node in _NODES:
        if _answered(profile, node):
            continue
        if node.applies(profile):
            return node
    return None


def _question_out(profile: Dict[str, Any], node: _Node) -> Dict[str, Any]:
    total = sum(1 for n in _NODES if n.applies(profile) or _answered(profile, n))
    step = sum(1 for n in _NODES if _answered(profile, n)) + 1
    opts = node.options(profile) if callable(node.options) else node.options
    return {
        "id": node.id,
        "prompt": _txt(node.prompt, profile),
        "hint": _txt(node.hint, profile),
        "kind": node.kind,
        "options": [{"value": v, "label": l} for v, l in opts],
        "step": step,       # 1-based — and with two nodes it is always 1/2 or 2/2
        "total": total,
    }


def _already_teaching(profile: Dict[str, Any]) -> bool:
    """A teacher who used the app BEFORE the wizard existed is auto-done —
    first onboarding means first; it never ambushes a working teacher. The
    redo flag pins the wizard open against exactly this rule (the teacher
    ASKED for the wizard — a refresh must not slam it shut)."""
    ob = profile.get("onboarding") or {}
    if ob.get("done") or ob.get("skipped"):
        return True
    if ob.get("redo"):
        return False
    if profile.get("recent_papers"):
        return True
    if profile.get("class_level") and profile.get("subjects"):
        return True
    return False


def status(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """Is the FIRST MEETING done — and if not, what is the next question?
    The branch is computed live from the stored profile."""
    profile, durable = tm.snapshot(db, institution_id)
    if _already_teaching(profile):
        ob = profile.get("onboarding") or {}
        return {"done": True, "skipped": bool(ob.get("skipped")), "question": None,
                "profile": profile, "durable": durable}
    node = _first_question(profile)
    if node is None:
        # The whole tree is answered — write the flag so the walk stops
        # costing itself (and skip-once means skip).
        profile = tm.apply_onboarding(db, institution_id, {}, done=True)
        _, durable_after = tm.snapshot(db, institution_id)
        return {"done": True, "skipped": False, "question": None,
                "profile": profile, "durable": durable_after}
    return {"done": False, "skipped": False, "question": _question_out(profile, node),
            "profile": profile, "durable": durable}


def _store_setup(value: Any) -> Dict[str, Any]:
    """The setup answer: {medium, school_name} — both optional. The medium
    must be one of the vocabulary KEYS (en/ur/sd shaped); anything else is
    ignored, never stored as junk. The school name is capped clean text."""
    patch: Dict[str, Any] = {}
    if isinstance(value, dict):
        medium = str(value.get("medium") or "").strip()
        if medium and any(medium == k for k, _ in MEDIUMS):
            patch["medium"] = medium
        school = str(value.get("school_name") or "").strip()
        if school:
            patch["school_name"] = tm._clean_str(school, 200)
    return patch


def answer(db: Any, institution_id: Optional[str], question_id: str, value: Any) -> Dict[str, Any]:
    """One answer lands, the NEXT question comes back — the loop the
    frontend lives in. An unknown/gone question id is not an error: the
    honest current question returns (the UI re-renders from it)."""
    node = _NODE_BY_ID.get(str(question_id or "").strip())
    if node is None:
        return status(db, institution_id)

    patch: Dict[str, Any] = {}
    answered_id: Optional[str] = None
    if node.kind == "setup":
        patch = _store_setup(value)
        # The whole step is OPTIONAL — blank-blank still advances the walk
        # (the ledger records it; nothing junk is stored).
        answered_id = node.id
    else:
        raw = str(value or "").strip()
        if raw:
            stored = node.store(raw) if node.store else raw
            patch[node.field] = stored
            answered_id = node.id
        # a blank single-choice is NOT answered — the walk re-asks honestly;
        # marking it would silently skip a required question.

    profile = tm.apply_onboarding(db, institution_id, patch, answered=[answered_id] if answered_id else None)

    nxt = _first_question(profile)
    if nxt is None:
        profile = tm.apply_onboarding(db, institution_id, {}, done=True)
        return {"done": True, "skipped": False, "question": None, "profile": profile,
                "saved": True}
    return {"done": False, "skipped": False, "question": _question_out(profile, nxt),
            "profile": profile, "saved": True}


def skip(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """'Abhi paper banayen' — an honest skip. What the turns already learned
    stays; the wizard stops ambushing."""
    profile = tm.apply_onboarding(db, institution_id, {}, skipped=True)
    return {"done": True, "skipped": True, "question": None, "profile": profile}


def back(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """THE BACK DOOR — the last answered node pops off the ledger and its
    field unwrites, so the walk re-asks it honestly (step 2's < Wapas
    returns to the who-cards). An empty ledger returns the current question
    unchanged — step 1 has no back, and the UI hides the button anyway."""
    profile, durable = tm.snapshot(db, institution_id)
    ob = profile.get("onboarding") or {}
    answered = [a for a in (ob.get("answered") or []) if str(a).strip()]
    if not answered:
        node = _first_question(profile)
        return {
            "done": False, "skipped": False,
            "question": _question_out(profile, node) if node else None,
            "profile": profile, "durable": durable,
        }
    last_id = answered[-1]
    node = _NODE_BY_ID.get(last_id)
    field = node.field if node else ""
    kind = node.kind if node else ""
    profile = tm.revert_onboarding_answer(db, institution_id, field, kind)
    # The setup step wrote TWO fields (medium + school_name); the revert
    # pops the ledger and clears the primary (medium). The school name
    # stays as a learned fact — re-answering setup overwrites it, and a
    # learned school never breaks anything downstream.
    nxt = _first_question(profile)
    if nxt is None:
        return {"done": True, "skipped": False, "question": None, "profile": profile,
                "durable": tm.snapshot(db, institution_id)[1]}
    return {"done": False, "skipped": False, "question": _question_out(profile, nxt),
            "profile": profile, "durable": tm.snapshot(db, institution_id)[1]}


def restart(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """The settings door's 'profile sawal dobara kholein': the two pure
    onboarding facts clear (the teacher re-answers them), learned school /
    name / subjects / class stay — a redo, not a wipe. Deliberately BYPASSES
    the already-teaching auto-done: the teacher asked for the wizard, the
    wizard opens."""
    profile = tm.restart_onboarding(db, institution_id)
    node = _first_question(profile)
    if node is None:
        return {"done": True, "skipped": False, "question": None, "profile": profile,
                "durable": tm.snapshot(db, institution_id)[1]}
    return {"done": False, "skipped": False, "question": _question_out(profile, node),
            "profile": profile, "durable": tm.snapshot(db, institution_id)[1]}
