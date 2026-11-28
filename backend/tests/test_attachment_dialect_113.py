"""#113 — THE REAL FILE DIALECT PINS (the "still didn't read and researched" round).

User mandate (2026-12): "still didn't read and researcheed. fix this and
update to vercel and github".

The #110 parser was built against an imagined dialect and was never pinned
against the teacher's REAL attached specimen (upload/urud-paper.txt — the
BSEK اِسلامیات لازمی paper). Four silent deaths lived on the real file:

1. THE BARE ANCHOR: the real file prints "سوال نمبر 2" ALONE on its line —
   the anchor regex required a terminator punct `[:.)-]` after the number,
   so ZERO question groups matched and the file parsed to None.
2. THE MCQ LABEL: the real file's objective part reads "معروضی سوالات" —
   the MCQ regex only knew "کثیر الانتخابی/objective/mcqs", so the
   15-mark MCQ part never parsed either.
3. THE ONE-LINE ITEM RUN: the real file prints whole item runs on ONE
   line — "(i) ... (ii) ... (vi)" — the line-start count saw only the
   first item, attempt collapsed to 1, and per=18 (>15) killed Q4/Q7.
4. THE DEAD TOTAL LAW: _pattern_num caps counts at 60 (a question-count
   cap), but the stated-total law fed the paper's TOTAL (75) through it —
   75 > 60 -> None -> the mismatch check NEVER fired and a misread
   41-mark shape rode on as the "attachment's" law.

These pins ride the teacher's REAL text verbatim. A dialect that cannot
parse the file the teacher actually attaches is not a parser."""
import re

import pytest

from app.services import compose_agent as ca
from app.services import paper_blueprint as pb


# The teacher's REAL attached specimen (upload/urud-paper.txt, verbatim —
# the exact bytes the "didn't read the .txt" verdict was about).
REAL_SPECIMEN = """اسلامیات لازمی
جماعت: نہم | وقت: ۳ گھنٹے | کل نمبر: ۷۵

حصہ "الف" — معروضی سوالات — نمبر: ۱۵
ہدایات: (i) تمام سوالات کے جواب دیں۔ (ii) سوال دہرانے کی ضرورت نہیں، صرف درست جواب کا نمبر لکھیں۔ (iii) ہر سوال کا ایک نمبر ہے۔
سوال نمبر ۱
(i) درسی کتاب کی آیت نمبر ۲۰ (سورۃ الحج: ۴۱) کا مرکزی مفہوم کیا ہے؟
(A) نماز کا حکم (B) عدل و انصاف (C) صبر و تقویٰ (D) جہاد
(ii) آیت نمبر ۱۶ (سورۃ التوبہ: ۲۴) میں کن رشتوں سے بچنے کا ذکر ہے؟
(A) والدین (B) بھائی بہن (C) بیوی بچے (D) تمام مذکورہ
(iii) آیت نمبر ۱۷ (سورۃ التوبہ: ۳۳) کس دین کو غالب آنے کی خبر دیتی ہے؟
(A) اسلام (B) یہودیت (C) عیسائیت (D) مجوسیت
(iv) صحیح مسلم (حدیث ۲۵۶۴) کے مطابق سب سے بہتر جہاد کون سا ہے؟
(A) نفسِ امارہ کے خلاف (B) کفار کے خلاف (C) زبان کے خلاف (D) مال کے خلاف
(v) درسی کتاب کی حدیث نمبر ۲۴ (صحیح البخاری: ۶۱۳۸) کس موضوع سے متعلق ہے؟

حصہ "ب" — کل نمبر: ۳۰
سوال نمبر ۲ — درج ذیل میں سے کسی دو آیات کا ترجمہ کیجیے (۰۶ نمبر)
(الف) سورۃ التوبہ: ۲۴ — اُلَم یَأْنِ الَّذِینَ ... (ب) سورۃ الحج: ۳۹ اُذِنَ لِلَّذِینَ یُقَاتَلُونَ ... (ج) سورۃ التوبہ: ۳۳
سوال نمبر ۳ — درج ذیل احادیث میں سے کسی دو کا ترجمہ کیجیے (۰۶ نمبر)
اُطْلُبُوا الْعِلْمَ وَلَوْ بِالصِّينِ ...
سوال نمبر ۴ — نو میں سے کسی چھے سوالات کے مختصر جوابات لکھیں (۱۸ نمبر)
(i) مقاصدِ بعثت کیا ہے؟ (ii) ہجرتِ مدینہ کے اسباب۔ (iii) عدلِ اجتماعی سے کیا مراد ہے؟ (iv) توحید کی اقسام۔ (v) صلہ رحمی۔ (vi) شرک سے کیا مراد ہے؟

حصہ "ج" — کل نمبر: ۳۰
سوال نمبر ۵ — درج ذیل میں سے کسی ایک آیت کا ترجمہ اور تشریح کیجیے (ترجمہ ۳ + تشریح ۴ = ۷ نمبر)
سوال نمبر ۶ — درج ذیل میں سے کسی ایک حدیث کا ترجمہ اور تشریح کیجیے (۷ نمبر)
سوال نمبر ۷ — درج ذیل میں سے کسی دو سوالات کے تفصیلی جوابات لکھیں (۱۶ نمبر)
(i) نماز کی اہمیت — عمادِ دین۔ (ii) احترامِ انسانیت پر نوٹ لکھیں۔ (iii) رحمۃ للعالمین ﷺ۔ (iv) سیدنا امام حسینؓ کا تعارف۔
"""


def test_real_bsek_specimen_parses_exactly():
    """THE teacher's real file -> the EXACT stated shape, arithmetic closed:
    15 + 6 + 6 + 18 + 7 + 7 + 16 = 75 = the printed کل نمبر. Every group's
    verbatim instruction rides (the file's words are the authority)."""
    pat = pb.parse_attachment_pattern(REAL_SPECIMEN)
    assert pat is not None, "the real specimen parsed to None — the dialect is unread"
    assert pat["origin"] == "attachment"
    assert pat["total"] == 75
    secs = pat["sections"]
    assert [s["marks"] for s in secs] == [15, 6, 6, 18, 7, 7, 16]
    # the MCQ part: معروضی سوالات — نمبر: ۱۵ is BOTH the count and the total
    assert secs[0]["kind"] == "mcq"
    assert secs[0]["question_count"] == 15 and secs[0]["per_question_marks"] == 1
    assert "معروضی" in secs[0]["instruction"]
    # the attempt rules the file prints, read from its own words
    assert [s["attempt_count"] for s in secs] == [15, 2, 2, 6, 1, 1, 2]
    # Q4: نو میں سے کسی چھے — the one-line item run counts ALL six items
    assert secs[3]["attempt_count"] == 6 and secs[3]["per_question_marks"] == 3
    # Q7: کسی دو of (i)-(iv) — 2 x 8 = 16
    assert secs[6]["attempt_count"] == 2 and secs[6]["per_question_marks"] == 8
    # verbatim instruction lines ride every group (the renderer prints them)
    assert "کسی دو آیات" in secs[1]["instruction"]
    assert "کسی چھے سوالات" in secs[3]["instruction"]


def test_stated_total_law_rejects_a_misread_shape():
    """THE WIDE-CAP PIN: the law reads the stated total (75) through a cap
    that question counts use (60) — 75 > 60 -> None -> the mismatch check
    silently never fired and a misread 41-mark shape rode on. With the cap
    fixed, a parse whose groups do NOT sum to the printed total is
    REJECTED, never shipped as the attachment's authority."""
    # the same file with Q4's and Q7's marks lines REMOVED -> groups sum to
    # 41, the file still prints کل نمبر: 75 -> the law must refuse
    doctored = REAL_SPECIMEN
    doctored = doctored.replace(
        "سوال نمبر ۴ — نو میں سے کسی چھے سوالات کے مختصر جوابات لکھیں (۱۸ نمبر)",
        "سوال نمبر ۴ — نو میں سے کسی چھے سوالات کے مختصر جوابات لکھیں",
    )
    doctored = doctored.replace(
        "سوال نمبر ۷ — درج ذیل میں سے کسی دو سوالات کے تفصیلی جوابات لکھیں (۱۶ نمبر)",
        "سوال نمبر ۷ — درج ذیل میں سے کسی دو سوالات کے تفصیلی جوابات لکھیں",
    )
    assert pb.parse_attachment_pattern(doctored) is None, (
        "a 41-mark misread rode past a file that prints 75 — the total law is dead"
    )


def test_count_cap_stays_for_question_counts():
    """The 1..60 cap is the QUESTION-COUNT law and stays: a count token of
    75 is junk; only the stated-TOTAL path rides the wide 200 bound."""
    assert pb._pattern_num("75") is None
    assert pb._pattern_num("18") == 18
    assert pb._pattern_num_bounded("75", 200) == 75
    assert pb._pattern_num_bounded("300", 200) is None


def test_urdu_paper_ask_seeds_the_exam_gate():
    """THE SEED PIN: the Urdu ask "پرچہ بنائیں" is an exam ask. The seed
    only knew پرچو/پرڪو — an Urdu-script paper ask read as NO exam at all:
    the blueprint, the research gate, the attachment parse and the v2
    engine all stayed dark (the exact "didn't read and didn't research"
    verdict). پرچہ/پرچه/پرچے now seed."""
    assert ca._exam_ask("اسلامیات لازمی کا پرچہ بنائیں جماعت نہم")
    assert ca._exam_ask("مجھے اسلامیات کا پرچہ چاہیے")
    assert ca._exam_ask("is file jaisa اسلامیات کا paper banao")
    # non-paper asks stay out (the conservative seed law holds)
    assert not ca._exam_ask("اسلامیات کا سبق سمجھاؤ")
    assert not ca._exam_ask("اس نوٹ کا خلاصہ لکھو")


def test_resolver_rides_the_real_attachment_as_top_authority():
    """THE LADDER PIN with the real dialect: resolve_blueprint fed the
    real specimen's text returns the attachment's OWN shape (75, the seven
    groups) — never the generic coded tier (A10/B12/C28/50)."""
    ask = "اسلامیات لازمی کا پرچہ بنائیں جماعت نہم\n" + REAL_SPECIMEN
    pat = pb.parse_attachment_pattern(REAL_SPECIMEN)
    assert pat is not None
    bp = pb.resolve_blueprint(None, ask, {}, attachment_pattern=pat)
    assert bp is not None
    # the attachment's shape IS the plan: the arithmetic total and the
    # seven groups, never the generic coded tier (A10/B12/C28/50)
    assert bp.get("scheme_source") == "attachment"
    assert bp.get("total_marks") == 75
    assert [s.get("marks") for s in (bp.get("sections") or [])] == [
        15, 6, 6, 18, 7, 7, 16,
    ]


def test_non_paper_file_still_parses_to_none():
    """THE CONSERVATIVE LAW holds: a letter or notes file is not a paper —
    nothing invented, nothing reshaped."""
    letter = (
        "عزت مآب والد صاحب، السلام علیکم! آپ کی خط الواصل مضامین کو پڑھ کر "
        "بہت خوشی ہوئی۔ گھر کی حالت ٹھیک ہے، بچے پڑھائی میں مشغول ہیں۔ "
        "امتحانات قریب ہیں، دعا کیجیے۔ باقی کام باطل ہے۔ آپ کا فرمانبردار، "
        "محمد احمد، لاہور۔ تاریخ: ۱۲ مارچ ۲۰۲۶ء۔"
    )
    assert pb.parse_attachment_pattern(letter) is None
