import re
from typing import List, Dict, Any, Optional

# Eastern Arabic numerals used in Sindhi & Urdu
EASTERN_ARABIC_DIGITS = {
    '۰': 0, '۱': 1, '۲': 2, '۳': 3, '۴': 4,
    '۵': 5, '۶': 6, '۷': 7, '۸': 8, '۹': 9
}

def parse_sindhi_or_western_numeral(text: str) -> Optional[int]:
    """Extracts an integer from Eastern Arabic or Western numeral text."""
    if not text:
        return None
    
    # Check if contains Eastern Arabic digits
    eastern_found = [c for c in text if c in EASTERN_ARABIC_DIGITS]
    if eastern_found:
        val = 0
        for digit in eastern_found:
            val = val * 10 + EASTERN_ARABIC_DIGITS[digit]
        return val
    
    # Check western digits
    western_match = re.search(r'\d+', text)
    if western_match:
        return int(western_match.group())
    
    return None

def detect_page_evidence(text_content: str, filename: str) -> Dict[str, Any]:
    """
    Examines text content and filename for page sequence signals:
    - Sindhi page number patterns: 'صفحو ۱', 'صفحو نمبر 2', 'صفحو ۳ مان ۵'
    - Section continuations: 'حصو پهريون' (Sec 1), 'حصو ٻيون' (Sec 2), 'حصو ٽيون' (Sec 3)
    - Western patterns: 'Page 1', 'Pg. 2', '- 3 -'
    """
    evidence = []
    detected_page = None
    confidence = "low"

    # 1. Look for explicit Sindhi page markers
    sindhi_page_match = re.search(r'صفحو\s*(?:نمبر)?\s*([۰-۹\d]+)', text_content)
    if sindhi_page_match:
        num = parse_sindhi_or_western_numeral(sindhi_page_match.group(1))
        if num is not None:
            detected_page = num
            confidence = "high"
            evidence.append(f"Explicit Sindhi page pattern '{sindhi_page_match.group(0)}' found")

    # 2. Look for western page markers
    if not detected_page:
        western_page_match = re.search(r'(?:Page|Pg\.?)\s*([۰-۹\d]+)', text_content, re.IGNORECASE)
        if western_page_match:
            num = parse_sindhi_or_western_numeral(western_page_match.group(1))
            if num is not None:
                detected_page = num
                confidence = "high"
                evidence.append(f"Explicit western page pattern '{western_page_match.group(0)}' found")

    # 3. Look for Sindhi section order indicators
    if not detected_page:
        if "حصو پهريون" in text_content or "حصو الف" in text_content:
            detected_page = 1
            confidence = "medium"
            evidence.append("Section start indicator 'حصو پهريون' / 'حصو الف' suggests page 1")
        elif "حصو ٻيون" in text_content or "حصو ب" in text_content:
            detected_page = 2
            confidence = "medium"
            evidence.append("Section indicator 'حصو ٻيون' / 'حصو ب' suggests subsequent page")
        elif "حصو ٽيون" in text_content or "حصو ج" in text_content:
            detected_page = 3
            confidence = "medium"
            evidence.append("Section indicator 'حصو ٽيون' suggests third section/page")

    # 4. Filename fallback as weak clue
    if not detected_page:
        fn_match = re.search(r'(?:page|p|img|doc)?[_-]?(\d+)', filename, re.IGNORECASE)
        if fn_match:
            detected_page = int(fn_match.group(1))
            confidence = "low"
            evidence.append(f"Weak filename number '{fn_match.group(0)}' inferred")
        else:
            confidence = "unconfirmed"
            evidence.append("No explicit sequence markers detected")

    return {
        "suggested_page_number": detected_page,
        "confidence": confidence,
        "evidence": "; ".join(evidence)
    }

def propose_batch_page_order(pages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Sorts pages by suggested page number while preserving original indices
    when signals are absent or ambiguous.
    """
    evaluated_pages = []
    for idx, page in enumerate(pages):
        text = page.get("text_hint", "")
        filename = page.get("original_filename", f"page_{idx+1}.jpg")
        analysis = detect_page_evidence(text, filename)
        
        evaluated_pages.append({
            "page_id": page.get("id", f"page-{idx}"),
            "original_filename": filename,
            "original_index": idx,
            "suggested_page_number": analysis["suggested_page_number"],
            "order_confidence": analysis["confidence"],
            "order_evidence": analysis["evidence"]
        })

    # Sort primarily by suggested_page_number (if available), fallback to original_index
    def sort_key(p):
        s_num = p["suggested_page_number"]
        return (0 if s_num is not None else 1, s_num if s_num is not None else p["original_index"])

    sorted_pages = sorted(evaluated_pages, key=sort_key)
    
    # Assign resulting 1-based sequence order
    for seq, page in enumerate(sorted_pages, start=1):
        page["proposed_sequence_order"] = seq

    return sorted_pages
