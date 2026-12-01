"""#99 pins — THE FAST LANDING + THE PAPER BLUEPRINT + THE PAST-CONTEXT CACHE.

User mandate (verbatim): "why it is taking longer time to show if the paper
is correctly generated and parsed. look at time also it's not properly
planning, doing calculations, didn't researched that how the model paper
looks etc etc so fix it. have a past context cache."

The production evidence (quillbytes.vercel.app, the BSEK Class 9 Urdu ask):
the document landed (chip "v2 · 3p") and the turn STILL called the chat brain
one more time for a confirmation sentence — 45s→94s→130s of "Quill soch raha
hai", then a 429 turned a finished turn into "Koshish 2/3". Meanwhile the
research ask came back empty (grounding quota), was negative-cached as fact
for 6 hours, and the author derived the paper's marks math in free-form
thinking. These pins hold the three fixes:
  1. THE FAST LANDING — the turn ends deterministically at the landing.
  2. THE BLUEPRINT — sections/counts/marks computed in code, riding both
     brains; the arithmetic always sums exactly.
  3. THE PAST-CONTEXT CACHE — blueprint per (board, class, family) rides
     the SourceCache store; a wire failure is weather, never cached fact.
"""
import pytest

from app.services import book_source as bs
from app.services import compose_agent as ca
from app.services import paper_blueprint as pb

from test_compose_agent import GOOD_HTML, _patch_agent


@pytest.fixture(autouse=True)
def _fresh_caches():
    bs.reset_caches()
    bs._LAST_SEARCH_ERROR.clear()
    yield
    bs.reset_caches()
    bs._LAST_SEARCH_ERROR.clear()


@pytest.fixture(autouse=True)
def _v3_fall_through(monkeypatch):
    """THE V3 ENGINE ANSWERS HONESTLY-EMPTY IN THIS FILE: these pins hold
    the AUTHOR path and the blueprint ride — the engine's fall-through is
    the deterministic shape they were written against. The engine's own
    laws live in test_paper_engine_v3.py."""
    import app.services.paper_engine_v3 as _v3
    monkeypatch.setattr(_v3, "run", lambda state, types, **kw: {
        "html": None,
        "reason": "v3 disabled in blueprint pins",
        "citations": [],
    })


# ---------------------------------------------------------------------------
# the deterministic blueprint — the arithmetic is code, not a mood
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "board_key,class_num,family,total",
    [
        ("bsek", 9, "language", 75),
        ("biselr", 10, "stem", 75),
        ("fbise", 7, "stem", 50),
        ("general", 3, "language", 25),
        ("cambridge", 9, "other", 60),
        ("general", 12, "stem", 100),
        ("bsek", 10, "language", 40),
        ("general", None, "other", 35),
    ],
)
def test_blueprint_sections_sum_exactly(board_key, class_num, family, total):
    bp = pb.build_blueprint(board_key, "BSEK Karachi (Sindh)", class_num, family, total)
    assert bp["total_marks"] == total
    assert sum(s["marks"] for s in bp["sections"]) == total
    for s in bp["sections"]:
        assert s["question_count"] >= 1
        assert s["per_question_marks"] >= 1
        # THE #104 ATTEMPT LAW: a BSEK section's printed marks are what
        # students ATTEMPT — marks == attempt x per (attempt-all boards:
        # attempt == count). The board still prints ALL the questions.
        attempt = int(s.get("attempt_count") or s["question_count"])
        assert 1 <= attempt <= s["question_count"]
        assert attempt * s["per_question_marks"] == s["marks"]


def test_blueprint_is_deterministic():
    a = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    b = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    assert a == b


def test_blueprint_note_carries_the_verified_arithmetic():
    bp = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    note = pb.blueprint_note(bp)
    assert "PAPER BLUEPRINT" in note
    assert "do NOT re-derive" in note
    for s in bp["sections"]:
        assert f"Section {s['name']}" in note


def test_detection_from_the_production_ask():
    """The EXACT ask from the user's production screenshots."""
    ask = (
        "make a paper for class 9 urdu bsek. with these topics. use naam deo "
        "maali, uonh, kuch warq tareekh sy. total 75 marks"
    )
    intake = {}
    assert pb.detect_board(ask, intake) == ("bsek", "BSEK Karachi (Sindh)")
    assert pb.detect_class(ask, intake) == 9
    assert pb.detect_family(ask, intake) == "language"
    assert pb.detect_total(ask, intake) == 75


def test_intake_board_outranks_the_words():
    key, label = pb.detect_board(
        "koi bhi paper banao", {"board": "Federal Board (FBISE)"}
    )
    assert key == "fbise" and label == "Federal Board (FBISE)"


def test_language_c_section_is_grammar_not_essay():
    """The #96 language law, carried by the blueprint: a language paper's
    Section C is GRAMMAR — never a long-essay section."""
    bp = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    c = bp["sections"][2]
    assert "Grammar" in c["title"]


# ---------------------------------------------------------------------------
# THE PAST-CONTEXT CACHE — one blueprint per (board, class, family)
# ---------------------------------------------------------------------------

def test_past_context_cache_round_trip():
    ask = "make a paper for class 9 urdu bsek total 75 marks"
    first = pb.resolve_blueprint(None, ask)
    assert first["source"] == "fresh"
    second = pb.resolve_blueprint(None, ask)
    assert second["source"] == "cache"
    assert second["sections"] == first["sections"]
    assert second["total_marks"] == first["total_marks"]
    assert (second.get("hits") or 0) >= 1


def test_research_facts_enrich_the_cached_blueprint():
    ask = "make a paper for class 9 urdu bsek total 75 marks"
    pb.resolve_blueprint(None, ask)
    bundle = {"status": "ready", "title": "BSEK 2026 Urdu model paper",
              "material": [{"title": "Past pattern: 20 MCQs"}]}
    enriched = pb.resolve_blueprint(None, ask, research_bundle=bundle)
    assert "BSEK 2026 Urdu model paper" in (enriched.get("research_note") or "")
    again = pb.resolve_blueprint(None, ask)
    assert again["source"] == "cache"
    assert "BSEK 2026 Urdu model paper" in (again.get("research_note") or "")


# ---------------------------------------------------------------------------
# THE HONEST WIRE — a 429 is weather, never cached fact
# ---------------------------------------------------------------------------

def test_wire_down_probe_reads_the_recorded_errors():
    bs._LAST_SEARCH_ERROR.clear()
    assert bs.wire_down() is False  # no errors recorded — the wire is up
    bs._LAST_SEARCH_ERROR["gemini"] = "grounding answered with no chunks"
    assert bs.wire_down() is False  # the wire ANSWERED: genuinely empty
    bs._LAST_SEARCH_ERROR["gemini"] = (
        "429 RESOURCE_EXHAUSTED — check your plan and billing"
    )
    assert bs.wire_down() is True


def test_wire_down_failure_is_never_negative_cached(monkeypatch):
    monkeypatch.setattr(bs, "_resolve_network", lambda *a, **k: None)
    bs._LAST_SEARCH_ERROR["gemini"] = (
        "429 RESOURCE_EXHAUSTED — check your plan and billing"
    )
    out = bs.resolve_book_source(None, "bsek urdu model paper", mode="prediction")
    assert out["cache_state"] == "wire_down"
    assert out["status"] == "empty"
    key = out["cache_key"]
    with bs._MEM_LOCK:
        assert key not in bs._MEM  # THE LAW: weather is not remembered


def test_genuine_empty_is_still_negative_cached(monkeypatch):
    """When the wire answered and found nothing, the negative cache stays —
    stop re-burning the search (the original #66 mandate)."""
    monkeypatch.setattr(bs, "_resolve_network", lambda *a, **k: None)
    bs._LAST_SEARCH_ERROR["gemini"] = "grounding answered with no chunks"
    out = bs.resolve_book_source(None, "bsek urdu model paper", mode="prediction")
    assert out["cache_state"] == "fresh"
    key = out["cache_key"]
    with bs._MEM_LOCK:
        assert key in bs._MEM


# ---------------------------------------------------------------------------
# THE FAST LANDING — the turn ends at the landing, in seconds
# ---------------------------------------------------------------------------

def test_fast_landing_ends_the_turn_without_a_confirmation_call(monkeypatch):
    """THE PRODUCTION 130s FIX, pinned: the author lands the paper and the
    turn is over — the chat brain's confirmation call (45-130s + the 429
    retry multiplier) is GONE. One agent call, one author call, a
    deterministic reply naming the artifact."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert result["changed"] is True
    assert result["document"] is not None
    assert "tayyar hai" in result["reply"]
    assert "Leave Application" in result["reply"]  # the artifact's own title
    assert rec["agent_calls"] == 1  # THE PIN: no post-document chat call
    # >= 1 (updated): the ZERO-LATIN corrective pass may lawfully fire a
    # second author call when the fake's English GOOD_HTML rides an Urdu
    # ask — the fast-landing law under test is the ABSENCE of a chat
    # confirmation call (agent_calls == 1), not a call-count freeze.
    assert rec["author_calls"] >= 1


def test_fast_landing_names_version_and_pages(monkeypatch):
    """THE SCREENSHOT FLOW: the exam net seeds the design (v1) and the
    author's fill lands as v2 — the reply announces v2 the moment the chip
    shows it, not two minutes later."""
    _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "fill the paper"}}]}],
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert result["document"]["current"] == 2  # seed v1 -> fill v2
    assert "v2" in result["reply"]


def test_author_failure_still_converses(monkeypatch):
    """The fast landing never swallows an honest failure: no document
    landed by the author, no break — the model speaks the failure line
    through the loop (the exam seed v1 is on screen, but no fill ran)."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "x"}}],
             "text": ""},
            {"text": "Document nahi ban saka."},
        ],
        author_result="none",
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert result["document"] is not None and result["document"]["current"] == 1
    assert result["reply"] == "Document nahi ban saka."
    assert rec["agent_calls"] == 2
    assert rec["author_calls"] == 1  # the failed round only — no net re-run


def test_template_gate_block_still_converses(monkeypatch):
    """A gated author (no pick yet) has no landing event — the model speaks
    the guided-flow reply as before."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "cover"}}],
             "text": ""},
            {"text": "Pehle design chun lein."},
        ],
    )
    result = ca.run_agent_turn(None, [], "make me a cover page")
    assert result["changed"] is False
    assert result["document"] is None
    assert rec["author_calls"] == 0


# ---------------------------------------------------------------------------
# the blueprint rides BOTH brains
# ---------------------------------------------------------------------------

def test_blueprint_rides_contents_and_author_instruction(monkeypatch):
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    result = ca.run_agent_turn(
        None, [], "make a paper for class 9 urdu bsek total 75 marks"
    )
    # the AUTHOR's instruction carries the plan as its first part
    instruction = rec["author_requests"][0]["instruction"]
    assert instruction.startswith("PAPER BLUEPRINT")
    assert "75" in instruction
    # the CHAT brain's contents carry the same plan (the thinking stops
    # re-deriving the tool sequence and the marks math)
    texts = []
    for c in rec["agent_contents"][0] or []:
        for p in getattr(c, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                texts.append(t)
    assert any("PAPER BLUEPRINT" in t for t in texts)
    assert result["changed"] is True


def test_non_exam_turns_ride_no_blueprint(monkeypatch):
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "a note"}}]}],
    )
    ca.run_agent_turn(
        None, [], "make me a quick note",
        template_base_id="tpl_cover_classic", template_base_html=GOOD_HTML,
    )
    assert rec["author_requests"][0]["instruction"].startswith("PAPER BLUEPRINT") is False


# ---------------------------------------------------------------------------
# THE AUTHOR'S STALL GUARD — silence hops the chain, flowing writes finish
# ---------------------------------------------------------------------------

def test_stall_guard_kills_a_silent_wire(monkeypatch):
    """No progress past the stall window -> a retryable RuntimeError (the
    visible retry + the engine chain take over)."""
    import time as _t
    last = [_t.time()]
    def _dead_wire():
        _t.sleep(0.9)  # silent far past the stall window
        return "html"
    with pytest.raises(RuntimeError, match="stalled"):
        ca._run_with_stall_guard(_dead_wire, 0.3, 30.0, last)


def test_stall_guard_lets_a_flowing_write_finish():
    import time as _t
    last = [_t.time()]
    def _flowing_write():
        for _ in range(4):
            _t.sleep(0.15)
            last[0] = _t.time()  # bytes keep arriving
        return "html"
    out = ca._run_with_stall_guard(_flowing_write, 0.5, 30.0, last)
    assert out == "html"


def test_guard_messages_scan_to_no_http_code():
    """THE MESSAGE LAW (kept; home moved by the rebuild): upstream_status_code()
    scans exception text for a REAL 4xx/5xx wire code only — a message like
    'past its 120s wall guard' can never parse as code 120 again (the regex
    is bounded to 4\d\d|5\d\d). Both guards' messages must scan to None —
    and under the rebuilt law an unclassified failure is NOT retried
    (is_retryable_status(None) is False; the human's Retry tap owns it)."""
    stall = RuntimeError(
        "Gemini author attempt stalled — no fresh bytes past its stall guard"
    )
    chat_wall = RuntimeError(
        "Gemini attempt stalled past its wall guard (no bytes flowing)"
    )
    author_wall = RuntimeError(
        "Gemini author attempt ended past its wall (the paper will retry on the next engine)"
    )
    from app.ai.errors import upstream_status_code, is_retryable_status  # dispatch.py is deleted
    for exc in (stall, chat_wall, author_wall):
        assert upstream_status_code(exc) is None
        assert is_retryable_status(upstream_status_code(exc)) is False


def test_visible_retry_hops_on_a_stall_kill():
    """THE NO-AUTO-RETRY LAW (rebuilt 2026-12): a stall-guard kill is an
    UNCLASSIFIED failure — run_with_visible_retry re-raises it on attempt
    ONE (never a silent second dispatch); the human's Retry tap owns any
    second attempt. Only the DOCUMENTED transient classes (velocity 429 /
    5xx / timeout / network) earn the ONE announced retry."""
    from app.services.compose_agent import run_with_visible_retry

    # 1) the stall kill: one attempt, honest raise, zero retries
    calls = {"n": 0}

    def _stalled():
        calls["n"] += 1
        raise RuntimeError(
            "Gemini author attempt stalled — no fresh bytes past its stall guard"
        )

    with pytest.raises(RuntimeError):
        run_with_visible_retry(_stalled, announce=lambda *a: None, pause=lambda s: None)
    assert calls["n"] == 1  # ONE attempt — the stall surfaces exactly as it happened

    # 2) the documented transient class: exactly ONE announced retry
    calls2 = {"n": 0}
    announced = []

    def _flaky_503():
        calls2["n"] += 1
        if calls2["n"] == 1:
            raise RuntimeError("503 UNAVAILABLE. {'message': 'high demand'}")
        return "html"

    out = run_with_visible_retry(
        _flaky_503,
        announce=lambda code, nxt, mx: announced.append((code, nxt, mx)),
        pause=lambda s: None,
    )
    assert out == "html"
    assert calls2["n"] == 2  # one retry max — the 3-attempt ladder is gone
    assert announced and announced[0][1] == 2  # the retry was ANNOUNCED, not silent


def test_author_document_streams_and_fires_the_probe():
    """THE STREAMED AUTHOR: chunks aggregate into the same artifact text
    (thought parts excluded) and on_progress fires per chunk — the stall
    guard's progress signal is real."""
    from types import SimpleNamespace

    class _FakeTypes:
        class Part:
            @staticmethod
            def from_text(text):
                return SimpleNamespace(text=text)
        class Content:
            def __init__(self, role, parts):
                self.role = role
                self.parts = parts
        @staticmethod
        def ThinkingConfig(**kw):
            return SimpleNamespace(**kw)
        @staticmethod
        def GenerateContentConfig(**kw):
            return SimpleNamespace(**kw)
        class Tool:
            def __init__(self, **kw):
                self.__dict__.update(kw)
        class ToolCodeExecution:
            pass

    class _FakeTextPart:
        def __init__(self, text, thought=False):
            self.text = text
            self.thought = thought

    class _FakeChunk:
        def __init__(self, parts):
            self.candidates = [SimpleNamespace(content=SimpleNamespace(parts=parts))]

    html_body = ("<!DOCTYPE html><html><head><style>.page{width:210mm}</style>"
                 "</head><body><div class=\"page\">urdu paper</div></body></html>")
    stream_chunks = [
        _FakeChunk([_FakeTextPart("<document_artifact id=\"doc_1\">"),
                    _FakeTextPart("thinking noise", thought=True)]),
        _FakeChunk([_FakeTextPart(html_body)]),
        _FakeChunk([_FakeTextPart("</document_artifact>")]),
    ]
    def _gen_stream(**kw):
        return iter(stream_chunks)

    def _gen_blocked(**kw):
        raise AssertionError("the streaming path owns the probed call")

    fake_client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=_gen_stream, generate_content=_gen_blocked)
    )

    out = ca.arch.author_document(
        fake_client, _FakeTypes, [],
        instruction="write the paper", on_progress=lambda: None,
    )
    assert out is not None and "210mm" in out
    # the probe rode the wire (the guard's progress signal exists); the
    # thought part never leaked into the document
    assert "thinking noise" not in (out or "")


def test_author_failure_speaks_the_honest_wall_story(monkeypatch):
    """THE DEADLINE EXHAUSTION REPLY: when the engine hour burns every
    bounded attempt, the turn still ENDS — the fallback names the busy
    engine and owns the one-word retry, never the old dead 'Got it'."""
    _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
        author_result="none",
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert "go on" in result["reply"]
    assert "masroof" in result["reply"]
    assert result["document"]["current"] == 1  # the seed only — no paper


def test_turn_deadline_rides_the_state(monkeypatch):
    """The deadline is computed once per turn and rides the state — the
    author stall wall shrinks against it (the function-wall guarantee)."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "x"}}]}],
    )
    captured = {}
    real = ca._run_with_stall_guard
    def _spy(fn, stall_s, wall_s, last_ref, **kw):
        captured["wall"] = wall_s
        return real(fn, stall_s, min(wall_s, 30.0), last_ref, **kw)
    monkeypatch.setattr(ca, "_run_with_stall_guard", _spy)
    ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert captured.get("wall") is not None and captured["wall"] <= ca._AUTHOR_WALL_S


def test_stream_rejection_400_class_raises_the_shape_error():
    """THE WIRE-SHAPE LAW: a non-retryable rejection of the streamed wire
    (some engine/tool combos refuse streaming) lands as StreamShapeRejected
    — the caller's blocking fallback owns that attempt."""
    from types import SimpleNamespace

    class _FakeTypes:
        class Part:
            @staticmethod
            def from_text(text):
                return SimpleNamespace(text=text)
        class Content:
            def __init__(self, role, parts):
                self.role = role
                self.parts = parts
        @staticmethod
        def ThinkingConfig(**kw):
            return SimpleNamespace(**kw)
        @staticmethod
        def GenerateContentConfig(**kw):
            return SimpleNamespace(**kw)
        class Tool:
            def __init__(self, **kw):
                self.__dict__.update(kw)
        class ToolCodeExecution:
            pass

    class _Err400(RuntimeError):
        code = 400

    def _reject_stream(**kw):
        raise _Err400("streaming with this tool combo is not supported")

    fake_client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=_reject_stream)
    )
    with pytest.raises(ca.arch.StreamShapeRejected):
        ca.arch.author_document(
            fake_client, _FakeTypes, [],
            instruction="write", on_progress=lambda: None,
        )


def test_stream_rejection_retryable_codes_re_raise_for_the_chain_hop():
    """429/5xx on the streamed wire re-raise untouched — the dispatch chain
    hops engines as designed; the fallback never swallows them."""
    from types import SimpleNamespace

    class _FakeTypes:
        class Part:
            @staticmethod
            def from_text(text):
                return SimpleNamespace(text=text)
        class Content:
            def __init__(self, role, parts):
                self.role = role
                self.parts = parts
        @staticmethod
        def ThinkingConfig(**kw):
            return SimpleNamespace(**kw)
        @staticmethod
        def GenerateContentConfig(**kw):
            return SimpleNamespace(**kw)
        class Tool:
            def __init__(self, **kw):
                self.__dict__.update(kw)
        class ToolCodeExecution:
            pass

    class _Err503(RuntimeError):
        code = 503

    def _reject_stream(**kw):
        raise _Err503("overloaded")

    fake_client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=_reject_stream)
    )
    with pytest.raises(_Err503):
        ca.arch.author_document(
            fake_client, _FakeTypes, [],
            instruction="write", on_progress=lambda: None,
        )


def test_plain_paper_omits_the_code_exec_tool():
    """THE CODE-EXEC BUDGET LAW (#99, the ping oracle): a plain paper ask
    needs NO python — the blueprint already computed the arithmetic — and
    the plain wire shape is the one that answers on a degraded Google hour
    (the tool-carrying shape crawled 148s for a one-line ping today)."""
    from types import SimpleNamespace

    captured = {}

    class _FakeTypes:
        class Part:
            @staticmethod
            def from_text(text):
                return SimpleNamespace(text=text)
        class Content:
            def __init__(self, role, parts):
                self.role = role
                self.parts = parts
        @staticmethod
        def ThinkingConfig(**kw):
            return SimpleNamespace(**kw)
        @staticmethod
        def GenerateContentConfig(**kw):
            captured["config"] = SimpleNamespace(**kw)
            return captured["config"]
        class Tool:
            def __init__(self, **kw):
                self.__dict__.update(kw)
        class ToolCodeExecution:
            pass

    html_body = ("<html><head><style>.page{width:210mm}</style></head>"
                 "<body><div class=\"page\">x</div></body></html>")
    chunk = SimpleNamespace(
        candidates=[SimpleNamespace(content=SimpleNamespace(
            parts=[SimpleNamespace(text=html_body, thought=False)]))]
    )

    def _gen_stream(**kw):
        return iter([chunk])

    fake_client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=_gen_stream)
    )
    ca.arch.author_document(
        fake_client, _FakeTypes, [],
        instruction="write", on_progress=lambda: None, need_code_exec=False,
    )
    assert captured["config"].tools is None  # the plain, fast shape
    ca.arch.author_document(
        fake_client, _FakeTypes, [],
        instruction="write", on_progress=lambda: None, need_code_exec=True,
    )
    assert captured["config"].tools is not None  # prediction/copy turns keep python


def test_plain_ask_rides_no_code_exec_and_prediction_ask_keeps_it(monkeypatch):
    """THE MANDATORY CODE EXEC (user mandate, 2026-11-27: "mandatory code
    execution of python"): a plain paper ask now CARRIES the tool — python
    rides every paper round (the old budget law is dead); an explicit
    prediction ask keeps it (unchanged)."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "paper jaldi"}}]}],
    )
    ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek total 75 marks")
    plain_needs = [r.get("need_code_exec") for r in rec["author_requests"]]
    assert plain_needs and plain_needs[0] is True

    rec2 = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "prediction paper"}}]}],
    )
    ca.run_agent_turn(
        None, [], "make a guess paper for class 9 urdu bsek with chances andande"
    )
    pred_needs = [r.get("need_code_exec") for r in rec2["author_requests"]]
    assert pred_needs and pred_needs[-1] is True


def test_false_success_claim_after_author_failure_is_swapped(monkeypatch):
    """CAUGHT LIVE ON PROD: the author failed all attempts and the lite
    brain still said 'Tayar hai — paper screen par aa gaya hai' — a lie the
    teacher reads as the parse confirmation. The net replaces it with the
    honest story; an honest failure wording passes through untouched."""
    _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "x"}}]}],
        author_result="none",
    )
    # the model's next step claims SUCCESS (the live lie)
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "x"}}]},
            {"text": "Tayar hai — paper screen par aa gaya hai. Check kar lein."},
        ],
        author_result="none",
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert "Tayar hai — paper screen par" not in result["reply"]
    assert "go on" in result["reply"]
    assert result["document"]["current"] == 1  # seed only — nothing landed


def test_honest_failure_wording_passes_the_claim_net(monkeypatch):
    """'tayyar nahi ho saka' is a NEGATED claim — the net must never touch
    an honest failure wording."""
    _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "x"}}]},
            {"text": "Document tayar nahi ho saka — engine masroof hai."},
        ],
        author_result="none",
    )
    result = ca.run_agent_turn(None, [], "make a paper for class 9 urdu bsek")
    assert "tayar nahi" in result["reply"]
