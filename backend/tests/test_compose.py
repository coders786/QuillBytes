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
    _INTERVIEW_ADDENDUM,
    INTAKE_END,
    INTAKE_START,
    INTERVIEW_GREETING,
    _extract_intake,
    _merge_intake,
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

    def _fake_call(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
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
    # Language policy (user mandate: app UI English-only; bot mirrors the
    # teacher per turn, ChatGPT-style, defaulting to English)
    assert "DEFAULT TO ENGLISH" in SYSTEM_PROMPT
    assert "mirror the language" in SYSTEM_PROMPT
    # no Sindhi/Urdu default anywhere in the conversation policy
    assert "default to Sindhi" not in SYSTEM_PROMPT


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

    def _bad(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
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

    def _unchanged(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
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


# ---------------------------------------------------------------------------
# 4. interview mode — conversational interrogation (intake interview)
# ---------------------------------------------------------------------------

def test_interview_prompt_is_an_addendum_over_the_same_mandates():
    # The interview contract EXTENDS the composer prompt; every original
    # user mandate (page economy, honorifics, no-tech-jargon) still applies.
    assert "INTERVIEW MODE" in _INTERVIEW_ADDENDUM
    assert "EXACTLY ONE" in _INTERVIEW_ADDENDUM
    assert INTAKE_START in _INTERVIEW_ADDENDUM
    assert PAPER_START in _INTERVIEW_ADDENDUM
    # one question per turn, never bundled
    assert "One question per turn" in _INTERVIEW_ADDENDUM
    # escape hatches: impatience + hard limit
    assert "just make it" in _INTERVIEW_ADDENDUM
    assert "6 question turns" in _INTERVIEW_ADDENDUM


def test_extract_intake_strips_block_and_autocloses():
    text = (
        "ٺيڪ — ڪهڙو مضمون؟\n"
        f"{INTAKE_START}\n"
        '{"class_or_grade": "5", "subject_name": null, "ready": false}\n'
        f"{INTAKE_END}"
    )
    reply, intake = _extract_intake(text)
    assert intake == {"class_or_grade": "5", "subject_name": None, "ready": False}
    assert INTAKE_START not in reply
    assert "مضمون" in reply
    # missing END marker still parses (autoclose salvage)
    text2 = "پڇيو\n" + INTAKE_START + '\n{"class_or_grade": "6"'
    reply2, intake2 = _extract_intake(text2)
    assert intake2 == {"class_or_grade": "6"}
    assert reply2 == "پڇيو"
    # no block -> passthrough
    reply3, intake3 = _extract_intake("رڳو جواب")
    assert intake3 is None
    assert reply3 == "رڳو جواب"


def test_merge_intake_never_loses_answers():
    stored = {"class_or_grade": "5", "subject_name": "سنڌي", "ready": False}
    incoming = {"class_or_grade": None, "total_marks": "50", "bogus_field": "noise", "ready": False}
    merged = _merge_intake(stored, incoming)
    # answered fields survive nulls; new answers fill in; noise ignored
    assert merged["class_or_grade"] == "5"
    assert merged["subject_name"] == "سنڌي"
    assert merged["total_marks"] == "50"
    assert "bogus_field" not in merged
    assert merged["ready"] is False
    # ready is sticky
    assert _merge_intake({"ready": True}, {"ready": False})["ready"] is True
    # numeric answers are stringified
    assert _merge_intake(None, {"question_count": 20})["question_count"] == "20"
    # an explicit correction updates the value
    assert _merge_intake({"class_or_grade": "5"}, {"class_or_grade": "6"})["class_or_grade"] == "6"


def test_engine_interview_mode_selects_interview_prompt_and_tracks_intake(monkeypatch):
    captured = {}

    def _fake_call(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        captured["system"] = system_instruction
        captured["content"] = user_content
        return (
            "ٺيڪ — ڪهڙو مضمون آهي؟\n"
            f"{INTAKE_START}\n"
            '{"class_or_grade": "5", "subject_name": null, "exam_type": null, '
            '"total_marks": null, "duration": null, "question_style": null, '
            '"question_count": null, "topics": null, "ready": false}\n'
            f"{INTAKE_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _fake_call)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    result = compose_engine.run_compose_turn(None, [], "ڪلاس 5", mode="interview")
    # interview prompt = base prompt + addendum; intake checklist carried to model
    assert captured["system"] == SYSTEM_PROMPT + _INTERVIEW_ADDENDUM
    assert "INTAKE CHECKLIST" in captured["content"]
    assert result["meta"]["mode"] == "interview"
    assert result["paper"] is None
    assert result["intake"]["class_or_grade"] == "5"
    assert result["intake"]["ready"] is False
    # the intake block never leaks into the teacher-visible reply
    assert INTAKE_START not in result["reply"]


def test_engine_interview_ends_when_paper_composed(monkeypatch):
    def _fake_call(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        return (
            "پرچو تيار آهي ✓\n"
            f"{INTAKE_START}\n"
            '{"class_or_grade": "5", "subject_name": "سنڌي", "total_marks": "50", '
            '"question_count": "20", "question_style": "MCQ", "ready": true}\n'
            f"{INTAKE_END}\n"
            f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _fake_call)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    result = compose_engine.run_compose_turn(None, [], "رڳو ٺاهي ڏيو", mode="interview")
    assert result["changed"] is True
    assert result["paper"] is not None
    assert result["intake"]["ready"] is True
    assert INTAKE_START not in result["reply"]
    # with a paper now existing, the NEXT turn falls back to the refine prompt
    captured = {}

    def _fake_refine(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        captured["system"] = system_instruction
        return f"ٺيڪ\n{PAPER_UNCHANGED}"

    monkeypatch.setattr(compose_engine, "_call_model", _fake_refine)
    result2 = compose_engine.run_compose_turn(
        result["paper"], [], "سوال 3 ڪڍو", mode="interview", intake=result["intake"]
    )
    assert captured["system"] == SYSTEM_PROMPT  # interrogation over
    assert result2["meta"]["mode"] == "interview"  # session mode is sticky


def test_engine_instant_mode_ignores_intake_path(monkeypatch):
    captured = {}

    def _fake_call(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        captured["system"] = system_instruction
        captured["content"] = user_content
        return (
            "پرچو تيار آهي — 20 MCQs، هڪ صفحو.\n"
            f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _fake_call)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    result = compose_engine.run_compose_turn(None, [], "ڪلاس 5 جو سنڌي پرچو")
    assert captured["system"] == SYSTEM_PROMPT  # no addendum in instant mode
    assert "INTAKE CHECKLIST" not in captured["content"]
    assert result["intake"] is None


def test_api_create_interview_session_greeting_is_first_question(client, fake_engine):
    res = client.post(
        "/api/compose",
        json={"mode": "interview"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["mode"] == "interview"
    # static greeting — no model call spent on it
    assert fake_engine["n"] == 0
    assert body["messages"] == [{"role": "assistant", "text": INTERVIEW_GREETING, "meta": None}]
    assert "class" in body["messages"][0]["text"].lower()  # asks class first
    # UI language mandate: greetings are English (bot mirrors the teacher per-turn)
    assert body["messages"][0]["text"] == INTERVIEW_GREETING
    assert body["intake"] is None


def test_api_create_without_mode_defaults_to_instant(client, fake_engine):
    body = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "instant"
    assert body["messages"][0]["text"] != INTERVIEW_GREETING


def test_api_interview_turn_stores_intake_and_paper(client, monkeypatch):
    sid = client.post(
        "/api/compose",
        json={"mode": "interview"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    # turn 1: one question + intake report (no paper yet)
    def _ask_subject(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        return (
            "ٺيڪ — ڪهڙو مضمون آهي؟\n"
            f"{INTAKE_START}\n"
            '{"class_or_grade": "5", "subject_name": null, "exam_type": null, '
            '"total_marks": null, "duration": null, "question_style": null, '
            '"question_count": null, "topics": null, "ready": false}\n'
            f"{INTAKE_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _ask_subject)
    monkeypatch.setattr(compose_engine, "_get_or_build_client", lambda key, ms: object())
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "ڪلاس 5"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["intake"]["class_or_grade"] == "5"
    assert body["intake"]["ready"] is False
    assert body["paper"] is None

    # turn 2: essentials known -> compose; intake carried forward and merged
    def _compose(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        assert "INTAKE CHECKLIST" in user_content  # stored checklist round-trips
        assert '"class_or_grade": "5"' in user_content
        return (
            "پرچو تيار آهي ✓\n"
            f"{INTAKE_START}\n"
            '{"class_or_grade": "5", "subject_name": "سنڌي", "total_marks": "50", '
            '"question_count": "20", "question_style": "MCQ", "ready": true}\n'
            f"{INTAKE_END}\n"
            f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
        )

    monkeypatch.setattr(compose_engine, "_call_model", _compose)
    body2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "سنڌي، ساليانو، 20 MCQs، 50 مارڪ"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["paper"] is not None
    assert body2["intake"]["subject_name"] == "سنڌي"
    assert body2["intake"]["class_or_grade"] == "5"  # nothing lost between turns
    assert body2["intake"]["ready"] is True
    assert body2["mode"] == "interview"  # sticky for the session


def test_engine_rotates_keys_on_transient_errors(monkeypatch):
    """503 UNAVAILABLE on key 1 -> the engine retries on key 2 and succeeds;
    persistent errors (400) are NOT retried on other keys."""
    from app.services import compose_engine as ce

    captured_keys = []

    def _fake_builder(key, ms):
        captured_keys.append(key)
        return object()

    calls = {"n": 0}

    class _FakeServerError(Exception):
        code = 503

    def _flaky(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        calls["n"] += 1
        if len(captured_keys) == 1:
            raise _FakeServerError(
                "503 UNAVAILABLE. {'error': {'message': 'This model is currently "
                "experiencing high demand.'}}"
            )
        return (
            "Here's your paper ✓\n"
            f"{PAPER_START}\n{json.dumps(GOOD_PAPER, ensure_ascii=False)}\n{PAPER_END}"
        )

    monkeypatch.setattr(ce, "_call_model", _flaky)
    monkeypatch.setattr(ce, "_get_or_build_client", _fake_builder)
    monkeypatch.setattr(
        ce, "_candidate_keys", lambda: ["key-A", "key-B"]
    )
    result = ce.run_compose_turn(None, [], "make it")
    assert captured_keys == ["key-A", "key-B"]  # rotated once
    assert calls["n"] == 2
    assert result["changed"] is True


def test_engine_does_not_rotate_on_persistent_errors(monkeypatch):
    from app.services import compose_engine as ce

    captured_keys = []

    def _fake_builder(key, ms):
        captured_keys.append(key)
        return object()

    class _FakeRegionError(Exception):
        code = 400

    def _region_blocked(client_obj, types, user_content, system_instruction=SYSTEM_PROMPT):
        raise _FakeRegionError("400 FAILED_PRECONDITION. User location is not supported.")

    monkeypatch.setattr(ce, "_call_model", _region_blocked)
    monkeypatch.setattr(ce, "_get_or_build_client", _fake_builder)
    monkeypatch.setattr(ce, "_candidate_keys", lambda: ["key-A", "key-B"])
    try:
        ce.run_compose_turn(None, [], "make it")
        raised = False
    except _FakeRegionError:
        raised = True
    assert raised
    assert captured_keys == ["key-A"]  # no rotation for persistent errors


def test_api_rejects_unknown_mode_gracefully(client, fake_engine):
    body = client.post(
        "/api/compose",
        json={"mode": "yolo"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "instant"  # unknown mode falls back, no 500
