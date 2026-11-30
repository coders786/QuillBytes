"""word_editor — the SURGICAL word editor (the in-app editor's brain).

WHY THIS EXISTS (user mandate, #67: "add in app editor and only certain
words writing not the whole page generation"): the teacher now edits the
sheet directly in the app. When they want Quill's help, they select a few
WORDS and say what to do — and the engine must answer with ONLY the
replacement words. The old paths could not do this: a full compose turn
regenerated the whole artifact (exactly what the mandate forbids) and the
conversational-edit worker speaks structured artifact ops, not free text.

THE THIRD WAY: one tiny flash-lite call. A span in, a span out. No artifact
JSON, no page regeneration, nothing to truncate or drift — the caller splices
the returned words into EXACTLY the selected range and the rest of the page
is untouched by construction.

CONTRACT:
    rewrite_selection(text, selection, instruction, language) -> str

- `text` is CONTEXT ONLY (the field / paragraph the selection lives in) —
  the prompt marks the span inside it so repeated words resolve correctly;
  it is never output.
- The reply is cleaned (wrapping quotes / labels stripped) and guarded: a
  surgical answer may be modestly longer than the selection, never an essay.
- Guardrail breaches raise WordEditorError (client 422); engine failures
  raise WordEngineDown (client 503) — both with honest teacher-safe text.
"""

import logging
import re
from typing import Optional

from app.config import settings
from app.services.compose_engine import _candidate_keys
from app.services.gemini_provider import _ensure_sdk, _get_or_build_client

log = logging.getLogger("quillbytes.word_editor")

# The cheap, fast brain — the same lite host book_source already uses. A
# word fix costs a fraction of a cent and returns in a couple of seconds.
_MODEL = "gemini-3.5-flash-lite"
_TIMEOUT_MS = 12_000

MAX_SELECTION_CHARS = 800
MAX_CONTEXT_CHARS = 8_000
MAX_INSTRUCTION_CHARS = 400

# A surgical answer stays near the selection's size. A reply this many
# times larger (or this many lines) is NOT surgical — it is the page
# regeneration the mandate forbids, refused honestly.
_MAX_GROW = 6
_MAX_LINES = 6

_PROMPT = """You are a SURGICAL text editor inside a school-document editor app.
The teacher selected a short span of text and asked for a change.

Return ONLY the rewritten span — the replacement words themselves.

Hard rules:
- Output the replacement ONLY. No quotes, no labels like "Replacement:",
  no explanations, no surrounding sentence, NEVER the whole document.
- Same language and script as the selected span (Sindhi / Urdu / English
  as given). Keep proper nouns, numbers and honorifics unless the
  instruction asks to change them.
- About the same length as the span unless the instruction demands
  otherwise.
- If the instruction is unclear, make the mildest sensible improvement.
- Preserve the span's original punctuation style.

THE SELECTED SPAN (rewrite exactly this, between the markers):
<<<SELECTION>>>
{selection}
<<<END>>>

SURROUNDING TEXT (context only — never output it):
{context}

TEACHER INSTRUCTION:
{instruction}"""

_LABEL_RE = re.compile(
    r"^\s*(?:replacement|replaced\s+text|naya\s+text|badla\s+hua\s+text)\s*[:\-—]\s*",
    re.IGNORECASE,
)


class WordEditorError(Exception):
    """Guardrail breach — the ask itself cannot be served (client 422)."""


class WordEngineDown(WordEditorError):
    """The brain did not answer — honest 503, the words are untouched."""


def _window_around(text: str, selection: str) -> str:
    """The selection's neighbourhood, capped. The span is re-marked inside
    the window so the model knows WHICH occurrence it is rewriting."""
    text = text or ""
    idx = text.find(selection)
    if idx < 0:
        # Whitespace drift (the editor may normalize) — lead with the head.
        return text[:MAX_CONTEXT_CHARS]
    start = max(0, idx - 420)
    end = min(len(text), idx + len(selection) + 420)
    window = text[start:end]
    first = window.find(selection)
    if first >= 0:
        window = (
            window[:first]
            + "<<<SELECTION>>>"
            + window[first : first + len(selection)]
            + "<<<END>>>"
            + window[first + len(selection) :]
        )
    return window[:MAX_CONTEXT_CHARS]


def _clean_replacement(raw: str, selection: str) -> str:
    """Strip the model's wrapper junk — labels, wrapping quotes, fences —
    and refuse anything that is not a surgical answer."""
    out = (raw or "").strip()
    if not out:
        raise WordEngineDown("Quill ne khali jawab diya — lafz waise hi rahe.")
    out = re.sub(r"^```[a-z]*\s*|\s*```$", "", out, flags=re.IGNORECASE).strip()
    out = _LABEL_RE.sub("", out).strip()
    # One balanced wrapping pair of straight/curly quotes — the classic tell.
    pairs = {'"': '"', "'": "'", "\u201c": "\u201d", "\u2018": "\u2019"}
    if len(out) >= 2 and out[0] in pairs and out[-1] == pairs[out[0]]:
        out = out[1:-1].strip()
    limit = max(60, len(selection.strip()) * _MAX_GROW)
    if len(out) > limit or out.count("\n") > _MAX_LINES:
        raise WordEngineDown(
            "Jawab selection se bohat bara tha — sirf lafz badalne ka hukm hai. "
            "Chhota hissa select karke dobara koshish karein."
        )
    return out


def rewrite_selection(
    text: str,
    selection: str,
    instruction: str = "",
    language: str = "",
) -> str:
    """THE word surgery. Returns ONLY the replacement words for `selection`.
    Never touches the artifact, never sees the DB — the caller splices."""
    selection = (selection or "").strip()
    if not selection:
        raise WordEditorError(
            "Pehle lafz select karein — khali selection badli nahi ja sakti."
        )
    if len(selection) > MAX_SELECTION_CHARS:
        raise WordEditorError(
            "Selection bohat lambi hai — chhota hissa select karke koshish karein."
        )
    context = _window_around(text or "", selection)
    instruction = (instruction or "").strip()[:MAX_INSTRUCTION_CHARS] or (
        "Behtar banao — wahi matlab, saaf aur durust lafz."
    )
    lang_line = ""
    if language in ("sindhi", "urdu", "english"):
        lang_line = f"The span is {language.upper()} — answer in the SAME script."
    prompt = _PROMPT.format(
        selection=selection[:MAX_SELECTION_CHARS],
        context=context or "(the span is the whole text)",
        instruction=instruction,
    ) + (f"\n\n{lang_line}" if lang_line else "")

    genai, types = _ensure_sdk()
    keys = _candidate_keys()
    if not keys:
        raise WordEngineDown(
            "Engine ki chaabi maujood nahin — app editor ka AI abhi kaam nahi kar sakta."
        )
    last_exc: Optional[BaseException] = None
    for key in keys[:2]:
        try:
            client = _get_or_build_client(key, _TIMEOUT_MS)
            resp = client.models.generate_content(
                model=_MODEL,
                contents=prompt,
                config=types.GenerateContentConfig(
                    temperature=0.15,
                    max_output_tokens=420,
                ),
            )
            raw = str(getattr(resp, "text", "") or "")
            return _clean_replacement(raw, selection)
        except WordEditorError:
            raise  # guardrails are truth, not a key problem
        except Exception as exc:  # noqa: BLE001 — walk the key pool
            last_exc = exc
            log.warning("word_editor call failed: %s", exc.__class__.__name__)
            continue
    raise WordEngineDown(
        "Quill abhi lafz nahi badal saka — thori dair baad dobara koshish karein."
        + (f" [{last_exc.__class__.__name__}]" if last_exc else "")
    )
