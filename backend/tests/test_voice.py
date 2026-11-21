"""voice — THE LIVE SESSION AUTHORITY (#62, the from-scratch rebuild).

Pins the new one-wire contract with every model call faked:
- build_session_setup: gemini-3.8-live, THE NO-THINKING LAW
  (thinking_budget 0), THE FUNCTION-CALLING LAW (the two document tools),
  Golu's male voice, captions both ways, the session facts woven in.
- create_session: an EPHEMERAL TOKEN minted server-side (the API key never
  reaches the browser); token refusal on every credential falls back to
  the honest key passthrough; no key at all is a VoiceError (503).
- execute_tool: note_intake merges case-insensitively and counts what is
  still pending; make_document_request assembles the exact 'request line +
  Label: value rows' shape the compose pipeline has always eaten; unknown
  tools answer {ok: False}; empty request lines are VoiceError.
- The /api/compose/voice endpoints: session bootstrap + tool execution,
  503 degradation, and the BYOK header riding the token mint.
"""

import base64
import pytest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.database import Base, get_db
from app.main import app
from app.services import voice as voice_service
from google.genai import types as real_sdk_types


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

@pytest.fixture()
def client(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path}/voice.db", connect_args={"check_same_thread": False})
    TestingSession = sessionmaker(bind=engine, autoflush=False)
    Base.metadata.create_all(bind=engine)

    def _override():
        try:
            db = TestingSession()
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.pop(get_db, None)


class _FakeToken:
    def __init__(self, name):
        self.name = name
        self.expire_time = None


class _FakeAuthTokens:
    def __init__(self, result=None, exc=None):
        self._result = result
        self._exc = exc
        self.calls = []

    def create(self, *, config=None):
        self.calls.append(config)
        if self._exc is not None:
            raise self._exc
        return self._result


PANEL = [
    {"label": "Class", "options": ["Class 4", "Class 5", "Class 6"]},
    {"label": "Subject", "options": ["Maths", "Science"]},
]


# ---------------------------------------------------------------------------
# build_session_setup — the brain contract
# ---------------------------------------------------------------------------

def test_setup_pins_the_model_no_thinking_and_tools():
    setup = voice_service.build_session_setup(language="urdu")
    assert voice_service.LIVE_MODEL == "gemini-3.8-live"
    # THE NO-THINKING LAW — budget 0, thoughts never ride the wire
    # THE NO-THINKING LAW in the 3.x vocabulary — the legal floor
    assert setup["thinkingConfig"] == {"thinkingLevel": "low", "includeThoughts": False}
    # THE FUNCTION-CALLING LAW — the two document tools ride every session
    names = [d["name"] for d in setup["tools"][0]["functionDeclarations"]]
    assert names == ["note_intake", "make_document_request"]
    # audio out, captions both ways, Golu is a he
    assert setup["responseModalities"] == ["AUDIO"]
    assert setup["inputAudioTranscription"] == {}
    assert setup["outputAudioTranscription"] == {}
    assert (
        setup["speechConfig"]["voiceConfig"]["prebuiltVoiceConfig"]["voiceName"]
        == voice_service.GOLO_VOICE
    )
    # the personality is the system instruction
    assert "You are Golu" in setup["systemInstruction"]


def test_setup_wove_the_session_facts_in():
    setup = voice_service.build_session_setup(
        language="roman-urdu",
        session_title="Class 6 maths",
        paper_language="english",
        panel=PANEL,
        intakes=[{"label": "Class", "value": "Class 5"}],
    )
    prompt = setup["systemInstruction"]
    assert "- Class [options: Class 4, Class 5, Class 6]" in prompt
    assert "ANSWERED SO FAR" in prompt and "Class: Class 5" in prompt
    assert "THE DOCUMENT THEY ARE WORKING ON: Class 6 maths" in prompt
    assert "Latin-letter Urdu-English mix" in prompt


def test_setup_survives_empty_and_garbage_facts():
    setup = voice_service.build_session_setup(
        panel=[{"label": "", "options": []}, {"options": ["x"]}],
        intakes=[{"label": "", "value": "x"}, "junk", None],
    )
    assert "(no pending questions right now" in setup["systemInstruction"]
    assert "(nothing yet)" in setup["systemInstruction"]


# ---------------------------------------------------------------------------
# create_session — the credential contract
# ---------------------------------------------------------------------------

def test_create_session_mints_an_ephemeral_token():
    fake = _FakeAuthTokens(_FakeToken("tok-live-123"))

    class _FakeClient:
        auth_tokens = fake

    with patch.object(voice_service, "_get_or_build_client", return_value=_FakeClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaTestKey"]):
        boot = voice_service.create_session(language="urdu", panel=PANEL)

    assert boot["model"] == "gemini-3.8-live"
    assert boot["credential"]["kind"] == "token"
    assert boot["credential"]["value"] == "tok-live-123"
    assert "thinkingConfig" in boot["setup"]
    # the raw API key never rides the response when a token exists
    assert "AIzaTestKey" not in str(boot)
    # the mint asked for a one-use token
    assert fake.calls and fake.calls[0].uses == voice_service.TOKEN_USES


def test_create_session_falls_back_to_key_passthrough():
    """#63: the passthrough is BYOK-ONLY — the teacher's own key may ride
    the browser (it is already theirs); the POOL key never does."""
    fake = _FakeAuthTokens(exc=RuntimeError("authTokens unavailable"))

    class _FakeClient:
        auth_tokens = fake

    with patch.object(voice_service, "_get_or_build_client", return_value=_FakeClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaOwnKey"]):
        byok_token = voice_service.BYOK_KEY_VAR.set("AIzaOwnKey")
        try:
            boot = voice_service.create_session()
        finally:
            voice_service.BYOK_KEY_VAR.reset(byok_token)

    assert boot["credential"]["kind"] == "key"
    assert boot["credential"]["value"] == "AIzaOwnKey"
    # same brain config either way — the fallback never downgrades the talk
    assert boot["model"] == "gemini-3.8-live"
    assert boot["setup"]["thinkingConfig"]["thinkingLevel"] == "low"


def test_create_session_never_ships_the_pool_key():
    """#63 THE LEAK CLOSED: with no token and no BYOK key the old code
    handed the browser the deployment's own pool key verbatim. Now the
    bootstrap answers kind "none" and the browser wire is simply off —
    the turn mode's brain and voice run server-side with the key that
    never leaves."""
    fake = _FakeAuthTokens(exc=RuntimeError("authTokens unavailable"))

    class _FakeClient:
        auth_tokens = fake

    with patch.object(voice_service, "_get_or_build_client", return_value=_FakeClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaPoolSecret"]):
        byok_token = voice_service.BYOK_KEY_VAR.set("")
        try:
            boot = voice_service.create_session()
        finally:
            voice_service.BYOK_KEY_VAR.reset(byok_token)

    assert boot["credential"]["kind"] == "none"
    assert boot["credential"]["value"] == ""
    assert boot["browser_wire"] is False
    # THE POOL KEY NEVER RIDES THE RESPONSE
    assert "AIzaPoolSecret" not in str(boot)
    # the brain config still rides — the turn mode speaks the same talk
    assert boot["model"] == "gemini-3.8-live"
    assert boot["setup"]["thinkingConfig"]["thinkingLevel"] == "low"


def test_create_session_without_any_key_is_an_honest_verdict():
    with patch.object(voice_service, "_candidate_keys", return_value=[""]), \
         patch("app.services.compose_engine._candidate_keys", return_value=[""]):
        with pytest.raises(voice_service.VoiceError):
            voice_service.create_session()


# ---------------------------------------------------------------------------
# execute_tool — the stateless document powers
# ---------------------------------------------------------------------------

def test_note_intake_merges_case_insensitively():
    out = voice_service.execute_tool(
        "note_intake",
        {"label": "class", "value": "Class 6"},
        panel=PANEL,
        intakes=[{"label": "Class", "value": "Class 5"}],
    )
    assert out["ok"] is True and out["noted"] is True
    assert out["intakes"] == [{"label": "Class", "value": "Class 6"}]
    assert out["remaining"] == 1  # Subject still open


def test_note_intake_new_label_appends_and_counts():
    out = voice_service.execute_tool(
        "note_intake", {"label": "Topic", "value": "Fractions"}, panel=PANEL, intakes=[]
    )
    assert out["ok"] and len(out["intakes"]) == 1
    assert out["remaining"] == 2


def test_note_intake_garbage_is_refused_not_crashed():
    out = voice_service.execute_tool("note_intake", {"label": "", "value": "  "})
    assert out["ok"] is False
    out2 = voice_service.execute_tool("note_intake", None)
    assert out2["ok"] is False


def test_make_document_request_assembles_the_compose_shape():
    out = voice_service.execute_tool(
        "make_document_request",
        {"request_line": "Class 6 maths fractions quiz, 10 marks"},
        panel=PANEL,
        intakes=[
            {"label": "Class", "value": "Class 6"},
            {"label": "Subject", "value": "Maths"},
        ],
    )
    assert out["ok"] is True and out["ready"] is True
    assert out["request_text"] == (
        "Class 6 maths fractions quiz, 10 marks\nClass: Class 6\nSubject: Maths"
    )


def test_make_document_request_empty_line_is_an_honest_error():
    with pytest.raises(voice_service.VoiceError):
        voice_service.execute_tool("make_document_request", {"request_line": "   "})


def test_unknown_tool_answers_ok_false():
    out = voice_service.execute_tool("delete_everything", {})
    assert out == {"ok": False, "error": "unknown tool delete_everything"}


def test_hear_transcript_returns_the_words_the_brain_heard():
    """#63: wire 2's transcript tool — the teacher's own words reach the
    screen in the geo-fallback mode too."""
    out = voice_service.execute_tool(
        "hear_transcript", {"transcript": "  Class six ke liye   maths ka test banayein "}
    )
    assert out["ok"] is True
    assert out["heard"] == "Class six ke liye maths ka test banayein"
    out2 = voice_service.execute_tool("hear_transcript", {"transcript": "   "})
    assert out2["ok"] is False


def test_history_block_weaves_the_recent_turns():
    """#63 THE AMNESIA FIX: the recent conversation rides INTO the brain
    call — the old code built the block and then never sent it."""
    history = [
        {"role": "teacher", "text": "Class 6 ka test chahiye"},
        {"role": "golu", "text": "Acha! Kitne marks?"},
        "junk",
        {"role": "teacher", "text": "  "},
    ]
    block = voice_service._history_block(history)
    assert "TEACHER: Class 6 ka test chahiye" in block
    assert "GOLO: Acha! Kitne marks?" in block
    assert voice_service._history_block([]) == ""
    assert voice_service._history_block(None) == ""


# ---------------------------------------------------------------------------
# the wire — /api/compose/voice/session + /voice/tool
# ---------------------------------------------------------------------------

def test_voice_session_endpoint_answers_bootstrap(client):
    fake = _FakeAuthTokens(_FakeToken("tok-endpoint-1"))

    class _FakeClient:
        auth_tokens = fake

    with patch.object(voice_service, "_get_or_build_client", return_value=_FakeClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaEndp"]):
        res = client.post(
            "/api/compose/voice/session",
            json={"language": "urdu", "session_title": "Class 5 science", "panel": PANEL},
        )

    assert res.status_code == 200
    body = res.json()
    assert body["model"] == "gemini-3.8-live"
    assert body["credential"]["kind"] == "token"
    assert body["setup"]["thinkingConfig"]["thinkingLevel"] == "low"


def test_voice_tool_endpoint_executes_note_intake(client):
    res = client.post(
        "/api/compose/voice/tool",
        json={
            "name": "note_intake",
            "args": {"label": "Class", "value": "Class 4"},
            "panel": PANEL,
            "intakes": [],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True and body["noted"] is True
    assert body["intakes"] == [{"label": "Class", "value": "Class 4"}]


def test_voice_tool_endpoint_503s_on_an_empty_request(client):
    res = client.post(
        "/api/compose/voice/tool",
        json={"name": "make_document_request", "args": {"request_line": ""}},
    )
    assert res.status_code == 503
    assert "empty" in res.json()["detail"].lower()


def test_voice_session_without_key_answers_503(client):
    with patch.object(voice_service, "_candidate_keys", return_value=[]), \
         patch("app.services.compose_engine._candidate_keys", return_value=[]):
        res = client.post("/api/compose/voice/session", json={"language": "urdu"})
    assert res.status_code == 503


# ---------------------------------------------------------------------------
# WIRE 2 — the one-call TURN (the geo-honest fallback)
# ---------------------------------------------------------------------------

class _FakeFC:
    def __init__(self, name, args):
        self.name = name
        self.args = args


class _FakePart:
    def __init__(self, text=None, fc=None, inline=None):
        self.text = text
        self.function_call = fc
        self.inline_data = inline


class _FakeTurnContent:
    def __init__(self, parts):
        self.parts = parts


class _FakeTurnCandidate:
    def __init__(self, content):
        self.content = content


class _FakeTurnResponse:
    def __init__(self, parts):
        self.candidates = [_FakeTurnCandidate(_FakeTurnContent(parts))]

    @property
    def text(self):
        chunks = [p.text for p in self.candidates[0].content.parts if p.text]
        return " ".join(chunks) if chunks else None


class _FakeAudioInline:
    def __init__(self, data):
        self.data = data


def _wire_tts():
    """Patch the TTS call so a turn never needs the real voice engine."""
    return patch.object(
        voice_service,
        "synthesize_speech",
        return_value=b"RIFFfake",
    )


def _brain_client_response(parts):
    class _Models:
        def generate_content(self, **kwargs):
            return parts

    class _Client:
        models = _Models()

    return _Client()


def test_converse_turn_text_reply_comes_back_spoken():
    import base64 as b64
    wav = b"RIFF" + b"x" * 8000
    data_url = "data:audio/wav;base64," + b64.b64encode(wav).decode()
    resp = _FakeTurnResponse([_FakePart(text="Acha! Class 6 ka quiz banata hoon.")])
    seen: dict = {}

    class _SpyModels:
        def generate_content(self, **kwargs):
            seen["contents"] = kwargs.get("contents")
            seen["config"] = kwargs.get("config")
            return resp

    class _SpyClient:
        models = _SpyModels()

    with patch.object(voice_service, "_get_or_build_client", return_value=_SpyClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaT1"]), \
         _wire_tts():
        out = voice_service.converse_turn(
            data_url,
            language="urdu",
            history=[
                {"role": "teacher", "text": "Class 6 ka test chahiye"},
                {"role": "golu", "text": "Kitne marks?"},
            ],
        )
    assert out["reply"].startswith("Acha!")
    assert out["audio_wav_b64"]  # the inline voice rides the same response
    assert out["ready"] is False and out["request_text"] is None
    # THE AMNESIA FIX — the history is INSIDE the brain call, not echoed back
    prompt_text = seen["contents"][1].text
    assert "TEACHER: Class 6 ka test chahiye" in prompt_text
    assert "GOLO: Kitne marks?" in prompt_text
    # the output budget fits thinking-at-the-floor + tools + the spoken reply
    assert seen["config"].max_output_tokens == voice_service.TURN_MAX_OUTPUT_TOKENS
    # the turn's tools carry the transcript tool too
    tool_names = [d.name for d in seen["config"].tools[0].function_declarations]
    assert tool_names == ["note_intake", "make_document_request", "hear_transcript"]


def test_converse_turn_executes_tool_calls_server_side():
    import base64 as b64
    data_url = "data:audio/wav;base64," + b64.b64encode(b"RIFF" + b"x" * 8000).decode()
    resp = _FakeTurnResponse([
        _FakePart(fc=_FakeFC("hear_transcript", {"transcript": "Class 6 maths quiz"})),
        _FakePart(fc=_FakeFC("note_intake", {"label": "Class", "value": "Class 6"})),
        _FakePart(fc=_FakeFC("make_document_request", {"request_line": "Class 6 maths quiz"})),
    ])
    panel = [{"label": "Class", "options": ["Class 6"]}]
    with patch.object(voice_service, "_get_or_build_client", return_value=_brain_client_response(resp)), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaT2"]), \
         _wire_tts():
        out = voice_service.converse_turn(data_url, panel=panel, intakes=[])
    assert out["ready"] is True
    assert out["request_text"] == "Class 6 maths quiz\nClass: Class 6"
    # the teacher's words ride back — wire 2's own input transcription
    assert out["heard"] == "Class 6 maths quiz"
    # the tool-only turn still SAYS something (the deterministic confirmation)
    assert out["reply"]


def test_converse_turn_empty_brain_is_an_honest_nothing():
    import base64 as b64
    data_url = "data:audio/wav;base64," + b64.b64encode(b"RIFF" + b"x" * 8000).decode()
    resp = _FakeTurnResponse([_FakePart(text="")])
    with patch.object(voice_service, "_get_or_build_client", return_value=_brain_client_response(resp)), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaT3"]), \
         _wire_tts():
        with pytest.raises(voice_service.VoiceError):
            voice_service.converse_turn(data_url)


def test_converse_turn_bad_audio_is_valueerror():
    with pytest.raises(ValueError):
        voice_service.converse_turn("not-a-data-url")


def test_voice_turn_endpoint_answers_inline(client):
    import base64 as b64
    data_url = "data:audio/wav;base64," + b64.b64encode(b"RIFF" + b"x" * 8000).decode()
    resp = _FakeTurnResponse([_FakePart(text="Ji bilkul — note kar liya.")])
    with patch.object(voice_service, "_get_or_build_client", return_value=_brain_client_response(resp)), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaT4"]), \
         _wire_tts():
        res = client.post(
            "/api/compose/voice/turn",
            json={"audio_data_url": data_url, "language": "urdu"},
        )
    assert res.status_code == 200
    body = res.json()
    assert body["reply"].startswith("Ji bilkul")
    assert body["audio_wav_b64"]
    assert body["heard"] is None  # no transcript tool fired — honest null
    assert base64.b64decode(body["audio_wav_b64"]).startswith(b"RIFF")


def test_voice_turn_endpoint_422s_on_a_bad_recording(client):
    res = client.post(
        "/api/compose/voice/turn",
        json={"audio_data_url": "not-a-data-url"},
    )
    assert res.status_code == 422


# ---------------------------------------------------------------------------
# #63 — the TTS rotation (an empty candidate rotates, never a verdict)
# ---------------------------------------------------------------------------

def test_synthesize_speech_rotates_past_an_empty_candidate():
    class _NoAudio:
        candidates = []

    class _Inline:
        data = b"\x01\x02"

    class _Part:
        inline_data = _Inline()

    class _Content:
        parts = [_Part()]

    class _Candidate:
        content = _Content()

    class _Audio:
        candidates = [_Candidate()]

    calls = {"n": 0}

    class _RotatingModels:
        def generate_content(self, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                return _NoAudio()  # the first candidate answers NOTHING
            return _Audio()  # the second speaks

    class _RotatingClient:
        models = _RotatingModels()

    voice_service._live_tts_model = None  # the pin is fresh for this probe
    with patch.object(voice_service, "_get_or_build_client", return_value=_RotatingClient()), \
         patch.object(voice_service, "_ensure_sdk", return_value=(object(), real_sdk_types)), \
         patch.object(voice_service, "_candidate_keys", return_value=["AIzaK1"]):
        wav = voice_service.synthesize_speech("Bol do Golu", "urdu")
    assert wav.startswith(b"RIFF")
    assert calls["n"] == 2  # the empty candidate was a rotation, not a verdict
    # the FIRST working name is pinned (the second candidate answered)
    assert voice_service._live_tts_model == voice_service.TTS_MODEL_CANDIDATES[1]
