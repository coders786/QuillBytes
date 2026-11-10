"""artifact_layout — the deterministic layout worker's knob contract.

Pins the FIVE knobs (columns / line_spacing / text_size / margins /
option_style), the aliases, the defaults and the honest rejections — the
worker is the only path a look change may take, so its contract is law.
"""

import pytest

from app.services.artifact_layout import (
    ALLOWED,
    DEFAULTS,
    LAYOUT_FIELDS,
    LayoutSkillError,
    apply_layout,
    describe_changed,
    normalize_layout,
    preview_hints,
)


def test_five_knobs_with_defaults():
    assert set(LAYOUT_FIELDS) == {"columns", "line_spacing", "text_size", "margins", "option_style"}
    lay = normalize_layout(None)
    assert lay == {
        "columns": "auto",
        "line_spacing": "normal",
        "text_size": "normal",
        "margins": "normal",
        "option_style": "auto",
    }
    assert lay == preview_hints(None)


def test_option_style_applies_with_from_to_diff():
    artifact = {"header": {}, "sections": []}
    new_layout, changed = apply_layout(artifact, {"option_style": "below", "columns": "one"})
    assert new_layout["option_style"] == "below"
    assert new_layout["columns"] == "one"
    assert changed == {
        "columns": {"from": "auto", "to": "one"},
        "option_style": {"from": "auto", "to": "below"},
    }
    assert artifact["layout"]["option_style"] == "below"
    # teacher words, not knob ids
    assert "options: auto → below" in describe_changed(changed)


def test_option_style_aliases_and_noise_tolerance():
    lay = normalize_layout({"options": "inline", "option_placement": "below"})
    assert lay["option_style"] == "below"  # last alias wins, like any overwrite
    lay2 = normalize_layout({"option_style": 1})  # junk value dropped silently
    assert lay2["option_style"] == "auto"


def test_option_style_rejects_invalid_values():
    artifact = {"header": {}, "sections": []}
    with pytest.raises(LayoutSkillError) as exc:
        apply_layout(artifact, {"option_style": "sideways"})
    assert "auto, inline, below" in str(exc.value)
    assert "layout" not in artifact  # nothing half-applied


def test_apply_layout_still_rejects_unknown_fields_and_noops():
    with pytest.raises(LayoutSkillError) as exc:
        apply_layout({"header": {}}, {"font_family": "comic sans"})
    assert "not a layout control" in str(exc.value)
    paper = {"header": {}, "layout": {"columns": "one"}}
    with pytest.raises(LayoutSkillError) as exc2:
        apply_layout(paper, {"columns": "1"})
    assert "already" in str(exc2.value)
