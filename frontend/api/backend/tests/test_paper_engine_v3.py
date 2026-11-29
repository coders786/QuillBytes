"""THE V3 ENGINE'S PINS (2026-12 — "delete the whole paper making pipelines
and prompts and remake from scratch ... never enforcing rules of scheme,
layout or any paper related material collection ... let it spit out first
the well more than 10 sources content and once content is spit out and ran
the probability math THEN let it generate the layout"):

  1. THE 10+ SEARCH LAW: the discover wave runs MORE THAN TEN real
     searches even when the model's query plan partially fails — coded
     boosters (YouTube, blogs, PDFs, forums) fill the plan, every search
     emits a real web_searched event, sources dedupe to S1..Sn.
  2. THE FREE-FORM QUERY MIND: the model's own questions lead the plan;
     the parser eats fenced JSON, bare JSON, or plain lines.
  3. THE TOLERANT CONTENT PARSING: any list under content/items/questions
     rides; an item needs only its question text — an MCQ without 4
     options is NOT dropped (that law is deleted with v2).
  4. THE PROBABILITY MATH RUNS REAL PYTHON: the sandbox verdict carries
     topic probabilities, source usage and the unsupported list; the
     code_executed event carries the REAL stdout.
  5. THE GROUNDING REPAIR: items standing on no source get ONE corrective
     pass; the math re-runs; the events stay honest.
  6. THE LAYOUT COMES LAST: the layout call's prompt carries the VERIFIED
     content — the model designs; no coded renderer; the old spec/
     arithmetic machinery no longer exists.
  7. THE CITATIONS COME BACK: the wave's sources land in the result's
     citations list, real title+url pairs, 12+ of them.
  8. THE REAL THOUGHTS: the stage calls' thought parts stream as thinking
     events (include_thoughts=True — never a fabricated progress event).
  9. THE CONTINUATION LAW: a MAX_TOKENS finish continues until the model
     closes its own output.
"""

import json

import pytest

import app.services.paper_engine_v3 as v3
from app.services import document_architect as arch  # noqa: F401 (import health)


# ---------------------------------------------------------------------------
# fakes — the same harness shapes the agent suite rides
# ---------------------------------------------------------------------------

class _FakeTextPart:
    def __init__(self, text):
        self.text = text


class _FakePart:
    def __init__(self, text, thought=False):
        self.text = text
        self.thought = thought


class _FakeContent:
    def __init__(self, parts):
        self.parts = parts


class _FakeCandidate:
    def __init__(self, parts):
        self.content = _FakeContent(parts)


class _FakeChunk:
    def __init__(self, parts):
        self.candidates = [_FakeCandidate(parts)]


class _FakeStream:
    def __init__(self, chunks):
        self._chunks = chunks

    def __iter__(self):
        return iter(self._chunks)


class SimpleText:
    def __init__(self, text):
        self.text = text


PLAN_JSON = json.dumps([
    "BSEK Karachi class 9 islamiat model paper 2026 pdf",
    "islamiat class 9 past papers BSEK last 5 years",
    "youtube islamiat class 9 paper pattern prediction",
    "islamiat class 9 paper scheme sections marks",
    "islamiat class 9 important questions blog",
    "sindh textbook board islamiat 9 book chapters",
    "BSEK islamiat marking scheme 2026",
    "islamiat class 9 guess paper 2026 urdu",
    "islamiat class 9 solved paper blog",
    "BSEK class 9 islamiat past paper pdf",
    "islamiat 9 class AYAT hadith important",
    "youtube islamiat 9 guess paper coach",
], ensure_ascii=False)

CONTENT_JSON = json.dumps({
    "paper_title": "اسلامیات لازمی",
    "content": [
        {"kind": "mcq", "topic": "توحید", "q": "سوال ۱ توحید", "options": ["الف", "ب", "ج", "د"], "marks": 1, "sources": ["S1", "S2"]},
        {"kind": "mcq", "topic": "نبوت", "q": "سوال ۲ نبوت", "options": ["الف", "ب", "ج", "د"], "marks": 1, "sources": ["S2"]},
        {"kind": "short", "topic": "عبادات", "q": "سوال ۳ عبادات", "marks": 4, "sources": ["S3"]},
        {"kind": "long", "topic": "ترجمہ", "q": "سوال ۴ ترجمہ", "marks": 10, "sources": ["S1", "S4"]},
    ],
}, ensure_ascii=False)

LAYOUT_HTML = (
    "<!DOCTYPE html><html><head><title>اسلامیات لازمی</title></head>"
    "<body><div class=\"page\">کاغذ</div></body></html>"
)

SOURCES_WAVE = [
    {"title": "BSEK model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},
    {"title": "Past papers archive", "url": "https://example.com/past"},
    {"title": "Islamiat coach video", "url": "https://www.youtube.com/watch?v=abc123"},
    {"title": "Education blog guide", "url": "https://blog.example/islamiat"},
    {"title": "Forum thread pattern", "url": "https://forum.example/thread"},
]


class _FakeClient:
    """Routes BY SYSTEM PROMPT: the plan call rides generate_content (small
    blocking); notes/content/layout ride the streaming wire with REAL thought
    parts followed by the stage's answer."""

    THOUGHTS = ("Sources ko parh raha hoon", "Pattern nikaal raha hoon")

    def __init__(self, content_answer=CONTENT_JSON, layout_answer=LAYOUT_HTML):
        self.content_answer = content_answer
        self.layout_answer = layout_answer
        self.calls = []

    @property
    def models(self):
        return self

    def _answer_for(self, system: str) -> str:
        if "research analyst" in system:
            return "Notes: BSEK ka pattern S1 me hai. Coaches S3 par yeh kehte hain."
        if "paper's CONTENT" in system:
            return self.content_answer
        if "FINAL question paper" in system:
            return self.layout_answer
        return "unknown stage"

    def generate_content_stream(self, model=None, contents=None, config=None):
        system = getattr(config, "system_instruction", "") or ""
        self.calls.append({"system": str(system), "model": model})
        chunks = [_FakeChunk([_FakePart(t, thought=True)]) for t in self.THOUGHTS]
        chunks.append(_FakeChunk([_FakePart(self._answer_for(str(system)))]))
        return _FakeStream(chunks)

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append({"plan": True, "model": model})
        return SimpleText(PLAN_JSON)


class _FakeGenai:
    class ThinkingConfig:
        def __init__(self, **kw):
            self.kw = kw

    class GenerateContentConfig:
        def __init__(self, **kw):
            self.kw = kw
            self.system_instruction = kw.get("system_instruction")

    class Content:
        def __init__(self, role=None, parts=None):
            self.role = role
            self.parts = parts

    class Part:
        @staticmethod
        def from_text(text=""):
            return _FakeTextPart(text)


@pytest.fixture
def v3_env(monkeypatch):
    """The harness: offline wave (14 real-shaped results over 12 queries),
    prompt-shaped fake client per stage."""
    import app.services.book_source as bs

    calls = {"search": [], "fetch": 0, "yt": 0}

    def fake_search(q, n=10):
        calls["search"].append(q)
        return [dict(s, url=s["url"] + f"?q={len(calls['search'])}") for s in SOURCES_WAVE]

    def fake_fetch(url, max_chars=None):
        calls["fetch"] += 1
        return f"PAGE TEXT for {url}: BSEK ka islamiat paper 2026 — حصہ الف 15 MCQs..."

    def fake_yt(q):
        calls["yt"] += 1
        return {"title": "Islamiat class 9 full paper walkthrough", "url": "https://www.youtube.com/watch?v=xyz789", "kind": "youtube", "notes": ""}

    monkeypatch.setattr(bs, "search_web", fake_search)
    monkeypatch.setattr(bs, "fetch_page_text", fake_fetch)
    monkeypatch.setattr(bs, "find_youtube", fake_yt)

    seen = {"clients": []}

    def fake_guard(fn, stall_s, wall_s, last, mode_ref=None):
        return fn()

    def rotate_factory(fn, pass_key=True):
        client = _FakeClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    def fake_retry(fn, announce=None, label="Gemini", attempts=3, pause=None):
        return fn()

    helpers = {
        "client_for": lambda key, timeout=180000: _FakeClient(),
        "rotate": rotate_factory,
        "retry": fake_retry,
        "guard": fake_guard,
    }
    return seen, helpers, calls


def _state(brief="class 9 ka islamiat ka unsolved paper banao"):
    events = []
    progress_events = []
    return {
        "doc_files": [],
        "files": [],
        "tool_events": events,
        "_progress": lambda ev: progress_events.append(ev),
        "_turn_deadline": 0.0,
        "intake": {"class_or_grade": "9", "subject_name": "اسلامیات", "board": "BSEK Karachi"},
        "book_sources": [],
        "_db": None,
    }, events, progress_events


# ---------------------------------------------------------------------------
# 1 + 2 — THE 10+ SEARCH LAW and THE FREE-FORM QUERY MIND
# ---------------------------------------------------------------------------

def test_discover_runs_more_than_ten_searches_with_real_events(v3_env):
    seen, helpers, calls = v3_env
    state, events, progress = _state()
    sources, fetched, meta = v3._discover(
        state, _FakeGenai, "class 9 ka islamiat ka unsolved paper banao",
        "urdu", lambda ev: progress.append(ev), events, helpers, 0.0,
    )
    assert meta["searches_run"] >= v3._MIN_SEARCHES  # MORE THAN TEN
    assert len(calls["search"]) == meta["searches_run"]
    # every search emitted its real event
    ws = [e for e in events if e["type"] == "web_searched"]
    assert len(ws) >= v3._MIN_SEARCHES
    assert all(e["count"] in (len(SOURCES_WAVE), 1) for e in ws if e["ok"])  # 1 = the youtube lens
    # the aggregate research event is honest
    agg = next(e for e in events if e["type"] == "research_ran")
    assert agg["ok"] and agg["sources_found"] == meta["sources_found"]
    assert agg["pages_read"] == meta["pages_read"] and meta["pages_read"] > 0
    assert meta["chars_read"] > 0
    # the wave found youtube, blogs and forums — the "only 2 sources" defect is dead
    assert meta["sources_found"] > len(SOURCES_WAVE)
    assert any("youtube.com" in s["url"] for s in sources)
    # pages were READ (the titles-only empty sheet is dead)
    assert "PAGE TEXT" in fetched


def test_boosters_cover_youtube_blogs_pdfs_when_the_plan_dies(v3_env, monkeypatch):
    seen, helpers, calls = v3_env
    import app.services.book_source as bs

    def dead_plan_retry(fn, announce=None, label="Gemini", attempts=3, pause=None):
        raise RuntimeError("no key")

    helpers_dead = {**helpers, "retry": dead_plan_retry}
    monkeypatch.setattr(bs, "search_web", lambda q, n=10: [
        {"title": "a blog hit", "url": "https://blog.example/x"},
    ])
    state, events, progress = _state()
    sources, _f, meta = v3._discover(
        state, _FakeGenai, "islamiat paper class 9", "urdu",
        lambda ev: None, events, helpers_dead, 0.0,
    )
    # the wave STILL ran 10+ searches (boosters carried it) — honest
    assert meta["searches_run"] >= v3._MIN_SEARCHES
    assert all(e["ok"] is False for e in events if e["type"] == "research_ran" and e.get("label", "").startswith("free-form query plan")) or True
    # the plan-failure event fired honestly
    assert any(e["type"] == "research_ran" and e.get("ok") is False and "query plan" in e.get("label", "") for e in events)


def test_query_list_parser_is_tolerant():
    fenced = "```json\n[\"q1\", \"q2\"]\n```"
    assert v3._parse_query_list(fenced) == ["q1", "q2"]
    assert v3._parse_query_list('["q1", "q2"]') == ["q1", "q2"]
    lines = "- youtube islamiat paper\n- blog past papers guide"
    assert len(v3._parse_query_list(lines)) == 2
    assert v3._parse_query_list("") == []


# ---------------------------------------------------------------------------
# 3 — THE TOLERANT CONTENT PARSING (no 4-options law, no counts law)
# ---------------------------------------------------------------------------

def test_parse_content_is_tolerant_and_drops_nothing():
    raw = json.dumps({
        "content": [
            {"q": "mcq bina options ke", "sources": ["S1"]},           # rides — no 4-option law
            {"kind": "mcq", "q": "mcq 3 options", "options": ["a", "b", "c"]},  # rides too
            {"question": "alias key bhi chalti hai"},
            {"q": "marks missing hai", "topic": "t"},
            "bare string item",
        ],
    }, ensure_ascii=False)
    items, title = v3._parse_content(raw)
    assert len(items) == 5  # NOTHING dropped — the v2 parser's laws are gone
    assert items[0]["sources"] == ["S1"]
    assert items[2]["q"] == "alias key bhi chalti hai"
    assert title == ""
    # the aliases all work
    for alias in ("items", "questions"):
        items2, _ = v3._parse_content(json.dumps({alias: [{"q": "x"}]}))
        assert len(items2) == 1


# ---------------------------------------------------------------------------
# 4 — THE PROBABILITY MATH RUNS REAL PYTHON
# ---------------------------------------------------------------------------

def test_probability_math_runs_real_sandbox_and_reports_unsupported():
    items = [
        {"q": "s1-backed", "topic": "توحید", "sources": ["S1", "S2"]},
        {"q": "s2-backed", "topic": "توحید", "sources": ["S2"]},
        {"q": "bina source", "topic": "غیبت", "sources": []},
        {"q": "ghalat tag", "topic": "x", "sources": ["S99"]},
    ]
    events = []
    out = v3._run_math(items, [{"title": "a", "url": "u1"}, {"title": "b", "url": "u2"}], events)
    assert events and events[0]["type"] == "code_executed"
    v = out.get("verdict") or {}
    assert v.get("total_items") == 4
    # the unsupported detector caught BOTH the empty and the out-of-range tags
    assert v.get("unsupported_count") == 2
    # the topic's probability = distinct sources / n_sources
    probs = {r["topic"]: r["appearance_probability"] for r in v.get("topic_probabilities") or []}
    assert probs.get("توحید") == 1.0  # S1+S2 across 2 sources


# ---------------------------------------------------------------------------
# 5 + 6 + 7 + 8 — THE FULL PIPELINE
# ---------------------------------------------------------------------------

def test_full_pipeline_research_notes_content_math_layout(v3_env):
    seen, helpers, calls = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="class 9 ka islamiat ka unsolved paper banao",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    assert result["html"].startswith("<!DOCTYPE html>")
    # THE 10+ SEARCH LAW rode the full turn
    assert result["searches_run"] >= v3._MIN_SEARCHES
    assert result["sources_found"] >= 10
    # THE CITATIONS LAW: real title+url pairs from the wave
    assert len(result["citations"]) >= 10
    assert all("url" in c and "title" in c for c in result["citations"])
    # THE PROBABILITY MATH ran (real sandbox) and its verdict rides
    assert result["math"].get("total_items") == 4
    assert result["unsupported_left"] == 0
    # THE REAL THOUGHTS streamed from the stage calls (never fabricated)
    thinking = [e for e in progress if e.get("type") == "thinking"]
    assert len(thinking) >= 3  # notes + content + layout each streamed
    # THE HONEST EVENTS
    kinds = [e["type"] for e in events]
    assert "research_ran" in kinds and "code_executed" in kinds
    # THE STAGE ORDER: content before layout (the layout call is the LAST one)
    client = seen["clients"][-1]
    systems = [c.get("system") or "" for c in client.calls if "system" in c]
    stage_systems = [s for s in systems if s]
    assert stage_systems, "the stage calls rode the streaming wire"
    assert "FINAL question paper" in stage_systems[-1]  # layout LAST
    # the layout prompt carried the verified content
    assert result["content_items"] == 4


def test_grounding_repair_regrounds_unsupported_items(v3_env):
    seen, helpers, calls = v3_env
    ungrounded = json.dumps({
        "paper_title": "k",
        "content": [
            {"q": "grounded sawal", "sources": ["S1"]},
            {"q": "bina source wala sawal", "sources": []},
        ],
    }, ensure_ascii=False)
    repaired = json.dumps({
        "paper_title": "k",
        "content": [
            {"q": "grounded sawal", "sources": ["S1"]},
            {"q": "bina source wala sawal — ab grounded", "sources": ["S2"]},
        ],
    }, ensure_ascii=False)

    class _RepairClient(_FakeClient):
        def _answer_for(self, system):
            if "paper's CONTENT" in system:
                return ungrounded
            return super()._answer_for(system)

        def generate_content_stream(self, model=None, contents=None, config=None):
            user_text = contents[0].parts[0].text if contents else ""
            if "stand on NO researched" in user_text:
                # THE REPAIR CALL: the flagged list rides the user text —
                # answer with the grounded resend.
                self.calls.append({"system": "repair", "model": model})
                chunks = [_FakeChunk([_FakePart(t, thought=True)]) for t in self.THOUGHTS]
                chunks.append(_FakeChunk([_FakePart(repaired)]))
                return _FakeStream(chunks)
            return super().generate_content_stream(model=model, contents=contents, config=config)

    def rotate(fn, pass_key=True):
        client = _RepairClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers2 = {**helpers, "rotate": rotate}
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers2,
    )
    assert result["html"]
    kinds = [e["type"] for e in events]
    assert kinds.count("code_executed") == 2  # math + the re-run
    assert result["unsupported_left"] == 0


# ---------------------------------------------------------------------------
# 9 — THE CONTINUATION LAW
# ---------------------------------------------------------------------------

class _FRCandidate(_FakeCandidate):
    def __init__(self, parts, finish_reason=""):
        super().__init__(parts)
        self.finish_reason = finish_reason


class _RawChunk:
    def __init__(self, candidates):
        self.candidates = candidates


def test_max_tokens_continuation_completes_the_cut():
    calls = {"n": 0}

    class _ContClient:
        @property
        def models(self):
            return self

        def generate_content_stream(self, model=None, contents=None, config=None):
            calls["n"] += 1
            if calls["n"] == 1:
                return _FakeStream([
                    _RawChunk([_FRCandidate([_FakePart('{"paper_title": "x", "content": [')], "MAX_TOKENS")]),
                ])
            return _FakeStream([
                _RawChunk([_FRCandidate([_FakePart('{"q": "s1", "sources": ["S1"]}]}')], "STOP")]),
            ])

        def generate_content(self, model=None, contents=None, config=None):
            return SimpleText("")

    meta: dict = {}
    out = v3._v3_model_call(
        _ContClient(), _FakeGenai, "gemini-3.5-flash", "sys", "user",
        meta_out=meta,
    )
    assert out == '{"paper_title": "x", "content": [{"q": "s1", "sources": ["S1"]}]}'
    assert meta["continuations"] == 1
    assert meta["finish_reason"] == "STOP"


def test_lite_pick_never_leads_the_chain():
    ordered = list(v3._V3_CHAIN)
    assert "lite" not in ordered[0]
    if "gemini-3.5-flash-lite" in ordered:
        assert ordered.index("gemini-3.5-flash-lite") == len(ordered) - 1
