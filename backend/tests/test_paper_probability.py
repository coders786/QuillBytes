"""THE QUESTION LOTTERY LAW'S PINS (v3.2 — "design a new probability for
exam question maths to use each and every time and show a chip of what is
executed and whch question gathered").

  1. THE EVERY-TIME LAW: the law is deterministic, in-process pure Python
     — same pool in, same probabilities and same selection out, EVERY
     time (the seeded lottery is reproducible, not dice).
  2. THE HONEST NUMBERS: every P sits in [P_MIN, 1]; every gathered
     question gets a row (order preserved); nothing silently vanishes.
  3. THE GROUNDING GATE: more distinct valid [S#] sources = higher P;
     zero valid sources = P at the floor + the UNSUPPORTED flag.
  4. THE BALANCE WEIGHTS: a rare topic weighs MORE than a dominating
     topic (the breadth law), clamped so it guides but never dominates.
  5. THE MARKS BUDGET: a marks target walks the lottery until the budget
     closes (or the honest gap is reported); a count target keeps exactly
     that many; NO target keeps everything (free-form ask).
  6. THE CHIP'S DATA: the rows carry what the Questions chip renders —
     preview, topic, kind, source count, P, selected, marks — bounded.
"""

import app.services.paper_probability as pp


def _items():
    return [
        {"q": "Sókrat kis ke shagird the?", "kind": "mcq", "topic": "Yunan falsafa",
         "marks": 1, "sources": ["S1", "S2", "S3"]},
        {"q": "Ibn-e-Khaldun ka muqaddima kis bare hai?", "kind": "short",
         "topic": "Ilm-ul-ijtima", "marks": 4, "sources": ["S2"]},
        {"q": "Al-Ghazali ne Tahafat kis par likhi?", "kind": "long",
         "topic": "Yunan falsafa", "marks": 8, "sources": ["S1", "S3", "S5", "S6"]},
        {"q": "Hujjatullah ila al-alameen ka matlab?", "kind": "short",
         "topic": "Ilm-ul-ijtima", "marks": 4, "sources": ["S4"]},
        {"q": "Yunan falsafa ke teen bare naam likhein.", "kind": "long",
         "topic": "Yunan falsafa", "marks": 8, "sources": []},
        {"q": "define iqra", "kind": "mcq", "marks": 1, "sources": ["S9"]},
    ]


# 1 — THE EVERY-TIME LAW: deterministic + reproducible ----------------------

def test_same_pool_same_math_every_time():
    a = pp.compute_question_probabilities(_items(), 6, paper_title="Falsafa paper")
    b = pp.compute_question_probabilities(_items(), 6, paper_title="Falsafa paper")
    assert a["ok"] and b["ok"]
    assert a["seed"] == b["seed"] and a["seed"]
    assert [r["p"] for r in a["rows"]] == [r["p"] for r in b["rows"]]
    assert [r["selected"] for r in a["rows"]] == [r["selected"] for r in b["rows"]]
    assert a["law"] == "question-lottery v3.2"


def test_marks_lottery_is_seed_reproducible_with_a_target():
    kw = dict(target_marks=9, paper_title="t")
    a = pp.compute_question_probabilities(_items(), 6, **kw)
    b = pp.compute_question_probabilities(_items(), 6, **kw)
    assert a["budget"]["mode"] == "marks"
    assert [r["i"] for r in a["rows"] if r["selected"]] == \
           [r["i"] for r in b["rows"] if r["selected"]]


# 2 — THE HONEST NUMBERS -----------------------------------------------------

def test_every_row_honest_bounds_and_order():
    v = pp.compute_question_probabilities(_items(), 6)
    assert v["total_gathered"] == 6
    assert len(v["rows"]) == 6
    assert [r["i"] for r in v["rows"]] == [0, 1, 2, 3, 4, 5]
    for r in v["rows"]:
        assert pp.P_MIN <= r["p"] <= 1.0
        assert isinstance(r["selected"], bool)
        assert "q" in r and "srcs" in r and "kind" in r
    assert round(v["mean_p"], 3) == v["mean_p"]
    assert v["min_p"] <= v["mean_p"] <= v["max_p"]


def test_empty_pool_is_an_honest_empty_law():
    v = pp.compute_question_probabilities([], 0)
    assert v["ok"] and v["total_gathered"] == 0 and v["rows"] == []


# 3 — THE GROUNDING GATE ------------------------------------------------------

def test_more_sources_higher_probability_zero_sources_flagged():
    v = pp.compute_question_probabilities(_items(), 6)
    rows = {r["i"]: r for r in v["rows"]}
    # item 2 names four valid sources; item 1 names one
    assert rows[2]["p"] > rows[1]["p"]
    # zero VALID sources -> the floor + the unsupported flag
    assert rows[4]["srcs"] == 0 and rows[4]["flag"] == "unsupported"
    assert rows[4]["p"] == pp.P_MIN
    assert rows[5]["flag"] == "unsupported"  # S9 > N=6: noise, not a source
    assert {u["i"] for u in v["unsupported"]} == {4, 5}
    # a fully grounded item rides above the floor even before weights
    assert rows[0]["srcs"] == 3 and rows[0]["p"] > pp.P_MIN


def test_invalid_source_names_are_noise_not_grounding():
    items = [{"q": "x", "sources": ["S1", "S99", "S0", "abc", "S1"]}]
    v = pp.compute_question_probabilities(items, 2)
    assert v["rows"][0]["srcs"] == 1  # only S1 counts (dupes + out-of-range gone)


# 4 — THE BALANCE WEIGHTS ------------------------------------------------------

def test_rare_topic_outweighs_a_dominating_topic():
    items = (
        [{"q": f"dominant {i}", "kind": "short", "topic": "big",
          "marks": 2, "sources": ["S1", "S2", "S3"]} for i in range(6)]
        + [{"q": "rare gem", "kind": "short", "topic": "rare",
            "marks": 2, "sources": ["S1", "S2", "S3"]}]
    )
    v = pp.compute_question_probabilities(items, 6)
    rows = {r["i"]: r for r in v["rows"]}
    # identical grounding, so the ONLY difference is the topic balance
    assert rows[6]["p"] > rows[0]["p"]
    # the clamp keeps it a guide, never a dominator
    assert rows[6]["p"] <= 1.0


# 5 — THE BUDGET LAWS -----------------------------------------------------------

def test_marks_budget_walks_to_the_target_and_reports_the_gap():
    v = pp.compute_question_probabilities(_items(), 6, target_marks=9)
    b = v["budget"]
    assert b["mode"] == "marks" and b["target"] == 9
    kept_marks = sum(
        (r["marks"] or 1) for r in v["rows"] if r["selected"]
    )
    assert kept_marks == b["expected"] <= 9
    assert v["kept"] + v["trimmed"] == 6
    assert v["kept"] >= 1  # at least ONE question always lands


def test_count_budget_keeps_exactly_that_many():
    v = pp.compute_question_probabilities(_items(), 6, target_count=3)
    assert v["budget"]["mode"] == "count"
    assert v["kept"] == 3 and v["trimmed"] == 3
    assert v["budget"]["closed"] is True


def test_no_target_keeps_everything_free_form():
    v = pp.compute_question_probabilities(_items(), 6)
    assert v["budget"]["mode"] == "none"
    assert v["kept"] == 6 and v["trimmed"] == 0
    assert all(r["selected"] for r in v["rows"])


# 6 — THE CHIP'S DATA ------------------------------------------------------------

def test_rows_carry_the_chip_fields_and_stay_bounded():
    items = [
        {"q": f"Q{i} " + "z" * 200, "kind": "mcq", "topic": "t",
         "marks": 1, "sources": ["S1"]}
        for i in range(70)
    ]
    v = pp.compute_question_probabilities(items, 8)
    assert len(v["rows"]) == pp.ROWS_CAP == 60
    assert all(len(r["q"]) <= pp.Q_PREVIEW for r in v["rows"])
    r = v["rows"][0]
    assert {"i", "q", "topic", "kind", "srcs", "p", "selected", "marks"} <= set(r)


def test_topics_table_reports_coverage_and_mean_p():
    v = pp.compute_question_probabilities(_items(), 6)
    tops = {t["topic"]: t for t in v["topics"]}
    assert tops["Yunan falsafa"]["items"] == 3
    assert tops["Yunan falsafa"]["distinct_sources"] == 5  # S1,S2,S3,S5,S6 (union)
    assert 0 < tops["Yunan falsafa"]["p_mean"] <= 1.0


def test_summary_drops_the_rows_but_keeps_the_math():
    v = pp.compute_question_probabilities(_items(), 6, target_marks=12)
    s = pp.summary(v)
    assert "rows" not in s
    assert s["kept"] == v["kept"] and s["budget"] == v["budget"] and s["law"] == v["law"]
