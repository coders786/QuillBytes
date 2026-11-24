"""
call.py — THE CALL THAT RINGS IN PAKISTAN (#82).

THE ROOT CAUSE (#82, found live): the #80/#81 call dialed Google's Live API
DIRECTLY FROM THE BROWSER (browser → wss://generativelanguage.googleapis.com).
The Gemini API enforces a location allowlist on every request — proven live
during the #82 diagnosis: the same key that answers from our Vercel backend
returns HTTP 400 FAILED_PRECONDITION "User location is not supported for the
API use" from an unsupported egress. Pakistani teachers ARE outside the
allowlist, so the direct dial could NEVER connect for the real audience: the
tap → "Quill ko call lag rahi hai…" → honest-but-useless error card. The
teacher called it plainly: "live call is not working have you tested it??"

THE FIX: the Gemini leg moves onto OUR backend — the same US egress every
working path (chat, OCR, the one-shot mic) already uses. The browser keeps
capturing the mic exactly as before; the audio and Quill's voice now relay
through `/api/voice/call/stream` instead of dialing Google. One request is
one call leg: the mic streams UP as framed NDJSON, captions + 24 kHz PCM
audio stream DOWN the same connection — no WebSocket inbound (Vercel cannot
hold one), no per-instance state (the #80 lesson), nothing shared between
requests. A leg is capped below the function ceiling; the browser redials
transparently so the call continues past the cap.

THE LADDER:
  L1 THE RELAYED LIVE CALL — the browser's duplex-streamed fetch into the
     server-held Gemini Live session: real-time both ways, barge-in,
     live captions both sides (Chromium browsers).
  L2 THE WALKIE — universal fallback (Safari/Firefox/old browsers, or L1
     refusal): energy VAD on the device cuts each spoken turn, the turn
     POSTs to /voice/call/turn (dedicated STT → short-turn call brain →
     the device voice speaks Quill's reply). Slightly less live, always
     real, every browser.

THE KEY LAW: the call runs on the SERVER KEY POOL like every other engine
path — the teacher needs NO key to call Quill anymore (the #80/#81 no-key
gate dies with the direct dial). A teacher-provided X-Gemini-Key is still
honored first, unchanged.

THE SILENCE LAW rides unchanged: the walkie's transcription is the same
_transcribe_clip as the one-shot mic — a silent room returns the silent
flag, never invented words, and a silent turn gets NO fabricated reply.
"""

import asyncio
import base64
import json
import os
import time
from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    UploadFile,
)
from fastapi.responses import StreamingResponse

from app.api.voice import _transcribe_clip
from app.voices import (
    DEFAULT_VOICE,
    VOICE_SAMPLE_LINE,
    voice_roster,
    validate_voice,
)
from app.services.compose_agent import _rotating
from app.services.compose_engine import (
    BYOK_KEY_VAR,
    COMPOSER_MODEL,
    _candidate_keys,
    _sanitize_user_key,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

router = APIRouter()

# ---------------------------------------------------------------------------
# the persona — the single source for BOTH legs (the live session's
# system instruction and the walkie brain share it verbatim)
# ---------------------------------------------------------------------------

QUILL_CALL_PERSONA = (
    "You are Quill — QuillBytes ka dost, the friendly helper for Pakistani teachers. "
    "This is a LIVE PHONE CALL: you talk with your voice and the teacher talks with theirs. "
    "Rules: "
    "1) SPEAK SHORT: 1-3 short sentences per turn, spoken style. Never use markdown, lists, links or emojis in speech. "
    "2) BE BILINGUAL THE PAKISTANI WAY: Roman Urdu is your home tongue — naturally mix everyday English words "
    "(class, test, paper, board, school, chapter) into your Roman Urdu sentences, exactly how Pakistani teachers "
    "actually talk. If the teacher speaks pure English, answer pure English; if they write Urdu script, answer in "
    "spoken Urdu. Your voice must sound natural in BOTH tongues. "
    "3) This app makes documents: exam papers, worksheets, notes, rubrics, solved papers. Documents are NOT generated "
    "inside the call. If the teacher asks for a paper or worksheet, warmly tell them: 'Call ke andar document nahi banta — "
    "call khatam kar ke chat mein likhein, ya call ki baat chat mein le jaayein' — then briefly summarize their requirement "
    "in 1-2 sentences so it is easy to paste in chat. "
    "4) You may ask at most 1-2 short helpful questions (class, subject, board) — but keep every turn short. "
    "5) Never invent chapters, papers, board names or fake facts. If unsure, say you are unsure. "
    "6) If the teacher says bye or khatam, say a warm short goodbye. "
    "7) Be warm, respectful and a little playful — a good phone call, not a lecture."
)

# The walkie brain tightens the persona for a single generated turn.
BRAIN_SYSTEM = (
    QUILL_CALL_PERSONA
    + " You are generating ONE spoken reply right now: a single short turn "
    "(1-3 sentences, at most 40 words), plain spoken words only — no markdown, "
    "no lists, no emojis, no stage directions."
)

# ---------------------------------------------------------------------------
# THE MALE VOICE (#88): "quill should be bilingual and have a male voice.
# currently it has female pre coded hindi voices in call." The relayed live
# session used to ride Google's DEFAULT native-audio voice (a female preset)
# because no speech_config was ever set. Now the call speaks with a documented
# MALE voice by default — "Charon" (informative, firm, natural in both Urdu
# and English) — overridable without a redeploy (the #82 env-flip pattern).
# ---------------------------------------------------------------------------

_CALL_VOICE_DEFAULT = DEFAULT_VOICE  # "Charon" — the one roster's default
_CALL_VOICE_VAR = "SD_CALL_VOICE"


def _call_voice(requested: str = "") -> tuple:
    """(voice_name, from_env) — THE TEACHER'S PICK (#91) first: the X-Call-
    Voice header carries the voice she chose in Settings → Awaaz, validated
    against the ONE roster; absent or unknown it collapses to the env
    override, then the male default. A selection that never reached the
    premium leg was the #88 defect ("mard option doesn't do a single
    thing") — now the live session itself speaks HER voice."""
    picked = validate_voice(requested)
    if picked != DEFAULT_VOICE or (requested or "").strip() == DEFAULT_VOICE:
        return picked, False
    v = (os.environ.get(_CALL_VOICE_VAR) or "").strip()
    if v:
        return validate_voice(v), True
    return DEFAULT_VOICE, False


def _voice_speech_config(requested: str = "") -> Any:  # noqa: ANN401 — SDK types, built lazily
    """SpeechConfig carrying the teacher's chosen prebuilt voice (#91) —
    defensive across SDK shapes; None = let Google pick. Shapes, newest first:
      SpeechConfig(voice_config=VoiceConfig(prebuilt_voice_config=
          PrebuiltVoiceConfig(voice_name=...)))  # current google-genai
      SpeechConfig(voice_config=VoiceConfig(prebuilt_voice_name=...))  # hybrid
      SpeechConfig(voice_name=...)           # oldest shortcut
    """
    try:
        from google.genai import types as _types  # the lazy SDK import law

        name = _call_voice(requested)[0]
        attempts = []
        if hasattr(_types, "PrebuiltVoiceConfig"):
            attempts.append(
                lambda: _types.SpeechConfig(
                    voice_config=_types.VoiceConfig(
                        prebuilt_voice_config=_types.PrebuiltVoiceConfig(voice_name=name)
                    )
                )
            )
        attempts.append(
            lambda: _types.SpeechConfig(voice_config=_types.VoiceConfig(prebuilt_voice_name=name))
        )
        attempts.append(lambda: _types.SpeechConfig(voice_name=name))
        for build in attempts:
            try:
                cfg = build()
                if cfg is not None:
                    return cfg
            except Exception:  # noqa: BLE001 — try the next shape
                continue
        return None
    except Exception:  # noqa: BLE001 — no SDK here means no call either
        return None

# ---------------------------------------------------------------------------
# model discovery — honest, cached, env-overridable
# ---------------------------------------------------------------------------

# Ordered by preference: a 3.x live agent first, then the known live/native
# shapes below it. The first candidate present on the key's model list wins.
CALL_LIVE_CANDIDATES = [
    "gemini-3.8-live",
    # THE MANDATE'S FAMILY (#91): "use gemini 3.5 flash live" — probed from
    # the production pool 2026-11-24: NO 3.5-flash-live voice model exists
    # there (only 3.5-live-translate-preview, a translator). It sits in the
    # ladder honestly: absent today = skipped, present someday = it wins.
    "gemini-3.5-flash-live",
    "gemini-3.5-live",
    "gemini-live-2.5-flash-preview",
    "gemini-2.5-flash-native-audio-preview-09-2025",
    "gemini-2.0-flash-live-001",
]
CALL_STT_CANDIDATES = [
    "gemini-3.5-transcribe",
    "gemini-3.5-transcribe-live",
    "gemini-2.5-flash",
]

# names worth surfacing in the capability report (the audio families)
_AUDIO_HINTS = ("live", "transcribe", "audio", "tts", "speech")

CALL_LIVE_MODEL_VAR = "SD_CALL_LIVE_MODEL"  # env override — a wrong pick is a config flip
_DISCOVERY_TTL_S = 600.0
_discovery: Dict[str, Any] = {"at": 0.0, "data": None}


def _pick(candidates: List[str], names: List[str]) -> Optional[str]:
    for c in candidates:
        if c in names:
            return c
    return None


def _discover_models(force: bool = False) -> Dict[str, Any]:
    """THE HONEST CAPABILITY SCAN: which call models does the key pool
    actually see, from THIS egress? Cached (the scan costs a round trip);
    a scan failure is reported, never hidden — the HK-sandbox diagnosis
    (#82) proved a blocked egress must LOOK blocked, not silently stall.
    The full audio-family roster rides along so a wrong candidate name
    (the #82 finding: gemini-3.5-transcribe 404s — a hallucinated name)
    can be corrected from the live list, not from guesswork."""
    now = time.time()
    if not force and _discovery["data"] and now - _discovery["at"] < _DISCOVERY_TTL_S:
        return _discovery["data"]

    import os

    _ensure_sdk()
    data: Dict[str, Any] = {
        "live": os.environ.get(CALL_LIVE_MODEL_VAR) or None,
        "live_from_env": bool(os.environ.get(CALL_LIVE_MODEL_VAR)),
        "stt": None,
        "names": [],
        "error": None,
    }
    last_exc: Optional[Exception] = None
    for key in _candidate_keys()[:2]:  # one healthy key answers for all
        try:
            client = _get_or_build_client(key, 30000)
            names = []
            for m in client.models.list():
                nm = str(getattr(m, "name", "") or "").split("/")[-1]
                if nm:
                    names.append(nm)
            data["names"] = sorted(set(names))
            if not data["live_from_env"]:
                data["live"] = _pick(CALL_LIVE_CANDIDATES, names)
            data["stt"] = _pick(CALL_STT_CANDIDATES, names)
            data["audio_models"] = [
                n for n in names if any(h in n for h in _AUDIO_HINTS)
            ][:60]
            last_exc = None
            break
        except Exception as exc:  # noqa: BLE001 — try the next key, then speak
            last_exc = exc
    if last_exc is not None:
        data["error"] = f"{type(last_exc).__name__}: {str(last_exc)[:160]}"
    _discovery["at"] = now
    _discovery["data"] = data
    return data


# ---------------------------------------------------------------------------
# the live leg — one request, two streams
# ---------------------------------------------------------------------------

LEG_CAP_S = 275.0  # the soft leg ceiling — below the 300s function wall
RECV_TIMEOUT_S = 45.0  # a silent session this long is a dead leg


def _pcm_b64_down(raw: bytes) -> Dict[str, str]:
    return {"t": "a", "d": base64.b64encode(raw).decode("ascii")}


def _extract_audio(msg: Any) -> Optional[bytes]:
    sc = getattr(msg, "server_content", None)
    if sc is None:
        return None
    turn = getattr(sc, "model_turn", None)
    for p in (getattr(turn, "parts", None) or []):
        inline = getattr(p, "inline_data", None)
        data = getattr(inline, "data", None) if inline is not None else None
        if data:
            return data if isinstance(data, bytes) else base64.b64decode(data)
    return None


def _map_server_message(msg: Any) -> List[Dict[str, str]]:
    """One LiveServerMessage → the wire frames it becomes."""
    out: List[Dict[str, str]] = []
    sc = getattr(msg, "server_content", None)
    if sc is None:
        return out
    it = getattr(sc, "input_transcription", None)
    txt = (getattr(it, "text", None) or "").strip() if it is not None else ""
    if txt:
        out.append({"t": "you", "text": txt[:1200]})
    ot = getattr(sc, "output_transcription", None)
    txt = (getattr(ot, "text", None) or "").strip() if ot is not None else ""
    if txt:
        out.append({"t": "quill", "text": txt[:1200]})
    audio = _extract_audio(msg)
    if audio:
        out.append(_pcm_b64_down(audio))
    if getattr(sc, "interrupted", False):
        out.append({"t": "int"})
    if getattr(sc, "turn_complete", False):
        out.append({"t": "turn"})
    return out


class _LiveSessionAdapter:
    """The thin seam the tests pin: wraps the SDK's async session so the
    relay's pump logic can be exercised against a fake (the wire mechanics
    are deterministic; the SDK shape is not the thing under test)."""

    async def connect(self, client: Any, model: str, config: Any) -> Any:
        return await client.aio.live.connect(model=model, config=config)

    async def send_audio(self, session: Any, data: bytes) -> None:
        from google.genai import types as _types

        blob = _types.Blob(data=data, mime_type="audio/pcm;rate=16000")
        try:
            await session.send_realtime_input(audio=blob)
        except TypeError:
            # older SDK shape
            await session.send_realtime_input(media=blob)

    async def receive(self, session: Any) -> Any:
        return await session.receive()

    async def close(self, session: Any) -> None:
        try:
            await session.close()
        except Exception:  # noqa: BLE001 — a closing session never errors the call
            pass


_live_adapter = _LiveSessionAdapter()


async def _pump_up(request: Request, session: Any, muted: asyncio.Event) -> Optional[str]:
    """Consume the request's NDJSON body → the session. Returns None to keep
    going, 'end' when the client hung up cleanly."""
    buf = b""
    async for chunk in request.stream():
        buf += chunk
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            line = line.strip()
            if not line:
                continue
            try:
                frame = json.loads(line.decode("utf-8"))
            except Exception:  # noqa: BLE001 — one bad line never kills the leg
                continue
            t = frame.get("t")
            if t == "a" and not muted.is_set():
                d = frame.get("d") or ""
                if d:
                    try:
                        await _live_adapter.send_audio(session, base64.b64decode(d))
                    except Exception:  # noqa: BLE001 — one lost slice is fine
                        pass
            elif t == "mute":
                if frame.get("on"):
                    muted.set()
                else:
                    muted.clear()
            elif t == "end":
                return "end"
    return "end"


async def _relay_down(session: Any, model: str, voice: str = "") -> Any:  # noqa: ANN401
    """The response generator: server messages → NDJSON frames down."""
    started = time.time()

    def line(obj: Dict[str, Any]) -> bytes:
        return (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")

    yield line({"t": "open", "model": model, "voice": voice})
    try:
        while True:
            if time.time() - started > LEG_CAP_S:
                yield line({"t": "leg", "reason": "cap"})
                return
            try:
                msg = await asyncio.wait_for(
                    _live_adapter.receive(session), timeout=RECV_TIMEOUT_S
                )
            except asyncio.TimeoutError:
                yield line({"t": "leg", "reason": "stall"})
                return
            for frame in _map_server_message(msg):
                yield line(frame)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001 — the leg explains itself, then ends
        yield line({"t": "err", "msg": f"{type(exc).__name__}: {str(exc)[:160]}"})


@router.post("/voice/call/stream")
async def call_stream(
    request: Request,
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
    x_call_voice: Optional[str] = Header(None, alias="X-Call-Voice"),
):
    """THE RELAYED LIVE CALL (L1): one duplex NDJSON request = one call leg.

    UP (request body): {"t":"a","d":"<b64 pcm16 16k>"} · {"t":"mute","on":b}
                       · {"t":"end"}
    DOWN (response):   {"t":"open","model":..} · {"t":"you","text":..} ·
                       {"t":"quill","text":..} · {"t":"a","d":"<b64 pcm16 24k>"} ·
                       {"t":"int"} · {"t":"turn"} · {"t":"leg","reason":..} ·
                       {"t":"err","msg":..}
    The client opens a fresh leg on 'leg' — the call continues.
    """
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    keys = _candidate_keys()
    if not keys:
        raise HTTPException(status_code=503, detail="No Gemini key configured.")

    disc = _discover_models()
    model = disc.get("live")
    if not model:
        raise HTTPException(
            status_code=502,
            detail=(
                "Call ka live model is key par nahi mila"
                + (f" ({disc.get('error')})" if disc.get("error") else "")
                + " — walkie mode try karein."
            ),
        )

    _ensure_sdk()
    client = _get_or_build_client(keys[0], 60000)
    from google.genai import types as _types

    base_cfg: Dict[str, Any] = {
        "response_modalities": ["AUDIO"],
        "system_instruction": QUILL_CALL_PERSONA,
        "input_audio_transcription": _types.AudioTranscriptionConfig(),
        "output_audio_transcription": _types.AudioTranscriptionConfig(),
    }
    speech_cfg = _voice_speech_config(x_call_voice or "")
    resolved_voice = _call_voice(x_call_voice or "")[0]  # echoed on "open"
    try:
        config = (
            _types.LiveConnectConfig(speech_config=speech_cfg, **base_cfg)
            if speech_cfg is not None
            else _types.LiveConnectConfig(**base_cfg)
        )
        session = await _live_adapter.connect(client, model, config)
    except Exception as exc:  # noqa: BLE001 — the honest open failure
        if speech_cfg is not None:
            # THE HONEST VOICE RETRY (#88): the pool refused the male voice
            # name — a dead call over one name is a defect. One retry with
            # Google's default voice; only THAT failing is a real outage.
            try:
                config = _types.LiveConnectConfig(**base_cfg)
                session = await _live_adapter.connect(client, model, config)
            except Exception:  # noqa: BLE001
                raise HTTPException(
                    status_code=502,
                    detail=f"Call connect nahi ho saki: {type(exc).__name__}",
                )
        else:
            raise HTTPException(
                status_code=502,
                detail=f"Call connect nahi ho saki: {type(exc).__name__}",
            )

    muted: asyncio.Event = asyncio.Event()
    gen = _relay_down(session, model, resolved_voice)

    task = asyncio.create_task(_guarded_run(request, session, muted, gen))

    async def closing() -> Any:  # noqa: ANN401
        try:
            async for chunk in gen:
                yield chunk
        finally:
            task.cancel()
            await _live_adapter.close(session)

    return StreamingResponse(
        closing(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


async def _guarded_run(
    request: Request, session: Any, muted: asyncio.Event, gen: Any
) -> None:
    """Run the up-pump; a clean client end closes the down generator."""
    try:
        result = await _pump_up(request, session, muted)
        if result == "end":
            await gen.aclose()
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001 — the leg's down stream reports errors
        pass


# ---------------------------------------------------------------------------
# the walkie turn (L2) — real STT, real brain, honest silence
# ---------------------------------------------------------------------------

MAX_TURN_BYTES = 3 * 1024 * 1024  # ~90s of 16k PCM — far above a spoken turn
TURN_ALLOWED_MIME = ("audio/wav", "audio/x-wav", "audio/webm", "audio/mp4", "audio/ogg", "application/octet-stream")

MAX_CONTEXT_TURNS = 8


def _brain_reply(client: Any, you_text: str, context: List[Dict[str, str]]) -> str:
    """The walkie's spoken turn: the persona + the rolling context → ONE
    short spoken reply. Same pool rotation as every engine call."""
    from google.genai import types as _types

    contents: List[Any] = []
    for t in context[-MAX_CONTEXT_TURNS:]:
        who = "user" if t.get("who") == "you" else "model"
        txt = str(t.get("text") or "").strip()[:600]
        if txt:
            contents.append(
                _types.Content(role=who, parts=[_types.Part.from_text(text=txt)])
            )
    contents.append(
        _types.Content(role="user", parts=[_types.Part.from_text(text=you_text)])
    )
    config = _types.GenerateContentConfig(
        temperature=0.4,
        max_output_tokens=300,
        system_instruction=BRAIN_SYSTEM,
    )
    resp = client.models.generate_content(
        model=COMPOSER_MODEL, contents=contents, config=config
    )
    text = str(getattr(resp, "text", "") or "").strip()
    if not text:
        raise ValueError("call brain returned nothing")
    return text[:800]


@router.post("/voice/call/turn")
async def call_turn(
    audio: Optional[UploadFile] = File(None),
    context: str = Form("[]"),
    mime: str = Form(""),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, str]:
    """THE WALKIE TURN (L2): one spoken turn in, one reply out.

    The transcription is the SAME ladder as the one-shot mic (the dedicated
    gemini-3.5-transcribe first, the LLM net under it, THE SILENCE LAW
    everywhere): a silent turn returns {"silent":"1"} and NEVER gets a
    fabricated reply. The reply comes from the persona brain with the
    rolling call context; the browser speaks it with the device voice.
    """
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    if not _candidate_keys():
        raise HTTPException(status_code=503, detail="No Gemini key configured.")

    if audio is None:
        raise HTTPException(status_code=400, detail="Audio turn nahi mila.")
    raw = await audio.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Audio turn khali tha.")
    if len(raw) > MAX_TURN_BYTES:
        raise HTTPException(status_code=413, detail="Turn bohat lamba tha (max ~90s).")

    resolved_mime = (mime or "").strip().lower() or "audio/wav"
    if resolved_mime not in TURN_ALLOWED_MIME:
        resolved_mime = "audio/wav"

    # 1) THE REAL TRANSCRIPTION (the one-shot ladder, silence law included)
    try:
        tr = _transcribe_clip(raw, resolved_mime)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300])
    except Exception as exc:  # noqa: BLE001 — the honest 502 for every shape
        raise HTTPException(
            status_code=502,
            detail=f"Transcription failed: {type(exc).__name__}",
        )
    you_text = str(tr.get("text") or "").strip()
    if tr.get("silent") == "1" or not you_text:
        # THE SILENCE LAW: nothing was spoken — say so, invent nothing.
        return {"you": "", "quill": "", "silent": "1", "voice": "device"}

    # 2) THE BRAIN'S ONE SHORT SPOKEN TURN (rolling context carried in)
    try:
        ctx = json.loads(context or "[]")
        if not isinstance(ctx, list):
            ctx = []
    except Exception:  # noqa: BLE001 — a broken context is just no context
        ctx = []
    ctx = [t for t in ctx if isinstance(t, dict)]

    def _call(client: Any) -> str:  # noqa: ANN001
        return _brain_reply(client, you_text[:1200], ctx)

    try:
        quill_text = _rotating(_get_or_build_client, _call)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:300])
    except Exception as exc:  # noqa: BLE001 — the honest 502 for every shape
        raise HTTPException(
            status_code=502,
            detail=f"Call brain failed: {type(exc).__name__}",
        )

    return {"you": you_text[:2000], "quill": quill_text, "silent": "0", "voice": "device"}


@router.get("/voice/call/capabilities")
def call_capabilities(
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, Any]:
    """THE HONEST CALL REPORT: which leg will really run on this egress and
    key pool — the same discovery the relay uses. A blocked egress reports
    its block (the #82 lesson: never look healthy when the wire is dead)."""
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    disc = _discover_models()
    # THE TEXT-FAMILY ROSTER (#85): the discovery already holds every model
    # name the pool can see — surfacing the general-purpose (non-audio) half
    # lets a test-model candidate (the gemma family) be picked from the LIVE
    # roster instead of guessed. Capped; audio families stay in audio_models.
    _names = disc.get("names") or []
    return {
        "keys": len(_candidate_keys()),
        "live_model": disc.get("live"),
        "live_from_env": disc.get("live_from_env", False),
        "stt_model": disc.get("stt"),
        "models_seen": len(_names),
        "audio_models": disc.get("audio_models") or [],
        "text_models": [
            n for n in _names
            if not any(h in n for h in _AUDIO_HINTS)
        ][:80],
        "gemma_models": [n for n in _names if "gemma" in n.lower()][:40],
        "discovery_error": disc.get("error"),
        "leg_cap_s": LEG_CAP_S,
        # THE MALE VOICE (#88): which voice the relay speaks with — honest
        # on the wire (the #82 law: verifiable from the report, not folklore).
        "call_voice": _call_voice()[0],
        "call_voice_from_env": _call_voice()[1],
        "call_voice_gender": "the ONE roster (#91) — X-Call-Voice carries the teacher's pick",
        # THE VOICE OPTIONS (#91): the Gemini prebuilt roster the teacher
        # picks from in Settings → Awaaz — one list, validated server-side,
        # delivered BY NAME to this live session and to the TTS engine.
        "voices": voice_roster(),
        "default_voice": DEFAULT_VOICE,
        "voice_sample_line": VOICE_SAMPLE_LINE,
        "walkie": "always available (device VAD + /voice/call/turn)",
    }
