"""voice — the talking face of SonarDocs (user mandate: "a mascot ... with
lipsync and talking back and forth in Urdu as interrogation").

Two stateless powers, both riding the same key-rotating Gemini plumbing as
every other worker:

- synthesize_speech(text, language): Urdu-first TTS through
  `gemini-2.5-flash-preview-tts` (native multi-lingual voices, deep resonant
  MALE teacher — the pet is a he). The API answers with raw PCM (24kHz 16-bit mono); we wrap the
  classic 44-byte WAV header so the browser can play it directly. A small
  bounded LRU cache keeps repeated lines (the interrogation script) off the
  engine.

- transcribe_audio(data_url, language): the dictation fix. The old mic
  button ran the browser's Web Speech API — which simply does not exist on
  Firefox/Safari and mangles Urdu. The new path records with MediaRecorder
  (universal) and lets Gemini transcribe — Sindhi, Urdu, Roman Urdu and
  English, verbatim, in the script it was spoken.

Never raises for engine hiccups — VoiceError carries the honest reason and
the router answers 503; the frontend falls back to browser speechSynthesis
for TTS so the mascot never goes mute.
"""
from __future__ import annotations

import base64
import struct
import time
from typing import Any, Dict, List, Optional, Tuple

from app.services.compose_engine import (
    CALL_TIMEOUT_MS,
    COMPOSER_MODEL,
    _candidate_keys,
    _is_transient_error,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

# The TTS wire contract (native Gemini speech synthesis).
TTS_MODEL = "gemini-2.5-flash-preview-tts"
# DEEP, RESONANT MALE (user mandate: Golu is a he — "make him male and
# change the voice to male"). Charon is the informative, deep male voice
# in Gemini's prebuilt set; it carries Urdu beautifully.
TTS_VOICE = "Charon"
TTS_SAMPLE_RATE = 24_000  # the API's fixed PCM rate
TTS_MAX_CHARS = 400  # one spoken turn, never a whole paper

# MediaRecorder's audio outputs across browsers (Chrome labels some
# audio-only recordings video/webm — accepted on purpose).
_ALLOWED_AUDIO_MIMES = {
    "audio/webm": "audio/webm",
    "video/webm": "video/webm",
    "audio/mp4": "audio/mp4",
    "video/mp4": "video/mp4",
    "audio/ogg": "audio/ogg",
    "audio/mpeg": "audio/mpeg",
    "audio/wav": "audio/wav",
    "audio/x-m4a": "audio/mp4",
    "audio/aac": "audio/aac",
    "audio/x-wav": "audio/wav",
}
_MAX_DECODED_AUDIO_BYTES = 8 * 1024 * 1024  # ~45s of opus, comfortably

# Bounded TTS cache: repeated interrogation lines must not re-burn the
# engine. Keyed by (text, language); oldest entries drop past the cap.
_TTS_CACHE: Dict[Tuple[str, str], Tuple[bytes, float]] = {}
_TTS_CACHE_MAX = 64
_TTS_CACHE_TTL = 6 * 60 * 60  # instance-lifetime is fine; 6h is plenty


class VoiceError(Exception):
    """An honest, teacher-facing reason a voice power failed."""


# ---------------------------------------------------------------------------
# TTS — text to playable WAV
# ---------------------------------------------------------------------------

def _pcm_to_wav(pcm: bytes) -> bytes:
    """Wrap raw s16le mono PCM in the classic 44-byte WAV header."""
    byte_rate = TTS_SAMPLE_RATE * 2  # 16-bit mono
    data_size = len(pcm)
    return b"".join([
        b"RIFF",
        struct.pack("<I", 36 + data_size),
        b"WAVE",
        b"fmt ",
        struct.pack("<IHHIIHH", 16, 1, 1, TTS_SAMPLE_RATE, byte_rate, 2, 16),
        b"data",
        struct.pack("<I", data_size),
        pcm,
    ])


def _tts_prompt(text: str, language: str) -> str:
    """The style instruction that rides the synthesis request — MALE and
    deep (user mandate: the pet is a he, voice low and resonant), direct
    and commanding, never chatty-cute."""
    if language == "urdu":
        return (
            "Speak in a deep, resonant MALE voice — a confident senior "
            "Pakistani school teacher asking a student a question — natural, "
            "unhurried Urdu, clear diction, warm but commanding: "
            f"{text}"
        )
    if language == "sindhi":
        return (
            "Speak in a deep, resonant MALE voice — a confident senior "
            "Sindhi school teacher — natural, unhurried Sindhi, clear "
            f"diction, warm but commanding: {text}"
        )
    if language == "roman-urdu":
        return (
            "Read this in a deep, resonant MALE voice like a confident "
            "senior teacher — it is Urdu written in Latin letters; speak it "
            "as natural conversational Urdu-English mix, unhurried and "
            f"commanding: {text}"
        )
    return (
        "Speak in a deep, resonant MALE voice, like a confident senior "
        f"school teacher, unhurried and commanding: {text}"
    )


def synthesize_speech(text: str, language: str = "urdu") -> bytes:
    """One spoken line as WAV bytes. Cache-first; engine hiccups raise
    VoiceError (router -> 503; the frontend falls back to speechSynthesis)."""
    clean = " ".join(str(text or "").split())
    if not clean:
        raise VoiceError("Nothing to say — the text is empty.")
    if len(clean) > TTS_MAX_CHARS:
        clean = clean[:TTS_MAX_CHARS].rstrip() + "…"

    lang = language if language in ("urdu", "sindhi", "english", "roman-urdu") else "urdu"
    cache_key = (clean, lang)
    now = time.time()
    hit = _TTS_CACHE.get(cache_key)
    if hit and now - hit[1] < _TTS_CACHE_TTL:
        return hit[0]

    _genai, types = _ensure_sdk()
    prompt = _tts_prompt(clean, lang)
    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=TTS_VOICE
                )
            )
        ),
    )

    last_exc: Optional[Exception] = None
    for api_key in _candidate_keys():
        client = _get_or_build_client(api_key, CALL_TIMEOUT_MS)
        try:
            response = client.models.generate_content(
                model=TTS_MODEL, contents=prompt, config=config
            )
            # Read the inline audio part defensively across SDK versions.
            inline = None
            try:
                cand = (response.candidates or [])[0]
                part = (cand.content.parts or [])[0]
                inline = part.inline_data
            except (AttributeError, IndexError, TypeError):
                inline = None
            pcm = getattr(inline, "data", None) if inline is not None else None
            if not pcm:
                raise VoiceError("The voice engine returned no audio.")
            wav = _pcm_to_wav(bytes(pcm))
            # Cache discipline: bounded + fresh.
            if len(_TTS_CACHE) >= _TTS_CACHE_MAX:
                oldest = min(_TTS_CACHE.items(), key=lambda kv: kv[1][1])[0]
                _TTS_CACHE.pop(oldest, None)
            _TTS_CACHE[cache_key] = (wav, now)
            return wav
        except VoiceError:
            raise
        except Exception as exc:  # noqa: BLE001 — classified below
            if _is_transient_error(exc):
                last_exc = exc
                continue
            raise VoiceError(
                f"The voice engine is unreachable right now ({exc.__class__.__name__})."
            ) from exc
    raise VoiceError("The voice engine is busy — try again in a moment.")


# ---------------------------------------------------------------------------
# ASR — the dictation fix (record anywhere, transcribe with Gemini)
# ---------------------------------------------------------------------------

def _decode_audio_data_url(data_url: str) -> Tuple[bytes, str]:
    """Validate + decode a `data:audio/...;base64,...` URL into (bytes, mime).
    Same strictness as the image decoder — the router maps ValueError to a
    friendly 422."""
    s = (data_url or "").strip()
    if not s.startswith("data:"):
        raise ValueError("Not a data: URL — send the recording as a data:audio/...;base64,... URL")
    header, sep, payload = s.partition(",")
    if not sep or not payload:
        raise ValueError("The recording is empty")
    mime = header[len("data:"):].split(";", 1)[0].strip().lower()
    if mime not in _ALLOWED_AUDIO_MIMES:
        raise ValueError(
            "Unsupported recording type — use the microphone button to record"
        )
    if ";base64" not in header.lower():
        raise ValueError("The recording is not base64-encoded")
    try:
        raw = base64.b64decode(payload)
    except Exception as exc:  # binascii.Error and friends
        raise ValueError(f"Bad recording data: {exc}") from exc
    if not raw:
        raise ValueError("The recording is empty")
    if len(raw) > _MAX_DECODED_AUDIO_BYTES:
        raise ValueError("The recording is too long — keep it under about a minute")
    return raw, _ALLOWED_AUDIO_MIMES[mime]


_AS_LANGUAGE_NOTE = {
    "sindhi": "The teacher may speak Sindhi, Urdu or English.",
    "urdu": "The teacher may speak Urdu, English or Sindhi.",
    "english": "The teacher may speak English, Urdu or Sindhi.",
}


def transcribe_audio(data_url: str, language: str = "auto") -> str:
    """One recording -> its verbatim transcript. Urdu speech comes back in
    Urdu script, Sindhi in Sindhi script, English in Latin — the chat agent
    already handles every script. Engine hiccups raise VoiceError (503)."""
    try:
        data, mime = _decode_audio_data_url(data_url)
    except ValueError:
        raise  # input problems stay ValueError -> the router's friendly 422

    _genai, types = _ensure_sdk()
    note = _AS_LANGUAGE_NOTE.get(language) or (
        "The teacher may speak Sindhi, Urdu, Roman Urdu or English."
    )
    contents = [
        types.Part.from_bytes(data=data, mime_type=mime),
        types.Part.from_text(
            text=(
                "Transcribe the speech in this recording VERBATIM — exactly "
                "what is said, nothing added, nothing translated, no "
                "commentary. " + note + " Write Urdu speech in Urdu script, "
                "Sindhi speech in Sindhi script, English in Latin script. "
                "Output ONLY the transcript text."
            )
        ),
    ]

    last_exc: Optional[Exception] = None
    for api_key in _candidate_keys():
        client = _get_or_build_client(api_key, CALL_TIMEOUT_MS)
        try:
            response = client.models.generate_content(
                model=COMPOSER_MODEL, contents=contents
            )
            text = (getattr(response, "text", "") or "").strip()
            if not text:
                raise VoiceError("Nothing intelligible was recorded — try again.")
            return text[:4_000]
        except VoiceError:
            raise
        except Exception as exc:  # noqa: BLE001 — classified below
            if _is_transient_error(exc):
                last_exc = exc
                continue
            raise VoiceError(
                f"The listening engine is unreachable right now ({exc.__class__.__name__})."
            ) from exc
    raise VoiceError("The listening engine is busy — try again in a moment.")


def warm_voice_runtime() -> Dict[str, Any]:
    """The /health probe's voice facts (no network — pure config truth)."""
    return {
        "tts_model": TTS_MODEL,
        "tts_voice": TTS_VOICE,
        "asr_model": COMPOSER_MODEL,
        "cached_lines": len(_TTS_CACHE),
    }
