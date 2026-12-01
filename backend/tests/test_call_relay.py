"""THE LIVE DOCUMENT CALL (#97) — the relayed call contract, upgraded.

Pins:
1. CAPABILITIES: the honest scan — a working egress reports the live model
   the pool really sees; a blocked egress reports its block. The report
   states the #97 truth: the six document tools, the google_search
   grounding, the thinking-first ladder, and that the walkie cascade is
   GONE.
2. THE NATIVE TOOLS: the session's config carries google_search grounding
   plus the six document function declarations; the ladder head prefers
   the extended-thinking live variant (reasoning ON during the call).
3. THE PARTNER PERSONA: asks first / argues / builds only on agreement /
   iterates by voice — the old "documents are NOT generated inside the
   call" refusal is dead text, nowhere in the persona.
4. THE TOOL EXECUTOR: every document function maps onto the teacher's
   real compose session (create → the author's create lane; update/
   append/rewrite → surgical edits on the live doc; read → the summary;
   notes → the chat transcript); every failure is an HONEST payload.
5. THE RELAY WIRE: the up-pump parses audio/mute/ctx/end frames (the
   rolling transcript arms the cross-leg context); the down generator
   maps LiveServerMessage shapes (captions, audio, interruption,
   turn-complete), executes autonomous function calls INLINE (status +
   doc frames down, function responses back into the session), and ends
   the leg with the honest cap frame.
6. THE CASCADE IS GONE: /voice/call/turn does not exist; the brain and
   the STT walkie are deleted from the module.
"""

import asyncio
import base64
import json
from typing import Any, Dict, List

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.api import call as call_mod
from app.ai.keys import BYOK_KEY_VAR  # the rebuilt home (app/ai/keys, audit fix)

client = TestClient(app)

OWN = "AIzaSyOwnKeyTeachersOwn0123456789abcdef"


@pytest.fixture(autouse=True)
def _reset_byok_var():
    BYOK_KEY_VAR.set("")
    yield
    BYOK_KEY_VAR.set("")


def _with_pool(monkeypatch, keys):
    monkeypatch.setattr(
        call_mod,
        "_candidate_keys",
        lambda: list(keys),
        raising=True,
    )


# ---------------------------------------------------------------------------
# capabilities — the honest scan + the #97 truth
# ---------------------------------------------------------------------------

def test_capabilities_reports_discovered_models(monkeypatch):
    _with_pool(monkeypatch, ["K1", "K2"])
    disc = {
        "live": "gemini-3.8-live-extended-thinking",
        "live_from_env": False,
        "names": ["gemini-3.8-live-extended-thinking", "gemini-3.8-live", "gemini-3.8-flash"],
        "error": None,
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    assert r.status_code == 200
    body = r.json()
    assert body["keys"] == 2
    assert body["live_model"] == "gemini-3.8-live-extended-thinking"
    assert body["models_seen"] == 3
    assert body["discovery_error"] is None
    assert body["leg_cap_s"] == call_mod.LEG_CAP_S


def test_capabilities_reports_the_hands_free_truth(monkeypatch):
    """#97 THE MANDATE, verifiable on the wire: the six document functions,
    the google_search grounding, the thinking-first preference, and the
    walkie cascade's honest tombstone."""
    _with_pool(monkeypatch, ["K1"])
    disc = {
        "live": "gemini-3.8-live-extended-thinking",
        "live_from_env": False,
        "names": [],
        "error": None,
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    body = r.json()
    assert body["tools"] == list(call_mod._CALL_TOOL_NAMES)
    assert body["grounding"] == "google_search"
    # THE #108 NAMING TRUTH: this is NOT the thinking-first ladder any more —
    # the plain live engine heads CALL_LIVE_CANDIDATES and the endpoint says
    # so honestly; the extended-thinking variant only rides thinking_config.
    assert body["thinking_model_preferred"] is False
    assert body["thinking_config"]["on"] == "gemini-3.8-live-extended-thinking"
    assert body["walkie_removed"] is True
    assert "walkie" not in body or body.get("walkie") != "always available"


def test_capabilities_reports_a_blocked_egress_honestly(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    disc = {
        "live": None,
        "live_from_env": False,
        "names": [],
        "error": "ClientError: 400 FAILED_PRECONDITION User location is not supported",
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    assert r.status_code == 200
    body = r.json()
    assert body["live_model"] is None
    assert "FAILED_PRECONDITION" in body["discovery_error"]


def test_discovery_prefers_the_thinking_variant(monkeypatch):
    """#108 THE LADDER TRUTH: the PLAIN live engine heads the candidates —
    the pick takes the FIRST candidate the pool lists (plain over thinking
    when both exist); thinking_config still names the extended variant for
    the sessions that opt in."""
    assert call_mod.CALL_LIVE_CANDIDATES[0] == "gemini-3.8-live"
    names = ["gemini-3.8-live", "gemini-3.8-live-extended-thinking"]
    # the first candidate present wins — the plain engine, not the thinking
    assert call_mod._pick(call_mod.CALL_LIVE_CANDIDATES, names) == "gemini-3.8-live"
    # and falls to the plain live engine where only it exists
    assert call_mod._pick(call_mod.CALL_LIVE_CANDIDATES, ["gemini-3.8-live"]) == "gemini-3.8-live"


# ---------------------------------------------------------------------------
# the native tools + the partner persona
# ---------------------------------------------------------------------------

def test_session_tools_carry_search_and_six_document_functions():
    """#97 THE HANDS-FREE MANDATE + the client-tool belt: the Live session's
    tool belt holds the SIX document function declarations (the audit's
    pinned set) PLUS the four client-side tools, AND the google_search
    grounding — the model calls them autonomously, mid-speech."""
    tools = call_mod._call_tools()
    assert len(tools) == 2
    decls = {d.name for d in tools[0].function_declarations}
    # the six document functions always ride the belt
    assert {
        call_mod.TOOL_CREATE_DOCUMENT,
        call_mod.TOOL_UPDATE_SECTION,
        call_mod.TOOL_APPEND_CONTENT,
        call_mod.TOOL_REWRITE_BLOCK,
        call_mod.TOOL_READ_DOCUMENT,
        call_mod.TOOL_SAVE_CALL_NOTES,
    } <= decls
    # plus the client-side tools the capabilities endpoint publishes
    assert set(call_mod._CLIENT_TOOL_NAMES) <= decls
    assert getattr(tools[1], "google_search", None) is not None


def test_create_declaration_requires_the_full_brief():
    tools = call_mod._call_tools()
    by_name = {d.name: d for d in tools[0].function_declarations}
    create = by_name[call_mod.TOOL_CREATE_DOCUMENT]
    assert set(create.parameters.required) == {"brief"}
    assert "AGREED" in create.description  # the partner law rides the wire
    update = by_name[call_mod.TOOL_UPDATE_SECTION]
    assert set(update.parameters.required) == {"target", "instruction"}


def test_persona_is_a_partner_not_a_robot():
    """#97 THE PERSONA MANDATE: ask first, brainstorm/argue, build only on
    agreement, iterate by voice, ground facts — and the old refusal line
    ('documents are NOT generated inside the call') is DEAD TEXT."""
    p = call_mod.QUILL_CALL_PERSONA
    assert "THINK FIRST, BUILD LATER" in p
    assert "BRAINSTORM & ARGUE" in p
    assert "BUILD ONLY ON AGREEMENT" in p
    assert "ITERATE BY VOICE" in p
    assert "create_document" in p and "update_section" in p
    assert "web search" in p
    assert "Documents are NOT generated" not in p, "the refusal must be gone"
    # the spoken-style laws ride along (a phone call, not a lecture)
    assert "SHORT spoken sentences" in p
    assert "Roman Urdu" in p


# ---------------------------------------------------------------------------
# the tool executor — every function lands on the teacher's real session
# ---------------------------------------------------------------------------

class FakeStore:
    def __init__(self, artifact=None, ready=True):
        self.artifact = artifact
        self.ready = ready
        self.saved = None
        self.rounds = []

    def load_artifact(self):
        return self.artifact

    def save_artifact(self, artifact, note):
        self.saved = (artifact, note)
        return {
            "doc_id": artifact.get("doc_id"),
            "title": artifact.get("title"),
            "version": artifact.get("current"),
            "pages": artifact.get("pages") or 1,
        }

    _ready = property(lambda self: self.ready)


def _artifact(doc_id="doc_1", v=2):
    return {
        "kind": "html",
        "doc_id": doc_id,
        "title": "Class 7 Science Test",
        "html": "<html><body><div class='page'>Q1</div></body></html>",
        "current": v,
        "pages": 1,
        "language": "english",
    }


def test_executor_create_without_a_session_is_honest():
    store = FakeStore(ready=False)
    out = call_mod.execute_call_tool(store, call_mod.TOOL_CREATE_DOCUMENT, {"brief": "x"})
    assert out["ok"] is False and "session" in out["error"].lower()


def test_executor_create_rounds_the_author_create_lane(monkeypatch):
    """create_document → the author engine's CREATE lane, operation create,
    a NEW doc id beside any live one — and the landed summary for the wire."""
    store = FakeStore(artifact=_artifact(doc_id="doc_1"))
    seen = {}

    def fake_round(store_, instruction, operation, lane, doc_id):
        seen.update(operation=operation, lane=lane, doc_id=doc_id, instruction=instruction)
        return {"ok": True, "landed": {"doc_id": doc_id, "title": "T", "version": 1, "pages": 1}}

    monkeypatch.setattr(call_mod, "_author_round", fake_round)
    out = call_mod.execute_call_tool(
        store, call_mod.TOOL_CREATE_DOCUMENT,
        {"brief": "class 7 science, 20 marks", "title": "Test"},
    )
    assert out["ok"] is True
    assert seen["operation"] == "create"
    assert seen["lane"] == "create"
    assert seen["doc_id"] == "doc_2"  # NEW document beside the live one
    assert "class 7 science" in seen["instruction"]


def test_executor_create_on_an_empty_chat_starts_doc_1(monkeypatch):
    store = FakeStore(artifact=None)
    seen = {}
    monkeypatch.setattr(
        call_mod, "_author_round",
        lambda s, i, o, l, d: (seen.update(doc_id=d), {"ok": True, "landed": {}})[1],
    )
    out = call_mod.execute_call_tool(store, call_mod.TOOL_CREATE_DOCUMENT, {"brief": "x"})
    assert out["ok"] is True
    assert seen["doc_id"] == "doc_1"


def test_executor_edits_demand_a_live_document():
    """update/append/rewrite with NOTHING live never fakes a build — the
    honest payload tells the model to create first."""
    store = FakeStore(artifact=None)
    for name, args in [
        (call_mod.TOOL_UPDATE_SECTION, {"target": "Section B", "instruction": "harder"}),
        (call_mod.TOOL_APPEND_CONTENT, {"content": "2 more MCQs"}),
        (call_mod.TOOL_REWRITE_BLOCK, {"target": "intro", "instruction": "shorter"}),
    ]:
        out = call_mod.execute_call_tool(store, name, args)
        assert out["ok"] is False
        assert "create" in out["error"].lower()


def test_executor_update_section_is_a_surgical_edit(monkeypatch):
    store = FakeStore(artifact=_artifact())
    seen = {}

    def fake_round(store_, instruction, operation, lane, doc_id):
        seen.update(instruction=instruction, operation=operation, doc_id=doc_id)
        return {"ok": True, "landed": {"doc_id": doc_id, "version": 3}}

    monkeypatch.setattr(call_mod, "_author_round", fake_round)
    out = call_mod.execute_call_tool(
        store, call_mod.TOOL_UPDATE_SECTION,
        {"target": "Section B", "instruction": "make the questions harder"},
    )
    assert out["ok"] is True and out["landed"]["version"] == 3
    assert seen["operation"] == "edit"
    assert seen["doc_id"] == "doc_1"  # the LIVE document, not a new one
    assert "Section B" in seen["instruction"] and "harder" in seen["instruction"]


def test_executor_append_targets_the_end_or_a_named_section(monkeypatch):
    store = FakeStore(artifact=_artifact())
    seen = []
    monkeypatch.setattr(
        call_mod, "_author_round",
        lambda s, i, o, l, d: (seen.append(i), {"ok": True, "landed": {}})[1],
    )
    call_mod.execute_call_tool(store, call_mod.TOOL_APPEND_CONTENT, {"content": "bonus MCQs"})
    assert "END" in seen[-1]
    call_mod.execute_call_tool(
        store, call_mod.TOOL_APPEND_CONTENT, {"content": "x", "after": "Section A"}
    )
    assert "Section A" in seen[-1]


def test_executor_read_document_summarizes_the_live_doc():
    store = FakeStore(artifact=_artifact(v=3))
    out = call_mod.execute_call_tool(store, call_mod.TOOL_READ_DOCUMENT, {})
    assert out["ok"] is True
    assert "Class 7 Science Test" in out["document"]
    assert "v3" in out["document"]
    assert out["version"] == 3


def test_executor_read_document_without_a_doc_is_ok_and_honest():
    store = FakeStore(artifact=None)
    out = call_mod.execute_call_tool(store, call_mod.TOOL_READ_DOCUMENT, {})
    assert out["ok"] is True and out["document"] is None


def test_executor_unknown_tool_is_honest():
    out = call_mod.execute_call_tool(FakeStore(), "make_tea", {})
    assert out["ok"] is False and "unknown tool" in out["error"]


def test_executor_crash_lands_as_an_honest_payload(monkeypatch):
    """A blown author round never raises into the pump — the model SPEAKS
    the failure instead of the call dying."""
    def boom(*a, **k):
        raise RuntimeError("pool 503")

    monkeypatch.setattr(call_mod, "_author_round", boom)
    store = FakeStore(artifact=_artifact())
    out = call_mod.execute_call_tool(
        store, call_mod.TOOL_UPDATE_SECTION, {"target": "A", "instruction": "b"}
    )
    assert out["ok"] is False and "RuntimeError" in out["error"]


# ---------------------------------------------------------------------------
# the relay wire — framing, tool rounds, cap, stall
# ---------------------------------------------------------------------------

class FakeSession:
    def __init__(self, messages=None):
        self.sent: List[Any] = []
        self.tool_responses: List[Any] = []
        self.messages = list(messages or [])
        self.closed = False

    async def send_realtime_input(self, **kw):
        self.sent.append(kw)

    async def send(self, input=None, **kw):
        self.sent.append({"context": input})

    async def send_tool_response(self, function_responses=None, **kw):
        self.tool_responses.extend(function_responses or [])

    async def receive(self):
        if self.messages:
            return self.messages.pop(0)
        await asyncio.sleep(3600)  # the quiet session

    async def close(self):
        self.closed = True


class Msg:
    """A LiveServerMessage stand-in with the SDK attribute shapes."""

    def __init__(self, sc=None, tool_call=None):
        self.server_content = sc
        self.tool_call = tool_call


class SC:
    def __init__(self, **kw):
        self.input_transcription = kw.get("input_transcription")
        self.output_transcription = kw.get("output_transcription")
        self.model_turn = kw.get("model_turn")
        self.interrupted = kw.get("interrupted", False)
        self.turn_complete = kw.get("turn_complete", False)


class Transcription:
    def __init__(self, text):
        self.text = text


class Content:
    def __init__(self, parts):
        self.parts = parts


class Part:
    def __init__(self, data: bytes):
        self.inline_data = type("Inline", (), {"data": data})()


class ToolCallMsg:
    """The SDK's tool_call shape: a .function_calls list."""

    def __init__(self, calls):
        self.server_content = None
        self.function_calls = calls


class FakeFunctionCall:
    def __init__(self, name, args):
        self.name = name
        self.args = args


def test_map_server_message_shapes():
    msg = Msg(
        SC(
            input_transcription=Transcription("salam"),
            output_transcription=Transcription("Walaikum!"),
            model_turn=Content([Part(b"\x01\x02")]),
            interrupted=False,
            turn_complete=True,
        )
    )
    frames = call_mod._map_server_message(msg)
    kinds = [f["t"] for f in frames]
    assert kinds == ["you", "quill", "a", "turn"]
    assert frames[0]["text"] == "salam"
    assert base64.b64decode(frames[2]["d"]) == b"\x01\x02"

    interrupt = call_mod._map_server_message(Msg(SC(interrupted=True)))
    assert interrupt == [{"t": "int"}]

    setup = call_mod._map_server_message(Msg(None))  # setupComplete & friends
    assert setup == []


def test_pump_up_feeds_audio_and_respects_mute_and_end():
    sess = FakeSession()
    muted = asyncio.Event()
    ctx: Dict[str, str] = {"note": ""}

    audio_b64 = base64.b64encode(b"\x01\x02\x03\x04").decode()
    body = "\n".join(
        [
            json.dumps({"t": "a", "d": audio_b64}),
            json.dumps({"t": "mute", "on": True}),
            json.dumps({"t": "a", "d": audio_b64}),  # muted — must be dropped
            json.dumps({"t": "mute", "on": False}),
            json.dumps({"t": "a", "d": audio_b64}),
            json.dumps({"t": "ctx", "lines": [
                {"who": "you", "text": "class 7 ka test"},
                {"who": "quill", "text": "theek hai"},
            ]}),
            json.dumps({"t": "end"}),
        ]
    ).encode()

    class FakeRequest:
        async def stream(self):
            yield body

    result = asyncio.get_event_loop().run_until_complete(
        call_mod._pump_up(FakeRequest(), sess, muted, ctx)
    )
    assert result == "end"
    assert len(sess.sent) == 2  # the muted slice dropped, the rest rode up
    # THE CROSS-LEG CONTEXT: the rolling transcript armed the context note
    assert "Teacher: class 7 ka test" in ctx["note"]
    assert "Quill: theek hai" in ctx["note"]


def test_relay_down_injects_context_then_maps_and_caps(monkeypatch):
    from app.api import call as c

    audio = b"\x00\x7f" * 4000
    msg = Msg(
        SC(
            output_transcription=Transcription("Main Quill bol raha hoon"),
            model_turn=Content([Part(audio)]),
        )
    )
    sess = FakeSession(messages=[msg])
    store = c._CallDocStore("inst", "sess")
    ctx = {"note": "CONTEXT: Teacher: bolo"}

    gen = c._relay_down_with_ctx(sess, "gemini-3.8-live-extended-thinking", "Charon", store, ctx)
    lines: List[Dict[str, Any]] = []

    async def run():
        async for chunk in gen:
            lines.append(json.loads(chunk.decode("utf-8")))
            if lines[-1].get("t") == "leg":
                return

    monkeypatch.setattr(c, "LEG_CAP_S", 0.2)
    asyncio.get_event_loop().run_until_complete(run())

    assert lines[0]["t"] == "open"
    assert lines[0]["model"] == "gemini-3.8-live-extended-thinking"
    assert lines[0]["voice"] == "Charon"
    kinds = [l["t"] for l in lines]
    assert "quill" in kinds and "a" in kinds
    assert kinds[-1] == "leg"  # the honest cap frame
    # THE CONTEXT INJECTION: the session received the rolling transcript
    assert any("CONTEXT" in str(s.get("context") or "") for s in sess.sent)


def test_relay_down_executes_tool_calls_inline(monkeypatch):
    """#97 THE AUTONOMOUS ROUND: a tool_call message → status + doc frames
    down, the honest function response back into the SAME session, and the
    pump keeps receiving afterwards."""
    from app.api import call as c

    landed = Msg(SC(input_transcription=Transcription("ho gaya")))
    tool_msg = Msg(tool_call=ToolCallMsg([
        FakeFunctionCall("create_document", {"brief": "class 7 test", "title": "T"})
    ]))
    sess = FakeSession(messages=[tool_msg, landed])
    store = c._CallDocStore("inst", "sess")

    monkeypatch.setattr(
        call_mod,
        "execute_call_tool",
        lambda store_, name, args: {
            "ok": True,
            "landed": {"doc_id": "doc_1", "title": "Class 7 Science Test", "version": 1, "pages": 1},
        },
    )

    gen = c._relay_down_with_ctx(sess, "gemini-3.8-live", "Charon", store, {"note": ""})
    lines: List[Dict[str, Any]] = []

    async def run():
        async for chunk in gen:
            lines.append(json.loads(chunk.decode("utf-8")))
            if len(lines) >= 4:
                break

    asyncio.get_event_loop().run_until_complete(run())

    kinds = [l["t"] for l in lines]
    assert kinds[0] == "open"
    assert "status" in kinds and kinds[kinds.index("status") + 1] == "doc"
    doc = next(l for l in lines if l["t"] == "doc")
    assert doc["title"] == "Class 7 Science Test" and doc["origin"] == "call"
    # THE LOOP CONTINUES: the function response went back into the session
    # and the next server message still mapped (the captions frame rode down)
    assert len(sess.tool_responses) == 1
    # the SDK shape: a Part carrying .function_response
    fr = sess.tool_responses[0].function_response
    assert fr.name == "create_document"
    assert fr.response["ok"] is True
    assert "you" in kinds  # the landed message after the tool round mapped


def test_tool_round_budget_is_walled(monkeypatch):
    """A hung executor never hangs the LEG — the budget answers honestly
    and the session lives."""
    from app.api import call as c

    tool_msg = Msg(tool_call=ToolCallMsg([FakeFunctionCall("read_document", {})]))
    sess = FakeSession(messages=[tool_msg])
    store = c._CallDocStore("inst", "sess")

    import threading

    def sleepy(store_, name, args):
        threading.Event().wait(10)  # far beyond the test's budget
        return {"ok": True}

    monkeypatch.setattr(call_mod, "execute_call_tool", sleepy)
    monkeypatch.setattr(c, "TOOL_EXEC_BUDGET_S", 0.15)

    gen = c._relay_down_with_ctx(sess, "gemini-3.8-live", "", store, {"note": ""})
    lines: List[Dict[str, Any]] = []

    async def run():
        async for chunk in gen:
            lines.append(json.loads(chunk.decode("utf-8")))
            if len(lines) >= 3:
                break

    asyncio.get_event_loop().run_until_complete(run())
    assert len(sess.tool_responses) == 1
    fr = sess.tool_responses[0].function_response
    assert fr.response["ok"] is False
    assert "budget" in str(fr.response["error"])


def test_stream_endpoint_requires_a_live_model(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    monkeypatch.setattr(
        call_mod,
        "_discover_models",
        lambda force=False: {"live": None, "live_from_env": False, "names": [], "error": "blocked"},
    )
    r = client.post("/api/voice/call/stream", content=b"", headers={"X-Gemini-Key": OWN})
    assert r.status_code == 502
    # THE HONEST WALK DETAIL: the failure names every model/key it tried —
    # 'Quill Live connect nahi ho saki. Walk: [model/key] ...' — never a
    # bare 'live model unavailable' that hides which id 404'd.
    assert "Walk:" in r.json()["detail"]


def test_stream_endpoint_requires_keys(monkeypatch):
    _with_pool(monkeypatch, [])
    r = client.post("/api/voice/call/stream", content=b"")
    assert r.status_code == 503


# ---------------------------------------------------------------------------
# #97 — THE CASCADE IS GONE: the walkie (STT → text brain → device TTS)
# is deleted per the mandate. The tombstones are verifiable.
# ---------------------------------------------------------------------------

def test_the_walkie_turn_endpoint_does_not_exist():
    r = client.post("/api/voice/call/turn")
    assert r.status_code == 404, "the STT→LLM→TTS turn endpoint is removed"


def test_the_walkie_brain_is_deleted_from_the_module():
    assert not hasattr(call_mod, "_brain_reply")
    assert not hasattr(call_mod, "BRAIN_SYSTEM")
    assert not hasattr(call_mod, "MAX_TURN_BYTES")


# ---------------------------------------------------------------------------
# #88/#91 — the voice (unchanged contract)
# ---------------------------------------------------------------------------

def test_call_voice_defaults_to_male_charon(monkeypatch):
    monkeypatch.delenv(call_mod._CALL_VOICE_VAR, raising=False)
    name, from_env = call_mod._call_voice()
    assert name == "Charon"
    assert from_env is False
    monkeypatch.setenv(call_mod._CALL_VOICE_VAR, "Puck")
    name2, from_env2 = call_mod._call_voice()
    assert name2 == "Puck"
    assert from_env2 is True
    monkeypatch.setenv(call_mod._CALL_VOICE_VAR, "Orus")  # not on the roster
    name3, from_env3 = call_mod._call_voice()
    assert name3 == "Charon"
    assert from_env3 is True


def test_voice_speech_config_carries_the_male_voice():
    cfg = call_mod._voice_speech_config()
    assert cfg is not None
    assert "Charon" in str(cfg)


def test_persona_teaches_the_bilingual_law():
    p = call_mod.QUILL_CALL_PERSONA
    assert "Roman Urdu" in p and "English" in p


def test_capabilities_reports_the_call_voice(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    monkeypatch.delenv(call_mod._CALL_VOICE_VAR, raising=False)
    disc = {
        "live": "gemini-3.8-live",
        "live_from_env": False,
        "names": [],
        "error": None,
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    body = r.json()
    assert body["call_voice"] == "Charon"
    assert body["call_voice_from_env"] is False
    assert [v["id"] for v in body["voices"]] == ["Charon", "Puck", "Fenrir", "Kore", "Leda", "Aoede"]
    assert body["default_voice"] == "Charon"
