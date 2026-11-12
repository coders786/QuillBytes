"""School document schema — template-based documents the chat can compose
alongside exam papers (the "templates of many other documents" mandate:
letters, applications, notices, certificates…).

The shape is deliberately FLAT — every field is a printable line or a list
of lines, so the strong model fills it reliably and the PDF renderer maps it
one-to-one onto the page. Any template the chat invents still renders: the
renderer only knows the FIELDS, not the template name.
"""
from typing import Dict, List, Optional

from pydantic import BaseModel, Field, model_validator

# The template catalog the agent offers. The template name only shapes WHICH
# fields the model emphasizes in conversation — rendering is field-driven.
DOCUMENT_TEMPLATES: dict = {
    "letter": "Formal letter — to the headmaster, education department, another school or parents",
    "application": "Application — job, leave, admission, transfer certificate, equipment request",
    "leave_application": "Leave application — sick leave, casual leave, urgent piece of work",
    "notice": "Notice / circular — announcement for staff, students or parents",
    "certificate": "Certificate — character, work, participation, completion, appreciation",
    "invitation": "Invitation — parent-teacher meeting, annual day, ceremony, exam meeting",
    "permission_slip": "Permission slip — parents' consent for a trip, activity or medical check",
    "report_note": "Short note to a parent — a student's progress, absence or conduct",
}
DEFAULT_TEMPLATE = "letter"

# The exact JSON shape spelled out for the strong model's structured call.
DOCUMENT_JSON_SHAPE = (
    '{"template": "letter|application|leave_application|notice|certificate|'
    'invitation|permission_slip|report_note", '
    '"title": str, "school_name": str|null, "date_line": str|null, '
    '"to_line": str|null, "from_line": str|null, "subject_line": str|null, '
    '"salutation": str|null, "body": ["paragraph", "paragraph", ...], '
    '"bullets": ["item", ...], "closing": str|null, '
    '"signature_name": str|null, "signature_role": str|null, '
    '"cc_line": str|null, "language": "english|sindhi|urdu", '
    '"layout": {"line_spacing": str, "columns": str, "option_style": str, '
    '"text_size": str, "margins": str}|null}'
)


class SchoolDocument(BaseModel):
    """One printable school document (letter/application/notice/…)."""

    template: str = Field(default=DEFAULT_TEMPLATE, description="Template id — free-form, renderer is field-driven")
    title: str = Field(default="", description="Document title, e.g. 'Leave Application' / 'درخواست برائے رخصت'")
    school_name: str = Field(default="", description="School / institution letterhead name")
    date_line: str = Field(default="", description="The date line as it should print")
    to_line: str = Field(default="", description="Recipient line — 'To: The Headmaster, …'")
    from_line: str = Field(default="", description="Sender line under the recipient")
    subject_line: str = Field(default="", description="Subject line — the one-line purpose")
    salutation: str = Field(default="", description="Respectful opening address")
    body: List[str] = Field(default_factory=list, description="Body paragraphs, in order")
    bullets: List[str] = Field(default_factory=list, description="Listed items — requests, reasons, agenda")
    closing: str = Field(default="", description="Complimentary close — 'Yours sincerely,' / 'والسلام'")
    signature_name: str = Field(default="", description="Signer's name")
    signature_role: str = Field(default="", description="Signer's role / designation")
    cc_line: str = Field(default="", description="CC line when the letter must reach others")
    layout: Optional[Dict[str, str]] = Field(
        default=None,
        description="Optional print knobs (set_layout's vocabulary): line_spacing "
        "compact|normal|relaxed, columns one|two|auto, option_style "
        "auto|inline|below, text_size small|normal|large, margins "
        "narrow|normal|wide — the teacher's spacing/aesthetics/budget asks "
        "land here and drive the PDF render.",
    )
    language: str = Field(
        default="english",
        description="Document language hint — the content decides the print language",
    )

    @model_validator(mode="before")
    @classmethod
    def _none_to_empty(cls, data: object) -> object:
        """The strong model emits explicit nulls for untouched fields
        (found live: 'cc_line': null 500'd the PDF render — a None is NOT a
        missing key, so the str defaults never applied). Every null coerces
        to its empty default here, and legacy stored rows render again."""
        if isinstance(data, dict):
            for k in (
                "template", "title", "school_name", "date_line", "to_line",
                "from_line", "subject_line", "salutation", "closing",
                "signature_name", "signature_role", "cc_line", "language",
            ):
                if data.get(k) is None:
                    data[k] = ""
            if data.get("body") is None:
                data["body"] = []
            if data.get("bullets") is None:
                data["bullets"] = []
        return data

    @property
    def is_rtl(self) -> bool:
        return self.language in ("sindhi", "urdu")


def normalize_document(raw: dict) -> dict:
    """Coerce a strong-model document JSON into a strict SchoolDocument —
    lists-of-strings enforced, stray nesting flattened, unknown keys dropped.
    Returns the validated dict; raises ValueError when nothing usable remains."""
    if not isinstance(raw, dict):
        raise ValueError("document JSON must be an object")

    def _lines(v: object) -> List[str]:
        if v is None:
            return []
        if isinstance(v, str):
            return [s.strip() for s in v.splitlines() if s.strip()]
        if isinstance(v, list):
            out: List[str] = []
            for item in v:
                if isinstance(item, str) and item.strip():
                    out.append(item.strip())
                elif isinstance(item, dict):
                    # {"text": ...} / {"item": ...} / {"value": ...} flatten
                    for k in ("text", "item", "value", "line", "point"):
                        if isinstance(item.get(k), str) and item[k].strip():
                            out.append(item[k].strip())
                            break
            return out
        return [str(v).strip()] if str(v).strip() else []

    body = _lines(raw.get("body"))
    bullets = _lines(raw.get("bullets") or raw.get("items") or raw.get("points"))
    if not body and not bullets:
        raise ValueError("document has no body content")

    template = str(raw.get("template") or DEFAULT_TEMPLATE).strip() or DEFAULT_TEMPLATE
    doc = SchoolDocument(
        template=template,
        title=str(raw.get("title") or "").strip(),
        school_name=str(raw.get("school_name") or "").strip(),
        date_line=str(raw.get("date_line") or raw.get("date") or "").strip(),
        to_line=str(raw.get("to_line") or raw.get("to") or "").strip(),
        from_line=str(raw.get("from_line") or raw.get("from") or "").strip(),
        subject_line=str(raw.get("subject_line") or raw.get("subject") or "").strip(),
        salutation=str(raw.get("salutation") or "").strip(),
        body=body,
        bullets=bullets,
        closing=str(raw.get("closing") or "").strip(),
        signature_name=str(raw.get("signature_name") or "").strip(),
        signature_role=str(raw.get("signature_role") or "").strip(),
        cc_line=str(raw.get("cc_line") or raw.get("cc") or "").strip(),
        language=str(raw.get("language") or "english").strip().lower(),
    )
    if doc.language not in ("sindhi", "urdu", "english"):
        doc.language = "english"
    return doc.model_dump()
