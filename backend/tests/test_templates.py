"""P1 — saved templates + format copier (the durable store ships).

Mirror-only CRUD (dev mode), scope separation, use-counter bumps, the
GitStore durable path (stubbed Contents API, offline), honest `durable`
disclosure, and the format detector's rule fallback + coercion bounds.
"""
import json

import pytest

from app.services import git_store, template_store
from app.services.format_copier import _coerce_summary, _rules_fallback, detect_format


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

class FakeContentsAPI:
    """An offline stand-in for the GitHub Contents API: per-scope JSON docs
    with sha bookkeeping. mutate_doc/read_doc/write_doc get monkeypatched to
    these methods, so the durable path is exercised end-to-end without a
    network call."""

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
        new_sha = f"sha-{len(self.docs)}-{(scope, name) != None}"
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
    """GitStore enabled with an in-memory Contents API."""
    fake = FakeContentsAPI()
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "tok_test")
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_REPO", "owner/repo")
    monkeypatch.setattr(git_store, "read_doc", fake.read_doc)
    monkeypatch.setattr(git_store, "write_doc", fake.write_doc)
    monkeypatch.setattr(git_store, "mutate_doc", fake.mutate_doc)
    monkeypatch.setattr(git_store, "enabled", lambda: True)
    return fake


@pytest.fixture
def mirror_only(monkeypatch):
    """No store token — the honest dev/test degradation."""
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "")
    monkeypatch.setattr(git_store, "enabled", lambda: False)


# ---------------------------------------------------------------------------
# mirror-only CRUD (durable=False everywhere, disclosed honestly)
# ---------------------------------------------------------------------------

def test_crud_mirror_only(db_session, mirror_only):
    rec, durable = template_store.create_template(
        db_session, "inst-a",
        {"name": "Class 5 Sindhi Monthly", "kind": "paper", "sections_json": [{"title": "Section A"}]},
    )
    assert durable is False
    assert rec["kind"] == "paper"
    assert rec["sections_json"] == [{"title": "Section A"}]

    recs, durable = template_store.list_templates(db_session, "inst-a")
    assert durable is False and len(recs) == 1

    out = template_store.update_template(db_session, "inst-a", rec["id"], {"name": "Renamed"})
    assert out is not None and out[0]["name"] == "Renamed"

    used = template_store.mark_used(db_session, "inst-a", rec["id"])
    assert used is not None and used[0]["use_count"] == 1 and used[0]["last_used_at"]

    assert template_store.delete_template(db_session, "inst-a", rec["id"]) is True
    assert template_store.list_templates(db_session, "inst-a")[0] == []


def test_scopes_are_separate(db_session, mirror_only):
    template_store.create_template(db_session, "inst-a", {"name": "A's paper"})
    recs_b, _ = template_store.list_templates(db_session, "inst-b")
    assert recs_b == []


def test_kind_filter(db_session, mirror_only):
    template_store.create_template(db_session, "inst-a", {"name": "Paper one", "kind": "paper"})
    template_store.create_template(db_session, "inst-a", {"name": "Letter one", "kind": "document"})
    papers, _ = template_store.list_templates(db_session, "inst-a", kind="paper")
    assert len(papers) == 1 and papers[0]["name"] == "Paper one"


# ---------------------------------------------------------------------------
# the durable path (GitStore stubbed, offline)
# ---------------------------------------------------------------------------

def test_durable_create_and_list(db_session, fake_store):
    rec, durable = template_store.create_template(
        db_session, "inst-a", {"name": "Durable paper", "source": "copied", "source_batch_id": "b1"}
    )
    assert durable is True
    doc, _sha = fake_store.read_doc("inst-a", "templates")
    assert doc is not None and len(doc["templates"]) == 1
    assert doc["templates"][0]["source"] == "copied"

    recs, durable = template_store.list_templates(db_session, "inst-a")
    assert durable is True and len(recs) == 1
    # the mirror was resynced from the durable doc
    row = db_session.query(template_store.SavedTemplate).filter_by(id=rec["id"]).first()
    assert row is not None and row.source == "copied"


def test_durable_use_bumps_and_deletes(db_session, fake_store):
    rec, _ = template_store.create_template(db_session, "inst-a", {"name": "Paper"})
    used, durable = template_store.mark_used(db_session, "inst-a", rec["id"])
    assert durable is True and used["use_count"] == 1
    doc, _ = fake_store.read_doc("inst-a", "templates")
    assert doc["templates"][0]["use_count"] == 1 and doc["templates"][0]["last_used_at"]

    assert template_store.delete_template(db_session, "inst-a", rec["id"]) is True
    doc, _ = fake_store.read_doc("inst-a", "templates")
    assert doc["templates"] == []


def test_durable_failure_falls_back_to_mirror(db_session, monkeypatch):
    """Store unreachable: the write still lands locally and says so —
    never a silent promise of durability."""
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "tok")
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_REPO", "owner/repo")
    monkeypatch.setattr(git_store, "enabled", lambda: True)

    def boom(*a, **k):
        raise git_store.GitStoreError("network down")

    monkeypatch.setattr(git_store, "mutate_doc", boom)
    monkeypatch.setattr(git_store, "read_doc", boom)
    rec, durable = template_store.create_template(db_session, "inst-a", {"name": "Offline save"})
    assert durable is False
    recs, durable = template_store.list_templates(db_session, "inst-a")
    # list falls back to the mirror and discloses the degradation too
    assert durable is False and len(recs) == 1


def test_store_off_durable_false(db_session, mirror_only):
    rec, durable = template_store.create_template(db_session, "inst-a", {"name": "Local"})
    assert durable is False and rec["id"]


# ---------------------------------------------------------------------------
# git_store internals
# ---------------------------------------------------------------------------

def test_store_path_sanitization():
    p = git_store._path("inst/../evil", "na me")
    assert p.startswith("store/") and p.endswith(".json")
    # store/<scope>/<name>.json — neither segment may carry traversal junk
    segs = p.split("/")
    assert len(segs) == 3 and segs[2] == "na-me.json"
    assert ".." not in segs[1] and "/" not in segs[1] and " " not in segs[1]
    assert git_store._path(None, None) == "store/solo/doc.json"


def test_enabled_requires_token_and_repo(monkeypatch):
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "")
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_REPO", "owner/repo")
    assert git_store.enabled() is False
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "tok")
    assert git_store.enabled() is True


# ---------------------------------------------------------------------------
# the format copier
# ---------------------------------------------------------------------------

SAMPLE_OCR = """Sindh Board Examination
Annual Examination 2026
Class: X  Subject: Physics  Time: 2 Hours  Total Marks: 75
SECTION - A (Multiple Choice Questions)  Marks: 20
Q.1  Choose the correct answer:
SECTION - B (Short Questions)  Marks: 30
Q.2  Write short answers to any five questions.
SECTION - C (Detailed Questions)  Marks: 25
Q.3  Answer in detail.
"""


def test_rules_fallback_finds_sections_and_marks():
    out = _rules_fallback(SAMPLE_OCR)
    assert out["engine"] == "rules"
    assert out["kind"] == "paper"
    assert len(out["sections"]) == 3
    assert out["sections"][0]["title"].startswith("Section A")
    assert out["header"].get("total_marks_hint") == "75"
    assert out["confidence"] < 0.5


def test_rules_fallback_empty_text():
    out = _rules_fallback("")
    assert out["kind"] == "unknown" and out["confidence"] == 0.0


def test_coercion_bounds_junk():
    out = _coerce_summary({
        "name_suggestion": "x" * 500,
        "kind": "banana",
        "header": "not-a-dict",
        "sections": "nope",
        "base_html": "<html>" + "a" * 200_000,
        "confidence": "high",
        "notes_roman_urdu": "y" * 900,
    })
    assert out["kind"] == "paper"  # junk kind -> safe default
    assert out["header"] == {} and out["sections"] == []
    assert out["confidence"] == 0.5
    assert len(out["base_html"]) <= 120_000
    assert len(out["name_suggestion"]) <= 80
    assert len(out["notes_roman_urdu"]) <= 220


def test_detect_without_input_raises():
    class _T:
        pass

    with pytest.raises(ValueError):
        detect_format(None, _T, None, image_data_url=None, text=None)


# ---------------------------------------------------------------------------
# THE GUARANTEED DESIGN (#77): a saved format always carries a real design —
# the builder, the coercion fallback, and the list-time heal.
# ---------------------------------------------------------------------------

def test_summary_to_base_html_builds_usable_skeleton():
    from app.services.format_copier import summary_to_base_html

    summary = {
        "name_suggestion": "Class 6 Science Paper",
        "kind": "paper",
        "header": {"exam_title_format": "Class 6 Science Paper", "date_line": "Date: ____", "columns_layout": None},
        "fonts": {"title_pt": 22},
        "sections": [
            {"title": "Section A", "instructions": "Choose the correct answer", "marks_hint": "20"},
            {"title": "Section B", "instructions": None, "marks_hint": None},
        ],
        "styling": {"columns": 1, "marks_column": True},
    }
    html = summary_to_base_html(summary)
    assert html.startswith("<!DOCTYPE html>")
    assert "<html" in html and "</html>" in html and "<style>" in html
    assert "Class 6 Science Paper" in html
    assert "Section A" in html and "Section B" in html
    assert "20" in html  # the marks hint chip
    assert "210mm" in html  # the A4 page box
    assert len(html) < 120_000


def test_summary_to_base_html_escapes_and_survives_junk():
    from app.services.format_copier import summary_to_base_html

    html = summary_to_base_html({
        "name_suggestion": "<script>alert(1)</script>",
        "kind": "banana",
        "header": {"exam_title_format": "<img src=x onerror=alert(2)>"},
        "sections": "not-a-list",
        "styling": None,
    })
    assert "<script>alert(1)</script>" not in html
    assert "<img src=x" not in html
    assert "&lt;img src=x" in html  # the detected title escapes, never executes
    assert "Section A" in html  # junk sections fall back to the safe default


def test_rules_fallback_now_carries_a_design():
    out = _rules_fallback(SAMPLE_OCR)
    assert out["kind"] == "paper"
    assert out["base_html"] and out["base_html"].strip().startswith("<!DOCTYPE html>")
    assert "Section A" in out["base_html"]  # the OCR's own section titles


def test_coercion_builds_design_when_model_loses_skeleton():
    out = _coerce_summary({
        "name_suggestion": "Leave Application",
        "kind": "document",
        "header": {"exam_title_format": "Leave Application"},
        "sections": [],
        "base_html": None,
    })
    assert out["base_html"], "a summary-only save must never leave detection"
    assert "Leave Application" in out["base_html"]


def test_detect_photo_read_gets_built_design(monkeypatch):
    """The photo path's explicit old bug: `base_html = None` — now the build.
    A model read that lands a summary but loses the skeleton still leaves
    detection with a real, usable design."""
    import json as _json

    from app.services import format_copier

    summary_body = {
        "name_suggestion": "Photo Copied Paper",
        "kind": "paper",
        "header": {"exam_title_format": "Photo Copied Paper"},
        "sections": [{"title": "Section A", "marks_hint": "10"}],
        "styling": {"columns": 1},
        "base_html": None,  # the model skipped the skeleton
        "confidence": 0.8,
        "notes_roman_urdu": "test",
    }

    class _FakeTypes:
        class Part:
            @staticmethod
            def from_bytes(data=None, mime_type=None):
                return object()

            @staticmethod
            def from_text(text=None):
                return object()

        class Content:
            def __init__(self, role=None, parts=None):
                pass

        class GenerateContentConfig:
            def __init__(self, **kw):
                pass

    class _FakeModels:
        def generate_content(self, model=None, contents=None, config=None):
            return type(
                "R", (), {"text": _json.dumps(summary_body)}
            )()

    class _FakeClient:
        models = _FakeModels()

    summary = format_copier.detect_format(
        lambda *a, **kw: _FakeClient(), _FakeTypes, lambda builder, call: call(builder()),
        image_data_url="data:image/png;base64,aGVsbG8=",
    )
    assert summary["engine"] == "model"
    assert summary["base_html"], "photo detect never ships a designless summary"
    assert "Photo Copied Paper" in summary["base_html"]
    assert "Section A" in summary["base_html"]


def test_list_heals_summary_only_records(db_session, mirror_only):
    """The user's broken save (base_html null) heals on list — served AND
    persisted — so the door's Use enables and the picker can lead with it."""
    rec, _durable = template_store.create_template(
        db_session,
        "inst-heal",
        {
            "name": "Old Broken Save",
            "kind": "paper",
            "header_json": {"exam_title_format": "Old Broken Save"},
            "sections_json": [{"title": "Section A", "marks_hint": "20"}],
            "styling_json": {},
            "base_html": None,  # the old bug's dead record
            "source": "copied",
        },
    )
    assert rec["base_html"] is None  # create does not invent history
    recs, _d = template_store.list_templates(db_session, "inst-heal")
    healed = next(r for r in recs if r["id"] == rec["id"])
    assert healed["base_html"], "the list must heal a summary-only record"
    assert "Old Broken Save" in healed["base_html"]
    # the heal PERSISTS: a second list serves the stored design
    recs2, _d2 = template_store.list_templates(db_session, "inst-heal")
    assert next(r for r in recs2 if r["id"] == rec["id"])["base_html"] == healed["base_html"]


def test_heal_leaves_records_with_a_design_alone(db_session, mirror_only):
    rec, _ = template_store.create_template(
        db_session,
        "inst-keep",
        {
            "name": "Has Design",
            "kind": "paper",
            "header_json": {},
            "sections_json": [{"title": "Section A"}],
            "styling_json": {},
            "base_html": "<html><body>my own design</body></html>",
            "source": "copied",
        },
    )
    recs, _d = template_store.list_templates(db_session, "inst-keep")
    kept = next(r for r in recs if r["id"] == rec["id"])
    assert kept["base_html"] == "<html><body>my own design</body></html>"
