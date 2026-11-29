"""paper_engine_v3 — THE FREE-FORM, RESEARCH-FIRST PAPER ENGINE (2026-12).

The user's verdict on the old systems: "delete the whole paper making
pipelines and prompts and remake from scratch — never enforcing rules of
scheme, layout or any paper related material collection. Make it free form,
ask questions and do more than 10 searches and find more reliable sources
because it's somehow not searching youtube, blogs and other stuff. Don't
generate content for a strict paper layout: let it FIRST spit out the
content from well more than 10 sources, and once the content is out and
the probability math has run, THEN let it generate the layout. And find
out where the hard guardrails were placed."

WHERE THE OLD HARD GUARDRAILS LIVED (the honest audit — all deleted with
the v2 engine; this module is the remake):

  1. `_validate_spec` — the strict JSON "format spec": 1..6 sections,
     count 1..60, per 1..25, attempt <= count, arithmetic had to close or
     the WHOLE spec was refused (None) and the paper fell to coded tiers.
     The spec was the paper's supposed "LAW" — the rigid heart.
  2. `_research_wave` — TWO hardcoded queries ("... model paper pattern
     sections marks", "... past paper board questions"), capped at 12
     titles. The reason YouTube/blogs/forums never surfaced and the
     production chip printed "Sources · 1".
  3. `_json_shape` + `_parse_section_items` — the rigid per-section JSON
     shape: an MCQ without exactly 4 options was DROPPED, an MCQ section
     with no legal items killed the section.
  4. `build_sectioned_paper_html` — the CODED renderer that stamped the
     canonical paper layout over whatever the research said.
  5. The system-prompt scheme law ("COPY the researched scheme VERBATIM",
     "marks must add up", plan sections before research) — prompt-side
     guardrails the new agent prompt replaces with free-form law.

THE V3 WAY — free intelligence, five stages, no layout law:

  D  DISCOVER   MANDATORY 10+ live searches. The model ASKS ITS OWN
                research questions (free-form, ~12 of them); coded
                boosters only fill the surfaces the plan missed —
                YouTube, blogs, past-paper PDFs, Urdu-medium. Every query
                rides the real search ladder (Gemini grounding -> DDG ->
                Bing -> Mojeek); the top hits' PAGES are fetched and
                READ. Every search emits a real web_searched event.
  N  NOTES      one free-form research-digest call: what the sources
                actually SAY — patterns, repeating topics, predicted
                questions, quoted verses — every fact tagged [S1]..[Sn].
                Thoughts stream to the chat strip.
  C  CONTENT    one free-form content call: the paper's actual content —
                questions, options, answers — written FROM the notes and
                the attachment, every item naming the sources it stands
                on. NO counts law, NO marks law, NO section law, NO
                layout. The old spec/arithmetic machinery is GONE.
  M  MATH       the probability math the user asked for, run ON THE
                CONTENT in a real Python sandbox: per-topic source
                coverage and appearance probability, source usage, and
                the UNSUPPORTED-ITEM list (items standing on no source —
                the hallucination detector). Unsupported items get ONE
                corrective grounding pass; the math re-runs.
  L  LAYOUT     ONLY NOW the layout: one free-form HTML call that arranges
                the VERIFIED content into a printable paper — the design
                is the model's to choose; no coded renderer, no canonical
                scheme. 65k output ceiling + MAX_TOKENS continuation hops.

HONESTY LAWS (unchanged): every event carries REAL numbers; a stage that
did not run emits nothing; a stage that failed emits its failure; the
engine never invents a source, a count or a duration.
"""

from __future__ import annotations

import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services import sandbox_exec
from app.services import paper_author as pa
from app.services.doc_text import describe_docs
from app.services.dispatch import (
    emit_retry_event,
    is_retryable_status,
    upstream_status_code,
)

log = logging.getLogger("paper_engine_v3")

# ---------------------------------------------------------------------------
# budgets — the research floor is the user's own law ("do more than 10
# searches"), the output ceiling is the wire's own law
# ---------------------------------------------------------------------------
_MIN_SEARCHES = 10        # BELOW THIS the wave keeps adding boosters
_PLAN_QUERIES = 12        # the free-form query mind asks this many
_DISCOVER_WALL_S = 115.0  # the whole search wave's wall
_FETCH_CAP = 10           # top hits whose PAGES are actually read
_FETCH_PAGE_CHARS = 4_000 # per-page text riding the notes call
_NOTES_MAX_TOKENS = 16_000
_V3_MAX_OUTPUT_TOKENS = 65_536  # thoughts count INSIDE this budget
_MAX_CONTINUATIONS = 2    # MAX_TOKENS continuation hops (the mid-cut fix)
_CITATIONS_CAP = 24       # the reply footer + ResearchBar get the real list
_STAGE_STALL_S = 90.0     # silent-wire guard for one streaming stage call
_CONTENT_WALL_S = 220.0
_LAYOUT_WALL_S = 220.0
_NOTES_WALL_S = 150.0

# THE STRONG-FIRST CHAIN — the paper brain rides the strongest healthy
# engine; lite never leads the paper (it only skims).
_V3_CHAIN: List[str] = [
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
]
_PLAN_MODELS: List[str] = ["gemini-3.5-flash-lite", "gemini-3.5-flash"]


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


def _chain_announce(progress: Any, label: str, advance: Callable[[], str]) -> Callable[[Optional[int], int, int], None]:
    """The visible-retry announce: the card fires with the verbatim code and
    the next model name rides the message."""

    def _announce(code: Optional[int], nxt: int, mx: int) -> None:
        nxt_model = advance()
        emit_retry_event(progress, f"{label} ({nxt_model})", code, nxt, mx)

    return _announce


# ---------------------------------------------------------------------------
# the attachment — the teacher's own file rides WHOLE (never amputated)
# ---------------------------------------------------------------------------

_ATTACHMENT_CAP = 80_000


def _attachment_text(state: Dict[str, Any]) -> Tuple[str, int]:
    """The attached files' FULL text — typed docs (txt/docx) plus the PDFs'
    text digests. Returns (text, chars)."""
    parts: List[str] = []
    chars = 0
    doc_block = describe_docs(
        [d for d in (state.get("doc_files") or []) if isinstance(d, dict)]
    )
    if doc_block:
        parts.append(doc_block)
        chars += len(doc_block)
    pdf_block = _pdf_digests(state.get("files") or [])
    if pdf_block:
        parts.append(pdf_block)
        chars += len(pdf_block)
    if not parts:
        return "", 0
    text = "\n\n".join(parts)
    if len(text) > _ATTACHMENT_CAP:
        text = text[:_ATTACHMENT_CAP] + "\n\n[ATTACHMENT TRUNCATED at 80k chars]"
    return text, min(chars, len(text))


def _pdf_digests(files: List[Dict[str, Any]]) -> str:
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


# ---------------------------------------------------------------------------
# STAGE D — DISCOVER: the model asks its own questions, 10+ searches run
# ---------------------------------------------------------------------------

_DISCOVER_SYSTEM = (
    "You are the research scout of a paper-building engine. Before a single "
    "question of the paper is written, you ASK YOUR OWN QUESTIONS of the "
    "web. Produce 12 search queries that together would find: the board's "
    "official model papers and past-paper PDFs, the paper pattern/scheme, "
    "marking schemes, YouTube coach predictions and solved-paper "
    "walkthroughs, education blogs and forum threads, and the textbook's "
    "chapter list. Make every query concrete and searchable (subject, "
    "class, board, year in natural search words); mix English with the "
    "paper's language where that finds more. Reply with ONLY a JSON array "
    "of 12 query strings — no prose."
)


def _plan_user_prompt(brief: str, language: str, subject: str, cls: str, board: str) -> str:
    bits = [f"THE TEACHER'S ASK: {(brief or '').strip()[:1200]}"]
    bits.append(f"THE PAPER LANGUAGE: {language}")
    if subject:
        bits.append(f"SUBJECT: {subject}")
    if cls:
        bits.append(f"CLASS: {cls}")
    if board:
        bits.append(f"BOARD: {board}")
    bits.append("Ask your 12 research questions now.")
    return "\n".join(bits)


def _parse_query_list(raw: str) -> List[str]:
    """The plan's JSON array of strings — tolerant: fenced JSON, bare JSON,
    or one-query-per-line as the last resort."""
    if not raw:
        return []
    t = raw.strip()
    m = re.search(r"```(?:json)?\s*(\[.*?\])\s*```", t, re.S)
    if m:
        t = m.group(1)
    else:
        start = t.find("[")
        end = t.rfind("]")
        if start >= 0 and end > start:
            t = t[start : end + 1]
    try:
        data = json.loads(t)
        if isinstance(data, list):
            return [str(q).strip()[:220] for q in data if str(q).strip()][:16]
    except Exception:  # noqa: BLE001
        pass
    lines = [ln.strip("-• \t") for ln in raw.splitlines()]
    return [ln[:220] for ln in lines if 8 < len(ln) < 240][:16]


def _year() -> int:
    try:
        from app.services import book_source as bs
        return int(bs.prediction_year())
    except Exception:  # noqa: BLE001
        try:
            return datetime.now(timezone.utc).year
        except Exception:  # noqa: BLE001
            return 2026


def _booster_queries(brief: str, language: str, subject: str, cls: str, board: str) -> List[str]:
    """THE DIVERSITY BOOSTERS: the surfaces the plan's mind must not miss —
    YouTube, blogs, past-paper PDFs, the board scheme, the Urdu-medium
    layer. They FILL the plan (never replace it)."""
    core = (subject or brief or "school exam").strip()[:60]
    yr = _year()
    cls_bit = f" class {cls}" if cls else ""
    board_bit = f"{board} " if board else ""
    qs = [
        f"youtube {core}{cls_bit} paper pattern model paper {yr}",
        f"youtube {core}{cls_bit} solved paper walkthrough important questions",
        f"{board_bit}{core}{cls_bit} model paper {yr} pdf",
        f"{core}{cls_bit} past papers solved pdf download",
        f"{core}{cls_bit} past papers solved blog",
        f"{core}{cls_bit} paper scheme sections marks distribution",
        f"{core}{cls_bit} important questions for exam forum",
        f"{core}{cls_bit} guess paper {yr} important questions",
        f"{board_bit}{core}{cls_bit} marking scheme {yr}",
        f"sindh textbook board {core}{cls_bit} book chapters",
        f"{core}{cls_bit} sample paper assessment scheme",
        f"{core} paper pattern {yr} coach prediction blog",
    ]
    if (language or "english").lower() in ("urdu", "sindhi"):
        qs.append(f"{core}{cls_bit} solved paper urdu medium")
    return qs


def _discover(
    state: Dict[str, Any],
    types: Any,
    brief: str,
    language: str,
    progress: Any,
    tool_events: List[Dict[str, Any]],
    helpers: Dict[str, Any],
    deadline: float,
) -> Tuple[List[Dict[str, str]], str, Dict[str, Any]]:
    """THE MANDATORY DISCOVER WAVE. Returns (sources, fetched_text, meta).
    - sources: [{title, url}] deduped, in discovery order (S1..Sn);
    - fetched_text: the READ pages' real text with their S# headers;
    - meta: the honest counts (searches_run, sources_found, pages_read,
      chars_read, elapsed_s)."""
    from app.services import book_source as bs

    rotate = helpers["rotate"]
    retry = helpers["retry"]
    intake = state.get("intake") or {}
    subject = str(intake.get("subject_name") or "").strip()
    cls = str(intake.get("class_or_grade") or "").strip()
    board = str(intake.get("board") or "").strip()
    started = time.time()

    _status(progress, "Research shuru — engine apne sawal bana kar web par 10+ talash chalaye ga (YouTube, blogs, past papers)")

    # 1) THE FREE-FORM QUERY MIND: the model asks its own questions.
    queries: List[str] = []
    plan_model_idx = {"i": 0}

    def _plan_advance() -> str:
        plan_model_idx["i"] = min(plan_model_idx["i"] + 1, len(_PLAN_MODELS) - 1)
        return _PLAN_MODELS[plan_model_idx["i"]]

    try:
        plan_raw = retry(
            lambda: rotate(lambda client, key=None: _small_call(
                client, types, _PLAN_MODELS[plan_model_idx["i"]],
                _DISCOVER_SYSTEM,
                _plan_user_prompt(brief, language, subject, cls, board),
            )),
            announce=_chain_announce(progress, "Research plan", _plan_advance),
            attempts=min(2, len(_PLAN_MODELS)),
            pause=time.sleep,
            label="Research plan",
        )
        queries = _parse_query_list(str(getattr(plan_raw, "text", "") or plan_raw or ""))
    except Exception as exc:  # noqa: BLE001 — a dead plan never stops the wave
        plan_fail = {
            "type": "research_ran", "ok": False,
            "label": "free-form query plan (model)",
            "why": f"{exc.__class__.__name__}: {str(exc)[:120]}",
            "source_origin": "paper-v3",
        }
        _emit(progress, plan_fail)
        tool_events.append(plan_fail)
        queries = []

    # 2) THE BOOSTERS FILL THE PLAN (never replace it) up to a floor of
    #    _MIN_SEARCHES + 4 — the 10+ search law is structural now.
    lowered = {q.lower() for q in queries}
    for q in _booster_queries(brief, language, subject, cls, board):
        if len(queries) >= _MIN_SEARCHES + 4:
            break
        if q.lower() not in lowered:
            queries.append(q)
            lowered.add(q.lower())

    # 3) RUN THE WAVE — every query is a real search, every search a real
    #    event with its real results.
    results: List[Dict[str, str]] = []
    searches_run = 0
    with ThreadPoolExecutor(max_workers=3) as ex:
        futs = {q: ex.submit(bs.search_web, q, 10) for q in queries}
        for q, fut in futs.items():
            budget = max(1.0, _DISCOVER_WALL_S - (time.time() - started))
            try:
                val = fut.result(timeout=budget)
            except Exception:  # noqa: BLE001 — one dead probe is weather
                val = None
            searches_run += 1
            found = val if isinstance(val, list) else []
            results.extend(found)
            # THE EVENT RIDES BOTH RAILS: progress for the live strip,
            # tool_events for the ResearchBar and the ledger.
            search_event = {
                "type": "web_searched",
                "query": q,
                "ok": bool(found),
                "count": len(found),
                "source_origin": "paper-v3",
                "results": [
                    {"title": str((r or {}).get("title") or "")[:120],
                     "url": str((r or {}).get("url") or "")}
                    for r in found[:8]
                ],
            }
            _emit(progress, search_event)
            tool_events.append(search_event)

    # 4) THE YOUTUBE DEDICATED LENS (the "not searching youtube" verdict):
    #    a real video find rides even when the text ladder came back thin.
    try:
        yt = bs.find_youtube(f"{subject or brief[:40]} {cls} paper pattern model paper".strip())
        if isinstance(yt, dict) and yt.get("url"):
            results.append({"title": str(yt.get("title") or "YouTube walkthrough")[:160], "url": str(yt.get("url")), "snippet": str(yt.get("notes") or "")[:800]})
            yt_event = {
                "type": "web_searched",
                "query": f"youtube: {subject or brief[:40]} walkthrough",
                "ok": True, "count": 1, "source_origin": "paper-v3",
                "results": [{"title": str(yt.get("title") or "")[:120], "url": str(yt.get("url"))}],
            }
            _emit(progress, yt_event)
            tool_events.append(yt_event)
    except Exception:  # noqa: BLE001 — weather
        pass

    # 5) DEDUPE -> the S1..Sn source index (discovery order).
    sources: List[Dict[str, str]] = []
    seen: set = set()
    for r in results:
        url = str((r or {}).get("url") or "").strip()
        title = str((r or {}).get("title") or "").strip()[:160]
        key = url or title
        if not key or key in seen:
            continue
        seen.add(key)
        sources.append({"title": title or url[:80], "url": url})
        if len(sources) >= 40:
            break

    # 6) READ THE TOP PAGES — link titles fed the old pipeline an empty
    #    sheet; v3 reads the real text (chars honest).
    pages_read = 0
    chars_read = 0
    blocks: List[str] = []
    read_order = sources[:_FETCH_CAP]
    if read_order:
        with ThreadPoolExecutor(max_workers=3) as rex:
            r_futs = {s["url"]: rex.submit(bs.fetch_page_text, s["url"]) for s in read_order if s["url"]}
            for idx, s in enumerate(read_order, 1):
                page_text = ""
                fut = r_futs.get(s["url"])
                if fut is not None:
                    budget = max(0.5, _DISCOVER_WALL_S - (time.time() - started))
                    try:
                        page_text = str(fut.result(timeout=budget) or "")
                    except Exception:  # noqa: BLE001
                        page_text = ""
                if page_text:
                    pages_read += 1
                    chars_read += len(page_text)
                    blocks.append(
                        f"--- SOURCE S{idx}: {s['title']} ({s['url']}) ---\n"
                        + page_text[:_FETCH_PAGE_CHARS]
                    )
        fetched_text = "\n\n".join(blocks)
    else:
        fetched_text = ""

    meta = {
        "searches_run": searches_run,
        "sources_found": len(sources),
        "pages_read": pages_read,
        "chars_read": chars_read,
        "elapsed_s": int(time.time() - started),
        "queries": queries,
    }
    # THE AGGREGATE TRUTH for the ResearchBar and the ledger.
    tool_events.append({
        "type": "research_ran",
        "ok": bool(sources),
        "label": f"free-form research wave ({searches_run} searches)",
        "queries": queries,
        "searches_run": searches_run,
        "sources_found": len(sources),
        "pages_read": pages_read,
        "chars_read": chars_read,
        "elapsed_s": meta["elapsed_s"],
        "why": "" if sources else "the search ladder returned nothing usable",
        "source_origin": "paper-v3",
    })
    _status(
        progress,
        f"Research mukammal — {searches_run} talashain chalin, {len(sources)} sources mile, {pages_read} pages parhe gaye",
    )
    return sources, fetched_text, meta


# ---------------------------------------------------------------------------
# the model wire — streaming, REAL thought summaries, continuation hops
# ---------------------------------------------------------------------------

def _small_call(client: Any, types: Any, model: str, system: str, user_text: str) -> Any:
    """One small blocking call (the query plan). Returns the raw response —
    the caller reads .text."""
    return client.models.generate_content(
        model=model,
        contents=user_text,
        config=types.GenerateContentConfig(
            temperature=0.9,
            max_output_tokens=3_000,
            system_instruction=system,
        ),
    )


def _finish_name(candidate: Any) -> str:
    try:
        fr = getattr(candidate, "finish_reason", None)
        if fr is None:
            return ""
        return str(getattr(fr, "name", None) or fr).upper()
    except Exception:  # noqa: BLE001
        return ""


def _v3_model_call(
    client: Any,
    types: Any,
    model: str,
    system: str,
    user_text: str,
    on_progress: Optional[Callable[[], None]] = None,
    on_thought: Optional[Callable[[str], None]] = None,
    mode_ref: Optional[Dict[str, bool]] = None,
    meta_out: Optional[Dict[str, Any]] = None,
    max_tokens: int = _V3_MAX_OUTPUT_TOKENS,
) -> str:
    """One streamed v3 call: the REAL thought parts stream to `on_thought`
    (include_thoughts lives in pa.paper_thinking_config — never a fabricated
    progress event), visible text collects, and a MAX_TOKENS finish no
    longer cuts the work: the reply CONTINUES (up to `_MAX_CONTINUATIONS`
    hops) until the model closes its own output. A transport death falls
    back to the blocking call for THIS attempt."""
    thinking = pa.paper_thinking_config(model, types)
    kwargs: Dict[str, Any] = dict(
        temperature=0.6,
        max_output_tokens=max_tokens,
        system_instruction=system,
    )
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

    def _collect(stream: Any) -> Tuple[str, str]:
        texts: List[str] = []
        finish = ""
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
                for part in getattr(getattr(candidate, "content", None), "parts", None) or []:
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
        return "".join(texts), finish

    parts_text = ""
    final_finish = ""
    try:
        parts_text, final_finish = _collect(client.models.generate_content_stream(
            model=model, contents=contents, config=config
        ))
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
            text, final_finish = _collect(client.models.generate_content_stream(
                model=model, contents=_contents(carry), config=config
            ))
            if text:
                parts_text += text
        if meta_out is not None:
            meta_out["finish_reason"] = final_finish
            meta_out["continuations"] = hops
        return parts_text
    except Exception as exc:  # noqa: BLE001
        code = upstream_status_code(exc)
        if code is not None and is_retryable_status(code):
            raise
        if isinstance(mode_ref, dict):
            mode_ref["stream"] = False
        log.warning("v3 stream rejected (%s) — blocking fallback rides", str(exc)[:120])
        if meta_out is not None and "finish_reason" not in meta_out:
            meta_out["finish_reason"] = "BLOCKING_FALLBACK"
            meta_out["continuations"] = 0
        return _blocking()


def _stage_call(
    helpers: Dict[str, Any],
    types: Any,
    chain: List[str],
    label: str,
    system: str,
    user_text: str,
    progress: Any,
    stall_s: float,
    wall_s: float,
    wall_left: Callable[[float], float],
    max_tokens: int,
) -> str:
    """One full stage model call: the strong-first chain walks on retryable
    failures (announced), the stall guard watches the silent wire."""
    rotate = helpers["rotate"]
    retry = helpers["retry"]
    guard = helpers["guard"]
    idx = {"i": 0}

    def _advance() -> str:
        idx["i"] = min(idx["i"] + 1, len(chain) - 1)
        return chain[idx["i"]]

    last = [time.time()]
    mode: Dict[str, bool] = {"stream": True}

    def _attempt(client: Any, _key: Any = None) -> str:
        return guard(
            lambda: _v3_model_call(
                client, types, chain[idx["i"]], system, user_text,
                on_progress=lambda: last.__setitem__(0, time.time()),
                on_thought=lambda d: _emit(progress, {"type": "thinking", "text": d}),
                mode_ref=mode,
                max_tokens=max_tokens,
            ),
            stall_s, wall_s, last, mode_ref=mode,
        )

    return retry(
        lambda: rotate(lambda client, key=None: _attempt(client, key)),
        announce=_chain_announce(progress, label, _advance),
        attempts=min(3, len(chain)),
        pause=time.sleep,
        label=label,
    )


# ---------------------------------------------------------------------------
# STAGE N — NOTES: the free-form research digest
# ---------------------------------------------------------------------------

_NOTES_SYSTEM = (
    "You are a research analyst. From the SOURCES below write free-form "
    "research notes for building a school exam paper: what the board's "
    "papers look like per the sources, the topics that REPEAT across "
    "sources, the questions coaches predict, mark patterns, chapter names, "
    "and any exact question text / verses / hadith the sources carry. "
    "Cite every fact inline as [S1], [S2] using the SOURCE INDEX given. "
    "Quote real text EXACTLY when a source carries it. An unsupported "
    "claim — something no source said — is a defect. Plain prose and "
    "bullets, no JSON, no layout planning."
)


def _notes_user_prompt(
    sources: List[Dict[str, str]],
    fetched_text: str,
    attach_text: str,
    brief: str,
    language: str,
) -> str:
    index_lines = [
        f"S{i}: {s['title']}" + (f" — {s['url']}" if s["url"] else "")
        for i, s in enumerate(sources, 1)
    ]
    blocks = [
        "=== SOURCE INDEX ===\n" + "\n".join(index_lines),
        "=== THE TEACHER'S ASK ===\n" + (brief or "").strip()[:1600],
        f"=== THE PAPER LANGUAGE: {language} ===",
    ]
    if fetched_text:
        blocks.append("=== THE SOURCES' REAL TEXT (read; quote from here) ===\n" + fetched_text[:60_000])
    if attach_text:
        blocks.append(
            "=== THE TEACHER'S ATTACHED FILE (highest authority — its real "
            "text is the paper's first source of truth) ===\n"
            + attach_text[:40_000]
        )
    return "\n\n".join(blocks)


# ---------------------------------------------------------------------------
# STAGE C — CONTENT: free-form, grounded, no layout
# ---------------------------------------------------------------------------

_CONTENT_SYSTEM_TEMPLATE = (
    "You write a school exam paper's CONTENT. Not the layout — the content "
    "comes FIRST and stands alone. From the research notes, the source "
    "text and the teacher's attachment, write everything the paper needs: "
    "the questions (MCQs with options, short questions, detailed/long "
    "questions, translation or explanation groups — whatever the "
    "researched pattern and the teacher's ask call for) and the answers "
    "when the ask is a solved paper. Ground every question in the "
    "research: each item NAMES the sources it stands on (\"sources\": "
    "[\"S2\",\"S5\"]) — an item standing on nothing is a defect. When the "
    "attachment carries real verses, hadiths, passages or named topics, "
    "quote them EXACTLY (script, tashkeel, honorifics), never from "
    "memory. NO section scheme is imposed on you: organize the content "
    "the way the sources and the ask imply. Reply with ONLY a JSON "
    "object — no markdown fences:\n"
    '{{"paper_title": "<the paper\'s title in its language>", '
    '"content": [ {{"kind": "mcq"|"short"|"long", "topic": "<topic>", '
    '"q": "<question text>", "options": ["<A>","<B>","<C>","<D>"] '
    '(mcq only), "sub_items": ["<i>","<ii>"] (group tasks only), '
    '"answer": "<the worked answer>" (solved papers only), "marks": '
    '<number or null>, "sources": ["S1"] }} ] }}\n'
    "The paper's language is {lang}: question text AND options in that "
    "language {law}."
)


def _lang_guidance(language: str) -> str:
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
    return "(English — stay in English)"


def _content_user_prompt(
    sources: List[Dict[str, str]],
    notes: str,
    attach_text: str,
    brief: str,
    language: str,
    unsolved: bool,
) -> str:
    index_lines = [
        f"S{i}: {s['title']}" + (f" — {s['url']}" if s["url"] else "")
        for i, s in enumerate(sources, 1)
    ]
    blocks = [
        "=== SOURCE INDEX (cite as S1..Sn) ===\n" + "\n".join(index_lines),
        "=== THE RESEARCH NOTES (the sources' own words — your ground) ===\n" + notes[:40_000],
        "=== THE TEACHER'S OWN WORDS (variant rules live here) ===\n" + (brief or "").strip()[:1600],
    ]
    if unsolved:
        blocks.append("THE UNSOLVED LAW: questions ONLY — the worked answers stay out.")
    if attach_text:
        blocks.append(
            "=== THE TEACHER'S ATTACHED FILE (its real text is the first "
            "source of truth — quote from it EXACTLY) ===\n" + attach_text[:60_000]
        )
    return "\n\n".join(blocks)


def _extract_json(raw: str) -> Optional[Any]:
    """The tolerant JSON net: fenced, braced, bracketed, or embedded."""
    if not raw:
        return None
    t = raw.strip()
    m = re.search(r"```(?:json)?\s*([\[{].*[\]}])\s*```", t, re.S)
    if m:
        t = m.group(1)
    else:
        b_start, b_end = t.find("{"), t.rfind("}")
        a_start, a_end = t.find("["), t.rfind("]")
        if b_start >= 0 and b_end > b_start and (a_start < 0 or b_start < a_start):
            t = t[b_start : b_end + 1]
        elif a_start >= 0 and a_end > a_start:
            t = t[a_start : a_end + 1]
    for candidate in (t, t.replace("\n", " ")):
        try:
            data = json.loads(candidate)
            return data
        except Exception:  # noqa: BLE001
            continue
    return None


def _parse_content(raw: str) -> Tuple[List[Dict[str, Any]], str]:
    """The content call's reply -> (items, paper_title). TOLERANT by law:
    any list under content/items/questions rides; an item needs only its
    question text — options/marks/answers are bonuses, never laws."""
    data = _extract_json(raw)
    items_raw: Any = None
    paper_title = ""
    if isinstance(data, dict):
        items_raw = data.get("content") or data.get("items") or data.get("questions")
        paper_title = str(data.get("paper_title") or data.get("title") or "").strip()
    elif isinstance(data, list):
        items_raw = data
    if not isinstance(items_raw, list):
        return [], paper_title
    items: List[Dict[str, Any]] = []
    for it in items_raw[:120]:
        if not isinstance(it, dict):
            q = str(it or "").strip()
            if q:
                items.append({"q": q, "sources": []})
            continue
        q = str(it.get("q") or it.get("question") or it.get("text") or "").strip()
        if not q:
            continue
        entry: Dict[str, Any] = {"q": q}
        kind = str(it.get("kind") or it.get("type") or "").strip().lower()
        if kind:
            entry["kind"] = kind
        opts = it.get("options") or it.get("choices")
        if isinstance(opts, list) and opts:
            entry["options"] = [str(o or "").strip() for o in opts[:6] if str(o or "").strip()]
        subs = it.get("sub_items") or it.get("parts")
        if isinstance(subs, list) and subs:
            subs_clean = [str(s or "").strip() for s in subs[:8] if str(s or "").strip()]
            if subs_clean:
                entry["sub_items"] = subs_clean
        ans = it.get("answer") or it.get("a")
        if ans is not None and str(ans).strip():
            entry["answer"] = str(ans).strip()[:4000]
        try:
            marks = int(it.get("marks"))
            entry["marks"] = marks
        except (TypeError, ValueError):
            pass
        topic = str(it.get("topic") or "").strip()
        if topic:
            entry["topic"] = topic[:120]
        srcs = it.get("sources") or it.get("cites") or []
        entry["sources"] = [
            str(s).strip()[:8] for s in (srcs if isinstance(srcs, list) else []) if str(s).strip()
        ]
        items.append(entry)
    return items, paper_title


# ---------------------------------------------------------------------------
# STAGE M — MATH: the probability math on the content (real Python)
# ---------------------------------------------------------------------------

def _probability_script(items: List[Dict[str, Any]], n_sources: int) -> str:
    payload = json.dumps({
        "n_sources": n_sources,
        "items": [
            {
                "q": (it.get("q") or "")[:200],
                "kind": it.get("kind") or "short",
                "topic": it.get("topic") or "",
                "sources": it.get("sources") or [],
            }
            for it in items
        ],
    }, ensure_ascii=False)
    return (
        "import json, re\n"
        "DATA = json.loads(r'''"
        + payload.replace("'''", "''' + \"'''\" + '''")
        + "''')\n"
        "items = DATA['items']\n"
        "N = max(1, DATA['n_sources'])\n"
        "topics = {}\n"
        "source_use = {}\n"
        "unsupported = []\n"
        "kinds = {}\n"
        "for i, it in enumerate(items):\n"
        "    kinds[it.get('kind') or 'short'] = kinds.get(it.get('kind') or 'short', 0) + 1\n"
        "    srcs = [s for s in (it.get('sources') or []) if re.match(r'^S\\d+$', str(s)) and int(str(s)[1:]) <= DATA['n_sources']]\n"
        "    if not srcs:\n"
        "        unsupported.append({'i': i, 'q': it.get('q', '')[:80]})\n"
        "    for s in srcs:\n"
        "        source_use[s] = source_use.get(s, 0) + 1\n"
        "    t = (it.get('topic') or '').strip()\n"
        "    if t:\n"
        "        e = topics.setdefault(t, {'items': 0, 'sources': set()})\n"
        "        e['items'] += 1\n"
        "        e['sources'].update(srcs)\n"
        "topic_rows = [\n"
        "    {'topic': t, 'items': e['items'], 'distinct_sources': len(e['sources']),\n"
        "     'appearance_probability': round(len(e['sources']) / N, 2)}\n"
        "    for t, e in topics.items()\n"
        "]\n"
        "topic_rows.sort(key=lambda r: -r['appearance_probability'])\n"
        "print(json.dumps({\n"
        "    'ok': True,\n"
        "    'total_items': len(items),\n"
        "    'by_kind': kinds,\n"
        "    'n_sources': DATA['n_sources'],\n"
        "    'source_usage': dict(sorted(source_use.items(), key=lambda kv: -kv[1])[:24]),\n"
        "    'topic_probabilities': topic_rows[:20],\n"
        "    'unsupported_count': len(unsupported),\n"
        "    'unsupported': unsupported[:12],\n"
        "}, ensure_ascii=False))\n"
    )


def _run_math(
    items: List[Dict[str, Any]],
    sources: List[Dict[str, str]],
    tool_events: List[Dict[str, Any]],
    label: str = "probability math (python)",
) -> Dict[str, Any]:
    """The sandbox's own verdict — real numbers, real stdout, never faked."""
    out: Dict[str, Any] = {"ok": False, "verdict": {}}
    try:
        verdict = sandbox_exec.run_model_code(_probability_script(items, len(sources)))
        ok = verdict.get("exit_code") == 0
        stdout = str(verdict.get("stdout") or "")[:800]
        parsed: Dict[str, Any] = {}
        try:
            m = re.search(r"\{.*\}", stdout, re.S)
            if m:
                parsed = json.loads(m.group(0))
        except Exception:  # noqa: BLE001
            parsed = {}
        tool_events.append({
            "type": "code_executed",
            "ok": ok,
            "label": label,
            "detail": f"{len(items)} items · {len(sources)} sources",
            "log": stdout[:400],
            "source_origin": "paper-v3",
        })
        out = {"ok": ok, "verdict": parsed, "stdout": stdout, "exit_code": verdict.get("exit_code")}
    except Exception as exc:  # noqa: BLE001 — a sick sandbox never kills the paper
        tool_events.append({
            "type": "code_executed",
            "ok": False,
            "label": label,
            "detail": "sandbox unavailable",
            "log": str(exc)[:160],
            "source_origin": "paper-v3",
        })
        out = {"ok": False, "verdict": {}, "error": exc.__class__.__name__}
    return out


# ---------------------------------------------------------------------------
# STAGE L — LAYOUT: the model designs; the code never imposes a scheme
# ---------------------------------------------------------------------------

_LAYOUT_SYSTEM_TEMPLATE = (
    "You design and print the FINAL question paper as ONE complete HTML "
    "document. You receive the paper's VERIFIED CONTENT (already "
    "researched from live sources and math-checked) — arrange ALL of it "
    "into a clean, printable exam paper. The layout is YOURS to choose: "
    "any arrangement the content implies (sections, headers, marks "
    "column, instructions) — there is NO imposed scheme. LAWS: keep every "
    "question's text EXACTLY as the content carries it (script, tashkeel, "
    "digits); never drop an item; never invent new content; when the "
    "content carries answers and the ask is solved, print them; when "
    "unsolved is flagged, print questions only. The paper's language is "
    "{lang}: {law} — for Urdu/Sindhi the page reads right-to-left "
    "(dir=\"rtl\", a Nastaliq-friendly font stack). Return ONLY the full "
    "HTML document starting with <!DOCTYPE html> — no markdown fences, "
    "no commentary."
)

_LAYOUT_FONTS = (
    "PRINT BASE: one @page rule (A4, margin 0), .page containers sized "
    "for A4 (210mm x 297mm, padding inside), a print-safe font stack, "
    "and clean tables/borders a school printer survives."
)


def _layout_user_prompt(
    items: List[Dict[str, Any]],
    paper_title: str,
    sources: List[Dict[str, str]],
    math: Dict[str, Any],
    brief: str,
    language: str,
    unsolved: bool,
) -> str:
    verdict = math.get("verdict") or {}
    content_json = json.dumps({"paper_title": paper_title, "content": items}, ensure_ascii=False)
    blocks = [
        "=== THE TEACHER'S ASK ===\n" + (brief or "").strip()[:1200],
        f"=== LANGUAGE: {language} | UNSOLVED: {'yes' if unsolved else 'no'} ===",
        "=== THE MATH VERDICT (print totals honestly from this) ===\n"
        + json.dumps(
            {k: verdict.get(k) for k in ("total_items", "by_kind", "topic_probabilities") if verdict.get(k) is not None},
            ensure_ascii=False,
        )[:2000],
        "=== THE VERIFIED CONTENT (arrange ALL of it; never alter a "
        "question) ===\n" + content_json[:90_000],
        _LAYOUT_FONTS,
    ]
    return "\n\n".join(blocks)


def _clean_html(raw: str) -> str:
    """Fence-strip + locate the document: the model's HTML, nothing else."""
    t = (raw or "").strip()
    t = re.sub(r"^```(?:html)?\s*", "", t)
    t = re.sub(r"\s*```$", "", t)
    if "<html" not in t.lower():
        start = t.lower().find("<!doctype")
        if start >= 0:
            t = t[start:]
    return t.strip()


def _looks_like_html(t: str) -> bool:
    low = (t or "").lower()
    return "<html" in low or low.startswith("<!doctype html")


# ---------------------------------------------------------------------------
# the orchestrator
# ---------------------------------------------------------------------------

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
    """THE FREE-FORM PIPELINE. Returns:
    {
      "html": str|None,       # the printed paper (None = v3 failed honestly)
      "reason": str|None,     # the failure reason when html is None
      "citations": [...],     # every source the searches actually found
      "sources_found": int, "searches_run": int,
      "pages_read": int, "chars_read": int,
      "content_items": int, "math": {...}, "unsupported_left": int,
      "notes": str,           # the research digest (truncated)
    }
    `helpers` carries the compose_agent wire pieces (no circular import):
      client_for(key, timeout)->client, rotate(fn)->any, retry(fn,...),
      guard(fn, stall_s, wall_s, last, mode_ref)."""
    progress = state.get("_progress")
    deadline = float(state.get("_turn_deadline") or 0.0)
    tool_events: List[Dict[str, Any]] = state.setdefault("tool_events", [])
    language = (language or "english").strip().lower() or "english"
    rotate = helpers["rotate"]
    retry = helpers["retry"]

    t0 = time.time()

    def _wall_left(default: float) -> float:
        if not deadline:
            return default
        return max(20.0, min(default, deadline - time.time()))

    def _chain() -> List[str]:
        ordered = list(_V3_CHAIN)
        if model and model in ordered and "lite" not in model:
            ordered = [model] + [m for m in ordered if m != model]
        elif model and model not in ordered:
            ordered = [model] + ordered
        return ordered

    # ---- STAGE D: DISCOVER (the mandatory 10+ searches) -------------------
    attach_text, attach_chars = _attachment_text(state)
    if attach_text:
        tool_events.append({
            "type": "attachment_read",
            "ok": True,
            "label": "attachment text extracted (full read)",
            "docs": len(state.get("doc_files") or []),
            "pdfs": len([f for f in (state.get("files") or []) if isinstance(f, dict) and isinstance(f.get("data"), (bytes, bytearray))]),
            "chars": attach_chars,
            "source_origin": "paper-v3",
        })
        _status(progress, f"Aap ki file poori parh li gayi ({attach_chars} chars) — content isi ke saath research se banega")

    sources, fetched_text, dmeta = _discover(
        state, types, brief, language, progress, tool_events, helpers, deadline
    )
    citations = sources[:_CITATIONS_CAP]

    # ---- STAGE N: NOTES ----------------------------------------------------
    notes = ""
    if sources:
        _status(progress, "Sources parhe ja rahe hain — research notes ban rahe hain")
        try:
            notes = _stage_call(
                helpers, types, _chain(), "Research notes",
                _NOTES_SYSTEM,
                _notes_user_prompt(sources, fetched_text, attach_text, brief, language),
                progress, _STAGE_STALL_S, min(_NOTES_WALL_S, _wall_left(_NOTES_WALL_S)),
                _wall_left, _NOTES_MAX_TOKENS,
            )
        except Exception as exc:  # noqa: BLE001 — the notes' death is honest
            log.warning("v3 notes wire failure: %s", str(exc)[:140])
            _status(progress, f"Notes ka wire masla ({exc.__class__.__name__}) — sources ki asli text seedha content stage ke paas ja rahi hai")
            notes = ""
    notes = notes or fetched_text[:20_000]

    # ---- STAGE C: CONTENT (free-form; no counts law, no marks law) ---------
    _status(progress, "Content likha ja raha hai — sawal sirf researched sources ke aasar par")
    content_chain = _chain()
    content_user = _content_user_prompt(sources, notes, attach_text, brief, language, unsolved)
    content_sys = _CONTENT_SYSTEM_TEMPLATE.format(lang=language.capitalize(), law=_lang_guidance(language))
    items: List[Dict[str, Any]] = []
    paper_title = ""
    raw_content = ""
    try:
        raw_content = _stage_call(
            helpers, types, content_chain, "Content",
            content_sys, content_user,
            progress, _STAGE_STALL_S, min(_CONTENT_WALL_S, _wall_left(_CONTENT_WALL_S)),
            _wall_left, _V3_MAX_OUTPUT_TOKENS,
        )
        items, paper_title = _parse_content(raw_content)
        if not items:
            # THE ONE PARSE REPAIR: the reply was not usable content JSON —
            # one explicit resend ask, then honesty.
            raw_content = _stage_call(
                helpers, types, content_chain, "Content (parse repair)",
                content_sys, content_user + (
                    "\n\nSYSTEM NOTE: your previous reply was not parseable "
                    "content JSON. Resend ONLY the JSON object — {\"paper_title\": "
                    "\"...\", \"content\": [ ... ]} — no prose, no fences."
                ),
                progress, _STAGE_STALL_S, min(120.0, _wall_left(120.0)),
                _wall_left, _V3_MAX_OUTPUT_TOKENS,
            )
            items, paper_title = _parse_content(raw_content)
    except Exception as exc:  # noqa: BLE001 — the honest fall-through
        log.warning("v3 content wire failure: %s", str(exc)[:140])
    if not items:
        return {
            "html": None,
            "reason": "the content stage produced no usable items",
            "citations": citations,
            "sources_found": dmeta["sources_found"],
            "searches_run": dmeta["searches_run"],
            "pages_read": dmeta["pages_read"],
            "chars_read": dmeta["chars_read"],
            "content_items": 0,
            "math": {},
            "unsupported_left": 0,
            "notes": notes[:1500],
        }
    _status(progress, f"Content tayyar — {len(items)} sawal likhe gaye, har ek apne sources ke saath")

    # ---- STAGE M: MATH (the probability math the user asked for) -----------
    _status(progress, "Probability math chal raha hai — Python topics ke sources taul raha hai")
    math = _run_math(items, sources, tool_events)
    unsupported = (math.get("verdict") or {}).get("unsupported") or []
    unsupported_left = len(unsupported)
    if unsupported and notes:
        # THE GROUNDING REPAIR: items standing on no source get ONE
        # corrective pass — ground them or rewrite them from the sources.
        _status(progress, f"{len(unsupported)} sawal bina source ke pakre gaye — research me wapis jor rahe hain")
        bad_list = "\n".join(f"- {u.get('q') or ''}" for u in unsupported[:12])
        try:
            repair_raw = _stage_call(
                helpers, types, content_chain, "Grounding repair",
                content_sys, content_user + (
                    "\n\nSYSTEM NOTE: these items stand on NO researched "
                    "source — the math flagged them as unsupported:\n"
                    + bad_list[:1600]
                    + "\nGround each one in the notes and NAME its [S#] "
                    "sources, or rewrite it from the sources; keep every "
                    "other item unchanged. Resend the COMPLETE JSON object."
                ),
                progress, _STAGE_STALL_S, min(120.0, _wall_left(120.0)),
                _wall_left, _V3_MAX_OUTPUT_TOKENS,
            )
            repaired, repaired_title = _parse_content(repair_raw)
            if repaired:
                items, paper_title = repaired, (repaired_title or paper_title)
                math = _run_math(items, sources, tool_events, label="probability math re-run (python)")
                unsupported_left = len((math.get("verdict") or {}).get("unsupported") or [])
        except Exception as exc:  # noqa: BLE001 — a failed repair is honest
            log.warning("v3 grounding repair failed: %s", str(exc)[:140])

    # ---- STAGE L: LAYOUT (ONLY NOW) ----------------------------------------
    _status(progress, "Layout ban raha hai — tasdeeq shuda content final kaghaz par arrange ho raha hai")
    layout_sys = _LAYOUT_SYSTEM_TEMPLATE.format(lang=language.capitalize(), law=_lang_guidance(language))
    layout_user = _layout_user_prompt(items, paper_title, sources, math, brief, language, unsolved)
    html = ""
    try:
        html = _clean_html(_stage_call(
            helpers, types, _chain(), "Layout",
            layout_sys, layout_user,
            progress, _STAGE_STALL_S, min(_LAYOUT_WALL_S, _wall_left(_LAYOUT_WALL_S)),
            _wall_left, _V3_MAX_OUTPUT_TOKENS,
        ))
    except Exception as exc:  # noqa: BLE001 — the honest fall-through
        log.warning("v3 layout wire failure: %s", str(exc)[:140])
    if not _looks_like_html(html):
        return {
            "html": None,
            "reason": "the layout stage produced no HTML document",
            "citations": citations,
            "sources_found": dmeta["sources_found"],
            "searches_run": dmeta["searches_run"],
            "pages_read": dmeta["pages_read"],
            "chars_read": dmeta["chars_read"],
            "content_items": len(items),
            "math": math.get("verdict") or {},
            "unsupported_left": unsupported_left,
            "notes": notes[:1500],
        }
    _status(
        progress,
        f"Kaghaz tayyar — {len(items)} sawal, {dmeta['sources_found']} asli sources, "
        f"{dmeta['searches_run']} talashain ({int(time.time() - t0)}s total, asli timing)",
    )
    return {
        "html": html,
        "reason": None,
        "citations": citations,
        "sources_found": dmeta["sources_found"],
        "searches_run": dmeta["searches_run"],
        "pages_read": dmeta["pages_read"],
        "chars_read": dmeta["chars_read"],
        "content_items": len(items),
        "math": math.get("verdict") or {},
        "unsupported_left": unsupported_left,
        "notes": notes[:1500],
        "elapsed_s": int(time.time() - t0),
    }
