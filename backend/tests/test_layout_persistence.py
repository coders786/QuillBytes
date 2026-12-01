"""Layout/artifact persistence through the router — THE A4 ARTIFACT ERA.

The regression this file guards (found live in production on the layout
worker): a worker mutated the session's loaded dict in place, SQLAlchemy saw
an identity-equal object and silently SKIPPED the UPDATE, and the teacher's
look choices vanished on reload. The discipline that fixes it: every landed
mutation REPLACES the stored slot with a deep copy.

The de-skilled architecture keeps the same contract for the A4 artifact:
- an author turn REPLACES document_json with the new versioned state,
- a reload sees the landed version,
- select_version's chip tap persists,
- the vision QA auto-fix persists as a new version.
"""

import json
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.api.compose import get_current_institution_id, get_db
from app.services import compose_agent as ca
from app.services import document_architect as arch
from tests.test_compose_agent import GOOD_HTML


@pytest.fixture()
def api(db_session):
    def _override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_current_institution_id] = lambda: "inst-repro"
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_current_institution_id, None)


class _FakeResponse:
    def __init__(self, calls, text):
        self.function_calls = calls
        self.text = text


class _FakeCallLike:
    def __init__(self, name, args=None):
        self.name = name
        self.args = args or {}


def _script_agent(monkeypatch, steps, author_html=GOOD_HTML):
    def _fake_rotating(builder, fn, pass_key=False):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None, thinking_level="medium", on_token=None, cached_name=None, on_thought=None, has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        step = steps.pop(0) if steps else {"text": "ok"}
        return _FakeResponse(
            calls=[_FakeCallLike(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    def _fake_author(client, types, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        return author_html

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k"])


def test_document_persists_through_the_router(api, monkeypatch):
    """THE PERSISTENCE REGRESSION GUARD: the author turn lands the artifact;
    a RELOAD must see it (SQLAlchemy silently skipping the UPDATE is the
    exact bug class the layout worker hit in production)."""
    steps = [
        # turn 2: the author call — #99's FAST LANDING ends the turn at the
        # landing, so each turn consumes exactly ONE scripted step
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "a letter"}}],
         "text": ""},
        # turn 3: an edit lands version 2 (the same one-step shape)
        {"calls": [{"name": "author_document",
                    "args": {"operation": "edit", "instruction": "tone softer",
                             "doc_id": "doc_1"}}],
         "text": ""},
        {"text": "ho gaya"},
    ]
    v2 = GOOD_HTML.replace("Respected Sir,", "Respected Sir (v2),")
    seen_ops = []

    def _fake_rotating(builder, fn, pass_key=False):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None, thinking_level="medium", on_token=None, cached_name=None, on_thought=None, has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        step = steps.pop(0) if steps else {"text": "ok"}
        return _FakeResponse(
            calls=[_FakeCallLike(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    def _fake_author(client, types, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        seen_ops.append(operation)
        return v2 if current_html else GOOD_HTML

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k"])

    r = api.post("/api/compose", json={"mode": "instant", "text": "hello"})
    assert r.status_code == 201, r.text
    sid = r.json()["id"]

    r2 = api.post(
        f"/api/compose/{sid}/messages",
        json={"text": "aik letter bana do", "template": "tpl_letter_official"},
    )
    assert r2.status_code == 200, r2.text
    body2 = r2.json()
    assert (body2.get("document") or {}).get("current") == 1

    r3 = api.post(
        f"/api/compose/{sid}/messages",
        json={"text": "tone thora naram kar do"},
    )
    assert r3.status_code == 200, r3.text
    body3 = r3.json()
    meta3 = (body3["messages"][-1].get("meta") or {})
    evs = [e["type"] for e in (meta3.get("tool_events") or [])]
    assert "document_edited" in evs
    assert (body3.get("document") or {}).get("current") == 2

    # THE REGRESSION: a reload must see version 2
    r4 = api.get(f"/api/compose/{sid}")
    stored = r4.json().get("document") or {}
    assert stored.get("current") == 2, f"version lost on reload: {stored.get('current')}"
    assert "(v2)" in (stored.get("html") or "")
    assert seen_ops == ["create", "edit"]


def test_select_version_chip_persists(api, monkeypatch):
    """The version chips are REAL state: tapping v1 persists across reloads."""
    _script_agent(monkeypatch, [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "letter"}}],
         "text": ""},
        {"text": "ok"},
    ])
    r = api.post("/api/compose", json={"mode": "instant", "text": "hello"})
    sid = r.json()["id"]
    api.post(f"/api/compose/{sid}/messages", json={"text": "letter bana do"})

    r2 = api.post(f"/api/compose/{sid}/select_version", json={"version": 1})
    assert r2.status_code == 200, r2.text
    r3 = api.get(f"/api/compose/{sid}")
    assert (r3.json().get("document") or {}).get("current") == 1


def test_vision_qa_fix_persists_as_a_version(api, monkeypatch):
    """THE VISION LOOP'S persistence: the auto-fix lands as version 2 with
    origin vision_qa and survives a reload."""
    from app.ai.keys import BYOK_KEY_VAR

    BYOK_KEY_VAR.set("test-key")  # the vision-qa render probe resolves a real key first
    _script_agent(monkeypatch, [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "letter"}}],
         "text": ""},
        {"text": "ok"},
    ])
    r = api.post("/api/compose", json={"mode": "instant", "text": "hello"})
    sid = r.json()["id"]
    api.post(f"/api/compose/{sid}/messages", json={"text": "letter bana do"})

    healed = GOOD_HTML.replace("Leave Application", "Leave Application (healed)")
    monkeypatch.setattr(arch, "analyze_render", lambda *a, **k: {
        "verdict": "fix_needed",
        "issues": [{"page": 1, "problem": "text cut off"}],
        "fix_brief": "move the cut text",
    })
    monkeypatch.setattr(arch, "author_document", lambda *a, **k: healed)

    import base64 as _b
    shot = "data:image/png;base64," + _b.b64encode(b"png").decode()
    r2 = api.post(
        f"/api/compose/{sid}/vision-qa",
        json={"doc_id": "doc_1", "screenshots": [shot]},
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["verdict"] == "fixed"

    r3 = api.get(f"/api/compose/{sid}")
    stored = r3.json().get("document") or {}
    assert stored.get("current") == 2
    assert stored["versions"][-1]["origin"] == "vision_qa"
    assert "(healed)" in stored["html"]
