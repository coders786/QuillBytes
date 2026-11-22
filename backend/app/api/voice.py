"""
voice.py — THE MIC THAT ACTUALLY WORKS (#77).

THE DIAGNOSIS (user, 2026-11-22: "mic is not sending voice to internet …
not working on any device"): the old mic was the browser's SpeechRecognition
API — every spoken word left for GOOGLE's speech servers, and on the
teacher's network that hop dies with the `network` error ("Mic service tak
internet nahi pahunch raha"). Every device on the same network failed the
same way. The app itself runs on Gemini and WORKS in Pakistan — so the fix
is to send the voice where the app's own traffic already goes: OUR backend.

THE RELAY: the browser captures the phrase with getUserMedia + MediaRecorder
(universal, honest permission prompt, no Google speech dependency), POSTs
the clip here, Gemini transcribes it and AUTO-DETECTS the spoken language
(the user mandate: "use intelligent language detection of mic rather than
certain — use it like general mic ai"). No language chips, no tongue picker:
the teacher just speaks. The transcript + the detected language come back.

Voice keeps the same BYOK law as the rest of the app: a key in the
X-Gemini-Key header bills the teacher's own quota.
"""

import json
import re
from typing import Any, Dict, Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile

from app.services.compose_agent import _rotating
from app.services.compose_engine import (
    BYOK_KEY_VAR,
    CALL_TIMEOUT_MS,
    COMPOSER_MODEL,
    _candidate_keys,
    _sanitize_user_key,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

router = APIRouter()

MAX_AUDIO_BYTES = 8 * 1024 * 1024  # ~30s of opus/webm — far above a phrase
ALLOWED_MIME = (
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/aac",
    "audio/m4a",
    "application/octet-stream",  # some browsers send a generic type
)

TRANSCRIBE_SYSTEM = (
    "You are a speech-to-text engine for a Pakistani document app. "
    "Transcribe the attached audio clip EXACTLY as spoken. Rules: "
    "1) AUTO-DETECT the spoken language (Urdu, English, Sindhi, Punjabi, "
    "Arabic, or any mix — often Roman Urdu). Never assume one. "
    "2) Write the transcript in the SAME script the speaker's words would "
    "naturally be typed in: Roman letters if the speaker said it in Roman "
    "Urdu/English style, Urdu script only if the words are clearly Urdu "
    "spoken for Urdu writing, Sindhi script for Sindhi. When unsure, keep "
    "Roman script — teachers type Roman Urdu by default. "
    "3) Transcribe words ONLY. No commentary, no quotes, no markdown, no "
    "translation, no speaker labels. "
    "4) Keep numbers, class names and subject names exactly as spoken "
    "(\"Class 6 ke liye math test\" stays \"Class 6 ke liye math test\"). "
    "5) Return STRICT JSON only: {\"text\": \"<transcript>\", "
    "\"lang\": \"<ISO code like ur|en|sd|pa|hi|mixed>\"}."
)


def _coerce(payload: Any) -> Dict[str, str]:
    """The model's JSON → {text, lang}. lenient: bare text is accepted."""
    if isinstance(payload, dict):
        text = str(payload.get("text") or "").strip()
        lang = str(payload.get("lang") or "").strip().lower()
        if text:
            return {"text": text[:2000], "lang": (lang or "un")[:8]}
        raise ValueError("transcribe: empty text")
    if isinstance(payload, str) and payload.strip():
        return {"text": payload.strip()[:2000], "lang": "un"}
    raise ValueError("transcribe: model returned nothing usable")


def _parse_json_blob(raw: str) -> Dict[str, str]:
    blob = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw or "").strip()
    try:
        return _coerce(json.loads(blob))
    except Exception:
        m = re.search(r"\{.*\}", blob, re.DOTALL)
        if m:
            return _coerce(json.loads(m.group(0)))
        return _coerce(blob)


def _transcribe_clip(data: bytes, mime: str) -> Dict[str, str]:
    """One Gemini pass over the clip, rotated across the key pool. Raises
    ValueError on honest failure shapes; HTTP 502 reaches the card below."""
    _ensure_sdk()
    from google.genai import types as _types

    def _call(client: Any) -> Dict[str, str]:
        part = _types.Part.from_bytes(data=data, mime_type=mime)
        contents = [
            _types.Content(
                role="user",
                parts=[part, _types.Part.from_text(text="Transcribe this clip now.")],
            )
        ]
        config = _types.GenerateContentConfig(
            temperature=0.0,
            max_output_tokens=1000,
            system_instruction=TRANSCRIBE_SYSTEM,
            response_mime_type="application/json",
        )
        resp = client.models.generate_content(
            model=COMPOSER_MODEL, contents=contents, config=config
        )
        return _parse_json_blob(getattr(resp, "text", "") or "")

    return _rotating(_get_or_build_client, _call)


@router.post("/voice/transcribe")
async def transcribe_voice(
    audio: Optional[UploadFile] = File(None),
    mime: str = Form(""),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, str]:
    """POST the mic clip → {text, lang}. The one server endpoint the mic
    needs; the browser never talks to Google's speech service again."""
    # BYOK first — same law as every other engine call.
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)

    if not _candidate_keys():
        raise HTTPException(status_code=503, detail="No Gemini key configured.")

    data: Optional[bytes] = None
    resolved_mime = (mime or "").strip().lower()
    if audio is not None:
        raw = await audio.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Audio clip khali thi.")
        if len(raw) > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Clip bohat lambi thi (max ~30s).")
        data = raw
        resolved_mime = resolved_mime or (audio.content_type or "").split(";")[0].strip().lower()

    if not data:
        raise HTTPException(status_code=400, detail="Audio clip nahi mili.")

    if resolved_mime not in ALLOWED_MIME:
        # honest but forgiving: pass the truth to Gemini, it handles the
        # common container shapes even when the declared mime is odd
        resolved_mime = resolved_mime or "audio/webm"

    try:
        return _transcribe_clip(data, resolved_mime)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300])
    except Exception as exc:  # noqa: BLE001 — the honest 502 for every shape
        raise HTTPException(
            status_code=502,
            detail=f"Transcription service failed: {type(exc).__name__}",
        )
