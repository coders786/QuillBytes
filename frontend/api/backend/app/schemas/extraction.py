from pydantic import BaseModel, Field, field_validator
from typing import List, Optional, Dict, Any
from enum import Enum


def _coerce_alternative_raw(x: Any) -> Optional[Dict[str, str]]:
    """Coerce one model-emitted alternative into {reading, reason} or None.

    PRODUCTION STORM FIX (observed live): the model was emitting plain strings
    or {text: ...}-style dicts in alternative_readings[] — pydantic rejected
    EVERY page that carried an alternative, and the corrective retry (fed the
    same under-specified schema) repeated the same shape, so no JSON ever
    parsed. The prompt now teaches the exact shape AND this validator accepts
    every plausible shape so one malformed entry can no longer kill a page.
    """
    if isinstance(x, str):
        s = x.strip()
        return {"reading": s, "reason": "unspecified"} if s else None
    if isinstance(x, dict):
        reading = x.get("reading") or x.get("text") or x.get("alternative") or x.get("word")
        if isinstance(reading, str) and reading.strip():
            reason = x.get("reason") or x.get("why") or "unspecified"
            return {"reading": reading.strip(), "reason": str(reason)}
    return None


class ConfidenceBand(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class AlternativeReading(BaseModel):
    reading: str = Field(description="Alternative possible transcription of the ambiguous strokes")
    reason: str = Field(description="Why this alternative is plausible (e.g. dot count ambiguity, faint ligature)")

class UncertaintyItem(BaseModel):
    """A word/phrase the model was NOT fully sure about.

    The application draws the bbox on the page image, highlights the quote
    inside the reviewed document, and carries both into the Google Doc export
    (amber = medium confidence, red = low)."""
    quote: str = Field(default="", description="Exact substring copied verbatim from a transcribed field (never paraphrased)")
    bbox: Optional[List[float]] = Field(default=None, description="[ymin, xmin, ymax, xmax] normalized 0-1000 (Gemini spatial-grounding convention)")
    confidence: Optional[float] = Field(default=None, description="Self-reported reading confidence 0.0-1.0")
    reason: Optional[str] = Field(default=None, description="blurry | low_contrast | damaged | occluded | stamp_overlap | handwriting | ambiguous | guessed")
    alternatives: List[str] = Field(default_factory=list, description="Other plausible readings for this span")
    id: Optional[str] = Field(default=None, description="Stable id assigned by the app (u1, u2, ...)")

    @field_validator("alternatives", mode="before")
    @classmethod
    def _coerce_alternatives(cls, v: Any) -> List[str]:
        """Accept any plausible shape: strings kept, dicts coerced to their
        reading/text value, junk dropped — one bad entry never kills a page."""
        if not isinstance(v, list):
            return []
        out: List[str] = []
        for x in v:
            if isinstance(x, str) and x.strip():
                out.append(x.strip())
            elif isinstance(x, dict):
                coerced = _coerce_alternative_raw(x)
                if coerced:
                    out.append(coerced["reading"])
        return out

class ExamItem(BaseModel):
    item_type: str = Field(default="question_answer", description="question_answer, single_line, or note")
    question_number: Optional[str] = Field(default=None, description="e.g. سوال ۱ or Part (a)")
    question_text_verbatim: Optional[str] = Field(default=None, description="Verbatim question text visible on paper (question layer only — never an answer)")
    options: List[str] = Field(default_factory=list, description="Printed MCQ option lines verbatim, e.g. '(الف) ڏاچي' — one string per option, NO correct-answer tick marks")
    translation_verbatim: Optional[str] = Field(default=None, description="Printed translation line under a question exactly as shown, label included (e.g. 'اردو: آپ صلى الله عليه وسلم ...')")
    student_answer_verbatim: Optional[str] = Field(default=None, description="DEPRECATED — question papers carry no answers; leave null")
    student_answer_normalized: Optional[str] = Field(default=None, description="DEPRECATED — question papers carry no answers; leave null")
    assigned_marks: Optional[float] = Field(default=None, description="Maximum marks assigned to this item (printed on the paper)")
    obtained_marks: Optional[float] = Field(default=None, description="DEPRECATED — awarded marks are solution content; leave null")
    confidence: ConfidenceBand = Field(default=ConfidenceBand.HIGH, description="Qualitative confidence band")
    evidence_note: Optional[str] = Field(default=None, description="Visible stroke evidence or reason for uncertainty")
    alternative_readings: List[AlternativeReading] = Field(default_factory=list, description="Alternative readings if ambiguous — each an OBJECT {\"reading\": string, \"reason\": string}, never a plain string")
    review_flag: bool = Field(default=False, description="Flagged if marks or text require human confirmation")
    flag_reason: Optional[str] = Field(default=None, description="Explanation for the review flag")
    word_confidence: Optional[List[float]] = Field(default=None, description="Per-word surity meter: one float 0.0-1.0 per word of question_text_verbatim, aligned in whitespace order; null when there is no text")

    @field_validator("word_confidence", mode="before")
    @classmethod
    def _coerce_word_confidence(cls, v: Any) -> Optional[List[float]]:
        """Coerce the per-word surity meter: tolerate ints/strings, clamp to
        0-1, drop non-numeric entries — a bad meter must never fail a page."""
        if not isinstance(v, list):
            return None
        out: List[float] = []
        for x in v:
            try:
                f = float(x)
            except (TypeError, ValueError):
                continue
            if f != f:  # NaN
                continue
            out.append(round(min(1.0, max(0.0, f)), 2))
        return out or None

    @field_validator("alternative_readings", mode="before")
    @classmethod
    def _coerce_alternative_readings(cls, v: Any) -> List[Dict[str, str]]:
        """STORM FIX: coerce strings / partial dicts into {reading, reason}
        objects; drop hopeless entries instead of failing the whole page."""
        if not isinstance(v, list):
            return []
        out = [c for c in (_coerce_alternative_raw(x) for x in v) if c is not None]
        return out

class ExamSection(BaseModel):
    section_title: str = Field(description="Title of section e.g. حصو پهريون or Section A")
    section_instructions: Optional[str] = Field(default=None, description="Section instructions e.g. ڪي به پنج سوال حل ڪريو")
    items: List[ExamItem] = Field(default_factory=list, description="Ordered questions, answers, and items in this section")

class TableCell(BaseModel):
    text_verbatim: str
    confidence: ConfidenceBand = ConfidenceBand.HIGH
    review_flag: bool = False

class ExamTable(BaseModel):
    table_title: Optional[str] = Field(default=None, description="Title of table e.g. نتيجو يا مارڪ شيٽ")
    headers: List[str] = Field(default_factory=list, description="Column headers in right-to-left order")
    rows: List[List[TableCell]] = Field(default_factory=list, description="Table rows containing cells")

class InstitutionHeader(BaseModel):
    """Institutional/paper metadata ONLY — never student identity.

    Student-identity fields (name / father name / roll or seat number) were
    REMOVED by user mandate: extraction, PDF and exports carry school name,
    paper name, date and marks only. Old DB rows still carrying those keys
    parse fine (pydantic ignores extras).
    """
    institution_name_verbatim: Optional[str] = Field(default=None, description="Institution name as visible on paper")
    institution_name_normalized: Optional[str] = Field(default=None, description="Standardized institution name")
    exam_title: Optional[str] = Field(default=None, description="e.g. ساليانو امتحان ۲۰۲۶ یا مڊ ٽرم")
    class_or_grade: Optional[str] = Field(default=None, description="e.g. نائين، ڏهين، ڪلاس 5")
    subject_name: Optional[str] = Field(default=None, description="Subject e.g. سنڌي لازمي، رياضي، سائنس")
    date_or_session: Optional[str] = Field(default=None, description="Date or session e.g. 27-10-2026")
    total_marks: Optional[float] = Field(default=None, description="Total paper marks")
    obtained_marks: Optional[float] = Field(default=None, description="DEPRECATED — awarded marks are solution content; leave null")

class ExamPaperExtraction(BaseModel):
    header: InstitutionHeader = Field(default_factory=InstitutionHeader, description="Header and metadata fields")
    sections: List[ExamSection] = Field(default_factory=list, description="Natural exam paper sections following visual order")
    tables: List[ExamTable] = Field(default_factory=list, description="Any tabular marksheets or rubrics found on page")
    examiner_remarks: Optional[str] = Field(default=None, description="Examiner comments, stamps, signatures, or marginal notes")
    page_level_notes: Optional[str] = Field(default=None, description="Overall observations, paper damage, or readability warnings")
    corrections: List[Dict[str, Any]] = Field(default_factory=list, description="Vision-model corrections audit (original -> corrected with ductus reason)")
    uncertainties: List[UncertaintyItem] = Field(default_factory=list, description="Words/lines the model could not read confidently — highlighted on image, doc and Google Doc export")
    audit_round: Optional[Dict[str, Any]] = Field(default=None, description="AI audit-round summary: self-found mistakes (findings, applied_corrections, boxes_grounded, revised)")
