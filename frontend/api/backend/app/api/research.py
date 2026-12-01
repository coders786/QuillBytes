"""api/research — THE GROQ RESEARCH REPORT endpoints (2026-12).

GET  /api/research/status  -> availability truth (no key material, ever)
POST /api/research/report  -> one call: browser_search research +
                              code_interpreter probability math + strict
                              JSON, normalized for the A4 renderer.

THE LAW #2 AUDIT NOTE: this route triggers model work — but GROQ model
work, never Gemini. The Gemini BYOK_KEY_VAR is intentionally NOT armed
(the teacher's Groq key rides X-Groq-Key instead; the env GROQ_API_KEY
is the platform fallback). Both stay out of logs and out of responses.
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from app.config import settings
from app.services import groq_research as gr

router = APIRouter(prefix="/research", tags=["research"])

GROQ_KEY_HEADER = "X-Groq-Key"


class ResearchAttachment(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    data_url: str = Field(min_length=8)


class ResearchRequest(BaseModel):
    question: str = Field(min_length=5, max_length=2000)
    attachments: List[ResearchAttachment] = Field(default_factory=list, max_length=3)
    # THE TEACHER'S RESEARCH BRAIN PICK (the dropdown law): the id from
    # THE BRAINS panel's Research-engine group; unknown ids resolve to
    # "auto" server-side (compose_agent's resolve law), so a stale stored
    # pick can never 422 the turn.
    model: Optional[str] = Field(default=None, max_length=64)


@router.get("/status")
def research_status() -> Dict[str, Any]:
    """Honest availability: does the PLATFORM env carry a key, and which
    engines/knobs will really run. Never echoes any key."""
    return gr.research_status()


@router.post("/report")
def research_report(
    req: ResearchRequest,
    x_groq_key: Optional[str] = Header(None, alias=GROQ_KEY_HEADER),
) -> Dict[str, Any]:
    """THE SINGLE-CALL PIPELINE. Error mapping is deliberate:

    - attachment decode failure -> 422 (the pdf decode law)
    - no key / rejected key     -> 400 with the Settings hint
    - rate limit past policy    -> 429 + retry_after_s (UI countdown)
    - JSON unparseable          -> 502 (provider output problem, not ours)
    - transport/timeout         -> 504
    """
    # ---- ingestion first: a bad attachment fails BEFORE any provider call
    budget = settings.GROQ_INPUT_MAX_CHARS
    doc_blocks: List[str] = []
    names: List[str] = []
    for att in req.attachments:
        try:
            doc = gr.extract_attachment(att.name, att.data_url, budget)
        except gr.GroqResearchError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        names.append(doc["name"])
        label_bits = [f"--- ATTACHED FILE: {doc['name']} ({doc['kind']}"]
        label_bits.append(
            "truncated at the input budget)" if doc["truncated"] else "complete)"
        )
        doc_blocks.append("\n".join(label_bits) + f"\n{doc['text']}")
        budget = max(1000, budget - doc["chars"])

    # ---- the one call (the ladder honors the teacher's engine pick)
    try:
        result = gr.run_research(
            req.question.strip(), doc_blocks, x_groq_key,
            model_pick=gr.resolve_research_model(req.model),
        )
    except gr.GroqAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except gr.RateLimitedError as exc:
        raise HTTPException(
            status_code=429,
            detail={
                "ok": False,
                "kind": "rate_limited",
                "error": str(exc),
                "retry_after_s": exc.retry_after_s,
                "model_tried": exc.model_tried,
            },
        )
    except gr.GroqParseError as exc:
        raise HTTPException(
            status_code=502,
            detail={"ok": False, "kind": "parse", "error": str(exc),
                    "snippet": exc.snippet},
        )
    except gr.GroqTransportError as exc:
        raise HTTPException(status_code=504, detail=str(exc))
    except gr.GroqResearchError as exc:  # provider 4xx body (bad request shape)
        raise HTTPException(status_code=400, detail=str(exc))

    result["meta"]["attachments"] = names
    result["meta"]["question_chars"] = len(req.question.strip())
    return result
