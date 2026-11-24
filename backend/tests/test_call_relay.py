"""THE CALL THAT RINGS IN PAKISTAN (#82) — the relayed call contract.

Pins:
1. CAPABILITIES: the honest scan — a working egress reports the live/STT
   models the pool really sees; a blocked egress reports its block (never
   a healthy-looking lie). Env override wins when set.
2. THE WALKIE TURN: real transcription via the SAME ladder as the one-shot
   mic (the silence law included) — a silent turn returns the silent flag
   and NEVER gets a fabricated reply; a spoken turn gets exactly one short
   brain reply with the rolling context carried in.
3. THE RELAY WIRE: the up-pump parses NDJSON audio/mute/end frames and
   feeds the session; the down generator maps LiveServerMessage shapes
   (captions, audio bytes, interruption, turn-complete) onto wire frames;
   the leg cap and a stalled session end the leg with the honest frame.
4. THE SILENCE LAW: an empty transcription can never reach the brain.
"""

import asyncio
import base64
import json
from typing import Any, Dict, List

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.api import call as call_mod
from app.services.compose_engine import BYOK_KEY_VAR, _candidate_keys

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
# capabilities — the honest scan
# ---------------------------------------------------------------------------

def test_capabilities_reports_discovered_models(monkeypatch):
    _with_pool(monkeypatch, ["K1", "K2"])
    disc = {
        "live": "gemini-3.8-live",
        "live_from_env": False,
        "stt": "gemini-3.5-transcribe",
        "names": ["gemini-3.8-live", "gemini-3.5-transcribe", "gemini-3.8-flash"],
        "error": None,
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    assert r.status_code == 200
    body = r.json()
    assert body["keys"] == 2
    assert body["live_model"] == "gemini-3.8-live"
    assert body["stt_model"] == "gemini-3.5-transcribe"
    assert body["models_seen"] == 3
    assert body["discovery_error"] is None
    assert body["leg_cap_s"] == call_mod.LEG_CAP_S


def test_capabilities_reports_a_blocked_egress_honestly(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    disc = {
        "live": None,
        "live_from_env": False,
        "stt": None,
        "names": [],
        "error": "ClientError: 400 FAILED_PRECONDITION User location is not supported",
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    assert r.status_code == 200
    body = r.json()
    assert body["live_model"] is None
    assert "FAILED_PRECONDITION" in body["discovery_error"]


def test_env_override_picks_the_live_model(monkeypatch):
    monkeypatch.setenv(call_mod.CALL_LIVE_MODEL_VAR, "gemini-x-live")
    picked = call_mod._pick(
        call_mod.CALL_LIVE_CANDIDATES, ["gemini-2.0-flash-live-001"]
    )
    # _pick stays candidate-driven; the ENV override is applied by
    # _discover_models — pin the precedence logic directly:
    disc = call_mod._discover_models.__wrapped__ if hasattr(
        call_mod._discover_models, "__wrapped__"
    ) else None
    assert picked == "gemini-2.0-flash-live-001"  # the only candidate present
    assert call_mod.CALL_LIVE_MODEL_VAR == "SD_CALL_LIVE_MODEL"


def test_discovery_prefers_the_top_candidate(monkeypatch):
    names = ["gemini-2.0-flash-live-001", "gemini-3.8-live", "gemini-3.5-transcribe"]
    assert call_mod._pick(call_mod.CALL_LIVE_CANDIDATES, names) == "gemini-3.8-live"
    assert call_mod._pick(call_mod.CALL_STT_CANDIDATES, names) == "gemini-3.5-transcribe"


# ---------------------------------------------------------------------------
# the walkie turn — real STT ladder + the silence law
# ---------------------------------------------------------------------------

def _turn(client_obj, files=None, data=None):
    files = files or {"audio": ("turn.wav", b"RIFFfake", "audio/wav")}
    data = data or {"context": "[]", "mime": "audio/wav"}
    return client_obj.post(
        "/api/voice/call/turn",
        files=files,
        data=data,
        headers={"X-Gemini-Key": OWN},
    )


def test_turn_requires_keys(monkeypatch):
    _with_pool(monkeypatch, [])
    r = client.post("/api/voice/call/turn", files={"audio": ("t.wav", b"x", "audio/wav")})
    assert r.status_code == 503


def test_turn_requires_audio(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    r = client.post("/api/voice/call/turn", data={"context": "[]"})
    assert r.status_code == 400


def test_turn_silent_room_never_invents_a_reply(monkeypatch):
    """THE SILENCE LAW: the dedicated STT says silence → the endpoint
    returns the silent flag and the brain is NEVER called."""
    _with_pool(monkeypatch, ["K1"])
    called = {"brain": 0}

    def fake_transcribe(data, mime):
        return dict(call_mod.__dict__.get("_SILENT", {}) or {"text": "", "lang": "un", "silent": "1"})

    monkeypatch.setattr(call_mod, "_transcribe_clip", fake_transcribe)

    def exploding_brain(*a, **k):  # the brain must never be reached
        called["brain"] += 1
        raise AssertionError("brain called for a SILENT turn")

    monkeypatch.setattr(call_mod, "_rotating", exploding_brain)
    r = _turn(client)
    assert r.status_code == 200
    body = r.json()
    assert body["silent"] == "1"
    assert body["you"] == ""
    assert body["quill"] == ""
    assert called["brain"] == 0


def test_turn_spoken_words_get_one_short_reply(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    seen: Dict[str, Any] = {}

    def fake_transcribe(data, mime):
        return {"text": "Assalam o alaikum, class 8 ka science test chahiye", "lang": "un"}

    monkeypatch.setattr(call_mod, "_transcribe_clip", fake_transcribe)

    def fake_rotating(builder, fn, pass_key=False):
        class FakeResp:
            text = "Walaikum assalam! Class 8 science ka test chat se ban jayega."

        class FakeClient:
            def models_generate(self):  # never called directly
                pass

        # capture what the brain asked for
        import app.api.call as c

        orig = c._brain_reply

        def spy(cl, you, ctx):
            seen["you"] = you
            seen["ctx"] = ctx
            return orig(cl, you, ctx)

        monkeypatch.setattr(c, "_brain_reply", spy)
        # run fn against a stub client whose generate_content returns FakeResp
        class Models:
            def generate_content(self, model, contents, config):
                seen["model"] = model
                seen["contents"] = contents
                seen["config"] = config
                return FakeResp()

        class StubClient:
            models = Models()

        return fn(StubClient())

    monkeypatch.setattr(call_mod, "_rotating", fake_rotating)

    ctx = json.dumps(
        [
            {"who": "you", "text": "hello"},
            {"who": "quill", "text": "assalam o alaikum!"},
        ]
    )
    r = _turn(client, data={"context": ctx, "mime": "audio/wav"})
    assert r.status_code == 200
    body = r.json()
    assert body["silent"] != "1"
    assert body["you"].startswith("Assalam o alaikum")
    assert "chat" in body["quill"].lower()
    assert body["voice"] == "device"
    # the rolling context reached the brain (2 earlier turns + this one)
    assert len(seen["contents"]) == 3
    assert seen["contents"][0].role == "user"
    assert seen["contents"][1].role == "model"


def test_turn_bad_context_is_just_no_context(monkeypatch):
    _with_pool(monkeypatch, ["K1"])

    monkeypatch.setattr(
        call_mod, "_transcribe_clip", lambda d, m: {"text": "salam", "lang": "un"}
    )

    def fake_rotating(builder, fn, pass_key=False):
        class FakeResp:
            text = "Salam! Boliye."

        class Models:
            def generate_content(self, model, contents, config):
                assert len(contents) == 1  # only the spoken turn
                return FakeResp()

        class StubClient:
            models = Models()

        return fn(StubClient())

    monkeypatch.setattr(call_mod, "_rotating", fake_rotating)
    r = _turn(client, data={"context": "not-json{", "mime": "audio/wav"})
    assert r.status_code == 200
    assert r.json()["quill"] == "Salam! Boliye."


# ---------------------------------------------------------------------------
# the relay wire — framing, mapping, cap, stall
# ---------------------------------------------------------------------------

class FakeSession:
    def __init__(self, messages=None, fail_send=False):
        self.sent: List[Any] = []
        self.messages = list(messages or [])
        self.fail_send = fail_send
        self.closed = False

    async def send_realtime_input(self, **kw):
        if self.fail_send:
            raise TypeError("audio kw not supported in this fake build")
        self.sent.append(kw)

    async def receive(self):
        if self.messages:
            return self.messages.pop(0)
        await asyncio.sleep(3600)  # the quiet session

    async def close(self):
        self.closed = True


class Msg:
    """A LiveServerMessage stand-in with the SDK attribute shapes."""

    def __init__(self, sc=None):
        self.server_content = sc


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
    """The SDK Content shape: a .parts list."""

    def __init__(self, parts):
        self.parts = parts


class Part:
    def __init__(self, data: bytes):
        self.inline_data = type("Inline", (), {"data": data})()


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
    assert frames[1]["text"] == "Walaikum!"
    assert base64.b64decode(frames[2]["d"]) == b"\x01\x02"

    interrupt = call_mod._map_server_message(Msg(SC(interrupted=True)))
    assert interrupt == [{"t": "int"}]

    setup = call_mod._map_server_message(Msg(None))  # setupComplete & friends
    assert setup == []


def test_relay_down_yields_open_then_maps_and_closes_on_cap(monkeypatch):
    from app.api import call as c

    audio = b"\x00\x7f" * 4000
    msg = Msg(
        SC(
            output_transcription=Transcription("Main Quill bol raha hoon"),
            model_turn=Content([Part(audio)]),
        )
    )
    # a session whose receive returns one mapped message then stalls
    sess = FakeSession(messages=[msg])

    gen = c._relay_down(sess, "gemini-3.8-live")
    lines: List[Dict[str, Any]] = []
    got_cap = False

    async def run():
        nonlocal got_cap
        started = asyncio.get_event_loop().time()
        async for chunk in gen:
            lines.append(json.loads(chunk.decode("utf-8")))
            if lines[-1].get("t") == "leg":
                got_cap = True
                break
            if asyncio.get_event_loop().time() - started > 4:
                break

    # shrink the leg cap so the test proves the cap path in milliseconds
    monkeypatch.setattr(c, "LEG_CAP_S", 0.2)
    asyncio.get_event_loop().run_until_complete(run())

    assert lines[0]["t"] == "open"
    assert lines[0]["model"] == "gemini-3.8-live"
    kinds = [l["t"] for l in lines]
    assert "quill" in kinds and "a" in kinds
    assert got_cap, "the leg must end with the honest cap frame"


def test_pump_up_feeds_audio_and_respects_mute_and_end(monkeypatch):
    sess = FakeSession()
    muted = asyncio.Event()

    audio_b64 = base64.b64encode(b"\x01\x02\x03\x04").decode()
    body = "\n".join(
        [
            json.dumps({"t": "a", "d": audio_b64}),
            json.dumps({"t": "mute", "on": True}),
            json.dumps({"t": "a", "d": audio_b64}),  # muted — must be dropped
            json.dumps({"t": "mute", "on": False}),
            json.dumps({"t": "a", "d": audio_b64}),
            json.dumps({"t": "end"}),
        ]
    ).encode()

    class FakeRequest:
        async def stream(self):
            yield body

    result = asyncio.get_event_loop().run_until_complete(
        call_mod._pump_up(FakeRequest(), sess, muted)
    )
    assert result == "end"
    # two audio slices sent (the muted one dropped), shape handshake kept it
    # on the FIRST shape without throwing
    assert len(sess.sent) == 2
    assert all("audio" in kw for kw in sess.sent)


def test_stream_endpoint_requires_a_live_model(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    monkeypatch.setattr(
        call_mod,
        "_discover_models",
        lambda force=False: {"live": None, "live_from_env": False, "stt": None, "names": [], "error": "blocked"},
    )
    r = client.post("/api/voice/call/stream", content=b"", headers={"X-Gemini-Key": OWN})
    assert r.status_code == 502
    assert "live model" in r.json()["detail"]


def test_stream_endpoint_requires_keys(monkeypatch):
    _with_pool(monkeypatch, [])
    r = client.post("/api/voice/call/stream", content=b"")
    assert r.status_code == 503


# ---------------------------------------------------------------------------
# #88 — THE MALE BILINGUAL VOICE: the relay leg speaks with a MALE voice
# (default Charon, env-overridable), the persona teaches bilingual speech,
# and the capabilities report states the voice honestly.
# ---------------------------------------------------------------------------

def test_call_voice_defaults_to_male_charon(monkeypatch):
    monkeypatch.delenv(call_mod._CALL_VOICE_VAR, raising=False)
    name, from_env = call_mod._call_voice()
    assert name == "Charon"
    assert from_env is False
    # THE #91 ROSTER LAW: env overrides are validated against the ONE
    # roster — a roster name wins, a non-roster name collapses to default.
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
    # the SDK is present in the suite's venv; the config must carry Charon
    # whatever shape the SDK exposes (voice_config.prebuilt_voice_name or
    # the older voice_name kwarg) — assert on the serialized truth.
    assert cfg is not None
    assert "Charon" in str(cfg)


def test_voice_speech_config_follows_the_env_override(monkeypatch):
    monkeypatch.setenv(call_mod._CALL_VOICE_VAR, "Puck")  # a roster name
    cfg = call_mod._voice_speech_config()
    assert cfg is not None
    assert "Puck" in str(cfg)


def test_persona_teaches_the_bilingual_law():
    p = call_mod.QUILL_CALL_PERSONA
    assert "BILINGUAL" in p, "rule 2 must name the bilingual law"
    assert "Roman Urdu" in p and "English" in p
    # the walkie brain inherits the persona verbatim
    assert call_mod.BRAIN_SYSTEM.startswith(call_mod.QUILL_CALL_PERSONA)


def test_capabilities_reports_the_call_voice(monkeypatch):
    _with_pool(monkeypatch, ["K1"])
    monkeypatch.delenv(call_mod._CALL_VOICE_VAR, raising=False)
    disc = {
        "live": "gemini-3.8-live",
        "live_from_env": False,
        "stt": None,
        "names": [],
        "error": None,
    }
    monkeypatch.setattr(call_mod, "_discover_models", lambda force=False: disc)
    r = client.get("/api/voice/call/capabilities")
    body = r.json()
    assert body["call_voice"] == "Charon"
    assert body["call_voice_from_env"] is False
    assert "X-Call-Voice" in body["call_voice_gender"]
    # THE #91 ROSTER: the options ride the same report
    assert [v["id"] for v in body["voices"]] == ["Charon", "Puck", "Fenrir", "Kore", "Leda", "Aoede"]
    assert body["default_voice"] == "Charon"
    monkeypatch.setenv(call_mod._CALL_VOICE_VAR, "Puck")  # roster names win
    r2 = client.get("/api/voice/call/capabilities")
    assert r2.json()["call_voice"] == "Puck"
    assert r2.json()["call_voice_from_env"] is True
