from app.services import paper_author as pa
from app.services import paper_blueprint as pb
from app.services import book_source as bs


def test_blueprint_cache_does_not_reuse_marks_or_time():
    bs.reset_caches()
    a = pb.resolve_blueprint(None, "class 9 physics bsek 75 marks 120 minutes", institution_id="one")
    b = pb.resolve_blueprint(None, "class 9 physics bsek 50 marks 60 minutes", institution_id="one")
    assert a["total_marks"] == 75
    assert b["total_marks"] == 50
    assert a["duration_min"] == 120
    assert b["duration_min"] == 60
    assert b["source"] == "fresh"


def test_blueprint_cache_does_not_cross_institutions():
    bs.reset_caches()
    ask = "class 9 physics bsek 75 marks"
    assert pb.resolve_blueprint(None, ask, institution_id="one")["source"] == "fresh"
    assert pb.resolve_blueprint(None, ask, institution_id="two")["source"] == "fresh"
    assert pb.resolve_blueprint(None, ask, institution_id="one")["source"] == "cache"


def test_section_validation_rejects_incomplete_or_malformed_mcqs():
    spec = {"question_count": 1, "kind": "mcq"}
    assert pa.validate_section_items([], spec)
    assert pa.validate_section_items([{"q": "Question", "options": ["a", "b", "c"]}], spec)
    assert pa.validate_section_items([{"q": "Question", "options": ["a", "b", "c", "a"]}], spec)
    assert pa.validate_section_items([{"q": "Question", "options": ["a", "b", "c", "d"]}], spec) is None


def test_section_validation_rejects_duplicate_questions():
    spec = {"question_count": 2, "kind": "short"}
    assert pa.validate_section_items([{"q": "Explain x"}, {"q": "EXPLAIN  x"}], spec)
