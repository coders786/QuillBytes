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

Five content knobs + one NUMERIC knob, human names, strict values — anything
else is REJECTED with the allowed values in the message, so the orchestrator
can correct itself in the same turn instead of claiming a change that did not
happen.

`margin_in` (the conversational-edit overhaul: the teacher said "keep the
margins of paper to 0.12" and NO preset could say that — narrow/normal/wide
are words, 0.12 is a number). It carries the exact page margin in INCHES and
BEATS the `margins` preset in both renderers:
  - pdf_generator._resolve_margin_pt: 0.12in -> 9pt (1in = 72pt),
  - the frontend preview: inches -> mm padding, and the @page print rule.
Range 0.05–2.0 inches — anything else is rejected with the range in the
message, so "margins 5" gets an honest refusal instead of a broken page.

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

LAYOUT_FIELDS = (
    "columns", "line_spacing", "text_size", "margins", "option_style", "margin_in",
)

ALLOWED: Dict[str, Tuple[str, ...]] = {
    "columns": ("auto", "one", "two"),
    "line_spacing": ("compact", "normal", "relaxed"),
    "text_size": ("small", "normal", "large"),
    "margins": ("narrow", "normal", "wide"),
    "option_style": ("auto", "inline", "below"),
}

# The numeric knobs — field -> (min, max) in their unit (margin_in: inches).
# A number outside the range is an honest rejection, never a broken page.
NUMERIC_FIELDS: Dict[str, Tuple[float, float]] = {
    "margin_in": (0.05, 2.0),
}

DEFAULTS: Dict[str, Any] = {f: ALLOWED[f][1] for f in ALLOWED}
# ("auto" is the default for both flow knobs — index 0 — special-cased below:
# columns picks the question flow, option_style the MCQ options' placement.
# Both renderers resolve "auto" the same way, so the screen IS the print.)
DEFAULTS["columns"] = "auto"
DEFAULTS["option_style"] = "auto"
# The numeric knob carries NO default — None means "the preset decides".
DEFAULTS["margin_in"] = None

# Model noise tolerance: the orchestrator may send 1/2 as numbers or digits.
_NUM_COLUMNS = {1: "one", 2: "two", "1": "one", "2": "two"}

_FIELD_ALIASES = {
    "column": "columns", "cols": "columns",
    "spacing": "line_spacing", "lines": "line_spacing", "leading": "line_spacing",
    "font": "text_size", "font_size": "text_size", "size": "text_size", "text": "text_size",
    "page_margins": "margins", "border": "margins",
    "options": "option_style", "option_placement": "option_style",
    "option_layout": "option_style", "mcq_options": "option_style",
    # the NUMERIC margins knob — the teacher names a number, not a preset
    "margin": "margin_in", "margin_size": "margin_in", "margins_size": "margin_in",
    "margin_inches": "margin_in", "margins_inches": "margin_in",
    "margin_inch": "margin_in", "page_margin": "margin_in", "border_size": "margin_in",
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
        if field not in ALLOWED and field not in NUMERIC_FIELDS:
            continue
        canon = _canonical(field, val)
        if canon is not None:
            out[field] = canon
    return out


def _canonical(field: str, val: Any) -> Optional[str]:
    """One user/model value → the allowed token, or None (drop silently in
    normalize; raise in apply). Numeric fields go through their range check
    here too — the canonical form of a margin is a FLOAT in inches."""
    if val is None:
        return None
    if field in NUMERIC_FIELDS:
        try:
            f = float(str(val).strip().strip('"”\''))
        except (TypeError, ValueError):
            return None
        lo, hi = NUMERIC_FIELDS[field]
        return f if lo <= f <= hi else None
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

    wanted: Dict[str, Any] = {}
    for raw_key, raw_val in (requested or {}).items():
        if raw_val is None or (isinstance(raw_val, str) and not raw_val.strip()):
            continue
        key = str(raw_key).strip().lower()
        field = _FIELD_ALIASES.get(key, key)
        if field == "target":
            continue  # loop plumbing — never a layout knob
        if field not in ALLOWED and field not in NUMERIC_FIELDS:
            valid = ", ".join(f"{f}" for f in LAYOUT_FIELDS)
            raise LayoutSkillError(
                f"'{key}' is not a layout control. The layout controls are: {valid}."
            )
        canon = _canonical(field, raw_val)
        if canon is None:
            if field in NUMERIC_FIELDS:
                lo, hi = NUMERIC_FIELDS[field]
                raise LayoutSkillError(
                    f"{field} must be a number between {lo} and {hi} inches — got '{raw_val}'."
                )
            raise LayoutSkillError(
                f"{field} must be one of: {', '.join(ALLOWED[field])} — got '{raw_val}'."
            )
        wanted[field] = canon

    if not wanted:
        raise LayoutSkillError(
            "No layout change was specified. Send any of: "
            + ", ".join(
                [f"{f} ({'/'.join(ALLOWED[f])})" for f in ALLOWED]
                + [f"margin_in ({lo}\u2013{hi} inches)" for lo, hi in NUMERIC_FIELDS.values()]
            )
            + "."
        )

    current = normalize_layout(artifact.get("layout"))
    changed: Dict[str, Dict[str, str]] = {}
    for field, new_val in wanted.items():
        old_val = current.get(field)
        if field in NUMERIC_FIELDS:
            if old_val is not None and abs(float(new_val) - float(old_val)) < 1e-9:
                continue
            changed[field] = {
                "from": (
                    f"{float(old_val):g}in" if old_val is not None else str(current.get("margins") or "normal")
                ),
                "to": f"{float(new_val):g}in",
            }
            current[field] = float(new_val)
            continue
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
        "margin_in": "margins",  # the numeric knob reads like its preset sibling
    }
    return ", ".join(
        f"{words.get(f, f)}: {d['from']} → {d['to']}" for f, d in changed.items()
    )


def preview_hints(layout: Any) -> Dict[str, str]:
    """The normalized layout for the CURRENT artifact — what the context block
    shows the orchestrator, so it never guesses what the page looks like."""
    return normalize_layout(layout)
