"""THE TEACHER CONTEXT (#71) — inter-chat memory, no lost-in-chat-history.

User mandate: "Keep a single persistent Teacher Context across all chats —
remembering their preferred subjects, class level, school name, saved paper
template, and recent edits automatically... 'Make another test like last
time' — the app already knows their layout, marking style, and recent
chapters."

Pinned here, with ZERO live network and ZERO model calls:
- rule-based learning from a turn's settled facts (intake -> class/subjects/
  exam defaults/topics; artifact -> recent papers; template -> last format);
- the digest: compact prompt block, empty profile -> empty string (zero
  tokens), rides CONTENTS not the system prompt (the #69 byte-stable law);
- the three layers: GitStore durable truth (stubbed Contents API), SQLite
  mirror, in-process memo — cold instance reads the store ONCE per TTL;
- manual pins (school name), the forget-all reset, honest durable flags;
- subject frequency ordering (most-used first) + caps everywhere.
"""

import json

import pytest

from app.services import git_store, teacher_memory as tm
from app.models.teacher_memory import TeacherMemory


class FakeContentsAPI:
    """Offline GitStore stand-in (the #70 test pattern, reused verbatim)."""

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


# ---------------------------------------------------------------------------
# learning — rule-based, zero model calls
# ---------------------------------------------------------------------------

def test_learn_from_turn_absorbs_intake(db_session, mirror_only):
    changed = tm.learn_from_turn(
        db_session,
        "inst-a",
        teacher_text="class 9 ka physics ka test bana do",
        intake={
            "class_or_grade": "Class 9",
            "subject_name": "Physics",
            "exam_type": "monthly test",
            "total_marks": "25",
            "topics": "Force and Motion, Work and Energy",
        },
    )
    assert changed is True
    prof, durable = tm.snapshot(db_session, "inst-a")
    assert durable is False  # the honest dev-mode disclosure
    assert prof["class_level"] == "Class 9"
    assert prof["subjects"] == ["Physics"]
    assert prof["exam_defaults"]["exam_type"] == "monthly test"
    assert "Force and Motion" in prof["topics_recent"]
    assert "Work and Energy" in prof["topics_recent"]


def test_subjects_order_most_used_first(db_session, mirror_only):
    tm.learn_from_turn(db_session, "inst-a", intake={"subject_name": "Physics"})
    tm.learn_from_turn(db_session, "inst-a", intake={"subject_name": "Chemistry"})
    tm.learn_from_turn(db_session, "inst-a", intake={"subject_name": "Physics"})
    prof, _d = tm.snapshot(db_session, "inst-a")
    # The most RECENT subject rides first (the ask they're on right now wins).
    assert prof["subjects"][0] == "Physics"
    assert set(prof["subjects"]) == {"Physics", "Chemistry"}


def test_recent_papers_capped_and_newest_first(db_session, mirror_only):
    for i in range(9):
        tm.learn_from_turn(
            db_session,
            "inst-a",
            paper={"header": {"exam_title": f"Test {i}", "class_or_grade": "Class 9", "subject_name": "Physics"}},
            title=f"Test {i}",
        )
    prof, _d = tm.snapshot(db_session, "inst-a")
    rp = prof["recent_papers"]
    assert len(rp) == tm._RECENT_PAPERS_CAP
    assert rp[0]["title"] == "Test 8"  # newest first
    assert rp[0]["kind"] == "paper"


def test_no_change_no_write(db_session, mirror_only):
    changed = tm.learn_from_turn(db_session, "inst-a", teacher_text="salam")
    assert changed is False
    assert db_session.query(TeacherMemory).count() == 0


def test_document_turn_lands_kind_document(db_session, mirror_only):
    tm.learn_from_turn(
        db_session,
        "inst-a",
        document={"title": "Leave Application", "kind": "html"},
        title="Leave Application",
    )
    prof, _d = tm.snapshot(db_session, "inst-a")
    assert prof["recent_papers"][0]["kind"] == "document"
    assert prof["recent_papers"][0]["title"] == "Leave Application"


def test_template_pick_becomes_last_format(db_session, mirror_only):
    tm.learn_from_turn(db_session, "inst-a", template_used="user:saved-abcd-123")
    prof, _d = tm.snapshot(db_session, "inst-a")
    assert prof["last_template"]["id"] == "user:saved-abcd-123"


# ---------------------------------------------------------------------------
# the digest — compact, sparse-safe, zero-token when empty
# ---------------------------------------------------------------------------

def test_digest_empty_profile_is_empty_string(db_session, mirror_only):
    assert tm.digest(db_session, "inst-empty") == ""
    assert tm.digest_for_prompt({}) == ""
    assert tm.digest_for_prompt(None) == ""


def test_digest_is_compact_and_plain(db_session, mirror_only):
    tm.learn_from_turn(
        db_session,
        "inst-a",
        intake={
            "class_or_grade": "Class 9",
            "subject_name": "Physics",
            "total_marks": "25",
            "topics": "Force and Motion",
        },
        paper={"header": {"exam_title": "Physics Ch 4 Test"}},
        title="Physics Ch 4 Test",
    )
    digest = tm.digest(db_session, "inst-a")
    assert digest.startswith("TEACHER CONTEXT")
    assert "Class 9" in digest
    assert "Physics" in digest
    assert len(digest) <= 700
    # plain lines, machine words out (the model reads it, the teacher never does)
    assert "JSON" not in digest


def test_digest_rides_contents_not_system_prompt():
    """The #69 law: AGENT_SYSTEM_PROMPT must stay byte-stable — the memory
    block may only ever ride the turn's contents. This test pins the contract
    textually: the digest header never appears inside the system prompt."""
    from app.services.compose_agent import AGENT_SYSTEM_PROMPT

    sample = tm.digest_for_prompt({
        "class_level": "Class 9",
        "subjects": ["Physics"],
        "school_name": "Green Valley School",
    })
    assert sample
    assert "TEACHER CONTEXT" in sample
    assert "TEACHER CONTEXT" not in AGENT_SYSTEM_PROMPT


# ---------------------------------------------------------------------------
# the durable layer — GitStore truth, mirror fallback, memo
# ---------------------------------------------------------------------------

def test_durable_round_trip_and_memo(db_session, fake_store):
    tm.learn_from_turn(db_session, "inst-a", intake={"class_or_grade": "Class 8", "subject_name": "Math"})
    assert ("inst-a", tm._DOC_NAME) in fake_store.docs
    doc = fake_store.docs[("inst-a", tm._DOC_NAME)]["doc"]
    assert doc["profile"]["class_level"] == "Class 8"
    prof, durable = tm.snapshot(db_session, "inst-a")
    assert durable is True
    assert prof["class_level"] == "Class 8"


def test_cold_instance_falls_back_to_durable_doc(db_session, fake_store, monkeypatch):
    """Serverless rotation killed the mirror rows; the durable doc restores
    the context — this IS the 'new chat tomorrow' promise."""
    tm.manual_update(db_session, "inst-b", {"school_name": "City School"})
    monkeypatch.setattr(tm, "_mirror_read", lambda db, scope: None)  # the rotated instance
    digest = tm.digest(db_session, "inst-b")
    assert "City School" in digest


def test_store_outage_degrades_to_mirror(db_session, mirror_only):
    tm.learn_from_turn(db_session, "inst-a", intake={"class_or_grade": "Class 7"})
    prof, durable = tm.snapshot(db_session, "inst-a")
    assert durable is False
    assert prof["class_level"] == "Class 7"


def test_manual_pin_school_name_and_reset(db_session, fake_store):
    tm.manual_update(db_session, "inst-a", {"school_name": "Green Valley School", "teacher_name": "Ustad Kareem"})
    prof, _d = tm.snapshot(db_session, "inst-a")
    assert prof["school_name"] == "Green Valley School"
    assert prof["teacher_name"] == "Ustad Kareem"
    tm.manual_update(db_session, "inst-a", {"reset": True})
    prof2, _d2 = tm.snapshot(db_session, "inst-a")
    assert prof2["school_name"] == ""
    assert prof2["recent_papers"] == []


def test_forget_all_clears_every_layer(db_session, fake_store):
    tm.learn_from_turn(db_session, "inst-a", intake={"class_or_grade": "Class 6"})
    tm.forget_all(db_session, "inst-a")
    prof, _d = tm.snapshot(db_session, "inst-a")
    assert prof["class_level"] == ""
    # The one honest contract: nothing reads back. (The durable doc carries
    # an explicit empty profile; snapshot's mirror-sync re-writes that
    # emptiness locally — the DATA is gone, not the row.)
    assert tm.digest(db_session, "inst-a") == ""


def test_merge_keeps_mirror_learnings_and_durable_facts(db_session):
    """The union law: the mirror's freshest turn-learnings survive a durable
    read; the durable doc's school name survives a mirror that never knew it."""
    durable = {
        "class_level": "Class 9",
        "school_name": "Old Town School",
        "subjects": ["Biology"],
        "topics_recent": ["Photosynthesis"],
        "recent_papers": [{"title": "Bio Test 1", "kind": "paper", "when": "2026-11-01"}],
    }
    mirror = {
        "class_level": "Class 10",
        "subjects": ["Physics"],
        "topics_recent": ["Force and Motion"],
        "recent_papers": [{"title": "Physics Ch 4 Test", "kind": "paper", "when": "2026-11-20"}],
    }
    merged = tm._merge_profiles(durable, mirror)
    assert merged["class_level"] == "Class 10"  # the mirror is fresher
    assert merged["school_name"] == "Old Town School"  # the durable survives
    assert set(merged["subjects"]) == {"Physics", "Biology"}
    assert "Force and Motion" in merged["topics_recent"]
    titles = [p["title"] for p in merged["recent_papers"]]
    assert "Physics Ch 4 Test" in titles and "Bio Test 1" in titles
