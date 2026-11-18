"""voice — the talking face (Urdu TTS for the mascot's lipsync + the
universal dictation fix).

Pins the wire contract with every model call patched:
- synthesize_speech: PCM -> a playable WAV (the classic 44-byte header),
  cache-first so repeated interrogation lines never re-burn the engine,
  honest VoiceError when the engine returns nothing playable.
- transcribe_audio: recording -> verbatim transcript; input problems stay
  ValueError (router -> friendly 422), engine hiccups are VoiceError (503).
- The /api/compose/voice endpoints: 200 audio/wav, 503 degradation, 422 on
  a bad recording.
"""

import pytest
from fastapi.testclient import TestClient

from app.database import Base, get_db
from app.main import app
from app.services import voice


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

class _FakeInline:
    def __init__(self, data):
        self.data = data


class _FakePart:
    def __init__(self, data=None, text=None):
        self.inline_data = _FakeInline(data) if data is not None else None
        self.text = text


class _FakeContent:
    def __init__(self, parts):
        self.parts = parts


class _FakeCandidate:
    def __init__(self, content):
        self.content = content


class _FakeResponse:
    def __init__(self, parts=None, text=None):
        self.candidates = [_FakeCandidate(_FakeContent(parts or []))]
        self.text = text


class _FakeModels:
    def __init__(self, response):
        self._response = response
        self.calls = 0

    def generate_content(self, **kwargs):
        self.calls += 1
        return self._response


class _FakeClient:
    def __init__(self, response):
        self.models = _FakeModels(response)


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


def _patch_engine(monkeypatch, response):
    fake = _FakeClient(response)
    monkeypatch.setattr(voice, "_candidate_keys", lambda: ["key-A"])
    monkeypatch.setattr(voice, "_get_or_build_client", lambda key, ms: fake)
    voice._TTS_CACHE.clear()
    return fake


# ---------------------------------------------------------------------------
# the WAV wrapper
# ---------------------------------------------------------------------------

def test_pcm_to_wav_builds_the_classic_header():
    pcm = b"\x01\x02" * 100
    wav = voice._pcm_to_wav(pcm)
    assert wav[:4] == b"RIFF"
    assert wav[8:12] == b"WAVE"
    assert wav[12:16] == b"fmt "
    assert wav[36:40] == b"data"
    # little-endian facts: PCM(1), mono(1), 24kHz, 16-bit
    import struct
    riff_size, = struct.unpack("<I", wav[4:8])
    fmt_size, = struct.unpack("<I", wav[16:20])
    audio_fmt, channels, rate, byte_rate, block, bits = struct.unpack(
        "<HHIIHH", wav[20:36]
    )
    data_size, = struct.unpack("<I", wav[40:44])
    assert riff_size == 36 + len(pcm)
    assert (fmt_size, audio_fmt, channels) == (16, 1, 1)
    assert rate == voice.TTS_SAMPLE_RATE
    assert (byte_rate, block, bits) == (voice.TTS_SAMPLE_RATE * 2, 2, 16)
    assert data_size == len(pcm)
    assert wav[44:] == pcm


# ---------------------------------------------------------------------------
# synthesize_speech
# ---------------------------------------------------------------------------

def test_synthesize_speech_returns_wav_and_caches(monkeypatch):
    pcm = b"\x03\x04" * 500
    fake = _patch_engine(monkeypatch, _FakeResponse(parts=[_FakePart(data=pcm)]))
    wav1 = voice.synthesize_speech("Assalam-o-Alaikum! Kis subject ka paper banana hai?", "urdu")
    wav2 = voice.synthesize_speech("Assalam-o-Alaikum! Kis subject ka paper banana hai?", "urdu")
    assert wav1.startswith(b"RIFF") and wav1[44:] == pcm
    assert wav1 == wav2
    assert fake.models.calls == 1  # the cache served the repeat
    # a different line misses the cache
    voice.synthesize_speech("Kis class ke liye?", "urdu")
    assert fake.models.calls == 2


def test_synthesize_speech_no_audio_is_honest(monkeypatch):
    _patch_engine(monkeypatch, _FakeResponse(parts=[]))
    with pytest.raises(voice.VoiceError):
        voice.synthesize_speech("kuch bolo", "urdu")


def test_synthesize_speech_rejects_empty_and_caps_length():
    with pytest.raises(voice.VoiceError):
        voice.synthesize_speech("   ", "urdu")
    # one spoken turn, never a whole paper
    assert voice.TTS_MAX_CHARS == 400


# ---------------------------------------------------------------------------
# transcribe_audio
# ---------------------------------------------------------------------------

def test_transcribe_audio_round_trip(monkeypatch):
    fake = _patch_engine(
        monkeypatch, _FakeResponse(text="السلام علیکم، میں کلاس پانچ کا paper بنانا چاہتا ہوں")
    )
    import base64 as _b64
    url = "data:audio/webm;base64," + _b64.b64encode(b"\x00\x00\x00\x00").decode()
    text = voice.transcribe_audio(url, "urdu")
    assert text.startswith("السلام")
    assert fake.models.calls == 1


def test_transcribe_bad_inputs_are_value_errors():
    import base64 as _b64
    good = _b64.b64encode(b"\x00\x00").decode()
    with pytest.raises(ValueError):
        voice.transcribe_audio("http://not-a-data-url", "auto")
    with pytest.raises(ValueError):
        voice.transcribe_audio("data:video/avi;base64," + good, "auto")
    with pytest.raises(ValueError):
        voice.transcribe_audio("data:audio/webm;base64,", "auto")  # empty payload


def test_transcribe_engine_hiccup_is_voice_error(monkeypatch):
    class _Boom:
        class models:  # noqa: N801
            @staticmethod
            def generate_content(**kwargs):
                raise RuntimeError("transient-looking network death")

    # a RuntimeError is not classified transient -> VoiceError immediately
    monkeypatch.setattr(voice, "_candidate_keys", lambda: ["key-A"])
    monkeypatch.setattr(voice, "_get_or_build_client", lambda key, ms: _Boom())
    import base64 as _b64
    url = "data:audio/webm;base64," + _b64.b64encode(b"\x00\x00").decode()
    with pytest.raises(voice.VoiceError):
        voice.transcribe_audio(url, "auto")


# ---------------------------------------------------------------------------
# the /api/compose/voice endpoints
# ---------------------------------------------------------------------------

def test_speak_endpoint_serves_wav(client, monkeypatch):
    pcm = b"\x05\x06" * 300
    monkeypatch.setattr(
        voice, "synthesize_speech",
        lambda text, language="urdu": voice._pcm_to_wav(pcm),
    )
    res = client.post("/api/compose/voice/speak", json={
        "text": "Kis class ke liye?", "language": "urdu",
    })
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("audio/wav")
    assert res.content.startswith(b"RIFF")


def test_speak_endpoint_degrades_to_503(client, monkeypatch):
    def _boom(text, language="urdu"):
        raise voice.VoiceError("The voice engine is busy — try again in a moment.")

    monkeypatch.setattr(voice, "synthesize_speech", _boom)
    res = client.post("/api/compose/voice/speak", json={"text": "hello"})
    assert res.status_code == 503
    assert "voice engine" in res.json()["detail"]


def test_transcribe_endpoint_returns_text(client, monkeypatch):
    monkeypatch.setattr(
        voice, "transcribe_audio",
        lambda data_url, language="auto": "کلاس پانچ",
    )
    res = client.post("/api/compose/voice/transcribe", json={
        "audio_data_url": "data:audio/webm;base64,AAAA", "language": "urdu",
    })
    assert res.status_code == 200
    assert res.json() == {"text": "کلاس پانچ"}


def test_transcribe_endpoint_rejects_bad_recording_with_422(client, monkeypatch):
    def _bad(data_url, language="auto"):
        raise ValueError("Unsupported recording type — use the microphone button to record")

    monkeypatch.setattr(voice, "transcribe_audio", _bad)
    res = client.post("/api/compose/voice/transcribe", json={
        "audio_data_url": "data:video/avi;base64,AAAA",
    })
    assert res.status_code == 422
    assert "recording" in res.json()["detail"]


def test_warm_voice_runtime_is_pure_config():
    facts = voice.warm_voice_runtime()
    assert facts["tts_model"] == voice.TTS_MODEL
    assert facts["asr_model"]  # the dictation engine is pinned
    # the #57 voice-brain facts ride the probe too
    assert voice.COMPOSER_MODEL in facts["brain_models"]
    assert facts["brain_model_default"] == voice.COMPOSER_MODEL


# ---------------------------------------------------------------------------
# converse — THE VOICE BRAIN PICK (#57)
# ---------------------------------------------------------------------------

class _RecordingModels:
    def __init__(self, response):
        self._response = response
        self.kwargs_log = []

    def generate_content(self, **kwargs):
        self.kwargs_log.append(kwargs)
        return self._response


class _RecordingClient:
    def __init__(self, response):
        self.models = _RecordingModels(response)


def _patch_recording(monkeypatch, response):
    fake = _RecordingClient(response)
    monkeypatch.setattr(voice, "_candidate_keys", lambda: ["key-A"])
    monkeypatch.setattr(voice, "_get_or_build_client", lambda key, ms: fake)
    return fake


def test_converse_honors_brain_model_pick(monkeypatch):
    fake = _patch_recording(monkeypatch, _FakeResponse(text="acha, samajh gaya"))
    out = voice.converse([], "class 5 ka quiz chahiye", brain_model="gemini-3.7-flash")
    assert out["reply"] == "acha, samajh gaya"
    used = {kw.get("model") for kw in fake.models.kwargs_log}
    # the teacher's pick answers the turn; the silent extractor stays on
    # the cheap deployed default
    assert "gemini-3.7-flash" in used
    assert voice.COMPOSER_MODEL in used


def test_converse_unknown_brain_model_falls_back(monkeypatch):
    fake = _patch_recording(monkeypatch, _FakeResponse(text="theek hai"))
    out = voice.converse([], "hello", brain_model="totally-not-a-model")
    assert out["reply"] == "theek hai"
    used = {kw.get("model") for kw in fake.models.kwargs_log}
    assert used == {voice.COMPOSER_MODEL}


def test_converse_brain_pick_none_rides_default(monkeypatch):
    fake = _patch_recording(monkeypatch, _FakeResponse(text="ji"))
    voice.converse([], "salam")
    used = {kw.get("model") for kw in fake.models.kwargs_log}
    assert used == {voice.COMPOSER_MODEL}


def test_converse_endpoint_passes_model_pick(client, monkeypatch):
    captured = {}

    def _fake_converse(**kwargs):
        captured.update(kwargs)
        return {"reply": "boley", "intakes": [], "ready": False, "make_request": None}

    monkeypatch.setattr(voice, "converse", _fake_converse)
    res = client.post("/api/compose/voice/converse", json={
        "utterance": "salam", "model": "gemini-3.7-flash",
    })
    assert res.status_code == 200
    assert captured["brain_model"] == "gemini-3.7-flash"


def test_converse_endpoint_works_without_model(client, monkeypatch):
    captured = {}

    def _fake_converse(**kwargs):
        captured.update(kwargs)
        return {"reply": "boley", "intakes": [], "ready": False, "make_request": None}

    monkeypatch.setattr(voice, "converse", _fake_converse)
    res = client.post("/api/compose/voice/converse", json={"utterance": "salam"})
    assert res.status_code == 200
    assert captured["brain_model"] is None
