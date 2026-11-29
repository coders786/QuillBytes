"""THE PREDICTOR & THE PROMPT NEVER SPEAKS (#79).

User mandate: "don't show the prompt here it's unprofessional also make it
research forums, youtube coaches, and predicted latest paper of this subject
don't add or assume past removed subjects or questions that don't exist so
don't hallucinate lower the temperature ore date so know the date also.."

Pinned here, with ZERO live network:
- the predictor chain (find_prediction): forum pages + YouTube coach
  guess-paper videos for the CURRENT year, cached under the pred:: key;
- the prediction resolve mode: the guess-paper pass and the real past
  papers in parallel, the papers joining the prediction as grounding;
- the prediction search words (class + subject + board, the words as the
  filler) and the "Koi bhi / General" board veto;
- THE PROMPT NEVER SPEAKS: a landing turn's prompt echo never reaches the
  transcript — the deterministic de-echo net swaps it for one clean line;
- THE CARD'S OWN WORDS: the doc card's summary is a board·subject·class
  descriptor, never the raw instruction;
- the date the model carries (Asia/Karachi) and the SYLLABUS IS THE LAW
  anti-hallucination constitution in both prompts;
- the end-to-end exam-net turn: the predictor chip rides the rail, the
  digest rides the contents, and an echoing reply lands clean.
"""

import re

import pytest

from app.services import book_source as bs
from app.services import compose_agent as ca
from app.services import document_architect as arch


@pytest.fixture(autouse=True)
def _clean_mem():
    bs.reset_caches()
    yield
    bs.reset_caches()


# ---------------------------------------------------------------------------
# find_prediction — the forums + coaches pass
# ---------------------------------------------------------------------------

def _result(url, title="t", snippet="s"):
    return {"url": url, "title": title, "snippet": snippet}


def test_find_prediction_collects_coaches_and_forums(monkeypatch):
    seen = {"q": []}

    def _search(q, n):
        seen["q"].append(q)
        if q.startswith("youtube "):
            return [
                _result("https://www.youtube.com/watch?v=coachABC123", "Class 10 English Guess Paper 2026"),
                _result("https://www.youtube.com/watch?v=coachXYZ789", "BSEK predicted paper"),
                _result("https://example.com/not-a-video", "forum"),
            ]
        return [
            _result("https://www.ilmkidunya.com/results/guess-papers", "Guess Papers 2026"),
            _result("https://www.youtube.com/watch?v=coachABC123", "dupe"),
            _result("https://cdn.example.com/papers.pdf", "pdf — never a forum"),
        ]

    monkeypatch.setattr(bs, "search_web", _search)

    def _fetch(url, max_bytes=0):
        class _R:
            headers = {"content-type": "text/html"}
            text = ("<html><body>" + ("important question repeated here. " * 200) + "</body></html>")

        return _R()

    monkeypatch.setattr(bs, "_fetch", _fetch)
    b = bs.find_prediction("class 10 english", year=2026)
    assert b is not None and b["source_kind"] == "prediction"
    assert "2026" in b["title"]
    kinds = [m["kind"] for m in b["material"]]
    assert "coach_video" in kinds and "forum" in kinds
    # the year rides every search — "latest paper" means THIS year
    assert any("2026" in q for q in seen["q"])
    # the youtube dupe collapsed, the pdf candidate excluded from forums
    vids = [m for m in b["material"] if m["kind"] == "coach_video"]
    assert len(vids) == 2


def test_find_prediction_link_only_fallback(monkeypatch):
    monkeypatch.setattr(bs, "search_web", lambda q, n: [_result("https://forum.example.com/thread1")])
    monkeypatch.setattr(bs, "_fetch", lambda *a, **k: None)
    b = bs.find_prediction("class 9 physics", year=2026)
    assert b is not None and b["source_kind"] == "prediction"
    assert b["urls"] == ["https://forum.example.com/thread1"]


def test_find_prediction_empty_stays_none(monkeypatch):
    monkeypatch.setattr(bs, "search_web", lambda q, n: [])
    monkeypatch.setattr(bs, "_fetch", lambda *a, **k: None)
    assert bs.find_prediction("ghost subject", year=2026) is None


def test_prediction_year_is_current():
    from datetime import datetime
    from zoneinfo import ZoneInfo
    assert bs.prediction_year() == datetime.now(ZoneInfo("Asia/Karachi")).year


# ---------------------------------------------------------------------------
# the prediction resolve mode — pred:: key + the parallel papers grounding
# ---------------------------------------------------------------------------

def test_prediction_mode_uses_pred_key_and_caches(monkeypatch):
    calls = {"n": 0}

    def _pred(q):
        calls["n"] += 1
        return {
            "source_kind": "prediction", "status": "ready",
            "title": "Predicted 2026 paper", "primary_url": "https://f.example.com",
            "urls": ["https://f.example.com"], "content_text": "pattern text",
            "format_notes": "forum threads", "material": [],
        }

    monkeypatch.setattr(bs, "find_prediction", _pred)
    monkeypatch.setattr(bs, "find_papers", lambda q: None)
    b1 = bs.resolve_book_source(None, "class 10 english", allow_network=True, mode="prediction")
    assert b1["source_kind"] == "prediction" and b1["cache_state"] == "fresh"
    assert b1["cache_key"].startswith("pred::")
    b2 = bs.resolve_book_source(None, "class 10 english", allow_network=True, mode="prediction")
    assert b2["cache_state"] == "hit_memory" and b2["hits"] == 1
    assert calls["n"] == 1  # one web pass, two answers — the cache law holds


def test_prediction_mode_merges_real_papers_as_grounding(monkeypatch):
    monkeypatch.setattr(bs, "find_prediction", lambda q: {
        "source_kind": "prediction", "status": "ready", "title": "pred",
        "primary_url": "https://f.example.com", "urls": ["https://f.example.com"],
        "content_text": "", "format_notes": "", "material": [{"kind": "forum", "title": "t"}],
    })
    monkeypatch.setattr(bs, "find_papers", lambda q: {
        "source_kind": "papers", "status": "ready", "title": "past papers",
        "primary_url": "https://pp.example.com", "urls": ["https://pp.example.com"],
        "content_text": "REAL QUESTIONS FROM 2025", "format_notes": "", "material": [],
    })
    b = bs.resolve_book_source(None, "class 10 english", allow_network=True, mode="prediction")
    kinds = [m.get("kind") for m in b["material"]]
    assert "papers" in kinds  # the real papers ride as grounding


def test_book_mode_never_touches_prediction_chain(monkeypatch):
    def _boom(*a, **k):
        raise AssertionError("book mode must not run the predictor")

    monkeypatch.setattr(bs, "find_prediction", _boom)
    monkeypatch.setattr(bs, "find_pdf", lambda q: None)
    monkeypatch.setattr(bs, "find_youtube", lambda q: None)
    monkeypatch.setattr(bs, "find_papers", lambda q: None)
    b = bs.resolve_book_source(None, "class 6 science book", allow_network=True)
    assert b["status"] == "empty"


# ---------------------------------------------------------------------------
# the prediction search words + the author note lead
# ---------------------------------------------------------------------------

def test_prediction_query_speaks_intake_first():
    q = ca._prediction_query(
        "banao",
        {"board": "BSEK Karachi", "subject_name": "English", "class_or_grade": "10"},
    )
    assert "BSEK Karachi" in q and "English" in q and "class 10" in q
    # the "Koi bhi / General" board is a NON-answer — never searched
    q2 = ca._prediction_query(
        "banao",
        {"board": "Koi bhi / General", "subject_name": "Physics", "class_or_grade": "9"},
    )
    assert "Koi bhi" not in q2 and "Physics" in q2 and "class 9" in q2


def test_prediction_query_falls_back_to_the_words():
    q = ca._prediction_query("make me an exam paper for class 10 english", {})
    assert "class 10 english" in q.lower()


def test_author_note_prediction_lead_warns_not_verified():
    note = bs.author_note([{
        "source_kind": "prediction", "status": "ready",
        "title": "Predicted 2026 paper", "primary_url": "https://f.example.com",
        "urls": [], "content_text": "high frequency topics here",
        "format_notes": "forum threads", "material": [],
    }])
    assert "PREDICTED-PAPER INTELLIGENCE" in note
    assert "GUESSES" in note and "stays OUT" in note
    assert "high frequency topics" in note
    # a book bundle keeps its own lead
    book_note = bs.author_note([{
        "source_kind": "pdf", "status": "ready", "title": "Science book",
        "primary_url": "https://p.example.com", "urls": [],
        "content_text": "Unit 1: Cells", "format_notes": "", "material": [],
    }])
    assert "VERIFIED BOOK SOURCE" in book_note


# ---------------------------------------------------------------------------
# THE PROMPT NEVER SPEAKS — the de-echo net
# ---------------------------------------------------------------------------

_DOC_EVENT = {"type": "document_created", "doc_id": "doc_1", "version": 1}

_ECHO_REPLY = (
    "Solved Examination Paper\n"
    "Update the Class 10 BSEK Karachi English solved examination paper "
    "(Chapters 1 to 5) based on 5-year past papers analysis and "
    "high-frequency predicted"
)


def test_deecho_swaps_the_prompt_echo_for_one_clean_line():
    out = ca._deecho_reply(_ECHO_REPLY, "make me an exam paper for 10 english", [_DOC_EVENT], "Solved Examination Paper")
    assert out.startswith("Ho gaya —")
    assert "Solved Examination Paper" in out
    assert "based on" not in out and "Update the" not in out


def test_deecho_swaps_a_lifted_reply_even_without_the_phrases():
    ask = "make me a solved paper of class 10 english for bsek karachi board"
    reply = "solved paper class 10 english bsek karachi board chapters"
    out = ca._deecho_reply(reply, ask, [_DOC_EVENT], "Solved Paper")
    assert out.startswith("Ho gaya —")


def test_deecho_keeps_a_genuine_short_reply():
    genuine = "Ho gaya — paper neeche hai. Naam likhna hai to bata dein."
    assert ca._deecho_reply(genuine, "make an exam paper", [_DOC_EVENT], "T") == genuine


def test_deecho_never_touches_a_no_document_turn():
    out = ca._deecho_reply(_ECHO_REPLY, "make me an exam paper", [], "T")
    assert out == _ECHO_REPLY  # no artifact landed — the net stands down


def test_deecho_without_a_title_uses_the_plain_line():
    out = ca._deecho_reply(_ECHO_REPLY, "make me an exam paper", [_DOC_EVENT], "")
    assert out == "Ho gaya — aap ka document neeche tayyar hai ✓"


def test_doc_card_summary_is_the_card_not_the_prompt():
    st = {"intake": {"class_or_grade": "10", "subject_name": "English", "board": "BSEK Karachi"}}
    assert ca._doc_card_summary(st) == "BSEK Karachi · English · Class 10"
    st2 = {"intake": {"board": "Koi bhi / General"}}
    assert ca._doc_card_summary(st2) == ""  # nothing real known -> quiet card
    st3 = {"intake": None}
    assert ca._doc_card_summary(st3) == ""


# ---------------------------------------------------------------------------
# the constitution: date, syllabus law, prompt-never-speaks, predictor
# ---------------------------------------------------------------------------

def test_both_prompts_carry_the_current_date():
    from datetime import datetime
    from zoneinfo import ZoneInfo
    year = str(datetime.now(ZoneInfo("Asia/Karachi")).year)
    assert year in ca.AGENT_SYSTEM_PROMPT
    assert "Asia/Karachi" in ca.AGENT_SYSTEM_PROMPT
    assert year in arch._author_system_prompt()


def test_chat_prompt_laws_present():
    assert "THE PROMPT NEVER SPEAKS" in ca.AGENT_SYSTEM_PROMPT
    assert "THE SYLLABUS IS THE LAW" in ca.AGENT_SYSTEM_PROMPT
    assert "THE PREDICTOR" in ca.AGENT_SYSTEM_PROMPT
    assert "forums" in ca.AGENT_SYSTEM_PROMPT and "YouTube COACH" in ca.AGENT_SYSTEM_PROMPT


def test_author_prompt_laws_present():
    p = arch._author_system_prompt()
    assert "THE SYLLABUS IS THE LAW" in p
    assert "NEVER invent a chapter name" in p
    assert "removed from the current syllabus" in p


def test_author_temperature_is_lowered():
    # the mandate: "lower the temperature" — 0.3 was already an honest drop
    # from 0.55; this ship goes lower still.
    import inspect
    import app.services.document_architect as src_mod
    src = inspect.getsource(src_mod)
    m = re.search(r"temperature=([0-9.]+)", src)
    assert m and float(m.group(1)) <= 0.15


# ---------------------------------------------------------------------------
# the end-to-end exam-net turn
# ---------------------------------------------------------------------------

def test_exam_turn_rides_the_predictor_and_lands_clean(db_session, monkeypatch):
    from tests.test_compose_agent import _patch_agent

    predictor_seen = {"q": None, "mode": None}

    def _stub_resolve(db, query, institution_id=None, progress=None, allow_network=True, mode="book"):
        predictor_seen["q"] = query
        predictor_seen["mode"] = mode
        return {
            "source_kind": "prediction", "status": "ready",
            "cache_state": "hit_memory", "cache_key": "pred::x",
            "title": "Predicted 2026 paper", "primary_url": "https://f.example.com",
            "urls": [], "content_text": "high frequency: tenses, letter writing",
            "format_notes": "forum threads + YouTube coach predictions",
            "material": [],
        }

    rec = _patch_agent(monkeypatch, [
        {
            "calls": [{"name": "author_document", "args": {
                "instruction": "make the solved paper", "operation": "create",
            }}],
            "text": "",
        },
        {"text": _ECHO_REPLY},
    ])
    monkeypatch.setattr(bs, "resolve_book_source", _stub_resolve)
    result = ca.run_agent_turn(
        None, [], "make me an exam paper for class 10 english",
        db=db_session, institution_id="inst-1",
    )
    # THE SINGLE-REQUEST RESEARCH LAW (2026-12 user mandate: "use web
    # search in one single and same as paper generating request so no 429
    # error" + "gemini api have inbuilt in house capability of web
    # searching"): on EXAM turns the predictor prefetch is DEAD — the
    # paper engine's own grounded request carries google_search and does
    # the research. A separate predictor call on the shared key pool is
    # exactly the 429 storm the user banned, so it must NEVER fire here.
    assert predictor_seen["mode"] is None
    assert predictor_seen["q"] is None
    # no predictor chip rides — the engine's research events are the only
    # research story this turn tells
    pred_events = [e for e in result["tool_events"] if e.get("type") == "source_found" and e.get("source_origin") == "predictor"]
    assert not pred_events
    assert result["reply"].startswith("Ho gaya —")
    assert "based on" not in result["reply"]
    # the card's summary is the descriptor, never the instruction
    doc_events = [
        e for e in result["tool_events"]
        if e["type"] in ("document_created", "document_edited")
    ]
    assert doc_events
    assert "Update the" not in doc_events[-1].get("summary", "")
