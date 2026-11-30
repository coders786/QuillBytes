"""THE V3.1 ENGINE'S PINS (2026-12 — "use web search in one single and same
as paper generating request so no 429 error"):

  1. THE SINGLE-REQUEST LAW: the engine's FIRST call carries the NATIVE
     google_search tool — the research happens INSIDE the same request
     that writes the content. NO separate search calls ride the turn
     (book_source.search_web is never touched by this engine).
  2. THE HONEST GROUNDING EVENTS: the searches and sources come from the
     wire's OWN grounding metadata (web_search_queries + grounding_chunks)
     — real queries, real titles, real URLs, mode="grounding".
  3. THE NOTES→CONTENT SPLIT: the reply's notes prose and the trailing
     '=== CONTENT ===' JSON separate cleanly; the tolerant parser eats
     any list under content/items/questions and drops NOTHING.
  4. THE PROBABILITY MATH RUNS REAL PYTHON: the sandbox verdict carries
     topic probabilities, source usage and the unsupported list.
  5. THE GROUNDING REPAIR: items standing on no source get ONE corrective
     pass; the math re-runs; the events stay honest.
  6. THE LAYOUT COMES LAST: the layout call's prompt carries the VERIFIED
     content — the model designs; no coded renderer; no imposed scheme.
  7. THE CITATIONS COME BACK: the grounded sources land in the result's
     citations list, real title+url pairs.
  8. THE CONTINUATION LAW: a MAX_TOKENS finish continues until the model
     closes its own output.
  9. THE STRONG-FIRST CHAIN: lite never leads.
"""

import json

import pytest

import app.services.paper_engine_v3 as v3
from app.services import document_architect as arch  # noqa: F401 (import health)


# ---------------------------------------------------------------------------
# fakes — the grounded wire's real shapes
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


class _FakeWeb:
    def __init__(self, uri, title):
        self.uri = uri
        self.title = title


class _FakeChunkRef:
    def __init__(self, uri, title):
        self.web = _FakeWeb(uri, title)
        self.grounding_web = self.web


class _FakeGmeta:
    def __init__(self, queries, chunks):
        self.web_search_queries = queries
        self.grounding_chunks = chunks


class _FakeCandidate:
    def __init__(self, parts, gmeta=None):
        self.content = _FakeContent(parts)
        if gmeta is not None:
            self.grounding_metadata = gmeta


class _FakeChunk:
    def __init__(self, parts, gmeta=None):
        self.candidates = [_FakeCandidate(parts, gmeta)]


class _FakeStream:
    def __init__(self, chunks):
        self._chunks = chunks

    def __iter__(self):
        return iter(self._chunks)


class SimpleText:
    def __init__(self, text):
        self.text = text


GROUND_QUERIES = [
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
    "islamiat 9 AYAT hadith important questions",
    "youtube islamiat 9 guess paper coach",
]

GROUND_CHUNKS = [
    {"title": "BSEK model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},
    {"title": "Past papers archive", "url": "https://example.com/past"},
    {"title": "Islamiat coach video", "url": "https://www.youtube.com/watch?v=abc123"},
    {"title": "Education blog guide", "url": "https://blog.example/islamiat"},
    {"title": "Forum thread pattern", "url": "https://forum.example/thread"},
    {"title": "Guess paper 2026", "url": "https://guess.example/2026"},
    {"title": "Marking scheme pdf", "url": "https://bsek.edu.pk/marking.pdf"},
    {"title": "STBB chapters", "url": "https://stbb.example/chapters"},
    {"title": "Urdu medium solved", "url": "https://urdu.example/solved"},
    {"title": "Coach prediction blog", "url": "https://coach.example/blog"},
    {"title": "Solved paper walkthrough", "url": "https://www.youtube.com/watch?v=walk"},
    {"title": "Pattern discussion thread", "url": "https://forum.example/pattern"},
]

CONTENT_JSON = json.dumps({
    "paper_title": "اسلامیات لازمی",
    "content": [
        {"kind": "mcq", "topic": "توحید", "q": "سوال ۱ توحید", "options": ["الف", "ب", "ج", "د"], "marks": 1, "sources": ["S1", "S2"]},
        {"kind": "mcq", "topic": "نبوت", "q": "سوال ۲ نبوت", "options": ["الف", "ب", "ج", "د"], "marks": 1, "sources": ["S2"]},
        {"kind": "short", "topic": "عبادات", "q": "سوال ۳ عبادات", "marks": 4, "sources": ["S3"]},
        {"kind": "long", "topic": "ترجمہ", "q": "سوال ۴ ترجمہ", "marks": 10, "sources": ["S1", "S4"]},
    ],
}, ensure_ascii=False)

GROUNDED_REPLY = (
    "=== RESEARCH NOTES ===\n"
    "BSEK ka pattern S1 me hai (15 MCQs, 30 short, 30 long). Coaches S3 "
    "par yeh kehte hain: past 5 saal ke topics dohraye gaye. Blog S4 ka "
    "kehna:ترجمہ اور حدیث کے سوال ہر سال آتے ہیں.\n"
    "=== CONTENT ===\n"
    + CONTENT_JSON
)

LAYOUT_HTML = (
    "<!DOCTYPE html><html><head><title>اسلامیات لازمی</title></head>"
    "<body><div class=\"page\">کاغذ</div></body></html>"
)


class _FakeClient:
    """The grounded wire: ONE streaming call carries the google_search tool,
    real thought parts, grounding metadata on the last chunk, then the
    notes+content reply. The layout call carries NO tools."""

    THOUGHTS = ("Sources ko talash raha hoon", "Pattern nikaal raha hoon")

    def __init__(self, grounded_answer=GROUNDED_REPLY, layout_answer=LAYOUT_HTML):
        self.grounded_answer = grounded_answer
        self.layout_answer = layout_answer
        self.calls = []

    @property
    def models(self):
        return self

    def _gmeta(self):
        return _FakeGmeta(
            list(GROUND_QUERIES),
            [_FakeChunkRef(c["url"], c["title"]) for c in GROUND_CHUNKS],
        )

    def generate_content_stream(self, model=None, contents=None, config=None):
        system = str(getattr(config, "system_instruction", "") or "")
        has_tools = bool(getattr(config, "kw", {}).get("tools"))
        user = ""
        try:
            user = str(contents[0].parts[0].text or "")
        except Exception:  # noqa: BLE001
            pass
        self.calls.append({"system": system, "model": model, "tools": has_tools, "user": user})
        chunks = [_FakeChunk([_FakePart(t, thought=True)]) for t in self.THOUGHTS]
        if "google_search tool riding this very request" in system:
            chunks.append(_FakeChunk([_FakePart(self.grounded_answer)], gmeta=self._gmeta()))
        else:
            chunks.append(_FakeChunk([_FakePart(self.layout_answer)]))
        return _FakeStream(chunks)

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append({"blocking": True, "model": model})
        return SimpleText("")


class _FakeGenai:
    class ThinkingConfig:
        def __init__(self, **kw):
            self.kw = kw

    class GenerateContentConfig:
        def __init__(self, **kw):
            self.kw = kw
            self.system_instruction = kw.get("system_instruction")
            self.tools = kw.get("tools")

    class Content:
        def __init__(self, role=None, parts=None):
            self.role = role
            self.parts = parts

    class Part:
        @staticmethod
        def from_text(text=""):
            return _FakeTextPart(text)

    class Tool:
        def __init__(self, **kw):
            self.kw = kw

    class GoogleSearch:
        def __init__(self, **kw):
            self.kw = kw


@pytest.fixture
def v3_env(monkeypatch):
    """The harness: NO search_web anywhere (the engine must never call it),
    prompt-shaped fake client per stage."""
    import app.services.book_source as bs

    def forbidden_search(*a, **k):  # the single-request law's witness
        raise AssertionError("search_web must NEVER ride the v3.1 turn")

    monkeypatch.setattr(bs, "search_web", forbidden_search)
    monkeypatch.setattr(bs, "find_youtube", forbidden_search)
    monkeypatch.setattr(bs, "fetch_page_text", forbidden_search)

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
    return seen, helpers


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
# 1 + 2 — THE SINGLE-REQUEST LAW and THE HONEST GROUNDING EVENTS
# ---------------------------------------------------------------------------

def test_one_grounded_request_carries_the_search_tool(v3_env):
    seen, helpers = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="class 9 ka islamiat ka unsolved paper banao",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    all_calls = [c for cl in seen["clients"] for c in cl.calls if "system" in c]
    # the FIRST streamed call is the grounded research+content call
    assert "google_search tool riding this very request" in all_calls[0]["system"]
    # it carries the NATIVE google_search tool — the research rides INSIDE
    assert all_calls[0]["tools"] is True
    # the LAST call is the layout — it carries NO tools (one request, one quota)
    assert "FINAL question paper" in all_calls[-1]["system"]
    assert all_calls[-1]["tools"] is False
    # exactly TWO streaming calls total: grounded research+content, layout
    assert len(all_calls) == 2


def test_grounding_events_carry_the_wires_real_numbers(v3_env):
    seen, helpers = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers,
    )
    agg = next(e for e in events if e["type"] == "research_ran")
    # the searches + sources are the WIRE'S OWN numbers, not inventions
    assert agg["mode"] == "grounding"
    assert agg["ok"] is True
    assert agg["searches_run"] == len(GROUND_QUERIES)
    assert agg["sources_found"] == len(GROUND_CHUNKS)
    assert agg["pages_read"] == len(GROUND_CHUNKS)
    assert agg["queries"][:3] == GROUND_QUERIES[:3]
    # the aggregate event carries the real grounded sources for the bar
    ws = next(e for e in events if e["type"] == "web_searched")
    assert ws["ok"] and len(ws["results"]) >= 10
    assert any("youtube.com" in r["url"] for r in ws["results"])
    # the result dict echoes the same honest numbers
    assert result["searches_run"] == len(GROUND_QUERIES)
    assert result["sources_found"] == len(GROUND_CHUNKS)


# ---------------------------------------------------------------------------
# 3 — THE NOTES→CONTENT SPLIT and THE TOLERANT PARSING
# ---------------------------------------------------------------------------

def test_split_notes_and_content_separates_the_reply():
    notes, json_text = v3._split_notes_and_content(GROUNDED_REPLY)
    assert "RESEARCH NOTES" in notes
    assert "=== CONTENT ===" not in notes
    items, title = v3._parse_content(json_text)
    assert len(items) == 4
    assert title == "اسلامیات لازمی"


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
    assert v.get("unsupported_count") == 2
    probs = {r["topic"]: r["appearance_probability"] for r in v.get("topic_probabilities") or []}
    assert probs.get("توحید") == 1.0  # S1+S2 across 2 sources


# ---------------------------------------------------------------------------
# 5 + 6 + 7 — THE FULL PIPELINE (grounded content -> math -> layout)
# ---------------------------------------------------------------------------

def test_full_pipeline_grounded_content_math_layout(v3_env):
    seen, helpers = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="class 9 ka islamiat ka unsolved paper banao",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    assert result["html"].startswith("<!DOCTYPE html>")
    # THE SINGLE-REQUEST LAW: one request, no search calls anywhere
    assert result["searches_run"] >= v3._MIN_SEARCHES
    # THE CITATIONS LAW: real title+url pairs from the grounding metadata
    assert len(result["citations"]) >= 10
    assert all("url" in c and "title" in c for c in result["citations"])
    # THE PROBABILITY MATH ran (real sandbox) and its verdict rides
    assert result["math"].get("total_items") == 4
    assert result["unsupported_left"] == 0
    # THE REAL THOUGHTS streamed from the stage calls (never fabricated)
    thinking = [e for e in progress if e.get("type") == "thinking"]
    assert len(thinking) >= 2  # grounded + layout each streamed
    # THE HONEST EVENTS
    kinds = [e["type"] for e in events]
    assert "research_ran" in kinds and "code_executed" in kinds
    # THE STAGE ORDER: content before layout (the layout call is the LAST one)
    all_calls = [c for cl in seen["clients"] for c in cl.calls if "system" in c]
    assert "FINAL question paper" in all_calls[-1]["system"]
    assert result["content_items"] == 4
    # the notes ride back for the reply's honesty
    assert "BSEK ka pattern" in result["notes"]


def test_grounding_repair_regrounds_unsupported_items(v3_env):
    seen, helpers = v3_env
    ungrounded = (
        "=== RESEARCH NOTES ===\nkuch notes.\n=== CONTENT ===\n"
        + json.dumps({
            "paper_title": "k",
            "content": [
                {"q": "grounded sawal", "sources": ["S1"]},
                {"q": "bina source wala sawal", "sources": []},
            ],
        }, ensure_ascii=False)
    )
    repaired = (
        "=== CONTENT ===\n"
        + json.dumps({
            "paper_title": "k",
            "content": [
                {"q": "grounded sawal", "sources": ["S1"]},
                {"q": "bina source wala sawal — ab grounded", "sources": ["S2"]},
            ],
        }, ensure_ascii=False)
    )

    repair_flag = {"seen": False}

    class _RepairClient(_FakeClient):
        def __init__(self):
            super().__init__(grounded_answer=ungrounded)

        def generate_content_stream(self, model=None, contents=None, config=None):
            user_text = contents[0].parts[0].text if contents else ""
            if "stand on NO researched" in user_text:
                repair_flag["seen"] = True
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
    assert repair_flag["seen"]
    kinds = [e["type"] for e in events]
    assert kinds.count("code_executed") == 2  # math + the re-run
    assert result["unsupported_left"] == 0


def test_no_parseable_content_fails_honestly(v3_env):
    seen, helpers = v3_env

    class _DeadClient(_FakeClient):
        def __init__(self):
            super().__init__(grounded_answer="sirf baatein, koi JSON nahi")

    def rotate(fn, pass_key=True):
        client = _DeadClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers2 = {**helpers, "rotate": rotate}
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers2,
    )
    assert result["html"] is None
    assert "no usable content items" in (result.get("reason") or "")


# ---------------------------------------------------------------------------
# 8 — THE CONTINUATION LAW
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


def test_gmeta_harvests_across_chunks_and_hops():
    out: dict = {"queries": [], "chunks": [], "seen": set()}
    v3._absorb_gmeta(
        _FakeGmeta(["q1", "q2"], [_FakeChunkRef("https://a", "A"), _FakeChunkRef("https://b", "B")]),
        out,
    )
    v3._absorb_gmeta(
        _FakeGmeta(["q2", "q3"], [_FakeChunkRef("https://a", "A dup"), _FakeChunkRef("https://c", "C")]),
        out,
    )
    assert out["queries"] == ["q1", "q2", "q3"]  # union, order kept, no dupes
    assert [c["url"] for c in out["chunks"]] == ["https://a", "https://b", "https://c"]


# ---------------------------------------------------------------------------
# 9 — THE STRONG-FIRST CHAIN
# ---------------------------------------------------------------------------

def test_quota_evidence_chain_leads_with_lite():
    """THE QUOTA-EVIDENCE LAW (2026-12, the teacher's own quota page): the
    lite brain is the ONLY engine with real free-tier headroom (15 RPM /
    250K TPM / 500 RPD) — the chain LEADS with it. The old 'lite never
    leads' doctrine opened every ride with three guaranteed 429s on the
    zero-allocation engines (3.5/3.7/3.8-flash) and is dead; the ledger
    reorder still moves any engine the wire just closed to the BACK."""
    ordered = list(v3._V3_CHAIN)
    assert ordered[0] == "gemini-3.5-flash-lite"
    assert "gemini-3.5-flash" not in ordered  # the zero-allocation engine is out
    assert len(ordered) == 5  # the full roster rides


# ---------------------------------------------------------------------------
# 10 — THE QUESTION LOTTERY (v3.2): the probability law that rides EVERY
#      paper turn + the EXECUTION LEDGER (the chips' data)
# ---------------------------------------------------------------------------

def test_probability_math_event_rides_every_successful_run(v3_env):
    """THE EVERY-TIME LAW: the lottery is in-process pure Python — it runs
    on EVERY successful paper turn (no sandbox, no model, never skipped)
    and its event carries EACH gathered question with its real math."""
    seen, helpers = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    ev = next(e for e in events if e["type"] == "probability_math")
    assert ev["ok"] is True
    assert ev["law"] == "question-lottery v3.2"
    assert ev["seed"]  # the deterministic pool seed — same pool, same math
    # the fixture's 4 gathered questions, ALL kept (no budget law: free ask)
    assert ev["total_gathered"] == 4 and ev["kept"] == 4 and ev["trimmed"] == 0
    assert 0 < ev["mean_p"] <= 1
    assert len(ev["rows"]) == 4
    by_i = {r["i"]: r for r in ev["rows"]}
    assert {"i", "q", "topic", "kind", "srcs", "p", "selected"} <= set(by_i[0])
    # the grounding gate, pinned on the REAL fixture: the two-source MCQ
    # outranks the one-source MCQ; the four-source long question tops them
    assert by_i[0]["srcs"] == 2 and by_i[1]["srcs"] == 1
    assert by_i[0]["p"] > by_i[1]["p"]
    assert by_i[3]["srcs"] == 2 and by_i[3]["p"] >= by_i[0]["p"]
    # the result carries the lottery summary (rows dropped, math kept)
    assert result["lottery"]["law"] == ev["law"] and "rows" not in result["lottery"]


def test_lottery_rides_the_layout_prompt_and_marks_budget(v3_env):
    """The layout call's prompt carries the lottery verdict (the printed
    totals stay honest), and the blueprint's total_marks becomes the
    lottery's budget law."""
    seen, helpers = v3_env
    state, events, progress = _state()
    bp = {"total_marks": 9}
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=bp, helpers=helpers,
    )
    assert result["html"]
    calls = [c for cl in seen["clients"] for c in cl.calls if "system" in c]
    layout_user = calls[-1]["user"]
    assert "lottery" in layout_user  # the verdict rides the layout's math block
    ev = next(e for e in events if e["type"] == "probability_math")
    assert ev["budget"]["mode"] == "marks"
    assert ev["budget"]["target"] == 9
    kept_marks = sum((r["marks"] or 1) for r in ev["rows"] if r["selected"])
    assert kept_marks <= 9
    assert ev["budget"]["expected"] == kept_marks


def test_pipeline_executed_lists_what_ran_in_order(v3_env):
    """THE EXECUTED CHIP: one event lists the stages that actually ran, in
    order, with real ok flags and timings — G research → M math → L layout."""
    seen, helpers = v3_env
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    ev = next(e for e in events if e["type"] == "pipeline_executed")
    assert ev["ok"] is True
    stages = ev["stages"]
    assert [s["stage"] for s in stages] == ["G", "M", "L"]
    assert all(s["ok"] for s in stages)
    g, m, l = stages
    assert "searches" in g["detail"] and "google_search" in g["label"]
    assert "kept" in m["detail"]
    assert "chars" in l["detail"]
    assert all(isinstance(s["ms"], int) and s["ms"] >= 0 for s in stages)


def test_pipeline_ledger_ships_even_on_an_honest_failure(v3_env):
    """The Executed chip must NOT vanish when the paper dies — the failed
    stages ride the ledger with their honest ok=False."""
    seen, helpers = v3_env

    class _DeadClient(_FakeClient):
        def __init__(self):
            super().__init__(grounded_answer="sirf baatein, koi JSON nahi")

    def rotate(fn, pass_key=True):
        client = _DeadClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers2 = {**helpers, "rotate": rotate}
    state, events, progress = _state()
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers2,
    )
    assert result["html"] is None
    ev = next(e for e in events if e["type"] == "pipeline_executed")
    assert ev["ok"] is False
    stages = [s["stage"] for s in ev["stages"]]
    assert "G" in stages and "Rp" in stages
    rp = next(s for s in ev["stages"] if s["stage"] == "Rp")
    assert rp["ok"] is False


def test_attachment_stage_joins_the_ledger(v3_env):
    """An attached file's read becomes the ledger's FIRST stage (A) — the
    chip shows the teacher's file was read whole, before research ran."""
    seen, helpers = v3_env
    state, events, progress = _state()
    state["doc_files"] = [{"name": "model-paper.txt", "text": "حصہ الف: 15 معروضی سوالات"}]
    result = v3.run(
        state, _FakeGenai,
        brief="islamiat paper", language="urdu", model=None, unsolved=False,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    ev = next(e for e in events if e["type"] == "pipeline_executed")
    assert [s["stage"] for s in ev["stages"]][0] == "A"
    a = ev["stages"][0]
    assert a["ok"] is True and "chars" in a["detail"]
