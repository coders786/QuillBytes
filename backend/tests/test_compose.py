"""Conversational Exam Composer — engine + API contract.

Pins (user mandate, 2026-11-05):
1. Engine config: gemini-3.5-flash-lite, thinking=medium, NO tools (code
   execution disabled), and the system prompt carries the full teacher
   contract — page economy (1-page target / 3-page cap), MCQ-first,
   questions-only, and the honorifics Unicode rule.
2. Reply parsing: ===PAPER_JSON=== blocks are extracted and validated into
   ExamPaperExtraction; ===PAPER_UNCHANGED=== keeps the stored paper;
   truncated JSON is salvaged; deprecated answer fields never survive.
3. API flow: create (+first_message composes immediately), message turn
   replaces the paper only on a valid block, honest 404 for instance-gone
   sessions, institution scoping.
The Gemini call itself is mocked — no network in tests.
"""

import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.database import get_db
from app.services import compose_engine
from app.services.compose_engine import (
    PAPER_END,
    PAPER_START,
    PAPER_UNCHANGED,
    SYSTEM_PROMPT,
    _parse_paper_blob,
    _split_compose_reply,
)

from tests.conftest import db_session  # noqa: F401  (fixture import marker)


GOOD_PAPER = {
    "header": {
        "institution_name_verbatim": "پبلس اسڪول",
        "exam_title": "ساليانو امتحان ۲۰۲۶",
        "class_or_grade": "پنجون",
        "subject_name": "سنڌي لازمي",
        "total_marks": 50,
    },
    "sections": [
        {
            "section_title": "حصو پهريون — MCQs",
            "section_instructions": "صحيح جواب چونڊيو",
            "items": [
                {
                    "question_number": "۱",
                    "question_text_verbatim": "پاڻ سان ڳالهايو",
                    "options": ["ڏاچي", "گھوڙو", "ٻڪري", "ٻلي"],
                    "assigned_marks": 1,
                }
            ]
            + [
                {
                    "question_number": str(i),
                    "question_text_verbatim": f"سوال نمبر {i}",
                    "options": ["الف", "ب", "ج", "د"],
                    "assigned_marks": 1,
                }
                for i in range(2, 21)
            ],
        }
    ],
}


@pytest.fixture()
def client(db_session):
    def _override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture()
def fake_engine(monkeypatch):
    """Replace the model call + client build; the fixture records the config."""
    calls = {"n": 0}

    def _fake_call(client_obj, types, user_content):
        calls["n"] += 1
        calls["last_content"] = user_content
        return (
            "پرچو تيار آهي — 20 MCQs، هڪ صفحو.\n"
            f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _fake_call)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    return calls


# ---------------------------------------------------------------------------
# 1. engine contract
# ---------------------------------------------------------------------------

def test_engine_config_is_flash_lite_medium_no_tools():
    assert compose_engine.COMPOSER_MODEL == "gemini-3.5-flash-lite"
    assert compose_engine.COMPOSER_THINKING == "medium"
    src = open(compose_engine.__file__, encoding="utf-8").read()
    # no tools / code execution anywhere in the config path
    assert "Tool(code_execution" not in src.split("def _call_model")[1].split("def ")[0]
    assert "no tools" in src


def test_system_prompt_carries_user_mandates():
    # Page economy
    assert "HARD CAP: 3 pages" in SYSTEM_PROMPT
    assert "ONE page" in SYSTEM_PROMPT
    assert "20 short MCQs" in SYSTEM_PROMPT
    # MCQ-first, questions only
    assert "MCQ papers by default" in SYSTEM_PROMPT
    assert "Questions ONLY" in SYSTEM_PROMPT
    # Honorifics Unicode mandate (user rule)
    assert "ﷺ" in SYSTEM_PROMPT
    assert "Sallal allahu alaihi wa aalihi wa sallam" in SYSTEM_PROMPT
    assert "علیہ السلام" in SYSTEM_PROMPT
    assert "رضی اللہ عنہ" in SYSTEM_PROMPT
    # Teacher-first tone: never tech jargon
    assert "NEVER mention JSON" in SYSTEM_PROMPT
    # Options arrive without letter prefixes; UI prints (الف)… itself
    assert "WITHOUT letter prefixes" in SYSTEM_PROMPT


# ---------------------------------------------------------------------------
# 2. reply parsing
# ---------------------------------------------------------------------------

def test_parse_paper_blob_validates_and_strips_answers():
    blob = json.dumps(
        {**GOOD_PAPER, "sections": [
            {**GOOD_PAPER["sections"][0], "items": [
                {**GOOD_PAPER["sections"][0]["items"][0], "student_answer_verbatim": "ڏاچي", "obtained_marks": 1}
            ]}
        ]},
        ensure_ascii=False,
    )
    out = _parse_paper_blob(blob)
    assert out is not None
    item = out["sections"][0]["items"][0]
    assert "student_answer_verbatim" not in item
    assert "obtained_marks" not in item


def test_parse_paper_blob_salvages_truncated_json():
    full = json.dumps(GOOD_PAPER, ensure_ascii=False)
    cut = full[: int(len(full) * 0.8)]
    out = _parse_paper_blob(cut)
    assert out is not None
    assert out["header"]["subject_name"] == "سنڌي لازمي"


def test_parse_paper_blob_rejects_garbage():
    assert _parse_paper_blob("this is not json at all") is None
    assert _parse_paper_blob('{"sections": "nope"}') is None


def test_split_reply_paper_block():
    text = (
        "پرچو تيار آهي ✓\n"
        f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
    )
    reply, paper, changed = _split_compose_reply(text)
    assert "تيار" in reply
    assert changed is True
    assert paper["header"]["class_or_grade"] == "پنجون"


def test_split_reply_unchanged_marker():
    reply, paper, changed = _split_compose_reply(f"ٿيڪ آهي.\n{PAPER_UNCHANGED}")
    assert changed is False
    assert paper is None
    assert "ٿيڪ" in reply


def test_run_compose_turn_returns_meta(fake_engine):
    result = compose_engine.run_compose_turn(None, [], "ڪلاس 5 جو سنڌي پرچو ٺاهيو")
    assert result["changed"] is True
    assert result["paper"]["header"]["institution_name_verbatim"] == "پبلس اسڪول"
    assert result["meta"]["engine"] == "gemini-3.5-flash-lite"
    assert result["meta"]["thinking"] == "medium"
    assert result["meta"]["code_execution"] is False
    # content carried paper state + history + new message
    assert "CURRENT PAPER" in fake_engine["last_content"]
    assert "TEACHER'S NEW MESSAGE" in fake_engine["last_content"]


def test_run_compose_turn_retries_bad_json_then_gives_up(monkeypatch):
    state = {"n": 0}

    def _bad(client_obj, types, user_content):
        state["n"] += 1
        # Parses as JSON after salvage but FAILS ExamPaperExtraction validation
        # (header must be an object) — the engine must retry once, then fall
        # back to the last good paper.
        return f"ٺيڪ آهي\n{PAPER_START}\n{{\"header\": \"not a dict\"\n{PAPER_END}"

    monkeypatch.setattr(compose_engine, "_call_model", _bad)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    result = compose_engine.run_compose_turn(None, [], "hello")
    assert state["n"] == 2  # one corrective retry
    assert result["changed"] is False
    assert result["paper"] is None
    assert result["meta"]["note"] == "paper-json-unrecoverable"


# ---------------------------------------------------------------------------
# 3. API flow
# ---------------------------------------------------------------------------

def test_api_create_with_first_message_composes(client, fake_engine):
    res = client.post(
        "/api/compose",
        json={"first_message": "ڪلاس 5 جو سنڌي پرچو ٺاهيو: 20 MCQs"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["language"] == "sindhi"
    assert body["paper"]["header"]["class_or_grade"] == "پنجون"
    roles = [m["role"] for m in body["messages"]]
    assert roles == ["assistant", "teacher", "assistant"]  # greeting, teacher, reply
    assert "تيار" in body["messages"][-1]["text"]


def test_api_message_turn_updates_paper(client, fake_engine):
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    # seed a paper by a composing turn
    after = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "پرچو ٺاهيو"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert after["paper"] is not None
    assert after["title"]  # auto-set from the paper's exam title
    # an UNCHANGED turn keeps the stored paper byte-identical
    snapshot = json.dumps(after["paper"], sort_keys=True)

    def _unchanged(client_obj, types, user_content):
        return f"اڃا ڪجهه؟\n{PAPER_UNCHANGED}"

    from app.services import compose_engine as ce
    previous = ce._call_model
    ce._call_model = _unchanged
    try:
        res = client.post(
            f"/api/compose/{sid}/messages",
            json={"text": "صرف ڳالهائيندو رهو"},
            headers={"x-institution-id": "inst-compose"},
        )
    finally:
        ce._call_model = previous
    assert res.status_code == 200, res.text
    assert json.dumps(res.json()["paper"], sort_keys=True) == snapshot


def test_api_404_is_honest_about_instance_storage(client, fake_engine):
    res = client.get(
        "/api/compose/does-not-exist",
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 404
    assert "per-instance storage" in res.json()["detail"]


def test_api_institution_scoping(client, fake_engine):
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-A"},
    ).json()["id"]
    res = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-B"})
    assert res.status_code == 404
