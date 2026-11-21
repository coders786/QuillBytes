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

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app.services.compose_engine import _candidate_keys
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

# The spoken turn budget — Golu talks, he does not read essays.
GOLO_MAX_SPOKEN_CHARS = 900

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

    THE NO-THINKING LAW: thinking_budget 0 + include_thoughts False — the
    realtime talk carries zero reasoning latency (the teacher's own pick).
    THE FUNCTION-CALLING LAW: the two document tools ride every session.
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
        "thinkingConfig": {"thinkingBudget": 0, "includeThoughts": False},
        "speechConfig": {
            "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": GOLO_VOICE}},
        },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
        "tools": [{"functionDeclarations": VOICE_TOOL_DECLARATIONS}],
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

    # THE HONEST FALLBACK: token endpoint dead but the deployment holds a
    # key — the browser opens the same socket with the key itself (the
    # pre-token behavior). BYOK rides first via _candidate_keys.
    logger.error("voice token mint failed on every credential — falling back to key passthrough (%s)",
                 (last_exc or Exception()).__class__.__name__)
    return {
        "model": LIVE_MODEL,
        "setup": setup,
        "credential": {"value": keys[0], "kind": "key"},
        "api_version": None,
        "expires_at": None,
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

    The panel answers get mapped onto the pending questions' exact labels —
    the request line that lands in the chat reads like the typed answer
    cards always produced."""
    clean_name = str(name or "").strip()
    clean_args = args if isinstance(args, dict) else {}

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


def warm_voice_runtime() -> Dict[str, Any]:
    """The /health probe's voice facts (no network — pure config truth)."""
    return {
        "engine": "gemini-live",
        "model": LIVE_MODEL,
        "golo_voice": GOLO_VOICE,
        "thinking": "off",
        "tools": [t["name"] for t in VOICE_TOOL_DECLARATIONS],
        "token_uses": TOKEN_USES,
        "token_expiry_minutes": TOKEN_EXPIRY_MINUTES,
    }
