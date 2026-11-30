"""THE VISIBLE RETRY — the 2026-11-15 contract, pinned.

User mandate: "add a very curated and notified and better UI for re trying
when there is an odd status code returned but notify in the msg and outside
the website and every and each time the system received a code send a msg
and retry."

Pinned here:
- every odd status code (429/5xx) and transport death is ANNOUNCED as a
  {"type":"status","phase":"retry"} event BEFORE the next attempt,
- the dispatch heals (a flaky 503 does not kill the turn),
- hard truths (400/401/403/404/413/422) fail on the FIRST hit — no theater,
- the stream's error event carries the REAL upstream code,
- the reply text streams as {"type":"token"} events (the live answer),
- the author engine rides the same visible-retry contract.
"""

import json

import pytest

from app.services import compose_agent as ca
from app.services.dispatch import (
    DISPATCH_MAX_ATTEMPTS,
    emit_retry_event,
    is_retryable_status,
    run_with_visible_retry,
    upstream_status_code,
)


class _FakeStatusError(Exception):
    def __init__(self, code, message="boom"):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# the dispatch core
# ---------------------------------------------------------------------------

def test_flaky_503_is_announced_then_healed():
    """A transient 503: attempt 1 fails, the retry is ANNOUNCED, attempt 2
    lands. The announcement rides BEFORE the second call — never silent."""
    calls = {"n": 0}
    announcements = []

    def flaky():
        calls["n"] += 1
        if calls["n"] == 1:
            raise _FakeStatusError(503, "503 UNAVAILABLE — high demand")
        return "ok"

    out = run_with_visible_retry(
        flaky,
        announce=lambda code, nxt, mx: announcements.append((code, nxt, mx)),
        pause=lambda _s: None,
    )
    assert out == "ok"
    assert calls["n"] == 2
    assert announcements == [(503, 2, DISPATCH_MAX_ATTEMPTS)]


def test_persistent_429_exhausts_attempts_with_an_announcement_each_time():
    """Three announced attempts, then the truth raises — no silent give-up."""
    calls = {"n": 0}
    announcements = []

    def always_429():
        calls["n"] += 1
        raise _FakeStatusError(429, "429 RESOURCE_EXHAUSTED")

    with pytest.raises(_FakeStatusError):
        run_with_visible_retry(
            always_429,
            announce=lambda code, nxt, mx: announcements.append((code, nxt, mx)),
            pause=lambda _s: None,
        )
    assert calls["n"] == DISPATCH_MAX_ATTEMPTS
    assert [a[1] for a in announcements] == [2, 3]
    assert all(a[0] == 429 for a in announcements)


def test_hard_truths_fail_on_the_first_hit_without_theater():
    """400/401/413/422 raise immediately — a retry cannot help, so none is
    announced and no time is burned."""
    calls = {"n": 0}
    announcements = []

    def bad_request():
        calls["n"] += 1
        raise _FakeStatusError(400, "400 FAILED_PRECONDITION")

    with pytest.raises(_FakeStatusError):
        run_with_visible_retry(
            bad_request,
            announce=lambda code, nxt, mx: announcements.append((code, nxt, mx)),
            pause=lambda _s: None,
        )
    assert calls["n"] == 1
    assert announcements == []


def test_transport_death_is_retryable():
    """A timeout/connection drop carries no status — still worth a visible
    second attempt (is_retryable_status(None) is True)."""
    assert is_retryable_status(None) is True
    assert is_retryable_status(503) is True
    assert is_retryable_status(404) is False


def test_upstream_code_extraction():
    """The code comes from the exception's .code, then a bounded message
    scan (token counts never masquerade as a status)."""
    assert upstream_status_code(_FakeStatusError(429)) == 429
    assert upstream_status_code(Exception("503 UNAVAILABLE. high demand")) == 503
    assert upstream_status_code(Exception("deadline exceeded after 60000ms of 375000 tokens")) is None
    assert upstream_status_code(Exception("no code here")) is None


def test_emit_retry_event_shape():
    """The wire event the client's curated card renders from. THE CALM CARD
    (the 2026-12 round, "still not slowed"): a 429 card never reads like an
    instant re-fire — it says the ride is resting through the quota window
    first, with the attempt counter intact."""
    sink = []
    emit_retry_event(sink.append, "Gemini", 429, 2, 3)
    ev = sink[0]
    assert ev["type"] == "status"
    assert ev["phase"] == "retry"
    assert ev["status_code"] == 429
    assert ev["attempt"] == 2
    assert ev["max_attempts"] == 3
    assert "quota limit" in ev["message"] and "resting" in ev["message"]
    assert "2 of 3" in ev["message"]

    # a non-429 retryable keeps the classic wording
    sink2 = []
    emit_retry_event(sink2.append, "Gemini", 503, 2, 3)
    assert "retrying" in sink2[0]["message"] and "2 of 3" in sink2[0]["message"]


# ---------------------------------------------------------------------------
# the live answer (token streaming) + the agent loop
# ---------------------------------------------------------------------------

def _fake_sdk(monkeypatch, steps, gen_failures=0):
    """Patch the agent boundary: `steps` feed _FakeResponse-like turns; the
    first `gen_failures` generate calls raise a 503-coded error first."""
    from tests.test_compose_agent import GOOD_HTML, _FakeCall, _FakeResponse

    state = {"gen_calls": 0, "stream_calls": 0}

    def _fake_rotating(builder, fn, pass_key=False):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None,
                             thinking_level="medium", on_token=None, cached_name=None, on_thought=None, has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        state["gen_calls"] += 1
        if state["gen_calls"] <= gen_failures:
            raise _FakeStatusError(503, "503 UNAVAILABLE")
        step = steps.pop(0) if steps else {"text": "ok"}
        text = step.get("text", "")
        if on_token is not None and text:
            for word in text.split(" "):
                on_token(word + " ")
        return _FakeResponse(
            calls=[_FakeCall(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=text,
        )

    def _fake_author(client, types, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        return GOOD_HTML

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k"])
    return state


def test_reply_streams_as_token_events(monkeypatch):
    """THE LIVE ANSWER: the reply text rides the stream as token events —
    a reset first, then the words — so the teacher reads while the model
    writes."""
    events = []
    steps = [{"text": "tayyar hai janab"}]
    _fake_sdk(monkeypatch, steps)
    result = ca.run_agent_turn(
        None, [], "salam, kya haal hai",
        progress=lambda ev: events.append(ev),
    )
    assert result["reply"] == "tayyar hai janab"
    tokens = [e for e in events if e.get("type") == "token"]
    assert tokens, "token events must ride the stream"
    assert tokens[0].get("reset") is True  # the draft resets per agent step
    text_of = [e.get("text", "") for e in tokens if not e.get("reset")]
    assert "".join(text_of).strip() == "tayyar hai janab"


def test_flaky_engine_retries_visibly_inside_the_turn(monkeypatch):
    """A 503 mid-turn: the retry event rides the SAME stream, the turn heals,
    and the reply still lands."""
    events = []
    steps = [{"text": "tayyar"}]
    _fake_sdk(monkeypatch, steps, gen_failures=1)
    result = ca.run_agent_turn(
        None, [], "salam, kya haal hai",
        progress=lambda ev: events.append(ev),
    )
    assert result["reply"] == "tayyar"
    retry = [e for e in events if e.get("type") == "status" and e.get("phase") == "retry"]
    assert len(retry) == 1
    assert retry[0]["status_code"] == 503
    assert retry[0]["attempt"] == 2


def test_stream_error_event_carries_the_real_upstream_code(monkeypatch):
    """The NDJSON error event badges the REAL code (429, not a generic 503)
    so the client's failure card shows the truth. A StaticPool in-memory
    engine: the stream worker runs in a daemon thread and must see the same
    tables the request thread created."""
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool
    from app.main import app
    from app.database import Base, get_db
    from app.api.compose import get_current_institution_id

    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(bind=engine)()

    calls = {"n": 0}

    def _boom(*a, **k):
        calls["n"] += 1
        raise _FakeStatusError(429, "429 RESOURCE_EXHAUSTED — quota")

    from app.services import compose_agent as ca_mod

    orig_run = ca_mod.run_agent_turn

    def _run_then_boom(*a, **k):
        k.pop("progress", None)
        _boom()
        return orig_run(*a, **k)

    def _override_get_db():
        yield db

    app.dependency_overrides[get_db] = _override_get_db
    app.dependency_overrides[get_current_institution_id] = lambda: "inst-test"
    try:
        monkeypatch.setattr("app.api.compose.run_agent_turn", _run_then_boom)
        with TestClient(app) as client:
            r = client.post(
                "/api/compose", json={"mode": "chat"},
                headers={"x-institution-id": "inst-test"},
            )
            sid = r.json()["id"]
            with client.stream(
                "POST", f"/api/compose/{sid}/messages/stream",
                json={"text": "hello"}, headers={"x-institution-id": "inst-test"},
            ) as resp:
                events = [json.loads(line) for line in resp.iter_lines() if line.strip()]
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_institution_id, None)

    errors = [e for e in events if e.get("type") == "error"]
    assert errors, "the stream must end with the honest verdict"
    assert errors[0]["status_code"] == 429
    assert calls["n"] == 1  # the endpoint itself never retries — the engine's dispatch loop owns that (tested above)
