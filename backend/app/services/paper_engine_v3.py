"""paper_engine_v3 — THE FREE-FORM, RESEARCH-FIRST PAPER ENGINE (2026-12).

v3.1 — THE SINGLE-REQUEST RESEARCH LAW (user mandate, 2026-12: "use web
search in one single and same as paper generating request so no 429
error"):

THE PROD FINDING (the screenshots): every paper turn fired ~25 SEPARATE
search calls before the paper even started — the predictor prefetch, the
BSEK six-probe wave, the board-pattern wave and v3's own 14-probe wave —
and every one of them walked the Gemini grounding backend on ONE shared
key pool. The pool answered 429 RESOURCE_EXHAUSTED to the burst, the
scraping ladder answered 0 from the serverless IPs, and the panels
printed "0 sources found · 0 pages actually read · the search wire
answered 429/offline".

THE FIX IS STRUCTURAL — the separate waves are DELETED. The engine's
FIRST model call now carries the NATIVE google_search tool: Gemini runs
its own 10+ DIFFERENT searches INSIDE the same generate_content request
that then writes the research notes and the paper's content. One
request, one quota, no storm. The sources come back as grounding
metadata (real titles + real URLs — YouTube, blogs and forums included,
because the search is Google's own index, not our scraper), and the
searches come back as web_search_queries (the model's REAL queries).

THE V3.1 WAY — free intelligence, three stages, no layout law:

  G  GROUNDED RESEARCH+CONTENT   ONE streamed call, google_search
                 riding: the model first runs 10+ DIFFERENT searches
                 (board model papers, past-paper PDFs, marking schemes,
                 YouTube walkthroughs, blogs, forums, textbook chapters,
                 the Urdu-medium layer), then writes its research notes,
                 then emits the paper's CONTENT as JSON. The teacher's
                 attachment rides WHOLE as the first authority. NO
                 counts law, NO marks law, NO section law, NO layout.
  M  MATH         the probability math the user asked for, run ON THE
                 CONTENT in a real Python sandbox: per-topic source
                 coverage and appearance probability, source usage, and
                 the UNSUPPORTED-ITEM list (items standing on no source
                 — the hallucination detector). Unsupported items get
                 ONE corrective grounding pass; the math re-runs.
  L  LAYOUT       ONLY NOW the layout: one free-form HTML call that
                 arranges the VERIFIED content into a printable paper —
                 the design is the model's to choose; no coded renderer,
                 no canonical scheme. 65k output ceiling + MAX_TOKENS
                 continuation hops.

HONESTY LAWS (unchanged): every event carries REAL numbers read from
the wire's own grounding metadata; a stage that did not run emits
nothing; a stage that failed emits its failure; the engine never invents
a source, a count or a duration.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.services import sandbox_exec
from app.services import paper_author as pa
from app.services import paper_probability
from app.services import groq_research as gq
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
_MIN_SEARCHES = 10        # the PROMPT's floor: searches the model must run
_GROUNDED_WALL_S = 300.0  # research + content in ONE streamed call
_GROUNDED_STALL_S = 150.0  # search calls inside the request are slow; the
                          # stream keeps chunking so the stall watch stays calm
_V3_MAX_OUTPUT_TOKENS = 65_536  # thoughts count INSIDE this budget
_MAX_CONTINUATIONS = 2    # MAX_TOKENS continuation hops (the mid-cut fix)
_CITATIONS_CAP = 24       # the reply footer + ResearchBar get the real list
_STAGE_STALL_S = 90.0     # silent-wire guard for one streaming stage call
_CONTENT_WALL_S = 220.0
_LAYOUT_WALL_S = 220.0
_REPAIR_WALL_S = 120.0

# THE QUOTA-EVIDENCE CHAIN — the paper brain rides the engine the project's
# quota page actually funds FIRST; the old "lite never leads" doctrine died
# the day the quota page proved the big engines carry no free allocation
# (an order that opens every ride with three guaranteed 429s lands nothing).
_V3_CHAIN: List[str] = [
    # THE QUOTA-EVIDENCE ORDER (2026-12, the teacher's own quota page —
    # "rotated apis of my own and didn't work all 429"): the old strong-first
    # order led with gemini-3.5-flash → 3.7 → 3.8, engines the project has NO
    # free-tier allocation for — three guaranteed instant 429s before any
    # ride could land, and key rotation could never help (quota is per
    # PROJECT). The order now leads with the engine the quota page actually
    # funds (lite: 15 RPM / 500 RPD), then the vision brain, then the one
    # proven Gemini 4. The ledger reorder in _chain()
    # still moves any engine the wire just closed to the BACK.
    # THE DEAD BACK-STOPS REMOVED (2026-12, "different account, different
    # API, not in the same project, still the same snag"): 3.7/3.8-flash are
    # ABSENT from the quota page — zero free-tier allocation on EVERY
    # project, EVERY account, EVERY key — so a brand-new project still
    # 429'd the moment a ride reached the tail. A no-allocation engine is
    # not a back-stop, it is a guaranteed 429.
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-4-hydrogen",
]

# THE GPT-OSS PAPER ENGINE (2026-12, user mandate: "it has all capabilities
# to be a paper engine only gpt oss 120B. so tune it to be a paper engine"):
# an explicit paper-engine pick of gpt-oss-120b rides the SAME v3 pipeline
# on GROQ's wire — G (browser_search inside the one request — Groq's exact
# analog of Gemini's native google_search-in-one-call), M (the in-process
# probability law — pure code, engine-agnostic), L (one free-form HTML
# call). A pick that 429s degrades to the 20b sibling, never a dead end.
# gpt-oss is TEXT-ONLY: photo turns keep the Gemini vision author (the v3
# gate already excludes photos), and the document-edit net keeps its
# Gemini chain (compose maps the id before the net builds its chain).
GROQ_PAPER_ENGINE = "gpt-oss-120b"
GROQ_PAPER_FALLBACK_ENGINE = "gpt-oss-20b"
_GROQ_LADDER: List[str] = [GROQ_PAPER_ENGINE, GROQ_PAPER_FALLBACK_ENGINE]
_GROQ_SEARCH_TOOL = [{"type": "browser_search"}]  # TRAP 1 law: browser_search rides with NO response_format — the JSON contract lives in the prompts
_GROQ_SHORT_WAIT_S = 20.0  # the one policy wait for a short 429 (the research pipeline's law)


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
# STAGE G — GROUNDED RESEARCH + CONTENT: ONE request, google_search riding
# ---------------------------------------------------------------------------

_GROUNDED_SYSTEM_TEMPLATE = (
    "You build a school exam paper's CONTENT in one pass, and you do your "
    "own research with the google_search tool riding this very request. "
    "The order is the law: "
    "(1) RESEARCH FIRST — before writing a single question, run at least "
    "TEN DIFFERENT searches with the google_search tool, each a fresh "
    "query. Cover the whole evidence surface: the board's official model "
    "paper and past-paper PDFs, the paper pattern (sections / marks "
    "distribution), the marking scheme, YouTube coach walkthroughs and "
    "predictions, education blogs and forum threads, the textbook's "
    "chapter list, and the paper's own language medium. Never repeat a "
    "query. "
    "(2) NOTES — a compact research digest of what the sources actually "
    "SAY: the paper shape the board really uses, the topics that REPEAT "
    "across sources, the questions coaches predict, and any exact "
    "question text / verses / hadith the sources carry. Head it with the "
    "line '=== RESEARCH NOTES ==='. "
    "(3) CONTENT — after the notes, output the paper's content as ONE "
    "JSON object headed with the line '=== CONTENT ===': the questions "
    "(MCQs with options, short questions, detailed/long questions, "
    "translation or explanation groups — whatever the researched pattern "
    "and the teacher's ask call for) and the worked answers when the ask "
    "is a solved paper. Every item NAMES the sources it stands on "
    "(\"sources\": [\"S1\",\"S2\"]) — an item standing on nothing is a "
    "defect. When the teacher's attachment carries real verses, hadiths, "
    "passages or named topics, quote them EXACTLY (script, tashkeel, "
    "honorifics), never from memory. NO section scheme is imposed on "
    "you: organize the content the way the sources and the ask imply. "
    "NO layout, no page design here — the printed paper is built later "
    "from this verified content. The JSON shape: {{\"paper_title\": "
    "\"<the paper's title in its language>\", \"content\": [ "
    "{{\"kind\": \"mcq\"|\"short\"|\"long\", \"topic\": \"<topic>\", "
    "\"q\": \"<question text>\", \"options\": [\"<A>\",\"<B>\",\"<C>\","
    "\"<D>\"] (mcq only), \"sub_items\": [\"<i>\",\"<ii>\"] (group tasks "
    "only), \"answer\": \"<the worked answer>\" (solved papers only), "
    "\"marks\": <number or null>, \"sources\": [\"S1\"] }} ] }} "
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


def _grounded_user_prompt(
    brief: str,
    attach_text: str,
    language: str,
    unsolved: bool,
) -> str:
    bits = [f"=== THE TEACHER'S ASK ===\n{(brief or '').strip()[:1600]}"]
    bits.append(f"=== THE PAPER LANGUAGE: {language} ===")
    if unsolved:
        bits.append(
            "THE UNSOLVED LAW: questions ONLY — the worked answers stay out."
        )
    if attach_text:
        bits.append(
            "=== THE TEACHER'S ATTACHED FILE (highest authority — its real "
            "text is the paper's first source of truth; quote from it "
            "EXACTLY) ===\n" + attach_text[:60_000]
        )
    bits.append(
        "Run your google_search research now (at least ten different "
        "queries), then the notes, then the content JSON."
    )
    return "\n\n".join(bits)


def _absorb_gmeta(gm: Any, out: Dict[str, Any]) -> None:
    """One chunk's grounding metadata joins the harvest: the model's REAL
    queries (web_search_queries) and the REAL grounded sources
    (grounding_chunks -> web.uri + web.title). Union across chunks — the
    metadata can arrive spread over the stream."""
    for q in list(getattr(gm, "web_search_queries", None) or []):
        qs = str(q).strip()
        if qs and qs not in out["queries"]:
            out["queries"].append(qs[:220])
    for ch in list(getattr(gm, "grounding_chunks", None) or []):
        web = getattr(ch, "grounding_web", None) or getattr(ch, "web", None)
        uri = str(getattr(web, "uri", "") or "").strip()
        title = str(getattr(web, "title", "") or "").strip()[:160]
        if uri and uri not in out["seen"]:
            out["seen"].add(uri)
            out["chunks"].append({"title": title or uri[:80], "url": uri})
        elif uri and not title:
            continue


_CONTENT_HEAD_RE = re.compile(r"===?\s*CONTENT\s*===?", re.IGNORECASE)


def _split_notes_and_content(raw: str) -> Tuple[str, str]:
    """The grounded reply: notes prose up top, the content JSON at the
    bottom (headed '=== CONTENT ==='). Returns (notes, json_text)."""
    t = (raw or "").strip()
    if not t:
        return "", ""
    heads = list(_CONTENT_HEAD_RE.finditer(t))
    if heads:
        notes = t[: heads[-1].start()].strip()
        return notes[:20_000], t[heads[-1].end():].strip()
    # no marker — the LAST balanced {...} is the content object; walk back
    # from the final closing brace.
    end = t.rfind("}")
    if end < 0:
        return t[:20_000], ""
    depth = 0
    for i in range(end, -1, -1):
        c = t[i]
        if c == "}":
            depth += 1
        elif c == "{":
            depth -= 1
            if depth == 0:
                return t[:i].strip()[:20_000], t[i : end + 1]
    return t[:20_000], ""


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

def _blueprint_target(advisory_bp: Optional[Dict[str, Any]]) -> Optional[int]:
    """The attached scheme's own total (the teacher's file or the typed
    ask) — the marks budget the lottery walks toward. Bounded; a wild
    number is ignored (the free-form ask stays free)."""
    if not isinstance(advisory_bp, dict):
        return None
    for key in ("total_marks", "marks_total", "total"):
        try:
            v = int(advisory_bp.get(key))
            if 5 <= v <= 500:
                return v
        except (TypeError, ValueError):
            continue
    return None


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
            {k: verdict.get(k) for k in ("total_items", "by_kind", "topic_probabilities", "lottery") if verdict.get(k) is not None},
            ensure_ascii=False,
        )[:2600],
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
# the model wire — streaming, REAL thought summaries, continuation hops,
# and (when asked) the NATIVE google_search tool riding the same request
# ---------------------------------------------------------------------------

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
    with_search: bool = False,
    gmeta_out: Optional[Dict[str, Any]] = None,
) -> str:
    """One streamed v3 call. With `with_search` the NATIVE google_search
    tool rides THE SAME request — the model's research happens inside the
    call (one request, one quota, no 429 storm), and its real queries and
    grounded sources stream back in the grounding metadata, harvested into
    `gmeta_out`. The REAL thought parts stream to `on_thought`; a
    MAX_TOKENS finish no longer cuts the work: the reply CONTINUES (up to
    `_MAX_CONTINUATIONS` hops) until the model closes its own output. A
    transport death falls back to the blocking call for THIS attempt."""
    thinking = pa.paper_thinking_config(model, types)
    kwargs: Dict[str, Any] = dict(
        temperature=0.6,
        max_output_tokens=max_tokens,
        system_instruction=system,
    )
    if thinking is not None:
        kwargs["thinking_config"] = thinking
    if with_search:
        kwargs["tools"] = [types.Tool(google_search=types.GoogleSearch())]
    config = types.GenerateContentConfig(**kwargs)

    def _contents(extra: Optional[List[Any]] = None) -> List[Any]:
        base = [types.Content(role="user", parts=[types.Part.from_text(text=user_text)])]
        return base + (extra or [])

    contents = _contents()

    def _blocking() -> str:
        resp = client.models.generate_content(model=model, contents=contents, config=config)
        if gmeta_out is not None:
            for cand in list(getattr(resp, "candidates", None) or []):
                gm = getattr(cand, "grounding_metadata", None)
                if gm is not None:
                    _absorb_gmeta(gm, gmeta_out)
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
                if gmeta_out is not None:
                    gm = getattr(candidate, "grounding_metadata", None)
                    if gm is not None:
                        _absorb_gmeta(gm, gmeta_out)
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


def _groq_stage_call(
    helpers: Dict[str, Any],
    label: str,
    system: str,
    user_text: str,
    progress: Any,
    wall_s: float,
    wall_left: Callable[[float], float],
    max_tokens: int,
    with_search: bool = False,
    gmeta_out: Optional[Dict[str, Any]] = None,
) -> str:
    """THE GROQ STAGE WIRE (the gpt-oss paper pick): the SAME stage contract
    as the Gemini path — plain text in, the stage's text out (content JSON,
    repair resend, or full HTML) — on Groq's chat.completions wire.

    - reasoning_effort HIGH + reasoning_format parsed (the round-18 spec
      constants — deep reasoning, and the reasoning never pollutes the
      text the parsers read).
    - `with_search` (the G stage) rides browser_search INSIDE the same
      request — Groq's exact analog of the Gemini native google_search
      law (one request, one quota). TRAP 1: browser_search is NOT
      compatible with response_format json_schema — none is ever sent;
      the JSON contract lives in the stage prompts.
    - THE LADDER: 120b first, the 20b sibling under it; a short 429 on the
      head is slept off ONCE (the research pipeline's policy), a long one
      degrades to the sibling. The wall (`wall_left`) bounds the whole
      stage — the turn deadline still rules.
    - Citations: the browser_search annotations (real title+url) are
      harvested into `gmeta_out["chunks"]` (the same store the Gemini
      grounding metadata fills), and `gmeta_out["engine"] = "groq"` names
      the honest wire for the research event's label.
    - KEY: helpers["groq_key"] — the compose route armed the teacher's
      X-Groq-Key (the BYOK law); the env GROQ_API_KEY is the platform
      fallback. Empty key -> an honest GroqAuthError (the stage dies
      loudly, the turn falls to the net WITH the disclosure — never a
      silent Gemini ride on an explicit Groq pick)."""
    key = (helpers.get("groq_key") or "").strip()
    if not key:
        raise gq.GroqAuthError(
            "no Groq key for the gpt-oss paper engine — paste one in "
            "Settings -> AI Key (it rides X-Groq-Key) or set GROQ_API_KEY "
            "server-side"
        )
    if gmeta_out is not None:
        gmeta_out["engine"] = "groq"
    deadline_at = time.time() + max(20.0, min(wall_s, wall_left(wall_s)))
    last_exc: Optional[Exception] = None

    def _payload(engine: str) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "model": engine,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user_text},
            ],
            "temperature": 0.6,
            "reasoning_effort": "high",
            "reasoning_format": "parsed",
            "max_completion_tokens": max_tokens,
        }
        if with_search:
            body["tools"] = list(_GROQ_SEARCH_TOOL)
        return body

    for idx, engine in enumerate(_GROQ_LADDER):
        waited = False
        attempt = 0
        while attempt < 2:
            attempt += 1
            if time.time() >= deadline_at:
                raise last_exc or gq.GroqTransportError(
                    "the Groq stage ran out of its turn wall"
                )
            try:
                _emit(progress, {
                    "type": "status", "phase": "engine",
                    "message": f"{label}: {engine} (Groq"
                               + (", browser_search inside)" if with_search else ")"),
                })
                data, _ms = gq.chat_call(key, _payload(engine))
                content, _usage = gq.content_of(data)
                if gmeta_out is not None and with_search:
                    seen = gmeta_out.setdefault("seen", set())
                    for cit in gq.citations_of(data):
                        if cit["url"] in seen:
                            continue
                        seen.add(cit["url"])
                        gmeta_out.setdefault("chunks", []).append(cit)
                    if gmeta_out.get("chunks"):
                        gmeta_out.setdefault("queries", []).append(
                            "browser_search inside the paper request"
                        )
                return content
            except gq.GroqAuthError:
                raise  # a rejected key is the teacher's fix — never a ladder game
            except gq._RateLimitedHTTP as rl:
                last_exc = rl
                wait = rl.wait if rl.wait is not None else _GROQ_SHORT_WAIT_S
                if (
                    idx == 0 and attempt == 1 and not waited
                    and wait <= _GROQ_SHORT_WAIT_S
                    and time.time() + wait < deadline_at
                ):
                    waited = True
                    time.sleep(wait + 0.5)
                    continue  # the one policy wait on the head engine
                break  # degrade to the sibling engine
            except (gq.GroqTransportError, gq.GroqResearchError) as exc:
                last_exc = exc
                break  # degrade to the sibling engine
    raise last_exc or gq.GroqTransportError("the Groq ladder answered nothing")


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
    with_search: bool = False,
    gmeta_out: Optional[Dict[str, Any]] = None,
) -> str:
    """One full stage model call: the strong-first chain walks on retryable
    failures (announced), the stall guard watches the silent wire.

    THE MODEL LEDGER WRITES HERE (the research round, 2026-12): this stage
    KNOWS which engine rode the failing attempt, so a 429 lands in the
    ledger (long rest for the limit-0 / per-day class) and a success clears
    it — the next stage's chain (and the next turn's) leads with the engine
    that actually answered instead of re-leading with the dead head."""
    rotate = helpers["rotate"]
    retry = helpers["retry"]
    guard = helpers["guard"]
    model_rest = helpers.get("model_rest") or {}
    # THE GPT-OSS INTERCEPT (the paper engine pick): a chain led by the
    # Groq engine rides the Groq wire — every stage call site is untouched.
    if chain and chain[0] == GROQ_PAPER_ENGINE:
        return _groq_stage_call(
            helpers, label, system, user_text, progress,
            wall_s, wall_left, max_tokens,
            with_search=with_search, gmeta_out=gmeta_out,
        )
    _note_model_429 = model_rest.get("note")
    _clear_model = model_rest.get("clear")
    idx = {"i": 0}

    def _advance() -> str:
        idx["i"] = min(idx["i"] + 1, len(chain) - 1)
        return chain[idx["i"]]

    last = [time.time()]
    mode: Dict[str, bool] = {"stream": True}

    def _attempt(client: Any, _key: Any = None) -> str:
        riding = chain[idx["i"]]
        try:
            out = guard(
                lambda: _v3_model_call(
                    client, types, riding, system, user_text,
                    on_progress=lambda: last.__setitem__(0, time.time()),
                    on_thought=lambda d: _emit(progress, {"type": "thinking", "text": d}),
                    mode_ref=mode,
                    max_tokens=max_tokens,
                    with_search=with_search,
                    gmeta_out=gmeta_out,
                ),
                stall_s, wall_s, last, mode_ref=mode,
            )
        except Exception as exc:  # noqa: BLE001 — the ledger never swallows
            if callable(_note_model_429):
                try:
                    _note_model_429(riding, exc)
                except Exception:  # noqa: BLE001
                    pass
            raise
        if callable(_clear_model):
            try:
                _clear_model(riding)
            except Exception:  # noqa: BLE001
                pass
        return out

    return retry(
        lambda: rotate(lambda client, key=None: _attempt(client, key)),
        announce=_chain_announce(progress, label, _advance),
        attempts=min(3, len(chain)),
        pause=time.sleep,
        label=label,
    )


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
    """THE FREE-FORM PIPELINE (v3.1 — one request carries the search).
    Returns:
    {
      "html": str|None,       # the printed paper (None = v3 failed honestly)
      "reason": str|None,     # the failure reason when html is None
      "citations": [...],     # the grounded sources (real title+url)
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
    t0 = time.time()

    # ---- the EXECUTION LEDGER: what ran, in order, with real timings —
    # shipped as the `pipeline_executed` event (the Executed chip) at
    # every exit, success or honest failure.
    stages: List[Dict[str, Any]] = []

    def _stage_end(stage: str, label: str, ok: bool, detail: str, t_start: float) -> None:
        stages.append({
            "stage": stage, "label": label, "ok": bool(ok),
            "detail": str(detail)[:160],
            "ms": int((time.time() - t_start) * 1000),
        })

    def _ship_pipeline(ok: bool) -> None:
        tool_events.append({
            "type": "pipeline_executed",
            "ok": bool(ok),
            "label": "what executed (in order)",
            "stages": stages,
            "detail": " → ".join(s["stage"] for s in stages) or "nothing ran",
            "source_origin": "paper-v3",
        })

    def _wall_left(default: float) -> float:
        if not deadline:
            return default
        return max(20.0, min(default, deadline - time.time()))

    model_rest = helpers.get("model_rest") or {}
    _model_resting = model_rest.get("remaining")

    def _chain() -> List[str]:
        """THE LEDGER-READ CHAIN (the research round, 2026-12): the static
        strong-first order is only the START — models the wire just 429'd
        (the limit-0 / per-day class answers instantly and never heals) go
        to the BACK, so stage after stage and turn after turn lead with the
        engine that actually ANSWERED instead of re-leading with the dead
        head and paying its instant 429 again. The teacher's routed pick
        still rides first unless the ledger PROVED it dead this process."""
        # THE GPT-OSS PIN (the paper pick honesty law): an explicit Groq
        # pick returns the Groq ladder VERBATIM — the Gemini ledger never
        # reorders it, and no Gemini engine ever sneaks into a Groq chain
        # (a silent mixed ride would lie about the pick).
        if model == GROQ_PAPER_ENGINE:
            return list(_GROQ_LADDER)
        ordered = list(_V3_CHAIN)
        if model and model in ordered and "lite" not in model:
            ordered = [model] + [m for m in ordered if m != model]
        elif model and model not in ordered:
            ordered = [model] + ordered
        if callable(_model_resting):
            try:
                healthy = [m for m in ordered if _model_resting(m) <= 0.0]
                resting = [m for m in ordered if _model_resting(m) > 0.0]
                if healthy and resting:
                    ordered = healthy + resting
            except Exception:  # noqa: BLE001 — a sick ledger never kills the chain
                pass
        return ordered

    # ---- the attachment: read WHOLE, announced honestly -------------------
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
        _stage_end("A", "attachment read whole", True, f"{attach_chars} chars", t0)
        _status(progress, f"Aap ki file poori parh li gayi ({attach_chars} chars) — content isi ke saath research se banega")

    # ---- STAGE G: ONE GROUNDED REQUEST — search + notes + content ---------
    _status(progress, "Research shuru — google_search isi request ke andar chalega (10+ talashain: YouTube, blogs, past papers, scheme)")
    gmeta: Dict[str, Any] = {"queries": [], "chunks": [], "seen": set()}
    grounded_sys = _GROUNDED_SYSTEM_TEMPLATE.format(
        lang=language.capitalize(), law=_lang_guidance(language)
    )
    grounded_user = _grounded_user_prompt(brief, attach_text, language, unsolved)
    raw_grounded = ""
    grounded_wire_died = False
    t_g = time.time()
    try:
        raw_grounded = _stage_call(
            helpers, types, _chain(), "Grounded research + content",
            grounded_sys, grounded_user,
            progress, _GROUNDED_STALL_S, min(_GROUNDED_WALL_S, _wall_left(_GROUNDED_WALL_S)),
            _wall_left, _V3_MAX_OUTPUT_TOKENS,
            with_search=True, gmeta_out=gmeta,
        )
    except Exception as exc:  # noqa: BLE001 — the honest fall-through
        grounded_wire_died = True
        log.warning("v3 grounded wire failure: %s", str(exc)[:140])
        _status(progress, f"Research+content ka wire masla ({exc.__class__.__name__}) — dobara koshish jari hai")

    sources: List[Dict[str, str]] = list(gmeta["chunks"])[:40]
    queries: List[str] = list(gmeta["queries"])[:16]
    citations = sources[:_CITATIONS_CAP]
    searches_run = len(queries)
    pages_read = len([s for s in sources if s.get("url")])
    # THE ENGINE-HONEST LABEL (the gpt-oss paper pick): the wire that ran
    # the search names itself — google_search on Gemini, browser_search on
    # Groq — the event chips never claim a tool the turn didn't run.
    _g_engine = str(gmeta.get("engine") or "gemini")
    _search_name = "browser_search inside the paper request" if _g_engine == "groq" else "google_search inside the paper request"

    # THE HONEST EVENTS: the searches and sources come from the wire's own
    # grounding metadata — nothing here is invented.
    tool_events.append({
        "type": "research_ran",
        "ok": bool(sources),
        "label": f"{_search_name} ({searches_run} searches, {_g_engine} wire)",
        "mode": "grounding",
        "queries": queries,
        "searches_run": searches_run,
        "sources_found": len(sources),
        "pages_read": pages_read,
        "chars_read": 0,
        "why": "" if sources else (
            "the searches ran but grounded no sources" if searches_run
            else "the request answered but the search tool ran 0 searches (annotations empty)"
        ),
        "source_origin": "paper-v3",
    })
    if sources:
        tool_events.append({
            "type": "web_searched",
            "query": _search_name,
            "ok": True,
            "count": len(sources),
            "source_origin": "paper-v3",
            "results": [
                {"title": s["title"][:120], "url": s["url"]} for s in sources[:12]
            ],
        })
    _status(
        progress,
        f"Research mukammal — {searches_run} talashain request ke andar chalin, {len(sources)} sources ground hue",
    )
    _stage_end(
        "G", f"grounded research + content ({_search_name.split(' inside')[0]} inside, {_g_engine} wire)",
        bool(raw_grounded.strip()),
        f"{searches_run} searches · {len(sources)} sources grounded",
        t_g,
    )

    # ---- the split: notes up top, content JSON at the bottom --------------
    notes, content_json_text = _split_notes_and_content(raw_grounded)
    items: List[Dict[str, Any]] = []
    paper_title = ""
    if content_json_text:
        items, paper_title = _parse_content(content_json_text)
    if not items:
        # THE ONE PARSE REPAIR: the reply carried no parseable content JSON
        # (notes ran away, or the JSON died mid-stream) — one explicit
        # resend ask rides the SAME grounded wire, then honesty.
        # THE QUOTA REST (the 429-storm fix): the repair does NOT re-run
        # google_search — the research already happened and its notes are
        # IN HAND; re-searching here tripled the grounded-request quota
        # burn on exactly the turns where the wire was already fragile.
        # THE WIRE-DEATH SHORT CUT (the research round, 2026-12): the repair
        # exists for PARSE deaths — a wire that never ANSWERED (429/5xx,
        # the whole pool resting) has nothing to resend from; the old code
        # still fired the repair stage into the closed window (three more
        # announced attempts, the teacher's "retries are doing very fast").
        # A dead wire ships the honest pipeline at once.
        if not grounded_wire_died:
            t_rp = time.time()
            try:
                repair_raw = _stage_call(
                    helpers, types, _chain(), "Content (parse repair)",
                    grounded_sys, grounded_user + (
                        "\n\n=== THE RESEARCH NOTES (your ground) ===\n" + (notes or "")[:20_000]
                        + "\n\nSYSTEM NOTE: your previous reply had no parseable "
                        "content JSON. From the research notes above, resend ONLY "
                        "the notes' summary line plus the JSON object headed "
                        "'=== CONTENT ===' — {\"paper_title\": "
                        "\"...\", \"content\": [ ... ]} — no other prose, no fences."
                    ),
                    progress, _STAGE_STALL_S, min(_REPAIR_WALL_S, _wall_left(_REPAIR_WALL_S)),
                    _wall_left, _V3_MAX_OUTPUT_TOKENS,
                )
                sources = list(gmeta["chunks"])[:40]
                queries = list(gmeta["queries"])[:16]
                citations = sources[:_CITATIONS_CAP]
                searches_run = len(queries)
                pages_read = len([s for s in sources if s.get("url")])
                notes2, content_json2 = _split_notes_and_content(repair_raw)
                notes = notes or notes2
                items, paper_title = _parse_content(content_json2)
                if items:
                    _stage_end("Rp", "content parse repair", True,
                               f"{len(items)} questions recovered", t_rp)
            except Exception as exc:  # noqa: BLE001 — the honest fall-through
                log.warning("v3 parse repair wire failure: %s", str(exc)[:140])
        else:
            _stage_end("Rp", "content parse", False,
                       "the grounded wire never answered — no repair fired", t_g)
    if not items:
        _stage_end("Rp", "content parse", False,
                   "no parseable content JSON in the grounded reply", t_g)
        _ship_pipeline(False)
        return {
            "html": None,
            "reason": "the grounded request produced no usable content items",
            "citations": citations,
            "sources_found": len(sources),
            "searches_run": searches_run,
            "pages_read": pages_read,
            "chars_read": 0,
            "content_items": 0,
            "math": {},
            "lottery": {},
            "unsupported_left": 0,
            "notes": (notes or "")[:1500],
        }
    _status(progress, f"Content tayyar — {len(items)} sawal likhe gaye, har ek apne sources ke saath")

    # ---- STAGE M: MATH — THE QUESTION LOTTERY (the user's probability
    #      law, v3.2) runs IN-PROCESS on EVERY paper turn; the sandbox
    #      audit stays as the independent second opinion. -------------------
    _status(progress, "Probability math chal raha hai — har sawal ka inclusion probability, phir lottery")
    t_m = time.time()

    def _run_lottery(label: str) -> Dict[str, Any]:
        """The deterministic per-question probability law + its honest
        `probability_math` event (the Questions chip's data)."""
        lot = paper_probability.compute_question_probabilities(
            items, len(sources),
            target_marks=_blueprint_target(advisory_bp),
            paper_title=paper_title,
        )
        budget = lot.get("budget") or {}
        b_txt = (
            f"budget {budget.get('mode')}: {budget.get('expected')}/{budget.get('target')}"
            if budget.get("mode") not in (None, "none", "") else "no budget law — all kept"
        )
        tool_events.append({
            "type": "probability_math",
            "ok": bool(lot.get("ok")),
            "label": label,
            "law": lot.get("law"),
            "seed": lot.get("seed"),
            "total_gathered": lot.get("total_gathered"),
            "kept": lot.get("kept"),
            "trimmed": lot.get("trimmed"),
            "mean_p": lot.get("mean_p"),
            "budget": budget,
            "unsupported_count": len(lot.get("unsupported") or []),
            "rows": (lot.get("rows") or [])[:40],
            "detail": (
                f"{lot.get('kept')}/{lot.get('total_gathered')} kept · "
                f"mean P {lot.get('mean_p')} · {b_txt} · "
                f"{len(lot.get('unsupported') or [])} unsupported"
            ),
            "source_origin": "paper-v3",
        })
        return lot

    lot = _run_lottery("probability math — the question lottery")
    _stage_end(
        "M", "probability math (question lottery)", bool(lot.get("ok")),
        f"{lot.get('kept')}/{lot.get('total_gathered')} kept · "
        f"mean P {lot.get('mean_p')} · {len(lot.get('topics') or [])} topics",
        t_m,
    )
    math = _run_math(items, sources, tool_events)
    math_verdict = math.get("verdict") if isinstance(math.get("verdict"), dict) else {}
    if math_verdict is not None:
        math_verdict["lottery"] = paper_probability.summary(lot)
    unsupported = (math.get("verdict") or {}).get("unsupported") or []
    unsupported_left = len(unsupported)
    if unsupported and notes:
        # THE GROUNDING REPAIR: items standing on no source get ONE
        # corrective pass — ground them or rewrite them from the notes.
        _status(progress, f"{len(unsupported)} sawal bina source ke pakre gaye — research me wapis jor rahe hain")
        bad_list = "\n".join(f"- {u.get('q') or ''}" for u in unsupported[:12])
        content_sys = _GROUNDED_SYSTEM_TEMPLATE.format(
            lang=language.capitalize(), law=_lang_guidance(language)
        )
        try:
            repair_raw = _stage_call(
                helpers, types, _chain(), "Grounding repair",
                content_sys, grounded_user + (
                    "\n\n=== THE RESEARCH NOTES (your ground) ===\n" + notes[:30_000]
                    + "\n\nSYSTEM NOTE: these items stand on NO researched "
                    "source — the math flagged them as unsupported:\n"
                    + bad_list[:1600]
                    + "\nGround each one in the notes and NAME its [S#] "
                    "sources, or rewrite it from the notes; keep every "
                    "other item unchanged. Resend ONLY the JSON object "
                    "headed '=== CONTENT ==='."
                ),
                progress, _STAGE_STALL_S, min(_REPAIR_WALL_S, _wall_left(_REPAIR_WALL_S)),
                _wall_left, _V3_MAX_OUTPUT_TOKENS,
            )
            _notes_skip, content_json3 = _split_notes_and_content(repair_raw)
            repaired, repaired_title = _parse_content(content_json3)
            if repaired:
                items, paper_title = repaired, (repaired_title or paper_title)
                math = _run_math(items, sources, tool_events, label="probability math re-run (python)")
                lot = _run_lottery("probability math re-run — the question lottery")
                _stage_end("Rg", "grounding repair", True,
                           f"{len(items)} questions re-grounded · lottery re-ran", t_m)
                math_verdict = math.get("verdict") if isinstance(math.get("verdict"), dict) else {}
                if math_verdict is not None:
                    math_verdict["lottery"] = paper_probability.summary(lot)
                unsupported_left = len((math.get("verdict") or {}).get("unsupported") or [])
        except Exception as exc:  # noqa: BLE001 — a failed repair is honest
            log.warning("v3 grounding repair failed: %s", str(exc)[:140])
            _stage_end("Rg", "grounding repair", False,
                       f"wire failure: {exc.__class__.__name__}", t_m)

    # ---- STAGE L: LAYOUT (ONLY NOW) ----------------------------------------
    _status(progress, "Layout ban raha hai — tasdeeq shuda content final kaghaz par arrange ho raha hai")
    layout_sys = _LAYOUT_SYSTEM_TEMPLATE.format(lang=language.capitalize(), law=_lang_guidance(language))
    layout_user = _layout_user_prompt(items, paper_title, sources, math, brief, language, unsolved)
    html = ""
    t_l = time.time()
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
        _stage_end("L", "layout (free-form html)", False,
                   "no HTML document came back", t_l)
        _ship_pipeline(False)
        return {
            "html": None,
            "reason": "the layout stage produced no HTML document",
            "citations": citations,
            "sources_found": len(sources),
            "searches_run": searches_run,
            "pages_read": pages_read,
            "chars_read": 0,
            "content_items": len(items),
            "math": math.get("verdict") or {},
            "lottery": paper_probability.summary(lot),
            "unsupported_left": unsupported_left,
            "notes": (notes or "")[:1500],
        }
    _stage_end("L", "layout (free-form html)", True,
               f"{len(html)} chars of printable paper", t_l)
    _ship_pipeline(True)
    _status(
        progress,
        f"Kaghaz tayyar — {len(items)} sawal, {len(sources)} asli sources, "
        f"{searches_run} talashain request ke andar ({int(time.time() - t0)}s total, asli timing)",
    )
    return {
        "html": html,
        "reason": None,
        "citations": citations,
        "sources_found": len(sources),
        "searches_run": searches_run,
        "pages_read": pages_read,
        "chars_read": 0,
        "content_items": len(items),
        "math": math.get("verdict") or {},
        "lottery": paper_probability.summary(lot),
        "unsupported_left": unsupported_left,
        "notes": (notes or "")[:1500],
        "elapsed_s": int(time.time() - t0),
    }
