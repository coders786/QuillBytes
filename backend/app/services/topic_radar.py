"""topic_radar — THE LEAN WEB SEARCH (#71) — on-demand references per topic.

User mandate: "Instead of storing years of past papers in your own
database: On-Demand Web Search — when a user picks a topic or uploads a
book/chapter, run a targeted web search for relevant open study
PDFs/worksheets and YouTube lectures/explainers on that exact topic so the
teacher can pull reference material or video explanations right inside the
workflow. Zero Archive Bloat: only store lightweight topic tags, generated
papers, and reusable templates — no heavy multi-year paper database."

THE ZERO-BLOAT LAW (hard, enforced by construction): this resolver NEVER
downloads a PDF, NEVER stores page text, NEVER archives a paper. The only
things written are METADATA rows in the existing source_cache (#66) table —
title + url + a one-line excerpt, TTL'd and hit-counted like every other
cached search. The archive stays empty; the web is searched on demand.

THE SEARCH (two targeted probes, parallel, each timeout-capped):
  - worksheets:  "<topic> <class> <subject> worksheet study notes pdf"
  - explainers:  "<topic> <class> <subject> youtube lecture explanation"
Results are classified by URL shape (pdf links vs YouTube video ids),
deduped, capped (4 + 4) and cached — a repeat topic answers at ~0 cost.
"""
import logging
import re
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as _FutureTimeout
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.config import settings
from app.models.source_cache import SourceCache

log = logging.getLogger(__name__)

_MEM: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_MEM_LOCK = threading.Lock()
_MEM_TTL_S = 600
_MEM_CAP = 128

_PDF_KIND = "topic_pdf"
_VID_KIND = "topic_video"

_YT_RE = re.compile(r"(?:youtube\.com/watch\?(?:.*&)?v=|youtu\.be/)([\w\-]{6,})", re.IGNORECASE)
_JUNK_HOSTS = ("pinterest.", "facebook.", "instagram.", "tiktok.", "x.com", "twitter.")
# THE STUDY MARKERS (#71): search titles that name open study material even
# when the URL is a landing page, not a raw .pdf — teachers open the page to
# reach the worksheet. Deliberately generous: a false positive costs one
# open tab; a false negative hides real material.
_STUDY_MARKERS = (
    "worksheet", "work sheet", "notes", "exercise", "exercises", "mcq",
    "mcqs", "questions", "question bank", "sample paper", "test paper",
    "past paper", "solved", "study material", "important questions",
    "practice", "pdf",
)

# THE PROBE HINTS (#71): the grounding prompt sharpens what each probe is
# really hunting — the generic "list result links" under-serves both.
_WS_HINT = (
    "Prefer direct links to worksheets, exercise sheets, question banks, "
    "solved papers or study-notes pages for this exact class and subject."
)
_YT_HINT = (
    "Prefer YouTube video links (youtube.com/watch URLs) of lectures and "
    "explanations about this exact topic, in a language Pakistani teachers "
    "can use (English or Urdu)."
)


def _norm_part(v: Optional[str], cap: int = 60) -> str:
    return re.sub(r"\s+", " ", str(v or "").strip())[:cap]


def normalize_topic_key(topic: str, class_level: str = "", subject: str = "") -> str:
    """One topic = one key: lowercase, punctuation-folded, word order kept
    (topic words carry the meaning; class/subject only refine the probe)."""
    raw = " ".join([_norm_part(topic, 200), _norm_part(class_level, 40), _norm_part(subject, 40)])
    raw = raw.lower()
    raw = re.sub(r"[^\w\s]", " ", raw, flags=re.UNICODE)
    return re.sub(r"\s+", " ", raw).strip()[:240]


def _looks_like_pdf_url(url: str) -> bool:
    u = url.lower()
    if u.endswith(".pdf"):
        return True
    return "pdf" in urllib.parse.urlparse(u).path[-12:] or "filetype=pdf" in u


def _probe_queries(topic: str, class_level: str, subject: str) -> Tuple[str, str]:
    ctx = " ".join(x for x in (_norm_part(class_level, 40), _norm_part(subject, 40)) if x)
    t = _norm_part(topic, 160)
    ws = f"{t} {ctx} worksheet study notes pdf".strip()
    yt = f"{t} {ctx} youtube lecture explanation".strip()
    return ws, yt


def _is_study_material(url: str, title: str) -> bool:
    """A direct .pdf link, or a title that names open study material."""
    if _looks_like_pdf_url(url):
        return True
    t = title.lower()
    return any(m in t for m in _STUDY_MARKERS)


def _classify(results: List[Dict[str, str]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """URL-shape classification, metadata ONLY — no fetching, no text dumps."""
    pdfs: List[Dict[str, Any]] = []
    vids: List[Dict[str, Any]] = []
    seen_pdf: set = set()
    seen_vid: set = set()
    for r in results:
        url = str(r.get("url") or "").strip()
        title = str(r.get("title") or "").strip()[:200]
        if not url or not title:
            continue
        host = urllib.parse.urlparse(url).netloc.lower()
        if any(j in host for j in _JUNK_HOSTS):
            continue
        m = _YT_RE.search(url)
        if m:
            vid = m.group(1)
            if vid in seen_vid:
                continue
            seen_vid.add(vid)
            vids.append({
                "kind": _VID_KIND,
                "title": title,
                "url": f"https://www.youtube.com/watch?v={vid}",
                "excerpt": str(r.get("snippet") or "")[:180],
            })
        elif _is_study_material(url, title):
            if url in seen_pdf:
                continue
            seen_pdf.add(url)
            pdfs.append({
                "kind": _PDF_KIND,
                "title": title,
                "url": url,
                "excerpt": str(r.get("snippet") or "")[:180],
            })
    return pdfs[:4], vids[:4]


def _one_probe(query: str, hint: str) -> List[Dict[str, Any]]:
    """THE REAL PROBE (module-level so tests can monkeypatch it): Gemini
    grounding FIRST (hinted), the DDG HTML endpoint as the fallback."""
    from app.services.book_source import _search_via_ddg, _search_via_gemini

    try:
        out = _search_via_gemini(
            query, 8,
            prompt_hint=(
                "Strongly prefer links whose pages exist and match the "
                "intent. " + hint
            ),
        )
    except Exception:  # noqa: BLE001 — the radar never raises
        out = []
    if out:
        return out
    try:
        return _search_via_ddg(query, 8)
    except Exception:  # noqa: BLE001
        return []


def _search_once(db: Any, key: str, query_ws: str, query_yt: str, institution_id: Optional[str]) -> Dict[str, Any]:
    """THE PROBES: Gemini grounding FIRST with a probe-specific hint (the
    generic 'list result links' prompt under-serves both intents — videos
    need youtube.com/watch URLs, worksheets need study-material pages),
    the DDG HTML endpoint as the no-key/miss fallback. The hint rides an
    additive book_source._search_via_gemini parameter — the #66 callers
    stay byte-identical."""
    pdfs: List[Dict[str, Any]] = []
    vids: List[Dict[str, Any]] = []
    timeout_s = max(4, int(settings.SOURCE_SEARCH_TIMEOUT_S))

    def _probe_pair() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        """Both probes, parallel; one dead probe never kills the other."""
        ws_results: List[Dict[str, Any]] = []
        yt_results: List[Dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_ws = pool.submit(_one_probe, query_ws, _WS_HINT)
            f_yt = pool.submit(_one_probe, query_yt, _YT_HINT)
            try:
                ws_results = f_ws.result(timeout=timeout_s + 4)
            except _FutureTimeout:
                ws_results = []
                f_ws.cancel()
            try:
                yt_results = f_yt.result(timeout=timeout_s + 4)
            except _FutureTimeout:
                yt_results = []
                f_yt.cancel()
            except Exception:  # noqa: BLE001
                yt_results = []
        return list(ws_results or []), list(yt_results or [])

    # THE TRANSIENT GUARD (#71): a fully-empty pair is retried ONCE before
    # the negative cache swallows it — search backends do hiccup, and a
    # transient failure must not silence a topic for hours.
    ws_results, yt_results = _probe_pair()
    if not ws_results and not yt_results:
        time.sleep(0.8)
        ws_results, yt_results = _probe_pair()

    try:
        pdfs, vids = _classify(ws_results)
        _p2, _v2 = _classify(yt_results)
        seen = {v["url"] for v in vids}
        for v in _v2:
            if v["url"] not in seen and len(vids) < 4:
                vids.append(v)
                seen.add(v["url"])
        seen_p = {p["url"] for p in pdfs}
        for p in _p2:
            if p["url"] not in seen_p and len(pdfs) < 4:
                pdfs.append(p)
                seen_p.add(p["url"])
    except Exception:  # noqa: BLE001 — classification is best-effort
        pass

    bundle: Dict[str, Any] = {
        "cache_key": key,
        "status": "ready" if (pdfs or vids) else "empty",
        "videos": vids,
        "pdfs": pdfs,
        "query_ws": query_ws,
        "query_yt": query_yt,
    }
    _db_store(db, key, bundle, institution_id)
    return bundle


def _db_lookup(db: Any, key: str) -> Optional[Dict[str, Any]]:
    if db is None:
        return None
    try:
        row = (
            db.query(SourceCache)
            .filter(SourceCache.cache_key == key)
            .order_by(SourceCache.updated_at.desc())
            .first()
        )
    except Exception:  # noqa: BLE001
        return None
    if row is None:
        return None
    # TTL respected — a stale row re-probes (the web moves).
    exp = getattr(row, "expires_at", None)
    if exp is not None:
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= datetime.now(timezone.utc):
            return None
    payload = row.payload if isinstance(row.payload, dict) else None
    if not payload:
        return None
    cached_hit = getattr(row, "hits", 0) or 0
    try:
        row.hits = cached_hit + 1
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()
    out = dict(payload)
    out["cached"] = True
    return out


def _db_store(db: Any, key: str, bundle: Dict[str, Any], institution_id: Optional[str]) -> None:
    """METADATA-ONLY write: title/url/excerpt tuples never become a text
    archive (content_text/format_notes stay empty by construction)."""
    if db is None:
        return
    try:
        now = datetime.now(timezone.utc)
        row = (
            db.query(SourceCache)
            .filter(SourceCache.cache_key == key)
            .order_by(SourceCache.updated_at.desc())
            .first()
        )
        if row is None:
            row = SourceCache(cache_key=key, institution_id=institution_id)
            db.add(row)
        row.query = (bundle.get("query_ws") or "")[:400]
        row.source_kind = "topic"
        row.status = bundle.get("status") or "ready"
        first = (bundle.get("videos") or [{"title": "", "url": ""}])[0]
        row.title = str(first.get("title") or "")[:400]
        row.primary_url = str(first.get("url") or "")[:1000]
        row.payload = {
            "cache_key": key,
            "status": bundle.get("status"),
            "videos": bundle.get("videos") or [],
            "pdfs": bundle.get("pdfs") or [],
        }
        row.content_text = None   # THE ZERO-BLOAT LAW: never page text
        row.format_notes = None   # never format dumps — metadata only
        # THE TTL LAW (#71): an EMPTY topic row is a NEGATIVE cache — the
        # web must be re-probed soon (6h, the shared empty TTL), never held
        # for days like a ready bundle. A ready row rides the YouTube TTL.
        row.expires_at = now + (
            timedelta(hours=settings.SOURCE_TTL_EMPTY_HOURS)
            if (bundle.get("status") or "ready") == "empty"
            else timedelta(days=settings.SOURCE_TTL_YOUTUBE_DAYS)
        )
        db.commit()
    except Exception:  # noqa: BLE001 — the cache never kills a response
        db.rollback()


def resolve_topic_radar(
    db: Any,
    topic: str,
    class_level: str = "",
    subject: str = "",
    institution_id: Optional[str] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """The one entry point: cache -> memo -> two parallel web probes.
    Always returns a dict {status, videos, pdfs, cached} — never raises."""
    clean_topic = _norm_part(topic, 200)
    if len(clean_topic) < 3:
        return {"status": "empty", "videos": [], "pdfs": [], "cached": False}
    if not getattr(settings, "SOURCE_SEARCH_ENABLED", True):
        return {"status": "empty", "videos": [], "pdfs": [], "cached": False}
    key = normalize_topic_key(clean_topic, class_level, subject)
    now = time.time()
    if not force:
        with _MEM_LOCK:
            hit = _MEM.get(key)
            if hit and hit[0] > now:
                out = dict(hit[1])
                out["cached"] = True
                return out
        try:
            cached = _db_lookup(db, key)
            if cached:
                with _MEM_LOCK:
                    _MEM[key] = (now + _MEM_TTL_S, dict(cached))
                return cached
        except Exception:  # noqa: BLE001
            pass
    try:
        q_ws, q_yt = _probe_queries(clean_topic, class_level, subject)
        bundle = _search_once(db, key, q_ws, q_yt, institution_id)
    except Exception:  # noqa: BLE001 — the radar must never raise
        log.warning("topic radar probe failed", exc_info=True)
        bundle = {"status": "empty", "videos": [], "pdfs": []}
    out = {
        "status": bundle.get("status") or "empty",
        "videos": bundle.get("videos") or [],
        "pdfs": bundle.get("pdfs") or [],
        "cached": False,
    }
    if out["status"] == "empty":
        # THE HONEST BREADCRUMB (#94): an empty answer must say WHY it is
        # empty (grounding 400? DDG blocked? no key?) — the swallowed error
        # stays out of the cache (it is live truth, not a cached fact).
        try:
            from app.services import book_source as _bs_mod

            errs = _bs_mod.last_search_error()
            if errs:
                out["diagnostics"] = errs
        except Exception:  # noqa: BLE001
            pass
    with _MEM_LOCK:
        _MEM[key] = (time.time() + _MEM_TTL_S, dict(out))
        if len(_MEM) > _MEM_CAP:
            stale = [k for k, (e, _) in _MEM.items() if e <= time.time()]
            for k in stale:
                _MEM.pop(k, None)
    return out


def reset_caches() -> None:
    with _MEM_LOCK:
        _MEM.clear()
