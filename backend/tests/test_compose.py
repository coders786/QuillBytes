"""Conversational Exam Composer — engine + API contract.

Pins (user mandate, 2026-11-05):
1. Engine config: gemini-3.5-flash-lite, thinking=medium, and the system
   prompt carries the full teacher contract — page economy (1-page target /
   3-page cap), MCQ-first, questions-only, and the honorifics Unicode rule.
2. Reply parsing: ===PAPER_JSON=== blocks are extracted and validated into
   ExamPaperExtraction; ===PAPER_UNCHANGED=== keeps the stored paper;
   truncated JSON is salvaged; deprecated answer fields never survive.
3. API flow: create (+first_message composes immediately), message turn
   replaces the paper only on a valid block, honest 404 for instance-gone
   sessions, institution scoping.
The Gemini call itself is mocked — no network in tests.

UPDATE 2026-11-07 (user mandate: "give all powers and advanced tools to the
model"): the API routes EVERY mode through compose_agent.run_agent_turn —
gemini-3.5-flash-lite with NATIVE function calling (open_camera /
save_intake / compose_paper). API tests use the fake_agent fixture, which
scripts real tool-call sequences; the legacy engine tests below pin
run_compose_turn, which stays as a dormant fallback path.
"""

import base64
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
    CHAT_GREETING,
    SUGGEST_CAMERA,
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
# agent fixture — scripts the function-calling loop (the real API path)
# ---------------------------------------------------------------------------

def _content_text(contents) -> str:
    """Flatten agent contents (Content objects / parts) into one string for
    assertions — the SDK Content objects carry .parts[i].text."""
    out = []
    for c in contents or []:
        for p in getattr(c, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                out.append(t)
    return "\n".join(out)


@pytest.fixture()
def fake_agent(monkeypatch):
    """Script the AGENT loop (compose_agent.run_agent_turn) — the code path
    the API actually runs for every mode. Each scripted step
    {"calls": [{"name", "args"}], "text": "..."} becomes one agent generate
    response; compose_paper resolves through the fake structured writer
    (GOOD_PAPER, deep-copied). No network."""
    from app.services import compose_agent as ca

    recorded = {
        "script": [],
        "agent_systems": [],
        "agent_contents": [],
        "compose_calls": 0,
        "compose_contents": [],
        "fail_generate": False,
        "compose_paper": None,  # override the GOOD_PAPER default when set
        "edit_artifact": None,  # strong-model candidate for edit_artifact
        "create_document": None,  # strong-model candidate for create_document
    }

    class _FakeCall:
        def __init__(self, name, args=None):
            self.name = name
            self.args = args or {}

    class _FakeResponse:
        def __init__(self, calls, text):
            self.function_calls = calls
            self.text = text

    def _fake_rotating(builder, fn):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None):
        if recorded["fail_generate"]:
            raise RuntimeError("agent exploded")
        recorded["agent_systems"].append(system)
        recorded["agent_contents"].append(contents)
        recorded.setdefault("agent_models", []).append(model)
        step = (
            recorded["script"].pop(0)
            if recorded["script"]
            else {"text": "Sure — what else would you like?"}
        )
        return _FakeResponse(
            calls=[_FakeCall(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    def _fake_compose(client, types, contents, language=None, model=None, **kwargs):
        recorded["compose_calls"] += 1
        recorded["compose_contents"].append(contents)
        recorded.setdefault("compose_languages", []).append(language)
        recorded.setdefault("compose_models", []).append(model)
        if recorded["compose_paper"] is not None:
            return json.loads(json.dumps(recorded["compose_paper"]))
        return json.loads(json.dumps(GOOD_PAPER))

    def _fake_edit(client, types, current_artifact, is_document, change_request, focus, model=None, retry_note="", **kwargs):
        recorded.setdefault("edit_retry_notes", []).append(retry_note)
        if recorded["edit_artifact"] is not None:
            return json.loads(json.dumps(recorded["edit_artifact"]))
        return json.loads(json.dumps(current_artifact))  # identity edit

    def _fake_document(client, types, contents, template, details, model=None, **kwargs):
        if recorded["create_document"] is not None:
            return json.loads(json.dumps(recorded["create_document"]))
        return {
            "template": template or "letter",
            "title": "Letter",
            "school_name": "Govt High School Hyderabad",
            "date_line": "25 March 2026",
            "to_line": "To: The Headmaster",
            "subject_line": "Subject: School furniture request",
            "salutation": "Respected Sir,",
            "body": ["We respectfully request new furniture for the science lab."],
            "bullets": [],
            "closing": "Yours sincerely,",
            "signature_name": "Ali Khan",
            "signature_role": "Teacher",
            "cc_line": "",
            "language": "english",
        }

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca, "_structured_compose_call", _fake_compose)
    monkeypatch.setattr(ca, "_structured_edit_call", _fake_edit)
    monkeypatch.setattr(ca, "_structured_document_call", _fake_document)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    return recorded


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

COMPOSE_STEP = [
    # The interrogation gate (user mandate) blocks a blind compose — every
    # scripted compose in these API tests saves the full essentials first,
    # exactly like the real agent does once the teacher's details are known.
    {"name": "save_intake", "args": {"fields": {
        "class_or_grade": "5", "subject_name": "سنڌي", "total_marks": "50",
        "question_style": "MCQs", "question_count": "20",
    }}},
    {"name": "compose_paper", "args": {}},
]


def test_api_create_with_first_message_composes(client, fake_agent):
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "پرچو تيار آهي — 20 MCQs، هڪ صفحو."},
    ]
    res = client.post(
        "/api/compose",
        json={"first_message": "ڪلاس 5 جو سنڌي پرچو ٺاهيو: 20 MCQs", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["language"] == "sindhi"
    assert body["paper"]["header"]["class_or_grade"] == "پنجون"
    roles = [m["role"] for m in body["messages"]]
    assert roles == ["assistant", "teacher", "assistant"]  # greeting, teacher, reply
    assert "تيار" in body["messages"][-1]["text"]
    meta = body["messages"][-1]["meta"]
    assert meta["function_calling"] is True
    assert meta["function_calls"] == 2
    assert any(e["type"] == "paper_composed" for e in meta["tool_events"])


def test_api_message_turn_updates_paper(client, fake_agent):
    sid = client.post(
        "/api/compose",
        json={"mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    # seed a paper by a composing turn
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "پرچو تيار آهي"},
    ]
    after = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "پرچو ٺاهيو"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert after["paper"] is not None
    assert after["title"]  # auto-set from the paper's exam title
    # a plain-chat turn (no tool calls) keeps the stored paper byte-identical
    snapshot = json.dumps(after["paper"], sort_keys=True)
    fake_agent["script"] = [{"text": "اڃا ڪجهه؟"}]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "صرف ڳالهائيندو رهو"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    assert json.dumps(res.json()["paper"], sort_keys=True) == snapshot


def test_api_404_is_honest_about_instance_storage(client, fake_agent):
    res = client.get(
        "/api/compose/does-not-exist",
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 404
    assert "per-instance storage" in res.json()["detail"]


def test_api_institution_scoping(client, fake_agent):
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
    # mode="instant" passed EXPLICITLY (engine default is "chat" since v2)
    result = compose_engine.run_compose_turn(None, [], "ڪلاس 5 جو سنڌي پرچو", mode="instant")
    assert captured["system"] == SYSTEM_PROMPT  # no addendum in instant mode
    assert "INTAKE CHECKLIST" not in captured["content"]
    assert result["intake"] is None
    assert result["meta"]["mode"] == "instant"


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


def test_api_create_without_mode_defaults_to_chat(client, fake_engine):
    """Engine v2: absent mode -> "chat" (was "instant" pre-v2), and the
    chat greeting is the new plain ChatGPT-like opener."""
    body = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "chat"
    assert body["messages"][0]["text"] == CHAT_GREETING
    assert body["messages"][0]["text"] != INTERVIEW_GREETING
    assert fake_engine["n"] == 0  # greeting is static — no model call spent


def test_api_interview_turn_stores_intake_and_paper(client, fake_agent):
    sid = client.post(
        "/api/compose",
        json={"mode": "interview"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    # turn 1: the agent records the class via save_intake, then asks the next
    # question as its final text (no paper yet)
    fake_agent["script"] = [
        {"calls": [{"name": "save_intake", "args": {"fields": {"class_or_grade": "5"}}}], "text": ""},
        {"text": "ٺيڪ — ڪهڙو مضمون آهي؟"},
    ]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "ڪلاس 5"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["intake"]["class_or_grade"] == "5"
    assert body["intake"]["ready"] is False
    assert body["paper"] is None

    # turn 2: essentials known -> the agent saves the rest + composes; the
    # stored checklist round-trips into the structured writer's context
    fake_agent["script"] = [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "subject_name": "سنڌي", "exam_type": "ساليانو",
                "total_marks": "50", "question_style": "MCQ", "question_count": "20",
            }}},
            {"name": "compose_paper", "args": {}},
        ], "text": ""},
        {"text": "پرچو تيار آهي ✓"},
    ]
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
    ctx = _content_text(fake_agent["compose_contents"][-1])
    assert '"class_or_grade": "5"' in ctx  # stored checklist reached the writer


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


def test_api_rejects_unknown_mode_gracefully(client, fake_agent):
    body = client.post(
        "/api/compose",
        json={"mode": "yolo"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    # engine v2: unknown mode falls back to "chat" (was "instant"), no 500
    assert body["mode"] == "chat"
    assert body["messages"][0]["text"] == CHAT_GREETING


# ---------------------------------------------------------------------------
# 5. engine v2 — chat default, camera signal, image turns
# ---------------------------------------------------------------------------

def _png_data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


def _agent_chat_no_paper(fake_agent, reply_text: str, fields: dict | None = None):
    """Agent chat fake: the agent records the given fields via save_intake,
    then replies with plain text — NO paper."""
    calls = ([{"name": "save_intake", "args": {"fields": fields}}] if fields else [])
    fake_agent["script"] = [
        {"calls": calls, "text": ""},
        {"text": reply_text},
    ]


def test_api_chat_free_turn_stores_intake_no_paper(client, fake_agent):
    """Free-chat turn: the agent saves one field and replies plainly -> 200,
    no paper, intake persisted, and NO bookkeeping markers in the reply
    (the agent protocol has no markers at all — tool calls are the bookkeeping)."""
    _agent_chat_no_paper(
        fake_agent, "Great! Which subject is the paper for?", {"class_or_grade": "5"}
    )
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "I need a paper for class 5"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["paper"] is None
    assert body["intake"]["class_or_grade"] == "5"
    assert body["intake"]["ready"] is False
    last = body["messages"][-1]
    assert last["role"] == "assistant"
    assert INTAKE_START not in last["text"]
    assert PAPER_START not in last["text"]
    assert SUGGEST_CAMERA not in last["text"]
    assert last["text"].startswith("Great!")
    assert last["meta"]["mode"] == "chat"
    assert last["meta"]["suggest_camera"] is False
    assert last["meta"]["image_processed"] is False
    assert last["meta"]["function_calling"] is True


def test_api_camera_tool_sets_suggest_camera(client, fake_agent):
    """The agent ASKS for a photo by calling open_camera — suggest_camera
    surfaces in meta (the camera chip), and the reply stays clean text."""
    reply = "Happy to! If you have last year's paper, a photo would help a lot."
    _agent_chat_no_paper(fake_agent, reply, None)
    fake_agent["script"] = [
        {"calls": [{"name": "open_camera", "args": {"reason": "last year's paper"}}], "text": reply},
        {"text": reply},
    ]
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "can you copy last year's paper?"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    last = body["messages"][-1]
    assert SUGGEST_CAMERA not in last["text"]
    assert last["text"] == reply
    assert last["meta"]["suggest_camera"] is True
    assert any(e["type"] == "camera_opened" for e in last["meta"]["tool_events"])


def test_api_image_turn_multimodal_contents_and_meta(client, fake_agent):
    """Image turn: the agent generate call must receive normalized Content
    objects whose first part carries the decoded bytes; the teacher message
    keeps the data URL in meta, the assistant meta reports image_processed."""
    img_bytes = b"\x89PNG\r\n\x1a\n fake-image-bytes"
    url = _png_data_url(img_bytes)
    fake_agent["script"] = [
        {"calls": [{"name": "save_intake", "args": {"fields": {
            "class_or_grade": "5", "subject_name": "Sindhi",
        }}}], "text": ""},
        {"text": "I can see a Class 5 Sindhi annual paper with 50 marks."},
    ]
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"image_data_url": url},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    # the agent's FIRST generate call saw the normalized user Content:
    # [image Part, text with the photo note]
    first_call_contents = fake_agent["agent_contents"][0]
    assert isinstance(first_call_contents, list) and len(first_call_contents) == 1
    parts = first_call_contents[0].parts
    assert len(parts) == 2
    assert parts[0].inline_data.data == img_bytes
    assert parts[0].inline_data.mime_type == "image/png"
    assert "sent a photo" in parts[1].text
    # teacher message persisted with the photo meta (text empty when absent)
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][-1]
    assert teacher["text"] == ""
    assert teacher["meta"]["image_data_url"] == url
    # assistant meta reports the processed image + the read intake
    assistant = body["messages"][-1]
    assert assistant["meta"]["image_processed"] is True
    assert body["intake"]["subject_name"] == "Sindhi"
    assert body["paper"] is None


# ---------------------------------------------------------------------------
# 6. engine v2 — API robustness (FIX-1/2), list / rename / pdf, auto-title
# ---------------------------------------------------------------------------

def test_api_message_turn_engine_failure_returns_200_apology(client, fake_agent):
    """FIX-2: engine failure on a message turn -> 200 + apology message with
    engine_error meta. The teacher's words are persisted and the stored
    paper is untouched (no silent rollback loss)."""
    # first: the agent composes on create so the session seeds a paper
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here's your paper ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    seeded = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert seeded["paper"] is not None
    snapshot = json.dumps(seeded["paper"], sort_keys=True)

    # now: the engine breaks on the NEXT turn
    fake_agent["fail_generate"] = True
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "please fix question 3"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    roles = [m["role"] for m in body["messages"]]
    assert roles[-2:] == ["teacher", "assistant"]
    assert body["messages"][-2]["text"] == "please fix question 3"  # never lost
    apology = body["messages"][-1]
    assert "snag" in apology["text"]
    assert apology["meta"] == {"engine_error": True}
    assert json.dumps(body["paper"], sort_keys=True) == snapshot  # paper untouched


def test_api_create_engine_failure_leaves_no_orphan(client, fake_agent):
    """FIX-1: create-with-first-message engine failure -> 503 AND nothing is
    persisted — a later list shows zero sessions for the institution."""
    fake_agent["fail_generate"] = True
    res = client.post(
        "/api/compose",
        json={"first_message": "hello there"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 503
    assert "temporarily unavailable" in res.json()["detail"]
    listing = client.get("/api/compose", headers={"x-institution-id": "inst-compose"})
    assert listing.status_code == 200
    assert listing.json() == {"sessions": []}  # no orphan "New paper" session


def test_api_list_sessions_order_flags_and_scoping(client, fake_agent):
    """GET /compose: newest-first ordering, has_paper flags, institution
    scoping (a second institution sees none)."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here's your paper ✓"},
    ]
    a_id = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},  # agent ships GOOD_PAPER
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    b_id = client.post(
        "/api/compose",
        json={},  # greeting only -> no paper
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res = client.get("/api/compose", headers={"x-institution-id": "inst-compose"})
    assert res.status_code == 200
    rows = res.json()["sessions"]
    assert [r["id"] for r in rows] == [b_id, a_id]  # newest activity first
    flags = {r["id"]: r["has_paper"] for r in rows}
    assert flags[a_id] is True
    assert flags[b_id] is False
    by_id = {r["id"]: r for r in rows}
    assert by_id[b_id]["title"] == "New paper"  # fallback title
    assert by_id[b_id]["mode"] == "chat"
    assert set(by_id[a_id].keys()) >= {"id", "title", "mode", "has_paper", "created_at", "updated_at"}
    # institution scoping holds for the list endpoint too
    other = client.get("/api/compose", headers={"x-institution-id": "inst-other"}).json()
    assert other == {"sessions": []}


def test_api_rename_session(client, fake_engine):
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res = client.patch(
        f"/api/compose/{sid}",
        json={"title": "Annual exam draft"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    assert res.json()["title"] == "Annual exam draft"
    # empty title is rejected by the schema (min_length=1) -> 422
    res2 = client.patch(
        f"/api/compose/{sid}",
        json={"title": ""},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res2.status_code == 422
    # missing session -> the honest per-instance 404
    res3 = client.patch(
        "/api/compose/does-not-exist",
        json={"title": "x"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res3.status_code == 404
    assert "per-instance storage" in res3.json()["detail"]


def test_api_pdf_endpoint(client, fake_agent):
    """GET /pdf on a session with a paper -> real PDF bytes; without a
    paper -> honest 404. (GET, not POST — the frontend fetches it as a
    plain download and the route stays link-shareable; the POST/GET
    mismatch was found as a live 405 in browser E2E.)"""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    # POST must fail — the route is a GET now
    res_post = client.post(f"/api/compose/{sid}/pdf", headers={"x-institution-id": "inst-compose"})
    assert res_post.status_code == 405
    res = client.get(f"/api/compose/{sid}/pdf", headers={"x-institution-id": "inst-compose"})
    assert res.status_code == 200, res.text
    assert res.headers["content-type"].startswith("application/pdf")
    assert res.content[:4] == b"%PDF"
    # Sindhi title slugs to nothing -> "paper"; check the filename header
    assert 'filename="paper.pdf"' in res.headers.get("content-disposition", "")
    # session without a paper
    sid2 = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res2 = client.get(f"/api/compose/{sid2}/pdf", headers={"x-institution-id": "inst-compose"})
    assert res2.status_code == 404
    assert res2.json()["detail"] == "No paper yet — compose one first."
    # missing session -> honest 404
    res3 = client.get("/api/compose/does-not-exist/pdf", headers={"x-institution-id": "inst-compose"})
    assert res3.status_code == 404
    assert "per-instance storage" in res3.json()["detail"]


def test_api_create_document_persists_and_pdf_renders(client, fake_agent):
    """The templates wave end-to-end at the API: create_document stores the
    validated SchoolDocument, the session out carries it, the document
    REPLACES any live paper (one artifact slot), and the /pdf endpoint
    renders the LETTER (not the stale paper)."""
    fake_agent["script"] = [
        {"calls": [{"name": "create_document",
                    "args": {"template": "letter", "details": "furniture request"}}], "text": ""},
        {"text": "Letter tayyar hai."},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "write a letter to the headmaster about furniture", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["document"]["template"] == "letter"
    assert body["document"]["subject_line"].startswith("Subject:")
    assert body["paper"] is None
    last = body["messages"][-1]
    assert last["role"] == "assistant"
    assert [e["type"] for e in (last["meta"].get("tool_events") or [])] == ["document_created"]

    # the PDF endpoint serves the DOCUMENT now
    res = client.get(f"/api/compose/{body['id']}/pdf", headers={"x-institution-id": "inst-compose"})
    assert res.status_code == 200, res.text
    assert res.content[:4] == b"%PDF"

    # a fresh paper replaces the live document
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    body2 = client.post(
        f"/api/compose/{body['id']}/messages",
        json={"text": "ab paper bana do"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["paper"] is not None
    assert body2["document"] is None


def test_api_edit_artifact_updates_stored_paper(client, fake_agent):
    """edit_artifact end-to-end at the API: a change request on a live paper
    runs the strong-model edit and stores the updated paper."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    edited = json.loads(json.dumps(GOOD_PAPER))
    edited["header"]["total_marks"] = 60
    fake_agent["edit_artifact"] = edited
    fake_agent["script"] = [
        {"calls": [{"name": "edit_artifact",
                    "args": {"change_request": "make total 60 marks"}}], "text": ""},
        {"text": "Ho gaya — 60 marks."},
    ]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "total 60 kar do"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["paper"]["header"]["total_marks"] == 60
    events = [e["type"] for e in (body["messages"][-1]["meta"].get("tool_events") or [])]
    assert "paper_composed" in events


def test_api_restore_carries_document(client, fake_agent):
    """Restore rebuilds a rotated session's DOCUMENT alongside the
    conversation — the rebuilt session renders it on /pdf."""
    document = {
        "template": "notice",
        "title": "Notice — Parent Meeting",
        "school_name": "Govt High School Hyderabad",
        "date_line": "26 March 2026",
        "to_line": "All parents are informed that",
        "subject_line": "Subject: Parent-teacher meeting on 30 March",
        "salutation": "",
        "body": ["A parent-teacher meeting will be held on 30 March at 10 am."],
        "bullets": ["Bring the student's diary"],
        "closing": "",
        "signature_name": "The Headmaster",
        "signature_role": "",
        "cc_line": "",
        "language": "english",
    }
    res = client.post(
        "/api/compose",
        json={
            "mode": "chat",
            "restore": {
                "history": [{"role": "assistant", "text": "Hi!"}],
                "document": document,
                "title": "Notice",
            },
        },
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["document"]["template"] == "notice"
    assert body["document"]["title"].startswith("Notice")
    pdf = client.get(f"/api/compose/{body['id']}/pdf", headers={"x-institution-id": "inst-compose"})
    assert pdf.status_code == 200
    assert pdf.content[:4] == b"%PDF"


def test_api_auto_title_from_first_message(client, fake_agent):
    """FIX-3: no paper shipped -> title becomes the 48-char prefix of the
    teacher's first message (whitespace collapsed)."""
    _agent_chat_no_paper(fake_agent, "Got it — working on it.", {"class_or_grade": "5"})
    msg = "Class 5   Sindhi paper with 20 MCQs for the annual test please"
    body = client.post(
        "/api/compose",
        json={"first_message": msg},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    expected = " ".join(msg.split())[:48]
    assert body["title"] == expected
    assert body["title"].startswith("Class 5 Sindhi paper with 20 MCQs")


def test_api_auto_title_header_label_takes_precedence(client, fake_agent):
    """FIX-3 precedence: when the agent composes a paper with a header, the
    header label (exam title) wins over the teacher-message prefix."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "just make a nice paper for me quickly please", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["paper"] is not None
    assert body["title"] == GOOD_PAPER["header"]["exam_title"]  # ساليانو امتحان ۲۰۲۶


def test_api_auto_title_on_message_turn(client, fake_agent):
    """FIX-3 on message turns: a paper-less chat session gets titled from the
    first teacher message once one arrives."""
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    assert client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()["title"] == "New paper"
    _agent_chat_no_paper(fake_agent, "Sure, noted.")
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "quarterly test for class 6 science"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["title"] == "quarterly test for class 6 science"


def test_api_image_validation_errors(client, monkeypatch):
    """Bad photos -> friendly 422 'That photo couldn't be read' — plain URLs,
    non-whitelisted mimes, and over-6MB decoded payloads."""
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    # 1. plain URL (not a data: URL)
    r1 = client.post(
        f"/api/compose/{sid}/messages",
        json={"image_data_url": "https://example.com/paper.png"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r1.status_code == 422
    assert r1.json()["detail"] == "That photo couldn't be read — try sending it again."

    # 2. whitelisted scheme but non-whitelisted mime (gif)
    r2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"image_data_url": _png_data_url(b"GIF89a").replace("image/png", "image/gif")},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r2.status_code == 422
    assert r2.json()["detail"] == "That photo couldn't be read — try sending it again."

    # 3. oversized: >6MB decoded (padding), still under the 9M schema cap
    huge = _png_data_url(b"x" * (6 * 1024 * 1024 + 1))
    assert len(huge) < 9_000_000
    r3 = client.post(
        f"/api/compose/{sid}/messages",
        json={"image_data_url": huge},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r3.status_code == 422
    assert r3.json()["detail"] == "That photo couldn't be read — try sending it again."


def test_api_empty_message_rejected(client, monkeypatch):
    """No text AND no photo -> 422 'Send a message or a photo' (schema-level
    model validator; nothing reaches the engine)."""
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    r1 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "   "},  # whitespace-only text, no photo
        headers={"x-institution-id": "inst-compose"},
    )
    assert r1.status_code == 422
    assert "Send a message, a photo, or attach a file" in r1.text
    r2 = client.post(
        f"/api/compose/{sid}/messages",
        json={},  # neither text nor photo
        headers={"x-institution-id": "inst-compose"},
    )
    assert r2.status_code == 422
    assert "Send a message, a photo, or attach a file" in r2.text


def test_api_photo_only_turn_accepted(client, fake_agent):
    """REGRESSION (found live in production, the 'upload an image threw an
    error' bug): a PHOTO-ONLY turn — the teacher picks from the gallery or
    taps the camera shutter without typing anything — used to 422 with a raw
    pydantic dump ("String should have at least 1 character") because the
    field-level min_length=1 on `text` fired BEFORE the _text_or_photo model
    validator could allow it. The frontend sends text "" (or null) with the
    photo; the endpoint must accept BOTH and run the agent on the photo.
    """
    fake_agent["script"] = [{"text": "Got the photo — give me a moment to read it."}]
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    photo = _png_data_url(b"fake-photo-bytes")

    # text as the frontend sends it today: the empty string rides with the photo
    r1 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "", "image_data_url": photo},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r1.status_code == 200, r1.text
    body1 = r1.json()
    last = body1["messages"][-1]
    assert last["role"] == "assistant"
    assert last["text"] == "Got the photo — give me a moment to read it."
    teacher = [m for m in body1["messages"] if m["role"] == "teacher"][-1]
    assert (teacher.get("meta") or {}).get("image_data_url") == photo

    # text as explicit null (the belt-and-braces wire shape)
    r2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": None, "image_data_url": photo},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r2.status_code == 200, r2.text

    # whitespace-only text + photo is still a photo turn (agent runs)
    r3 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "   ", "image_data_url": photo},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r3.status_code == 200, r3.text

    # ...and the no-photo guard is untouched: empty string alone -> 422
    r4 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": ""},
        headers={"x-institution-id": "inst-compose"},
    )
    assert r4.status_code == 422
    assert "Send a message, a photo, or attach a file" in r4.text


def test_api_legacy_instant_and_interview_modes_kept(client, fake_agent):
    """Legacy modes keep their stored behaviour: "instant" greets with the
    original GREETING and composes without tracking; "interview" keeps the
    interrogation greeting (already pinned above) — both stay sticky on
    message turns. All of them run through the SAME agentic engine; mode
    only shapes the opening behaviour."""
    body = client.post(
        "/api/compose",
        json={"mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "instant"
    assert body["messages"][0]["text"].startswith("Hi! I'm your paper companion")
    assert fake_agent["agent_systems"] == []  # static greeting, no agent call
    # instant + first_message composes immediately via the agent
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    body2 = client.post(
        "/api/compose",
        json={"mode": "instant", "first_message": "class 5 sindhi paper"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["mode"] == "instant"
    assert body2["paper"] is not None  # composed on the very first message
    assert body2["messages"][-1]["meta"]["mode"] == "instant"
    assert "MODE NOTE — INSTANT" in fake_agent["agent_systems"][-1]
    # interview greeting still the interrogation opener
    body3 = client.post(
        "/api/compose",
        json={"mode": "interview"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body3["mode"] == "interview"
    assert body3["messages"][0]["text"] == INTERVIEW_GREETING


# ---------------------------------------------------------------------------
# serverless rotation hardening — photo-in-create + session restore
# (found live: the two-request photo-first flow 404'd when the follow-up
# message POST landed on a fresh instance whose /tmp DB never saw the session)
# ---------------------------------------------------------------------------

def test_api_create_with_photo_is_one_request(client, fake_agent):
    """Photo-first start rides WITH the create call — ONE request. The agent's
    first generate sees the decoded image part; the teacher message keeps the
    data URL in meta; the assistant meta reports image_processed."""
    img_bytes = b"\x89PNG\r\n\x1a\n fake-paper-photo"
    url = _png_data_url(img_bytes)
    fake_agent["script"] = [
        {"calls": [{"name": "save_intake", "args": {"fields": {
            "class_or_grade": "5", "subject_name": "Sindhi",
        }}}], "text": ""},
        {"text": "I can see a Class 5 Sindhi annual paper with 50 marks."},
    ]
    res = client.post(
        "/api/compose",
        json={"first_message": "Rebuild this old paper clean.", "image_data_url": url, "mode": "chat"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    # the agent's FIRST generate call saw [image Part, text with the photo note]
    parts = fake_agent["agent_contents"][0][0].parts
    assert parts[0].inline_data.data == img_bytes
    assert parts[0].inline_data.mime_type == "image/png"
    assert "sent a photo" in parts[1].text
    # the teacher turn (text + photo) is the FIRST teacher message
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][0]
    assert teacher["text"] == "Rebuild this old paper clean."
    assert teacher["meta"]["image_data_url"] == url
    assert body["messages"][-1]["meta"]["image_processed"] is True


def test_api_create_bad_photo_422_and_no_orphan(client, fake_agent):
    """A bad data URL on create -> friendly 422 and NO orphan session (the
    fresh path keeps FIX-1 semantics)."""
    n_before = len(client.get("/api/compose", headers={"x-institution-id": "inst-compose"}).json()["sessions"])
    res = client.post(
        "/api/compose",
        json={"first_message": "hello", "image_data_url": "https://example.com/paper.png"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 422
    assert res.json()["detail"] == "That photo couldn't be read — try sending it again."
    n_after = len(client.get("/api/compose", headers={"x-institution-id": "inst-compose"}).json()["sessions"])
    assert n_after == n_before


def _restore_payload():
    """A client-held transcript to rebuild: greeting + one teacher turn +
    one assistant turn, a composed paper, intake and language/title."""
    return {
        "history": [
            {"role": "assistant", "text": "Hello! I'm your paper companion."},
            {"role": "teacher", "text": "Make a Class 5 Sindhi paper: 20 MCQs."},
            {"role": "assistant", "text": "Great — I can start from that.",
             "meta": {"tool_events": [{"type": "interrogated"}]}},
        ],
        "paper": json.loads(json.dumps(GOOD_PAPER)),
        "intake": {"class_or_grade": "5", "subject_name": "Sindhi", "ready": False},
        "language": "sindhi",
        "title": "ساليانو امتحان ۲۰۲۶",
    }


def test_api_restore_rebuilds_and_runs_pending_turn(client, fake_agent):
    """Restore rebuilds the rotated session from the client transcript and
    runs the pending turn in the SAME request: history preserved, paper
    replaced by the agent's fresh composition, language/title kept."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Made it harder — 25 questions now."},
    ]
    payload = _restore_payload()
    res = client.post(
        "/api/compose",
        json={
            "first_message": "Make the questions harder and add 5 more MCQs.",
            "mode": "chat",
            "restore": payload,
        },
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    # NO new greeting — the rebuilt history IS the conversation
    texts = [m["text"] for m in body["messages"]]
    assert "Hello! I'm your paper companion." in texts
    assert "Make a Class 5 Sindhi paper: 20 MCQs." in texts
    assert "Make the questions harder and add 5 more MCQs." in texts
    # the pending turn ran: the agent SAW the restored transcript + paper
    seen = _content_text(fake_agent["agent_contents"][0])
    assert "Make a Class 5 Sindhi paper: 20 MCQs." in seen  # seeded history
    assert "Make the questions harder" in seen  # the pending teacher turn
    assert "ساليانو امتحان ۲۰۲۶" in seen  # the restored paper block
    # state restored
    assert body["language"] == "sindhi"
    assert body["title"] == "ساليانو امتحان ۲۰۲۶"
    assert body["paper"] is not None
    # the restored intake survived the turn (the scripted essentials merged
    # over it deterministically — answered fields are never lost)
    assert body["intake"]["class_or_grade"] == "5"
    assert body["intake"]["ready"] is True


def test_api_restore_photo_turn_single_request(client, fake_agent):
    """Restore + a photo as the pending turn: image processed, history kept —
    the whole rebuild is ONE request."""
    img_bytes = b"\x89PNG\r\n\x1a\n restored-photo"
    fake_agent["script"] = [
        {"calls": [{"name": "save_intake", "args": {"fields": {"total_marks": "50"}}}], "text": ""},
        {"text": "Got the photo — noted 50 marks."},
    ]
    res = client.post(
        "/api/compose",
        json={"image_data_url": _png_data_url(img_bytes), "mode": "chat", "restore": _restore_payload()},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    parts = fake_agent["agent_contents"][0][0].parts
    assert parts[0].inline_data.data == img_bytes
    texts = [m["text"] for m in body["messages"]]
    assert "Hello! I'm your paper companion." in texts  # history intact
    assert body["messages"][-1]["meta"]["image_processed"] is True
    assert body["intake"]["total_marks"] == "50"


def test_api_restore_engine_failure_keeps_session_with_apology(client, fake_agent):
    """FIX-2 for restores: a failing pending turn must NOT lose the rebuilt
    conversation — honest apology (201: the session itself WAS created), and
    the session stays usable."""
    fake_agent["fail_generate"] = True
    res = client.post(
        "/api/compose",
        json={"first_message": "now add science", "mode": "chat", "restore": _restore_payload()},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["messages"][-1]["text"] == (
        "I hit a snag on my side — please send that again in a moment. "
        "(Aik masla aa gaya — meharbani kar ke dobara bhej dein.)"
    )
    assert body["messages"][-1]["meta"]["engine_error"] is True
    assert body["paper"] is not None  # restored paper untouched
    # the session is durable: a follow-up turn runs on the SAME id
    fake_agent["fail_generate"] = False
    fake_agent["script"] = [{"text": "Ready when you are."}]
    sid = body["id"]
    res2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "try again"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res2.status_code == 200, res2.text
    assert res2.json()["messages"][-1]["text"] == "Ready when you are."


def test_api_restore_without_history_keeps_greeting(client, fake_agent):
    """restore={} (no history) behaves like a fresh session: the greeting is
    appended, no agent call without a pending turn."""
    res = client.post(
        "/api/compose",
        json={"mode": "chat", "restore": {"history": []}},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["messages"][0]["role"] == "assistant"
    assert body["messages"][0]["text"] == CHAT_GREETING
    assert fake_agent["agent_systems"] == []


def test_api_restore_history_is_capped(client, fake_agent):
    """The restore payload window is enforced at the schema — an over-long
    history is rejected outright (no unbounded bodies)."""
    payload = _restore_payload()
    payload["history"] = [
        {"role": "teacher", "text": f"turn {i}"} if i % 2 == 0
        else {"role": "assistant", "text": f"reply {i}"}
        for i in range(200)
    ]
    res = client.post(
        "/api/compose",
        json={"mode": "chat", "restore": payload},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 422  # schema guard: too_long
    # exactly at the cap is fine
    payload2 = _restore_payload()
    payload2["history"] = [
        {"role": "teacher", "text": f"turn {i}"} if i % 2 == 0
        else {"role": "assistant", "text": f"reply {i}"}
        for i in range(60)
    ]
    res2 = client.post(
        "/api/compose",
        json={"mode": "chat", "restore": payload2},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res2.status_code == 201, res2.text
    assert len(res2.json()["messages"]) == 60


def test_ping_heavy_flag_is_honored(client, monkeypatch):
    """?heavy= (default false) probes the MINIMAL chat wire; ?heavy=1 probes
    the full teacher-turn wire. (Found by inspection: bool(Query(...)) was
    always True, so every ping ran the expensive wire.)"""
    from app.services import compose_agent as ca

    seen = {"fn": []}

    def _fake_rotating(builder, fn):
        seen["fn"].append(fn.__name__)
        return "pong"

    def _fake_light(client):
        return "pong"

    def _fake_heavy(client):
        return "pong"

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "AGENT_PING", _fake_light)
    monkeypatch.setattr(ca, "AGENT_PING_HEAVY", _fake_heavy)

    r1 = client.get("/api/compose/ping/engine")
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["ok"] is True and body1["heavy"] is False

    r2 = client.get("/api/compose/ping/engine?heavy=1")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["ok"] is True and body2["heavy"] is True
    assert seen["fn"] == ["_fake_light", "_fake_heavy"]


# ---------------------------------------------------------------------------
# paper-language sniffing — the paper's content decides the print language
# ---------------------------------------------------------------------------

def test_paper_language_sniff_sindhi_wins_over_fallback():
    """GOOD_PAPER is Sindhi content — sniffing must say sindhi even when the
    session hint says english (English-typed chat, Sindhi paper)."""
    from app.api.compose import _paper_language

    assert _paper_language(GOOD_PAPER, "english") == "sindhi"


def test_paper_language_sniff_english_wins_over_sindhi_default():
    """An English paper from a session whose language column still holds the
    "sindhi" default (never re-sniffed — the latent bug) must print English,
    not Sindhi labels/RTL."""
    from app.api.compose import _paper_language

    english_paper = {
        "header": {
            "institution_name_verbatim": "Public School",
            "exam_title": "Annual Examination 2026",
            "class_or_grade": "Class 5",
            "subject_name": "English",
            "total_marks": 50,
        },
        "sections": [
            {
                "section_title": "Section A",
                "items": [
                    {
                        "question_number": "1",
                        "question_text_verbatim": "Choose the correct answer",
                        "options": ["cat", "dog", "bat", "hat"],
                        "assigned_marks": 1,
                    }
                ],
            }
        ],
    }
    assert _paper_language(english_paper, "sindhi") == "english"


def test_paper_language_sniff_empty_paper_falls_back():
    """A contentless paper falls back to the session hint."""
    from app.api.compose import _paper_language

    assert _paper_language({"header": {}, "sections": []}, "urdu") == "urdu"
    assert _paper_language(None, "english") == "english"


def test_paper_language_sniff_honorific_stays_english():
    """ﷺ (U+FDFA) lives OUTSIDE the Arabic block — an English paper carrying
    the honorific must still sniff as English."""
    from app.api.compose import _paper_language

    paper = {
        "header": {"exam_title": "Islamic Studies Test"},
        "sections": [
            {
                "section_title": "Section A",
                "items": [
                    {
                        "question_text_verbatim": "The Prophet Muhammad ﷺ was born in",
                        "options": ["Makkah", "Madinah", "Taif", "Yemen"],
                        "assigned_marks": 1,
                    }
                ],
            }
        ],
    }
    assert _paper_language(paper, "sindhi") == "english"


def test_system_prompt_carries_camera_signal_in_every_state():
    """The ===SUGGEST_CAMERA=== instruction lives in the BASE system prompt,
    not only the pre-paper chat addendum — a teacher refining an existing
    paper who mentions a photo must still get the camera chip (found in
    production E2E: post-paper turns never emitted the marker)."""
    from app.services.compose_engine import (
        SUGGEST_CAMERA,
        SYSTEM_PROMPT,
        _CHAT_ADDENDUM,
    )

    assert SUGGEST_CAMERA in SYSTEM_PROMPT
    assert "PHOTOS (any time" in SYSTEM_PROMPT
    # the addendum keeps its own (contextual) copy for the intake phase
    assert SUGGEST_CAMERA in _CHAT_ADDENDUM


# ---------------------------------------------------------------------------
# 7. the interrogation gate (user mandate: "if someone say make a or compose
#    me a paper so interrogate them") + the pdf-manipulation skills
# ---------------------------------------------------------------------------

def _tiny_pdf(pages: int) -> bytes:
    """A real multi-page PDF (reportlab) for the file-skill API tests."""
    import io

    from reportlab.pdfgen import canvas as pdfcanvas

    buf = io.BytesIO()
    c = pdfcanvas.Canvas(buf)
    for i in range(pages):
        c.drawString(100, 700, f"Test page {i + 1}")
        c.showPage()
    c.save()
    return buf.getvalue()


def _pdf_data_url(payload: bytes) -> str:
    import base64

    return "data:application/pdf;base64," + base64.b64encode(payload).decode()


def test_api_interrogation_gate_blocks_blind_compose(client, fake_agent):
    """The user mandate at the API: 'make a paper' with NO essentials, NO
    photo -> the gate blocks compose_paper server-side; the strong model is
    NEVER called; the model's question reaches the teacher; no paper exists."""
    fake_agent["script"] = [
        {"calls": [{"name": "compose_paper", "args": {}}], "text": ""},
        {"text": "Kis class ke liye hai, aur kitne marks? (Which class and how many marks?)"},
    ]
    res = client.post(
        "/api/compose",
        json={"first_message": "make me a paper", "mode": "chat"},
        headers={"x-institution-id": "inst-gate"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["paper"] is None
    assert fake_agent["compose_calls"] == 0  # the strong model was never burned
    assert "Kis class" in body["messages"][-1]["text"]
    # the blocked tool result reached the model as a function response
    second = fake_agent["agent_contents"][1]
    fn_parts = [p for p in second[2].parts if getattr(p, "function_response", None)]
    assert fn_parts, "the gate verdict must ride back as a function response"
    resp = fn_parts[0].function_response.response
    assert resp["ok"] is False
    assert resp["blocked_by_interrogation"] is True
    assert "total_marks" in resp["missing_essentials"]


def test_api_interrogation_gate_releases_on_assumptions_ok(client, fake_agent):
    """The escape hatch: compose_paper(assumptions_ok=true) — the impatient
    teacher path — composes in the same turn."""
    fake_agent["script"] = [
        {"calls": [{"name": "compose_paper", "args": {"assumptions_ok": True}}], "text": ""},
        {"text": "Here it is ✓"},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "bas bana do — just make it", "mode": "chat"},
        headers={"x-institution-id": "inst-gate"},
    ).json()
    assert body["paper"] is not None
    assert fake_agent["compose_calls"] == 1


def test_api_pdf_files_ride_through_merge_and_download(client, fake_agent):
    """The pdf-manipulation skills end-to-end at the API: two real PDFs ride
    WITH the message, the agent's merge_pdfs produces one downloadable file
    (file_ready event -> GET /compose/files/{id}), and the produced bytes
    are the merged pages."""
    fake_agent["script"] = [
        {"calls": [{"name": "merge_pdfs"}], "text": ""},
        {"text": "Merged ✓ — dono files aik ho gayin."},
    ]
    res = client.post(
        "/api/compose",
        json={
            "first_message": "merge these two papers into one file",
            "files": [
                {"name": "paper-a.pdf", "data_url": _pdf_data_url(_tiny_pdf(2))},
                {"name": "paper-b.pdf", "data_url": _pdf_data_url(_tiny_pdf(3))},
            ],
        },
        headers={"x-institution-id": "inst-files"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    # the teacher turn is auditable (names only — bytes never ride the log)
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][0]
    assert teacher["meta"]["file_names"] == ["paper-a.pdf", "paper-b.pdf"]
    # the file_ready event carries the download id
    last_meta = body["messages"][-1]["meta"]
    ready = [e for e in last_meta["tool_events"] if e["type"] == "file_ready"]
    assert len(ready) == 1
    assert ready[0]["filename"] == "merged.pdf"
    assert ready[0]["pages"] == 5
    assert ready[0]["kind"] == "merged"
    file_id = ready[0]["file_id"]
    # the produced file downloads as real PDF bytes
    dl = client.get(f"/api/compose/files/{file_id}", headers={"x-institution-id": "inst-files"})
    assert dl.status_code == 200, dl.text
    assert dl.headers["content-type"].startswith("application/pdf")
    assert dl.content[:4] == b"%PDF"
    from pypdf import PdfReader
    import io as _io

    assert len(PdfReader(_io.BytesIO(dl.content)).pages) == 5
    assert 'filename="merged.pdf"' in dl.headers.get("content-disposition", "")
    # institution scoping: another institution cannot download it
    other = client.get(f"/api/compose/files/{file_id}", headers={"x-institution-id": "inst-other"})
    assert other.status_code == 404
    # unknown file id -> the honest rotation 404
    missing = client.get("/api/compose/files/nope", headers={"x-institution-id": "inst-files"})
    assert missing.status_code == 404


def test_api_extract_pages_split_and_watermark(client, fake_agent):
    """extract_pdf_pages with a range -> one extracted file; watermark_pdf
    with no attachment stamps the CURRENT artifact instead."""
    sid = client.post("/api/compose", json={"mode": "instant"}, headers={"x-institution-id": "inst-files"}).json()["id"]
    # seed a paper so the artifact-watermark path has something to stamp
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "make it"},
        headers={"x-institution-id": "inst-files"},
    )
    # extract page 2 of an attached 3-page PDF
    fake_agent["script"] = [
        {"calls": [{"name": "extract_pdf_pages",
                    "args": {"file": "test.pdf", "pages": "2"}}], "text": ""},
        {"text": "Page 2 nikal di ✓"},
    ]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={
            "text": "extract page 2",
            "files": [{"name": "test.pdf", "data_url": _pdf_data_url(_tiny_pdf(3))}],
        },
        headers={"x-institution-id": "inst-files"},
    ).json()
    ready = [e for e in body["messages"][-1]["meta"]["tool_events"] if e["type"] == "file_ready"]
    assert len(ready) == 1
    assert ready[0]["pages"] == 1
    assert ready[0]["kind"] == "extracted"
    assert "test-pages-2.pdf" in ready[0]["filename"]
    dl = client.get(f"/api/compose/files/{ready[0]['file_id']}", headers={"x-institution-id": "inst-files"})
    assert dl.status_code == 200
    from pypdf import PdfReader
    import io as _io

    assert len(PdfReader(_io.BytesIO(dl.content)).pages) == 1

    # watermark the CURRENT artifact (no file attached) — the session's paper
    fake_agent["script"] = [
        {"calls": [{"name": "watermark_pdf", "args": {"text": "Govt High School"}}], "text": ""},
        {"text": "Watermark laga diya ✓"},
    ]
    body2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "is par school ka naam laga dein"},
        headers={"x-institution-id": "inst-files"},
    ).json()
    ready2 = [e for e in body2["messages"][-1]["meta"]["tool_events"] if e["type"] == "file_ready"]
    assert len(ready2) == 1
    assert ready2[0]["kind"] == "watermarked"
    assert ready2[0]["filename"] == "watermarked-paper.pdf"
    dl2 = client.get(f"/api/compose/files/{ready2[0]['file_id']}", headers={"x-institution-id": "inst-files"})
    assert dl2.status_code == 200
    assert dl2.content[:4] == b"%PDF"
    assert len(PdfReader(_io.BytesIO(dl2.content)).pages) >= 1


def test_api_bad_pdf_attachment_422(client, fake_agent):
    """A corrupt PDF attachment -> the pdf skill's teacher-facing message as
    a friendly 422; nothing is persisted."""
    sid = client.post("/api/compose", json={}, headers={"x-institution-id": "inst-files"}).json()["id"]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={
            "text": "merge this",
            "files": [{"name": "broken.pdf", "data_url": _pdf_data_url(b"not a pdf at all")}],
        },
        headers={"x-institution-id": "inst-files"},
    )
    assert res.status_code == 422
    assert "not a readable PDF" in res.json()["detail"]


def test_api_pdf_only_turn_accepted(client, fake_agent):
    """A PDF-only turn (empty composer) is valid exactly like a photo-only
    turn — the single model validator gate covers files too."""
    fake_agent["script"] = [{"text": "Files mil gayin — kya karna hai?"}]
    sid = client.post("/api/compose", json={}, headers={"x-institution-id": "inst-files"}).json()["id"]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": None, "files": [{"name": "a.pdf", "data_url": _pdf_data_url(_tiny_pdf(1))}]},
        headers={"x-institution-id": "inst-files"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][0]
    assert teacher["meta"]["file_names"] == ["a.pdf"]


# ---------------------------------------------------------------------------
# multi-image turns + the images[] wire field (user mandate: "add as many
# images or docs they wants")
# ---------------------------------------------------------------------------

def test_api_multi_image_turn_stamps_all_photos(client, fake_agent):
    """A turn carrying the camera photo AND tray images: the teacher message
    stores the full list (meta.images, first duplicated under
    image_data_url) and the agent sees ONE decoded part per photo."""
    fake_agent["script"] = [{"text": "I can see all three pages."}]
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    urls = [
        _png_data_url(b"\x89PNG\r\n\x1a\n fake-1"),
        _png_data_url(b"\x89PNG\r\n\x1a\n fake-2"),
        _png_data_url(b"\x89PNG\r\n\x1a\n fake-3"),
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "teen pages", "image_data_url": urls[0],
              "images": [{"data_url": u} for u in urls[1:]]},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][-1]
    assert teacher["meta"]["image_data_url"] == urls[0]
    assert teacher["meta"]["images"] == urls
    # every photo rides the agent contents as its own part: 3 images + text
    first_call_contents = fake_agent["agent_contents"][0]
    parts = first_call_contents[0].parts
    assert len(parts) == 4
    assert [p.inline_data.data for p in parts[:3]] == [
        b"\x89PNG\r\n\x1a\n fake-1", b"\x89PNG\r\n\x1a\n fake-2", b"\x89PNG\r\n\x1a\n fake-3",
    ]
    assert body["messages"][-1]["meta"]["image_processed"] is True


def test_api_images_only_turn_accepted(client, fake_agent):
    """The gate accepts an images-only turn exactly like the photo-only
    fix — attachments ride, text goes out null, nothing 422s."""
    fake_agent["script"] = [{"text": "Got the photos."}]
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"images": [{"data_url": _png_data_url(b"\x89PNG\r\n\x1a\n fake")}]},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    teacher = [m for m in body["messages"] if m["role"] == "teacher"][-1]
    assert teacher["text"] == ""
    assert teacher["meta"]["image_data_url"].startswith("data:image/png;base64,")


def test_api_rejects_more_than_six_images(client):
    """The schema caps the tray at 6 images per message — a 7-image body is
    rejected before decode (the protective field constraint)."""
    sid = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"images": [{"data_url": _png_data_url(b"\x89PNG\r\n\x1a\n fake")} for _ in range(7)]},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 422


def test_api_select_version_swaps_main_deterministically(client, fake_agent):
    """The paper-set tabs' 'Make main' — a REAL worker swap: the chosen
    version becomes the session paper (what download/share render); no model
    call involved; the set stays on the stored paper."""
    v1 = json.loads(json.dumps(GOOD_PAPER))
    v2 = json.loads(json.dumps(GOOD_PAPER))
    v2["header"] = dict(v2.get("header") or {})
    v2["header"]["exam_title"] = "VERSION TWO MARKER"
    main = json.loads(json.dumps(GOOD_PAPER))
    main["paper_set"] = [
        {"category": "easy", "paper": v1},
        {"category": "hard", "paper": v2},
    ]
    main["main_index"] = 0
    fake_agent["compose_paper"] = main
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Dono versions tayyar hain ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "ڪلاس 5 جو سنڌي پرچو: 20 MCQs — ٻه نسخا", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    res = client.post(
        f"/api/compose/{sid}/select_version",
        json={"version": 2},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["paper"]["header"]["exam_title"] == "VERSION TWO MARKER"
    assert body["paper"]["main_index"] == 1
    assert len(body["paper"]["paper_set"]) == 2
    # out of range -> 422; a session without a set -> 404
    assert client.post(
        f"/api/compose/{sid}/select_version", json={"version": 9},
        headers={"x-institution-id": "inst-compose"},
    ).status_code == 422
    fake_agent["compose_paper"] = None
    sid2 = client.post(
        "/api/compose",
        json={"first_message": "ڪلاس 5 جو سنڌي پرچو: 20 MCQs", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    assert client.post(
        f"/api/compose/{sid2}/select_version", json={"version": 1},
        headers={"x-institution-id": "inst-compose"},
    ).status_code == 404


# ---------------------------------------------------------------------------
# THE CONVERSATIONAL EDIT, END TO END AT THE API (user mandate: "make it
# work and test until it is working") — the FULL loop the teacher runs:
# chat create -> conversational edit -> the SESSION's paper really changed
# and stays changed on a fresh GET. Plus the safety-net path and the
# no-fake-change discipline through the real router.
# ---------------------------------------------------------------------------

def test_api_conversational_edit_round_trip(client, fake_agent):
    """create -> edit_artifact(ops) -> the session's paper REALLY changed,
    the response carries it, and a fresh GET proves it persisted."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    before = client.get(
        f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}
    ).json()
    assert "date_or_session" not in (before["paper"]["header"] or {})

    # the engine answers with SURGICAL OPS — the worker mutates for real
    fake_agent["edit_artifact"] = {
        "mode": "ops",
        "ops": [
            {"op": "set_header", "field": "date_or_session",
             "value": "25 March 2026"},
            {"op": "edit_question", "match": "1", "marks": 2},
        ],
    }
    fake_agent["script"] = [
        {"calls": [{"name": "edit_artifact",
                    "args": {"change_request": "date 25 March kar do aur pehle sawal ke marks 2 karo"}}],
         "text": ""},
        {"text": "Date 25 March kar di hai aur marks bhi."},
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "date 25 March kar do aur pehle sawal ke marks 2 karo"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["paper"]["header"]["date_or_session"] == "25 March 2026"
    # marks discipline held across the API boundary too
    assert body["paper"]["header"]["total_marks"] == 21  # 19x1 + 2
    # the event reports what REALLY applied (the truth the chip shows)
    events = body["messages"][-1]["meta"]["tool_events"]
    edit_event = next(e for e in events if e["type"] == "paper_composed")
    assert edit_event["edited"] is True and edit_event["path"] == "ops"
    assert len(edit_event["applied"]) == 3  # header + marks + recompute
    # PERSISTED: a fresh GET shows the edited paper, not the stale one
    after = client.get(
        f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}
    ).json()
    assert after["paper"]["header"]["date_or_session"] == "25 March 2026"
    assert after["paper"]["header"]["total_marks"] == 21


def test_api_conversational_edit_safety_net_round_trip(client, fake_agent):
    """FOUND LIVE: the lite model answers the edit with ZERO tool calls and
    claims it in words. Through the REAL router, the net runs the pipeline
    on the teacher's own words — the session's paper really moves."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    fake_agent["edit_artifact"] = {
        "mode": "ops",
        "ops": [{"op": "set_header", "field": "date_or_session",
                 "value": "1 April 2026"}],
    }
    fake_agent["script"] = [
        {"text": "Date change kar diya hai ✓ — 1 April 2026."},  # NO tool call
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "please change the exam date to 1 April 2026"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    assert res.json()["paper"]["header"]["date_or_session"] == "1 April 2026"
    events = res.json()["messages"][-1]["meta"]["tool_events"]
    assert any(
        e["type"] == "paper_composed" and e.get("inferred") for e in events
    )
    after = client.get(
        f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}
    ).json()
    assert after["paper"]["header"]["date_or_session"] == "1 April 2026"


def test_api_conversational_edit_no_change_is_honest(client, fake_agent):
    """The engine returns the artifact unchanged — the session's paper is
    NEVER overwritten with a fake success and the turn stays clean."""
    fake_agent["script"] = [
        {"calls": COMPOSE_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    stored = client.get(
        f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}
    ).json()["paper"]
    fake_agent["edit_artifact"] = stored  # identity answer
    fake_agent["script"] = [
        {"calls": [{"name": "edit_artifact",
                    "args": {"change_request": "make it harder"}}], "text": ""},
        {"text": "Maaf kijiye — change nahi hua, dobara kehein."},
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "make it harder"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    # two engine attempts (attempt + corrective retry), zero fake success
    assert len(fake_agent["edit_retry_notes"]) == 2
    assert "FAILED to change" in fake_agent["edit_retry_notes"][1]
    assert body["paper"] == stored  # byte-for-byte the stored paper
    events = body["messages"][-1]["meta"]["tool_events"]
    assert not any(
        e["type"] == "paper_composed" and e.get("edited") for e in events
    )
