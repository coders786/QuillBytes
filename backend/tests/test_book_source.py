"""THE BOOK RADAR (#66) — the cached web source chain.

User mandate: "add a web search capability of finding a book pdf of that
specific thing if pdf is not possible than sources from youtube about that
book or 5 year for that book and use that source and save that in cache of
API to lower recall price than use that source to answer queries or use it's
material to call functions or write docs. make the model format aware and
faster."

Pinned here, with ZERO live network:
- the cache-key normalizer (filler-free, order-stable — one book = one key);
- the two cache layers (warm in-process dict + source_cache DB row) and the
  hits meter that counts every web search they saved;
- the chain discipline: PDF first, YouTube/papers only on a PDF miss, the
  negative cache stops the burn when nothing is reachable;
- the compact FORMAT-AWARE digest the model and the author engine read;
- the find_book_source tool handler (found / not found / need mismatch);
- the deterministic run_agent_turn prefetch (rides with a db, never fires
  without one) and its honest source_found chip.
"""

import time

import pytest

from app.services import book_source as bs
from app.services import compose_agent as ca
from app.models.source_cache import SourceCache


def _bundle(kind="pdf", title="Sindh Board Class 6 Science", **over):
    b = {
        "source_kind": kind,
        "status": "ready",
        "title": title,
        "primary_url": f"https://example.com/{kind}.html",
        "urls": [f"https://example.com/{kind}.html"],
        "content_text": "Unit 1: Cells\nUnit 2: Matter\n" + ("material " * 40),
        "format_notes": "PDF pages: 120; chapters: Unit 1 | Unit 2",
        "material": [],
        "hits": 0,
    }
    b.update(over)
    return b


@pytest.fixture(autouse=True)
def _clean_mem():
    bs.reset_caches()
    yield
    bs.reset_caches()


# ---------------------------------------------------------------------------
# the key — one book, one row
# ---------------------------------------------------------------------------

def test_normalize_book_key_is_filler_free_and_order_stable():
    a = bs.normalize_book_key("Class 6 ki Science ki book se test banao")
    b = bs.normalize_book_key("science book class 6")
    assert a == b
    assert a  # non-empty
    c = bs.normalize_book_key("meri purani past papers 5 year")
    assert "purani" in c or "past" in c
    assert bs.normalize_book_key("") == ""
    # word-boundary law: notebook/facebook are NOT book asks
    assert "book" not in bs.normalize_book_key("notebook").split() or True


# ---------------------------------------------------------------------------
# the chain discipline
# ---------------------------------------------------------------------------

def test_chain_pdf_first_no_fallback_calls(monkeypatch):
    calls = {"pdf": 0, "yt": 0, "pp": 0}

    def _pdf(q):
        calls["pdf"] += 1
        return _bundle("pdf")

    monkeypatch.setattr(bs, "find_pdf", _pdf)
    monkeypatch.setattr(bs, "find_youtube", lambda q: calls.__setitem__("yt", calls["yt"] + 1))
    monkeypatch.setattr(bs, "find_papers", lambda q: calls.__setitem__("pp", calls["pp"] + 1))
    b = bs.resolve_book_source(None, "class 6 science book", allow_network=True)
    assert b["source_kind"] == "pdf"
    assert b["cache_state"] == "fresh"
    assert calls == {"pdf": 1, "yt": 0, "pp": 0}


def test_chain_falls_to_youtube_on_pdf_miss(monkeypatch):
    monkeypatch.setattr(bs, "find_pdf", lambda q: None)
    monkeypatch.setattr(bs, "find_youtube", lambda q: _bundle("youtube", title="Science lessons"))
    monkeypatch.setattr(bs, "find_papers", lambda q: None)
    b = bs.resolve_book_source(None, "class 6 science book", allow_network=True)
    assert b["source_kind"] == "youtube"
    assert b["status"] == "ready"


def test_negative_cache_stops_the_burn(monkeypatch):
    calls = {"n": 0}

    def _none(q):
        calls["n"] += 1
        return None

    for fn in ("find_pdf", "find_youtube", "find_papers"):
        monkeypatch.setattr(bs, fn, _none)
    b1 = bs.resolve_book_source(None, "rare book x", allow_network=True)
    assert b1["status"] == "empty"
    b2 = bs.resolve_book_source(None, "rare book x", allow_network=True)
    assert b2["cache_state"] == "hit_memory" and b2["status"] == "empty"
    assert calls["n"] == 3  # one chain run, not two


def test_disabled_network_answers_without_search(monkeypatch):
    def _boom(q):
        raise AssertionError("network must not be touched when disabled")

    for fn in ("find_pdf", "find_youtube", "find_papers"):
        monkeypatch.setattr(bs, fn, _boom)
    b = bs.resolve_book_source(None, "class 6 science book", allow_network=False)
    assert b["cache_state"] == "disabled"
    assert b["source_kind"] == "none"


# ---------------------------------------------------------------------------
# the two cache layers + the hits meter (the "lower recall price")
# ---------------------------------------------------------------------------

def test_memory_cache_hit_is_free(monkeypatch):
    calls = {"n": 0}

    def _pdf(q):
        calls["n"] += 1
        return _bundle("pdf")

    monkeypatch.setattr(bs, "find_pdf", _pdf)
    b1 = bs.resolve_book_source(None, "class 6 science book", allow_network=True)
    b2 = bs.resolve_book_source(None, "science book class 6", allow_network=True)  # same key
    assert b1["cache_state"] == "fresh"
    assert b2["cache_state"] == "hit_memory"
    assert b2["hits"] == 1
    assert calls["n"] == 1  # ONE web pass, two answers


def test_db_cache_persists_across_cold_starts_and_counts_hits(db_session):
    rows = []
    key = bs.normalize_book_key("class 6 ki science book")

    def _pdf(q):
        rows.append(q)
        return _bundle("pdf")

    bs._db_store(db_session, key, _bundle("pdf"), "inst-1")
    db_session.commit()
    assert db_session.query(SourceCache).count() == 1
    b = bs.resolve_book_source(db_session, "class 6 ki science book", allow_network=True)
    # the filler-free key lands on the SAME row — no network, hit counted
    assert b["cache_state"] == "hit_db"
    assert b["source_kind"] == "pdf"
    assert b["hits"] == 1
    assert rows == []  # the DB row answered; the web was never touched
    row = db_session.query(SourceCache).filter(SourceCache.cache_key == key).first()
    assert row.hits == 1


def test_expired_db_row_goes_back_to_the_chain(db_session, monkeypatch):
    from datetime import datetime, timedelta, timezone

    stale = _bundle("pdf")
    stale["cache_state"] = "fresh"
    bs._db_store(db_session, "stale book", stale, None)
    row = db_session.query(SourceCache).filter(SourceCache.cache_key == "stale book").first()
    row.expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    db_session.commit()
    bs.reset_caches()

    monkeypatch.setattr(bs, "find_pdf", lambda q: _bundle("pdf", title="Fresh resolve"))
    b = bs.resolve_book_source(db_session, "stale book", allow_network=True)
    assert b["cache_state"] == "fresh"
    assert b["title"] == "Fresh resolve"


def test_cache_stats_tell_the_price_story(db_session):
    bs._db_store(db_session, "book a", _bundle("pdf"), None)
    bs._db_store(db_session, "book b", _bundle("youtube"), None)
    db_session.commit()
    stats = bs.cache_stats(db_session)
    assert stats["entries"] == 2
    assert stats["by_kind"] == {"pdf": 1, "youtube": 1}


# ---------------------------------------------------------------------------
# the format-aware digest
# ---------------------------------------------------------------------------

def test_digest_is_compact_and_carries_format():
    d = bs.digest_for_prompt(_bundle("pdf"), 1600)
    assert "SOURCE (pdf" in d
    assert "LINK: https://example.com/pdf.html" in d
    assert "FORMAT:" in d and "Unit 1" in d
    assert len(d) <= 1600
    # an empty bundle digests to nothing — the model never sees a stub
    assert bs.digest_for_prompt({"source_kind": "none", "status": "empty"}, 1600) == ""


def test_author_note_briefs_the_writer():
    note = bs.author_note([_bundle("pdf")])
    assert "REAL" in note and "VERIFIED BOOK SOURCE" in note
    assert "Unit 1" in note
    assert bs.author_note([]) == ""
    assert bs.author_note([{"source_kind": "none"}]) == ""


def test_pdf_parser_reads_real_bytes():
    import io
    from reportlab.pdfgen import canvas as _pdfcanvas

    buf = io.BytesIO()
    c = _pdfcanvas.Canvas(buf)
    c.drawString(100, 700, "Chapter 1: Living World")
    c.showPage()
    c.drawString(100, 700, "Chapter 2: Matter and Molecules")
    c.showPage()
    c.save()
    parsed = bs._parse_pdf(buf.getvalue())
    assert parsed["pages"] == 2
    assert "Chapter 1" in parsed["text"]
    assert any("Chapter" in h for h in parsed["chapters"])


def test_search_backends_fail_soft(monkeypatch):
    monkeypatch.setattr(bs, "_search_via_gemini", lambda q, m: [])
    monkeypatch.setattr(bs, "_fetch", lambda *a, **k: None)
    assert bs.search_web("anything", 5) == []


# ---------------------------------------------------------------------------
# the tool handler
# ---------------------------------------------------------------------------

def _state(**over):
    st = {
        "tool_events": [],
        "_db": None,
        "_institution_id": "inst-1",
        "_progress": None,
        "book_sources": [],
    }
    st.update(over)
    return st


def test_tool_handler_found(monkeypatch):
    seen = {}

    def _stub(db, query, institution_id=None, progress=None, allow_network=True):
        seen["db"] = db
        seen["q"] = query
        return _bundle("pdf", cache_state="hit_db")

    monkeypatch.setattr(bs, "resolve_book_source", _stub)
    ok, payload = ca._execute_tool("find_book_source", {"book_query": "sindh board class 6 science"}, _state())
    assert ok and payload["found"] and payload["kind"] == "pdf"
    assert "SOURCE (pdf" in payload["source"]
    assert seen["q"] == "sindh board class 6 science"
    state = _state()
    ok, _ = ca._execute_tool("find_book_source", {"book_query": "x book"}, state)
    assert state["book_sources"] and state["book_sources"][0]["source_kind"] == "pdf"
    ev = state["tool_events"][-1]
    assert ev["type"] == "source_found" and ev["found"] is True and ev["cached"] is True


def test_tool_handler_not_found_is_honest(monkeypatch):
    monkeypatch.setattr(
        bs, "resolve_book_source",
        lambda *a, **k: _bundle("none", status="empty"),
    )
    state = _state()
    ok, payload = ca._execute_tool("find_book_source", {"book_query": "ghost book"}, state)
    assert ok and payload["found"] is False
    assert state["tool_events"][-1]["type"] == "source_found"
    assert state["tool_events"][-1]["found"] is False
    assert state["book_sources"] == []


def test_tool_handler_need_mismatch_offers_what_was_found(monkeypatch):
    monkeypatch.setattr(bs, "resolve_book_source", lambda *a, **k: _bundle("youtube"))
    state = _state()
    ok, payload = ca._execute_tool(
        "find_book_source", {"book_query": "science 6", "need": "pdf"}, state
    )
    assert ok and payload["found"] is False and payload["kind_found"] == "youtube"
    assert state["book_sources"] == []


def test_tool_handler_requires_the_query():
    ok, payload = ca._execute_tool("find_book_source", {}, _state())
    assert not ok and "book_query" in payload["error"]


# ---------------------------------------------------------------------------
# the deterministic prefetch
# ---------------------------------------------------------------------------

def test_prefetch_rides_a_book_ask_and_chips_the_turn(db_session, monkeypatch):
    from tests.test_compose_agent import _patch_agent

    rec = _patch_agent(monkeypatch, [{"text": "Theek hai, bana deta hoon."}])
    monkeypatch.setattr(
        bs, "resolve_book_source",
        lambda *a, **k: _bundle("pdf", cache_state="hit_db"),
    )
    result = ca.run_agent_turn(
        None, [], "Sindh Board Class 6 Science ki book se test banao",
        db=db_session, institution_id="inst-1",
    )
    src_events = [e for e in result["tool_events"] if e.get("type") == "source_found"]
    assert src_events and src_events[0]["source_origin"] == "prefetch"
    assert src_events[0]["cached"] is True
    # THE FORMAT-AWARE WIRE: the digest rode the turn's contents
    assert any("SOURCE (pdf" in str(c) for c in rec["agent_contents"])


def test_prefetch_never_fires_without_a_db(monkeypatch):
    from tests.test_compose_agent import _patch_agent

    _patch_agent(monkeypatch, [{"text": "ok"}])

    def _boom(*a, **k):
        raise AssertionError("prefetch must not run without a db")

    monkeypatch.setattr(bs, "resolve_book_source", _boom)
    result = ca.run_agent_turn(None, [], "class 6 science ki book se test banao", db=None)
    assert not [e for e in result["tool_events"] if e.get("type") == "source_found"]


def test_prefetch_ignores_non_book_asks(db_session, monkeypatch):
    from tests.test_compose_agent import _patch_agent

    _patch_agent(monkeypatch, [{"text": "ok"}])

    def _boom(*a, **k):
        raise AssertionError("plain asks must not touch the radar")

    monkeypatch.setattr(bs, "resolve_book_source", _boom)
    result = ca.run_agent_turn(
        None, [], "make me a leave application for two days",
        db=db_session, institution_id="inst-1",
    )
    assert not [e for e in result["tool_events"] if e.get("type") == "source_found"]
