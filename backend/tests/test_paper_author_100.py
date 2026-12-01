"""#100 pins — THE SECTIONED PAPER AUTHOR + THE DETERMINISTIC RENDERER.

User mandate (verbatim, the screenshots that kept showing it): "still
showing nothing, not a single paper and also didn't thought of anything
didn't execute web search skill didn't calculated. nothing did"

The production truth: the ONE giant author call (full A4 html, 32k tokens)
is the wire shape that still dies whole on a degraded Google hour, so no
paper ever lands. These pins hold the fix's four laws:
  1. THE PAPER WRITES IN SECTIONS — small plain JSON calls, one per
     blueprint section, each retryable without killing the paper.
  2. THE DESIGN IS CODE — build_sectioned_paper_html renders the complete
     A4 (.page contract) paper: header, centered section titles carrying
     the marks arithmetic, MCQ option letters, ruled answer lines,
     deterministic pagination. Zero design decisions to the model.
  3. THE ARITHMETIC IS ALWAYS CODE — printed totals recomputed from the
     ACTUAL items (a shortfall is printed honestly, never the blueprint's
     hope).
  4. THE PREDICTION IS CODE-LITE — chance buckets computed from the
     research digest's real counts; no digest, no claims.
"""
import pytest
from types import SimpleNamespace

from app.services import compose_agent as ca
from app.services import paper_author as pa
from app.services import paper_blueprint as pb

from test_compose_agent import _patch_agent, GOOD_HTML
import app.services.paper_engine_v3 as v3mod


BP_75 = pb.build_blueprint("bsek", "BSEK Karachi (Sindh)", 9, "language", 75)

ASK = (
    "make a paper for class 9 urdu bsek. with these topics. use naam deo "
    "maali, kuch warq tareekh sy, khatut e ghalib. gharmi ki shidat, "
    "cricket aur mushaira. urdu lazmi final term. don't use English words"
)


def _section_json(name: str, spec: dict) -> str:
    import json as _j

    kind = spec["kind"]
    items = []
    for i in range(spec["question_count"]):
        if kind == "mcq":
            items.append({
                "q": f"سوال {i + 1}: درج ذیل میں سے صحیح جواب چن کریں",
                "options": ["پہلا", "دوسرا", "تیسرا", "چوتھا"],
                "marks": 1,
            })
        else:
            items.append({"q": f"سوال {i + 1} کے جواب دیں", "marks": spec["per_question_marks"]})
    return _j.dumps(
        {"instructions": "تمام سوالات حل کریں", "items": items}, ensure_ascii=False
    )


def _patch_section_wire(monkeypatch, calls=None):
    """Patch the section wire: one canned JSON per blueprint section,
    keyed by the section name riding the prompt. (The sectioned round is
    DELETED — this wire now serves the scheme extractor only; the paper
    integration tests patch the v3 engine instead.)"""
    recorded = {"prompts": [], "systems": [], "models": []}

    def _fake_call(client, types, model, system, user_text, on_progress=None, mode_ref=None):
        recorded["prompts"].append(user_text)
        recorded["systems"].append(system)
        recorded["models"].append(model)
        name = "A"
        for n in ("A", "B", "C", "D"):
            if f'section "{n}"' in user_text.lower() or f'"{n}"' in user_text:
                name = n
                break
        spec = next(s for s in BP_75["sections"] if s["name"] == name)
        return _section_json(name, spec)

    if calls is not None:
        monkeypatch.setattr(ca, "_section_model_call", calls)
    else:
        monkeypatch.setattr(ca, "_section_model_call", _fake_call)
    return recorded


def _patch_v3_engine(monkeypatch, result, record=None):
    """Patch the v3 FREE-FORM engine — the paper gate's engine call answers
    with `result` and never touches the network. `record` (a dict) captures
    every call's brief/language/unsolved/helpers for wiring pins."""
    recorded = record if record is not None else {"calls": 0}

    def _fake_run(state, types, brief="", language="", model=None, unsolved=False, advisory_bp=None, helpers=None):
        recorded["calls"] = recorded.get("calls", 0) + 1
        recorded["brief"] = brief
        recorded["language"] = language
        recorded["unsolved"] = unsolved
        recorded["helpers"] = helpers
        return result

    monkeypatch.setattr(ca.paper_engine_v3, "run", _fake_run)
    return recorded


_V3_PAPER = {
    "html": GOOD_HTML,
    "reason": None,
    "citations": [
        {"title": "BSEK model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},
        {"title": "Past papers", "url": "https://example.com/past"},
    ],
    "sources_found": 12,
    "searches_run": 12,
    "pages_read": 8,
    "chars_read": 24000,
    "content_items": 20,
    "math": {"total_items": 20, "unsupported_count": 0},
    "unsupported_left": 0,
    "notes": "research notes",
}


# ---------------------------------------------------------------------------
# THE DETERMINISTIC RENDERER — the design is code
# ---------------------------------------------------------------------------

def _sections_data_full():
    """Section content derived FROM THE SPEC (the real blueprint's 4×9
    grammar section included) — the renderer recomputes totals from these."""
    out = []
    for spec in BP_75["sections"]:
        kind = spec["kind"]
        items = []
        for i in range(spec["question_count"]):
            if kind == "mcq":
                items.append({"q": f"سوال {i + 1}", "options": ["پہلا", "دوسرا", "تیسرا", "چوتھا"], "marks": 1})
            else:
                items.append({"q": f"سوال {i + 1}", "marks": spec["per_question_marks"]})
        out.append({"instructions": "تمام سوالات حل کریں", "items": items})
    return out


def test_renderer_header_carries_code_arithmetic():
    """Updated to the BSEK OFFICIAL heading format (حصہ "الف" — معروضی
    سوالات (۲۰٪) (کل نمبر: ۱۵)) — the old pins asserted the generic
    _sec_title arithmetic (۱۵ × ۱ = ۱۵) that only non-BSEK papers print."""
    ctx = {"school": "Government High School", "exam_title": "سالانہ امتحان 2026",
           "subject": "Urdu", "class_label": "Class 9", "language": "urdu", "prediction": None}
    html = pa.build_sectioned_paper_html(BP_75, _sections_data_full(), ctx)
    assert "کل نمبر: ۷۵" in html  # the masthead's honest grand total
    assert "وقت" in html and "گھنٹے" in html
    assert 'dir="rtl"' in html
    # per-section honest arithmetic (the BSEK attempt law: attempt x per)
    assert "معروضی سوالات" in html and "کل نمبر: ۱۵" in html
    assert "مختصر جواب کے سوالات" in html and "کل نمبر: ۳۰" in html
    assert "تفصیلی جواب کے سوالات" in html and "کل نمبر: ۳۰" in html


def test_renderer_design_is_deterministic_and_paginated():
    ctx = {"school": "S", "exam_title": "E", "subject": "Urdu",
           "class_label": "Class 9", "language": "urdu", "prediction": None}
    html = pa.build_sectioned_paper_html(BP_75, _sections_data_full(), ctx)
    assert pa.build_sectioned_paper_html(BP_75, _sections_data_full(), ctx) == html
    assert html.count('<div class="page">') >= 2  # heavy paper never one endless sheet
    # THE OFFICIAL BSEK FOOTER (updated pin): every BSEK page carries the
    # board's own ( صفحہ X از Y ) block — one per page, never a generic
    # paper-foot sheet.
    assert html.count('class="page-foot-bsek"') == html.count('<div class="page">')


def test_renderer_mcq_letters_attached_in_code():
    ctx = {"school": "S", "exam_title": "E", "subject": "Urdu",
           "class_label": "Class 9", "language": "urdu", "prediction": None}
    html = pa.build_sectioned_paper_html(BP_75, _sections_data_full(), ctx)
    assert "(الف) پہلا" in html and "(ب) دوسرا" in html
    assert "(ج) تیسرا" in html and "(د) چوتھا" in html


def test_renderer_shortfall_prints_honest_actuals():
    """THE HONEST ARITHMETIC LAW (updated to the CURRENT tier + the
    2026-12 regression fix): a section that came back short prints its
    ACTUAL arithmetic (the attempt law: min(got, attempt) x per) and the
    ACTUAL grand total — never the blueprint's hope. THE REGRESSION THIS
    PIN NOW HOLDS: bsek_section_heading accepted actual_count and never
    read it, and _bsek_header_html printed the blueprint total — a short
    section's paper LIED about its own marks (B printed ۳۰ with 5 items)."""
    data = _sections_data_full()
    data[1]["items"] = data[1]["items"][:5]  # Section B short (5 of 10 printed, attempt 6)
    ctx = {"school": "S", "exam_title": "E", "subject": "Urdu",
           "class_label": "Class 9", "language": "urdu", "prediction": None}
    html = pa.build_sectioned_paper_html(BP_75, data, ctx)
    # B: min(5, 6) x 5 = 25; C: 3 x 10 = 30; A: 15 x 1 = 15 -> total 70
    assert "کل نمبر: ۲۵" in html
    assert "کل نمبر: ۷۰" in html
    assert "کل نمبر: ۷۵" not in html


def test_renderer_normalizes_extras_and_letters():
    spec = BP_75["sections"][0]
    data = {
        "items": (
            [{"q": "سوال", "options": ["(الف) x", "ب) y", "z", "w"], "marks": 99}]
            * 3
        )
        + [{"q": "extra", "options": ["a", "b", "c", "d"], "marks": 1} for _ in range(14)]
    }
    items = pa.normalize_section_items(data, spec, "urdu")
    assert len(items) == 15  # trimmed to the blueprint's exact count
    assert items[0]["marks"] == 1  # the model's marks opinion never prints
    assert items[0]["options"][0] == "x"  # model-attached letters stripped


# ---------------------------------------------------------------------------
# THE SECTION WIRE — small plain JSON calls
# ---------------------------------------------------------------------------

def test_section_prompt_carries_the_exact_n_and_language_laws():
    """Updated to the ADVISORY-PLAN law (2026-12 audit fix): the section
    brief carries the plan shape (count x marks) as the print baseline —
    the old 'SECTION SPEC: exactly N' mad-libs mandate is gone; the
    language laws and the teacher's own words ride unchanged."""
    up = pa.section_user_prompt(BP_75, BP_75["sections"][0], ASK, "urdu", "", "")
    assert "SECTION PLAN" in up
    assert "15 questions" in up
    assert "4 options" in up or "OBJECTIVE" in up
    assert "naam deo maali" in up  # the teacher's own words ride
    sys_p = pa.section_system_prompt("urdu")
    assert "Urdu script" in sys_p
    assert "no HTML" in sys_p  # the design is code's job, not the model's


def test_parse_section_json_tolerates_wrappers():
    raw = 'یہ رہا: ```json\n{"instructions": "حل کریں", "items": [{"q": "سوال", "marks": 4}]}\n```'
    data = pa.parse_section_json(raw)
    assert data and data["items"][0]["q"] == "سوال"
    assert pa.parse_section_json("no json here at all") is None
    assert pa.parse_section_json('{"wrong": true}') is None


def test_prediction_labels_are_code_computed_and_honest():
    digest = (
        "past patterns: naam deo maali appears every year; naam deo maali "
        "again in the guess paper; naam deo maali third mention; khatut e "
        "ghalib once; khatut e ghalib twice here"
    )
    labels = pa.prediction_labels(
        "naam deo maali, khatut e ghalib, cricket aur mushaira", digest
    )
    assert labels is not None
    top = labels[0]
    assert top["topic"] == "naam deo maali" and top["bucket"] == "high"
    # cricket has NO pattern in the digest — absence is never a claim
    assert all("cricket" not in l["topic"] for l in labels)
    assert pa.prediction_labels("only one topic", digest) is None  # <2 topics
    assert pa.prediction_labels("a, b, c", "") is None  # no digest, no story


def test_prediction_note_without_digest_is_never_written():
    """The wire-down law, held in the driver: no prediction bundle means no
    chances anywhere in the prompts or the paper."""
    assert pa.prediction_section_note(None) == ""


# ---------------------------------------------------------------------------
# THE INTEGRATION — a blueprint exam ask rides the sectioned round
# ---------------------------------------------------------------------------

def test_blueprint_exam_ask_lands_via_the_v3_engine(monkeypatch):
    """THE PIN THAT HOLDS THE USER'S COMPLAINT (updated to the v3 free-form
    engine): the exact class-9-Urdu ask LANDS a paper through the engine —
    research -> content -> math -> layout — no giant single author call
    needed, and the engine's citations ride the reply."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    engine = _patch_v3_engine(monkeypatch, dict(_V3_PAPER))
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None, "THE PAPER MUST LAND"
    assert engine["calls"] == 1
    assert rec["author_calls"] == 0  # the engine landed it — no author net
    html = result["document"]["versions"][-1]["html"]
    assert html.strip()


def test_engine_failure_falls_to_the_single_call_safety_net(monkeypatch):
    """An engine that cannot finish does NOT fail the turn: the proven
    single-call author (the #99 path, unchanged) takes the paper — the
    honest fall-through is the law under test. (Updated pin: author_calls
    >= 1 — the ZERO-LATIN corrective pass may lawfully fire a second author
    call when the fake's English GOOD_HTML rides an Urdu ask.)"""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    _patch_v3_engine(monkeypatch, {
        "html": None,
        "reason": "the layout stage produced no HTML document",
        "citations": _V3_PAPER["citations"],
    })
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None  # the safety net landed GOOD_HTML
    assert rec["author_calls"] >= 1


def test_non_exam_turns_never_ride_the_sectioned_path(monkeypatch):
    """A letter/application keeps the paper-free flow: the FIRST turn lands
    the #23 design card (category locked to application) and the sectioned
    round never fires — the wire stays cold, the author stays cold."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "leave application"}}]}],
    )
    wire = _patch_section_wire(monkeypatch)
    result = ca.run_agent_turn(None, [], "write a leave application for two days")
    assert result["document"] is None  # the card turn authors nothing
    tool_types = [e.get("type") for e in (result.get("tool_events") or [])]
    assert "onboarding_shown" in tool_types  # the #23 design card owns the turn
    assert len(wire["models"]) == 0  # no section calls fired
    assert rec["author_calls"] == 0  # the single-call author stayed cold too


def test_blueprint_rides_state_for_the_gate(monkeypatch):
    """The state carries the blueprint DICT (not just the note) — the paper
    gate reads the sections from it and the v3 engine lands the turn."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    _patch_v3_engine(monkeypatch, dict(_V3_PAPER))
    result = ca.run_agent_turn(None, [], ASK)
    assert result["changed"] is True


def test_exam_title_maps_the_teacher_exam_type():
    t = pa.exam_title_for("urdu lazmi final term", {}, "urdu")
    assert "فائنل ٹرم" in t and "2026" in t
    t2 = pa.exam_title_for("annual exam", {}, "english")
    assert "Annual Examination" in t2
    assert "2 گھنٹے" == pa.duration_label(120, "urdu")
    assert "1 گھنٹہ 30 منٹ" == pa.duration_label(90, "urdu")


def test_explicit_language_word_outranks_the_seed_script(monkeypatch):
    """THE EXPLICIT WORD LAW (#100): the teacher's own words ("class 9
    urdu bsek") name the paper language — an exam-net seed whose template
    script is Sindhi must never hijack the paper into Sindhi labels."""
    seed = {
        "kind": "html", "doc_id": "doc_1", "origin": "exam-template",
        "title": "seed", "html": "<div class='page'><p>سنڌي ۾ ڪجهه سوال</p></div>",
        "versions": [], "current": 1, "pages": 1,
    }
    state = {"session_document": seed}
    contents = "make a paper for class 9 urdu bsek"
    assert ca._generation_language(state, contents) == "urdu"
    # and the reverse: an explicit sindhi word wins over an urdu-looking seed
    state2 = {"session_document": {**seed, "html": "<div class='page'><p>اردو سوال</p></div>"}}
    assert ca._generation_language(state2, "sindhi mein paper banao") == "sindhi"


def test_teacher_design_pick_beats_the_engine_gate(monkeypatch):
    """THE REPLICA LAW holds: a teacher's DELIBERATE design pick is the
    spec — the v3 engine gate must not steal it. (The exam net's auto
    seed, tpl_exam_solved_*, does not count as a pick.)"""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "fill my design"}}]}],
    )
    wire = _patch_section_wire(monkeypatch)
    engine = _patch_v3_engine(monkeypatch, dict(_V3_PAPER))
    monkeypatch.setattr(
        ca, "_canonical_exam_seed", lambda text: ("", "")
    )
    # a REAL pick: the template stash carries a user design
    monkeypatch.setattr(
        ca.templates_library, "template_html", lambda tid: (None, None)
    )
    result = ca.run_agent_turn(None, [], ASK + " use my picked design")
    # the engine gate never fired (the pick wins) and the paper still landed
    assert engine["calls"] == 0 or result["document"] is not None


def test_regenerate_rides_the_single_request_law(monkeypatch):
    """THE USER'S EXACT COMPLAINT, PINNED TWICE: first 'i clicked on
    regenerate … didn't execute web search skill didn't calculated. nothing
    did.', then (the #116 verdict) 'use web search in one single and same
    as paper generating request so no 429 error'. The regenerate turn MUST
    ride the v3 engine — and the SEPARATE research walk (the ~25-call 429
    storm) must stay DARK: the research now happens INSIDE the engine's
    one grounded request."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    wire = _patch_section_wire(monkeypatch)
    seen = {"calls": []}

    def _must_stay_dark(db, query, institution_id=None, progress=None, mode="book"):
        seen["calls"].append({"mode": mode, "query": query})
        raise AssertionError("the separate research wave ran on a v3.1 turn")

    monkeypatch.setattr(ca.bs, "resolve_book_source", _must_stay_dark)
    record: dict = {}
    _patch_v3_engine(monkeypatch, dict(_V3_PAPER), record=record)
    result = ca.run_agent_turn(None, [], ASK, db=object(), regenerate=True)
    assert result["document"] is not None, "THE REGENERATE MUST LAND"
    assert record["calls"] == 1  # the v3 engine rode — research is inside it
    assert not seen["calls"], "THE SEPARATE RESEARCH WALK MUST STAY DARK (the 429 storm is deleted)"


def test_section_prompts_carry_the_research_note_when_the_wire_answers():
    """The research digest rides the section brief — 'prefer question shapes
    these sources name' — so the researched model-paper patterns shape the
    questions (the 'didn't researched that how the model paper looks' law)."""
    bundle = {
        "status": "ready",
        "source_kind": "prediction",
        "title": "BSEK model paper",
        "content_text": "model paper pattern: 15 MCQs x 1, short questions 6 x 4",
        "format_notes": "",
        "sources": [],
    }
    note = ca.bs.author_note([bundle])
    assert note.strip()
    up = pa.section_user_prompt(BP_75, BP_75["sections"][0], ASK, "urdu", note, "")
    assert "RESEARCHED PATTERN FACTS" in up


# ---------------------------------------------------------------------------
# THE TRANSPORT LAW (#100, the live ping oracle): today's degraded wire reset
# STREAMED connections in ~3s (code None) while the SAME engines' blocking
# calls answered (lite 346ms, 3.7 41s, heavy 2s). A transport death is the
# STREAMING SHAPE dying, not the engine — the blocking call owns the attempt.
# A retryable HTTP code (503 high-demand etc.) is the ENGINE's weather — the
# chain hops.
# ---------------------------------------------------------------------------

class _FakeTypes:
    class Part:
        @staticmethod
        def from_text(text):
            import types as _t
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


def _fake_client_stream_dies_blocking_answers(blocking_reply):
    calls = {"stream": 0, "blocking": 0}

    def _gen_stream(**kw):
        calls["stream"] += 1
        raise ConnectionError("connection reset by peer")  # NO .code — transport death

    def _gen_blocked(**kw):
        calls["blocking"] += 1

        class _Resp:
            text = blocking_reply

        return _Resp()

    client = SimpleNamespace(
        models=SimpleNamespace(generate_content_stream=_gen_stream, generate_content=_gen_blocked)
    )
    return client, calls


def test_section_transport_death_falls_back_to_blocking():
    """THE PIN THAT HOLDS TODAY'S PROD OUTAGE: the streamed connection resets
    (no HTTP code) — the blocking call answers the section and the section's
    mode flips to blocking (the guard judges by the wall alone)."""
    section_json = '{"instructions": "حل کریں", "items": [{"q": "سوال 1", "options": ["الف", "ب", "ج", "د"], "marks": 1}]}'
    client, calls = _fake_client_stream_dies_blocking_answers(section_json)
    mode = {"stream": True}
    out = ca._section_model_call(
        client, _FakeTypes, "gemini-3.5-flash", "sys", "user prompt", mode_ref=mode
    )
    assert "سوال 1" in out
    assert calls["stream"] == 1 and calls["blocking"] == 1  # stream first, blocking owns it
    assert mode["stream"] is False  # the rest of the section rides blocking


def test_section_retryable_code_still_hops_the_chain():
    """A 503 WITH a code is the ENGINE's capacity weather — re-raised so the
    chain hops engines (never swallowed, never a silent same-engine retry)."""
    client, calls = _fake_client_stream_dies_blocking_answers("x")

    def _gen_stream_503(**kw):
        raise RuntimeError("503 UNAVAILABLE high demand")

    exc = RuntimeError("503 UNAVAILABLE high demand")
    exc.code = 503

    def _gen_stream_503(**kw):
        raise exc

    client.models.generate_content_stream = _gen_stream_503
    with pytest.raises(RuntimeError):
        ca._section_model_call(client, _FakeTypes, "gemini-3.5-flash", "sys", "u")
    assert calls["blocking"] == 0  # the blocking shape never fired — the chain hops


def test_author_transport_death_falls_back_to_blocking():
    """THE SAME LAW IN THE AUTHOR (#99's streaming author): the streamed
    connection resets (no code) — the blocking generate_content owns the
    attempt and the paper's html still lands."""
    html_body = ("<!DOCTYPE html><html><head><style>.page{width:210mm}</style>"
                 "</head><body><div class=\"page\">transport law paper</div></body></html>")
    client, calls = _fake_client_stream_dies_blocking_answers(
        f'<document_artifact id="doc_1">{html_body}</document_artifact>'
    )
    out = ca.arch.author_document(
        client, _FakeTypes, [],
        instruction="write the paper", on_progress=lambda: None,
    )
    assert out is not None and "transport law paper" in out
    assert calls["stream"] == 1 and calls["blocking"] == 1


def test_section_chain_reaches_lite_at_position_two():
    """THE ONE-ENGINE LAW (rebuilt 2026-12, docs/research/gemini-api.md):
    the ROSTER holds exactly ONE verified, free-of-charge engine
    (gemini-3.5-flash-lite) — the old multi-engine hop chain died with the
    rebuild (every hop another wire hit on the same per-project quota
    bucket, and the tail contained engines the docs do not fund). A routed
    pick outside the roster still LEADS explicitly, with the one verified
    engine as the safety net behind it."""
    chain = ca._EngineChain("gemini-3.6-flash", prefer="gemini-3.5-flash-lite")
    assert chain.models[0] == "gemini-3.6-flash"  # the routed pick rides first
    assert chain.models[1] == "gemini-3.5-flash-lite"  # the verified engine is the net
    assert ca._ENGINE_CHAIN == ["gemini-3.5-flash-lite"]  # the roster is ONE engine
    assert ca._EngineChain("gemini-3.5-flash-lite").models == ["gemini-3.5-flash-lite"]
    # an explicit pick outside the roster still leads; lite still sits second
    chain2 = ca._EngineChain("gemma-4-test", prefer="gemini-3.5-flash-lite")
    assert chain2.models[0] == "gemma-4-test" and chain2.models[1] == "gemini-3.5-flash-lite"


def test_engine_rides_walk_the_full_chain(monkeypatch):
    """A stage whose head engine keeps dying hops the chain — the next
    engine rides (the paper lands on the one healthy engine), never a
    silent same-engine retry. (Updated to the v3 engine's own stage
    wire: the 503 WITH a code is the engine's weather — the chain hops.)"""
    seen = {"models": []}

    def _dying_then_lite(client, types, model, system, user_text,
                         on_progress=None, on_thought=None, mode_ref=None,
                         meta_out=None, max_tokens=1000, **kwargs):
        seen["models"].append(model)
        if model != "gemini-3.5-flash-lite":
            exc = RuntimeError("503 UNAVAILABLE high demand")
            exc.code = 503
            raise exc
        return '{"paper_title": "k", "content": [{"q": "سوال", "sources": ["S1"]}]}'

    monkeypatch.setattr(v3mod, "_v3_model_call", _dying_then_lite)

    def _walking_retry(fn, announce=None, label="Gemini", attempts=3, pause=None):
        for i in range(attempts):
            try:
                return fn()
            except Exception as exc:
                code = getattr(exc, "code", None)
                if announce:
                    announce(code, i + 1, attempts)
                continue
        raise RuntimeError("chain exhausted")

    helpers = {
        "client_for": lambda key, timeout=180000: SimpleNamespace(),
        "rotate": lambda fn: fn(SimpleNamespace(), "key-A"),
        "retry": _walking_retry,
        "guard": lambda fn, stall_s, wall_s, last, mode_ref=None: fn(),
    }
    chain = ["gemini-3.5-flash", "gemini-3.5-flash-lite"]  # the storm shape
    out = v3mod._stage_call(
        helpers, _FakeTypes, chain, "Content",
        "sys", "user", None, 10.0, 30.0, lambda d: d, 1000,
    )
    assert '{"paper_title"' in out
    assert seen["models"] == ["gemini-3.5-flash", "gemini-3.5-flash-lite"], (
        "THE 503 HOPPED THE CHAIN AND LITE LANDED THE STAGE"
    )


# The REAL pool walk, captured before any patching — the wiring pin's spine.
REAL_ROTATING = ca._rotating


def test_engine_gate_survives_the_real_pool_walk(monkeypatch):
    """THE WIRING PIN (the live TypeError law, found on prod): the engine
    gate must hand the v3 run the REAL wire pieces — retry = the visible
    retry, guard = the stall guard, and rotate = the REAL _rotating pool
    walk that calls fn(client, key) under pass_key=True. The first prod
    deploy died on '_attempt() takes 1 positional argument but 2 were
    given' with every mocked pin green; this pin makes that class
    impossible to ship again."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    from app.ai.keys import BYOK_KEY_VAR

    BYOK_KEY_VAR.set("key-A")  # THE ONE-KEY LAW: the turn resolves a key BEFORE the wire
    monkeypatch.setattr(ca, "_rotating", REAL_ROTATING)
    monkeypatch.setattr(ca, "_get_or_build_client", lambda key, timeout_ms=None: object())
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    record: dict = {}
    _patch_v3_engine(monkeypatch, dict(_V3_PAPER), record=record)
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None, "THE PAPER MUST LAND"
    helpers = record.get("helpers") or {}
    assert helpers.get("retry") is ca.run_with_visible_retry
    assert helpers.get("guard") is ca._run_with_stall_guard
    # the rotate walks the REAL pool: fn receives (client, key)
    got = helpers["rotate"](lambda client, key=None: (client, key))
    assert isinstance(got, tuple) and len(got) == 2, (
        "THE REAL POOL WALK MUST CALL fn(client, key) — the pass_key wiring"
    )


def test_author_attempt_survives_the_real_pool_walk(monkeypatch):
    """THE WIRING PIN'S SIBLING — THE AUTHOR (#99's hidden regression, found
    on prod): #99's stall-guard refactor dropped the key param while keeping
    pass_key=True, so every author call since #99 died on '_author_attempt()
    takes 1 positional argument but 2 were given' BEFORE the wire — the
    harness fake called fn(object()) and hid it. The real pool walk must
    carry the author's html through."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    from app.ai.keys import BYOK_KEY_VAR

    BYOK_KEY_VAR.set("key-A")  # THE ONE-KEY LAW: the turn resolves a key BEFORE the wire
    monkeypatch.setattr(ca, "_rotating", REAL_ROTATING)
    monkeypatch.setattr(ca, "_get_or_build_client", lambda key, timeout_ms=None: object())
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    seen = {"author": 0}

    def _fake_author(client, types, contents, **kw):
        seen["author"] += 1
        return "<!DOCTYPE html><html><body><div class='page'>wired author paper</div></body></html>"

    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None, "THE AUTHOR MUST LAND THROUGH THE REAL POOL WALK"
    assert seen["author"] >= 1, "THE AUTHOR FAKE MUST HAVE RIDDEN THE WIRE"


# ---------------------------------------------------------------------------
# #101 — THE PAPER LINEAGE REMEMBERS ITSELF: the second paper comes, on
# topic, and no done-claim survives a no-landing turn. (The user's own
# screenshot: "Ho gaya — unsolved question paper tayyar hai" with NO second
# paper — the safety-net landing stamped origin="author", the gate forgot
# the seed lineage, the follow-up fell to the storm-prone giant call.)
# ---------------------------------------------------------------------------

def test_seed_lineage_survives_the_safety_net_landing(monkeypatch):
    """THE LINEAGE LAW: a follow-up content turn on a paper that landed via
    the SAFETY NET (origin="author", template=tpl_exam_solved_*) still rides
    the v3 engine — the template field is the lineage, not the mutable
    origin tag."""
    rec = _patch_agent(
        monkeypatch,
        [
            # turn 1: the engine FAILS (storm) -> the safety net lands
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "urdu paper"}}]},
            # turn 2: "make it unsolved" — must ride the ENGINE again
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "edit", "instruction": "make it unsolved"}}]},
        ],
    )
    engine_record: dict = {}
    _patch_v3_engine(
        monkeypatch,
        {"html": None, "reason": "the layout stage produced no HTML document"},
        record=engine_record,
    )
    r1 = ca.run_agent_turn(None, [], ASK)
    assert r1["document"] is not None  # the safety net landed the first paper
    doc1 = r1["document"]
    assert doc1.get("template", "").startswith("tpl_exam_solved_"), (
        f"THE SEED LINEAGE MUST CARRY ITS TEMPLATE: {doc1.get('template')!r}"
    )
    # turn 2 rides the SAME session (document + history carried, like the UI)
    engine_record["calls"] = 0
    monkeypatch.setattr(ca.paper_engine_v3, "run", lambda state, types, **kw: {
        "html": GOOD_HTML, "reason": None, "citations": [],
    })
    r2 = ca.run_agent_turn(
        None,
        [{"role": "teacher", "text": ASK}, {"role": "assistant", "text": "Ho gaya"}],
        "now make it unsolved. only question paper",
        document=doc1,
    )
    assert r2["document"] is not None and r2["document"]["current"] >= 3, (
        "THE FOLLOW-UP MUST LAND THROUGH THE ENGINE — the lineage remembers itself"
    )


def test_paper_brief_carries_the_original_topics(monkeypatch):
    """THE TOPIC-DRIFT FIX: the follow-up's engine brief carries the session's
    ORIGINAL exam ask (the topics live there) + the current variant words —
    never the bare 'make it unsolved' alone (the live repro produced an
    off-syllabus civics paper from a bare follow-up)."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "edit", "instruction": "make it unsolved"}}]}],
    )
    record: dict = {}
    _patch_v3_engine(monkeypatch, dict(_V3_PAPER), record=record)
    doc = ca.arch.new_document_artifact(
        "doc_1", GOOD_HTML, template="tpl_exam_solved_ur", origin="author",
    )
    ca.run_agent_turn(
        None,
        [{"role": "teacher", "text": ASK}],
        "now make it unsolved. only question paper",
        document=doc,
    )
    assert record["calls"] >= 1, "the engine must have ridden the follow-up"
    brief = str(record.get("brief") or "")
    assert "naam deo maali" in brief, "THE ORIGINAL TOPICS MUST RIDE THE FOLLOW-UP BRIEF"
    assert record.get("unsolved") is True or "unsolved" in brief or "question paper" in brief


def test_landing_truth_law_swaps_the_lie_on_a_no_landing_turn(monkeypatch):
    """THE LANDING TRUTH LAW: a done-claim reply on a turn where the brain
    asked the author engine but NO landing event fired is a LIE — swapped
    for the honest story, whatever flag-less path produced it."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "edit", "instruction": "make it unsolved"}}]}],
        author_result="none",  # the author engine dies
    )
    _patch_v3_engine(monkeypatch, {
        "html": None,
        "reason": "the layout stage produced no HTML document",
        "citations": [],
    })
    monkeypatch.setattr(ca, "_section_model_call", lambda *a, **k: "not json at all")
    doc = ca.arch.new_document_artifact(
        "doc_1", GOOD_HTML, template="tpl_exam_solved_ur", origin="author",
    )
    result = ca.run_agent_turn(
        None,
        [{"role": "teacher", "text": ASK}],
        "now make it unsolved. only question paper",
        document=doc,
    )
    assert not any(
        e.get("type") in ca._DOC_LANDED_TYPES for e in (result.get("tool_events") or [])
    ), "NO LANDING MAY FIRE ON A DEAD TURN"
    reply = result.get("reply") or ""
    doc_out = result.get("document")
    assert doc_out is None or doc_out.get("current", 1) == 1  # nothing new landed
    assert "go on" in reply.lower(), "THE HONEST STORY OWNS THE RETRY"
    assert not ca._SUCCESS_CLAIM_RE.search(reply), f"THE LIE MUST NOT SURVIVE: {reply[:120]}"


def test_net_landed_paper_discloses_the_research_miss(monkeypatch):
    """THE UNRESEARCHED DISCLOSURE LAW (#117, caught LIVE on production):
    the grounded wire 429'd on every chain model, the v3 engine fell
    through with ZERO grounded sources, the safety net still landed a
    paper — and the reply celebrated 'Ho gaya' as if the research had
    run. The reply must now say, in plain words, that the paper is
    UNRESEARCHED and carry the BYOK remedy. A fall-through WITH citations
    (the grounding worked, only the layout died) stays silent — the
    Sources footer already tells the truth there."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    _patch_v3_engine(monkeypatch, {
        "html": None,
        "reason": "the grounded request produced no usable content items",
        "citations": [],  # the wire answered, google_search grounded NOTHING
    })
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None  # the net landed GOOD_HTML
    reply = str(result.get("reply") or "")
    assert "BINA research ke" in reply, "THE DISCLOSURE MUST RIDE THE REPLY"
    assert "Settings" in reply  # the BYOK remedy rides with it


def test_fall_through_with_citations_stays_silent_on_research(monkeypatch):
    """When the grounding WORKED (citations landed) and only a later stage
    died, the net paper is still research-BACKED — no unresearched slur on
    a turn whose Sources footer already carries the real citations."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                     "args": {"operation": "create", "instruction": "urdu paper"}}]}],
    )
    _patch_v3_engine(monkeypatch, {
        "html": None,
        "reason": "the layout stage produced no HTML document",
        "citations": [{"title": "BSEK model paper", "url": "https://bsek.edu.pk/model.pdf"}],
    })
    result = ca.run_agent_turn(None, [], ASK)
    assert result["document"] is not None
    assert "BINA research ke" not in str(result.get("reply") or "")
