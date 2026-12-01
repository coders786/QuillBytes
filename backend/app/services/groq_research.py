"""groq_research — THE SINGLE-CALL RESEARCH ENGINE (openai/gpt-oss-120b).

User mandate (2026-12): one Groq chat.completions call must do the whole
research pipeline — browser_search gathers and verifies real sources,
code_interpreter (Python) runs EVERY probability number (never mental
math), and the answer lands as strict JSON the app renders into a
deterministic A4 sheet.

THE THREE TRAPS (each paid for in Groq's own docs — do not "simplify" away):

TRAP 1 — browser_search x response_format. Groq's docs are explicit:
built-in browser_search is NOT compatible with structured outputs
(response_format json_schema). We therefore NEVER send response_format.
The JSON contract lives in the system prompt; fences are stripped; a
local repair then a single tool-free repair call follow before we admit
a parse failure.

TRAP 2 — A4 layout hallucination. The model NEVER writes HTML/CSS. It
returns data; the frontend renders the fixed A4 template (break-inside
rules decided in application code, not by a model).

TRAP 3 — rate limits & serverless budgets. 429s are honored properly:
Retry-After and x-ratelimit-reset-* headers are parsed; waits under
GROQ_RETRY_MAX_WAIT_S are slept off (once); anything longer degrades to
GROQ_FALLBACK_MODEL; a rate-limited fallback returns retry_after_s to
the caller so the UI can show an honest countdown. The HTTP timeout
stays under the Vercel 300s function ceiling.

BYOK NOTE (Law #2 audit): this route triggers MODEL work, but it is
GROQ work only — the Gemini BYOK_KEY_VAR is intentionally NOT armed
here. The teacher's Groq key (Settings -> AI Key) rides the X-Groq-Key
header and is used for this request alone; env GROQ_API_KEY is the
platform fallback. Never log or echo either key.
"""

from __future__ import annotations

import io
import json
import re
import time
from contextvars import ContextVar
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.config import settings
from app.services.doc_text import DocTextError, decode_doc_data_url, extract_text

# --------------------------------------------------------------------------
# Constants & typed errors
# --------------------------------------------------------------------------

GROQ_TOOLS = [{"type": "browser_search"}, {"type": "code_interpreter"}]

# ---------------------------------------------------------------------------
# THE TEACHER'S RESEARCH BRAIN PICK (the dropdown law, 2026-12): gpt-oss
# models are selectable from THE BRAINS panel's Research-engine group and
# the pick rides every /research/report call. "auto" is the honest default
# — the strong engine with the fallback ladder under it; an explicit pick
# forces THAT engine first and keeps the other one as the safety net, so
# a forced pick can never become a dead-end turn (the rate-limit ladder
# still degrades to the sibling engine). Unknown ids fall back to auto —
# mirrors compose_agent's resolve_* law.
# ---------------------------------------------------------------------------
RESEARCH_MODEL_REGISTRY: Dict[str, str] = {
    "auto": "Auto — GPT-OSS 120B first, the 20B safety net under it (default)",
    "openai/gpt-oss-120b": "GPT-OSS 120B — deep reasoning, browser search + Python probability math",
    "openai/gpt-oss-20b": "GPT-OSS 20B — the lightest, fastest brain",
}
DEFAULT_RESEARCH_MODEL_PICK = "auto"


def resolve_research_model(raw: Optional[str]) -> str:
    """Validate the teacher's research-engine pick; unknown/absent -> auto."""
    return raw if raw in RESEARCH_MODEL_REGISTRY else DEFAULT_RESEARCH_MODEL_PICK


def research_ladder(pick: str) -> List[str]:
    """The [primary, fallback] engine ladder for one pick: auto and the
    120b pick lead with the strong engine; an explicit 20b pick leads
    light (the teacher asked for fast) with the strong engine as the
    safety net."""
    if pick == "openai/gpt-oss-20b":
        return [settings.GROQ_FALLBACK_MODEL, settings.GROQ_MODEL]
    return [settings.GROQ_MODEL, settings.GROQ_FALLBACK_MODEL]


PDF_ATTACH_MAX_BYTES = 2_500_000   # mirrors the doc_text attachment cap
PDF_ATTACH_MAX_PAGES = 20          # extraction budget per PDF attachment

_TRIM_NOTE = (
    "\n\n[TRUNCATED at the {chars}-character input budget — the report must "
    "work from what rides here and say so in its assumptions.]"
)


class GroqResearchError(ValueError):
    """An attachment or request that cannot be processed — router -> 422."""


class GroqAuthError(Exception):
    """No usable Groq key (env empty AND no BYOK header), or the provider
    rejected the key (401/403) — router -> 400 with a Settings hint."""


class RateLimitedError(Exception):
    """Every model attempt hit a 429 whose wait exceeded the policy cap —
    carries retry_after_s so the UI can show an honest countdown."""

    def __init__(self, message: str, retry_after_s: Optional[float] = None,
                 model_tried: str = "") -> None:
        super().__init__(message)
        self.retry_after_s = retry_after_s
        self.model_tried = model_tried


class GroqTransportError(Exception):
    """Network/timeout failure reaching Groq — router -> 504."""


class GroqParseError(Exception):
    """The model's answer never became valid JSON after repair — router -> 502."""

    def __init__(self, message: str, snippet: str = "") -> None:
        super().__init__(message)
        self.snippet = snippet


# --------------------------------------------------------------------------
# Attachment ingestion (.txt / .docx / .pdf) — Trap 1's text-only reality
# --------------------------------------------------------------------------

def _extract_pdf(raw: bytes, label: str) -> str:
    """PDF bytes -> text via pypdf (the book_source precedent — the wheel
    is already a serverless dependency). Encrypted/corrupt files raise a
    friendly GroqResearchError, never a stack trace."""
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(raw))
        pages: List[str] = []
        for i, page in enumerate(reader.pages):
            if i >= PDF_ATTACH_MAX_PAGES:
                pages.append(f"\n[PDF truncated at {PDF_ATTACH_MAX_PAGES} pages]")
                break
            pages.append(page.extract_text() or "")
        text = "\n".join(p for p in pages if p and p.strip())
    except Exception as exc:  # noqa: BLE001 — surfaced as a friendly 422
        raise GroqResearchError(
            f"{label}: not a readable PDF ({type(exc).__name__})"
        ) from exc
    if not text.strip():
        raise GroqResearchError(
            f"{label}: the PDF has no extractable text (scanned images need "
            "the OCR digitizer, not the research report)"
        )
    return text.strip()


def extract_attachment(name: str, data_url: str, budget_chars: int) -> Dict[str, Any]:
    """One data-URL attachment -> {name, kind, text, chars, truncated}.
    The FILE NAME is the truth for routing (.pdf handled here, .txt/.docx
    via doc_text — the same decode ladder the compose chat uses). The
    budget is the CALL'S remaining input budget, so a second attachment
    can never blow the TPM guard the first one obeyed."""
    label = (name or "document").strip()[:160]
    lowered = label.lower()
    if len(data_url) > (PDF_ATTACH_MAX_BYTES * 4 + 128):
        raise GroqResearchError(f"{label}: file is larger than the 2.5MB attachment cap")
    if lowered.endswith(".pdf") or "data:application/pdf" in (data_url or "")[:64]:
        header, _, b64 = data_url.partition(",")
        if not b64:
            raise GroqResearchError(f"{label}: not a base64 data URL")
        import base64 as _b64mod
        try:
            raw = _b64mod.b64decode(b64, validate=False)
        except Exception as exc:  # noqa: BLE001
            raise GroqResearchError(f"{label}: base64 decode failed") from exc
        if len(raw) > PDF_ATTACH_MAX_BYTES:
            raise GroqResearchError(f"{label}: file is larger than the 2.5MB attachment cap")
        text = _extract_pdf(raw, label)
        kind = "pdf"
    else:
        try:
            raw, doc_kind = decode_doc_data_url(data_url, label)
        except DocTextError as exc:  # the pdf decode law: friendly 422, never a stack
            raise GroqResearchError(str(exc)) from exc
        text = extract_text(raw, doc_kind)
        kind = doc_kind
        if not text.strip():
            raise GroqResearchError(f"{label}: the file decoded but holds no readable text")
    truncated = len(text) > budget_chars
    if truncated:
        text = text[:budget_chars] + _TRIM_NOTE.format(chars=budget_chars)
    return {"name": label, "kind": kind, "text": text,
            "chars": len(text), "truncated": truncated}


# --------------------------------------------------------------------------
# The strict JSON contract (TRAP 1: prompt-side, never response_format)
# --------------------------------------------------------------------------

SYSTEM_PROMPT = """You are QuillBytes' research analyst for educators. One turn, one job: \
produce a verified research report on the user's question.

HARD RULES:
1. SOURCES: Use the browser_search tool to research and VERIFY the facts. \
Collect at least 3 real, distinct sources with their true URLs. Never invent \
a source, URL, statistic or date. If search fails or disagrees, say so in \
the report instead of guessing.
2. MATH: Use the code_interpreter tool (Python) for EVERY probability \
computation — probabilities, expected values, scenario weights, confidence \
intervals, sensitivity checks. NEVER do probability math in your head. \
Every number in probabilityModel.results must come from a Python run; set \
pythonVerified=true only when that is literally true.
3. ATTACHED DOCUMENTS: if document text is provided, treat it as primary \
source material and cite it among the sources with url="attached-document".
4. OUTPUT: respond with ONE raw JSON object and NOTHING else — no markdown \
fences, no commentary before or after, no trailing commas. The JSON must \
have exactly this shape (all keys required; optional keys may be empty):
{
  "executiveSummary": "<= 120 words, the honest headline findings",
  "probabilityModel": {
    "question": "the quantitative question you modeled",
    "method": "the statistical approach, e.g. binomial / normal approximation / Monte Carlo",
    "assumptions": ["each modeling assumption, honestly stated"],
    "results": [
      {"name": "metric name", "value": <number or "string result">, "unit": "%", "note": "one-line reading"}
    ],
    "pythonVerified": true
  },
  "sections": [
    {"heading": "section title",
     "body": "2-4 paragraphs of prose (plain text, no markdown headings)",
     "bullets": ["optional key points"],
     "table": {"headers": ["col"], "rows": [["cell"]]},
     "callout": "optional one-sentence highlight"}
  ],
  "sources": [
    {"title": "real page/document title", "url": "https://...", "note": "what this source verified"}
  ]
}
5. LANGUAGE: write the report in the same language as the user's question \
(Urdu or Sindhi questions get Urdu/Sindhi reports; keep URLs and source \
titles in their original language). Use 3-5 sections plus the executive \
summary. Be concrete and useful to a teacher, not generic.
"""


def build_messages(question: str, doc_blocks: List[str]) -> List[Dict[str, str]]:
    parts: List[str] = []
    if doc_blocks:
        parts.append(
            "PRIMARY SOURCE MATERIAL attached by the teacher:\n" + "\n\n".join(doc_blocks)
        )
    parts.append(f"RESEARCH QUESTION: {question.strip()}")
    parts.append(
        "Now do the research (browser_search), run the probability math "
        "(code_interpreter), and answer with the single raw JSON object."
    )
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": "\n\n".join(parts)},
    ]


# --------------------------------------------------------------------------
# JSON extraction & repair (TRAP 1 continued)
# --------------------------------------------------------------------------

_FENCE_RE = re.compile(r"```(?:json)?\s*(.*?)```", re.DOTALL)


def strip_fences(text: str) -> str:
    """Model wrapper off the payload: fenced blocks, prose around the
    object, smart quotes at the edges. The first '{' to the last '}' is
    the candidate — a report that never opens a brace is unparseable."""
    if not text:
        return ""
    m = _FENCE_RE.search(text)
    if m and m.group(1).strip().startswith("{"):
        return m.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end <= start:
        return ""
    return text[start:end + 1]


def _local_repair(candidate: str) -> str:
    """Deterministic fixes for the two failure modes that survive the
    fence strip: trailing commas and full-width quotes from CJK text."""
    repaired = candidate.replace("\u201c", '"').replace("\u201d", '"')
    repaired = repaired.replace("\u2018", "'").replace("\u2019", "'")
    repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
    return repaired


def try_parse(text: str) -> Dict[str, Any]:
    candidate = strip_fences(text)
    if not candidate:
        raise ValueError("no JSON object found in the answer")
    attempts = [candidate, _local_repair(candidate)]
    for attempt in attempts:
        try:
            data = json.loads(attempt)
        except (json.JSONDecodeError, ValueError):
            continue
        if isinstance(data, dict):
            return data
    raise ValueError("answer did not decode to a JSON object")


REPAIR_SYSTEM = (
    "You repair broken JSON. The user gives you text that should be one "
    "JSON object. Return ONLY the corrected raw JSON object — no fences, "
    "no commentary, no changes to the content itself."
)


# --------------------------------------------------------------------------
# Header parsing for Trap 3 (429s)
# --------------------------------------------------------------------------

_RESET_SPAN_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(ms|s|m|h)?", re.IGNORECASE)


def _span_to_seconds(raw: str) -> Optional[float]:
    m = _RESET_SPAN_RE.search(raw or "")
    if not m:
        return None
    value = float(m.group(1))
    unit = (m.group(2) or "s").lower()
    return {"ms": value / 1000.0, "s": value, "m": value * 60.0,
            "h": value * 3600.0}[unit]


def retry_after_seconds(headers: Any) -> Optional[float]:
    """The honest wait: Retry-After (seconds or HTTP-date) first, then the
    x-ratelimit-reset-* hints Groq sends. None = unknown wait."""
    try:
        ra = headers.get("retry-after")
    except Exception:  # noqa: BLE001 — headers may be a plain dict
        ra = None
    if ra:
        ra = str(ra).strip()
        try:
            return max(0.0, float(ra))
        except ValueError:
            try:
                when = parsedate_to_datetime(ra)
                return max(0.0, (when.timestamp() - time.time()))
            except (TypeError, ValueError):
                pass
    for key in ("x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"):
        try:
            hint = headers.get(key)
        except Exception:  # noqa: BLE001
            hint = None
        if hint:
            secs = _span_to_seconds(str(hint))
            if secs is not None:
                return secs
    return None


# --------------------------------------------------------------------------
# The one call — plus the degradation ladder (Trap 3)
# --------------------------------------------------------------------------

def _post_chat(url: str, key: str, payload: Dict[str, Any]) -> Tuple[Dict[str, Any], float]:
    t0 = time.time()
    try:
        resp = httpx.post(
            url,
            headers={
                "Authorization": f"Bearer {key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=float(settings.GROQ_TIMEOUT_S),
        )
    except (httpx.TimeoutException, httpx.TransportError) as exc:
        raise GroqTransportError(f"Groq unreachable ({type(exc).__name__})") from exc
    elapsed_ms = int((time.time() - t0) * 1000)
    if resp.status_code in (401, 403):
        raise GroqAuthError("the Groq key was rejected (401/403) — check it in Settings or the deployment env")
    if resp.status_code == 429:
        wait = retry_after_seconds(resp.headers)
        detail = ""
        try:
            body = resp.json()
            detail = str(body.get("error", {}).get("message", ""))[:220]
        except (ValueError, AttributeError):
            detail = (resp.text or "")[:220]
        raise _RateLimitedHTTP(detail or "rate limited", wait)
    if resp.status_code >= 400:
        detail = (resp.text or "")[:300]
        raise GroqResearchError(f"Groq rejected the request (HTTP {resp.status_code}): {detail}")
    try:
        return resp.json(), elapsed_ms
    except ValueError as exc:
        raise GroqTransportError("Groq returned a non-JSON body") from exc


class _RateLimitedHTTP(Exception):
    """Internal: a 429 straight off the wire — carries the parsed wait."""

    def __init__(self, message: str, wait: Optional[float]) -> None:
        super().__init__(message)
        self.wait = wait


def _content_of(data: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
    choices = data.get("choices") or []
    if not choices:
        raise GroqTransportError("Groq answer carried no choices")
    message = choices[0].get("message") or {}
    content = message.get("content") or ""
    usage = data.get("usage") or {}
    if not content.strip():
        raise GroqParseError("the model returned empty content", "")
    return content, usage


# --------------------------------------------------------------------------
# THE BYOK LAW, GROQ EDITION (the paper engine rides Groq too now): the
# frontend already attaches X-Groq-Key on EVERY call; the compose turn
# routes arm this contextvar with the teacher's key, and the paper
# engine's stages read it through resolved_groq_key (BYOK first, the env
# GROQ_API_KEY as the platform fallback). Never logged, never echoed.
# --------------------------------------------------------------------------
GROQ_BYOK_KEY_VAR: ContextVar[str] = ContextVar("groq_byok_key", default="")


def arm_groq_byok(raw: Optional[str]) -> None:
    """Arm the teacher's Groq key for this request's context (the compose
    routes call this with the X-Groq-Key header value)."""
    GROQ_BYOK_KEY_VAR.set((raw or "").strip())


def resolved_groq_key(user_key: Optional[str] = None) -> str:
    """The one key resolution: explicit arg -> the armed BYOK key -> the
    platform env. Empty string = no usable key anywhere."""
    return (
        (user_key or "").strip()
        or GROQ_BYOK_KEY_VAR.get().strip()
        or (settings.GROQ_API_KEY or "").strip()
    )


def chat_call(key: str, payload: Dict[str, Any]) -> Tuple[Dict[str, Any], int]:
    """ONE Groq chat.completions call — the paper engine's stage wire.
    Returns (raw response dict, elapsed_ms); raises the same typed errors
    as the research pipeline (GroqAuthError / _RateLimitedHTTP with the
    parsed retry-after / GroqTransportError / GroqResearchError)."""
    url = settings.GROQ_BASE_URL.rstrip("/") + "/chat/completions"
    return _post_chat(url, key, payload)


def content_of(data: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
    """Public pass-through of _content_of for engine callers."""
    return _content_of(data)


def citations_of(data: Dict[str, Any]) -> List[Dict[str, str]]:
    """The browser_search annotations — real title+url pairs when the
    provider carried them (the OpenAI-compatible annotations shape).
    An empty list is honest: the caller's research event already speaks
    the truth when grounding surfaced nothing."""
    out: List[Dict[str, str]] = []
    try:
        message = ((data.get("choices") or [{}])[0].get("message") or {})
        for ann in message.get("annotations") or []:
            cit = ann.get("url_citation") or {}
            url = str(cit.get("url") or "").strip()
            if not url:
                continue
            out.append({
                "title": str(cit.get("title") or url)[:160],
                "url": url,
            })
    except (AttributeError, IndexError, TypeError):
        return []
    seen: set = set()
    deduped: List[Dict[str, str]] = []
    for c in out:
        if c["url"] in seen:
            continue
        seen.add(c["url"])
        deduped.append(c)
    return deduped


def run_research(question: str, doc_blocks: List[str],
                 user_key: Optional[str],
                 model_pick: str = DEFAULT_RESEARCH_MODEL_PICK) -> Dict[str, Any]:
    """THE PIPELINE: key resolution -> one primary call (the ladder under
    the teacher's engine pick) -> parse with repair -> normalized report
    dict. Never logs keys, never returns raw HTML from the model (Trap 2 —
    the app renders)."""
    key = (user_key or "").strip() or (settings.GROQ_API_KEY or "").strip()
    if not key:
        raise GroqAuthError(
            "no Groq key configured — paste one in Settings -> AI Key "
            "(it rides the X-Groq-Key header) or set GROQ_API_KEY server-side"
        )
    picked_model = resolve_research_model(model_pick)
    url = settings.GROQ_BASE_URL.rstrip("/") + "/chat/completions"
    messages = build_messages(question, doc_blocks)
    cap = float(settings.GROQ_RETRY_MAX_WAIT_S)

    def _payload(model: str) -> Dict[str, Any]:
        return {
            "model": model,
            "messages": messages,
            "temperature": settings.GROQ_TEMPERATURE,
            "top_p": settings.GROQ_TOP_P,
            "reasoning_effort": settings.GROQ_REASONING_EFFORT,
            "reasoning_format": "parsed",
            "max_completion_tokens": settings.GROQ_MAX_COMPLETION_TOKENS,
            "tools": GROQ_TOOLS,
        }

    ladder = research_ladder(picked_model)
    last_wait: Optional[float] = None
    data: Optional[Dict[str, Any]] = None
    usage: Dict[str, Any] = {}
    model_used = ""
    degraded = False
    total_ms = 0

    for idx, model in enumerate(ladder):
        try:
            data, ms = _post_chat(url, key, _payload(model))
            total_ms += ms
            model_used = model
            degraded = idx > 0
            break
        except _RateLimitedHTTP as rl:
            wait = rl.wait if rl.wait is not None else cap
            last_wait = wait
            if wait <= cap and idx == 0:
                # The one policy wait: short 429 on the primary is slept
                # off once (same model), the app's visible-retry spirit.
                time.sleep(min(wait, cap) + 0.5)
                try:
                    data, ms = _post_chat(url, key, _payload(model))
                    total_ms += ms
                    model_used = model
                    break
                except _RateLimitedHTTP:
                    continue  # degrade to the fallback model
            # Long wait or fallback also limited -> honest rate-limited exit
            if idx + 1 < len(ladder):
                continue
            raise RateLimitedError(
                "Groq rate limit — the wait exceeds the server's backoff policy",
                # display-bound: a wild provider hint (e.g. a far HTTP-date)
                # must never render as "2300000000s baad dobara chalayein"
                retry_after_s=round(min(wait, 3600.0), 1) if wait else None,
                model_tried=model,
            )

    if data is None:
        # Ladder exhausted without a usable answer (every attempt 429'd
        # with an unknown wait) — report the last known wait honestly.
        raise RateLimitedError(
            "Groq rate limit persisted across the model ladder",
            retry_after_s=round(last_wait, 1) if last_wait else None,
            model_tried=ladder[-1],
        )

    content, usage = _content_of(data)

    # TRAP 1 completion: parse with local repair, then ONE tool-free repair
    # call before admitting defeat (the repair never sees the tools —
    # its only job is JSON surgery on the raw answer).
    try:
        report = try_parse(content)
    except ValueError:
        repair_payload = {
            "model": model_used,
            "messages": [
                {"role": "system", "content": REPAIR_SYSTEM},
                {"role": "user", "content": content[: settings.GROQ_INPUT_MAX_CHARS]},
            ],
            "temperature": 0.0,
            "max_completion_tokens": settings.GROQ_MAX_COMPLETION_TOKENS,
        }
        try:
            fixed, ms = _post_chat(url, key, repair_payload)
            total_ms += ms
            fixed_content, _ = _content_of(fixed)
            report = try_parse(fixed_content)
        except (ValueError, GroqTransportError, _RateLimitedHTTP, GroqAuthError):
            raise GroqParseError(
                "the answer never became valid JSON even after repair",
                snippet=content[:400],
            )

    return {
        "report": _normalize_report(report, question),
        "meta": {
            "model_used": model_used,
            "picked_model": picked_model,
            "degraded": degraded,
            "primary_model": settings.GROQ_MODEL,
            "fallback_model": settings.GROQ_FALLBACK_MODEL,
            "elapsed_ms": total_ms,
            "usage": usage,
            "tools": [t.get("type") for t in GROQ_TOOLS],
            "input_max_chars": settings.GROQ_INPUT_MAX_CHARS,
            "reasoning_effort": settings.GROQ_REASONING_EFFORT,
        },
    }


# --------------------------------------------------------------------------
# Normalization — the renderer's contract, defensively enforced
# --------------------------------------------------------------------------

_URL_RE = re.compile(r"^https?://", re.IGNORECASE)
_RTL_RE = re.compile(r"[\u0600-\u06FF]")


def _as_list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


def _clean_source(src: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(src, dict):
        return None
    title = str(src.get("title") or "").strip()[:200]
    url = str(src.get("url") or "").strip()
    if not _URL_RE.match(url):
        url = ""
    if not title and not url:
        return None
    return {
        "title": title or url,
        "url": url,
        "note": str(src.get("note") or "").strip()[:300],
    }


def _clean_section(sec: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(sec, dict):
        return None
    heading = str(sec.get("heading") or "").strip()[:160]
    body = str(sec.get("body") or "").strip()
    bullets = [str(b).strip()[:400] for b in _as_list(sec.get("bullets"))
               if str(b).strip()]
    table = None
    raw_table = sec.get("table")
    if isinstance(raw_table, dict):
        headers = [str(h).strip()[:120] for h in _as_list(raw_table.get("headers"))]
        rows = [
            [str(c).strip()[:200] for c in _as_list(r)]
            for r in _as_list(raw_table.get("rows"))
            if _as_list(r)
        ]
        if headers and rows:
            table = {"headers": headers, "rows": rows[:40]}
    callout = str(sec.get("callout") or "").strip()[:300]
    if not (heading or body or bullets or table or callout):
        return None
    return {
        "heading": heading or "Section",
        "body": body,
        "bullets": bullets,
        "table": table,
        "callout": callout,
    }


def _normalize_report(data: Dict[str, Any], question: str) -> Dict[str, Any]:
    """Defensive shaping: whatever the model produced becomes the exact
    dict the A4 renderer types demand — missing keys default, junk is
    dropped, nothing ever throws into a 500 after a successful call."""
    pm_raw = data.get("probabilityModel") if isinstance(data.get("probabilityModel"), dict) else {}
    results = []
    for r in _as_list(pm_raw.get("results")):
        if not isinstance(r, dict):
            continue
        name = str(r.get("name") or "").strip()[:120]
        if not name:
            continue
        value = r.get("value")
        if not isinstance(value, (int, float, str)) or isinstance(value, bool):
            value = str(value) if value is not None else ""
        results.append({
            "name": name,
            "value": value,
            "unit": str(r.get("unit") or "").strip()[:20],
            "note": str(r.get("note") or "").strip()[:300],
        })
    probability_model = {
        "question": str(pm_raw.get("question") or question).strip()[:400],
        "method": str(pm_raw.get("method") or "").strip()[:300],
        "assumptions": [str(a).strip()[:400] for a in _as_list(pm_raw.get("assumptions"))
                        if str(a).strip()][:12],
        "results": results[:20],
        "pythonVerified": bool(pm_raw.get("pythonVerified")),
    }
    sections = [s for s in (_clean_section(x) for x in _as_list(data.get("sections")))
                if s][:10]
    sources = [s for s in (_clean_source(x) for x in _as_list(data.get("sources")))
               if s][:30]
    joined = " ".join([
        str(data.get("executiveSummary") or ""), probability_model["question"],
        probability_model["method"],
        *[s["heading"] for s in sections],
    ])
    return {
        "executiveSummary": str(data.get("executiveSummary") or "").strip()[:1200],
        "probabilityModel": probability_model,
        "sections": sections,
        "sources": sources,
        "rtl": bool(_RTL_RE.search(joined)),
    }


def research_status() -> Dict[str, Any]:
    """GET /research/status — availability truth WITHOUT any key material:
    whether the platform env carries a key (the BYOK header works either
    way) plus the honest knobs the Settings pane shows."""
    return {
        "ok": True,
        "env_key_configured": bool((settings.GROQ_API_KEY or "").strip()),
        "model": settings.GROQ_MODEL,
        "fallback_model": settings.GROQ_FALLBACK_MODEL,
        "selectable_models": RESEARCH_MODEL_REGISTRY,
        "default_model_pick": DEFAULT_RESEARCH_MODEL_PICK,
        "tools": [t.get("type") for t in GROQ_TOOLS],
        "reasoning_effort": settings.GROQ_REASONING_EFFORT,
        "temperature": settings.GROQ_TEMPERATURE,
        "top_p": settings.GROQ_TOP_P,
        "max_completion_tokens": settings.GROQ_MAX_COMPLETION_TOKENS,
        "input_max_chars": settings.GROQ_INPUT_MAX_CHARS,
        "free_tier_note": (
            "Groq free tier (~8k TPM) — completion cap is reduced from the "
            "32768 spec ceiling; raise GROQ_MAX_COMPLETION_TOKENS and "
            "GROQ_INPUT_MAX_CHARS on a paid tier"
        ),
    }
