"""THE FIRST MEETING, TWO STEPS (Chunk A) — pinned offline.

User mandate: "Replace the 7-step onboarding interrogation with a clean,
optional 2-step setup starting strictly at Step 1 of 2 (1: 'Who are you?' —
Teacher / Tuition / Parent / Student; 2: 'Default Medium & School Name
(Optional)'), with a prominent [Skip / Abhi Paper Banayen] button and
< Wapas button."

Pinned here, ZERO network, ZERO model calls:
- the step math that cannot lie: a fresh profile opens at step 1/2 and the
  second screen is 2/2 — NEVER "5/7" again, no matter what the turns
  learned before;
- the four honest personas (teacher / academy-tuition / parent / student) —
  the typist/advocate shelves are gone from the wizard;
- the setup step: medium + school name land together, BOTH optional, a
  blank-blank answer advances honestly and stores no junk;
- the honest skip ("Abhi paper banayen") and the auto-done for teachers who
  used the app before the wizard existed;
- the back door: < Wapas on step 2 unwrites the medium and re-opens the
  who-cards; step 1 has no back;
- the restart door: the two wizard facts clear, learned facts stay;
- the write-through: answers land in the Teacher Context through the same
  mirror + durable path, and the DIGEST carries role/medium/school so every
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
# the walk — fresh profile, strictly 1/2 then 2/2
# ---------------------------------------------------------------------------

def test_fresh_profile_opens_at_step_1_of_2(db_session, mirror_only):
    out = _st(db_session)
    assert out["done"] is False
    q = out["question"]
    assert q["id"] == "who"
    assert q["step"] == 1
    assert q["total"] == 2  # the "5/7" lie is structurally impossible now
    assert q["kind"] == "single"
    values = [o["value"] for o in q["options"]]
    # THE FOUR HONEST PERSONAS — the mandate's Teacher / Tuition / Parent /
    # Student; typist/advocate/principal/other are no longer offered.
    assert values == ["school_teacher", "academy_ustad", "home_tutor", "student"]


def test_second_screen_is_the_setup_at_2_of_2(db_session, mirror_only):
    r1 = ob.answer(db_session, "inst-ob", "who", "school_teacher")
    assert r1["done"] is False
    q = r1["question"]
    assert q["id"] == "setup"
    assert q["step"] == 2
    assert q["total"] == 2
    assert q["kind"] == "setup"
    # the medium chips ride as the options; the school name is the screen's
    # text field (the frontend renders it from the same answer payload)
    assert [o["value"] for o in q["options"]] == ["english", "urdu", "sindhi"]


def test_setup_answer_lands_both_fields_and_finishes(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "academy_ustad")
    r2 = ob.answer(
        db_session,
        "inst-ob",
        "setup",
        {"medium": "urdu", "school_name": "Iqra Academy"},
    )
    assert r2["done"] is True
    assert r2["profile"]["medium"] == "urdu"
    assert r2["profile"]["school_name"] == "Iqra Academy"
    assert r2["profile"]["onboarding"]["done"] is True


def test_setup_both_blank_advances_without_junk(db_session, mirror_only):
    """The mandate: 'Default Medium & School Name (Optional)' — a blank
    blank answer is an honest advance, never junk in the profile."""
    ob.answer(db_session, "inst-ob", "who", "student")
    r2 = ob.answer(db_session, "inst-ob", "setup", {"medium": "", "school_name": ""})
    assert r2["done"] is True
    assert not r2["profile"].get("medium")
    assert not r2["profile"].get("school_name")
    # and the ledger recorded the step — the wizard never re-asks it
    assert "setup" in (r2["profile"].get("onboarding") or {}).get("answered", [])


def test_setup_junk_medium_is_ignored_not_stored(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    r2 = ob.answer(
        db_session,
        "inst-ob",
        "setup",
        {"medium": "klingon", "school_name": "  City School  "},
    )
    assert r2["done"] is True
    assert not r2["profile"].get("medium")  # junk never becomes memory
    assert r2["profile"]["school_name"] == "City School"  # trimmed clean


def test_turn_learned_facts_can_never_reopen_mid_walk(db_session, mirror_only):
    """THE "SAWAL 5/7" BUG IS DEAD: pre-learned facts (a school name an
    intake taught) can shorten the walk, but the step math can only ever
    read 1/2 or 2/2 — and a profile whose two facts are already known is
    simply done, never ambushed mid-tree."""
    profile = tm.apply_onboarding(
        db_session,
        "inst-learned",
        {"school_name": "St. Patrick's", "medium": "english"},
        answered=None,
    )
    assert profile["school_name"] == "St. Patrick's"
    out = _st(db_session, "inst-learned")
    # school+medium learned → only `who` remains → step 1 of 2, never 5/7
    if not out["done"]:
        q = out["question"]
        assert q["step"] <= 2 and q["total"] == 2


# ---------------------------------------------------------------------------
# the honest exits — skip and the auto-done law
# ---------------------------------------------------------------------------

def test_skip_marks_done_and_status_stays_done(db_session, mirror_only):
    ob.skip(db_session, "inst-ob")
    out = _st(db_session)
    assert out["done"] is True and out["skipped"] is True and out["question"] is None
    # skip-once means skip: a re-open (no redo flag) stays closed
    out2 = _st(db_session)
    assert out2["done"] is True


def test_already_teaching_teacher_is_auto_done(db_session, mirror_only):
    """A teacher the turns already taught (class + subjects learned) never
    meets the wizard — first onboarding means first."""
    tm.apply_onboarding(
        db_session,
        "inst-working",
        {"class_level": "matric", "subjects": ["Biology"]},
        answered=None,
    )
    assert _st(db_session, "inst-working")["done"] is True


def test_blank_single_answer_is_ignored_not_stored(db_session, mirror_only):
    out = ob.answer(db_session, "inst-ob", "who", "")
    assert out["question"]["id"] == "who"  # re-asked honestly
    profile = out["profile"]
    assert not profile.get("role")


def test_unknown_question_id_returns_current_status(db_session, mirror_only):
    out = ob.answer(db_session, "inst-ob", "vanished_node", "x")
    q = out["question"]
    assert q is None or q["id"] in ("who", "setup")


# ---------------------------------------------------------------------------
# the back door — < Wapas on step 2
# ---------------------------------------------------------------------------

def test_back_from_setup_reopens_the_who_cards(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "home_tutor")
    out = ob.back(db_session, "inst-ob")
    assert out["done"] is False
    q = out["question"]
    assert q["id"] == "who"
    assert q["step"] == 1
    profile = out["profile"]
    assert not profile.get("role")  # the answer unwrite


def test_back_on_fresh_profile_changes_nothing(db_session, mirror_only):
    out = ob.back(db_session, "inst-ob")
    q = out["question"]
    assert q is None or q["id"] == "who"


def test_full_two_step_walk_then_restart_keeps_learned(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "setup", {"medium": "sindhi", "school_name": "GBHS City"})
    profile = tm.restart_onboarding(db_session, "inst-ob")
    # the two wizard facts clear; the LEARNED school stays (a redo, not a wipe)
    assert profile["role"] == ""
    assert profile["school_name"] == "GBHS City"
    out = _st(db_session)
    assert out["done"] is False and out["question"]["id"] == "who"


# ---------------------------------------------------------------------------
# the write-through — the digest rides every future turn
# ---------------------------------------------------------------------------

def test_digest_carries_role_medium_school(db_session, mirror_only):
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "setup", {"medium": "sindhi", "school_name": "GBHS City"})
    digest = tm.digest(db_session, "inst-ob")
    assert "Role: School Teacher" in digest
    assert "Medium of instruction: Sindhi" in digest
    assert "School: GBHS City" in digest


def test_digest_says_current_message_wins(db_session, mirror_only):
    """THE STALE-MEMORY LAW (Chunk A): the digest must TELL the model that
    the teacher's current message beats the standing defaults — an explicit
    'Biology 2026' can never be overridden by a stale 'Com' persona."""
    ob.answer(db_session, "inst-ob", "who", "school_teacher")
    ob.answer(db_session, "inst-ob", "setup", {"medium": "english", "school_name": ""})
    digest = tm.digest(db_session, "inst-ob")
    assert "CURRENT message ALWAYS wins" in digest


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

def test_api_roundtrip_status_answer_setup_done(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api"}
        st = client.get("/api/onboarding/status", headers=headers)
        assert st.status_code == 200
        body = st.json()
        assert body["done"] is False
        assert body["question"]["id"] == "who"
        assert body["question"]["step"] == 1 and body["question"]["total"] == 2

        a1 = client.post(
            "/api/onboarding/answer",
            json={"question_id": "who", "value": "home_tutor"},
            headers=headers,
        )
        assert a1.status_code == 200
        a1b = a1.json()
        assert a1b["saved"] is True
        assert a1b["question"]["id"] == "setup"  # the one and only step 2
        assert a1b["question"]["step"] == 2
        assert a1b["profile"]["role"] == "home_tutor"

        a2 = client.post(
            "/api/onboarding/answer",
            json={"question_id": "setup", "value": {"medium": "sindhi", "school_name": "GBHS"}},
            headers=headers,
        )
        assert a2.status_code == 200
        a2b = a2.json()
        assert a2b["done"] is True
        assert a2b["profile"]["medium"] == "sindhi"

        st2 = client.get("/api/onboarding/status", headers=headers)
        assert st2.json()["done"] is True and st2.json()["question"] is None
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_api_skip_door(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api2"}
        sk = client.post("/api/onboarding/skip", headers=headers)
        assert sk.status_code == 200 and sk.json()["done"] is True
        st = client.get("/api/onboarding/status", headers=headers)
        assert st.json()["done"] is True and st.json()["question"] is None
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_api_restart_door(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api3"}
        client.post(
            "/api/onboarding/answer",
            json={"question_id": "who", "value": "school_teacher"},
            headers=headers,
        )
        rs = client.post("/api/onboarding/restart", headers=headers)
        assert rs.status_code == 200
        body = rs.json()
        assert body["done"] is False
        assert body["question"]["id"] == "who"
        assert body["profile"]["role"] == ""
    finally:
        app.dependency_overrides.pop(get_db, None)


def test_api_back_door_from_setup(db_session, mirror_only):
    app.dependency_overrides[get_db] = lambda: db_session
    try:
        client = TestClient(app)
        headers = {"x-institution-id": "inst-api4"}
        client.post(
            "/api/onboarding/answer",
            json={"question_id": "who", "value": "student"},
            headers=headers,
        )
        bk = client.post("/api/onboarding/back", headers=headers)
        assert bk.status_code == 200
        body = bk.json()
        assert body["done"] is False
        assert body["question"]["id"] == "who"
        assert not body["profile"].get("role")
    finally:
        app.dependency_overrides.pop(get_db, None)
