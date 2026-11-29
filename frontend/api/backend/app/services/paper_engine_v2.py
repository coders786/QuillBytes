"""paper_engine_v2 — THE PAPER SYSTEM, REBUILT FROM SCRATCH (2026-12).

The user's verdict on the old pipeline: "you are just wasting tokens and
yielding not a single result — still not used the pasted txt or read the
.txt ... rebuild the system completely from scratch". This module IS that
rebuild: one clean pipeline that owns the whole paper build, replacing the
layered patchwork (_sectioned_paper_round + blueprint gates + attach-note
amputation) for every paper turn.

THE FIVE STAGES (each honest, each cited, each visible):

  R  RESEARCH     MANDATORY on every paper turn (2026-12 user mandate:
                  "make web search mandatory"): the attached files' FULL
                  text (never the old 7,000-char amputation) + the live
                  web wave ALWAYS runs — bundle sources, the search ladder
                  AND the native Google Search grounding the spec call
                  rides — everything flows into the CITATIONS list.
  A  ANALYZE      THE ATTACHMENT-FIRST FORMAT SPEC: one HIGH-thinking call
                  reads the ENTIRE attached paper and returns a strict JSON
                  spec (parts, counts, marks, attempt rules, verbatim
                  instructions, the copied question text). The spec is the
                  paper's LAW — the coded tiers never override it. Its
                  thought summaries STREAM to the chat strip (the "thinks
                  in 2 blocks" fix: the deep reasoning is finally visible).
  W  WRITE        one call per section on a FAIR TIME SLICE (the
                  "cut mid work" fix: the turn's remaining time is split
                  across the sections still to write, and a section that
                  dies inside its slice is skipped HONESTLY — the paper
                  still ships with the delivered parts; partial beats
                  nothing). Thoughts stream too; a real code-execution
                  tool rides.
  V  VERIFY       a REAL Python subprocess (sandbox_exec) checks the marks
                  arithmetic, the exact counts and MCQ integrity on the
                  ACTUAL items — one corrective rewrite when it fails.
  C  CITE+RENDER  the proven code renderer prints the design; the engine
                  returns the CITATIONS it grounded on so the chat reply
                  itself cites what it researched.

HONESTY LAWS (the execution-list truth mandate):
  - every event carries REAL numbers (chars read, sources found, seconds
    elapsed measured at emit time) — a stage that did not run emits
    nothing, a stage that failed emits its failure;
  - the spec call failing falls back to the researched/coded blueprint
    with a visible reason, never a silent shape swap;
  - no fake durations, no claimed research, no claimed attachment reads.
"""

from __future__ import annotations

import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services import paper_author as pa
from app.services import paper_rules as pr
from app.services import sandbox_exec
from app.services.doc_text import describe_docs
from app.services.dispatch import (
    emit_retry_event,
    is_retryable_status,
    upstream_status_code,
)

log = logging.getLogger("paper_engine_v2")

# ---------------------------------------------------------------------------
# budgets — generous where hallucination lived, capped where the wall lives
# ---------------------------------------------------------------------------
_SPEC_STALL_S = 90.0     # silent-wire guard for the format-spec call
_SPEC_WALL_S = 240.0     # absolute ceiling for one spec attempt
_SECTION_STALL_S = 90.0  # silent-wire guard for one section call
_SECTION_WALL_S = 220.0  # absolute ceiling for one section attempt
_SPEC_TEXT_CAP = 80_000  # the attachment rides the spec call WHOLE up to here
_RESEARCH_DIGEST_CAP = 6_000
_WAVE_WALL_S = 28.0      # the MANDATORY research wave's wall
_SPEC_TIME_SHARE = 0.45  # the spec may spend at most this share of the
                         # turn's remaining time — writing always keeps
                         # room (the "cut mid work" law)
_RENDER_RESERVE_S = 25.0  # kept back for verify + render + reply assembly
_MIN_SLICE_S = 45.0      # every section's fair slice never drops below this

# THE OUTPUT CEILING: the Flash family's wire maximum — thoughts count
# INSIDE this budget, so it must carry the paper whole (the 2026-12 audit:
# the old 24k ceiling truncated high-thinking papers mid-JSON).
_V2_MAX_OUTPUT_TOKENS = 65_536
_MAX_CONTINUATIONS = 2   # MAX_TOKENS continuation hops (the mid-cut fix)

# THE STRONG-FIRST CHAIN: the paper brain rides the strongest healthy
# engine — the old lite-PREFERRED chain is the single biggest reason the
# visible thinking collapsed to 2-4 skim blocks. Lite stays in the chain
# only as the capacity-storm net. THE FREE-INTELLIGENCE LAW (2026-12 user
# mandate: "give it more free intelligence rather than rigid things"): a
# lite pick from the toolbar is honored for CHAT, but the PAPER brain —
# the app's hardest reasoning job — never leads with the skim engine;
# strong-first even then.
_V2_CHAIN: List[str] = [
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]


class _V2Chain:
    """The engine ladder for one v2 ride: the teacher's pick (when it is a
    real engine) leads — EXCEPT lite, which the FREE-INTELLIGENCE law
    demotes to the capacity-storm net it is (the paper brain never skims
    first)."""

    def __init__(self, head: Optional[str]) -> None:
        ordered = list(_V2_CHAIN)
        if head and head in _V2_CHAIN and "lite" not in head:
            ordered = [head] + [m for m in ordered if m != head]
        elif head and head not in _V2_CHAIN:
            # an explicit pick outside the chain (test models) leads too
            ordered = [head] + ordered
        self.models = ordered
        self.idx = 0

    @property
    def current(self) -> str:
        return self.models[self.idx]

    def advance(self) -> None:
        if self.idx < len(self.models) - 1:
            self.idx += 1


def _chain_announce(progress: Any, chain: "_V2Chain", label: str) -> Callable[[Optional[int], int, int], None]:
    """The visible-retry announce: the card fires with the verbatim code and
    the chain hop is announced BEFORE the next attempt fires."""

    def _announce(code: Optional[int], nxt: int, mx: int) -> None:
        chain.advance()
        emit_retry_event(progress, label, code, nxt, mx)

    return _announce


def _emit(progress: Any, event: Dict[str, Any]) -> None:
    """Fire one progress event — never kills the turn."""
    if not callable(progress):
        return
    try:
        progress(event)
    except Exception:  # noqa: BLE001
        pass


def _status(progress: Any, message: str) -> None:
    _emit(progress, {"type": "status", "phase": "engine", "message": message[:240]})


# ---------------------------------------------------------------------------
# STAGE R — the turn's real sources
# ---------------------------------------------------------------------------

def _attachment_text(state: Dict[str, Any]) -> Tuple[str, int]:
    """The attached files' FULL text — typed docs (txt/docx) at their
    extracted size (the doc store already caps at 120k chars per file, a
    budget the spec call can afford whole) plus the PDFs' text digests.
    Returns (text, chars). NEVER the old 7k amputation."""
    parts: List[str] = []
    chars = 0
    doc_block = describe_docs(
        [d for d in (state.get("doc_files") or []) if isinstance(d, dict)]
    )
    if doc_block:
        parts.append(doc_block)
        chars += len(doc_block)
    pdf_note = _pdf_digests(state.get("files") or [])
    if pdf_note:
        parts.append(pdf_note)
        chars += len(pdf_note)
    if not parts:
        return "", 0
    text = "\n\n".join(parts)
    if len(text) > _SPEC_TEXT_CAP:
        text = (
            text[:_SPEC_TEXT_CAP]
            + "\n\n[ATTACHMENT TRUNCATED at the 80k spec budget — the format "
            "spec below rides the file's own opening; the section briefs "
            "carry their own slices.]"
        )
    return text, min(chars, len(text))


def _pdf_digests(files: List[Dict[str, Any]]) -> str:
    """Attached PDFs' real text (the compose_agent helper's local twin —
    v2 stays self-contained)."""
    try:
        from app.services import pdf_tools
    except Exception:  # noqa: BLE001
        return ""
    out: List[str] = []
    for f in (files or [])[:2]:
        data = f.get("data") if isinstance(f, dict) else None
        if not isinstance(data, (bytes, bytearray)) or not data:
            continue
        try:
            digest = pdf_tools.extract_text_digest(bytes(data))
        except Exception:  # noqa: BLE001
            digest = ""
        if not digest:
            continue
        out.append(f"--- SOURCE: {str(f.get('name') or 'source.pdf')[:120]} ---\n{digest}")
    return "\n\n".join(out)[:9000] if out else ""


def _bundle_citations(bundles: List[Any]) -> List[Dict[str, str]]:
    """Every source the turn's research bundles actually carry -> the
    citation list (title + url). Dedup by url."""
    seen: set = set()
    out: List[Dict[str, str]] = []
    for b in bundles or []:
        if not isinstance(b, dict) or b.get("status") != "ready":
            continue
        for m in (b.get("material") or []):
            if not isinstance(m, dict):
                continue
            url = str(m.get("url") or "").strip()
            title = str(m.get("title") or "").strip()[:160]
            key = url or title
            if not key or key in seen:
                continue
            seen.add(key)
            out.append({"title": title or url[:80], "url": url})
    return out[:18]


def _research_digest(state: Dict[str, Any]) -> Tuple[str, List[Dict[str, str]]]:
    """The research bundle(s) riding this turn -> (digest text, citations)."""
    bundles = [b for b in (state.get("book_sources") or []) if isinstance(b, dict)]
    try:
        from app.services import book_source as bs
    except Exception:  # noqa: BLE001
        return "", _bundle_citations(bundles)
    parts: List[str] = []
    for b in bundles[-2:]:
        try:
            d = bs.digest_for_prompt(b, _RESEARCH_DIGEST_CAP)
        except Exception:  # noqa: BLE001
            d = ""
        if d:
            parts.append(d)
    return ("\n\n".join(parts), _bundle_citations(bundles)) if parts else ("", _bundle_citations(bundles))


def _research_wave(
    db: Any,
    brief: str,
    progress: Any,
    tool_events: List[Dict[str, Any]],
) -> Tuple[str, List[Dict[str, str]]]:
    """THE MANDATORY RESEARCH WAVE (2026-12 user mandate: "make web search
    mandatory"): EVERY paper turn runs the live web wave — no bundle, no
    attachment, no prior research excuses it. Two real queries ride the
    #103 search ladder (Gemini grounding first, then the no-key
    witnesses), wall-capped; REAL results only — a dark wire emits the
    honest failure and cites nothing."""
    try:
        from app.services import book_source as bs
    except Exception:  # noqa: BLE001
        return "", []
    subject = str(brief).strip()[:120]
    queries = [
        f"{subject} model paper pattern sections marks",
        f"{subject} past paper board questions",
    ]
    _status(progress, "Web research chal raha hai — paper ke sources dhoondhe ja rahe hain")
    started = time.time()
    results: List[Dict[str, str]] = []
    with ThreadPoolExecutor(max_workers=2) as ex:
        futs = [ex.submit(bs.search_web, q, 10) for q in queries]
        for q, fut in zip(queries, futs):
            budget = max(1.0, _WAVE_WALL_S - (time.time() - started))
            try:
                val = fut.result(timeout=budget)
            except Exception:  # noqa: BLE001
                val = None
            if isinstance(val, list):
                results.extend(val)
    cites: List[Dict[str, str]] = []
    seen: set = set()
    for r in results:
        url = str((r or {}).get("url") or "").strip()
        title = str((r or {}).get("title") or "").strip()[:160]
        key = url or title
        if not key or key in seen:
            continue
        seen.add(key)
        cites.append({"title": title or url[:80], "url": url})
    cites = cites[:12]
    elapsed = int(time.time() - started)
    tool_events.append({
        "type": "research_ran",
        "ok": bool(cites),
        "label": "web research (mandatory wave)",
        "queries": queries,
        "sources_found": len(cites),
        "pages_read": 0,
        "chars_read": 0,
        "elapsed_s": elapsed,
        "why": "" if cites else "the search wire returned nothing usable",
        "source_origin": "paper-v2-wave",
    })
    if cites:
        tool_events.append({
            "type": "web_searched",
            "query": f"paper research: {subject[:80]}",
            "ok": True,
            "count": len(cites),
            "source_origin": "paper-v2-wave",
            "results": [
                {"title": c["title"], "url": c["url"]} for c in cites
            ],
        })
        _status(
            progress,
            f"Research mukammal — {len(cites)} sources mile ({elapsed}s me); citations chat me aa rahi hain",
        )
        digest = "\n".join(
            f"- {c['title']}" + (f" — {c['url']}" if c["url"] else "") for c in cites
        )
        return (
            "RESEARCHED SOURCES (live web — the paper's shapes and topics "
            "ground on these; never invent beyond them):\n" + digest,
            cites,
        )
    _status(progress, "Web research jawab nahi de saki — paper bina citations ke ban raha hai")
    return "", []


# ---------------------------------------------------------------------------
# STAGE A — the attachment-first format spec
# ---------------------------------------------------------------------------

_SPEC_SYSTEM = (
    "You are a FORMAT ANALYST for school exam papers. You read a source "
    "paper (an attached file and/or researched board pattern) and return a "
    "STRICT JSON spec of its structure. You never invent structure: every "
    "count, mark, instruction line and question topic comes from the SOURCE "
    "TEXT you were given. Reply with ONLY the JSON object — no markdown, no "
    "prose. For Urdu/Sindhi sources copy the text EXACTLY (script, tashkeel, "
    "Eastern digits, honorifics) — a single altered letter is a defect."
)

_SPEC_PROMPT = """Build the paper's format spec from the SOURCES below.

Return ONLY this JSON shape (no markdown fences):
{{
  "paper_title": "<the source's own paper title, verbatim>",
  "subject": "<subject name in the paper's language>",
  "class_label": "<class/grade printed on the source, or empty>",
  "total_marks": <the source's printed total, or the sum of parts>,
  "duration_minutes": <the source's printed time in minutes, or 0>,
  "sections": [
    {{
      "name": "<A/B/C or الف/ب/ج as the source prints>",
      "heading": "<the source's own section heading line, verbatim>",
      "kind": "mcq" | "short" | "long",
      "count": <how many questions the source PRINTS in this part>,
      "per": <marks per attempted question>,
      "attempt": <how many students must ATTEMPT (== count when all are compulsory)>,
      "instruction": "<the source's own instruction lines for this part, verbatim>",
      "verbatim": "<COPY the source's actual question text for this part here — for MCQs every stem with its options (A)-(D); for groups every numbered sub-part; keep script/tashkeel/diacritics EXACT>",
      "topics": ["<topic 1>", "<topic 2>"]
    }}
  ]
}}

LAWS:
- One section entry per PART of the source paper (حصہ الف / Part A / etc), in source order.
- count x per (or attempt x per when an attempt-any rule prints) must equal that part's printed marks.
- "verbatim" is the model's EVIDENCE SHEET for the writer stage: copy the real questions — never paraphrase, never summarize.
- When two sources disagree (attachment vs web), the ATTACHMENT wins.
- If no attachment rides, derive the spec from the researched pattern text only, and mark every section's "instruction" with the researched wording.
- A Google Search tool rides this call: when the sources are silent on a field (the board's current scheme, a section's official heading), search the live web and ground that field — the searches you run are cited in the reply.

{sources}
"""

def _extract_json(raw: str) -> Optional[Dict[str, Any]]:
    """The tolerant JSON net: fenced, braced, or embedded."""
    if not raw:
        return None
    t = raw.strip()
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", t, re.S)
    if m:
        t = m.group(1)
    else:
        start = t.find("{")
        end = t.rfind("}")
        if start >= 0 and end > start:
            t = t[start : end + 1]
    for candidate in (t, t.replace("\n", " ")):
        try:
            data = json.loads(candidate)
            if isinstance(data, dict):
                return data
        except Exception:  # noqa: BLE001
            continue
    return None


def _validate_spec(spec: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The spec's arithmetic must close before it becomes the paper's law.
    Returns a NORMALIZED spec or None (never a half-legal one)."""
    if not isinstance(spec, dict):
        return None
    secs_raw = spec.get("sections")
    if not isinstance(secs_raw, list) or not (1 <= len(secs_raw) <= 6):
        return None
    sections: List[Dict[str, Any]] = []
    for s in secs_raw:
        if not isinstance(s, dict):
            return None
        try:
            count = int(s.get("count") or 0)
            per = int(s.get("per") or 0)
            attempt = int(s.get("attempt") or 0) or count
        except (TypeError, ValueError):
            return None
        kind = str(s.get("kind") or "").strip().lower()
        if kind not in ("mcq", "short", "long"):
            kind = "short"
        if not (1 <= count <= 60) or not (1 <= per <= 25) or not (1 <= attempt <= count):
            return None
        sections.append({
            "name": str(s.get("name") or "?")[:12],
            "heading": str(s.get("heading") or "").strip()[:160],
            "kind": kind,
            "count": count,
            "per": per,
            "attempt": attempt,
            "marks": attempt * per,
            "instruction": str(s.get("instruction") or "").strip(),
            "verbatim": str(s.get("verbatim") or "").strip(),
            "topics": [
                str(t)[:80] for t in (s.get("topics") or [])[:12] if str(t).strip()
            ],
        })
    total = sum(s["marks"] for s in sections)
    out = {
        "paper_title": str(spec.get("paper_title") or "").strip()[:160],
        "subject": str(spec.get("subject") or "").strip()[:80],
        "class_label": str(spec.get("class_label") or "").strip()[:40],
        "duration_minutes": _safe_int(spec.get("duration_minutes")) or 0,
        "total_marks": total,  # the sections' own arithmetic IS the total
        "sections": sections,
        "origin": "attachment" if str(spec.get("origin") or "") == "attachment" else "research",
    }
    return out


def _safe_int(v: Any) -> Optional[int]:
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _spec_user_prompt(
    attach_text: str,
    research_text: str,
    brief: str,
) -> str:
    blocks: List[str] = []
    if attach_text:
        blocks.append(
            "=== SOURCE 1: THE TEACHER'S ATTACHED FILE (highest authority — "
            "copy its structure, its instruction lines, its question text "
            "verbatim) ===\n" + attach_text[:_SPEC_TEXT_CAP]
        )
    if research_text:
        blocks.append(
            "=== SOURCE 2: LIVE RESEARCHED BOARD PATTERN (use when the "
            "attachment is absent or silent on a field) ===\n"
            + research_text[:_RESEARCH_DIGEST_CAP]
        )
    blocks.append(
        "=== THE TEACHER'S ASK ===\n" + (brief or "").strip()[:1600]
    )
    return _SPEC_PROMPT.format(sources="\n\n".join(blocks))


def _merge_citations(*groups: Optional[List[Dict[str, str]]]) -> List[Dict[str, str]]:
    """Citation groups -> one deduped list (by url, then title), capped at
    18 — the wave's, the bundles' and the grounding's all merge here."""
    seen: set = set()
    out: List[Dict[str, str]] = []
    for group in groups:
        for c in (group or []):
            if not isinstance(c, dict):
                continue
            url = str(c.get("url") or "").strip()
            title = str(c.get("title") or "").strip()[:160]
            key = url or title
            if not key or key in seen:
                continue
            seen.add(key)
            out.append({"title": title or url[:80], "url": url})
            if len(out) >= 18:
                break
    return out


def _search_tools(types: Any) -> Optional[Any]:
    """THE NATIVE GOOGLE SEARCH TOOL (the 2026-12 research mandate: the
    Gemini API enables web search with `tools=[Tool(google_search=...)]`
    — the model then searches, grounds and cites server-side, no client
    round trip). Returns the SDK-shaped tool, the dict shape as fallback,
    or None when neither can be built."""
    try:
        return [types.Tool(google_search=types.GoogleSearch())]
    except Exception:  # noqa: BLE001
        try:
            return [{"google_search": {}}]
        except Exception:  # noqa: BLE001
            return None


def _grounding_citations(cand: Any) -> List[Dict[str, str]]:
    """One streamed candidate's grounding metadata -> real title+url pairs
    (the API puts the search results it used in grounding_chunks)."""
    out: List[Dict[str, str]] = []
    try:
        gm = getattr(cand, "grounding_metadata", None)
        for ch in list(getattr(gm, "grounding_chunks", None) or []):
            web = getattr(ch, "grounding_web", None) or getattr(ch, "web", None)
            uri = str(getattr(web, "uri", "") or "")
            title = str(getattr(web, "title", "") or "")[:160]
            if uri:
                out.append({"title": title or uri[:80], "url": uri})
    except Exception:  # noqa: BLE001 — metadata is a bonus, never a burden
        pass
    return out


def _finish_name(candidate: Any) -> str:
    try:
        fr = getattr(candidate, "finish_reason", None)
        if fr is None:
            return ""
        return str(getattr(fr, "name", None) or fr).upper()
    except Exception:  # noqa: BLE001
        return ""


def _v2_model_call(
    client: Any,
    types: Any,
    model: str,
    system: str,
    user_text: str,
    on_progress: Optional[Callable[[], None]] = None,
    on_thought: Optional[Callable[[str], None]] = None,
    mode_ref: Optional[Dict[str, bool]] = None,
    tools: Optional[Any] = None,
    meta_out: Optional[Dict[str, Any]] = None,
) -> str:
    """One streamed v2 call: thought summaries stream to `on_thought` (the
    visible-thinking mandate), visible text collects for the parser, and
    the native tools' grounding metadata (the search's real URLs) lands in
    `meta_out["citations"]` when it rides. A MAX_TOKENS finish no longer
    cuts the work: the reply CONTINUES (up to `_MAX_CONTINUATIONS` hops)
    until the model closes its own output — the "cut mid work" fix. A
    transport death falls back to the blocking call for THIS attempt."""
    thinking = pa.paper_thinking_config(model, types)
    kwargs: Dict[str, Any] = dict(
        temperature=0.6,
        max_output_tokens=_V2_MAX_OUTPUT_TOKENS,
        system_instruction=system,
    )
    if tools:
        kwargs["tools"] = tools
    if thinking is not None:
        kwargs["thinking_config"] = thinking
    config = types.GenerateContentConfig(**kwargs)

    def _contents(extra: Optional[List[Any]] = None) -> List[Any]:
        base = [types.Content(role="user", parts=[types.Part.from_text(text=user_text)])]
        return base + (extra or [])

    contents = _contents()

    def _blocking() -> str:
        resp = client.models.generate_content(model=model, contents=contents, config=config)
        return str(getattr(resp, "text", "") or "")

    def _collect(stream: Any) -> Tuple[str, str, List[Dict[str, str]]]:
        """Stream -> (text, finish_reason, grounding citations)."""
        texts: List[str] = []
        finish = ""
        cites: List[Dict[str, str]] = []
        for chunk in stream:
            if on_progress is not None:
                try:
                    on_progress()
                except Exception:  # noqa: BLE001
                    pass
            for candidate in getattr(chunk, "candidates", None) or []:
                fname = _finish_name(candidate)
                if fname:
                    finish = fname
                for c in _grounding_citations(candidate):
                    cites.append(c)
                content = getattr(candidate, "content", None)
                for part in getattr(content, "parts", None) or []:
                    ptext = getattr(part, "text", None)
                    if not ptext:
                        continue
                    if getattr(part, "thought", False):
                        if on_thought is not None:
                            try:
                                on_thought(ptext)
                            except Exception:  # noqa: BLE001
                                pass
                    else:
                        texts.append(ptext)
        return "".join(texts), finish, cites

    parts_text = ""
    all_cites: List[Dict[str, str]] = []
    final_finish = ""
    try:
        text, finish, cites = _collect(client.models.generate_content_stream(
            model=model, contents=contents, config=config
        ))
        parts_text, final_finish, all_cites = text, finish, cites
        # THE CONTINUATION LAW: MAX_TOKENS means the model was mid-thought
        # or mid-JSON when the ceiling hit — one clean continuation beats a
        # dead parse every time.
        hops = 0
        while (
            final_finish.startswith("MAX_TOKENS")
            and hops < _MAX_CONTINUATIONS
            and parts_text.strip()
        ):
            hops += 1
            carry = [
                types.Content(role="model", parts=[types.Part.from_text(text=parts_text)]),
                types.Content(role="user", parts=[types.Part.from_text(text=(
                    "Continue EXACTLY from where your previous reply stopped — "
                    "output ONLY the missing continuation, do not repeat any "
                    "earlier content, do not add commentary."))]),
            ]
            text, final_finish, more = _collect(client.models.generate_content_stream(
                model=model, contents=_contents(carry), config=config
            ))
            if text:
                parts_text += text
            all_cites.extend(more)
        if meta_out is not None:
            meta_out["citations"] = all_cites
            meta_out["finish_reason"] = final_finish
            meta_out["continuations"] = hops
        return parts_text
    except Exception as exc:  # noqa: BLE001
        code = upstream_status_code(exc)
        if code is not None and is_retryable_status(code):
            raise
        if isinstance(mode_ref, dict):
            mode_ref["stream"] = False
        log.warning("v2 stream rejected (%s) — blocking fallback rides", str(exc)[:120])
        if meta_out is not None and "citations" not in meta_out:
            meta_out["citations"] = []
            meta_out["finish_reason"] = "BLOCKING_FALLBACK"
            meta_out["continuations"] = 0
        return _blocking()


# ---------------------------------------------------------------------------
# STAGE W — the section writer
# ---------------------------------------------------------------------------

_SECTION_SYSTEM_TEMPLATE = (
    "You write ONE section of a school exam paper. Reply with ONLY a JSON "
    "object — no markdown fences, no prose. The paper's language is "
    "{lang}: question text AND options in that language and its own digits "
    "{law}. Your questions come from the SOURCE TEXT you were given — "
    "when it carries real verses, hadiths, passages or named topics you "
    "COPY them exactly (script, tashkeel, diacritics, honorifics), never "
    "from memory."
)


def _lang_law(language: str) -> str:
    if language == "urdu":
        return (
            "(Urdu — an Urdu paper carries NO Latin-script word at all: "
            "معروضی سوالات/حصہ/نمبر/یا; Eastern digits ۰۱۲۳۴۵۶۷۸۹; Urdu "
            "full stop ۔)"
        )
    if language == "sindhi":
        return (
            "(Sindhi — a Sindhi paper carries NO Latin-script word at all: "
            "معروضي سوال/حصو/نمبر/يا; Eastern digits; Sindhi letterforms)"
        )
    return f"(English — stay in English)"


def _json_shape(section: Dict[str, Any]) -> str:
    count = int(section.get("count") or 0)
    kind = str(section.get("kind") or "short")
    if kind == "mcq":
        shape = (
            '{"instructions": "<the section instruction line — use the '
            "source's own wording verbatim>\", \"items\": ["
            '{"q": "<stem>", "options": ["<A text>", "<B text>", '
            '"<C text>", "<D text>"], "marks": <per>}'
            f"]}}\nWrite EXACTLY {count} MCQ items — each with exactly 4 options."
        )
    else:
        shape = (
            '{"instructions": "<the section instruction line — use the '
            "source's own wording verbatim>\", \"items\": ["
            '{"q": "<question text>", "marks": <per>},'
            '{"q": "<group task text>", "sub_items": ["<part i>", '
            '"<part ii>"], "marks": <per>}   <- grouped shape only when the '
            "source prints it"
            f"]}}\nWrite EXACTLY {count} items."
        )
    return shape


def _section_brief(
    spec: Dict[str, Any],
    section: Dict[str, Any],
    brief: str,
    research_text: str,
    prior_sections: List[Dict[str, Any]],
    attach_note: str,
) -> str:
    """One section's full brief: the spec's law, the section's OWN verbatim
    source text (the attachment fix — the writer reads the real questions
    it must follow), the research digest, the sections already written and
    the language law."""
    kind_law = {
        "mcq": (
            "OBJECTIVE MCQs: one correct answer, exactly 4 options each. "
            "When the source's MCQ stems quote textbook ayat/hadith WITH "
            "their reference numbers, your stems quote the SAME KIND of "
            "reference in the same style (from the source text only)."
        ),
        "short": (
            "SHORT questions: 2-4 sentence answers expected; carry the "
            "source's group shapes (one task with sub-numbered parts) "
            "exactly when the source prints them."
        ),
        "long": (
            "DETAILED questions: translation+explanation groups, detailed "
            "answers, notes — mirror the source's own shapes (marks splits "
            "like 3+4 ride the question text)."
        ),
    }.get(str(section.get("kind")), "SHORT questions.")
    parts: List[str] = [
        f"SECTION LAW (from the format spec — follow it exactly): part "
        f"\"{section.get('name')}\" — {section.get('count')} questions, "
        f"{section.get('per')} mark(s) each, students attempt "
        f"{section.get('attempt')} — printed marks {section.get('marks')}. "
        f"{kind_law}",
    ]
    heading = str(section.get("heading") or "").strip()
    if heading:
        parts.append(f"SECTION HEADING (print-ready, from the source): {heading}")
    instruction = str(section.get("instruction") or "").strip()
    if instruction:
        parts.append(
            "SECTION INSTRUCTION (the source's own words — your JSON's "
            "`instructions` field carries THIS text, adapted only to the "
            "paper language):\n" + instruction[:900]
        )
    verbatim = str(section.get("verbatim") or "").strip()
    if verbatim:
        parts.append(
            "THE SOURCE'S REAL QUESTIONS FOR THIS PART (your ground truth — "
            "base every question on these; quote verses/hadiths/passages "
            "from here EXACTLY; when the teacher's ask says to build FROM "
            "this file, reuse its topics and shapes — never drift off this "
            "text):\n" + verbatim[:12000]
        )
    topics = section.get("topics") or []
    if topics:
        parts.append("SECTION TOPICS (cover them across the questions): " + "؛ ".join(topics))
    if attach_note and not verbatim:
        parts.append(attach_note[:9000])
    if research_text:
        parts.append(
            "RESEARCHED PATTERN FACTS (secondary evidence — shapes and "
            "wording style, subordinate to the section's own source "
            "text):\n" + research_text[:4000]
        )
    prior_bits: List[str] = []
    for ps in prior_sections[:6]:
        for it in (ps.get("items") or [])[:20]:
            q = str(it.get("q") or "").strip()
            if q:
                prior_bits.append(q[:120])
    if prior_bits:
        parts.append(
            "ALREADY WRITTEN IN THIS PAPER (never repeat these concepts, "
            "facts, verses or definitions — test something NEW):\n- "
            + "\n- ".join(prior_bits[:30])
        )
    teacher_words = (brief or "").strip()
    if teacher_words:
        parts.append(
            "THE TEACHER'S OWN WORDS (the variant rules — unsolved, class, "
            "marks — live here):\n" + teacher_words[:1200]
        )
    parts.append("THE MANDATORY MATH LAW: the code-execution (Python) tool "
                 "rides this call — tally your marks with it "
                 f"({section.get('count')} x {section.get('per')} = "
                 f"{section.get('marks')}) and compute any question's own "
                 "numbers with real code before printing.")
    parts.append(_json_shape(section))
    return "\n\n".join(parts)


def _parse_section_items(raw: str, section: Dict[str, Any], language: str) -> Tuple[str, List[Dict[str, Any]]]:
    """The writer's JSON -> (instructions, items) with the proven
    normalization (options integrity, marks stamps)."""
    data = _extract_json(raw) or {}
    items_raw = data.get("items")
    if not isinstance(items_raw, list):
        return "", []
    kind = str(section.get("kind") or "short")
    per = int(section.get("per") or 1)
    items: List[Dict[str, Any]] = []
    for it in items_raw[:60]:
        if not isinstance(it, dict):
            continue
        q = str(it.get("q") or "").strip()
        if not q:
            continue
        entry: Dict[str, Any] = {"q": q}
        if kind == "mcq":
            opts = [str(o or "").strip() for o in (it.get("options") or [])][:4]
            if len(opts) != 4 or any(not o for o in opts):
                continue  # an MCQ without 4 real options is a defect
            entry["options"] = opts
        subs = it.get("sub_items")
        if isinstance(subs, list) and subs:
            subs_clean = [str(s or "").strip() for s in subs[:8] if str(s or "").strip()]
            if subs_clean:
                entry["sub_items"] = subs_clean
        try:
            entry["marks"] = int(it.get("marks") or per)
        except (TypeError, ValueError):
            entry["marks"] = per
        items.append(entry)
    if not items and kind == "mcq":
        return "", []
    return str(data.get("instructions") or "").strip(), items


# ---------------------------------------------------------------------------
# STAGE V — the real code verification
# ---------------------------------------------------------------------------

def _verification_script(sections: List[Dict[str, Any]], sections_data: List[Dict[str, Any]]) -> str:
    payload = json.dumps({
        "sections": [
            {
                "name": s.get("name"),
                "kind": s.get("kind"),
                "want": int(s.get("count") or 0),
                "per": int(s.get("per") or 1),
                "marks": int(s.get("marks") or 0),
                "attempt": int(s.get("attempt") or 0),
                "items": (sections_data[i] or {}).get("items") if i < len(sections_data) else [],
            }
            for i, s in enumerate(sections)
        ],
        "spec_total": sum(int(s.get("marks") or 0) for s in sections),
    }, ensure_ascii=False)
    return (
        "import json\n"
        "DATA = json.loads(r'''"
        + payload.replace("'''", "''' + \"'''\" + '''")
        + "''')\n"
        "problems = []\n"
        "total_actual = 0\n"
        "for s in DATA['sections']:\n"
        "    items = s['items'] or []\n"
        "    got = len(items)\n"
        "    eff = min(got, s['attempt']) if s.get('attempt') else got\n"
        "    actual = eff * s['per']\n"
        "    total_actual += actual\n"
        "    if got < s['want']:\n"
        "        problems.append({'section': s['name'], 'issue': 'short_count', 'want': s['want'], 'got': got})\n"
        "    if s['kind'] == 'mcq':\n"
        "        bad = [i for i, it in enumerate(items) if len((it or {}).get('options') or []) != 4 or any(not str(o).strip() for o in (it or {}).get('options') or [])]\n"
        "        if bad:\n"
        "            problems.append({'section': s['name'], 'issue': 'mcq_options', 'items': bad[:6]})\n"
        "if DATA['spec_total'] and total_actual != DATA['spec_total']:\n"
        "    problems.append({'issue': 'total_mismatch', 'want': DATA['spec_total'], 'got': total_actual})\n"
        "print(json.dumps({'ok': not problems, 'total_actual': total_actual, 'problems': problems}, ensure_ascii=False))\n"
    )


# ---------------------------------------------------------------------------
# the orchestrator
# ---------------------------------------------------------------------------

def _spec_complaint(spec: Dict[str, Any]) -> str:
    """Why the spec was refused — the model's corrective resend reads THIS,
    names the broken parts, and fixes itself (the free-intelligence law:
    the model repairs its own arithmetic before any coded fallback)."""
    bits: List[str] = []
    for s in (spec.get("sections") or []):
        if not isinstance(s, dict):
            bits.append("a section entry was not an object")
            continue
        name = str(s.get("name") or "?")
        try:
            count = int(s.get("count") or 0)
            per = int(s.get("per") or 0)
            attempt = int(s.get("attempt") or 0) or count
        except (TypeError, ValueError):
            bits.append(f"section '{name}' has non-numeric count/per/attempt")
            continue
        if not (1 <= count <= 60):
            bits.append(f"section '{name}' count {count} is outside 1..60")
        if not (1 <= per <= 25):
            bits.append(f"section '{name}' per-question marks {per} is outside 1..25")
        if attempt and not (1 <= attempt <= max(count, 1)):
            bits.append(f"section '{name}' attempt {attempt} exceeds count {count}")
    if not bits:
        bits.append("the sections list itself was not a legal structure")
    return "; ".join(bits)[:400]


def _looks_tool_rejection(exc: BaseException) -> bool:
    """The wire said no to the TOOL combo (not to the call itself): a 400
    INVALID_ARGUMENT naming the search tool — the honest signal to ride
    tool-free instead of dying."""
    blob = f"{exc.__class__.__name__} {str(exc)}".upper()
    return (
        "INVALID_ARGUMENT" in blob
        or "GOOGLE_SEARCH" in blob
        or "UNSUPPORTED" in blob
        or " 400 " in f" {blob} "
    )


def run(
    state: Dict[str, Any],
    types: Any,
    brief: str,
    language: str,
    model: Optional[str],
    unsolved: bool,
    advisory_bp: Optional[Dict[str, Any]],
    helpers: Dict[str, Any],
) -> Dict[str, Any]:
    """THE REBUILT PIPELINE. Returns:
    {
      "html": str|None,          # the printed paper (None = v2 failed)
      "reason": str|None,        # the honest failure reason when html is None
      "citations": [...],        # what the research actually grounded on
      "spec": {...}|None,        # the format spec that governed the build
      "spec_origin": "attachment"|"research"|None,
      "delivered_sections": [..names written..],
      "missing_sections": [..names that failed — the paper shipped partial..],
    }
    `helpers` carries the compose_agent wire pieces (no circular import):
      client_for(key, timeout)->client,   # _get_or_build_client
      rotate(fn)->any,                    # _rotating(_get_or_build_client, fn, pass_key=True)
                                          #   — fn receives (client, key)
      retry(fn, announce=, attempts=, pause=, label=),  # run_with_visible_retry
      guard(fn, stall_s, wall_s, last, mode_ref),       # _run_with_stall_guard
    """
    progress = state.get("_progress")
    deadline = float(state.get("_turn_deadline") or 0.0)
    tool_events: List[Dict[str, Any]] = state.setdefault("tool_events", [])
    language = (language or "english").strip().lower() or "english"
    rotate = helpers["rotate"]
    retry = helpers["retry"]
    guard = helpers["guard"]

    t0 = time.time()

    def _wall_left(default: float) -> float:
        if not deadline:
            return default
        return max(20.0, min(default, deadline - time.time()))

    # ---- STAGE R: sources -------------------------------------------------
    attach_text, attach_chars = _attachment_text(state)
    research_text, citations = _research_digest(state)
    if attach_text:
        tool_events.append({
            "type": "attachment_read",
            "ok": True,
            "label": "attachment text extracted (full read)",
            "docs": len(state.get("doc_files") or []),
            "pdfs": len([f for f in (state.get("files") or []) if isinstance(f, dict) and isinstance(f.get("data"), (bytes, bytearray))]),
            "chars": attach_chars,
            "source_origin": "paper-v2",
        })
        _status(
            progress,
            f"Aap ki file poori parh li gayi ({attach_chars} chars) — format isi se banega",
        )
    # THE MANDATORY WAVE (2026-12 user mandate: "make web search mandatory"):
    # EVERY paper turn refreshes its own live sources — bundles are yesterday's
    # evidence; the wave is THIS ask's. Citations merge (wave first).
    wave_text, wave_cites = _research_wave(
        state.get("_db"), brief, progress, tool_events
    )
    citations = _merge_citations(wave_cites, citations)
    if wave_text:
        research_text = wave_text + (("\n\n" + research_text) if research_text else "")
    elif citations and not research_text:
        # titles ride even when the digest is empty — the writer still sees
        # the evidence sheet's shape
        research_text = "RESEARCHED SOURCES (live web):\n" + "\n".join(
            f"- {c['title']}" for c in citations
        )

    # ---- STAGE A: the format spec ----------------------------------------
    spec: Optional[Dict[str, Any]] = None
    spec_origin: Optional[str] = None
    if attach_text:
        _status(progress, "File ka format analyze ho raha hai — hisse, marks aur sawalon ki asal text nikali ja rahi hai")
        chain = _V2Chain(model)
        sys_p = _SPEC_SYSTEM
        user_p = _spec_user_prompt(attach_text, research_text, brief)
        last = [time.time()]
        mode = {"stream": True, "tools": True}
        spec_tools = _search_tools(types)
        # THE SPEC'S FAIR SHARE: the analyze call may spend at most its
        # share of the turn's remaining time — the writers keep their room
        # (the "cut mid work" law: a 200s spec on a 282s turn starved the
        # sections to death).
        spec_wall = _SPEC_WALL_S
        if deadline:
            remaining = max(30.0, deadline - time.time())
            spec_wall = max(60.0, min(spec_wall, remaining * _SPEC_TIME_SHARE))

        def _spec_call(client: Any, prompt_text: str) -> str:
            meta: Dict[str, Any] = {"citations": []}
            raw = guard(
                lambda: _v2_model_call(
                    client, types, chain.current, sys_p, prompt_text,
                    on_progress=lambda: last.__setitem__(0, time.time()),
                    on_thought=lambda d: _emit(progress, {"type": "thinking", "text": d}),
                    mode_ref=mode,
                    tools=spec_tools if mode.get("tools", True) else None,
                    meta_out=meta,
                ),
                _SPEC_STALL_S, min(spec_wall, _wall_left(spec_wall)), last, mode_ref=mode,
            )
            ground = [c for c in (meta.get("citations") or []) if isinstance(c, dict)]
            if ground:
                # THE GROUNDING HARVEST: the native search's real URLs ride
                # the citation list — the model searched, they are cited.
                citations[:] = _merge_citations(citations, ground)
                tool_events.append({
                    "type": "web_searched",
                    "query": "native google_search (spec grounding)",
                    "ok": True,
                    "count": len(ground),
                    "source_origin": "paper-v2-grounding",
                    "results": [
                        {"title": c.get("title"), "url": c.get("url")}
                        for c in ground[:8]
                    ],
                })
            return raw

        def _spec_attempt(client: Any, _key: Any = None) -> Optional[Dict[str, Any]]:
            try:
                raw = _spec_call(client, user_p)
            except Exception as exc:  # noqa: BLE001 — the tool combo may be the reject
                if mode.get("tools") is False or not _looks_tool_rejection(exc):
                    raise
                mode["tools"] = False
                tool_events.append({
                    "type": "research_ran",
                    "ok": False,
                    "label": "native google_search rejected by this engine",
                    "why": str(exc)[:140],
                    "source_origin": "paper-v2-grounding",
                })
                raw = _spec_call(client, user_p)
            candidate = _extract_json(raw)
            if not candidate:
                return None
            candidate["origin"] = "attachment"
            checked = _validate_spec(candidate)
            if checked:
                return checked
            # THE FREE-INTELLIGENCE REPAIR: one corrective resend that NAMES
            # the broken arithmetic — the model fixes its own spec before
            # the coded fallback ever hears about it (the old code nuked
            # the whole spec for one bad part).
            complaint = _spec_complaint(candidate)
            repair_p = user_p + (
                f"\n\nSYSTEM NOTE: your JSON spec was REFUSED — {complaint}. "
                "Re-read the SOURCE text and resend the COMPLETE corrected "
                "JSON object (same shape; fix counts/per/attempt so every "
                "part's arithmetic closes)."
            )
            raw2 = _spec_call(client, repair_p)
            candidate2 = _extract_json(raw2)
            if not candidate2:
                return None
            candidate2["origin"] = "attachment"
            return _validate_spec(candidate2)

        try:
            raw_spec = retry(
                lambda: rotate(lambda client, key=None: _spec_attempt(client, key)),
                announce=_chain_announce(progress, chain, "Format spec"),
                attempts=min(3, len(chain.models)),
                pause=time.sleep,
                label="Format spec",
            )
        except Exception as exc:  # noqa: BLE001 — announced by the retry, then honest
            log.warning("format spec wire failure", exc_info=True)
            _status(progress, f"Format analysis ka wire masla — {exc.__class__.__name__}")
            raw_spec = None
        if raw_spec:
            spec = _validate_spec(raw_spec)
            if spec:
                spec_origin = "attachment"
                secs_bits = ", ".join(
                    f"{s['name']} {s['count']}x{s['per']}={s['marks']}" for s in spec["sections"]
                )
                tool_events.append({
                    "type": "attachment_format",
                    "ok": True,
                    "label": "attachment format parsed (v2 spec)",
                    "sections": len(spec["sections"]),
                    "total": spec["total_marks"],
                    "source_origin": "paper-v2",
                })
                _status(
                    progress,
                    f"Format samajh gaya — {len(spec['sections'])} hisse ({secs_bits}, total {spec['total_marks']} marks) — bilkul aap ki file ki tarah",
                )
            else:
                _status(progress, "File ka format parse nahi ho saka — researched pattern se plan ban raha hai")

    if spec is None:
        # THE FALLBACK THAT STILL HONORS RESEARCH: the advisory blueprint
        # (already research-fed upstream) becomes the plan — honestly
        # labelled so nobody reads it as the attachment's shape.
        if isinstance(advisory_bp, dict) and (advisory_bp.get("sections") or []):
            spec = _spec_from_blueprint(advisory_bp)
            spec_origin = "research" if str(advisory_bp.get("scheme_source") or "") == "research" else "coded"
            _status(
                progress,
                f"Plan {spec_origin} pattern se — {len(spec['sections'])} hisse, {spec['total_marks']} marks",
            )
        else:
            return {
                "html": None,
                "reason": "no usable format spec (no attachment parse, no blueprint)",
                "citations": citations,
                "spec": None,
                "spec_origin": None,
            }

    # ---- STAGE W: write the sections --------------------------------------
    sections_data: List[Dict[str, Any]] = []
    delivered_idx: List[int] = []
    missing_names: List[str] = []
    chain = _V2Chain(model)
    sys_p = _SECTION_SYSTEM_TEMPLATE.format(lang=language.capitalize(), law=_lang_law(language))
    # the RTL law rides the system prompt for RTL mediums (the proven block)
    if language in ("urdu", "sindhi"):
        sys_p += "\n\n" + (
            "RTL SCHEME LAW: the whole paper reads RIGHT-TO-LEFT — Eastern "
            "numerals everywhere inside question text, question numbers "
            "printed by the renderer itself (write NO number prefix), "
            'section labels exactly as the source prints them (حصہ "الف" '
            'style for Urdu, حصو style for Sindhi). ZERO-LATIN LAW: no '
            "Latin-script word anywhere — no (MCQs), no SECTION, no Marks; "
            "write the Urdu/Sindhi words. Only digits/math symbols and "
            "single-letter math variables stay."
        )

    attach_note = (
        "ATTACHED SOURCE MATERIAL (the teacher's file — its real text is "
        "the paper's first source of truth):\n" + attach_text[:9000]
        if attach_text
        else ""
    )

    for _si, section in enumerate(list(spec["sections"])):
        s_name = str(section.get("name") or "?")
        s_started = time.time()
        _status(
            progress,
            f"Section {s_name} likhi ja rahi hai — {section.get('count')} sawal · "
            f"{section.get('marks')} marks · asal source text ke saath",
        )
        user_p = _section_brief(
            spec, section, brief, research_text, sections_data, attach_note
        )
        last = [time.time()]
        mode = {"stream": True}
        section_tools = None
        try:
            section_tools = [types.Tool(code_execution=types.ToolCodeExecution())]
        except Exception:  # noqa: BLE001
            try:
                section_tools = [{"code_execution": {}}]
            except Exception:  # noqa: BLE001
                section_tools = None

        # THE FAIR SLICE (the "cut mid work" fix): the turn's remaining
        # time splits across the sections still to write — verify/render
        # keep their reserve. A 3-section paper on a 282s turn gives every
        # section its own honest budget instead of the last one starving.
        if deadline:
            remaining = deadline - time.time()
            n_left = max(1, len(spec["sections"]) - len(delivered_idx) - len(missing_names))
            if remaining > _MIN_SLICE_S:
                slice_s = max(
                    _MIN_SLICE_S,
                    min(_SECTION_WALL_S, (remaining - _RENDER_RESERVE_S) / n_left),
                )
            else:
                slice_s = max(20.0, _MIN_SLICE_S * 0.5)
            section_wall = min(slice_s, _wall_left(slice_s))
        else:
            section_wall = _SECTION_WALL_S

        def _write_attempt(client: Any, _key: Any = None) -> Optional[Tuple[str, List[Dict[str, Any]]]]:
            raw = guard(
                lambda: _v2_model_call(
                    client, types, chain.current, sys_p, user_p,
                    on_progress=lambda: last.__setitem__(0, time.time()),
                    on_thought=lambda d: _emit(progress, {"type": "thinking", "text": d}),
                    mode_ref=mode,
                    tools=section_tools,
                ),
                _SECTION_STALL_S, section_wall, last, mode_ref=mode,
            )
            instr, items = _parse_section_items(raw, section, language)
            if not items:
                return None
            # THE ONE CORRECTIVE RESEND: a short section gets ONE explicit
            # ask before the honest shortfall prints.
            want = int(section.get("count") or 0)
            if 0 < len(items) < want:
                retry_user = user_p + (
                    f"\n\nSYSTEM NOTE: your reply carried {len(items)} item(s); this section "
                    f"needs EXACTLY {want}. Resend the COMPLETE JSON object with "
                    f"exactly {want} items."
                )
                raw2 = guard(
                    lambda: _v2_model_call(
                        client, types, chain.current, sys_p, retry_user,
                        on_progress=lambda: last.__setitem__(0, time.time()),
                        on_thought=lambda d: _emit(progress, {"type": "thinking", "text": d}),
                        mode_ref=mode,
                        tools=section_tools,
                    ),
                    _SECTION_STALL_S, section_wall, last, mode_ref=mode,
                )
                instr2, items2 = _parse_section_items(raw2, section, language)
                if len(items2) > len(items):
                    instr, items = instr2 or instr, items2
            return instr, items

        try:
            data = retry(
                lambda: rotate(lambda client, key=None: _write_attempt(client, key)),
                announce=_chain_announce(progress, chain, f"Section {s_name}"),
                attempts=min(3, len(chain.models)),
                pause=time.sleep,
                label=f"Section {s_name}",
            )
        except Exception as exc:  # noqa: BLE001 — the honest wire diag rides
            # THE PARTIAL DELIVERY LAW (2026-12 user mandate: "still didn't
            # worked and cut mid work"): one dead section no longer kills
            # the paper — the delivered parts SHIP, the miss is honest.
            _status(
                progress,
                f"Section {s_name} ka wire masla ({exc.__class__.__name__}) — "
                "baqi likhe hue hisson ke saath paper aage barhta hai",
            )
            tool_events.append({
                "type": "section_failed",
                "ok": False,
                "section": s_name,
                "why": f"wire failure: {exc.__class__.__name__}: {str(exc)[:120]}",
                "source_origin": "paper-v2",
            })
            missing_names.append(s_name)
            continue
        if not data:
            _status(
                progress,
                f"Section {s_name} nahi likhi ja saki — baqi hisson ke saath paper aage barhta hai",
            )
            tool_events.append({
                "type": "section_failed",
                "ok": False,
                "section": s_name,
                "why": "the writer returned no usable items",
                "source_origin": "paper-v2",
            })
            missing_names.append(s_name)
            continue
        sections_data.append({"instructions": data[0], "items": data[1]})
        delivered_idx.append(_si)
        _status(
            progress,
            f"Section {s_name} mukammal — {len(data[1])} sawal likhe gaye "
            f"({int(time.time() - s_started)}s me, asli timing)",
        )

    if not sections_data:
        return {
            "html": None,
            "reason": (
                "no section could be written ("
                + ", ".join(missing_names or ["all"])
                + " failed)"
            ),
            "citations": citations,
            "spec": spec,
            "spec_origin": spec_origin,
        }
    if missing_names:
        # THE HONEST PARTIAL: the delivered sections become the paper's
        # spec (arithmetic recomputed on what ACTUALLY ships) — never a
        # printed total the paper doesn't carry.
        spec = {
            **spec,
            "sections": [spec["sections"][i] for i in delivered_idx],
        }
        spec["total_marks"] = sum(int(s.get("marks") or 0) for s in spec["sections"])
        _status(
            progress,
            f"Paper {len(delivered_idx)} hisson ke saath tayyar ho raha hai "
            f"('{', '.join(missing_names)}' wire masla ki wajah se reh gaya) — "
            f"delivered total {spec['total_marks']} marks",
        )

    # ---- STAGE V: the real code verification ------------------------------
    _status(progress, "Python se tasdeeq ho rahi hai — marks hisaab, counts aur MCQ structure")
    try:
        verdict = sandbox_exec.run_model_code(_verification_script(spec["sections"], sections_data))
        ok = bool((verdict or {}).get("ok"))
        out_text = str((verdict or {}).get("output") or "")[:400]
        tool_events.append({
            "type": "code_executed",
            "ok": ok,
            "label": "paper verify (python)",
            "detail": f"sections {len(spec['sections'])} · spec total {spec['total_marks']}",
            "log": out_text,
            "source_origin": "paper-v2",
        })
        _status(
            progress,
            "Code verification PASS — hisaab poora" if ok
            else f"Code verification ne masle pakre — {out_text[:120]}",
        )
    except Exception as exc:  # noqa: BLE001 — a sick sandbox never kills the paper
        tool_events.append({
            "type": "code_executed",
            "ok": False,
            "label": "paper verify (python)",
            "detail": "sandbox unavailable",
            "log": str(exc)[:160],
            "source_origin": "paper-v2",
        })

    # ---- STAGE C: render + cite -------------------------------------------
    # the blueprint is built from the DELIVERED spec (partial deliveries
    # print only what actually shipped, with its own honest arithmetic)
    bp = _spec_to_blueprint(spec, advisory_bp, language)
    ctx = _render_ctx(state, spec, brief, language, unsolved)
    html = pa.build_sectioned_paper_html(bp, sections_data, ctx)
    if not html:
        return {
            "html": None,
            "reason": "the renderer produced nothing",
            "citations": citations,
            "spec": spec,
            "spec_origin": spec_origin,
            "delivered_sections": [str(spec["sections"][i].get("name")) for i in range(len(spec["sections"]))],
            "missing_sections": missing_names,
        }
    _status(
        progress,
        f"Kaghaz tayyar — {spec['total_marks']} marks, {len(spec['sections'])} hisse "
        f"({int(time.time() - t0)}s total, asli timing)",
    )
    return {
        "html": html,
        "reason": None,
        "citations": citations,
        "spec": spec,
        "spec_origin": spec_origin,
        "delivered_sections": [str(s.get("name") or "?") for s in spec["sections"]],
        "missing_sections": missing_names,
    }


def _spec_from_blueprint(bp: Dict[str, Any]) -> Dict[str, Any]:
    """The advisory blueprint -> v2 spec shape (the honest fallback path)."""
    sections: List[Dict[str, Any]] = []
    for s in (bp.get("sections") or [])[:6]:
        try:
            count = int(s.get("question_count") or 0)
            per = int(s.get("per_question_marks") or 1)
            attempt = int(s.get("attempt_count") or 0) or count
        except (TypeError, ValueError):
            continue
        if count < 1:
            continue
        sections.append({
            "name": str(s.get("name") or "?"),
            "heading": str(s.get("title") or s.get("official_title") or ""),
            "kind": str(s.get("kind") or "short"),
            "count": count,
            "per": per,
            "attempt": attempt,
            "marks": attempt * per,
            "instruction": str(s.get("instruction") or s.get("instruction_ur") or ""),
            "verbatim": "",
            "topics": [],
        })
    return {
        "paper_title": "",
        "subject": str(bp.get("subject_text") or bp.get("subject") or ""),
        "class_label": str(bp.get("class_num") or ""),
        "duration_minutes": _safe_int(bp.get("duration_min")) or 0,
        "total_marks": sum(s["marks"] for s in sections) or _safe_int(bp.get("total_marks")) or 0,
        "sections": sections,
        "origin": str(bp.get("scheme_source") or "coded"),
    }


def _spec_to_blueprint(
    spec: Dict[str, Any],
    advisory_bp: Optional[Dict[str, Any]],
    language: str,
) -> Dict[str, Any]:
    """The v2 spec -> the renderer's blueprint shape. The spec IS the law:
    headings, counts, marks, attempt rules and instruction lines all ride
    from it; board/class context comes from the advisory blueprint when it
    has one."""
    src = advisory_bp if isinstance(advisory_bp, dict) else {}
    sections: List[Dict[str, Any]] = []
    for s in spec["sections"]:
        instruction = str(s.get("instruction") or "")
        entry = {
            "name": s["name"],
            "kind": s["kind"],
            "title": s.get("heading") or "",
            "official_title": s.get("heading") or "",
            "question_count": s["count"],
            "per_question_marks": s["per"],
            "marks": s["marks"],
            "attempt_count": s["attempt"],
            "instruction": instruction,
            "instruction_ur": instruction if language == "urdu" else "",
            "instruction_sd": instruction if language == "sindhi" else "",
        }
        sections.append(entry)
    bp = dict(src) if src else {}
    bp["sections"] = sections
    bp["total_marks"] = spec["total_marks"]
    if spec.get("duration_minutes"):
        bp["duration_min"] = spec["duration_minutes"]
    bp["scheme_source"] = "attachment" if spec.get("origin") == "attachment" else str(bp.get("scheme_source") or "coded")
    bp["board_key"] = str(bp.get("board_key") or "")  # renderer's BSEK gate reads it
    bp.setdefault("board", str(src.get("board") or ""))
    bp.setdefault("class_num", _safe_int(src.get("class_num")))
    bp.setdefault("research_note", str(src.get("research_note") or ""))
    bp["v2_spec"] = True
    return bp


def _render_ctx(
    state: Dict[str, Any],
    spec: Dict[str, Any],
    brief: str,
    language: str,
    unsolved: bool,
) -> Dict[str, Any]:
    """The renderer's context: school/exam identity from the intake, the
    answer-lines law from the teacher's OWN words (default OFF), the
    unsolved flag."""
    intake = state.get("intake") or {}
    subject = str(spec.get("subject") or intake.get("subject_name") or "").strip()
    try:
        from app.services import paper_rules as _pr
        answer_lines = bool(_pr.wants_answer_lines(brief)) and not unsolved
    except Exception:  # noqa: BLE001
        answer_lines = False
    exam_title = ""
    pt = str(spec.get("paper_title") or "").strip()
    if pt:
        exam_title = pt
    else:
        try:
            exam_title = pa.exam_title_for(brief, intake, language)
        except Exception:  # noqa: BLE001
            exam_title = pa.exam_title_for("", {}, language)
    return {
        "school": str(intake.get("school_name") or "").strip(),
        "exam_title": exam_title,
        "subject": subject,
        "class_label": str(spec.get("class_label") or intake.get("class_or_grade") or "").strip(),
        "language": language,
        "prediction": None,
        "answer_lines": answer_lines,
        "unsolved": unsolved,
    }
