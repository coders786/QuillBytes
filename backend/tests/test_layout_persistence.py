import json
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.api.compose import get_current_institution_id, get_db
from tests.test_compose import GOOD_PAPER
from app.services import compose_agent as ca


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


def test_layout_persists_through_the_router(api, monkeypatch):
    class _FakeResponse:
        def __init__(self, calls, text):
            self.function_calls = calls
            self.text = text

    class _FakeCallLike:
        def __init__(self, name, args=None):
            self.name = name
            self.args = args or {}

    steps = [
        # turn 2: essentials + compose, then a no-call continuation to close it
        {"calls": [{"name": "save_intake", "args": {"fields": {"class_or_grade": "Class 10", "subject_name": "Sindhi", "total_marks": "75", "question_style": "MCQs", "question_count": "20"}}},
                   {"name": "compose_paper", "args": {}}], "text": "tayyar"},
        {"text": "aur kuch?"},
        # turn 3: the orchestrator delegates the layout task to the worker
        {"calls": [{"name": "set_layout", "args": {"line_spacing": "relaxed"}}], "text": "kar diya"},
        {"text": "ho gaya"},
        # turn 4: the lite model answers a follow-up by RE-COMPOSING (found
        # live in production: the chip said "Paper composed" while the
        # teacher's look choices died) — the fresh paper must keep the layout
        {"calls": [{"name": "compose_paper", "args": {}}], "text": ""},
        {"text": "again done"},
    ]

    def _fake_rotating(builder, fn):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None):
        step = steps.pop(0) if steps else {"text": "ok"}
        return _FakeResponse(
            calls=[_FakeCallLike(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca, "_structured_compose_call", lambda *a, **k: json.loads(json.dumps(GOOD_PAPER)))
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k"])

    r = api.post("/api/compose", json={"mode": "instant", "text": "hello"})
    assert r.status_code == 201, r.text
    sid = r.json()["id"]

    r2 = api.post(f"/api/compose/{sid}/messages", json={"text": "Class 10 Sindhi 75 marks 20 MCQs bana do"})
    assert r2.status_code == 200, r2.text
    assert r2.json()["paper"] is not None

    r3 = api.post(f"/api/compose/{sid}/messages", json={"text": "lines ka faasla barha do"})
    assert r3.status_code == 200, r3.text
    body3 = r3.json()
    meta3 = (body3["messages"][-1].get("meta") or {})
    evs = [(e["type"], e.get("changed")) for e in (meta3.get("tool_events") or [])]
    # the worker's REAL event, and the turn response carries the layout
    assert ("layout_changed", {"line_spacing": "relaxed"}) in evs
    assert (body3.get("paper") or {}).get("layout", {}).get("line_spacing") == "relaxed"

    # THE REGRESSION (found live in production): a reload must see the layout
    # too — SQLAlchemy silently skipped the UPDATE while the worker mutated
    # the session's loaded dict in place (identity-equal committed state).
    r4 = api.get(f"/api/compose/{sid}")
    stored = (r4.json().get("paper") or {}).get("layout") or {}
    assert stored.get("line_spacing") == "relaxed", f"layout lost on reload: {stored}"

    # LOOK SURVIVES RECOMPOSE (found live in production, turn 2 of the
    # screenshots): a later compose_paper must not wipe the layout — the
    # session's look choices ride onto the regenerated paper and persist.
    r5 = api.post(f"/api/compose/{sid}/messages", json={"text": "aik dafa phir bana do"})
    assert r5.status_code == 200, r5.text
    body5 = r5.json()
    assert (body5.get("paper") or {}).get("layout", {}).get("line_spacing") == "relaxed"
    r6 = api.get(f"/api/compose/{sid}")
    stored6 = (r6.json().get("paper") or {}).get("layout") or {}
    assert stored6.get("line_spacing") == "relaxed", f"layout lost on recompose reload: {stored6}"
