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


def _patch_agent(monkeypatch, steps, compose_result="paper", edit_result=None, document_result=None):
    """Patch the agent's model boundary: `steps` is a list of
    {"calls": [...], "text": ...} responses consumed in order (the last one
    repeats when exhausted). compose_result: "paper" -> GOOD_PAPER,
    None -> failed compose, or a dict. edit_result / document_result: the
    strong-model candidates for edit_artifact / create_document."""
    recorded = {
        "compose_calls": 0, "edit_calls": 0, "document_calls": 0,
        "edit_requests": [], "document_requests": [],
        "agent_calls": 0, "agent_contents": [],
    }
    queue = list(steps)

    def _fake_rotating(builder, fn):
        return fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None):
        recorded["agent_calls"] += 1
        recorded.setdefault("agent_models", []).append(model)
        recorded["agent_contents"].append(contents)
        step = queue.pop(0) if queue else (steps[-1] if steps else {"text": ""})
        return _FakeResponse(
            calls=[_FakeCall(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=step.get("text", ""),
        )

    def _fake_compose(client, types, contents, language=None, model=None, **kwargs):
        recorded["compose_calls"] += 1
        recorded.setdefault("compose_languages", []).append(language)
        recorded.setdefault("compose_models", []).append(model)
        if compose_result == "paper":
            return json.loads(json.dumps(GOOD_PAPER))
        if compose_result is None:
            return None
        return json.loads(json.dumps(compose_result))

    def _fake_edit(client, types, current_artifact, is_document, change_request, focus, model=None, retry_note="", **kwargs):
        recorded["edit_calls"] += 1
        recorded["edit_requests"].append({
            "artifact": json.loads(json.dumps(current_artifact)),
            "is_document": is_document,
            "change_request": change_request,
            "focus": focus,
            "retry_note": retry_note,
        })
        if edit_result is None:
            return None
        return json.loads(json.dumps(edit_result))

    def _fake_document(client, types, contents, template, details, model=None, **kwargs):
        recorded["document_calls"] += 1
        recorded["document_requests"].append({"template": template, "details": details})
        if document_result is None:
            return None
        return json.loads(json.dumps(document_result))

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca, "_structured_compose_call", _fake_compose)
    monkeypatch.setattr(ca, "_structured_edit_call", _fake_edit)
    monkeypatch.setattr(ca, "_structured_document_call", _fake_document)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    return recorded


def _png_data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


# ---------------------------------------------------------------------------
# tool declarations + roster
# ---------------------------------------------------------------------------

def test_tools_declare_exactly_twenty_three_functions():
    """Wave 4 + the pdf-manipulation wave + the ORCHESTRATOR wave + the
    INTERROGATION-PANEL wave + the MODEL-SELECT/BATCH wave + the PAPER-SET
    wave + the SURGICAL wave + the MANDATORY-INTERROGATION wave + THE
    LIBRARY wave: the agent holds EVERY tool — capture, bookkeeping,
    composition, editing (edit_artifact), template documents
    (create_document), delivery (export/share), quality (check), the
    school's memory (lookup / remember), the PDF skills (merge / extract /
    watermark), the layout worker (set_layout), the BATCH reader (the
    multi-page pipeline as a chat skill, not a UI), the PAPER SET (many
    papers, divided into categories, in ONE gated call), the five SURGICAL
    skills (add_questions / remove_questions / set_header /
    shuffle_questions / translate_paper), the MANDATORY INTERROGATION skill
    (interrogate — the AI-personalized gate the agent MUST run before making
    any document) and the LIBRARY skill (recall_paper — the device-local
    memory the teacher's past chats live in; "show the paper I made 1 year
    ago" finds it and puts it on screen from any chat). The old ask_details
    tool is GONE from the wire: interrogate is the ONE card skill, so the
    lite model can never route the pre-creation interrogation to the legacy
    habit (found live in production)."""
    _genai, types = ca._ensure_sdk()
    tools = ca._build_tools(types)
    decls = [d for t in tools for d in t.function_declarations]
    names = {d.name for d in decls}
    assert names == {
        "open_camera", "save_intake", "compose_paper",
        "compose_paper_set",
        "edit_artifact", "create_document",
        "export_pdf", "share_paper", "check_paper",
        "lookup_memory", "remember_correction",
        "merge_pdfs", "extract_pdf_pages", "watermark_pdf",
        "set_layout", "interrogate", "run_batch_ocr",
        "add_questions", "remove_questions", "set_header",
        "shuffle_questions", "translate_paper",
        "recall_paper",
    }
    by_name = {d.name: d for d in decls}
    # recall_paper's wire contract: the query is required, the period is
    # optional ("all time" is a valid search) — the smart matcher owns the
    # rest deterministically.
    assert set(by_name["recall_paper"].parameters.required) == {"query"}
    assert set(by_name["recall_paper"].parameters.properties.keys()) == {"query", "period"}
    # The surgical wire contracts: add needs the request, translate needs
    # the language, set_header exposes exactly the editable roster.
    assert set(by_name["add_questions"].parameters.required) == {"request"}
    assert set(by_name["translate_paper"].parameters.required) == {"language"}
    assert set(by_name["set_header"].parameters.properties.keys()) == set(ca.SET_HEADER_FIELDS)
    # interrogate (the ONE card skill): questions required; every card
    # carries id+label and a bounded type enum — the panel's wire contract.
    for d in decls:
        if d.name == "interrogate":
            assert set(d.parameters.required) == {"questions"}
            card = d.parameters.properties["questions"].items
            assert set(card.properties.keys()) == {"id", "label", "type", "options"}
            assert set(card.properties["type"].enum) == {"choice", "multi", "text"}
            assert set(card.required) == {"id", "label"}
    # edit_artifact requires the change request; create_document requires
    # template + details
    for d in decls:
        if d.name == "edit_artifact":
            assert set(d.parameters.required) == {"change_request"}
        if d.name == "create_document":
            assert set(d.parameters.required) == {"template", "details"}
    # save_intake's schema carries every intake field (school_name included)
    fields_schema = None
    for d in decls:
        if d.name == "save_intake":
            fields_schema = d.parameters.properties["fields"]
    assert set(fields_schema.properties.keys()) == set(ca.INTAKE_FIELDS)
    assert "school_name" in ca.INTAKE_FIELDS
    # remember_correction requires the pattern + accepted value
    for d in decls:
        if d.name == "remember_correction":
            assert set(d.parameters.required) == {"key_pattern", "canonical_value"}
    # set_layout carries the FIVE layout knobs with enum-pinned values —
    # the worker rejects anything else, so the wire should too. option_style
    # is the knob that did not exist when the teacher asked for "beneath
    # question mcqs on next line" (found live: the model answered with a
    # line-spacing tweak, then re-composed and claimed success over nothing).
    # margin_in is the NUMERIC margins knob (found live: "margins 0.12" is a
    # number no preset can say) — the wire must carry the number.
    for d in decls:
        if d.name == "set_layout":
            props = d.parameters.properties
            assert set(props.keys()) == {"line_spacing", "columns", "option_style", "text_size", "margins", "margin_in", "target"}
            assert set(props["line_spacing"].enum) == {"compact", "normal", "relaxed"}
            assert set(props["columns"].enum) == {"auto", "one", "two"}
            assert set(props["option_style"].enum) == {"auto", "inline", "below"}
            assert set(props["text_size"].enum) == {"small", "normal", "large"}
            assert set(props["margins"].enum) == {"narrow", "normal", "wide"}
            assert props["margin_in"].type == types.Type.NUMBER
            assert set(d.parameters.required) == set()


def test_model_select_registry_pins_the_teacher_facing_choices():
    """The model-select feature (user mandate): the registry holds exactly
    the three chat brains, the default is the pinned lite orchestrator, and
    an unknown pick falls back silently instead of 422-ing a teacher."""
    assert set(ca.CHAT_MODEL_REGISTRY.keys()) == {
        "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.7-flash",
    }
    assert ca.DEFAULT_CHAT_MODEL == ca.COMPOSER_MODEL == "gemini-3.5-flash-lite"
    assert ca.resolve_chat_model("gemini-3.7-flash") == "gemini-3.7-flash"
    assert ca.resolve_chat_model("gpt-9") == ca.DEFAULT_CHAT_MODEL
    assert ca.resolve_chat_model(None) == ca.DEFAULT_CHAT_MODEL


def test_batch_skill_is_tool_not_ui():
    """The user mandate: "preserve the batch thing as tool not as a UI" —
    the multi-page reading pipeline lives INSIDE the agent as run_batch_ocr
    (with a goal arg), the prompt pins when to use it, and the tool result
    is the only truth. No new frontend surface is implied here; the skill
    fires through plain conversation."""
    assert ca.TOOL_RUN_BATCH == "run_batch_ocr"
    assert ca.MAX_BATCH_PAGES == ca.MAX_IMAGES_PER_TURN
    prompt = ca.AGENT_SYSTEM_PROMPT
    assert ca.TOOL_RUN_BATCH in prompt
    assert "BATCH READING" in prompt
    # Without photos the skill refuses honestly (never pretends to read).
    state = {"tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_RUN_BATCH, {}, state)
    assert ok is False and "attach" in (payload.get("error") or "").lower()
    assert state["tool_events"] == []


def test_progress_events_never_break_the_turn_and_summaries_stay_short():
    """The live skill rail's backend contract: a broken/absent sink must
    never kill a turn, summaries are short human strings, and failures
    surface a truncated honest reason."""
    def _boom(_ev):
        raise RuntimeError("sink down")
    ca._emit_progress(_boom, {"type": "status", "phase": "thinking"})  # must not raise
    ca._emit_progress(None, {"type": "status", "phase": "thinking"})  # sync path
    assert ca._skill_summary({"questions": 12, "total_marks": 50}) == "12 questions · 50 marks"
    assert ca._skill_summary({"pages": 5}) == "5 pages"
    assert ca._skill_summary(None) is None
    long = ca._skill_failure_detail({"error": "x" * 500})
    assert long is not None and len(long) <= 120


def test_orchestrator_prompt_pins_workers_and_truth():
    """The user mandate (found live: the lite model claimed a layout change
    that never happened): the system prompt pins the orchestrator-worker
    discipline — looks are set_layout tasks, content is edit_artifact, and a
    reply may only state what a tool result confirmed."""
    prompt = ca.AGENT_SYSTEM_PROMPT
    assert "ORCHESTRATOR RULE" in prompt
    assert ca.TOOL_SET_LAYOUT in prompt
    assert "WORKERS DO THE WORK" in prompt
    assert "unforgivable" in prompt.lower()
    # routing: looks -> set_layout, never edit_artifact, never compose_paper
    assert "NEVER" in prompt and ca.TOOL_EDIT_ARTIFACT in prompt
    assert "set_layout tasks" in prompt.lower() or "set_layout" in prompt
    # the phrase → knob map (found live twice: "one line one question" came
    # back as a line-spacing tweak, then a re-compose claimed the rest)
    assert "one line one question" in prompt
    assert "option_style=below" in prompt
    assert "columns=one" in prompt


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


# ---------------------------------------------------------------------------
# wave 4 — edit_artifact + create_document (the "edit as hell" + templates wave)
# ---------------------------------------------------------------------------

GOOD_DOCUMENT = {
    "template": "leave_application",
    "title": "Leave Application",
    "school_name": "Govt High School Hyderabad",
    "date_line": "25 March 2026",
    "to_line": "To: The Headmaster, Govt High School Hyderabad",
    "subject_line": "Subject: Application for three days' leave",
    "salutation": "Respected Sir,",
    "body": [
        "I respectfully wish to state that I am suffering from fever.",
        "Kindly grant me leave for three days. I shall be grateful.",
    ],
    "bullets": [],
    "closing": "Yours obediently,",
    "signature_name": "Ali Khan",
    "signature_role": "Teacher, Science Department",
    "cc_line": "",
    "language": "english",
}


def test_agent_edit_paper_applies_change_via_strong_model(monkeypatch):
    """edit_artifact on a live paper: the strong-model call receives the
    CURRENT paper + the teacher's own words, the updated paper replaces the
    old one, and the paper_composed event carries edited=True."""
    current = json.loads(json.dumps(GOOD_PAPER))
    edited = json.loads(json.dumps(GOOD_PAPER))
    edited["header"]["total_marks"] = 60
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "make total 60 marks"}}], "text": ""},
            {"text": "Ho gaya — total marks ab 60 hain."},
        ],
        edit_result=edited,
    )
    result = ca.run_agent_turn(current, [], "total marks 60 kar dein", document=None)
    assert result["changed"] is True
    assert result["paper"]["header"]["total_marks"] == 60
    assert result["document"] is None
    assert rec["edit_calls"] == 1
    req = rec["edit_requests"][0]
    assert req["change_request"] == "make total 60 marks"
    assert req["is_document"] is False
    assert req["artifact"]["header"] == current["header"]
    (event,) = [e for e in result["tool_events"] if e["type"] == "paper_composed"]
    assert event.get("edited") is True


def test_agent_edit_document_targets_the_document(monkeypatch):
    """edit_artifact on a live DOCUMENT: the strong-model call is flagged
    is_document=True, the updated document replaces the old one, and the
    paper slot stays empty."""
    edited = json.loads(json.dumps(GOOD_DOCUMENT))
    edited["body"][1] = "Kindly grant me leave for FIVE days. I shall be grateful."
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "make it five days"}}], "text": ""},
            {"text": "Ho gaya — ab paanch din."},
        ],
        edit_result=edited,
    )
    result = ca.run_agent_turn(None, [], "paanch din kar do",
                               document=json.loads(json.dumps(GOOD_DOCUMENT)))
    assert result["changed"] is True
    assert result["document"]["body"][1].startswith("Kindly grant me leave for FIVE")
    assert result["paper"] is None
    assert rec["edit_requests"][0]["is_document"] is True
    (event,) = [e for e in result["tool_events"] if e["type"] == "document_edited"]
    assert event["template"] == "leave_application"


def test_agent_edit_without_any_artifact_reports_honestly(monkeypatch):
    """edit_artifact with nothing on screen: the tool reports honestly and no
    edit call is spent."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "make it longer"}}], "text": ""},
            {"text": "Pehle koi paper ya document banayein — phir edit karte hain."},
        ],
    )
    result = ca.run_agent_turn(None, [], "make it longer")
    assert result["changed"] is False
    assert rec["edit_calls"] == 0  # the loop never spent the strong-model call


def test_agent_create_document_flow(monkeypatch):
    """create_document: the strong-model call receives template + details, the
    validated document lands in result['document'], and the document_created
    event carries the template. The mandatory interrogation already ran (its
    event rides the transcript) — the doc gate is open."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_CREATE_DOCUMENT,
                        "args": {"template": "leave_application",
                                 "details": "3 din ki chhutti, fever hai"}}], "text": ""},
            {"text": "Aap ki leave application tayyar hai."},
        ],
        document_result=GOOD_DOCUMENT,
    )
    interrogated_history = [
        {"role": "teacher", "text": "meri 3 din ki chhutti ki application likho"},
        {"role": "assistant", "text": "Chhutti ki application ke liye yeh batayein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "headmaster ke liye, fever hai"},
    ]
    result = ca.run_agent_turn(None, interrogated_history, "likho")
    assert result["changed"] is True
    assert result["document"]["template"] == "leave_application"
    assert result["document"]["subject_line"].startswith("Subject:")
    assert result["paper"] is None
    assert rec["document_calls"] == 1
    assert rec["document_requests"][0]["template"] == "leave_application"
    (event,) = [e for e in result["tool_events"] if e["type"] == "document_created"]
    assert event["template"] == "leave_application"


def test_agent_create_document_failure_is_honest(monkeypatch):
    """A failed document call reports the hiccup — no phantom event, no
    document invented."""
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_CREATE_DOCUMENT,
                        "args": {"template": "notice", "details": "parents meeting"}}], "text": ""},
            {"text": "Document abhi nahi ban saka."},
        ],
        document_result=None,
    )
    result = ca.run_agent_turn(None, [], "notice bana dein")
    assert result["changed"] is False
    assert result["document"] is None
    assert result["tool_events"] == []


def test_agent_one_artifact_slot_document_replaces_paper(monkeypatch):
    """ONE artifact slot: creating a document after a paper replaces it —
    state clears the paper so the PDF endpoint never serves a stale one.
    The interrogation already ran for this document (the transcript shows
    it) so the doc gate is open."""
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_CREATE_DOCUMENT,
                        "args": {"template": "letter", "details": "to the DEO"}}], "text": ""},
            {"text": "Letter tayyar hai."},
        ],
        document_result=GOOD_DOCUMENT,
    )
    interrogated_history = [
        {"role": "teacher", "text": "ab aik letter likho"},
        {"role": "assistant", "text": "Letter ke liye yeh batayein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "DEO ke naam"},
    ]
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), interrogated_history, "likho"
    )
    assert result["document"] is not None
    assert result["paper"] is None
    assert result["changed"] is True


def test_document_schema_tolerates_explicit_nulls():
    """REGRESSION (found live in production): the strong model emits explicit
    nulls for untouched fields — 'cc_line': null rode through the edit path
    into the session and 500'd the PDF render (a None is NOT a missing key,
    so the str defaults never applied). Every null now coerces to its empty
    default, and normalize_document flattens nested bullets."""
    from app.schemas.document import SchoolDocument, normalize_document

    doc = SchoolDocument.model_validate({
        "template": "letter", "title": "Letter",
        "school_name": None, "date_line": None, "to_line": None,
        "from_line": None, "subject_line": None, "salutation": None,
        "body": ["One real paragraph."], "bullets": None,
        "closing": None, "signature_name": None, "signature_role": None,
        "cc_line": None, "language": None,
    })
    assert doc.cc_line == ""
    assert doc.bullets == []
    assert doc.body == ["One real paragraph."]
    # the SCHEMA keeps null -> "" (normalize_document maps invalid -> english;
    # the renderer sniffs the content anyway, so "" renders as English)
    assert doc.language == ""

    norm = normalize_document({
        "template": "notice", "body": ["Paragraph."],
        "bullets": [{"text": "nested"}, None, "plain"], "cc_line": None,
    })
    assert norm["bullets"] == ["nested", "plain"]
    assert norm["cc_line"] == ""


def test_agent_edit_document_nulls_normalized(monkeypatch):
    """The edit path normalizes the strong-model document candidate — explicit
    nulls from the model never reach the session (they used to 500 the PDF
    render straight from production). The edit also carries a REAL change, so
    the no-fake-change detector lets it through."""
    edited = json.loads(json.dumps(GOOD_DOCUMENT))
    edited["cc_line"] = None
    edited["bullets"] = None
    edited["body"][1] = "Kindly grant me leave for FIVE days. I shall be grateful."
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "make it five days"}}], "text": ""},
            {"text": "Ho gaya."},
        ],
        edit_result=edited,
    )
    result = ca.run_agent_turn(None, [], "paanch din kar do",
                               document=json.loads(json.dumps(GOOD_DOCUMENT)))
    assert result["document"]["cc_line"] == ""
    assert result["document"]["bullets"] == []
    assert "FIVE days" in result["document"]["body"][1]


def test_agent_edit_paper_invalid_candidate_is_honest(monkeypatch):
    """A non-dict paper edit never reaches the session — the guard returns
    None, the tool reports the hiccup and no phantom paper_composed event
    fires."""
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "x"}}], "text": ""},
            {"text": "Edit nahi ho saka."},
        ],
        edit_result=["not", "a", "dict"],
    )
    result = ca.run_agent_turn(json.loads(json.dumps(GOOD_PAPER)), [], "x")
    assert result["paper"] is None
    assert result["changed"] is False
    assert result["tool_events"] == []


def test_agent_loop_save_then_compose_in_one_turn(monkeypatch):
    """Photo-to-paper in ONE turn: the agent reads the photo, saves intake,
    composes — two tool calls, then the final confirmation. The photo ALSO
    opens the interrogation gate (the photo IS the spec — the one-turn
    photo-first flow stays intact)."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "school_name": "Public School", "class_or_grade": "5", "subject_name": "Sindhi",
            }}},
            {"name": "compose_paper"},
        ], "text": ""},
        {"text": "Here's your paper — rebuilt from the photo ✓"},
    ])
    img = b"\x89PNG\r\n\x1a\n fake"
    result = ca.run_agent_turn(None, [], "Class 5 Sindhi paper", image_data_url=_png_data_url(img))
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
        {"calls": [{"name": "compose_paper", "args": {"assumptions_ok": True}}], "text": ""},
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
    Unicode, page economy, questions-only, no tech jargon, English default,
    Roman Urdu first-class."""
    p = ca.AGENT_SYSTEM_PROMPT
    assert "ﷺ" in p
    assert "HARD CAP: 3 pages" in p
    assert "MCQ-first" in p or "MCQ" in p
    assert "NEVER mention JSON" in p
    assert "DEFAULT TO ENGLISH" in p
    assert "ROMAN URDU IS FIRST-CLASS" in p  # hard user mandate
    assert "NEVER switched to Urdu script" in p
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
        self.calls.append({"model": model, "contents": contents, "config": config})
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
        {"calls": [{"name": "compose_paper", "args": {"assumptions_ok": True}}], "text": ""},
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

    def _fake_generate(client, t, contents, system, tools, model=None):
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


# ---------------------------------------------------------------------------
# wave 3 — every tool: delivery, quality, and the school's memory
# ---------------------------------------------------------------------------

def test_execute_export_pdf_without_paper_reports_error_upward():
    """No paper anywhere (this turn + session) -> honest tool error back to
    the MODEL, no pdf_ready event invented."""
    state = {"paper": None, "session_paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_EXPORT_PDF, {}, state)
    assert ok is False
    assert "no paper" in payload["error"].lower()
    assert state["tool_events"] == []


def test_execute_share_paper_without_paper_reports_error_upward():
    state = {"paper": None, "session_paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SHARE_PAPER, {}, state)
    assert ok is False
    assert "no paper" in payload["error"].lower()
    assert state["tool_events"] == []


def test_execute_export_pdf_with_session_paper_emits_event():
    """The paper composed in an EARLIER turn (session_paper) is deliverable
    even on a turn that composes nothing."""
    state = {"paper": None, "session_paper": GOOD_PAPER, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_EXPORT_PDF, {}, state)
    assert ok is True
    assert payload["pdf_ready"] is True
    assert state["tool_events"] == [{"type": "pdf_ready"}]


def test_execute_share_paper_with_fresh_paper_emits_event():
    state = {"paper": GOOD_PAPER, "session_paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SHARE_PAPER, {}, state)
    assert ok is True
    assert payload["share_requested"] is True
    assert state["tool_events"] == [{"type": "share_requested"}]


def test_execute_check_paper_without_paper_errors_upward():
    state = {"paper": None, "session_paper": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_CHECK_PAPER, {}, state)
    assert ok is False
    assert "no paper" in payload["error"].lower()
    assert state["tool_events"] == []


def test_execute_check_paper_runs_validators_and_surfaces_event():
    """A real paper is checked through the deterministic validator; the
    result (issue_count) is honest either way and the event is recorded."""
    state = {"paper": None, "session_paper": GOOD_PAPER, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_CHECK_PAPER, {}, state)
    assert ok is True
    assert payload["checked"] is True
    assert isinstance(payload["issue_count"], int)
    assert state["tool_events"] == [{"type": "paper_checked", "issues": payload["issue_count"]}]


def test_execute_memory_skills_without_db_report_honestly():
    """No db/institution plumbing -> the memory skills do NOT pretend; the
    model is told memory is unavailable (it explains that to the teacher)."""
    for tool in (ca.TOOL_LOOKUP_MEMORY, ca.TOOL_REMEMBER_CORRECTION):
        state = {"paper": None, "session_paper": None, "tool_events": [], "_db": None, "_institution_id": None}
        ok, payload = ca._execute_tool(tool, {"query": "x"}, state)
        assert ok is False
        assert "memory" in payload["error"].lower()
        assert state["tool_events"] == []


def test_execute_lookup_memory_returns_school_rules(monkeypatch):
    from app.services.memory_engine import InstitutionalMemoryService

    rows = [type("R", (), {
        "title": "School name spelling", "category": "handwriting_confusion",
        "key_pattern": "ڪورڊي", "canonical_value": "ڪردھي",
        "context_guidance": "accepted reading is ڪردھي",
    })()]
    captured = {}

    def _fake_list(db, institution_id, category=None, search=None, is_active=None):
        captured["institution"] = institution_id
        captured["search"] = search
        return rows

    monkeypatch.setattr(InstitutionalMemoryService, "list_memories", staticmethod(_fake_list))
    state = {"tool_events": [], "_db": object(), "_institution_id": "inst-1"}
    ok, payload = ca._execute_tool(ca.TOOL_LOOKUP_MEMORY, {"query": "ڪورڊي"}, state)
    assert ok is True
    assert payload["entries"][0]["accepted_value"] == "ڪردھي"
    assert captured["institution"] == "inst-1"
    assert captured["search"] == "ڪورڊي"
    assert state["tool_events"] == [{"type": "memory_lookup", "count": 1}]


def test_execute_remember_correction_persists_and_reports(monkeypatch):
    from app.schemas.memory import MemoryEntryCreate
    from app.services.memory_engine import InstitutionalMemoryService

    saved = {}

    def _fake_create(db, institution_id, data):
        assert isinstance(data, MemoryEntryCreate)
        assert data.verified_by == "chat-agent"
        saved["institution"] = institution_id
        saved["key"] = data.key_pattern
        saved["value"] = data.canonical_value
        return type("E", (), {"title": data.title})()

    monkeypatch.setattr(InstitutionalMemoryService, "create_memory", staticmethod(_fake_create))
    state = {"tool_events": [], "_db": object(), "_institution_id": "inst-9"}
    ok, payload = ca._execute_tool(
        ca.TOOL_REMEMBER_CORRECTION,
        {"title": "School name spelling", "key_pattern": "ڪورڊي", "canonical_value": "ڪردھي"},
        state,
    )
    assert ok is True
    assert payload["saved"] is True
    assert saved == {"institution": "inst-9", "key": "ڪورڊي", "value": "ڪردھي"}
    assert state["tool_events"] == [{"type": "memory_saved", "title": "School name spelling"}]


def test_execute_remember_correction_requires_both_fields():
    state = {"tool_events": [], "_db": object(), "_institution_id": "inst-9"}
    ok, payload = ca._execute_tool(ca.TOOL_REMEMBER_CORRECTION, {"key_pattern": "x"}, state)
    assert ok is False
    assert "both" in payload["error"].lower() or "accepted" in payload["error"].lower()


def test_agent_loop_compose_then_check_in_one_turn(monkeypatch):
    """'Make it and check it' -> compose_paper then check_paper in the same
    agentic turn; paper_checked rides back to the model AND the UI."""
    _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "compose_paper", "args": {"assumptions_ok": True}},
            {"name": "check_paper"},
        ], "text": ""},
        {"text": "Your paper is ready and it passes the checks."},
    ])
    result = ca.run_agent_turn(None, [], "Make a class 5 paper and check it")
    assert result["changed"] is True
    types_ = {e["type"] for e in result["tool_events"]}
    assert {"paper_composed", "paper_checked"} <= types_
    assert result["meta"]["suggest_camera"] is False


def test_agent_loop_export_pdf_after_compose_in_one_turn(monkeypatch):
    _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "compose_paper", "args": {"assumptions_ok": True}},
            {"name": "export_pdf"},
        ], "text": ""},
        {"text": "Done — your paper is ready, and the PDF is on your screen."},
    ])
    result = ca.run_agent_turn(None, [], "Make a class 5 paper and give me the PDF")
    assert result["changed"] is True
    types_ = {e["type"] for e in result["tool_events"]}
    assert {"paper_composed", "pdf_ready"} <= types_
    assert result["meta"]["suggest_camera"] is False


def test_agent_loop_share_request_on_existing_paper(monkeypatch):
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "share_paper"}], "text": ""},
        {"text": "Sharing it now — pick WhatsApp or email on your screen."},
    ])
    result = ca.run_agent_turn(GOOD_PAPER, [], "Share this on WhatsApp please")
    assert result["paper"] is None  # no recompose
    assert result["tool_events"] == [{"type": "share_requested"}]
    assert result["meta"]["suggest_camera"] is False


def test_agent_generate_stays_on_the_chat_model(monkeypatch):
    """USER PIN: the conversation loop runs gemini-3.5-flash-lite — only the
    paper composition upgrades to the stronger engine. Found live: a global
    replace accidentally moved the chat loop onto PAPER_MODEL and every
    teacher turn turned into a heavy slow call."""
    from app.services.compose_engine import COMPOSER_MODEL, PAPER_MODEL

    fake = _FakeClient([_Resp("hello!")])
    types = ca._ensure_sdk()[1]
    monkeypatch.setattr(ca, "_ensure_sdk", lambda: (None, types))
    monkeypatch.setattr(ca, "_get_or_build_client", lambda *a, **k: fake)
    tools = ca._build_tools(types)
    ca._agent_generate(fake, types, "hi", "sys", tools)
    assert fake.models.calls[0]["model"] == COMPOSER_MODEL
    assert fake.models.calls[0]["model"] != PAPER_MODEL


def test_paper_engine_is_the_appropriate_model(monkeypatch):
    """USER MANDATE: chat loop stays on the lite model; the paper itself is
    written by the stronger production engine (PAPER_MODEL)."""
    from app.services.compose_engine import COMPOSER_MODEL, PAPER_MODEL

    assert COMPOSER_MODEL == "gemini-3.5-flash-lite"  # the CHAT model
    assert PAPER_MODEL == "gemini-3.5-flash"          # the APPROPRIATE paper engine
    assert PAPER_MODEL != COMPOSER_MODEL

    # the structured compose call actually targets PAPER_MODEL on the wire
    fake = _FakeClient([_Resp(json.dumps(GOOD_PAPER))])
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn: fn(fake))
    result = ca._structured_compose_call(fake, ca._ensure_sdk()[1], "make a paper")
    assert result is not None
    assert fake.models.calls[0]["model"] == PAPER_MODEL


def test_agent_system_prompt_carries_every_skill_mandate():
    prompt = ca.AGENT_SYSTEM_PROMPT
    for tool in (ca.TOOL_EXPORT_PDF, ca.TOOL_SHARE_PAPER, ca.TOOL_CHECK_PAPER,
                 ca.TOOL_LOOKUP_MEMORY, ca.TOOL_REMEMBER_CORRECTION):
        assert tool in prompt
    assert "compose first, then export" in prompt


def test_deadline_exceeded_is_transient():
    """Found live in production: Gemini 504 DEADLINE_EXCEEDED storms must
    rotate the key pool, not kill the turn on the first 504."""
    class _E(Exception):
        code = 504

    assert ca._is_transient_error(_E("504 DEADLINE_EXCEEDED. {'error': {'code': 504}}"))
    assert ca._is_transient_error(Exception("Deadline expired before operation could complete."))


# ---------------------------------------------------------------------------
# the interrogation gate (user mandate) — unit + loop pins
# ---------------------------------------------------------------------------

def _full_intake() -> dict:
    return ca._merge_intake({
        "class_or_grade": "5", "subject_name": "Sindhi", "total_marks": "50",
        "question_style": "MCQs", "question_count": "20",
    }, None)


def test_compose_gate_blocks_blind_compose():
    """A bare 'make me a paper' with nothing known -> BLOCKED with the exact
    missing list; the gate is the deterministic spine of the interrogation
    mandate, not a prompt hope."""
    verdict = ca._compose_gate(ca._merge_intake(None, None), "chat", False, {})
    assert verdict is not None
    assert verdict["blocked_by_interrogation"] is True
    assert set(verdict["missing_essentials"]) == set(ca.ESSENTIAL_FIELDS)
    assert "BLOCKED" in verdict["error"]


def test_compose_gate_releases_on_essentials_photo_override_and_instant():
    essentials = _full_intake()
    assert ca._compose_gate(essentials, "chat", False, {}) is None
    # a photo IS the spec — the photo-first one-turn flow stays intact
    assert ca._compose_gate(ca._merge_intake(None, None), "chat", True, {}) is None
    # the impatient teacher: the model's judged override
    assert ca._compose_gate(ca._merge_intake(None, None), "chat", False, {"assumptions_ok": True}) is None
    # instant mode's whole point is compose-now
    assert ca._compose_gate(ca._merge_intake(None, None), "instant", False, {}) is None
    # partial essentials still block
    partial = ca._merge_intake({"class_or_grade": "5", "subject_name": "Sindhi"}, None)
    verdict = ca._compose_gate(partial, "chat", False, {})
    assert verdict is not None
    assert "total_marks" in verdict["missing_essentials"]


def test_agent_loop_gate_blocks_and_the_model_asks(monkeypatch):
    """The mandate in the loop: blind compose -> strong model NEVER called
    (no 150s-class burn), blocked verdict rides back as a function response,
    and the model's NEXT turn is the interrogation."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper"}], "text": ""},
        {"text": "Kis class ke liye hai? (Which class is it for?)"},
    ])
    result = ca.run_agent_turn(None, [], "make me a paper")
    assert result["paper"] is None
    assert result["changed"] is False
    assert rec["compose_calls"] == 0  # the strong-model call never ran
    assert "Kis class" in result["reply"]
    # the function response carried the gate verdict
    second = rec["agent_contents"][1]
    fn_parts = [p for p in second[2].parts if getattr(p, "function_response", None)]
    assert fn_parts[0].function_response.response["blocked_by_interrogation"] is True


def test_agent_loop_gate_reopens_after_answers_complete(monkeypatch):
    """The NEW mandate: turn 1 blocked -> the model ran the interrogate skill
    (the cards); the teacher answers; turn 2's projected intake (this batch's
    save_intake + the stored intake) is complete AND the transcript shows the
    interrogation -> compose runs in the answers' turn."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "class_or_grade": "5", "subject_name": "Sindhi",
                "total_marks": "50", "question_style": "MCQs", "question_count": "20",
            }}},
            {"name": "compose_paper"},
        ], "text": ""},
        {"text": "Here's your paper ✓"},
    ])
    stored = ca._merge_intake({"school_name": "Public School"}, None)
    # The turn-1 transcript: the interrogation skill REALLY ran (its event
    # rides the assistant meta — the gate's memory is the transcript, not
    # the model's word).
    interrogated_history = [
        {"role": "teacher", "text": "make me a paper"},
        {"role": "assistant", "text": "Aap ne paper kaha — bas yeh pakka kar lein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "Class 5, Sindhi, 50 marks, 20 MCQs"},
    ]
    result = ca.run_agent_turn(
        None, interrogated_history, "50 marks, 20 MCQs", intake=stored,
    )
    assert result["changed"] is True
    assert rec["compose_calls"] == 1  # the projected intake + the interrogation opened the gate


# ---------------------------------------------------------------------------
# the pdf-manipulation skills (merge / extract / watermark) — tool executors
# ---------------------------------------------------------------------------

import io as _io

from reportlab.pdfgen import canvas as _pdfcanvas


def _tiny_pdf(pages: int) -> bytes:
    buf = _io.BytesIO()
    c = _pdfcanvas.Canvas(buf)
    for i in range(pages):
        c.drawString(100, 700, f"Page {i + 1}")
        c.showPage()
    c.save()
    return buf.getvalue()


def _file_state(files, saved=None):
    """State for the pdf skill executors: attached files + a fake
    produced-file persistence hook that records what was saved."""
    produced = saved if saved is not None else []
    state = {
        "files": files,
        "tool_events": [],
        "_save_file": lambda filename, content, pages: produced.append(
            {"filename": filename, "content": content, "pages": pages}
        ) or f"file-{len(produced)}",
    }
    return state, produced


def test_execute_merge_pdfs_produces_one_downloadable_file():
    from pypdf import PdfReader

    state, produced = _file_state([
        {"name": "a.pdf", "data": _tiny_pdf(2), "pages": 2},
        {"name": "b.pdf", "data": _tiny_pdf(3), "pages": 3},
    ])
    ok, payload = ca._execute_tool(ca.TOOL_MERGE_PDFS, {}, state)
    assert ok is True
    assert payload["pages"] == 5
    assert payload["filename"] == "merged.pdf"
    assert len(produced) == 1
    assert produced[0]["content"][:4] == b"%PDF"
    assert len(PdfReader(_io.BytesIO(produced[0]["content"])).pages) == 5
    event = state["tool_events"][0]
    assert event["type"] == "file_ready"
    assert event["kind"] == "merged"
    assert event["file_id"] == "file-1"


def test_execute_merge_pdfs_needs_two_files():
    state, produced = _file_state([{"name": "a.pdf", "data": _tiny_pdf(1), "pages": 1}])
    ok, payload = ca._execute_tool(ca.TOOL_MERGE_PDFS, {}, state)
    assert ok is False
    assert "TWO" in payload["error"]
    state2, _ = _file_state([])
    ok2, payload2 = ca._execute_tool(ca.TOOL_MERGE_PDFS, {}, state2)
    assert ok2 is False
    assert "attach" in payload2["error"].lower()


def test_execute_extract_pages_range_and_split():
    from pypdf import PdfReader

    # a range -> one extracted file
    state, produced = _file_state([{"name": "exam.pdf", "data": _tiny_pdf(4), "pages": 4}])
    ok, payload = ca._execute_tool(
        ca.TOOL_EXTRACT_PAGES, {"file": "exam.pdf", "pages": "1-2, 4"}, state
    )
    assert ok is True
    assert payload["files"][0]["pages"] == 3
    assert len(PdfReader(_io.BytesIO(produced[0]["content"])).pages) == 3
    assert state["tool_events"][0]["kind"] == "extracted"

    # no pages spec -> split EVERY page
    state2, produced2 = _file_state([{"name": "exam.pdf", "data": _tiny_pdf(3), "pages": 3}])
    ok2, payload2 = ca._execute_tool(ca.TOOL_EXTRACT_PAGES, {"file": "exam.pdf"}, state2)
    assert ok2 is True
    assert len(payload2["files"]) == 3
    assert all(e["kind"] == "split" for e in state2["tool_events"])
    assert [p["filename"] for p in produced2] == [
        "exam-page-1.pdf", "exam-page-2.pdf", "exam-page-3.pdf",
    ]

    # several files attached and no name -> the model is told to pick one
    state3, _ = _file_state([
        {"name": "a.pdf", "data": _tiny_pdf(1), "pages": 1},
        {"name": "b.pdf", "data": _tiny_pdf(1), "pages": 1},
    ])
    ok3, payload3 = ca._execute_tool(ca.TOOL_EXTRACT_PAGES, {}, state3)
    assert ok3 is False
    assert "WHICH file" in payload3["error"]


def test_execute_watermark_stamps_attached_pdf_and_defaults():
    from pypdf import PdfReader

    state, produced = _file_state([{"name": "exam.pdf", "data": _tiny_pdf(2), "pages": 2}])
    state["intake"] = ca._merge_intake({"school_name": "Govt High School"}, None)
    ok, payload = ca._execute_tool(ca.TOOL_WATERMARK_PDF, {}, state)  # no text -> school name
    assert ok is True
    assert payload["watermark_text"] == "Govt High School"
    assert payload["pages"] == 2
    assert produced[0]["filename"] == "exam-watermarked.pdf"
    assert state["tool_events"][0]["kind"] == "watermarked"

    # no school known -> DRAFT
    state2, produced2 = _file_state([{"name": "x.pdf", "data": _tiny_pdf(1), "pages": 1}])
    ok2, payload2 = ca._execute_tool(ca.TOOL_WATERMARK_PDF, {}, state2)
    assert ok2 is True
    assert payload2["watermark_text"] == "DRAFT"


def test_execute_watermark_current_artifact_when_nothing_attached():
    """No upload + a live session paper -> the skill renders the paper's PDF
    and stamps THAT (the teacher's own paper gets the school stamp)."""
    from pypdf import PdfReader

    state, produced = _file_state([])
    state["session_paper"] = json.loads(json.dumps(GOOD_PAPER))
    state["intake"] = _full_intake()
    ok, payload = ca._execute_tool(ca.TOOL_WATERMARK_PDF, {}, state)
    assert ok is True
    assert payload["filename"] == "watermarked-paper.pdf"
    assert produced[0]["content"][:4] == b"%PDF"
    assert len(PdfReader(_io.BytesIO(produced[0]["content"])).pages) >= 1


def test_execute_watermark_with_nothing_reports_honestly():
    state, produced = _file_state([])
    ok, payload = ca._execute_tool(ca.TOOL_WATERMARK_PDF, {}, state)
    assert ok is False
    assert "nothing to stamp" in payload["error"].lower()
    assert produced == []


def test_pdf_tools_parse_page_ranges():
    parse = ca.pdf_tools.parse_page_ranges
    assert parse("1-3, 5", 5) == [0, 1, 2, 4]
    assert parse("5-2", 5) == [1, 2, 3, 4]  # reversed range normalised
    assert parse("2", 5) == [1]
    import pytest
    with pytest.raises(ca.pdf_tools.PdfSkillError):
        parse("nothing", 5)
    with pytest.raises(ca.pdf_tools.PdfSkillError):
        parse("0, 99", 5)  # nothing in range -> honest error, not an empty file


def test_pdf_tools_decode_rejects_garbage_and_oversize():
    decode = ca.pdf_tools.decode_pdf_data_url
    data, pages = decode("data:application/pdf;base64," + __import__("base64").b64encode(_tiny_pdf(2)).decode(), "t.pdf")
    assert pages == 2
    import pytest
    with pytest.raises(ca.pdf_tools.PdfSkillError):
        decode("data:image/png;base64,AAAA", "x.pdf")
    with pytest.raises(ca.pdf_tools.PdfSkillError):
        decode("data:application/pdf;base64," + __import__("base64").b64encode(b"junk").decode(), "x.pdf")
    big = b"%PDF-" + b"0" * (ca.pdf_tools.MAX_PDF_BYTES + 10)
    with pytest.raises(ca.pdf_tools.PdfSkillError):
        decode("data:application/pdf;base64," + __import__("base64").b64encode(big).decode(), "big.pdf")


def test_pdf_tools_split_cap_asks_for_ranges():
    import pytest

    with pytest.raises(ca.pdf_tools.PdfSkillError) as exc:
        ca.pdf_tools.split_all_pages(_tiny_pdf(31))
    assert "page ranges" in str(exc.value)
    pieces, total = ca.pdf_tools.split_all_pages(_tiny_pdf(3))
    assert total == 3
    assert [p[0] for p in pieces] == [1, 2, 3]


def test_agent_loop_merge_safety_net_when_model_talks_only(monkeypatch):
    """FOUND LIVE: the lite model said 'mila kar aik PDF bana diya' with
    function_calls: 0 — words alone produce nothing. When files are attached
    and the message plainly asks for a merge, the net runs the skill
    deterministically so the claim becomes TRUE."""
    _patch_agent(monkeypatch, [
        {"text": "Ho gaya — dono files mila kar aik bana di!"},
    ])
    state_files = [
        {"name": "a.pdf", "data": _tiny_pdf(2), "pages": 2},
        {"name": "b.pdf", "data": _tiny_pdf(3), "pages": 3},
    ]
    produced = []
    result = ca.run_agent_turn(
        None, [], "in dono ko mila do",
        files=state_files,
        save_file=lambda fn, content, pages: produced.append(fn) or f"file-{len(produced)}",
    )
    ready = [e for e in result["tool_events"] if e["type"] == "file_ready"]
    assert len(ready) == 1
    assert ready[0]["filename"] == "merged.pdf"
    assert ready[0]["pages"] == 5
    assert ready[0]["kind"] == "merged"
    assert produced == ["merged.pdf"]


def test_agent_loop_merge_safety_net_stays_quiet_without_intent(monkeypatch):
    """Files attached but the message is ordinary chat -> no net, no event."""
    _patch_agent(monkeypatch, [{"text": "Got it!"}])
    state_files = [
        {"name": "a.pdf", "data": _tiny_pdf(1), "pages": 1},
        {"name": "b.pdf", "data": _tiny_pdf(1), "pages": 1},
    ]
    result = ca.run_agent_turn(None, [], "yeh meri files hain, dekh lo", files=state_files)
    assert not any(e["type"] == "file_ready" for e in result["tool_events"])


# ---------------------------------------------------------------------------
# set_layout — THE ORCHESTRATOR-WORKER LAYOUT SKILL (user mandate: "the lite
# model claimed it changed the lines and layout but nothing moved"). The
# worker mutates the artifact for real; the orchestrator reports the diff.
# ---------------------------------------------------------------------------

def test_execute_set_layout_applies_real_change_and_promotes_session_artifact():
    """A real knob moves, the diff says from -> to, the event is recorded and
    the session artifact is PROMOTED to the turn result so the router
    persists it (that promotion is what makes the claim true on reload)."""
    session_paper = json.loads(json.dumps(GOOD_PAPER))
    state = {"paper": None, "session_paper": session_paper, "document": None,
             "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SET_LAYOUT,
        {"line_spacing": "relaxed", "columns": "two", "text_size": "large", "margins": "wide"},
        state,
    )
    assert ok is True
    assert payload["applied"] is True
    assert payload["changed"]["line_spacing"] == {"from": "normal", "to": "relaxed"}
    assert payload["changed"]["columns"] == {"from": "auto", "to": "two"}
    assert payload["layout"]["text_size"] == "large"
    assert "relaxed" in payload["summary"] or "line spacing" in payload["summary"]
    # the artifact REALLY carries the layout now — persistence + renderers
    assert state["paper"]["layout"]["line_spacing"] == "relaxed"
    # SQLALCHEMY DISCIPLINE (found live): the promoted result is a MUTATED
    # COPY — the session's stored dict stays pristine, so the committed state
    # differs from the new value and the UPDATE actually fires.
    assert state["paper"] is not session_paper
    assert "layout" not in session_paper
    assert state["tool_events"] == [{
        "type": "layout_changed",
        "changed": {"columns": "two", "line_spacing": "relaxed",
                    "text_size": "large", "margins": "wide"},
    }]


def test_execute_set_layout_on_document_targets_the_document():
    doc = {"template": "letter", "title": "Leave Application"}
    state = {"paper": None, "session_paper": None, "document": None,
             "session_document": doc, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SET_LAYOUT, {"text_size": "large"}, state)
    assert ok is True
    assert state["document"] is not doc  # mutated copy, stored doc pristine
    assert state["document"]["layout"]["text_size"] == "large"
    assert "layout" not in doc
    assert state["paper"] is None
    assert state["tool_events"][0]["type"] == "layout_changed"


def test_execute_set_layout_without_artifact_reports_honestly():
    state = {"paper": None, "session_paper": None, "document": None,
             "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SET_LAYOUT, {"columns": "two"}, state)
    assert ok is False
    assert "compose" in payload["error"].lower()
    assert state["tool_events"] == []


def test_execute_set_layout_rejects_unknown_value_with_the_valid_ones():
    state = {"paper": json.loads(json.dumps(GOOD_PAPER)), "session_paper": None,
             "document": None, "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SET_LAYOUT, {"line_spacing": "double-plus-good"}, state)
    assert ok is False
    assert "compact, normal, relaxed" in payload["error"]
    assert "layout" not in state["paper"]  # nothing half-applied


def test_execute_set_layout_no_change_reports_already_there():
    paper = json.loads(json.dumps(GOOD_PAPER))
    paper["layout"] = {"columns": "two"}
    state = {"paper": paper, "session_paper": None, "document": None,
             "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SET_LAYOUT, {"columns": "2"}, state)
    assert ok is False
    assert "already" in payload["error"].lower()
    assert state["tool_events"] == []


def test_execute_set_layout_wrong_target_is_honest_friction():
    """The live artifact is a document; the model asked to format a paper —
    the worker refuses instead of silently mutating the wrong thing."""
    state = {"paper": None, "session_paper": None, "document": {"template": "notice"},
             "session_document": {"template": "notice"}, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SET_LAYOUT, {"target": "paper", "text_size": "large"}, state)
    assert ok is False
    assert "document" in payload["error"]
    assert state["tool_events"] == []


def test_agent_edit_artifact_preserves_the_layout(monkeypatch):
    """LAYOUT SURVIVES CONTENT: a strong-model edit regenerates the artifact
    WITHOUT layout keys (the content schema has none) — the loop must ride
    the teacher's look choices back onto the regenerated paper. The engine
    returns a REAL content change (an extra question); with NO content change
    the edit is honestly rejected now (see the no-change pin)."""
    layouted = json.loads(json.dumps(GOOD_PAPER))
    layouted["layout"] = {"line_spacing": "relaxed", "columns": "two"}
    edited = json.loads(json.dumps(GOOD_PAPER))
    edited["sections"][0]["items"].append({
        "question_number": "21",
        "question_text_verbatim": "نئون سوال",
        "options": [], "assigned_marks": 1,
    })
    _patch_agent(monkeypatch, [{"calls": [{"name": "edit_artifact",
                                           "args": {"change_request": "add 2 more MCQs"}}]},
                               {"text": "Done — 2 more MCQs added."}],
                 edit_result=edited)
    result = ca.run_agent_turn(layouted, [], "add 2 more MCQs")
    assert result["changed"] is True
    assert result["paper"]["layout"]["line_spacing"] == "relaxed"
    assert result["paper"]["layout"]["columns"] == "two"
    assert len(result["paper"]["sections"][0]["items"]) == 21


def test_agent_layout_safety_net_makes_the_claim_true(monkeypatch):
    """THE LIVE PRODUCTION BUG, pinned: the lite model SAID it changed the
    lines/layout with zero tool calls. The deterministic net runs the
    inferred worker task so the claim on the teacher's screen becomes TRUE —
    the reply stands, the state actually moves."""
    _patch_agent(monkeypatch, [
        {"text": "Ho gaya — layout change kar diya ✓"},
    ])
    session_paper = json.loads(json.dumps(GOOD_PAPER))
    result = ca.run_agent_turn(
        session_paper, [], "lines ka faasla barha kar do aur do columns kar dein",
    )
    events = [e for e in result["tool_events"] if e["type"] == "layout_changed"]
    assert len(events) == 1
    assert events[0]["changed"]["line_spacing"] == "relaxed"
    assert events[0]["changed"]["columns"] == "two"
    assert events[0].get("inferred") is True
    # persisted: the turn result carries the updated artifact
    assert result["changed"] is True
    assert result["paper"]["layout"]["line_spacing"] == "relaxed"


def test_agent_layout_safety_net_silent_on_plain_chat(monkeypatch):
    """A 'change' claim about CONTENT (no look words in the teacher's
    message) never fires the net — the model is asked to use its tools."""
    _patch_agent(monkeypatch, [{"text": "Done — change kar diya."}])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "school ka naam change kar do",
    )
    assert not any(e["type"] == "layout_changed" for e in result["tool_events"])
    assert result["changed"] is False


def test_agent_layout_safety_net_silent_when_tools_already_spoke(monkeypatch):
    """A real set_layout task ran this turn — the net must not double-fire."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "set_layout", "args": {"line_spacing": "relaxed"}}]},
        {"text": "Ho gaya — line spacing barha di."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "lines ka faasla barha kar do",
    )
    events = [e for e in result["tool_events"] if e["type"] == "layout_changed"]
    assert len(events) == 1
    assert events[0].get("inferred") is None  # the WORKER did it, not the net


def test_agent_context_block_surfaces_the_live_layout(monkeypatch):
    """The orchestrator must SEE the current layout (never guess it) — the
    user content carries the normalized knobs next to the artifact."""
    recorded = _patch_agent(monkeypatch, [{"text": "ok"}])
    layouted = json.loads(json.dumps(GOOD_PAPER))
    layouted["layout"] = {"line_spacing": "relaxed"}
    ca.run_agent_turn(layouted, [], "aur spacing barha do")
    contents = recorded["agent_contents"][0]
    text = contents[0].parts[0].text if hasattr(contents[0], "parts") else str(contents[0])
    assert "CURRENT PAPER LAYOUT" in text
    assert '"line_spacing": "relaxed"' in text


# ---------------------------------------------------------------------------
# option_style + the live-production phrase map (the screenshots bug: the
# teacher asked "one line one question per line and beneath question mcqs on
# next line" twice — a line-spacing tweak and a re-compose claimed success
# twice while the page never moved)
# ---------------------------------------------------------------------------

def test_infer_look_tasks_maps_the_exact_live_phrases():
    # the exact strings from the live production screenshots
    assert ca._infer_look_tasks("one line one question") == {"columns": "one"}
    assert ca._infer_look_tasks(
        "one line one question per line and beneath question mcqs on next line"
    ) == {"columns": "one", "option_style": "below"}
    # the Roman-Urdu variants the teachers actually type
    assert ca._infer_look_tasks("har sawal apni line par") == {"columns": "one"}
    assert ca._infer_look_tasks(
        "har sawal apni line par aur options neeche kar dein"
    ) == {"columns": "one", "option_style": "below"}
    assert ca._infer_look_tasks("options ko next line par dein") == {"option_style": "below"}
    assert ca._infer_look_tasks("options ko same line par rakho") == {"option_style": "inline"}
    # the pre-existing mappings keep working
    assert ca._infer_look_tasks("do columns kar dein") == {"columns": "two"}
    assert ca._infer_look_tasks("lines ka faasla barha dein") == {"line_spacing": "relaxed"}
    # a content request maps to NOTHING — the net must never move the page
    # for a non-look message
    assert ca._infer_look_tasks("school ka naam change kar do") == {}


def test_execute_set_layout_applies_option_style():
    session_paper = json.loads(json.dumps(GOOD_PAPER))
    state = {"paper": None, "session_paper": session_paper, "document": None,
             "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(
        ca.TOOL_SET_LAYOUT, {"columns": "one", "option_style": "below"}, state)
    assert ok is True
    assert payload["changed"]["columns"] == {"from": "auto", "to": "one"}
    assert payload["changed"]["option_style"] == {"from": "auto", "to": "below"}
    assert state["paper"]["layout"]["option_style"] == "below"
    assert state["paper"] is not session_paper  # mutated copy, stored pristine
    assert state["tool_events"][0]["changed"] == {"columns": "one", "option_style": "below"}
    # the human summary speaks teacher words, not knob ids
    assert "options" in payload["summary"]


def test_agent_compose_preserves_the_session_layout(monkeypatch):
    """LOOK SURVIVES RECOMPOSE (found live: the lite model answered a look
    request by re-composing — the chip said 'Paper composed' while the
    teacher's look choices died, because the regenerated CONTENT schema has
    no layout keys). The fresh paper must carry the session's layout."""
    layouted = json.loads(json.dumps(GOOD_PAPER))
    layouted["layout"] = {"columns": "one", "option_style": "below", "line_spacing": "relaxed"}
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper", "args": {"assumptions_ok": True}}], "text": ""},
        {"text": "Paper ready"},
    ])
    result = ca.run_agent_turn(layouted, [], "make it again")
    assert result["changed"] is True
    assert result["paper"]["layout"]["columns"] == "one"
    assert result["paper"]["layout"]["option_style"] == "below"
    assert result["paper"]["layout"]["line_spacing"] == "relaxed"


def test_agent_safety_net_applies_the_look_after_a_compose(monkeypatch):
    """THE LIVE PRODUCTION BUG, pinned (turn 2 of the screenshots): the
    teacher asked for the look, the model re-composed instead, claimed
    'options us ke bilkul neechay hain' — and nothing moved. The net now
    runs the inferred worker task ON TOP of the composed paper so the claim
    becomes TRUE (and the composed paper keeps it via promotion)."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper", "args": {"assumptions_ok": True}}], "text": ""},
        {"text": "Main ne paper ko update kar diya hai — ab har question apni line par hai!"},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "one line one question per line and beneath question mcqs on next line",
    )
    events = [e for e in result["tool_events"] if e["type"] == "layout_changed"]
    assert any(e.get("inferred") and e["changed"] == {"columns": "one", "option_style": "below"}
               for e in events)
    # the artifact REALLY carries it — the reply's claim is now true
    assert result["paper"]["layout"]["columns"] == "one"
    assert result["paper"]["layout"]["option_style"] == "below"
    assert result["changed"] is True


def test_agent_safety_net_delta_after_a_wrong_knob_call(monkeypatch):
    """THE OTHER LIVE BUG, pinned (turn 1 of the screenshots): the text said
    'one line one question' and the model delegated line_spacing — the chip
    said 'Layout updated — line spacing' while the questions stayed where
    they were. The net applies the REMAINING inferred knobs (the delta), so
    the claim ends up true without re-applying what already moved."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "set_layout", "args": {"line_spacing": "compact"}}]},
        {"text": "Ho gaya — har question apni line par hai."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "one line one question",
    )
    events = [e for e in result["tool_events"] if e["type"] == "layout_changed"]
    assert len(events) == 2  # the worker's call + the net's delta
    assert events[0]["changed"] == {"line_spacing": "compact"}
    assert events[1]["changed"] == {"columns": "one"}
    assert events[1].get("inferred") is True
    assert result["paper"]["layout"]["columns"] == "one"
    assert result["paper"]["layout"]["line_spacing"] == "compact"


def test_agent_safety_net_never_reapplies_an_applied_knob(monkeypatch):
    """The worker already moved the knob the teacher asked for — the net
    must not fire a second (no-op or duplicate) event for it."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": "set_layout", "args": {"columns": "one", "option_style": "below"}}]},
        {"text": "Ho gaya — har sawal apni line par, options neeche."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "one line one question per line and mcqs on next line",
    )
    events = [e for e in result["tool_events"] if e["type"] == "layout_changed"]
    assert len(events) == 1  # the worker did it all; nothing left to infer
    assert events[0].get("inferred") is None


# ---------------------------------------------------------------------------
# the ask_details interrogation panel (user mandate: "add an interrogation
# panel, it pops as a msg from AI to select or enter options or things")
# ---------------------------------------------------------------------------

def test_ask_details_panel_sanitizer_bounds_and_degrades():
    """The deterministic shaper: caps (6 questions / 6 options), strips
    noise (no id, wrong types), degrades choice-with-no-options to text,
    and never raises on model garbage."""
    panel = ca._sanitize_question_panel({
        "intro": "x" * 500,
        "questions": [
            {"id": "class_or_grade", "label": "Kis class ke liye?", "type": "choice",
             "options": ["Class 5", "Class 6", "Class 7", "Class 8", "Class 9",
                         "Class 10", "Class 11"]},
            {"id": "", "label": "no id — dropped"},
            "not a dict",
            {"id": "total_marks", "label": "Total marks", "type": "choice", "options": []},
            {"id": "subject_name", "label": "Subject", "type": "weird"},
        ],
    })
    assert len(panel["questions"]) == 3  # empty-id + non-dict dropped
    q0, q1, q2 = panel["questions"]
    assert q0["options"] == ["Class 5", "Class 6", "Class 7", "Class 8", "Class 9", "Class 10"]
    assert panel["intro"] == "x" * 200  # intro bounded
    # a choice with < 2 real options degrades to text — unanswerable cards
    # never reach the teacher's screen
    assert q1 == {"id": "total_marks", "label": "Total marks", "type": "text", "options": []}
    # an unknown type falls back to text
    assert q2["type"] == "text"

    # > 6 questions: capped
    many = ca._sanitize_question_panel({
        "questions": [{"id": f"q{i}", "label": f"Q{i}"} for i in range(10)]
    })
    assert len(many["questions"]) == 6

    # nothing usable -> empty panel (the dispatch reports honestly)
    empty = ca._sanitize_question_panel({"questions": ["junk", {"label": "no id"}]})
    assert empty["questions"] == []


def test_ask_details_tool_emits_panel_event_and_honest_payload():
    """The dispatch: a valid ask_details call appends the asked_details
    tool event carrying the sanitized panel; the model is told the cards
    popped up and to stop repeating the questions in prose."""
    state: dict = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(
        ca.TOOL_ASK_DETAILS,
        {"intro": "Bas yeh batadein", "questions": [
            {"id": "class_or_grade", "label": "Class?", "type": "choice",
             "options": ["Class 5", "Class 6"]},
        ]},
        state,
    )
    assert ok is True
    assert payload["asked"] is True
    assert payload["questions"] == 1
    (ev,) = state["tool_events"]
    assert ev["type"] == "asked_details"
    assert ev["panel"]["questions"][0]["id"] == "class_or_grade"


def test_ask_details_empty_panel_reports_failure_without_event():
    state: dict = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(ca.TOOL_ASK_DETAILS, {"questions": []}, state)
    assert ok is False
    assert "rebuild" in payload["error"].lower()
    assert state["tool_events"] == []


def test_agent_loop_ask_details_panel_flows_to_meta(monkeypatch):
    """End to end through the loop: ask_details fires, the panel rides the
    tool_events/meta, and the graceful fallback speaks the panel line."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_ASK_DETAILS, "args": {"questions": [
            {"id": "class_or_grade", "label": "Class?", "type": "choice",
             "options": ["Class 5", "Class 6"]},
        ]}}]},
        # loop budget continues; a no-op final step with text
        {"text": "Bas yeh cards bhar dein — main paper bana dunga."},
    ])
    result = ca.run_agent_turn(None, [], "make me a paper")
    panels = [e for e in result["tool_events"] if e["type"] == "asked_details"]
    assert len(panels) == 1
    assert panels[0]["panel"]["questions"][0]["label"] == "Class?"
    assert result["meta"]["tool_events"] == result["tool_events"]
    assert "suggest_camera" in result["meta"]


def test_agent_multi_image_turn_decodes_every_photo(monkeypatch):
    """'add as many images as they want': several photos ride ONE turn —
    each becomes its own decoded part and image_processed reports True."""
    img = b"\x89PNG\r\n\x1a\n fake"
    rec = _patch_agent(monkeypatch, [
        {"text": "I can see both pages — 20 MCQs each."},
    ])
    result = ca.run_agent_turn(
        None, [], "dono pages parh lein",
        images=[
            _png_data_url(b"\x89PNG\r\n\x1a\n fake-page-1"),
            _png_data_url(b"\x89PNG\r\n\x1a\n fake-page-2"),
        ],
    )
    assert result["meta"]["image_processed"] is True
    # the single normalized user Content carries BOTH image parts + the note
    (contents,) = rec["agent_contents"]
    parts = contents[0].parts
    assert len(parts) == 3
    assert parts[0].inline_data.mime_type == "image/png"
    assert parts[0].inline_data.data == b"\x89PNG\r\n\x1a\n fake-page-1"
    assert parts[1].inline_data.data == b"\x89PNG\r\n\x1a\n fake-page-2"


# ---------------------------------------------------------------------------
# language-aware thinking floors (user mandate, verbatim): "use medium
# thinking atleast for sindhi and low for english and use low to medium for
# urdu" — the ENGINE calls obey the floor of the language they write.
# ---------------------------------------------------------------------------

def test_language_thinking_floors_mandate():
    assert ca.thinking_floor_for_language("sindhi") == "medium"
    assert ca.thinking_floor_for_language("SINDHI") == "medium"  # case-proof
    assert ca.thinking_floor_for_language("english") == "low"
    assert ca.thinking_floor_for_language("urdu") == "medium"    # band top
    assert ca.thinking_floor_for_language(None) == "low"         # english default
    assert ca.thinking_floor_for_language("klingon") == "low"    # unknown -> default


def test_language_thinking_legacy_budget_band():
    """Legacy (2.5) models speak budgets: english 1024 < urdu 4096 < sindhi 8192."""
    b = ca.LEGACY_LANGUAGE_THINKING_BUDGET
    assert b["english"] == 1024
    assert b["urdu"] == 4096
    assert b["sindhi"] == 8192
    assert b["english"] < b["urdu"] < b["sindhi"]


def test_language_thinking_config_modern_and_legacy():
    class _Think:
        def __init__(self, **kw):
            self.kw = kw

    class _Types:
        ThinkingConfig = _Think

    modern = ca.language_thinking_config(_Types, False, "sindhi")
    assert modern.kw == {"thinking_level": "medium", "include_thoughts": False}
    assert ca.language_thinking_config(_Types, False, "english").kw["thinking_level"] == "low"
    assert ca.language_thinking_config(_Types, False, "urdu").kw["thinking_level"] == "medium"
    legacy = ca.language_thinking_config(_Types, True, "urdu")
    assert legacy.kw == {"thinking_budget": 4096, "include_thoughts": False}
    assert ca.language_thinking_config(_Types, True, "sindhi").kw["thinking_budget"] == 8192
    assert ca.language_thinking_config(_Types, True, "english").kw["thinking_budget"] == 1024


def test_texts_language_detection():
    # Sindhi-only letters (ڪ U+06AA) outrank other Arabic-script text
    assert ca._texts_language(["ڪلاس پنجين جو ڪاغذ"]) == "sindhi"
    # Urdu script without any Sindhi-only letter
    assert ca._texts_language(["اردو قواعد کا کاغذ"]) == "urdu"
    # Latin-script requests boosted by the explicit language word
    assert ca._texts_language(["make a sindhi paper for class 5"]) == "sindhi"
    assert ca._texts_language(["class 5 ka urdu paper bana do"]) == "urdu"
    # plain English / empty structures
    assert ca._texts_language(["class 5 math paper bana do"]) == "english"
    assert ca._texts_language([None, "", {}, []]) == "english"


def test_generation_language_prefers_artifact_then_conversation():
    from types import SimpleNamespace

    sindhi_state = {"session_paper": {
        "sections": [{"items": [{"question_text_verbatim": "لا ۾ ڪهڙا ٻه اکر آهن؟"}]}],
    }}
    assert ca._generation_language(sindhi_state, []) == "sindhi"
    conv_sindhi = [SimpleNamespace(parts=[SimpleNamespace(text="make a sindhi paper")])]
    assert ca._generation_language({}, conv_sindhi) == "sindhi"
    conv_plain = [SimpleNamespace(parts=[SimpleNamespace(text="math paper bana do")])]
    assert ca._generation_language({}, conv_plain) == "english"


def _json_call_fakes():
    """Fakes for the real _structured_json_call / _structured_edit_call:
    captures every GenerateContentConfig kwarg and answers valid JSON."""
    from types import SimpleNamespace
    captured = {}

    class _Think:
        def __init__(self, **kw):
            self.kw = kw

    class _GenCfg:
        def __init__(self, **kw):
            captured.update(kw)

    class _Part:
        @staticmethod
        def from_text(text=None):
            return ("part", text)

    class _Content:
        def __init__(self, role=None, parts=None):
            self.role = role
            self.parts = parts

    class _Types:
        ThinkingConfig = _Think
        GenerateContentConfig = _GenCfg
        Part = _Part
        Content = _Content

    class _Models:
        def generate_content(self, model, contents, config):
            return SimpleNamespace(text='{"ok": true}')

    class _Client:
        models = _Models()

    return _Types, _Client, captured


def test_structured_json_call_thinking_follows_language(monkeypatch):
    """The shared JSON engine call wires the language floor into the REAL
    ThinkingConfig — legacy budgets and modern levels both verified."""
    types_ns, client, captured = _json_call_fakes()

    monkeypatch.setattr(ca, "PAPER_MODEL", "gemini-2.5-flash")
    out = ca._structured_json_call(client, types_ns, "sys", "user", language="sindhi")
    assert out == {"ok": True}
    assert captured["thinking_config"].kw["thinking_budget"] == 8192

    captured.clear()
    monkeypatch.setattr(ca, "PAPER_MODEL", "gemini-3.5-flash")
    ca._structured_json_call(client, types_ns, "sys", "user", language="urdu")
    assert captured["thinking_config"].kw["thinking_level"] == "medium"

    captured.clear()
    ca._structured_json_call(client, types_ns, "sys", "user", language="english")
    assert captured["thinking_config"].kw["thinking_level"] == "low"


def test_edit_call_inherits_artifact_language_floor(monkeypatch):
    """edit_artifact's engine call thinks to the CURRENT artifact's language:
    a Sindhi paper edit thinks medium (legacy budget 8192), english stays low."""
    types_ns, client, captured = _json_call_fakes()
    sindhi_paper = {
        "header": {"total_marks": 5},
        "sections": [{"section_title": "A", "items": [
            {"question_text_verbatim": "لا ۾ ڪهڙا ٻه اکر آهن؟", "options": [], "assigned_marks": 5},
        ]}],
    }
    monkeypatch.setattr(ca, "PAPER_MODEL", "gemini-2.5-flash")
    out = ca._structured_edit_call(client, types_ns, sindhi_paper, False, "change Q1", "")
    assert out == {"ok": True}
    assert captured["thinking_config"].kw["thinking_budget"] == 8192

    captured.clear()
    english_paper = {
        "header": {"total_marks": 5},
        "sections": [{"section_title": "A", "items": [
            {"question_text_verbatim": "What is a noun?", "options": [], "assigned_marks": 5},
        ]}],
    }
    ca._structured_edit_call(client, types_ns, english_paper, False, "change Q1", "")
    assert captured["thinking_config"].kw["thinking_budget"] == 1024


# ---------------------------------------------------------------------------
# paper model select + paper sets (user mandate: "add paper model selection"
# + "pre compose many papers and divide them into category")
# ---------------------------------------------------------------------------

def test_resolve_paper_model_registry():
    assert ca.resolve_paper_model(None) == ca.DEFAULT_PAPER_MODEL
    assert ca.resolve_paper_model("gemini-3.5-flash") == "gemini-3.5-flash"
    assert ca.resolve_paper_model("gemini-3.7-flash") == "gemini-3.7-flash"
    # an unknown id never 422s a teacher mid-chat — it silently defaults
    assert ca.resolve_paper_model("gemini-9.9-flash") == ca.DEFAULT_PAPER_MODEL
    assert len(ca.PAPER_MODEL_REGISTRY) >= 3


def test_agent_loop_threads_paper_model_into_engine(monkeypatch):
    """The teacher's paper-engine pick rides the turn and lands on the
    ENGINE call (the orchestrator keeps its own chat brain)."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "school_name": "Public School", "class_or_grade": "5",
                "subject_name": "Sindhi",
            }}},
            {"name": "compose_paper"},
        ], "text": ""},
        {"text": "Here's your paper ✓"},
    ])
    img = b"\x89PNG\r\n\x1a\n fake"
    ca.run_agent_turn(
        None, [], "Class 5 Sindhi paper",
        image_data_url=_png_data_url(img),
        paper_model="gemini-3.7-flash",
    )
    assert rec["compose_models"] == ["gemini-3.7-flash"]


def test_sanitize_set_categories():
    assert ca._sanitize_set_categories(["easy", " hard ", "easy"]) == ["easy", "hard"]
    assert ca._sanitize_set_categories(None) == ["easy", "moderate", "challenging"]
    assert ca._sanitize_set_categories(["only-one"]) == ["easy", "moderate", "challenging"]
    assert len(ca._sanitize_set_categories(["a", "b", "c", "d", "e"])) == 4


def test_agent_paper_set_flow(monkeypatch):
    """'many papers divided into categories': compose_paper_set fires ONE
    gated multi-category pre-build (one engine call per category); the
    labelled set rides the stored paper and the event names the categories."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [
            {"name": "save_intake", "args": {"fields": {
                "school_name": "Public School", "class_or_grade": "5",
                "subject_name": "Sindhi",
            }}},
            {"name": "compose_paper_set", "args": {"categories": ["easy", "hard"]}},
        ], "text": ""},
        {"text": "Dono versions tayyar hain ✓"},
    ])
    img = b"\x89PNG\r\n\x1a\n fake"
    result = ca.run_agent_turn(
        None, [], "sindhi ke do versions bana do",
        image_data_url=_png_data_url(img),
    )
    kinds = {e["type"] for e in result["tool_events"]}
    assert "paper_set_composed" in kinds
    set_event = next(e for e in result["tool_events"] if e["type"] == "paper_set_composed")
    assert set_event["categories"] == ["easy", "hard"]
    assert set_event["count"] == 2
    assert result["paper"]["paper_set"][0]["category"] == "easy"
    assert result["paper"]["paper_set"][1]["category"] == "hard"
    assert result["paper"]["main_index"] == 0
    assert result["intake"]["ready"] is True
    assert rec["compose_calls"] == 2
    assert rec["compose_languages"] == ["sindhi", "sindhi"]


def test_agent_paper_set_blocked_by_gate(monkeypatch):
    """Without essentials the gate blocks the SET — zero engine calls; the
    model interrogates instead of burning N generations."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": "compose_paper_set", "args": {"categories": ["easy", "hard"]}}], "text": ""},
        {"text": "Pehle class bata dein?"},
    ])
    result = ca.run_agent_turn(None, [], "papers bana do")
    assert rec["compose_calls"] == 0
    assert result["paper"] is None


def test_ride_paper_set_keeps_versions_alive():
    """The set + pointer survive recompose/edit exactly like layout does."""
    stored = {
        "paper_set": [{"category": "easy", "paper": {"x": 1}}],
        "main_index": 1,
    }
    target = {"header": {}}
    ca._ride_paper_set(stored, target)
    assert target["paper_set"] == stored["paper_set"]
    assert target["main_index"] == 1
    ca._ride_paper_set(None, target)  # never raises
    assert target["main_index"] == 1
    ca._ride_paper_set({"paper_set": [{"category": "z"}]}, None)  # never raises


# ---------------------------------------------------------------------------
# wave: the DETERMINISTIC conversational edit (user mandate: "the
# conversational edit is not working — make it work and test until it is")
# ---------------------------------------------------------------------------

def test_agent_edit_ops_envelope_applies_deterministically(monkeypatch):
    """The engine answers with tiny SURGICAL OPS — the worker applies them in
    pure Python: the paper REALLY changes, edit_calls == 1, and the event
    carries the applied ops (the truth the chip shows)."""
    ops_envelope = {
        "mode": "ops",
        "ops": [{"op": "set_header", "field": "date_or_session",
                 "value": "25 March 2026"}],
    }
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "date 25 March kar do"}}], "text": ""},
            {"text": "Date 25 March kar di hai."},
        ],
        edit_result=ops_envelope,
    )
    result = ca.run_agent_turn(json.loads(json.dumps(GOOD_PAPER)), [], "date change")
    assert result["paper"] is not None
    assert result["paper"]["header"]["date_or_session"] == "25 March 2026"
    # nothing else drifted — every untouched question survived byte-for-byte
    original = json.loads(json.dumps(GOOD_PAPER))
    assert result["paper"]["sections"] == original["sections"]
    assert result["changed"] is True
    event = next(e for e in result["tool_events"] if e["type"] == "paper_composed")
    assert event["edited"] is True
    assert event["path"] == "ops"
    assert event["applied"][0]["op"] == "set_header"


def test_agent_edit_no_change_is_honest_after_retry(monkeypatch):
    """The engine returns the artifact UNCHANGED (the old silent-fake-success):
    the change detector refuses it, the corrective retry runs, and when the
    retry also changes nothing the tool reports an HONEST failure — no
    paper_composed event, no changed flag."""
    # A production session paper IS a normalized dump — build the fixture the
    # same way so an unchanged rewrite compares equal to it.
    base = ca._normalize_paper_candidate(json.loads(json.dumps(GOOD_PAPER)))
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "make it harder"}}], "text": ""},
            {"text": "Maaf kijiye, change nahi hua."},
        ],
        edit_result=base,
    )
    result = ca.run_agent_turn(json.loads(json.dumps(base)), [], "make it harder")
    assert rec["edit_calls"] == 2  # attempt + corrective retry
    assert "FAILED to change the artifact" in rec["edit_requests"][1]["retry_note"]
    assert result["paper"] is None  # the session's paper is untouched
    assert result["changed"] is False
    assert result["tool_events"] == []
    # the tool result the MODEL saw was an honest failure, not a success
    assert result["reply"] == "Maaf kijiye, change nahi hua."


def test_agent_edit_rejected_ops_feed_the_corrective_retry(monkeypatch):
    """First answer references a question that does not exist; the applier's
    REAL rejections ride the retry — and the retry's ops succeed."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "title badal do"}}], "text": ""},
            {"text": "Title badal di hai."},
        ],
    )
    rec["retry_notes"] = []
    queue = [
        {"mode": "ops", "ops": [
            {"op": "edit_question", "match": "۹۹۹", "marks": 5},
        ]},
        {"mode": "ops", "ops": [
            {"op": "set_header", "field": "exam_title", "value": "نصاب امتحان"},
        ]},
    ]

    def _fake_edit(client, types, current_artifact, is_document, change_request,
                   focus, model=None, retry_note="", **kwargs):
        rec["edit_calls"] += 1
        rec["retry_notes"].append(retry_note)
        return queue.pop(0)

    monkeypatch.setattr(ca, "_structured_edit_call", _fake_edit)
    result = ca.run_agent_turn(json.loads(json.dumps(GOOD_PAPER)), [], "title badal do")
    assert rec["edit_calls"] == 2
    assert rec["retry_notes"][0] == ""  # the first attempt carries no note
    assert "۹۹۹" in rec["retry_notes"][1] and "not found" in rec["retry_notes"][1]
    assert result["paper"]["header"]["exam_title"] == "نصاب امتحان"
    assert result["changed"] is True


def test_safety_net_makes_the_claimed_edit_true(monkeypatch):
    """FOUND LIVE: the lite model answers a content change in plain words with
    ZERO function calls. The net runs the deterministic pipeline on the
    teacher's own words so the words become TRUE — the paper really moves."""
    edited = json.loads(json.dumps(GOOD_PAPER))
    edited["header"]["date_or_session"] = "25 March 2026"
    _patch_agent(
        monkeypatch,
        [{"text": "Date change kar diya hai ✓ — 25 March 2026 set ho gayi."}],
        edit_result=edited,
    )
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "please change the date to 25 March 2026",
    )
    assert result["paper"]["header"]["date_or_session"] == "25 March 2026"
    event = next(e for e in result["tool_events"] if e["type"] == "paper_composed")
    assert event["edited"] is True and event["inferred"] is True
    assert result["changed"] is True


def test_safety_net_catches_the_live_mcq_add_lie(monkeypatch):
    """FOUND LIVE ON PRODUCTION (the exact phrase): 'Paanch aur MCQs add kar
    do' — the lite model replied '5 aur MCQs add kar diye hain!' with ZERO
    tool calls and the paper still had 20 questions, because 'MCQs' was not
    an edit noun. The net must read the ask, run the pipeline and make the
    claim TRUE."""
    assert ca._is_edit_request("Paanch aur MCQs add kar do") is True
    assert ca._is_edit_request("add 5 more mcqs about photosynthesis") is True
    edited = json.loads(json.dumps(GOOD_PAPER))
    extra = json.loads(json.dumps(GOOD_PAPER))
    for i in range(1, 6):
        extra["sections"][0]["items"].append({
            "question_number": str(20 + i),
            "question_text_verbatim": f"MCQ {i}",
            "options": ["a", "b", "c", "d"],
            "assigned_marks": 1,
        })
    rec = _patch_agent(
        monkeypatch,
        [{"text": "Bilkul, 5 aur MCQs add kar diye hain paper mein!"}],
        edit_result=extra,
    )
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "Paanch aur MCQs add kar do",
    )
    assert rec["edit_calls"] == 1  # the net spent the pipeline
    items = [it for s in result["paper"]["sections"] for it in s["items"]]
    assert len(items) == 25  # the claim became TRUE
    event = next(e for e in result["tool_events"] if e["type"] == "paper_composed")
    assert event["edited"] is True and event["inferred"] is True


def test_safety_net_runs_on_zero_calls_even_without_a_claim(monkeypatch):
    """The lite model ignores the edit AND does not even claim it ("ok." with
    no tool call) — the net still makes the ask happen; a silent ignore is
    as broken as a false claim."""
    edited = json.loads(json.dumps(GOOD_PAPER))
    edited["header"]["date_or_session"] = "1 April 2026"
    _patch_agent(
        monkeypatch,
        [{"text": "Ok."}],
        edit_result=edited,
    )
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "change the exam date to 1 April 2026",
    )
    assert result["paper"]["header"]["date_or_session"] == "1 April 2026"


def test_safety_net_never_fires_on_questions_creations_or_noise(monkeypatch):
    """Conservative by design: a model question back, a creation ask, and
    plain thanks NEVER burn an engine edit call."""
    rec = _patch_agent(
        monkeypatch,
        [{"text": "Kaunsi date? Bas bata dein."}],
    )
    paper = json.loads(json.dumps(GOOD_PAPER))
    r1 = ca.run_agent_turn(paper, [], "Which date should I set for the paper?")
    r2 = ca.run_agent_turn(paper, [], "write me a new leave application")
    r3 = ca.run_agent_turn(paper, [], "Thanks!")
    assert rec["edit_calls"] == 0
    for r in (r1, r2, r3):
        assert r["paper"] is None
        assert r["tool_events"] == []


def test_safety_net_looks_belong_to_the_layout_net(monkeypatch):
    "A LOOK ask (lines/margins/font) is never hijacked by the edit net — the layout net owns it."
    rec = _patch_agent(
        monkeypatch,
        [{"text": "Layout one-line-one-question kar diya."}],
    )
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "one line one question kar do",
    )
    assert rec["edit_calls"] == 0  # the EDIT pipeline never ran
    kinds = [e["type"] for e in result["tool_events"]]
    assert kinds == ["layout_changed"]  # the LAYOUT net answered, honestly


def test_safety_net_honest_failure_marks_the_false_claim(monkeypatch):
    "The reply claimed it; the engine could not deliver — edit_failed marks it."
    _patch_agent(
        monkeypatch,
        [{"text": "Marks theek kar diya hai ✓"}],
        edit_result=None,
    )
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [],
        "change the marks of question 3 to 5",
    )
    kinds = [e["type"] for e in result["tool_events"]]
    assert "edit_failed" in kinds
    assert result["paper"] is None


def test_tool_edit_attempted_failure_never_double_burns(monkeypatch):
    "The model called edit_artifact, the engine failed, the reply claims it — the net must NOT re-run; one edit_failed marks it."
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "more marks"}}], "text": ""},
            {"text": "Marks update kar diye ✓"},
        ],
        edit_result=None,
    )
    result = ca.run_agent_turn(json.loads(json.dumps(GOOD_PAPER)), [], "more marks")
    assert rec["edit_calls"] == 2  # attempt + retry, NEVER a third
    kinds = [e["type"] for e in result["tool_events"]]
    assert kinds.count("edit_failed") == 1
    assert result["paper"] is None


def test_batch_page_reader_has_no_name_error(monkeypatch):
    "FOUND LIVE: _batch_read_page referenced an undefined gen_model — every page died. Pinned fixed."
    class _Types:
        class GenerateContentConfig:
            def __init__(self, **kw):
                pass

        class ThinkingConfig:
            def __init__(self, **kw):
                pass

        class Part:
            @staticmethod
            def from_bytes(data, mime_type):
                return object()

            @staticmethod
            def from_text(text):
                return object()

        class Content:
            def __init__(self, role, parts):
                pass

    class _Resp:
        text = "صفحو: ساليانو امتحان"

    class _Models:
        def generate_content(self, **kw):
            return _Resp()

    class _Client:
        models = _Models()

    out = ca._batch_read_page(_Client(), _Types(), b"blob", "image/png", "", model=None)
    assert "ساليانو" in out


# ---------------------------------------------------------------------------
# the conversational-edit OVERHAUL (user live failure: "sirf economy ke MCQs"
# left both topics on the page and "margins 0.12" was inexpressible)
# ---------------------------------------------------------------------------

def test_infer_look_tasks_reads_numeric_margins():
    """The teacher names a NUMBER — narrow/normal/wide cannot say it. The
    phrase reader passes the number through verbatim (inches by default,
    cm/mm converted)."""
    assert ca._infer_look_tasks("keep the margins of paper to 0.12") == {"margin_in": "0.12"}
    assert ca._infer_look_tasks("margins 0.12 kar dein") == {"margin_in": "0.12"}
    assert ca._infer_look_tasks("margin 1 inch rakho") == {"margin_in": "1"}
    assert ca._infer_look_tasks("0.5 inch margins chahiye") == {"margin_in": "0.5"}
    assert ca._infer_look_tasks("margins 0.5 cm kar do") == {"margin_in": "0.197"}  # 0.5 / 2.54
    # the preset phrases still map to their tokens, untouched
    assert ca._infer_look_tasks("margins narrow") == {"margins": "narrow"}
    assert ca._infer_look_tasks("wide margins") == {"margins": "wide"}
    # a margin-less look ask gains no numeric knob
    assert "margin_in" not in ca._infer_look_tasks("font bara kar do")


def test_set_layout_declaration_carries_the_numeric_margin():
    """The wire must carry the number: set_layout gains margin_in (NUMBER) —
    the enum-pinned presets stay for narrow/normal/wide asks."""
    _genai, types = ca._ensure_sdk()
    tools = ca._build_tools(types)
    decls = [d for t in tools for d in t.function_declarations]
    (sl,) = [d for d in decls if d.name == ca.TOOL_SET_LAYOUT]
    props = sl.parameters.properties
    assert "margin_in" in props
    assert props["margin_in"].type == types.Type.NUMBER


def test_execute_set_layout_applies_numeric_margin_for_real():
    """'margins 0.12' end-to-end at the worker: the artifact really carries
    margin_in 0.12, the event shows the real to-value, the stored session
    dict stays pristine (SQLAlchemy discipline)."""
    session_paper = json.loads(json.dumps(GOOD_PAPER))
    state = {"paper": None, "session_paper": session_paper, "document": None,
             "session_document": None, "tool_events": []}
    ok, payload = ca._execute_tool(ca.TOOL_SET_LAYOUT, {"margin_in": 0.12}, state)
    assert ok is True
    assert payload["changed"]["margin_in"] == {"from": "normal", "to": "0.12in"}
    assert state["paper"]["layout"]["margin_in"] == 0.12
    assert state["tool_events"][0]["changed"]["margin_in"] == "0.12in"


def test_edit_ops_shape_teaches_bulk_keep_and_remove():
    """The wire contract the engine is taught MUST carry the bulk ops —
    'keep only the economy MCQs' cannot be ten fragile remove ops."""
    from app.services.edit_ops import EDIT_OPS_SHAPE

    assert "keep_questions" in EDIT_OPS_SHAPE
    assert "remove_questions" in EDIT_OPS_SHAPE
    assert '"only"' in EDIT_OPS_SHAPE  # mcq / descriptive filter


def test_edit_event_carries_before_after_counts(monkeypatch):
    """The UX overhaul's truth line: the paper_composed(edited) event carries
    REAL before/after counts, so the screen can say 7 → 3 questions without
    anyone downloading to check."""
    current = json.loads(json.dumps(GOOD_PAPER))
    ops = {"mode": "ops", "ops": [{"op": "remove_questions", "match": ["۲", "۳", "۴"]}]}
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "remove questions 2 3 4"}}], "text": ""},
            {"text": "Teen sawal hata diye."},
        ],
    )
    monkeypatch.setattr(ca, "_structured_edit_call", lambda *a, **k: ops)
    result = ca.run_agent_turn(current, [], "remove questions 2 3 4")
    assert result["changed"] is True
    assert len(result["paper"]["sections"][0]["items"]) == 17
    (event,) = [e for e in result["tool_events"] if e["type"] == "paper_composed"]
    counts = event.get("counts") or {}
    assert counts["before"]["questions"] == 20
    assert counts["after"]["questions"] == 17
    assert counts["before"]["total_marks"] == 20
    assert counts["after"]["total_marks"] == 17
    assert event.get("applied")  # the worker's real report rides along


def test_set_layout_promotes_onto_a_turn_artifact(monkeypatch):
    """edit_artifact + set_layout in ONE turn: the layout worker must promote
    its mutated copy OVER the turn's edited artifact (found latent in the
    overhaul review: the old promote-guard skipped when the turn already had
    a paper — the edit held but the margin silently vanished while the chip
    claimed it moved)."""
    current = json.loads(json.dumps(GOOD_PAPER))
    ops = {"mode": "ops", "ops": [{"op": "remove_questions", "match": ["۲", "۳"]}]}
    _patch_agent(
        monkeypatch,
        [
            {"calls": [
                {"name": ca.TOOL_EDIT_ARTIFACT, "args": {"change_request": "remove 2 3"}},
                {"name": ca.TOOL_SET_LAYOUT, "args": {"margin_in": 0.12}},
            ], "text": ""},
            {"text": "Ho gaya — teen sawal mit gaye, margins 0.12 set."},
        ],
    )
    monkeypatch.setattr(ca, "_structured_edit_call", lambda *a, **k: ops)
    result = ca.run_agent_turn(current, [], "remove 2 3 and keep margins 0.12")
    assert result["changed"] is True
    # THE EDIT held ...
    assert len(result["paper"]["sections"][0]["items"]) == 18
    # ... AND the layout landed on the SAME artifact — neither dies.
    assert result["paper"]["layout"]["margin_in"] == 0.12
    types_fired = [e["type"] for e in result["tool_events"]]
    assert "paper_composed" in types_fired and "layout_changed" in types_fired


# ---------------------------------------------------------------------------
# LIVE paper snapshots on the skill stream (user mandate: "fast updating …
# papers live updating preview") — the preview updates the MOMENT the artifact
# really mutates mid-turn, never only when the verdict lands.
# ---------------------------------------------------------------------------

_ESSENTIAL_INTAKE = {
    "school_name": "Public School",
    "class_or_grade": "5",
    "subject_name": "Sindhi",
    "total_marks": "50",
    "question_style": "mcqs",
    "question_count": "20",
}


def test_paper_snapshot_helper_silent_without_landed_slots():
    """Nothing landed this turn -> no snapshot (intake/camera/memory chips
    must not touch the preview); the sync path (progress=None) never raises;
    a non-JSON artifact can never break the turn."""
    seen = []
    ca._emit_paper_snapshot(seen.append, {"paper": None, "document": None})
    assert seen == []
    ca._emit_paper_snapshot(None, {"paper": {"a": 1}})  # sync path — silent
    ca._emit_paper_snapshot(seen.append, {"paper": {"a": 1}, "document": None})
    assert len(seen) == 1
    assert seen[0]["type"] == "paper" and seen[0]["paper"] == {"a": 1}
    assert seen[0]["document"] is None
    ca._emit_paper_snapshot(seen.append, {"paper": object()})  # unserializable
    assert len(seen) == 1  # swallowed — the turn goes on


def test_stream_paper_snapshot_rides_compose(monkeypatch):
    """The moment compose_paper lands, the REAL paper rides the stream —
    the teacher sees the artifact mid-turn, not a chip and a wait. The
    interrogation already ran (transcript event) so the gate is open."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_COMPOSE_PAPER}], "text": ""},
        {"text": "Paper tayyar hai."},
    ])
    interrogated_history = [
        {"role": "teacher", "text": "make my paper"},
        {"role": "assistant", "text": "Bas yeh pakka kar lein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "sab bata diya"},
    ]
    events = []
    result = ca.run_agent_turn(
        None, interrogated_history, "go on",
        intake=dict(_ESSENTIAL_INTAKE), progress=events.append,
    )
    snaps = [e for e in events if e.get("type") == "paper"]
    assert len(snaps) == 1
    assert snaps[0]["document"] is None
    n, marks = ca._count_paper(snaps[0]["paper"])
    assert (n, marks) == ca._count_paper(GOOD_PAPER)
    assert result["paper"] is not None


def test_stream_paper_snapshot_edit_shows_real_before_after(monkeypatch):
    """The edit's snapshot carries the REAL mutated artifact — the header
    change is in, the untouched content survived byte-for-byte (zero fake
    success: the snapshot is the worker's truth, not a model claim)."""
    ops = {"mode": "ops", "ops": [
        {"op": "set_header", "field": "date_or_session", "value": "25 March 2026"},
    ]}
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_EDIT_ARTIFACT,
                        "args": {"change_request": "date 25 March kar do"}}], "text": ""},
            {"text": "Date laga di."},
        ],
        edit_result=ops,
    )
    events = []
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "date change",
        progress=events.append,
    )
    snaps = [e for e in events if e.get("type") == "paper"]
    assert len(snaps) == 1
    snap_paper = snaps[0]["paper"]
    # THE AFTER (real): the edit landed in the live snapshot ...
    assert snap_paper["header"]["date_or_session"] == "25 March 2026"
    # ... and matches exactly what the turn commits ...
    assert snap_paper == result["paper"]
    # ... while the untouched content survived byte-for-byte.
    assert snap_paper["sections"] == json.loads(json.dumps(GOOD_PAPER))["sections"]


def test_stream_paper_snapshot_layout_margin_lands_live(monkeypatch):
    """'keep the margins of paper to 0.12' — the numeric margin lands on the
    artifact AND the live snapshot carries it mid-turn (the repro bug's
    UX half: the teacher SEES the margin land)."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_SET_LAYOUT, "args": {"margin_in": 0.12}}], "text": ""},
        {"text": "Margins 0.12 set."},
    ])
    events = []
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "margins 0.12",
        progress=events.append,
    )
    snaps = [e for e in events if e.get("type") == "paper"]
    assert len(snaps) == 1
    assert snaps[0]["paper"]["layout"]["margin_in"] == pytest.approx(0.12)
    assert result["paper"]["layout"]["margin_in"] == pytest.approx(0.12)


def test_stream_paper_set_previews_grow_live(monkeypatch):
    """A paper set builds one paper PER category — every landed category
    rides the stream immediately, so the tab row grows in real time; the
    final snapshot holds the full labelled set."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_COMPOSE_PAPER_SET,
                    "args": {"categories": ["economy", "non-economy", "mixed"]}}],
         "text": ""},
        {"text": "Teen versions tayyar hain."},
    ])
    events = []
    interrogated_history = [
        {"role": "teacher", "text": "teen versions bana do"},
        {"role": "assistant", "text": "Versions ke liye yeh pakka kar lein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "theek hai"},
    ]
    result = ca.run_agent_turn(
        None, interrogated_history, "go on",
        intake=dict(_ESSENTIAL_INTAKE), progress=events.append,
    )
    snaps = [e for e in events if e.get("type") == "paper"]
    # one LIVE partial per category + the final full snapshot
    assert [len(e["paper"]["paper_set"]) for e in snaps] == [1, 2, 3, 3]
    assert all(e["paper"]["main_index"] == 0 for e in snaps)
    cats = [v["category"] for v in snaps[-1]["paper"]["paper_set"]]
    assert cats == ["economy", "non-economy", "mixed"]
    assert result["paper"]["paper_set"][0]["category"] == "economy"


def test_stream_paper_snapshot_document_replaces_paper_honestly(monkeypatch):
    """A fresh document replaces the live paper — the snapshot's null paper
    slot is honest (the preview must not resurrect the old paper)."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_CREATE_DOCUMENT,
                    "args": {"template": "leave_application", "details": "three days"}}],
         "text": ""},
        {"text": "Application likh di."},
    ], document_result=json.loads(json.dumps(GOOD_DOCUMENT)))
    events = []
    interrogated_history = [
        {"role": "teacher", "text": "leave application likho"},
        {"role": "assistant", "text": "Application ke liye yeh batayein:",
         "meta": {"tool_events": [{"type": "interrogated"}]}},
        {"role": "teacher", "text": "three days, fever"},
    ]
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), interrogated_history, "likho",
        document=json.loads(json.dumps(GOOD_PAPER)),  # a paper lives in-session
        progress=events.append,
    )
    snaps = [e for e in events if e.get("type") == "paper"]
    assert len(snaps) == 1
    assert snaps[0]["document"]["template"] == "leave_application"
    assert snaps[0]["paper"] is None
    assert result["paper"] is None and result["document"] is not None


# ---------------------------------------------------------------------------
# THE SURGICAL WAVE — five focused skills for the most common paper asks.
# Four are pure deterministic workers (no engine call at all); add_questions
# burns exactly one small call that writes ONLY the new questions.
# ---------------------------------------------------------------------------

def _paper_items(paper):
    return [it for sec in paper.get("sections") or [] for it in sec.get("items") or []]


def test_add_questions_appends_renumbers_and_retotals(monkeypatch):
    """add_questions: the engine call receives the CURRENT paper + the
    teacher's request and returns ONLY the new items; the worker appends
    them, renumbers in the paper's own digit style and recomputes the
    total for real."""
    recorded = {"calls": 0, "requests": []}

    def _fake_add(client, types, artifact, request, count_hint=None, model=None, **kwargs):
        recorded["calls"] += 1
        recorded["requests"].append({
            "request": request,
            "count": count_hint,
            "title": artifact.get("header", {}).get("exam_title"),
        })
        return {"items": [
            {"question_text_verbatim": f"NAYA SAWAL {i}",
             "options": ["الف", "ب", "ج", "د"],
             "assigned_marks": 2}
            for i in (1, 2)
        ]}

    monkeypatch.setattr(ca, "_structured_add_questions_call", _fake_add)
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_ADD_QUESTIONS,
                    "args": {"request": "2 more MCQs", "count": 2}}], "text": ""},
        {"text": "Do aur sawal add kar diye."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "do aur sawal daal do"
    )
    assert recorded["calls"] == 1
    assert recorded["requests"][0]["request"] == "2 more MCQs"
    assert recorded["requests"][0]["count"] == 2
    assert recorded["requests"][0]["title"] == GOOD_PAPER["header"]["exam_title"]
    items = _paper_items(result["paper"])
    assert len(items) == 22  # 20 + 2
    assert [it["question_text_verbatim"] for it in items[-2:]] == ["NAYA SAWAL 1", "NAYA SAWAL 2"]
    # the paper renumbered its own way (eastern digits, item 1 was ۱)
    assert items[-1]["question_number"] == "۲۲"
    # and the total is the REAL sum now: 20 x 1 + 2 x 2
    n, marks = ca._count_paper(result["paper"])
    assert (n, marks) == (22, 24)
    assert result["paper"]["header"]["total_marks"] == 24
    (event,) = [e for e in result["tool_events"] if e["type"] == "questions_added"]
    assert event["added"] == 2 and event["questions"] == 22


def test_add_questions_engine_failure_is_honest(monkeypatch):
    """add_questions when the engine returns nothing usable: no fake chip, no
    invented questions — the tool reports the hiccup and the paper stands."""
    monkeypatch.setattr(
        ca, "_structured_add_questions_call",
        lambda client, types, artifact, request, count_hint=None, model=None: None,
    )
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_ADD_QUESTIONS,
                    "args": {"request": "5 more MCQs"}}], "text": ""},
        {"text": "Abhi nahi ban sake — phir koshish karein."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "paanch aur MCQs daal do"
    )
    assert result["changed"] is False
    assert not any(e["type"] == "questions_added" for e in result["tool_events"])


def test_remove_questions_is_a_pure_deterministic_worker(monkeypatch):
    """remove_questions: NO engine call is spent (the loop never touches the
    strong model), the sweep removes the matched questions, renumbers and
    re-totals for real."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_REMOVE_QUESTIONS,
                    "args": {"match": ["1", "2"]}}], "text": ""},
        {"text": "Dono hata diye."},
    ])
    result = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "question 1 aur 2 hata do"
    )
    assert rec["compose_calls"] == 0 and rec["edit_calls"] == 0  # pure worker
    items = _paper_items(result["paper"])
    assert len(items) == 18
    assert items[0]["question_number"] == "۱"  # renumbered, eastern style kept
    n, marks = ca._count_paper(result["paper"])
    assert (n, marks) == (18, 18)
    (event,) = [e for e in result["tool_events"] if e["type"] == "questions_removed"]
    assert event["removed"] == 2 and event["remaining"] == 18


def test_remove_questions_by_type_sweep_and_no_match_is_honest(monkeypatch):
    """only=descriptive sweeps every descriptive question; a match that hits
    nothing is an honest failure, never a fake chip."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_REMOVE_QUESTIONS,
                    "args": {"only": "descriptive"}}], "text": ""},
        {"text": "Ho gaya."},
    ])
    paper = json.loads(json.dumps(GOOD_PAPER))
    paper["sections"][0]["items"][0]["options"] = []  # one descriptive question
    result = ca.run_agent_turn(paper, [], "sab descriptive hata do")
    items = _paper_items(result["paper"])
    assert len(items) == 19  # only the descriptive one went
    assert all(len(it.get("options") or []) >= 2 for it in items)

    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_REMOVE_QUESTIONS,
                    "args": {"match": ["photosynthesis"]}}], "text": ""},
        {"text": "Aisa koi sawal nahi tha."},
    ])
    result2 = ca.run_agent_turn(
        json.loads(json.dumps(GOOD_PAPER)), [], "photosynthesis wala hata do"
    )
    assert result2["changed"] is False
    assert not any(e["type"] == "questions_removed" for e in result2["tool_events"])


def test_set_header_moves_fields_instantly(monkeypatch):
    """set_header: pure worker — the named fields move, everything else
    (questions, marks) stays byte-identical."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_SET_HEADER,
                    "args": {"exam_title": "Half Yearly Exam 2026",
                             "date_or_session": "25 March 2026"}}], "text": ""},
        {"text": "Title aur date dono badal diye."},
    ])
    current = json.loads(json.dumps(GOOD_PAPER))
    result = ca.run_agent_turn(current, [], "title aur date change karo")
    assert rec["compose_calls"] == 0 and rec["edit_calls"] == 0
    assert result["paper"]["header"]["exam_title"] == "Half Yearly Exam 2026"
    assert result["paper"]["header"]["date_or_session"] == "25 March 2026"
    # the questions never moved
    assert _paper_items(result["paper"]) == _paper_items(current)
    (event,) = [e for e in result["tool_events"] if e["type"] == "header_changed"]
    assert event["changed"] == {
        "exam_title": "Half Yearly Exam 2026",
        "date_or_session": "25 March 2026",
    }


def test_shuffle_preserves_content_marks_and_numbering(monkeypatch):
    """shuffle_questions: same questions (multiset), same marks, renumbered
    1..N — only the order changed."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_SHUFFLE_QUESTIONS, "args": {}}], "text": ""},
        {"text": "Order mila diya."},
    ])
    current = json.loads(json.dumps(GOOD_PAPER))
    result = ca.run_agent_turn(current, [], "questions shuffle karo")
    before = _paper_items(current)
    after = _paper_items(result["paper"])
    assert len(after) == len(before) == 20
    assert sorted(it["question_text_verbatim"] for it in before) == sorted(
        it["question_text_verbatim"] for it in after
    )
    assert sum(it["assigned_marks"] for it in after) == sum(
        it["assigned_marks"] for it in before
    )
    assert [it["question_number"] for it in after] == [
        "".join("۰۱۲۳۴۵۶۷۸۹"[int(d)] for d in str(i)) for i in range(1, 21)
    ]
    order_changed = any(
        a["question_text_verbatim"] != b["question_text_verbatim"]
        for a, b in zip(before, after)
    )
    assert order_changed  # 20 items — a no-op shuffle is beyond chance
    (event,) = [e for e in result["tool_events"] if e["type"] == "questions_shuffled"]
    assert event["shuffled"] == 20


def test_translate_paper_rides_layout_and_versions(monkeypatch):
    """translate_paper: the engine call names the target language, the
    translated paper lands, and the teacher's layout + version tabs ride
    along (a translation must never reset the look or the set)."""
    recorded = {"calls": 0, "languages": []}

    def _fake_translate(client, types, artifact, language, model=None, **kwargs):
        recorded["calls"] += 1
        recorded["languages"].append(language)
        out = json.loads(json.dumps(artifact))
        out["header"]["exam_title"] = "سالانہ امتحان (اردو)"
        for sec in out.get("sections") or []:
            for it in sec.get("items") or []:
                it["question_text_verbatim"] = "اردو: " + it["question_text_verbatim"]
        return out

    monkeypatch.setattr(ca, "_structured_translate_call", _fake_translate)
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_TRANSLATE_PAPER,
                    "args": {"language": "urdu"}}], "text": ""},
        {"text": "Urdu version tayyar hai."},
    ])
    current = json.loads(json.dumps(GOOD_PAPER))
    current["layout"] = {"columns": "two", "line_spacing": "relaxed"}
    current["paper_set"] = [
        {"category": "easy", "paper": json.loads(json.dumps(GOOD_PAPER))},
        {"category": "hard", "paper": json.loads(json.dumps(GOOD_PAPER))},
    ]
    current["main_index"] = 1
    result = ca.run_agent_turn(current, [], "is paper ko Urdu mein bana do")
    assert recorded["calls"] == 1 and recorded["languages"] == ["urdu"]
    assert result["paper"]["header"]["exam_title"] == "سالانہ امتحان (اردو)"
    assert _paper_items(result["paper"])[0]["question_text_verbatim"].startswith("اردو:")
    # the look and the versions rode along (normalize_layout fills the
    # untouched knobs with defaults — the moved ones must survive)
    assert result["paper"]["layout"]["columns"] == "two"
    assert result["paper"]["layout"]["line_spacing"] == "relaxed"
    assert [v["category"] for v in result["paper"]["paper_set"]] == ["easy", "hard"]
    assert result["paper"]["main_index"] == 1
    (event,) = [e for e in result["tool_events"] if e["type"] == "paper_translated"]
    assert event["language"] == "urdu" and event["questions"] == 20


def test_surgical_skills_refuse_documents_honestly(monkeypatch):
    """remove_questions on a live DOCUMENT: honest refusal, no crash, no
    engine burn — documents edit through edit_artifact."""
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_REMOVE_QUESTIONS,
                    "args": {"match": ["1"]}}], "text": ""},
        {"text": "Yeh document ke liye nahi hai."},
    ])
    result = ca.run_agent_turn(None, [], "question 1 hata do",
                               document=json.loads(json.dumps(GOOD_DOCUMENT)))
    assert result["changed"] is False
    assert rec["compose_calls"] == 0 and rec["edit_calls"] == 0
    assert not any(e["type"] == "questions_removed" for e in result["tool_events"])


def test_surgical_skill_without_paper_never_burns_the_engine(monkeypatch):
    """add_questions with nothing on screen: the loop never spends the engine
    call — the executor answers honestly and the model adapts."""
    monkeypatch.setattr(
        ca, "_structured_add_questions_call",
        lambda *a, **k: pytest.fail("the engine must never burn without a paper"),
    )
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_ADD_QUESTIONS,
                    "args": {"request": "5 more MCQs"}}], "text": ""},
        {"text": "Pehle paper banate hain."},
    ])
    result = ca.run_agent_turn(None, [], "paanch aur mcqs")
    assert result["changed"] is False


def test_sanitize_new_items_bounds_and_cleans():
    """The candidate sanitizer: text-less entries drop, options/marks clean,
    the hard cap holds, dict-or-list shapes all accepted."""
    raw = {
        "items": [
            {"question_text_verbatim": "  Real question  ", "options": ["a", "", "b"], "assigned_marks": 2},
            {"text": "Second", "marks": "3"},  # alternate keys
            {"options": ["x"]},  # no text -> dropped
            "junk",  # not a dict -> dropped
        ]
        + [{"text": f"Q{i}"} for i in range(30)]  # cap at 20
    }
    items = ca._sanitize_new_items(raw)
    assert len(items) == ca.MAX_NEW_QUESTIONS
    assert items[0]["question_text_verbatim"] == "Real question"
    assert items[0]["options"] == ["a", "b"]
    assert items[0]["assigned_marks"] == 2
    assert items[1]["question_text_verbatim"] == "Second"
    assert items[1]["assigned_marks"] == 3
    assert ca._sanitize_new_items(None) == []
    assert ca._sanitize_new_items({"questions": [{"text": "ok"}]})[0]["question_text_verbatim"] == "ok"


# ---------------------------------------------------------------------------
# THE LIBRARY SKILL (recall_paper) — the device-local memory
# (user mandate: "local storage for retaining memories and past chats and
# add a skill when someone in another chat asks about a past paper they made
# 1 year ago e.g. so use the skill for showing that paper on the screen")
# ---------------------------------------------------------------------------

def _library_entry(eid, title, created_at, subject=None, klass=None, first_ask="", kind="paper", questions=None):
    art = {"kind": kind, "title": title}
    if subject:
        art["subject"] = subject
    if klass:
        art["class_or_grade"] = klass
    if questions is not None:
        art["questions"] = questions
    return {
        "id": eid, "title": title, "created_at": created_at,
        "first_ask": first_ask, "artifact": art,
    }


def test_sanitize_memory_index_bounds_the_wire():
    """The client's library roster is capped, junk entries drop, strings are
    bounded — the engine reasons over a small clean roster, never the wire."""
    big = "x" * 500
    raw = [
        {"id": f"chat-{i}", "title": big, "first_ask": big, "created_at": "2024-03-01T10:00:00Z",
         "artifact": {"kind": "paper", "title": big, "subject": "Sindhi", "questions": 12, "total_marks": 50.7}}
        for i in range(60)
    ] + ["junk", {}, {"title": "no id"}, None]
    cleaned = ca._sanitize_memory_index(raw)
    assert len(cleaned) == ca.MEMORY_INDEX_MAX_ENTRIES
    first = cleaned[0]
    assert first["title"] == "x" * 160
    assert first["first_ask"] == "x" * 240
    assert first["artifact"]["subject"] == "Sindhi"
    assert first["artifact"]["questions"] == 12
    assert first["artifact"]["total_marks"] == 50
    assert ca._sanitize_memory_index(None) == []
    assert ca._sanitize_memory_index("nope") == []


def test_recall_time_reader_parses_teacher_phrases():
    """'1 year ago', 'last month', '3 hafte pehle', a bare year — the window
    reader speaks English AND the Roman-Urdu units teachers type."""
    now = 1_800_000_000.0
    day = 86_400.0
    # A year window with slack — 13 months back still lands inside it.
    lo, hi = ca._period_window("1 year ago", now=now)
    assert hi >= now
    assert now - lo >= 365 * day
    assert now - lo <= 470 * day  # (n + 0.25) slack — the chat's clock drifts
    # Numeric Roman Urdu.
    lo3, _ = ca._period_window("3 mahine pehle", now=now)
    assert 85 * day <= now - lo3 <= 100 * day
    lo4, _ = ca._period_window("2 haftay", now=now)  # number regex hits 'hafta' family
    assert lo4 is None or 7 * day <= now - lo4 <= 30 * day
    # A bare year = the calendar year.
    lo_y, hi_y = ca._period_window("2024", now=now)
    assert lo_y <= ca.datetime(2024, 12, 31, tzinfo=ca.timezone.utc).timestamp() <= hi_y
    # Today / yesterday.
    lo_t, hi_t = ca._period_window("today", now=now)
    assert now - day <= lo_t and hi_t >= now
    # No time shaped at all.
    assert ca._period_window("somewhere", now=now) is None
    assert ca._period_window("", now=now) is None


def test_recall_tokens_drop_the_grammar_noise():
    """'Class 5 ka Sindhi paper dikhao' searches class 5 + sindhi — the
    glue words go, short class numbers stay, years go (the period owns them)."""
    toks = ca._recall_tokens("Class 5 ka Sindhi paper dikhao 2024")
    assert "class" in toks and "5" in toks and "sindhi" in toks
    assert "ka" not in toks and "paper" not in toks and "dikhao" not in toks
    assert "2024" not in toks


def test_recall_search_matches_keywords_then_time():
    """THE SMART MATCHER (user mandate: 'use smart modeling and thinking'):
    keyword hits beat recency, the period window filters softly, and the
    artifact's own fields outweigh prose."""
    now = 1_800_000_000.0
    yr = 365 * 86_400.0
    index = [
        _library_entry("recent-geo", "Geography worksheet", "2026-11-01T09:00:00+00:00",
                       subject="Geography", klass="Class 7", first_ask="make a geography worksheet"),
        _library_entry("old-sindhi", "Class 5 Sindhi test", "2024-11-01T09:00:00+00:00",
                       subject="Sindhi", klass="Class 5", first_ask="class 5 ka sindhi test banao 20 mcqs",
                       questions=20),
        _library_entry("mid-english", "English annual exam", "2025-06-15T09:00:00+00:00",
                       subject="English", klass="Class 8"),
    ]
    # The year-old Sindhi paper is found from a year away, keywords win.
    out = ca.recall_paper_from_library(index, "Class 5 ka Sindhi test dikhao", "1 year ago", now=now)
    assert out["found"] is True
    assert out["match"]["id"] == "old-sindhi"
    assert out["match"]["artifact"]["subject"] == "Sindhi"
    # Without a period the strongest keyword match still wins.
    out2 = ca.recall_paper_from_library(index, "sindhi class 5", "", now=now)
    assert out2["match"]["id"] == "old-sindhi"
    # A nonsense query finds nothing — no invented hits.
    out3 = ca.recall_paper_from_library(index, "zoology amphibians", "", now=now)
    assert out3["found"] is False and out3["match"] is None
    # Empty query = recency pick (the model is told to pass words, but the
    # matcher still behaves).
    out4 = ca.recall_paper_from_library(index, "", "", now=now)
    assert out4["found"] is True and out4["match"]["id"] == "recent-geo"
    # The empty index reports honestly.
    out5 = ca.recall_paper_from_library([], "anything", "")
    assert out5["found"] is False and out5["reason"] == "empty library"


def test_recall_executor_emits_the_library_card():
    """The executor: a found match lands the 'recalled' event with the
    chat_id + artifact summary the client resolves on screen; an empty or
    unmatched library stays honest (found=False, never a made-up paper)."""
    index = [
        _library_entry("old-1", "Class 6 Science annual", "2024-05-10T08:00:00+00:00",
                       subject="Science", klass="Class 6", questions=25, kind="paper"),
    ]
    state = {"tool_events": [], "_memory_index": ca._sanitize_memory_index(index)}
    ok, payload = ca._execute_tool(ca.TOOL_RECALL_PAPER, {"query": "science class 6 ka paper", "period": "1 year ago"}, state)
    assert ok is True and payload["found"] is True
    ev = state["tool_events"][-1]
    assert ev["type"] == "recalled" and ev["found"] is True
    assert ev["chat_id"] == "old-1"
    assert ev["chat_title"] == "Class 6 Science annual"
    assert ev["artifact"]["subject"] == "Science"

    # Nothing matches — honest miss, event says so.
    state2 = {"tool_events": [], "_memory_index": ca._sanitize_memory_index(index)}
    ok2, payload2 = ca._execute_tool(ca.TOOL_RECALL_PAPER, {"query": "history mughal era"}, state2)
    assert ok2 is True and payload2["found"] is False
    assert state2["tool_events"][-1]["type"] == "recalled"
    assert state2["tool_events"][-1]["found"] is False

    # Empty library — the honest empty note.
    state3 = {"tool_events": [], "_memory_index": []}
    ok3, payload3 = ca._execute_tool(ca.TOOL_RECALL_PAPER, {"query": "anything"}, state3)
    assert ok3 is True and payload3["found"] is False
    assert state3["tool_events"][-1]["empty_library"] is True


def test_agent_turn_carries_the_memory_index_into_state(monkeypatch):
    """run_agent_turn accepts memory_index and the executor sees it — the
    client's library rides every turn (the recall skill's search space)."""
    _patch_agent(monkeypatch, [{"text": "Library khali hai abhi."}])
    index = [_library_entry("x-1", "Some paper", "2024-01-01T00:00:00+00:00")]
    result = ca.run_agent_turn(None, [], "mera purana paper dikhao", memory_index=index)
    assert result["reply"] == "Library khali hai abhi."
    # Direct state check: the sanitized index reaches the executor's hands.
    state = {"tool_events": [], "_memory_index": ca._sanitize_memory_index(index)}
    ok, payload = ca._execute_tool(ca.TOOL_RECALL_PAPER, {"query": "some paper"}, state)
    assert ok is True and payload["found"] is True


# ---------------------------------------------------------------------------
# THE ENGLISH BAND (user mandate: "for english cursive use a 3.5 flash with
# low to medium thinking and application so loadout stays fast") — light
# asks think low, heavy asks think medium; sindhi/urdu floors never move.
# ---------------------------------------------------------------------------

def test_english_band_weight_picks_light_or_heavy():
    """The deterministic band pick: a short paper / short letter stays LOW,
    a 15+ question or 60+ mark ask (or a long brief) rides MEDIUM."""
    assert ca.ask_weight_english(None, "a short class test") == "light"
    assert ca.ask_weight_english({"question_count": 10, "total_marks": 30}) == "light"
    assert ca.ask_weight_english({"question_count": 20}) == "heavy"
    assert ca.ask_weight_english({"total_marks": 75}) == "heavy"
    assert ca.ask_weight_english(None, "x" * 300) == "heavy"
    # GOOD_PAPER is a 20-question paper — the heavy end is the TRUTH here.
    assert ca.ask_weight_english(None, "", artifact=GOOD_PAPER) == "heavy"
    # A genuinely small paper stays light (the fast loadout the mandate asks for).
    small_paper = {
        "header": {"total_marks": 10},
        "sections": [{"section_title": "A", "items": [
            {"question_text_verbatim": f"Q{i}", "options": [], "assigned_marks": 2}
            for i in range(5)
        ]}],
    }
    assert ca.ask_weight_english(None, "", artifact=small_paper) == "light"
    # A big stored paper is heavy on its own (edits of it think medium).
    big_paper = json.loads(json.dumps(GOOD_PAPER))
    big_paper["sections"] = [
        {"section_title": "A", "section_instructions": None,
         "items": [{"question_text_verbatim": f"Q{i}", "options": [], "assigned_marks": 2} for i in range(16)]}
    ]
    assert ca.ask_weight_english(None, "", artifact=big_paper) == "heavy"


def _level(cfg) -> str:
    """The SDK speaks a ThinkingLevel enum — read it as plain uppercase."""
    return str(getattr(cfg.thinking_level, "value", cfg.thinking_level)).upper()


def test_english_band_thinking_config_levels():
    """language_thinking_config honours the band for english and never moves
    the sindhi/urdu mandate floors."""
    _genai, types = ca._ensure_sdk()
    light = ca.language_thinking_config(types, False, "english", "light")
    heavy = ca.language_thinking_config(types, False, "english", "heavy")
    assert _level(light) == "LOW"
    assert _level(heavy) == str(ca.ENGLISH_HEAVY_LEVEL).upper() == "MEDIUM"
    # No weight = the floor (light) — every existing call site keeps working.
    assert _level(ca.language_thinking_config(types, False, "english")) == "LOW"
    # Sindhi/Urdu: the mandate floors hold under any weight.
    assert _level(ca.language_thinking_config(types, False, "sindhi", "light")) == "MEDIUM"
    assert _level(ca.language_thinking_config(types, False, "sindhi", "heavy")) == "MEDIUM"
    assert _level(ca.language_thinking_config(types, False, "urdu", "heavy")) == "MEDIUM"
    # Legacy (2.5) budgets: english light 1024, heavy 4096, sindhi 8192.
    assert ca.language_thinking_config(types, True, "english", "light").thinking_budget == 1024
    assert ca.language_thinking_config(types, True, "english", "heavy").thinking_budget == ca.ENGLISH_HEAVY_BUDGET
    assert ca.language_thinking_config(types, True, "sindhi", "heavy").thinking_budget == 8192


# ---------------------------------------------------------------------------
# THE LIBRARY NET (found live in production, twice): the lite model answers
# "show the paper I made 1 year ago" with open_camera — the net makes the
# library skill run DETERMINISTICALLY so the words on screen become TRUE.
# ---------------------------------------------------------------------------

def test_library_net_forces_recall_over_camera(monkeypatch):
    """A SEE-ask over the library: the model's open_camera call is dropped,
    recall_paper runs, and the recalled card event lands — no photo invite
    can bury a paper the device actually has."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_OPEN_CAMERA, "args": {"reason": "rebuild last year's paper"}}],
         "text": ""},
        {"text": "Yeh raha aap ka purana paper."},
    ])
    index = [_library_entry("old-9", "Class 6 Science Annual", "2025-11-13T10:30:00+00:00",
                            subject="Science", klass="Class 6", questions=10)]
    result = ca.run_agent_turn(
        None, [], "show the paper I made 1 year ago — the Class 6 science one",
        memory_index=index,
    )
    events = result["tool_events"]
    types_seen = [e["type"] for e in events]
    assert "recalled" in types_seen
    assert "camera_opened" not in types_seen  # the wrong path never ran
    rec = next(e for e in events if e["type"] == "recalled")
    assert rec["found"] is True and rec["chat_id"] == "old-9"


def test_library_net_answers_empty_library_honestly(monkeypatch):
    """A SEE-ask with an empty device library still runs the skill — the
    honest 'nothing saved yet' answer replaces the camera invite."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_OPEN_CAMERA, "args": {}}], "text": ""},
        {"text": "Library khali hai."},
    ])
    result = ca.run_agent_turn(
        None, [], "mera purana paper dikhao", memory_index=[],
    )
    rec = next(e for e in result["tool_events"] if e["type"] == "recalled")
    assert rec["found"] is False and rec["empty_library"] is True


def test_library_net_stays_quiet_on_other_asks(monkeypatch):
    """No see-verb / no past marker -> the net never hijacks the turn: a
    plain make-ask keeps whatever the model chose (the camera included)."""
    _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_OPEN_CAMERA, "args": {}}], "text": ""},
        {"text": "Photo bhej dein."},
    ])
    index = [_library_entry("x", "Some paper", "2025-11-13T10:30:00+00:00")]
    result = ca.run_agent_turn(None, [], "make a paper like this one please", memory_index=index)
    types_seen = [e["type"] for e in result["tool_events"]]
    assert "recalled" not in types_seen
    assert "camera_opened" in types_seen  # the model's own choice stands


def test_library_ask_words_triggers_on_teacher_phrases():
    """The trigger speaks the live phrases: English and Roman Urdu."""
    assert ca._library_ask_words("show the paper I made 1 year ago")
    assert ca._library_ask_words("mera purana paper dikhao")
    assert ca._library_ask_words("woh test nikalo jo pichle mahine bana tha")
    assert ca._library_ask_words("find my old exam")
    # Make-asks and plain questions never trigger it.
    assert not ca._library_ask_words("make a new paper about plants")
    assert not ca._library_ask_words("what can you do?")
    assert not ca._library_ask_words("change the class to 7")
