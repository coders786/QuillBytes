"""THE TEMPLATE LIBRARY — the visual designs the new-document flow starts from.

User mandate (the strict UX flow, TWO STAGES): before the AI generates a
document, the UI first renders the DOCUMENT CATEGORIES (Application, Exam
Paper, Letter, ...) and, once a category is tapped, shows the 4 TEMPLATES
that belong ONLY to that category. A template is a VARIATION IN FORMATTING,
LAYOUT/ORDERING, TONE (casual vs formal) and USER ROLE (student vs employee)
— never a different category. The teacher taps one and its full HTML/CSS
becomes the base the author engine builds on. The library is SERVER-OWNED
(one source of truth): GET /api/compose/templates serves the catalog AND the
canonical category list, the thumbnails render the same HTML the document
will use, and every author call receives the picked template's complete HTML.

Every template is a SELF-CONTAINED A4 document: strict 210mm x 297mm sheets,
`@page { size: A4; margin: 0; }`, explicit page breaks — the preview and the
printout match 1:1. Placeholder content is real-shaped (the author engine
fills it from the teacher's answers) and honors the print-economy rules:
system font stacks, generous Naskh line-height for RTL, Eastern digits on
Sindhi/Urdu.
"""
from typing import Any, Dict, List, Optional, Tuple

CATALOG_VERSION = 4  # the unsolved question-only trio joined the exam shelf

# THE DOCUMENT CATEGORIES (STAGE 1 of the flow) — the canonical, ordered
# list the category grid renders. Each category owns EXACTLY 4 templates
# (STAGE 2); a category pick must never surface another category's designs.
CATEGORIES: List[Dict[str, str]] = [
    {
        "id": "application",
        "label": "Application",
        "blurb": "Leave, resign, request — principal ya HR office ke liye",
    },
    {
        "id": "exam",
        "label": "Exam Paper",
        "blurb": "Class tests aur term exams — marks aur sections ke sath",
    },
    {
        "id": "letter",
        "label": "Letter",
        "blurb": "School ki official letters, letterhead par",
    },
    {
        "id": "worksheet",
        "label": "Worksheet",
        "blurb": "Practice sheets, fill-in-the-blanks aur activities",
    },
    {
        "id": "notice",
        "label": "Notice",
        "blurb": "Parents, staff ya notice board ke liye announcements",
    },
    {
        "id": "certificate",
        "label": "Certificate",
        "blurb": "Appreciation aur participation awards",
    },
    {
        "id": "cover",
        "label": "Cover Page",
        "blurb": "Project aur assignment cover sheets",
    },
    {
        "id": "invoice",
        "label": "Invoice / Bill",
        "blurb": "Fee bills, receipts aur payment records",
    },
    {
        "id": "general",
        "label": "Other / General",
        "blurb": "Koi bhi aur A4 document — clean starting points",
    },
]


def categories() -> List[Dict[str, str]]:
    """The ordered category list (Stage 1 of the guided flow)."""
    return [dict(c) for c in CATEGORIES]


def _page_css(accent: str, bg: str, font: str, extra: str = "") -> str:
    """The shared A4 sheet skeleton every template embeds."""
    return f"""
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    @page {{ size: A4; margin: 0; }}
    body {{ background: #fff; font-family: {font}; color: #1a1a1a; }}
    .page {{
      width: 210mm; min-height: 297mm; page-break-after: always;
      position: relative; overflow: hidden;
    }}
    .page:last-child {{ page-break-after: auto; }}
    .accent {{ color: {accent}; }}
    {extra}
"""


_TEMPLATE_DEFS: List[Dict[str, str]] = []


def _register(tid: str, name: str, category: str, description: str, accent: str, html: str) -> None:
    _TEMPLATE_DEFS.append({
        "id": tid,
        "name": name,
        "category": category,
        "description": description,
        "accent": accent,
        "html": html.strip(),
    })


# ---------------------------------------------------------------------------
# 0 — THE CANONICAL EXAM TEMPLATE (#48, user mandate: "every paper should
#     follow this template whether it's urdu or english or sindhi, do some
#     changes like L2R and number changes. add this our exam template")
#
#     THE SOLVED-PAPER DESIGN, transcribed from the teacher's own Sindh-board
#     solved paper (Class 10 Sindhi, 2024-25): the ۷۸۶ crown, the bold school
#     line, the exam line with the session, the class/paper/marks meta line,
#     the strong rule, centered section heads, bold question heads with the
#     marks, the small translation line under each, indented option rows with
#     the ✓ on the correct one, THE GRAY ANSWER BOX (bordered, filled), and
#     the school | page footer at every sheet's foot. One skeleton, three
#     variants: Sindhi (RTL, Eastern ۱۲۳), Urdu (RTL, Eastern), English
#     (LTR, Western 123) — the SAME design, direction and numerals adapted.
#     They lead the catalog AND the exam shelf, and the author engine seeds
#     them for any exam ask that arrives without a pick (the exam net).
# ---------------------------------------------------------------------------
_SOLVED_FONTS_RTL = (
    '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
    '<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&'
    'family=Noto+Naskh+Arabic:wght@400;700&display=swap" rel="stylesheet">\n'
)

_SOLVED_CSS_RTL = """
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 0; }
    body { background: #fff; font-family: 'Noto Naskh Arabic', 'Amiri',
           'Jameel Noori Nastaleeq', serif; color: #141414; }
    .page { width: 210mm; min-height: 297mm; page-break-after: always;
            position: relative; overflow: hidden; padding: 11mm 14mm 15mm; }
    .page:last-child { page-break-after: auto; }
    .p-bism { font-size: 11pt; text-align: center; }
    .p-school { font-size: 15.5pt; font-weight: 700; text-align: center; line-height: 1.5; }
    .p-exam { font-size: 11.5pt; font-weight: 700; text-align: center; margin-top: 1.6mm; }
    .p-meta { font-size: 10.8pt; text-align: center; margin-top: 1.2mm; }
    .p-rule { margin-top: 2.8mm; border-top: 1.7pt solid #141414; }
    .p-section { font-size: 13pt; font-weight: 700; text-align: center;
                 margin: 5mm 0 2.4mm; line-height: 1.6; }
    .p-qhead { font-size: 12.4pt; font-weight: 700; text-align: center; line-height: 1.75; }
    .p-tr { font-size: 9.6pt; color: #333; text-align: center;
            margin: 0.6mm 0 1.6mm; line-height: 1.65; }
    .p-item { font-size: 12.2pt; line-height: 1.95; margin: 2.4mm 0 1mm; }
    .p-sub { font-size: 10.1pt; color: #333; margin: 0.4mm 0 1.4mm; line-height: 1.7; }
    .p-opt { font-size: 12.2pt; line-height: 1.8; padding-inline-start: 7mm; margin: 0.7mm 0; }
    .p-tick { font-weight: 700; }
    .p-ans { border: 1.4pt solid #141414; background: #f2f2f2; padding: 2.6mm 4mm;
             margin: 2.8mm 0; font-size: 11.8pt; line-height: 1.85; }
    .p-ans .p-sub { margin-top: 1mm; }
    .p-footer { position: absolute; bottom: 5.5mm; left: 14mm; right: 14mm;
                text-align: center; font-size: 9.6pt; color: #222; }
"""

_SOLVED_CSS_EN = _SOLVED_CSS_RTL.replace(
    "font-family: 'Noto Naskh Arabic', 'Amiri',\n           'Jameel Noori Nastaleeq', serif;",
    "font-family: Georgia, 'Times New Roman', serif;"
).replace("padding-inline-start: 7mm;", "padding-left: 7mm;")


def _solved_paper_html(variant: str) -> str:
    """The canonical solved-paper A4 skeleton, one per language variant.
    `sd` = Sindhi RTL + Eastern digits, `ur` = Urdu RTL + Eastern digits,
    `en` = English LTR + Western digits. The sample content is real-shaped
    (the author fills it from the teacher's ask; the design is untouchable)."""
    if variant == "en":
        head = (
            '<!DOCTYPE html>\n<html lang="en" dir="ltr"><head><meta charset="utf-8">'
            '<title>Solved Examination Paper</title><style>' + _SOLVED_CSS_EN +
            '</style></head><body>\n<div class="page">\n'
            '  <div class="p-school">[School Name]</div>\n'
            '  <div class="p-exam">[Half-Yearly Examination, Session 2026] &mdash; (Solved)</div>\n'
            '  <div class="p-meta">Class: [Ten] &nbsp;&nbsp; Paper: [English] &nbsp;&nbsp; Total Marks: [75]</div>\n'
            '  <div class="p-rule"></div>\n\n'
            '  <div class="p-section">Section A: Multiple Choice Questions (Solved)</div>\n'
            '  <div class="p-qhead">Question 1: Choose the correct answer for each of the following. (15 Marks)</div>\n\n'
            '  <div class="p-item">1. The Holy Prophet (PBUH) delivered the Farewell Sermon at ............ .</div>\n'
            '  <div class="p-opt">(a) Makkah</div>\n'
            '  <div class="p-opt">(b) Arafat <span class="p-tick">&#10003;</span></div>\n'
            '  <div class="p-opt">(c) Madinah</div>\n'
            '  <div class="p-ans"><b>Correct Answer:</b> (b) Arafat &mdash; the Farewell Hajj sermon was delivered in the valley of Arafat.</div>\n\n'
            '  <div class="p-item">2. A believer is honourable, but ............ is humble.</div>\n'
            '  <div class="p-opt">(a) the sinner <span class="p-tick">&#10003;</span></div>\n'
            '  <div class="p-opt">(b) the wealthy</div>\n'
            '  <div class="p-ans"><b>Correct Answer:</b> (a) the sinner &mdash; honour belongs to faith, humility belongs to sin.</div>\n\n'
            '  <div class="p-section">Section B: Short Answer Questions (Solved)</div>\n'
            '  <div class="p-qhead">Question 2: Answer any five of the following. (10 Marks)</div>\n\n'
            '  <div class="p-item">1. Where was Salman al-Farsi from?</div>\n'
            '  <div class="p-ans"><b>Answer:</b> He was from a village near Isfahan in Persia, and later reached Madinah where he accepted Islam.</div>\n\n'
            '  <!-- THE EXAM DESIGN: repeat <div class="page"> for every extra\n'
            '       sheet, keep every class and the footer, fill the [brackets]\n'
            '       with the real paper. -->\n'
            '  <div class="p-footer">[School Name] | Page 1 of 1</div>\n'
            '</div>\n</body></html>'
        )
        return head
    if variant == "ur":
        return (
            '<!DOCTYPE html>\n<html lang="ur" dir="rtl"><head><meta charset="utf-8">'
            '<title>حل شدہ پرچہ</title>' + _SOLVED_FONTS_RTL + '<style>' + _SOLVED_CSS_RTL +
            '</style></head><body>\n<div class="page">\n'
            '  <div class="p-bism">۷۸۶</div>\n'
            '  <div class="p-school">[اسکول کا نام]</div>\n'
            '  <div class="p-exam">ششماہی امتحان، سال [۲۰۲۶ء] — حل شدہ (Solved)</div>\n'
            '  <div class="p-meta">جماعت: [دہم] &nbsp;&nbsp; پرچہ: [اردو] &nbsp;&nbsp; کل مارکس: [۷۵]</div>\n'
            '  <div class="p-rule"></div>\n\n'
            '  <div class="p-section">حصہ الف: متعدد انتخابی سوالات (حل شدہ)</div>\n'
            '  <div class="p-qhead">سوال ۱: نیچے دیے گئے سوالات میں سے ہر ایک کا صحیح جواب منتخب کریں۔ (۱۵ مارکس)</div>\n\n'
            '  <div class="p-item">۱. آپ صلی اللہ علیہ وسلم نے عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔</div>\n'
            '  <div class="p-opt">(الف) اونٹ بیل</div>\n'
            '  <div class="p-opt">(ب) اونٹنی <span class="p-tick">✓</span></div>\n'
            '  <div class="p-opt">(ج) گھوڑا</div>\n'
            '  <div class="p-ans"><b>درست جواب:</b> اونٹنی — آپ صلی اللہ علیہ وسلم اونٹنی پر سوار ہو کر خطبہ دیا۔</div>\n\n'
            '  <div class="p-section">حصہ ب: مختصر جوابی سوالات (حل شدہ)</div>\n'
            '  <div class="p-qhead">سوال ۲: نیچے دیے گئے میں سے کسی بھی پانچ سوالات کے جوابات لکھیں۔ (۱۰ مارکس)</div>\n\n'
            '  <div class="p-item">۱. حضرت سلمان فارسی رضی اللہ عنہ کہاں کے رہنے والے تھے؟</div>\n'
            '  <div class="p-ans"><b>جواب:</b> آپ ایران کے شہر اصفہان کے ایک گاؤں میں پیدا ہوئے اور آخر میں مدینہ پہنچ کر اسلام قبول کیا۔</div>\n\n'
            '  <!-- THE EXAM DESIGN: repeat <div class="page"> for every extra\n'
            '       sheet, keep every class and the footer, fill the [brackets]\n'
            '       with the real paper. -->\n'
            '  <div class="p-footer">[اسکول کا نام] | صفحہ 1 از 1</div>\n'
            '</div>\n</body></html>'
        )
    return (
        '<!DOCTYPE html>\n<html lang="sd" dir="rtl"><head><meta charset="utf-8">'
        '<title>حل ٿيل پرچو</title>' + _SOLVED_FONTS_RTL + '<style>' + _SOLVED_CSS_RTL +
        '</style></head><body>\n<div class="page">\n'
        '  <div class="p-bism">۷۸۶</div>\n'
        '  <div class="p-school">[اسڪول جو نالو]</div>\n'
        '  <div class="p-exam">ششماہي امتحان، سال [۲۰۲۶ع] — حل (Solved)</div>\n'
        '  <div class="p-meta">ڪلاس: [ڏهن] &nbsp;&nbsp; پرچو: [سنڌي] &nbsp;&nbsp; ڪل مارڪون: [۷۵]</div>\n'
        '  <div class="p-rule"></div>\n\n'
        '  <div class="p-section">حصو الف: گھڻ چونڊائتا سوال (مثال جواب)</div>\n'
        '  <div class="p-qhead">سوال ۱: هيٺ ڏنل سوالن مان هر هڪ جو صحيح جواب چونڊيو. (۱۵ مارڪون)</div>\n'
        '  <div class="p-tr">نیچے دیے گئے سوالات میں سے ہر ایک کا صحیح جواب منتخب کریں۔ (15 نمبر)</div>\n\n'
        '  <div class="p-item">۱. پاڻ سڳورن ﷺ عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنو.</div>\n'
        '  <div class="p-sub">اردو: آپ صلی اللہ علیہ وسلم عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔</div>\n'
        '  <div class="p-opt">(الف) اونٽڻ</div>\n'
        '  <div class="p-opt">(ب) ڏاچي <span class="p-tick">✓</span></div>\n'
        '  <div class="p-opt">(ج) گهوڙي</div>\n'
        '  <div class="p-ans"><b>صحيح جواب:</b> ڏاچي — پاڻ سڳورن ﷺ ڏاچي تي چڙهي خطبو ڏنو.'
        '<div class="p-sub">اردو: صحیح جواب: اونٹنی — آپ ﷺ اونٹنی پر سوار ہو کر خطبہ دیا۔</div></div>\n\n'
        '  <div class="p-section">حصو ب: مختصر جواب جا سوال (مثال جواب)</div>\n'
        '  <div class="p-qhead">سوال ۲: هيٺين مان ڪن به پنجن سوالن جا جواب لکو. (۱۰ مارڪون)</div>\n\n'
        '  <div class="p-item">۱. حضرت سلمان فارسي رضه ڪٿي جو رهاڪو هو؟</div>\n'
        '  <div class="p-ans"><b>جواب:</b> حضرت سلمان فارسي رضه ايران جي شهر اصفهان جي هڪ ڳوٺ ۾ ڄائو ۽ آخر ۾ مديني پهچي اسلام قبول ڪيائون.</div>\n\n'
        '  <!-- THE EXAM DESIGN: repeat <div class="page"> for every extra\n'
        '       sheet, keep every class and the footer, fill the [brackets]\n'
        '       with the real paper. -->\n'
        '  <div class="p-footer">[اسڪول جو نالو] | صفحو 1 از 1</div>\n'
        '</div>\n</body></html>'
    )


_register(
    "tpl_exam_solved_sd",
    "Solved Paper — Sindhi",
    "exam",
    "Asli board-style SOLVED paper: ۷۸۶ crown, school head, section/question heads, ✓ options, gray answer boxes, page footer. Har paper ka default design.",
    "#3f3f46",
    _solved_paper_html("sd"),
)
_register(
    "tpl_exam_solved_ur",
    "Solved Paper — Urdu",
    "exam",
    "Wahi solved-paper design Urdu mein: RTL, Eastern digits, school head, answer boxes — Urdu medium papers ka default.",
    "#3f3f46",
    _solved_paper_html("ur"),
)
_register(
    "tpl_exam_solved_en",
    "Solved Paper — English",
    "exam",
    "The same solved-paper design in English: LTR, Western digits, sections, ✓ options, gray answer boxes — English medium papers ka default.",
    "#3f3f46",
    _solved_paper_html("en"),
)


# ---------------------------------------------------------------------------
# 0b — THE UNSOLVED QUESTION-ONLY PAPER (user mandate, 2026-11-27:
#      "add unsolved paper question only without answer line templates")
#
#      THE BOARD-PRINTED QUESTION PAPER: the same exam head (school, exam
#      line, class/paper/marks/time meta, the strong rule), centered section
#      heads, questions with their option lists — and NOTHING ELSE. No ✓
#      ticks, no gray answer boxes, no ruled answer lines, no writing
#      space: the way an unsolved board paper is actually printed, where
#      students answer on their own sheet. The sectioned paper engine
#      (paper_author.answer_lines=False) renders the SAME shape for real
#      content; these shelf templates are the teacher-pickable designs.
#      Three variants: Sindhi / Urdu / English, mirroring the solved trio.
# ---------------------------------------------------------------------------

def _unsolved_paper_html(variant: str) -> str:
    """The board-style UNSOLVED question-only A4 skeleton, one per
    language. Real-shaped placeholders; the author engine fills them."""
    if variant == "en":
        return (
            '<!DOCTYPE html>\n<html lang="en" dir="ltr"><head><meta charset="utf-8">'
            '<title>Unsolved Examination Paper — Questions Only</title><style>' + _SOLVED_CSS_EN +
            '</style></head><body>\n<div class="page">\n'
            '  <div class="p-school">[School Name]</div>\n'
            '  <div class="p-exam">[Half-Yearly Examination, Session 2026]</div>\n'
            '  <div class="p-meta">Class: [Ten] &nbsp;&nbsp; Paper: [English] &nbsp;&nbsp; Total Marks: [75] &nbsp;&nbsp; Time: [3 Hours]</div>\n'
            '  <div class="p-rule"></div>\n\n'
            '  <div class="p-section">Section A: Multiple Choice Questions</div>\n'
            '  <div class="p-qhead">Question 1: Choose the correct answer for each of the following. (15 Marks)</div>\n\n'
            '  <div class="p-item">1. The Holy Prophet (PBUH) delivered the Farewell Sermon at ............ .</div>\n'
            '  <div class="p-opt">(a) Makkah</div>\n'
            '  <div class="p-opt">(b) Arafat</div>\n'
            '  <div class="p-opt">(c) Madinah</div>\n'
            '  <div class="p-opt">(d) Taif</div>\n\n'
            '  <div class="p-item">2. A believer is honourable, but ............ is humble.</div>\n'
            '  <div class="p-opt">(a) the sinner</div>\n'
            '  <div class="p-opt">(b) the wealthy</div>\n\n'
            '  <div class="p-section">Section B: Short Answer Questions</div>\n'
            '  <div class="p-qhead">Question 2: Answer any five of the following. (10 Marks)</div>\n\n'
            '  <div class="p-item">1. Where was Salman al-Farsi from?</div>\n'
            '  <div class="p-item">2. Name the first mosque built in Islam.</div>\n\n'
            '  <!-- THE UNSOLVED EXAM DESIGN: questions and options ONLY — never\n'
            '       add answer boxes, ticks or ruled lines. Repeat <div class="page">\n'
            '       for every extra sheet; fill the [brackets] with the real paper. -->\n'
            '  <div class="p-footer">[School Name] | Page 1 of 1</div>\n'
            '</div>\n</body></html>'
        )
    if variant == "ur":
        return (
            '<!DOCTYPE html>\n<html lang="ur" dir="rtl"><head><meta charset="utf-8">'
            '<title>غیر حل شدہ پرچہ — صرف سوالات</title>' + _SOLVED_FONTS_RTL + '<style>' + _SOLVED_CSS_RTL +
            '</style></head><body>\n<div class="page">\n'
            '  <div class="p-bism">۷۸۶</div>\n'
            '  <div class="p-school">[اسکول کا نام]</div>\n'
            '  <div class="p-exam">ششماہی امتحان، سال [۲۰۲۶ء]</div>\n'
            '  <div class="p-meta">جماعت: [دہم] &nbsp;&nbsp; پرچہ: [اردو] &nbsp;&nbsp; کل مارکس: [۷۵] &nbsp;&nbsp; وقت: [۳ گھنٹے]</div>\n'
            '  <div class="p-rule"></div>\n\n'
            '  <div class="p-section">حصہ الف: متعدد انتخابی سوالات</div>\n'
            '  <div class="p-qhead">سوال ۱: نیچے دیے گئے سوالات میں سے ہر ایک کا صحیح جواب منتخب کریں۔ (۱۵ مارکس)</div>\n\n'
            '  <div class="p-item">۱. آپ صلی اللہ علیہ وسلم نے عرفات کے میدان میں ............ پر سوار ہو کر خطبہ دیا۔</div>\n'
            '  <div class="p-opt">(الف) اونٹ بیل</div>\n'
            '  <div class="p-opt">(ب) اونٹنی</div>\n'
            '  <div class="p-opt">(ج) گھوڑا</div>\n'
            '  <div class="p-opt">(د) خچر</div>\n\n'
            '  <div class="p-section">حصہ ب: مختصر جوابی سوالات</div>\n'
            '  <div class="p-qhead">سوال ۲: نیچے دیے گئے میں سے کسی بھی پانچ سوالات کے جوابات لکھیں۔ (۱۰ مارکس)</div>\n\n'
            '  <div class="p-item">۱. حضرت سلمان فارسی رضی اللہ عنہ کہاں کے رہنے والے تھے؟</div>\n'
            '  <div class="p-item">۲. اسلام کی پہلی مسجد کا نام لکھیں۔</div>\n\n'
            '  <!-- THE UNSOLVED EXAM DESIGN: sirf sawal aur options — kabhi bhi\n'
            '       jawab ka box, tick ya ruled lines na jodein. Har extra sheet ke\n'
            '       liye <div class="page"> dohrayein; [brackets] bharein. -->\n'
            '  <div class="p-footer">[اسکول کا نام] | صفحہ 1 از 1</div>\n'
            '</div>\n</body></html>'
        )
    return (
        '<!DOCTYPE html>\n<html lang="sd" dir="rtl"><head><meta charset="utf-8">'
        '<title>غير حل ٿيل پرچو — رڳو سوال</title>' + _SOLVED_FONTS_RTL + '<style>' + _SOLVED_CSS_RTL +
        '</style></head><body>\n<div class="page">\n'
        '  <div class="p-bism">۷۸۶</div>\n'
        '  <div class="p-school">[اسڪول جو نالو]</div>\n'
        '  <div class="p-exam">ششماہي امتحان، سال [۲۰۲۶ع]</div>\n'
        '  <div class="p-meta">ڪلاس: [ڏهن] &nbsp;&nbsp; پرچو: [سنڌي] &nbsp;&nbsp; ڪل مارڪون: [۷۵] &nbsp;&nbsp; وقت: [۳ ڪلاڪ]</div>\n'
        '  <div class="p-rule"></div>\n\n'
        '  <div class="p-section">حصو الف: گھڻ چونڊائتا سوال</div>\n'
        '  <div class="p-qhead">سوال ۱: هيٺ ڏنل سوالن مان هر هڪ جو صحيح جواب چونڊيو. (۱۵ مارڪون)</div>\n\n'
        '  <div class="p-item">۱. پاڻ سڳورن ﷺ عرفات جي ميدان ۾ ............ تي چڙهي خطبو ڏنو.</div>\n'
        '  <div class="p-opt">(الف) اونٽڻ</div>\n'
        '  <div class="p-opt">(ب) ڏاچي</div>\n'
        '  <div class="p-opt">(ج) گهوڙي</div>\n'
        '  <div class="p-opt">(د) کچي</div>\n\n'
        '  <div class="p-section">حصو ب: مختصر جواب جا سوال</div>\n'
        '  <div class="p-qhead">سوال ۲: هيٺين مان ڪن به پنجن سوالن جا جواب لکو. (۱۰ مارڪون)</div>\n\n'
        '  <div class="p-item">۱. حضرت سلمان فارسي رضه ڪٿي جو رهاڪو هو؟</div>\n'
        '  <div class="p-item">۲. اسلام جي پهرين مسجد جو نالو لکو.</div>\n\n'
        '  <!-- THE UNSOLVED EXAM DESIGN: رڳو سوال ۽ چوڻيون — جواب بڪس، ٽڪ\n'
        '       يا لڪيرون ڪڏهن به نه وجهو. هر extra sheet لاءِ <div class="page">\n'
        '       ڏهرايو؛ [brackets] ڀريو. -->\n'
        '  <div class="p-footer">[اسڪول جو نالو] | صفحو 1 از 1</div>\n'
        '</div>\n</body></html>'
    )


_register(
    "tpl_exam_unsolved_sd",
    "Unsolved Paper — Sindhi",
    "exam",
    "Board-style UNSOLVED paper: sirf sawal — questions aur options, na jawab box, na ruled lines. Students apni copy par likhte hain.",
    "#3f3f46",
    _unsolved_paper_html("sd"),
)
_register(
    "tpl_exam_unsolved_ur",
    "Unsolved Paper — Urdu",
    "exam",
    "Board-style unsolved paper Urdu mein: sirf sawalat aur options — na jawab box, na answer lines. Talaba apni copy par likhte hain.",
    "#3f3f46",
    _unsolved_paper_html("ur"),
)
_register(
    "tpl_exam_unsolved_en",
    "Unsolved Paper — English",
    "exam",
    "The board-style unsolved paper in English: questions and options only — no answer boxes, no ruled lines. Students answer on their own sheets.",
    "#3f3f46",
    _unsolved_paper_html("en"),
)


# ---------------------------------------------------------------------------
# 1 — COVER PAGE (school project cover)
# ---------------------------------------------------------------------------
_register(
    "tpl_cover_classic",
    "Cover Page — Classic",
    "cover",
    "School project ka formal cover: frame wala, center mein, submitted-by / submitted-to blocks.",
    "#0f766e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>School Project Cover</title><style>
""" + _page_css(
    "#0f766e", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 16mm; display: flex; }
    .frame { border: 2.5pt solid #0f766e; outline: 1pt solid #0f766e; outline-offset: 2.5mm;
             flex: 1; padding: 14mm 12mm; display: flex; flex-direction: column;
             align-items: center; text-align: center; justify-content: space-between; }
    .school { font-size: 15pt; letter-spacing: 0.6mm; text-transform: uppercase; color: #0f766e; font-weight: bold; }
    .school-sub { font-size: 9.5pt; color: #555; margin-top: 1.5mm; }
    .kicker { font-size: 10pt; letter-spacing: 1.4mm; text-transform: uppercase; color: #666; }
    h1.title { font-size: 26pt; line-height: 1.25; margin: 4mm 0 2mm; }
    .rule { width: 42mm; height: 0.8mm; background: #0f766e; margin: 3mm auto 0; }
    .meta { width: 82%; font-size: 11.5pt; }
    .meta-row { display: flex; justify-content: space-between; border-bottom: 0.4pt dotted #999;
                padding: 2.6mm 1mm; }
    .meta-row .k { color: #555; }
    .meta-row .v { font-weight: bold; }
    .foot { font-size: 9.5pt; color: #666; }
""") + """
</style></head><body>
<div class="page"><div class="frame">
  <div>
    <div class="school">[School Name]</div>
    <div class="school-sub">[Town / City] &middot; [Contact line]</div>
  </div>
  <div>
    <div class="kicker">A Project Report</div>
    <h1 class="title">[Project Title Goes Here]</h1>
    <div class="rule"></div>
  </div>
  <div class="meta">
    <div class="meta-row"><span class="k">Subject</span><span class="v">[Subject]</span></div>
    <div class="meta-row"><span class="k">Submitted by</span><span class="v">[Student Name]</span></div>
    <div class="meta-row"><span class="k">Class / Section</span><span class="v">[Class]</span></div>
    <div class="meta-row"><span class="k">Roll No.</span><span class="v">[Roll No.]</span></div>
    <div class="meta-row"><span class="k">Submitted to</span><span class="v">[Teacher Name]</span></div>
  </div>
  <div class="foot">[Session / Year]</div>
</div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 2 — EXAM PAPER (the classic board-style sheet)
# ---------------------------------------------------------------------------
_register(
    "tpl_exam_standard",
    "Exam Paper — Standard",
    "exam",
    "Sirf question paper — board-style: header block, sections, numbered questions marks ke sath.",
    "#7c2d12",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Examination Paper</title><style>
""" + _page_css(
    "#7c2d12", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 13mm 15mm; }
    .head { text-align: center; border-bottom: 1.6pt solid #222; padding-bottom: 3mm; }
    .school { font-size: 16pt; font-weight: bold; letter-spacing: 0.3mm; }
    .exam-title { font-size: 11.5pt; margin-top: 1.4mm; }
    .head-meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 2.6mm; }
    .strip { display: flex; justify-content: space-between; border: 0.8pt solid #222;
             padding: 2mm 3mm; font-size: 10.5pt; margin-top: 3mm; }
    .section { margin-top: 5.5mm; }
    .sec-title { font-size: 12pt; font-weight: bold; background: #f3e8e2; color: #7c2d12;
                 padding: 1.6mm 3mm; border-left: 1.6mm solid #7c2d12; }
    .sec-note { font-size: 9.5pt; color: #555; margin: 1.4mm 0 2.4mm; font-style: italic; }
    .q { display: flex; gap: 2.6mm; margin-bottom: 3.1mm; font-size: 11pt; line-height: 1.55; }
    .q .no { min-width: 7.5mm; font-weight: bold; }
    .q .body { flex: 1; }
    .q .marks { min-width: 12mm; text-align: right; color: #444; }
    .opts { margin-top: 1mm; display: flex; flex-wrap: wrap; gap: 0 6mm; }
    .opts span { white-space: nowrap; }
    .ansline { border-bottom: 0.5pt dotted #888; height: 7mm; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="school">[School Name]</div>
    <div class="exam-title">[Annual Examination 2026 &mdash; Subject]</div>
    <div class="head-meta"><span>Class: [Class]</span><span>Time: [2 Hours]</span></div>
  </div>
  <div class="strip"><span>Total Marks: [75]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="section">
    <div class="sec-title">Section A &mdash; Multiple Choice Questions</div>
    <div class="sec-note">Attempt all questions. Each carries [1] mark.</div>
    <div class="q"><span class="no">1.</span>
      <div class="body">[Question text goes here?]
        <div class="opts"><span>a) [opt]</span><span>b) [opt]</span><span>c) [opt]</span><span>d) [opt]</span></div>
      </div><span class="marks">[1]</span></div>
    <div class="q"><span class="no">2.</span>
      <div class="body">[Question text goes here?]</div><span class="marks">[1]</span></div>
  </div>
  <div class="section">
    <div class="sec-title">Section B &mdash; Short Answer Questions</div>
    <div class="sec-note">Attempt any [four] questions.</div>
    <div class="q"><span class="no">3.</span>
      <div class="body">[Question text goes here?]
        <div class="ansline"></div><div class="ansline"></div>
      </div><span class="marks">[4]</span></div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_exam_answerlines",
    "Q Paper + Answer Lines",
    "exam",
    "Sirf question paper, har question ke neeche ruled answer lines — primary class ka design.",
    "#155e75",
    """<!DOCTYPE html>
<html lang=\"en\"><head><meta charset=\"utf-8\"><title>Examination Paper</title><style>
""" + _page_css(
    "#155e75", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 13mm 15mm; }
    .head { text-align: center; border-bottom: 1.6pt solid #155e75; padding-bottom: 3mm; }
    .school { font-size: 15pt; font-weight: bold; letter-spacing: 0.3mm; }
    .exam-title { font-size: 11.5pt; margin-top: 1.4mm; }
    .head-meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 2.6mm; }
    .strip { display: flex; justify-content: space-between; border: 0.8pt solid #155e75;
             padding: 2mm 3mm; font-size: 10.5pt; margin-top: 3mm; }
    .section { margin-top: 5mm; }
    .sec-title { font-size: 11.5pt; font-weight: bold; background: #e0f2f7; color: #155e75;
                 padding: 1.6mm 3mm; border-left: 1.6mm solid #155e75; }
    .sec-note { font-size: 9.5pt; color: #555; margin: 1.4mm 0 2.4mm; font-style: italic; }
    .q { margin-bottom: 3.4mm; font-size: 11pt; line-height: 1.55; }
    .q .top { display: flex; gap: 2.6mm; }
    .q .no { min-width: 7.5mm; font-weight: bold; }
    .q .body { flex: 1; }
    .q .marks { min-width: 12mm; text-align: right; color: #444; }
    .opts { margin-top: 1mm; display: flex; flex-wrap: wrap; gap: 0 6mm; }
    .opts span { white-space: nowrap; }
    .ansline { border-bottom: 0.5pt dotted #666; height: 8.5mm; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="school">[School Name]</div>
    <div class="exam-title">[First Term Examination 2026 &mdash; Subject]</div>
    <div class="head-meta"><span>Class: [Class]</span><span>Time: [1 Hour]</span></div>
  </div>
  <div class="strip"><span>Total Marks: [25]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="section">
    <div class="sec-title">Section A &mdash; Multiple Choice Questions</div>
    <div class="sec-note">Tick (&#10003;) the right answer. Each carries [1] mark.</div>
    <div class="q"><div class="top"><span class="no">1.</span>
      <div class="body">[Question text goes here?]
        <div class="opts"><span>a) [opt]</span><span>b) [opt]</span><span>c) [opt]</span><span>d) [opt]</span></div>
      </div><span class="marks">[1]</span></div></div>
    <div class="q"><div class="top"><span class="no">2.</span>
      <div class="body">[Question text goes here?]</div><span class="marks">[1]</span></div></div>
  </div>
  <div class="section">
    <div class="sec-title">Section B &mdash; Short Questions</div>
    <div class="sec-note">Write your answers on the lines.</div>
    <div class="q"><div class="top"><span class="no">3.</span>
      <div class="body">[Question text goes here?]</div><span class="marks">[2]</span></div>
      <div class="ansline"></div><div class="ansline"></div></div>
    <div class="q"><div class="top"><span class="no">4.</span>
      <div class="body">[Question text goes here?]</div><span class="marks">[3]</span></div>
      <div class="ansline"></div><div class="ansline"></div><div class="ansline"></div></div>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 3 — WORKSHEET (friendly primary style)
# ---------------------------------------------------------------------------
_register(
    "tpl_worksheet_friendly",
    "Worksheet — Friendly",
    "worksheet",
    "Primary class ki pyari worksheet: rounded card, name/date line, dotted answers.",
    "#b45309",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Class Worksheet</title><style>
""" + _page_css(
    "#b45309", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 12mm 14mm; }
    .card { border: 1.4pt solid #b45309; border-radius: 5mm; padding: 8mm 9mm; min-height: 268mm; }
    .top { display: flex; justify-content: space-between; align-items: flex-end;
           border-bottom: 1pt dashed #b45309; padding-bottom: 3mm; }
    .title { font-size: 17pt; font-weight: bold; color: #b45309; }
    .sub { font-size: 10pt; color: #666; margin-top: 1mm; }
    .namebar { display: flex; gap: 8mm; margin-top: 4mm; font-size: 11pt; }
    .namebar .fill { flex: 1; border-bottom: 0.6pt dotted #999; }
    .sec { margin-top: 5.5mm; }
    .sec-h { font-size: 12pt; font-weight: bold; color: #b45309;
             background: #fdf3e3; border-radius: 2.5mm; padding: 1.8mm 3.5mm; }
    .q { font-size: 11pt; margin: 3.4mm 0; line-height: 1.6; }
    .q .no { display: inline-block; min-width: 6.5mm; color: #b45309; font-weight: bold; }
    .dot { border-bottom: 0.7pt dotted #aaa; display: inline-block; min-width: 60mm; }
    .box { border: 0.8pt solid #bbb; border-radius: 2mm; height: 16mm; margin-top: 1.5mm; }
    .opts { display: flex; gap: 7mm; margin-top: 1.2mm; flex-wrap: wrap; }
    .opts span::before { content: '\\25CB\\00a0'; color: #b45309; }
    .foot { margin-top: 6mm; font-size: 9pt; color: #888; text-align: center; }
""") + """
</style></head><body>
<div class="page"><div class="card">
  <div class="top">
    <div><div class="title">[Worksheet Title]</div><div class="sub">[Subject] &middot; [Class]</div></div>
    <div class="sub">[School Name]</div>
  </div>
  <div class="namebar"><span>Name: <span class="fill">&nbsp;</span></span>
    <span>Date: <span class="fill">&nbsp;</span></span><span>Marks: [__]</span></div>
  <div class="sec">
    <div class="sec-h">Q1 &mdash; Fill in the blanks</div>
    <div class="q"><span class="no">a.</span> [Sentence with <span class="dot">&nbsp;</span> blank.]</div>
    <div class="q"><span class="no">b.</span> [Sentence with <span class="dot">&nbsp;</span> blank.]</div>
  </div>
  <div class="sec">
    <div class="sec-h">Q2 &mdash; Circle the correct answer</div>
    <div class="q"><span class="no">a.</span> [Question?]
      <div class="opts"><span>[opt 1]</span><span>[opt 2]</span><span>[opt 3]</span></div></div>
  </div>
  <div class="sec">
    <div class="sec-h">Q3 &mdash; Draw and label</div>
    <div class="box"></div>
  </div>
  <div class="foot">Great job! &middot; [Teacher's name]</div>
</div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 4 — OFFICIAL LETTER (letterhead)
# ---------------------------------------------------------------------------
_register(
    "tpl_letter_official",
    "Letter — Official",
    "letter",
    "School letterhead wala letter: ref/date row, subject, body, signature block.",
    "#334155",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Official Letter</title><style>
""" + _page_css(
    "#334155", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 14mm 17mm; }
    .lh { text-align: center; border-bottom: 2.2pt double #334155; padding-bottom: 4mm; }
    .lh .name { font-size: 16pt; font-weight: bold; letter-spacing: 0.4mm; }
    .lh .addr { font-size: 9.5pt; color: #555; margin-top: 1.2mm; line-height: 1.5; }
    .refrow { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 6mm; }
    .subject { margin-top: 6.5mm; font-size: 11.5pt; font-weight: bold;
               text-decoration: underline; text-underline-offset: 1.2mm; }
    .salute { margin-top: 5.5mm; font-size: 11.5pt; }
    .body p { font-size: 11.5pt; line-height: 1.85; margin-top: 3.2mm; text-align: justify; }
    .close { margin-top: 9mm; display: flex; justify-content: space-between; font-size: 11.5pt; }
    .sig { margin-top: 14mm; }
    .sig .line { border-top: 0.7pt solid #333; width: 52mm; padding-top: 1.4mm; font-size: 10.5pt; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="lh">
    <div class="name">[School Name]</div>
    <div class="addr">[Address line] &middot; Phone: [number] &middot; Email: [email]</div>
  </div>
  <div class="refrow"><span>Ref No: [___]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="subject">Subject: [Subject of the letter]</div>
  <div class="salute">[Dear Sir / Madam],</div>
  <div class="body">
    <p>[First paragraph &mdash; purpose of the letter, stated plainly.]</p>
    <p>[Second paragraph &mdash; the details, dates and names involved.]</p>
    <p>[Closing paragraph &mdash; the request and thanks.]</p>
  </div>
  <div class="close">
    <div>Yours obediently,<div class="sig"><div class="line">[Name &mdash; Designation]</div></div></div>
    <div class="sig"><div class="line">[Principal's stamp]</div></div>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 5 — APPLICATION (formal request)
# ---------------------------------------------------------------------------
_register(
    "tpl_application_formal",
    "Application — Formal",
    "application",
    "School ki classic application: To-block, subject, shareefana darkhwast, applicant line.",
    "#4d7c0f",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Application</title><style>
""" + _page_css(
    "#4d7c0f", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 16mm 18mm; }
    .to { font-size: 11.5pt; line-height: 1.65; }
    .to .org { font-weight: bold; }
    .meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 5mm; color: #333; }
    .subject { margin-top: 6mm; font-size: 11.5pt; font-weight: bold;
               text-decoration: underline; text-underline-offset: 1.2mm; }
    .salute { margin-top: 5mm; font-size: 11.5pt; }
    .body p { font-size: 11.5pt; line-height: 1.9; margin-top: 3mm; text-align: justify; }
    .thanks { margin-top: 4mm; font-size: 11.5pt; }
    .sign { margin-top: 10mm; font-size: 11.5pt; line-height: 1.8; }
    .sign .nm { margin-top: 9mm; border-top: 0.6pt solid #444; display: inline-block;
                padding-top: 1.2mm; min-width: 50mm; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="to">
    To,<br><span class="org">[The Headmaster / Designation]</span><br>
    [School Name]<br>[Town]
  </div>
  <div class="meta"><span>Date: [DD-MM-YYYY]</span><span>Class: [Class &mdash; Section]</span></div>
  <div class="subject">Subject: [Request stated in one line]</div>
  <div class="salute">Respected Sir / Madam,</div>
  <div class="body">
    <p>[Most respectfully, I (state your name and roll) wish to (state the request) because (state the reason).]</p>
    <p>[One or two supporting lines &mdash; dates, circumstances, or a promise to cover the missed work.]</p>
  </div>
  <div class="thanks">I shall be very thankful to you.</div>
  <div class="sign">
    Your obedient student,<br>
    Name: [Student Name]<br>
    <span class="nm">Signature</span>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 6 — NOTICE (bold circular)
# ---------------------------------------------------------------------------
_register(
    "tpl_notice_bold",
    "Notice — Bold",
    "notice",
    "Bold notice/circular: NOTICE masthead, date box, headline, body aur authority line.",
    "#b91c1c",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Notice</title><style>
""" + _page_css(
    "#b91c1c", "#fff", "'Arial Black', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 13mm 15mm; font-family: Georgia, 'Times New Roman', serif; }
    .mast { background: #b91c1c; color: #fff; text-align: center; padding: 3.2mm 0;
            font-size: 20pt; letter-spacing: 3.5mm; font-weight: bold; font-family: 'Arial Black', Arial, sans-serif; }
    .org { text-align: center; font-size: 13pt; font-weight: bold; margin-top: 3.5mm; }
    .org-sub { text-align: center; font-size: 9.5pt; color: #555; margin-top: 1mm; }
    .row { display: flex; justify-content: space-between; margin-top: 5mm; font-size: 10.5pt; }
    .dbox { border: 1pt solid #b91c1c; color: #b91c1c; font-weight: bold; padding: 1.6mm 4mm; }
    .headline { text-align: center; font-size: 15pt; font-weight: bold; margin-top: 7mm;
                text-decoration: underline; text-underline-offset: 1.4mm; }
    .body p { font-size: 11.5pt; line-height: 1.9; margin-top: 4.2mm; text-align: justify; }
    .points { margin: 4mm 0 0 6mm; }
    .points li { font-size: 11.5pt; line-height: 1.8; margin-top: 1.8mm; }
    .auth { margin-top: 12mm; display: flex; justify-content: space-between; align-items: flex-end; font-size: 10.5pt; }
    .auth .who { text-align: right; }
    .auth .nm { border-top: 0.7pt solid #333; padding-top: 1.4mm; margin-top: 12mm; font-weight: bold; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="mast">NOTICE</div>
  <div class="org">[School Name]</div>
  <div class="org-sub">[Address line]</div>
  <div class="row"><span>Ref No: [___]</span><span class="dbox">Date: [DD-MM-YYYY]</span></div>
  <div class="headline">[Headline of the notice]</div>
  <div class="body"><p>[Opening line &mdash; this is to inform all (parents / students / staff) that (the announcement).]</p></div>
  <ul class="points">
    <li>[Detail point one &mdash; date, time or place.]</li>
    <li>[Detail point two &mdash; what the reader must do.]</li>
    <li>[Detail point three &mdash; contact or consequence.]</li>
  </ul>
  <div class="auth">
    <div>Copy to: [Office file / Notice board]</div>
    <div class="who">[Designation]<div class="nm">[Name &mdash; signature]</div></div>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 7 — CERTIFICATE (elegant)
# ---------------------------------------------------------------------------
_register(
    "tpl_certificate_elegant",
    "Certificate — Elegant",
    "certificate",
    "Appreciation certificate: double ornate frame, script name, wajah, seal lines.",
    "#a16207",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Certificate</title><style>
""" + _page_css(
    "#a16207", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 12mm; display: flex; }
    .frame { flex: 1; border: 2.2pt solid #a16207; padding: 4mm;
             display: flex; flex-direction: column; }
    .inner { flex: 1; border: 0.9pt solid #a16207; padding: 12mm 14mm; text-align: center;
             display: flex; flex-direction: column; justify-content: space-between;
             background: repeating-linear-gradient(45deg, transparent 0 14mm, #fdf8ec 14mm 14.6mm); }
    .crest { font-size: 26pt; color: #a16207; line-height: 1; }
    .brand { font-size: 13pt; letter-spacing: 1.6mm; text-transform: uppercase; color: #a16207; margin-top: 1.5mm; }
    h1 { font-size: 30pt; letter-spacing: 2.6mm; margin-top: 6mm; font-weight: normal; }
    .lead { font-size: 12pt; margin-top: 7mm; color: #444; }
    .name { font-size: 30pt; font-style: italic; color: #713f12; margin-top: 6mm;
            border-bottom: 0.8pt solid #a16207; display: inline-block; padding: 0 12mm 1.5mm; }
    .reason { font-size: 11.5pt; line-height: 1.85; margin-top: 6.5mm; color: #333; }
    .row { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 8mm; }
    .row .sig { border-top: 0.7pt solid #555; padding-top: 1.6mm; width: 44mm; }
    .rtl { direction: rtl; }
""") + """
</style></head><body>
<div class="page"><div class="frame"><div class="inner">
  <div>
    <div class="crest">&#10047;</div>
    <div class="brand">[School Name]</div>
    <h1>CERTIFICATE</h1>
    <div class="lead">This certificate is proudly presented to</div>
    <div><span class="name">[Student Name]</span></div>
    <div class="reason">in recognition of [the achievement &mdash; written as one graceful line],
      on [day] of [month, year], at [place / event].</div>
  </div>
  <div class="row">
    <div class="sig">[Teacher / Head]</div>
    <div class="sig">Date &amp; Seal</div>
  </div>
</div></div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# 8 — INVOICE (minimal)
# ---------------------------------------------------------------------------
_register(
    "tpl_invoice_minimal",
    "Invoice — Minimal",
    "invoice",
    "Clean invoice: seller/buyer blocks, items table, totals aur note line.",
    "#18181b",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Invoice</title><style>
""" + _page_css(
    "#18181b", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 14mm 16mm; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; }
    .seller .nm { font-size: 16pt; font-weight: bold; }
    .seller .ln { font-size: 9.5pt; color: #555; line-height: 1.55; margin-top: 1mm; }
    .inv { text-align: right; }
    .inv .word { font-size: 22pt; font-weight: 200; letter-spacing: 2mm; }
    .inv .no { font-size: 10.5pt; color: #555; margin-top: 1.4mm; }
    .party { display: flex; gap: 10mm; margin-top: 9mm; }
    .pbox { flex: 1; border: 0.8pt solid #d4d4d8; border-radius: 2mm; padding: 4mm 4.5mm; }
    .pbox .h { font-size: 8.5pt; letter-spacing: 1mm; text-transform: uppercase; color: #71717a; }
    .pbox .nm { font-size: 11.5pt; font-weight: bold; margin-top: 1.6mm; }
    .pbox .ln { font-size: 10pt; color: #444; line-height: 1.6; margin-top: 1mm; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 8mm; }
    .items th { font-size: 9pt; letter-spacing: 0.8mm; text-transform: uppercase; color: #555;
                text-align: left; border-bottom: 1.2pt solid #18181b; padding: 2.4mm 2mm; }
    .items td { font-size: 11pt; padding: 3.2mm 2mm; border-bottom: 0.4pt solid #e4e4e7; }
    .items .r { text-align: right; }
    .totals { margin-top: 5mm; margin-left: auto; width: 72mm; font-size: 11pt; }
    .totals .t { display: flex; justify-content: space-between; padding: 1.9mm 2mm; }
    .totals .grand { border-top: 1.2pt solid #18181b; font-weight: bold; font-size: 12.5pt; margin-top: 1.6mm; padding-top: 2.6mm; }
    .note { margin-top: 9mm; font-size: 9.5pt; color: #666; border-top: 0.4pt solid #e4e4e7; padding-top: 3mm; line-height: 1.6; }
""") + """
</style></head><body>
<div class="page">
  <div class="top">
    <div class="seller">
      <div class="nm">[Business Name]</div>
      <div class="ln">[Address line]<br>Phone: [number]<br>Email: [email]</div>
    </div>
    <div class="inv">
      <div class="word">INVOICE</div>
      <div class="no">Invoice No: [INV-001] &middot; Date: [DD-MM-YYYY]</div>
      <div class="no">Due Date: [DD-MM-YYYY]</div>
    </div>
  </div>
  <div class="party">
    <div class="pbox"><div class="h">Bill To</div><div class="nm">[Client Name]</div>
      <div class="ln">[Client address / contact]</div></div>
    <div class="pbox"><div class="h">Ship / Serve</div><div class="nm">[School / Branch]</div>
      <div class="ln">[Delivery details]</div></div>
  </div>
  <table class="items">
    <tr><th style="width:12mm">#</th><th>Description</th><th class="r" style="width:22mm">Qty</th>
        <th class="r" style="width:26mm">Rate</th><th class="r" style="width:28mm">Amount</th></tr>
    <tr><td>1</td><td>[Item description]</td><td class="r">[2]</td><td class="r">[500]</td><td class="r">[1,000]</td></tr>
    <tr><td>2</td><td>[Item description]</td><td class="r">[1]</td><td class="r">[750]</td><td class="r">[750]</td></tr>
  </table>
  <div class="totals">
    <div class="t"><span>Subtotal</span><span>[1,750]</span></div>
    <div class="t"><span>Discount</span><span>[0]</span></div>
    <div class="t grand"><span>Total</span><span>[1,750]</span></div>
  </div>
  <div class="note">Payment terms: [within 7 days]. Note: [thank-you line or bank details].</div>
</div>
</body></html>""",
)


# ---------------------------------------------------------------------------
# APPLICATION — variations 2..4 (the spec's own example set: the pick shows
# ONLY applications: role/tone/ordering change, never the category)
# ---------------------------------------------------------------------------
_register(
    "tpl_application_corporate",
    "Application — Employee · Corporate",
    "application",
    "HR / Boss ke liye professional layout: designation aur employee ID ke sath To-block, subject, formal body.",
    "#134e4a",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Employee Application</title><style>
""" + _page_css(
    "#134e4a", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 16mm 18mm; }
    .to { font-size: 11.5pt; line-height: 1.65; font-family: Georgia, 'Times New Roman', serif; }
    .to .org { font-weight: bold; }
    .meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 5mm; color: #333; }
    .subject { margin-top: 6mm; font-size: 11.5pt; font-weight: bold;
               border-left: 2mm solid #134e4a; padding-left: 3.5mm; }
    .salute { margin-top: 5.5mm; font-size: 11.5pt; }
    .body p { font-size: 11.5pt; line-height: 1.85; margin-top: 3mm; text-align: justify;
              font-family: Georgia, 'Times New Roman', serif; }
    .sign { margin-top: 11mm; font-size: 11pt; line-height: 1.8; }
    .sign .nm { margin-top: 8mm; border-top: 0.7pt solid #134e4a; display: inline-block;
                padding-top: 1.4mm; min-width: 52mm; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="to">
    To,<br><span class="org">[The HR Manager / Designation]</span><br>
    [Company / Organization Name]<br>[Office address, City]
  </div>
  <div class="meta"><span>Date: [DD-MM-YYYY]</span><span>Employee ID: [EMP-___]</span></div>
  <div class="subject">Subject: [Request stated in one line — e.g. Leave / Resignation]</div>
  <div class="salute">Dear Sir / Madam,</div>
  <div class="body">
    <p>[I am writing to formally (state the request). Mention your department and role here.]</p>
    <p>[Supporting paragraph — dates involved, handover plan or circumstances.]</p>
  </div>
  <div class="sign">
    Sincerely,<br>
    [Employee Name]<br>[Designation — Department]<br>
    <span class="nm">Signature</span>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_application_casual",
    "Application — Casual · Semi-Formal",
    "application",
    "Chhota aur seedha: team lead ya supervisor ke liye foran request, bhaari rasam nahi.",
    "#b45309",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Short Request</title><style>
""" + _page_css(
    "#b45309", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 18mm 20mm; }
    .chip { display: inline-block; background: #fdf3e3; color: #b45309; font-weight: bold;
            font-size: 9.5pt; letter-spacing: 1mm; text-transform: uppercase;
            padding: 1.6mm 4mm; border-radius: 3mm; }
    .to { margin-top: 5mm; font-size: 11.5pt; }
    .date { font-size: 10.5pt; color: #555; margin-top: 3mm; }
    .body p { font-size: 12pt; line-height: 1.9; margin-top: 4.5mm; }
    .body .ask { font-weight: bold; }
    .thanks { margin-top: 5mm; font-size: 11.5pt; }
    .sign { margin-top: 10mm; font-size: 11.5pt; line-height: 1.7; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="chip">Request Note</div>
  <div class="to">To: [Team Lead / Supervisor's name]</div>
  <div class="date">Date: [DD-MM-YYYY]</div>
  <div class="body">
    <p>Dear [Name],</p>
    <p><span class="ask">[State the ask in one line]</span> — [one or two short
    lines with the reason and the exact date or day].</p>
    <p>[Optional line — cover plan: who handles what while you are away.]</p>
  </div>
  <div class="thanks">Thanks for understanding.</div>
  <div class="sign">[Your name]<br>[Your role]</div>
</div>
</body></html>""",
)

_register(
    "tpl_application_detailed",
    "Application — Detailed · Structured",
    "application",
    "Structured application: bullet-point wajah aur attachments ka section.",
    "#3f6212",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Detailed Application</title><style>
""" + _page_css(
    "#3f6212", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 15mm 17mm; }
    .to { font-size: 11.5pt; line-height: 1.6; }
    .to .org { font-weight: bold; }
    .meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 4.5mm; color: #333; }
    .subject { margin-top: 5.5mm; font-size: 11.5pt; font-weight: bold;
               text-decoration: underline; text-underline-offset: 1.2mm; }
    .salute { margin-top: 4.5mm; font-size: 11.5pt; }
    .body p { font-size: 11.5pt; line-height: 1.8; margin-top: 3mm; text-align: justify; }
    .h { font-size: 11.5pt; font-weight: bold; margin-top: 5mm; color: #3f6212; }
    .points { margin: 2mm 0 0 7mm; }
    .points li { font-size: 11.5pt; line-height: 1.75; margin-top: 1.8mm; }
    .encl { margin-top: 5mm; border: 0.8pt dashed #3f6212; border-radius: 2mm;
            padding: 3.5mm 4.5mm; font-size: 10.5pt; line-height: 1.7; }
    .encl .t { font-weight: bold; }
    .sign { margin-top: 9mm; font-size: 11.5pt; line-height: 1.8; }
    .sign .nm { margin-top: 8mm; border-top: 0.6pt solid #444; display: inline-block;
                padding-top: 1.2mm; min-width: 50mm; }
    .rtl { direction: rtl; text-align: right; }
""") + """
</style></head><body>
<div class="page">
  <div class="to">
    To,<br><span class="org">[The Principal / Designation]</span><br>
    [Institution Name]<br>[Town]
  </div>
  <div class="meta"><span>Date: [DD-MM-YYYY]</span><span>Ref: [Application for ___]</span></div>
  <div class="subject">Subject: [Formal request stated in one line]</div>
  <div class="salute">Respected Sir / Madam,</div>
  <div class="body">
    <p>[Most respectfully, I (name, class / post) wish to (the request). One
    opening paragraph in two sentences.]</p>
  </div>
  <div class="h">My reasons:</div>
  <ul class="points">
    <li>[Reason one — the strongest, with dates.]</li>
    <li>[Reason two — supporting circumstance.]</li>
    <li>[Reason three — any commitment or assurance.]</li>
  </ul>
  <div class="h">What I attach:</div>
  <div class="encl"><span class="t">Attachments:</span> [1. Document] &middot; [2. Document] &middot; [3. Document]</div>
  <div class="sign">
    Your obedient student / sincerely,<br>
    Name: [Full Name] &nbsp;&middot;&nbsp; Contact: [phone]<br>
    <span class="nm">Signature</span>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# EXAM — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_exam_twocolumn",
    "Exam Paper — Two-Column",
    "exam",
    "Compact two-column objective paper: ek page par zyada questions, sans-serif.",
    "#713f12",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Exam — Two Columns</title><style>
""" + _page_css(
    "#713f12", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 12mm 13mm; }
    .head { text-align: center; border-bottom: 1.4pt solid #222; padding-bottom: 2.6mm; }
    .school { font-size: 15pt; font-weight: bold; }
    .exam-title { font-size: 10.5pt; margin-top: 1.2mm; }
    .strip { display: flex; justify-content: space-between; font-size: 10pt; margin-top: 2.4mm; }
    .cols { column-count: 2; column-gap: 7mm; column-rule: 0.4pt solid #ddd; margin-top: 4mm; }
    .q { break-inside: avoid; font-size: 10.5pt; line-height: 1.55; margin-bottom: 3.4mm; }
    .q .no { font-weight: bold; color: #713f12; }
    .opts { margin-top: 0.8mm; display: flex; flex-wrap: wrap; gap: 0 4mm; }
    .opts span { white-space: nowrap; font-size: 10pt; }
    .fill { border-bottom: 0.5pt dotted #888; display: inline-block; min-width: 22mm; }
    .sec-h { font-size: 10.5pt; font-weight: bold; background: #f5f0e6; padding: 1.4mm 2.4mm;
             margin-bottom: 2.6mm; break-inside: avoid; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="school">[School Name]</div>
    <div class="exam-title">[First Term Examination 2026 &mdash; Subject]</div>
    <div class="strip"><span>Class: [Class]</span><span>Marks: [25]</span><span>Time: [40 min]</span></div>
  </div>
  <div class="cols">
    <div class="sec-h">Q1 &mdash; Fill in the blanks [5]</div>
    <div class="q"><span class="no">1.</span> [Sentence with <span class="fill">&nbsp;</span> blank.]</div>
    <div class="q"><span class="no">2.</span> [Sentence with <span class="fill">&nbsp;</span> blank.]</div>
    <div class="sec-h">Q2 &mdash; Choose the correct answer [5]</div>
    <div class="q"><span class="no">3.</span> [Question?]
      <div class="opts"><span>a) [opt]</span><span>b) [opt]</span><span>c) [opt]</span></div></div>
    <div class="q"><span class="no">4.</span> [Question?]
      <div class="opts"><span>a) [opt]</span><span>b) [opt]</span><span>c) [opt]</span></div></div>
    <div class="sec-h">Q3 &mdash; True / False [5]</div>
    <div class="q"><span class="no">5.</span> [Statement.] ( <span class="fill">&nbsp;</span> )</div>
    <div class="q"><span class="no">6.</span> [Statement.] ( <span class="fill">&nbsp;</span> )</div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_exam_mcq",
    "Exam Paper — MCQ / Objective",
    "exam",
    "MCQ sheet circled option letters ke sath — objective tests ke liye answer-grid style.",
    "#166534",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Objective Exam</title><style>
""" + _page_css(
    "#166534", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 13mm 15mm; }
    .head { text-align: center; border-bottom: 1.4pt solid #166534; padding-bottom: 2.6mm; }
    .school { font-size: 15pt; font-weight: bold; color: #166534; }
    .exam-title { font-size: 10.5pt; margin-top: 1.2mm; }
    .strip { display: flex; justify-content: space-between; font-size: 10pt; margin-top: 2.4mm; }
    .q { font-size: 11pt; line-height: 1.6; margin-top: 4.4mm; break-inside: avoid; }
    .q .no { font-weight: bold; color: #166534; margin-right: 1.6mm; }
    .opts { display: flex; gap: 6mm; margin-top: 1.6mm; flex-wrap: wrap; }
    .opt { display: inline-flex; align-items: center; gap: 1.8mm; font-size: 10.5pt; }
    .bub { width: 5.2mm; height: 5.2mm; border: 0.9pt solid #166534; border-radius: 50%;
           display: inline-flex; align-items: center; justify-content: center; font-size: 8.5pt; }
    .note { margin-top: 6mm; font-size: 9.5pt; color: #555; border-top: 0.5pt solid #ddd; padding-top: 2.4mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="school">[School Name]</div>
    <div class="exam-title">[Objective Test &mdash; Subject]</div>
    <div class="strip"><span>Class: [Class]</span><span>Marks: [10]</span><span>Time: [15 min]</span></div>
  </div>
  <div class="q"><span class="no">1.</span> [Question text goes here?]
    <div class="opts">
      <span class="opt"><span class="bub">a</span> [opt]</span>
      <span class="opt"><span class="bub">b</span> [opt]</span>
      <span class="opt"><span class="bub">c</span> [opt]</span>
      <span class="opt"><span class="bub">d</span> [opt]</span>
    </div>
  </div>
  <div class="q"><span class="no">2.</span> [Question text goes here?]
    <div class="opts">
      <span class="opt"><span class="bub">a</span> [opt]</span>
      <span class="opt"><span class="bub">b</span> [opt]</span>
      <span class="opt"><span class="bub">c</span> [opt]</span>
      <span class="opt"><span class="bub">d</span> [opt]</span>
    </div>
  </div>
  <div class="note">Attempt all questions. Shade or circle ONE option for each. Over-cutting cancels the answer.</div>
</div>
</body></html>""",
)

_register(
    "tpl_exam_notebook",
    "Exam Paper — Long Answer",
    "exam",
    "Long-answer format: kam questions, har ek ke neeche khula ruled answer space.",
    "#9a3412",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Exam — Long Answers</title><style>
""" + _page_css(
    "#9a3412", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 13mm 15mm; }
    .head { text-align: center; border-bottom: 1.6pt solid #222; padding-bottom: 3mm; }
    .school { font-size: 16pt; font-weight: bold; }
    .exam-title { font-size: 11pt; margin-top: 1.4mm; }
    .strip { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 2.6mm; }
    .q { margin-top: 5.5mm; break-inside: avoid; }
    .q .line { display: flex; gap: 3mm; font-size: 11.5pt; font-weight: bold; }
    .q .marks { margin-left: auto; color: #9a3412; }
    .ruled { margin-top: 2.6mm; }
    .ruled .r { border-bottom: 0.5pt solid #bbb; height: 8.2mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="school">[School Name]</div>
    <div class="exam-title">[Half-Yearly Examination &mdash; Subject]</div>
    <div class="strip"><span>Class: [Class]</span><span>Marks: [30]</span><span>Time: [2 Hours]</span></div>
  </div>
  <div class="q">
    <div class="line"><span>Q1.</span> [Long question — describe / explain / compare.] <span class="marks">[10]</span></div>
    <div class="ruled"><div class="r"></div><div class="r"></div><div class="r"></div><div class="r"></div><div class="r"></div></div>
  </div>
  <div class="q">
    <div class="line"><span>Q2.</span> [Long question — give reasons with examples.] <span class="marks">[10]</span></div>
    <div class="ruled"><div class="r"></div><div class="r"></div><div class="r"></div><div class="r"></div><div class="r"></div></div>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# LETTER — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_letter_business",
    "Letter — Business Block",
    "letter",
    "Modern block-format business letter: left-aligned, sender block upar, sans-serif.",
    "#0f766e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Business Letter</title><style>
""" + _page_css(
    "#0f766e", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 15mm 17mm; }
    .sender { font-size: 12pt; font-weight: bold; color: #0f766e; }
    .sender .ln { font-size: 9.5pt; color: #555; font-weight: normal; margin-top: 1mm; line-height: 1.55; }
    .rule { height: 1.2mm; background: #0f766e; margin-top: 3.5mm; }
    .row { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 6mm; }
    .recv { margin-top: 6mm; font-size: 11pt; line-height: 1.65; }
    .recv .org { font-weight: bold; }
    .subject { margin-top: 5.5mm; font-size: 11pt; font-weight: bold; }
    .body p { font-size: 11pt; line-height: 1.8; margin-top: 3.4mm; }
    .close { margin-top: 9mm; font-size: 11pt; line-height: 1.8; }
    .close .sig { margin-top: 7mm; border-top: 0.7pt solid #0f766e; display: inline-block;
                  padding-top: 1.4mm; min-width: 50mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="sender">[School / Company Name]
    <div class="ln">[Street address] &middot; [City] &middot; Phone: [number] &middot; Email: [email]</div>
  </div>
  <div class="rule"></div>
  <div class="row"><span>Ref: [___]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="recv">
    [Recipient name]<br><span class="org">[Designation — Organization]</span><br>[Address line]
  </div>
  <div class="subject">Subject: [Subject in one line]</div>
  <div class="body">
    <p>Dear [Name],</p>
    <p>[Opening paragraph — the purpose, stated in the first line.]</p>
    <p>[Supporting paragraph — facts, dates, numbers.]</p>
    <p>[Closing paragraph — the expected action and thanks.]</p>
  </div>
  <div class="close">
    Sincerely,<br>
    <span class="sig">[Name — Designation]</span>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_letter_personal",
    "Letter — Personal · Semi-Formal",
    "letter",
    "Semi-formal pyara letter: simple greeting, flowing body, halka signature.",
    "#92400e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Personal Letter</title><style>
""" + _page_css(
    "#92400e", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 18mm 20mm; }
    .date { font-size: 11pt; font-style: italic; color: #555; }
    .salute { margin-top: 6mm; font-size: 12.5pt; }
    .body p { font-size: 12pt; line-height: 1.95; margin-top: 4mm; text-align: justify; }
    .close { margin-top: 10mm; font-size: 12pt; line-height: 1.8; font-style: italic; }
    .close .nm { margin-top: 6mm; font-style: normal; font-weight: bold; }
""") + """
</style></head><body>
<div class="page">
  <div class="date">[Day], [DD Month YYYY]</div>
  <div class="salute">Dear [Name],</div>
  <div class="body">
    <p>[Warm opening — I hope you are well. One line of context.]</p>
    <p>[The main message — written the way you would say it, kindly and plainly.]</p>
    <p>[A closing line — regards to the family, an invitation, or thanks.]</p>
  </div>
  <div class="close">
    With warm regards,<br>
    <span class="nm">[Your name]</span>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_letter_detailed",
    "Letter — Detailed + Enclosures",
    "letter",
    "Formal letter: numbered points, CC line aur Enclosures section ke sath.",
    "#3f3f46",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Detailed Official Letter</title><style>
""" + _page_css(
    "#3f3f46", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 14mm 16mm; }
    .lh { text-align: center; border-bottom: 2.2pt double #3f3f46; padding-bottom: 3.6mm; }
    .lh .name { font-size: 15pt; font-weight: bold; letter-spacing: 0.4mm; }
    .lh .addr { font-size: 9.5pt; color: #555; margin-top: 1.2mm; }
    .refrow { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 5mm; }
    .subject { margin-top: 5.5mm; font-size: 11.5pt; font-weight: bold;
               text-decoration: underline; text-underline-offset: 1.2mm; }
    .salute { margin-top: 4.5mm; font-size: 11.5pt; }
    .body p { font-size: 11.5pt; line-height: 1.8; margin-top: 3mm; text-align: justify; }
    .points { margin: 2.5mm 0 0 8mm; }
    .points li { font-size: 11.5pt; line-height: 1.75; margin-top: 1.8mm; }
    .close { margin-top: 8mm; font-size: 11.5pt; }
    .close .sig { margin-top: 11mm; border-top: 0.7pt solid #333; display: inline-block;
                  padding-top: 1.4mm; font-size: 10.5pt; min-width: 52mm; }
    .tail { margin-top: 7mm; font-size: 10.5pt; line-height: 1.75; border-top: 0.4pt solid #ccc; padding-top: 2.6mm; }
    .tail .t { font-weight: bold; }
""") + """
</style></head><body>
<div class="page">
  <div class="lh">
    <div class="name">[School Name]</div>
    <div class="addr">[Address line] &middot; Phone: [number]</div>
  </div>
  <div class="refrow"><span>Ref No: [___]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="subject">Subject: [Subject of the letter]</div>
  <div class="salute">Dear Sir / Madam,</div>
  <div class="body">
    <p>[Opening — the purpose and the background, in two sentences.]</p>
    <p>[Before going further, these specific points are placed on record:]</p>
  </div>
  <ol class="points">
    <li>[Point one — the fact, with its date or number.]</li>
    <li>[Point two — the request or the decision needed.]</li>
    <li>[Point three — the timeline offered.]</li>
  </ol>
  <div class="close">
    Yours faithfully,
    <div><span class="sig">[Name — Designation]</span></div>
  </div>
  <div class="tail">
    <div><span class="t">CC:</span> [Office / person]</div>
    <div><span class="t">Encl:</span> [1. Attachment] &middot; [2. Attachment]</div>
  </div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# WORKSHEET — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_worksheet_minimal",
    "Worksheet — Minimal Practice",
    "worksheet",
    "Clean, ink bachane wali practice sheet: strong headers, dotted answer lines.",
    "#18181b",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Practice Worksheet</title><style>
""" + _page_css(
    "#18181b", "#fff", "Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 13mm 15mm; }
    .top { display: flex; justify-content: space-between; align-items: baseline;
           border-bottom: 1.6pt solid #18181b; padding-bottom: 3mm; }
    .title { font-size: 16pt; font-weight: bold; }
    .sub { font-size: 10pt; color: #555; }
    .namebar { display: flex; gap: 8mm; margin-top: 3.5mm; font-size: 10.5pt; }
    .namebar .fill { flex: 1; border-bottom: 0.6pt solid #999; }
    .sec { margin-top: 5mm; }
    .sec-h { font-size: 11.5pt; font-weight: bold; border-left: 2mm solid #18181b; padding-left: 3mm; }
    .q { font-size: 11pt; margin: 3.2mm 0; line-height: 1.7; }
    .dot { border-bottom: 0.6pt dotted #999; display: inline-block; min-width: 46mm; }
    .ans { border-bottom: 0.6pt dotted #999; height: 8mm; margin-top: 1.5mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="top"><div class="title">[Worksheet Title]</div><div class="sub">[Class] &middot; [Subject]</div></div>
  <div class="namebar"><span>Name: <span class="fill">&nbsp;</span></span>
    <span>Roll No: <span class="fill">&nbsp;</span></span><span>Date: <span class="fill">&nbsp;</span></span></div>
  <div class="sec">
    <div class="sec-h">A &mdash; Solve</div>
    <div class="q">a) [Question or sum.]</div>
    <div class="q">b) [Question or sum.]</div>
  </div>
  <div class="sec">
    <div class="sec-h">B &mdash; Write</div>
    <div class="q">[Prompt asking for a written answer.]</div>
    <div class="ans"></div><div class="ans"></div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_worksheet_boxed",
    "Worksheet — Activity Boxes",
    "worksheet",
    "Activity cards soft rounded boxes mein — chhoti classes ke liye match, count aur draw tasks.",
    "#9d174d",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Activity Worksheet</title><style>
""" + _page_css(
    "#9d174d", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 12mm 13mm; }
    .top { display: flex; justify-content: space-between; align-items: flex-end;
           border-bottom: 1.2pt dashed #9d174d; padding-bottom: 2.6mm; }
    .title { font-size: 16pt; font-weight: bold; color: #9d174d; }
    .sub { font-size: 10pt; color: #666; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4.5mm; margin-top: 5mm; }
    .card { border: 1pt solid #9d174d; border-radius: 4mm; padding: 4mm 4.5mm; break-inside: avoid; }
    .card .h { font-size: 11pt; font-weight: bold; color: #9d174d; }
    .card .q { font-size: 10.5pt; margin-top: 2mm; line-height: 1.65; }
    .box { border: 0.8pt solid #ccc; border-radius: 2mm; height: 24mm; margin-top: 2mm; }
    .dot { border-bottom: 0.6pt dotted #aaa; display: inline-block; min-width: 30mm; }
    .namebar { margin-top: 3.5mm; font-size: 10.5pt; display: flex; gap: 8mm; }
    .namebar .fill { flex: 1; border-bottom: 0.6pt dotted #999; }
""") + """
</style></head><body>
<div class="page">
  <div class="top"><div class="title">[Activity Title]</div><div class="sub">[Class] &middot; [School Name]</div></div>
  <div class="namebar"><span>Name: <span class="fill">&nbsp;</span></span><span>Date: <span class="fill">&nbsp;</span></span></div>
  <div class="grid">
    <div class="card"><div class="h">1 &mdash; Count and write</div>
      <div class="q">[Counting prompt with <span class="dot">&nbsp;</span> answer.]</div></div>
    <div class="card"><div class="h">2 &mdash; Match the pairs</div>
      <div class="q">A) [item] &mdash; <span class="dot">&nbsp;</span><br>B) [item] &mdash; <span class="dot">&nbsp;</span></div></div>
    <div class="card"><div class="h">3 &mdash; Draw it</div><div class="box"></div></div>
    <div class="card"><div class="h">4 &mdash; Circle the odd one</div>
      <div class="q">[item] &middot; [item] &middot; [item] &middot; [item]</div></div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_worksheet_homework",
    "Worksheet — Homework Slip",
    "worksheet",
    "Compact homework diary slip: aaj ke tasks, kal due, parent sign line.",
    "#065f46",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Homework Slip</title><style>
""" + _page_css(
    "#065f46", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 14mm 16mm; }
    .slip { border: 1.4pt solid #065f46; border-radius: 4mm; padding: 6mm 7mm; }
    .head { display: flex; justify-content: space-between; align-items: center;
            background: #065f46; color: #fff; border-radius: 2.5mm; padding: 2.6mm 4mm; }
    .head .t { font-size: 13pt; font-weight: bold; }
    .head .d { font-size: 10pt; }
    .namebar { display: flex; gap: 8mm; margin-top: 4mm; font-size: 10.5pt; }
    .namebar .fill { flex: 1; border-bottom: 0.6pt dotted #999; }
    .task { margin-top: 4.4mm; border-bottom: 0.5pt dashed #ccc; padding-bottom: 3mm; break-inside: avoid; }
    .task .sub { font-size: 11pt; font-weight: bold; color: #065f46; }
    .task .what { font-size: 10.5pt; margin-top: 1.2mm; line-height: 1.65; }
    .signrow { display: flex; justify-content: space-between; margin-top: 8mm; font-size: 10.5pt; }
    .signrow .s { border-top: 0.6pt solid #555; padding-top: 1.2mm; width: 52mm; text-align: center; }
""") + """
</style></head><body>
<div class="page"><div class="slip">
  <div class="head"><span class="t">Homework Diary</span><span class="d">Date: [DD-MM-YYYY]</span></div>
  <div class="namebar"><span>Student: <span class="fill">&nbsp;</span></span>
    <span>Class: <span class="fill">&nbsp;</span></span></div>
  <div class="task"><div class="sub">[Subject 1]</div>
    <div class="what">[The task — page, exercise numbers, what to learn.]</div></div>
  <div class="task"><div class="sub">[Subject 2]</div>
    <div class="what">[The task — page, exercise numbers, what to learn.]</div></div>
  <div class="task"><div class="sub">[Subject 3]</div>
    <div class="what">[The task — page, exercise numbers, what to learn.]</div></div>
  <div class="signrow"><span class="s">Parent's signature</span><span class="s">Teacher's signature</span></div>
</div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# NOTICE — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_notice_board",
    "Notice — Notice Board",
    "notice",
    "Classic pinned notice: REF + date row, TO THE STUDENTS addressing aur serif body.",
    "#7c2d12",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Notice Board</title><style>
""" + _page_css(
    "#7c2d12", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 14mm 16mm; }
    .head { text-align: center; }
    .org { font-size: 14pt; font-weight: bold; }
    .org-sub { font-size: 9.5pt; color: #555; margin-top: 1mm; }
    .mast { text-align: center; font-size: 19pt; letter-spacing: 4mm; font-weight: bold;
            color: #7c2d12; margin-top: 4mm; text-decoration: underline; text-underline-offset: 1.6mm; }
    .row { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 5mm;
           border-bottom: 0.7pt solid #222; padding-bottom: 2.4mm; }
    .to { margin-top: 5mm; font-size: 11.5pt; font-weight: bold; }
    .body p { font-size: 11.5pt; line-height: 1.9; margin-top: 3.6mm; text-align: justify; }
    .points { margin: 3mm 0 0 7mm; }
    .points li { font-size: 11.5pt; line-height: 1.8; margin-top: 1.8mm; }
    .auth { margin-top: 11mm; text-align: right; font-size: 10.5pt; }
    .auth .nm { border-top: 0.7pt solid #333; display: inline-block; padding-top: 1.4mm;
                margin-top: 10mm; min-width: 50mm; font-weight: bold; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div class="org">[School Name]</div>
    <div class="org-sub">[Address line]</div>
    <div class="mast">NOTICE</div>
  </div>
  <div class="row"><span>Ref No: [___]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="to">To: [All students / All parents / Staff]</div>
  <div class="body">
    <p>[This is for the information of all concerned that (the announcement, plainly).]</p>
  </div>
  <ul class="points">
    <li>[Date, time and place — the exact details.]</li>
    <li>[What the reader must do or bring.]</li>
  </ul>
  <div class="auth">[Designation]<div class="nm">[Name &amp; signature]</div></div>
</div>
</body></html>""",
)

_register(
    "tpl_notice_circular",
    "Notice — Circular / Memo",
    "notice",
    "Internal memo: TO / FROM / SUBJECT table, numbered paragraphs aur initials block.",
    "#3f3f46",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Internal Circular</title><style>
""" + _page_css(
    "#3f3f46", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 14mm 16mm; }
    .head { display: flex; justify-content: space-between; align-items: center;
            border-bottom: 1.6pt solid #3f3f46; padding-bottom: 3mm; }
    .org { font-size: 13pt; font-weight: bold; color: #3f3f46; }
    .tag { font-size: 11pt; font-weight: bold; letter-spacing: 2mm; color: #fff;
           background: #3f3f46; padding: 1.6mm 5mm; border-radius: 1.5mm; }
    table.meta { width: 100%; border-collapse: collapse; margin-top: 5mm; font-size: 10.5pt; }
    .meta td { border: 0.6pt solid #ccc; padding: 2.4mm 3mm; }
    .meta .k { width: 32mm; font-weight: bold; background: #f4f4f5; }
    .para { margin-top: 5mm; font-size: 11pt; line-height: 1.8; text-align: justify; }
    .para .no { font-weight: bold; margin-right: 1.6mm; }
    .init { margin-top: 10mm; display: flex; justify-content: space-between; font-size: 10.5pt; }
    .init .s { border-top: 0.6pt solid #555; padding-top: 1.2mm; width: 46mm; text-align: center; }
""") + """
</style></head><body>
<div class="page">
  <div class="head"><span class="org">[School / Office Name]</span><span class="tag">CIRCULAR</span></div>
  <table class="meta">
    <tr><td class="k">No.</td><td>[Circular number] &nbsp;&middot;&nbsp; Date: [DD-MM-YYYY]</td></tr>
    <tr><td class="k">To</td><td>[All teaching staff / Heads of departments]</td></tr>
    <tr><td class="k">From</td><td>[The Principal's office]</td></tr>
    <tr><td class="k">Subject</td><td>[Subject of the circular]</td></tr>
  </table>
  <div class="para"><span class="no">1.</span> [First paragraph — the decision or the information.]</div>
  <div class="para"><span class="no">2.</span> [Second paragraph — what every recipient must do, with dates.]</div>
  <div class="para"><span class="no">3.</span> [Third paragraph — who to contact for questions.]</div>
  <div class="init"><span class="s">Copy: [Office file]</span><span class="s">[Name — Designation]</span></div>
</div>
</body></html>""",
)

_register(
    "tpl_notice_event",
    "Notice — Event Announcement",
    "notice",
    "Poster-style announcement: bara centered headline, highlight chips, RSVP line.",
    "#9f1239",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Event Notice</title><style>
""" + _page_css(
    "#9f1239", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 12mm; display: flex; }
    .wrap { flex: 1; border: 2pt solid #9f1239; border-radius: 5mm; padding: 9mm 10mm;
            display: flex; flex-direction: column; text-align: center; }
    .org { font-size: 12pt; font-weight: bold; color: #9f1239; letter-spacing: 0.8mm; text-transform: uppercase; }
    .mega { font-size: 27pt; font-weight: bold; color: #9f1239; line-height: 1.2; margin-top: 7mm; }
    .chips { display: flex; justify-content: center; gap: 4mm; margin-top: 7mm; flex-wrap: wrap; }
    .chip { border: 1pt solid #9f1239; color: #9f1239; font-weight: bold; font-size: 11pt;
            border-radius: 999px; padding: 2.2mm 6mm; }
    .desc { margin-top: 8mm; font-size: 12pt; line-height: 1.85; color: #333;
            font-family: Georgia, 'Times New Roman', serif; }
    .foot { margin-top: auto; font-size: 10.5pt; color: #555; border-top: 0.6pt dashed #9f1239; padding-top: 4mm; }
""") + """
</style></head><body>
<div class="page"><div class="wrap">
  <div class="org">[School Name] presents</div>
  <div class="mega">[THE EVENT NAME]</div>
  <div class="chips">
    <span class="chip">[DD Month YYYY]</span>
    <span class="chip">[10:00 AM]</span>
    <span class="chip">[Main Hall]</span>
  </div>
  <div class="desc">[Two or three warm lines about the event — what it is, who it is
  for, and why everyone should come.]</div>
  <div class="foot">[RSVP / contact line] &middot; [Organizer name &amp; designation]</div>
</div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# CERTIFICATE — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_certificate_modern",
    "Certificate — Modern Minimal",
    "certificate",
    "Clean modern award: bara type, patli rules, khuli white space.",
    "#18181b",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Modern Certificate</title><style>
""" + _page_css(
    "#18181b", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 16mm 18mm; display: flex; }
    .wrap { flex: 1; border-top: 1.6mm solid #18181b; border-bottom: 1.6mm solid #18181b;
            padding: 12mm 8mm; display: flex; flex-direction: column; text-align: center; }
    .brand { font-size: 11pt; letter-spacing: 2.4mm; text-transform: uppercase; color: #555; }
    h1 { font-size: 34pt; font-weight: 200; letter-spacing: 3mm; margin-top: 9mm; }
    .lead { font-size: 11.5pt; color: #666; margin-top: 9mm; }
    .name { font-size: 28pt; font-weight: bold; margin-top: 7mm; }
    .rule { width: 30mm; height: 0.7mm; background: #18181b; margin: 5mm auto 0; }
    .reason { font-size: 11.5pt; line-height: 1.8; margin-top: 6mm; color: #444; max-width: 130mm; align-self: center; }
    .row { margin-top: auto; display: flex; justify-content: space-between; font-size: 10.5pt; }
    .row .s { border-top: 0.6pt solid #999; padding-top: 1.4mm; width: 44mm; }
""") + """
</style></head><body>
<div class="page"><div class="wrap">
  <div class="brand">[Organization Name]</div>
  <h1>CERTIFICATE</h1>
  <div class="lead">presented to</div>
  <div class="name">[Full Name]</div>
  <div class="rule"></div>
  <div class="reason">for [the achievement in one clean sentence], on [date].</div>
  <div class="row"><span class="s">[Signature — Head]</span><span class="s">Date</span></div>
</div></div>
</body></html>""",
)

_register(
    "tpl_certificate_academic",
    "Certificate — Academic Seal",
    "certificate",
    "Academic honor certificate: crest, formal wording, do signatures aur seal ring.",
    "#78350f",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Academic Certificate</title><style>
""" + _page_css(
    "#78350f", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 13mm 15mm; display: flex; }
    .frame { flex: 1; border: 1.8pt solid #78350f; padding: 10mm 12mm; text-align: center;
             display: flex; flex-direction: column; position: relative; }
    .crest { font-size: 24pt; color: #78350f; }
    .inst { font-size: 14pt; font-weight: bold; margin-top: 2mm; }
    .inst-sub { font-size: 9.5pt; color: #666; margin-top: 1mm; }
    h1 { font-size: 22pt; letter-spacing: 2mm; margin-top: 7mm; font-weight: bold; color: #78350f; }
    .body { font-size: 11.5pt; line-height: 1.9; margin-top: 7mm; }
    .name { font-size: 24pt; font-style: italic; margin-top: 5mm; color: #78350f; }
    .seal { position: absolute; right: 12mm; bottom: 34mm; width: 26mm; height: 26mm;
            border: 1.2pt solid #78350f; border-radius: 50%; display: flex; align-items: center;
            justify-content: center; font-size: 8pt; color: #78350f; text-align: center; padding: 2mm; }
    .row { margin-top: auto; display: flex; justify-content: space-between; font-size: 10.5pt; }
    .row .s { border-top: 0.7pt solid #555; padding-top: 1.4mm; width: 46mm; }
""") + """
</style></head><body>
<div class="page"><div class="frame">
  <div class="crest">&#10047;</div>
  <div class="inst">[Institution Name]</div>
  <div class="inst-sub">[Department / Faculty line]</div>
  <h1>CERTIFICATE OF MERIT</h1>
  <div class="body">This is to certify that<br>
    <span class="name">[Student Name]</span><br>
    of [Class / Program] has [earned the honor — one formal sentence],
    and is awarded this certificate in recognition thereof.</div>
  <div class="seal">OFFICIAL<br>SEAL</div>
  <div class="row"><span class="s">[Controller of Exams]</span><span class="s">[Principal]</span></div>
</div></div>
</body></html>""",
)

_register(
    "tpl_certificate_primary",
    "Certificate — Primary Kids",
    "certificate",
    "Chhote bachon ka bright participation award: friendly rounded frame, star chips.",
    "#ea580c",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Kids Certificate</title><style>
""" + _page_css(
    "#ea580c", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 12mm; display: flex; }
    .wrap { flex: 1; border: 2.4pt dashed #ea580c; border-radius: 7mm; padding: 10mm 12mm;
            text-align: center; display: flex; flex-direction: column; background: #fff7ed; }
    .star { font-size: 26pt; color: #ea580c; letter-spacing: 4mm; }
    .brand { font-size: 12pt; font-weight: bold; color: #ea580c; margin-top: 2mm; }
    h1 { font-size: 26pt; margin-top: 5mm; color: #9a3412; }
    .lead { font-size: 12pt; margin-top: 5mm; color: #555; }
    .name { font-size: 26pt; font-weight: bold; color: #9a3412; margin-top: 5mm;
            border-bottom: 0.9pt solid #ea580c; display: inline-block; padding: 0 10mm 1.5mm; }
    .reason { font-size: 12pt; line-height: 1.8; margin-top: 6mm; }
    .chips { display: flex; justify-content: center; gap: 4mm; margin-top: 6mm; }
    .chip { background: #ffedd5; color: #9a3412; font-weight: bold; font-size: 10.5pt;
            border-radius: 999px; padding: 1.8mm 5mm; }
    .row { margin-top: auto; display: flex; justify-content: space-between; font-size: 10.5pt; }
    .row .s { border-top: 0.7pt solid #ea580c; padding-top: 1.4mm; width: 42mm; }
""") + """
</style></head><body>
<div class="page"><div class="wrap">
  <div class="star">&#9733; &#9733; &#9733;</div>
  <div class="brand">[School Name]</div>
  <h1>STAR OF THE CLASS</h1>
  <div class="lead">proudly given to</div>
  <div><span class="name">[Child's Name]</span></div>
  <div class="reason">for [what they did — one happy sentence], on [date].</div>
  <div class="chips">
    <span class="chip">Well done!</span><span class="chip">Keep it up!</span>
  </div>
  <div class="row"><span class="s">[Teacher's name]</span><span class="s">[Class]</span></div>
</div></div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# COVER — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_cover_modern",
    "Cover Page — Modern Minimal",
    "cover",
    "Modern cover: bara title, neeche chhota meta stack, ink-saving.",
    "#18181b",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Modern Cover</title><style>
""" + _page_css(
    "#18181b", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 18mm 20mm; display: flex; flex-direction: column; }
    .kicker { font-size: 10pt; letter-spacing: 2.2mm; text-transform: uppercase; color: #666; }
    h1 { font-size: 40pt; font-weight: 800; line-height: 1.15; margin-top: 8mm; }
    .sub { font-size: 13pt; color: #444; margin-top: 4mm; }
    .meta { margin-top: auto; border-top: 0.8mm solid #18181b; padding-top: 6mm;
            display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 10mm; font-size: 11.5pt; }
    .meta .k { color: #777; font-size: 9.5pt; text-transform: uppercase; letter-spacing: 0.8mm; }
    .meta .v { font-weight: bold; margin-top: 0.8mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="kicker">[Subject] &middot; [Session]</div>
  <h1>[Project Title<br>Goes Right Here]</h1>
  <div class="sub">[A one-line subtitle — what the report is about.]</div>
  <div class="meta">
    <div><div class="k">Student</div><div class="v">[Name]</div></div>
    <div><div class="k">Class / Roll</div><div class="v">[Class — Roll No]</div></div>
    <div><div class="k">School</div><div class="v">[School Name]</div></div>
    <div><div class="k">Teacher</div><div class="v">[Teacher Name]</div></div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_cover_band",
    "Cover Page — Color Band",
    "cover",
    "Confident cover: solid color band par title, neeche meta rows.",
    "#115e59",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Color Band Cover</title><style>
""" + _page_css(
    "#115e59", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 0; display: flex; flex-direction: column; }
    .band { background: #115e59; color: #fff; padding: 16mm 18mm 12mm; }
    .band .kicker { font-size: 10pt; letter-spacing: 1.8mm; text-transform: uppercase; opacity: 0.8; }
    .band h1 { font-size: 30pt; line-height: 1.25; margin-top: 5mm; }
    .band .sub { font-size: 12pt; opacity: 0.85; margin-top: 3mm; }
    .body-wrap { flex: 1; padding: 12mm 18mm; }
    .meta { font-size: 12pt; }
    .meta-row { display: flex; justify-content: space-between; border-bottom: 0.4pt solid #ccc;
                padding: 3mm 1mm; }
    .meta-row .k { color: #555; }
    .meta-row .v { font-weight: bold; }
    .foot { padding: 0 18mm 14mm; font-size: 10pt; color: #666; }
""") + """
</style></head><body>
<div class="page">
  <div class="band">
    <div class="kicker">[School Name]</div>
    <h1>[Assignment / Project Title]</h1>
    <div class="sub">[Subject] &middot; [Session or year]</div>
  </div>
  <div class="body-wrap">
    <div class="meta">
      <div class="meta-row"><span class="k">Submitted by</span><span class="v">[Student Name]</span></div>
      <div class="meta-row"><span class="k">Class &amp; Section</span><span class="v">[Class]</span></div>
      <div class="meta-row"><span class="k">Roll No.</span><span class="v">[Roll]</span></div>
      <div class="meta-row"><span class="k">Submitted to</span><span class="v">[Teacher Name]</span></div>
    </div>
  </div>
  <div class="foot">[City] &middot; [Contact line]</div>
</div>
</body></html>""",
)

_register(
    "tpl_cover_academic",
    "Cover Page — Academic",
    "cover",
    "University-style cover: department block, supervisor row aur declaration line.",
    "#3f3f46",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Academic Cover</title><style>
""" + _page_css(
    "#3f3f46", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 16mm 19mm; display: flex; flex-direction: column; text-align: center; }
    .inst { font-size: 15pt; font-weight: bold; letter-spacing: 0.4mm; }
    .dept { font-size: 11pt; color: #555; margin-top: 1.6mm; }
    .rule { width: 40mm; height: 0.7mm; background: #3f3f46; margin: 5mm auto 0; }
    .kicker { margin-top: 12mm; font-size: 10.5pt; letter-spacing: 2mm; text-transform: uppercase; color: #666; }
    h1 { font-size: 24pt; line-height: 1.3; margin-top: 4mm; }
    .by { margin-top: 10mm; font-size: 12pt; }
    .by b { font-size: 14pt; }
    .sup { margin-top: 12mm; display: flex; justify-content: space-around; font-size: 11pt; text-align: center; }
    .sup .who { line-height: 1.6; }
    .sup .k { font-size: 9.5pt; color: #777; text-transform: uppercase; letter-spacing: 0.8mm; }
    .foot { margin-top: auto; font-size: 10.5pt; color: #555; border-top: 0.5pt solid #999; padding-top: 3mm; }
""") + """
</style></head><body>
<div class="page">
  <div>
    <div class="inst">[Institution Name]</div>
    <div class="dept">[Department of ___]</div>
    <div class="rule"></div>
  </div>
  <div>
    <div class="kicker">A Report Submitted in Partial Fulfilment</div>
    <h1>[Title of the Academic Work]</h1>
    <div class="by">by<br><b>[Student Full Name]</b><br>Roll No: [___] &middot; Class: [___]</div>
    <div class="sup">
      <div class="who"><div class="k">Supervised by</div>[Teacher Name]</div>
      <div class="who"><div class="k">Session</div>[2025 &ndash; 2026]</div>
    </div>
  </div>
  <div class="foot">[Month Year] &middot; [City]</div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# INVOICE — variations 2..4
# ---------------------------------------------------------------------------
_register(
    "tpl_invoice_tax",
    "Invoice — Formal Tax Invoice",
    "invoice",
    "Tax invoice: invoice-meta grid, subtotal / tax / discount rows aur amount in words.",
    "#166534",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Tax Invoice</title><style>
""" + _page_css(
    "#166534", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 13mm 15mm; }
    .top { display: flex; justify-content: space-between; align-items: flex-start;
           border-bottom: 1.6mm solid #166534; padding-bottom: 4mm; }
    .seller .nm { font-size: 16pt; font-weight: bold; color: #166534; }
    .seller .ln { font-size: 9.5pt; color: #555; line-height: 1.55; margin-top: 1mm; }
    .inv { text-align: right; }
    .inv .word { font-size: 20pt; font-weight: bold; color: #166534; letter-spacing: 1mm; }
    .inv .no { font-size: 10pt; color: #555; margin-top: 1.2mm; }
    table.meta { width: 100%; border-collapse: collapse; margin-top: 5mm; font-size: 10pt; }
    .meta td { border: 0.6pt solid #d1d5db; padding: 2.2mm 3mm; }
    .meta .k { font-weight: bold; background: #f0fdf4; width: 34mm; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 6mm; }
    .items th { font-size: 9pt; text-transform: uppercase; letter-spacing: 0.6mm; color: #444;
                background: #f0fdf4; border: 0.6pt solid #d1d5db; padding: 2.4mm 2mm; text-align: left; }
    .items td { font-size: 10.5pt; padding: 2.8mm 2mm; border: 0.5pt solid #e5e7eb; }
    .items .r { text-align: right; }
    .totals { margin-top: 5mm; margin-left: auto; width: 82mm; font-size: 10.5pt; }
    .totals .t { display: flex; justify-content: space-between; padding: 1.8mm 2mm; }
    .totals .grand { border-top: 1.2pt solid #166534; font-weight: bold; font-size: 12pt; margin-top: 1.4mm; padding-top: 2.4mm; color: #166534; }
    .words { margin-top: 4mm; font-size: 9.5pt; color: #444; font-style: italic; }
    .sign { margin-top: 12mm; text-align: right; font-size: 10.5pt; }
    .sign .s { border-top: 0.7pt solid #333; display: inline-block; padding-top: 1.4mm; min-width: 50mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="top">
    <div class="seller">
      <div class="nm">[Business / School Name]</div>
      <div class="ln">[Address] &middot; Phone: [number]<br>NTN / Reg: [number]</div>
    </div>
    <div class="inv">
      <div class="word">TAX INVOICE</div>
      <div class="no">No: [INV-___] &middot; Date: [DD-MM-YYYY]</div>
    </div>
  </div>
  <table class="meta">
    <tr><td class="k">Bill To</td><td>[Client name &amp; address]</td></tr>
    <tr><td class="k">For</td><td>[Fee month / service period]</td></tr>
  </table>
  <table class="items">
    <tr><th>#</th><th>Description</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr>
    <tr><td>1</td><td>[Item / fee description]</td><td class="r">[1]</td><td class="r">[2,000]</td><td class="r">[2,000]</td></tr>
  </table>
  <div class="totals">
    <div class="t"><span>Subtotal</span><span>[2,000]</span></div>
    <div class="t"><span>Tax ([0]%)</span><span>[0]</span></div>
    <div class="t grand"><span>Total Payable</span><span>[2,000]</span></div>
  </div>
  <div class="words">Amount in words: [two thousand rupees only].</div>
  <div class="sign"><span class="s">Authorised signature</span></div>
</div>
</body></html>""",
)

_register(
    "tpl_invoice_detailed",
    "Invoice — Detailed Items",
    "invoice",
    "Itemized billing: description column, per-item notes aur payment-terms block ke sath.",
    "#854d0e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Detailed Invoice</title><style>
""" + _page_css(
    "#854d0e", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 13mm 15mm; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; }
    .nm { font-size: 17pt; font-weight: bold; color: #854d0e; }
    .ln { font-size: 9.5pt; color: #555; margin-top: 1mm; line-height: 1.6; }
    .invno { text-align: right; font-size: 10.5pt; line-height: 1.7; }
    .invno b { font-size: 13pt; color: #854d0e; }
    .party { margin-top: 6mm; font-size: 10.5pt; }
    .party b { font-size: 11.5pt; }
    table.items { width: 100%; border-collapse: collapse; margin-top: 6mm; }
    .items th { font-size: 9pt; text-transform: uppercase; letter-spacing: 0.6mm; color: #854d0e;
                border-bottom: 1.2pt solid #854d0e; padding: 2.4mm 2mm; text-align: left; }
    .items td { font-size: 10.5pt; padding: 3mm 2mm; border-bottom: 0.4pt solid #e7e5e4; vertical-align: top; }
    .items .d { color: #555; font-size: 9.5pt; margin-top: 0.8mm; }
    .items .r { text-align: right; }
    .totals { margin-top: 5mm; margin-left: auto; width: 74mm; font-size: 11pt; }
    .totals .t { display: flex; justify-content: space-between; padding: 1.8mm 2mm; }
    .totals .grand { border-top: 1.2pt solid #854d0e; font-weight: bold; font-size: 12.5pt; padding-top: 2.4mm; }
    .terms { margin-top: 8mm; border: 0.8pt dashed #854d0e; border-radius: 2mm;
             padding: 3.5mm 4.5mm; font-size: 10pt; line-height: 1.7; }
    .terms .t { font-weight: bold; color: #854d0e; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <div>
      <div class="nm">[Business Name]</div>
      <div class="ln">[Address line]<br>Phone: [number] &middot; Email: [email]</div>
    </div>
    <div class="invno"><b>INVOICE</b><br>No: [INV-___]<br>Date: [DD-MM-YYYY]<br>Due: [DD-MM-YYYY]</div>
  </div>
  <div class="party">Billed to: <b>[Client Name]</b> &middot; [Class / account reference]</div>
  <table class="items">
    <tr><th>#</th><th>Item &amp; description</th><th class="r" style="width:16mm">Qty</th>
        <th class="r" style="width:22mm">Rate</th><th class="r" style="width:26mm">Amount</th></tr>
    <tr><td>1</td><td>[Item name]<div class="d">[One line describing what was provided.]</div></td>
        <td class="r">[1]</td><td class="r">[1,500]</td><td class="r">[1,500]</td></tr>
    <tr><td>2</td><td>[Item name]<div class="d">[One line describing what was provided.]</div></td>
        <td class="r">[2]</td><td class="r">[400]</td><td class="r">[800]</td></tr>
  </table>
  <div class="totals">
    <div class="t"><span>Subtotal</span><span>[2,300]</span></div>
    <div class="t grand"><span>Total</span><span>[2,300]</span></div>
  </div>
  <div class="terms"><span class="t">Payment terms:</span> [due within 7 days &middot; bank
    account or cash at the office]. Late payments may carry a [___] fee.</div>
</div>
</body></html>""",
)

_register(
    "tpl_invoice_receipt",
    "Invoice — Payment Receipt",
    "invoice",
    "Simple money-received receipt: received-from block, amount box, do signatures.",
    "#065f46",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Payment Receipt</title><style>
""" + _page_css(
    "#065f46", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 14mm 16mm; }
    .mast { display: flex; justify-content: space-between; align-items: center;
            border-bottom: 1.6mm solid #065f46; padding-bottom: 4mm; }
    .org { font-size: 16pt; font-weight: bold; color: #065f46; }
    .org-sub { font-size: 9.5pt; color: #555; margin-top: 1mm; }
    .rword { font-size: 20pt; font-weight: bold; color: #065f46; letter-spacing: 2mm; }
    .no { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 4mm; }
    .grid { display: grid; grid-template-columns: 26mm 1fr; row-gap: 0; margin-top: 6mm; font-size: 11.5pt; }
    .grid .k { color: #555; padding: 2.8mm 0; border-bottom: 0.4pt dotted #bbb; }
    .grid .v { font-weight: bold; padding: 2.8mm 0; border-bottom: 0.4pt dotted #bbb; }
    .amtbox { margin-top: 7mm; border: 1.2pt solid #065f46; border-radius: 2.5mm;
              padding: 4mm 6mm; display: flex; justify-content: space-between; align-items: center; }
    .amtbox .k { font-size: 11pt; font-weight: bold; color: #065f46; }
    .amtbox .v { font-size: 17pt; font-weight: bold; }
    .words { margin-top: 3mm; font-size: 10.5pt; font-style: italic; color: #444; }
    .sign { margin-top: 14mm; display: flex; justify-content: space-between; font-size: 10.5pt; }
    .sign .s { border-top: 0.7pt solid #333; padding-top: 1.4mm; width: 50mm; text-align: center; }
""") + """
</style></head><body>
<div class="page">
  <div class="mast">
    <div><div class="org">[School / Business Name]</div><div class="org-sub">[Address line]</div></div>
    <div class="rword">RECEIPT</div>
  </div>
  <div class="no"><span>Receipt No: [RC-___]</span><span>Date: [DD-MM-YYYY]</span></div>
  <div class="grid">
    <div class="k">Received from</div><div class="v">[Payer's full name]</div>
    <div class="k">Toward</div><div class="v">[Fee / item the money is for]</div>
    <div class="k">Class / Account</div><div class="v">[Class or account no.]</div>
    <div class="k">Payment mode</div><div class="v">[Cash / Bank transfer / JazzCash]</div>
  </div>
  <div class="amtbox"><span class="k">Amount Received</span><span class="v">Rs. [5,000]</span></div>
  <div class="words">Rupees [five thousand only].</div>
  <div class="sign"><span class="s">Received by</span><span class="s">Payer's signature</span></div>
</div>
</body></html>""",
)

# ---------------------------------------------------------------------------
# GENERAL — 4 clean starting points for "Other / General"
# ---------------------------------------------------------------------------
_register(
    "tpl_general_clean",
    "Document — Clean Minimal",
    "general",
    "Clean minimal A4 sheet: strong title, khuli body — taqreeban har request ke liye theek.",
    "#18181b",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Document</title><style>
""" + _page_css(
    "#18181b", "#fff", "Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 16mm 18mm; }
    .kicker { font-size: 10pt; letter-spacing: 1.8mm; text-transform: uppercase; color: #777; }
    h1 { font-size: 24pt; margin-top: 3mm; }
    .rule { width: 34mm; height: 0.8mm; background: #18181b; margin-top: 3mm; }
    .body p { font-size: 11.5pt; line-height: 1.9; margin-top: 4mm; text-align: justify; }
    .meta { margin-top: 8mm; font-size: 10.5pt; color: #555; display: flex; justify-content: space-between; }
""") + """
</style></head><body>
<div class="page">
  <div class="kicker">[Document type]</div>
  <h1>[Document Title]</h1>
  <div class="rule"></div>
  <div class="body">
    <p>[First paragraph — the main content, written plainly.]</p>
    <p>[Second paragraph — the details.]</p>
  </div>
  <div class="meta"><span>[Name]</span><span>Date: [DD-MM-YYYY]</span></div>
</div>
</body></html>""",
)

_register(
    "tpl_general_serif",
    "Document — Formal Serif",
    "general",
    "Formal serif document, center wala masthead — har maqsad ke liye official tone.",
    "#44403c",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Formal Document</title><style>
""" + _page_css(
    "#44403c", "#fff", "Georgia, 'Times New Roman', serif",
    """
    .page { padding: 16mm 19mm; }
    .mast { text-align: center; border-bottom: 1.8pt double #44403c; padding-bottom: 4mm; }
    .org { font-size: 14pt; font-weight: bold; letter-spacing: 0.4mm; }
    .doc-type { font-size: 10.5pt; letter-spacing: 2mm; text-transform: uppercase; color: #666; margin-top: 1.6mm; }
    h1 { text-align: center; font-size: 17pt; margin-top: 7mm; text-decoration: underline; text-underline-offset: 1.4mm; }
    .body p { font-size: 11.5pt; line-height: 1.95; margin-top: 4.4mm; text-align: justify; }
    .meta { margin-top: 10mm; display: flex; justify-content: space-between; font-size: 10.5pt; }
""") + """
</style></head><body>
<div class="page">
  <div class="mast">
    <div class="org">[School / Organization Name]</div>
    <div class="doc-type">[Record / Certificate / Statement]</div>
  </div>
  <h1>[Document Title]</h1>
  <div class="body">
    <p>[The formal body — the facts, written respectfully and in order.]</p>
    <p>[Second paragraph — supporting details, names and dates.]</p>
  </div>
  <div class="meta"><span>Ref: [___]</span><span>Date: [DD-MM-YYYY]</span></div>
</div>
</body></html>""",
)

_register(
    "tpl_general_accent",
    "Document — Modern Accent",
    "general",
    "Modern sheet: colored header band aur tidy content blocks ke sath.",
    "#0f766e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Accent Document</title><style>
""" + _page_css(
    "#0f766e", "#fff", "'Trebuchet MS', 'Segoe UI', Arial, sans-serif",
    """
    .page { padding: 0; }
    .band { background: #0f766e; color: #fff; padding: 9mm 16mm; }
    .band .t { font-size: 20pt; font-weight: bold; }
    .band .s { font-size: 10.5pt; opacity: 0.85; margin-top: 1.4mm; }
    .content { padding: 8mm 16mm; }
    .block { margin-top: 5mm; }
    .block .h { font-size: 12pt; font-weight: bold; color: #0f766e;
                border-left: 1.6mm solid #0f766e; padding-left: 3mm; }
    .block p { font-size: 11pt; line-height: 1.8; margin-top: 2.2mm; text-align: justify; }
    .meta { margin-top: 9mm; border-top: 0.4pt solid #ccc; padding-top: 3mm;
            display: flex; justify-content: space-between; font-size: 10pt; color: #555; }
""") + """
</style></head><body>
<div class="page">
  <div class="band">
    <div class="t">[Document Title]</div>
    <div class="s">[Organization] &middot; [Date]</div>
  </div>
  <div class="content">
    <div class="block"><div class="h">[Section one]</div>
      <p>[The content of the first section.]</p></div>
    <div class="block"><div class="h">[Section two]</div>
      <p>[The content of the second section.]</p></div>
    <div class="meta"><span>[Name / Designation]</span><span>Page 1 of 1</span></div>
  </div>
</div>
</body></html>""",
)

_register(
    "tpl_general_twocol",
    "Document — Two-Column",
    "general",
    "Two-column A4 layout — lists, comparisons ya dense notes side by side.",
    "#92400e",
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Two-Column Document</title><style>
""" + _page_css(
    "#92400e", "#fff", "'Helvetica Neue', Arial, 'Segoe UI', sans-serif",
    """
    .page { padding: 13mm 15mm; }
    .head { border-bottom: 1.6pt solid #92400e; padding-bottom: 3mm; }
    h1 { font-size: 18pt; color: #92400e; }
    .sub { font-size: 10.5pt; color: #555; margin-top: 1mm; }
    .cols { column-count: 2; column-gap: 8mm; column-rule: 0.4pt solid #ddd; margin-top: 5mm; }
    .item { break-inside: avoid; margin-bottom: 4.5mm; }
    .item .h { font-size: 11pt; font-weight: bold; color: #92400e; }
    .item p { font-size: 10pt; line-height: 1.7; margin-top: 1.2mm; }
""") + """
</style></head><body>
<div class="page">
  <div class="head">
    <h1>[Document Title]</h1>
    <div class="sub">[Subtitle or date line]</div>
  </div>
  <div class="cols">
    <div class="item"><div class="h">[Point one]</div><p>[Its text.]</p></div>
    <div class="item"><div class="h">[Point two]</div><p>[Its text.]</p></div>
    <div class="item"><div class="h">[Point three]</div><p>[Its text.]</p></div>
    <div class="item"><div class="h">[Point four]</div><p>[Its text.]</p></div>
    <div class="item"><div class="h">[Point five]</div><p>[Its text.]</p></div>
    <div class="item"><div class="h">[Point six]</div><p>[Its text.]</p></div>
  </div>
</div>
</body></html>""",
)


def templates_catalog() -> List[Dict[str, Any]]:
    """The full catalog — metadata AND the complete html (the carousel
    thumbnails render the same document the teacher will get)."""
    return [
        {
            "id": t["id"],
            "name": t["name"],
            "category": t["category"],
            "description": t["description"],
            "accent": t["accent"],
            "html": t["html"],
        }
        for t in _TEMPLATE_DEFS
    ]


_TEMPLATE_INDEX: Dict[str, Dict[str, str]] = {t["id"]: t for t in _TEMPLATE_DEFS}


def template_html(template_id: str) -> Tuple[Optional[str], Optional[str]]:
    """(html, canonical_id) for a pick; None when unknown — the author call
    then starts from a blank A4 sheet and the engine's own design judgment."""
    t = _TEMPLATE_INDEX.get((template_id or "").strip())
    if not t:
        return None, None
    return t["html"], t["id"]


def template_ids() -> List[str]:
    return [t["id"] for t in _TEMPLATE_DEFS]


# ---------------------------------------------------------------------------
# THE MAX-7 QUESTION SETS (the guided onboarding's deterministic fallback):
# when the model forgets to speak the <guided_onboarding> block, the flow net
# synthesizes the form from THESE server-owned fields — the strict UX flow
# (templates + at most 7 questions) then cannot be skipped by model noise.
# Each field: id / label / placeholder / type (text|date) / required.
# ---------------------------------------------------------------------------

def _q(fid: str, label: str, placeholder: str, ftype: str = "text", required: bool = True) -> Dict[str, Any]:
    return {
        "id": fid,
        "label": label,
        "placeholder": placeholder,
        "type": ftype,
        "required": required,
    }


_DEFAULT_QUESTIONS: Dict[str, List[Dict[str, Any]]] = {
    "cover": [
        _q("topic", "Topic / Title", "jaise: Photosynthesis — ek project report"),
        _q("subject", "Subject", "jaise: Biology"),
        _q("student_name", "Student ka naam", "Poora naam"),
        _q("school_name", "School ka naam", "jaise: Government High School"),
        _q("submitted_to", "Kis ko submit karna hai (teacher)", "Teacher ka naam", required=False),
        _q("date", "Date", "Aaj ki date", ftype="date"),
        _q("notes", "Extra details", "Roll no, section, session…", required=False),
    ],
    "exam": [
        _q("title", "Paper ka title", "jaise: First Term Examination 2026"),
        _q("class_or_grade", "Class", "jaise: Class 8"),
        _q("subject_name", "Subject", "jaise: Sindhi"),
        _q("total_marks", "Total marks", "jaise: 50"),
        _q("topics", "Topics / chapters", "Questions kya cover karein?", required=False),
        _q("date", "Exam date", "Aaj ki date", ftype="date", required=False),
    ],
    "worksheet": [
        _q("topic", "Worksheet topic", "jaise: Addition ki practice"),
        _q("class_or_grade", "Class", "jaise: Class 3"),
        _q("subject_name", "Subject", "jaise: Math", required=False),
        _q("student_name", "Sheet par naam ki line", "Student ka naam", required=False),
        _q("date", "Date", "Aaj ki date", ftype="date", required=False),
        _q("notes", "Extra details", "Exercises ki tadaad, difficulty…", required=False),
    ],
    "letter": [
        _q("recipient", "Kis ke naam", "jaise: The Headmaster"),
        _q("subject", "Subject line", "jaise: Teen din ki leave ki request"),
        _q("sender_name", "Aap ka naam", "Aap ka poora naam"),
        _q("organization", "School / Company", "jaise: Rainbow Public School"),
        _q("date", "Date", "Aaj ki date", ftype="date"),
        _q("notes", "Kaunse points include karne hain?", "Ek line kafi hai", required=False),
    ],
    "application": [
        _q("recipient", "Kis ke naam", "jaise: The Principal"),
        _q("subject", "Subject (request kya hai)", "jaise: Mere bete ki sick leave"),
        _q("sender_name", "Aap ka naam", "Poora naam"),
        _q("reason", "Wajah / details", "Ek ya do lines"),
        _q("date", "Date", "Aaj ki date", ftype="date"),
        _q("organization", "School / Company", "jaise: City School", required=False),
    ],
    "notice": [
        _q("title", "Notice ka title", "jaise: Parent–Teacher Meeting"),
        _q("body", "Announcement kya hai?", "Is mein kya likhna hai?"),
        _q("organization", "School / Organization", "Kaun issue karega?"),
        _q("date", "Date", "Aaj ki date", ftype="date"),
        _q("notes", "Extra details", "Time, venue, contact…", required=False),
    ],
    "certificate": [
        _q("recipient_name", "Kis ke liye hai", "Certificate par poora naam"),
        _q("achievement", "Kis wajah se", "jaise: recitation contest jeetna"),
        _q("organization", "School / Organization", "Kaun award karega?"),
        _q("date", "Date", "Aaj ki date", ftype="date"),
        _q("notes", "Extra details", "Session, signatures…", required=False),
    ],
    "invoice": [
        _q("business_name", "Business ka naam", "Kaun bill kar raha hai"),
        _q("client", "Bill kis ke naam", "Client ka naam"),
        _q("items", "Items / services", "Har line par ek, rate ke sath"),
        _q("amount", "Total amount", "jaise: Rs. 5,000"),
        _q("date", "Invoice date", "Aaj ki date", ftype="date"),
        _q("notes", "Payment terms", "jaise: 7 din ke andar due", required=False),
    ],
}
_DEFAULT_QUESTIONS["general"] = [
    _q("topic", "Document kis baare mein hai?", "Title ya maqsad"),
    _q("name", "Document par naam", "Student ya person ka naam", required=False),
    _q("organization", "School / Company", "Header ki line", required=False),
    _q("date", "Date", "Aaj ki date", ftype="date", required=False),
    _q("notes", "Kuch aur?", "Details jo AI ko include karni hain", required=False),
]


def default_questions(category: str) -> List[Dict[str, Any]]:
    """The question set for a document category (max 7); 'general' is the
    fallback for every unknown category."""
    return [dict(q) for q in _DEFAULT_QUESTIONS.get((category or "").strip(), [])] or [
        dict(q) for q in _DEFAULT_QUESTIONS["general"]
    ]


def question_sets() -> Dict[str, List[Dict[str, Any]]]:
    """EVERY category's default question set, keyed by category id — the
    server-owned source for the ask-first card: the teacher taps the type
    and THAT category's questions open (the client never invents fields)."""
    return {c["id"]: default_questions(c["id"]) for c in categories()}


__all__ = [
    "CATALOG_VERSION",
    "categories",
    "default_questions",
    "question_sets",
    "template_html",
    "template_ids",
    "templates_catalog",
]
