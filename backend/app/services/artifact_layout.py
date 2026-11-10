"""Artifact LAYOUT — the deterministic worker behind the set_layout skill.

FOUND LIVE IN PRODUCTION (user mandate: "act 3.5 flash lite as orchestrator
and give tasks and collect from them the tasks"): the teacher asked to change
"the lines and layout of the page" and the lite model SAID it was done — but
nothing on the page moved, because the artifact's JSON has no layout knobs at
all. edit_artifact regenerates content; it can never change spacing, columns,
text size or margins. The honest fix is a WORKER: pure Python that really
mutates the artifact's `layout` dict, reports a from → to diff, and lets the
orchestrator reply only from that result.

The layout rides INSIDE the artifact JSON (paper / document), so it persists
with the session, survives edit_artifact regenerations (re-attached by the
agent loop), and reaches both renderers:
  - frontend preview (ComposerPaper / DocumentPaper) — inline styles
  - backend PDF (generate_sindhi_pdf / generate_document_pdf) — real print

Five knobs, human names, strict values — anything else is REJECTED with the
allowed values in the message, so the orchestrator can correct itself in the
same turn instead of claiming a change that did not happen.

`option_style` (found live in production: the teacher asked for "one line one
question per line and beneath question mcqs on next line" and no knob could
say WHERE the MCQ options go — the model answered with a line-spacing tweak
and then re-composed the paper, claiming success twice over nothing):
  - "auto"  — the renderers' classic print flow (options stacked under the
    question, like the board sample the PDF pipeline was built from),
  - "inline" — all options on ONE line right after the question (the
    compact print-economy look the preview used to show),
  - "below" — options on the next line(s) beneath the question.
"""

from typing import Any, Dict, Optional, Tuple

LAYOUT_FIELDS = ("columns", "line_spacing", "text_size", "margins", "option_style")

ALLOWED: Dict[str, Tuple[str, ...]] = {
    "columns": ("auto", "one", "two"),
    "line_spacing": ("compact", "normal", "relaxed"),
    "text_size": ("small", "normal", "large"),
    "margins": ("narrow", "normal", "wide"),
    "option_style": ("auto", "inline", "below"),
}

DEFAULTS: Dict[str, str] = {f: ALLOWED[f][1] for f in LAYOUT_FIELDS}
# ("auto" is the default for both flow knobs — index 0 — special-cased below:
# columns picks the question flow, option_style the MCQ options' placement.
# Both renderers resolve "auto" the same way, so the screen IS the print.)
DEFAULTS["columns"] = "auto"
DEFAULTS["option_style"] = "auto"

# Model noise tolerance: the orchestrator may send 1/2 as numbers or digits.
_NUM_COLUMNS = {1: "one", 2: "two", "1": "one", "2": "two"}

_FIELD_ALIASES = {
    "column": "columns", "cols": "columns",
    "spacing": "line_spacing", "lines": "line_spacing", "leading": "line_spacing",
    "font": "text_size", "font_size": "text_size", "size": "text_size", "text": "text_size",
    "page_margins": "margins", "border": "margins",
    "options": "option_style", "option_placement": "option_style",
    "option_layout": "option_style", "mcq_options": "option_style",
}


class LayoutSkillError(ValueError):
    """Raised when the requested layout change is not applicable — the tool
    result carries the message up to the orchestrator verbatim."""


def normalize_layout(raw: Any) -> Dict[str, str]:
    """The full layout dict for an artifact — defaults filled, junk dropped.
    Never raises: a corrupted stored layout must not break a render."""
    out = dict(DEFAULTS)
    if not isinstance(raw, dict):
        return out
    for key, val in raw.items():
        field = _FIELD_ALIASES.get(str(key).strip().lower(), str(key).strip().lower())
        if field not in ALLOWED:
            continue
        canon = _canonical(field, val)
        if canon:
            out[field] = canon
    return out


def _canonical(field: str, val: Any) -> Optional[str]:
    """One user/model value → the allowed token, or None (drop silently in
    normalize; raise in apply)."""
    if val is None:
        return None
    if field == "columns":
        if isinstance(val, (int, float)) or (
            isinstance(val, str) and val.strip() in _NUM_COLUMNS
        ):
            token = _NUM_COLUMNS.get(val if not isinstance(val, float) else int(val))
            return token
    s = str(val).strip().lower()
    return s if s in ALLOWED[field] else None


def apply_layout(
    artifact: Dict[str, Any],
    requested: Dict[str, Any],
) -> Tuple[Dict[str, str], Dict[str, Dict[str, str]]]:
    """THE WORKER. Validates + applies the requested knobs onto the artifact's
    layout IN PLACE. Returns (new_layout, changed) where changed maps field →
    {"from": old, "to": new} for the knobs that actually moved.

    Raises LayoutSkillError when:
    - nothing was requested (every arg None/blank),
    - a value is not allowed (the message lists the valid values),
    - nothing actually changed (the layout already sat at the request).
    """
    if not isinstance(artifact, dict):
        raise LayoutSkillError("No artifact to format — nothing is on the screen yet.")

    wanted: Dict[str, str] = {}
    for raw_key, raw_val in (requested or {}).items():
        if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
            continue
        key = str(raw_key).strip().lower()
        field = _FIELD_ALIASES.get(key, key)
        if field == "target":
            continue  # loop plumbing — never a layout knob
        if field not in ALLOWED:
            valid = ", ".join(f"{f}" for f in LAYOUT_FIELDS)
            raise LayoutSkillError(
                f"'{key}' is not a layout control. The layout controls are: {valid}."
            )
        canon = _canonical(field, raw_val)
        if canon is None:
            raise LayoutSkillError(
                f"{field} must be one of: {', '.join(ALLOWED[field])} — got '{raw_val}'."
            )
        wanted[field] = canon

    if not wanted:
        raise LayoutSkillError(
            "No layout change was specified. Send any of: "
            + ", ".join(f"{f} ({'/'.join(ALLOWED[f])})" for f in LAYOUT_FIELDS)
            + "."
        )

    current = normalize_layout(artifact.get("layout"))
    changed: Dict[str, Dict[str, str]] = {}
    for field, new_val in wanted.items():
        old_val = current[field]
        if new_val == old_val:
            continue
        changed[field] = {"from": old_val, "to": new_val}
        current[field] = new_val

    if not changed:
        raise LayoutSkillError(
            "The page is already at that layout (" + ", ".join(f"{f}={wanted[f]}" for f in wanted)
            + ") — nothing to change. Tell the teacher it already looks like that."
        )

    artifact["layout"] = current
    return current, changed


def describe_changed(changed: Dict[str, Dict[str, str]]) -> str:
    """Human one-liner of the diff — the orchestrator reports THIS, never an
    imagined change. Field names in teacher words."""
    words = {
        "columns": "columns",
        "line_spacing": "line spacing",
        "text_size": "text size",
        "margins": "margins",
        "option_style": "options",
    }
    return ", ".join(
        f"{words.get(f, f)}: {d['from']} → {d['to']}" for f, d in changed.items()
    )


def preview_hints(layout: Any) -> Dict[str, str]:
    """The normalized layout for the CURRENT artifact — what the context block
    shows the orchestrator, so it never guesses what the page looks like."""
    return normalize_layout(layout)
