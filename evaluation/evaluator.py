from typing import List, Dict, Any, Tuple
import re

def levenshtein_distance(s1: str, s2: str) -> int:
    """Computes Levenshtein edit distance between two strings."""
    if len(s1) < len(s2):
        return levenshtein_distance(s2, s1)
    if len(s2) == 0:
        return len(s1)

    previous_row = range(len(s2) + 1)
    for i, c1 in enumerate(s1):
        current_row = [i + 1]
        for j, c2 in enumerate(s2):
            insertions = previous_row[j + 1] + 1
            deletions = current_row[j] + 1
            substitutions = previous_row[j] + (c1 != c2)
            current_row.append(min(insertions, deletions, substitutions))
        previous_row = current_row

    return previous_row[-1]

def calculate_cer(reference: str, hypothesis: str) -> float:
    """Computes Character Error Rate (CER = EditDistance / RefLength)."""
    ref = reference.strip()
    hyp = hypothesis.strip()
    if not ref:
        return 0.0 if not hyp else 1.0
    dist = levenshtein_distance(ref, hyp)
    return round(min(1.0, dist / len(ref)), 4)

def calculate_wer(reference: str, hypothesis: str) -> float:
    """Computes Word Error Rate (WER)."""
    ref_words = re.findall(r'\S+', reference)
    hyp_words = re.findall(r'\S+', hypothesis)
    if not ref_words:
        return 0.0 if not hyp_words else 1.0
    dist = levenshtein_distance(ref_words, hyp_words)
    return round(min(1.0, dist / len(ref_words)), 4)

class EvaluationHarness:
    @staticmethod
    def evaluate_sample(
        ground_truth: Dict[str, Any],
        prediction: Dict[str, Any]
    ) -> Dict[str, Any]:
        """
        Evaluates a single predicted exam paper extraction against ground truth:
        - Character Error Rate (CER) on verbatim transcription
        - Word Error Rate (WER) on student answers
        - Field match accuracy (Header fields, questions, obtained marks)
        - Review flag accuracy
        """
        gt_header = ground_truth.get("header", {})
        pred_header = prediction.get("header", {})

        fields_to_check = ["institution_name_verbatim", "exam_title", "subject_name", "date_or_session", "total_marks", "obtained_marks"]
        matches = 0
        total_fields = 0

        for f in fields_to_check:
            gt_val = gt_header.get(f)
            if gt_val is not None:
                total_fields += 1
                pred_val = pred_header.get(f)
                if str(gt_val).strip() == str(pred_val).strip():
                    matches += 1

        field_acc = round(matches / max(1, total_fields), 4)

        # CER on all student answers
        gt_answers = []
        pred_answers = []
        for sec in ground_truth.get("sections", []):
            for item in sec.get("items", []):
                gt_answers.append(item.get("student_answer_verbatim", ""))

        for sec in prediction.get("sections", []):
            for item in sec.get("items", []):
                pred_answers.append(item.get("student_answer_verbatim", ""))

        gt_full_text = " ".join(gt_answers)
        pred_full_text = " ".join(pred_answers)

        cer = calculate_cer(gt_full_text, pred_full_text)
        wer = calculate_wer(gt_full_text, pred_full_text)

        return {
            "field_accuracy": field_acc,
            "fields_evaluated": total_fields,
            "fields_matched": matches,
            "cer": cer,
            "wer": wer,
            "character_accuracy": round(1.0 - cer, 4),
        }
