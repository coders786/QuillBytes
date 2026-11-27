"""THE PROBABILITY EDITION + THE MEDIA SOURCE (#94).

User mandate: "Quickly add gemini latest lite flash model for paper and give
it search capabilities and code execution to do probability math to guess
this year paper using maths, data gathered through web like coaching centers
this year and next like 2027 prediction papers. also add media support
basically users can add sources to make the desired document and AI might
intelligently able to read it."

Pinned here, with ZERO live network:
- THE LATEST LITE FOR PAPER: gemini-3.5-flash-lite is a real paper-engine
  pick (registry + resolve roundtrip);
- THE NEXT-YEAR SCAN: find_prediction gathers the next-year (yr + 1, e.g.
  2027) prediction signals alongside this year's, as a merged bundle AND as
  an honest next-year-only bundle when this year's web is silent;
- THE PROBABILITY EDITION: the explicit-ask regex fires on the mandate's own
  phrasings (guess paper / prediction / andaza / 2027 expected) and NOT on a
  plain paper ask; the author note mandates the code-execution math, chance
  labels and the PREDICTION SUMMARY, and carries the next-year signals;
- THE MEDIA SOURCE: an attached PDF's real text rides the author instruction
  (paperclip feeds the writing brain), unreadable attachments digest nothing,
  and the digest builder is honest on empty state.
"""

import io

import pytest
from reportlab.pdfgen import canvas as _pdfcanvas

from app.services import book_source as bs
from app.services import compose_agent as ca
from app.services import pdf_tools


@pytest.fixture(autouse=True)
def _clean_mem():
    bs.reset_caches()
    yield
    bs.reset_caches()


def _result(url, title="t", snippet="s"):
    return {"url": url, "title": title, "snippet": snippet}


def _tiny_pdf(pages: int = 1) -> bytes:
    """A REAL PDF (reportlab) — pypdf text extraction needs real bytes."""
    buf = io.BytesIO()
    c = _pdfcanvas.Canvas(buf)
    for i in range(pages):
        c.drawString(100, 700, f"Solve question {i + 1} of chapter four")
        c.showPage()
    c.save()
    return buf.getvalue()


# ---------------------------------------------------------------------------
# THE LATEST LITE FOR PAPER
# ---------------------------------------------------------------------------

def test_flash_lite_is_a_paper_engine_pick():
    assert "gemini-3.5-flash-lite" in ca.PAPER_MODEL_REGISTRY
    assert ca.resolve_paper_model("gemini-3.5-flash-lite") == "gemini-3.5-flash-lite"


# ---------------------------------------------------------------------------
# THE NEXT-YEAR SCAN
# ---------------------------------------------------------------------------

def test_find_prediction_merges_next_year_signals(monkeypatch):
    """This year's coaches/forums AND next-year prediction links ride ONE
    bundle — the pattern math gets the second signal."""
    def _search(q, n):
        if "2027" in q or "2027 prediction" in q:
            return [
                _result("https://coaching.example.com/2027-english-prediction",
                        "2027 English prediction by academy"),
                _result("https://www.youtube.com/watch?v=nyABC123456", "video — never next-year"),
            ]
        if q.startswith("youtube "):
            return [_result("https://www.youtube.com/watch?v=coachABC123", "2026 guess paper")]
        return [_result("https://forum.example.com/guess-2026", "Guess Papers 2026")]

    monkeypatch.setattr(bs, "search_web", _search)

    def _fetch(url, max_bytes=0):
        class _R:
            headers = {"content-type": "text/html"}
            text = "<html><body>" + ("important repeated question. " * 200) + "</body></html>"

        return _R()

    monkeypatch.setattr(bs, "_fetch", _fetch)
    b = bs.find_prediction("class 10 english", year=2026)
    assert b is not None and b["source_kind"] == "prediction"
    kinds = [m["kind"] for m in b["material"]]
    assert "coach_video" in kinds and "forum" in kinds and "next_year" in kinds
    ny = [m for m in b["material"] if m["kind"] == "next_year"]
    assert len(ny) == 1 and "2027" in ny[0]["url"]
    assert "2027" in b["format_notes"]


def test_find_prediction_next_year_only_bundle(monkeypatch):
    """This year's web silent + a next-year answer = the honest forward-only
    bundle (never None when the 2027 circuit spoke)."""
    def _search(q, n):
        if "2027" in q:
            return [_result("https://coaching.example.com/2027-paper", "2027 prediction")]
        return []

    monkeypatch.setattr(bs, "search_web", _search)
    monkeypatch.setattr(bs, "_fetch", lambda *a, **k: None)
    b = bs.find_prediction("class 9 physics", year=2026)
    assert b is not None and b["source_kind"] == "prediction"
    assert "2027" in b["title"]
    assert all(m["kind"] == "next_year" for m in b["material"])


# ---------------------------------------------------------------------------
# THE PROBABILITY EDITION
# ---------------------------------------------------------------------------

def test_prediction_ask_regex_fires_on_the_mandates_words():
    hits = [
        "make a guess paper of class 10 english",
        "2027 prediction paper banao",
        "expected questions for board exam",
        "andaza paper class 9 math ka",
        "mujhe yeh paper ka prediction chahiye",
        "most probable questions of physics",
    ]
    for t in hits:
        assert ca._PREDICTION_ASK_RE.search(t), t


def test_prediction_ask_regex_stays_off_a_plain_paper():
    assert not ca._PREDICTION_ASK_RE.search("make a class 6 math paper")
    assert not ca._PREDICTION_ASK_RE.search("write an application to the headmaster")


def test_prediction_math_note_mandates_the_code_execution_math():
    note = ca._PREDICTION_MATH_NOTE
    assert "code-execution" in note
    assert "likelihood percentage" in note
    assert "PREDICTION SUMMARY" in note
    assert "WAIVED" in note  # the constitution's no-claims rule is lifted here


def test_next_year_note_formats_the_second_signal():
    b = {
        "material": [
            {"kind": "next_year", "title": "2027 prediction",
             "url": "https://coaching.example.com/2027", "excerpt": "grammar heavy"},
            {"kind": "coach_video", "title": "video", "url": "https://youtu.be/x"},
        ]
    }
    note = ca._next_year_note(b)
    assert "NEXT-YEAR SIGNALS" in note
    assert "2027 prediction" in note
    assert "coach_video" not in note  # only next_year items ride this note
    assert "grammar heavy" in note


def test_next_year_note_empty_without_signals():
    assert ca._next_year_note({"material": [{"kind": "forum", "title": "x"}]}) == ""
    assert ca._next_year_note({}) == ""


# ---------------------------------------------------------------------------
# THE MEDIA SOURCE
# ---------------------------------------------------------------------------

def test_pdf_text_digest_reads_real_pages():
    data = _tiny_pdf(2)
    out = pdf_tools.extract_text_digest(data, max_pages=5, max_chars=2000)
    assert "[page 1]" in out and "question 1" in out
    assert "[page 2]" in out and "question 2" in out


def test_pdf_text_digest_caps_pages_and_marks_the_rest():
    data = _tiny_pdf(4)
    out = pdf_tools.extract_text_digest(data, max_pages=2, max_chars=2000)
    assert "[page 1]" in out and "[page 3]" not in out
    assert "4 pages total" in out


def test_pdf_text_digest_honest_on_garbage_and_empty():
    assert pdf_tools.extract_text_digest(b"") == ""
    assert pdf_tools.extract_text_digest(b"not a pdf at all") == ""


def test_attached_pdf_digests_build_the_source_note():
    data = _tiny_pdf(1)
    out = ca._attached_pdf_digests([
        {"name": "past-paper-2026.pdf", "data": data, "pages": 1},
    ])
    assert "SOURCE: past-paper-2026.pdf" in out
    assert "question 1" in out


def test_attached_pdf_digests_empty_on_nothing_readable():
    assert ca._attached_pdf_digests([]) == ""
    assert ca._attached_pdf_digests([{"name": "scan.pdf", "data": b"junk", "pages": 1}]) == ""
    assert ca._attached_pdf_digests([{"name": "no-bytes.pdf", "pages": 1}]) == ""
