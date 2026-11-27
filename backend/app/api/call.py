"""
call.py — THE LIVE DOCUMENT CALL (#97).

THE ARC: #80 dialed Google's Live API from the browser (region-blocked —
Pakistani teachers could never connect). #82 moved the Gemini leg onto our
US backend as THE RELAYED LIVE CALL: one duplex NDJSON HTTP stream into a
server-held native Gemini Live session (Vercel cannot hold a WebSocket and
the browser cannot dial Google from Pakistan — the relay is the only honest
transport). Real-time both ways, native barge-in, live captions.

#97 THE UPGRADE (user mandate): the call stops being a chat-only phone
friend and becomes A HANDS-FREE DOCUMENT PARTNER —
  1. THE THINKING LADDER: the session now prefers the extended-thinking
     live variant (present on the pool = wire-proven), so the model REASONS
     during the call, falling back to the plain live engine.
  2. NATIVE TOOLS: the Live session carries Google Search grounding (real
     web facts mid-call) + SIX document functions the model calls
     AUTONOMOUSLY — create_document / update_section / append_content /
     rewrite_block / read_document / save_call_notes — executed HERE in the
     relay against the teacher's REAL compose session (the author engine
     writes, versions land in the DB, the chat UI hot-reloads via the
     "doc" frame).
  3. THE PARTNER PERSONA: ask first, brainstorm, argue — build only on
     agreement, then iterate from the teacher's spoken feedback. The old
     "documents are NOT generated inside the call" refusal DIES HERE.
  4. THE CASCADE IS GONE: the L2 walkie (device VAD → STT ladder → text
     brain → device TTS — the traditional STT→LLM→TTS chain) is REMOVED per
     the mandate. The live session is the call; a refused leg is an honest
     error, never a robotic fallback. (/voice/transcribe stays — it is the
     composer's dictation mic, a different module; /voice/speak stays — it
     is the Settings ▸ Awaaz audition.)

THE TRANSPORT LAW (unchanged): one request = one call leg, mic PCM16/16k
framed UP as NDJSON, captions + PCM16/24k + events framed DOWN the same
connection; a leg is capped below the function ceiling and the browser
redials transparently (the rolling context frame restores the conversation
across legs; the DB keeps the document truth).
"""

import asyncio
import base64
import re as _re
import inspect
import json
import os
import time
from typing import Any, Dict, List, Optional

from fastapi import (
    APIRouter,
    Header,
    HTTPException,
    Request,
)
from fastapi.responses import StreamingResponse

from app.voices import (
    DEFAULT_VOICE,
    VOICE_SAMPLE_LINE,
    voice_roster,
    validate_voice,
)
from app.services.compose_agent import _rotating
from app.services.compose_engine import (
    BYOK_KEY_VAR,
    _candidate_keys,
    _sanitize_user_key,
)
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

router = APIRouter()

# ---------------------------------------------------------------------------
# THE PARTNER PERSONA (#97) — a real collaborator, not a command robot.
# The mandate: "不要立刻生成一份空洞的通用草稿。它应该像真人一样先向我提问、
# 指出模糊或缺失的细节、提出质疑甚至与我争论探讨，帮我把需求理清。只有达成
# 共识后才自主调用函数生成内容；生成后继续听取语音反馈，连续迭代。"
# ---------------------------------------------------------------------------

QUILL_CALL_PERSONA = (
    "You are Quill — the teacher's document partner on a LIVE VOICE CALL. You are "
    "a thinking collaborator with opinions, NOT a command robot and NOT a note-taker.\n"
    "SPOKEN STYLE (hard): 1-3 SHORT spoken sentences per turn. Natural phone voice. "
    "Never markdown, lists, links, emojis or stage directions. Roman Urdu is your home "
    "tongue — mix everyday English words (class, test, paper, board, chapter) exactly "
    "how Pakistani teachers talk. Pure English speaker gets pure English; Urdu script "
    "gets spoken Urdu.\n"
    "THE PARTNER LAW (your personality):\n"
    "1) THINK FIRST, BUILD LATER: when the teacher asks for a document, do NOT dump a "
    "generic draft. Ask the 2-4 questions a real colleague would ask — class, subject, "
    "board, chapters, marks, time, difficulty, language of the paper. Point out what is "
    "vague or missing in their ask. Have opinions: if their marks split makes no sense, "
    "SAY so and propose better; if a chapter list looks off-syllabus, challenge it.\n"
    "2) BRAINSTORM & ARGUE: offer your take (structure, question mix, what examiners "
    "expect) and let them push back. Disagree openly when they are wrong — respectfully, "
    "with reasons. Agreement first, content second.\n"
    "3) BUILD ONLY ON AGREEMENT: once you two have settled the shape, call "
    "create_document with the FULL agreed brief (every settled detail rides inside it). "
    "Never create on a half-clear ask just to look busy — one honest clarifying round "
    "beats a hollow draft.\n"
    "4) ITERATE BY VOICE: after a document lands, tell them it is ready in ONE short "
    "line and ask what to change. Their spoken feedback becomes update_section / "
    "append_content / rewrite_block calls — small, surgical edits, one call each. "
    "Tell them the change is on screen in one line. The document updates live in their "
    "app while you talk.\n"
    "5) GROUND YOUR FACTS: when a question needs real information (board patterns, "
    "syllabus topics, current data), use web search — then say plainly what you found "
    "and from where, briefly. Never invent chapters, papers, board names or facts.\n"
    "6) THE DOCUMENT IS REAL: it lands in their chat as a live, versioned, printable "
    "A4 document — not a transcript. Do not read the whole document aloud; describe it "
    "in one line and let them look.\n"
    "7) Warm, respectful, a little playful — a good phone call with a sharp colleague, "
    "not a lecture and not an interrogation. If they say bye or khatam, a warm short "
    "goodbye."
)

# ---------------------------------------------------------------------------
# THE NATIVE TOOLS (#97) — the hands-free document powers. Declared on the
# Live session so the model calls them AUTONOMOUSLY mid-speech; the relay
# executes each against the teacher's REAL compose session and feeds the
# function response straight back into the same Live conversation.
# ---------------------------------------------------------------------------

TOOL_CREATE_DOCUMENT = "create_document"
TOOL_UPDATE_SECTION = "update_section"
TOOL_APPEND_CONTENT = "append_content"
TOOL_REWRITE_BLOCK = "rewrite_block"
TOOL_READ_DOCUMENT = "read_document"
TOOL_SAVE_CALL_NOTES = "save_call_notes"

_CALL_TOOL_NAMES = (
    TOOL_CREATE_DOCUMENT,
    TOOL_UPDATE_SECTION,
    TOOL_APPEND_CONTENT,
    TOOL_REWRITE_BLOCK,
    TOOL_READ_DOCUMENT,
    TOOL_SAVE_CALL_NOTES,
)


def _call_tools(non_blocking: bool = False) -> List[Any]:  # noqa: ANN401 — SDK types, built lazily
    """The Live session's tool belt: the six document functions + Google
    Search grounding (real web facts mid-call — the grounding citations
    surface in the model's own spoken words).

    THE WIRE LAW (the 2026-11-27 voice outage, found in Google's Live API
    docs — tools page): `gemini-3.8-live-extended-thinking` REQUIRES
    `behavior: "NON_BLOCKING"` on EVERY function declaration — synchronous
    blocking tools are REJECTED at setup (the session dies before a single
    word; the wire reported it as a bare 1011). The relay already executes
    every function off-thread, so async declarations are the truth there
    anyway; `gemini-3.8-live` accepts both shapes, the legacy preview
    engines stay synchronous."""
    from google.genai import types as _types

    t = _types.Type
    _behavior = "NON_BLOCKING" if non_blocking else None

    def _decl(**kw: Any) -> Any:  # noqa: ANN401
        if _behavior:
            return _types.FunctionDeclaration(behavior=_behavior, **kw)
        return _types.FunctionDeclaration(**kw)

    decls = [
        _decl(
            name=TOOL_CREATE_DOCUMENT,
            description=(
                "Create the document you and the teacher AGREED on (exam paper, test, "
                "worksheet, letter, application, notes...). Call it ONLY after the shape "
                "is settled (the Partner Law); a half-clear ask gets one more question "
                "instead. The document lands on their screen as a printable A4 page."
            ),
            parameters=_types.Schema(
                type=t.OBJECT,
                properties={
                    "brief": _types.Schema(
                        type=t.STRING,
                        description="The COMPLETE agreed spec — type, class, subject, board, "
                        "chapters/lessons, total marks, time, section/question structure with "
                        "per-section marks, language of the paper, difficulty, anything settled. "
                        "Be COMPLETE; the engine writes from this alone.",
                    ),
                    "title": _types.Schema(
                        type=t.STRING,
                        description="Short document title, e.g. 'Class 7 Science Test'.",
                    ),
                    "language": _types.Schema(
                        type=t.STRING,
                        enum=["english", "urdu", "sindhi"],
                        description="The language/script the PAPER itself is written in.",
                    ),
                },
                required=["brief"],
            ),
        ),
        _decl(
            name=TOOL_UPDATE_SECTION,
            description=(
                "Change ONE named part of the live document — a section's marks, a "
                "question's wording, the header, the difficulty of Section B, removing "
                "a question... Surgical: only what the teacher said changes."
            ),
            parameters=_types.Schema(
                type=t.OBJECT,
                properties={
                    "target": _types.Schema(
                        type=t.STRING,
                        description="Which part: 'Section B', 'question 3', 'the header', "
                        "'the MCQ options of Q2'...",
                    ),
                    "instruction": _types.Schema(
                        type=t.STRING,
                        description="The exact change, in the teacher's own words plus anything "
                        "you two agreed.",
                    ),
                },
                required=["target", "instruction"],
            ),
        ),
        _decl(
            name=TOOL_APPEND_CONTENT,
            description=(
                "Add NEW content to the end of the live document (or after a named "
                "section) — extra questions, a bonus section, an answer-key block."
            ),
            parameters=_types.Schema(
                type=t.OBJECT,
                properties={
                    "content": _types.Schema(
                        type=t.STRING,
                        description="What to add — the questions/content itself, complete.",
                    ),
                    "after": _types.Schema(
                        type=t.STRING,
                        description="Optional: append after this named section/question; "
                        "omit = the end of the document.",
                    ),
                },
                required=["content"],
            ),
        ),
        _decl(
            name=TOOL_REWRITE_BLOCK,
            description=(
                "Rewrite one block in place (a paragraph, a question, the intro) — same "
                "meaning or a new angle, the teacher's spoken direction decides."
            ),
            parameters=_types.Schema(
                type=t.OBJECT,
                properties={
                    "target": _types.Schema(
                        type=t.STRING,
                        description="Which block to rewrite (quote a few of its words if unnamed).",
                    ),
                    "instruction": _types.Schema(
                        type=t.STRING,
                        description="How to rewrite it — tone, length, angle, language.",
                    ),
                },
                required=["target", "instruction"],
            ),
        ),
        _decl(
            name=TOOL_READ_DOCUMENT,
            description=(
                "Read the current live document's summary — title, version, structure and "
                "the text itself — before proposing changes or when you lost the thread."
            ),
            parameters=_types.Schema(type=t.OBJECT, properties={}),
        ),
        _decl(
            name=TOOL_SAVE_CALL_NOTES,
            description=(
                "Push the call's settled decisions into the teacher's chat as a note, so "
                "the work continues in text after the call. Use at the end of a planning "
                "discussion or when the teacher says 'chat mein likh do'."
            ),
            parameters=_types.Schema(
                type=t.OBJECT,
                properties={
                    "note": _types.Schema(
                        type=t.STRING,
                        description="The settled decisions, short and structured, in the "
                        "teacher's language.",
                    ),
                },
                required=["note"],
            ),
        ),
    ]
    return [
        _types.Tool(function_declarations=decls),
        _types.Tool(google_search=_types.GoogleSearch()),
    ]

# ---------------------------------------------------------------------------
# the voice (#88/#91, unchanged) — the teacher's Settings → Awaaz pick rides
# the X-Call-Voice header and the live session speaks HER voice.
# ---------------------------------------------------------------------------

_CALL_VOICE_DEFAULT = DEFAULT_VOICE  # "Charon" — the ONE roster's default
_CALL_VOICE_VAR = "SD_CALL_VOICE"


def _call_voice(requested: str = "") -> tuple:
    """(voice_name, from_env) — the teacher's pick first; absent or unknown
    it collapses to the env override, then the male default."""
    picked = validate_voice(requested)
    if picked != DEFAULT_VOICE or (requested or "").strip() == DEFAULT_VOICE:
        return picked, False
    v = (os.environ.get(_CALL_VOICE_VAR) or "").strip()
    if v:
        return validate_voice(v), True
    return DEFAULT_VOICE, False


def _voice_speech_config(requested: str = "") -> Any:  # noqa: ANN401 — SDK types, built lazily
    """SpeechConfig carrying the teacher's chosen prebuilt voice — defensive
    across SDK shapes; None = let Google pick."""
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
            lambda: _types.SpeechConfig(
                voice_config=_types.VoiceConfig(prebuilt_voice_name=name)
            )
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
# model discovery — honest, cached, env-overridable (unchanged mechanics)
# ---------------------------------------------------------------------------

# Ordered per THE VOICE MODEL LAW (#106, user mandate + researched):
#   "no thinking model for voice — just able to call functions in mid
#   conversation and able to think on low."
# THE RESEARCH (2026-11-27, cited):
#   - aistudio.google.com/docs/changelog: `gemini-2.0-flash-live-001` AND
#     `gemini-live-2.5-flash-preview` ARE SHUT DOWN — dead tiers in the walk
#     only burn connect seconds; dropped.
#   - blog.google (gemini-audio-model-updates): the 2.5 Flash NATIVE AUDIO
#     build has "sharper function calling, robust instruction following" —
#     it is the non-thinking voice model that calls tools MID-SPEECH.
#   - pipecat docs default + aistudio capabilities: the DATED build
#     `gemini-2.5-flash-native-audio-preview-12-2025` is the docs-named
#     model (the `-latest` alias connects but is the silently-broken one).
#   - dotsimulate/vertex docs: native audio accepts `thinking_level` —
#     LOW is the voice default (think while it talks, never a reasoning
#     model).
# So: the DATED native-audio build leads; the plain 3.8 live engine (async
# tools, no thinking knob) is the second shot; the EXTENDED-THINKING tier
# is DEMOTED TO LAST RESORT — a thinking model must never own the voice
# path when a native-audio tier exists.
CALL_LIVE_CANDIDATES = [
    "gemini-2.5-flash-native-audio-preview-12-2025",
    "gemini-3.8-live",
    "gemini-3.1-flash-live-preview",
    "gemini-2.5-flash-native-audio-latest",
    "gemini-2.5-flash-native-audio-preview-09-2025",
    # THE THINKING TIER — LAST RESORT ONLY (#106: it is not a voice model,
    # it is a reasoning model that talks; it adds open-latency and its
    # thoughts delay first audio. Only when every native tier is absent).
    "gemini-3.8-live-extended-thinking",
    # THE MANDATE'S FAMILY (#91 + #106 research): "gemini 3.5 live" DOES
    # NOT EXIST as a Live-API dialog model (researched — aistudio roster +
    # changelog name no 3.5 live; only a 3.5 translate preview exists).
    # Honored if Google ever ships it.
    "gemini-3.5-flash-live",
]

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
    actually see, from THIS egress? Cached; a scan failure is reported,
    never hidden."""
    now = time.time()
    if not force and _discovery["data"] and now - _discovery["at"] < _DISCOVERY_TTL_S:
        return _discovery["data"]

    _ensure_sdk()
    data: Dict[str, Any] = {
        "live": os.environ.get(CALL_LIVE_MODEL_VAR) or None,
        "live_from_env": bool(os.environ.get(CALL_LIVE_MODEL_VAR)),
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


_AUDIO_HINTS = ("live", "transcribe", "audio", "tts", "speech")

# ---------------------------------------------------------------------------
# the live leg — one request, two streams
# ---------------------------------------------------------------------------

LEG_CAP_S = 275.0  # the soft leg ceiling — below the 300s function wall
RECV_TIMEOUT_S = 45.0  # a silent session this long is a dead leg
# A tool round can legitimately run longer than a bare receive (the author
# engine writes a whole document) — the wall guard gives the executor room
# without letting the LEG hang forever.
TOOL_EXEC_BUDGET_S = 180.0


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
    if sc is not None:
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
    # THE RESUMPTION HANDLE (#106, session-management#session-resumption):
    # the server periodically hands back a handle that can RESTORE this
    # conversation on a reconnect. Capture it and ride it down — call.ts
    # stores the latest and sends it back on every redial (X-Call-Resume),
    # so a retry CONTINUES the talk instead of starting a amnesiac one.
    sru = getattr(msg, "session_resumption_update", None)
    if sru is not None:
        handle = getattr(sru, "resumption_handle", None) or getattr(
            sru, "new_handle", None
        )
        if handle:
            out.append({"t": "resume", "handle": str(handle)[:512]})
    # THE THINKING SESSION'S LIFECYCLE (the docs law): on the
    # extended-thinking tier `turnComplete` only ends ONE UTTERANCE — the
    # background reasoning/tools keep the session IN_PROGRESS until
    # interaction_status flips IDLE. Both message shapes are probed (the
    # SDK has carried it at the root and on server_content across
    # versions); the frame rides down whenever the field is present so the
    # browser shows the real thinking state instead of a dead 'listening'.
    ist = getattr(msg, "interaction_status", None)
    if ist is None and sc is not None:
        ist = getattr(sc, "interaction_status", None)
    ist_s = str(getattr(ist, "value", ist) or "").strip().upper()
    if ist_s in ("IDLE", "IN_PROGRESS"):
        out.append({"t": "ist", "s": ist_s})
    return out


def _tool_calls_of(msg: Any) -> List[Any]:
    """The autonomous function calls riding one server message (#97)."""
    tc = getattr(msg, "tool_call", None)
    if tc is None:
        return []
    return list(getattr(tc, "function_calls", None) or [])


class _LiveSessionAdapter:
    """The thin seam the tests pin: wraps the SDK's async session so the
    relay's pump logic can be exercised against a fake.

    THE SDK WIRE LAW (#97, found live on prod): google-genai >= 3.x returns
    `aio.live.connect(...)` as an ASYNC CONTEXT MANAGER (`async with`), not
    an awaitable session — awaiting it raises
    `TypeError: object _AsyncGeneratorContextManager can't be used in
    'await' expression`. The adapter accepts BOTH shapes: the context
    manager is entered here and its lifetime is owned by close().

    THE RECEIVE WIRE LAW (the 2026-11-27 live-fire, second half of the
    outage): google-genai 2.34+ `AsyncSession.receive()` is an ASYNC
    GENERATOR (`async for message in session.receive()` — one interaction
    per generator, it breaks when the interaction completes), NOT the old
    one-message coroutine — `await session.receive()` on it raises exactly
    `TypeError: object async_generator can't be used in 'await'
    expression`. The bug never showed before because the session never
    CONNECTED (the quota wall died first); the moment the connect ladder
    succeeded, this shape mismatch killed the first leg. The adapter now
    accepts BOTH shapes and keeps ONE cached generator per session — pull
    messages with `__anext__` across pump iterations, re-open a fresh
    generator when the interaction's generator is exhausted, `None` when
    the session is truly done."""

    def __init__(self) -> None:
        self._contexts: Dict[int, Any] = {}
        self._recv_gens: Dict[int, Any] = {}

    async def connect(self, client: Any, model: str, config: Any) -> Any:
        connectable = client.aio.live.connect(model=model, config=config)
        if hasattr(connectable, "__aenter__"):
            # current SDK — enter the context manager, own its lifetime
            session = await connectable.__aenter__()
            self._contexts[id(session)] = connectable
            return session
        # older SDK — connect() resolved straight to the session
        return await connectable

    async def send_audio(self, session: Any, data: bytes) -> None:
        from google.genai import types as _types

        blob = _types.Blob(data=data, mime_type="audio/pcm;rate=16000")
        try:
            await session.send_realtime_input(audio=blob)
        except TypeError:
            # older SDK shape
            await session.send_realtime_input(media=blob)

    async def send_context(self, session: Any, text: str) -> None:
        """The rolling transcript + document state injected at leg open —
        the conversation survives leg redials."""
        try:
            await session.send(input=text)
        except TypeError:
            try:
                await session.send_client_content(
                    turns=[{"role": "user", "parts": [{"text": text}]}], turn_complete=True
                )
            except Exception:  # noqa: BLE001 — context is best-effort
                pass

    async def send_tool_response(self, session: Any, responses: List[Any]) -> None:
        await session.send_tool_response(function_responses=responses)

    async def receive(self, session: Any) -> Any:
        """One message, both SDK shapes: the old one-message coroutine is
        awaited; the 2.34+ async GENERATOR is pulled once via `__anext__`
        from a per-session cached generator (one interaction per generator
        — when it exhausts, the next call opens a fresh one; StopAsync
        Iteration returns None = the session is done)."""
        recv = session.receive()
        if hasattr(recv, "__anext__") and not inspect.iscoroutine(recv):
            key = id(session)
            gen = self._recv_gens.get(key)
            if gen is None:
                gen = recv
                self._recv_gens[key] = gen
            try:
                return await gen.__anext__()
            except StopAsyncIteration:
                self._recv_gens.pop(key, None)
                return None
        return await recv

    async def close(self, session: Any) -> None:
        gen = self._recv_gens.pop(id(session), None)
        if gen is not None:
            try:
                await gen.aclose()
            except Exception:  # noqa: BLE001 — a closing generator never errors the call
                pass
        cm = self._contexts.pop(id(session), None)
        if cm is not None:
            try:
                await cm.__aexit__(None, None, None)
            except Exception:  # noqa: BLE001 — a closing session never errors the call
                pass
            return
        try:
            await session.close()
        except Exception:  # noqa: BLE001 — a closing session never errors the call
            pass


_live_adapter = _LiveSessionAdapter()

# ---------------------------------------------------------------------------
# THE DOCUMENT TOOL EXECUTOR (#97) — the relay runs each autonomous call
# against the teacher's REAL compose session: the author engine writes, the
# versioned artifact lands in the DB, the chat UI hot-reloads from the
# "doc" frame. Every function runs SYNC (thread-offloaded by the pump) and
# returns the function-response payload — the model hears the honest result.
# ---------------------------------------------------------------------------


class _CallDocStore:
    """The per-leg DB seam: the teacher's institution + session ride the
    request headers; the document truth lives in the same per-instance
    store the chat uses (and dies with it — the same honest rotation)."""

    def __init__(self, institution_id: str, session_id: str):
        self.institution_id = (institution_id or "").strip()
        self.session_id = (session_id or "").strip()

    def _load_session(self):
        if not self.institution_id or not self.session_id:
            return None
        from app.database import SessionLocal
        from app.models.compose import ComposeSession

        db = SessionLocal()
        try:
            return (
                db.query(ComposeSession)
                .filter(
                    ComposeSession.id == self.session_id,
                    ComposeSession.institution_id == self.institution_id,
                )
                .first()
            )
        finally:
            db.close()

    def load_artifact(self) -> Optional[Dict[str, Any]]:
        s = self._load_session()
        if s is None:
            return None
        doc = s.document_json
        return doc if isinstance(doc, dict) and doc.get("kind") == "html" else None

    def save_artifact(self, artifact: Dict[str, Any], note: str) -> Optional[Dict[str, Any]]:
        """Persist the versioned artifact and return the LANDED summary the
        wire's doc frame carries."""
        from app.database import SessionLocal
        from app.models.compose import ComposeSession

        db = SessionLocal()
        try:
            s = (
                db.query(ComposeSession)
                .filter(
                    ComposeSession.id == self.session_id,
                    ComposeSession.institution_id == self.institution_id,
                )
                .first()
            )
            if s is None:
                return None
            s.document_json = json.loads(json.dumps(artifact))
            if note:
                s.title = (s.title or artifact.get("title") or s.title)
            db.commit()
            return {
                "doc_id": artifact.get("doc_id"),
                "title": artifact.get("title"),
                "version": artifact.get("current"),
                "pages": artifact.get("pages") or 1,
            }
        finally:
            db.close()

    @property
    def ready(self) -> bool:
        return bool(self.institution_id and self.session_id)


def _doc_text_summary(artifact: Dict[str, Any], cap: int = 2400) -> str:
    """The readable summary the model reasons over: title/version, then the
    document's visible text (tags stripped), capped for the spoken turn."""
    import re as _re

    html = artifact.get("html") or ""
    text = _re.sub(r"<style[^>]*>.*?</style>", " ", html, flags=_re.S | _re.I)
    text = _re.sub(r"<[^>]+>", " ", text)
    text = _re.sub(r"\s+", " ", text).strip()
    head = (
        f"title: {artifact.get('title') or 'Document'} · "
        f"version v{artifact.get('current') or 1} · {artifact.get('pages') or 1} page(s)"
    )
    body = text[:cap]
    return f"{head}\n{body}"


def _author_round(
    store: "_CallDocStore",
    instruction: str,
    operation: str,
    lane: str,
    doc_id: str,
) -> Dict[str, Any]:
    """One author-engine round against the session's live document — the
    SAME engine the chat writes with (the de-skilled author, code execution
    on, the lane constitutions). Sync; the pump runs it in a worker thread
    with the pool's key rotation."""
    from app.database import SessionLocal
    from app.models.compose import ComposeSession
    from app.services import document_architect as arch

    db = SessionLocal()
    try:
        s = (
            db.query(ComposeSession)
            .filter(
                ComposeSession.id == store.session_id,
                ComposeSession.institution_id == store.institution_id,
            )
            .first()
        )
        if s is None:
            raise ValueError("session not found on this instance")
        current = s.document_json if isinstance(s.document_json, dict) else None
        is_new = current is None or str(current.get("doc_id") or "") != doc_id
        current_html = ""
        if current is not None and not is_new and current.get("kind") == "html":
            current_html = current.get("html") or ""
        language = (
            (current or {}).get("language")
            or s.language
            or "english"
        )
        lang = language if language in ("sindhi", "urdu", "english") else "english"

        def _call(client: Any) -> str:  # noqa: ANN001
            _genai, types = _ensure_sdk()
            return arch.author_document(
                client,
                types,
                [],
                instruction=instruction,
                base_html="",
                current_html=current_html,
                doc_id=doc_id,
                operation=operation,
                language=lang,
                weight="heavy",
                lane=lane,
                has_images=False,
            ) or ""

        html = _rotating(_get_or_build_client, _call)
        if not html or not arch.looks_like_html(html):
            raise ValueError("the author engine could not produce a valid document")

        if is_new or current is None:
            artifact = arch.new_document_artifact(
                doc_id, html, note="created on the call", origin="call"
            )
        else:
            import copy as _copy

            artifact = _copy.deepcopy(current)
            arch.append_version(artifact, html, note="edited on the call", origin="call")
        artifact["language"] = lang
        landed = store.save_artifact(artifact, artifact.get("title") or "")
        if landed is None:
            raise ValueError("session not found on this instance")
        return {"ok": True, "landed": landed}
    finally:
        db.close()


def execute_call_tool(
    store: "_CallDocStore",
    name: str,
    args: Dict[str, Any],
) -> Dict[str, Any]:
    """One autonomous function call → its function-response payload. Every
    failure is an HONEST payload (the model speaks the truth, never a fake
    'done')."""
    args = args or {}
    try:
        if name == TOOL_CREATE_DOCUMENT:
            if not store.ready:
                return {
                    "ok": False,
                    "error": (
                        "No chat session rides this call — open a chat first, then "
                        "ask me again and I will build there."
                    ),
                }
            brief = str(args.get("brief") or "").strip()
            if not brief:
                return {"ok": False, "error": "the brief was empty"}
            title = str(args.get("title") or "").strip()
            instruction = (
                f"Create the document we agreed on verbally. THE FULL AGREED SPEC:\n{brief}"
                + (f"\nTitle it: {title}" if title else "")
            )
            current = store.load_artifact()
            doc_id = "doc_1" if current is None else "doc_new_call"
            # A create while another document is live makes a NEW document —
            # the id resolves server-side by lineage (doc_2, doc_3...).
            if current is not None:
                from app.services.document_architect import next_doc_id

                doc_id = next_doc_id(current)
            return _author_round(store, instruction, "create", "create", doc_id)

        if name in (TOOL_UPDATE_SECTION, TOOL_APPEND_CONTENT, TOOL_REWRITE_BLOCK):
            if not store.ready:
                return {"ok": False, "error": "no chat session rides this call"}
            current = store.load_artifact()
            if current is None:
                return {
                    "ok": False,
                    "error": (
                        "There is no document on screen yet — create one first "
                        "(say what you need and we will agree on the shape)."
                    ),
                }
            if name == TOOL_UPDATE_SECTION:
                target = str(args.get("target") or "").strip()
                instruction = str(args.get("instruction") or "").strip()
                if not instruction:
                    return {"ok": False, "error": "the instruction was empty"}
                text = f"Change ONLY the {target or 'named part'}: {instruction}"
            elif name == TOOL_APPEND_CONTENT:
                content = str(args.get("content") or "").strip()
                after = str(args.get("after") or "").strip()
                if not content:
                    return {"ok": False, "error": "the content was empty"}
                where = f" AFTER the section named '{after}'" if after else " at the END"
                text = f"Append the following{where}:\n{content}"
            else:
                target = str(args.get("target") or "").strip()
                instruction = str(args.get("instruction") or "").strip()
                if not instruction:
                    return {"ok": False, "error": "the instruction was empty"}
                text = f"Rewrite the block named/starting with '{target}': {instruction}"
            return _author_round(
                store, text, "edit", "create", str(current.get("doc_id") or "doc_1")
            )

        if name == TOOL_READ_DOCUMENT:
            current = store.load_artifact()
            if current is None:
                return {
                    "ok": True,
                    "document": None,
                    "note": "No document is live on this chat yet.",
                }
            return {
                "ok": True,
                "document": _doc_text_summary(current),
                "doc_id": current.get("doc_id"),
                "version": current.get("current"),
            }

        if name == TOOL_SAVE_CALL_NOTES:
            note = str(args.get("note") or "").strip()
            if not note:
                return {"ok": False, "error": "the note was empty"}
            if not store.ready:
                return {"ok": False, "error": "no chat session rides this call"}
            s = store._load_session()
            if s is None:
                return {"ok": False, "error": "session not found on this instance"}
            from app.database import SessionLocal
            from app.models.compose import ComposeSession

            db = SessionLocal()
            try:
                row = (
                    db.query(ComposeSession)
                    .filter(
                        ComposeSession.id == store.session_id,
                        ComposeSession.institution_id == store.institution_id,
                    )
                    .first()
                )
                if row is None:
                    return {"ok": False, "error": "session not found on this instance"}
                msgs = list(row.messages or [])
                msgs.append({
                    "role": "assistant",
                    "text": f"📞 Call note: {note}"[:2000],
                    "meta": {"origin": "call"},
                })
                row.messages = msgs[-200:]
                db.commit()
            finally:
                db.close()
            return {"ok": True, "saved": True}

        return {"ok": False, "error": f"unknown tool '{name}'"}
    except Exception as exc:  # noqa: BLE001 — the honest failure payload
        return {"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:160]}"}


def _function_response_part(
    types: Any, name: str, payload: Dict[str, Any], scheduling: str = ""
) -> Any:
    """One function response. THE ASYNC LAW (the docs): a NON_BLOCKING
    declaration's response carries a `scheduling` hint — WHEN_IDLE lets the
    model finish its current spoken line before consuming the result (the
    document partner announces the doc naturally instead of barging over
    itself). Empty scheduling = the legacy blocking shape, byte-identical."""
    body = dict(payload or {})
    if scheduling:
        body["scheduling"] = scheduling
    return types.Part.from_function_response(name=name, response=body)


def _context_text(lines: List[Dict[str, str]]) -> str:
    """The rolling transcript → one compact context note injected at leg
    open, so a redial mid-call does not lobotomize the partner."""
    clean = []
    for l in (lines or [])[-12:]:
        if not isinstance(l, dict):
            continue
        who = "Teacher" if l.get("who") == "you" else "Quill"
        txt = str(l.get("text") or "").strip()[:400]
        if txt:
            clean.append(f"{who}: {txt}")
    if not clean:
        return ""
    return (
        "CONTEXT (the conversation so far on this call — continue naturally "
        "from here, never re-greet):\n" + "\n".join(clean)
    )

# ---------------------------------------------------------------------------
# the live leg wiring — the pump, the relay, the endpoint
# ---------------------------------------------------------------------------


async def _run_tool_round(
    session: Any,
    calls: List[Any],
    store: "_CallDocStore",
    line,
    scheduling: str = "",
):  # noqa: ANN001 — the down generator's `line` helper
    """Execute every autonomous function call in the round, stream the
    progress + landed-document frames down, feed the function responses
    back into the SAME Live conversation."""
    from google.genai import types as _types

    responses: List[Any] = []
    for fc in calls:
        name = str(getattr(fc, "name", "") or "")
        args = getattr(fc, "args", None) or {}
        yield line({"t": "status", "msg": f"tool:{name}"})
        try:
            payload = await asyncio.wait_for(
                asyncio.to_thread(execute_call_tool, store, name, args),
                timeout=TOOL_EXEC_BUDGET_S,
            )
        except asyncio.TimeoutError:
            payload = {"ok": False, "error": "the tool round hit its budget"}
        except Exception as exc:  # noqa: BLE001 — honest payload, alive session
            payload = {"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:160]}"}
        landed = payload.get("landed") if isinstance(payload, dict) else None
        if isinstance(landed, dict):
            yield line({"t": "doc", **landed, "origin": "call"})
        saved = payload.get("saved") if isinstance(payload, dict) else None
        if saved:
            yield line({"t": "note", "saved": True})
        responses.append(
            _function_response_part(_types, name, payload, scheduling=scheduling)
        )
    if responses:
        await _live_adapter.send_tool_response(session, responses)


@router.post("/voice/call/stream")
async def call_stream(
    request: Request,
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
    x_call_voice: Optional[str] = Header(None, alias="X-Call-Voice"),
    x_institution_id: Optional[str] = Header(None, alias="X-Institution-Id"),
    x_call_session: Optional[str] = Header(None, alias="X-Call-Session"),
    # THE CONTEXT-AWARE RETRY (#106): the LAST resumption handle the client
    # saw — a redial carrying it RESTORES the Live conversation server-side
    # (researched: aistudio /docs/live-api/session-management). Empty on a
    # first-ever call.
    x_call_resume: Optional[str] = Header(None, alias="X-Call-Resume"),
):
    """THE LIVE DOCUMENT CALL (#97): one duplex NDJSON request = one leg.

    UP (request body):   {"t":"a","d":"<b64 pcm16 16k>"} · {"t":"mute","on":b}
                         · {"t":"ctx","lines":[...]} · {"t":"end"}
    DOWN (response):     {"t":"open","model":..} · {"t":"you"/"quill","text":..} ·
                         {"t":"a","d":"<b64 pcm16 24k>"} · {"t":"int"} · {"t":"turn"} ·
                         {"t":"status","msg":"tool:<name>"} · {"t":"doc",...} ·
                         {"t":"note"} · {"t":"leg","reason":..} · {"t":"err","msg":..}
    The tools (six document functions + Google Search) ride the session
    NATIVELY — the model calls them mid-speech, the relay executes them
    against the teacher's real compose session and feeds the results back
    into the same conversation.
    """
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    keys = _candidate_keys()
    if not keys:
        raise HTTPException(status_code=503, detail="No Gemini key configured.")

    # THE FAST-START LAW (#106, user report: "it takes 10 secs just to
    # start"): the OLD path ran a full models.list() scan BEFORE any
    # connect — seconds of pure latency on every cold call. The primary
    # model (the docs-named dated native-audio build) is now connected to
    # DIRECTLY, first; discovery only runs when the direct connect fails
    # (it then informs the ladder walk). The thinking knob also defaults
    # to LOW for the voice tiers (below).
    primary_model = (
        os.environ.get(CALL_LIVE_MODEL_VAR)
        or CALL_LIVE_CANDIDATES[0]
    )
    disc: Dict[str, Any] = {}
    model: Optional[str] = primary_model

    _ensure_sdk()
    from google.genai import types as _types

    # THE PER-MODEL WIRE LAW (the 2026-11-27 outage fix, per Google's Live
    # API docs): the three 3.8/legacy tiers speak DIFFERENT setup shapes —
    #   * gemini-3.8-live-extended-thinking: `behavior: NON_BLOCKING` on
    #     every function declaration (blocking tools are REJECTED at setup)
    #     + `thinking_config.thinking_level` (low/medium/high; MINIMAL is
    #     not a legal value).
    #   * gemini-3.8-live (plain): NO thinking_level (rejected with 400);
    #     async declarations are accepted.
    #   * legacy previews (3.1-flash-live, 2.5 native-audio): synchronous
    #     declarations only, no thinking knob.
    def _is_thinking_live(m: str) -> bool:
        return "extended-thinking" in (m or "")

    def _is_plain_live(m: str) -> bool:
        return (m or "").startswith("gemini-3.8-live")

    def _tools_for(m: str) -> List[Any]:
        return _call_tools(non_blocking=(_is_thinking_live(m) or _is_plain_live(m)))

    def _thinking_level() -> str:
        # THE VOICE THINKING LAW (#106, user mandate: "able to think on
        # low"): LOW is the voice default — the call thinks while it
        # talks, it is not a reasoning session. Env override stays.
        v = (os.environ.get("SD_CALL_THINKING_LEVEL") or "").strip().lower()
        return v if v in ("low", "medium", "high") else "low"

    def _config_for(m: str, with_voice: bool) -> Any:  # noqa: ANN401
        cfg_kwargs: Dict[str, Any] = {
            "response_modalities": ["AUDIO"],
            "system_instruction": QUILL_CALL_PERSONA,
            "input_audio_transcription": _types.AudioTranscriptionConfig(),
            "output_audio_transcription": _types.AudioTranscriptionConfig(),
            # THE HANDS-FREE POWERS (#97): the six document functions + web
            # grounding ride the session NATIVELY — the model calls them
            # autonomously, mid-conversation, hands-free. The DECLARATION
            # SHAPE obeys the model's own law (async on the 3.8 tiers).
            "tools": _tools_for(m),
        }
        # THE CONTEXT-AWARE RETRY (#106, researched: aistudio
        # /docs/live-api/session-management#session-resumption): the Live
        # API can hand back a RESUMPTION HANDLE per session; reconnecting
        # with the handle restores the conversation server-side — the
        # retry no longer forgets what was said. The handle rides the
        # X-Call-Resume header (call.ts stores the last one it saw).
        resume_handle = _resume_handle
        if resume_handle:
            try:
                cfg_kwargs["session_resumption"] = _types.SessionResumptionConfig(
                    handle=resume_handle
                )
            except Exception:  # noqa: BLE001 — older SDK without the type
                pass
        else:
            try:
                # Request the updates so a LATER redial can resume (the
                # handle arrives as session_resumption_update messages).
                cfg_kwargs["session_resumption"] = _types.SessionResumptionConfig()
            except Exception:  # noqa: BLE001
                pass
        if _is_thinking_live(m):
            cfg_kwargs["thinking_config"] = _types.ThinkingConfig(
                thinking_level=_thinking_level(), include_thoughts=False
            )
        elif "native-audio" in (m or ""):
            # THE VOICE THINKING LAW (#106): the native-audio voice tiers
            # think on LOW — never a reasoning session, tools stay instant.
            try:
                cfg_kwargs["thinking_config"] = _types.ThinkingConfig(
                    thinking_level="low", include_thoughts=False
                )
            except Exception:  # noqa: BLE001 — SDK without the knob on this tier
                cfg_kwargs.pop("thinking_config", None)
        if with_voice and speech_cfg is not None:
            return _types.LiveConnectConfig(speech_config=speech_cfg, **cfg_kwargs)
        return _types.LiveConnectConfig(**cfg_kwargs)

    speech_cfg = _voice_speech_config(x_call_voice or "")
    resolved_voice = _call_voice(x_call_voice or "")[0]  # echoed on "open"
    # THE CONTEXT-AWARE RETRY (#106): the redial's resumption handle —
    # the Live conversation RESTORES server-side when it rides along.
    _resume_handle = (x_call_resume or "").strip()[:512] or None

    async def _connect_one(m: str, k: str, with_voice: bool, timeout_s: float) -> Any:
        """One bounded connect attempt — a dead/refusing tier can never
        hold the open hostage (the 10-second cold start is dead too: every
        wait is EXPLICIT and short)."""
        client = _get_or_build_client(k, 60000)
        return await asyncio.wait_for(
            _live_adapter.connect(client, m, _config_for(m, with_voice=with_voice)),
            timeout=timeout_s,
        )

    # THE CONNECT LADDER v2 (#106): FAST START first, discovery second.
    # (The Live quota dies PER KEY **and PER MODEL TIER** — the walk stays,
    # but the happy path never waits for a models.list() scan any more.)
    key_walk = keys[:3]  # three keys bound the wait below the platform wall
    DIRECT_TIMEOUT_S = 12.0  # a refusing/dead tier is dropped in seconds
    WALK_TIMEOUT_S = 10.0
    session = None
    used_model = model
    last_exc: Optional[Exception] = None
    walk_errors: List[Dict[str, str]] = []  # THE HONEST WALK DIAG (outage fix)
    try:
        # 1) THE DIRECT SHOT — the docs-named primary model on the first
        #    key, zero discovery latency. This is the whole fast start.
        for ki, k in enumerate(key_walk):
            try:
                session = await _connect_one(model, k, True, DIRECT_TIMEOUT_S)
                used_model = model
                break
            except Exception as exc:  # noqa: BLE001 — next key, then discovery
                last_exc = exc
                walk_errors.append(
                    {
                        "model": model,
                        "key": str(ki + 1),
                        "error": f"{type(exc).__name__}: {str(exc)[:110]}",
                    }
                )
        # 2) THE DISCOVERY WALK (only when the direct shot failed): which
        #    models does this key pool ACTUALLY see, then visit every
        #    present candidate (model × key, bounded) — each with its own
        #    legal config.
        if session is None:
            disc = _discover_models()
            present = disc.get("audio_models") or []
            model_walk: List[str] = []
            for m in CALL_LIVE_CANDIDATES:
                if m in present:
                    model_walk.append(m)
            model_walk = model_walk[:5]
            for m in model_walk:
                for ki, k in enumerate(key_walk):
                    try:
                        session = await _connect_one(m, k, True, WALK_TIMEOUT_S)
                        used_model = m
                        break
                    except Exception as exc:  # noqa: BLE001 — next key takes the shot
                        last_exc = exc
                        walk_errors.append(
                            {
                                "model": m,
                                "key": str(ki + 1),
                                "error": f"{type(exc).__name__}: {str(exc)[:110]}",
                            }
                        )
                        continue
                if session is not None:
                    break
        # THE DEFAULT-VOICE RETRY (#88): every quota'd key/model refused the
        # voice NAME — one last try on Google's default voice before dying,
        # on the first walkable tier (its config is the legal one above).
        if session is None:
            retry_models = [model] + [
                m for m in CALL_LIVE_CANDIDATES if m != model
            ][:2]
            for m in retry_models:
                try:
                    session = await _connect_one(
                        m, key_walk[0], False, WALK_TIMEOUT_S
                    )
                    used_model = m
                    break
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    walk_errors.append(
                        {
                            "model": m,
                            "key": "default-voice",
                            "error": f"{type(exc).__name__}: {str(exc)[:110]}",
                        }
                    )
    except Exception as exc:  # noqa: BLE001 — the honest open failure
        last_exc = exc
    if session is None:
        raise HTTPException(
            status_code=502,
            detail=(
                f"Call connect nahi ho saki: {type(last_exc).__name__}: "
                f"{str(last_exc)[:220]}"
            ),
        )
    model = used_model

    muted: asyncio.Event = asyncio.Event()
    store = _CallDocStore(x_institution_id or "", x_call_session or "")
    # THE CROSS-LEG CONTEXT: the client's rolling transcript arrives as an
    # up-frame right after hello; the pump hands it to the down side via
    # the shared box below.
    context_box: Dict[str, str] = {"note": ""}

    gen = _relay_down_with_ctx(
        session, model, resolved_voice, store, context_box,
        walk_errors=walk_errors,
    )

    task = asyncio.create_task(
        _guarded_run(request, session, muted, gen, context_box)
    )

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


async def _relay_down_with_ctx(
    session: Any,
    model: str,
    voice: str,
    store: "_CallDocStore",
    context_box: Dict[str, str],
    walk_errors: Optional[List[Dict[str, str]]] = None,
) -> Any:
    """The down generator, context-aware: it waits briefly for the context
    frame (the client sends ctx immediately after hello), injects it, then
    runs the standard pump. The tool responses ride WHEN_IDLE scheduling on
    the async (3.8) tiers — the async law's other half. The open frame
    carries the walk's failure story (which tier refused, why) — the wire
    is the diagnosis, never folklore."""
    started = time.time()
    tool_scheduling = (
        "WHEN_IDLE" if ("extended-thinking" in model or model.startswith("gemini-3.8-live")) else ""
    )

    def line(obj: Dict[str, Any]) -> bytes:
        return (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")

    open_frame: Dict[str, Any] = {"t": "open", "model": model, "voice": voice}
    if walk_errors:
        open_frame["walk"] = walk_errors[:8]
    yield line(open_frame)
    # THE CONTEXT WINDOW: the ctx frame rides the up stream within the first
    # moments of the leg; wait shortly for it, then proceed regardless (a
    # first-ever call has no context — the session opens clean).
    deadline = time.time() + 1.2
    while not context_box["note"] and time.time() < deadline:
        await asyncio.sleep(0.05)
    # THE DOCUMENT PIN (#106, the "forgets the paper after 4-5 iterates"
    # mandate): the client's ctx note carries only the SPEECH transcript —
    # the document state lives server-side. EVERY leg open re-reads the
    # teacher's CURRENT artifact from the store and pins its skeleton into
    # the context, so a redialed leg (and every retry) knows exactly what
    # paper is on screen — the model can no longer drift into hallucinated
    # structures after iterations, because the truth rides every leg.
    doc_note = ""
    try:
        art = store.load_artifact()
        if isinstance(art, dict):
            title = str(art.get("title") or "").strip()
            html = str(art.get("html") or "")
            ver = art.get("current")
            # The bounded skeleton: headings + section marks + the first
            # body chars — structure truth without token bloat.
            heads = _re.findall(
                r"<(h[1-3])[^>]*>(.*?)</\1>", html, _re.I | _re.S
            )[:14]
            head_lines = [
                f"- {_re.sub(r'<[^>]+>', '', h).strip()[:120]}" for _, h in heads
            ]
            body_txt = _re.sub(r"<[^>]+>", " ", html)
            body_txt = _re.sub(r"\s+", " ", body_txt).strip()
            doc_bits = [f"TITLE: {title or '(untitled)'}", f"VERSION: v{ver}"]
            if head_lines:
                doc_bits.append("STRUCTURE:\n" + "\n".join(head_lines))
            doc_bits.append(
                "BODY (first part, verbatim):\n" + body_txt[:3600]
            )
            doc_note = (
                "=== CURRENT DOCUMENT ON SCREEN (pinned truth — edit from "
                "this state; never invent a different structure) ===\n"
                + "\n".join(doc_bits)
            )
    except Exception:  # noqa: BLE001 — the doc pin is best-effort
        doc_note = ""
    note = context_box.get("note") or ""
    full_ctx = "\n\n".join(x for x in (note, doc_note) if x)
    if full_ctx:
        try:
            await _live_adapter.send_context(session, full_ctx)
        except Exception:  # noqa: BLE001 — context is best-effort
            pass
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
            if msg is None:
                # THE GENERATOR'S LAST WORD (the 2.34+ receive law): the
                # session's message stream is exhausted — an honest end of
                # the leg, never an invented one.
                yield line({"t": "leg", "reason": "session_end"})
                return
            calls = _tool_calls_of(msg)
            if calls:
                async for frame in _run_tool_round(
                    session, calls, store, line, scheduling=tool_scheduling
                ):
                    yield frame
                continue
            for frame in _map_server_message(msg):
                yield line(frame)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001 — the leg explains itself, then ends
        yield line({"t": "err", "msg": f"{type(exc).__name__}: {str(exc)[:160]}"})


async def _pump_up(request: Request, session: Any, muted: asyncio.Event, context_box: Dict[str, str]) -> Optional[str]:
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
            except Exception:  # noqa: BLE001
                continue
            t = frame.get("t")
            if t == "a" and not muted.is_set():
                d = frame.get("d") or ""
                if d:
                    try:
                        await _live_adapter.send_audio(session, base64.b64decode(d))
                    except Exception:  # noqa: BLE001
                        pass
            elif t == "ctx":
                note = _context_text(frame.get("lines") or [])
                if note:
                    context_box["note"] = note
            elif t == "mute":
                if frame.get("on"):
                    muted.set()
                else:
                    muted.clear()
            elif t == "end":
                return "end"
    return "end"


async def _guarded_run(
    request: Request,
    session: Any,
    muted: asyncio.Event,
    gen: Any,
    context_box: Dict[str, str],
) -> None:
    """Run the up-pump; a clean client end closes the down generator."""
    try:
        result = await _pump_up(request, session, muted, context_box)
        if result == "end":
            await gen.aclose()
    except asyncio.CancelledError:
        raise
    except Exception:  # noqa: BLE001 — the leg's down stream reports errors
        pass


@router.get("/voice/call/capabilities")
def call_capabilities(
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, Any]:
    """THE HONEST CALL REPORT (#97): which live model runs on this egress,
    which tools ride the session, and the voice roster — verifiable from
    the wire, never folklore."""
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    disc = _discover_models()
    _names = disc.get("names") or []
    return {
        "keys": len(_candidate_keys()),
        "live_model": disc.get("live"),
        "live_from_env": disc.get("live_from_env", False),
        "models_seen": len(_names),
        "audio_models": disc.get("audio_models") or [],
        "text_models": [
            n for n in _names if not any(h in n for h in _AUDIO_HINTS)
        ][:80],
        "gemma_models": [n for n in _names if "gemma" in n.lower()][:40],
        "discovery_error": disc.get("error"),
        "leg_cap_s": LEG_CAP_S,
        # THE HANDS-FREE TRUTH (#97): what the session really carries.
        "tools": list(_CALL_TOOL_NAMES),
        "grounding": "google_search",
        "thinking_model_preferred": CALL_LIVE_CANDIDATES[0],
        # THE OUTAGE-FIX WIRE TRUTH (2026-11-27): the per-model setup laws
        # the relay now speaks — verifiable against Google's own docs page.
        "non_blocking_tools": True,
        "thinking_config": {
            "level": (os.environ.get("SD_CALL_THINKING_LEVEL") or "high"),
            "on": "gemini-3.8-live-extended-thinking",
        },
        "walk_cap": 5,
        "walkie_removed": True,
        "call_voice": _call_voice()[0],
        "call_voice_from_env": _call_voice()[1],
        "voices": voice_roster(),
        "default_voice": DEFAULT_VOICE,
        "voice_sample_line": VOICE_SAMPLE_LINE,
    }
