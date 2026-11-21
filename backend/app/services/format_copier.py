"""format_copier — THE FORMAT DETECTOR (P1 ask 7).

"Ye format save karein?" — the teacher uploads a past paper (photo in the
composer, or the digitizer's approved transcription) and this service
summarizes ITS FORMAT — not its content — into the saved-template record:
header band, fonts, section structure, styling, plus a compact A4 HTML
skeleton that reproduces the look. The skeleton rides the next compose turn
as `template_base_html` (the exact #46 user-template pipeline), so "Use
Saved Template" needs zero new engine machinery.

ONE small vision/text call on flash-lite (P0 diet philosophy: the prompt is
tiny, the JSON is bounded). A rule-based fallback keeps detection alive on
deployments without a key — honest `confidence` and `engine` fields tell the
UI which brain ran, so a weak read never masquerades as a strong one.
"""
import json
import re
from typing import Any, Dict, Optional

DETECT_MODEL = "gemini-3.5-flash-lite"

DETECT_SYSTEM = """You copy a school paper's FORMAT, never its content. Return ONE JSON object:
{"name_suggestion": short template name (<=40 chars),
 "kind": "paper"|"document",
 "header": {"exam_title_format": str|null, "date_line": str|null, "columns_layout": str|null},
 "fonts": {"title_pt": int|null, "section_pt": int|null, "question_pt": int|null},
 "sections": [{"title": str, "instructions": str|null, "marks_hint": str|null, "question_style": str|null}],
 "styling": {"columns": 1|2|null, "answer_lines": bool|null, "marks_column": bool|null},
 "base_html": "complete standalone A4 html skeleton reproducing this layout — same header band style, section styling, marks column, question spacing; content is PLACEHOLDER text only",
 "confidence": 0.0-1.0,
 "notes_roman_urdu": "one short Roman Urdu sentence about this format"}
Rules: base_html must include <html>..</html>, inline <style>, A4 page box; use generic placeholders ("Question 1", "(الف)"), never the sample's real questions. If the image/text is not a school paper, reply {"kind": "unknown", "confidence": 0.0}."""

_RULED_SECTION_RE = re.compile(
    r"^\s*(SECTION|PART|Q\.?\s*PART)\s*[-–—:.]?\s*([A-Dأ-ے1-4])", re.IGNORECASE
)
_TOTAL_MARKS_RE = re.compile(
    r"(total\s*marks|marks\s*[:=]|کل نمبر|کل نشان|ٹوٹل)\s*[:=]?\s*(\d{2,3})", re.IGNORECASE
)


def _rules_fallback(text: str) -> Dict[str, Any]:
    """No-key / engine-down detection: cheap heuristics, honest low confidence."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    if not lines:
        return {"kind": "unknown", "confidence": 0.0, "engine": "rules"}
    sections: list = []
    current: Optional[Dict[str, Any]] = None
    total_marks = None
    for ln in lines[:400]:
        m = _RULED_SECTION_RE.match(ln)
        if m:
            current = {"title": f"Section {m.group(2).upper()}", "instructions": None, "marks_hint": None, "question_style": None}
            sections.append(current)
            continue
        tm = _TOTAL_MARKS_RE.search(ln)
        if tm and total_marks is None:
            total_marks = tm.group(2)
    header = {"exam_title_format": None, "date_line": None, "columns_layout": None}
    first = lines[0][:80]
    if not _RULED_SECTION_RE.match(first) and not first.lower().startswith(("q", "question")):
        header["exam_title_format"] = first
    if total_marks:
        header["total_marks_hint"] = total_marks
    two_col = bool(re.search(r"\(؟?الف\)\s*.*\(ب\)", text or "")) or "Two columns" in (text or "")
    return {
        "name_suggestion": (header.get("exam_title_format") or "Copied format")[:40],
        "kind": "paper" if sections or total_marks else "document",
        "header": header,
        "fonts": {"title_pt": None, "section_pt": None, "question_pt": None},
        "sections": sections[:8],
        "styling": {"columns": 2 if two_col else 1, "answer_lines": None, "marks_column": bool(total_marks)},
        "base_html": None,
        "confidence": 0.35,
        "notes_roman_urdu": "Simple copy — hisaab lagaya gaya hai, design khud set karein.",
        "engine": "rules",
    }


def _coerce_summary(data: Dict[str, Any]) -> Dict[str, Any]:
    """Bound + clean whatever the model returned (schema-soft on purpose)."""
    out: Dict[str, Any] = {
        "name_suggestion": str(data.get("name_suggestion") or "Copied format")[:80],
        "kind": data.get("kind") if data.get("kind") in ("paper", "document", "unknown") else "paper",
        "header": data.get("header") if isinstance(data.get("header"), dict) else {},
        "fonts": data.get("fonts") if isinstance(data.get("fonts"), dict) else {},
        "sections": data.get("sections") if isinstance(data.get("sections"), list) else [],
        "styling": data.get("styling") if isinstance(data.get("styling"), dict) else {},
        "base_html": data.get("base_html") if isinstance(data.get("base_html"), str) else None,
        "confidence": data.get("confidence") if isinstance(data.get("confidence"), (int, float)) else 0.5,
        "notes_roman_urdu": str(data.get("notes_roman_urdu") or "")[:220],
        "engine": "model",
    }
    if out["base_html"] and len(out["base_html"]) > 120_000:
        out["base_html"] = out["base_html"][:120_000]
    return out


def detect_format(
    client_builder: Any,
    types: Any,
    rotating: Any,
    image_data_url: Optional[str] = None,
    text: Optional[str] = None,
) -> Dict[str, Any]:
    """One detection pass. `client_builder`/`rotating` come from compose_agent
    (key pool + rotating dispatch). Raises nothing — failures return the
    rule-based fallback (or an honest unknown)."""
    trimmed_text = (text or "").strip()[:8000]
    if not image_data_url and not trimmed_text:
        raise ValueError("detect needs image_data_url or text")

    def _call(client: Any) -> Dict[str, Any]:
        if image_data_url:
            from app.services.compose_agent import _decode_data_url

            data, mime = _decode_data_url(image_data_url)
            parts = [types.Part.from_bytes(data=data, mime_type=mime)]
            note = trimmed_text[:2000] or ""
            user_text = (
                "Copy THIS paper's format from the attached photo."
                + (f"\nIts OCR text (reference):\n{note}" if note else "")
            )
            contents = [types.Content(role="user", parts=[*parts, types.Part.from_text(text=user_text)])]
        else:
            contents = f"Copy THIS paper's format from the OCR text:\n\n{trimmed_text}"
        config = types.GenerateContentConfig(
            temperature=0.2,
            max_output_tokens=6_000,
            system_instruction=DETECT_SYSTEM,
            response_mime_type="application/json",
        )
        resp = client.models.generate_content(model=DETECT_MODEL, contents=contents, config=config)
        raw = (getattr(resp, "text", "") or "").strip()
        blob = re.sub(r"^\s*```[a-zA-Z]*|```\s*$", "", raw).strip()
        try:
            data = json.loads(blob)
        except Exception:
            m = re.search(r"\{.*\}", blob, re.DOTALL)
            if not m:
                raise
            data = json.loads(m.group(0))
        if not isinstance(data, dict):
            raise ValueError("detect: model returned a non-object")
        return _coerce_summary(data)

    try:
        summary = rotating(client_builder, _call)
        if image_data_url and not summary.get("base_html"):
            # A photo read that lost the skeleton still ships the summary —
            # the save card shows exactly what was detected (ROADMAP risk note).
            summary["base_html"] = None
        return summary
    except Exception:  # noqa: BLE001 — detection never breaks the flow
        if trimmed_text:
            return _rules_fallback(trimmed_text)
        return {"kind": "unknown", "confidence": 0.0, "engine": "rules"}
