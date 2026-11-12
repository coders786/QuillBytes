"""edit_ops — the DETERMINISTIC conversational-edit worker.

WHY THIS EXISTS (found live in production, twice): the old edit path asked
the strong engine to re-emit the ENTIRE artifact JSON for every change —
"change the date to 25 March" cost a full paper regeneration. Three failure
modes shipped with it:
  1. Truncation — output tokens shared with thinking; a Sindhi/Urdu paper's
     Arabic-script JSON is token-heavy, the response got cut, JSON parse
     failed, the teacher heard "edit hiccup" every time.
  2. Drift — untouched questions got reworded or dropped by the rewrite.
  3. SILENT FAKE SUCCESS — the engine returned the artifact UNCHANGED and the
     tool still reported edited=True; the teacher's screen never moved.

THE FIX (user mandate: "make it work and test until it is working"): the
engine now answers with TINY structured edit ops (or a full rewrite only for
generative changes) and THIS module applies them with pure Python — real
mutations, real before/after, honest rejections. No regeneration for
surgical edits, nothing to truncate, nothing to drift.

Op catalog (the wire contract taught to the engine — see
compose_agent._structured_edit_call):

  {"op": "set_header",        "field": "date_or_session", "value": "25 March"}
  {"op": "edit_question",     "match": "3" | "substring of the question text",
                              "text": str|null, "marks": num|null,
                              "options": [str]|null, "translation": str|null,
                              "number": str|null}
  {"op": "add_question",      "text": str, "marks": num|null,
                              "options": [str]|null, "section": str|null,
                              "after": str|null}
  {"op": "remove_question",   "match": "3" | "substring"}
  {"op": "keep_questions",    "match": ["1", "4", "economy"]|null,
                              "only": "mcq"|"descriptive"|null,
                              "renumber": true|false — keep ONLY the matching
                              questions, remove EVERYTHING else ("MCQs only",
                              "sirf economy ke MCQs rakho"), drop the emptied
                              sections, renumber 1..N in the paper's own digit
                              style, recompute the total
  {"op": "remove_questions",  "match": [...]|null, "only": ...|null — remove
                              EVERY matching question in one honest sweep
  {"op": "rename_section",    "match": "A", "title": str|null,
                              "instructions": str|null}
  {"op": "replace_text",      "find": str, "replace": str}
  {"op": "set_total_marks",   "value": num}

  Documents:
  {"op": "set_document_field","field": "title|school_name|date_line|to_line|"
                              "from_line|subject_line|salutation|closing",
                              "value": str}
  {"op": "replace_paragraph", "find": str, "text": str}
  {"op": "add_paragraph",     "text": str, "after": str|null (null = append)}
  {"op": "remove_paragraph",  "find": str}

Every application is deterministic and every op reports applied (with a
human detail) or rejected (with an honest reason) — the agent relays the
REAL outcome, never a guess.
"""
from __future__ import annotations

import copy
import json
import random
import re
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# constants — the wire vocabulary
# ---------------------------------------------------------------------------

PAPER_HEADER_FIELDS = (
    "institution_name_verbatim",
    "institution_name_normalized",
    "exam_title",
    "class_or_grade",
    "subject_name",
    "date_or_session",
)

DOCUMENT_FIELDS = (
    "title",
    "school_name",
    "date_line",
    "to_line",
    "from_line",
    "subject_line",
    "salutation",
    "closing",
)

PAPER_OPS = (
    "set_header",
    "edit_question",
    "add_question",
    "remove_question",
    "keep_questions",
    "remove_questions",
    "rename_section",
    "replace_text",
    "set_total_marks",
)

DOCUMENT_OPS = (
    "set_document_field",
    "replace_paragraph",
    "add_paragraph",
    "remove_paragraph",
    "replace_text",
)

# Eastern + Arabic-Indic digits -> ASCII (question-number matching must
# survive "سوال ۳" vs "3").
_DIGIT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


_EASTERN_DIGITS = "۰۱۲۳۴۵۶۷۸۹"


def _norm(text: Any) -> str:
    """Match-normalize: digit-folded, case-folded, whitespace-collapsed."""
    return " ".join(str(text or "").translate(_DIGIT_MAP).split()).casefold()


def _clean_str(value: Any) -> Optional[str]:
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def _clean_marks(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    if f != f or f < 0:  # NaN / negative
        return None
    return int(f) if f == int(f) else f


def artifact_sig(artifact: Any) -> str:
    """Canonical signature of an artifact — the change-detector. Two dumps
    equal in content produce equal signatures regardless of key order."""
    return json.dumps(artifact or {}, sort_keys=True, ensure_ascii=False)


def artifacts_differ(before: Any, after: Any) -> bool:
    return artifact_sig(before) != artifact_sig(after)


# ---------------------------------------------------------------------------
# matching helpers — find sections and questions without any model
# ---------------------------------------------------------------------------

def _iter_items(artifact: Dict[str, Any]) -> List[Tuple[Dict[str, Any], Dict[str, Any]]]:
    """(section, item) pairs in order — sections/items always dicts here."""
    out: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
    for sec in artifact.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        for item in sec.get("items") or []:
            if isinstance(item, dict):
                out.append((sec, item))
    return out


def _find_question(artifact: Dict[str, Any], match: str) -> Optional[Dict[str, Any]]:
    """A question by number (exact, digit-folded) first, then a unique
    case-folded substring of its text. Returns the ITEM dict (mutated in
    place by the caller) or None."""
    needle = _norm(match)
    if not needle:
        return None
    items = _iter_items(artifact)
    for _sec, item in items:  # exact number match wins
        if _norm(item.get("question_number")) == needle:
            return item
    hits = [
        item
        for _sec, item in items
        if needle in _norm(item.get("question_text_verbatim"))
    ]
    return hits[0] if len(hits) == 1 else None


def _find_section(artifact: Dict[str, Any], match: str) -> Optional[Dict[str, Any]]:
    needle = _norm(match)
    if not needle:
        return None
    sections = [s for s in (artifact.get("sections") or []) if isinstance(s, dict)]
    for sec in sections:  # exact title wins
        if _norm(sec.get("section_title")) == needle:
            return sec
    hits = [
        s
        for s in sections
        if needle in _norm(s.get("section_title"))
        or needle in _norm(s.get("section_instructions"))
    ]
    return hits[0] if len(hits) == 1 else None


def _recompute_total_marks(artifact: Dict[str, Any]) -> Optional[float]:
    """total_marks = the sum of the questions' marks — the paper's own hard
    rule, enforced deterministically. None when the paper carries no marks."""
    total = 0.0
    seen = False
    for _sec, item in _iter_items(artifact):
        m = _clean_marks(item.get("assigned_marks"))
        if m is not None:
            seen = True
            total += m
    if not seen:
        return None
    return int(total) if total == int(total) else total


# ---------------------------------------------------------------------------
# bulk keep / remove — the filter semantics ("MCQs only", "sirf economy ke
# MCQs rakho"). The old op set could only remove questions ONE fragile match
# at a time; a missed match silently kept the wrong topic on the page.
# ---------------------------------------------------------------------------

def _bulk_match_items(
    items: List[Tuple[Dict[str, Any], Dict[str, Any]]],
    tokens: List[str],
    only: Optional[str],
) -> List[Tuple[Dict[str, Any], Dict[str, Any]]]:
    """Every (section, item) matching ANY token (exact question number, or a
    substring of the question text when the token carries letters — so "1"
    means question 1, never every question containing a 1) and the `only`
    item-type filter (mcq = has options, descriptive = none)."""
    folds = [_norm(t) for t in tokens if _norm(t)]
    out: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
    for sec, item in items:
        is_mcq = len(item.get("options") or []) >= 2
        if only == "mcq" and not is_mcq:
            continue
        if only == "descriptive" and is_mcq:
            continue
        if not folds:
            out.append((sec, item))  # only= drives the selection alone
            continue
        num = _norm(item.get("question_number"))
        text = _norm(item.get("question_text_verbatim"))
        for tok in folds:
            if num and num == tok:  # exact number (digit-folded)
                out.append((sec, item))
                break
            if any(ch.isalpha() for ch in tok) and tok in text:
                out.append((sec, item))
                break
    return out


def _detect_numbering_convention(all_items: List[Tuple[Dict[str, Any], Dict[str, Any]]]) -> bool:
    """TRUE = the paper restarts numbering per section (Section B: 1, 2…);
    FALSE = one global run (Section B continues 6, 7…). Read from the
    ORIGINAL numbers BEFORE the removal — the first numbered item of each
    later section votes: 1 means restart, anything else means continue."""
    prev_sec: Optional[Dict[str, Any]] = None
    for sec, item in all_items:
        q = _norm(item.get("question_number"))
        if not q or not q.isdigit():
            continue
        if prev_sec is None:
            prev_sec = sec
            continue
        if sec is not prev_sec:
            return int(q) == 1  # this later section restarts / continues
        prev_sec = sec
    return False


def _renumber_items(
    artifact: Dict[str, Any],
    style_source: List[Dict[str, Any]],
    per_section: bool = False,
) -> None:
    """Renumber the surviving questions 1..N — continuing the paper's OWN
    convention (per-section restart or one global run) and its OWN digit
    style (eastern digits stay eastern). Unnumbered items (or-lines,
    sub-parts) keep their shape."""
    eastern = any(
        any(ch in _EASTERN_DIGITS for ch in str(it.get("question_number") or ""))
        for it in style_source
    )

    def _styled(n: int) -> str:
        digits = str(n)
        if eastern:
            digits = "".join(_EASTERN_DIGITS[int(d)] for d in digits if d.isdigit())
        return digits

    counter = 0
    for sec in artifact.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        if per_section:
            counter = 0  # the paper restarts each section — honour it
        for it in sec.get("items") or []:
            if not isinstance(it, dict):
                continue
            if not str(it.get("question_number") or "").strip():
                continue
            counter += 1
            it["question_number"] = _styled(counter)


def _drop_emptied_sections(artifact: Dict[str, Any]) -> None:
    sections = [
        s
        for s in (artifact.get("sections") or [])
        if isinstance(s, dict) and (s.get("items") or [])
    ]
    artifact["sections"] = sections


def _bulk_op_request(op: Dict[str, Any], out: Dict[str, Any], kind: str) -> Optional[Tuple[List[str], Optional[str]]]:
    """Parse + validate the shared keep/remove request shape. Returns
    (tokens, only) or None after appending an honest rejection."""
    raw_match = op.get("match")
    if isinstance(raw_match, list):
        tokens = [str(m) for m in raw_match if str(m or "").strip()]
    else:
        tokens = [str(raw_match)] if str(raw_match or "").strip() else []
    only_raw = str(op.get("only") or "").strip().lower()
    only = only_raw or None
    if only not in (None, "mcq", "descriptive"):
        out["rejected"].append({
            "op": kind,
            "reason": "only must be 'mcq' or 'descriptive'",
        })
        return None
    if not tokens and only is None:
        out["rejected"].append({
            "op": kind,
            "reason": "say which questions — match (numbers/text) or only (mcq/descriptive)",
        })
        return None
    return tokens, only


# ---------------------------------------------------------------------------
# the applier — pure, total, honest
# ---------------------------------------------------------------------------

def apply_edit_ops(
    artifact: Any,
    ops: Any,
    is_document: bool = False,
) -> Dict[str, Any]:
    """Apply a list of edit ops to a COPY of the artifact. NEVER raises and
    NEVER mutates the input — the session's stored dict must never be
    touched in place (SQLAlchemy skips silent in-place updates).

    Returns {"artifact": new|None, "applied": [...], "rejected": [...]}:
      applied  — [{"op", "detail"}] with a human before/after detail each
      rejected — [{"op", "reason"}] with the honest reason each
    "artifact" is None only when the input artifact itself is unusable.
    """
    out: Dict[str, Any] = {"artifact": None, "applied": [], "rejected": []}
    if not isinstance(artifact, dict):
        out["rejected"].append({"op": "*", "reason": "no artifact to edit"})
        return out
    if not isinstance(ops, list):
        out["rejected"].append({"op": "*", "reason": "ops is not a list"})
        return out

    working = copy.deepcopy(artifact)
    allowed = set(DOCUMENT_OPS if is_document else PAPER_OPS)
    explicit_total: Optional[float] = None
    marks_touched = False

    for raw in ops:
        op = raw if isinstance(raw, dict) else {}
        kind = str(op.get("op") or "").strip()
        if kind not in allowed:
            out["rejected"].append({
                "op": kind or "?",
                "reason": (
                    "unknown op for this artifact kind"
                    if kind
                    else "op has no name"
                ),
            })
            continue
        try:
            if kind == "set_header":
                field = str(op.get("field") or "").strip()
                if field == "total_marks":
                    value = _clean_marks(op.get("value"))
                    if value is None:
                        out["rejected"].append({
                            "op": kind, "reason": "total_marks needs a number",
                        })
                        continue
                    explicit_total = value
                    header = working.setdefault("header", {})
                    header["total_marks"] = value
                    out["applied"].append({
                        "op": kind,
                        "detail": f"total marks -> {value}",
                    })
                    continue
                if field not in PAPER_HEADER_FIELDS:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"unknown header field '{field}'",
                    })
                    continue
                value = _clean_str(op.get("value"))
                header = working.setdefault("header", {})
                old = header.get(field)
                if (old or None) == (value or None):
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"{field} is already '{value}'",
                    })
                    continue
                header[field] = value
                out["applied"].append({
                    "op": kind,
                    "detail": f"{field}: '{old}' -> '{value}'",
                })

            elif kind == "edit_question":
                item = _find_question(working, str(op.get("match") or ""))
                if item is None:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"question '{op.get('match')}' not found",
                    })
                    continue
                changes: List[str] = []
                if "number" in op and _clean_str(op.get("number")):
                    new_no = _clean_str(op.get("number"))
                    if _norm(new_no) != _norm(item.get("question_number")):
                        changes.append(
                            f"number '{item.get('question_number')}' -> '{new_no}'"
                        )
                        item["question_number"] = new_no
                if "text" in op and _clean_str(op.get("text")):
                    new_text = _clean_str(op.get("text"))
                    if _norm(new_text) != _norm(item.get("question_text_verbatim")):
                        changes.append("text rewritten")
                        item["question_text_verbatim"] = new_text
                if "translation" in op:
                    new_tr = _clean_str(op.get("translation"))
                    if _norm(new_tr) != _norm(item.get("translation_verbatim")):
                        changes.append("translation updated")
                        item["translation_verbatim"] = new_tr
                if "options" in op:
                    raw_opts = op.get("options")
                    if isinstance(raw_opts, list):
                        clean = [
                            _clean_str(o) for o in raw_opts if _clean_str(o)
                        ]
                        if clean != list(item.get("options") or []):
                            changes.append(
                                f"options -> {len(clean)} ({', '.join(clean[:2])}...)"
                                if clean
                                else "options cleared"
                            )
                            item["options"] = clean
                if "marks" in op:
                    value = _clean_marks(op.get("marks"))
                    if value is None:
                        out["rejected"].append({
                            "op": kind, "reason": "marks needs a number",
                        })
                        if not changes:
                            continue
                    elif value != _clean_marks(item.get("assigned_marks")):
                        changes.append(f"marks -> {value}")
                        item["assigned_marks"] = value
                        marks_touched = True
                if changes:
                    label = item.get("question_number") or "question"
                    out["applied"].append({
                        "op": kind,
                        "detail": f"{label}: " + ", ".join(changes),
                    })
                else:
                    out["rejected"].append({
                        "op": kind,
                        "reason": "nothing new to set (values already equal)",
                    })

            elif kind == "add_question":
                text = _clean_str(op.get("text"))
                if not text:
                    out["rejected"].append({
                        "op": kind, "reason": "the new question has no text",
                    })
                    continue
                new_item: Dict[str, Any] = {
                    "item_type": "question_answer",
                    "question_text_verbatim": text,
                    "options": [
                        _clean_str(o)
                        for o in (op.get("options") or [])
                        if _clean_str(o)
                    ],
                    "assigned_marks": _clean_marks(op.get("marks")),
                    "question_number": _clean_str(op.get("number")),
                }
                if not new_item["options"]:
                    new_item["options"] = []
                section = None
                sec_ref = _clean_str(op.get("section"))
                if sec_ref:
                    section = _find_section(working, sec_ref)
                    if section is None:
                        out["rejected"].append({
                            "op": kind,
                            "reason": f"section '{sec_ref}' not found",
                        })
                        continue
                if section is None:
                    sections = [
                        s
                        for s in (working.get("sections") or [])
                        if isinstance(s, dict)
                    ]
                    if sections:
                        section = sections[-1]
                    else:
                        section = {
                            "section_title": "Questions",
                            "section_instructions": None,
                            "items": [],
                        }
                        working["sections"] = [section]
                after_ref = _clean_str(op.get("after"))
                items = section.setdefault("items", [])
                idx = len(items)
                if after_ref:
                    anchor = _find_question(working, after_ref)
                    if anchor is not None:
                        for i, it in enumerate(items):
                            if it is anchor:
                                idx = i + 1
                                break
                # Renumber nothing — the teacher's numbering is content; the
                # new question takes the number the op gave it (or none).
                items.insert(idx, new_item)
                marks_touched = marks_touched or new_item["assigned_marks"] is not None
                out["applied"].append({
                    "op": kind,
                    "detail": (
                        f"added '{text[:48]}'"
                        + (f" ({new_item['assigned_marks']} marks)" if new_item["assigned_marks"] is not None else "")
                        + f" at position {idx + 1}"
                    ),
                })

            elif kind == "remove_question":
                item = _find_question(working, str(op.get("match") or ""))
                if item is None:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"question '{op.get('match')}' not found",
                    })
                    continue
                label = item.get("question_number") or (item.get("question_text_verbatim") or "")[:40]
                for sec in working.get("sections") or []:
                    if not isinstance(sec, dict):
                        continue
                    items = sec.get("items") or []
                    if item in items:
                        items.remove(item)
                        break
                marks_touched = marks_touched or item.get("assigned_marks") is not None
                out["applied"].append({
                    "op": kind, "detail": f"removed question {label}",
                })

            elif kind in ("keep_questions", "remove_questions"):
                req = _bulk_op_request(op, out, kind)
                if req is None:
                    continue
                tokens, only = req
                all_items = _iter_items(working)
                per_section = _detect_numbering_convention(all_items)
                matches = _bulk_match_items(all_items, tokens, only)
                match_ids = {id(it) for _s, it in matches}
                if kind == "keep_questions":
                    if not matches:
                        shown = ", ".join(tokens[:3]) or (only or "")
                        out["rejected"].append({
                            "op": kind,
                            "reason": f"no question matches '{shown}' — nothing was removed",
                        })
                        continue
                    keep_ids = match_ids
                    # STYLE comes from the WHOLE paper, not the survivors — a
                    # removal must never flip the paper's digit script (found
                    # live: removing the only eastern-numbered question
                    # silently switched the whole paper to ASCII digits).
                    style_source = [it for _s, it in all_items]
                else:
                    if not matches:
                        shown = ", ".join(tokens[:3]) or (only or "")
                        out["rejected"].append({
                            "op": kind,
                            "reason": f"no question matches '{shown}'",
                        })
                        continue
                    keep_ids = {id(it) for _s, it in all_items} - match_ids
                    style_source = [it for _s, it in all_items]
                removed = 0
                removed_marks = False
                for sec in working.get("sections") or []:
                    if not isinstance(sec, dict):
                        continue
                    before_n = len(sec.get("items") or [])
                    sec["items"] = [
                        it
                        for it in (sec.get("items") or [])
                        if isinstance(it, dict) and id(it) in keep_ids
                    ]
                    removed += before_n - len(sec["items"])
                removed_marks = any(
                    it.get("assigned_marks") is not None
                    for _s, it in all_items
                    if id(it) not in keep_ids
                )
                _drop_emptied_sections(working)
                if op.get("renumber") is not False and (style_source or removed):
                    _renumber_items(working, style_source, per_section)
                marks_touched = marks_touched or removed_marks
                total_now = sum(
                    len(s.get("items") or [])
                    for s in (working.get("sections") or [])
                    if isinstance(s, dict)
                )
                if kind == "keep_questions":
                    detail = (
                        f"kept {len(matches)} of {len(all_items)} questions "
                        f"({removed} removed)"
                    )
                else:
                    detail = (
                        f"removed {len(matches)} questions ({total_now} remain)"
                    )
                out["applied"].append({"op": kind, "detail": detail})

            elif kind == "rename_section":
                sec = _find_section(working, str(op.get("match") or ""))
                if sec is None:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"section '{op.get('match')}' not found",
                    })
                    continue
                changes = []
                new_title = _clean_str(op.get("title"))
                if new_title and _norm(new_title) != _norm(sec.get("section_title")):
                    changes.append(f"title -> '{new_title}'")
                    sec["section_title"] = new_title
                if "instructions" in op:
                    new_ins = _clean_str(op.get("instructions"))
                    if _norm(new_ins) != _norm(sec.get("section_instructions")):
                        changes.append(f"instructions -> '{new_ins}'")
                        sec["section_instructions"] = new_ins
                if changes:
                    out["applied"].append({
                        "op": kind, "detail": ", ".join(changes),
                    })
                else:
                    out["rejected"].append({
                        "op": kind, "reason": "nothing new to set",
                    })

            elif kind == "replace_text":
                find = str(op.get("find") or "").strip()
                repl = str(op.get("replace") or "")
                if not find:
                    out["rejected"].append({
                        "op": kind, "reason": "find is empty",
                    })
                    continue
                count = _replace_everywhere(working, find, repl)
                if count:
                    out["applied"].append({
                        "op": kind,
                        "detail": f"'{find}' -> '{repl}' ({count} place{'s' if count != 1 else ''})",
                    })
                else:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"'{find}' not found in the artifact",
                    })

            elif kind == "set_total_marks":
                value = _clean_marks(op.get("value"))
                if value is None:
                    out["rejected"].append({
                        "op": kind, "reason": "value needs a number",
                    })
                    continue
                explicit_total = value
                working.setdefault("header", {})["total_marks"] = value
                out["applied"].append({
                    "op": kind, "detail": f"total marks -> {value}",
                })

            elif kind == "set_document_field":
                field = str(op.get("field") or "").strip()
                if field not in DOCUMENT_FIELDS:
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"unknown document field '{field}'",
                    })
                    continue
                value = _clean_str(op.get("value"))
                if (working.get(field) or None) == (value or None):
                    out["rejected"].append({
                        "op": kind,
                        "reason": f"{field} is already '{value}'",
                    })
                    continue
                out["applied"].append({
                    "op": kind,
                    "detail": f"{field}: '{working.get(field)}' -> '{value}'",
                })
                working[field] = value or None

            elif kind in ("replace_paragraph", "add_paragraph", "remove_paragraph"):
                _apply_paragraph_op(working, kind, op, out)

        except Exception as exc:  # noqa: BLE001 — one bad op never kills the batch
            out["rejected"].append({
                "op": kind or "?", "reason": f"worker error: {exc}",
            })

    # MARKS DISCIPLINE — the paper's hard rule, enforced here: any op that
    # touched question marks recomputes total_marks, UNLESS the ops also set
    # it explicitly (the teacher said "make it out of 50" — that wins).
    if marks_touched and explicit_total is None:
        recomputed = _recompute_total_marks(working)
        if recomputed is not None:
            working.setdefault("header", {})["total_marks"] = recomputed
            out["applied"].append({
                "op": "recompute_total",
                "detail": f"total marks recomputed -> {recomputed}",
            })

    out["artifact"] = working
    return out


# ---------------------------------------------------------------------------
# BULK WORKER POWERS — the top-level chat skills (add_questions /
# shuffle_questions) apply through the same deterministic discipline as the
# op applier: pure Python, real mutations, honest reports, never touching
# the caller's dict.
# ---------------------------------------------------------------------------

def append_items(
    artifact: Any,
    items: Any,
    section: Optional[str] = None,
) -> Dict[str, Any]:
    """Bulk-append NEW question items (the add_questions skill's worker).

    `items` is a list of engine-written dicts ({question_text_verbatim,
    options, assigned_marks}); THIS module owns placement, numbering and the
    marks total. The paper renumbers 1..N in its OWN digit style and its OWN
    convention (per-section restart or one global run), and total_marks is
    recomputed — the same discipline the bulk remove ops apply.

    Returns {"artifact", "applied", "rejected"} exactly like apply_edit_ops
    (artifact None only when the input itself is unusable)."""
    out: Dict[str, Any] = {"artifact": None, "applied": [], "rejected": []}
    if not isinstance(artifact, dict):
        out["rejected"].append({"op": "append_items", "reason": "no paper to add to"})
        return out
    clean: List[Dict[str, Any]] = []
    if isinstance(items, list):
        for entry in items:
            if not isinstance(entry, dict):
                continue
            text = _clean_str(entry.get("question_text_verbatim"))
            if not text:
                continue
            options = [
                _clean_str(o)
                for o in (entry.get("options") or [])
                if _clean_str(o)
            ]
            clean.append({
                "item_type": "question_answer",
                "question_text_verbatim": text,
                "options": options,
                "assigned_marks": _clean_marks(entry.get("assigned_marks")),
                "question_number": None,
                "translation_verbatim": _clean_str(entry.get("translation_verbatim")),
            })
    if not clean:
        out["rejected"].append({
            "op": "append_items",
            "reason": "no usable new questions came back",
        })
        return out

    working = copy.deepcopy(artifact)
    target = None
    if section:
        target = _find_section(working, section)
        if target is None:
            out["rejected"].append({
                "op": "append_items",
                "reason": f"section '{section}' not found",
            })
            return out
    if target is None:
        sections = [s for s in (working.get("sections") or []) if isinstance(s, dict)]
        if sections:
            target = sections[-1]
        else:
            target = {
                "section_title": "Questions",
                "section_instructions": None,
                "items": [],
            }
            working["sections"] = [target]

    # Placement: appended AFTER the target section's last numbered question
    # but BEFORE any trailing unnumbered or-lines — simplest honest rule that
    # keeps numbering sane: insert right after the last numbered item.
    bucket = target.setdefault("items", [])
    insert_at = len(bucket)
    paper_numbers = any(
        isinstance(it, dict) and str(it.get("question_number") or "").strip()
        for _sec, it in _iter_items(working)
    )
    if paper_numbers:
        # The paper numbers its questions — the new ones JOIN the run (a
        # temporary number each, so the renumberer styles them like the
        # rest; unnumbered papers stay unnumbered).
        base = 1000
        for i, new_item in enumerate(clean):
            new_item["question_number"] = str(base + i)
    for i in range(len(bucket) - 1, -1, -1):
        it = bucket[i]
        if isinstance(it, dict) and str(it.get("question_number") or "").strip():
            insert_at = i + 1
            break
    for offset, new_item in enumerate(clean):
        bucket.insert(insert_at + offset, new_item)

    all_items = _iter_items(working)
    per_section = _detect_numbering_convention(all_items)
    _renumber_items(working, [it for _s, it in all_items], per_section)
    recomputed = _recompute_total_marks(working)
    if recomputed is not None:
        working.setdefault("header", {})["total_marks"] = recomputed
        out["applied"].append({
            "op": "recompute_total",
            "detail": f"total marks recomputed -> {recomputed}",
        })
    out["applied"].insert(0, {
        "op": "append_items",
        "detail": (
            f"added {len(clean)} question{'s' if len(clean) != 1 else ''} "
            f"to '{target.get('section_title') or 'the paper'}'"
        ),
    })
    out["artifact"] = working
    return out


def shuffle_items(artifact: Any, seed: int = 0) -> Dict[str, Any]:
    """Shuffle the question order WITHIN each section (the shuffle_questions
    skill's worker — the anti-cheating ask: several printed copies of the same
    paper, each with a different order). Seeded => reproducible in tests;
    content, marks and the numbering convention are preserved exactly, the
    paper just re-numbers the shuffled run."""
    out: Dict[str, Any] = {"artifact": None, "applied": [], "rejected": []}
    if not isinstance(artifact, dict):
        out["rejected"].append({"op": "shuffle_items", "reason": "no paper to shuffle"})
        return out
    working = copy.deepcopy(artifact)
    all_items = _iter_items(working)
    per_section = _detect_numbering_convention(all_items)
    rng = random.Random(seed)
    shuffled = 0
    for sec in working.get("sections") or []:
        if not isinstance(sec, dict):
            continue
        items = [it for it in (sec.get("items") or []) if isinstance(it, dict)]
        if len(items) < 2:
            continue
        rng.shuffle(items)
        sec["items"] = items
        shuffled += len(items)
    if not shuffled:
        out["rejected"].append({
            "op": "shuffle_items",
            "reason": "no section has two or more questions to shuffle",
        })
        return out
    _renumber_items(working, [it for _s, it in _iter_items(working)], per_section)
    out["applied"].append({
        "op": "shuffle_items",
        "detail": f"shuffled {shuffled} questions into a new order",
    })
    out["artifact"] = working
    return out


def _apply_paragraph_op(
    doc: Dict[str, Any],
    kind: str,
    op: Dict[str, Any],
    out: Dict[str, Any],
) -> None:
    """The document body is a list of paragraph strings — the three body ops
    are index/contains surgery on that list."""
    body = doc.get("body")
    if not isinstance(body, list):
        body = []
        doc["body"] = body

    def _find_para(needle: str) -> Optional[int]:
        n = _norm(needle)
        if not n:
            return None
        exact = [i for i, p in enumerate(body) if _norm(p) == n]
        if exact:
            return exact[0]
        hits = [i for i, p in enumerate(body) if n in _norm(p)]
        return hits[0] if len(hits) == 1 else None

    if kind == "replace_paragraph":
        text = _clean_str(op.get("text"))
        idx = _find_para(str(op.get("find") or ""))
        if idx is None:
            out["rejected"].append({
                "op": kind,
                "reason": f"paragraph '{op.get('find')}' not found",
            })
            return
        if not text:
            out["rejected"].append({
                "op": kind, "reason": "replacement text is empty",
            })
            return
        old = body[idx]
        if _norm(old) == _norm(text):
            out["rejected"].append({
                "op": kind, "reason": "paragraph is already that text",
            })
            return
        body[idx] = text
        out["applied"].append({
            "op": kind,
            "detail": f"'{str(old)[:40]}...' -> '{text[:40]}...'",
        })

    elif kind == "add_paragraph":
        text = _clean_str(op.get("text"))
        if not text:
            out["rejected"].append({
                "op": kind, "reason": "the new paragraph is empty",
            })
            return
        after = _clean_str(op.get("after"))
        idx = len(body)
        if after:
            anchor = _find_para(after)
            if anchor is None:
                out["rejected"].append({
                    "op": kind,
                    "reason": f"paragraph '{after}' not found",
                })
                return
            idx = anchor + 1
        body.insert(idx, text)
        out["applied"].append({
            "op": kind, "detail": f"paragraph added at position {idx + 1}",
        })

    else:  # remove_paragraph
        idx = _find_para(str(op.get("find") or ""))
        if idx is None:
            out["rejected"].append({
                "op": kind,
                "reason": f"paragraph '{op.get('find')}' not found",
            })
            return
        removed = body.pop(idx)
        out["applied"].append({
            "op": kind, "detail": f"removed '{str(removed)[:48]}'",
        })


def _replace_everywhere(node: Any, find: str, repl: str) -> int:
    """Replace find->replace IN PLACE across EVERY string of the artifact
    (skipping the volatile metadata keys — layout/paper_set are the
    teacher's look and version choices, never prose). Case-sensitive on the
    raw text (Sindhi/Urdu have no case; Latin finds are usually quoted
    verbatim by the engine). Returns the number of replacements."""
    SKIP_KEYS = {"layout", "paper_set", "main_index", "template"}
    count = 0
    if isinstance(node, dict):
        for k, v in node.items():
            if k in SKIP_KEYS:
                continue
            if isinstance(v, str):
                if find in v:
                    count += v.count(find)
                    node[k] = v.replace(find, repl)
            else:
                count += _replace_everywhere(v, find, repl)
    elif isinstance(node, list):
        for i, v in enumerate(node):
            if isinstance(v, str):
                if find in v:
                    count += v.count(find)
                    node[i] = v.replace(find, repl)
            else:
                count += _replace_everywhere(v, find, repl)
    return count


def describe_report(report: Dict[str, Any]) -> str:
    """One human line for the tool result / chip: what REALLY moved."""
    applied = report.get("applied") or []
    rejected = report.get("rejected") or []
    parts = [a.get("detail", "") for a in applied if isinstance(a, dict)]
    line = "; ".join(p for p in parts if p)
    if rejected and not applied:
        reasons = "; ".join(
            r.get("reason", "") for r in rejected[:3] if isinstance(r, dict)
        )
        line = f"nothing applied — {reasons}"
    elif rejected:
        line += f" ({len(rejected)} op(s) rejected)"
    return line[:400]


# The wire contract string the engine prompt teaches (kept next to the
# applier so the two can never drift apart in review).
EDIT_OPS_SHAPE = (
    'EITHER a surgical patch: {"mode": "ops", "ops": [ ... ]} with ops drawn '
    "from —\n"
    '  {"op": "set_header", "field": "institution_name_verbatim|exam_title|'
    'class_or_grade|subject_name|date_or_session", "value": str}\n'
    '  {"op": "edit_question", "match": "<question number or unique text '
    'substring>", "text": str|null, "marks": number|null, "options": '
    '["..."]|null, "translation": str|null, "number": str|null} (include ONLY '
    "the fields that change)\n"
    '  {"op": "add_question", "text": str, "marks": number|null, "options": '
    '["..."]|null, "section": str|null, "after": str|null}\n'
    '  {"op": "remove_question", "match": "<number or substring>"}\n'
    '  {"op": "keep_questions", "match": ["<number or unique text substring>", '
    '...]|null, "only": "mcq"|"descriptive"|null, "renumber": true|false} — keep '
    "ONLY the questions that match ANY of the match tokens (or the whole mcq/"
    "descriptive type when only= is given) and REMOVE everything else; the "
    'worker renumbers and recomputes the total. This is THE op for "MCQs only", '
    '"sirf economy ke MCQs rakho", "keep only the questions I listed": pick the '
    "matches yourself from the paper (numbers are safest), never one-op-per-"
    "question removal\n"
    '  {"op": "remove_questions", "match": [...]|null, "only": "mcq"|'
    '"descriptive"|null} — remove EVERY matching question in one sweep ("remove '
    'all geography questions")\n'
    '  {"op": "rename_section", "match": "<title or substring>", "title": '
    "str|null, \"instructions\": str|null}\n"
    '  {"op": "replace_text", "find": str, "replace": str}\n'
    '  {"op": "set_total_marks", "value": number}\n'
    "OR, when the change needs NEW authored content across many questions "
    '(make them harder, add 5 questions, rewrite the tone), a full rewrite: '
    '{"mode": "rewrite", "artifact": <the complete updated '
    'artifact JSON>}. Choose "ops" whenever the change touches specific, '
    "nameable places — it is exact and loses nothing."
)
