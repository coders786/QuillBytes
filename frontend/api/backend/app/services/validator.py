import re
from typing import List, Dict, Any, Optional
from pydantic import BaseModel
from app.schemas.extraction import ExamPaperExtraction, ConfidenceBand

class ValidationIssue(BaseModel):
    field_path: str
    severity: str  # "error", "warning", "info"
    message: str
    observed_value: Any
    expected_rule: str

def validate_exam_paper(extraction: ExamPaperExtraction) -> List[ValidationIssue]:
    """
    Executes deterministic domain rules on the extracted exam paper:
    1. Arithmetic reconciliation: Sum of item obtained marks vs header total obtained marks.
    2. Marks bounds: obtained_marks <= assigned_marks and >= 0.
    3. Essential institutional fields completeness: institution name or paper title.
       (Student identity — name/roll — is deliberately NOT part of the schema or checks.)
    4. Date format verification.
    5. Ambiguity & low-confidence flags.
    """
    issues: List[ValidationIssue] = []

    # 1. Essential institutional header fields check (student identity is
    #    intentionally excluded — user mandate: school name, paper name, date
    #    and marks only)
    if not (
        extraction.header.institution_name_verbatim
        or extraction.header.institution_name_normalized
        or extraction.header.exam_title
    ):
        issues.append(ValidationIssue(
            field_path="header",
            severity="warning",
            message="No institution name or paper/exam title was extracted from the header",
            observed_value=None,
            expected_rule="At least institution name or exam/paper title must be present",
        ))

    # 2. Total marks math reconciliation
    item_obtained_sum = 0.0
    has_item_marks = False
    for s_idx, sec in enumerate(extraction.sections):
        for i_idx, item in enumerate(sec.items):
            # Check individual mark bounds
            if item.assigned_marks is not None and item.obtained_marks is not None:
                has_item_marks = True
                item_obtained_sum += item.obtained_marks

                if item.obtained_marks > item.assigned_marks:
                    issues.append(ValidationIssue(
                        field_path=f"sections[{s_idx}].items[{i_idx}].obtained_marks",
                        severity="error",
                        message=f"Obtained marks ({item.obtained_marks}) exceed maximum assigned marks ({item.assigned_marks})",
                        observed_value=item.obtained_marks,
                        expected_rule=f"<= {item.assigned_marks}"
                    ))
                
                if item.obtained_marks < 0:
                    issues.append(ValidationIssue(
                        field_path=f"sections[{s_idx}].items[{i_idx}].obtained_marks",
                        severity="error",
                        message=f"Negative marks detected: {item.obtained_marks}",
                        observed_value=item.obtained_marks,
                        expected_rule=">= 0"
                    ))

            # Flag low-confidence items
            if item.confidence == ConfidenceBand.LOW:
                issues.append(ValidationIssue(
                    field_path=f"sections[{s_idx}].items[{i_idx}]",
                    severity="warning",
                    message="Low OCR confidence on handwritten strokes",
                    observed_value=item.student_answer_verbatim,
                    expected_rule="Requires manual reviewer confirmation"
                ))

            # Review flag requested by model
            if item.review_flag:
                issues.append(ValidationIssue(
                    field_path=f"sections[{s_idx}].items[{i_idx}]",
                    severity="warning",
                    message=item.flag_reason or "Review flag raised during vision analysis",
                    observed_value=item.student_answer_verbatim,
                    expected_rule="Verify ambiguous strokes against original scan"
                ))

    # Reconcile header obtained_marks with item_obtained_sum if both present
    if has_item_marks and extraction.header.obtained_marks is not None:
        if abs(extraction.header.obtained_marks - item_obtained_sum) > 0.01:
            issues.append(ValidationIssue(
                field_path="header.obtained_marks",
                severity="error",
                message=(
                    f"Total obtained marks mismatch: Header records {extraction.header.obtained_marks}, "
                    f"but sum of individual question marks is {item_obtained_sum}"
                ),
                observed_value=extraction.header.obtained_marks,
                expected_rule=f"Must equal sum of items ({item_obtained_sum})"
            ))

    # 3. Date format verification
    if extraction.header.date_or_session:
        date_str = extraction.header.date_or_session.strip()
        # Accept YYYY, DD-MM-YYYY, YYYY-MM-DD, or Arabic numeral dates
        valid_date = bool(re.search(r'(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\b(?:19|20|۲۰)\d{2}\b)', date_str))
        if not valid_date:
            issues.append(ValidationIssue(
                field_path="header.date_or_session",
                severity="info",
                message=f"Non-standard date/session format: '{date_str}'",
                observed_value=date_str,
                expected_rule="Standard date e.g. 2026-10-27 or academic year 2026"
            ))

    return issues
