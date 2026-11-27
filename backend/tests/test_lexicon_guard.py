"""Lexicon guard unit tests — deterministic, zero-token, no network."""
import pytest

from app.services.lexicon_guard import (
    CALIBRATION_FLOOR,
    build_vocabulary,
    collect_approved_vocabulary,
    flag_unfamiliar_words,
    tokenize_arabic,
)


def _big_vocab():
    # base words from a realistic approved page + synthetic in-block tokens
    # to cross the CALIBRATION_FLOOR (the guard stays silent below it)
    page = {
        "sections": [
            {
                "section_title": "حصو پهريون",
                "items": [
                    {
                        "question_text_verbatim": "سنڌ جي گادي واري هنڌ ڪرائچي آهي",
                        "options": ["(الف) ڪرائچي", "(ب) حيدرآباد"],
                        "translation_verbatim": None,
                    }
                ],
            }
        ],
        "header": {"exam_title": "ساليانو امتحان"},
    }
    vocab = build_vocabulary([page] * 4)
    synthetic = {
        f"لفظٰ{chr(0x0600 + i)}{chr(0x0600 + j)}"
        for i in range(15)
        for j in range(15)
    }
    vocab |= synthetic
    assert len(vocab) >= CALIBRATION_FLOOR
    return vocab


def test_tokenize_arabic_strips_tashkeel():
    toks = tokenize_arabic("ڪِتابُ ڪتاب")
    assert toks == ["ڪتاب", "ڪتاب"]


def test_vocabulary_builds_from_approved_layer():
    vocab = _big_vocab()
    assert "ڪرائچي" in vocab
    assert "حيدرآباد" in vocab
    assert "ساليانو" in vocab


def test_guard_silent_below_calibration_floor():
    sd = {"sections": [{"items": [{"question_text_verbatim": "ڦندو لفظ هتي", "options": []}]}]}
    out, n = flag_unfamiliar_words(sd, {"سنڌ"})
    assert n == 0
    assert out.get("uncertainties", []) == []


def test_guard_flags_unfamiliar_words():
    vocab = _big_vocab()
    assert len(vocab) >= CALIBRATION_FLOOR
    sd = {
        "header": {},
        "sections": [
            {
                "section_title": "حصو",
                "items": [
                    {
                        "question_text_verbatim": "هي هڪ ڦندو لفظ آهي",
                        "options": [],
                        "translation_verbatim": None,
                    }
                ],
            }
        ],
        "tables": [],
        "uncertainties": [],
    }
    out, n = flag_unfamiliar_words(sd, vocab)
    assert n >= 1
    quotes = {f["quote"] for f in out["uncertainties"]}
    assert "ڦندو" in quotes
    # known words are never flagged
    assert "آهي" not in quotes
    # every flag is amber + evidence note + never rewrites the question
    f0 = next(f for f in out["uncertainties"] if f["quote"] == "ڦندو")
    assert f0["confidence"] <= 0.6
    assert f0["reason"].startswith("unfamiliar-word")
    assert "ڦندو" in out["sections"][0]["items"][0]["question_text_verbatim"]


def test_guard_dedupes_against_existing_uncertainties():
    vocab = _big_vocab()
    # ڦندو = already flagged by the model; آهي = known vocabulary — the
    # guard must add nothing (no duplicate flags)
    sd = {
        "sections": [{"items": [{"question_text_verbatim": "ڦندو آهي", "options": []}]}],
        "uncertainties": [{"quote": "ڦندو", "confidence": 0.5, "reason": "blurry", "alternatives": []}],
    }
    _, n = flag_unfamiliar_words(sd, vocab)
    assert n == 0


def test_guard_caps_flags_per_page():
    vocab = _big_vocab()
    gibberish = " ".join(f"گڦ{x}ڪج" for x in range(40))
    sd = {"sections": [{"items": [{"question_text_verbatim": gibberish, "options": []}]}]}
    _, n = flag_unfamiliar_words(sd, vocab)
    assert n <= 12


def test_collect_vocabulary_skips_junk_rows():
    import json

    good = json.dumps(
        {"sections": [{"items": [{"question_text_verbatim": "ڪرائچي سنڌ آهي", "options": []}]}]}
    )
    vocab = collect_approved_vocabulary([(good,), (None,), ("not json",), (json.dumps([1, 2, 3]),)])
    assert "ڪرائچي" in vocab
