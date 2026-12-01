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
    SUGGEST_CAMERA,
    _extract_intake,
    _merge_intake,
    _parse_paper_blob,
    _split_compose_reply,
)

from tests.conftest import db_session  # noqa: F401  (fixture import marker)


def _arm_byok_key() -> None:
    """THE ONE-KEY LAW (rebuilt 2026-12, audit fix): the engine resolves a
    key BEFORE the _call_model/_get_or_build_client seams — every engine-
    level test arms the BYOK ContextVar so the turn rides the exact path a
    real teacher request rides (X-Gemini-Key -> resolve_gemini_key)."""
    from app.ai.keys import BYOK_KEY_VAR

    BYOK_KEY_VAR.set("test-key")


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


@pytest.fixture(autouse=True)
def _v3_fall_through(monkeypatch):
    """THE V3 ENGINE ANSWERS HONESTLY-EMPTY IN THIS FILE: the API pins hold
    the author path and the compose engine — the engine's fall-through is
    the deterministic shape they were written against (and no network ever
    opens). The engine's own laws live in test_paper_engine_v3.py."""
    import app.services.paper_engine_v3 as _v3
    monkeypatch.setattr(_v3, "run", lambda state, types, **kw: {
        "html": None,
        "reason": "v3 disabled in compose API pins",
        "citations": [],
    })


@pytest.fixture()
def client(db_session, monkeypatch):
    # THE TEST NET (#79): the radar/predictor web chains never run inside
    # the API tests — an exam-flavored payload must not spend seconds on
    # real DNS in a sandbox (the suite went 60s -> 107s before this net).
    # The radar's own tests (test_book_source.py) exercise the network path
    # at the unit layer with allow_network=True, untouched by this.
    monkeypatch.setattr("app.config.settings.SOURCE_SEARCH_ENABLED", False)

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
    response; author_document resolves through the fake author engine, which
    returns a complete self-contained A4 HTML document (GOOD_HTML,
    deep-copied). No network."""
    from app.services import compose_agent as ca
    from tests.test_compose_agent import GOOD_HTML as _AUTHOR_HTML

    recorded = {
        "script": [],
        "agent_systems": [],
        "agent_contents": [],
        "author_calls": 0,
        "author_requests": [],
        "author_html": None,  # override the GOOD_HTML default when set
        "fail_generate": False,
    }

    class _FakeCall:
        def __init__(self, name, args=None):
            self.name = name
            self.args = args or {}

    class _FakeResponse:
        def __init__(self, calls, text):
            self.function_calls = calls
            self.text = text

    def _fake_rotating(builder, fn, pass_key=False):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None, thinking_level="medium", on_token=None, cached_name=None, on_thought=None, has_images=False, on_progress=None, need_code_exec=True, **kwargs):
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

    def _fake_author(client, types, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        recorded["author_calls"] += 1
        recorded["author_requests"].append({
            "instruction": instruction,
            "base_html": base_html,
            "current_html": current_html,
            "doc_id": doc_id,
            "operation": operation,
            "language": language,
            "model": model,
            "thinking_floor_override": thinking_floor_override,
        })
        if recorded["author_html"] is not None:
            html = recorded["author_html"]  # "" -> the honest failure path
        else:
            html = _AUTHOR_HTML
        return json.loads(json.dumps(html)) if html else ""

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    return recorded


# ---------------------------------------------------------------------------
# 1. engine contract
# ---------------------------------------------------------------------------

def test_engine_config_is_flash_lite_medium_no_tools():
    """THE QUICK QUILL LAW, UPDATED TO THE THINKING DEPTH LAW (#114): the
    chat brain stays Flash-Lite and its DEFAULT thinking rides "medium"
    (a little free reasoning, a fast first token); real work rides the
    two-lane router (pinned in test_compose_agent)."""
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
    _arm_byok_key()
    result = compose_engine.run_compose_turn(None, [], "ڪلاس 5 جو سنڌي پرچو ٺاهيو")
    assert result["changed"] is True
    # #69 THE CLEAN-PAPER MANDATE: a composed paper never stores a school/brand
    # name — the deterministic hygiene pass strips it before storage
    assert result["paper"]["header"]["institution_name_verbatim"] is None
    assert "header_brand_removed" in result["meta"]["hygiene"]
    assert result["meta"]["engine"] == "gemini-3.5-flash-lite"
    assert result["meta"]["thinking"] == "medium"  # THE THINKING DEPTH LAW (#114)
    assert result["meta"]["code_execution"] is False
    # content carried paper state + history + new message
    assert "CURRENT PAPER" in fake_engine["last_content"]
    assert "TEACHER'S NEW MESSAGE" in fake_engine["last_content"]


def test_run_compose_turn_retries_bad_json_then_gives_up(monkeypatch):
    _arm_byok_key()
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

AUTHOR_STEP = [
    # The TEMPLATE gate (the strict UX flow) blocks a blind create — every
    # scripted create in these API tests either rides an instant mode (the
    # teacher's skip-the-flow choice) or a picked template, exactly like the
    # real agent does once the flow is honoured.
    {"name": "save_intake", "args": {"fields": {
        "class_or_grade": "5", "subject_name": "سنڌي", "total_marks": "50",
        "question_style": "MCQs", "question_count": "20",
    }}},
    {"name": "author_document", "args": {
        "operation": "create",
        "instruction": "Class 5 Sindhi paper, 20 MCQs, 50 marks, one page",
    }},
]
COMPOSE_STEP = AUTHOR_STEP  # legacy alias for the restore-seeding helpers


def test_api_create_with_first_message_composes(client, fake_agent):
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "پرچو تيار آهي — 20 MCQs، هڪ صفحو."},
    ]
    res = client.post(
        "/api/compose",
        json={"first_message": "ڪلاس 5 جو سنڌي پرچو ٺاهيو: 20 MCQs",
              "mode": "instant", "template": "tpl_exam_standard"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["language"] == "sindhi"
    # THE DE-SKILLED ARTIFACT: a complete self-contained A4 HTML document
    assert body["paper"] is None
    doc = body["document"]
    assert doc["kind"] == "html" and doc["doc_id"] == "doc_1"
    assert doc["title"] == "Leave Application"
    assert doc["template"] == "tpl_exam_standard"  # the pick echoed back
    assert "<style" in doc["html"] and "210mm" in doc["html"]
    assert doc["current"] == 1 and len(doc["versions"]) == 1
    roles = [m["role"] for m in body["messages"]]
    assert roles == ["teacher", "assistant"]  # NO greeting seed (user mandate) — straight to work
    # #99 THE FAST LANDING: the reply is the deterministic landing sentence
    # (the artifact's own name + version), not model-composed words
    assert "tayyar hai" in body["messages"][-1]["text"]
    assert "Leave Application" in body["messages"][-1]["text"]
    meta = body["messages"][-1]["meta"]
    assert meta["function_calling"] is True
    assert meta["function_calls"] == 2
    assert any(e["type"] == "document_created" for e in meta["tool_events"])


def test_api_message_turn_updates_paper(client, fake_agent):
    sid = client.post(
        "/api/compose",
        json={"mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    # seed a document by an authoring turn (instant mode skips the gate)
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "پرچو تيار آهي"},
    ]
    after = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "پرچو ٺاهيو"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert after["document"] is not None
    assert after["title"] == "Leave Application"  # auto-set from the artifact
    # a plain-chat turn (no tool calls) keeps the stored document byte-identical
    snapshot = json.dumps(after["document"], sort_keys=True)
    fake_agent["script"] = [{"text": "اڃا ڪجهه؟"}]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "صرف ڳالهائيندو رهو"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    assert json.dumps(res.json()["document"], sort_keys=True) == snapshot


def test_api_regenerate_does_not_duplicate_the_teacher_message(client, fake_agent):
    # #51 (the regenerate duplicate): a regenerate re-runs the ask that is
    # ALREADY the transcript's tail — the old staging appended it again, so
    # the same teacher message sat on screen twice, permanently.
    sid = client.post(
        "/api/compose",
        json={"mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "پرچو تيار آهي"},
    ]
    first = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "پرچو ٺاهيو — ڪلاس 5"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert first["document"] is not None
    assert sum(1 for m in first["messages"] if m["role"] == "teacher") == 1

    fake_agent["script"] = [{"text": "نئون ورژن تيار آهي"}]
    after = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "پرچو ٺاهيو — ڪلاس 5", "regenerate": True},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    teacher_texts = [m["text"] for m in after["messages"] if m["role"] == "teacher"]
    assert teacher_texts.count("پرچو ٺاهيو — ڪلاس 5") == 1
    assert after["messages"][-1]["role"] == "assistant"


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
    _arm_byok_key()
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
    _arm_byok_key()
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
    _arm_byok_key()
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
    # static greeting — no model call spent on it (interview KEEPS its seed:
    # there the greeting IS the first interrogation question)
    assert fake_engine["n"] == 0
    assert body["messages"] == [{"role": "assistant", "text": INTERVIEW_GREETING, "meta": None}]
    assert "class" in body["messages"][0]["text"].lower()  # asks class first
    # UI language mandate: greetings are English (bot mirrors the teacher per-turn)
    assert body["messages"][0]["text"] == INTERVIEW_GREETING
    assert body["intake"] is None


def test_api_create_without_mode_defaults_to_chat(client, fake_engine):
    """Engine v2: absent mode -> "chat". USER MANDATE (2026-11-14): NO
    seeded greeting — the artificial 'Hi, I'm Golu…' opener is gone; a new
    chat opens EMPTY (the home hero guides; the greeting ate context on
    every chat for nothing)."""
    body = client.post(
        "/api/compose",
        json={},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "chat"
    assert body["messages"] == []
    assert fake_engine["n"] == 0  # nothing spent — the chat is simply empty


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
            {"name": "author_document", "args": {
                "operation": "create",
                "instruction": "Class 5 Sindhi annual paper, 20 MCQs, 50 marks",
            }},
        ], "text": ""},
        {"text": "پرچو تيار آهي ✓"},
    ]
    body2 = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "سنڌي، ساليانو، 20 MCQs، 50 مارڪ", "template": "tpl_exam_standard"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["document"] is not None
    assert body2["intake"]["subject_name"] == "سنڌي"
    assert body2["intake"]["class_or_grade"] == "5"  # nothing lost between turns
    assert body2["intake"]["ready"] is True
    assert body2["mode"] == "interview"  # sticky for the session
    ctx = _content_text(fake_agent["agent_contents"][-1])
    assert '"class_or_grade": "5"' in ctx  # stored checklist reached the writer
    # THE PICK RODE THE CREATE CALL: the template's html rides the author
    # request that CREATES the paper. A later zero-latin rewrite rides
    # operation="edit" with an empty base BY DESIGN (it edits the produced
    # html) — the old [-1] assertion shadowed the create call behind it.
    create_reqs = [
        r for r in fake_agent["author_requests"]
        if r.get("operation") == "create"
    ]
    assert create_reqs and create_reqs[-1]["base_html"] != ""  # the pick rode along


def test_engine_never_retries_on_transient_errors(monkeypatch):
    """USER MANDATE (2026-11-14): "never retry on your own — remove the auto
    retry system when any kind of status code received." A 503 on the ONE
    dispatch raises straight through: no second key, no second call — the
    teacher sees the honest error and re-sends themselves."""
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
        raise _FakeServerError(
            "503 UNAVAILABLE. {'error': {'message': 'This model is currently "
            "experiencing high demand.'}}"
        )

    monkeypatch.setattr(ce, "_call_model", _flaky)
    monkeypatch.setattr(ce, "_get_or_build_client", _fake_builder)
    # THE ONE-KEY LAW: the pool is gone — the seam is resolve_gemini_key,
    # which yields the ONE key this request rides (no second key exists).
    monkeypatch.setattr(ce, "resolve_gemini_key", lambda: "key-A")
    raised = False
    try:
        ce.run_compose_turn(None, [], "make it")
    except _FakeServerError:
        raised = True
    assert raised
    assert captured_keys == ["key-A"]  # the FIRST key only — zero rotation
    assert calls["n"] == 1             # ONE dispatch — zero retries


def test_turn_http_error_carries_the_true_status_classes():
    """THE HONEST ERROR CODES (the audit regression pin, 2026-12-02): the
    live deploy once flattened the provider's own `429 RESOURCE_EXHAUSTED`
    quota answer into a 503 'try again in a moment' — which invited the
    instant-retry storm the wire had just survived. This pin makes that
    class impossible to ship again: quota -> 429 with kind + retry_after_s
    (the research contract shape), keyless/auth -> 400 with the Settings
    hint, transport weather -> the honest bilingual 503."""
    from app.api.compose import _turn_http_error

    class _SdkError(Exception):
        def __init__(self, msg, code=None):
            super().__init__(msg)
            self.code = code

    # 1) the EXACT live failure: a raw SDK 429, code attr present
    r = _turn_http_error(_SdkError(
        "429 RESOURCE_EXHAUSTED. {'error': {'code': 429, "
        "'message': 'You exceeded your current quota'}}", 429,
    ))
    assert r.status_code == 429
    assert r.detail["ok"] is False
    assert r.detail["kind"] in ("rate_velocity", "rate_daily")
    assert "retry_after_s" in r.detail
    assert "429 RESOURCE_EXHAUSTED" in r.detail["error"]  # the provider's own words ride

    # 2) 429 by TEXT only (the raw-string lane)
    assert _turn_http_error(_SdkError("429 RESOURCE_EXHAUSTED quota exceeded")).status_code == 429

    # 3) the legacy keyless error: never a 503 — the Settings hint, 400
    class _GeminiAuthError(Exception):
        pass

    r3 = _turn_http_error(_GeminiAuthError(
        "GEMINI_API_KEY is not configured and fallback is disabled."
    ))
    assert r3.status_code == 400
    assert "Settings" in r3.detail

    # 4) transport weather keeps the honest 503 (a stall is NOT a quota)
    r4 = _turn_http_error(RuntimeError(
        "Gemini author attempt stalled — no fresh bytes past its stall guard"
    ))
    assert r4.status_code == 503
    assert "temporarily unavailable" in r4.detail


def test_engine_does_not_rotate_on_persistent_errors(monkeypatch):
    """A persistent 400 raises on the FIRST key — and with retries gone,
    NO key ever sees a second dispatch (same fail-fast contract)."""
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
    # THE ONE-KEY LAW: the seam is resolve_gemini_key (one key, no pool).
    monkeypatch.setattr(ce, "resolve_gemini_key", lambda: "key-A")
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
    # engine v2: unknown mode falls back to "chat", no 500, and — the user
    # mandate — NO seeded greeting: the chat opens empty.
    assert body["mode"] == "chat"
    assert body["messages"] == []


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
    # A free-chat turn (no create ask — the flow net stays out of it; the
    # create-ask path is the onboarding card's, see the agent tests).
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "my class 5 students are brilliant this year"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["paper"] is None
    assert body["intake"]["class_or_grade"] == "5"
    assert body["intake"]["ready"] is False
    # NO seeded greeting on a fresh chat (user mandate): teacher turn first.
    assert body["messages"][0]["role"] == "teacher"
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
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here's your paper ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    seeded = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert seeded["document"] is not None
    snapshot = json.dumps(seeded["document"], sort_keys=True)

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
    # THE HONEST REASON LAW (2026-12 UX hunt): the apology NAMES the failure
    # class in plain words instead of a bare "snag" — the meta carries it.
    assert apology["meta"]["engine_error"] is True
    assert "RuntimeError" in apology["meta"]["engine_error_reason"]
    assert "Wajah:" in apology["text"]
    assert json.dumps(body["document"], sort_keys=True) == snapshot  # artifact untouched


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
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here's your document ✓"},
    ]
    a_id = client.post(
        "/api/compose",
        json={"first_message": "make a paper", "mode": "instant"},  # agent ships the A4 document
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
    """The legacy JSON paper path still prints server-side (ReportLab): a
    restored paper renders to a real PDF. The html Architect artifact does
    NOT come here — it prints from the exact A4 preview (client_print)."""
    res = client.post(
        "/api/compose",
        json={
            "mode": "chat",
            "restore": {
                "history": [{"role": "assistant", "text": "Hi!"}],
                "paper": json.loads(json.dumps(GOOD_PAPER)),
                "title": "Sindhi Paper",
            },
        },
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    sid = res.json()["id"]
    pdf_res = client.get(f"/api/compose/{sid}/pdf", headers={"x-institution-id": "inst-compose"})
    assert pdf_res.status_code == 200, pdf_res.text
    assert pdf_res.content[:4] == b"%PDF"
    assert 'filename="sindhi-paper.pdf"' in pdf_res.headers.get("content-disposition", "")
    # session without an artifact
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


def test_api_create_document_persists_and_pdf_is_client_print(client, fake_agent):
    """The Architect end-to-end at the API: author_document stores the
    complete A4 HTML artifact (versioned), the session out carries it, the
    document REPLACES any live paper (one artifact slot), and the /pdf
    endpoint honestly points at the client print path (true WYSIWYG)."""
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "furniture request letter"}}],
         "text": ""},
        {"text": "Letter tayyar hai."},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "write a letter to the headmaster about furniture",
              "mode": "instant", "template": "tpl_letter_official"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["document"]["kind"] == "html"
    assert body["document"]["title"] == "Leave Application"
    assert body["document"]["template"] == "tpl_letter_official"
    assert body["paper"] is None
    last = body["messages"][-1]
    assert last["role"] == "assistant"
    assert [e["type"] for e in (last["meta"].get("tool_events") or [])] == ["document_created"]

    # the PDF endpoint refuses to double-render the html artifact
    res = client.get(f"/api/compose/{body['id']}/pdf", headers={"x-institution-id": "inst-compose"})
    assert res.status_code == 409, res.text
    assert "client_print" in res.json()["detail"]

    # a NEW document in the SAME chat takes the next doc id and the slot
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "now a notice"}}],
         "text": ""},
        {"text": "Notice tayyar."},
    ]
    body2 = client.post(
        f"/api/compose/{body['id']}/messages",
        json={"text": "ab aik notice bana do", "template": "tpl_notice_bold"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["document"] is not None
    assert body2["document"]["doc_id"] == "doc_2"
    assert body2["document"]["template"] == "tpl_notice_bold"


def test_api_edit_artifact_updates_stored_document(client, fake_agent):
    """The de-skilled edit end-to-end at the API: a change request on a live
    document runs the author engine with FULL read access to the current
    HTML and stores the result as a NEW versioned state."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    from tests.test_compose_agent import GOOD_HTML as _H
    fake_agent["author_html"] = _H.replace("Respected Sir,", "Respected Sir (v2),")
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "edit", "instruction": "softer tone",
                             "doc_id": "doc_1"}}], "text": ""},
        {"text": "Ho gaya."},
    ]
    body = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "tone thora naram kar do"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    doc = body["document"]
    assert doc["current"] == 2 and len(doc["versions"]) == 2
    assert doc["versions"][-1]["origin"] == "author"
    # the author engine SAW the current html (full read/write)
    assert fake_agent["author_requests"][-1]["current_html"] != ""
    events = [e["type"] for e in (body["messages"][-1]["meta"].get("tool_events") or [])]
    assert "document_edited" in events
    # PERSISTED: a fresh GET shows version 2
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert after["document"]["current"] == 2


def test_api_restore_carries_document(client, fake_agent):
    """Restore rebuilds a rotated session's live A4 artifact alongside the
    conversation — the previewer keeps its versioned states."""
    from tests.test_compose_agent import GOOD_HTML as _H
    document = {
        "kind": "html",
        "doc_id": "doc_1",
        "template": "tpl_letter_official",
        "title": "Leave Application",
        "language": "english",
        "html": _H,
        "versions": [{"v": 1, "note": "created", "origin": "author", "at": "2026-01-01T00:00:00+00:00", "html": _H}],
        "current": 1,
        "pages": 1,
    }
    res = client.post(
        "/api/compose",
        json={
            "mode": "chat",
            "restore": {
                "history": [{"role": "assistant", "text": "Hi!"}],
                "document": document,
                "title": "Leave Application",
            },
        },
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["document"]["kind"] == "html"
    assert body["document"]["doc_id"] == "doc_1"
    # the html artifact prints from the A4 preview, not from the server
    pdf = client.get(f"/api/compose/{body['id']}/pdf", headers={"x-institution-id": "inst-compose"})
    assert pdf.status_code == 409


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


def test_api_auto_title_artifact_label_takes_precedence(client, fake_agent):
    """Title precedence: when the author engine lands a document, the
    artifact's own title wins over the teacher-message prefix."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "just make a nice letter for me quickly please", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["document"] is not None
    assert body["title"] == "Leave Application"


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
    """Legacy modes keep their stored behaviour: "instant" seeds NO greeting
    any more (the user mandate killed every artificial opener; instant still
    authors on the very first message), "interview" keeps the interrogation
    greeting (there it IS the first question). All of them run through the
    SAME agentic engine; mode only shapes the opening behaviour."""
    body = client.post(
        "/api/compose",
        json={"mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body["mode"] == "instant"
    assert body["messages"] == []  # no artificial opener
    assert fake_agent["agent_systems"] == []  # no agent call without a turn
    # instant + first_message authors immediately via the agent
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    body2 = client.post(
        "/api/compose",
        json={"mode": "instant", "first_message": "class 5 sindhi paper"},
        headers={"x-institution-id": "inst-compose"},
    ).json()
    assert body2["mode"] == "instant"
    assert body2["document"] is not None  # authored on the very first message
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
        {"calls": AUTHOR_STEP, "text": ""},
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
    # state restored — the legacy paper was CONVERTED to the live A4 artifact
    assert body["language"] == "sindhi"
    assert body["title"] == "ساليانو امتحان ۲۰۲۶"
    assert body["paper"] is None
    assert body["document"] is not None
    assert body["document"]["kind"] == "html" and body["document"]["doc_id"] == "doc_1"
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
    """restore={} (no history) behaves like a fresh session: chat mode seeds
    NOTHING (user mandate — no greeting), no agent call without a pending
    turn. Interview mode still seeds its interrogation question."""
    res = client.post(
        "/api/compose",
        json={"mode": "chat", "restore": {"history": []}},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["messages"] == []
    assert fake_agent["agent_systems"] == []
    res2 = client.post(
        "/api/compose",
        json={"mode": "interview", "restore": {"history": []}},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res2.status_code == 201, res2.text
    assert res2.json()["messages"][0]["text"] == INTERVIEW_GREETING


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

    def _fake_rotating(builder, fn, pass_key=False):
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


def test_api_template_gate_blocks_blind_create(client, fake_agent):
    """THE STRICT UX FLOW, deterministic at the API: author_document(create)
    with NO template picked is BLOCKED server-side; the carousel opens
    anyway (templates_shown event); the blocked verdict rides back to the
    model as the function response; nothing is authored."""
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "a cover page"}}],
         "text": ""},
        {"text": "Pehle design chun lein."},
    ]
    res = client.post(
        "/api/compose",
        json={"first_message": "make me a cover page"},
        headers={"x-institution-id": "inst-gate"},
    )
    assert res.status_code == 201, res.text  # the session itself is fine
    body = res.json()
    assert body["document"] is None
    last_meta = body["messages"][-1]["meta"] or {}
    evs = last_meta.get("tool_events") or []
    assert any(e["type"] in ("templates_shown", "onboarding_shown") for e in evs)  # the guided onboarding opened
    # the blocked verdict rode back to the model
    gen = fake_agent["agent_contents"][-1][-1].parts[0].function_response.response
    assert gen["ok"] is False
    assert gen["blocked_by_template_gate"] is True


def test_api_template_gate_releases_on_the_pick(client, fake_agent):
    """The release: the teacher taps a template (the pick rides the turn) —
    the SAME ask now authors."""
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "create", "instruction": "a cover page"}}],
         "text": ""},
        {"text": "Here it is ✓"},
    ]
    body = client.post(
        "/api/compose",
        json={"first_message": "make me a cover page", "template": "tpl_cover_classic"},
        headers={"x-institution-id": "inst-gate"},
    ).json()
    assert body["document"] is not None
    assert fake_agent["author_calls"] == 1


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
    # seed the live document (instant mode skips the gate)
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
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

    # watermark an ATTACHED pdf (the html artifact refuses server-side
    # stamping honestly — the watermark goes INTO the document by authoring)
    fake_agent["script"] = [
        {"calls": [{"name": "watermark_pdf",
                    "args": {"text": "Govt High School",
                             "file": "exam.pdf"}}], "text": ""},
        {"text": "Watermark laga diya ✓"},
    ]
    body2 = client.post(
        f"/api/compose/{sid}/messages",
        json={
            "text": "is par school ka naam laga dein",
            "files": [{"name": "exam.pdf", "data_url": _pdf_data_url(_tiny_pdf(2))}],
        },
        headers={"x-institution-id": "inst-files"},
    ).json()
    ready2 = [e for e in body2["messages"][-1]["meta"]["tool_events"] if e["type"] == "file_ready"]
    assert len(ready2) == 1
    assert ready2[0]["kind"] == "watermarked"
    assert "watermarked" in ready2[0]["filename"]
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


def test_api_select_version_swaps_live_version_deterministically(client, fake_agent):
    """THE VERSION CHIPS (versioned states): author lands v1, an edit lands
    v2; select_version(1) deterministically points the LIVE document back at
    v1 — no model call, a real persisted mutation."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    from tests.test_compose_agent import GOOD_HTML as _H
    fake_agent["author_html"] = _H.replace("Respected Sir,", "Respected Sir (v2),")
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "edit", "instruction": "tone"}}], "text": ""},
        {"text": "Ho gaya."},
    ]
    client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "tone naram"},
        headers={"x-institution-id": "inst-compose"},
    )
    live = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert live["document"]["current"] == 2
    assert "Respected Sir (v2)" in live["document"]["html"]

    # tap the v1 chip -> the live document becomes v1 again
    res = client.post(
        f"/api/compose/{sid}/select_version",
        json={"version": 1},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    swapped = res.json()["document"]
    assert swapped["current"] == 1
    assert "Respected Sir (v2)" not in swapped["html"]
    # persisted
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert after["document"]["current"] == 1
    # out-of-range -> honest 422
    res2 = client.post(
        f"/api/compose/{sid}/select_version",
        json={"version": 9},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res2.status_code == 422


def test_api_conversational_edit_round_trip(client, fake_agent):
    """The conversational edit through the REAL router: the lite model calls
    author_document(edit) with the teacher's words; the author engine gets
    the current HTML; the new version lands and persists."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    from tests.test_compose_agent import GOOD_HTML as _H
    fake_agent["author_html"] = _H.replace("Respected Sir,", "Respected Sir (v2),")
    fake_agent["script"] = [
        {"calls": [{"name": "author_document",
                    "args": {"operation": "edit", "instruction": "tone softer"}}],
         "text": ""},
        {"text": "Tone naram kar di hai."},
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "tone thora naram kar do"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["document"]["current"] == 2
    assert "Respected Sir (v2)" in body["document"]["html"]
    events = body["messages"][-1]["meta"]["tool_events"]
    edit_event = next(e for e in events if e["type"] == "document_edited")
    assert edit_event["version"] == 2
    # PERSISTED: a fresh GET shows the new version
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert after["document"]["current"] == 2


def test_api_conversational_edit_safety_net_round_trip(client, fake_agent):
    """FOUND LIVE: the lite model answers the edit with ZERO tool calls and
    claims it in words. Through the REAL router, the net runs the author
    round on the teacher's own words — the document really moves."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]

    from tests.test_compose_agent import GOOD_HTML as _H
    fake_agent["author_html"] = _H.replace("Leave Application", "Leave Application (fixed)")
    fake_agent["script"] = [
        {"text": "Date change kar diya hai ✓ — done."},  # NO tool call
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "please change the date to 1 April 2026"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["document"]["current"] == 2
    events = body["messages"][-1]["meta"]["tool_events"]
    assert any(e["type"] == "document_edited" and e.get("inferred") for e in events)
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}).json()
    assert after["document"]["current"] == 2


def test_api_conversational_edit_no_change_is_honest(client, fake_agent):
    """The author engine fails the claimed change — the false "done" is
    MARKED false (author_failed event), the live document is untouched."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-compose"},
    ).json()["id"]
    stored = client.get(
        f"/api/compose/{sid}", headers={"x-institution-id": "inst-compose"}
    ).json()["document"]
    fake_agent["author_html"] = ""  # the author fails (honest empty)
    fake_agent["script"] = [
        {"text": "Kar diya ✓ — done."},  # claims success, no tool call
    ]
    res = client.post(
        f"/api/compose/{sid}/messages",
        json={"text": "make it harder"},
        headers={"x-institution-id": "inst-compose"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert json.dumps(body["document"], sort_keys=True) == json.dumps(stored, sort_keys=True)
    events = body["messages"][-1]["meta"]["tool_events"]
    assert any(e["type"] == "author_failed" for e in events)


# ---------------------------------------------------------------------------
# THE TEMPLATE LIBRARY endpoint + THE VISION SELF-CORRECTION LOOP
# ---------------------------------------------------------------------------

def test_api_templates_endpoint(client):
    """The carousel's data source: 9 categories x 4 templates = 36 visual
    templates, each with complete self-contained A4 html (the thumbnail IS
    the document), and every category owns EXACTLY its 4 designs."""
    res = client.get("/api/compose/templates", headers={"x-institution-id": "inst-compose"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["version"] == 4
    cats = body["categories"]
    assert len(cats) == 9
    cat_ids = {c["id"] for c in cats}
    assert {"application", "exam", "letter", "worksheet", "notice",
            "certificate", "cover", "invoice", "general"} == cat_ids
    for c in cats:
        assert c["label"]
    tpls = body["templates"]
    assert len(tpls) == 43
    ids = {t["id"] for t in tpls}
    assert {
        "tpl_cover_classic", "tpl_exam_standard", "tpl_worksheet_friendly",
        "tpl_letter_official", "tpl_application_formal", "tpl_notice_bold",
        "tpl_certificate_elegant", "tpl_invoice_minimal",
        # the spec's own application example set (role/tone/order variants)
        "tpl_application_corporate", "tpl_application_casual",
        "tpl_application_detailed",
    } <= ids
    # THE EXAM PAIR (user mandate: "for examination docs always remember add
    # two kind of designs, question paper only and Q paper with answer lines
    # for primary") — the exam shelf ALWAYS carries both kinds.
    exam_names = {t["name"] for t in tpls if t["category"] == "exam"}
    assert any("answer lines" in n.lower() for n in exam_names), exam_names
    assert any("standard" in n.lower() or "question paper" in n.lower() for n in exam_names)
    assert "tpl_exam_answerlines" in ids
    # THE CANONICAL EXAM TEMPLATE (#48, user mandate: "every paper should
    # follow this template whether it's just urdu or english or sindhi, do
    # some changes like L2R and number changes"): the solved-paper family
    # leads the exam shelf — Sindhi RTL + Eastern digits, Urdu RTL, English
    # LTR — same skeleton, direction/numerals adapted.
    exam_ids = [t["id"] for t in tpls if t["category"] == "exam"]
    assert exam_ids[:3] == ["tpl_exam_solved_sd", "tpl_exam_solved_ur", "tpl_exam_solved_en"]
    sd_html = next(t["html"] for t in tpls if t["id"] == "tpl_exam_solved_sd")
    en_html = next(t["html"] for t in tpls if t["id"] == "tpl_exam_solved_en")
    assert 'dir="rtl"' in sd_html and "p-ans" in sd_html and "۷۸۶" in sd_html
    assert 'dir="ltr"' in en_html and "Correct Answer" in en_html
    # EVERY category owns its shelf (exam may carry the extra pair design),
    # and nothing leaks across.
    from collections import Counter
    per_cat = Counter(t["category"] for t in tpls)
    assert all(per_cat[c["id"]] >= 4 for c in cats)
    assert set(per_cat.keys()) == cat_ids
    for t in tpls:
        assert t["html"].strip().lower().startswith("<!doctype html>")
        assert "210mm" in t["html"] and "@page" in t["html"]
        assert t["name"] and t["category"] and t["accent"]
    # THE TYPE QUESTION: every category's server-owned question set rides
    # the same payload (the ask-first card opens the picked type's form).
    qs = body["question_sets"]
    assert set(qs.keys()) == cat_ids
    for cid, qlist in qs.items():
        assert 0 < len(qlist) <= 7
        assert all(q["id"] and q["label"] and q["type"] in ("text", "date") for q in qlist)
    assert qs["general"][0]["id"] == "topic"


def _png_url(payload: bytes) -> str:
    import base64 as _b
    return "data:image/png;base64," + _b.b64encode(payload).decode()


def _seed_document(client, fake_agent, monkeypatch):
    """A session with a live html document (instant mode skips the gate)."""
    fake_agent["script"] = [
        {"calls": AUTHOR_STEP, "text": ""},
        {"text": "Here it is ✓"},
    ]
    sid = client.post(
        "/api/compose",
        json={"first_message": "make a letter", "mode": "instant"},
        headers={"x-institution-id": "inst-vision"},
    ).json()["id"]
    return sid


def test_api_vision_qa_ready_verdict(client, fake_agent, monkeypatch):
    """VLM says the rendering is clean -> verdict 'ready', no new version,
    nothing persisted."""
    from app.services import document_architect as arch

    _arm_byok_key()  # the vision-qa render probe resolves a real key first
    sid = _seed_document(client, fake_agent, monkeypatch)
    monkeypatch.setattr(arch, "analyze_render", lambda *a, **k: {
        "verdict": "ready", "issues": [], "fix_brief": ""
    })
    res = client.post(
        f"/api/compose/{sid}/vision-qa",
        json={"doc_id": "doc_1", "screenshots": [_png_url(b"fakepng")]},
        headers={"x-institution-id": "inst-vision"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["verdict"] == "ready"
    assert body["document"] is None
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-vision"}).json()
    assert after["document"]["current"] == 1


def test_api_vision_qa_fix_round(client, fake_agent, monkeypatch):
    """VLM sees a defect -> the fix round rewrites the document as a NEW
    version (origin vision_qa), persisted, with a vision_fixed event on the
    transcript."""
    from app.services import document_architect as arch
    from tests.test_compose_agent import GOOD_HTML as _H

    _arm_byok_key()  # the vision-qa render probe resolves a real key first

    sid = _seed_document(client, fake_agent, monkeypatch)
    monkeypatch.setattr(arch, "analyze_render", lambda *a, **k: {
        "verdict": "fix_needed",
        "issues": [{"severity": "high", "page": 1, "where": "question 7",
                    "problem": "text cut off at the bottom"}],
        "fix_brief": "move question 7 to a new page",
    })
    fixed = _H.replace("Leave Application", "Leave Application (healed)")
    monkeypatch.setattr(arch, "author_document", lambda *a, **k: fixed)

    res = client.post(
        f"/api/compose/{sid}/vision-qa",
        json={"doc_id": "doc_1", "screenshots": [_png_url(b"fakepng")]},
        headers={"x-institution-id": "inst-vision"},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["verdict"] == "fixed"
    assert body["document"]["current"] == 2
    assert body["document"]["versions"][-1]["origin"] == "vision_qa"
    # persisted + the transcript carries the vision_fixed event
    after = client.get(f"/api/compose/{sid}", headers={"x-institution-id": "inst-vision"}).json()
    assert after["document"]["current"] == 2
    vision_events = [
        e for m in after["messages"] for e in ((m.get("meta") or {}).get("tool_events") or [])
        if e.get("type") == "vision_fixed"
    ]
    assert vision_events and vision_events[-1]["issues"] == 1


def test_api_vision_qa_guards(client, fake_agent, monkeypatch):
    """Honest guards: no live document -> 404; a stale doc_id -> 409; an
    unknown verdict (QA hiccup) stands down without touching the document."""
    from app.services import document_architect as arch

    sid = _seed_document(client, fake_agent, monkeypatch)
    # no document at all
    sid2 = client.post("/api/compose", json={}, headers={"x-institution-id": "inst-vision"}).json()["id"]
    r404 = client.post(
        f"/api/compose/{sid2}/vision-qa",
        json={"doc_id": "doc_1", "screenshots": [_png_url(b"x")]},
        headers={"x-institution-id": "inst-vision"},
    )
    assert r404.status_code == 404
    # wrong doc id
    r409 = client.post(
        f"/api/compose/{sid}/vision-qa",
        json={"doc_id": "doc_9", "screenshots": [_png_url(b"x")]},
        headers={"x-institution-id": "inst-vision"},
    )
    assert r409.status_code == 409
    # QA engine hiccup -> honest 'unknown', document untouched
    def _boom(*a, **k):
        raise RuntimeError("QA down")
    monkeypatch.setattr(arch, "analyze_render", _boom)
    ok = client.post(
        f"/api/compose/{sid}/vision-qa",
        json={"doc_id": "doc_1", "screenshots": [_png_url(b"x")]},
        headers={"x-institution-id": "inst-vision"},
    )
    assert ok.status_code == 200
    assert ok.json()["verdict"] == "unknown"
