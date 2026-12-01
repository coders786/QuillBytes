"""api/research — THE RESEARCH REPORT endpoints (rebuilt 2026-12 on
app/services/research_report.py + app/ai).

GET  /api/research/status  -> availability truth (no key material, ever)
POST /api/research/report  -> one call: browser_search research +
                              code_interpreter probability math + strict
                              JSON, normalized for the A4 renderer.

Error mapping is deliberate and AIError-kind driven (app/ai/errors.py):
    - attachment decode failure  -> 422
    - no key / rejected key      -> 400 with the Settings hint
    - rate limit (either class)  -> 429 + retry_after_s (UI countdown)
    - unparseable output         -> 502
    - timeout                    -> 504
    - network                    -> 503
    - upstream 5xx               -> 502

THE LAW #2 AUDIT NOTE: this route triggers model work — but GROQ model
work, never Gemini. The Gemini BYOK_KEY_VAR is intentionally NOT armed
(the teacher's Groq key rides X-Groq-Key instead; the env GROQ_API_KEY
is the platform fallback). Both stay out of logs and out of responses.
"""
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from app.ai.errors import AIError
from app.config import settings
from app.services import research_report as rr

router = APIRouter(prefix="/research", tags=["research"])

GROQ_KEY_HEADER = "X-Groq-Key"


class ResearchAttachment(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    data_url: str = Field(min_length=8)


class ResearchRequest(BaseModel):
    question: str = Field(min_length=5, max_length=2000)
    attachments: List[ResearchAttachment] = Field(default_factory=list, max_length=3)


def _http_exc(exc: AIError) -> HTTPException:
    """AIError -> HTTPException, with the countdown fields for 429s."""
    if exc.kind in ("rate_velocity", "rate_daily"):
        return HTTPException(
            status_code=429,
            detail={
                "ok": False,
                "kind": exc.kind,
                "error": str(exc),
                "retry_after_s": exc.retry_after_s,
                "model_tried": exc.model,
                "provider": exc.provider,
            },
        )
    if exc.kind == "parse":
        return HTTPException(
            status_code=502,
            detail={"ok": False, "kind": "parse", "error": str(exc)},
        )
    return HTTPException(status_code=exc.http_status(), detail=str(exc))


@router.get("/status")
def research_status() -> Dict[str, Any]:
    """Honest availability: does the PLATFORM env carry a key, and which
    knobs will really run. Never echoes any key."""
    return rr.research_status()


@router.post("/report")
def research_report(
    req: ResearchRequest,
    x_groq_key: Optional[str] = Header(None, alias=GROQ_KEY_HEADER),
) -> Dict[str, Any]:
    # ---- ingestion first: a bad attachment fails BEFORE any provider call
    budget = settings.GROQ_INPUT_MAX_CHARS
    doc_blocks: List[str] = []
    names: List[str] = []
    for att in req.attachments:
        try:
            doc = rr.extract_attachment(att.name, att.data_url, budget)
        except AIError as exc:
            raise HTTPException(status_code=422, detail=str(exc))
        names.append(doc["name"])
        label_bits = [f"--- ATTACHED FILE: {doc['name']} ({doc['kind']}"]
        label_bits.append(
            "truncated at the input budget)" if doc["truncated"] else "complete)"
        )
        doc_blocks.append("\n".join(label_bits) + f"\n{doc['text']}")
        budget = max(1000, budget - doc["chars"])

    # ---- the one call (fail-fast on quota; single documented retry only)
    try:
        result = rr.run_research(req.question.strip(), doc_blocks, x_groq_key)
    except AIError as exc:
        raise _http_exc(exc)

    result["meta"]["attachments"] = names
    result["meta"]["question_chars"] = len(req.question.strip())
    return result
