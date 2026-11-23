"""onboarding — THE FIRST MEETING (#72).

User mandate: "on first onboarding asks about who they are, and branching
questions backed by before question. so the docs will be relevant — have
enough information to ask each time."

THE SHAPE: a question TREE, not a form. Every next question is computed from
the profile the previous answers just wrote — a home tutor never sees a
"which school?" question, a Primary teacher never sees a "which board?"
question, the subject chips change with the class level chosen a step ago.
Branching is not a switch statement somewhere; it IS the `applies(profile)`
predicate each node carries, so the walk is deterministic and testable.

ZERO MODEL CALLS (the #71 law holds): the wizard is rules only, and every
answer lands in the Teacher Context through tm.apply_onboarding — the same
mirror + durable + memo path every learned fact takes — so the digest rides
every future turn and the docs come out relevant without Quill re-asking.

NEVER BLOCKS: "Baad mein" (skip) is a first-class answer — the flag is
honest, the door is always visible, and the teacher who already used the app
before this feature shipped is auto-marked done (first onboarding means
first — it never ambushes a working teacher).

THE ANSWERED LEDGER: a text node answered blank (or skipped) records its
node id in profile.onboarding.answered without storing junk — the walk
advances, never loops, and the profile never learns the string "—".
"""
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services import teacher_memory as tm

# ---------------------------------------------------------------------------
# the answer vocabulary (UI shows Roman Urdu; stored values are English-honest)
# ---------------------------------------------------------------------------

# The vocabulary (options + label maps) lives in teacher_memory — the base
# layer — so the tree and the digest read ONE source with no import cycle.
ROLES = tm.ROLE_OPTIONS
SCHOOL_TYPES = tm.SCHOOL_TYPE_OPTIONS
BOARDS = tm.BOARD_OPTIONS
MEDIUMS = tm.MEDIUM_OPTIONS
ROLE_LABEL = tm.ROLE_LABEL
SCHOOL_TYPE_LABEL = tm.SCHOOL_TYPE_LABEL
BOARD_LABEL = tm.BOARD_LABEL
MEDIUM_LABEL = tm.MEDIUM_LABEL
# #74 the wider Pakistan: the typist's work kinds, the advocate's shelf,
# every other kaam's documents — one vocabulary, the base layer's law.
WORK_FOCUS = tm.WORK_FOCUS_OPTIONS
DOC_KINDS_LAWYER = tm.DOC_KINDS_OPTIONS
DOC_KINDS_WORKER = tm.DOC_KINDS_WORKER_OPTIONS
DOC_KINDS_LABEL = tm.DOC_KINDS_LABEL
DOC_KINDS_WORKER_LABEL = tm.DOC_KINDS_WORKER_LABEL
EDU_ROLES = tm.EDU_ROLES

# The subject chips BRANCH on the level answered one step before — the
# primary teacher sees primary subjects, the matric teacher sees the science
# groups, the mixed teacher sees the widest common set.
SUBJECTS_BY_LEVEL: Dict[str, List[Tuple[str, str]]] = {
    "primary": [
        ("english", "English"), ("urdu", "Urdu"), ("sindhi", "Sindhi"),
        ("math", "Math"), ("science", "General Science"), ("islamiat", "Islamiat"),
        ("social_studies", "Social Studies"), ("nazra", "Nazra Quran"),
    ],
    "middle": [
        ("english", "English"), ("urdu", "Urdu"), ("sindhi", "Sindhi"),
        ("math", "Math"), ("science", "General Science"), ("islamiat", "Islamiat"),
        ("social_studies", "Social Studies"), ("computer", "Computer"),
    ],
    "matric": [
        ("english", "English"), ("urdu", "Urdu"), ("sindhi", "Sindhi"),
        ("math", "Maths"), ("physics", "Physics"), ("chemistry", "Chemistry"),
        ("biology", "Biology"), ("islamiat", "Islamiat"),
        ("pak_studies", "Pak Studies"), ("computer", "Computer Science"),
    ],
    "inter": [
        ("english", "English"), ("urdu", "Urdu"), ("physics", "Physics"),
        ("chemistry", "Chemistry"), ("biology", "Biology"), ("math", "Maths"),
        ("computer", "Computer Science"), ("economics", "Economics"),
        ("accounting", "Accounting"), ("islamiat", "Islamiat"),
    ],
    "mixed": [
        ("english", "English"), ("urdu", "Urdu"), ("sindhi", "Sindhi"),
        ("math", "Math"), ("science", "Science"), ("islamiat", "Islamiat"),
        ("social_studies", "Social Studies"), ("computer", "Computer"),
    ],
}
SUBJECT_LABEL = {k: v for row in SUBJECTS_BY_LEVEL.values() for k, v in row}

LEVELS: List[Tuple[str, str]] = [
    ("primary", "Primary (Class 1-5)"),
    ("middle", "Middle (Class 6-8)"),
    ("matric", "Matric (Class 9-10)"),
    ("inter", "Intermediate (Class 11-12)"),
    ("mixed", "Mixed classes (ek se zyada level)"),
]
# Branch law: only the senior levels (and a mixed load) carry a board. The
# level answer is stored as the KEY itself — the predicates read it back.
BOARD_LEVELS = {"matric", "inter", "mixed"}


def _level_key(profile: Dict[str, Any]) -> str:
    return str(profile.get("class_level") or "").strip()


def _role_key(profile: Dict[str, Any]) -> str:
    return str(profile.get("role") or "").strip()


def _txt(value: Any, profile: Dict[str, Any]) -> str:
    """A node's prompt/hint may be a plain string OR a callable of the
    profile — the SAME question speaks each persona's language (#74): the
    student is asked "parhte ho?", the teacher "parhati hain?", the
    advocate about their chamber. One node, many voices."""
    return str(value(profile)) if callable(value) else str(value)


# ---------------------------------------------------------------------------
# the tree — each node: id, profile field, Roman Urdu prompt, kind, options
# (or a callable of the profile), and `applies` = the BRANCH predicate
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
        self.kind = kind            # single | multi | text
        self.options = options      # [(value, label)] or callable(profile) -> same
        self.applies = applies      # THE BRANCH: profile -> show this node?
        self.store = store          # raw answer -> stored value (default: raw)


_NODES: List[_Node] = [
    # STORAGE LAW: single-choice nodes store the KEY (stable, branchable —
    # the predicates read back exactly what the store wrote); labels render
    # in the digest/UI only. Subjects and doc-kinds store LABELS: they merge
    # with the turn-learned values, which are labels too — one vocabulary.
    # 1. WHO THEY ARE — the mandate's first question, always first. #74:
    #    the wider Pakistan answers too — student, typist, advocate, and
    #    every other kaam.
    _Node(
        "who", "role",
        "Aap kaun hain?",
        "Quill isi hisaab se aap ki har document tayyar karega.",
        "single", ROLES,
        applies=lambda p: True,
    ),
    # 2. WHICH SCHOOL — branches ON the role: only a school person is asked;
    #    an academy ustad already said it is an academy, a home tutor has none.
    _Node(
        "teach_place", "school_type",
        "Kaunse type ke school mein parhati hain?",
        "Government ya private ka farq papers ke pattern par asar dalta hai.",
        "single", SCHOOL_TYPES,
        applies=lambda p: _role_key(p) in ("school_teacher", "principal"),
    ),
    # 2b. THE TYPIST'S WORK (#74) — what the keyboard mostly makes.
    _Node(
        "typist_work", "work_focus",
        "Aap ka zyada tar kaam kya hota hai?",
        "Quill wahi documents sab se tayyar rakhega.",
        "single", WORK_FOCUS,
        applies=lambda p: _role_key(p) == "typist",
    ),
    # 2c. THE WORKER'S OWN WORDS (#74) — no fixed shelf fits every kaam,
    #     so the profile learns the kaam in the person's own words.
    _Node(
        "other_work", "role_other",
        "Aap ka kaam kya hai?",
        "Jaise: clerk, dukaandar, data entry — Quill isi hisaab se documents banayega.",
        "text", [],
        applies=lambda p: _role_key(p) == "other",
    ),
    # 2d. THE ADVOCATE'S SHELF (#74) — the drafts the chamber lives on.
    _Node(
        "lawyer_docs", "doc_kinds",
        "Kaunse documents zyada banane hote hain?",
        "Jitne chahein chunein — Quill wahi drafts tayyar rakhega.",
        "multi", DOC_KINDS_LAWYER,
        applies=lambda p: _role_key(p) == "lawyer",
        store=lambda vals: [DOC_KINDS_LABEL.get(str(v), str(v)) for v in vals if str(v).strip()],
    ),
    # 2e. EVERY OTHER KAAM'S SHELF (#74) — the arzi-letter-CV world.
    _Node(
        "worker_docs", "doc_kinds",
        "Kaunse documents chahiye hote hain?",
        "Jitne chahein chunein — Quill wahi tayyar rakhega.",
        "multi", DOC_KINDS_WORKER,
        applies=lambda p: _role_key(p) == "other",
        store=lambda vals: [DOC_KINDS_WORKER_LABEL.get(str(v), str(v)) for v in vals if str(v).strip()],
    ),
    # 3. THE PLACE'S NAME — one field, many voices: the school, the academy,
    #    the typist's shop, the advocate's chamber, the student's college.
    _Node(
        "school", "school_name",
        lambda p: {
            "lawyer": "Chamber ka naam kya hai?",
            "typist": "Dukaan / office ka naam kya hai?",
            "student": "Aap kis school/college mein parhte hain?",
        }.get(_role_key(p), "School / academy ka naam kya hai?"),
        "Yehi naam documents ke sir par chhapega — blank chhor dein to bhi chalega.",
        "text", [],
        applies=lambda p: _role_key(p) != "home_tutor",
    ),
    # 4. THE LEVEL — drives everything downstream. Only the EDUCATION
    #    personas meet it (#74): the typist's keyboard and the advocate's
    #    chamber have no class room.
    _Node(
        "level", "class_level",
        lambda p: "Aap kis class mein parhte hain?" if _role_key(p) == "student"
        else "Kaunse class ke students parhati hain?",
        "Isi se papers ki mushkil aur pattern tay hogi.",
        "single", LEVELS,
        applies=lambda p: _role_key(p) in EDU_ROLES,
    ),
    # 5. THE BOARD — branches ON the level: senior classes follow a board,
    #    primary/middle follow the school's own judgment.
    _Node(
        "board", "board",
        lambda p: "Kaunsa board follow karte ho?" if _role_key(p) == "student"
        else "Kaunsa board follow karte hain?",
        "Past papers aur paper pattern isi board ke mutabiq banenge.",
        "single", BOARDS,
        applies=lambda p: _level_key(p) in BOARD_LEVELS,
    ),
    # 6. THE MEDIUM — decides what language every paper is WRITTEN in.
    #    One node, many voices (#74): the typist's keyboard, the advocate's
    #    drafts and the worker's letters all live in a language too.
    _Node(
        "medium", "medium",
        lambda p: "Aap ke documents kis zubaan mein hote hain?" if _role_key(p) in ("typist", "lawyer", "other")
        else "Parhai kis zubaan mein hoti hai?",
        "Quill documents isi zubaan mein likhega — English, Urdu ya Sindhi.",
        "single", MEDIUMS,
        applies=lambda p: True,
    ),
    # 7. THE SUBJECTS — multi-select, the chips branch on the level answer.
    #    Education personas only (#74) — the typist picks their WORK above.
    _Node(
        "subjects", "subjects",
        lambda p: "Aap ke kaunse subjects hain?" if _role_key(p) == "student"
        else "Kaunse subjects parhati hain?",
        "Jitne chahein chunein — Quill inhi ke papers banayega.",
        "multi",
        lambda p: SUBJECTS_BY_LEVEL.get(_level_key(p), SUBJECTS_BY_LEVEL["mixed"]),
        applies=lambda p: _role_key(p) in EDU_ROLES,
        store=lambda vals: [SUBJECT_LABEL.get(str(v), str(v)) for v in vals if str(v).strip()],
    ),
    # 8. THE NAME — last, personal, optional.
    _Node(
        "name", "teacher_name",
        "Aap ka naam kya hai?",
        "Naam documents par aa sakta hai — na likhein to bhi chalega.",
        "text", [],
        applies=lambda p: True,
    ),
]

_NODE_BY_ID = {n.id: n for n in _NODES}


# ---------------------------------------------------------------------------
# the walk
# ---------------------------------------------------------------------------

def _answered(profile: Dict[str, Any], node: _Node) -> bool:
    ob = profile.get("onboarding") or {}
    if node.id in (ob.get("answered") or []):
        return True
    val = profile.get(node.field)
    if node.kind == "multi":
        return isinstance(val, list) and len(val) > 0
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
        "step": step,       # the human step number (1-based)
        "total": total,     # applicable total under the CURRENT branch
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


def answer(db: Any, institution_id: Optional[str], question_id: str, value: Any) -> Dict[str, Any]:
    """One answer lands, the NEXT question comes back — the branching loop
    the frontend lives in. An unknown/gone question id is not an error: the
    honest current question returns (the UI re-renders from it)."""
    node = _NODE_BY_ID.get(str(question_id or "").strip())
    if node is None:
        return status(db, institution_id)

    patch: Dict[str, Any] = {}
    answered_id: Optional[str] = None
    if node.kind == "text":
        raw = str(value or "").strip()
        if raw:
            patch[node.field] = raw
        # blank text = still answered (the ledger advances the walk)
        answered_id = node.id
    elif node.kind == "multi":
        vals = value if isinstance(value, list) else [value]
        keys = [str(v).strip() for v in vals if str(v).strip()]
        if keys:
            patch[node.field] = (node.store(keys) if node.store else keys)
        # zero chips = still answered, nothing stored (no junk)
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
    """'Baad mein' — an honest skip. What the turns already learned stays;
    the wizard stops ambushing."""
    profile = tm.apply_onboarding(db, institution_id, {}, skipped=True)
    return {"done": True, "skipped": True, "question": None, "profile": profile}


def back(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """THE BACK DOOR (#74, the big-company law — DocuSign ships Skip AND
    Back; a misclick must never cost the whole walk): the LAST answered
    node pops off the ledger and its field unwrites, so the walk re-asks
    it honestly. An empty ledger returns the current question unchanged —
    step 1 has no back, and the UI hides the button there anyway."""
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
    nxt = _first_question(profile)
    if nxt is None:
        return {"done": True, "skipped": False, "question": None, "profile": profile,
                "durable": tm.snapshot(db, institution_id)[1]}
    return {"done": False, "skipped": False, "question": _question_out(profile, nxt),
            "profile": profile, "durable": tm.snapshot(db, institution_id)[1]}


def restart(db: Any, institution_id: Optional[str]) -> Dict[str, Any]:
    """The settings door's 'profile sawal dobara kholein': the four pure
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
