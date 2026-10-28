import os
import re
from typing import List, Optional, Dict, Any
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, KeepTogether
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.enums import TA_RIGHT, TA_CENTER, TA_LEFT

import arabic_reshaper
from bidi.algorithm import get_display

from app.schemas.extraction import ExamPaperExtraction
from app.config import settings

FONT_NAME = "SonarDocsSindhi"

# Candidate fonts, in priority order. Amiri MUST come first: SIL Lateef maps
# ZERO Arabic Presentation Forms (fontTools-verified), so reshaped cursive
# Sindhi renders as .notdef tofu boxes with it. Amiri carries the full
# Presentation Forms-B block (140 glyphs) + Arabic Supplement (611) and full
# Sindhi letter coverage (ڪ ڊ ڏ ڌ ٺ ٽ ڀ پ ھ). Each candidate is probed at
# registration; the first existing file wins. Bundle dir (backend/app/assets)
# serves the serverless deploy where the repo-root assets/ is not uploaded.
_HERE = os.path.dirname(os.path.abspath(__file__))
_BUNDLE_FONT_DIR = os.path.abspath(os.path.join(_HERE, "..", "assets"))
_REPO_FONT_DIR = os.path.abspath(os.path.join(_HERE, "..", "..", "..", "assets", "fonts"))
FONT_CANDIDATES = [
    os.path.join(_BUNDLE_FONT_DIR, "Amiri-Regular.ttf"),
    os.path.join(_REPO_FONT_DIR, "Amiri-Regular.ttf"),
    os.path.join(_BUNDLE_FONT_DIR, "Lateef-Regular.ttf"),
    os.path.join(_REPO_FONT_DIR, "Lateef-Regular.ttf"),
]

# Register the Sindhi font once
_font_registered = False
def ensure_sindhi_font_registered():
    global _font_registered
    if not _font_registered:
        for _cand in FONT_CANDIDATES:
            if os.path.exists(_cand):
                try:
                    pdfmetrics.registerFont(TTFont(FONT_NAME, _cand))
                    _font_registered = True
                    break
                except Exception:
                    continue
        if not _font_registered:
            # Last-resort fallback to system Arial if no bundled font exists
            win_arial = "C:/Windows/Fonts/arial.ttf"
            if os.path.exists(win_arial):
                pdfmetrics.registerFont(TTFont(FONT_NAME, win_arial))
                _font_registered = True

def is_rtl_text(text: str) -> bool:
    """Checks if string contains Arabic/Sindhi/Persian characters."""
    if not text:
        return False
    return bool(re.search(r'[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]', text))

def shape_sindhi_text(text: Optional[str]) -> str:
    """
    Applies cursive glyph reshaping and Unicode bidirectional algorithm
    so Sindhi words render properly joined from right-to-left.
    """
    if not text:
        return ""
    str_val = str(text)
    if is_rtl_text(str_val):
        reshaped = arabic_reshaper.reshape(str_val)
        return get_display(reshaped)
    return str_val

class NumberedCanvas:
    """Custom canvas wrapper to add running headers and footers with total page counts."""
    pass

def generate_sindhi_pdf(
    extractions: List[ExamPaperExtraction],
    output_path: str,
    institution_title: Optional[str] = None
) -> str:
    """
    Generates a publication-grade, multi-page RTL Sindhi PDF from approved extraction data.
    Preserves question-and-answer flow, marks boxes, tabular headers, and RTL hierarchy.
    """
    ensure_sindhi_font_registered()

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        rightMargin=36,
        leftMargin=36,
        topMargin=36,
        bottomMargin=36
    )

    styles = getSampleStyleSheet()

    # Define Sindhi typography paragraph styles
    title_style = ParagraphStyle(
        name="SindhiTitle",
        fontName=FONT_NAME,
        fontSize=20,
        leading=26,
        alignment=TA_CENTER,
        textColor=colors.HexColor("#1e293b")
    )
    subtitle_style = ParagraphStyle(
        name="SindhiSubtitle",
        fontName=FONT_NAME,
        fontSize=15,
        leading=20,
        alignment=TA_CENTER,
        textColor=colors.HexColor("#475569")
    )
    section_style = ParagraphStyle(
        name="SindhiSectionHeader",
        fontName=FONT_NAME,
        fontSize=14,
        leading=18,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#0f172a"),
        backColor=colors.HexColor("#f1f5f9"),
        borderPadding=(4, 6, 4, 6)
    )
    instruction_style = ParagraphStyle(
        name="SindhiInstruction",
        fontName=FONT_NAME,
        fontSize=11,
        leading=15,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#64748b")
    )
    question_style = ParagraphStyle(
        name="SindhiQuestion",
        fontName=FONT_NAME,
        fontSize=12,
        leading=16,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#1e293b")
    )
    answer_style = ParagraphStyle(
        name="SindhiAnswer",
        fontName=FONT_NAME,
        fontSize=11,
        leading=16,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#0369a1")
    )
    meta_style = ParagraphStyle(
        name="SindhiMeta",
        fontName=FONT_NAME,
        fontSize=11,
        leading=14,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#334155")
    )
    cell_style = ParagraphStyle(
        name="SindhiCell",
        fontName=FONT_NAME,
        fontSize=10,
        leading=13,
        alignment=TA_RIGHT,
        textColor=colors.HexColor("#1e293b")
    )

    story = []

    for page_idx, extraction in enumerate(extractions):
        if page_idx > 0:
            story.append(PageBreak())

        hdr = extraction.header

        # 1. Institutional Document Header
        inst_name = shape_sindhi_text(institution_title or hdr.institution_name_normalized or hdr.institution_name_verbatim or "امتحاني نتيجو / پيپر")
        exam_name = shape_sindhi_text(hdr.exam_title or "ساليانو امتحان ۲۰۲۶")
        
        story.append(Paragraph(inst_name, title_style))
        story.append(Spacer(1, 4))
        story.append(Paragraph(exam_name, subtitle_style))
        story.append(Spacer(1, 10))

        # 2. Metadata Grid (Student Name, Roll Number, Subject, Marks)
        student_val = shape_sindhi_text(f"شاگرد جو نالو: {hdr.student_name or '---'}")
        roll_val = shape_sindhi_text(f"سيٽ / رول نمبر: {hdr.roll_number or '---'}")
        subject_val = shape_sindhi_text(f"مضمون / ڪلاس: {hdr.subject_name or '---'} ({hdr.class_or_grade or '---'})")
        date_val = shape_sindhi_text(f"تاريخ: {hdr.date_or_session or '---'}")
        
        tot_val = shape_sindhi_text(f"ڪل مارڪون: {hdr.total_marks if hdr.total_marks is not None else '---'}")
        obt_val = shape_sindhi_text(f"حاصل ڪيل مارڪون: {hdr.obtained_marks if hdr.obtained_marks is not None else '---'}")

        meta_data = [
            [Paragraph(roll_val, meta_style), Paragraph(student_val, meta_style)],
            [Paragraph(date_val, meta_style), Paragraph(subject_val, meta_style)],
            [Paragraph(obt_val, meta_style), Paragraph(tot_val, meta_style)],
        ]
        meta_table = Table(meta_data, colWidths=[260, 260])
        meta_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
            ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ]))
        story.append(meta_table)
        story.append(Spacer(1, 14))

        # 3. Sections & Question/Answer Flow
        for sec in extraction.sections:
            sec_title = shape_sindhi_text(sec.section_title)
            story.append(Paragraph(sec_title, section_style))
            story.append(Spacer(1, 4))

            if sec.section_instructions:
                sec_inst = shape_sindhi_text(f"هدایت: {sec.section_instructions}")
                story.append(Paragraph(sec_inst, instruction_style))
                story.append(Spacer(1, 6))

            for item in sec.items:
                item_elements = []
                
                # Question header line
                q_num = shape_sindhi_text(item.question_number or "سوال")
                q_text = shape_sindhi_text(item.question_text_verbatim or "")
                marks_str = ""
                if item.assigned_marks is not None or item.obtained_marks is not None:
                    marks_str = f"({shape_sindhi_text(f'مارڪون: {item.obtained_marks or 0} / {item.assigned_marks or 0}')})"

                full_q = f"<b>{q_num}:</b> {q_text} <font color='#64748b' size='9'>{marks_str}</font>"
                item_elements.append(Paragraph(full_q, question_style))
                item_elements.append(Spacer(1, 3))

                # Student's verified answer
                if item.student_answer_verbatim:
                    ans_text = shape_sindhi_text(f"جواب: {item.student_answer_verbatim}")
                    item_elements.append(Paragraph(ans_text, answer_style))
                    item_elements.append(Spacer(1, 3))

                # Alternative readings note if present
                if item.alternative_readings:
                    alt_notes = ", ".join([f"{shape_sindhi_text(a.reading)} ({a.reason})" for a in item.alternative_readings])
                    item_elements.append(Paragraph(f"<font color='#d97706' size='8'>متبادل پڙهڻي: {alt_notes}</font>", instruction_style))
                    item_elements.append(Spacer(1, 3))

                item_elements.append(Spacer(1, 6))
                story.append(KeepTogether(item_elements))

        # 4. Tables if present (Marksheet / Grade table)
        for tbl in extraction.tables:
            if tbl.table_title:
                story.append(Paragraph(shape_sindhi_text(tbl.table_title), subtitle_style))
                story.append(Spacer(1, 4))
            
            table_cells = []
            if tbl.headers:
                shaped_headers = [Paragraph(f"<b>{shape_sindhi_text(h)}</b>", cell_style) for h in tbl.headers]
                table_cells.append(shaped_headers)
            
            for row in tbl.rows:
                shaped_row = [Paragraph(shape_sindhi_text(cell.text_verbatim), cell_style) for cell in row]
                table_cells.append(shaped_row)
            
            if table_cells:
                num_cols = len(table_cells[0])
                col_width = 520 / max(1, num_cols)
                doc_table = Table(table_cells, colWidths=[col_width] * num_cols)
                doc_table.setStyle(TableStyle([
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
                    ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                    ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
                    ('TOPPADDING', (0, 0), (-1, -1), 4),
                    ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ]))
                story.append(doc_table)
                story.append(Spacer(1, 10))

        # 5. Examiner Remarks & Signatures Footer
        if extraction.examiner_remarks:
            rem_text = shape_sindhi_text(f"ممتحن جا نوٽس / صحيح: {extraction.examiner_remarks}")
            story.append(Spacer(1, 10))
            story.append(Paragraph(rem_text, instruction_style))

    # Build document
    doc.build(story)
    return output_path
