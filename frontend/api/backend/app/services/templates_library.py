"""THE TEMPLATE LIBRARY — the visual designs the new-document flow starts from.

User mandate (the strict UX flow): before the AI generates a document, the UI
renders a horizontal carousel of VISUAL template cards; the teacher taps one
and its full HTML/CSS becomes the base the author engine builds on. The
library is SERVER-OWNED (one source of truth): GET /api/compose/templates
serves it, the carousel thumbnails render the same HTML the document will
use, and every author call receives the picked template's complete HTML.

Every template is a SELF-CONTAINED A4 document: strict 210mm x 297mm sheets,
`@page { size: A4; margin: 0; }`, explicit page breaks — the preview and the
printout match 1:1. Placeholder content is real-shaped (the author engine
fills it from the teacher's answers) and honors the print-economy rules:
system font stacks, generous Naskh line-height for RTL, Eastern digits on
Sindhi/Urdu.
"""
from typing import Any, Dict, List, Optional, Tuple

CATALOG_VERSION = 1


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
# 1 — COVER PAGE (school project cover)
# ---------------------------------------------------------------------------
_register(
    "tpl_cover_classic",
    "Cover Page — Classic",
    "cover",
    "A formal school project cover: framed, centered, submitted-by / submitted-to blocks.",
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
    "Board-style exam: header block, section instructions, numbered questions with marks.",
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

# ---------------------------------------------------------------------------
# 3 — WORKSHEET (friendly primary style)
# ---------------------------------------------------------------------------
_register(
    "tpl_worksheet_friendly",
    "Worksheet — Friendly",
    "worksheet",
    "A warm primary-class worksheet: rounded card, name/date line, dotted answers.",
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
    "School letterhead letter: ref/date row, subject, body, signature block.",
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
    "The classic school application: To-block, subject, humble body, applicant line.",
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
    "A bold notice/circular: NOTICE masthead, date box, headline, body, authority line.",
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
    "An appreciation certificate: double ornate frame, script name, reason, seal lines.",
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
    "A clean invoice: seller/buyer blocks, items table, totals, note line.",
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
        _q("topic", "Topic / Title", "e.g. Photosynthesis — a project report"),
        _q("subject", "Subject", "e.g. Biology"),
        _q("student_name", "Student Name", "Full name"),
        _q("school_name", "School Name", "e.g. Government High School"),
        _q("submitted_to", "Submitted to (teacher)", "Teacher's name", required=False),
        _q("date", "Date", "Today", ftype="date"),
        _q("notes", "Extra details", "Roll no, section, session…", required=False),
    ],
    "exam": [
        _q("title", "Paper title", "e.g. First Term Examination 2026"),
        _q("class_or_grade", "Class / Grade", "e.g. Class 8"),
        _q("subject_name", "Subject", "e.g. Sindhi"),
        _q("total_marks", "Total marks", "e.g. 50"),
        _q("topics", "Topics / chapters", "What should the questions cover?", required=False),
        _q("date", "Exam date", "Today", ftype="date", required=False),
    ],
    "worksheet": [
        _q("topic", "Worksheet topic", "e.g. Addition practice"),
        _q("class_or_grade", "Class / Grade", "e.g. Class 3"),
        _q("subject_name", "Subject", "e.g. Math", required=False),
        _q("student_name", "Name line on the sheet", "Student's name", required=False),
        _q("date", "Date", "Today", ftype="date", required=False),
        _q("notes", "Extra details", "Number of exercises, difficulty…", required=False),
    ],
    "letter": [
        _q("recipient", "Addressed to", "e.g. The Headmaster"),
        _q("subject", "Subject line", "e.g. Request for three days' leave"),
        _q("sender_name", "Your name", "Sender's full name"),
        _q("organization", "School / Company", "e.g. Rainbow Public School"),
        _q("date", "Date", "Today", ftype="date"),
        _q("notes", "Key points to include", "One line is enough", required=False),
    ],
    "application": [
        _q("recipient", "Addressed to", "e.g. The Principal"),
        _q("subject", "Subject (the request)", "e.g. Sick leave for my son"),
        _q("sender_name", "Your name", "Full name"),
        _q("reason", "Reason / details", "One or two lines"),
        _q("date", "Date", "Today", ftype="date"),
        _q("organization", "School / Company", "e.g. City School", required=False),
    ],
    "notice": [
        _q("title", "Notice title", "e.g. Parent–Teacher Meeting"),
        _q("body", "The announcement", "What should it say?"),
        _q("organization", "School / Organization", "Who issues it"),
        _q("date", "Date", "Today", ftype="date"),
        _q("notes", "Extra details", "Time, venue, contact…", required=False),
    ],
    "certificate": [
        _q("recipient_name", "Who is it for", "Full name on the certificate"),
        _q("achievement", "For what", "e.g. winning the recitation contest"),
        _q("organization", "School / Organization", "Who awards it"),
        _q("date", "Date", "Today", ftype="date"),
        _q("notes", "Extra details", "Session, signatures…", required=False),
    ],
    "invoice": [
        _q("business_name", "Business name", "Who is billing"),
        _q("client", "Billed to", "Client name"),
        _q("items", "Items / services", "One per line, with prices"),
        _q("amount", "Total amount", "e.g. Rs. 5,000"),
        _q("date", "Invoice date", "Today", ftype="date"),
        _q("notes", "Payment terms", "e.g. Due in 7 days", required=False),
    ],
}
_DEFAULT_QUESTIONS["general"] = [
    _q("topic", "What is the document about?", "Title or purpose"),
    _q("name", "Name on the document", "Person / student", required=False),
    _q("organization", "School / Company", "Header line", required=False),
    _q("date", "Date", "Today", ftype="date", required=False),
    _q("notes", "Anything else", "Details the AI must include", required=False),
]


def default_questions(category: str) -> List[Dict[str, Any]]:
    """The question set for a document category (max 7); 'general' is the
    fallback for every unknown category."""
    return [dict(q) for q in _DEFAULT_QUESTIONS.get((category or "").strip(), [])] or [
        dict(q) for q in _DEFAULT_QUESTIONS["general"]
    ]


__all__ = [
    "CATALOG_VERSION",
    "default_questions",
    "template_html",
    "template_ids",
    "templates_catalog",
]
