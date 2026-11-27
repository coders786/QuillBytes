"""Sandbox-only runner — the REAL SonarDocs backend with the Gemini boundary
patched, so the browser verification exercises the true pipeline (template
gate, author round, artifact persistence, vision-qa endpoint) with no
network. Never committed.
"""
import sys

sys.path.insert(0, "/home/z/SonarDocs-AntigravityVer/backend")

from fastapi.responses import JSONResponse  # noqa: E402

from app.main import app  # noqa: E402
from app.services import compose_agent as ca  # noqa: E402
from app.services import document_architect as arch  # noqa: E402
from app.services import templates_library  # noqa: E402


def _template_html(template_id: str, fill: str = "Ali Khan") -> str:
    html, _cid = templates_library.template_html(template_id or "tpl_cover_classic")
    if not html:
        html, _cid = templates_library.template_html("tpl_cover_classic")
    return html.replace("[Student Name]", fill).replace("[Project Title Goes Here]", "Sindhi Grammar — Annual Project")


class _FakeCall:
    def __init__(self, name, args=None):
        self.name = name
        self.args = args or {}


class _FakeResponse:
    def __init__(self, calls=None, text=""):
        self.function_calls = calls or []
        self.text = text


def fake_agent_generate(client, types, contents, system, tools, model=None):
    """A tiny scripted brain: a make-ask with no live document runs the flow
    (show_templates + questions); an ask with a pick (or on a follow-up)
    authors; anything else is chat."""
    blob = []
    for c in contents or []:
        for p in getattr(c, "parts", None) or []:
            t = getattr(p, "text", None)
            if t:
                blob.append(t)
    text = "\n".join(blob)
    has_doc = (
        '"kind": "html"' in text
        or "[on screen: doc_" in text
        or "CURRENT DOCUMENT:" in text
    )
    asked_before = "show_templates" in system and "1." in text
    low = text.lower()

    if has_doc and ("change" in low or "font" in low or "bara" in low or "kar do" in low or "bigger" in low or "naram" in low):
        return _FakeResponse(calls=[
            _FakeCall("author_document", {
                "operation": "edit",
                "instruction": "apply the teacher's change",
                "doc_id": "doc_1",
            })
        ], text="")
    if ("chun liya" in low or "just make it" in low or "bana do" in low or "answers" in low) and not has_doc:
        # The pick arrived (or impatience): the gate releases — author NOW.
        return _FakeResponse(calls=[
            _FakeCall("author_document", {
                "operation": "create",
                "instruction": "the document from the teacher's answers and pick",
            })
        ], text="")
    if ("cover" in low or "invoice" in low or "certificate" in low or "letter" in low or "notice" in low) and not has_doc:
        # Turn 1 of the flow: open the carousel + ask the questions.
        return _FakeResponse(text=(
            "Zaroor! Pehle ek design chun lein <show_templates category=\"cover\"/> "
            "aur yeh batadein: 1) Student ka naam? 2) Subject? 3) School ka naam? "
            "4) Class? 5) Teacher ka naam? 6) Date?"
        ))
    if has_doc and ("change" in low or "font" in low or "kar do" in low or "bigger" in low):
        return _FakeResponse(calls=[
            _FakeCall("author_document", {
                "operation": "edit",
                "instruction": "apply the teacher's change",
                "doc_id": "doc_1",
            })
        ], text="")
    if ("bana do" in low or "make" in low or "chun liya" in low or "answers" in low or "class" in low) :
        # The create (template picked / answers arrived) — instant authors too.
        return _FakeResponse(calls=[
            _FakeCall("author_document", {
                "operation": "create",
                "instruction": "the cover page from the teacher's answers",
            })
        ], text="")
    return _FakeResponse(text="Ji bilkul — aur kuch batayein?")


def fake_author(client, types, contents, instruction="", base_html="",
                current_html="", doc_id="doc_1", operation="create",
                language=None, weight="light", model=None):
    tpl = "tpl_cover_classic"
    # ride the base template when one was picked
    if base_html and "<title>" in base_html:
        import re
        m = re.search(r"<title>(.*?)</title>", base_html)
        if m:
            pass
    html = _template_html(tpl)
    if current_html:
        # an edit: visibly change the current document (bigger title)
        return current_html.replace("<h1>", "<h1 style=\"font-size:40pt\">", 1) if "<h1>" in current_html else current_html
    return html


ca._agent_generate = fake_agent_generate
ca._rotating = lambda builder, fn: fn(object())
ca._candidate_keys = lambda: ["mock-key"]
arch.author_document = fake_author
arch.analyze_render = lambda client, types, screenshots, spec="", html="", model=None: {
    "verdict": "ready", "issues": [], "fix_brief": ""
}

# _ensure_sdk still works (no network happens — the patched generate never runs)

if __name__ == "__main__":
    import uvicorn

    # IPv6 dual-stack: the Next dev proxy resolves `localhost` to ::1 — an
    # IPv4-only bind makes every proxied /api call ECONNREFUSED.
    uvicorn.run(app, host="::", port=8000, log_level="warning")
