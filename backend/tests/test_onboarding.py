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
    assert values == [
        "school_teacher", "academy_ustad", "principal", "home_tutor",
        "student", "typist", "lawyer", "other",
    ]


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


# ---------------------------------------------------------------------------
# #74 THE WIDER PAKISTAN — student, typist, advocate, and every other kaam;
# and the BACK DOOR (a misclick must never cost the whole walk)
# ---------------------------------------------------------------------------

def test_student_branch_walk(db_session, mirror_only):
    """The student reads their OWN class, names their school, meets the
    board at matric, and picks subjects — but never the school-type."""
    r1 = ob.answer(db_session, "inst-ob", "who", "student")
    assert r1["question"]["id"] == "school"           # no teach_place
    assert "parhte hain" in r1["question"]["prompt"]  # the student's voice
    r2 = ob.answer(db_session, "inst-ob", "school", "Govt Degree College")
    assert r2["question"]["id"] == "level"
    assert "parhte hain" in r2["question"]["prompt"]
    r3 = ob.answer(db_session, "inst-ob", "level", "matric")
    assert r3["question"]["id"] == "board"
    r4 = ob.answer(db_session, "inst-ob", "board", "karachi")
    assert r4["question"]["id"] == "medium"
    r5 = ob.answer(db_session, "inst-ob", "medium", "english")
    assert r5["question"]["id"] == "subjects"
    r6 = ob.answer(db_session, "inst-ob", "subjects", ["physics", "math"])
    assert r6["question"]["id"] == "name"
    assert r6["profile"]["subjects"] == ["Physics", "Math"]
    assert r6["profile"]["class_level"] == "matric"


def test_student_primary_level_skips_board(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "student")
    ob.answer(db_session, "inst-ob", "school", "Little Angels")
    r = ob.answer(db_session, "inst-ob", "level", "primary")
    assert r["question"]["id"] == "medium"  # no board for primary


def test_typist_branch_walk(db_session, mirror_only):
    """The typist's keyboard has no classroom: work kind -> shop name ->
    language -> name. No school-type, no level, no board, no subjects."""
    r1 = ob.answer(db_session, "inst-ob", "who", "typist")
    assert r1["question"]["id"] == "typist_work"
    r2 = ob.answer(db_session, "inst-ob", "typist_work", "papers")
    assert r2["question"]["id"] == "school"
    assert "Dukaan / office" in r2["question"]["prompt"]
    r3 = ob.answer(db_session, "inst-ob", "school", "Ravi Typing Center")
    assert r3["question"]["id"] == "medium"
    assert "documents" in r3["question"]["prompt"]     # the typist's voice
    r4 = ob.answer(db_session, "inst-ob", "medium", "urdu")
    assert r4["question"]["id"] == "name"
    r5 = ob.answer(db_session, "inst-ob", "name", "Imran Bhai")
    assert r5["done"] is True
    prof = r5["profile"]
    assert prof["work_focus"] == "papers"
    assert prof["role"] == "typist"
    digest = tm.digest(db_session, "inst-ob")
    assert "Office/Shop: Ravi Typing Center" in digest
    assert "Main typing work: School/College Papers" in digest
    assert "Class:" not in digest and "Subjects:" not in digest


def test_lawyer_branch_walk(db_session, mirror_only):
    """The advocate names their shelf, then their chamber — no classroom."""
    r1 = ob.answer(db_session, "inst-ob", "who", "lawyer")
    assert r1["question"]["id"] == "lawyer_docs" and r1["question"]["kind"] == "multi"
    values = [o["value"] for o in r1["question"]["options"]]
    assert "arzi" in values and "mukhtarnama" in values
    r2 = ob.answer(db_session, "inst-ob", "lawyer_docs", ["arzi", "notice"])
    assert r2["question"]["id"] == "school"
    assert "Chamber" in r2["question"]["prompt"]
    r3 = ob.answer(db_session, "inst-ob", "school", "Malir Kacheri Chamber")
    assert r3["question"]["id"] == "medium"
    r4 = ob.answer(db_session, "inst-ob", "medium", "english")
    assert r4["question"]["id"] == "name"
    r5 = ob.answer(db_session, "inst-ob", "name", "Advocate Saleem")
    assert r5["done"] is True
    prof = r5["profile"]
    assert prof["doc_kinds"] == ["Arzi / application", "Legal notice"]  # labels
    digest = tm.digest(db_session, "inst-ob")
    assert "Chamber: Malir Kacheri Chamber" in digest
    assert "Documents they make: Arzi / application, Legal notice" in digest
    assert "Class:" not in digest and "Board:" not in digest


def test_other_branch_walk(db_session, mirror_only):
    """Every other kaam speaks for itself: own words -> own shelf."""
    r1 = ob.answer(db_session, "inst-ob", "who", "other")
    assert r1["question"]["id"] == "other_work" and r1["question"]["kind"] == "text"
    r2 = ob.answer(db_session, "inst-ob", "other_work", "Clerk jo office ke forms banata hai")
    assert r2["question"]["id"] == "worker_docs"
    values = [o["value"] for o in r2["question"]["options"]]
    assert "resumes" in values and "applications" in values
    r3 = ob.answer(db_session, "inst-ob", "worker_docs", ["applications", "forms"])
    assert r3["question"]["id"] == "school"
    r4 = ob.answer(db_session, "inst-ob", "school", "")
    assert r4["question"]["id"] == "medium"
    r5 = ob.answer(db_session, "inst-ob", "medium", "urdu")
    assert r5["question"]["id"] == "name"
    r6 = ob.answer(db_session, "inst-ob", "name", "Naseem")
    assert r6["done"] is True
    prof = r6["profile"]
    assert prof["role_other"] == "Clerk jo office ke forms banata hai"
    assert prof["doc_kinds"] == ["Applications / arzi", "Forms"]
    digest = tm.digest(db_session, "inst-ob")
    assert "Work: Clerk jo office ke forms banata hai" in digest
    assert "Documents they make: Applications / arzi, Forms" in digest


def test_back_unwrites_the_last_answer(db_session, mirror_only):
    """THE BACK DOOR — one step back UNWRITES one answer: the level answer
    clears, so the walk re-asks it honestly (not just re-shows)."""
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "teach_place", "government")
    ob.answer(db_session, "inst-ob", "school", "GBHS City")
    r = ob.answer(db_session, "inst-ob", "level", "matric")
    assert r["question"]["id"] == "board"
    b = ob.back(db_session, "inst-ob")
    assert b["done"] is False
    assert b["question"]["id"] == "level"              # the walk steps back
    assert b["profile"]["class_level"] == ""           # ...and UNWRITES
    assert "level" not in (b["profile"]["onboarding"]["answered"] or [])
    # re-answering differently works — the old answer is really gone
    r2 = ob.answer(db_session, "inst-ob", "level", "primary")
    assert r2["question"]["id"] == "medium"            # primary: no board


def test_back_from_who_reopens_the_first_question(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "home_tutor")
    b = ob.back(db_session, "inst-ob")
    assert b["question"]["id"] == "who"
    assert b["profile"]["role"] == ""


def test_back_on_fresh_profile_changes_nothing(db_session, mirror_only):
    b = ob.back(db_session, "inst-ob")
    assert b["question"]["id"] == "who"
    assert b["profile"]["onboarding"]["answered"] == []


def test_back_across_a_multi_shelf_empties_it(db_session, mirror_only):
    """A multi answer (the advocate's shelf) unwrites to an EMPTY list —
    the re-asked question must never come pre-ticked."""
    ob.answer(db_session, "inst-ob", "who", "lawyer")
    ob.answer(db_session, "inst-ob", "lawyer_docs", ["arzi"])
    b = ob.back(db_session, "inst-ob")
    assert b["question"]["id"] == "lawyer_docs"
    assert b["profile"]["doc_kinds"] == []


def test_api_back_door(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api3"}
        client.post("/api/onboarding/answer", json={"question_id": "who", "value": "student"}, headers=headers)
        bk = client.post("/api/onboarding/back", headers=headers)
        assert bk.status_code == 200
        body = bk.json()
        assert body["done"] is False
        assert body["question"]["id"] == "who"
        assert body["profile"]["role"] == ""
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_restart_door_also_clears_the_wider_shelves(db_session, mirror_only):
    """#74: the redo clears work_focus / role_other / doc_kinds with the
    rest of the wizard's facts."""
    for qid, val in [("who", "typist"), ("typist_work", "papers"),
                     ("school", "Ravi Center"), ("medium", "urdu"),
                     ("name", "Imran")]:
        ob.answer(db_session, "inst-ob", qid, val)
    r = ob.restart(db_session, "inst-ob")
    prof = r["profile"]
    assert prof["work_focus"] == ""
    assert prof["role_other"] == ""
    assert prof["doc_kinds"] == []
    assert prof["school_name"] == "Ravi Center"  # learned facts survive
