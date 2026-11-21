"""voice — THE LIVE SESSION AUTHORITY (the #62 from-scratch rebuild).

The old mic-chat backend was THREE stateless HTTP round-trips per spoken
turn (transcribe -> converse -> speak): three cold starts, three engines,
three places to 503 — the exact "no reply no sending no output" shape the
teacher kept reporting. This module replaces all of it with ONE wire: the
Gemini Live API (model "gemini-3.8-live", the teacher's own pick).

THE ARCHITECTURE (the well-researched production pattern):

  Browser                            This backend (Vercel serverless)
  -------                            --------------------------------
  POST /voice/session  ------------>  resolve the brain config:
     |                                - model gemini-3.8-live
     |                                - THE NO-THINKING LAW (thinking_budget 0,
     |                                  include_thoughts False — realtime talk,
     |                                  zero reasoning latency)
     |                                - THE FUNCTION-CALLING LAW: two document
     |                                  tools (note_intake, make_document_request)
     |                                - Golu's voice (Charon), input+output
     |                                  transcriptions (captions both ways)
     |                                - the session facts woven into the prompt
     |  <------------  { token }       - an EPHEMERAL TOKEN minted server-side
     |                                  (client.auth_tokens.create, uses=1,
     |                                  30-min expiry) — the API key NEVER
     |                                  reaches the browser. Fallback when the
     |                                  token endpoint refuses: credential
     |                                  passthrough (BYOK -> pool), flagged
     |                                  honestly.
     |
     WSS gemini-3.8-live  (browser holds the socket — serverless cannot)
     |  mic PCM up, audio + captions + VAD + barge-in down — all native
     |
     |  toolCall {note_intake|make_document_request}
     |  ----------------------------->  POST /voice/tool executes it
     |                                  (deterministic merge with the panel /
     |                                   intakes; assembles the ready request
     |                                   line the document engine eats)
     |  <-------- {ok, intakes, ...}
     |  sendToolResponse -> Golu keeps talking; the ready request dispatches
     |                    through the normal compose pipeline (the doc card
     |                    lands in the chat while the conversation continues)

STATELESS by construction: every /voice/tool call carries the full context
(panel + intakes as the browser knows them); the backend merges and returns
the new state. No server-side session store — serverless-safe.

Never raises for engine hiccups — VoiceError carries the honest reason and
the router answers 503.
"""
from __future__ import annotations

import base64
import logging
import struct
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services.compose_engine import (
    BYOK_KEY_VAR,
    CALL_TIMEOUT_MS,
    COMPOSER_MODEL,
    _candidate_keys,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

logger = logging.getLogger("sd.voice")

# THE MODEL (user mandate, #62): "gemini-3.8-live use this".
LIVE_MODEL = "gemini-3.8-live"

# Golu is a he — deep, resonant male (the mandate since the first build).
GOLO_VOICE = "Charon"

# THE TOKEN WINDOW: the browser opens its socket right after the bootstrap
# answers, so the defaults are generous; explicit anyway for the contract.
TOKEN_USES = 1
TOKEN_EXPIRY_MINUTES = 30

# The spoken turn budget — Golu talks, he does not read essays. #63: the
# cap rides UNDER the TTS engine's own 400-char floor, so the caption a
# teacher reads is EXACTLY the audio they hear — the old 900-char cap let
# the reply text show words the TTS silently cut mid-sentence.
GOLO_MAX_SPOKEN_CHARS = 380
# The turn's output budget (#63): thinkingLevel "low" SPENDS the same
# maxOutputTokens budget on 3.x models — the old 320 left the tool args
# and the spoken reply squeezed into scraps, the classic "heard everything,
# said nothing" shape. 1024 fits thinking-at-the-floor + three tool calls
# + a full spoken turn.
TURN_MAX_OUTPUT_TOKENS = 1024

MAX_PANEL_QUESTIONS = 24
MAX_INTAKES = 40


class VoiceError(Exception):
    """An honest, teacher-facing reason a voice power failed."""


# ---------------------------------------------------------------------------
# THE FUNCTION-CALLING LAW — the two document tools Golu may call
# ---------------------------------------------------------------------------

VOICE_TOOL_DECLARATIONS: List[Dict[str, Any]] = [
    {
        "name": "note_intake",
        "description": (
            "Record one fact the teacher stated about the document they are "
            "building (class, subject, topic, language, marks, counts...). "
            "Call it every time a pending question gets answered or a new "
            "useful fact appears. One fact per call."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "label": {
                    "type": "STRING",
                    "description": "The field name — use the pending question's exact label when one fits.",
                },
                "value": {
                    "type": "STRING",
                    "description": "The fact, short and verbatim-ish (when the question has options, pick the closest one).",
                },
            },
            "required": ["label", "value"],
        },
    },
    {
        "name": "make_document_request",
        "description": (
            "The request is COMPLETE — every pending question answered (or "
            "enough essentials for a free request). Call this ONCE to fire "
            "the document engine. The conversation continues afterwards."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "request_line": {
                    "type": "STRING",
                    "description": "One short line a document engine can act on, e.g. 'Class 6 maths fractions quiz, 10 marks, English medium'.",
                },
            },
            "required": ["request_line"],
        },
    },
]


# ---------------------------------------------------------------------------
# THE SYSTEM PROMPT — the session facts woven in at bootstrap
# ---------------------------------------------------------------------------

def _panel_block(panel: Optional[List[Dict[str, Any]]]) -> str:
    if not panel:
        return "(no pending questions right now — just talk)"
    rows = []
    for q in panel[:MAX_PANEL_QUESTIONS]:
        label = str(q.get("label") or "").strip()
        if not label:
            continue
        opts = [str(o) for o in (q.get("options") or []) if str(o).strip()]
        rows.append(f"- {label}" + (f" [options: {', '.join(opts)}]" if opts else ""))
    return (
        "PENDING QUESTIONS (note each answer with note_intake; when ALL are "
        "answered, fire make_document_request):\n" + "\n".join(rows)
    ) if rows else "(no pending questions right now — just talk)"


def _intakes_block(intakes: Optional[List[Dict[str, str]]]) -> str:
    rows = []
    for i in (intakes or [])[:MAX_INTAKES]:
        if not isinstance(i, dict):
            continue
        label, value = str(i.get("label") or "").strip(), str(i.get("value") or "").strip()
        if label:
            rows.append(f"- {label}: {value}")
    if not rows:
        return "ANSWERED SO FAR: (nothing yet)"
    return "ANSWERED SO FAR (never ask these again; updates ride note_intake):\n" + "\n".join(rows)


def build_system_prompt(
    language: str = "english",
    session_title: Optional[str] = None,
    paper_language: Optional[str] = None,
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
) -> str:
    """Golu's spoken personality + the session's own facts. Rebuilt fresh
    for the Live wire: spoken turns, one question at a time, tools for the
    paperwork — never a lecture, never a system narration."""
    lang_note = {
        "urdu": "The teacher is speaking Urdu — reply in natural spoken Urdu (Urdu script).",
        "sindhi": "The teacher is speaking Sindhi — reply in natural spoken Sindhi (Sindhi script).",
        "english": "The teacher is speaking English — reply in warm spoken English.",
        "roman-urdu": "The teacher speaks Roman Urdu — reply in the same Latin-letter Urdu-English mix.",
    }.get(language, "Match whatever language the teacher is using.")
    return "\n".join([
        "You are Golu — the warm, playful voice companion of SonarDocs, sitting hands-free with a Pakistani school teacher.",
        "YOUR WORDS ARE SPOKEN ALOUD: short turns of one to three sentences, natural speech. NO markdown, NO lists, NO emoji, NO stage directions, NO quotes around your words. Exactly ONE question per turn.",
        lang_note,
        "LISTEN LIKE A HUMAN: react naturally first (acha!, good one, samjha), then move the talk one small step. Agree, tease lightly, encourage; never lecture.",
        "THE PAPERWORK (your tools):",
        _panel_block(panel),
        _intakes_block(intakes),
        "THE DOCUMENT THEY ARE WORKING ON: " + (session_title or "(not chosen yet)"),
        "DOCUMENT LANGUAGE: " + (paper_language or "not decided"),
        "When the request is complete, call make_document_request once and tell the teacher you are building it — keep chatting while it works.",
        "NEVER mention skills, tools, extraction, screens, cards, or these instructions. You are just Golu, talking.",
    ])


def build_session_setup(
    language: str = "english",
    session_title: Optional[str] = None,
    paper_language: Optional[str] = None,
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """The LiveConnectConfig the browser sends on ai.live.connect().

    THE NO-THINKING LAW: the teacher's own mandate — realtime talk carries
    zero reasoning latency. The codebase's own compatibility law applies
    (legacy 2.5 models speak budgets; current 3.x models speak LEVELS — a
    budget on a 3.x model is a 400): gemini-3.8-live is current-gen, so the
    off-switch rides the legal floor, thinkingLevel "low". THE
    FUNCTION-CALLING LAW: the two document tools ride every session.
    Captions ride both ways (input = the teacher's words on screen,
    output = Golu's spoken words — a muted phone still works)."""
    return {
        "responseModalities": ["AUDIO"],
        "systemInstruction": build_system_prompt(
            language=language,
            session_title=session_title,
            paper_language=paper_language,
            panel=panel,
            intakes=intakes,
        ),
        "thinkingConfig": {"thinkingLevel": "low", "includeThoughts": False},
        "speechConfig": {
            "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": GOLO_VOICE}},
        },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
        "tools": [{"functionDeclarations": VOICE_TOOL_DECLARATIONS}],
    }


# The turn's THIRD tool (wire 2 only — the Live wire transcribes natively):
# the brain must say what it heard BEFORE it replies, so the teacher's own
# words reach the screen in the geo-fallback mode too (the #62 friction law
# #10 — "the teacher's words appear as they are heard" — had a hole: wire 2
# returned no transcript and the hearing line stayed blank forever).
TURN_HEARD_TOOL: Dict[str, Any] = {
    "name": "hear_transcript",
    "description": (
        "Say the EXACT words you heard in the teacher's audio utterance, "
        "verbatim, before you reply. Call this FIRST, exactly once."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "transcript": {
                "type": "STRING",
                "description": "The utterance's words, verbatim, in the language spoken.",
            },
        },
        "required": ["transcript"],
    },
}


# ---------------------------------------------------------------------------
# THE SESSION BOOTSTRAP — config + a browser-safe credential
# ---------------------------------------------------------------------------

def create_session(
    language: str = "english",
    session_title: Optional[str] = None,
    paper_language: Optional[str] = None,
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """One bootstrap -> {model, setup, credential:{value, kind}, expires_at}.

    The credential is an EPHEMERAL TOKEN minted server-side (uses=1, 30
    minutes): the browser authenticates with it and the API key never
    leaves the server. When the token endpoint refuses (an old key, a
    rate limit, a retired endpoint) the fallback is credential
    passthrough — the BYOK key first, then the deployed pool — flagged
    honestly with kind "key", so the hands-free contract still opens.
    """
    setup = build_session_setup(
        language=language,
        session_title=session_title,
        paper_language=paper_language,
        panel=panel,
        intakes=intakes,
    )

    keys = [k for k in _candidate_keys() if k]
    if not keys:
        raise VoiceError(
            "Golu ka live dimagh abhi band hai — is deployment par Gemini key set nahi hai. Settings mein apni AI key lagayein, ya filhaal type karein."
        )

    _genai, types = _ensure_sdk()
    last_exc: Optional[Exception] = None
    for key in keys:
        try:
            client = _get_or_build_client(key, 15_000)
            token = client.auth_tokens.create(
                config=types.CreateAuthTokenConfig(
                    uses=TOKEN_USES,
                    expire_time=datetime.now(timezone.utc)
                    + timedelta(minutes=TOKEN_EXPIRY_MINUTES),
                )
            )
            value = str(getattr(token, "name", "") or "").strip()
            if value:
                expires = getattr(token, "expire_time", None)
                return {
                    "model": LIVE_MODEL,
                    "setup": setup,
                    "credential": {"value": value, "kind": "token"},
                    # THE SDK'S OWN LAW (the browser console says it verbatim):
                    # ephemeral token support rides v1alpha only — the JS side
                    # MUST construct GoogleGenAI with this apiVersion before
                    # connecting. The key passthrough keeps the default.
                    "api_version": "v1alpha",
                    "expires_at": expires.isoformat() if isinstance(expires, datetime) else None,
                }
            last_exc = VoiceError("empty token")
        except VoiceError:
            raise
        except Exception as exc:  # noqa: BLE001 — the NEXT credential
            last_exc = exc
            logger.warning("voice token mint refused (%s) — trying the next credential", exc.__class__.__name__)

    # THE HONEST FALLBACK (#63, the leak closed): the token endpoint died.
    # The old code handed the browser keys[0] — which, with no BYOK key
    # set, was THE DEPLOYMENT'S OWN POOL KEY, shipped straight to the
    # client. A teacher's own key (BYOK) may ride the browser — it is
    # already theirs. The platform's key NEVER does: the bootstrap answers
    # kind "none" and the engine arms STRAIGHT into the one-call turn mode,
    # whose brain and voice run server-side with the key that never leaves.
    own_key = (BYOK_KEY_VAR.get() or "").strip()
    logger.error("voice token mint failed on every credential (%s) — %s",
                 (last_exc or Exception()).__class__.__name__,
                 "BYOK passthrough" if own_key else "browser wire off (turn mode owns the talk)")
    if own_key:
        return {
            "model": LIVE_MODEL,
            "setup": setup,
            "credential": {"value": own_key, "kind": "key"},
            "api_version": None,
            "expires_at": None,
        }
    return {
        "model": LIVE_MODEL,
        "setup": setup,
        "credential": {"value": "", "kind": "none"},
        "api_version": None,
        "expires_at": None,
        "browser_wire": False,
    }


# ---------------------------------------------------------------------------
# THE TOOL EXECUTION — deterministic, stateless, testable
# ---------------------------------------------------------------------------

def _clean_label(value: str) -> str:
    return " ".join(str(value or "").split())[:120]


def _clean_value(value: str) -> str:
    return " ".join(str(value or "").split())[:400]


def _merge_intakes(
    current: List[Dict[str, str]], label: str, value: str
) -> List[Dict[str, str]]:
    """Case-insensitive merge — an update replaces the value in place."""
    out = [
        {"label": str(i.get("label") or "").strip(), "value": str(i.get("value") or "").strip()}
        for i in (current or [])
        if str(i.get("label") or "").strip()
    ]
    hit = next((i for i in out if i["label"].lower() == label.lower()), None)
    if hit:
        hit["value"] = value
    else:
        out.append({"label": label, "value": value})
    return out[:MAX_INTAKES]


def _assemble_request(request_line: str, intakes: List[Dict[str, str]]) -> str:
    """The exact shape the compose pipeline has eaten since the first
    build: the request line + the answered facts as 'Label: value' rows."""
    clean = _clean_value(request_line)
    if not clean:
        raise VoiceError("The request line was empty — say what to build.")
    lines = [clean]
    for i in intakes:
        if i.get("label") and i.get("value"):
            lines.append(f"{i['label']}: {i['value']}")
    return "\n".join(lines[: 1 + MAX_INTAKES])


def execute_tool(
    name: str,
    args: Dict[str, Any],
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
) -> Dict[str, Any]:
    """One tool call -> its response dict (rides back into sendToolResponse)
    plus the state updates the browser applies locally.

    note_intake          -> {ok, noted, intakes, remaining}
    make_document_request -> {ok, ready, request_text, intakes}
    hear_transcript      -> {ok, heard} (wire 2's transcript tool)

    The panel answers get mapped onto the pending questions' exact labels —
    the request line that lands in the chat reads like the typed answer
    cards always produced."""
    clean_name = str(name or "").strip()
    clean_args = args if isinstance(args, dict) else {}

    if clean_name == "hear_transcript":
        heard = _clean_value(str(clean_args.get("transcript") or ""))
        if not heard:
            return {"ok": False, "error": "the transcript was empty"}
        return {"ok": True, "heard": heard[:600]}

    if clean_name == "note_intake":
        label = _clean_label(str(clean_args.get("label") or ""))
        value = _clean_value(str(clean_args.get("value") or ""))
        if not label or not value:
            return {"ok": False, "error": "label and value are both required"}
        merged = _merge_intakes(intakes or [], label, value)
        pending = {str(q.get("label") or "").strip().lower()
                   for q in (panel or []) if str(q.get("label") or "").strip()}
        remaining = [p for p in pending if p not in {i["label"].lower() for i in merged}]
        return {
            "ok": True,
            "noted": True,
            "label": label,
            "value": value,
            "intakes": merged,
            "remaining": len(remaining),
        }

    if clean_name == "make_document_request":
        request_line = _clean_value(str(clean_args.get("request_line") or ""))
        merged = list(intakes or [])
        request_text = _assemble_request(request_line, merged)
        return {
            "ok": True,
            "ready": True,
            "request_text": request_text[:GOLO_MAX_SPOKEN_CHARS + 4_000],
            "intakes": merged,
        }

    return {"ok": False, "error": f"unknown tool {clean_name}"}


def _history_block(history: Optional[List[Dict[str, Any]]]) -> str:
    """The recent conversation, woven WHERE THE MODEL CAN READ IT (#63).

    The old turn built this block and then only echoed it back as a
    response note — the brain itself never saw it, so in the turn mode
    (the DEFAULT brain for every teacher Google's region wall refuses)
    Golu had total amnesia turn-to-turn."""
    turns = []
    for m in (history or [])[-8:]:
        if not isinstance(m, dict):
            continue
        who = "TEACHER" if m.get("role") == "teacher" else "GOLO"
        body = str(m.get("text") or "").strip()
        if body:
            turns.append(f"{who}: {body}")
    if not turns:
        return ""
    return (
        "RECENT CONVERSATION (for continuity only — never repeat it aloud, "
        "never re-answer it, just carry it):\n" + "\n".join(turns)
    )


def warm_voice_runtime() -> Dict[str, Any]:
    """The /health probe's voice facts (no network — pure config truth)."""
    return {
        "engine": "gemini-live",
        "model": LIVE_MODEL,
        "turn_model": COMPOSER_MODEL,
        "tts_model": TTS_MODEL,
        "golo_voice": GOLO_VOICE,
        # THE HONEST WORD (#63): "off" was a lie — the legal no-thinking
        # floor on 3.x models is thinkingLevel "low"; say exactly that.
        "thinking": "low (the 3.x no-thinking floor)",
        "tools": [t["name"] for t in VOICE_TOOL_DECLARATIONS],
        "turn_tools": [t["name"] for t in VOICE_TOOL_DECLARATIONS] + [TURN_HEARD_TOOL["name"]],
        "token_uses": TOKEN_USES,
        "token_expiry_minutes": TOKEN_EXPIRY_MINUTES,
    }


# ---------------------------------------------------------------------------
# WIRE 2 — THE ONE-CALL TURN (the geo-honest fallback).
#
# The browser-direct Live WebSocket is refused by Google in a band of
# regions ("User location is not supported for the API use", WS close
# 1007 — caught live in the #62 browser walkthrough), and the platform
# cannot hold a server-side socket (Vercel buffers request bodies — the
# #62 probe proved it: chunks sent over 2.1s, the first response byte at
# 2.85s, only after the body closed). So for the teachers Google refuses,
# the conversation rides ONE buffered REST turn per VAD-detected
# utterance:
#
#   utterance WAV (one POST body) -> ONE generateContent call that hears
#   the audio AND carries the same two document tools -> the tool calls
#   execute right here (no client round trip) -> the reply text is spoken
#   by the proven TTS engine and comes back INLINE in the same response.
#
# The old relay needed three sequential round-trips per turn; the turn
# needs TWO internal calls and ONE request. Same function-calling law,
# same session facts, same honest states — one fewer hop, and the mic
# graph and the session state never tear down when a browser wire
# geo-refuses: the engine falls back IN PLACE.
# ---------------------------------------------------------------------------

# The audio-in brain — the same cheap, proven chat model the pipeline
# rides (it hears audio via generateContent; the #54/#60 probes carried
# real Urdu WAVs through it on prod). COMPOSER_MODEL / _candidate_keys /
# CALL_TIMEOUT_MS ride the module's top imports.

# The proven TTS block (#56): the pool is several keys shared by every
# worker, but voice hammers only ONE at a time — rotate on failure, and
# pin the first TTS model name that returns audio (preview names retire
# without warning).
TTS_MODEL = "gemini-2.5-flash-preview-tts"
TTS_MODEL_CANDIDATES = (
    TTS_MODEL,
    "gemini-2.5-flash-tts",
    "gemini-2.5-pro-preview-tts",
    "gemini-2.5-pro-tts",
)
_live_tts_model: Optional[str] = None
TTS_SAMPLE_RATE = 24_000  # the API's fixed PCM rate
TTS_MAX_CHARS = 400  # one spoken turn, never a whole paper
_TTS_CACHE: Dict[Tuple[str, str], Tuple[bytes, float]] = {}
_TTS_CACHE_MAX = 64
_TTS_CACHE_TTL = 6 * 60 * 60

_ALLOWED_AUDIO_MIMES = {
    "audio/webm": "audio/webm",
    "video/webm": "audio/webm",
    "audio/mp4": "audio/mp4",
    "video/mp4": "video/mp4",
    "audio/ogg": "audio/ogg",
    "audio/mpeg": "audio/mpeg",
    "audio/wav": "audio/wav",
    "audio/x-wav": "audio/wav",
    "audio/x-m4a": "audio/mp4",
    "audio/aac": "audio/mp4",
}
_MAX_DECODED_AUDIO_BYTES = 8 * 1024 * 1024  # ~45s of opus, comfortably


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
    """MALE and deep (the mandate: Golu is a he), direct and warm."""
    if language == "urdu":
        return (
            "Speak in a deep, resonant MALE voice — a confident senior "
            "Pakistani school teacher — natural, unhurried Urdu, clear "
            f"diction, warm but commanding: {text}"
        )
    if language == "sindhi":
        return (
            "Speak in a deep, resonant MALE voice — a confident senior "
            f"Sindhi school teacher — natural, unhurried Sindhi: {text}"
        )
    if language == "roman-urdu":
        return (
            "Read this in a deep, resonant MALE voice like a confident "
            "senior teacher — it is Urdu written in Latin letters; speak it "
            f"as natural conversational Urdu-English mix: {text}"
        )
    return (
        "Speak in a deep, resonant MALE voice, like a confident senior "
        f"school teacher, unhurried and commanding: {text}"
    )


def synthesize_speech(text: str, language: str = "urdu") -> bytes:
    """One spoken line as WAV bytes. Cache-first; engine hiccups raise
    VoiceError (router -> 503)."""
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
                    voice_name=GOLO_VOICE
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
                inline = None
                try:
                    cand = (response.candidates or [])[0]
                    part = (cand.content.parts or [])[0]
                    inline = part.inline_data
                except (AttributeError, IndexError, TypeError):
                    inline = None
                pcm = getattr(inline, "data", None) if inline is not None else None
                if not pcm:
                    # #63: an empty response (a quota, a refusal, a hiccup)
                    # is a ROTATION signal, not a verdict — the old code
                    # raised straight through and one bad candidate killed
                    # a turn the next key would have spoken.
                    raise RuntimeError("no audio in the voice engine's reply")
                _live_tts_model = model  # this name is alive — pin it
                wav = _pcm_to_wav(bytes(pcm))
                if len(_TTS_CACHE) >= _TTS_CACHE_MAX:
                    oldest = min(_TTS_CACHE.items(), key=lambda kv: kv[1][1])[0]
                    _TTS_CACHE.pop(oldest, None)
                _TTS_CACHE[cache_key] = (wav, now)
                return wav
            except Exception as exc:  # noqa: BLE001 — the NEXT candidate
                last_exc = exc
                continue
    raise VoiceError(
        f"Golu ki awaaz engine tak nahi pahunch rahi ({(last_exc or Exception()).__class__.__name__}) — thori dair baad try karein."
    ) from last_exc


def decode_audio_data_url(data_url: str) -> Tuple[bytes, str]:
    """Validate + decode a `data:audio/...;base64,...` URL into (bytes, mime).
    Input problems stay ValueError (router -> friendly 422)."""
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


# The spoken confirmations for tool-only turns — deterministic, in the
# teacher's language, never a second model call.
_TURN_CONFIRMATIONS = {
    "urdu": ("نوٹ کر لیا۔", "بن رہی ہے — ٹھہرے بغیر بات جاری رکھیں۔"),
    "sindhi": ("نوٽ ڪري ورتايو.", "ٺاهي رهيا آهيون — ڳالھ هلندڙ رکو."),
    "roman-urdu": ("Note ho gaya.", "Ban rahi hai — baat jari rakhein."),
    "english": ("Noted.", "Building it — keep talking."),
}
_TURN_NOTHING = {
    "urdu": "معاف کیجیے — کچھ سمجھ نہیں آیا۔ ذرا صاف بولیں۔",
    "sindhi": "معاف ڪجو — ڪجهه سمجهه ۾ نه آيو. ٿورو صاف ٻوليو.",
    "roman-urdu": "Maaf kijiye — kuch samajh nahi aaya. Thora saaf bolein.",
    "english": "Sorry — I didn't catch that. Please say it a bit clearer.",
}


def converse_turn(
    audio_data_url: str,
    language: str = "english",
    session_title: Optional[str] = None,
    paper_language: Optional[str] = None,
    panel: Optional[List[Dict[str, Any]]] = None,
    intakes: Optional[List[Dict[str, str]]] = None,
    history: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """One VAD turn -> {reply, audio_wav_b64, intakes, ready, request_text}.

    ONE brain call: the utterance rides in as an audio Part, the session
    facts + the two document tools ride in the config. Any function calls
    execute RIGHT HERE (execute_tool — no client round trip). The reply
    (the model's words, or the deterministic tool confirmation) is spoken
    by the TTS engine and returned inline as base64 WAV."""
    audio, mime = decode_audio_data_url(audio_data_url)

    _genai, types = _ensure_sdk()
    lang = language if language in ("urdu", "sindhi", "english", "roman-urdu") else "english"
    confirm_no, confirm_ready = _TURN_CONFIRMATIONS.get(lang, _TURN_CONFIRMATIONS["english"])

    # THE MEMORY LAW (#63): the recent turns ride INTO the brain call —
    # the old code built this block and then never sent it (amnesia).
    history_block = _history_block(history)

    contents = [
        types.Part.from_bytes(data=audio, mime_type=mime),
        types.Part.from_text(
            text=(
                "This is ONE utterance the teacher just SPOKE. Answer as "
                "Golu in one to three spoken sentences (no lists, no "
                "markdown). BUT FIRST, before your words: call "
                "hear_transcript ONCE with the exact words you heard, then "
                "EVERY fact in the utterance that answers a pending "
                "question or defines the document (class, subject, topic, "
                "language, marks, counts...) MUST be recorded — call "
                "note_intake once per fact, using the pending question's "
                "exact label and one of its options when one matches. When "
                "ALL pending questions are now answered, ALSO call "
                "make_document_request with one short request line a "
                "document engine can act on. Never re-ask anything already "
                "answered. "
                + (history_block + " " if history_block else "")
                + _intakes_block(intakes or [])
            )
        ),
    ]
    config = types.GenerateContentConfig(
        temperature=0.5,
        # #63: the thinking-at-the-floor tokens SPEND this budget on 3.x —
        # 320 squeezed the tool args and the reply into scraps (empty and
        # truncated replies). 1024 fits the whole turn.
        max_output_tokens=TURN_MAX_OUTPUT_TOKENS,
        # THE NO-THINKING LAW + the compatibility law: legacy (2.5) models
        # speak budgets (0 = off), current 3.x models speak LEVELS — a
        # budget on a 3.x model is a 400 (caught live on prod, #62). The
        # realtime conversation rides the floor: level "low".
        thinking_config=(
            types.ThinkingConfig(thinking_budget=0, include_thoughts=False)
            if COMPOSER_MODEL.startswith("gemini-2.5")
            else types.ThinkingConfig(thinking_level="low", include_thoughts=False)
        ),
        system_instruction=build_system_prompt(
            language=language,
            session_title=session_title,
            paper_language=paper_language,
            panel=panel,
            intakes=intakes,
        ),
        tools=[types.Tool(
            function_declarations=VOICE_TOOL_DECLARATIONS + [TURN_HEARD_TOOL]
        )],
    )

    last_exc: Optional[Exception] = None
    for key in _candidate_keys():
        try:
            client = _get_or_build_client(key, CALL_TIMEOUT_MS)
            response = client.models.generate_content(
                model=COMPOSER_MODEL, contents=contents, config=config
            )
            cand = (getattr(response, "candidates", None) or [None])[0]
            parts = (getattr(getattr(cand, "content", None), "parts", None) or [])
            text_out = (getattr(response, "text", "") or "").strip().strip('"')[:GOLO_MAX_SPOKEN_CHARS]

            # THE FUNCTION-CALLING LAW, executed server-side: the merge and
            # the request assembly are the same deterministic powers the
            # Live session's tool endpoint serves. hear_transcript's words
            # ride out as the turn's `heard` — the teacher's own words on
            # screen (the wire-1 input transcription, rebuilt for wire 2).
            merged: List[Dict[str, str]] = list(intakes or [])
            ready = False
            request_text: Optional[str] = None
            heard: Optional[str] = None
            for part in parts:
                fc = getattr(part, "function_call", None)
                if fc is None:
                    continue
                args = getattr(fc, "args", None) or {}
                name = str(getattr(fc, "name", "") or "")
                result = execute_tool(name, dict(args), panel=panel, intakes=merged)
                if result.get("heard"):
                    heard = result["heard"]
                if result.get("intakes") is not None and name != "hear_transcript":
                    merged = result["intakes"]
                if result.get("ready") and result.get("request_text"):
                    ready = True
                    request_text = result["request_text"]

            if ready and request_text:
                reply = text_out or confirm_ready
            elif not text_out and any(getattr(p, "function_call", None) for p in parts):
                reply = confirm_no
            elif not text_out:
                raise VoiceError(_TURN_NOTHING.get(lang, _TURN_NOTHING["english"]))
            else:
                reply = text_out

            # THE VOICE — one TTS call, inline in the same response.
            wav = synthesize_speech(reply, lang)
            return {
                "reply": reply,
                "audio_wav_b64": base64.b64encode(wav).decode("ascii"),
                "heard": heard,
                "intakes": merged,
                "ready": ready,
                "request_text": request_text,
            }
        except VoiceError:
            raise
        except Exception as exc:  # noqa: BLE001 — the NEXT credential
            last_exc = exc
            continue
    raise VoiceError(
        f"Golu ka dimagh unreachable hai ({(last_exc or Exception()).__class__.__name__})."
    ) from last_exc
