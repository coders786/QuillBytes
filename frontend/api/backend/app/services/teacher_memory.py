"""teacher_memory — THE TEACHER CONTEXT (#71, inter-chat memory).

User mandate: "Keep a single persistent Teacher Context across all chats —
remembering their preferred subjects, class level, school name, saved paper
template, and recent edits automatically. If they open a new chat tomorrow
and say 'Make another test like last time,' the app already knows their
layout, marking style, and recent chapters."

THE THREE LAYERS (the #70 durability law, applied to memory):
1. THE GITSTORE DOC — the durable truth (`store/teacher-memory/{scope}.json`),
   rides the same Contents-API layer the saved templates use; survives
   redeploys, serverless rotation, everything.
2. THE SQLITE MIRROR (`teacher_memories`, one row per institution) — the
   per-turn read at ~zero latency.
3. THE IN-PROCESS MEMO — a 5-minute TTL cache of the durable read so a cold
   instance pays the store round trip ONCE, not per turn.

ZERO MODEL CALLS: memory is learned by RULES from what the turn already
produced (intake fields, the landed paper/document, the used template) —
extraction costs nothing and can never derail a turn.

THE DIGEST: `digest()` renders the profile as a few compact lines that ride
the turn's contents (NEVER the system prompt — that stays byte-stable, the
#69 prompt-cache law). Sparse profile -> empty digest -> zero tokens.
"""
import json
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models.teacher_memory import TeacherMemory
from app.services import git_store

log = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# THE FIRST MEETING VOCAB (#72) — lives HERE (the base layer) so the
# onboarding tree and the digest read one vocabulary with no import cycle.
# Keys are stored in the profile (stable, branchable); labels render.
# ---------------------------------------------------------------------------

ROLE_OPTIONS = [
    ("school_teacher", "School teacher hoon"),
    ("academy_ustad", "Academy / tuition parhata hoon"),
    ("principal", "Principal / coordinator hoon"),
    ("home_tutor", "Parent / ghar par tuition"),
    # THE WIDER PAKISTAN (#74): Quill's documents are not only exams — the
    # typist types them, the student reads them, the advocate drafts them,
    # and every other kaam still needs an arzi, a letter, a CV.
    ("student", "Student hoon"),
    ("typist", "Typist / computer operator hoon"),
    ("lawyer", "Advocate / lawyer hoon"),
    ("other", "Koi aur kaam karta hoon"),
]
ROLE_LABEL = {
    "school_teacher": "School Teacher",
    "academy_ustad": "Academy/Tuition Ustad",
    "principal": "Principal/Coordinator",
    "home_tutor": "Home Tutor",
    "student": "Student",
    "typist": "Typist/Computer Operator",
    "lawyer": "Advocate/Lawyer",
    "other": "Other Work",
}

# The TEACHER-SHAPED questions (level, subjects, board) only meet the
# education personas — the typist never sees "kaunse subjects parhati hain?".
EDU_ROLES = frozenset({"school_teacher", "academy_ustad", "principal", "home_tutor", "student"})

WORK_FOCUS_OPTIONS = [
    ("papers", "School/college ke papers"),
    ("applications", "Applications aur letters"),
    ("notes", "Notes aur handouts"),
    ("mixed", "Sab kuch thora thora"),
]
WORK_FOCUS_LABEL = {
    "papers": "School/College Papers",
    "applications": "Applications & Letters",
    "notes": "Notes & Handouts",
    "mixed": "Mixed Typing Work",
}

# The advocate's shelf (stored as LABELS — they ride the digest verbatim,
# same storage law as subjects).
DOC_KINDS_OPTIONS = [
    ("arzi", "Arzi / application"),
    ("affidavit", "Affidavit"),
    ("mukhtarnama", "Mukhtarnama / power of attorney"),
    ("notice", "Legal notice"),
    ("agreement", "Iqrarnama / agreement"),
    ("other_legal", "Koi aur legal draft"),
]
DOC_KINDS_LABEL = {k: v for k, v in DOC_KINDS_OPTIONS}

# Every other kaam's shelf — the arzi-letter-CV world.
DOC_KINDS_WORKER_OPTIONS = [
    ("applications", "Applications / arzi"),
    ("letters", "Khat / letters"),
    ("resumes", "CV / resume"),
    ("reports", "Report / documentation"),
    ("notes", "Notes ya material"),
    ("forms", "Forms"),
]
DOC_KINDS_WORKER_LABEL = {k: v for k, v in DOC_KINDS_WORKER_OPTIONS}

SCHOOL_TYPE_OPTIONS = [
    ("government", "Government school"),
    ("private", "Private school"),
    ("community", "Community / NGO school"),
]
SCHOOL_TYPE_LABEL = {
    "government": "Government School",
    "private": "Private School",
    "community": "Community School",
}

BOARD_OPTIONS = [
    ("karachi", "Karachi Board (BSEK/BIEK)"),
    ("sindh", "Sindh Board, Hyderabad"),
    ("punjab", "Punjab Board"),
    ("federal", "Federal Board (FBISE)"),
    ("aghakhan", "Aga Khan Board (AKU-EB)"),
    ("other", "Koi aur board"),
]
BOARD_LABEL = {
    "karachi": "Karachi Board",
    "sindh": "Sindh Board (Hyderabad)",
    "punjab": "Punjab Board",
    "federal": "Federal Board",
    "aghakhan": "Aga Khan Board",
    "other": "Other Board",
}

MEDIUM_OPTIONS = [
    ("english", "English medium"),
    ("urdu", "Urdu medium"),
    ("sindhi", "Sindhi medium"),
]
MEDIUM_LABEL = {"english": "English", "urdu": "Urdu", "sindhi": "Sindhi"}


def _display_label(mapping: Dict[str, str], key: Any) -> str:
    """Key -> label, honest passthrough for anything already stored as a
    label (pre-wizard learned values never break the digest)."""
    s = str(key or "").strip()
    return mapping.get(s, s)

_DOC_NAME = "teacher-memory"
_MEMO_TTL_S = 300  # one durable read per institution per 5 minutes
_RECENT_PAPERS_CAP = 6
_SUBJECTS_CAP = 8
_TOPICS_CAP = 8

# The #72 onboarding-owned string fields (the profile answers the FIRST
# MEETING wizard writes; turn-learning never overwrites these). #74 widens
# the vocabulary: the typist's work kind and the worker's own words.
ONBOARDING_FIELDS = ("role", "school_type", "medium", "board", "work_focus", "role_other")

# The in-process durable-read memo {institution_id: (expires, profile)}.
_MEMO: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_MEMO_LOCK = threading.Lock()


def _scope(institution_id: Optional[str]) -> str:
    return (institution_id or "default-institution").strip() or "default-institution"


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _dt(value: Any) -> Optional[datetime]:
    if isinstance(value, datetime):
        return value
    if isinstance(value, str) and value.strip():
        try:
            return datetime.fromisoformat(value.strip())
        except Exception:  # noqa: BLE001 — junk timestamps are just absent
            return None
    return None


def _clean_str(v: Any, cap: int = 120) -> str:
    if v is None:
        return ""
    s = str(v).strip()
    return s[:cap] if s else ""


def empty_profile() -> Dict[str, Any]:
    return {
        "class_level": "",
        "subjects": [],          # most-used first
        "school_name": "",
        "teacher_name": "",
        "role": "",              # #72: School Teacher / Academy Ustad / ...
        "school_type": "",       # #72: Government / Private / Community
        "medium": "",            # #72: English / Urdu / Sindhi (paper language)
        "board": "",             # #72: Karachi / Sindh / Punjab / Federal / ...
        "work_focus": "",        # #74: the typist's main work kind
        "role_other": "",        # #74: the worker's own words for their kaam
        "doc_kinds": [],         # #74: the advocate's / worker's document shelf
        "exam_defaults": {},     # exam_type / total_marks / duration / question_style / question_count
        "topics_recent": [],     # newest first
        "last_template": None,   # {id, name, at}
        "recent_papers": [],     # newest first, capped
        "onboarding": {          # #72: the FIRST MEETING state
            "done": False,
            "skipped": False,
            "answered": [],      # node ids answered (incl. skipped text nodes)
            "redo": False,       # the redo door re-opened the wizard
        },
        "updated_at": None,
    }


def _new_profile_row(institution_id: str, profile: Dict[str, Any], source: str) -> TeacherMemory:
    return TeacherMemory(
        institution_id=institution_id,
        profile=profile,
        source=source,
    )


# ---------------------------------------------------------------------------
# the mirror (SQLite) — the per-turn fast path
# ---------------------------------------------------------------------------

def _mirror_read(db: Session, institution_id: str) -> Optional[Dict[str, Any]]:
    try:
        row = (
            db.query(TeacherMemory)
            .filter(TeacherMemory.institution_id == institution_id)
            .first()
        )
    except Exception:  # noqa: BLE001 — a sick DB must never kill a turn
        return None
    if row is None:
        return None
    prof = row.profile if isinstance(row.profile, dict) else None
    return dict(prof) if prof else None


def _mirror_write(db: Session, institution_id: str, profile: Dict[str, Any], source: str) -> None:
    try:
        row = (
            db.query(TeacherMemory)
            .filter(TeacherMemory.institution_id == institution_id)
            .first()
        )
        if row is None:
            row = _new_profile_row(institution_id, profile, source)
            db.add(row)
        else:
            row.profile = profile
            row.source = source
        db.commit()
    except Exception:  # noqa: BLE001 — memory never breaks a turn
        db.rollback()
        log.warning("teacher memory mirror write failed", exc_info=True)


# ---------------------------------------------------------------------------
# the durable layer (GitStore) — survives redeploys
# ---------------------------------------------------------------------------

def _durable_read(institution_id: str) -> Optional[Dict[str, Any]]:
    """GitStore read with the in-process memo (one store trip per 5 min)."""
    if not git_store.enabled():
        return None
    now = time.time()
    with _MEMO_LOCK:
        hit = _MEMO.get(institution_id)
        if hit and hit[0] > now:
            return dict(hit[1])
    try:
        doc, _sha = git_store.read_doc(institution_id, _DOC_NAME)
    except git_store.GitStoreError:
        return None
    prof = (doc or {}).get("profile") if isinstance(doc, dict) else None
    if not isinstance(prof, dict):
        return None
    with _MEMO_LOCK:
        _MEMO[institution_id] = (now + _MEMO_TTL_S, dict(prof))
    return dict(prof)


def _durable_write(institution_id: str, profile: Dict[str, Any]) -> bool:
    if not git_store.enabled():
        return False
    try:
        git_store.mutate_doc(
            institution_id,
            _DOC_NAME,
            lambda d: {**d, "profile": profile},
            f"teacher memory update ({profile.get('updated_at', '')[:19]})",
            default_factory=lambda: {"version": 1, "profile": profile},
        )
        return True
    except git_store.GitStoreError:
        return False


def forget_institution_memo(institution_id: Optional[str]) -> None:
    with _MEMO_LOCK:
        if institution_id:
            _MEMO.pop(institution_id, None)
        else:
            _MEMO.clear()


# ---------------------------------------------------------------------------
# reading: snapshot (API) + digest (turn path)
# ---------------------------------------------------------------------------

def snapshot(db: Session, institution_id: Optional[str]) -> Tuple[Dict[str, Any], bool]:
    """The full profile for the UI/settings: durable truth first (memo-TTL'd),
    mirror as the fallback. Returns (profile, durable)."""
    scope = _scope(institution_id)
    durable_prof = _durable_read(scope)
    if durable_prof is not None:
        durable = True
        mirror_prof = _mirror_read(db, scope) or {}
        # Refresh the mirror from the durable truth only where the mirror is
        # thinner (a turn may have learned newer facts than the memo copy).
        merged = _merge_profiles(durable_prof, mirror_prof)
        profile = merged
        _mirror_write(db, scope, profile, "sync")
    else:
        durable = False
        profile = _mirror_read(db, scope) or empty_profile()
    return _normalize_profile(profile), durable


def digest(db: Session, institution_id: Optional[str]) -> str:
    """THE TURN PATH: compact prompt block or "". Mirror-first (0ms); a thin
    or missing mirror falls back to the durable read (memo-cached)."""
    scope = _scope(institution_id)
    profile = _mirror_read(db, scope)
    if not profile:
        profile = _durable_read(scope) or {}
    return digest_for_prompt(profile)


def digest_for_prompt(profile: Optional[Dict[str, Any]], max_chars: int = 700) -> str:
    """A few plain lines the model reads as the teacher's standing context.
    Sparse profile -> "" (never spends tokens on noise). #74: the lines are
    ROLE-AWARE — the advocate reads "Chamber", the typist reads "Office",
    the student reads their class, and every non-teacher persona gets one
    line telling the model what documents this person actually makes."""
    prof = _normalize_profile(profile or {})
    role = prof.get("role")
    # #74 the class/subjects lines are the EDUCATION personas' lines — but a
    # profile the turns learned BEFORE the wizard (role unknown, "") keeps
    # them: the old behavior is the safe default, never a regression.
    edu_or_unknown = (not role) or role in EDU_ROLES
    lines: List[str] = []
    if prof.get("class_level") and edu_or_unknown:
        lines.append(f"Class: {prof['class_level']}")
    subjects = [s for s in (prof.get("subjects") or []) if s]
    if subjects and edu_or_unknown:
        lines.append("Subjects: " + ", ".join(subjects[:5]))
    if prof.get("school_name"):
        # #74 one field, many doors: the label speaks the reader's language.
        place = "School"
        if role == "lawyer":
            place = "Chamber"
        elif role == "typist":
            place = "Office/Shop"
        elif role == "student":
            place = "School/College"
        school_line = f"{place}: {prof['school_name']}"
        if prof.get("school_type"):
            school_line += f" ({_display_label(SCHOOL_TYPE_LABEL, prof['school_type'])})"
        lines.append(school_line)
    # #72 the FIRST MEETING facts — medium decides the paper's language, the
    # board decides its curriculum shape; never re-ask what rides here.
    if role:
        lines.append(f"Role: {_display_label(ROLE_LABEL, role)}")
    if prof.get("role_other"):
        lines.append(f"Work: {prof['role_other']}")
    if prof.get("work_focus"):
        lines.append(f"Main typing work: {_display_label(WORK_FOCUS_LABEL, prof['work_focus'])}")
    dks = [d for d in (prof.get("doc_kinds") or []) if d]
    if dks:
        lines.append("Documents they make: " + ", ".join(dks[:6]))
    if prof.get("medium"):
        # (2026-12, the format-fight fix): STANDING DEFAULT, never an order —
        # the old imperative tail ("— write the paper in it") fought the
        # teacher's CURRENT words and attached files every turn (an Urdu
        # Islamiat model paper attached while the wizard once said Sindhi
        # produced a tug-of-war the model could only lose). The digest
        # describes; the turn's own evidence decides.
        lines.append(f"Medium of instruction: {_display_label(MEDIUM_LABEL, prof['medium'])} (standing default — this turn's words or attached files decide the actual language)")
    if prof.get("board"):
        lines.append(f"Board: {_display_label(BOARD_LABEL, prof['board'])} (standing default — the current ask or an attached model paper decides the pattern)")
    d = prof.get("exam_defaults") or {}
    bits = [_clean_str(d.get(k), 40) for k in ("exam_type", "total_marks", "question_style") if _clean_str(d.get(k))]
    if bits:
        lines.append("Usual exam: " + " · ".join(bits))
    topics = [t for t in (prof.get("topics_recent") or []) if t]
    if topics:
        lines.append("Recent chapters/topics: " + ", ".join(topics[:5]))
    lt = prof.get("last_template")
    if isinstance(lt, dict) and lt.get("name"):
        lines.append(f"Saved format: {lt['name']}")
    rp = prof.get("recent_papers") or []
    if rp:
        last = rp[0]
        label = " · ".join(x for x in (last.get("title"), last.get("when")) if x)
        if label:
            lines.append(f"Last paper: {label}")
    if not lines:
        return ""
    body = "TEACHER CONTEXT (standing defaults, auto memory, rides every new chat — apply them silently to vague asks like 'make another test like last time'; the teacher's CURRENT message ALWAYS wins over every line below — an explicit Board/Class/Subject/Year in this turn overrides this memory, and an ATTACHED FILE outranks every line too: its content and its format are this turn's own evidence):\n" + "\n".join(f"- {ln}" for ln in lines)
    return body[:max_chars]


def _normalize_profile(prof: Dict[str, Any]) -> Dict[str, Any]:
    out = empty_profile()
    if not isinstance(prof, dict):
        return out
    out["class_level"] = _clean_str(prof.get("class_level"))
    subs = prof.get("subjects")
    if isinstance(subs, list):
        out["subjects"] = [_clean_str(s) for s in subs if _clean_str(s)][:_SUBJECTS_CAP]
    out["school_name"] = _clean_str(prof.get("school_name"), 200)
    out["teacher_name"] = _clean_str(prof.get("teacher_name"), 120)
    for k in ONBOARDING_FIELDS:
        out[k] = _clean_str(prof.get(k), 60)
    dks = prof.get("doc_kinds")
    if isinstance(dks, list):
        out["doc_kinds"] = [_clean_str(d, 60) for d in dks if _clean_str(d)][:_SUBJECTS_CAP]
    ob = prof.get("onboarding")
    ob_out = {"done": False, "skipped": False, "answered": [], "redo": False}
    if isinstance(ob, dict):
        ob_out["done"] = bool(ob.get("done"))
        ob_out["skipped"] = bool(ob.get("skipped"))
        ob_out["redo"] = bool(ob.get("redo"))
        if isinstance(ob.get("answered"), list):
            ob_out["answered"] = [_clean_str(a, 40) for a in ob["answered"] if _clean_str(a)][:20]
    out["onboarding"] = ob_out
    ed = prof.get("exam_defaults")
    if isinstance(ed, dict):
        out["exam_defaults"] = {
            k: _clean_str(ed.get(k), 60)
            for k in ("exam_type", "total_marks", "duration", "question_style", "question_count")
            if _clean_str(ed.get(k))
        }
    topics = prof.get("topics_recent")
    if isinstance(topics, list):
        out["topics_recent"] = [_clean_str(t) for t in topics if _clean_str(t)][:_TOPICS_CAP]
    lt = prof.get("last_template")
    if isinstance(lt, dict) and _clean_str(lt.get("id")):
        out["last_template"] = {
            "id": _clean_str(lt.get("id"), 80),
            "name": _clean_str(lt.get("name"), 120),
            "at": _clean_str(lt.get("at"), 40),
        }
    rp = prof.get("recent_papers")
    if isinstance(rp, list):
        cleaned: List[Dict[str, Any]] = []
        for item in rp[:_RECENT_PAPERS_CAP]:
            if isinstance(item, dict) and _clean_str(item.get("title")):
                cleaned.append({
                    "title": _clean_str(item.get("title"), 160),
                    "kind": _clean_str(item.get("kind"), 20) or "paper",
                    "class": _clean_str(item.get("class"), 60),
                    "subject": _clean_str(item.get("subject"), 60),
                    "when": _clean_str(item.get("when"), 40),
                })
        out["recent_papers"] = cleaned[:_RECENT_PAPERS_CAP]
    out["updated_at"] = _clean_str(prof.get("updated_at"), 40) or None
    return out


def _merge_profiles(durable: Dict[str, Any], mirror: Dict[str, Any]) -> Dict[str, Any]:
    """Union with the newer/learned side winning per field group. The mirror
    carries this instance's freshest turn-learnings; the durable doc carries
    everything that survived redeploys."""
    d = _normalize_profile(durable)
    m = _normalize_profile(mirror)
    out = dict(m)
    for k in ("class_level", "school_name", "teacher_name") + ONBOARDING_FIELDS:
        out[k] = m.get(k) or d.get(k) or ""
    # The onboarding flag unions: done anywhere = done (a skip survives a
    # redeploy the same way an answer does); the answered ledger unions too.
    ob_m = m.get("onboarding") or {}
    ob_d = d.get("onboarding") or {}
    ob_done = bool(ob_m.get("done") or ob_d.get("done"))
    out["onboarding"] = {
        "done": ob_done,
        "skipped": bool(ob_m.get("skipped") or ob_d.get("skipped")),
        "answered": _uniq(list(ob_m.get("answered") or []) + list(ob_d.get("answered") or []))[:20],
        "redo": bool(ob_m.get("redo") or ob_d.get("redo")) and not ob_done,
    }
    out["subjects"] = _uniq(m.get("subjects") or []) + _uniq([s for s in (d.get("subjects") or []) if s not in (m.get("subjects") or [])])
    out["subjects"] = out["subjects"][:_SUBJECTS_CAP]
    ed = dict(d.get("exam_defaults") or {})
    ed.update(m.get("exam_defaults") or {})
    out["exam_defaults"] = ed
    out["topics_recent"] = _uniq((m.get("topics_recent") or []) + (d.get("topics_recent") or []))[:_TOPICS_CAP]
    out["last_template"] = m.get("last_template") or d.get("last_template")
    seen: set = set()
    merged_rp: List[Dict[str, Any]] = []
    for item in (m.get("recent_papers") or []) + (d.get("recent_papers") or []):
        key = (item.get("title") or "", item.get("when") or "")
        if key in seen:
            continue
        seen.add(key)
        merged_rp.append(item)
    out["recent_papers"] = merged_rp[:_RECENT_PAPERS_CAP]
    out["updated_at"] = m.get("updated_at") or d.get("updated_at")
    return out


def _uniq(items: List[str]) -> List[str]:
    seen: set = set()
    out: List[str] = []
    for s in items:
        if s and s not in seen:
            seen.add(s)
            out.append(s)
    return out


# ---------------------------------------------------------------------------
# learning: rule-based extraction, zero model calls
# ---------------------------------------------------------------------------

def learn_from_turn(
    db: Session,
    institution_id: Optional[str],
    teacher_text: str = "",
    intake: Optional[Dict[str, Any]] = None,
    paper: Optional[Dict[str, Any]] = None,
    document: Optional[Dict[str, Any]] = None,
    title: str = "",
    template_used: Optional[str] = None,
) -> bool:
    """Absorb the turn's already-known facts into the profile. Every input is
    OPTIONAL — sparse turns still learn their slice. Returns True when the
    profile actually changed."""
    scope = _scope(institution_id)
    profile = _merge_profiles(_durable_read(scope) or {}, _mirror_read(db, scope) or {})

    def _body(p: Dict[str, Any]) -> str:
        """The change detector's view: everything EXCEPT updated_at (a bare
        touch must never count as learning — no facts, no write)."""
        return json.dumps({k: v for k, v in p.items() if k != "updated_at"}, sort_keys=True, ensure_ascii=False)

    before = _body(profile)

    it = intake if isinstance(intake, dict) else {}
    klass = _clean_str(it.get("class_or_grade"))
    if klass:
        profile["class_level"] = klass
    subject = _clean_str(it.get("subject_name"), 60)
    if subject:
        subs = [s for s in (profile.get("subjects") or []) if s != subject]
        subs.insert(0, subject)
        profile["subjects"] = subs[:_SUBJECTS_CAP]
    ed = profile.get("exam_defaults") or {}
    for k in ("exam_type", "total_marks", "duration", "question_style", "question_count"):
        v = _clean_str(it.get(k), 60)
        if v:
            ed[k] = v
    profile["exam_defaults"] = ed
    topics = _clean_str(it.get("topics"), 200)
    if topics:
        parts = [p.strip() for p in topics.replace(";", ",").split(",") if p.strip()]
        profile["topics_recent"] = _uniq(parts + [t for t in (profile.get("topics_recent") or [])])[:_TOPICS_CAP]

    if _clean_str(template_used, 80):
        profile["last_template"] = {
            "id": _clean_str(template_used, 80),
            "name": _clean_str(template_used, 80),
            "at": _iso(datetime.now(timezone.utc)),
        }

    # A landed artifact = the newest entry in the paper story.
    art = None
    if isinstance(paper, dict) and paper:
        header = paper.get("header") if isinstance(paper.get("header"), dict) else {}
        art = {
            "title": _clean_str(title, 160) or _clean_str(header.get("exam_title"), 160) or "Paper",
            "kind": "paper",
            "class": _clean_str(header.get("class_or_grade") or klass, 60),
            "subject": _clean_str(header.get("subject_name") or subject, 60),
            "when": _iso(datetime.now(timezone.utc)),
        }
    elif isinstance(document, dict) and document:
        art = {
            "title": _clean_str(title, 160) or _clean_str(document.get("title"), 160) or "Document",
            "kind": "document",
            "class": klass,
            "subject": subject,
            "when": _iso(datetime.now(timezone.utc)),
        }
    if art:
        rp = [x for x in (profile.get("recent_papers") or []) if x.get("title") != art["title"]]
        rp.insert(0, art)
        profile["recent_papers"] = rp[:_RECENT_PAPERS_CAP]

    profile["updated_at"] = _iso(datetime.now(timezone.utc))
    profile = _normalize_profile(profile)
    if _body(profile) == before:
        return False

    _mirror_write(db, scope, profile, "turn")
    _durable_write(scope, profile)  # failure-swallowed; the mirror stands
    with _MEMO_LOCK:
        _MEMO[scope] = (time.time() + _MEMO_TTL_S, dict(profile))
    return True


def manual_update(db: Session, institution_id: Optional[str], patch: Dict[str, Any]) -> Dict[str, Any]:
    """The settings door: the teacher (or the profile chip) pins the facts no
    photo can prove — school name first among them."""
    scope = _scope(institution_id)
    profile = _merge_profiles(_durable_read(scope) or {}, _mirror_read(db, scope) or {})
    school = _clean_str(patch.get("school_name"), 200)
    if school:
        profile["school_name"] = school
    teacher = _clean_str(patch.get("teacher_name"), 120)
    if teacher:
        profile["teacher_name"] = teacher
    for k in ONBOARDING_FIELDS:  # #72: the settings door may pin these too
        v = _clean_str(patch.get(k), 60)
        if v:
            profile[k] = v
    if patch.get("reset"):
        profile = empty_profile()
    profile["updated_at"] = _iso(datetime.now(timezone.utc))
    profile = _normalize_profile(profile)
    _mirror_write(db, scope, profile, "manual")
    _durable_write(scope, profile)
    with _MEMO_LOCK:
        _MEMO[scope] = (time.time() + _MEMO_TTL_S, dict(profile))
    return profile


def apply_onboarding(
    db: Session,
    institution_id: Optional[str],
    patch: Dict[str, Any],
    done: bool = False,
    skipped: bool = False,
    answered: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """THE FIRST MEETING (#72) write-through: one wizard answer (or the
    completion/skip) lands in the profile, mirror + durable + memo, exactly
    the path every learned fact already takes. Onboarding answers WIN over
    everything learned earlier — the teacher said it out loud, once. The
    `answered` ledger records node ids even when the answer was blank (a
    skipped text node must advance the walk, never loop it)."""
    scope = _scope(institution_id)
    profile = _merge_profiles(_durable_read(scope) or {}, _mirror_read(db, scope) or {})

    for k in ONBOARDING_FIELDS:
        v = _clean_str(patch.get(k), 60)
        if v:
            profile[k] = v
    school = _clean_str(patch.get("school_name"), 200)
    if school:
        profile["school_name"] = school
    teacher = _clean_str(patch.get("teacher_name"), 120)
    if teacher:
        profile["teacher_name"] = teacher
    klass = _clean_str(patch.get("class_level"), 60)
    if klass:
        profile["class_level"] = klass
    subs = patch.get("subjects")
    if isinstance(subs, list) and subs:
        # The wizard's list leads; anything the turns learned joins behind it.
        learned = [s for s in (profile.get("subjects") or []) if s not in subs]
        profile["subjects"] = (_uniq([_clean_str(s, 60) for s in subs if _clean_str(s)]) + learned)[:_SUBJECTS_CAP]
    dks = patch.get("doc_kinds")
    if isinstance(dks, list) and dks:
        # #74 the advocate's / worker's document shelf — the wizard's list
        # leads, the same law subjects follow.
        learned_dk = [d for d in (profile.get("doc_kinds") or []) if d not in dks]
        profile["doc_kinds"] = (_uniq([_clean_str(d, 60) for d in dks if _clean_str(d)]) + learned_dk)[:_SUBJECTS_CAP]

    ob = dict(profile.get("onboarding") or {})
    if done or skipped:
        ob["done"] = True
        if skipped:
            ob["skipped"] = True
        ob["redo"] = False  # completion ends the redo too
    answered_ids = list(ob.get("answered") or [])
    for nid in answered or []:
        nid = _clean_str(nid, 40)
        if nid and nid not in answered_ids:
            answered_ids.append(nid)
    ob["answered"] = answered_ids[:20]
    profile["onboarding"] = ob
    profile["updated_at"] = _iso(datetime.now(timezone.utc))
    profile = _normalize_profile(profile)
    _mirror_write(db, scope, profile, "onboarding")
    _durable_write(scope, profile)
    with _MEMO_LOCK:
        _MEMO[scope] = (time.time() + _MEMO_TTL_S, dict(profile))
    return profile


def revert_onboarding_answer(
    db: Session,
    institution_id: Optional[str],
    field: str,
    kind: str,
) -> Dict[str, Any]:
    """THE BACK DOOR (#74, the big-company law: DocuSign ships Skip AND
    Back) — one step back must UNDO one answer, not just re-show it. The
    last answered node id pops off the ledger and the field it wrote clears
    (a multi shelf empties, a string returns to ""), so the re-answered
    question writes fresh and the walk never lies. The caller (the tree)
    supplies field+kind — this layer owns no node definitions, so no cycle."""
    scope = _scope(institution_id)
    profile = _merge_profiles(_durable_read(scope) or {}, _mirror_read(db, scope) or {})
    ob = dict(profile.get("onboarding") or {})
    answered = [a for a in (ob.get("answered") or []) if _clean_str(a, 40)]
    popped = answered.pop() if answered else None
    ob["answered"] = answered[:20]
    ob["done"] = False
    ob["skipped"] = False
    profile["onboarding"] = ob
    if popped and field:
        # The undo must UNWRITE, not just re-ask: a stale field would steer
        # the walk down the OLD branch (and _answered() would skip the node
        # the ledger just forgot). Clearing `role` too is safe — the walk
        # ALWAYS starts from the top of the tree, so an empty role simply
        # re-opens "Aap kaun hain?" before any branch predicate is read.
        profile[field] = [] if kind == "multi" else ""
    profile["updated_at"] = _iso(datetime.now(timezone.utc))
    profile = _normalize_profile(profile)
    _mirror_write(db, scope, profile, "onboarding")
    _durable_write(scope, profile)
    with _MEMO_LOCK:
        _MEMO[scope] = (time.time() + _MEMO_TTL_S, dict(profile))
    return profile


def restart_onboarding(db: Session, institution_id: Optional[str]) -> Dict[str, Any]:
    """The redo door (#72): the onboarding-owned facts clear and the
    wizard re-opens; learned school / name / subjects / class_level stay —
    a redo, not a wipe. #74: the typist's work focus, the worker's own
    words and the document shelf clear with the rest of the wizard's."""
    scope = _scope(institution_id)
    profile = _merge_profiles(_durable_read(scope) or {}, _mirror_read(db, scope) or {})
    for k in ONBOARDING_FIELDS:
        profile[k] = ""
    profile["doc_kinds"] = []
    profile["onboarding"] = {"done": False, "skipped": False, "answered": [], "redo": True}
    profile["updated_at"] = _iso(datetime.now(timezone.utc))
    profile = _normalize_profile(profile)
    _mirror_write(db, scope, profile, "onboarding")
    _durable_write(scope, profile)
    with _MEMO_LOCK:
        _MEMO[scope] = (time.time() + _MEMO_TTL_S, dict(profile))
    return profile


def forget_all(db: Session, institution_id: Optional[str]) -> None:
    """The reset door: forget everything (durable doc + mirror + memo)."""
    scope = _scope(institution_id)
    if git_store.enabled():
        try:
            git_store.mutate_doc(
                scope,
                _DOC_NAME,
                lambda d: {**d, "profile": empty_profile()},
                "teacher memory reset",
                default_factory=lambda: {"version": 1, "profile": empty_profile()},
            )
        except git_store.GitStoreError:
            pass
    try:
        db.query(TeacherMemory).filter(TeacherMemory.institution_id == scope).delete()
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()
    forget_institution_memo(scope)
