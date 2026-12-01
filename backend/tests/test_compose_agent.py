"""compose_agent — THE AUTONOMOUS DOCUMENT ARCHITECT (the de-skilled engine).

Pins the engine path the API runs for every mode after the pivot:
- the DE-SKILLED tool roster: exactly THIRTEEN tools — one document power
  (author_document: full HTML read/write) + eleven honest utilities. The
  restricted skills (compose_paper / edit_artifact / create_document /
  add_questions / remove_questions / set_header / shuffle_questions /
  translate_paper / set_layout / check_paper / interrogate) are GONE from
  the wire.
- the author flow: author_document(create) is BLOCKED by the deterministic
  TEMPLATE gate until a template pick arrives since the last artifact; an
  edit sails through; the artifact lands with a versioned state and the
  document replaces any live paper.
- the protocol tags: <show_templates/> opens the carousel; a hand-authored
  <document_artifact> in the reply is accepted and stripped from the text.
- the safety nets: library net (recall beats camera), camera-from-prose net,
  merge net, and the conversational-edit net (claimed changes become TRUE
  author rounds).
- the utilities keep their contracts: camera, intake, memory, pdf surgery,
  batch reading, recall (the device LIBRARY), export/share (client_print).
- document_architect unit pins: html sanitize/extract/strip, versioned
  states, doc ids, compact view, the smart thinking band, the vision-fix
  instruction.
No network — every model call is patched.
"""

import base64
import json

import pytest

from app.services import compose_agent as ca
from app.services import document_architect as arch
from tests.test_compose import GOOD_PAPER


# ---------------------------------------------------------------------------
# fixtures / fakes
# ---------------------------------------------------------------------------

GOOD_DOCUMENT_JSON = {
    "template": "leave_application",
    "title": "Leave Application",
    "school_name": "Govt High School Hyderabad",
    "date_line": "25 March 2026",
    "to_line": "To: The Headmaster, Govt High School Hyderabad",
    "subject_line": "Subject: Application for three days' leave",
    "salutation": "Respected Sir,",
    "body": [
        "I respectfully wish to state that I am suffering from fever.",
        "Kindly grant me leave for three days. I shall be grateful.",
    ],
    "bullets": [],
    "closing": "Yours obediently,",
    "signature_name": "Ali Khan",
    "signature_role": "Teacher, Science Department",
    "cc_line": "",
    "language": "english",
}

# test_edit_ops pins the legacy edit-ops engine against this fixture
GOOD_DOCUMENT = GOOD_DOCUMENT_JSON

GOOD_HTML = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Leave Application</title>
<style>@page { size: A4; margin: 0; }
.page { width: 210mm; min-height: 297mm; padding: 14mm; page-break-after: always; }
.page:last-child { page-break-after: auto; }</style></head>
<body><div class="page"><h1>Leave Application</h1><p>Respected Sir,</p></div></body></html>"""

GOOD_HTML_V2 = GOOD_HTML.replace("Respected Sir,", "Respected Sir (v2),")


class _FakeCall:
    def __init__(self, name, args=None):
        self.name = name
        self.args = args or {}


class _FakeResponse:
    def __init__(self, calls=None, text=""):
        self.function_calls = calls or []
        self.text = text


def _patch_agent(monkeypatch, steps, author_result="html", author_fail=False):
    """Patch the agent's model boundary: `steps` is a list of
    {"calls": [...], "text": ...} responses consumed in order (the last one
    repeats when exhausted). author_result: "html" -> GOOD_HTML, "none" ->
    failed author, or a full html string."""
    recorded = {
        "author_calls": 0,
        "author_requests": [],
        "agent_calls": 0,
        "agent_contents": [],
        "agent_models": [],
    }
    queue = list(steps)

    def _fake_rotating(builder, fn, pass_key=False):
        # THE REAL CONTRACT (the #100 live TypeError law): pass_key=True
        # hands fn the KEY STRING too — fn(client, key). The old fake called
        # fn(object()) unconditionally, so any fn built for the two-arg
        # contract passed every pin and died on the first real turn.
        return fn(object(), "key-A") if pass_key else fn(object())

    def _fake_agent_generate(client, types, contents, system, tools, model=None, thinking_level="medium", on_token=None, cached_name=None, on_thought=None, has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        recorded["agent_calls"] += 1
        recorded["agent_models"].append(model)
        recorded["agent_contents"].append(contents)
        step = queue.pop(0) if queue else (steps[-1] if steps else {"text": ""})
        text = step.get("text", "")
        if on_token is not None and text:
            on_token(text)  # the live-answer contract: the reply text streams
        return _FakeResponse(
            calls=[_FakeCall(c["name"], c.get("args")) for c in step.get("calls", [])],
            text=text,
        )

    def _fake_author(client, types, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        recorded["author_calls"] += 1
        recorded["author_requests"].append({
            "instruction": instruction,
            "base_html": base_html,
            "current_html": current_html,
            "doc_id": doc_id,
            "operation": operation,
            "language": language,
            "weight": weight,
            "model": model,
            "thinking_floor_override": thinking_floor_override,
            "need_code_exec": need_code_exec,
        })
        if author_fail or author_result == "none":
            return None
        if author_result == "html":
            return GOOD_HTML
        return author_result

    monkeypatch.setattr(ca, "_rotating", _fake_rotating)
    monkeypatch.setattr(ca, "_agent_generate", _fake_agent_generate)
    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["key-A"])
    return recorded


def _png_data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


import io as _io
from reportlab.pdfgen import canvas as _pdfcanvas


def _tiny_pdf(pages: int) -> bytes:
    """A REAL multi-page PDF (reportlab) — pypdf surgery needs real bytes."""
    buf = _io.BytesIO()
    c = _pdfcanvas.Canvas(buf)
    for i in range(pages):
        c.drawString(100, 700, f"Page {i + 1}")
        c.showPage()
    c.save()
    return buf.getvalue()


def _file_state(files, saved=None):
    """State for the pdf skill executors: attached files + a fake
    produced-file persistence hook that records what was saved."""
    produced = saved if saved is not None else []
    state = {
        "files": files,
        "tool_events": [],
        "_save_file": lambda filename, content, pages: produced.append(
            {"filename": filename, "content": content, "pages": pages}
        ) or f"file-{len(produced)}",
    }
    return state, produced


# ---------------------------------------------------------------------------
# tool declarations + roster — THE DE-SKILLED WIRE
# ---------------------------------------------------------------------------

def test_tools_declare_exactly_thirteen_functions_plus_inhouse_search():
    """THE DE-SKILLING MANDATE: the restricted skills are gone. One document
    power (author_document — full HTML read/write) + eleven honest
    utilities + the document digitizer (digitize_document — faithful copies
    with signatures/stamps/layout) + THE BOOK RADAR (find_book_source — the
    cached web source chain, #66). WEB SEARCH is NOT a function tool
    anymore (2026-12 user mandate: "gemini api have inbuilt in house
    capability of web searching") — the NATIVE google_search tool rides
    the request itself. No compose_paper, no edit_artifact, no
    create_document, no surgical workers, no set_layout, no interrogate."""
    _genai, types = ca._ensure_sdk()
    tools = ca._build_tools(types)
    decls = [d for t in tools for d in (t.function_declarations or [])]
    names = {d.name for d in decls}
    assert names == {
        "author_document",
        "open_camera", "save_intake",
        "export_pdf", "share_paper",
        "lookup_memory", "remember_correction",
        "merge_pdfs", "extract_pdf_pages", "watermark_pdf",
        "run_batch_ocr", "recall_paper",
        "digitize_document", "find_book_source",
    }
    # THE IN-HOUSE SEARCH LAW (2026-12 user mandate: "gemini api have
    # inbuilt in house capability of web searching"): the separate
    # web_search function tool is GONE — the NATIVE google_search tool
    # rides the request right next to the function declarations.
    assert "web_search" not in names
    assert any(
        getattr(t, "google_search", None) is not None for t in tools
    )
    by_name = {d.name: d for d in decls}
    # THE DOCUMENT POWER: operation + instruction required; doc_id optional.
    assert set(by_name["author_document"].parameters.required) == {"operation", "instruction"}
    assert set(by_name["author_document"].parameters.properties["operation"].enum) == {"create", "edit"}
    # recall_paper's wire contract: the query is required, the period optional.
    assert set(by_name["recall_paper"].parameters.required) == {"query"}
    assert set(by_name["recall_paper"].parameters.properties.keys()) == {"query", "period"}
    # save_intake's schema carries every intake field (school_name included)
    # PLUS the unconstrained `details` channel (user mandate: Gemini is NOT
    # skill-constrained for extracting details — anything outside the nine
    # canonical fields lands there instead of being dropped).
    fields_schema = by_name["save_intake"].parameters.properties["fields"]
    assert set(fields_schema.properties.keys()) == set(ca.INTAKE_FIELDS) | {"details"}
    assert fields_schema.properties["details"].type.name == "ARRAY"
    assert "school_name" in ca.INTAKE_FIELDS
    # remember_correction requires the pattern + accepted value
    assert set(by_name["remember_correction"].parameters.required) == {"key_pattern", "canonical_value"}
    # batch + camera + digitizer stay zero-arg-ish utilities
    assert set(by_name["run_batch_ocr"].parameters.required) == set()
    assert set(by_name["open_camera"].parameters.required) == set()
    assert set(by_name["digitize_document"].parameters.required) == set()
    # THE BOOK RADAR (#66): book_query required, need is the honest enum.
    assert set(by_name["find_book_source"].parameters.required) == {"book_query"}
    assert set(by_name["find_book_source"].parameters.properties["need"].enum) == {"any", "pdf", "video", "papers"}


def test_model_select_registry_pins_the_teacher_facing_choices():
    """The model-select feature: the orchestrator's registry and the
    author-engine's registry validate teacher picks; unknown falls back."""
    # gemini-3.7-flash DOES NOT EXIST (docs/research/gemini-api.md) — an
    # unknown pick falls back to the default, never rides.
    assert ca.resolve_chat_model("gemini-3.7-flash") == ca.DEFAULT_CHAT_MODEL
    assert ca.resolve_chat_model("bogus") == ca.DEFAULT_CHAT_MODEL
    assert ca.resolve_paper_model("gemini-3.6-flash") == "gemini-3.6-flash"
    assert ca.resolve_paper_model(None) == ca.DEFAULT_PAPER_MODEL


# ---------------------------------------------------------------------------
# THE 2026-11-24 ARCHITECTURE LAW — "use a flash lite model for chating and
# function calling flash lite on medium thinking and use code execution on
# paper model... if it's thinking than it should generating things not
# handing over things" — and its SAME-DAY quick-quill amendment: "is my
# general quill not that much intelligent to understand urdu and think about
# it a little?? don't restrain or restrict it's thinking to using functions.
# make it output quickly because i have to wait 1min"
# ---------------------------------------------------------------------------

def test_chat_brain_thinks_a_little_on_plain_talk_medium_on_work():
    """THE THINKING DEPTH LAW (2026-12 rebuild, user mandate: "it should
    think more than just 2 or 4 blocks ... it didn't thought well") + THE
    PAPER PLANNING BAND (#104): the chat loop stays Flash-Lite on every
    turn, but the thinking has a REAL floor now — plain talk and real work
    ride MEDIUM (the 2-4 skim blocks the teacher screenshotted were the old
    LOW default's whole reasoning window), and a PAPER ask on the text-only
    lane rides HIGH (the #104 user mandate: "high thinking for lite model
    for paper creation mandatory" — this brain PLANS the paper before
    anything is written). The thinking is never tied to function-calling
    either way."""
    assert (ca.COMPOSER_MODEL, ca.COMPOSER_THINKING) == (
        "gemini-3.5-flash-lite", "medium"
    )
    # THE MEDIUM FLOOR LANE — plain talk, plain asks, no sources on the turn:
    for kwargs in (
        {},  # salam / greeting
        {"user_text": "sirf mcqs rakho aur baki sab delete kardo"},  # a text-only edit ask
        {"history": [{"text": "kya haal hai"}], "user_text": "theek hoon, ek letter likh do"},
    ):
        text = kwargs.pop("user_text", "")
        hist = kwargs.pop("history", [])
        assert ca.smart_route_chat_model(text, hist, **kwargs) == (
            ca.COMPOSER_MODEL, "medium"
        )
    # THE HIGH LANE (#104) — a paper ask on the text-only lane plans HIGH:
    assert ca.smart_route_chat_model(
        "class 8 ka science test banao", []
    ) == (ca.COMPOSER_MODEL, "high")
    # THE MEDIUM LANE — real work rides the turn (or the words demand it):
    for kwargs in (
        {"images": ["data:image/jpeg;base64,AAA"], "user_text": "mujhy sindhi ka paper banado jo dia hai mene"},
        {"files": [{"name": "old.pdf", "mime": "application/pdf"}], "user_text": "isay type kar do"},
        {"user_text": "ocr this paper and digitize it"},
        {"user_text": "solve this paper for me"},
    ):
        text = kwargs.pop("user_text", "")
        hist = kwargs.pop("history", [])
        assert ca.smart_route_chat_model(text, hist, **kwargs) == (
            ca.COMPOSER_MODEL, "medium"
        )


def test_edit_round_waives_thinking_floor_without_new_sources():
    """THE EDIT ROUND'S THINKING WAIVER: an edit on the live html with no new
    photo/PDF needs no ink reading (the sheet's letters are already digital)
    — the Urdu/Sindhi medium floor is waived to low. Any real source (a
    photo, a PDF, an image data url) or a non-edit round keeps the floors."""
    # a pure-text edit on the live document: waived
    assert ca.edit_thinking_override(True, "<html>...</html>") == "low"
    assert ca.edit_thinking_override(True, "<div class='page'>سندhi</div>") == "low"
    # new ink rides the turn: the deep eyes stay
    assert ca.edit_thinking_override(
        True, "<html></html>", images=["data:image/png;base64,AAA"]
    ) is None
    assert ca.edit_thinking_override(
        True, "<html></html>", files=[{"name": "a.pdf"}]
    ) is None
    assert ca.edit_thinking_override(
        True, "<html></html>", image_data_url="data:image/png;base64,BBB"
    ) is None
    # creates and html-less rounds never waive
    assert ca.edit_thinking_override(False, "<html></html>") is None
    assert ca.edit_thinking_override(True, "") is None


def test_architect_thinking_override_lands_on_current_models():
    """The floor override lands on current-generation thinking (levels), and
    the plain floors still stand without it."""
    _genai, types = ca._ensure_sdk()

    class _Cfg:
        def __init__(self, **kw):
            self.kw = kw

    class _T:
        ThinkingConfig = staticmethod(lambda **kw: _Cfg(**kw))

    # a Sindhi edit with no new sources: the waiver lands
    low = arch.thinking_config_for(_T, False, "sindhi", "light", thinking_floor_override="low")
    assert low.kw["thinking_level"] == "low"
    # an Urdu edit with no new sources: the waiver lands
    low_ur = arch.thinking_config_for(_T, False, "urdu", "heavy", thinking_floor_override="low")
    assert low_ur.kw["thinking_level"] == "low"
    # without the override the floors stand (medium for Urdu/Sindhi)
    sindhi = arch.thinking_config_for(_T, False, "sindhi", "light")
    assert sindhi.kw["thinking_level"] == "medium"
    # a junk override is ignored, not crashed on
    kept = arch.thinking_config_for(_T, False, "sindhi", "light", thinking_floor_override="banana")
    assert kept.kw["thinking_level"] == "medium"


def test_paper_route_constants_pin_the_two_engines():
    """The auto paper route: vision turns (photo/PDF/OCR) ride the
    vision-strong brain; plain text rides the quota-funded lite author
    (the 2026-12 quota-evidence law: the old gemini-3.5-flash default had
    NO free-tier allocation and opened every plain paper turn with a
    guaranteed failure). Both constants stay pinned — the turn router and
    /api/health read them."""
    assert ca.PAPER_MODEL_VISION == "gemini-3.6-flash"
    assert ca.PAPER_MODEL_PLAIN == "gemini-3.5-flash-lite"
    assert ca.DEFAULT_PAPER_MODEL == "auto"


def test_author_config_carries_code_execution():
    """CODE EXECUTION ON THE PAPER MODEL: the author engine's
    GenerateContentConfig declares the code_execution tool — the ONE brain
    on a document turn reads the attached sheet with its own python eyes
    (crop/zoom), thinks, and writes the complete document in the same
    stream. No handoff, no second engine, no wasted thinking."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    out = arch.author_document(
        client, types, [], instruction="rebuild this paper", base_html=""
    )
    assert out and "Leave Application" in out
    assert len(client.configs) == 1
    tools = client.configs[0].tools
    assert tools is not None and len(tools) == 1
    assert getattr(tools[0], "code_execution", None) is not None


# ---------------------------------------------------------------------------
# document_architect unit pins — the full-HTML artifact machinery
# ---------------------------------------------------------------------------

def test_architect_sanitize_extracts_and_strips_protocol_tags():
    reply = (
        "Here you go <document_artifact id=\"doc_2\">" + GOOD_HTML +
        "</document_artifact> and <show_templates category=\"cover\"/>"
    )
    arts = arch.extract_artifacts(reply)
    assert arts and arts[0][0] == "doc_2"
    assert "<style" in arts[0][1]
    assert "document_artifact" not in arch.strip_artifact_tags(reply)
    assert "show_templates" not in arch.strip_artifact_tags(reply)
    assert arch.extract_show_templates(reply) == "cover"
    assert arch.extract_show_templates("no tags here") is None


def test_architect_sanitize_strips_fences_and_wrappers():
    fenced = "```html\n" + GOOD_HTML + "\n```"
    assert arch.sanitize_document_html(fenced).startswith("<!DOCTYPE html>")
    assert arch.looks_like_html(arch.sanitize_document_html(fenced))
    assert not arch.looks_like_html("I could not build the document, sorry.")


# THE ONE-COPY GUARD (#59) — the twin letter can never reach the screen.
# User report (prod): a one-page Urdu letter landed with the SAME letter
# twice side by side; the teacher asked for it once, centered, zoomable.

_LONG_A = (
    "السلام علیکم ورحمۃ اللہ وبرکاتہ! امید ہے کہ آپ خیریت سے ہوں گے۔ "
    "یہ خط آپ کو وقت کی قدر اور آوارہ اور بے مقصد دوستوں کی صحبت سے بچنے کا "
    "مشورہ دیتا ہے۔ اپنی پڑھائی اور امتحان کی تیاری پر توجہ دیں تاکہ والدین "
    "اور اساتذہ کو فخر ہو۔ والسلام آپ کا مخلص دوست عبداللہ Beaconhouse School System"
)
_LONG_B = (
    "This second page carries genuinely different content that continues the "
    "document naturally — extra practice questions, a marking rubric and the "
    "homework note — with no sentence repeated from the first page at all, "
    "so the one-copy guard must never touch a healthy two-page document."
)


def _twin_page_html() -> str:
    return (
        "<!DOCTYPE html><html><head><style>.page{width:210mm}</style></head>"
        f"<body><div class=\"page\"><p>{_LONG_A}</p></div>"
        f"<div class=\"page\"><p>{_LONG_A}</p></div></body></html>"
    )


def test_one_copy_guard_drops_twin_pages():
    out = arch.dedup_duplicate_pages(_twin_page_html())
    assert out.count('class="page"') == 1
    assert out.count(_LONG_A[:40]) == 1
    # idempotent: a second pass is a no-op
    assert arch.dedup_duplicate_pages(out) == out


def test_one_copy_guard_drops_twin_columns_inside_one_page():
    # the reported shape: one page, the letter written twice side by side
    html = (
        "<!DOCTYPE html><html><body><div class=\"page\">"
        f"<div style=\"display:flex\"><div class=\"col\">{_LONG_A}</div>"
        f"<div class=\"col\">{_LONG_A}</div></div></div></body></html>"
    )
    out = arch.dedup_duplicate_pages(html)
    assert out.count(_LONG_A[:40]) == 1
    assert out.count('class="col"') == 1


def test_one_copy_guard_drops_twin_tds_of_a_one_row_table():
    html = (
        "<!DOCTYPE html><html><body><div class=\"page\">"
        f"<table><tr><td>{_LONG_A}</td><td>{_LONG_A}</td></tr></table>"
        "</div></body></html>"
    )
    out = arch.dedup_duplicate_pages(html)
    assert out.count(_LONG_A[:40]) == 1


def test_one_copy_guard_wrapper_div_twin_columns():
    # twins one level deeper: page > wrapper div > two identical columns
    html = (
        "<!DOCTYPE html><html><body><div class=\"page\">"
        f"<div class=\"wrap\"><section class=\"col\">{_LONG_A}</section>"
        f"<section class=\"col\">{_LONG_A}</section></div>"
        "</div></body></html>"
    )
    out = arch.dedup_duplicate_pages(html)
    assert out.count(_LONG_A[:40]) == 1


def test_one_copy_guard_healthy_documents_pass_byte_for_byte():
    healthy = (
        "<!DOCTYPE html><html><head><style>.page{width:210mm}</style></head>"
        f"<body><div class=\"page\"><p>{_LONG_A}</p></div>"
        f"<div class=\"page\"><p>{_LONG_B}</p></div></body></html>"
    )
    assert arch.dedup_duplicate_pages(healthy) == healthy
    # short identical chrome (register rows / ruled lines) is never a twin
    rows = "".join(
        "<div class=\"row\">Student Name ____________ Class ____ Roll ____</div>"
        for _ in range(10)
    )
    register = f"<html><body><div class=\"page\">{rows}</div></body></html>"
    assert arch.dedup_duplicate_pages(register) == register


def test_one_copy_guard_rides_the_sanitize_gate():
    # the lite-author path (extract_artifacts) and the author pull both run
    # sanitize — the guard must ride it, whatever path produced the html
    reply = f"<document_artifact id=\"doc_1\">{_twin_page_html()}</document_artifact>"
    arts = arch.extract_artifacts(reply)
    assert arts and arts[0][0] == "doc_1"
    assert arts[0][1].count('class="page"') == 1


def test_author_system_prompt_carries_the_one_copy_law():
    prompt = arch._author_system_prompt()
    assert "ONE-COPY LAW" in prompt
    assert "NEVER write the same letter twice" in prompt


def test_architect_versioned_states_and_doc_ids():
    art = arch.new_document_artifact("doc_1", GOOD_HTML, template="tpl_letter_official", note="created")
    assert art["kind"] == "html"
    assert art["current"] == 1 and art["pages"] == 1
    assert art["title"] == "Leave Application"
    arch.append_version(art, GOOD_HTML_V2, note="tone softer", origin="author")
    assert art["current"] == 2 and len(art["versions"]) == 2
    assert art["html"] == GOOD_HTML_V2
    assert arch.select_version(art, 1)
    assert art["current"] == 1 and art["html"] == GOOD_HTML
    assert not arch.select_version(art, 9)
    assert arch.next_doc_id(art) == "doc_2"
    assert arch.next_doc_id(None) == "doc_1"
    # version cap: appending past MAX_VERSIONS keeps the list bounded
    for i in range(12):
        arch.append_version(art, GOOD_HTML, note=f"v{i}")
    assert len(art["versions"]) <= arch.MAX_VERSIONS


def test_architect_compact_view_never_carries_full_html():
    art = arch.new_document_artifact("doc_1", GOOD_HTML)
    view = arch.compact_view(art)
    assert "doc_1 v1" in view and "Leave Application" in view
    assert "<style" not in view and "<!DOCTYPE" not in view
    assert arch.compact_view(None) == ""


def test_architect_thinking_band_is_smart():
    """SMART MODELING: English thinks low (fast loadout — the cursive/cover
    mandate), heavy English asks think medium, Sindhi/Urdu keep their floor."""
    _genai, types = ca._ensure_sdk()

    class _Cfg:
        def __init__(self, **kw):
            self.kw = kw

    class _T:
        ThinkingConfig = staticmethod(lambda **kw: _Cfg(**kw))

    low = arch.thinking_config_for(_T, False, "english", "light")
    assert low.kw["thinking_level"] == "low"
    heavy = arch.thinking_config_for(_T, False, "english", "heavy")
    assert heavy.kw["thinking_level"] == "medium"
    sindhi = arch.thinking_config_for(_T, False, "sindhi", "light")
    assert sindhi.kw["thinking_level"] == "medium"


def test_architect_weight_band_is_low_to_medium_for_english():
    assert ca.ask_weight_english(text="make me a cover page") == "light"
    assert ca.ask_weight_english(text="x" * 300) == "heavy"
    art = {"kind": "html", "html": "y" * 20_000}
    assert ca.ask_weight_english(artifact=art) == "heavy"


def test_architect_vision_fix_instruction_briefs_the_rewrite():
    msg = arch.vision_fix_instruction(
        [{"page": 2, "where": "question 7", "problem": "text cut off at the bottom"}],
        "move question 7 to page 3",
    )
    assert "VISION QA" in msg and "page 2" in msg and "cut off" in msg
    assert "move question 7" in msg


# ---------------------------------------------------------------------------
# the author flow — the template gate + the artifact bookkeeping
# ---------------------------------------------------------------------------

def test_template_gate_blocks_create_without_a_pick_and_opens_the_carousel(monkeypatch):
    """THE STRICT UX FLOW, deterministic: author_document(create) with NO
    template picked since the last artifact is BLOCKED; the carousel event
    lands anyway (the teacher sees the cards); the tool result tells the
    model to run the flow."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "a cover page"}}],
             "text": ""},
            {"text": "Pehle design chun lein."},
        ],
    )
    result = ca.run_agent_turn(None, [], "make me a cover page")
    assert result["changed"] is False
    assert result["document"] is None
    kinds = [e["type"] for e in result["tool_events"]]
    assert "onboarding_shown" in kinds  # the guided onboarding opened deterministically
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["category"] == "cover"
    assert 1 <= len(ob["questions"]) <= 7  # the MAX-7 mandate
    assert all("id" in q and "label" in q and "required" in q for q in ob["questions"])
    assert rec["author_calls"] == 0  # the strong engine never burned


def test_template_gate_releases_on_the_pick_and_lands_the_document(monkeypatch):
    picked_history = [
        {"role": "teacher", "text": "make me a cover page", "meta": {}},
        {"role": "assistant", "text": "Pick a design", "meta": {"tool_events": [
            {"type": "templates_shown", "category": "cover"}
        ]}},
        {"role": "teacher", "text": "[Template: Cover — Classic] done", "meta": {}},
    ]
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create",
                                 "instruction": "cover for Ali, class 6"}}],
             "text": ""},
            {"text": "Aap ka cover tayyar hai."},
        ],
    )
    result = ca.run_agent_turn(
        None, picked_history, "[Template: Cover — Classic] done",
        template_base_id="tpl_cover_classic", template_base_html=GOOD_HTML,
    )
    assert result["changed"] is True
    doc = result["document"]
    assert doc["kind"] == "html" and doc["doc_id"] == "doc_1"
    assert doc["current"] == 1 and doc["versions"][0]["origin"] == "author"
    assert rec["author_calls"] == 1
    assert rec["author_requests"][0]["base_html"] == GOOD_HTML
    # the reply text carried no artifact noise and the event names the doc
    assert result["tool_events"][-1]["type"] == "document_created"
    assert result["tool_events"][-1]["doc_id"] == "doc_1"


def test_edit_sails_through_the_gate_and_appends_a_version(monkeypatch):
    current = arch.new_document_artifact("doc_1", GOOD_HTML, template="tpl_letter_official")
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "edit", "instruction": "softer tone",
                                 "doc_id": "doc_1"}}], "text": ""},
            {"text": "Ho gaya."},
        ],
        author_result=GOOD_HTML_V2,
    )
    result = ca.run_agent_turn(current, [], "tone thora naram kar do")
    assert result["changed"] is True
    doc = result["document"]
    assert doc["current"] == 2
    assert doc["versions"][-1]["origin"] == "author"
    assert rec["author_requests"][0]["current_html"] == GOOD_HTML  # full read access
    assert rec["author_requests"][0]["operation"] == "edit"


def test_new_document_mid_chat_gets_the_next_doc_id(monkeypatch):
    """MULTI-DOCUMENT STATE: a second document in the SAME chat increments
    the artifact id; the conversation never resets."""
    current = arch.new_document_artifact("doc_1", GOOD_HTML)
    picked_history = [
        {"role": "teacher", "text": "ab aik invoice banao", "meta": {}},
    ]
    _author_step = {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                               "args": {"operation": "create",
                                        "instruction": "invoice for stationery"}}],
                    "text": ""}
    # two turns, each landing its document — #99's FAST LANDING ends the
    # turn deterministically at the landing, so each turn consumes exactly
    # one scripted step (no continuation step exists anymore)
    _patch_agent(monkeypatch, [
        _author_step, dict(_author_step),
    ])
    result = ca.run_agent_turn(
        None, picked_history, "ab aik invoice banao",
        template_base_id="tpl_invoice_minimal", template_base_html=GOOD_HTML,
    )
    # doc_1 exists on the session (passed as `document`), so the new one is doc_2
    result2 = ca.run_agent_turn(
        current, picked_history, "ab aik invoice banao",
        template_base_id="tpl_invoice_minimal", template_base_html=GOOD_HTML,
    )
    assert result["changed"] is True
    assert result["document"]["doc_id"] == "doc_1"
    # MULTI-DOCUMENT STATE: the second author lands as a NEW doc id
    assert result2["changed"] is True
    assert result2["document"]["doc_id"] == "doc_2"


def test_author_failure_is_honest_no_document_invented(monkeypatch):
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
    picked_history = [{"role": "teacher", "text": "make it", "meta": {"template_selected": "tpl_cover_classic"}}]
    result = ca.run_agent_turn(None, picked_history, "make it")
    assert result["changed"] is False
    assert result["document"] is None


def test_direct_artifact_tag_in_reply_is_accepted_and_stripped(monkeypatch):
    """The lite model may speak the protocol directly: a <document_artifact>
    tag in the FINAL text is a hand-authored document — accepted, evented,
    and stripped from the teacher-visible reply."""
    _patch_agent(monkeypatch, [
        {"text": "Lo bhai <document_artifact id=\"doc_1\">" + GOOD_HTML + "</document_artifact>"},
    ])
    result = ca.run_agent_turn(None, [], "make me a quick note")
    assert result["changed"] is True
    assert result["document"]["kind"] == "html"
    assert "document_artifact" not in result["reply"]
    assert result["tool_events"][-1]["type"] == "document_created"
    assert result["tool_events"][-1]["origin"] == "direct"


# ---------------------------------------------------------------------------
# THE GUIDED ONBOARDING PROTOCOL (the strict UX block the model speaks)
# ---------------------------------------------------------------------------

def test_guided_onboarding_block_parses_into_the_structured_card():
    reply = (
        "Pehle design chun lein!"
        "<guided_onboarding>"
        '<template_options category="cover" />'
        '<questions_form max="7">'
        '<field id="topic" label="Topic" placeholder="e.g. Photosynthesis" type="text" required="true" />'
        '<field id="school_name" label="School Name" placeholder="School" type="text" required="true" />'
        '<field id="date" label="Date" placeholder="Today" type="date" required="true" />'
        '<field id="notes" label="Notes" placeholder="Anything else" type="text" required="false" />'
        "</questions_form>"
        "</guided_onboarding>"
    )
    ob = arch.extract_guided_onboarding(reply)
    assert ob is not None
    assert ob["category"] == "cover"
    assert len(ob["questions"]) == 4
    q0 = ob["questions"][0]
    assert q0["id"] == "topic" and q0["label"] == "Topic" and q0["required"] is True
    assert q0["type"] == "text"
    qd = [q for q in ob["questions"] if q["id"] == "date"][0]
    assert qd["type"] == "date"
    # the block never reaches the teacher's screen
    assert "guided_onboarding" not in arch.strip_artifact_tags(reply)
    assert "field id" not in arch.strip_artifact_tags(reply)


def test_guided_onboarding_fields_capped_at_seven_and_types_coerced():
    fields = "".join(
        f'<field id="q{i}" label="Q{i}" type="number" required="maybe" />' for i in range(12)
    )
    ob = arch.extract_guided_onboarding(
        f"<guided_onboarding><questions_form max=\"7\">{fields}</questions_form></guided_onboarding>"
    )
    assert ob is not None
    assert len(ob["questions"]) == 7  # the HARD cap
    assert all(q["type"] in ("text", "date") for q in ob["questions"])
    assert all(q["required"] is False for q in ob["questions"])  # 'maybe' is not true


def test_guided_onboarding_in_reply_lands_the_event_and_progress(monkeypatch):
    reply = (
        "Zaroor!"
        "<guided_onboarding><template_options category=\"invoice\" />"
        '<questions_form max="7"><field id="business_name" label="Business name" type="text" required="true" />'
        '<field id="client" label="Billed to" type="text" required="true" />'
        '<field id="items" label="Items" type="text" required="true" /></questions_form>'
        "</guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], "make me an invoice")
    kinds = [e["type"] for e in result["tool_events"]]
    assert "onboarding_shown" in kinds
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "model"  # the MODEL spoke the block, not a net
    assert ob["category"] == "invoice"
    assert len(ob["questions"]) == 3
    assert "guided_onboarding" not in result["reply"]  # protocol never shows


def test_status_pops_parse_and_strip():
    reply = (
        'Working… <status_pop type="fixing">Spotted an overflow on Page 1 — adjusting A4 layout...</status_pop>'
        '<status_pop type="ready">A4 PDF verified and ready.</status_pop>'
    )
    pops = arch.extract_status_pops(reply)
    assert [p["type"] for p in pops] == ["fixing", "ready"]
    assert "overflow on Page 1" in pops[0]["text"]
    clean = arch.strip_artifact_tags(reply)
    assert "status_pop" not in clean and "Working…" in clean


def test_author_landing_event_carries_the_change_summary(monkeypatch):
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "a leave application for three days"}}],
             "text": ""},
            {"text": "Here it is."},
        ],
    )
    picked_history = [
        {"role": "teacher", "text": "make me a cover page", "meta": {"template_selected": "tpl_cover_classic"}},
        {"role": "assistant", "text": "Pick a design", "meta": {"tool_events": [
            {"type": "onboarding_shown", "category": "cover", "questions": []}
        ]}},
    ]
    result = ca.run_agent_turn(
        None, picked_history, "\"Cover — Classic\" chun li, bana do",
        template_base_id="tpl_cover_classic", template_base_html=GOOD_HTML,
    )
    kinds = [e["type"] for e in result["tool_events"]]
    assert "document_created" in kinds
    ev = [e for e in result["tool_events"] if e["type"] == "document_created"][0]
    # THE PROMPT NEVER SPEAKS (#79, user mandate: "don't show the prompt
    # here it's unprofessional"): the card's summary line is a clean
    # board·subject·class descriptor — NEVER the raw author instruction the
    # teacher used to see printed verbatim under their document's title.
    assert "leave application" not in str(ev.get("summary") or "").lower()
    assert "a leave application for three days" not in str(ev.get("summary") or "")


def test_show_templates_tag_in_reply_opens_the_onboarding(monkeypatch):
    """LEGACY protocol tag: <show_templates/> still opens the flow — as the
    full guided onboarding with the server's default question set."""
    _patch_agent(monkeypatch, [
        {"text": "Design chun lein <show_templates category=\"certificate\"/> aur yeh bataein."},
    ])
    result = ca.run_agent_turn(None, [], "certificate banao")
    kinds = [e["type"] for e in result["tool_events"]]
    assert "onboarding_shown" in kinds
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["category"] == "certificate"
    assert len(ob["questions"]) <= 7
    assert "show_templates" not in result["reply"]


def test_flow_net_opens_the_carousel_even_when_the_model_writes_prose_only(monkeypatch):
    """THE FLOW NET (deterministic UX enforcement): a NEW document ask, no
    artifact, no template picked, no author call — the carousel opens
    anyway. The flow cannot be skipped by a chatty lite model."""
    _patch_agent(monkeypatch, [
        {"text": "Zaroor! Pehle mujhe yeh batayein — kis subject ka hai?"},
    ])
    result = ca.run_agent_turn(None, [], "make me a school project cover page")
    kinds = [e["type"] for e in result["tool_events"]]
    assert "onboarding_shown" in kinds
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "flow_net"
    assert ob["category"] == "cover"
    assert len(ob["questions"]) <= 7


def test_regenerate_re_runs_the_author_without_the_gate(monkeypatch):
    current = arch.new_document_artifact("doc_1", GOOD_HTML)
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "edit", "instruction": "fresh take",
                                 "doc_id": "doc_1"}}], "text": ""},
            {"text": " Nayi version tayyar."},
        ],
        author_result=GOOD_HTML_V2,
    )
    result = ca.run_agent_turn(current, [], "", regenerate=True)
    assert result["changed"] is True
    assert result["document"]["current"] == 2
    assert rec["author_calls"] == 1


def test_regenerate_note_rides_the_contents(monkeypatch):
    rec = _patch_agent(monkeypatch, [{"text": "ok"}])
    current = arch.new_document_artifact("doc_1", GOOD_HTML)
    ca.run_agent_turn(current, [], "", regenerate=True)
    texts = []
    for c in rec["agent_contents"][0] or []:
        for p in getattr(c, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                texts.append(t)
    blob = "\n".join(texts)
    assert "REGENERATE" in blob


# ---------------------------------------------------------------------------
# the safety nets — words become TRUE
# ---------------------------------------------------------------------------

def test_conversational_edit_net_runs_the_author_round(monkeypatch):
    """Found live twice on the old engine: the lite model answers a change
    with plain words and ZERO tool calls. The net runs the author round on
    the teacher's own words so the claim becomes TRUE."""
    current = arch.new_document_artifact("doc_1", GOOD_HTML)
    rec = _patch_agent(
        monkeypatch,
        [{"text": "Font bara kar diya hai ✓"}],
        author_result=GOOD_HTML_V2,
    )
    result = ca.run_agent_turn(current, [], "font bara kar do")
    assert result["changed"] is True
    assert result["document"]["current"] == 2
    ev = result["tool_events"][-1]
    assert ev["type"] == "document_edited" and ev.get("inferred") is True
    assert rec["author_requests"][0]["instruction"] == "font bara kar do"


def test_conversational_edit_net_honest_failure_marks_the_claim_false(monkeypatch):
    current = arch.new_document_artifact("doc_1", GOOD_HTML)
    _patch_agent(monkeypatch, [{"text": "Kar diya ✓"}], author_result="none")
    result = ca.run_agent_turn(current, [], "margins 0.12 kar do")
    assert result["changed"] is False
    kinds = [e["type"] for e in result["tool_events"]]
    assert "author_failed" in kinds  # the false claim is MARKED false


def test_library_net_drops_camera_and_runs_recall(monkeypatch):
    rec = _patch_agent(monkeypatch, [
        {"calls": [{"name": ca.TOOL_OPEN_CAMERA, "args": {}}], "text": ""},
        {"text": "Yeh raha aap ka purana paper."},
    ])
    index = [{
        "id": "chat-9", "title": "Class 5 Sindhi test",
        "created_at": "2025-01-10T09:00:00+00:00",
        "artifact": {"kind": "html", "title": "Class 5 Sindhi test", "subject": "Sindhi"},
    }]
    result = ca.run_agent_turn(None, [], "show the paper I made 1 year ago",
                               memory_index=index)
    kinds = [e["type"] for e in result["tool_events"]]
    assert "recalled" in kinds
    ev = [e for e in result["tool_events"] if e["type"] == "recalled"][0]
    assert ev["found"] is True and ev["chat_id"] == "chat-9"
    assert "camera_opened" not in kinds  # the camera habit is dropped


def test_camera_prose_net_infers_the_camera_event(monkeypatch):
    _patch_agent(monkeypatch, [
        {"text": "Photo bhej dein, meherbani."},
    ])
    result = ca.run_agent_turn(None, [], "mera purana printed paper hai")
    kinds = [e["type"] for e in result["tool_events"]]
    assert "camera_opened" in kinds


def test_merge_safety_net_fires_when_the_model_talks_only(monkeypatch):
    files = [
        {"name": "a.pdf", "data": _tiny_pdf(1), "pages": 1},
        {"name": "b.pdf", "data": _tiny_pdf(2), "pages": 2},
    ]
    _patch_agent(monkeypatch, [{"text": "Mil gaya, aik PDF bana diya."}])
    saved = {}
    result = ca.run_agent_turn(
        None, [], "merge these", files=files,
        save_file=lambda name, content, pages: saved.setdefault("name", name),
    )
    kinds = [e["type"] for e in result["tool_events"]]
    assert "file_ready" in kinds
    assert saved.get("name") == "merged.pdf"


# ---------------------------------------------------------------------------
# executor contracts for the KEPT utilities
# ---------------------------------------------------------------------------

def test_execute_open_camera_records_event():
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(ca.TOOL_OPEN_CAMERA, {"reason": "rebuild"}, state)
    assert ok and payload["camera_opened"] is True
    assert state["tool_events"][-1]["type"] == "camera_opened"


def test_execute_save_intake_merges_and_reports():
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(
        ca.TOOL_SAVE_INTAKE,
        {"fields": {"class_or_grade": "Class 6", "subject_name": "Sindhi"}},
        state,
    )
    assert ok and payload["saved"] is True
    assert state["intake"]["class_or_grade"] == "Class 6"
    assert "class_or_grade" not in payload["missing_essentials"]


def test_execute_export_share_without_artifact_is_honest(monkeypatch):
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(ca.TOOL_EXPORT_PDF, {}, state)
    assert not ok and "no document" in payload["error"].lower()


def test_execute_export_pdf_for_html_artifact_is_client_print(monkeypatch):
    """TRUE WYSIWYG: the html document's download button prints the EXACT
    A4 preview — the event says so."""
    doc = arch.new_document_artifact("doc_1", GOOD_HTML)
    state = {"tool_events": [], "intake": {}, "document": doc, "paper": None,
             "session_document": None, "session_paper": None}
    ok, payload = ca._execute_tool(ca.TOOL_EXPORT_PDF, {}, state)
    assert ok and payload["client_print"] is True
    assert state["tool_events"][-1]["type"] == "pdf_ready"
    assert state["tool_events"][-1]["client_print"] is True


def test_execute_watermark_on_html_artifact_refuses_honestly(monkeypatch):
    doc = arch.new_document_artifact("doc_1", GOOD_HTML)
    state = {"tool_events": [], "intake": {}, "document": doc, "paper": None,
             "files": [], "session_document": doc, "session_paper": None}
    ok, payload = ca._execute_tool(ca.TOOL_WATERMARK_PDF, {}, state)
    assert not ok
    assert "attach" in payload["error"].lower() or "watermark" in payload["error"].lower()


def test_execute_memory_skills_without_db_report_honestly(monkeypatch):
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(ca.TOOL_LOOKUP_MEMORY, {"query": "school"}, state)
    assert not ok and "unavailable" in payload["error"]
    ok, payload = ca._execute_tool(
        ca.TOOL_REMEMBER_CORRECTION, {"key_pattern": "k", "canonical_value": "v"}, state
    )
    assert not ok and "unavailable" in payload["error"]


def test_execute_unknown_tool_is_reported_not_raised(monkeypatch):
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool("teleport_paper", {}, state)
    assert not ok and "Unknown tool" in payload["error"]


def test_execute_merge_pdfs_produces_one_downloadable_file(monkeypatch):
    from pypdf import PdfReader

    state, produced = _file_state([
        {"name": "a.pdf", "data": _tiny_pdf(2), "pages": 2},
        {"name": "b.pdf", "data": _tiny_pdf(3), "pages": 3},
    ])
    ok, payload = ca._execute_tool(ca.TOOL_MERGE_PDFS, {}, state)
    assert ok is True
    assert payload["pages"] == 5 and payload["filename"] == "merged.pdf"
    assert len(PdfReader(_io.BytesIO(produced[0]["content"])).pages) == 5
    assert state["tool_events"][-1]["type"] == "file_ready"


def test_execute_merge_pdfs_needs_two_files(monkeypatch):
    state, _ = _file_state([{"name": "a.pdf", "data": _tiny_pdf(1), "pages": 1}])
    ok, payload = ca._execute_tool(ca.TOOL_MERGE_PDFS, {}, state)
    assert not ok


def test_execute_batch_needs_photos(monkeypatch):
    state = {"tool_events": [], "intake": {}, "_images": []}
    ok, payload = ca._execute_tool(ca.TOOL_RUN_BATCH, {}, state)
    assert not ok and "No photos" in payload["error"]


def test_execute_batch_reads_pages_in_order(monkeypatch):
    seen = []

    def _fake_batch_read(client, types, blob, mime, goal, model=None):
        seen.append(goal)
        return "page text"

    monkeypatch.setattr(ca, "_batch_read_page", _fake_batch_read)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn, pass_key=False: fn(object(), "k") if pass_key else fn(object()))
    state = {
        "tool_events": [], "intake": {},
        "_images": [_png_data_url(b"p1"), _png_data_url(b"p2")],
        "_progress": None,
    }
    ok, payload = ca._execute_tool(ca.TOOL_RUN_BATCH, {"goal": "transcribe"}, state)
    assert ok and payload["read"] is True and payload["pages"] == 2
    assert len(seen) == 2
    assert "--- page 1 ---" in payload["transcript"]


# ---------------------------------------------------------------------------
# recall — THE DEVICE LIBRARY (kept from the library wave)
# ---------------------------------------------------------------------------

def test_recall_matches_by_keywords_and_reports_alternates(monkeypatch):
    index = [
        {"id": "a", "title": "Class 5 Sindhi test", "created_at": "2024-01-10T00:00:00+00:00",
         "artifact": {"kind": "html", "title": "Class 5 Sindhi test", "subject": "Sindhi", "class_or_grade": "Class 5"}},
        {"id": "b", "title": "Class 8 Science exam", "created_at": "2025-06-10T00:00:00+00:00",
         "artifact": {"kind": "html", "title": "Class 8 Science exam", "subject": "Science"}},
    ]
    out = ca.recall_paper_from_library(index, "class 5 sindhi test", "1 year ago")
    assert out["found"] is True and out["match"]["id"] == "a"
    assert any(a["id"] == "b" for a in out["alternates"])


def test_recall_empty_library_and_no_match_are_honest(monkeypatch):
    assert ca.recall_paper_from_library([], "anything")["found"] is False
    index = [{"id": "a", "title": "Totally different", "created_at": "2024-01-10T00:00:00+00:00"}]
    out = ca.recall_paper_from_library(index, "class 9 urdu paper")
    assert out["found"] is False


def test_library_ask_words_catch_the_live_phrases(monkeypatch):
    assert ca._library_ask_words("show the paper I made 1 year ago")
    assert ca._library_ask_words("mera purana paper dikhao")
    assert not ca._library_ask_words("make me a new paper")


def test_memory_index_sanitizer_bounds_the_roster(monkeypatch):
    raw = [{"id": "x", "title": "t" * 400, "artifact": {"questions": 12, "total_marks": 30}},
           "junk", {"nope": 1}, {"id": "y", "first_ask": "q"}]
    out = ca._sanitize_memory_index(raw)
    assert len(out) == 2
    assert out[0]["title"] == "t" * 160
    assert out[0]["artifact"]["questions"] == 12  # numeric summaries ride
    assert out[1]["first_ask"] == "q"


# ---------------------------------------------------------------------------
# the system prompt — the mandates stay pinned
# ---------------------------------------------------------------------------

def test_agent_system_prompt_carries_the_architect_mandates(monkeypatch):
    p = ca.AGENT_SYSTEM_PROMPT
    # the de-skilling: ONE document power, no restricted skills anywhere
    assert "author_document" in p
    for gone in ("compose_paper", "edit_artifact", "create_document",
                 "set_layout", "interrogate", "add_questions",
                 "translate_paper", "check_paper"):
        assert gone not in p, f"restricted skill {gone} still in the prompt"
    # the strict UX flow: the guided onboarding (templates + MAX 7 questions)
    assert "guided_onboarding" in p and "template_options" in p and "questions_form" in p
    assert "max=\"7\"" in p or "MAXIMUM of 7" in p or "7 essential fields" in p or "at-most-7" in p
    # the artifact protocol: doc_id / version / summary_of_changes
    assert "document_artifact" in p and "summary_of_changes" in p and "doc_id" in p
    # the A4 print contract and the edit marker
    assert "@page" in p and "data-just-updated" in p
    # the vision loop protocol
    assert "status_pop" in p and "VISION" in p.upper()
    # the language mandate + the truth mandate survive the pivot
    assert "ROMAN URDU" in p
    assert "unforgivable" in p
    # the library mandate survives
    assert "recall_paper" in p
    # FREE CLARITY (user mandate, 2026-11-17): Golu's own voice for docs
    # that fit no shelf — the <clarify> protocol rides the prompt
    assert "<clarify>" in p and "FREE CLARITY" in p
    # honorifics rule rides along
    assert "\ufdfa" in p or "ﷺ" in p


def test_architect_author_prompt_pins_a4_and_full_html(monkeypatch):
    p = arch._author_system_prompt()
    assert "NO PARTIAL UPDATES" in p
    assert "210mm" in p and "297mm" in p
    assert "page-break-after" in p
    assert "<document_artifact" in p
    # RTL discipline for the Sindhi/Urdu documents
    assert "rtl" in p.lower() or "Naskh" in p


def test_agent_loop_plain_text_reply_no_tools(monkeypatch):
    _patch_agent(monkeypatch, [{"text": "Ji bilkul! Aur kuch?"}])
    result = ca.run_agent_turn(None, [], "salam, kya haal hai?")
    assert result["reply"].startswith("Ji")
    assert result["changed"] is False
    assert result["tool_events"] == []


def test_agent_loop_budget_exhaustion_closes_gracefully(monkeypatch):
    steps = [{"calls": [{"name": ca.TOOL_SAVE_INTAKE,
                         "args": {"fields": {"class_or_grade": "Class 1"}}}],
              "text": ""}]
    _patch_agent(monkeypatch, steps * 10)
    result = ca.run_agent_turn(None, [], "class 1 ka test")
    assert result["reply"]  # graceful close, never a crash


def test_agent_image_turn_normalizes_and_notes_the_photo(monkeypatch):
    rec = _patch_agent(monkeypatch, [{"text": "Samajh gaya."}])
    url = _png_data_url(b"fake")
    ca.run_agent_turn(None, [], "yeh dekho", image_data_url=url)
    contents = rec["agent_contents"][0]
    # the image part rides first, the photo note rides the text
    parts = contents[0].parts
    assert any(getattr(p, "inline_data", None) is not None for p in parts)


def test_contents_carry_the_compact_document_view(monkeypatch):
    """The chat loop sees the CURRENT DOCUMENT via the pinned-context law
    (#8-a, "the context that never forgets"): WHOLE when it fits the 12k
    pin budget (the writer's own context — the full html rides the author
    calls that share these contents), the structural SKELETON when it
    outgrows the budget (a 5-page paper never rides as a trimmed
    fragment)."""
    rec = _patch_agent(monkeypatch, [{"text": "ok"}])
    doc = arch.new_document_artifact("doc_1", GOOD_HTML)
    ca.run_agent_turn(None, [], "aur thora saaf kar do", document=doc)
    texts = []
    for c in rec["agent_contents"][0] or []:
        for p in getattr(c, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                texts.append(t)
    blob = "\n".join(texts)
    # the small doc rides WHOLE inside the pin fence (the #8-a law):
    assert "PINNED CONTEXT" in blob
    assert "CURRENT DOCUMENT" in blob
    assert "<style" in blob and "<!DOCTYPE" in blob  # fits -> the full html
    # the OVERSIZED doc rides the skeleton — never a trimmed html fragment:
    rec2 = _patch_agent(monkeypatch, [{"text": "ok"}])
    big = arch.new_document_artifact(
        "doc_2", "<!DOCTYPE html><html><body><h1>Paper</h1>"
        + ("<p>padding pad</p>" * 900) + "</body></html>"
    )
    assert len(big.get("html") or "") > 12_000
    ca.run_agent_turn(None, [], "aur thora saaf kar do", document=big)
    blob2 = "\n".join(
        getattr(p, "text", "") or ""
        for c in rec2["agent_contents"][0] or []
        for p in getattr(c, "parts", None) or []
    )
    assert "CURRENT DOCUMENT (skeleton" in blob2
    assert "<!DOCTYPE" not in blob2 and "<style" not in blob2


# ---------------------------------------------------------------------------
# THE INTAKE EXTRACTOR (2026-11-14 user mandate): Flash-Lite must EXTRACT
# what the teacher already said — never re-ask it, never put a "leave
# application" on the Letter shelf.
# ---------------------------------------------------------------------------

LEAVE_MSG = (
    "Write my leave application — i can't some to ptm becuase i am working "
    "hard on my SaaS project which benefits the printing of school.."
)


def test_intake_extractor_leave_application_is_application_never_letter():
    """THE EXACT LIVE FAILURE (screenshot 2026-11-14): the lite model
    recommended "Letter" for a leave application. The phrase-anchored
    extractor locks application."""
    ex = ca._intake_extract(LEAVE_MSG)
    assert ex["category"] == "application"
    assert ex["explicit"] is True
    # the reason the teacher ALREADY gave is extracted
    assert "working hard on my SaaS project" in ex["fields"]["reason"]
    assert "ptm" in ex["fields"]["reason"].lower()


def test_intake_extractor_category_phrases():
    assert ca._intake_extract("i need a resignation letter today")["category"] == "application"
    assert ca._intake_extract("make me a class test paper for maths")["category"] == "exam"
    assert ca._intake_extract("write a letter to the principal")["category"] == "letter"
    assert ca._intake_extract("a fee receipt for Ahmed")["category"] == "invoice"
    assert ca._intake_extract("hello how are you")["explicit"] is False
    assert ca._intake_extract("hello how are you")["category"] is None


def test_intake_extractor_fields():
    ex = ca._intake_extract("leave application for tomorrow, class 7, Agha Khan Boys School")
    assert ex["fields"]["date"] == "tomorrow"
    assert ex["fields"]["class_or_grade"] == "Class 7"
    assert "Agha Khan Boys School" in ex["fields"]["school"]
    ex2 = ca._intake_extract("exam paper of sindhi for class 5, 20 mcqs, date 14 Nov")
    assert ex2["fields"]["date"].lower().startswith("14 nov") or ex2["fields"]["date"].lower() in ("14 nov", "nov 14")
    assert ex2["fields"]["class_or_grade"] == "Class 5"
    assert ex2["fields"]["subject"] == "Sindhi"


def test_onboarding_payload_filters_answered_questions():
    """The application set ships 6 questions; with the reason given, the
    subject line AND the reason question are GONE from the visible steps
    and ride prefilled instead."""
    p = ca._onboarding_payload(LEAVE_MSG)
    assert p["category"] == "application"
    assert p["category_locked"] is True
    ids = [q["id"] for q in p["questions"]]
    assert "reason" not in ids and "subject" not in ids
    assert "recipient" in ids and "sender_name" in ids
    pf = {q["id"] for q in p["prefilled"]}
    assert "reason" in pf and "subject" in pf
    for q in p["prefilled"]:
        assert q["value"]
    # every category's intake-applied set rides along (the escape hatch)
    assert set(p["question_sets"].keys()) == {
        "application", "exam", "letter", "worksheet", "notice",
        "certificate", "cover", "invoice", "general",
    }


def test_onboarding_payload_no_type_is_the_type_question():
    """THE TYPE QUESTION (user mandate): when the teacher's words name NO
    document type, the payload carries an EMPTY category and NO questions —
    the grid asks, nothing pre-picked — plus every category's set ready for
    the pick. The model's old 'general' auto-pick is dead."""
    p = ca._onboarding_payload("mujhe aik document banani hai school ke liye")
    assert p["category"] == ""
    assert p["category_locked"] is False
    assert p["questions"] == []
    assert p["prefilled"] == []
    assert set(p["question_sets"].keys()) == {
        "application", "exam", "letter", "worksheet", "notice",
        "certificate", "cover", "invoice", "general",
    }
    # each set is a real question list within the MAX-7 mandate
    for cat, s in p["question_sets"].items():
        assert 0 < len(s["questions"]) <= 7
        assert all(q["id"] and q["label"] for q in s["questions"])
    # the general set is the generic one (topic first)
    assert p["question_sets"]["general"]["questions"][0]["id"] == "topic"


def test_onboarding_payload_no_type_keeps_given_details_in_the_sets():
    """The teacher gave the reason and the date in their words — the
    ask-first card's per-category sets carry them as PREFILLS, so picking
    'Application' never re-asks what was already said."""
    p = ca._onboarding_payload(
        "i can't come to school tomorrow because my son is sick"
    )
    assert p["category"] == ""
    app = p["question_sets"]["application"]
    pf_ids = {q["id"] for q in app["prefilled"]}
    assert "reason" in pf_ids and "date" in pf_ids
    q_ids = [q["id"] for q in app["questions"]]
    assert "reason" not in q_ids and "date" not in q_ids
    # and the same details prefill the Letter shelf too (the reason rides
    # the letter's subject line — the category's own field mapping)
    assert {"subject", "date"} <= {q["id"] for q in p["question_sets"]["letter"]["prefilled"]}
    assert "sick" in next(q["value"] for q in p["question_sets"]["letter"]["prefilled"] if q["id"] == "subject")


def test_intake_extractor_extracts_teacher_name_and_recipient():
    """THE NAME WAS NEVER EXTRACTED (user mandate, 2026-11-16): 'the AI is
    asking me to submit my name … even though i stated that in the earliest
    msg'. Explicit announcements count; loose 'i am X' never does."""
    ex = ca._intake_extract("My name is Asma Bano, teacher at City School")
    assert ex["fields"]["name"] == "Asma Bano"
    assert ex["fields"]["school"] == "City School"
    ex2 = ca._intake_extract("mera naam Faisal hai, leave application banani hai")
    assert ex2["fields"]["name"] == "Faisal"
    # 'i am sick' must NOT become a name
    ex3 = ca._intake_extract("i am sick today, make my leave application")
    assert "name" not in ex3["fields"]
    # the recipient announced plainly
    ex4 = ca._intake_extract("write a letter to the principal about the bench")
    assert ex4["fields"]["recipient"] == "The Principal"
    ex5 = ca._intake_extract("principal sahab ke naam application likh dein")
    assert ex5["fields"]["recipient"] == "The Principal"


def test_context_intake_fields_read_the_whole_conversation():
    """THE EXACT LIVE COMPLAINT: the teacher introduced themselves in the
    FIRST message; a later 'make my leave application' turn must not re-ask
    the name/school — the whole transcript is the extraction source, and a
    stale 'today' from an older message never becomes the date."""
    history = [
        {"role": "teacher", "text": "hello my name is Asma Bano i teach at "
         "Green Valley School class 6"},
        {"role": "assistant", "text": "Hello! Kya banana hai?"},
        {"role": "teacher", "text": "aaj ka pata nahi, kal dekhte hain"},
    ]
    fields = ca._context_intake_fields(history, None, "make my leave application")
    assert fields["name"] == "Asma Bano"
    assert fields["school"] == "Green Valley School"
    assert fields["class_or_grade"] == "Class 6"
    # 'date' is NEVER inherited from history — only the current turn sets it
    assert "date" not in fields
    # and the current turn's own extraction wins on conflicts
    fields2 = ca._context_intake_fields(
        history, None, "application for my new job at Radio Pakistan School"
    )
    assert "Radio Pakistan" in fields2["school"]


def test_context_intake_fields_read_the_saved_intake():
    """The model's save_intake facts (canonical fields + labelled details)
    are already-given details too."""
    intake = {
        "school_name": "City School",
        "class_or_grade": "Class 8",
        "subject_name": "Maths",
        "details": ["reason: my son has fever and cannot attend", "name: Asma"],
    }
    fields = ca._context_intake_fields([], intake, "make the leave application")
    assert fields["school"] == "City School"
    assert fields["class_or_grade"] == "Class 8"
    assert fields["subject"] == "Maths"
    assert "fever" in fields["reason"]
    assert fields["name"] == "Asma"


def test_onboarding_payload_with_context_never_reasks_known_details():
    """THE FULL FIX: details from the FIRST message (via context fields) are
    prefills on a LATER turn's payload — the modal only asks what is truly
    missing. No history → the rational pass is skipped (deterministic only)."""
    ctx = {
        "name": "Asma Bano",
        "school": "Green Valley School",
        "reason": "my son is sick",
        "recipient": "The Principal",
    }
    p = ca._onboarding_payload("make my leave application", ctx, [])
    assert p["category"] == "application"
    q_ids = [q["id"] for q in p["questions"]]
    pf_ids = {q["id"]: q["value"] for q in p["prefilled"]}
    # everything the teacher already stated is prefilled, nothing re-asked
    assert "sender_name" not in q_ids and pf_ids.get("sender_name") == "Asma Bano"
    assert "organization" not in q_ids and pf_ids.get("organization") == "Green Valley School"
    assert "reason" not in q_ids and pf_ids.get("reason") == "my son is sick"
    assert "recipient" not in q_ids and pf_ids.get("recipient") == "The Principal"
    assert "subject" not in q_ids  # the reason rides the subject line too
    # only the date question remains (the current words said nothing about it)
    assert q_ids == ["date"]


def test_llm_fill_known_fields_is_defensive():
    """The rational pass must never raise and never invent: garbage in the
    engine slot, refused values and unknown ids all collapse to {} or to
    clean values."""
    remaining = [
        {"id": "sender_name", "label": "Your name", "type": "text", "required": True},
        {"id": "organization", "label": "School / Company", "type": "text", "required": False},
    ]
    # no history at all → {} without any engine call
    assert ca._llm_fill_known_fields([], "make a paper", "exam", remaining) == {}
    # remaining empty → {} without any engine call
    assert ca._llm_fill_known_fields(
        [{"role": "teacher", "text": "hi"}], "", "exam", []
    ) == {}


def test_llm_fill_known_fields_parses_and_validates(monkeypatch):
    """The Flash-Lite read returns strict JSON; values are validated against
    the remaining ids, refusals dropped, long values capped."""
    remaining = [
        {"id": "sender_name", "label": "Your name", "type": "text", "required": True},
        {"id": "recipient", "label": "Addressed to", "type": "text", "required": True},
    ]

    class _Resp:
        text = '{"sender_name": "Asma Bano", "recipient": "not mentioned", ' \
               '"bogus_id": "x", "extra": "' + "v" * 500 + '"}'

    class _Models:
        def generate_content(self, **kwargs):
            return _Resp()

    class _Client:
        models = _Models()

    class _FakeTypes:
        class GenerateContentConfig:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

        class Content:
            def __init__(self, **kwargs):
                self.kwargs = kwargs

        class Part:
            @staticmethod
            def from_text(text=None):
                return text

    monkeypatch.setattr(ca, "_ensure_sdk", lambda: (object(), _FakeTypes))
    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k"])
    monkeypatch.setattr(
        ca, "_get_or_build_client", lambda key, ms: _Client()
    )
    history = [{"role": "teacher", "text": "my name is Asma Bano"}]
    out = ca._llm_fill_known_fields(history, "", "application", remaining)
    assert out.get("sender_name") == "Asma Bano"
    assert "recipient" not in out  # a refusal is not a value
    assert "bogus_id" not in out  # unknown ids are dropped
    for v in out.values():
        assert len(v) <= ca._LLM_FILL_MAX_CHARS


def test_onboarding_payload_rational_pass_fills_from_history(monkeypatch):
    """With history present and questions still open, the rational pass runs
    and its answers become prefills (the modal asks only what is missing)."""
    remaining_hint = None

    def fake_fill(history, user_text, category, remaining):
        nonlocal remaining_hint
        remaining_hint = [q["id"] for q in remaining]
        return {"sender_name": "Asma Bano", "recipient": "The Principal"}

    monkeypatch.setattr(ca, "_llm_fill_known_fields", fake_fill)
    history = [{"role": "teacher", "text": "hello, my name is Asma Bano"}]
    p = ca._onboarding_payload(
        "make my leave application for tomorrow",
        {"reason": "my son is sick"},
        history,
    )
    assert remaining_hint is not None  # the pass ran
    q_ids = [q["id"] for q in p["questions"]]
    pf_ids = {q["id"]: q["value"] for q in p["prefilled"]}
    assert "sender_name" not in q_ids and pf_ids.get("sender_name") == "Asma Bano"
    assert "recipient" not in q_ids and pf_ids.get("recipient") == "The Principal"
    # date still asked (the words DID say tomorrow → prefilled deterministically)
    assert "date" not in q_ids


def test_onboarding_payload_general_pass_arms_the_type_grid(monkeypatch):
    """THE TYPE QUESTION shelves are armed by the general rational read: a
    teacher who introduced themselves in message one never gets re-asked
    after picking a type from the grid."""
    monkeypatch.setattr(
        ca,
        "_llm_context_fields",
        lambda history, user_text: {
            "name": "Asma Bano", "school": "City School",
        },
    )
    history = [
        {"role": "teacher", "text": "hello i am Asma Bano teaching at City School"},
        {"role": "assistant", "text": "hello!"},
    ]
    p = ca._onboarding_payload("mujhe school ke liye aik document banani hai", None, history)
    assert p["category"] == ""  # the type question still stands
    app = p["question_sets"]["application"]
    pf = {q["id"]: q["value"] for q in app["prefilled"]}
    q_ids = [q["id"] for q in app["questions"]]
    assert pf.get("sender_name") == "Asma Bano"
    assert pf.get("organization") == "City School"
    assert "sender_name" not in q_ids and "organization" not in q_ids
    # the deterministic fields are never overwritten by the read
    monkeypatch.setattr(
        ca, "_llm_context_fields", lambda history, user_text: {"name": "WRONG"}
    )
    history2 = [{"role": "teacher", "text": "my name is Real Name"}]
    ctx2 = ca._context_intake_fields(history2, None, "make an application")
    p2 = ca._onboarding_payload("make an application", ctx2, history2)
    pf2 = {q["id"]: q["value"] for q in p2["question_sets"]["application"]["prefilled"]}
    assert pf2.get("sender_name") == "Real Name"


def test_llm_context_fields_is_defensive():
    """No teacher turns → {} with zero engine calls; nothing else raises."""
    assert ca._llm_context_fields([], "make a paper") == {}
    assert ca._llm_context_fields(
        [{"role": "assistant", "text": "hi"}], ""
    ) == {}


def test_flow_net_no_type_opens_the_type_question(monkeypatch):
    """The flow net's ask-first state: a create ask with NO type named
    opens the onboarding with an EMPTY category and ZERO questions — the
    grid IS the question; the old 'general' recommendation is gone."""
    _patch_agent(monkeypatch, [{"text": "Aur batayein, kya banana hai?"}])
    result = ca.run_agent_turn(None, [], "i want a document for my school")
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "flow_net"
    assert ob["category"] == ""
    assert ob["category_locked"] is False
    assert ob["questions"] == []
    assert ob["question_sets"]["application"]["questions"]


def test_model_block_no_type_is_stripped_to_the_type_question(monkeypatch):
    """THE HARD RULE: the model guessed 'application' for a type the
    teacher never named — the guess is STRIPPED, the card opens as the
    type question (no category, no questions, no Recommended badge)."""
    reply = (
        "Zaroor!"
        '<guided_onboarding><template_options category="application" />'
        '<questions_form max="7">'
        '<field id="reason" label="Reason" type="text" required="true" />'
        '<field id="date" label="Date" type="date" required="true" />'
        "</questions_form></guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], "mujhe kuch banana hai jaldi")
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "model"
    assert ob["category"] == ""
    assert ob["category_locked"] is False
    assert ob["questions"] == []
    assert ob["prefilled"] == []
    # the per-category sets still ride (the pick opens the right form)
    assert ob["question_sets"]["application"]["questions"]
    assert "guided_onboarding" not in result["reply"]


def test_model_block_right_shelf_zero_fields_gets_server_defaults(monkeypatch):
    """The model named the right shelf but spoke no usable fields — the
    server's default set for that category fills the form (never an empty
    question modal)."""
    reply = (
        '<guided_onboarding><template_options category="invoice" />'
        "</guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], "make me an invoice")
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "model"
    assert ob["category"] == "invoice"
    assert ob["category_locked"] is True
    assert 0 < len(ob["questions"]) <= 7
    assert any(q["id"] == "business_name" for q in ob["questions"])


def test_model_block_wrong_shelf_value_prefills_are_dropped(monkeypatch):
    """A wrong-shelf guess drops the model's tailored fields AND its
    value-prefills — only the intake extractor's own findings survive."""
    reply = (
        '<guided_onboarding><template_options category="letter" />'
        '<questions_form max="7">'
        '<field id="recipient" label="Addressed to" type="text" required="true" value="Principal Sahab" />'
        "</questions_form></guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], LEAVE_MSG)
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["category"] == "application"
    assert ob["category_locked"] is True
    # the server's application defaults, intake-filtered
    ids = [q["id"] for q in ob["questions"]]
    assert "recipient" in ids and "reason" not in ids and "subject" not in ids
    pf = {p["id"]: p for p in ob["prefilled"]}
    assert "reason" in pf and "subject" in pf
    # the model's letter-flavored value prefill is gone
    assert "Principal Sahab" not in json.dumps(ob["prefilled"])


def test_answers_net_lands_the_document_when_the_model_re_spoke_the_flow(monkeypatch):
    """THE ANSWERS NET (found live 2026-11-14): the modal's submit carried
    the pick + the answers, and the lite model answered that turn by
    RE-SPEAKING the onboarding block instead of calling author_document —
    a re-ask after the teacher had done everything. The deterministic net
    runs the author round on the composed request itself, strips the
    re-asked card, and lands the document."""
    rec = _patch_agent(
        monkeypatch,
        [{"text": (
            "Zaroor!"
            '<guided_onboarding><template_options category="application" />'
            "</guided_onboarding>"
        )}],
    )
    composed = (
        "Selected template: Application — Formal\nCategory: application\nDetails:\n"
        "- Addressed to: The Principal (told in the first message)\n"
        "- Subject (the request): leave for three days"
    )
    result = ca.run_agent_turn(
        None, [], composed,
        template_base_id="tpl_application_formal", template_base_html=GOOD_HTML,
    )
    assert rec["author_calls"] == 1  # the net ran the round the model skipped
    kinds = [e["type"] for e in result["tool_events"]]
    assert "document_created" in kinds
    ev = [e for e in result["tool_events"] if e["type"] == "document_created"][0]
    assert ev["origin"] == "net"
    assert "onboarding_shown" not in kinds  # the re-asked card is GONE
    assert result["document"] is not None
    assert "Here's your document" in result["reply"]
    # the author round created from the picked design's own HTML
    assert rec["author_requests"][0]["base_html"] == GOOD_HTML
    assert rec["author_requests"][0]["operation"] == "create"
    assert rec["author_requests"][0]["instruction"].startswith("Selected template:")


def test_answers_net_does_not_double_run_after_a_real_author(monkeypatch):
    """When the model DID call author_document and the document landed, the
    answers net stands down — one artifact, one round."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "the answers"}}],
             "text": ""},
            {"text": "Here it is."},
        ],
    )
    composed = (
        "Selected template: Application — Formal\nCategory: application\nDetails:\n"
        "- Addressed to: The Principal (told in the first message)"
    )
    result = ca.run_agent_turn(
        None, [], composed,
        template_base_id="tpl_application_formal", template_base_html=GOOD_HTML,
    )
    assert rec["author_calls"] == 1  # the model's own round, no net double
    kinds = [e["type"] for e in result["tool_events"]]
    assert "document_created" in kinds
    ev = [e for e in result["tool_events"] if e["type"] == "document_created"][0]
    assert ev["origin"] != "net"


def test_flow_net_locks_category_and_skips_answered_questions(monkeypatch):
    """The flow net's onboarding now carries the extraction: locked
    category + filtered questions + prefilled details."""
    _patch_agent(monkeypatch, [{"text": "ok"}])
    result = ca.run_agent_turn(None, [], LEAVE_MSG)
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "flow_net"
    assert ob["category"] == "application"
    assert ob["category_locked"] is True
    assert all(q["id"] not in ("reason", "subject") for q in ob["questions"])
    assert any(p["id"] == "reason" for p in ob["prefilled"])
    # THE CARD DOES THE TALKING: the filler opener is replaced by one line
    assert "Bilkul" not in result["reply"]
    assert len(result["reply"].splitlines()) <= 2


def test_model_block_wrong_category_is_corrected_by_extractor(monkeypatch):
    """The lite model live-classified a leave application as "letter" —
    the extractor's phrase-anchored verdict OVERRIDES the model's guess,
    and the already-given reason becomes a prefill, not a question."""
    reply = (
        "Bilkul, leave application banate hain."
        '<guided_onboarding><template_options category="letter" />'
        '<questions_form max="7">'
        '<field id="recipient" label="Addressed to" type="text" required="true" />'
        '<field id="subject" label="Subject (the request)" type="text" required="true" />'
        '<field id="sender_name" label="Your name" type="text" required="true" />'
        "</questions_form></guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], LEAVE_MSG)
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    assert ob["origin"] == "model"
    assert ob["category"] == "application"  # corrected from "letter"
    assert ob["category_locked"] is True
    ids = [q["id"] for q in ob["questions"]]
    assert "subject" not in ids  # the request was already stated
    assert "recipient" in ids
    assert any(p["id"] == "subject" and "SaaS" in p["value"] for p in ob["prefilled"])


def test_model_value_fields_become_prefills(monkeypatch):
    """The EXTRACT FIRST prompt rule: a field the model marked value="…"
    (the teacher already answered it) never shows as a question."""
    reply = (
        '<guided_onboarding><template_options category="cover" />'
        '<questions_form max="7">'
        '<field id="topic" label="Topic" type="text" required="true" value="Photosynthesis project" />'
        '<field id="date" label="Date" type="date" required="true" />'
        "</questions_form></guided_onboarding>"
    )
    _patch_agent(monkeypatch, [{"text": reply}])
    result = ca.run_agent_turn(None, [], "make my project cover page about photosynthesis")
    ob = [e for e in result["tool_events"] if e["type"] == "onboarding_shown"][0]
    ids = [q["id"] for q in ob["questions"]]
    assert "topic" not in ids and "date" in ids
    assert any(p["id"] == "topic" and p["value"] == "Photosynthesis project" for p in ob["prefilled"])


def test_guided_onboarding_value_attr_parses():
    reply = (
        '<guided_onboarding><questions_form max="7">'
        '<field id="reason" label="Reason" type="text" required="true" value="family wedding" />'
        "</questions_form></guided_onboarding>"
    )
    ob = arch.extract_guided_onboarding(reply)
    assert ob is not None
    assert ob["questions"][0]["value"] == "family wedding"


# ---------------------------------------------------------------------------
# FREE CLARITY (user mandate 2026-11-17: "give AI also the voice Golu to
# pop Questions to answer for clarity") — the <clarify> protocol
# ---------------------------------------------------------------------------

def test_free_clarity_block_parses_and_strips():
    text = (
        'One short line. <clarify><question label="Event ka naam?" '
        'placeholder="annual day" /><question label="School?" /></clarify>'
    )
    qs, stripped = ca._extract_clarify(text)
    assert qs and len(qs) == 2
    assert qs[0]["label"] == "Event ka naam?" and qs[0]["placeholder"] == "annual day"
    assert "<clarify" not in stripped and "One short line." in stripped


def test_free_clarity_caps_at_three_and_needs_labels():
    many = "<clarify>" + "".join(f'<question label="q{i}" />' for i in range(6)) + "</clarify>"
    qs, _ = ca._extract_clarify("x " + many)
    assert len(qs) == 3
    labelless = "<clarify><question placeholder='no label' /><question label='real' /></clarify>"
    qs2, _ = ca._extract_clarify(labelless)
    assert len(qs2) == 1 and qs2[0]["label"] == "real"


def test_free_clarity_absent_leaves_words_untouched():
    qs, stripped = ca._extract_clarify("plain words, no block")
    assert qs is None and stripped == "plain words, no block"
    assert ca._extract_clarify("")[0] is None


# ---------------------------------------------------------------------------
# #78 — THE MATCH & THE BOARD QUESTION (user: "what is this mismatch between
# text" + "make golu ask more questions if there is no source, like which
# board, if the text is web based")
# ---------------------------------------------------------------------------

def test_free_clarity_options_parse_into_chips():
    text = (
        'Ek chhota sawal. <clarify><question label="Kaunsa board follow karein?" '
        'options="BSEK Karachi (Sindh)|BISE Lahore (Punjab)|Federal Board (FBISE)" '
        'placeholder="BSEK Karachi" /></clarify>'
    )
    qs, stripped = ca._extract_clarify(text)
    assert qs and qs[0]["label"] == "Kaunsa board follow karein?"
    assert qs[0]["options"] == [
        "BSEK Karachi (Sindh)", "BISE Lahore (Punjab)", "Federal Board (FBISE)",
    ]
    assert "<clarify" not in stripped and "Ek chhota sawal." in stripped


def test_free_clarity_options_absent_or_empty_stay_off_the_card():
    no_opt = '<clarify><question label="School ka naam?" placeholder="x" /></clarify>'
    qs, _ = ca._extract_clarify(no_opt)
    assert "options" not in qs[0]
    empty_opt = '<clarify><question label="Kya?" options="  |  |" /></clarify>'
    qs2, _ = ca._extract_clarify(empty_opt)
    assert "options" not in qs2[0]


def test_free_clarity_options_capped_at_eight_and_48_chars():
    many = "|".join(f"Option {i} " + "x" * 60 for i in range(12))
    qs, _ = ca._extract_clarify(f'<clarify><question label="Kaunsa?" options="{many}" /></clarify>')
    assert len(qs[0]["options"]) == 8
    assert all(len(o) <= 48 for o in qs[0]["options"])


def test_board_is_a_canonical_intake_field():
    assert "board" in ca.INTAKE_FIELDS
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(
        ca.TOOL_SAVE_INTAKE,
        {"fields": {"class_or_grade": "10", "subject_name": "English", "board": "BSEK Karachi"}},
        state,
    )
    assert ok and payload["saved"] is True
    assert state["intake"]["board"] == "BSEK Karachi"
    assert state["tool_events"][0]["fields"]["board"] == "BSEK Karachi"


def test_execute_save_intake_emits_the_live_intake_event():
    """THE LIVE INTAKE (#78): the saved facts ride the stream the moment
    they are saved — the memory strip speaks the current work mid-turn."""
    captured: list = []
    state = {"tool_events": [], "intake": {}, "_progress": captured.append}
    ca._execute_tool(
        ca.TOOL_SAVE_INTAKE,
        {"fields": {"subject_name": "English", "board": "BSEK"}},
        state,
    )
    assert captured and captured[-1]["type"] == "intake"
    assert captured[-1]["fields"]["board"] == "BSEK"
    assert "ready" not in captured[-1]["fields"]


def test_find_book_no_source_note_directs_the_board_question(monkeypatch):
    """No source = a web-based paper = the board must be asked (one clarify
    card) before authoring — never a silent guess."""
    class _NoSource:
        @staticmethod
        def resolve_book_source(*_a, **_k):
            return {"status": "none", "source_kind": "none"}
    monkeypatch.setattr(ca, "bs", _NoSource)
    state = {"tool_events": [], "intake": {}}
    ok, payload = ca._execute_tool(ca.TOOL_FIND_BOOK, {"book_query": "BSEK Class 10 English"}, state)
    assert ok and payload["found"] is False
    note = payload["note"]
    assert "Kaunsa board follow karein?" in note
    assert "<clarify" in note and "save_intake" in note
    assert state["tool_events"][-1]["type"] == "source_found"
    assert state["tool_events"][-1]["found"] is False


def test_prompt_carries_the_board_question_mandate():
    p = ca.AGENT_SYSTEM_PROMPT
    assert "THE BOARD QUESTION" in p
    assert "Kaunsa board follow karein?" in p
    assert "BSEK Karachi (Sindh)|BISE Lahore (Punjab)" in p
    assert "WEB-BASED" in p.upper()


def test_save_intake_schema_carries_board():
    _genai, types = ca._ensure_sdk()
    tools = ca._build_tools(types)
    names = {
        td.name: td
        for td in (d for t in tools for d in (t.function_declarations or []))
    }
    props = names["save_intake"].parameters.properties["fields"].properties
    assert "board" in props


# ---------------------------------------------------------------------------
# #92 — THE ANSWER THAT CLICKS: the clarify card is a FULL STOP for the
# pipeline (the exam net used to author straight through the open card —
# a dead "Jawab bhejein" button for the whole authoring round, and the
# paper shipped with the board answer never heard), the composed answers
# ALWAYS build (the clarify answer net — the flow's last mile cannot
# depend on the model's mood), and a landed document OWNS its turn (no
# question card opens on top of a finished paper).
# ---------------------------------------------------------------------------

_BOARD_CLARIFY_META = {
    "tool_events": [
        {
            "type": "clarify_shown",
            "questions": [
                {
                    "label": "Kaunsa board follow karein?",
                    "placeholder": "",
                    "options": [
                        "BSEK Karachi (Sindh)",
                        "BISE Lahore (Punjab)",
                        "Koi bhi / General",
                    ],
                }
            ],
        }
    ]
}

_EXAM_ASK = "Make me an exam paper for Class 9-10, Computer."
_BOARD_ANSWER = "Kaunsa board follow karein?: BSEK Karachi (Sindh)"


def _seeded_exam_doc():
    """A v1 exam-template seed — the artifact shape the screenshot session
    had on screen (origin exam-template, current 1, never filled)."""
    return arch.new_document_artifact(
        "doc_1", GOOD_HTML, template="tpl_exam_solved_en",
        note="the seeded design", origin="exam-template",
    )


def test_clarify_stops_the_exam_net(monkeypatch):
    """THE SCREENSHOT REPRO (prod, 2026-11-24): the exam ask on a v1 seed
    made the model ask the board — and the exam net authored STRAIGHT
    THROUGH the open card, so 'Jawab bhejein' sat grey for the whole round.
    Now the card is a full stop: no author round, the card lands active."""
    rec = _patch_agent(monkeypatch, [{"text": (
        "Ek chhota sawal: kaunsa board follow karein? "
        '<clarify><question label="Kaunsa board follow karein?" '
        'options="BSEK Karachi (Sindh)|BISE Lahore (Punjab)|Koi bhi / General" />'
        "</clarify>"
    )}])
    result = ca.run_agent_turn(
        None, [], _EXAM_ASK,
        document=_seeded_exam_doc(),
    )
    assert rec["author_calls"] == 0  # the net STOOD DOWN — the card owns the turn
    kinds = [e["type"] for e in result["tool_events"]]
    assert "clarify_shown" in kinds
    assert "document_created" not in kinds and "document_edited" not in kinds
    assert result["document"] is None  # nothing landed — the v1 seed rides session_document untouched
    assert "Chand zaroori baatein" in result["reply"]  # the card does the talking


def test_clarify_stops_the_answers_net(monkeypatch):
    """A genuine missing-essential clarify on a 'Selected template:' order
    means the teacher answers FIRST — the answers net waits (the dead
    button cannot return on the order turn)."""
    rec = _patch_agent(monkeypatch, [{"text": (
        "School ka naam bata dein. "
        '<clarify><question label="School ka naam?" placeholder="e.g. Govt High School" />'
        "</clarify>"
    )}])
    result = ca.run_agent_turn(
        None, [], "Selected template: Application — Formal\nDetails: leave for three days",
        template_base_id="tpl_application_formal", template_base_html=GOOD_HTML,
    )
    assert rec["author_calls"] == 0
    kinds = [e["type"] for e in result["tool_events"]]
    assert "clarify_shown" in kinds
    assert "document_created" not in kinds


def test_document_landing_silences_the_clarify_card(monkeypatch):
    """THE DOCUMENT-OWNERS LAW: the model called the author AND spoke a
    <clarify> in the same breath (mood noise) — the doc wins, no question
    card opens on top of a finished document, and the leftover lead line
    collapses into the landing sentence."""
    rec = _patch_agent(
        monkeypatch,
        [
            {"calls": [{"name": ca.TOOL_AUTHOR_DOCUMENT,
                        "args": {"operation": "create", "instruction": "the paper"}}],
             "text": ""},
            {"text": (
                "Ek chhota sawal: kaunsa board follow karein? "
                '<clarify><question label="Kaunsa board follow karein?" />'
                "</clarify>"
            )},
        ],
        author_result=GOOD_HTML,
    )
    result = ca.run_agent_turn(None, [], _EXAM_ASK)
    assert rec["author_calls"] == 1
    kinds = [e["type"] for e in result["tool_events"]]
    # an exam ask seeds-then-edits (#48) — the landing may carry either
    # event shape; what must NEVER happen is the question card on top.
    assert "document_created" in kinds or "document_edited" in kinds
    assert "clarify_shown" not in kinds  # the doc owns the turn
    assert "chhota sawal" not in result["reply"]
    # #99 THE FAST LANDING: the turn ENDS at the landing — the clarify step
    # never even runs (one agent call, one author call), and the reply is
    # the deterministic landing sentence naming the artifact.
    assert rec["agent_calls"] == 1
    assert "tayyar hai" in result["reply"]


def test_clarify_answer_net_builds_from_the_composed_answers(monkeypatch):
    """THE CLARIFY ANSWER NET (v3 wire contract): the teacher answered the
    board card and the lite brain just CHATTED (no author call) — the
    deterministic round runs on ask + answers together, origin net. THE V3
    PAPER LANE: one net round legitimately makes MULTIPLE author-model
    calls — the pre-computed PAPER BLUEPRINT rides first (the parsed
    ask + answers become the official scheme), then the ZERO-LATIN REWRITE
    pass on the produced paper. The paper ALWAYS builds."""
    history = [
        {"role": "teacher", "text": _EXAM_ASK, "meta": None},
        {"role": "assistant", "text": "Chand zaroori baatein — card par jawab de dein.",
         "meta": _BOARD_CLARIFY_META},
    ]
    rec = _patch_agent(monkeypatch, [{"text": "Ji bilkul, note kar liya!"}])
    result = ca.run_agent_turn(None, history, _BOARD_ANSWER)
    assert rec["author_calls"] >= 1  # the net ran the round the model skipped
    # THE V3 BLUEPRINT: the net's spec (ask + answers) pre-computes into the
    # official-scheme blueprint — the board answer rides the spec verbatim.
    blueprint = rec["author_requests"][0]["instruction"]
    assert "PAPER BLUEPRINT" in blueprint
    assert "BSEK Karachi (Sindh)" in blueprint
    ev = [e for e in result["tool_events"] if e["type"] == "document_created"][0]
    assert ev["origin"] == "net"
    assert result["document"] is not None
    assert "Here's your document" in result["reply"]


def test_clarify_answer_net_snaps_to_the_seed_fill(monkeypatch):
    """A v1 seed on screen (the screenshot session's state) — the composed
    board answer FILLS it: same doc_1, v2 lands, never a second card."""
    history = [
        {"role": "teacher", "text": _EXAM_ASK, "meta": None},
        {"role": "assistant", "text": "Chand zaroori baatein — card par jawab de dein.",
         "meta": _BOARD_CLARIFY_META},
    ]
    rec = _patch_agent(monkeypatch, [{"text": "ok"}], author_result=GOOD_HTML_V2)
    result = ca.run_agent_turn(None, history, _BOARD_ANSWER, document=_seeded_exam_doc())
    req = rec["author_requests"][0]
    assert req["operation"] == "edit" and req["doc_id"] == "doc_1"
    doc = result["document"]
    assert doc["doc_id"] == "doc_1" and doc["current"] == 2
    ev = [e for e in result["tool_events"] if e["type"] == "document_edited"][0]
    assert ev["origin"] == "net"


def test_clarify_answer_net_ignores_plain_chat(monkeypatch):
    """The net fires on THE ASKED LABELS only — a detour reply ('ok wait',
    a plain question) never triggers a build nobody ordered."""
    history = [
        {"role": "teacher", "text": _EXAM_ASK, "meta": None},
        {"role": "assistant", "text": "Chand zaroori baatein — card par jawab de dein.",
         "meta": _BOARD_CLARIFY_META},
    ]
    rec = _patch_agent(monkeypatch, [{"text": "Theek hai, ruko."}])
    result = ca.run_agent_turn(None, history, "ok wait, pehle ye batao")
    assert rec["author_calls"] == 0
    assert result["document"] is None


def test_last_clarify_reader_finds_the_labels_and_the_ask():
    """The reader: labels from the card's meta, the ask from the teacher
    turn that preceded it; None on plain history."""
    history = [
        {"role": "teacher", "text": _EXAM_ASK, "meta": None},
        {"role": "assistant", "text": "card line", "meta": _BOARD_CLARIFY_META},
        {"role": "teacher", "text": _BOARD_ANSWER, "meta": None},
    ]
    got = ca._last_clarify_of_history(history)
    assert got is not None
    assert got["labels"] == ["Kaunsa board follow karein?"]
    assert got["ask"] == _EXAM_ASK
    assert ca._last_clarify_of_history([]) is None
    assert ca._last_clarify_of_history([
        {"role": "teacher", "text": "hello", "meta": None},
        {"role": "assistant", "text": "hi", "meta": None},
    ]) is None


# ---------------------------------------------------------------------------
# #47 — THE REPLICA: the design of the attached/given template is the spec
# ---------------------------------------------------------------------------

class _CaptureAuthorClient:
    """Captures every generate_content call; replies from a queue."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []
        self.configs = []
        self.models = self  # arch calls client.models.generate_content

    def generate_content(self, model=None, contents=None, config=None):
        self.calls.append(contents)
        self.configs.append(config)
        return self.responses.pop(0)


def test_author_prompt_carries_the_replica_law():
    """The base-template block is a CLONE order, not a vibe (#47): same
    styles verbatim, same blocks, every image crop byte-for-byte."""
    _genai, types = ca._ensure_sdk()
    client = _CaptureAuthorClient([_FakeResponse(text=GOOD_HTML)])
    out = arch.author_document(
        client, types, [], instruction="make it", base_html=GOOD_HTML
    )
    assert out and "Leave Application" in out
    assert len(client.calls) == 1
    last = client.calls[0][-1]
    text = "".join(
        p.text or "" for p in last.parts if getattr(p, "text", None)
    )
    assert "REPLICA LAW" in text and "STRUCTURAL CLONE" in text
    assert GOOD_HTML in text  # the base rides whole


def test_crop_carry_guard_retries_dropped_crops():
    """A replica that drops the base's image crops gets ONE deterministic
    corrective retry; the improved retry wins, a worse one is discarded."""
    _genai, types = ca._ensure_sdk()
    crop = "data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    base = f'<!DOCTYPE html><html><body><div class="page"><img src="{crop}"></div></body></html>'
    missing = base.replace(f'<img src="{crop}">', "")
    complete = base.replace("<img ", '<img alt="sig" ')
    client = _CaptureAuthorClient([
        _FakeResponse(text=missing),   # dropped the crop
        _FakeResponse(text=complete),  # carried it
    ])
    out = arch.author_document(
        client, types, [], instruction="copy", base_html=base
    )
    assert len(client.calls) == 2  # the corrective retry fired
    assert crop[:48] in out


def test_crop_carry_guard_keeps_a_clean_first_pass():
    _genai, types = ca._ensure_sdk()
    crop = "data:image/png;base64,BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"
    base = f'<!DOCTYPE html><html><body><div class="page"><img src="{crop}"></div></body></html>'
    client = _CaptureAuthorClient([_FakeResponse(text=base)])
    out = arch.author_document(
        client, types, [], instruction="copy", base_html=base
    )
    assert len(client.calls) == 1  # no wasted retry on a faithful output
    assert crop[:48] in out


def test_user_template_seed_edits_in_place(monkeypatch):
    """THE SEED-THEN-EDIT REPLICA (#47): a user:<id> pick seeds the digitized
    design as v1 and the author round runs as an EDIT on the SAME doc_id —
    the design's structure is the artifact, content swaps into it."""
    tpl_html = GOOD_HTML
    rec = _patch_agent(monkeypatch, [{"text": "Ji bilkul."}], author_result=GOOD_HTML_V2)
    result = ca.run_agent_turn(
        None,
        [],
        "Selected template: My Design (my uploaded design)\nDetails: fresh admission form for Ahmed Khan",
        template_base_html=tpl_html,
        template_base_id="user:ut_abc",
    )
    doc = result["document"]
    assert doc is not None and doc["current"] == 2
    versions = doc["versions"]
    assert len(versions) == 2
    assert versions[0]["origin"] == "user-template"  # v1 = the seed design
    assert versions[1]["origin"] == "author"
    req = rec["author_requests"][0]
    assert req["doc_id"] == "doc_1"      # edited in place, never doc_2
    assert req["operation"] == "edit"    # content swap, not a rewrite
    assert req["current_html"] == tpl_html
    ev = result["tool_events"][-1]
    assert ev["type"] == "document_edited" and ev.get("inferred") is True


def test_photo_replica_net_runs_the_digitizer(monkeypatch):
    """A photo + 'copy this' ask runs the EXACT-COPY pipeline
    deterministically — the author-with-vision guess never handles it."""
    import base64 as _b64
    from PIL import Image as _Image
    import io as _io

    buf = _io.BytesIO()
    _Image.new("RGB", (200, 280), "white").save(buf, "JPEG")
    data_url = "data:image/jpeg;base64," + _b64.b64encode(buf.getvalue()).decode()

    def _fake_digitize(client, types, blob, mime, model=None, thinking_level="medium", hint=""):
        return {
            "language": "sindhi",
            "direction": "rtl",
            "title": "Copied page",
            "blocks": [{"kind": "line", "text_verbatim": "سوال 1"}],
        }

    monkeypatch.setattr(ca.dig, "digitize_page", _fake_digitize)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn, pass_key=False: fn(object(), "k") if pass_key else fn(object()))
    rec = _patch_agent(monkeypatch, [{"text": "Ji."}])
    result = ca.run_agent_turn(
        None,
        [],
        "copy this page exactly",
        image_data_url=data_url,
    )
    assert result["changed"] is True
    doc = result["document"]
    assert doc is not None and doc.get("origin") == "digitizer"
    evs = [e["type"] for e in result["tool_events"]]
    assert "document_created" in evs
    assert rec["author_calls"] == 0  # the guess never ran on a copy ask


def test_style_graft_restores_the_dropped_design_css():
    """The model rewrote the styles despite the carry note — the base's
    <style> block swaps back in VERBATIM (deterministic, zero tokens)."""
    _genai, types = ca._ensure_sdk()
    base = (
        '<!DOCTYPE html><html><head><style>'
        '.hdr{color:#1a4d2e;border-bottom:3px solid #1a4d2e}'
        '.sub{color:#444;font-size:10pt}'
        '.ttl{font-weight:700;text-align:center}'
        '.row{border:1px solid #999;padding:2mm}'
        '</style></head><body><div class="page hdr">Letterhead</div></body></html>'
    )
    rewrite = '<!DOCTYPE html><html><head><style>body{margin:0}</style></head><body><div class="page hdr">Letterhead</div></body></html>'
    client = _CaptureAuthorClient([_FakeResponse(text=rewrite), _FakeResponse(text=rewrite)])
    out = arch.author_document(client, types, [], instruction="fill", base_html=base)
    # the base's design rules travel back into the output
    assert ".hdr{color:#1a4d2e" in out
    assert ".row{border:1px solid #999" in out


def test_crop_graft_reattaches_all_lost_crops():
    """When the output carried NONE of the base's crops, the base's <img>
    tags re-attach deterministically before </body>."""
    _genai, types = ca._ensure_sdk()
    crop1 = "data:image/png;base64,CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC"
    base = (
        '<!DOCTYPE html><html><body><div class="page">'
        f'<img src="{crop1}" alt="stamp">'
        "</div></body></html>"
    )
    rewrite = '<!DOCTYPE html><html><body><div class="page">text only</div></body></html>'
    client = _CaptureAuthorClient([_FakeResponse(text=rewrite), _FakeResponse(text=rewrite)])
    out = arch.author_document(client, types, [], instruction="fill", base_html=base)
    assert crop1[:48] in out and "<img" in out


def test_hand_authored_artifact_fills_the_seed_not_a_new_v1(monkeypatch):
    """THE BYPASS FIX (#47, found live): the model wrote a <document_artifact>
    tag instead of calling the tool — the tag path used to land a from-
    scratch v1 beside the seeded design with no guards. Now: the guards run
    and the fill lands as the seed's v2."""
    crop = "data:image/png;base64,DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD"
    tpl_html = (
        '<!DOCTYPE html><html><head><style>.hdr{color:#123456}'
        ".tbl{border:1px solid #888}</style></head><body>"
        f'<div class="page hdr">Design</div><img src="{crop}" alt="stamp"></body></html>'
    )
    fill_html = (
        '<!DOCTYPE html><html><head><style>body{margin:0}</style></head>'
        '<body><div class="page hdr">Filled content</div></body></html>'
    )
    tag_reply = (
        f'<document_artifact doc_id="doc_1" version="2" title="Filled">'
        f"{fill_html}</document_artifact>"
    )
    _patch_agent(monkeypatch, [{"text": tag_reply}])
    result = ca.run_agent_turn(
        None,
        [],
        "Selected template: My Design (my uploaded design — already on screen as v1)\nTask: fill it",
        template_base_html=tpl_html,
        template_base_id="user:ut_xyz",
    )
    doc = result["document"]
    assert doc["current"] == 2
    assert doc["versions"][0]["origin"] == "user-template"
    # the grafts ran on the hand-authored html: the design's CSS + crop travel
    assert ".hdr{color:#123456" in doc["html"]
    assert crop[:48] in doc["html"]


# ---------------------------------------------------------------------------
# #48 — THE CANONICAL EXAM TEMPLATE ("every paper should follow this
# template whether it's just urdu or english or sindhi, do some changes like
# L2R and number changes") — the solved-paper design owns every exam ask.
# ---------------------------------------------------------------------------

def test_exam_ask_words_and_their_vetoes():
    assert ca._exam_ask("Class 10 ka sindhi solved paper banao")
    assert ca._exam_ask("test banao jaldi")
    assert ca._exam_ask("ڏهين ڪلاس جو سنڌي جو حل ٿيل پرچو ٺاهيو")
    assert ca._exam_ask("want to test the paper")  # the paper noun survives
    assert not ca._exam_ask("I want to test it tomorrow")  # the chat verb
    assert not ca._exam_ask("who is the principal")  # a question, never a seed


def test_seed_exam_language_picks_the_variant():
    # The CONTENT language outranks the ask's script.
    assert ca._seed_exam_language("sindhi ka solved paper banao") == "sd"
    assert ca._seed_exam_language("10th class urdu paper chahiye") == "ur"
    assert ca._seed_exam_language("make an english exam paper") == "en"
    assert ca._seed_exam_language("ڏهين ڪلاس جو پرچو ٺاهيو") == "sd"
    assert ca._seed_exam_language("سالانہ پرچہ بنائیں") == "ur"
    assert ca._seed_exam_language("make a paper") == "en"


def test_canonical_seeds_resolve_for_every_variant():
    probes = {"sd": "sindhi ka paper banao", "ur": "urdu ka paper banao",
              "en": "english ka paper banao"}
    for lang, probe in probes.items():
        html, tid = ca._canonical_exam_seed(probe)
        assert html and tid == f"tpl_exam_solved_{lang}"
        assert "210mm" in html and "@page" in html


def test_exam_ask_seeds_the_canonical_design(monkeypatch):
    """THE EXAM NET (#48): a Sindhi solved-paper ask on a fresh session seeds
    the canonical solved-paper design as v1 and the author round FILLS it as
    an EDIT on the SAME doc — the teacher sees v1 the design, v2 their paper."""
    from app.services import templates_library as _tl
    sd_seed = _tl.template_html("tpl_exam_solved_sd")[0]
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": "author_document",
                     "args": {"operation": "edit",
                              "instruction": "fill the solved paper"}}],
          "text": "Tayyar aahe."}],
        author_result=GOOD_HTML_V2,
    )
    result = ca.run_agent_turn(
        None,
        [],
        "ڏهين ڪلاس جو سنڌي جو حل ٿيل پرچو ٺاهيو — 15 MCQs، ڪل مارڪون 75",
    )
    doc = result["document"]
    assert doc is not None and doc["current"] == 2
    versions = doc["versions"]
    assert versions[0]["origin"] == "exam-template"  # v1 = the seed design
    assert doc["template"] == "tpl_exam_solved_sd"
    assert versions[1]["origin"] == "author"  # v2 = the fill
    req = rec["author_requests"][0]
    assert req["operation"] == "edit" and req["doc_id"] == "doc_1"
    assert req["base_html"] == sd_seed  # the canonical base rides whole


def test_exam_net_skips_explicit_no_template_but_seeds_plain_asks(monkeypatch):
    """The teacher's own words outrank the net: a build-own ask never seeds;
    a plain no-pick exam ask DOES — the mandate rides every fresh ask."""
    _patch_agent(monkeypatch, [{"text": "Theek aahe."}], author_result=GOOD_HTML)
    result = ca.run_agent_turn(None, [], "Class 10 ka test paper banao — par apna design, no template")
    assert result["document"] is None or (
        (result["document"].get("versions") or [{}])[0].get("origin") != "exam-template"
    )
    _patch_agent(monkeypatch, [{"text": "Theek aahe."}], author_result=GOOD_HTML)
    result2 = ca.run_agent_turn(None, [], "Class 10 ka sindhi paper banao jaldi se")
    assert result2["document"] is not None
    assert result2["document"]["versions"][0]["origin"] == "exam-template"


def test_exam_safety_net_injects_the_canonical_base(monkeypatch):
    """A create call with NO base on the turn (a released gate, a follow-up
    answers turn) still lands on the canonical design — the mandate cannot
    be lost to a skipped pick."""
    seed_html, seed_id = ca._canonical_exam_seed("10th class ka sindhi paper")
    state = {"_template_base_html": "", "_template_base_id": "", "intake": {}}
    _genai, types = ca._ensure_sdk()
    captured = {}

    def _fake_author(client, types_, contents, instruction="", base_html="",
                     current_html="", doc_id="doc_1", operation="create",
                     language=None, weight="light", model=None,
                     thinking_floor_override=None, lane="create",
                     has_images=False, on_progress=None, need_code_exec=True, **kwargs):
        # THE ZERO-LATIN REWRITE note: a Sindhi paper's FIRST (create) call
        # carries the canonical seed; a later language-rewrite call rides
        # operation="edit" with the produced html in current_html and an
        # empty base BY DESIGN — only the create call is under test here.
        captured.setdefault("create_base_html", base_html)
        captured["base_html"] = base_html
        captured["operation"] = operation
        return GOOD_HTML

    monkeypatch.setattr(ca.arch, "author_document", _fake_author)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn, pass_key=False: fn(object()))
    artifact, err = ca._author_candidate(
        state, types, [], "create", "make the paper with their details",
        "doc_1", None, "10th class ka sindhi paper banao",
    )
    assert err is None and artifact is not None
    # the CREATE call rode the canonical seed (the rewrite's empty base is
    # the edit shape, never the create shape)
    assert captured["create_base_html"] == seed_html
    assert state["_template_base_id"] == seed_id


def test_exam_create_call_snaps_to_the_seed_fill(monkeypatch):
    """FOUND LIVE: the model called CREATE on the freshly seeded design —
    doc_2 spawned beside the v1 skeleton and the teacher saw TWO cards for
    one paper. Now a create whose base IS the seed on screen snaps to the
    fill: same doc_1, v2 lands, never a second card."""
    rec = _patch_agent(
        monkeypatch,
        [{"calls": [{"name": "author_document",
                     "args": {"operation": "create",
                              "instruction": "build the paper"}}],
          "text": "Tayyar aahe."}],
        author_result=GOOD_HTML_V2,
    )
    result = ca.run_agent_turn(
        None,
        [],
        "Class 10 ka sindhi solved paper banao — 15 MCQs, total 75",
    )
    doc = result["document"]
    assert doc is not None and doc["doc_id"] == "doc_1"  # never doc_2
    assert doc["current"] == 2
    assert doc["versions"][0]["origin"] == "exam-template"
    assert doc["versions"][1]["origin"] == "author"
    req = rec["author_requests"][0]
    assert req["doc_id"] == "doc_1" and req["operation"] == "edit"
    assert req["current_html"], "the seed rode as the current html"
