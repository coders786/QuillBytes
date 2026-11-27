"""edit_ops — the DETERMINISTIC conversational-edit worker.

Pins the worker's contract: real mutations, honest rejections, marks
discipline, and the no-input-mutation guarantee. These tests are the
"test until it is working" mandate — every op the engine can emit must
move EXACTLY the field it names and nothing else.
"""

import copy
import json

from app.services import edit_ops
from tests.test_compose import GOOD_PAPER
from tests.test_compose_agent import GOOD_DOCUMENT


def _paper():
    return json.loads(json.dumps(GOOD_PAPER))


def _doc():
    return json.loads(json.dumps(GOOD_DOCUMENT))


# ---------------------------------------------------------------------------
# header / totals
# ---------------------------------------------------------------------------

def test_set_header_changes_exactly_the_field():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [
        {"op": "set_header", "field": "date_or_session", "value": "25 March 2026"},
    ])
    assert out["artifact"]["header"]["date_or_session"] == "25 March 2026"
    # nothing else moved
    p["header"]["date_or_session"] = "25 March 2026"
    assert out["artifact"] == p
    assert len(out["applied"]) == 1
    assert out["rejected"] == []
    # the input was NEVER mutated in place
    assert "date_or_session" not in json.loads(json.dumps(GOOD_PAPER))["header"]


def test_set_header_rejects_unknown_field_and_no_change():
    out = edit_ops.apply_edit_ops(_paper(), [
        {"op": "set_header", "field": "not_a_field", "value": "x"},
        {"op": "set_header", "field": "subject_name", "value": "سنڌي لازمي"},
    ])
    assert len(out["rejected"]) == 2
    assert "unknown header field" in out["rejected"][0]["reason"]
    assert "already" in out["rejected"][1]["reason"]


def test_marks_edit_recomputes_total_deterministically():
    p = _paper()  # 20 questions x 1 mark (header's 50 is the stale label)
    out = edit_ops.apply_edit_ops(p, [
        {"op": "edit_question", "match": "سوال نمبر 3", "marks": 5},
    ])
    items = out["artifact"]["sections"][0]["items"]
    assert items[2]["assigned_marks"] == 5
    total = sum(i["assigned_marks"] for i in items if i.get("assigned_marks"))
    assert out["artifact"]["header"]["total_marks"] == total
    assert total == 24  # 19x1 + 5
    # the recompute is REPORTED, not silent
    assert any(a["op"] == "recompute_total" for a in out["applied"])


def test_remove_question_recomputes_total():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [{"op": "remove_question", "match": "۲"}])
    numbers = [i.get("question_number") for i in out["artifact"]["sections"][0]["items"]]
    assert "۲" not in numbers
    assert len(numbers) == 19
    assert out["artifact"]["header"]["total_marks"] == 19


def test_explicit_total_marks_beats_the_recompute():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [
        {"op": "edit_question", "match": "۱", "marks": 2},
        {"op": "set_total_marks", "value": 50},
    ])
    assert out["artifact"]["header"]["total_marks"] == 50


def test_edit_question_matches_eastern_digits_and_text():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [
        {"op": "edit_question", "match": "2", "text": "نيون سوال"},
    ])
    assert out["artifact"]["sections"][0]["items"][1]["question_text_verbatim"] == "نيون سوال"


def test_edit_question_rejects_missing_and_ambiguous_matches():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [
        {"op": "edit_question", "match": "سوال نمبر", "text": "x"},  # 19 hits
        {"op": "edit_question", "match": "۹۹۹", "marks": 3},  # absent
    ])
    assert len(out["rejected"]) == 2
    assert "not found" in out["rejected"][1]["reason"]


def test_add_question_appends_with_marks_and_reports_position():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [{
        "op": "add_question", "text": "سنڌ جي گادي جو هنڌ لکيو",
        "marks": 2, "options": ["حيدرآباد", "ڪراچي"],
    }])
    items = out["artifact"]["sections"][0]["items"]
    assert len(items) == 21
    assert items[-1]["question_text_verbatim"].startswith("سنڌ جي گادي")
    assert items[-1]["assigned_marks"] == 2
    assert out["artifact"]["header"]["total_marks"] == 22
    assert "position 21" in out["applied"][0]["detail"]


def test_add_question_after_anchor_lands_in_place():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [{
        "op": "add_question", "text": "نئون سوال", "after": "۱",
        "section": "حصو پهريون",
    }])
    items = out["artifact"]["sections"][0]["items"]
    assert items[1]["question_text_verbatim"] == "نئون سوال"
    assert len(items) == 21
    # no marks on the new question -> the total did NOT recompute
    assert out["artifact"]["header"]["total_marks"] == 50


def test_replace_text_hits_everywhere_and_counts():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [
        {"op": "replace_text", "find": "سوال نمبر", "replace": "سوال"},
    ])
    blob = json.dumps(out["artifact"], ensure_ascii=False)
    assert "سوال نمبر" not in blob
    assert blob.count("سوال") >= 19
    assert "19 places" in out["applied"][0]["detail"]


def test_rename_section_updates_title():
    p = _paper()
    out = edit_ops.apply_edit_ops(p, [{
        "op": "rename_section", "match": "حصو پهريون",
        "title": "حصو پهريون — چونڊ", "instructions": "پنج سوال حل ڪريو",
    }])
    sec = out["artifact"]["sections"][0]
    assert sec["section_title"] == "حصو پهريون — چونڊ"
    assert sec["section_instructions"] == "پنج سوال حل ڪريو"


def test_volatile_keys_survive_and_are_untouched():
    p = _paper()
    p["layout"] = {"columns": "two"}
    p["paper_set"] = [{"category": "easy", "paper": {}}]
    p["main_index"] = 0
    out = edit_ops.apply_edit_ops(p, [
        {"op": "set_header", "field": "date_or_session", "value": "1 May"},
        {"op": "replace_text", "find": "پبلس", "replace": "سٽي"},  # must NOT touch layout/set
    ])
    assert out["artifact"]["layout"] == {"columns": "two"}
    assert out["artifact"]["paper_set"] == p["paper_set"]
    assert out["artifact"]["main_index"] == 0
    assert out["artifact"]["header"]["institution_name_verbatim"] == "سٽي اسڪول"


def test_layout_key_not_clobbered_by_replace_text():
    p = {"header": {}, "sections": [], "layout": {"margins": "narrow"}}
    out = edit_ops.apply_edit_ops(p, [
        {"op": "replace_text", "find": "narrow", "replace": "wide"},
    ])
    assert out["artifact"]["layout"] == {"margins": "narrow"}
    assert out["rejected"][0]["reason"] == "'narrow' not found in the artifact"


# ---------------------------------------------------------------------------
# documents
# ---------------------------------------------------------------------------

def test_document_field_edit():
    out = edit_ops.apply_edit_ops(_doc(), [
        {"op": "set_document_field", "field": "subject_line",
         "value": "Subject: Application for five days' leave"},
    ], is_document=True)
    assert out["artifact"]["subject_line"].endswith("five days' leave")
    assert len(out["applied"]) == 1


def test_document_paragraph_ops():
    out = edit_ops.apply_edit_ops(_doc(), [
        {"op": "replace_paragraph",
         "find": "suffering from fever",
         "text": "I am suffering from viral fever and the doctor has advised rest."},
        {"op": "add_paragraph", "text": "My medical certificate is attached.",
         "after": "viral fever"},
        {"op": "remove_paragraph", "find": "Kindly grant me leave"},
    ], is_document=True)
    body = out["artifact"]["body"]
    assert body[0].startswith("I am suffering from viral")
    assert body[1] == "My medical certificate is attached."
    assert len(body) == 2


def test_document_rejects_paper_ops_and_vice_versa():
    out = edit_ops.apply_edit_ops(_doc(), [
        {"op": "edit_question", "match": "1", "marks": 2},
    ], is_document=True)
    assert out["rejected"][0]["reason"] == "unknown op for this artifact kind"

    out2 = edit_ops.apply_edit_ops(_paper(), [
        {"op": "set_document_field", "field": "title", "value": "x"},
    ])
    assert out2["rejected"][0]["reason"] == "unknown op for this artifact kind"


# ---------------------------------------------------------------------------
# honesty + safety
# ---------------------------------------------------------------------------

def test_empty_and_garbage_ops_never_mutate():
    p = _paper()
    before = copy.deepcopy(p)
    out = edit_ops.apply_edit_ops(p, [])
    assert out["applied"] == [] and out["artifact"] == p
    out3 = edit_ops.apply_edit_ops(p, "not a list")
    assert out3["artifact"] is None
    assert out3["rejected"][0]["reason"] == "ops is not a list"
    assert p == before


def test_input_artifact_never_mutated_even_on_partial_success():
    p = _paper()
    frozen = copy.deepcopy(p)
    out = edit_ops.apply_edit_ops(p, [
        {"op": "set_header", "field": "date_or_session", "value": "9 June"},
        {"op": "remove_question", "match": "does-not-exist"},
    ])
    assert p == frozen
    assert len(out["applied"]) == 1 and len(out["rejected"]) == 1


def test_artifact_sig_detects_change_and_equality():
    a = _paper()
    b = copy.deepcopy(a)
    assert edit_ops.artifacts_differ(a, b) is False
    b["header"]["date_or_session"] = "25 March"
    assert edit_ops.artifacts_differ(a, b) is True
    assert edit_ops.artifact_sig(None) == edit_ops.artifact_sig({})


def test_describe_report_reads_like_a_human():
    rep = {"applied": [{"detail": "date_or_session: None -> '25 March'"}],
           "rejected": []}
    assert "25 March" in edit_ops.describe_report(rep)
    rep2 = {"applied": [], "rejected": [{"reason": "question '9' not found"}]}
    assert "nothing applied" in edit_ops.describe_report(rep2)


# ---------------------------------------------------------------------------
# bulk keep / remove — the conversational-edit overhaul (user live failure:
# "sirf economy ke MCQs rakho" left BOTH topics on the page; the old op set
# could only remove questions one fragile match at a time)
# ---------------------------------------------------------------------------

def _topic_paper():
    """5 MCQs (3 economy, 2 other) + 2 descriptive (1 economy essay, 1 other)
    — the mixed paper shape behind the live two-page complaint."""
    return {
        "header": {"institution_name_verbatim": "Public School", "total_marks": 22},
        "sections": [
            {
                "section_title": "MCQs",
                "section_instructions": "Choose the correct answer",
                "items": [
                    {"question_number": "1", "question_text_verbatim": "Define economy and its main types", "options": ["A", "B", "C", "D"], "assigned_marks": 1},
                    {"question_number": "2", "question_text_verbatim": "The economy of Sindh depends on agriculture", "options": ["A", "B", "C", "D"], "assigned_marks": 1},
                    {"question_number": "3", "question_text_verbatim": "How does trade shape an economy", "options": ["A", "B", "C", "D"], "assigned_marks": 1},
                    {"question_number": "4", "question_text_verbatim": "Photosynthesis happens in leaves", "options": ["A", "B", "C", "D"], "assigned_marks": 1},
                    {"question_number": "5", "question_text_verbatim": "Name the continents of the world", "options": ["A", "B", "C", "D"], "assigned_marks": 1},
                ],
            },
            {
                "section_title": "Descriptive",
                "section_instructions": "Answer any two",
                "items": [
                    {"question_number": "6", "question_text_verbatim": "Write an essay on the economy of Pakistan", "options": [], "assigned_marks": 10},
                    {"question_number": "7", "question_text_verbatim": "Explain the water cycle with a diagram", "options": [], "assigned_marks": 8},
                ],
            },
        ],
    }


def test_keep_questions_keeps_only_the_matches_and_renumbers():
    """'sirf economy ke MCQs rakho' — the engine answers keep_questions with
    the economy numbers + only=mcq; the worker keeps EXACTLY those and
    removes the rest, renumbers 1..N and recomputes the total."""
    out = edit_ops.apply_edit_ops(_topic_paper(), [
        {"op": "keep_questions", "match": ["economy"], "only": "mcq"},
    ])
    secs = out["artifact"]["sections"]
    assert [s["section_title"] for s in secs] == ["MCQs"]  # emptied section dropped
    items = secs[0]["items"]
    assert [i["question_number"] for i in items] == ["1", "2", "3"]
    assert all("economy" in i["question_text_verbatim"].lower() for i in items)
    assert out["artifact"]["header"]["total_marks"] == 3
    (applied,) = [a for a in out["applied"] if a["op"] == "keep_questions"]
    assert "3 of 7" in applied["detail"] and "4 removed" in applied["detail"]
    # the input was never touched
    assert len(_topic_paper()["sections"][1]["items"]) == 2


def test_keep_questions_only_mcq_drops_descriptive_without_matches():
    out = edit_ops.apply_edit_ops(_topic_paper(), [{"op": "keep_questions", "only": "mcq"}])
    secs = out["artifact"]["sections"]
    assert [s["section_title"] for s in secs] == ["MCQs"]
    assert len(secs[0]["items"]) == 5
    assert [i["question_number"] for i in secs[0]["items"]] == ["1", "2", "3", "4", "5"]


def test_keep_questions_exact_numbers_win_over_substrings():
    out = edit_ops.apply_edit_ops(_topic_paper(), [
        {"op": "keep_questions", "match": ["1", "4"]},
    ])
    items = [i for s in out["artifact"]["sections"] for i in s["items"]]
    assert [i["question_number"] for i in items] == ["1", "2"]
    texts = [i["question_text_verbatim"] for i in items]
    assert "Define economy and its main types" in texts
    assert "Photosynthesis happens in leaves" in texts


def test_remove_questions_bulk_substring():
    out = edit_ops.apply_edit_ops(_topic_paper(), [{"op": "remove_questions", "match": ["economy"]}])
    items = [i for s in out["artifact"]["sections"] for i in s["items"]]
    assert len(items) == 3  # photosynthesis, continents, water cycle
    assert [i["question_number"] for i in items] == ["1", "2", "3"]
    assert all("economy" not in i["question_text_verbatim"].lower() for i in items)
    assert out["artifact"]["header"]["total_marks"] == 10  # 1+1+8
    (applied,) = [a for a in out["applied"] if a["op"] == "remove_questions"]
    assert "4" in applied["detail"] and "3" in applied["detail"]  # removed 4, 3 remain


def test_keep_questions_honest_rejection_when_nothing_matches():
    p = _topic_paper()
    frozen = copy.deepcopy(p)
    out = edit_ops.apply_edit_ops(p, [{"op": "keep_questions", "match": ["quantum"]}])
    assert out["applied"] == []
    assert "no question matches" in out["rejected"][0]["reason"]
    assert out["artifact"] == p == frozen  # keep-nothing removes nothing


def test_keep_questions_rejects_vague_ask():
    out = edit_ops.apply_edit_ops(_topic_paper(), [{"op": "keep_questions"}])
    assert out["applied"] == []
    assert "which questions" in out["rejected"][0]["reason"]


def test_renumber_uses_eastern_digit_style():
    """GOOD_PAPER numbers in eastern digits — removals renumber in the SAME
    script, never silently switching the paper to ASCII."""
    out = edit_ops.apply_edit_ops(_paper(), [{"op": "remove_questions", "match": ["۲", "۳"]}])
    nums = [i["question_number"] for i in out["artifact"]["sections"][0]["items"]]
    assert len(nums) == 18
    assert nums[0] == "۱" and nums[-1] == "۱۸"
    assert out["artifact"]["header"]["total_marks"] == 18


def test_keep_questions_renumber_false_preserves_numbers():
    out = edit_ops.apply_edit_ops(_topic_paper(), [
        {"op": "keep_questions", "match": ["1", "4"], "renumber": False},
    ])
    items = [i for s in out["artifact"]["sections"] for i in s["items"]]
    assert [i["question_number"] for i in items] == ["1", "4"]


# ---------------------------------------------------------------------------
# THE BULK WORKER POWERS — append_items / shuffle_items (the surgical
# skills' deterministic engines: add_questions / shuffle_questions).
# ---------------------------------------------------------------------------

def test_append_items_appends_renumbers_and_retotals():
    paper = _paper()
    frozen = copy.deepcopy(paper)
    out = edit_ops.append_items(paper, [
        {"question_text_verbatim": "NAYA 1", "options": ["a", "b"], "assigned_marks": 2},
        {"question_text_verbatim": "NAYA 2", "options": [], "assigned_marks": 3},
    ])
    items = [i for s in out["artifact"]["sections"] for i in s["items"]]
    assert len(items) == 22
    assert [i["question_text_verbatim"] for i in items[-2:]] == ["NAYA 1", "NAYA 2"]
    assert items[-1]["question_number"] == "۲۲"  # the paper's own eastern style
    assert out["artifact"]["header"]["total_marks"] == 25  # 20 + 2 + 3, the REAL sum
    assert any(a["op"] == "append_items" for a in out["applied"])
    assert paper == frozen  # the caller's dict is never touched


def test_append_items_unknown_section_is_rejected():
    out = edit_ops.append_items(_paper(), [{"question_text_verbatim": "X"}], "Science")
    assert out["applied"] == []
    assert "not found" in out["rejected"][0]["reason"]
    assert out["artifact"] is None  # nothing promoted


def test_append_items_empty_payload_is_rejected():
    out = edit_ops.append_items(_paper(), [{"options": ["a"]}, "junk"])
    assert out["applied"] == []
    assert "no usable new questions" in out["rejected"][0]["reason"]


def test_append_items_creates_a_section_for_a_bare_paper():
    bare = {"header": {}, "sections": []}
    out = edit_ops.append_items(bare, [{"question_text_verbatim": "First"}])
    assert len(out["artifact"]["sections"]) == 1
    assert out["artifact"]["sections"][0]["items"][0]["question_text_verbatim"] == "First"


def test_shuffle_items_preserves_content_and_numbering():
    paper = _paper()
    frozen = copy.deepcopy(paper)
    out = edit_ops.shuffle_items(paper, seed=1234)
    items = [i for s in out["artifact"]["sections"] for i in s["items"]]
    before = [i for s in frozen["sections"] for i in s["items"]]
    assert len(items) == 20
    assert sorted(i["question_text_verbatim"] for i in items) == sorted(
        i["question_text_verbatim"] for i in before
    )
    assert sum(i["assigned_marks"] for i in items) == 20
    assert [i["question_number"] for i in items] == [
        "".join("۰۱۲۳۴۵۶۷۸۹"[int(d)] for d in str(n)) for n in range(1, 21)
    ]
    assert any(a["question_text_verbatim"] != b["question_text_verbatim"]
               for a, b in zip(before, items))
    assert paper == frozen  # untouched input


def test_shuffle_items_is_deterministic_for_a_seed():
    a = edit_ops.shuffle_items(_paper(), seed=7)["artifact"]
    b = edit_ops.shuffle_items(_paper(), seed=7)["artifact"]
    assert a == b


def test_shuffle_items_needs_two_questions():
    tiny = {"header": {}, "sections": [{"section_title": "A", "items": [
        {"question_number": "1", "question_text_verbatim": "only one"}
    ]}]}
    out = edit_ops.shuffle_items(tiny, seed=1)
    assert out["applied"] == []
    assert "two or more" in out["rejected"][0]["reason"]
