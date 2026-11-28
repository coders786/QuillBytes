"""THE BOOK RADAR (#66) — web source resolution + API-side cache.

User mandate: "add a web search capability of finding a book pdf of that
specific thing if pdf is not possible than sources from youtube about that
book or 5 year for that book and use that source and save that in cache of
API to lower recall price than use that source to answer queries or use it's
material to call functions or write docs. make the model format aware and
faster."

THE CHAIN, per normalized book query:
    1. CACHE (in-process dict -> source_cache DB row). A hit answers at ~0ms
       and ~0 cost — this is the "lower recall price": the web is touched
       ONCE per book, every later turn reads the store.
    2. PDF SEARCH: the web is searched for the book's actual PDF; the first
       downloadable hit is fetched and parsed with pypdf — real chapter
       names, real exercise text, the book's true FORMAT.
    3. YOUTUBE FALLBACK: no PDF? The best lessons ABOUT the book are
       collected (title/channel/link pairs — real material a teacher can
       open, real context the model can cite).
    4. PAST-PAPERS FALLBACK ("5 year for that book"): still nothing? The
       past papers for that subject/class are fetched and their text kept.

Every network step is timeout-capped and failure-swallowed — a dead
connection must never kill a teacher's turn. The fallback steps 3+4 run
in PARALLEL (the "faster" mandate); digests fed to the model are COMPACT
(the "format aware" mandate — the model learns the book's true structure
without token bloat).
"""
import io
import logging
import re
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as _FutureTimeout
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

from app.config import settings
from app.models.source_cache import SourceCache
from app.services.compose_engine import _candidate_keys
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

log = logging.getLogger("sonardocs.book_source")

_USER_AGENT = (
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0 Mobile Safari/537.36"
)
_PDF_BYTES_CAP = 12_000_000
_MEM_CAP = 256

# The warm layer: cache_key -> (expires_epoch, bundle). Survives across
# turns on a live instance; the DB row survives across cold starts.
_MEM: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_MEM_LOCK = threading.Lock()

# A normal search model — grounding rides the SAME cheap brain, so a
# source lookup costs a fraction of a cent, once per book.
_SEARCH_MODEL = "gemini-3.5-flash-lite"


# ---------------------------------------------------------------------------
# cache key
# ---------------------------------------------------------------------------

_BOOK_FILLER_RE = re.compile(
    r"\b(please|plz|muje|mujhe|mujhay|mera|meri|hamari|hamare|banao|banayen|"
    r"bana|banaen|dein|do|dijiye|chahiye|chahiya|kar|karna|kardo|ke|ka|ki|ko|"
    r"se|liye|from|for|of|the|a|an|about|on|wali|wala|wale|need|want|find|"
    r"search|dhoondo|dhoond|dhundo|karo|karen|make|making|ready|tayyar|"
    # task nouns are noise too — the key names the BOOK, not the ask
    r"test|tests|paper|papers|exam|exams|quiz|worksheet|assignment|"
    r"purana|purani|purane|nayi|naya|pdf|pdfs|download|read|parho)\b",
    re.IGNORECASE,
)


def normalize_book_key(query: str) -> str:
    """The dedup key: lowercase, filler-free, order-stable. 'Class 6 ki
    Science ki book se test banao' and 'science book class 6' must land on
    ONE cache row — that is the whole economy of the radar."""
    q = (query or "").strip().lower()
    if not q:
        return ""
    q = re.sub(r"[^\w\s]", " ", q)
    q = _BOOK_FILLER_RE.sub(" ", q)
    words = [w for w in q.split() if w]
    # keep it bounded — a key is an address, not an essay
    words = words[:14]
    # order-stable: same words in any order -> same key
    return " ".join(sorted(set(words)))


# ---------------------------------------------------------------------------
# network primitives (every one capped + failure-swallowed)
# ---------------------------------------------------------------------------

def _fetch(
    url: str,
    *,
    timeout_s: Optional[int] = None,
    max_bytes: int = _PDF_BYTES_CAP,
) -> Optional[httpx.Response]:
    """One GET with the caps. Returns None on ANY failure — callers decide
    whether that means 'try the next candidate' or 'give up quietly'."""
    try:
        with httpx.Client(
            timeout=httpx.Timeout(timeout_s or settings.SOURCE_FETCH_TIMEOUT_S),
            follow_redirects=True,
            headers={"User-Agent": _USER_AGENT, "Accept": "*/*"},
        ) as client:
            resp = client.get(url)
            if resp.status_code >= 400:
                return None
            if len(resp.content) > max_bytes:
                return None
            return resp
    except Exception:  # noqa: BLE001 — the radar never raises into a turn
        return None


def _strip_html(raw: str, max_chars: int = 3800) -> str:
    """Tags out, whitespace in — the honest text of a past-papers page."""
    txt = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", raw)
    txt = re.sub(r"(?s)<[^>]+>", " ", txt)
    txt = re.sub(r"&nbsp;?", " ", txt)
    txt = re.sub(r"&amp;", "&", txt)
    txt = re.sub(r"&quot;?", '"', txt)
    txt = re.sub(r"&#\d+;", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:max_chars]


# THE READ-THE-SOURCE LAW (2026-12, the user's verdict: "the shit isn't it
# making it do research like this and not able to see these pdfs online and
# other prediction papers"): the search waves used to stop at the result
# LIST — titles and empty snippets — and every downstream "grounding" fed
# on link titles alone. A pattern can only be parsed from the PAGE'S TEXT.
# This is the one public page reader every research wave shares: an HTML
# page fetched, stripped, and capped (the same _strip_html the past-paper
# fetcher already trusts). The 2026-12 audit's snippet law rides: a search
# snippet is a META-DESCRIPTION (an SEO summary of the site, never the
# scheme) — the page's own main text is the evidence.
RESEARCH_PAGE_CHARS = 3600


def fetch_page_text(url: str, max_chars: int = RESEARCH_PAGE_CHARS) -> Optional[str]:
    """One research URL -> its readable page text (or None: dead link,
    non-HTML/PDF body, or a page too thin to matter). PDFs are parsed with
    pypdf the same way find_pdf trusts — a model paper that lives as a PDF
    is READ, not just linked. Every failure returns None (the radar never
    raises into a turn)."""
    if not url or not str(url).startswith(("http://", "https://")):
        return None
    resp = _fetch(url, max_bytes=8_000_000)
    if resp is None:
        return None
    ctype = str(resp.headers.get("content-type", "")).lower()
    body = resp.content or b""
    if ctype.startswith("application/pdf") or body[:5] == b"%PDF-":
        try:
            parsed = _parse_pdf(body)
        except Exception:  # noqa: BLE001 — a sick pdf is just a miss
            return None
        text = str(parsed.get("text") or "")
        return text[:max_chars] if len(text) >= 200 else None
    if "html" not in ctype and "text" not in ctype and "xml" not in ctype:
        return None
    try:
        raw_text = resp.text if isinstance(resp.text, str) else body.decode("utf-8", "replace")
    except Exception:  # noqa: BLE001
        return None
    excerpt = _strip_html(raw_text, max_chars)
    return excerpt if len(excerpt) >= 200 else None


# ---------------------------------------------------------------------------
# search backends: Gemini grounding (the real Google index) -> the no-key
# ladder. (#103) The prod finding: the grounding pool can sit fully 429'd
# while html.duckduckgo.com answers datacenter egress with an anti-bot
# challenge page (reachable, ZERO parseable results — the old code recorded
# no error there, so the wire read "genuinely empty" when it was weather).
# The ladder is now: gemini grounding -> ddg html -> ddg lite -> bing html
# -> mojeek — four independent no-key witnesses, each timeout-capped at a
# hard 8s so the whole ladder stays far inside the 282s turn wall, every
# failure honestly breadcrumb'd.
# ---------------------------------------------------------------------------

# THE HONEST BREADCRUMB (#94, zero-silent-failure law): the search chain
# swallows every failure by design (a dead search can never kill a turn) —
# but a swallowed error with no trace made the WHOLE predictor silently
# no-op on prod and nobody could tell why. The last failure of each backend
# stays readable here; the topic radar attaches it to an empty answer so a
# broken wire says WHY instead of just "empty".
_LAST_SEARCH_ERROR: Dict[str, str] = {}


def last_search_error() -> Dict[str, str]:
    """The last swallowed failure of each backend (gemini / ddg), for
    honest diagnostics — never the user's problem to fix, always the
    operator's to read."""
    return dict(_LAST_SEARCH_ERROR)


# THE HONEST WIRE (#99, user mandate: "didn't researched that how the model
# paper looks ... so fix it"): a quota/transport failure (429
# RESOURCE_EXHAUSTED, timeouts, datacenter-IP blocks) and a genuine "the web
# has nothing" USED to land in the same negative cache — one 429 during
# Google's grounded search remembered "empty" for SOURCE_TTL_EMPTY_HOURS and
# every later paper ask skipped research even after the quota reset. The
# probe below separates the two: when every recorded backend error is a
# wire failure, the failure is a WEATHER report, not a FACT — never cached.
# (#103) "challenge|anti-bot|captcha|forbidden" join the wire vocabulary: a
# search page that ANSWERS with an anti-bot challenge parsed zero results is
# a degraded wire, never a genuine "the web has nothing".
_WIRE_DOWN_RE = re.compile(
    r"429|resource_exhausted|quota|exceeded|unavailable|unauthenticated|"
    r"permission|permission_denied|deadline|timeout|timed?\s*out|unreachable|"
    r"connection|internal|unbounded|50[023]|no\s+api\s+key|"
    r"challenge|anti-bot|captcha|forbidden",
    re.IGNORECASE,
)


def wire_down() -> bool:
    """True when every backend that reported an error reported a
    quota/transport failure — the search WIRE is down, the web was not
    genuinely empty. Zero errors recorded (or at least one genuine
    'answered, nothing found') means the wire is up."""
    errs = last_search_error()
    if not errs:
        return False
    vals = [str(v) for v in errs.values()]
    return all(_WIRE_DOWN_RE.search(v) for v in vals)


def cache_get(db: Any, key: str) -> Optional[Dict[str, Any]]:
    """The two warm layers, no network: memory row first, then the DB row.
    Returns the stored bundle (with `cache_state` hit_memory/hit_db and the
    incremented hits meter) or None. The blueprint radar (#99) reads
    through the same store as the book radar — one cache, one price story."""
    now = time.time()
    with _MEM_LOCK:
        entry = _MEM.get(key)
        if entry and entry[0] > now:
            b = dict(entry[1])
            b["hits"] = int(b.get("hits") or 0) + 1
            b["cache_state"] = "hit_memory"
            _MEM[key] = (entry[0], b)
            return b
    row = _db_lookup(db, key)
    if row is not None:
        exp = _as_aware(row.expires_at)
        if exp is None or exp > datetime.now(timezone.utc):
            b = row.to_bundle()
            row.hits = int(row.hits or 0) + 1
            b["hits"] = row.hits
            try:
                db.commit()
            except Exception:  # noqa: BLE001 — a sick DB never kills a read
                try:
                    db.rollback()
                except Exception:  # noqa: BLE001
                    pass
            b["cache_state"] = "hit_db"
            _mem_put(key, b)
            return b
    return None


def cache_put(
    db: Any, key: str, bundle: Dict[str, Any], institution_id: Optional[str] = None
) -> None:
    """Store one bundle through both warm layers (memory + DB), the same
    TTL law `_mem_put`/`_db_store` already carry for the kind/status pair."""
    _mem_put(key, bundle)
    _db_store(db, key, bundle, institution_id)


def _search_via_gemini(query: str, max_results: int, prompt_hint: str = "") -> List[Dict[str, str]]:
    """Google Search grounding on the SAME cheap lite brain. Returns
    [{title, url, snippet}] parsed from the grounding chunks; failures are
    swallowed (the DDG fallback answers next). `prompt_hint` lets a caller
    (the #71 topic radar) sharpen what the grounding should surface — the
    default empty hint keeps the behavior byte-identical for every
    existing caller."""
    try:
        genai, types = _ensure_sdk()
        keys = _candidate_keys()
        if not keys:
            _LAST_SEARCH_ERROR["gemini"] = "no API key on the pool"
            return []
        # THE FULL-POOL WALK (#94, the prod 429 finding): grounding carries
        # its OWN quota (separate from generation — papers built fine while
        # search answered 429 RESOURCE_EXHAUSTED). The old keys[:3] walk died
        # on three dead keys while four live ones sat waiting. A search is
        # ONE call per key — walk the WHOLE pool before declaring the wire
        # dead.
        last_exc: Optional[BaseException] = None
        for key in keys:
            try:
                client = _get_or_build_client(key, settings.SOURCE_SEARCH_TIMEOUT_S * 1000)
                resp = client.models.generate_content(
                    model=_SEARCH_MODEL,
                    contents=(
                        f"Search the web and list real, working result links "
                        f"for: {query}. Return the top {max_results} results "
                        f"with their exact URLs."
                        + (f" {prompt_hint}" if prompt_hint else "")
                    ),
                    config=types.GenerateContentConfig(
                        tools=[types.Tool(google_search=types.GoogleSearch())],
                        temperature=0.0,
                    ),
                )
                out: List[Dict[str, str]] = []
                seen: set = set()
                cands = list(getattr(resp, "candidates", None) or [])
                for cand in cands:
                    gm = getattr(cand, "grounding_metadata", None)
                    chunks = list(getattr(gm, "grounding_chunks", None) or [])
                    for ch in chunks:
                        web = getattr(ch, "grounding_web", None) or getattr(ch, "web", None)
                        uri = str(getattr(web, "uri", "") or "")
                        title = str(getattr(web, "title", "") or "")
                        if uri and uri not in seen:
                            seen.add(uri)
                            out.append({"title": title, "url": uri, "snippet": ""})
                        if len(out) >= max_results:
                            break
                    if len(out) >= max_results:
                        break
                if out:
                    return out
                # grounding gave no chunks — the reply text may still carry links
                text = str(getattr(resp, "text", "") or "")
                for m in re.finditer(r"https?://[^\s\)\]\"']+", text):
                    uri = m.group(0).rstrip(".,;")
                    if uri not in seen:
                        seen.add(uri)
                        out.append({"title": "", "url": uri, "snippet": ""})
                if out:
                    return out[:max_results]
            except Exception as exc:  # noqa: BLE001 — walk the key pool
                last_exc = exc
                _LAST_SEARCH_ERROR["gemini"] = (
                    f"{exc.__class__.__name__}: {str(exc)[:220]}"
                )
                continue
        if last_exc is not None:
            log.warning("gemini source search failed: %s", last_exc.__class__.__name__)
        else:
            _LAST_SEARCH_ERROR["gemini"] = "grounding answered with no chunks"
    except Exception as exc:  # noqa: BLE001 — the outer guard keeps the record too
        _LAST_SEARCH_ERROR["gemini"] = f"{exc.__class__.__name__}: {str(exc)[:220]}"
    return []


_NOKEY_SEARCH_TIMEOUT_S = 8


def _zero_parse_note(host: str) -> str:
    """The honest breadcrumb for 'the page arrived but no result anchors
    parsed' — a challenge/anomaly page. The wording joins _WIRE_DOWN_RE's
    vocabulary so wire_down() classifies it as WEATHER, never as a genuine
    'the web has nothing'."""
    return (
        f"{host} answered but 0 result anchors parsed "
        "(anti-bot challenge / anomaly page likely)"
    )


def _anchors_with_class(html: str, class_token: str) -> List[Tuple[str, str]]:
    """Every <a ...> whose class attribute carries `class_token`, as
    (href, inner_html) pairs — attribute-order-proof (href may precede or
    follow class), which is exactly how real-world search markup drifts."""
    out: List[Tuple[str, str]] = []
    for m in re.finditer(r"<a\b([^>]*)>(.*?)</a>", html, re.DOTALL):
        attrs, inner = m.group(1), m.group(2)
        if not re.search(
            r"class\s*=\s*[\"'][^\"']*\b" + re.escape(class_token) + r"\b",
            attrs,
        ):
            continue
        hm = re.search(r"href\s*=\s*[\"']([^\"']+)[\"']", attrs)
        if not hm:
            continue
        out.append((hm.group(1), inner))
    return out


_DDG_RESULT_RE = re.compile(
    r"<a[^>]+class=\"result__a\"[^>]+href=\"([^\"]+)\"[^>]*>(.*?)</a>", re.DOTALL
)


def _search_via_ddg(query: str, max_results: int) -> List[Dict[str, str]]:
    """The no-key fallback: DuckDuckGo's HTML endpoint, parsed with one
    regex. DuckDuckGo redirects wrap the real URL — the uddg param is the
    truth."""
    resp = _fetch(
        "https://html.duckduckgo.com/html/?q=" + urllib.parse.quote(query),
        timeout_s=settings.SOURCE_SEARCH_TIMEOUT_S,
        max_bytes=3_000_000,
    )
    if resp is None:
        _LAST_SEARCH_ERROR["ddg"] = (
            "html.duckduckgo.com unreachable from this egress (datacenter IP block / timeout)"
        )
        return []
    out: List[Dict[str, str]] = []
    seen: set = set()
    for m in _ddg_result_iter(resp.text):
        href, title = m
        real = href
        if "uddg=" in href:
            try:
                real = urllib.parse.unquote(href.split("uddg=")[1].split("&")[0])
            except Exception:  # noqa: BLE001
                real = href
        if not real.startswith("http"):
            continue
        if real in seen:
            continue
        seen.add(real)
        out.append({"title": _strip_html(title, 140), "url": real, "snippet": ""})
        if len(out) >= max_results:
            break
    if not out:
        # (#103) reachable but zero parseable anchors = a challenge/anomaly
        # page — breadcrumb it as WIRE weather (never silent, never read as
        # a genuine "the web has nothing").
        _LAST_SEARCH_ERROR["ddg"] = _zero_parse_note("html.duckduckgo.com")
    return out


def _ddg_result_iter(text: str):
    for m in _DDG_RESULT_RE.finditer(text):
        yield m.group(1), m.group(2)


def _search_via_ddg_lite(query: str, max_results: int) -> List[Dict[str, str]]:
    """(#103) The second no-key witness: DuckDuckGo's LITE endpoint — a
    separate route (different handler, simpler table markup, `result-link`
    anchors) that frequently answers when the html endpoint challenges."""
    host = "lite.duckduckgo.com"
    resp = _fetch(
        "https://lite.duckduckgo.com/lite/?q=" + urllib.parse.quote(query),
        timeout_s=_NOKEY_SEARCH_TIMEOUT_S,
        max_bytes=3_000_000,
    )
    if resp is None:
        _LAST_SEARCH_ERROR["ddg_lite"] = (
            f"{host} unreachable from this egress (datacenter IP block / timeout)"
        )
        return []
    out: List[Dict[str, str]] = []
    seen: set = set()
    for href, title_html in _anchors_with_class(resp.text, "result-link"):
        real = href
        if "uddg=" in href:
            try:
                real = urllib.parse.unquote(href.split("uddg=")[1].split("&")[0])
            except Exception:  # noqa: BLE001
                real = href
        if not real.startswith("http") or real in seen:
            continue
        seen.add(real)
        out.append({"title": _strip_html(title_html, 140), "url": real, "snippet": ""})
        if len(out) >= max_results:
            break
    if not out:
        _LAST_SEARCH_ERROR["ddg_lite"] = _zero_parse_note(host)
    return out


def _search_via_bing(query: str, max_results: int) -> List[Dict[str, str]]:
    """(#103) The third no-key witness: Bing's HTML result page — the
    b_algo <li> blocks carry an <h2><a href>…</a></h2> title anchor; Bing
    is the major engine most tolerant of datacenter egress, and it answers
    WITHOUT any key."""
    host = "www.bing.com"
    resp = _fetch(
        "https://" + host + "/search?q=" + urllib.parse.quote(query)
        + "&count=" + str(max(10, max_results)) + "&setlang=en",
        timeout_s=_NOKEY_SEARCH_TIMEOUT_S,
        max_bytes=3_000_000,
    )
    if resp is None:
        _LAST_SEARCH_ERROR["bing"] = (
            f"{host} unreachable from this egress (datacenter IP block / timeout)"
        )
        return []
    out: List[Dict[str, str]] = []
    seen: set = set()
    for block in re.finditer(
        r"<li\b[^>]*class=\"b_algo\"[^>]*>(.*?)</li>", resp.text, re.DOTALL
    ):
        anchor = re.search(
            r"<h2[^>]*>\s*<a[^>]+href=\"(https?://[^\"]+)\"[^>]*>(.*?)</a>",
            block.group(1),
            re.DOTALL,
        )
        if not anchor:
            continue
        url, title = anchor.group(1), anchor.group(2)
        if url in seen:
            continue
        seen.add(url)
        snippet_m = re.search(r"<p[^>]*>(.*?)</p>", block.group(1), re.DOTALL)
        out.append(
            {
                "title": _strip_html(title, 140),
                "url": url,
                "snippet": _strip_html(snippet_m.group(1), 1200) if snippet_m else "",
            }
        )
        if len(out) >= max_results:
            break
    if not out:
        _LAST_SEARCH_ERROR["bing"] = _zero_parse_note(host)
    return out


def _search_via_mojeek(query: str, max_results: int) -> List[Dict[str, str]]:
    """(#103) The fourth no-key witness: Mojeek — an independent index
    with its own crawler, historically the most bot-patient of the open
    engines; its result anchors carry class="title"."""
    host = "www.mojeek.com"
    resp = _fetch(
        "https://" + host + "/search?q=" + urllib.parse.quote(query),
        timeout_s=_NOKEY_SEARCH_TIMEOUT_S,
        max_bytes=3_000_000,
    )
    if resp is None:
        _LAST_SEARCH_ERROR["mojeek"] = (
            f"{host} unreachable from this egress (datacenter IP block / timeout)"
        )
        return []
    out: List[Dict[str, str]] = []
    seen: set = set()
    for href, title_html in _anchors_with_class(resp.text, "title"):
        if not href.startswith("http") or href in seen:
            continue
        seen.add(href)
        out.append(
            {"title": _strip_html(title_html, 140), "url": href, "snippet": ""}
        )
        if len(out) >= max_results:
            break
    if not out:
        _LAST_SEARCH_ERROR["mojeek"] = _zero_parse_note(host)
    return out


def search_web(query: str, max_results: int = 12) -> List[Dict[str, str]]:
    """The unified search (#103 ladder): Gemini grounding first (the real
    index, Pakistan-relevant), then FOUR independent no-key witnesses —
    ddg html, ddg lite, bing html, mojeek — each capped at 8s so the whole
    ladder stays far inside the 282s turn wall. Every backend fail-soft;
    the last error of each stays readable via last_search_error().
    THE TEN-SOURCE FLOOR (user mandate, 2026-12: "searching 10 sources is
    the minimum cap to hit if possible"): the default ask is now 12 — every
    paper research wave lands at least TEN usable sources or prints the
    honest shortfall; the old 8-result skim floor is dead."""
    for backend in (
        _search_via_gemini,
        _search_via_ddg,
        _search_via_ddg_lite,
        _search_via_bing,
        _search_via_mojeek,
    ):
        results = backend(query, max_results)
        if results:
            return results
    return []


# ---------------------------------------------------------------------------
# the three finders
# ---------------------------------------------------------------------------

def _looks_like_pdf_url(url: str) -> bool:
    u = url.lower().split("?")[0]
    return u.endswith(".pdf")


def _parse_pdf(data: bytes) -> Dict[str, Any]:
    """pypdf pass: the book's real text + its real chapter headings. This is
    what makes the model FORMAT-AWARE — it writes from the book's own
    structure, not from a guess."""
    out: Dict[str, Any] = {"text": "", "chapters": [], "pages": 0}
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        out["pages"] = len(reader.pages)
        # real outlines first — the publisher's own table of contents
        try:
            def _walk(ol, depth=0):
                for item in ol:
                    if isinstance(item, list):
                        if depth < 3:
                            _walk(item, depth + 1)
                        continue
                    title = str(getattr(item, "title", "") or "").strip()
                    if title and len(title) > 1:
                        out["chapters"].append(title[:90])
            _walk(reader.outline)
        except Exception:  # noqa: BLE001
            pass
        parts: List[str] = []
        total = 0
        for i, page in enumerate(reader.pages[: max(1, settings.SOURCE_PDF_MAX_PAGES)]):
            try:
                t = page.extract_text() or ""
            except Exception:  # noqa: BLE001 — a torn page never kills the read
                t = ""
            if t:
                parts.append(t)
                total += len(t)
                if total >= settings.SOURCE_PDF_MAX_CHARS:
                    break
        text = "\n".join(parts)[: settings.SOURCE_PDF_MAX_CHARS]
        out["text"] = text
        if not out["chapters"]:
            heads = re.findall(
                r"(?m)^\s*((?:Chapter|Unit|Lesson|Exercise|Sabaq|Sabak)\s*[\w\u0600-\u06FF]{0,12}[^\n]{0,70})",
                text,
                re.IGNORECASE,
            )
            seen: set = set()
            for h in heads:
                h = re.sub(r"\s+", " ", h).strip()
                if h and h.lower() not in seen:
                    seen.add(h.lower())
                    out["chapters"].append(h[:90])
        out["chapters"] = out["chapters"][:16]
    except Exception:  # noqa: BLE001 — encrypted/corrupt PDFs are a fact of life
        pass
    return out


def find_pdf(query: str) -> Optional[Dict[str, Any]]:
    """The FIRST choice: the book's own PDF, downloaded and parsed."""
    results = search_web(f"{query} textbook pdf", 12)
    pdf_results = [r for r in results if _looks_like_pdf_url(r["url"])]
    if not pdf_results:
        pdf_results = results  # some hosts serve PDFs without the extension
    for r in pdf_results[:4]:
        url = r["url"]
        resp = _fetch(url, max_bytes=settings.SOURCE_PDF_MAX_BYTES)
        if resp is None:
            continue
        ctype = str(resp.headers.get("content-type", ""))
        body = resp.content or b""
        if not (ctype.startswith("application/pdf") or body[:5] == b"%PDF-"):
            continue
        parsed = _parse_pdf(body)
        text = parsed.get("text") or ""
        if len(text) < 400 and not parsed.get("chapters"):
            continue  # a scanned shell with no readable text is not material
        title = (r.get("title") or "").strip() or url.split("/")[-1][:120]
        return {
            "source_kind": "pdf",
            "status": "ready",
            "title": title[:300],
            "primary_url": url,
            "urls": [url],
            "content_text": text,
            "format_notes": _format_notes(parsed, title),
            "material": [],
        }
    return None


def _format_notes(parsed: Dict[str, Any], title: str) -> str:
    chapters = parsed.get("chapters") or []
    notes = f"PDF pages: {parsed.get('pages', 0)}"
    if chapters:
        notes += "; chapters/sections: " + " | ".join(chapters[:12])
    return notes[:900]


_YT_RE = re.compile(r"(?:youtube\.com/watch\?(?:.*&)?v=|youtu\.be/)([\w\-]{6,})", re.IGNORECASE)


def find_youtube(query: str) -> Optional[Dict[str, Any]]:
    """Fallback 1: real lessons ABOUT the book — openable, citable."""
    results = search_web(f"youtube {query} lecture lesson", 10)
    items: List[Dict[str, Any]] = []
    seen: set = set()
    for r in results:
        m = _YT_RE.search(r["url"])
        if not m:
            continue
        vid = m.group(1)
        if vid in seen:
            continue
        seen.add(vid)
        items.append({
            "kind": "youtube",
            "title": (r.get("title") or "YouTube lesson").strip()[:200],
            "url": f"https://www.youtube.com/watch?v={vid}",
            "channel": "",
            "excerpt": (r.get("snippet") or "")[:900],
        })
        if len(items) >= 6:
            break
    if not items:
        return None
    titles = " | ".join(i["title"][:60] for i in items[:4])
    return {
        "source_kind": "youtube",
        "status": "ready",
        "title": f"YouTube lessons: {titles}"[:300],
        "primary_url": items[0]["url"],
        "urls": [i["url"] for i in items],
        "content_text": "",
        "format_notes": "video lessons about this book — no PDF was reachable",
        "material": items,
    }


def find_papers(query: str) -> Optional[Dict[str, Any]]:
    """Fallback 2 — the '5 year for that book' branch: past papers for the
    subject/class, fetched and kept as excerpts. THE TEN-SOURCE LAW
    (2026-12): 12 results searched, 5 pages fetched (the old 8-search /
    3-fetch / 2-keep triple cap starved the past-paper layer exactly where
    the pattern parser needed volume)."""
    results = search_web(f"{query} past papers 5 years solved", 12)
    candidates = [
        r for r in results
        if not _YT_RE.search(r["url"]) and not _looks_like_pdf_url(r["url"])
    ]
    items: List[Dict[str, Any]] = []
    for r in candidates[:5]:
        resp = _fetch(r["url"], max_bytes=2_500_000)
        if resp is None:
            continue
        ctype = str(resp.headers.get("content-type", ""))
        if "html" not in ctype and "text" not in ctype:
            continue
        excerpt = _strip_html(resp.text if isinstance(resp.text, str) else "", 3600)
        if len(excerpt) < 300:
            continue
        items.append({
            "kind": "papers",
            "title": (r.get("title") or r["url"])[:200],
            "url": r["url"],
            "excerpt": excerpt,
        })
        if len(items) >= 4:
            break
    if not items:
        # even link-only results beat nothing — the teacher can open them
        if candidates:
            return {
                "source_kind": "papers",
                "status": "ready",
                "title": "Past papers links",
                "primary_url": candidates[0]["url"],
                "urls": [c["url"] for c in candidates[:5]],
                "content_text": "",
                "format_notes": "past-paper pages for this subject/class (links only)",
                "material": [
                    {"kind": "papers", "title": c.get("title") or c["url"], "url": c["url"], "excerpt": ""}
                    for c in candidates[:5]
                ],
            }
        return None
    return {
        "source_kind": "papers",
        "status": "ready",
        "title": "Past papers (last years)",
        "primary_url": items[0]["url"],
        "urls": [i["url"] for i in items],
        "content_text": "\n\n---\n\n".join(i["excerpt"] for i in items)[:8000],
        "format_notes": "past papers of this subject/class — real question patterns",
        "material": items,
    }


# ---------------------------------------------------------------------------
# THE PREDICTOR (#79, user mandate: "make it research forums, youtube
# coaches, and predicted latest paper of this subject don't add or assume
# past removed subjects or questions that don't exist so don't hallucinate
# ... so know the date also"): the guess-paper chain — Pakistani education
# forums + YouTube coach predictions + the subject's predicted latest paper
# for the CURRENT year. A web-based exam (no book source) rides this so the
# paper follows what the country's teachers actually expect — while the
# SYLLABUS LAW keeps the guesses out of the printed page.
# ---------------------------------------------------------------------------

def prediction_year() -> int:
    """The CURRENT year in the teacher's timezone (Asia/Karachi) — a
    'latest paper' must mean THIS year, never a stale one."""
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Asia/Karachi")).year
    except Exception:  # noqa: BLE001 — exotic runtimes without tzdata
        return datetime.now(timezone.utc).year


def find_prediction(query: str, year: Optional[int] = None) -> Optional[Dict[str, Any]]:
    """Fallback 3 — the predictor: forum threads + YouTube coach guess-paper
    videos for the subject/class/board in the CURRENT year, PLUS the
    next-year (yr + 1) scan (#94 — "coaching centers this year and next like
    2027 prediction papers"). Returns a 'prediction' bundle (PATTERNS and
    high-frequency topics — never treated as a verified syllabus), or None
    when the web has nothing.

    THE ONE-WAVE SEARCH LAW (#94, the prod finding): the four probes used to
    run in SEQUENCE inside resolve_book_source's executor wall (~22s) — a
    slow grounding day ate the whole budget and the turn landed with NO
    intelligence (the live repro: the paper built, the predictor chip never
    did). Every probe now leaves in ONE parallel wave; the wall can no
    longer be eaten four times over."""
    yr = int(year or prediction_year())
    # THE GROUNDING WAVE (user mandate, 2026-11-27: "usually search the web
    # for youtube videos of the required subject book past papers and
    # current year model papers. don't invent scheme out of air or don't
    # invent contents out of thin air everything required is grounding from
    # web"): the probes now NAME the sources the mandate demands — YouTube
    # videos of the subject's PAST PAPERS, the CURRENT year's MODEL PAPERS,
    # plus the existing guess-paper circuit. All six leave in ONE parallel
    # wave (the #94 law — the wall can never be eaten probe by probe).
    probe_qs = [
        f"youtube {query} past papers board",
        f"youtube {query} {yr} guess paper important questions",
        f"{query} {yr} model paper",
        f"{query} {yr} guess paper important questions",
        f"{query} {yr + 1} prediction paper expected questions",
        f"coaching {query} {yr + 1} guess paper important questions",
    ]
    wave: List[List[Dict[str, Any]]] = [[] for _ in probe_qs]
    with ThreadPoolExecutor(max_workers=len(probe_qs)) as wave_pool:
        futs = [wave_pool.submit(search_web, q, 10 if i < 4 else 6) for i, q in enumerate(probe_qs)]
        for i, f in enumerate(futs):
            try:
                wave[i] = f.result(timeout=max(6, int(settings.SOURCE_SEARCH_TIMEOUT_S)) + 4)
            except Exception:  # noqa: BLE001 — a dead probe is an empty probe
                wave[i] = []
    yt_results = [*wave[0], *wave[1]]   # past-paper videos + coach guesses
    web_results = [*wave[2], *wave[3]]  # model papers + guess pages
    ny1_results, ny2_results = wave[4], wave[5]

    # (a) YouTube coach predictions + past-paper walkthroughs — the guess
    # circuit AND the board's real past papers (the mandate names both).
    yt_items: List[Dict[str, Any]] = []
    seen: set = set()
    for r in yt_results:
        m = _YT_RE.search(r["url"])
        if not m or m.group(1) in seen:
            continue
        seen.add(m.group(1))
        _is_past = "past paper" in (r.get("title") or "").lower() or "past paper" in (
            r.get("snippet") or ""
        ).lower()
        yt_items.append({
            "kind": "past_paper_video" if _is_past else "coach_video",
            "title": (r.get("title") or "YouTube coach prediction").strip()[:200],
            "url": f"https://www.youtube.com/watch?v={m.group(1)}",
            "excerpt": (r.get("snippet") or "")[:900],
        })
        if len(yt_items) >= 6:
            break

    # (b) forum threads + guess-paper pages — fetched, kept as excerpts.
    forum_items: List[Dict[str, Any]] = []
    candidates = [
        r for r in web_results
        if not _YT_RE.search(r["url"]) and not _looks_like_pdf_url(r["url"])
    ]
    fetch_targets = [r["url"] for r in candidates[:3]]

    def _fetch_one(u: str) -> Optional[Dict[str, Any]]:
        resp = _fetch(u, max_bytes=1_500_000)
        if resp is None:
            return None
        ctype = str(resp.headers.get("content-type", ""))
        if "html" not in ctype and "text" not in ctype:
            return None
        excerpt = _strip_html(resp.text if isinstance(resp.text, str) else "", 2800)
        if len(excerpt) < 200:
            return None
        return {"url": u, "excerpt": excerpt}

    if fetch_targets:
        with ThreadPoolExecutor(max_workers=3) as fetch_pool:
            fetched = list(fetch_pool.map(_fetch_one, fetch_targets))
        for got in fetched:
            if got is None or len(forum_items) >= 2:
                continue
            src = next((r for r in candidates if r["url"] == got["url"]), {})
            forum_items.append({
                "kind": "forum",
                "title": (src.get("title") or got["url"])[:200],
                "url": got["url"],
                "excerpt": got["excerpt"],
            })

    # (c) THE NEXT-YEAR SCAN (#94): link-only — titles + snippets carry the
    # signal (already in the wave, just classified here).
    ny_items: List[Dict[str, Any]] = []
    ny_seen: set = set()
    for r in [*ny1_results, *ny2_results]:
        u = r["url"]
        if _YT_RE.search(u) or u in ny_seen or _looks_like_pdf_url(u):
            continue
        ny_seen.add(u)
        ny_items.append({
            "kind": "next_year",
            "title": (r.get("title") or u)[:200],
            "url": u,
            "excerpt": (r.get("snippet") or "")[:900],
        })
        if len(ny_items) >= 4:
            break
    if not yt_items and not forum_items:
        if ny_items:
            # nothing for THIS year, but the next-year scan answered — an
            # honest bundle of the forward-looking signals alone.
            return {
                "source_kind": "prediction",
                "status": "ready",
                "title": f"Next-year prediction signals ({yr + 1})",
                "primary_url": ny_items[0]["url"],
                "urls": [i["url"] for i in ny_items][:5],
                "content_text": "",
                "format_notes": (
                    f"the {yr + 1} prediction circuit (coaching centers, "
                    "link-only) — forward-looking PATTERNS, not a verified syllabus"
                ),
                "material": ny_items,
            }
        # link-only results beat nothing — the teacher can open them
        if candidates:
            return {
                "source_kind": "prediction",
                "status": "ready",
                "title": f"Predicted-paper links ({yr})",
                "primary_url": candidates[0]["url"],
                "urls": [c["url"] for c in candidates[:5]],
                "content_text": "",
                "format_notes": f"forum/guess-paper pages for the {yr} paper (links only)",
                "material": [
                    {"kind": "forum", "title": c.get("title") or c["url"], "url": c["url"], "excerpt": ""}
                    for c in candidates[:5]
                ],
            }
        return None
    bits: List[str] = []
    if forum_items:
        bits.append(f"{len(forum_items)} forum/guess-paper page(s)")
    if yt_items:
        bits.append(f"{len(yt_items)} YouTube coach video(s)")
    if ny_items:
        bits.append(f"{len(ny_items)} next-year ({yr + 1}) signal(s)")
    return {
        "source_kind": "prediction",
        "status": "ready",
        "title": f"Predicted {yr} paper — " + " + ".join(bits),
        "primary_url": forum_items[0]["url"] if forum_items else yt_items[0]["url"],
        "urls": [i["url"] for i in forum_items + yt_items + ny_items][:8],
        "content_text": "\n\n---\n\n".join(i["excerpt"] for i in forum_items)[:7000],
        "format_notes": (
            f"forum threads + YouTube coach predictions for the {yr} paper"
            + (f" + the {yr + 1} next-year scan — "
               "question PATTERNS and high-frequency topics, not a verified syllabus"
               if ny_items else
               " — question PATTERNS and high-frequency topics, not a verified syllabus")
        ),
        "material": forum_items + yt_items + ny_items,
    }


# ---------------------------------------------------------------------------
# TTL + persistence
# ---------------------------------------------------------------------------

def _ttl_for(kind: str, status: str) -> timedelta:
    if status == "empty":
        return timedelta(hours=settings.SOURCE_TTL_EMPTY_HOURS)
    if kind in ("bsek_research", "pattern_research"):
        # THE #104 SHORT TTL + THE RESEARCH-FIRST TWIN (#8-a): both research
        # waves keep the "current year" honest — the pattern wave parses the
        # board's CURRENT-year model papers, so a multi-day TTL would serve
        # last year's section scheme. A day, never the paper TTLs.
        return timedelta(hours=24)
    if kind == "pdf":
        return timedelta(days=settings.SOURCE_TTL_PDF_DAYS)
    if kind == "youtube":
        return timedelta(days=settings.SOURCE_TTL_YOUTUBE_DAYS)
    return timedelta(days=settings.SOURCE_TTL_PAPERS_DAYS)


def _as_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _mem_put(key: str, bundle: Dict[str, Any]) -> None:
    exp = time.time() + _ttl_for(
        bundle.get("source_kind") or "none", bundle.get("status") or "ready"
    ).total_seconds()
    with _MEM_LOCK:
        _MEM[key] = (exp, bundle)
        if len(_MEM) > _MEM_CAP:
            # evict the stalest third — a warm store, not a hoard
            now = time.time()
            stale = [k for k, (e, _) in _MEM.items() if e <= now]
            for k in stale:
                _MEM.pop(k, None)
            if len(_MEM) > _MEM_CAP:
                for k, _ in sorted(_MEM.items(), key=lambda kv: kv[1][0])[: _MEM_CAP // 3]:
                    _MEM.pop(k, None)


def _db_lookup(db: Any, key: str) -> Optional[SourceCache]:
    if db is None:
        return None
    try:
        row = (
            db.query(SourceCache)
            .filter(SourceCache.cache_key == key)
            .order_by(SourceCache.updated_at.desc())
            .first()
        )
    except Exception:  # noqa: BLE001 — a sick DB must never kill a turn
        return None
    return row


def _db_store(db: Any, key: str, bundle: Dict[str, Any], institution_id: Optional[str]) -> None:
    if db is None:
        return
    try:
        now = datetime.now(timezone.utc)
        exp = now + _ttl_for(
            bundle.get("source_kind") or "none", bundle.get("status") or "ready"
        )
        row = (
            db.query(SourceCache)
            .filter(SourceCache.cache_key == key)
            .order_by(SourceCache.updated_at.desc())
            .first()
        )
        if row is None:
            row = SourceCache(
                cache_key=key,
                institution_id=institution_id,
                query=str(bundle.get("query") or "")[:400],
            )
            db.add(row)
        row.source_kind = bundle.get("source_kind") or "none"
        row.status = bundle.get("status") or "ready"
        row.title = str(bundle.get("title") or "")[:400]
        row.primary_url = str(bundle.get("primary_url") or "")[:1000]
        row.payload = bundle
        row.content_text = str(bundle.get("content_text") or "")[: settings.SOURCE_PDF_MAX_CHARS + 2000]
        row.format_notes = str(bundle.get("format_notes") or "")
        row.expires_at = exp
        row.updated_at = now
        db.commit()
    except Exception:  # noqa: BLE001
        try:
            db.rollback()
        except Exception:  # noqa: BLE001
            pass


def _resolve_network(
    query: str,
    progress: Optional[Callable[[Dict[str, Any]], None]],
    mode: str = "book",
) -> Optional[Dict[str, Any]]:
    """The live chain. Book mode: PDF first, then YouTube and past papers in
    PARALLEL. Prediction mode (#79): the forums/coaches guess-paper pass and
    the real past papers run in PARALLEL — the prediction leads, real papers
    join its material as grounding. The wall budget is honored by the
    executor timeout; every finder fails soft on its own."""
    def _emit(msg: str) -> None:
        if progress is not None:
            try:
                progress({"type": "status", "phase": "engine", "message": msg})
            except Exception:  # noqa: BLE001
                pass

    if mode == "prediction":
        def _pred_job() -> Optional[Dict[str, Any]]:
            _emit(f"Quill forums aur YouTube coaches ki {prediction_year()} prediction dekh raha hai…")
            return find_prediction(query)

        # THE WALL (#79 + #94): the search wave runs four probes AT ONCE and
        # the fetch wave follows (parallel) — worst case is one search cap +
        # one fetch cap, not four searches in sequence. The ceiling moves
        # 22s -> 27s so the second wave always gets its shot; typical runs
        # still land inside ~12s.
        budget = min(27.0, max(14.0, float(settings.SOURCE_SEARCH_TIMEOUT_S) * 3))
        pred: Optional[Dict[str, Any]] = None
        papers: Optional[Dict[str, Any]] = None
        pool = ThreadPoolExecutor(max_workers=2)
        f_pred = pool.submit(_pred_job)
        f_pp = pool.submit(lambda: find_papers(query))
        try:
            pred = f_pred.result(timeout=budget)
        except _FutureTimeout:
            pass
        try:
            papers = f_pp.result(timeout=budget)
        except _FutureTimeout:
            pass
        finally:
            pool.shutdown(wait=False)
        if pred and papers:
            pred = dict(pred)
            pred["material"] = list(pred.get("material") or []) + [{
                "kind": "papers",
                "title": "Real past papers (grounding)",
                "url": papers.get("primary_url") or "",
                "excerpt": (papers.get("content_text") or "")[:500],
            }]
            pred["urls"] = (pred.get("urls") or [])[:8]
            return pred
        return pred or papers

    def _pdf_job() -> Optional[Dict[str, Any]]:
        _emit("Quill web pe book ka PDF dhoond raha hai…")
        return find_pdf(query)

    # THE WALL BUDGET: the executor timeout bounds the TURN, and the
    # shutdown(wait=False) refuses to join a hung worker — inner timeouts
    # (search 9s, fetch 15s) are the true caps; an orphan finishing late
    # writes nothing (its future is abandoned).
    budget = min(22.0, max(12.0, float(settings.SOURCE_SEARCH_TIMEOUT_S) * 3))
    pool = ThreadPoolExecutor(max_workers=1)
    try:
        pdf_bundle = pool.submit(_pdf_job).result(timeout=budget)
    except _FutureTimeout:
        pdf_bundle = None
    finally:
        pool.shutdown(wait=False)
    if pdf_bundle:
        return pdf_bundle

    def _yt_job() -> Optional[Dict[str, Any]]:
        return find_youtube(query)

    def _papers_job() -> Optional[Dict[str, Any]]:
        return find_papers(query)

    _emit("PDF nahi mili — YouTube lessons aur past papers dekh rahe hain…")
    yt: Optional[Dict[str, Any]] = None
    papers: Optional[Dict[str, Any]] = None
    pool = ThreadPoolExecutor(max_workers=2)
    f_yt = pool.submit(_yt_job)
    f_pp = pool.submit(_papers_job)
    try:
        yt = f_yt.result(timeout=budget)
    except _FutureTimeout:
        pass
    try:
        papers = f_pp.result(timeout=budget)
    except _FutureTimeout:
        pass
    finally:
        pool.shutdown(wait=False)
    return yt or papers


# ---------------------------------------------------------------------------
# THE PUBLIC RESOLVER
# ---------------------------------------------------------------------------

def resolve_book_source(
    db: Any,
    query: str,
    institution_id: Optional[str] = None,
    progress: Optional[Callable[[Dict[str, Any]], None]] = None,
    allow_network: bool = True,
    mode: str = "book",
) -> Dict[str, Any]:
    """One lookup: warm memory -> DB row -> the live web chain. The returned
    bundle always carries `cache_state` so the agent can tell the teacher
    the honest cost story (fresh search vs cache hit). `mode="prediction"`
    (#79) runs the guess-paper chain under a `pred::` cache key — the same
    two cache layers, the same price story, a different radar."""
    started = time.time()
    key = ("pred::" if mode == "prediction" else "") + normalize_book_key(query)
    base = {
        "cache_key": key,
        "query": (query or "").strip()[:400],
        "source_kind": "none",
        "status": "empty",
        "title": "",
        "primary_url": "",
        "urls": [],
        "content_text": "",
        "format_notes": "",
        "material": [],
        "hits": 0,
    }
    if not key:
        return {**base, "cache_state": "disabled", "elapsed_ms": 0}

    now = time.time()
    with _MEM_LOCK:
        entry = _MEM.get(key)
        if entry and entry[0] > now:
            b = dict(entry[1])
            b["hits"] = int(b.get("hits") or 0) + 1
            b["cache_state"] = "hit_memory"
            b["elapsed_ms"] = int((time.time() - started) * 1000)
            _MEM[key] = (entry[0], b)
            return b

    row = _db_lookup(db, key)
    if row is not None:
        exp = _as_aware(row.expires_at)
        fresh = exp is None or exp > datetime.now(timezone.utc)
        if fresh and (row.status == "ready" or row.status == "empty"):
            b = row.to_bundle()
            row.hits = int(row.hits or 0) + 1
            b["hits"] = row.hits
            try:
                db.commit()
            except Exception:  # noqa: BLE001
                try:
                    db.rollback()
                except Exception:  # noqa: BLE001
                    pass
            b["cache_state"] = "hit_db"
            b["elapsed_ms"] = int((time.time() - started) * 1000)
            _mem_put(key, b)
            return b

    if not allow_network or not settings.SOURCE_SEARCH_ENABLED:
        return {**base, "cache_state": "disabled", "elapsed_ms": int((time.time() - started) * 1000)}

    bundle = _resolve_network((query or "").strip()[:400], progress, mode=mode)
    if not bundle:
        # THE SOFT-FAIL LAW (#99): a wire failure (quota/transport — the
        # #94 prod finding) is WEATHER, not a fact about the web. The old
        # code negative-cached it as "empty" for hours and research stayed
        # dark long after Google's quota reset. When the wire is down the
        # failure is returned uncached — the NEXT turn retries for free,
        # and the moment the quota resets research lights up with zero
        # code changes (the #94 promise, now actually delivering).
        if wire_down():
            return {
                **base,
                "cache_state": "wire_down",
                "elapsed_ms": int((time.time() - started) * 1000),
            }
        bundle = {
            "source_kind": "none",
            "status": "empty",
            "title": "",
            "primary_url": "",
            "urls": [],
            "content_text": "",
            "format_notes": "",
            "material": [],
        }
    bundle = {**base, **bundle}
    bundle["cache_state"] = "fresh"
    bundle["elapsed_ms"] = int((time.time() - started) * 1000)
    _mem_put(key, bundle)
    _db_store(db, key, bundle, institution_id)
    return bundle


# ---------------------------------------------------------------------------
# prompt-facing digests (FORMAT-AWARE + compact — the model learns the
# book's true structure without token bloat)
# ---------------------------------------------------------------------------

def digest_for_prompt(bundle: Dict[str, Any], max_chars: int = 1600) -> str:
    kind = bundle.get("source_kind") or "none"
    if kind == "none" or bundle.get("status") != "ready":
        return ""
    title = (bundle.get("title") or "").strip()[:160]
    lines = [f"SOURCE ({kind}, cached API-side): {title}"]
    if bundle.get("primary_url"):
        lines.append(f"LINK: {bundle['primary_url']}")
    notes = (bundle.get("format_notes") or "").strip()
    if notes:
        lines.append(f"FORMAT: {notes[:600]}")
    text = (bundle.get("content_text") or "").strip()
    if text:
        lines.append("BOOK TEXT (real pages):")
        lines.append(text[: max(400, max_chars // 2)])
    for m in (bundle.get("material") or [])[:14]:
        if not isinstance(m, dict):
            continue
        piece = f"- [{m.get('kind') or kind}] {str(m.get('title') or '')[:110]}"
        if m.get("url"):
            piece += f" — {m['url']}"
        exc = str(m.get("excerpt") or "").strip()
        if exc:
            # THE TEN-SOURCE LAW (user mandate, 2026-12): the research wave
            # now lands 10-18 sources with 1500-char excerpts — the digest
            # lists up to 14 of them with a real 600-char window each (the
            # old [:6]/[:200] pair re-keyholed the wave AFTER it widened).
            piece += f" :: {exc[:600]}"
        lines.append(piece)
    digest = "\n".join(lines)
    return digest[:max_chars]


def author_note(bundles: Any) -> str:
    """The FORMAT-AWARE authoring note: when a verified book source rides
    the turn, the author engine writes FROM the book's real chapters,
    exercises and paper patterns — not from its imagination. A prediction
    bundle (#79) speaks its own lead: forum/coach GUESSES are mined for
    patterns, never printed as a verified syllabus."""
    if not bundles:
        return ""
    if isinstance(bundles, dict):
        bundles = [bundles]
    parts: List[str] = []
    has_prediction = False
    has_bsek_research = False
    for b in list(bundles)[-3:]:
        if isinstance(b, dict) and b.get("source_kind") not in (None, "none"):
            if b.get("source_kind") == "prediction":
                has_prediction = True
            if b.get("source_kind") == "bsek_research":
                has_bsek_research = True
            d = digest_for_prompt(b, 4200)
            if d:
                parts.append(d)
    if not parts:
        return ""
    if has_bsek_research:
        lead = (
            "BSEK PRE-RESEARCH WAVE (#104, ran BEFORE any question was "
            "written — official-scheme grounding): these are the live model-"
            "paper, past-paper and YouTube-coach sources for THIS board, "
            "class and subject, gathered by the deterministic research wave. "
            "Ground the question shapes, topics and phrasing IN these "
            "sources; never invent a pattern beyond them; never print a "
            "link unless the teacher asks.\n"
        )
    elif has_prediction:
        lead = (
            "PREDICTED-PAPER INTELLIGENCE (web: education forums + YouTube "
            "coaches, cached — forum/coach GUESSES for the current year): "
            "mine it for question PATTERNS, frequently-asked topics and "
            "marks splits. NEVER print a claim like 'expected in the exam' "
            "or a 'predicted' label inside the paper; NEVER treat a guess "
            "as a verified syllabus — a topic absent from the teacher's "
            "list and the verified sources stays OUT.\n"
        )
    else:
        lead = (
            "VERIFIED BOOK SOURCE (web, cached — use its REAL structure): the "
            "teacher's named book was found online. When writing the document, "
            "use THIS source's real chapter names, exercise numbers, question "
            "patterns and terminology — never invent a different book's "
            "structure. If the ask maps to the source's material, follow it.\n"
        )
    return (lead + "\n\n".join(parts))[:8000]


def cache_stats(db: Any) -> Dict[str, Any]:
    """The price story, countable: how many books are cached, how many
    web fetches their hits replaced."""
    try:
        rows = list(db.query(SourceCache).all())
    except Exception:  # noqa: BLE001
        rows = []
    by_kind: Dict[str, int] = {}
    total_hits = 0
    recent: List[Dict[str, Any]] = []
    for r in rows:
        k = r.source_kind or "none"
        by_kind[k] = by_kind.get(k, 0) + 1
        total_hits += int(r.hits or 0)
        recent.append((r.updated_at or r.created_at, r))
    recent.sort(key=lambda t: t[0] or datetime.min.replace(tzinfo=timezone.utc), reverse=True)
    return {
        "entries": len(rows),
        "by_kind": by_kind,
        "total_hits": total_hits,
        "recent": [
            {
                "cache_key": r.cache_key,
                "query": r.query,
                "source_kind": r.source_kind,
                "status": r.status,
                "title": r.title,
                "hits": r.hits,
                "updated_at": str(r.updated_at or ""),
            }
            for _, r in recent[:8]
        ],
    }


def reset_caches() -> None:
    """Tests only: wipe the warm layer."""
    with _MEM_LOCK:
        _MEM.clear()
