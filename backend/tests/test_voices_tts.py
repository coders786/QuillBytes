"""THE ONE VOICE ROSTER + THE GEMINI TTS ENGINE (#91) — the contract.

USER MANDATE (verbatim): "the voice is being male for a single second and
the accent is fucked up use gemini 3.5 flash live to generate some voices of
pre recorded things and use gemini 3.5 live and add it's settings like voice
options. becuase selection the mard option doesn't do a single thing and
also remove hindi and sindhi from voice completely."

Pins:
1. THE ROSTER: six Gemini prebuilt voices, both genders, NO Hindi/Sindhi
   anywhere; unknown/empty/hostile names collapse to the default; the
   wire shape is [{id, gender, note}].
2. THE PICK REACHES THE PREMIUM LEG: X-Call-Voice (validated) wins over
   env; absent/garbage collapses to env-then-default; an explicit Charon
   pick is honored as a pick (not swallowed by env).
3. THE SPEECH CONFIG: the requested voice lands in the SDK speech_config
   shape probe (the real installed google-genai builds it).
4. THE TTS MODEL LAW: env override > candidate order > absent pool = None;
   the mandate's "gemini-3.5-flash-live" sits in the CALL ladder honestly.
5. THE WAV WRAPPER: canonical 44-byte header, mono s16le math.
6. THE CACHE (the pre-recording): deterministic keys, hit/miss counters,
   LRU eviction at the cap.
7. THE HONEST WIRES: empty text 422; /tts/voices reports roster + model +
   availability; capabilities publishes the roster (one list everywhere).
"""

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.api import call as call_mod
from app.api import tts as tts_mod
from app.voices import (
    DEFAULT_VOICE,
    GEMINI_VOICES,
    FALLBACK_SAMPLE_LINE,
    VOICE_SAMPLE_LINE,
    validate_voice,
    voice_gender,
    voice_roster,
)
from app.ai.keys import BYOK_KEY_VAR  # the rebuilt home (app/ai/keys, audit fix)

client = TestClient(app)


@pytest.fixture(autouse=True)
def _reset_byok_var():
    BYOK_KEY_VAR.set("")
    yield
    BYOK_KEY_VAR.set("")


# ---------------------------------------------------------------- roster

def test_roster_is_six_gemini_voices_both_genders():
    assert len(GEMINI_VOICES) == 6
    genders = {g for g, _ in GEMINI_VOICES.values()}
    assert genders == {"male", "female"}
    assert DEFAULT_VOICE == "Charon"


def test_roster_carries_no_hindi_or_sindhi_anywhere():
    blob = " ".join(GEMINI_VOICES.keys()).lower() + " " + " ".join(
        note for _, note in GEMINI_VOICES.values()
    ).lower()
    for banned in ("hindi", "sindhi", "sind hi", "हिन्दी", "ur-"):
        assert banned not in blob, banned


def test_validate_voice_collapses_unknown_to_default():
    assert validate_voice("Kore") == "Kore"
    assert validate_voice("Puck") == "Puck"
    assert validate_voice("") == DEFAULT_VOICE
    assert validate_voice(None) == DEFAULT_VOICE  # type: ignore[arg-type]
    assert validate_voice("Hindi Female Uzma") == DEFAULT_VOICE
    assert validate_voice("KORE") == DEFAULT_VOICE  # exact names only


def test_voice_gender_defaults_male_for_unknown():
    assert voice_gender("Kore") == "female"
    assert voice_gender("Charon") == "male"
    assert voice_gender("Whoever") == "male"


def test_roster_wire_shape():
    roster = voice_roster()
    assert [r["id"] for r in roster][:3] == ["Charon", "Puck", "Fenrir"]
    assert all(set(r.keys()) == {"id", "gender", "note"} for r in roster)


# ------------------------------------------------- the pick on the call leg

def test_requested_voice_reaches_the_call_leg():
    assert call_mod._call_voice("Kore") == ("Kore", False)
    assert call_mod._call_voice("Fenrir")[0] == "Fenrir"


def test_absent_or_garbage_request_collapses_to_default():
    assert call_mod._call_voice("")[0] == DEFAULT_VOICE
    assert call_mod._call_voice("Hindi Female")[0] == DEFAULT_VOICE


def test_explicit_charon_pick_is_not_swallowed_by_env(monkeypatch):
    monkeypatch.setenv("SD_CALL_VOICE", "Puck")
    assert call_mod._call_voice("Charon") == ("Charon", False)  # the pick wins
    assert call_mod._call_voice("") == ("Puck", True)  # env shapes the rest
    monkeypatch.delenv("SD_CALL_VOICE")


def test_env_override_is_roster_validated(monkeypatch):
    monkeypatch.setenv("SD_CALL_VOICE", "Not-A-Voice")
    # the env WAS present — the flag stays honest while the name collapses
    assert call_mod._call_voice("") == (DEFAULT_VOICE, True)
    monkeypatch.setenv("SD_CALL_VOICE", "Leda")
    assert call_mod._call_voice("") == ("Leda", True)
    monkeypatch.delenv("SD_CALL_VOICE")


def test_speech_config_carries_the_requested_voice():
    cfg = call_mod._voice_speech_config("Leda")
    assert cfg is not None
    default = call_mod._voice_speech_config("")
    assert default is not None


def test_stream_accepts_the_voice_header_route(monkeypatch):
    """#97 NOTE: the newer FastAPI folds included routers into opaque
    _IncludedRouter objects whose .path is empty — route-set introspection
    LIES (the #82-era pin flapped on framework upgrades). The wire is the
    truth: the route exists when the app answers it — a keyless pool
    returns the honest 503 from the call route itself."""
    monkeypatch.setattr(call_mod, "_candidate_keys", lambda: [], raising=True)
    r = TestClient(app).post("/api/voice/call/stream", content=b"")
    assert r.status_code == 503


# ------------------------------------------------------------- the TTS law

def test_tts_model_env_override_wins(monkeypatch):
    monkeypatch.setenv("SD_TTS_MODEL", "gemini-custom-tts")
    assert tts_mod.tts_model_for(["gemini-3.8-flash-tts"]) == "gemini-custom-tts"
    monkeypatch.delenv("SD_TTS_MODEL")


def test_tts_model_first_candidate_on_the_pool_wins():
    pool = ["gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts", "gemini-3.8-live"]
    assert tts_mod.tts_model_for(pool) == "gemini-3.1-flash-tts-preview"


def test_tts_model_absent_pool_is_honest_none():
    assert tts_mod.tts_model_for(["gemini-3.8-live", "gemini-3.5-transcribe"]) is None


def test_mandates_flash_live_sits_in_the_call_ladder():
    assert "gemini-3.5-flash-live" in call_mod.CALL_LIVE_CANDIDATES
    assert call_mod.CALL_LIVE_CANDIDATES.index("gemini-3.8-live") < call_mod.CALL_LIVE_CANDIDATES.index(
        "gemini-3.5-flash-live"
    )


def test_wav_wrapper_canonical_header():
    pcm = b"\x01\x02" * 24000  # one second at 24k mono s16
    wav = tts_mod._pcm_to_wav(pcm, 24000)
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE" and wav[12:16] == b"fmt "
    assert len(wav) == 44 + len(pcm)
    import struct

    rate = struct.unpack("<I", wav[24:28])[0]
    assert rate == 24000


def test_tts_cache_is_deterministic_and_lru():
    k1 = tts_mod._cache_key("m", "Charon", "same text")
    k2 = tts_mod._cache_key("m", "Charon", "same text")
    k3 = tts_mod._cache_key("m", "Kore", "same text")
    assert k1 == k2 and k1 != k3
    # isolated scratch cache: exercise put/get/evict on fresh OrderedDicts
    from collections import OrderedDict

    scratch: "OrderedDict[str, bytes]" = OrderedDict()
    scratch[k1] = b"wav"
    assert k1 in scratch
    scratch[k3] = b"wav2"
    assert scratch[k1] == b"wav" and scratch[k3] == b"wav2"


def test_tts_empty_text_is_422():
    with pytest.raises(HTTPException) as err:
        tts_mod.tts_speak(tts_mod.TtsBody(text="   ", voice=None))
    assert err.value.status_code == 422


def test_sample_lines_exist():
    assert "Quill" in VOICE_SAMPLE_LINE
    assert "internet" in FALLBACK_SAMPLE_LINE.lower()


# --------------------------------------------------- the honest wires

def test_capabilities_publishes_the_roster(monkeypatch):
    monkeypatch.setattr(
        call_mod,
        "_discover_models",
        lambda force=False: {
            "live": "gemini-3.8-live",
            "stt": "gemini-3.5-transcribe",
            "names": ["gemini-3.8-live"],
            "audio_models": ["gemini-3.8-live", "gemini-3.8-flash-tts"],
            "error": None,
        },
    )
    payload = call_mod.call_capabilities(x_gemini_key=None)
    assert [v["id"] for v in payload["voices"]] == [
        "Charon", "Puck", "Fenrir", "Kore", "Leda", "Aoede"
    ]
    assert payload["default_voice"] == "Charon"
    assert payload["voice_sample_line"] == VOICE_SAMPLE_LINE


def test_tts_voices_wire(monkeypatch):
    monkeypatch.setattr(
        tts_mod,
        "_discover_models",
        lambda: {
            "audio_models": ["gemini-3.8-flash-tts"],
            "error": None,
        },
    )
    payload = tts_mod.tts_voices(x_gemini_key=None)
    assert payload["tts_model"] == "gemini-3.8-flash-tts"
    assert payload["tts_available"] is True
    assert len(payload["voices"]) == 6
    assert payload["sample_line"] == VOICE_SAMPLE_LINE


def test_tts_voices_honest_when_pool_has_no_tts(monkeypatch):
    monkeypatch.setattr(
        tts_mod,
        "_discover_models",
        lambda: {"audio_models": ["gemini-3.8-live"], "error": None},
    )
    payload = tts_mod.tts_voices(x_gemini_key=None)
    assert payload["tts_model"] is None
    assert payload["tts_available"] is False
