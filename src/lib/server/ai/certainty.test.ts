import test from "node:test";
import assert from "node:assert/strict";
import { computeCertaintyReport } from "./certainty";

test("computeCertaintyReport scores clean extracted sections high", () => {
  const report = computeCertaintyReport({
    sections: [
      {
        items: [
          {
            question_text_verbatim: "Define Newton's second law.",
            confidence: "high",
            review_flag: false,
            word_confidence: [0.95, 0.94, 0.98, 0.92],
          },
          {
            question_text_verbatim: "State Ohm's law.",
            confidence: 0.96,
            review_flag: false,
            word_confidence: [0.91, 0.93, 0.97],
          },
        ],
      },
    ],
    uncertainties: [],
  });

  assert.equal(report.score, 96);
  assert.equal(report.band, "high");
  assert.ok(report.counts);
  assert.equal(report.counts.total_items, 2);
  assert.equal(report.counts.flagged_items, 0);
  assert.equal(report.computed_by, "quillbytes-ts-certainty-v3");
});

test("computeCertaintyReport penalizes empty pages, flags, uncertainties, and low-confidence words", () => {
  const emptyReport = computeCertaintyReport({ sections: [], uncertainties: [] });
  assert.equal(emptyReport.score, 74);
  assert.equal(emptyReport.band, "medium");

  const noisyReport = computeCertaintyReport({
    sections: [
      {
        items: [
          {
            question_text_verbatim: "Unreadable ink span",
            confidence: "low",
            review_flag: true,
            word_confidence: [0.4, 0.5, 0.6],
          },
          {
            question_text_verbatim: "Another item",
            confidence: "low",
            review_flag: true,
            word_confidence: [0.55, 0.62],
          },
        ],
      },
    ],
    uncertainties: [{ quote: "ink", confidence: 0.4 }, { quote: "span", confidence: 0.5 }],
  });

  assert.ok(noisyReport.score < 65);
  assert.equal(noisyReport.band, "low");
  assert.ok(noisyReport.counts);
  assert.equal(noisyReport.counts.flagged_items, 2);
  assert.equal(noisyReport.counts.low_conf_words, 5);
  assert.equal(noisyReport.counts.uncertainties, 2);
});
