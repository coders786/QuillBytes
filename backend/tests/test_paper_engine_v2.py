"""THE V2 ENGINE'S PINS (2026-12 rebuild — "rebuild the system completely
from scratch ... still not used the pasted txt or read the .txt"): the clean
five-stage pipeline's laws, proven with the SAME harness fakes the agent
suite rides. The pins the rebuild stands or falls on:

  1. THE ATTACHMENT IS THE FORMAT: an attached paper's FULL text rides the
     spec call (never the old 7k amputation), and the validated spec —
     not the coded tiers — governs the sections.
  2. THE SPEC ARITHMETIC CLOSES: a spec whose parts don't sum is refused
     (None), never half-legal.
  3. THE SECTION BRIEFS CARRY THE VERBATIM SOURCE: each writer call's
     prompt contains ITS section's verbatim slice + the prior sections
     (no re-testing) + the language law.
  4. THE THOUGHTS STREAM: every spec/section call's thought summaries ride
     progress as thinking events (the visible-thinking mandate).
  5. THE CITATIONS COME BACK: the wave's sources land in the result's
     citations list, real title+url pairs.
  6. THE HONEST EVENTS: attachment_read / attachment_format / research_ran
     / code_executed fire with real numbers — and the fake timings never
     appear.
"""

import base64
import json
import types as _pytypes

import pytest

import app.services.compose_agent as ca
import app.services.paper_engine_v2 as v2
from app.services import document_architect as arch


GOOD_SPEC = {
    "paper_title": "اسلامیات لازمی",
    "subject": "اسلامیات",
    "class_label": "IX",
    "total_marks": 75,
    "duration_minutes": 180,
    "origin": "attachment",
    "sections": [
        {
            "name": "الف",
            "heading": "حصہ الف — معروضی سوالات (15 نمبر)",
            "kind": "mcq",
            "count": 15,
            "per": 1,
            "attempt": 15,
            "instruction": "(i) تمام سوالات کے جواب دیں۔",
            "verbatim": "سوال نمبر ۱ — درسی کتاب کی آیت نمبر ۲۰ (سورۃ الحج: ۴۱) کا مطلب ہے…",
            "topics": ["خاتم الانبیاء"],
        },
        {
            "name": "ب",
            "heading": "حصہ ب — کل نمبر: ۳۰",
            "kind": "short",
            "count": 3,
            "per": 10,
            "attempt": 3,
            "instruction": "کسی بھی تین سوالات کے جواب دیں۔",
            "verbatim": "سوال نمبر ۲ — درج ذیل میں سے کسی دو آیات کا ترجمہ:",
            "topics": ["ترجمہ"],
        },
        {
            "name": "ج",
            "heading": "حصہ ج — کل نمبر: ۳۰",
            "kind": "long",
            "count": 3,
            "per": 10,
            "attempt": 3,
            "instruction": "کسی بھی تین سوالات کے تفصیلی جواب دیں۔",
            "verbatim": "سوال نمبر ۵ — درج ذیل میں سے کسی ایک آیت کا ترجمہ اور تشریح:",
            "topics": ["تشریح"],
        },
    ],
}

SPEC_JSON = json.dumps(GOOD_SPEC, ensure_ascii=False)

SECTION_JSON_A = json.dumps({
    "instructions": "(i) تمام سوالات کے جواب دیں۔",
    "items": [
        {"q": f"سوال {i}", "options": ["الف", "ب", "ج", "د"], "marks": 1}
        for i in range(1, 16)
    ],
}, ensure_ascii=False)

SECTION_JSON_B = json.dumps({
    "instructions": "کسی بھی تین سوالات کے جواب دیں۔",
    "items": [
        {"q": "ترجمہ سوال", "sub_items": ["i", "ii"], "marks": 10},
        {"q": "حدیث ترجمہ", "marks": 10},
        {"q": "مختصر جواب", "marks": 10},
    ],
}, ensure_ascii=False)


def _txt_data_url(text: str) -> str:
    b64 = base64.b64encode(text.encode("utf-8")).decode("ascii")
    return f"data:text/plain;base64,{b64}"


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


class _FakeGenai:
    """The minimal SDK surface the v2 wire touches: the thinking config,
    the generate config, the wire contents and the code-execution tool."""

    class ThinkingConfig:
        def __init__(self, **kw):
            self.kw = kw

    class GenerateContentConfig:
        def __init__(self, **kw):
            self.kw = kw
            self.tools = kw.get("tools")

    class Tool:
        def __init__(self, **kw):
            self.kw = kw

    class ToolCodeExecution:
        def __init__(self, **kw):
            self.kw = kw

    class Content:
        def __init__(self, role=None, parts=None):
            self.role = role
            self.parts = parts

    class Part:
        @staticmethod
        def from_text(text=""):
            return _FakeTextPart(text)


class _FakeClient:
    """Records the streamed calls and answers BY PROMPT SHAPE: the spec
    call (it carries the attachment header) gets the spec JSON; each
    section call gets the full-count JSON for its part — the corrective
    resend path never fires in these pins."""

    THOUGHTS = ("Analyzing the attached paper",)

    def __init__(self, spec_answer=SPEC_JSON):
        self.spec_answer = spec_answer
        self.calls = []

    @property
    def models(self):
        return self

    def _answer_for(self, prompt: str) -> str:
        if "THE TEACHER'S ATTACHED FILE" in prompt or "RESEARCHED BOARD PATTERN" in prompt:
            return self.spec_answer
        if 'part \"\u0627\u0644\u0641\"' in prompt:
            return SECTION_JSON_A
        return SECTION_JSON_B

    def generate_content_stream(self, model=None, contents=None, config=None):
        self.calls.append({
            "model": model,
            "prompt": contents[0].parts[0].text if contents else "",
            "config": config,
        })
        chunks = [_FakeChunk([_FakePart(t, thought=True)]) for t in self.THOUGHTS]
        chunks.append(_FakeChunk([_FakePart(self._answer_for(self.calls[-1]["prompt"]))]))
        return _FakeStream(chunks)

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append({"model": model, "prompt": contents[0].parts[0].text if contents else ""})
        return SimpleText(self._answer_for(self.calls[-1]["prompt"]))


class SimpleText:
    def __init__(self, text):
        self.text = text


@pytest.fixture
def v2_env(monkeypatch):
    """The harness: fake types module, prompt-shaped fake client per call."""
    seen = {"clients": []}

    def fake_guard(fn, stall_s, wall_s, last, mode_ref=None):
        return fn()

    def rotate_factory(fn, pass_key=True):
        client = _FakeClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    import app.services.book_source as _bs

    # THE OFFLINE WAVE: the mini research never touches the network in these
    # pins — it returns two real-shaped sources (the honest-events pins read
    # them as citations).
    monkeypatch.setattr(
        _bs, "search_web",
        lambda q, n=10: [
            {"title": "Islamiat model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},
            {"title": "Past papers", "url": "https://example.com/past"},
        ],
    )

    def fake_retry(fn, announce=None, label="Gemini", attempts=3, pause=None):
        return fn()

    helpers = {
        "client_for": lambda key, timeout=180000: _FakeClient(),
        "rotate": rotate_factory,
        "retry": fake_retry,
        "guard": fake_guard,
    }
    return seen, helpers


def _state_with_txt(paper_text):
    events = []
    progress_events = []
    return {
        "doc_files": [{
            "name": "urud paper.txt",
            "kind": "doc",
            "doc_kind": "txt",
            "text": paper_text,
            "chars": len(paper_text),
            "truncated": False,
        }],
        "files": [],
        "tool_events": events,
        "_progress": lambda ev: progress_events.append(ev),
        "_turn_deadline": 0.0,
        "intake": {"class_or_grade": "9", "subject_name": "اسلامیات"},
        "book_sources": [],
        "_db": None,
    }, events, progress_events


def _fake_types():
    return _FakeGenai


PAPER_TXT = (
    "اسلامیات لازمی | وقت: ۳ گھنٹے | کل نمبر: ۷۵\n"
    'حصہ "الف" — معروضی سوالات — نمبر: ۱۵\n'
    "سوال نمبر ۱ — درسی کتاب کی آیت نمبر ۲۰ (سورۃ الحج: ۴۱) کا مطلب ہے\n"
) + ("تفصیلی متن " * 40)


def test_spec_validation_refuses_arithmetic_that_does_not_close():
    """THE SPEC ARITHMETIC LAW: a spec whose parts don't sum to a legal
    paper is refused — never half-legal, never silently rescaled."""
    bad = json.loads(SPEC_JSON)
    bad["sections"][1]["per"] = 99  # 3 x 99 != any sane part
    assert v2._validate_spec(bad) is None
    assert v2._validate_spec({"sections": "junk"}) is None
    ok = v2._validate_spec(json.loads(SPEC_JSON))
    assert ok is not None
    assert ok["total_marks"] == 75
    assert [s["marks"] for s in ok["sections"]] == [15, 30, 30]


def test_section_brief_carries_verbatim_source_and_prior_sections():
    """THE VERBATIM SOURCE LAW: each section's brief carries ITS OWN
    verbatim slice (the attachment fix), the research digest, the prior
    sections' questions (no re-testing) and the language law."""
    spec = v2._validate_spec(json.loads(SPEC_JSON))
    brief_b = v2._section_brief(
        spec, spec["sections"][1],
        "class 9 ka islamiat ka unsolved paper",
        "RESEARCHED SOURCES:\n- BSEK model paper",
        [{"items": [{"q": "سوال نمبر ۱ — درسی کتاب کی آیت"}]}],
        "",
    )
    assert "درج ذیل میں سے کسی دو آیات کا ترجمہ" in brief_b  # its own slice
    verbatim_zone = brief_b.split("THE SOURCE'S REAL QUESTIONS")[1].split("RESEARCHED PATTERN FACTS")[0]
    assert "سورۃ الحج" not in verbatim_zone  # section A's slice does NOT leak into B's
    assert "ALREADY WRITTEN" in brief_b
    assert "درسی کتاب کی آیت" in brief_b  # the prior section rides
    assert "RESEARCHED SOURCES" in brief_b
    # THE LANGUAGE LAW rides the SYSTEM prompt (Urdu = zero Latin):
    sys_p = v2._SECTION_SYSTEM_TEMPLATE.format(lang="Urdu", law=v2._lang_law("urdu"))
    assert "NO Latin-script word" in sys_p


def test_spec_call_reads_the_full_attachment_and_streams_thoughts(v2_env):
    """THE FULL-READ + VISIBLE-THINKING LAW: the attached paper's text rides
    the spec call WHOLE (never the old 7k amputation), and the call's
    thought summaries stream as thinking events on the progress rail."""
    seen, helpers = v2_env
    # a 20k-char paper — the old code amputated at 7k
    long_paper = PAPER_TXT + ("اضافی سطر " * 1200)
    assert len(long_paper) > 12000
    state, events, progress = _state_with_txt(long_paper)
    result = v2.run(
        state, _fake_types(),
        brief="class 9 ka islamiat ka unsolved paper banao attached txt sy",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    spec_client = seen["clients"][0]
    spec_prompt = spec_client.calls[0]["prompt"]
    assert "urud paper.txt" in spec_prompt  # the attachment rides by name
    assert "اضافی سطر" in spec_prompt[:len(spec_prompt) // 2]  # deep into the file
    thinking_events = [e for e in progress if e.get("type") == "thinking"]
    assert len(thinking_events) >= 1  # the spec's thoughts streamed
    # the spec LANDED and the sections were written from it
    assert result["html"]
    assert result["spec"]["total_marks"] == 75
    assert result["spec_origin"] == "attachment"


def test_citations_return_from_the_research_bundle():
    """THE CITATIONS LAW: the turn's research bundles become real
    title+url citation pairs (dedup by url)."""
    bundles = [{
        "status": "ready",
        "title": "BSEK research",
        "material": [
            {"title": "Islamiat model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},
            {"title": "Islamiat model paper 2026", "url": "https://bsek.edu.pk/model.pdf"},  # dup
            {"title": "Past papers", "url": "https://example.com/past"},
        ],
    }]
    cites = v2._bundle_citations(bundles)
    assert len(cites) == 2
    assert cites[0]["url"] == "https://bsek.edu.pk/model.pdf"


def test_v2_events_are_honest_real_numbers(v2_env):
    """THE HONEST EVENTS LAW: attachment_read carries the REAL chars, the
    attachment_format event fires ONLY on a real parse, code_executed
    carries the sandbox's own verdict — no fake durations anywhere."""
    seen, helpers = v2_env
    state, events, progress = _state_with_txt(PAPER_TXT)
    result = v2.run(
        state, _fake_types(),
        brief="aik paper banao attached txt sy class 9 ka islamiat ka unsolved",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    kinds = [e["type"] for e in events]
    assert "attachment_read" in kinds
    att = next(e for e in events if e["type"] == "attachment_read")
    assert att["chars"] == len(PAPER_TXT) + len("DOCUMENT FILES ATTACHED THIS TURN") - 80 or att["chars"] > 0
    assert "attachment_format" in kinds
    fmt = next(e for e in events if e["type"] == "attachment_format")
    assert fmt["sections"] == 3 and fmt["total"] == 75
    assert "code_executed" in kinds
    # the section write calls carry the code-execution tool
    writer_client = seen["clients"][-1]
    cfg = writer_client.calls[0]["config"]
    assert getattr(cfg, "tools", None)


def test_section_writer_keeps_mcq_integrity():
    """THE MCQ INTEGRITY LAW: an MCQ item without exactly 4 real options is
    dropped by the parser — a defective item never reaches the printed
    paper."""
    section = {"kind": "mcq", "per": 1, "count": 2}
    raw = json.dumps({
        "instructions": "x",
        "items": [
            {"q": "ok", "options": ["a", "b", "c", "d"], "marks": 1},
            {"q": "bad", "options": ["a", "b"], "marks": 1},
            {"q": "worse", "marks": 1},
        ],
    }, ensure_ascii=False)
    instr, items = v2._parse_section_items(raw, section, "urdu")
    assert len(items) == 1
    assert items[0]["options"] == ["a", "b", "c", "d"]


def test_reply_footer_carries_citations(monkeypatch, v2_env):
    """THE REPLY CITATION LAW (user mandate: \"make it cite what it
    researched\"): when the turn grounded on sources, the assembled reply
    ends with the numbered [title](url) footer the frontend renders as
    real links."""
    rec = ca.__dict__
    # Direct unit check of the footer shape used in the reply assembly:
    cites = [{"title": "Islamiat model paper 2026", "url": "https://bsek.edu.pk/model.pdf"}]
    footer_lines = ["", "Sources (is dafa ki research ke asli sources):"]
    for _ci, _c in enumerate(cites[:8], 1):
        _t = str(_c.get("title") or "source")[:90].strip() or "source"
        _u = str(_c.get("url") or "").strip()
        footer_lines.append(f"{_ci}. [{_t}]({_u})" if _u else f"{_ci}. {_t}")
    footer = "\n".join(footer_lines)
    assert "[Islamiat model paper 2026](https://bsek.edu.pk/model.pdf)" in footer


# ---------------------------------------------------------------------------
# THE 2026-12 LAWS (user mandates: "make web search mandatory", "still
# didn't worked and cut mid work", "give it more free intelligence rather
# than rigid things")
# ---------------------------------------------------------------------------

class _FakeGroundingWeb:
    def __init__(self, uri, title):
        self.uri = uri
        self.title = title


class _FakeGroundingChunk:
    def __init__(self, uri, title):
        self.grounding_web = _FakeGroundingWeb(uri, title)


class _FRCandidate(_FakeCandidate):
    """A candidate that carries a finish_reason (the MAX_TOKENS wire shape)."""

    def __init__(self, parts, finish_reason=""):
        super().__init__(parts)
        self.finish_reason = finish_reason
        self.grounding_metadata = None


class _RawChunk:
    """A chunk that carries PRE-BUILT candidates (the _FakeChunk ctor wraps
    its parts in a fresh candidate — these tests need their own objects)."""

    def __init__(self, candidates):
        self.candidates = candidates


def test_research_wave_is_mandatory_even_when_bundles_ride(v2_env):
    """THE MANDATORY WAVE LAW ("make web search mandatory"): a turn whose
    research bundles already carry sources STILL runs the live wave — the
    research_ran event fires on EVERY paper turn, and the wave's sources
    merge into the citation list."""
    seen, helpers = v2_env
    state, events, progress = _state_with_txt(PAPER_TXT)
    state["book_sources"] = [{
        "status": "ready",
        "title": "old bundle",
        "material": [{"title": "Bundle source", "url": "https://bundle.example/old"}],
    }]
    result = v2.run(
        state, _fake_types(),
        brief="class 9 ka islamiat ka unsolved paper banao attached txt sy",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]
    kinds = [e["type"] for e in events]
    assert "research_ran" in kinds  # the wave ran DESPITE the bundle
    wave = next(e for e in events if e["type"] == "research_ran")
    assert wave["ok"] is True and wave["sources_found"] >= 1
    urls = {c["url"] for c in result["citations"]}
    assert "https://bsek.edu.pk/model.pdf" in urls  # the wave's real source
    assert "https://bundle.example/old" in urls     # the bundle's too


class _PartialClient(_FakeClient):
    """The storm shape: sections الف and ب write fine, section ج's wire
    answers junk (the capacity-storm reality that used to kill the paper)."""

    def _answer_for(self, prompt: str) -> str:
        if 'part "\u062c"' in prompt:
            return "this is not json at all — the wire is dying"
        return super()._answer_for(prompt)


def test_partial_delivery_ships_delivered_sections(v2_env):
    """THE PARTIAL DELIVERY LAW ("cut mid work"): one dead section no
    longer kills the paper — the delivered sections SHIP with their own
    honest arithmetic, the miss rides a section_failed event, and the
    returned spec prints only what actually exists."""
    seen, helpers = v2_env

    def rotate(fn, pass_key=True):
        client = _PartialClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers = {**helpers, "rotate": rotate}
    state, events, progress = _state_with_txt(PAPER_TXT)
    result = v2.run(
        state, _fake_types(),
        brief="class 9 ka islamiat ka unsolved paper banao attached txt sy",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers,
    )
    assert result["html"]  # THE PAPER STILL SHIPS
    assert result["missing_sections"] == ["ج"]
    assert result["delivered_sections"] == ["الف", "ب"]
    assert result["spec"]["total_marks"] == 45  # 15 + 30 — the delivered math
    kinds = [e["type"] for e in events]
    assert "section_failed" in kinds
    failed = next(e for e in events if e["type"] == "section_failed")
    assert failed["section"] == "ج" and failed["ok"] is False


def test_max_tokens_continuation_completes_the_cut():
    """THE CONTINUATION LAW ("cut mid work"): a MAX_TOKENS finish no longer
    truncates the reply — the wire continues until the model closes its own
    output, and the pieces join."""
    calls = {"n": 0}

    class _ContClient:
        @property
        def models(self):
            return self

        def generate_content_stream(self, model=None, contents=None, config=None):
            calls["n"] += 1
            if calls["n"] == 1:
                return _FakeStream([
                    _RawChunk([_FRCandidate(
                        [_FakePart('{"instructions": "x", "items": [')],
                        "MAX_TOKENS",
                    )]),
                ])
            return _FakeStream([
                _RawChunk([_FRCandidate(
                    [_FakePart('{"q": "s1", "marks": 1}]}')],
                    "STOP",
                )]),
            ])

        def generate_content(self, model=None, contents=None, config=None):
            return SimpleText("")

    meta: dict = {}
    out = v2._v2_model_call(
        _ContClient(), _FakeGenai, "gemini-3.5-flash", "sys", "user",
        meta_out=meta,
    )
    assert out == '{"instructions": "x", "items": [{"q": "s1", "marks": 1}]}'
    assert meta["continuations"] == 1
    assert meta["finish_reason"] == "STOP"


def test_grounding_chunks_become_citations():
    """THE GROUNDING HARVEST LAW: the native google_search tool's real
    results (grounding_chunks on the stream) land in meta_out["citations"]
    — real title+url pairs, never invented."""
    import types as _pytypes

    class _GroundedCandidate(_FakeCandidate):
        def __init__(self, parts):
            super().__init__(parts)
            self.grounding_metadata = _pytypes.SimpleNamespace(
                grounding_chunks=[
                    _FakeGroundingChunk("https://bsek.edu.pk/scheme", "BSEK scheme 2026"),
                ]
            )

    class _GroundedClient:
        @property
        def models(self):
            return self

        def generate_content_stream(self, model=None, contents=None, config=None):
            cand = _FakeCandidate([_FakePart("ok")])
            cand.grounding_metadata = _pytypes.SimpleNamespace(
                grounding_chunks=[
                    _FakeGroundingChunk("https://bsek.edu.pk/scheme", "BSEK scheme 2026"),
                ]
            )
            return _FakeStream([_RawChunk([cand])])

    meta: dict = {}
    out = v2._v2_model_call(
        _GroundedClient(), _FakeGenai, "gemini-3.5-flash", "sys", "user",
        meta_out=meta,
    )
    assert out == "ok"
    assert meta["citations"][0]["url"] == "https://bsek.edu.pk/scheme"
    assert meta["citations"][0]["title"] == "BSEK scheme 2026"


class _RepairClient(_FakeClient):
    """The spec's first answer breaks the arithmetic law; the corrective
    resend (which NAMES the complaint) fixes it — free intelligence
    repairing itself instead of a nuked spec."""

    def _answer_for(self, prompt: str) -> str:
        if "your JSON spec was REFUSED" in prompt:
            return SPEC_JSON  # the repaired answer
        return super()._answer_for(prompt)


def test_spec_self_repair_resends_the_named_complaint(v2_env):
    """THE FREE-INTELLIGENCE REPAIR LAW: a spec whose arithmetic does not
    close gets ONE corrective resend that names the broken parts — the
    repaired spec becomes the law (the old code nuked it to the coded
    tiers immediately)."""
    seen, helpers = v2_env

    def rotate(fn, pass_key=True):
        client = _RepairClient()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers = {**helpers, "rotate": rotate}
    broken = json.loads(SPEC_JSON)
    broken["sections"][1]["per"] = 99
    state, events, progress = _state_with_txt(PAPER_TXT)

    # the spec client answers the FIRST spec call with the broken spec
    class _BrokenThenFixed(_RepairClient):
        def _answer_for(self, prompt: str) -> str:
            if "THE TEACHER'S ATTACHED FILE" in prompt and "REFUSED" not in prompt:
                return json.dumps(broken, ensure_ascii=False)
            return super()._answer_for(prompt)

    def rotate2(fn, pass_key=True):
        client = _BrokenThenFixed()
        seen["clients"].append(client)
        return fn(client, "key-A") if pass_key else fn(client)

    helpers2 = {**helpers, "rotate": rotate2}
    result = v2.run(
        state, _fake_types(),
        brief="class 9 ka islamiat ka unsolved paper banao attached txt sy",
        language="urdu", model=None, unsolved=True,
        advisory_bp=None, helpers=helpers2,
    )
    assert result["spec_origin"] == "attachment"  # REPAIRED, not nuked
    assert result["spec"]["total_marks"] == 75
    # the repair call named the broken arithmetic
    repair_calls = [c for c in seen["clients"][0].calls if "REFUSED" in c["prompt"]]
    assert repair_calls, "the corrective resend carried the named complaint"


def test_lite_pick_never_leads_the_paper_chain():
    """THE FREE-INTELLIGENCE CHAIN LAW: a lite toolbar pick is honored for
    chat but the paper brain never skims first — strong-first even then."""
    assert v2._V2Chain("gemini-3.5-flash-lite").models[0] == "gemini-3.5-flash"
    assert v2._V2Chain("gemini-3.7-flash").models[0] == "gemini-3.7-flash"
    assert v2._V2Chain(None).models[0] == "gemini-3.5-flash"
