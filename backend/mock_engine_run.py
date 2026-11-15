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
    arch.author_document = _stub_author_document
    arch.analyze_render = _stub_analyze_render
    ca.arch.author_document = _stub_author_document
    ca.arch.analyze_render = _stub_analyze_render

    config = uvicorn.Config(app, host="127.0.0.1", port=8111, log_level="warning")
    server = uvicorn.Server(config)
    threading.Thread(target=server.run, daemon=True).start()
    print("MOCK BACKEND READY on :8111", flush=True)
    import signal

    signal.pause()


if __name__ == "__main__":
    main()
