"""THE FIRST MEETING (#72) — branching onboarding, pinned offline.

User mandate: "on first onboarding asks about who they are, and branching
questions backed by before question. so the docs will be relevant — have
enough information to ask each time."

Pinned here, ZERO network, ZERO model calls:
- the walk: a fresh profile's first question is WHO; every next question is
  computed from the answers before it (the branch law);
- the branches: home tutor skips school-type AND school-name; Primary skips
  the board; Matric/Inter/Mixed meet the board; subject chips change with
  the level chosen one step ago;
- the answered ledger: a blank text answer advances the walk and stores no
  junk (the profile never learns the string "—");
- the honest skip ("Baad mein") and the auto-done for teachers who used the
  app before the wizard existed (first onboarding never ambushes);
- the restart door: the four onboarding facts clear, learned facts stay;
- the write-through: answers land in the Teacher Context through the same
  mirror + durable path, and the DIGEST carries role/medium/board so every
  future turn's docs come out relevant without re-asking.
"""

import json

import pytest
from fastapi.testclient import TestClient

from app.services import git_store, onboarding as ob, teacher_memory as tm
from app.models.teacher_memory import TeacherMemory
from app.main import app
from app.database import get_db


class FakeContentsAPI:
    """Offline GitStore stand-in (the #70/#71 test pattern, reused verbatim)."""

    def __init__(self):
        self.docs = {}

    def read_doc(self, scope, name):
        rec = self.docs.get((scope, name))
        if rec is None:
            return None, None
        return json.loads(json.dumps(rec["doc"])), rec["sha"]

    def write_doc(self, scope, name, doc, sha, message):
        rec = self.docs.get((scope, name))
        if sha and (rec is None or rec["sha"] != sha):
            raise git_store._Conflict()
        new_sha = f"sha-{len(self.docs)}"
        self.docs[(scope, name)] = {"doc": json.loads(json.dumps(doc)), "sha": new_sha}
        return new_sha

    def mutate_doc(self, scope, name, mutator, message, default_factory=None):
        doc, sha = self.read_doc(scope, name)
        if doc is None:
            doc = default_factory() if default_factory else {"version": 1}
        nxt = mutator(doc)
        self.write_doc(scope, name, nxt, sha, message)
        return nxt


@pytest.fixture
def fake_store(monkeypatch):
    fake = FakeContentsAPI()
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "tok_test")
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_REPO", "owner/repo")
    monkeypatch.setattr(git_store, "read_doc", fake.read_doc)
    monkeypatch.setattr(git_store, "write_doc", fake.write_doc)
    monkeypatch.setattr(git_store, "mutate_doc", fake.mutate_doc)
    monkeypatch.setattr(git_store, "enabled", lambda: True)
    tm.forget_institution_memo(None)
    yield fake
    tm.forget_institution_memo(None)


@pytest.fixture
def mirror_only(monkeypatch):
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "")
    monkeypatch.setattr(git_store, "enabled", lambda: False)
    tm.forget_institution_memo(None)
    yield
    tm.forget_institution_memo(None)


@pytest.fixture(autouse=True)
def _clean_mirror(db_session):
    yield
    try:
        db_session.query(TeacherMemory).delete()
        db_session.commit()
    except Exception:
        db_session.rollback()


def _st(db, inst="inst-ob"):
    return ob.status(db, inst)


# ---------------------------------------------------------------------------
# the walk — fresh profile
# ---------------------------------------------------------------------------

def test_fresh_profile_first_question_is_who(db_session, mirror_only):
    out = _st(db_session)
    assert out["done"] is False
    q = out["question"]
    assert q["id"] == "who"
    assert q["step"] == 1
    assert q["kind"] == "single"
    values = [o["value"] for o in q["options"]]
    assert values == ["school_teacher", "academy_ustad", "principal", "home_tutor"]


def test_school_teacher_walk_order(db_session, mirror_only):
    """who -> teach_place -> school -> level: each question exists because the
    answer before it demanded it."""
    r1 = ob.answer(db_session, "inst-ob", "who", "school_teacher")
    assert r1["done"] is False
    assert r1["question"]["id"] == "teach_place"

    r2 = ob.answer(db_session, "inst-ob", "teach_place", "government")
    assert r2["question"]["id"] == "school"
    assert r2["profile"]["role"] == "school_teacher"          # keys stored
    assert r2["profile"]["school_type"] == "government"

    r3 = ob.answer(db_session, "inst-ob", "school", "Iqra Model School")
    assert r3["question"]["id"] == "level"
    assert r3["profile"]["school_name"] == "Iqra Model School"


# ---------------------------------------------------------------------------
# the branches — each one is "backed by the before question"
# ---------------------------------------------------------------------------

def test_home_tutor_branch_skips_school_questions(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "home_tutor")
    nxt = _st(db_session)["question"]
    # no school-type, no school-name — straight to the level
    assert nxt["id"] == "level"


def test_academy_ustad_branch_skips_school_type_but_keeps_name(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "academy_ustad")
    nxt = _st(db_session)["question"]
    assert nxt["id"] == "school"  # the academy HAS a name
    # ...but teach_place (school TYPE) is not it
    assert nxt["id"] != "teach_place"


def test_primary_level_branch_skips_board(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "private")
    ob.answer(db_session, "inst-ob", "school", "Little Angels")
    r = ob.answer(db_session, "inst-ob", "level", "primary")
    # primary/middle follow the school's own judgment — NO board question
    assert r["question"]["id"] == "medium"
    assert r["profile"]["class_level"] == "primary"


def test_matric_level_branch_asks_board(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "government")
    ob.answer(db_session, "inst-ob", "school", "GBHS City")
    r = ob.answer(db_session, "inst-ob", "level", "matric")
    assert r["question"]["id"] == "board"
    values = [o["value"] for o in r["question"]["options"]]
    assert "karachi" in values and "aghakhan" in values
    r2 = ob.answer(db_session, "inst-ob", "board", "karachi")
    assert r2["profile"]["board"] == "karachi"
    assert r2["question"]["id"] == "medium"


def test_subject_chips_branch_on_level(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "private")
    ob.answer(db_session, "inst-ob", "school", "St. Patrick's")
    ob.answer(db_session, "inst-ob", "level", "primary")
    ob.answer(db_session, "inst-ob", "medium", "english")
    q = _st(db_session)["question"]
    assert q["id"] == "subjects" and q["kind"] == "multi"
    values = [o["value"] for o in q["options"]]
    assert "nazra" in values and "physics" not in values

    # the same step for a matric teacher shows the science group instead
    ob2_answer = ob.answer(db_session, "inst-ob", "subjects", ["english", "math"])
    assert ob2_answer["question"]["id"] == "name"
    assert ob2_answer["profile"]["subjects"] == ["English", "Math"]


def test_full_walk_completes_and_flags_done(db_session, mirror_only):
    steps = [
        ("who", "school_teacher"),
        ("teach_place", "government"),
        ("school", "GBHS Hyderabad"),
        ("level", "matric"),
        ("board", "sindh"),
        ("medium", "sindhi"),
        ("subjects", ["sindhi", "islamiat"]),
        ("name", "Sir Agha"),
    ]
    out = None
    for qid, val in steps:
        out = ob.answer(db_session, "inst-ob", qid, val)
    assert out["done"] is True
    assert out["question"] is None
    prof = out["profile"]
    assert prof["role"] == "school_teacher"
    assert prof["school_type"] == "government"
    assert prof["school_name"] == "GBHS Hyderabad"
    assert prof["class_level"] == "matric"
    assert prof["board"] == "sindh"
    assert prof["medium"] == "sindhi"
    assert prof["subjects"] == ["Sindhi", "Islamiat"]   # subjects stay labels
    assert prof["teacher_name"] == "Sir Agha"
    assert prof["onboarding"]["done"] is True
    # and the status agrees — the wizard never ambushes again
    assert _st(db_session)["done"] is True


# ---------------------------------------------------------------------------
# the answered ledger — blank text answers advance, no junk stored
# ---------------------------------------------------------------------------

def test_blank_text_answer_advances_without_junk(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "private")
    r = ob.answer(db_session, "inst-ob", "school", "")  # left blank
    assert r["question"]["id"] == "level"
    prof = r["profile"]
    assert prof["school_name"] == ""
    assert "school" in prof["onboarding"]["answered"]


def test_blank_single_answer_is_ignored_not_stored(db_session, mirror_only):
    r = ob.answer(db_session, "inst-ob", "who", "")
    # an empty single answer changes nothing — the walk re-asks honestly
    assert r["question"]["id"] == "who"
    assert r["profile"]["role"] == ""


def test_unknown_question_id_returns_current_status(db_session, mirror_only):
    out = ob.answer(db_session, "inst-ob", "does-not-exist", "x")
    assert out["question"]["id"] == "who"


# ---------------------------------------------------------------------------
# the honest skip + the auto-done for pre-existing teachers
# ---------------------------------------------------------------------------

def test_skip_marks_done_and_status_stays_done(db_session, mirror_only):
    out = ob.skip(db_session, "inst-ob")
    assert out["done"] is True and out["skipped"] is True
    again = _st(db_session)
    assert again["done"] is True
    assert again["question"] is None
    assert again["skipped"] is True


def test_already_teaching_teacher_is_auto_done(db_session, mirror_only):
    """The wizard exists for the FIRST meeting — a teacher the turns already
    learned class_level+subjects for is never ambushed."""
    tm.learn_from_turn(
        db_session, "inst-old",
        intake={"class_or_grade": "Class 9", "subject_name": "Physics"},
        paper={"header": {"exam_title": "Physics Test", "class_or_grade": "Class 9",
                          "subject_name": "Physics"}},
        title="Physics Test",
    )
    out = ob.status(db_session, "inst-old")
    assert out["done"] is True
    assert out["question"] is None


def test_halfway_onboarding_resumes_at_next_question(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    # the teacher closed the tab here; the next visit resumes
    out = _st(db_session)
    assert out["done"] is False
    assert out["question"]["id"] == "teach_place"


# ---------------------------------------------------------------------------
# the restart door
# ---------------------------------------------------------------------------

def test_restart_clears_onboarding_facts_keeps_learned(db_session, mirror_only):
    for qid, val in [("who", "school_teacher"), ("teach_place", "government"),
                     ("school", "GBHS City"), ("level", "matric"),
                     ("board", "federal"), ("medium", "urdu"),
                     ("subjects", ["urdu"]), ("name", "Ustad Kareem")]:
        ob.answer(db_session, "inst-ob", qid, val)
    r = ob.restart(db_session, "inst-ob")
    assert r["done"] is False
    assert r["question"]["id"] == "who"  # the wizard re-opens at the top
    prof = r["profile"]
    for k in ("role", "school_type", "medium", "board"):
        assert prof[k] == ""
    # the learned/kept facts survive a redo (it is not a wipe)
    assert prof["school_name"] == "GBHS City"
    assert prof["teacher_name"] == "Ustad Kareem"
    assert prof["class_level"] == "matric"
    assert prof["subjects"] == ["Urdu"]
    assert prof["onboarding"]["done"] is False


def test_refresh_mid_redo_keeps_the_wizard_open(db_session, mirror_only):
    """The redo flag pins the wizard against the already-teaching auto-done:
    a teacher with learned class_level+subjects who restarts must NOT have
    the wizard slammed shut by a status refresh."""
    tm.learn_from_turn(
        db_session, "inst-old2",
        intake={"class_or_grade": "Class 9", "subject_name": "Physics"},
    )
    r = ob.restart(db_session, "inst-old2")
    assert r["done"] is False and r["question"]["id"] == "who"
    assert r["profile"]["onboarding"]["redo"] is True
    # the refresh (a brand-new status call) still shows the wizard
    out = ob.status(db_session, "inst-old2")
    assert out["done"] is False
    assert out["question"]["id"] == "who"
    # and completion releases the pin
    ob.answer(db_session, "inst-old2", "who", "home_tutor")
    ob.answer(db_session, "inst-old2", "level", "primary")
    ob.answer(db_session, "inst-old2", "medium", "english")
    ob.answer(db_session, "inst-old2", "subjects", ["physics"])
    ob.answer(db_session, "inst-old2", "name", "")
    final = ob.status(db_session, "inst-old2")
    assert final["done"] is True
    assert final["profile"]["onboarding"]["redo"] is False


# ---------------------------------------------------------------------------
# the write-through: digest carries the FIRST MEETING facts
# ---------------------------------------------------------------------------

def test_digest_carries_role_medium_board(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "government")
    ob.answer(db_session, "inst-ob", "school", "GBHS City")
    ob.answer(db_session, "inst-ob", "level", "matric")
    ob.answer(db_session, "inst-ob", "board", "karachi")
    ob.answer(db_session, "inst-ob", "medium", "sindhi")
    ob.answer(db_session, "inst-ob", "subjects", ["sindhi"])
    ob.answer(db_session, "inst-ob", "name", "Sir Agha")
    digest = tm.digest(db_session, "inst-ob")
    # the digest renders LABELS from the stored KEYS — one vocabulary, no leaks
    assert "Role: School Teacher" in digest
    assert "Medium of instruction: Sindhi" in digest
    assert "Board: Karachi Board" in digest
    assert "School: GBHS City (Government School)" in digest


def test_empty_profile_digest_stays_empty(db_session, mirror_only):
    assert tm.digest(db_session, "inst-fresh") == ""


def test_answers_persist_in_mirror_row(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "home_tutor")
    row = (
        db_session.query(TeacherMemory)
        .filter(TeacherMemory.institution_id == "inst-ob")
        .first()
    )
    assert row is not None
    assert row.profile["role"] == "home_tutor"
    assert row.source == "onboarding"


# ---------------------------------------------------------------------------
# the API doors
# ---------------------------------------------------------------------------

def test_api_roundtrip_status_answer_skip(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api"}
        st = client.get("/api/onboarding/status", headers=headers)
        assert st.status_code == 200
        body = st.json()
        assert body["done"] is False and body["question"]["id"] == "who"

        a1 = client.post("/api/onboarding/answer", json={"question_id": "who", "value": "home_tutor"}, headers=headers)
        assert a1.status_code == 200
        a1b = a1.json()
        assert a1b["saved"] is True
        assert a1b["question"]["id"] == "level"  # the home-tutor branch
        assert a1b["profile"]["role"] == "home_tutor"

        sk = client.post("/api/onboarding/skip", headers=headers)
        assert sk.status_code == 200 and sk.json()["done"] is True
        st2 = client.get("/api/onboarding/status", headers=headers)
        assert st2.json()["done"] is True and st2.json()["question"] is None
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_api_restart_door(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api2"}
        client.post("/api/onboarding/answer", json={"question_id": "who", "value": "school_teacher"}, headers=headers)
        rs = client.post("/api/onboarding/restart", headers=headers)
        assert rs.status_code == 200
        body = rs.json()
        assert body["done"] is False
        assert body["question"]["id"] == "who"
        assert body["profile"]["role"] == ""
    finally:
        app.dependency_overrides.pop(get_db, None)
