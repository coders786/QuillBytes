"""LOCAL E2E HARNESS — the Gemini boundary mocked with deterministic stubs.

The sandbox's Google API region is geo-blocked ("User location is not
supported"), so the browser E2E runs the REAL app against a stubbed engine:
the chat brain speaks the guided-onboarding protocol, the author engine
returns a complete A4 document, the vision QA rounds through fix_needed ->
ready. Everything else (gates, nets, parsing, persistence, UI) is the real
production code path.
"""

import threading
import types as _types
from types import SimpleNamespace

import uvicorn

from app.main import app
from app.services import book_source as bs
from app.services import compose_agent as ca
from app.services import document_architect as arch

# --------------------------------------------------------------------------
# The stub chat brain: speaks the <guided_onboarding> protocol on any
# create-ask; otherwise a plain warm reply.
# --------------------------------------------------------------------------

ONBOARDING_REPLY = (
    "Pehle design chun lein — neeche se aik pasand kar lein!"
    "<guided_onboarding>"
    '<template_options category="cover" />'
    '<questions_form max="7">'
    '<field id="topic" label="Topic / Title" placeholder="e.g. Photosynthesis" type="text" required="true" />'
    '<field id="student_name" label="Student Name" placeholder="Full name" type="text" required="true" />'
    '<field id="school_name" label="School Name" placeholder="e.g. City School" type="text" required="true" />'
    '<field id="date" label="Date" placeholder="Today" type="date" required="true" />'
    '<field id="notes" label="Notes" placeholder="Anything else" type="text" required="false" />'
    "</questions_form>"
    "</guided_onboarding>"
)

READY_REPLY = "Here's your document — aap ka document tayyar hai! ✓"


class _StubResponse(SimpleNamespace):
    pass


def _resp(text: str) -> _StubResponse:
    return _StubResponse(text=text, candidates=[], function_calls=[])


def _stub_agent_generate(client, types, contents, system, tools, model=ca.COMPOSER_MODEL, **kwargs):
    blob = ""
    try:
        for c in contents or []:
            parts = getattr(c, "parts", None) or []
            for p in parts:
                t = getattr(p, "text", None)
                if t:
                    blob += "\n" + str(t)
    except Exception:
        blob = str(contents)
    low = blob.lower()
    # THE WEB SEARCH TOOL PATH (the citations-bar E2E): a "search test" ask
    # calls web_search with sample results — the frontend Sources chip must
    # render them as real citations.
    if "search test" in low and '"authored"' not in low:
        return SimpleNamespace(
            text="",
            candidates=[],
            function_calls=[SimpleNamespace(
                name=ca.TOOL_WEB_SEARCH,
                args={"search_query": "islamiat class 10 BSEK karachi model paper 2026"},
            )],
        )
    # THE PAPER TURN (#101-c replay, the 2026-11-28 screenshot scenario):
    # the exam ask where the brain makes NO function call and CLAIMS the
    # paper is ready — exactly the false-success that shipped empty on
    # production. The real nets (seed-then-fill, create-ask) must convert
    # this into a REAL landed paper; the stub says the lie verbatim.
    if ("paper" in low and any(w in low for w in ("islamiat", "exam", "bsek", "urdu", "sindhi", "science", "math", "model"))):
        return _resp(
            "Ho gaya — paper tayyar hai, niche check karein!"
        )
    # The create ask: speak the guided onboarding block (Rule 1).
    if (
        any(w in low for w in ("cover", "invoice", "certificate", "notice",
                               "worksheet", "application", "letter", "make me",
                               "banao", "bana do"))
        and "selected template" not in low
        and "template:" not in low
    ):
        return _resp(ONBOARDING_REPLY)
    # After the author tool ran (the function response is in the
    # transcript), close the turn with the warm confirmation.
    if '"authored"' in low or "already_this_turn" in low:
        return _resp(READY_REPLY)
    # The pick + answers arrived: the orchestrator calls THE document power
    # (Rule 2) — the strong authoring engine writes the complete HTML.
    if "selected template" in low or "template:" in low:
        # The instruction is the teacher's OWN turn (the last "Selected
        # template:" message in the transcript), not the whole blob.
        tail = ("Selected template" + blob.rsplit("Selected template", 1)[-1]) if "Selected template" in blob else blob[-1500:]
        return SimpleNamespace(
            text="",
            candidates=[],
            function_calls=[SimpleNamespace(
                name=ca.TOOL_AUTHOR_DOCUMENT,
                args={"operation": "create", "instruction": tail[:1500]},
            )],
        )
    return _resp(READY_REPLY)


# --------------------------------------------------------------------------
# THE SECTION WIRE STUB (the paper path, 2026-11-28): the sectioned round's
# small plain calls answer with the JSON the section prompt demands — count
# and kind parsed from the prompt's own SECTION SPEC line, MCQ items carrying
# 4 options. The scheme-extractor probe (system prompt names a scheme
# extractor) answers honestly empty: the research text is empty in the
# sandbox (the search wire is geo-blocked), and an empty extraction is the
# CORRECT answer that lets the coded fallback ride.
# --------------------------------------------------------------------------

import json as _json
import re as _re


def _stub_section_model_call(client, types, model, system, user_text,
                             on_progress=None, mode_ref=None, **kwargs):
    if "scheme extractor" in (system or ""):
        return '{"sections": []}'
    m = _re.search(r"exactly\s+(\d+)\s+questions\s+x\s+(\d+)", user_text or "")
    count = int(m.group(1)) if m else 6
    per = int(m.group(2)) if m else 2
    is_mcq = bool(_re.search(r"Write\s+MCQ\s+section|OBJECTIVE MCQs", user_text or ""))
    items = []
    for i in range(count):
        if is_mcq:
            items.append({
                "q": f"Sample MCQ {i + 1}: which option is correct?",
                "options": ["Opt A", "Opt B", "Opt C", "Opt D"],
                "marks": per,
            })
        else:
            items.append({"q": f"Sample question {i + 1} — answer briefly.", "marks": per})
    instr = "فصل کے مطابق سوالات حل کریں۔" if ("urdu" in (user_text or "").lower() or "اردو" in (user_text or "")) else "Answer any questions from this section."
    return _json.dumps({"instructions": instr, "items": items}, ensure_ascii=False)


def _stub_search_web(query: str, limit: int = 8):
    """THE CITATIONS WIRE STUB: real-shaped search results for the
    Sources chip (the sandbox's real chain is geo-blocked)."""
    return [
        {
            "title": f"BSEK Karachi Model Paper 2026 — {query[:40]}",
            "url": "https://bsek.edu.pk/model-papers-2026",
            "snippet": "Official model paper pattern for the annual examination.",
        },
        {
            "title": f"YouTube coach prediction — {query[:40]}",
            "url": "https://www.youtube.com/watch?v=samplecoach",
            "snippet": "Most important questions for this year's paper.",
        },
        {
            "title": f"Past papers 5 years — {query[:40]}",
            "url": "https://pastpapers.example.pk/islamiat",
            "snippet": "Section scheme mined from the last five annual papers.",
        },
    ][:max(1, min(limit, 8))]


# --------------------------------------------------------------------------
# The stub author engine: a complete self-contained A4 cover page.
# --------------------------------------------------------------------------

def _a4_doc(topic: str, student: str, school: str, date: str, updated: bool = False) -> str:
    marker = ' data-just-updated="true"' if updated else ""
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>{topic} — Project Cover</title><style>
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
@page {{ size: A4; margin: 0; }}
body {{ font-family: Georgia, 'Times New Roman', serif; background: #fff; color: #1a1a1a; }}
.page {{ width: 210mm; height: 297mm; padding: 20mm; position: relative; page-break-after: always; overflow: hidden; }}
.frame {{ border: 2.5pt solid #0f766e; outline: 1pt solid #0f766e; outline-offset: 2.5mm; height: 100%;
          display: flex; flex-direction: column; align-items: center; text-align: center; justify-content: space-between; padding: 14mm; }}
.school {{ font-size: 15pt; letter-spacing: 0.6mm; text-transform: uppercase; color: #0f766e; font-weight: bold; }}
.kicker {{ font-size: 10pt; letter-spacing: 1.4mm; text-transform: uppercase; color: #666; margin-top: 14mm; }}
h1 {{ font-size: 26pt; line-height: 1.25; margin: 4mm 0 2mm; }}
.rule {{ width: 42mm; height: 0.8mm; background: #0f766e; margin: 3mm auto 0; }}
.meta {{ width: 82%; font-size: 11.5pt; }}
.meta-row {{ display: flex; justify-content: space-between; border-bottom: 0.4pt dotted #999; padding: 2.6mm 1mm; }}
.foot {{ font-size: 9.5pt; color: #666; }}
</style></head><body>
<div class="page"><div class="frame">
  <div>
    <div class="school"{marker}>{school}</div>
  </div>
  <div>
    <div class="kicker">A Project Report</div>
    <h1{marker}>{topic}</h1>
    <div class="rule"></div>
  </div>
  <div class="meta"{marker}>
    <div class="meta-row"><span>Submitted by</span><span>{student}</span></div>
    <div class="meta-row"><span>Date</span><span>{date}</span></div>
  </div>
  <div class="foot">Session 2026</div>
</div></div>
</body></html>"""


_AUTHOR_CALLS = {"n": 0}


def _stub_author_document(client, types, conversation_contents, instruction, base_html="",
                          current_html="", doc_id="doc_1", operation="create",
                          language=None, weight="light", model=None, **kwargs):
    _AUTHOR_CALLS["n"] += 1
    blob = f"{instruction or ''}"

    def grab(*names):
        for n in names:
            for line in blob.splitlines():
                ls = line.strip().lower()
                if ls.startswith(f"- {n}:") or ls.startswith(f"{n}:"):
                    return line.split(":", 1)[1].strip().strip("*")
        return ""

    topic = grab("topic", "topic / title") or "Photosynthesis"
    student = grab("student name") or "Ali Khan"
    school = grab("school name") or "City School"
    date = grab("date") or "Today"
    if current_html:
        # An edit: stamp the change marker on the school block.
        return _a4_doc(topic, student, school, date, updated=True)
    return _a4_doc(topic, student, school, date)


_VQA_CALLS = {"n": 0}


def _stub_analyze_render(client, types, screenshots, spec="", html="", model=None, **kwargs):
    _VQA_CALLS["n"] += 1
    if _VQA_CALLS["n"] == 1:
        # The FIRST QA round catches a flaw — the autonomous rewrite fires.
        return {
            "verdict": "fix_needed",
            "issues": [{"severity": "medium", "page": 1, "where": "header",
                        "problem": "school name crowds the frame edge"}],
            "fix_brief": "Give the header more breathing room.",
        }
    return {"verdict": "ready", "issues": [], "fix_brief": ""}


class _DummyClient:
    class models:
        @staticmethod
        def generate_content(*a, **k):  # pragma: no cover — never reached
            return _resp("ok")


def main() -> None:
    ca._agent_generate = _stub_agent_generate
    ca._get_or_build_client = lambda *a, **k: _DummyClient()
    ca._section_model_call = _stub_section_model_call
    # THE CITATIONS WIRE (the Sources-chip E2E): the search chain is
    # geo-blocked in this sandbox — the stub returns real-shaped results so
    # the frontend bar renders actual citations.
    bs.search_web = _stub_search_web
    arch.author_document = _stub_author_document
    arch.analyze_render = _stub_analyze_render
    ca.arch.author_document = _stub_author_document
    ca.arch.analyze_render = _stub_analyze_render

    import os as _os
    _port = int(_os.environ.get("MOCK_PORT", "8111"))
    # THE MAIN-THREAD SERVER (the 2026-11-28 stability fix: the old
    # daemon-thread Server.run() kept dying after its first requests —
    # uvicorn's signal capture wants the main thread; running here means
    # the harness survives as long as the process does).
    print(f"MOCK BACKEND READY on :{_port}", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=_port, log_level="warning")


if __name__ == "__main__":
    main()
