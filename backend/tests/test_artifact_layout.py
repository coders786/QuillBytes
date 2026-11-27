"""artifact_layout — the deterministic layout worker's knob contract.

Pins the SIX knobs (columns / line_spacing / text_size / margins /
option_style / margin_in), the aliases, the defaults and the honest
rejections — the worker is the only path a look change may take, so its
contract is law. `margin_in` is the NUMERIC margins knob (inches): the
teacher says "margins 0.12" and the preset narrow/normal/wide cannot say
that — the number goes through verbatim and both renderers honour it.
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


def test_six_knobs_with_defaults():
    assert set(LAYOUT_FIELDS) == {
        "columns", "line_spacing", "text_size", "margins", "option_style", "margin_in",
    }
    lay = normalize_layout(None)
    assert lay == {
        "columns": "auto",
        "line_spacing": "normal",
        "text_size": "normal",
        "margins": "normal",
        "option_style": "auto",
        "margin_in": None,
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


# ---------------------------------------------------------------------------
# margin_in — the NUMERIC margins knob (the live failure: "keep the margins
# of paper to 0.12" could not be expressed by narrow/normal/wide)
# ---------------------------------------------------------------------------

def test_numeric_margin_applies_with_honest_diff():
    artifact = {"header": {}, "sections": []}
    new_layout, changed = apply_layout(artifact, {"margin_in": 0.12})
    assert new_layout["margin_in"] == 0.12
    assert changed == {"margin_in": {"from": "normal", "to": "0.12in"}}
    assert artifact["layout"]["margin_in"] == 0.12
    assert "margins: normal → 0.12in" in describe_changed(changed)


def test_numeric_margin_rejects_out_of_range_and_junk():
    artifact = {"header": {}, "sections": []}
    with pytest.raises(LayoutSkillError) as exc:
        apply_layout(artifact, {"margin_in": 5.0})
    assert "0.05" in str(exc.value) and "2" in str(exc.value)
    assert "layout" not in artifact  # nothing half-applied
    with pytest.raises(LayoutSkillError) as exc2:
        apply_layout(artifact, {"margin_in": "wide"})
    assert "number" in str(exc2.value)


def test_numeric_margin_aliases_and_string_values():
    for alias in ("margin", "margin_size", "margins_size", "margin_inches", "page_margin"):
        artifact = {"header": {}, "sections": []}
        new_layout, _ = apply_layout(artifact, {alias: "0.25"})
        assert new_layout["margin_in"] == 0.25, alias


def test_numeric_margin_noop_when_already_there():
    paper = {"header": {}, "layout": {"margin_in": 0.12}}
    with pytest.raises(LayoutSkillError) as exc:
        apply_layout(paper, {"margin_in": 0.12})
    assert "already" in str(exc.value)


def test_normalize_layout_passes_margin_in_and_drops_junk():
    assert normalize_layout({"margin_in": 0.12})["margin_in"] == 0.12
    assert normalize_layout({"margin_in": "narrow"})["margin_in"] is None
    assert normalize_layout({"margin_in": 9.9})["margin_in"] is None
    # preset + numeric coexist — the renderers resolve numeric first
    lay = normalize_layout({"margins": "wide", "margin_in": 0.12})
    assert lay["margins"] == "wide" and lay["margin_in"] == 0.12
