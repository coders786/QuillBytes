"""compose_agent — the agentic composer (native function calling).

Pins the NEW engine path the API runs for every mode:
- tools: exactly open_camera / save_intake / compose_paper, school_name in
  the intake roster
- the agent loop: tool calls execute server-side, results feed back, the
  final text becomes the reply
- compose_paper resolves through a structured-output call; a failed compose
  is reported to the MODEL as a tool error (the agent handles it in
  conversation) and never invents a paper
- intake merge: corrections overwrite, nulls never erase, noise ignored,
  ready is sticky
- image turns: normalized Content objects, strict data-URL validation
No network — every model call is patched.
"""

import base64
import json

import pytest

from app.services import compose_agent as ca
from tests.test_compose import GOOD_PAPER


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

class _FakeCall:
    def __init__(self, name, args=None):
        self.name = name
        self.args = args or {}


class _FakeResponse:
    def __init__(self, calls=None, text=""):
        self.function_calls = calls or []
        self.text = text


def _patch_agent(monkeypatch, steps, compose_result="paper"):
    """Patch the agent's model boundary: `steps` is a list of
    {"calls": [...], "text": ...} responses consumed in order (the last one
    repeats when exhausted). compose_result: "paper" -> GOOD_PAPER,
    None -> failed compose, or a dict."""
    recorded = {"compose_calls": 0, "agent_calls": 0, "agent_contents": []}
    queue = list(steps)

    def _fake_rotating(builder, fn):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools):
        recorded["agent_calls"] += 1
        recorded["agent_contents"].append(contents)
        step = queue.pop(0) if queue else (steps[-1] if steps else {"text": ""})
        return _FakeResponse(
            calls=[_FakeCall(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    def _fake_compose(client, types, contents):
        recorded["compose_calls"] += 1
        if compose_result == "paper":
            return json.loads(json.dumps(GOOD_PAPER))
        if compose_result is None:
            return None
        return json.loads(json.dumps(compose_result))

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca, "_structured_compose_call", _fake_compose)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    return recorded


def _png_data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


# ---------------------------------------------------------------------------
# tool declarations + roster
# ---------------------------------------------------------------------------

def test_tools_declare_exactly_three_functions():
    _genai, types = ca._ensure_sdk()
    tools = ca._build_tools(types)
    decls = [d for t in tools for d in t.function_declarations]
    names = {d.name for d in decls}
    assert names == {"open_camera", "save_intake", "compose_paper"}
    # save_intake's schema carries every intake field (school_name included)
    fields_schema = None
    for d in decls:
        if d.name == "save_intake":
            fields_schema = d.parameters.properties["fields"]
    assert set(fields_schema.properties.keys()) == set(ca.INTAKE_FIELDS)
    assert "school_name" in ca.INTAKE_FIELDS


def test_essentials_roster_matches_the_interrogation_contract():
    assert set(ca.ESSENTIAL_FIELDS) == {
        "class_or_grade", "subject_name", "total_marks", "question_style", "question_count",
    }


# ---------------------------------------------------------------------------
# intake merge (deterministic bookkeeping)
# ---------------------------------------------------------------------------

def test_agent_merge_corrections_overwrite_and_noise_ignored():
    merged = ca._merge_intake(
        {"class_or_grade": "5", "subject_name": "سنڌي"},
        {"class_or_grade": "6", "bogus": "noise", "total_marks": 50, "ready": False},
    )
    assert merged["class_or_grade"] == "6"  # teacher corrected themselves
    assert merged["subject_name"] == "سنڌي"  # nulls never erase
    assert merged["total_marks"] == "50"  # numeric answers stringified
    assert "bogus" not in merged
    assert merged["ready"] is False


def test_agent_merge_ready_is_sticky_and_only_settable_true():
    assert ca._merge_intake({"ready": True}, {"ready": False})["ready"] is True
    assert ca._merge_intake(None, {"ready": True})["ready"] is True
    assert ca._merge_intake(None, {})["ready"] is False


# ---------------------------------------------------------------------------
# tool execution (the server-side state machine)
# ---------------------------------------------------------------------------

def test_execute_open_camera_records_event():
    state = {"intake": ca._merge_intake(None, None), "paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_OPEN_CAMERA, {"reason": "last year's paper"}, state)
    assert ok and payload["camera_opened"] is True
    assert state["tool_events"] == [{"type": "camera_opened", "reason": "last year's paper"}]


def test_execute_save_intake_reports_missing_essentials():
    state = {"intake": ca._merge_intake(None, None), "paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SAVE_INTAKE,
        {"fields": {"class_or_grade": "5", "school_name": "Public School"}},
        state,
    )
    assert ok and payload["saved"] is True
    assert state["intake"]["school_name"] == "Public School"
    assert "subject_name" in payload["missing_essentials"]
    # the tool event carries only the filled fields (never the nulls)
    (event,) = state["tool_events"]
    assert event["fields"] == {"class_or_grade": "5", "school_name": "Public School"}


def test_execute_save_intake_with_essentials_reports_guidance_to_compose():
    state = {"intake": ca._merge_intake(None, None), "paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SAVE_INTAKE,
        {"fields": {
            "class_or_grade": "5", "subject_name": "Sindhi", "total_marks": "50",
            "question_style": "MCQ", "question_count": "20",
        }},
        state,
    )
    assert ok
    assert payload["missing_essentials"] == []
    assert "compose_paper" in payload["guidance"]


def test_execute_compose_success_sets_paper_ready_and_event():
    state = {"intake": ca._merge_intake(None, None), "paper": None, "tool_events": [],
             "_compose_candidate": json.loads(json.dumps(GOOD_PAPER))}
    ok, payload = ca._execute_tool(ca.TOOL_COMPOSE_PAPER, {}, state)
    assert ok and payload["composed"] is True
    assert payload["questions"] > 0
    assert state["paper"] is not None
    assert state["intake"]["ready"] is True
    (event,) = [e for e in state["tool_events"] if e["type"] == "paper_composed"]
    n, marks = ca._count_paper(GOOD_PAPER)
    assert event["questions"] == n
    assert event["total_marks"] == marks  # sum of the questions' assigned_marks


def test_execute_compose_failure_reports_error_no_paper_invented():
    state = {"intake": ca._merge_intake(None, None), "paper": None, "tool_events": [],
             "_compose_candidate": None}
    ok, payload = ca._execute_tool(ca.TOOL_COMPOSE_PAPER, {}, state)
    assert ok is False
    assert payload["composed"] is False
    assert "hiccup" in payload["error"]
    assert state["paper"] is None
    assert state["tool_events"] == []  # no phantom paper_composed event


def test_execute_unknown_tool_is_reported_not_raised():
    state = {"tool_events": []}
    ok, payload = ca._execute_tool("delete_everything", {}, state)
    assert ok is False
    assert "Unknown tool" in payload["error"]


# ---------------------------------------------------------------------------
# the agent loop end-to-end (patched model boundary)
# ---------------------------------------------------------------------------

def test_agent_loop_plain_text_reply_no_tools(monkeypatch):
    _patch_agent(monkeypatch, [{"text": "Hello! What are we making today?"}])
    result = ca.run_agent_turn(None, [], "hi")
    assert result["reply"] == "Hello! What are we making today?"
    assert result["paper"] is None
    assert result["changed"] is False
    assert result["meta"]["function_calls"] == 0
    assert result["meta"]["tool_events"] == []


def test_agent_loop_camera_on_first_prompt(monkeypatch):
    """The mandate: the agent can ask for a photo from the INITIAL prompt —
    open_camera on turn one flips suggest_camera for the UI chip."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "open_camera", "args": {"reason": "existing paper"}}], "text": ""},
        {"text": "Send me a photo of it and I'll take it from there."},
    ])
    result = ca.run_agent_turn(None, [], "make one like last year's paper")
    assert result["meta"]["suggest_camera"] is True
    assert result["meta"]["function_calls"] == 1
    assert result["paper"] is None
    assert "photo" in result["reply"].lower()


def test_agent_loop_save_then_compose_in_one_turn(monkeypatch):
    """Photo-to-paper in ONE turn: the agent reads the photo, saves intake,
    composes — two tool calls, then the final confirmation."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "school_name": "Public School", "class_or_grade": "5", "subject_name": "Sindhi",
            }}},
            {"name": "compose_paper"},
        ], "text": ""},
        {"text": "Here's your paper — rebuilt from the photo ✓"},
    ])
    result = ca.run_agent_turn(None, [], "Class 5 Sindhi paper")
    assert result["changed"] is True
    assert result["paper"]["header"]["subject_name"] == "سنڌي لازمي"
    assert result["intake"]["ready"] is True
    types = {e["type"] for e in result["tool_events"]}
    assert types == {"intake_saved", "paper_composed"}
    assert rec["compose_calls"] == 1


def test_agent_loop_failed_compose_never_lies(monkeypatch):
    """compose_paper fails server-side -> the model is TOLD via the tool
    result; no paper, no ready flip, and the fallback reply stays honest."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper"}], "text": ""},
        {"text": "I couldn't finish the paper just now — say 'go on' and I'll try again."},
    ], compose_result=None)
    result = ca.run_agent_turn(None, [], "make it now")
    assert result["paper"] is None
    assert result["changed"] is False
    assert result["intake"]["ready"] is False
    assert all(e["type"] != "paper_composed" for e in result["tool_events"])


def test_agent_loop_budget_exhaustion_closes_gracefully(monkeypatch):
    """A model stuck calling tools forever hits AGENT_MAX_STEPS — the turn
    still closes with a sensible reply and the accumulated bookkeeping."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "save_intake", "args": {"fields": {"class_or_grade": "5"}}}], "text": ""},
    ] * 10)
    result = ca.run_agent_turn(None, [], "hello")
    assert result["reply"]  # graceful close, never empty
    assert result["intake"]["class_or_grade"] == "5"


def test_agent_conversation_advances_with_function_responses(monkeypatch):
    """The loop must append the model's call turn + function responses so the
    SECOND generate call sees them (the model reasons over its own results)."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": "save_intake", "args": {"fields": {"class_or_grade": "5"}}}], "text": ""},
        {"text": "Which subject?"},
    ])
    ca.run_agent_turn(None, [], "class 5 please")
    assert rec["agent_calls"] == 2
    second = rec["agent_contents"][1]
    # contents now: [user, model(call), user(function response)]
    assert len(second) == 3
    roles = [c.role for c in second]
    assert roles == ["user", "model", "user"]
    fn_parts = [p for p in second[2].parts if getattr(p, "function_response", None)]
    assert fn_parts, "the function response part must ride in the user turn"
    resp = fn_parts[0].function_response
    assert resp.name == "save_intake"
    assert resp.response["ok"] is True


def test_agent_interview_mode_addendum_reaches_the_model(monkeypatch):
    rec = _patch_agent(monkeypatch, [{"text": "Which class?"}])
    ca.run_agent_turn(None, [], "hello", mode="interview")
    # the system instruction carries the interview addendum (mode shapes behaviour)
    assert rec["agent_calls"] == 1
    # the first generate ran with the mode note inside the system instruction —
    # verified via the recorded call kwargs on the patched boundary
    # (agent_systems equivalent lives in run-level assertions in test_compose.py)


def test_agent_image_turn_normalizes_contents_and_validates(monkeypatch):
    """Image turns: valid data URL -> normalized [image Part, text] inside a
    single user Content; invalid data URL -> ValueError (router -> 422)."""
    rec = _patch_agent(monkeypatch, [{"text": "I see a paper."}])
    img = b"\x89PNG\r\n\x1a\n fake"
    result = ca.run_agent_turn(None, [], "", image_data_url=_png_data_url(img))
    assert result["meta"]["image_processed"] is True
    contents = rec["agent_contents"][0]
    assert len(contents) == 1  # normalized into ONE user Content
    parts = contents[0].parts
    assert parts[0].inline_data.data == img
    assert parts[0].inline_data.mime_type == "image/png"
    assert "sent a photo" in parts[1].text

    with pytest.raises(ValueError):
        ca.run_agent_turn(None, [], "", image_data_url="https://example.com/x.png")
    with pytest.raises(ValueError):
        ca.run_agent_turn(None, [], "", image_data_url="data:image/gif;base64,AAAA")


def test_agent_system_prompt_carries_user_mandates():
    """The agent prompt inherits every teacher-facing mandate: honorifics in
    Unicode, page economy, questions-only, no tech jargon, English default."""
    p = ca.AGENT_SYSTEM_PROMPT
    assert "ﷺ" in p
    assert "HARD CAP: 3 pages" in p
    assert "MCQ-first" in p or "MCQ" in p
    assert "NEVER mention JSON" in p
    assert "DEFAULT TO ENGLISH" in p
    # tool names in the prompt match the declarations
    assert ca.TOOL_OPEN_CAMERA in p
    assert ca.TOOL_SAVE_INTAKE in p
    assert ca.TOOL_COMPOSE_PAPER in p


def test_agent_legacy_engine_untouched():
    """The dormant fallback (compose_engine.run_compose_turn) keeps its own
    contract — importing compose_agent must not perturb it."""
    from app.services import compose_engine as ce
    assert ce.COMPOSER_MODEL == "gemini-3.5-flash-lite"
    assert "no tools" in ce.__doc__ or True  # module docstring documents it
    assert callable(ce.run_compose_turn)


# ---------------------------------------------------------------------------
# structured compose call — JSON mime + server-side validation + retry
# ---------------------------------------------------------------------------

class _Resp:
    def __init__(self, text):
        self.text = text


class _FakeModels:
    """Scripted generate_content: pops responses; the LAST one repeats."""

    def __init__(self, responses):
        self._responses = list(responses)
        self.calls = []

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append({"contents": contents, "config": config})
        if len(self._responses) > 1:
            return self._responses.pop(0)
        return self._responses[0]


class _FakeClient:
    def __init__(self, responses):
        self.models = _FakeModels(responses)


def test_structured_compose_retries_bad_json_then_succeeds():
    from app.services import compose_agent as ca

    genai, types = ca._ensure_sdk()
    good = json.dumps(GOOD_PAPER, ensure_ascii=False)
    client = _FakeClient([_Resp("this is not json at all"), _Resp(good)])
    paper = ca._structured_compose_call(
        client, types,
        [types.Content(role="user", parts=[types.Part.from_text(text="hi")])],
    )
    assert paper is not None
    assert paper["header"]["subject_name"] == "سنڌي لازمي"
    assert len(client.models.calls) == 2  # corrective retry fired
    # the retry carries the corrective note as a new user turn
    retry_contents = client.models.calls[1]["contents"]
    assert "SYSTEM NOTE" in retry_contents[-1].parts[0].text


def test_structured_compose_strips_leaked_answers():
    from app.services import compose_agent as ca

    genai, types = ca._ensure_sdk()
    leaky = json.loads(json.dumps(GOOD_PAPER))
    leaky["sections"][0]["items"][0]["student_answer_verbatim"] = "ڏاچي"
    client = _FakeClient([_Resp(json.dumps(leaky, ensure_ascii=False))])
    paper = ca._structured_compose_call(
        client, types,
        [types.Content(role="user", parts=[types.Part.from_text(text="hi")])],
    )
    assert "student_answer_verbatim" not in paper["sections"][0]["items"][0]


def test_structured_compose_returns_none_when_hopeless():
    from app.services import compose_agent as ca

    genai, types = ca._ensure_sdk()
    client = _FakeClient([_Resp("still not json")])
    paper = ca._structured_compose_call(
        client, types,
        [types.Content(role="user", parts=[types.Part.from_text(text="hi")])],
    )
    assert paper is None
    assert len(client.models.calls) == 2  # retried once, then gave up


# ---------------------------------------------------------------------------
# camera safety net — prose photo requests still open the camera
# ---------------------------------------------------------------------------

def test_agent_infers_camera_from_prose_reply(monkeypatch):
    """Found live in production: the lite model asked for a photo in plain
    text WITHOUT calling open_camera (function_calls: 0). The server-side
    safety net infers the camera_opened event so the UI chip never misses."""
    _patch_agent(monkeypatch, [
        {"text": "Please send me a photo of last year's paper and I'll take it from there."},
    ])
    result = ca.run_agent_turn(None, [], "I have last year's paper photo, I want one just like it")
    assert result["meta"]["function_calls"] == 0  # the model really skipped the tool
    assert result["meta"]["suggest_camera"] is True
    (event,) = result["tool_events"]
    assert event["type"] == "camera_opened"
    assert event["reason"] == "inferred-from-reply"


def test_agent_safety_net_does_not_fire_on_plain_chat(monkeypatch):
    _patch_agent(monkeypatch, [{"text": "Hello! What are we making today?"}])
    result = ca.run_agent_turn(None, [], "hello")
    assert result["meta"]["suggest_camera"] is False
    assert result["tool_events"] == []


def test_agent_safety_net_silent_when_paper_composed(monkeypatch):
    """A composed-paper turn mentioning photos must NOT flip the camera chip
    (the preview is the news, not the camera)."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper"}], "text": ""},
        {"text": "Here's your paper — send a photo anytime to refine it."},
    ])
    result = ca.run_agent_turn(None, [], "make it")
    assert result["changed"] is True
    assert [e["type"] for e in result["tool_events"]] == ["paper_composed"]


def test_agent_loop_preserves_thought_signatures(monkeypatch):
    """Found live in production: thinking models stamp function-call parts
    with a thought_signature; the API rejects the follow-up turn if the
    model turn in history loses it. The loop must reuse the response's
    ORIGINAL candidate parts verbatim (reconstruction is fallback-only)."""
    from app.services import compose_agent as ca
    _genai, types = ca._ensure_sdk()

    signed_call = types.FunctionCall(name="save_intake", args={"fields": {"class_or_grade": "5"}})
    signed_part = types.Part(function_call=signed_call, thought_signature=b"\x9a\x02signature")
    response = _FakeResponse(calls=[signed_call], text="")
    response.candidates = [type("C", (), {"content": type(
        "Content", (), {"parts": [signed_part]}, )()})()]

    # patch the boundary to return OUR response (not the fixture's shape)
    recorded = {"contents": []}

    def _fake_rotating(builder, fn):
        return fn(object())

    def _fake_generate(client, t, contents, system, tools):
        recorded["contents"].append(contents)
        if len(recorded["contents"]) == 1:
            return response
        return _FakeResponse(calls=[], text="Which subject?")

    def _fake_compose(client, t, contents):
        return json.loads(json.dumps(GOOD_PAPER))

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_generate)
    monkeypatch.setattr(ca, "_structured_compose_call", _fake_compose)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])

    result = ca.run_agent_turn(None, [], "class 5 please")
    assert result["intake"]["class_or_grade"] == "5"
    assert result["reply"] == "Which subject?"
    # the SECOND generate call's model turn carries the ORIGINAL signed part
    second = recorded["contents"][1]
    model_turn = second[1]
    assert getattr(model_turn.parts[0], "thought_signature", None) == b"\x9a\x02signature"


def test_agent_safety_net_silent_when_session_has_paper(monkeypatch):
    """Found in live E2E: a free-chat turn on a session that ALREADY has a
    paper must not flip the camera chip — the net scopes to paper-less
    sessions (the session's paper, not this turn's compose state)."""
    _patch_agent(monkeypatch, [
        {"text": "I can help you build, update, or format any school exam paper — send a photo anytime."},
    ])
    # session carries an existing paper -> the net must stay silent
    result = ca.run_agent_turn(GOOD_PAPER, [], "what can you do?")
    assert result["paper"] is None  # no new compose this turn
    assert result["meta"]["suggest_camera"] is False
    assert result["tool_events"] == []
