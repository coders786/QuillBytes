from types import SimpleNamespace as Obj
import pytest
from google.genai import types
from app.services import researched_paper as rp
from app.services import compose_agent as ca

BRIEF = {"board_key": "fbise", "board_label": "FBISE", "grade": 9,
         "subject": "Physics", "exam_year": 2026, "ask": "class 9 physics paper 2 marks"}


def make_bundle():
    sources = []
    for n, kind in enumerate(["scheme", "model", "textbook", "past"] + ["scheme"] * 6, 1):
        text = f"Official source number {n}: example evidence about physics exam questions."
        sources.append({"id": f"S{n}", "kind": kind, "url": f"https://fbise.edu.pk/{n}.pdf",
                        "pages": [{"page": 1, "text": text}], "title": f"Source {n}"})
    return {"brief": BRIEF, "sources": sources}


def plan(bundle):
    return {"sections": [{"name": "A", "title": "MCQs", "kind": "mcq",
                           "question_count": 2, "attempt_count": 2, "per_question_marks": 1}],
            "duration_min": 60,
            "evidence": [{"source_id": s["id"], "page": 1, "quote": s["pages"][0]["text"]}
                         for s in bundle["sources"][:4]]}


def test_research_fails_closed_without_grounding():
    with pytest.raises(rp.ResearchIncomplete, match="prediction"):
        rp.research(BRIEF, search=lambda *_: [], read=lambda *_: None)


def test_non_allowlisted_and_private_destinations_are_never_eligible():
    for url in ("http://fbise.edu.pk/x", "https://fbise.edu.pk.evil.test/x",
                "https://127.0.0.1/", "https://fbise.edu.pk:8443/", "https://x@fbise.edu.pk/"):
        assert not rp._official_url(url, "fbise")
    assert rp._official_url("https://fbise.edu.pk/paper.pdf", "fbise")


def test_source_citations_and_marks_must_match():
    bundle = make_bundle()
    assert rp.validate_blueprint(plan(bundle), bundle, 2)["total_marks"] == 2
    bad = plan(bundle)
    bad["evidence"][0]["quote"] = "This is a fabricated quotation that is not in the source."
    with pytest.raises(rp.ResearchIncomplete, match="citation"):
        rp.validate_blueprint(bad, bundle, 2)
    with pytest.raises(rp.ResearchIncomplete, match="marks"):
        rp.validate_blueprint(plan(bundle), bundle, 50)
    optional = plan(bundle)
    optional["sections"][0]["attempt_count"] = 1
    with pytest.raises(rp.ResearchIncomplete, match="Optional"):
        rp.validate_blueprint(optional, bundle, 2)


def test_plan_requires_real_tool_execution():
    import json
    bundle = make_bundle()
    class Models:
        def __init__(self, executed):
            self.executed = executed
            self.calls = 0
        def generate_content(self, **kwargs):
            self.calls += 1
            if self.calls == 1:
                return Obj(text=json.dumps(plan(bundle)))
            parts = [Obj(executable_code=Obj(), code_execution_result=None),
                     Obj(executable_code=None, code_execution_result=Obj(outcome="OUTCOME_OK", output="PAPER_PLAN_OK:2"))] if self.executed else []
            return Obj(candidates=[Obj(content=Obj(parts=parts))])
    out = rp.plan_with_gemini(bundle, Obj(models=Models(True)), types, "fake", 2)
    assert out["source"] == "research"
    with pytest.raises(rp.ResearchIncomplete, match="code execution"):
        rp.plan_with_gemini(bundle, Obj(models=Models(False)), types, "fake", 2)


def test_author_gate_prevents_generation_if_research_fails(monkeypatch):
    monkeypatch.setattr(ca._settings, "PAPER_RESEARCH_REQUIRED", True)
    monkeypatch.setattr(ca._settings, "SOURCE_SEARCH_ENABLED", True)
    monkeypatch.setattr(rp, "research", lambda _: (_ for _ in ()).throw(rp.ResearchIncomplete("missing official scheme")))
    state = {"intake": {}, "tool_events": [], "_paper_brief": "make fbise class 9 physics paper"}
    artifact, error = ca._author_candidate(state, types, [], "create", "make a paper", "doc_1", "fake", state["_paper_brief"])
    assert artifact is None and "missing official scheme" in error
    assert state["_research_error"] == error


def test_verbatim_textbook_question_requires_exact_page_and_options():
    bundle = make_bundle()
    source = bundle["sources"][2]
    source["pages"][0]["text"] = "Question: What is force? Options: push pull energy mass"
    item = {"q": "What is force?", "options": ["push", "pull", "energy", "mass"],
            "source_id": source["id"], "source_page": 1}
    assert rp.validate_textbook_questions([item], bundle) is None
    assert rp.validate_textbook_questions([{**item, "q": "What is gravity?"}], bundle)
    assert rp.validate_textbook_questions([{**item, "source_page": 2}], bundle)
    assert rp.validate_textbook_questions([{**item, "options": ["invented"]}], bundle)


def test_strict_author_uses_research_gate_and_saves_provenance(monkeypatch):
    import json
    bundle = make_bundle()
    researched_plan = rp.validate_blueprint(plan(bundle), bundle, 2)
    researched_plan.update({"board": "FBISE", "board_key": "fbise", "class_num": 9,
                            "class_band": "matric", "family": "stem", "source": "research"})
    bundle["searched_at"] = "2026-01-01T00:00:00Z"
    monkeypatch.setattr(ca._settings, "PAPER_RESEARCH_REQUIRED", True)
    monkeypatch.setattr(ca._settings, "SOURCE_SEARCH_ENABLED", True)
    monkeypatch.setattr(rp, "research", lambda brief: bundle)
    monkeypatch.setattr(rp, "prediction_with_gemini", lambda *a: {"summary": "", "urls": []})
    monkeypatch.setattr(rp, "plan_with_gemini", lambda *a: researched_plan)
    monkeypatch.setattr(rp, "review_with_gemini", lambda *a: None)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn, pass_key=False: fn(object(), "test") if pass_key else fn(object()))
    monkeypatch.setattr(ca, "_start_turn_heartbeat", lambda *a: None)
    output = {"instructions": "Answer all", "items": [
        {"q": "What is force?", "options": ["push", "pull", "energy", "mass"]},
        {"q": "What is mass?", "options": ["a", "b", "c", "d"]}]}
    monkeypatch.setattr(ca, "_section_model_call", lambda *a, **kw: json.dumps(output))
    state = {"intake": {"subject_name": "Physics"}, "tool_events": [],
             "_paper_brief": "make fbise class 9 physics paper", "_turn_deadline": 0}
    artifact, error = ca._author_candidate(state, types, [], "create", "make paper", "doc_1", "fake", state["_paper_brief"])
    assert error is None
    assert artifact["template"] == "research_standard"
    assert len(artifact["research"]["sources"]) == 10
    assert "What is force?" in artifact["html"]
    assert "PREDICTION SUMMARY" not in artifact["html"]


def test_research_reads_ten_distinct_official_sources_and_all_categories():
    def search(query, limit):
        for kind, suffix in rp.KINDS.items():
            if suffix in query:
                return [{"url": f"https://fbise.edu.pk/{kind}-{i}.pdf", "title": kind} for i in range(2)]
        return []
    def read(url, board):
        return {"url": url, "format": "pdf", "pages": [{"page": 1, "text": f"Unique content for {url}, a genuinely different document."}]}
    bundle = rp.research(BRIEF, search=search, read=read)
    assert len(bundle["sources"]) == 10
    assert {"scheme", "model", "textbook", "past"} <= {s["kind"] for s in bundle["sources"]}
    assert all(s["url"].startswith("https://fbise.edu.pk/") for s in bundle["sources"])


def test_research_does_not_count_duplicate_documents():
    def search(query, limit):
        for kind, suffix in rp.KINDS.items():
            if suffix in query:
                return [{"url": f"https://fbise.edu.pk/{kind}-{i}.pdf"} for i in range(2)]
        return []
    def read(url, board):
        return {"url": url, "pages": [{"page": 1, "text": "Identical copied document content"}]}
    with pytest.raises(rp.ResearchIncomplete, match="read 1 distinct"):
        rp.research(BRIEF, search=search, read=read)


def test_research_is_default_for_new_papers(monkeypatch):
    from app.config import Settings
    monkeypatch.delenv("PAPER_RESEARCH_REQUIRED", raising=False)
    assert Settings(_env_file=None).PAPER_RESEARCH_REQUIRED is True


def test_textbook_context_prioritizes_requested_chapter_pages():
    bundle = make_bundle()
    bundle["brief"] = {**BRIEF, "ask": "Make a paper from chapter 9"}
    bundle["sources"][2]["pages"] = [
        {"page": i, "text": ("Chapter 9 force and motion exercises" if i == 8 else f"Other material page {i}")}
        for i in range(1, 10)
    ]
    context = rp.source_context(bundle)
    assert "Chapter 9 force and motion exercises" in context
    assert "[S3 textbook page 8" in context
