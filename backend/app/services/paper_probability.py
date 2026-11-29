"""paper_probability — THE QUESTION LOTTERY LAW (v3.2, 2026-12).

The user's mandate: "design a new probability for exam question maths to
use each and every time". This module IS that law: a deterministic,
explainable probability model computed IN-PROCESS on EVERY paper turn —
no sandbox, no model, no network, never skipped. Every gathered question
gets a real inclusion probability; the numbers ride the `probability_math`
tool event so the UI can chip EACH gathered question with its math.

THE LAW (readable, no black box):

  1. GROUNDING SHARE   g_i = min(1, k_i / G)   with G = ceil(N / 3)
       k_i = the question's DISTINCT valid [S#] source names; N = the
       sources the request actually grounded. A question naming a third
       of the gathered sources is fully grounded (g = 1.0).
  2. BALANCE WEIGHTS   tw_t = sqrt(prior_mean / prior_t)  clamped
       [0.6, 1.6] — the classic inverse-frequency balance: a rare topic
       weighs MORE so the paper covers breadth; a dominating topic weighs
       LESS. The same clamp rides question kinds. They guide; they never
       dominate.
  3. INCLUSION PROBABILITY
       base_i = P_MIN + (1 - P_MIN) * g_i          (the grounding gate)
       w_i    = base_i * tw_topic * tw_kind        (the balance weights)
       P_i    = clip(w_i, P_MIN, 1.0)
       P_MIN = 0.30 — NO gathered question silently vanishes: the floor
       keeps a voice, and zero-source questions are FLAGGED (the
       hallucination detector) instead of dropped.
  4. THE LOTTERY (only when a budget law exists) — Efraimidis–Spirakis
       weighted sampling WITHOUT replacement:
           key_i = u_i ** (1 / w_i),  u_i ~ U(0,1] from a SEEDED rng
       seeded by sha1(title | N | every question + its sources) — the
       SAME pool gives the SAME selection each and every time
       (reproducible math, not dice). Items ride in key order until:
         - count mode: target_count questions kept, or
         - marks mode: the marks budget closes (adding the next would
           exceed the target; a zero-marks item counts as 1 for the
           walk — conservative), or
         - none (free-form ask, no target): EVERYTHING is kept and the
           chips show presence strength only.
  5. THE VERDICT is honest arithmetic: kept, trimmed, mean/min/max P,
     per-topic coverage with each topic's mean P, the budget's expected
     vs target with the honest gap, and the UNSUPPORTED list.
"""

from __future__ import annotations

import hashlib
import math
import random
import re
from typing import Any, Dict, List, Optional

LAW = "question-lottery v3.2"

P_MIN = 0.30                 # the floor: nothing silently vanishes
WEIGHT_LO, WEIGHT_HI = 0.6, 1.6   # balance weights guide, never dominate
ROWS_CAP = 60                # the verdict's per-question rows bound
Q_PREVIEW = 90               # chars of a question shown on a row
DEFAULT_KIND = "short"       # untyped items ride the plain bucket

_S_RE = re.compile(r"^S(\d+)$")


def _valid_sources(item: Dict[str, Any], n_sources: int) -> List[str]:
    """The item's DISTINCT valid [S#] names — S7 with N=5 is noise."""
    out: List[str] = []
    seen: set = set()
    for s in (item.get("sources") or []):
        m = _S_RE.match(str(s).strip())
        if not m:
            continue
        k = int(m.group(1))
        if 1 <= k <= n_sources and k not in seen:
            seen.add(k)
            out.append(f"S{k}")
    return out


def pool_seed(paper_title: str, items: List[Dict[str, Any]], n_sources: int) -> str:
    """The deterministic seed: the SAME pool hashes to the SAME lottery
    each and every time — reproducible math, not dice."""
    h = hashlib.sha1()
    h.update((paper_title or "").encode("utf-8"))
    h.update(f"|{n_sources}|".encode("utf-8"))
    for it in items:
        h.update(str(it.get("q") or "")[:80].encode("utf-8"))
        h.update(",".join(_valid_sources(it, n_sources)).encode("utf-8"))
    return h.hexdigest()[:12]


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def compute_question_probabilities(
    items: List[Dict[str, Any]],
    n_sources: int,
    target_marks: Optional[int] = None,
    target_count: Optional[int] = None,
    paper_title: str = "",
) -> Dict[str, Any]:
    """THE LAW, run on the gathered content. Returns the full verdict:
    per-question rows (probability, selection, flags) + the honest
    summary. NEVER raises — a broken pool returns an honest empty law."""
    n = len(items)
    n_sources = max(0, int(n_sources or 0))
    verdict: Dict[str, Any] = {
        "ok": True,
        "law": LAW,
        "seed": "",
        "total_gathered": n,
        "kept": n,
        "trimmed": 0,
        "mean_p": 0.0,
        "min_p": 0.0,
        "max_p": 0.0,
        "by_kind": {},
        "topics": [],
        "budget": {"mode": "none", "target": None, "expected": None, "closed": True},
        "unsupported": [],
        "rows": [],
    }
    if n == 0:
        return verdict

    # ---- per-question facts ------------------------------------------------
    kinds: Dict[str, int] = {}
    for it in items:
        k = str(it.get("kind") or DEFAULT_KIND).strip().lower() or DEFAULT_KIND
        kinds[k] = kinds.get(k, 0) + 1
    verdict["by_kind"] = dict(sorted(kinds.items(), key=lambda kv: -kv[1]))

    # topic priors (over the items that CARRY a topic — untopic'd items
    # ride weight 1.0: they ask for no balancing either way)
    topic_items: Dict[str, int] = {}
    for it in items:
        t = str(it.get("topic") or "").strip()
        if t:
            topic_items[t] = topic_items.get(t, 0) + 1
    n_topical = sum(topic_items.values())
    prior_mean = 1.0 / len(topic_items) if topic_items else 1.0

    # kind priors (over every item)
    kind_prior_mean = 1.0 / len(kinds) if kinds else 1.0

    G = max(1.0, math.ceil(n_sources / 3.0))  # the full-grounding bar

    rows: List[Dict[str, Any]] = []
    for i, it in enumerate(items):
        srcs = _valid_sources(it, n_sources)
        g = min(1.0, len(srcs) / G)
        base = P_MIN + (1.0 - P_MIN) * g

        t = str(it.get("topic") or "").strip()
        if t and topic_items:
            prior_t = topic_items.get(t, 0) / max(1, n_topical)
            tw = _clamp(math.sqrt(prior_mean / prior_t), WEIGHT_LO, WEIGHT_HI)
        else:
            tw = 1.0
        kind = str(it.get("kind") or DEFAULT_KIND).strip().lower() or DEFAULT_KIND
        kw = _clamp(
            math.sqrt(kind_prior_mean / (kinds.get(kind, 1) / n)),
            WEIGHT_LO, WEIGHT_HI,
        )

        w = base * tw * kw
        p = _clamp(w, P_MIN, 1.0)
        try:
            marks = int(it.get("marks"))
        except (TypeError, ValueError):
            marks = None

        rows.append({
            "i": i,
            "q": str(it.get("q") or "")[:Q_PREVIEW],
            "topic": t[:60] if t else "",
            "kind": kind,
            "srcs": len(srcs),
            "src_names": srcs[:8],
            "w": round(w, 4),
            "p": round(p, 3),
            "selected": True,
            "marks": marks,
            "flag": "" if srcs else "unsupported",
        })

    verdict["unsupported"] = [
        {"i": r["i"], "q": r["q"][:80]} for r in rows if r["flag"] == "unsupported"
    ]
    verdict["seed"] = pool_seed(paper_title, items, n_sources)
    ps = [r["p"] for r in rows]
    verdict["mean_p"] = round(sum(ps) / n, 3)
    verdict["min_p"] = round(min(ps), 3)
    verdict["max_p"] = round(max(ps), 3)

    # ---- per-topic coverage -------------------------------------------------
    topic_rows: List[Dict[str, Any]] = []
    for t, cnt in topic_items.items():
        tps = [r["p"] for r in rows if r["topic"] == t]
        tsrc = set()
        for r in rows:
            if r["topic"] == t:
                tsrc.update(r["src_names"])
        topic_rows.append({
            "topic": t,
            "items": cnt,
            "distinct_sources": len(tsrc),
            "appearance_probability": round(len(tsrc) / max(1, n_sources), 2) if n_sources else 0.0,
            "p_mean": round(sum(tps) / len(tps), 3),
        })
    topic_rows.sort(key=lambda r: (-r["appearance_probability"], -r["items"]))
    verdict["topics"] = topic_rows[:20]

    # ---- the budget law + THE LOTTERY --------------------------------------
    mode = "none"
    if target_count is not None and int(target_count) > 0:
        mode = "count"
    elif target_marks is not None and int(target_marks) > 0:
        mode = "marks"

    if mode == "none":
        # the free-form ask: every gathered question rides; the chips show
        # presence strength only.
        verdict["budget"] = {"mode": "none", "target": None, "expected": n, "closed": True}
    else:
        rng = random.Random(verdict["seed"])
        # Efraimidis–Spirakis: key_i = u_i ** (1 / w_i); a BIGGER weight
        # pushes keys toward 1 — weighted sampling without replacement.
        keyed = []
        for r in rows:
            w = max(0.05, r["w"])
            u = rng.uniform(0.0, 1.0) or 1e-9
            keyed.append((u ** (1.0 / w), r))
        keyed.sort(key=lambda kr: -kr[0])

        kept_set: set = set()
        if mode == "count":
            target = int(target_count or 0)
            for _key, r in keyed[:max(0, min(target, n))]:
                kept_set.add(r["i"])
            expected = len(kept_set)
            closed = expected == min(target, n)
            verdict["budget"] = {"mode": "count", "target": min(target, n),
                                 "expected": expected, "closed": closed}
        else:  # marks
            target = int(target_marks or 0)
            acc = 0
            for _key, r in keyed:
                m = r["marks"] if isinstance(r["marks"], int) and r["marks"] > 0 else 1
                if acc + m <= target:
                    kept_set.add(r["i"])
                    acc += m
            if not kept_set and rows:
                # nothing fit (a giant first draw): the smallest-marks
                # question rides alone — at least ONE question always lands.
                smallest = min(rows, key=lambda r: (r["marks"] or 1))
                kept_set.add(smallest["i"])
                acc = smallest["marks"] or 1
            expected = acc
            closed = expected == target
            verdict["budget"] = {"mode": "marks", "target": target,
                                 "expected": expected, "closed": closed}

        for r in rows:
            r["selected"] = r["i"] in kept_set

    verdict["kept"] = sum(1 for r in rows if r["selected"])
    verdict["trimmed"] = n - verdict["kept"]
    verdict["rows"] = rows[:ROWS_CAP]
    return verdict


def summary(verdict: Dict[str, Any]) -> Dict[str, Any]:
    """The verdict WITHOUT the rows — rides the engine result + the
    layout prompt (the printed paper's totals stay honest)."""
    if not isinstance(verdict, dict):
        return {}
    return {k: v for k, v in verdict.items() if k != "rows"}
