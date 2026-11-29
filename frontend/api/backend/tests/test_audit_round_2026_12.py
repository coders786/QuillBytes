"""THE 2026-12 AUDIT ROUND — pins for the four known knobs + the hidden
traps the audit named, each found LIVE in this codebase:

  Knob 1 — thinking was tailored low/medium (lite-only high, 512 budget on
           2.5 non-lite)  -> paper_thinking_config is HIGH on every engine.
  Knob 2 — _section_model_call ran bare (no tools, 6000-token ceiling,
           temperature 0.0) -> code_execution rides, ceiling 32k, temp 0.7.
  Knob 3 — the blueprint rode as mad-libs ("exactly N questions") and the
           cached coded tier survived forever -> advisory plan language +
           the cache-poison fix (research replaces coded tiers on cache
           hits) + researched-honest scheme blocks.
  Knob 4 — keyhole snippets (240/220/400-char caps) -> real context caps.

  Traps — Section Blindness (prior sections ride the next brief), the
  silent validator (normalize amputated to spec_count), the thinking/output
  ceiling collision (thoughts stream so the stall guard stays fed), the
  negation guard ("don't use English words" stamped an English-100 tier on
  an Urdu paper), the string-ask forced-Sindhi bug, and the honest
  arithmetic regression (bsek_section_heading ignored actual_count).
"""
import json
from types import SimpleNamespace

import pytest

from app.services import compose_agent as ca
from app.services import paper_author as pa
from app.services import paper_blueprint as pb
from app.services import book_source as bs
import app.services.paper_engine_v3 as v3mod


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


# ---------------------------------------------------------------------------
# KNOB 1 — the universal high-thinking law
# ---------------------------------------------------------------------------

def test_paper_thinking_is_high_on_every_current_engine():
    for model in (
        "gemini-3.5-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
    ):
        cfg = pa.paper_thinking_config(model, _FakeTypes)
        assert cfg is not None
        assert getattr(cfg, "thinking_level", None) == "high", model
        # thought summaries STREAM so the stall guard stays fed during the
        # silent thinking window (the hidden guard-murder trap)
        assert getattr(cfg, "include_thoughts", False) is True, model


def test_paper_thinking_legacy_25_rides_the_high_budget():
    cfg = pa.paper_thinking_config("gemini-2.5-flash", _FakeTypes)
    assert getattr(cfg, "thinking_budget", 0) >= 8192  # the old 512 skim is dead
    cfg2 = pa.paper_thinking_config("gemini-2.5-flash-lite", _FakeTypes)
    assert getattr(cfg2, "thinking_budget", 0) >= 8192


def test_paper_thinking_gemma_omits_the_knob():
    assert pa.paper_thinking_config("gemma-4-test", _FakeTypes) is None


# ---------------------------------------------------------------------------
# KNOB 2 — the section wire carries real tools and a real ceiling
# ---------------------------------------------------------------------------

def test_section_wire_carries_code_exec_and_the_big_ceiling():
    captured = {}

    def _gen_stream(**kw):
        captured["config"] = kw.get("config")
        return iter([])  # an empty stream — the call returns ""

    client = SimpleNamespace(models=SimpleNamespace(generate_content_stream=_gen_stream))
    out = ca._section_model_call(client, _FakeTypes, "gemini-3.5-flash", "sys", "u")
    assert out == ""
    cfg = captured["config"]
    # THE TOOL LAW: python rides the section call (the audit's "no
    # calculations" verdict — the writer can tally its marks now)
    assert cfg.tools is not None and len(cfg.tools) == 1
    # THE CEILING LAW: thoughts count inside max_output_tokens — the old
    # 6000 ceiling sat below the thinking band and truncated the paper
    assert cfg.max_output_tokens >= 16000
    # the advisory temperature: question styles may vary
    assert cfg.temperature > 0.0


# ---------------------------------------------------------------------------
# KNOB 3 — the advisory plan + the cache-poison fix
# ---------------------------------------------------------------------------

def test_section_brief_is_advisory_not_madlibs():
    up = pa.section_user_prompt(
        pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75),
        pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)["sections"][0],
        "class 9 urdu paper", "urdu", "", "",
    )
    assert "exactly" not in up.lower() or "exactly 4 options" in up.lower()
    assert "SECTION PLAN" in up  # the baseline shape, hit-not-mandated
    assert "recompute" in up.lower()  # the renderer recomputes totals


def test_section_brief_carries_the_already_written_block():
    bp = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    prior = [{"instructions": "x", "items": [{"q": "پہلا سوال: تعوذ کا ترجمہ"}]}]
    up = pa.section_user_prompt(bp, bp["sections"][1], "class 9 urdu paper", "urdu", "", "", prior_sections=prior)
    assert "ALREADY WRITTEN" in up
    assert "تعوذ کا ترجمہ" in up  # the prior section's questions ride


def test_researched_pattern_replaces_the_poisoned_cached_tier():
    """THE CACHE-POISON FIX: a blueprint cached from the CODED tiers (the
    dark-wire build) is REPLACED by a fresh researched pattern on the next
    resolve — the coded tier never survives forever again."""
    ask = "make a paper for class 9 islamiat bsek total 75 marks"
    fresh = pb.resolve_blueprint(None, ask)  # caches the coded tier
    assert fresh.get("scheme_source") != "research"
    pattern = {
        "source_kind": "pattern_research", "status": "ready",
        "title": "Islamiat 2026 model paper — boardsecrets.com",
        "pattern": {
            "sections": [
                {"name": "A", "kind": "mcq", "question_count": 10,
                 "per_question_marks": 1, "attempt_count": 10, "marks": 10},
                {"name": "B", "kind": "short", "question_count": 8,
                 "per_question_marks": 4, "attempt_count": 6, "marks": 24},
                {"name": "C", "kind": "long", "question_count": 4,
                 "per_question_marks": 8, "attempt_count": 4, "marks": 32},
            ]
        },
    }
    upgraded = pb.resolve_blueprint(None, ask, pattern_research=pattern)
    assert upgraded["scheme_source"] == "research"
    counts = [s["question_count"] for s in upgraded["sections"]]
    assert counts == [10, 8, 4]  # the researched counts ride, not 15/10/3
    # and the upgraded plan is what the cache serves next
    again = pb.resolve_blueprint(None, ask)
    assert again["scheme_source"] == "research"
    assert [s["question_count"] for s in again["sections"]] == [10, 8, 4]


def test_researched_scheme_block_never_claims_official_ground_truth():
    bp = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    pattern = {
        "source_kind": "pattern_research", "status": "ready",
        "title": "live pattern",
        "pattern": {"sections": [
            {"name": "A", "kind": "mcq", "question_count": 10,
             "per_question_marks": 1, "attempt_count": 10, "marks": 10},
            {"name": "B", "kind": "short", "question_count": 8,
             "per_question_marks": 4, "attempt_count": 6, "marks": 24},
            {"name": "C", "kind": "long", "question_count": 4,
             "per_question_marks": 8, "attempt_count": 4, "marks": 32},
        ]},
    }
    researched = pb.resolve_blueprint(None, "class 9 islamiat bsek total 75 marks", pattern_research=pattern)
    block = pa.bsek_scheme_block(researched, researched["sections"][0], "urdu")
    assert "RESEARCHED BOARD SCHEME" in block
    assert "GROUND TRUTH" not in block


# ---------------------------------------------------------------------------
# KNOB 4 — the real-context caps
# ---------------------------------------------------------------------------

def test_book_source_caps_are_real_context_not_keyholes():
    """The keyhole caps stay gone in the in-house-search world: prediction
    excerpts ride 900 chars (and fetched pages 3600) — SEO meta-description
    keyholes never stand in for curriculum content. The Bing/scraper pins
    retired with the scraper ladder itself (the in-house google_search
    grounding is the only search backend left)."""
    import inspect
    src = inspect.getsource(bs)
    assert 'r.get("snippet") or "")[:900]' in src
    assert 'r.get("snippet") or "")[:220]' not in src
    assert ", 240)" not in src


# ---------------------------------------------------------------------------
# TRAPS
# ---------------------------------------------------------------------------

def test_normalize_keeps_researched_overrun():
    """THE SILENT VALIDATOR TRAP: the researched pattern's extra questions
    survive (60 ceiling) instead of the old amputation back to the coded
    count; coded plans keep the deterministic bound."""
    spec = {"question_count": 2, "per_question_marks": 5, "kind": "short"}
    data = {"items": [{"q": f"سوال {i}"} for i in range(8)]}
    coded = pa.normalize_section_items(data, spec, "urdu")
    assert len(coded) == 2  # coded plans stay bounded
    researched = pa.normalize_section_items(data, spec, "urdu", allow_overrun=True)
    assert len(researched) == 8  # researched overrun rides
    assert all(it["marks"] == 5 for it in researched)  # marks still code-owned


def test_negation_guard_never_stamps_the_english_tier():
    """THE NEGATION BUG (found live): 'don't use English words' matched the
    bare subject scan and stamped the ENGLISH-100 tier (20 MCQs) onto an
    Urdu paper. The constraint is stripped before the tier match."""
    ask = "make a paper for class 9 urdu bsek. don't use English words"
    assert pb.detect_family(ask) == "language"  # urdu still names the family
    total = pb._bsek_default_total("language", ask)
    assert total == 75, "an Urdu paper with a no-English constraint is the 75 tier"
    tier = pb._bsek_tier(75, "language", ask)
    assert tier == "general75"
    # a REAL english ask still rides the english tier
    assert pb._bsek_default_total("language", "english compulsory paper") == 100


def test_generation_language_honors_a_string_ask():
    """THE STRING-ASK LAW (the live forced-Sindhi bug): the ask can arrive
    AS the string contents — the explicit word 'urdu' outranks a Sindhi
    seed script."""
    seed = {
        "kind": "html", "doc_id": "d", "origin": "exam-template", "title": "s",
        "html": "<div class='page'><p>سنڌي ۾ ڪجهه سوال</p></div>",
        "versions": [], "current": 1, "pages": 1,
    }
    state = {"session_document": seed}
    assert ca._generation_language(state, "make a paper for class 9 urdu bsek") == "urdu"


def test_bsek_heading_prints_the_actual_arithmetic():
    """THE HONEST ARITHMETIC REGRESSION: bsek_section_heading accepted
    actual_count for months and never read it — a short section's paper
    printed the blueprint's marks. min(actual, attempt) x per now prints."""
    spec = {"name": "B", "kind": "short", "question_count": 10,
            "per_question_marks": 5, "attempt_count": 6, "marks": 30}
    full = pa.bsek_section_heading(spec, "urdu", 1, actual_count=10)
    assert "کل نمبر: ۳۰" in full  # 10 printed, attempt 6 -> 6 x 5
    short = pa.bsek_section_heading(spec, "urdu", 1, actual_count=5)
    assert "کل نمبر: ۲۵" in short  # min(5, 6) x 5 = 25 — the honest number
    over = pa.bsek_section_heading(spec, "urdu", 1, actual_count=14)
    assert "کل نمبر: ۳۰" in over  # the attempt caps the printed marks


def test_bsek_header_prints_the_actual_total():
    bp = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    ctx = {"school": "S", "subject": "Urdu", "class_label": "Class 9"}
    html = pa._bsek_header_html(bp, ctx, "urdu", actual_total=70)
    assert "کل نمبر: ۷۰" in html
    assert "کل نمبر: ۷۵" not in html


# ---------------------------------------------------------------------------
# THE 2026-12 ROUND 2 — the user's max-capacity mandate ("increase the cap
# of tokens to max and enable high thinking and web searching limit, both
# searching 10 sources is the minimum cap to hit if possible and the
# probability math is also necessary, teach it also what search for")
# ---------------------------------------------------------------------------

def test_every_paper_call_rides_the_wire_maximum_ceiling():
    """THE MAX-CEILING LAW: 65,536 is the Flash family's output maximum —
    the old 24_000/32_000 ceilings truncated high-thinking papers (thoughts
    count INSIDE the budget). Every paper-touching module rides the max."""
    assert ca.MAX_OUTPUT_TOKENS == 65_536
    import app.services.compose_engine as ce
    assert ce.MAX_OUTPUT_TOKENS == 65_536
    # the section wire ceiling is the max, not a middle band
    captured = {}

    def _gen_stream(**kw):
        captured["config"] = kw.get("config")
        return iter([])

    client = SimpleNamespace(models=SimpleNamespace(generate_content_stream=_gen_stream))
    ca._section_model_call(client, _FakeTypes, "gemini-3.5-flash", "sys", "u")
    assert captured["config"].max_output_tokens == 65_536
    # settings-level cap rides the max too (the doc pipeline floors read it)
    from app.config import settings as _settings
    assert _settings.MAX_OUTPUT_TOKENS >= 65_536


def test_composer_call_carries_code_execution_for_probability_math():
    """THE COMPOSER PYTHON LAW: the chat composer's refine/intake turns tally
    marks and compute probability with REAL Python — the old 'no tools'
    comment is dead."""
    captured = {}

    class _Models:
        @staticmethod
        def generate_content(**kw):
            captured["config"] = kw.get("config")
            return SimpleNamespace(text="ok")

    client = SimpleNamespace(models=_Models())
    ce = __import__("app.services.compose_engine", fromlist=["compose_engine"])
    ce._call_model(client, _FakeTypes, "hello")
    tools = captured["config"].tools
    assert tools is not None and len(tools) == 1
    assert getattr(tools[0], "code_execution", None) is not None or (
        isinstance(tools[0], dict) and "code_execution" in tools[0]
    )


def test_search_waves_ask_twelve_results_and_carry_the_search_lesson():
    """THE IN-HOUSE SEARCH LAW (2026-12, user mandate verbatim: "gemini api
    have inbuilt in house capability of web searching do research about
    them"): there is NO separate searching capability anywhere — the
    NATIVE google_search tool rides the requests THEMSELVES. The paper
    engine's first call carries it (10+ in-request searches), the chat
    agent's _build_tools carries it right next to the function
    declarations (Gemini 3+ combines built-in tools with custom function
    calling), and the separate web_search tool, the DDG/Bing/Mojeek
    scraper ladder and the blueprint's parallel search wave are DELETED."""
    import inspect
    bs_src = inspect.getsource(bs)
    # THE ONLY SEARCH BACKEND IS THE IN-HOUSE NATIVE TOOL: no scraper
    # ladder left anywhere in book_source
    assert "_search_via_ddg" not in bs_src
    assert "_search_via_bing" not in bs_src
    assert "_search_via_mojeek" not in bs_src
    assert "google_search=types.GoogleSearch()" in bs_src
    src = inspect.getsource(bs.search_web)
    assert "max_results: int = 12" in src
    agent_src = inspect.getsource(ca)
    # the separate web_search tool is gone from the agent: no declaration,
    # no dispatch to the scraper ladder, no prompt teaching it
    assert "ex.submit(bs.search_web, q, 12)" not in agent_src
    assert "_bsek_mandatory_research" not in agent_src
    assert "research_board_pattern" not in agent_src
    assert "bs.search_web(query, 12)" not in agent_src
    assert "WEB SEARCH — search the open internet RIGHT NOW" not in agent_src
    # the NATIVE tool rides the agent's own request (in-house, one quota)
    assert "types.Tool(google_search=types.GoogleSearch())" in agent_src
    # the paper-turn predictor prefetch stays gated OFF exam asks
    assert "not _exam_ask(_paper_brief)" in agent_src
    # THE SINGLE-REQUEST LAW in the engine: the native tool rides the call
    engine_src = inspect.getsource(v3mod)
    assert "google_search=types.GoogleSearch()" in engine_src
    assert "_MIN_SEARCHES = 10" in engine_src  # the structural floor
    assert "with_search" in engine_src  # the same-request switch
    assert "YouTube" in engine_src and "blogs" in engine_src  # the surfaces
    assert "web_search_queries" in engine_src  # the REAL queries harvested
    # the blueprint's separate parallel search wave is DELETED (dead code)
    blueprint_src = inspect.getsource(pb)
    assert "def research_board_pattern" not in blueprint_src
    assert "search_web, queries[0], 12" not in blueprint_src


def test_section_brief_teaches_the_mandatory_math_law():
    """THE MANDATORY MATH LAW: every section brief instructs the writer to
    RUN its computed numbers through the code-execution tool — tally marks,
    verify attempt-any arithmetic, compute probability/percentage answers —
    never guess a number it could have computed."""
    import app.services.paper_blueprint as pb2
    bp = pb2.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)
    up = pa.section_user_prompt(
        bp, bp["sections"][0], "class 9 urdu paper", "urdu", "", ""
    )
    assert "MANDATORY MATH LAW" in up
    assert "code-execution" in up
    assert "Never guess a number" in up


def test_research_digests_ride_the_whole_evidence_sheet():
    """THE TEN-SOURCE RIDE: with 10-18 sources landed, the digests list up
    to 14 items with real windows — the old [:6]/[:200] pair re-keyholed the
    wave AFTER it widened."""
    import inspect
    src = inspect.getsource(bs)
    assert '(bundle.get("material") or [])[:14]' in src
    assert "exc[:600]" in src
    assert "(lead + \"\\n\\n\".join(parts))[:8000]" in src
    # the section brief rides the sheet whole
    pa_src = inspect.getsource(pa)
    assert "research_note[:8000]" in pa_src
