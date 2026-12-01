"""THE GEMINI TTS ENGINE (#91) — pre-recorded native voices, served as audio.

USER MANDATE (verbatim): "use gemini 3.5 flash live to generate some voices
of pre recorded things and use gemini 3.5 live and add it's settings like
voice options."

WHAT THIS IS: POST /tts {text, voice} -> real audio/wav bytes spoken by a
Gemini prebuilt voice — the mouth the mandate asked for. Three consumers
(one engine, anti-silo): the Settings → Awaaz audition samples (the "pre
recorded things" — one fixed line per voice, recorded on first tap and
cached server-side, instant on every tap after), the auto-speak / reply
speaker, and the walkie's turn leg (replacing the device scorer that made
the voice "male for a single second" then Hindi-accented).

MODEL TRUTH (probed from the production key pool, 2026-11-24 — the honest
scan in call.py already lists them): the pool carries NO "gemini-3.5-flash
-live" voice model (the only 3.5 live entry is live-translate-preview, a
translator, not a mouth). The real TTS family on the pool is:
  gemini-3.8-flash-tts > gemini-3.8-flash-lite-tts >
  gemini-3.1-flash-tts-preview > gemini-2.5-flash-preview-tts
The first present on the key's model list wins (the same discovery law as
the call leg); "gemini-3.5-flash-live" still joins the CALL candidates
ladder honestly — absent models are skipped, present models win.

THE CACHE IS THE PRE-RECORDING: an in-process LRU keyed (model, voice,
sha256(text)) — the fixed sample lines become server-side pre-recordings
after the first tap; dynamic reply segments replay for free on repeat.
Local memory only (the stack law — no Redis, no disk contracts).

HONEST WIRES: empty text 422; over-cap truncated with a header saying so;
no TTS model on the pool 503; upstream refusal 502 with the exception
class; BYOK honored via the shared X-Gemini-Key pattern; the RESOLVED
voice + model always echoed in headers (a silent substitution is a defect).
"""

import hashlib
import struct
import threading
from collections import OrderedDict
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException, Response
from pydantic import BaseModel

from app.api.call import _discover_models
from app.ai.keys import BYOK_KEY_VAR, _candidate_keys, sanitize_user_key as _sanitize_user_key
from app.ai.sdk import ensure_sdk as _ensure_sdk, build_client as _get_or_build_client
from app.voices import (
    DEFAULT_VOICE,
    VOICE_SAMPLE_LINE,
    voice_roster,
    validate_voice,
)

router = APIRouter()

# Ordered by preference; the first candidate present on the key's model
# list wins. SD_TTS_MODEL overrides (a wrong pick is a config flip, the
# #82 env law).
TTS_CANDIDATES = [
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-lite-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-flash-preview-tts",
]
TTS_MODEL_VAR = "SD_TTS_MODEL"

MAX_TEXT_CHARS = 900

# The in-process LRU: (model, voice, sha256(text)) -> wav bytes.
_CACHE_MAX = 64
_cache: "OrderedDict[str, bytes]" = OrderedDict()
_cache_lock = threading.Lock()
_cache_hits = {"hits": 0, "misses": 0}


class TtsBody(BaseModel):
    text: str
    voice: Optional[str] = None


def _cache_key(model: str, voice: str, text: str) -> str:
    h = hashlib.sha256(text.encode("utf-8")).hexdigest()[:32]
    return f"{model}|{voice}|{h}"


def _cache_get(key: str) -> Optional[bytes]:
    with _cache_lock:
        wav = _cache.get(key)
        if wav is not None:
            _cache.move_to_end(key)
            _cache_hits["hits"] += 1
        else:
            _cache_hits["misses"] += 1
        return wav


def _cache_put(key: str, wav: bytes) -> None:
    with _cache_lock:
        _cache[key] = wav
        _cache.move_to_end(key)
        while len(_cache) > _CACHE_MAX:
            _cache.popitem(last=False)


def tts_model_for(names: List[str]) -> Optional[str]:
    """The discovery law: env override first, then the first candidate the
    key's pool actually carries."""
    import os

    env = (os.environ.get(TTS_MODEL_VAR) or "").strip()
    if env:
        return env
    for c in TTS_CANDIDATES:
        if c in names:
            return c
    return None


def _pcm_to_wav(pcm: bytes, rate: int = 24000) -> bytes:
    """Wrap raw mono s16le PCM in the 44-byte canonical WAV header — the
    browsers play audio/wav natively, PCM they do not."""
    data_size = len(pcm)
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,          # RIFF chunk size
        b"WAVE",
        b"fmt ",
        16,                      # fmt chunk size
        1,                       # PCM format
        1,                       # mono
        rate,
        rate * 2,                # byte rate = rate * channels * 2
        2,                       # block align
        16,                      # bits per sample
        b"data",
        data_size,
    )
    return header + pcm


def _tts_speech_config(name: str) -> Any:  # noqa: ANN401 — SDK types, built lazily
    """SpeechConfig carrying the chosen prebuilt voice — the same defensive
    three-shape probe the call relay uses (#88 found the installed SDK
    rejects some legacy field names; probing beats pinning one shape)."""
    from google.genai import types as _types

    attempts: List[Any] = []
    if hasattr(_types, "PrebuiltVoiceConfig") and hasattr(_types, "VoiceConfig"):
        attempts.append(
            lambda: _types.SpeechConfig(
                voice_config=_types.VoiceConfig(
                    prebuilt_voice_config=_types.PrebuiltVoiceConfig(voice_name=name)
                )
            )
        )
    if hasattr(_types, "VoiceConfig"):
        attempts.append(
            lambda: _types.SpeechConfig(
                voice_config=_types.VoiceConfig(prebuilt_voice_name=name)
            )
        )
    attempts.append(lambda: _types.SpeechConfig(voice_name=name))
    for build in attempts:
        try:
            return build()
        except Exception:  # noqa: BLE001 — try the next shape
            continue
    return None


def _synthesize(model: str, voice: str, text: str, keys: List[str]) -> bytes:
    """One generate_content call -> WAV bytes. Raises HTTPException on the
    honest failures only."""
    _ensure_sdk()
    last_error = "unknown"
    for key in keys[:2]:  # one healthy key answers, the second is the spare
        try:
            client = _get_or_build_client(key, 30000)
            from google.genai import types as _types

            cfg_kwargs: Dict[str, Any] = {"response_modalities": ["AUDIO"]}
            speech_cfg = _tts_speech_config(voice)
            if speech_cfg is not None:
                cfg_kwargs["speech_config"] = speech_cfg
            config = _types.GenerateContentConfig(**cfg_kwargs)
            resp = client.models.generate_content(
                model=model, contents=text, config=config
            )
            pcm: Optional[bytes] = None
            rate = 24000
            for cand in getattr(resp, "candidates", None) or []:
                for part in getattr(cand.content, "parts", None) or []:
                    inline = getattr(part, "inline_data", None)
                    data = getattr(inline, "data", None)
                    if data:
                        pcm = bytes(data)
                        mime = (getattr(inline, "mime_type", "") or "").lower()
                        if "rate=" in mime:
                            try:
                                rate = int(mime.split("rate=")[1].split(";")[0])
                            except Exception:  # noqa: BLE001 — keep 24k default
                                pass
                        break
                if pcm:
                    break
            if not pcm:
                last_error = "empty-audio"
                continue
            return _pcm_to_wav(pcm, rate)
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001 — the honest upstream failure
            last_error = f"{type(exc).__name__}: {str(exc)[:120]}"
    raise HTTPException(status_code=502, detail=f"TTS synthesize nahi hua: {last_error}")


@router.post("/tts")
def tts_speak(
    body: TtsBody,
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Response:
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail="Kuch likha hi nahi — bolne ke liye text chahiye.")
    truncated = len(text) > MAX_TEXT_CHARS
    if truncated:
        text = text[:MAX_TEXT_CHARS]

    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    keys = _candidate_keys()
    if not keys:
        raise HTTPException(status_code=503, detail="No Gemini key configured.")

    disc = _discover_models()
    audio_names = disc.get("audio_models") or []
    model = tts_model_for(audio_names)
    if not model:
        raise HTTPException(
            status_code=503,
            detail=(
                "Is key par TTS model nahi mila"
                + (f" ({disc.get('error')})" if disc.get("error") else "")
                + " — phone ki awaaz fallback chalegi."
            ),
        )

    voice = validate_voice(body.voice or DEFAULT_VOICE)
    key = _cache_key(model, voice, text)
    wav = _cache_get(key)
    cached = wav is not None
    if not cached:
        wav = _synthesize(model, voice, text, keys)
        _cache_put(key, wav)

    return Response(
        content=wav,
        media_type="audio/wav",
        headers={
            "X-TTS-Voice": voice,
            "X-TTS-Model": model,
            "X-TTS-Cache": "hit" if cached else "miss",
            "X-TTS-Truncated": "1" if truncated else "0",
            "Cache-Control": "no-store",
        },
    )


@router.get("/tts/voices")
def tts_voices(
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, Any]:
    """The honest wire: the roster, the resolved TTS model, availability."""
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    disc = _discover_models()
    model = tts_model_for(disc.get("audio_models") or [])
    return {
        "voices": voice_roster(),
        "default_voice": DEFAULT_VOICE,
        "tts_model": model,
        "tts_available": model is not None,
        "sample_line": VOICE_SAMPLE_LINE,
        "cache": _cache_hits,
        "error": disc.get("error"),
    }
