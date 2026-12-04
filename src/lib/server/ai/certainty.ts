import type { CertaintyFactor, CertaintyReport, ConfidenceBand } from "@/lib/types";

export interface ExtractedSectionLike {
  items?: Array<{
    question_text_verbatim?: string;
    confidence?: ConfidenceBand | number;
    review_flag?: boolean;
    word_confidence?: number[] | null;
  }>;
}

export interface ExtractedPaperLike {
  sections?: ExtractedSectionLike[];
  uncertainties?: Array<{ quote?: string; confidence?: number | null }>;
  overall_page_confidence?: number;
}

export function computeCertaintyReport(data: ExtractedPaperLike | null | undefined): CertaintyReport {
  const sections = Array.isArray(data?.sections) ? data.sections : [];
  const uncertainties = Array.isArray(data?.uncertainties) ? data.uncertainties : [];

  let totalItems = 0;
  let flaggedItems = 0;
  let lowConfItems = 0;
  let medConfItems = 0;
  let lowConfWords = 0;
  let totalWords = 0;

  for (const sec of sections) {
    for (const item of sec.items || []) {
      totalItems++;
      if (item.review_flag) flaggedItems++;
      if (typeof item.confidence === "string") {
        if (item.confidence === "low") lowConfItems++;
        else if (item.confidence === "medium") medConfItems++;
      } else if (typeof item.confidence === "number") {
        if (item.confidence < 0.72) lowConfItems++;
        else if (item.confidence < 0.9) medConfItems++;
      }

      if (Array.isArray(item.word_confidence)) {
        for (const wc of item.word_confidence) {
          if (typeof wc === "number") {
            totalWords++;
            if (wc < 0.75) lowConfWords++;
          }
        }
      }
    }
  }

  const factors: CertaintyFactor[] = [];
  let score = 96;

  if (totalItems === 0) {
    score -= 22;
    factors.push({
      factor: "empty_sections",
      count: 0,
      penalty: 22,
      note: "No structured exam items detected on page",
    });
  }

  if (flaggedItems > 0) {
    const p = Math.min(25, flaggedItems * 5);
    score -= p;
    factors.push({
      factor: "review_flagged_items",
      count: flaggedItems,
      penalty: p,
      note: `${flaggedItems} item(s) marked for human review`,
    });
  }

  if (lowConfItems > 0) {
    const p = Math.min(24, lowConfItems * 6);
    score -= p;
    factors.push({
      factor: "low_confidence_items",
      count: lowConfItems,
      penalty: p,
      note: `${lowConfItems} low-confidence item(s)`,
    });
  }

  if (medConfItems > 0) {
    const p = Math.min(12, medConfItems * 2);
    score -= p;
    factors.push({
      factor: "medium_confidence_items",
      count: medConfItems,
      penalty: p,
      note: `${medConfItems} medium-confidence item(s)`,
    });
  }

  if (uncertainties.length > 0) {
    const p = Math.min(20, uncertainties.length * 4);
    score -= p;
    factors.push({
      factor: "ocr_uncertainties",
      count: uncertainties.length,
      penalty: p,
      note: `${uncertainties.length} uncertain ink span(s) highlighted`,
    });
  }

  if (lowConfWords > 0) {
    const p = Math.min(15, lowConfWords * 2);
    score -= p;
    factors.push({
      factor: "low_word_surity",
      count: lowConfWords,
      penalty: p,
      note: `${lowConfWords} ambiguous word(s) in ink`,
    });
  }

  const clamped = Math.max(10, Math.min(99, Math.round(score)));
  const band: ConfidenceBand = clamped >= 85 ? "high" : clamped >= 65 ? "medium" : "low";

  return {
    score: clamped,
    band,
    factors,
    counts: {
      total_items: totalItems,
      flagged_items: flaggedItems,
      uncertainties: uncertainties.length,
      total_words: totalWords,
      low_conf_words: lowConfWords,
    },
    computed_by: "quillbytes-ts-certainty-v3",
  };
}
