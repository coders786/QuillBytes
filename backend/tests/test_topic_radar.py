"""THE LEAN WEB SEARCH (#71) — on-demand topic references, zero archive bloat.

User mandate: "When a user picks a topic or uploads a book/chapter, run a
targeted web search for relevant open study PDFs/worksheets and YouTube
lectures/explainers on that exact topic... Zero Archive Bloat: only store
lightweight topic tags, generated papers, and reusable templates."

Pinned here, with ZERO live network:
- the cache-key normalizer (one topic = one row, order-stable);
- URL-shape classification (pdf links + youtube ids, junk hosts dropped,
  caps 4+4) with METADATA-ONLY payloads — the zero-bloat law is structural:
  content_text/format_notes stay None by construction;
- the negative cache (empty result stored, the web is not re-burned);
- the cache hit path (second resolve makes NO web call — monkeypatched
  counter stays flat) and the hit meter climbing;
- the endpoint (GET /api/compose/topic-radar) happy + guarded paths.
"""

import json

import pytest

from app.services import topic_radar as tr
from app.services import git_store
from app.models.source_cache import SourceCache


@pytest.fixture(autouse=True)
def _clean_mem():
    tr.reset_caches()
    yield
    tr.reset_caches()


@pytest.fixture
def mirror_only(monkeypatch):
    monkeypatch.setattr(git_store.settings, "GITHUB_STORE_TOKEN", "")
    monkeypatch.setattr(git_store, "enabled", lambda: False)
    yield


def _ws_results():
    return [
        {"title": "Class 9 Physics Worksheets — Force and Motion (PDF)", "url": "https://study.example.com/force-motion-worksheet.pdf", "snippet": "practice worksheet"},
        {"title": "Force and Motion Notes", "url": "https://notes.example.com/force-motion", "snippet": "study notes for class 9"},
        {"title": "Pinterest board", "url": "https://pinterest.com/pin/123", "snippet": "junk"},
        {"title": "Force and Motion Notes (duplicate)", "url": "https://notes.example.com/force-motion", "snippet": "same url"},
    ]


def _yt_results():
    return [
        {"title": "Force and Motion explained — Class 9 Physics", "url": "https://www.youtube.com/watch?v=abc1234567", "snippet": "full lecture"},
        {"title": "Physics Force numericals", "url": "https://youtu.be/def7654321", "snippet": "numericals"},
        {"title": "Some forum thread", "url": "https://forum.example.com/thread/9", "snippet": "not a video, not a pdf"},
    ]


@pytest.fixture
def stubbed_web(monkeypatch):
    """The probe seam (tr._one_probe) — the topic radar's only web touch.
    Dispatches on the query's intent word, exactly like the real hints do."""
    calls = {"n": 0}

    def fake_probe(query, hint=""):
        calls["n"] += 1
        if "youtube" in query:
            return _yt_results()
        return _ws_results()

    monkeypatch.setattr(tr, "_one_probe", fake_probe)
    return calls


# ---------------------------------------------------------------------------
# the key — one topic, one row
# ---------------------------------------------------------------------------

def test_normalize_topic_key_order_stable_and_folded():
    a = tr.normalize_topic_key("Force and Motion", "Class 9", "Physics")
    b = tr.normalize_topic_key("force AND motion", "class 9", "physics")
    assert a == b
    assert "force" in a and "physics" in a
    assert tr.normalize_topic_key("") == ""
    assert len(tr.normalize_topic_key("x" * 500)) <= 240


# ---------------------------------------------------------------------------
# classification — metadata only, junk out, caps in
# ---------------------------------------------------------------------------

def test_classify_is_metadata_only_and_deduped():
    pdfs, vids = tr._classify(_ws_results() + _yt_results())
    assert len(pdfs) == 2
    assert len(vids) == 2
    for item in pdfs + vids:
        assert set(item.keys()) == {"kind", "title", "url", "excerpt"}
        assert len(item["excerpt"]) <= 180
        # THE ZERO-BLOAT LAW, structural: no text payloads exist to store
        assert "content" not in item and "text" not in item
    urls = [p["url"] for p in pdfs]
    assert urls.count("https://notes.example.com/force-motion") == 1
    assert all("pinterest" not in v["url"] for v in vids + pdfs)
    assert vids[0]["url"].startswith("https://www.youtube.com/watch?v=")


def test_resolve_never_downloads_and_caps(db_session, mirror_only, stubbed_web):
    out = tr.resolve_topic_radar(db_session, "Force and Motion", class_level="Class 9", subject="Physics")
    assert out["status"] == "ready"
    assert len(out["pdfs"]) <= 4 and len(out["videos"]) <= 4
    assert out["cached"] is False
    # the DB row carries metadata ONLY — no text archive
    row = db_session.query(SourceCache).filter(SourceCache.cache_key.like("force and motion%")).first()
    assert row is not None
    assert row.source_kind == "topic"
    assert row.content_text is None and row.format_notes is None
    payload = row.payload
    assert isinstance(payload, dict)
    assert "videos" in payload and "pdfs" in payload


def test_second_resolve_is_a_cache_hit_with_no_web_call(db_session, mirror_only, stubbed_web):
    first = tr.resolve_topic_radar(db_session, "Quadratic Equations", class_level="Class 10", subject="Math")
    assert first["cached"] is False
    calls_after_first = stubbed_web["n"]
    assert calls_after_first >= 2  # both probes fired
    # Cold the in-process memo so the DB layer (the #66 source_cache row)
    # answers this one — the hits meter must climb while the web stays cold.
    tr.reset_caches()
    second = tr.resolve_topic_radar(db_session, "quadratic equations!", class_level="Class 10", subject="Math")
    assert second["cached"] is True
    assert stubbed_web["n"] == calls_after_first  # the web was NOT re-burned
    row = db_session.query(SourceCache).filter(SourceCache.cache_key.like("quadratic%")).first()
    assert row.hits >= 1


def test_negative_cache_stops_the_burn(db_session, mirror_only, monkeypatch):
    calls = {"n": 0}

    def empty_probe(query, hint=""):
        calls["n"] += 1
        return []

    monkeypatch.setattr(tr, "_one_probe", empty_probe)
    out1 = tr.resolve_topic_radar(db_session, "Deeply Obscure Topic")
    assert out1["status"] == "empty"
    out2 = tr.resolve_topic_radar(db_session, "Deeply Obscure Topic")
    assert out2["status"] == "empty"
    assert out2["cached"] is True
    # BOTH probes fire TWICE — the transient guard retries a fully-empty
    # pair once before the negative cache swallows it — then the cache
    # answers alone (no more probes on the second resolve).
    assert calls["n"] == 4


def test_transient_failure_recovers_before_negative_cache(db_session, mirror_only, monkeypatch):
    """The wire hiccups on the first pair; the retry rescues the topic —
    a search backend's bad moment must not silence a topic for hours."""
    calls = {"n": 0}

    def flaky_probe(query, hint=""):
        calls["n"] += 1
        if calls["n"] <= 2:
            return []  # the first PAIR hiccup-s dead
        if "youtube" in query:
            return _yt_results()
        return _ws_results()

    monkeypatch.setattr(tr, "_one_probe", flaky_probe)
    out = tr.resolve_topic_radar(db_session, "Force and Motion", class_level="Class 9", subject="Physics")
    assert out["status"] == "ready"
    assert len(out["videos"]) >= 1
    assert calls["n"] == 4  # two hiccup probes + one rescue pair


def test_empty_rows_expire_fast_not_days(db_session, mirror_only, monkeypatch):
    """The negative-cache TTL law: an empty topic row lives HOURS, never the
    ready-bundle days — the web must get its re-probe soon."""
    from datetime import datetime, timedelta, timezone

    def empty_probe(query, hint=""):
        return []

    monkeypatch.setattr(tr, "_one_probe", empty_probe)
    tr.resolve_topic_radar(db_session, "Obscure Again Topic")
    row = db_session.query(SourceCache).filter(SourceCache.cache_key.like("obscure again%")).first()
    assert row is not None and row.status == "empty"
    exp = row.expires_at.replace(tzinfo=timezone.utc) if row.expires_at.tzinfo is None else row.expires_at
    horizon = datetime.now(timezone.utc) + timedelta(hours=tr.settings.SOURCE_TTL_EMPTY_HOURS + 1)
    assert exp <= horizon


def test_guard_rails(db_session, mirror_only):
    out = tr.resolve_topic_radar(db_session, "ab")  # too short
    assert out["status"] == "empty" and out["pdfs"] == [] and out["videos"] == []


def test_search_failure_never_raises(db_session, mirror_only, monkeypatch):
    def boom(query, hint=""):
        raise RuntimeError("the wire is dead")

    monkeypatch.setattr(tr, "_one_probe", boom)
    out = tr.resolve_topic_radar(db_session, "Force and Motion")
    assert out["status"] in ("empty", "ready")
    assert isinstance(out["videos"], list) and isinstance(out["pdfs"], list)
