import test from "node:test";
import assert from "node:assert/strict";
import {
  auditA4HtmlDocument,
  buildResearchToolEvents,
  classifyGroundedLinks,
  detectMissingMajorInfo,
  extractCodeExecutionDetails,
  extractGroundingDetails,
  sniffLanguage,
} from "./validators";

test("sniffLanguage distinguishes Sindhi, Urdu, and English accurately", () => {
  assert.equal(sniffLanguage("سنڌي مضمون لکو ڪلاس نائين لاءِ"), "sindhi");
  assert.equal(sniffLanguage("جماعت نہم اسلامیات کا پرچہ بنائیں"), "urdu");
  assert.equal(sniffLanguage("Create Class 9 Physics midterm exam paper"), "english");
});

test("auditA4HtmlDocument verifies .page containers, blocks scripts, checks RTL & marks arithmetic", () => {
  const validEnglish = `<!DOCTYPE html><html><head><style>.page{width:210mm;min-height:297mm;}</style></head><body><div class="page"><h1>Total Marks: 20</h1><p>Q1 (10 marks)</p><p>Q2 (10 marks)</p></div></body></html>`;
  const resValid = auditA4HtmlDocument(validEnglish, "english");
  assert.equal(resValid.ok, true);
  assert.equal(resValid.pages, 1);
  assert.equal(resValid.hasUnsafeScript, false);
  assert.equal(resValid.declaredTotalMarks, 20);
  assert.equal(resValid.summedQuestionMarks, 20);
  assert.equal(resValid.issues.length, 0);

  const withScript = `<div class="page"><script>alert(1)</script></div>`;
  const resScript = auditA4HtmlDocument(withScript, "english");
  assert.equal(resScript.ok, false);
  assert.equal(resScript.hasUnsafeScript, true);

  const rtlMissing = `<div class="page">جماعت نہم</div>`;
  const resRtl = auditA4HtmlDocument(rtlMissing, "urdu");
  assert.equal(resRtl.hasRtl, false);
  assert.ok(resRtl.issues.some((i) => /RTL/i.test(i)));

  const rtlPresent = `<div class="page" dir="rtl"><p>کل نمبر: 15</p><p>(5 marks)</p><p>(5 marks)</p></div>`;
  const resMarksMismatch = auditA4HtmlDocument(rtlPresent, "urdu");
  assert.equal(resMarksMismatch.hasRtl, true);
  assert.ok(resMarksMismatch.issues.some((i) => /Marks check/i.test(i)));
});

test("extractGroundingDetails deduplicates search queries, groundingChunks, and urlContextMetadata", () => {
  const summary = extractGroundingDetails(
    [
      {
        webSearchQueries: ["BSEK class 9 islamiat", "bsek class 9 islamiat", "BSEK syllabus 2026"],
        groundingSupports: [{}, {}],
        groundingChunks: [
          { web: { uri: "https://www.bsek.edu.pk/paper.pdf", title: "BSEK Official Pattern" } },
          { web: { uri: "https://www.bsek.edu.pk/paper.pdf", title: "Duplicate URL" } },
          { web: { uri: "https://youtu.be/abc123", title: "Class 9 Islamiat Lecture" } },
        ],
      },
    ],
    "fallback",
    [
      {
        urlMetadata: [
          { retrievedUrl: "https://bsek.edu.pk/syllabus-2026.html", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" },
          { retrievedUrl: "https://broken.invalid/404", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_ERROR" },
        ],
      },
    ]
  );

  assert.deepEqual(summary.queries, ["BSEK class 9 islamiat", "BSEK syllabus 2026"]);
  assert.equal(summary.supportsCount, 2);
  assert.equal(summary.citations.length, 3);
  assert.equal(summary.citations[0].domain, "bsek.edu.pk");
  assert.equal(summary.citations[2].via, "url_context");

  const classified = classifyGroundedLinks(summary.citations, "Sample excerpt");
  assert.equal(classified.videos.length, 1);
  assert.equal(classified.videos[0].kind, "youtube");
  assert.equal(classified.pdfs.length, 2);
  assert.equal(classified.pdfs[0].kind, "pdf");
});

test("extractCodeExecutionDetails reads real SDK executableCode and codeExecutionResult parts", () => {
  const empty = extractCodeExecutionDetails([{ text: "hello" }]);
  assert.equal(empty.ran, false);
  assert.equal(empty.blocksCount, 0);

  const realRun = extractCodeExecutionDetails([
    { executableCode: { language: "PYTHON", code: "print(10 + 15 + 25)" } },
    { codeExecutionResult: { outcome: "OUTCOME_OK", output: "50\n" } },
  ]);
  assert.equal(realRun.ran, true);
  assert.equal(realRun.ok, true);
  assert.equal(realRun.blocksCount, 1);
  assert.deepEqual(realRun.languages, ["PYTHON"]);
  assert.equal(realRun.output, "50");
});

test("detectMissingMajorInfo ONLY triggers when zero direct or indirect clues exist", () => {
  // Zero clues: "make a document" -> asks major info
  const vague = detectMissingMajorInfo({
    text: "make a document",
    hasExistingDoc: false,
    hasTemplate: false,
    hasAttachments: false,
    historyCount: 0,
    regenerate: false,
  });
  assert.equal(vague.missing, true);
  assert.equal(vague.questions.length, 3);

  // Indirect clue ("fever"): let intelligent AI ask specific writing details or draft
  const indirectFever = detectMissingMajorInfo({
    text: "write a leave for fever",
    hasExistingDoc: false,
    hasTemplate: false,
    hasAttachments: false,
    historyCount: 0,
    regenerate: false,
  });
  assert.equal(indirectFever.missing, false);

  // Direct subject clue ("islamiat") -> does not trigger hardcoded major gate
  const directSubject = detectMissingMajorInfo({
    text: "make islamiat paper",
    hasExistingDoc: false,
    hasTemplate: false,
    hasAttachments: false,
    historyCount: 0,
    regenerate: false,
  });
  assert.equal(directSubject.missing, false);

  // Follow-up history or existing doc -> never blocks
  const followUp = detectMissingMajorInfo({
    text: "create something",
    hasExistingDoc: false,
    hasTemplate: false,
    hasAttachments: false,
    historyCount: 2,
    regenerate: false,
  });
  assert.equal(followUp.missing, false);
});

test("buildResearchToolEvents builds attachment, grounding, code exec, and pipeline events cleanly", () => {
  const events = buildResearchToolEvents({
    groundingUsed: true,
    grounding: {
      queries: ["bsek islamiat"],
      citations: [{ title: "BSEK", url: "https://bsek.edu.pk" }],
      supportsCount: 1,
    },
    queryLabel: "BSEK Islamiat",
    codeExec: {
      ran: true,
      ok: true,
      blocksCount: 1,
      languages: ["PYTHON"],
      codeSnippet: "sum([10, 10])",
      output: "20",
    },
    audit: auditA4HtmlDocument('<div class="page">Test</div>', "english"),
    attachments: { docs: 1, pdfs: 1, chars: 320 },
    stages: [{ stage: "orchestrate", label: "Orchestrator", ok: true, ms: 120 }],
  });

  const types = events.map((e) => e.type);
  assert.deepEqual(types, [
    "attachment_read",
    "research_ran",
    "web_searched",
    "code_executed",
    "pipeline_executed",
  ]);
  for (const ev of events) {
    const joined = `${ev.label || ""} ${ev.summary || ""}`;
    assert.doesNotMatch(joined, /Monte Carlo|Google Search Grounding|Bayesian|Markov/i);
  }
});

test("buildResearchToolEvents honestly flags insufficient sources when minSourcesRequired is not met", () => {
  const insufficient = buildResearchToolEvents({
    groundingUsed: true,
    grounding: {
      queries: ["q1", "q2"],
      citations: [{ title: "Only 1", url: "https://example.com/1" }],
      supportsCount: 0,
    },
    minSourcesRequired: 5,
    queryLabel: "Sindhi Class 10",
    audit: null,
    stages: [{ stage: "grounding", label: "Web search", ok: false, detail: "2 searches · 1 verified source" }],
  });
  const researchEv = insufficient.find((e) => e.type === "research_ran") as Record<string, unknown>;
  assert.ok(researchEv);
  assert.equal(researchEv.ok, false);
  assert.equal(researchEv.searches_run, 2);
  assert.equal(researchEv.sources_found, 1);
  assert.match(String(researchEv.why || ""), /at least 5/i);
});

