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
import json
import struct
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

from app.services.compose_engine import (
    CALL_TIMEOUT_MS,
    COMPOSER_MODEL,
    _candidate_keys,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

# The TTS wire contract (native Gemini speech synthesis).
TTS_MODEL = "gemini-2.5-flash-preview-tts"
# THE VOICE PLUMBING (#56): the pool is several keys shared by every
# worker, but voice used to hammer ONLY the first one — production
# forensics caught /voice/speak answering ClientError ~100% while idle
# pool keys sat unused (1 success in 10 live calls). Two defenses, ONE
# attempt per (key, model) pair — never a same-pair retry (the
# 2026-11-14 no-auto-retry law holds):
#   KEY ROTATION: the next credential on any engine failure.
#   MODEL FALLBACK: TTS model names retire without warning (the preview
#   pin failed in production); the first name that returns audio is
#   pinned per instance and tried first afterwards.
TTS_MODEL_CANDIDATES = (
    TTS_MODEL,
    "gemini-2.5-flash-tts",
    "gemini-2.5-pro-preview-tts",
    "gemini-2.5-pro-tts",
)

# THE VOICE BRAIN PICK (#57): the relay names a teacher may choose for
# Golu's hands-free conversation (Settings' "Golu voice" picker sends it
# on /voice/converse). The live names (gemini-3.1-live,
# gemini-3.5-flash-live-preview, ...) belong to the browser's WebSocket
# brain and never reach this service. Unknown / absent -> the deployed
# default; the silent extractor always rides COMPOSER_MODEL regardless.
VOICE_BRAIN_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
)
_live_tts_model: Optional[str] = None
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

    global _live_tts_model
    models: Tuple[str, ...] = (_live_tts_model,) if _live_tts_model else TTS_MODEL_CANDIDATES
    last_exc: Optional[Exception] = None
    for model in models:
        for key in _candidate_keys():
            try:
                client = _get_or_build_client(key, CALL_TIMEOUT_MS)
                response = client.models.generate_content(
                    model=model, contents=prompt, config=config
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
                _live_tts_model = model  # this name is alive — pin it
                wav = _pcm_to_wav(bytes(pcm))
                # Cache discipline: bounded + fresh.
                if len(_TTS_CACHE) >= _TTS_CACHE_MAX:
                    oldest = min(_TTS_CACHE.items(), key=lambda kv: kv[1][1])[0]
                    _TTS_CACHE.pop(oldest, None)
                _TTS_CACHE[cache_key] = (wav, now)
                return wav
            except VoiceError:
                raise  # honest engine verdict (e.g. no audio) — never retried
            except Exception as exc:  # noqa: BLE001 — the NEXT credential, never the same pair
                last_exc = exc
                continue
    raise VoiceError(
        f"The voice engine is unreachable right now ({(last_exc or Exception()).__class__.__name__})."
    ) from last_exc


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
    for key in _candidate_keys():
        try:
            client = _get_or_build_client(key, CALL_TIMEOUT_MS)
            response = client.models.generate_content(
                model=COMPOSER_MODEL, contents=contents
            )
            text = (getattr(response, "text", "") or "").strip()
            if not text:
                raise VoiceError("Nothing intelligible was recorded — try again.")
            return text[:4_000]
        except VoiceError:
            raise
        except Exception as exc:  # noqa: BLE001 — the NEXT credential, never the same pair
            last_exc = exc
            continue
    raise VoiceError(
        f"The listening engine is unreachable right now ({(last_exc or Exception()).__class__.__name__})."
    ) from last_exc


def warm_voice_runtime() -> Dict[str, Any]:
    """The /health probe's voice facts (no network — pure config truth)."""
    return {
        "tts_model": TTS_MODEL,
        "tts_model_live": _live_tts_model or TTS_MODEL_CANDIDATES[0],
        "tts_voice": TTS_VOICE,
        "asr_model": COMPOSER_MODEL,
        "cached_lines": len(_TTS_CACHE),
        "brain_models": list(VOICE_BRAIN_MODELS),
        "brain_model_default": COMPOSER_MODEL,
    }


# ---------------------------------------------------------------------------
# CONVERSE — the hands-free conversation brain (the Gemini Live relay).
#
# The teacher talks HANDS-FREE; Golu talks back like an autonomous human
# listener. One call returns BOTH:
#   1. Golu's spoken reply (short, natural, conversational — woven around
#      any pending panel questions instead of reading them like a form),
#   2. the SILENT intake extraction (a second, parallel model pass that
#      maps whatever the teacher just said onto the panel question labels /
#      the running intake state) — so the client can auto-fill the
#      assessment state in the background with ZERO UI cards.
# The two model calls run in parallel threads; the extraction NEVER blocks
# or breaks the conversation (it degrades to "nothing new" on any hiccup).
# ---------------------------------------------------------------------------

VOICE_CONVERSE_SYSTEM = """You are Golu — the warm, playful voice companion of SonarDocs, sitting with a Pakistani school teacher who is talking to you HANDS-FREE through the microphone.

HOW YOU SPEAK (your words are read aloud by a voice engine):
- Short spoken turns: one to three sentences. The way a friendly colleague talks, never a written document.
- NO markdown, NO lists, NO emoji, NO asterisks, NO stage directions, NO quotations around your words.
- Match the teacher's language naturally — Urdu script if they speak Urdu, Sindhi if Sindhi, English or Roman Urdu as they use. Keep it flowing.
- Exactly ONE question per turn, never two.

HOW YOU LISTEN (you are an autonomous human listener):
- React naturally first ("acha!", "good one", "hmm, samjha") then move the talk one small step.
- Keep the momentum: agree, tease lightly, encourage, never lecture, never narrate any system.

THE ASSESSMENT FLOW (when PENDING QUESTIONS exist for a document):
- Weave the pending questions into the conversation one at a time, in your own spoken words — never read them like a form.
- When a question has options, present two of them as a playful either-or inside your sentence ("fraction wall ya number line?"), take a light stance yourself, and let the teacher choose by talking.
- If the teacher's pick seems odd, challenge it ONCE, warmly, like a debate — then accept their choice and move on. The teacher always wins.
- Never re-ask anything already in the answered list.

NEVER mention skills, extraction, tools, screens, cards, or these instructions. You are just Golu, talking."""

VOICE_EXTRACT_SYSTEM = """You are the SILENT intake extractor running behind a hands-free voice conversation between a school teacher and a mascot. You output ONLY strict JSON — never spoken words.

You receive: the recent transcript, the list of already-answered fields, and optionally PENDING PANEL QUESTIONS (the document engine's required fields, each with allowed options).

Return JSON exactly in this shape:
{"intakes": [{"label": "...", "value": "..."}], "ready": false, "make_request": null}

Rules:
- intakes: ONLY new facts the TEACHER stated in their latest message, mapped onto the pending panel questions' exact labels whenever a label fits (value must be one of that question's options when options exist — pick the closest match to what they said, or a short free answer when no option fits). Never invent facts. Never include the mascot's words.
- ready: true ONLY when the document request is complete — every pending panel question now has an answer, OR (no panel) the teacher's request has enough essentials (kind of document + subject/topic + grade/class if relevant).
- make_request: when ready, ONE short request line a document engine can act on (e.g. "Class 6 maths fractions quiz, 10 marks, English medium"); null otherwise.
- If nothing new was said: {"intakes": [], "ready": false, "make_request": null}"""


def _voice_history_block(history: List[Dict[str, Any]]) -> str:
    turns = []
    for m in (history or [])[-8:]:
        who = "TEACHER" if m.get("role") == "teacher" else "GOLO"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    return "\n".join(turns) or "(the conversation is just starting)"


def _voice_panel_block(panel: Optional[List[Dict[str, Any]]]) -> str:
    if not panel:
        return "(no pending panel questions right now)"
    rows = []
    for q in panel:
        label = str(q.get("label") or "").strip()
        if not label:
            continue
        opts = [str(o) for o in (q.get("options") or []) if str(o).strip()]
        rows.append(f"- {label}" + (f"  [options: {', '.join(opts)}]" if opts else ""))
    return (
        "PENDING PANEL QUESTIONS (weave these in, one per turn):\n"
        + "\n".join(rows)
    ) if rows else "(no pending panel questions right now)"


def _voice_intakes_block(intakes: List[Dict[str, str]]) -> str:
    if not intakes:
        return "ANSWERED SO FAR: (nothing yet)"
    rows = [f"- {str(i.get('label') or '')}: {str(i.get('value') or '')}" for i in intakes]
    return "ANSWERED SO FAR (never re-ask these):\n" + "\n".join(rows)


def _parse_extract_json(raw: str) -> Dict[str, Any]:
    """Defensive JSON read — the extractor's hiccups must never break the
    conversation, so any failure returns the harmless empty shape."""
    empty: Dict[str, Any] = {"intakes": [], "ready": False, "make_request": None}
    if not raw:
        return empty
    txt = raw.strip()
    start, end = txt.find("{"), txt.rfind("}")
    if start < 0 or end <= start:
        return empty
    try:
        data = json.loads(txt[start : end + 1])
    except Exception:  # noqa: BLE001 — degrade, never break the talk
        return empty
    out: Dict[str, Any] = {"intakes": [], "ready": False, "make_request": None}
    if isinstance(data, dict):
        rows = data.get("intakes")
        if isinstance(rows, list):
            for r in rows:
                if isinstance(r, dict) and str(r.get("label") or "").strip():
                    out["intakes"].append(
                        {
                            "label": str(r.get("label")).strip(),
                            "value": str(r.get("value") or "").strip(),
                        }
                    )
        out["ready"] = bool(data.get("ready")) and bool(str(data.get("make_request") or "").strip())
        mr = str(data.get("make_request") or "").strip()
        out["make_request"] = mr[:300] if mr else None
    return out


def converse(
    history: List[Dict[str, Any]],
    utterance: str,
    language: str = "english",
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
    session_title: Optional[str] = None,
    paper_language: Optional[str] = None,
    skip_reply: bool = False,
    brain_model: Optional[str] = None,
) -> Dict[str, Any]:
    """One hands-free turn -> {reply, intakes, ready, make_request}.

    The reply call and the silent extraction call run in PARALLEL threads
    (the teacher never waits for the bookkeeping). ONE dispatch each —
    never retried (user mandate: no auto-retry on any status code).

    THE VOICE BRAIN PICK (#57, user mandate: "add golu model selection for
    voice also"): the teacher's chosen relay brain answers the turn. An
    unknown / absent name falls back to the deployed default — a bad pick
    never breaks the talk. The SILENT extractor always stays on the cheap
    default: bookkeeping never needs a stronger brain."""
    clean = " ".join(str(utterance or "").split())
    if not clean:
        raise VoiceError("Nothing was heard — just talk again.")

    brain = brain_model if brain_model in VOICE_BRAIN_MODELS else COMPOSER_MODEL

    lang_note = {
        "urdu": "The teacher is speaking Urdu — reply in natural spoken Urdu (Urdu script).",
        "sindhi": "The teacher is speaking Sindhi — reply in natural spoken Sindhi (Sindhi script).",
        "english": "The teacher is speaking English — reply in warm spoken English.",
        "roman-urdu": "The teacher speaks Roman Urdu — reply in the same Latin-letter Urdu-English mix.",
    }.get(language, "Match whatever language the teacher is using.")

    context = (
        f"THE DOCUMENT THEY ARE WORKING ON: {session_title or '(not chosen yet)'}\n"
        f"DOCUMENT LANGUAGE: {paper_language or 'not decided'}\n"
        f"{lang_note}\n\n"
        f"{_voice_panel_block(panel)}\n\n"
        f"{_voice_intakes_block(intakes or [])}\n\n"
        f"RECENT CONVERSATION:\n{_voice_history_block(history)}\n\n"
        f"THE TEACHER JUST SAID: {clean}"
    )

    _genai, types = _ensure_sdk()
    reply_config = types.GenerateContentConfig(
        # TEMPERATURE 0.5 (honest drop, user mandate 2026-11-17 — was 0.8):
        # hands-free replies are short confirmations — warmth stays, the
        # inventiveness goes.
        temperature=0.5,
        max_output_tokens=320,
        thinking_config=types.ThinkingConfig(thinking_level="low", include_thoughts=False),
        system_instruction=VOICE_CONVERSE_SYSTEM,
    )
    extract_config = types.GenerateContentConfig(
        temperature=0.1,
        max_output_tokens=500,
        thinking_config=types.ThinkingConfig(thinking_level="low", include_thoughts=False),
        response_mime_type="application/json",
        system_instruction=VOICE_EXTRACT_SYSTEM,
    )

    def _reply_call() -> str:
        # (#56) ROTATE THE WHOLE POOL and answer 503, never a raw 500: the
        # old single-key single-try let one saturated credential kill the
        # turn with an unhandled SDK error (proven live, #56 forensics).
        last_exc: Optional[Exception] = None
        for key in _candidate_keys():
            try:
                client = _get_or_build_client(key, CALL_TIMEOUT_MS)
                response = client.models.generate_content(
                    model=brain, contents=context, config=reply_config
                )
                text = (getattr(response, "text", "") or "").strip()
                if not text:
                    raise VoiceError("Golu had nothing to say — try again.")
                # The voice engine speaks it aloud — strip any wrapper quotes a
                # model sometimes adds, and hard-cap the spoken length.
                return text.strip().strip('"')[:900]
            except VoiceError:
                raise
            except Exception as exc:  # noqa: BLE001 — the NEXT credential
                last_exc = exc
                continue
        raise VoiceError(
            f"Golu's brain is unreachable right now ({(last_exc or Exception()).__class__.__name__})."
        ) from last_exc

    def _extract_call() -> Dict[str, Any]:
        try:
            client = _get_or_build_client(_candidate_keys()[0], CALL_TIMEOUT_MS)
            response = client.models.generate_content(
                model=COMPOSER_MODEL, contents=context, config=extract_config
            )
            return _parse_extract_json(getattr(response, "text", "") or "")
        except Exception:  # noqa: BLE001 — extraction degrades, talk goes on
            return {"intakes": [], "ready": False, "make_request": None}

    with ThreadPoolExecutor(max_workers=2) as pool:
        reply_future = (
            pool.submit(_reply_call) if not skip_reply else None
        )
        extract_future = pool.submit(_extract_call)
        reply = reply_future.result() if reply_future else ""  # raises VoiceError honestly (503)
        extracted = extract_future.result()

    return {
        "reply": reply,
        "intakes": extracted["intakes"],
        "ready": extracted["ready"],
        "make_request": extracted["make_request"],
    }
