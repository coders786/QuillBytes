"""Sindhi/Urdu LEXICON GUARD — deterministic hallucination tripwire.

ZERO token cost: runs entirely in Python on the model's OUTPUT text — no API
call, no image, no latency on the model path.

Purpose: a fluent hallucinated word in Arabic script looks perfectly natural
to a reviewer. This guard flags question-text words that were NEVER seen in
this institution's own APPROVED papers (human-reviewed = ground truth). The
vocabulary self-calibrates from the accumulation of approved extractions, so
the more the institution uses QuillBytes, the quieter and sharper the guard
gets. Below the calibration floor it stays silent (no false-flag flood on a
tenant's very first batch).

HARD RULE (verbatim mandate): the guard NEVER rewrites anything — it only
adds amber uncertainty items (reason "unfamiliar-word") so the reviewer's eye
lands on them. Deduped against the model's own uncertainty quotes.
"""

import re
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

# Arabic block + Sindhi-specific extensions (incl. ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ)
_ARABIC_WORD_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+")
# tashkeel / diacritics stripped before comparison (keep the letters)
_TASHKEEL_RE = re.compile(r"[\u064B-\u0652\u0670\u0640]")

MIN_WORD_LEN = 3          # shorter words are function words — never flagged
CALIBRATION_FLOOR = 150   # vocabulary must hold ≥ this many types before the guard speaks
MAX_FLAGS_PER_PAGE = 12   # cap the review-panel noise
MAX_VOCAB_PAGES = 200     # approved pages scanned for the vocabulary


def _normalize(word: str) -> str:
    return _TASHKEEL_RE.sub("", word or "").strip()


def tokenize_arabic(text: str) -> List[str]:
    """Normalized Arabic-script words from any text field."""
    return [_normalize(m) for m in _ARABIC_WORD_RE.findall(text or "")]


def build_vocabulary(approved_extractions: Iterable[Dict[str, Any]]) -> Set[str]:
    """Vocabulary of normalized word types from APPROVED extraction dicts
    (question texts, options, translations, headers — the human-checked
    layer). Never touches student/solution content (it doesn't exist in
    question-paper extractions anyway)."""
    vocab: Set[str] = set()
    for ext in approved_extractions or []:
        if not isinstance(ext, dict):
            continue
        header = ext.get("header") or {}
        for v in header.values():
            if isinstance(v, str):
                vocab.update(tokenize_arabic(v))
        for sec in ext.get("sections") or []:
            if not isinstance(sec, dict):
                continue
            for key in ("section_title", "section_instructions"):
                v = sec.get(key)
                if isinstance(v, str):
                    vocab.update(tokenize_arabic(v))
            for item in sec.get("items") or []:
                if not isinstance(item, dict):
                    continue
                for key in ("question_text_verbatim", "translation_verbatim"):
                    v = item.get(key)
                    if isinstance(v, str):
                        vocab.update(tokenize_arabic(v))
                for opt in item.get("options") or []:
                    if isinstance(opt, str):
                        vocab.update(tokenize_arabic(opt))
        for table in ext.get("tables") or []:
            if not isinstance(table, dict):
                continue
            for h in table.get("headers") or []:
                if isinstance(h, str):
                    vocab.update(tokenize_arabic(h))
            for row in table.get("rows") or []:
                for cell in row or []:
                    if isinstance(cell, dict):
                        v = cell.get("text_verbatim")
                        if isinstance(v, str):
                            vocab.update(tokenize_arabic(v))
    vocab.discard("")
    return vocab


def flag_unfamiliar_words(
    extraction_dict: Dict[str, Any],
    vocabulary: Optional[Set[str]],
) -> Tuple[Dict[str, Any], int]:
    """Return (updated_extraction_dict, added_flag_count).

    Scans the same trusted layer the vocabulary is built from and adds one
    uncertainty item per unfamiliar word (amber, reason "unfamiliar-word").
    Dedupes against existing uncertainty quotes; caps per-page flags.
    New items continue the app's stable id sequence (u1, u2, ...) so the
    review panel can anchor them like every other uncertainty."""
    if not vocabulary or len(vocabulary) < CALIBRATION_FLOOR:
        return extraction_dict, 0  # not calibrated yet — stay silent
    sd = extraction_dict
    existing = [u for u in (sd.get("uncertainties") or []) if isinstance(u, dict)]
    existing_quotes = {_normalize(str(u.get("quote") or "")) for u in existing}
    flagged: List[Dict[str, Any]] = []
    seen: Set[str] = set()

    def _consider(word_norm: str, quote: str) -> None:
        if (
            len(word_norm) < MIN_WORD_LEN
            or word_norm in vocabulary
            or word_norm in seen
            or word_norm in existing_quotes
            or len(flagged) >= MAX_FLAGS_PER_PAGE
        ):
            return
        seen.add(word_norm)
        flagged.append(
            {
                "quote": quote,
                "bbox": None,
                "confidence": 0.55,
                "reason": "unfamiliar-word (not seen in this institution's approved papers)",
                "alternatives": [],
            }
        )

    def _walk(node: Any) -> None:
        if isinstance(node, dict):
            for k, v in node.items():
                if k == "uncertainties":
                    continue  # never re-flag inside the uncertainty list itself
                _walk(v)
        elif isinstance(node, list):
            for v in node:
                _walk(v)
        elif isinstance(node, str):
            for raw in _ARABIC_WORD_RE.findall(node):
                wn = _normalize(raw)
                _consider(wn, raw)

    _walk({"header": sd.get("header"), "sections": sd.get("sections"), "tables": sd.get("tables")})

    if not flagged:
        return sd, 0
    out = json_deep_copy(sd)
    out.setdefault("uncertainties", [])
    # continue the app's stable id sequence past the existing items
    next_id = 1
    for u in existing:
        m = re.match(r"u(\d+)$", str(u.get("id") or ""))
        if m:
            next_id = max(next_id, int(m.group(1)) + 1)
    for f in flagged:
        f["id"] = f"u{next_id}"
        next_id += 1
    out["uncertainties"].extend(flagged)
    return out, len(flagged)


def json_deep_copy(d: Dict[str, Any]) -> Dict[str, Any]:
    import json as _json
    return _json.loads(_json.dumps(d, ensure_ascii=False))


def collect_approved_vocabulary(rows: Iterable[Tuple[Optional[str]]]) -> Set[str]:
    """Build the vocabulary from DB rows that carry extraction JSON strings
    (ExtractionResult.structured_data). Rows with unparseable JSON are
    skipped — the guard must never raise into the extraction pipeline."""
    import json as _json

    exts: List[Dict[str, Any]] = []
    for (raw,) in rows or []:
        if not raw:
            continue
        try:
            data = raw if isinstance(raw, dict) else _json.loads(raw)
        except Exception:
            continue
        if isinstance(data, dict):
            exts.append(data)
    return build_vocabulary(exts)
