import test from "node:test";
import assert from "node:assert/strict";
import {
  buildNextDocumentArtifact,
  extractArtifactTag,
  summarizeDocumentOutline,
} from "./documentWorkflow";
import { detectCategoryFromText, emptyIntake, searchDeviceLibrary } from "./orchestratorWorkflow";

test("extractArtifactTag parses id, title, HTML fences, and clean reply text", () => {
  const raw = `Here is your paper!
<document_artifact id="exam_9" title="Class 9 Islamiat">
\`\`\`html
<!DOCTYPE html><html><body><div class="page"><h1>Islamiat Paper</h1></div></body></html>
\`\`\`
</document_artifact>
All done.`;

  const parsed = extractArtifactTag(raw);
  assert.ok(parsed);
  assert.equal(parsed.docId, "exam_9");
  assert.equal(parsed.title, "Class 9 Islamiat");
  assert.ok(parsed.html.startsWith("<!DOCTYPE html>"));
  assert.equal(parsed.cleanReply, "Here is your paper!\n\nAll done.");
  assert.equal(extractArtifactTag("No artifact here"), null);
});

test("buildNextDocumentArtifact versions edits and summarizeDocumentOutline strips styles cleanly", () => {
  const first = buildNextDocumentArtifact({
    existingDoc: null,
    docId: "doc_1",
    title: "Physics Paper",
    html: '<style>.page{padding:10mm}</style><div class="page"><title>Physics 9</title><h1>Physics</h1><p>Q1 Newton Laws</p></div>',
    note: "Initial draft",
    origin: "author",
  });
  assert.equal(first.doc.current, 1);
  assert.equal(first.doc.language, "english");
  assert.equal(first.doc.versions.length, 1);

  const outline = summarizeDocumentOutline(first.doc.html);
  assert.match(outline, /Pages: 1/);
  assert.match(outline, /HTML Title: Physics 9/);
  assert.match(outline, /Q1 Newton Laws/);
  assert.doesNotMatch(outline, /padding:10mm/);

  const second = buildNextDocumentArtifact({
    existingDoc: first.doc,
    docId: "doc_1",
    title: "Physics Paper Updated",
    html: '<div class="page" dir="rtl"><p>طبیعیات کا پرچہ</p></div>',
    note: "Urdu translation",
    origin: "author",
  });
  assert.equal(second.doc.current, 2);
  assert.equal(second.doc.language, "urdu");
  assert.equal(second.doc.versions.length, 2);
});

test("searchDeviceLibrary scores past papers from client memory index and detectCategoryFromText classifies prompts", () => {
  assert.equal(searchDeviceLibrary([], "islamiat").empty_library, true);

  const hit = searchDeviceLibrary(
    [
      {
        id: "cmp-1",
        title: "Class 9 Islamiat BSEK Midterm",
        subject: "Islamiat",
        class_or_grade: "Class 9",
        total_marks: 50,
      },
      {
        id: "cmp-2",
        title: "Class 10 Chemistry Test",
        subject: "Chemistry",
        class_or_grade: "Class 10",
      },
    ],
    "class 9 islamiat"
  );
  assert.equal(hit.found, true);
  assert.equal(hit.chat_id, "cmp-1");
  assert.equal(hit.artifact?.subject, "Islamiat");

  assert.equal(detectCategoryFromText("make a final exam paper"), "exam");
  assert.equal(detectCategoryFromText("sick leave application for student"), "application");
  assert.equal(detectCategoryFromText("annual day notice"), "notice");
  assert.equal(emptyIntake().ready, false);
});

test("runDeepResearchWorkflow gathers at least 10 sources, matches canonical BSEK scheme, and computes Python probability math", async () => {
  const { runDeepResearchWorkflow } = await import("./groundingWorkflow");
  let callIdx = 0;
  const mockAi = {
    models: {
      generateContent: async (params: any) => {
        const isQuery1 = callIdx++ === 0;
        const chunkUrls = isQuery1
          ? [
              "https://bsek.edu.pk/syllabus-2026",
              "https://bsek.edu.pk/model-paper-9",
              "https://sindhstudy.pk/islamiat-9",
              "https://ilmkidunya.com/past-papers/bsek-islamiat",
              "https://taleem360.com/bsek-paper-scheme",
              "https://karachiboard.edu.pk/exam-pattern",
            ]
          : [
              "https://pakstudy.pk/past-paper-2025",
              "https://notespk.com/islamiat-mcqs-9",
              "https://zahidnotes.com/bsek-islamiat-scheme",
              "https://classnotes.xyz/class-9-islamiat",
              "https://edumentoring.pk/curriculum-bsek",
            ];
        return {
          text: "Verified BSEK Class 9 Islamiat Paper Scheme: Total Marks 75, Time 3 Hours. Section A: 15 MCQs (15 marks). Section B: 30 marks. Section C: 30 marks.",
          candidates: [
            {
              groundingMetadata: {
                webSearchQueries: [isQuery1 ? "BSEK Islamiat 9 scheme" : "BSEK Islamiat model paper"],
                groundingChunks: chunkUrls.map((u) => ({ web: { uri: u, title: u } })),
              },
            },
          ],
        };
      },
    },
  } as any;

  const res = await runDeepResearchWorkflow(mockAi, {
    text: "75 Marks / 3 Hours importants only",
    fullContextText: "make a paper of islamiat for class 9 bsek\n75 Marks / 3 Hours\nimportants only",
    subject: "Islamiat",
    classLevel: "Class 9",
    board: "BSEK",
  });

  assert.equal(res.ok, true);
  assert.ok(res.citations.length >= 10, `Expected at least 10 sources, got ${res.citations.length}`);
  assert.ok(res.canonicalScheme, "Expected canonical BSEK Class 9 Islamiat 75-mark scheme match");
  assert.equal(res.canonicalScheme?.totalMarks, 75);
  assert.ok(res.probabilityMath?.ok, "Expected topic priority summary to succeed");
  assert.ok((res.probabilityMath?.rows.length || 0) >= 5);
  assert.match(res.synthesis, /۷۵/);
  assert.match(res.synthesis, /HIGH-PRIORITY SYLLABUS TOPICS/i);
  assert.doesNotMatch(res.synthesis, /Monte Carlo|CI95|seed 2026|Markov/i);
});

test("matchCanonicalBoardScheme & Eastern Urdu digit marks audit work accurately", async () => {
  const { matchCanonicalBoardScheme } = await import("./boardSchemes");
  const { auditA4HtmlDocument } = await import("./validators");

  const scheme = matchCanonicalBoardScheme("make final exam paper for class 9 islamiat bsek 75 marks");
  assert.ok(scheme);
  assert.equal(scheme?.totalMarks, 75);
  assert.equal(scheme?.language, "urdu");

  const audit = auditA4HtmlDocument(
    '<div class="page" dir="rtl"><p>کل نمبر: ۷۵</p><p>سوال ۲ (۰۶)</p><p>سوال ۳ (۰۶)</p><p>سوال ۴ (۱۸)</p><p>سوال ۵ (۰۷)</p><p>سوال ۶ (۰۷)</p><p>سوال ۷ (۱۶)</p><p>معروضی (۱۵)</p></div>',
    "urdu"
  );
  assert.equal(audit.ok, true);
  assert.equal(audit.declaredTotalMarks, 75);
  assert.equal(audit.summedQuestionMarks, 75);
  assert.equal(audit.hasRtl, true);
});

test("runPythonProbabilityMath computes Dirichlet-Beta Monte Carlo stats cleanly", async () => {
  const { runPythonProbabilityMath } = await import("../pythonTools");
  const sim = await runPythonProbabilityMath({
    trials: 2000,
    seed: 2026,
    targetMarks: 75,
    candidates: [
      { q: "Rahmat-ul-lil-Alameen", topic: "Seerat", kind: "long", marks: 8, srcs: 9, is_conceptual: true },
      { q: "Tawheed & Shirk", topic: "Aqaid", kind: "long", marks: 8, srcs: 8, missed_2_years: true },
    ],
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.rows.length, 2);
  assert.ok(sim.mean_p > 0.5 && sim.mean_p <= 1.0);
  assert.ok(typeof sim.entropy_bits === "number" && sim.entropy_bits > 0);
});

test("selectSmartTemplate smart-selects p1.pdf unsolved templates and flags ambiguous requests", async () => {
  const { selectSmartTemplate, detectExplicitShowTemplates, getTemplateById } = await import("../templates");

  // Urdu / Islamiat paper -> tpl_exam_unsolved_ur
  const urduExam = selectSmartTemplate({
    text: "make a paper of islamiat for class 9 bsek",
    language: "ur",
  });
  assert.equal(urduExam.ambiguous, false);
  assert.equal(urduExam.category, "exam");
  assert.equal(urduExam.template?.id, "tpl_exam_unsolved_ur");
  assert.match(urduExam.template?.html || "", /حصہ.*الف.*کثیر الانتخابی/i);
  assert.match(urduExam.template?.html || "", /حصہ.*ب.*مختصر جواب/i);
  assert.match(urduExam.template?.html || "", /حصہ.*ج.*بیانیہ جوابات/i);

  // English exam -> tpl_exam_standard
  const enExam = selectSmartTemplate({
    text: "create a physics class 9 final exam paper with mcqs and short questions",
  });
  assert.equal(enExam.ambiguous, false);
  assert.equal(enExam.category, "exam");
  assert.equal(enExam.template?.id, "tpl_exam_standard");
  assert.match(enExam.template?.html || "", /SECTION.*A.*MULTIPLE CHOICE QUESTIONS/is);
  assert.match(enExam.template?.html || "", /SECTION.*B.*SHORT ANSWER QUESTIONS/is);
  assert.match(enExam.template?.html || "", /SECTION.*C.*DESCRIPTIVE ANSWER QUESTIONS/is);

  // Ambiguous prompt -> ambiguous: true
  const vague = selectSmartTemplate({
    text: "make something",
  });
  assert.equal(vague.ambiguous, true);
  assert.equal(vague.template, null);

  // Explicit show templates detection
  assert.equal(detectExplicitShowTemplates("show templates"), true);
  assert.equal(detectExplicitShowTemplates("templates dikhao"), true);
  assert.equal(detectExplicitShowTemplates("kaun se templates hain"), true);
  assert.equal(detectExplicitShowTemplates("generate physics exam"), false);

  // Build own design flag
  const own = selectSmartTemplate({
    text: "build own",
    existingTemplateId: "__build_own__",
  });
  assert.equal(own.template, null);
  assert.equal(own.ambiguous, false);

  // Verified p1.pdf anti-slop check
  const stdTpl = getTemplateById("tpl_exam_standard");
  assert.ok(stdTpl);
  assert.doesNotMatch(stdTpl?.html || "", /border-left:\s*4px/i, "No colored pill bars in p1.pdf template");
  assert.doesNotMatch(stdTpl?.html || "", /\[School Name\]/i, "No fake school name strips in standard p1.pdf");
});

test("renderHtmlToPdfBuffer creates a real binary %PDF document from A4 HTML", async () => {
  const { closePdfBrowser, isPdfGeneratorAvailable, prepareHtmlForPdf, renderHtmlToPdfBuffer } =
    await import("../pdfGenerator");
  const prepared = prepareHtmlForPdf('<div class="page"><h1>Physics Class 9 Test</h1><p>Q1. Define force.</p></div>', "Physics Test");
  assert.match(prepared, /@page\s*\{\s*size:\s*A4;\s*margin:\s*0;\s*\}/i);
  if (isPdfGeneratorAvailable()) {
    try {
      const pdf = await renderHtmlToPdfBuffer(prepared, "Physics Test");
      assert.ok(Buffer.isBuffer(pdf));
      assert.ok(pdf.length > 500, `Expected real PDF binary bytes, got ${pdf.length}`);
      assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    } finally {
      await closePdfBrowser();
    }
  }
});

test("extractRequestedPageCount, isMultiPageGuideOrBooklet, and checkHtmlCompleteness detect page targets and missing Q5/Q6 verses", async () => {
  const { extractRequestedPageCount, isMultiPageGuideOrBooklet, checkHtmlCompleteness } =
    await import("./documentWorkflow");

  assert.equal(extractRequestedPageCount("Create a 5 page Physics study guide"), 5);
  assert.equal(extractRequestedPageCount("Make a five-page workbook for Class 8"), 5);
  assert.equal(extractRequestedPageCount("۵ صفحات کا نوٹس بنائیں"), 5);
  assert.equal(extractRequestedPageCount("Make a class 9 exam"), null);

  assert.equal(isMultiPageGuideOrBooklet("Create a 5 page study guide on Forces", null), true);
  assert.equal(isMultiPageGuideOrBooklet("Make BSEK Class 9 Islamiat paper", null), false);

  const missingQ5Q6 = checkHtmlCompleteness({
    html: `<div class="page" dir="rtl"><p>سوال نمبر ۵: مندرجہ ذیل ۳ قرآنی آیات میں سے کسی ۱ کا ترجمہ و تشریح کیجیے۔</p><p>سوال نمبر ۶: مندرجہ ذیل ۳ احادیث میں سے کسی ۱ کا ترجمہ و تشریح کیجیے۔</p><p>سوال نمبر ۷: تفصیلی جواب</p></div>`,
    cleanDraft: "سوال نمبر ۵ ... سوال نمبر ۶ ...",
    isRtlPaper: true,
  });
  assert.equal(missingQ5Q6.ok, false);
  assert.ok(missingQ5Q6.reasons.length >= 2);

  const completeQ5Q6 = checkHtmlCompleteness({
    html: `<div class="page" dir="rtl">
      <div class="q-block"><p>سوال نمبر ۵: مندرجہ ذیل ۳ قرآنی آیات میں سے کسی ۱ کا ترجمہ و تشریح کیجیے۔</p>
        <div class="arabic-verse">i. یٰۤاَیُّہَا الَّذِیْنَ اٰمَنُوْا اتَّقُوا اللّٰہَ وَ قُوْلُوْا قَوْلًا سَدِیْدًا</div>
        <div class="arabic-verse">ii. اِنَّمَا الْمُؤْمِنُوْنَ اِخْوَۃٌ فَاَصْلِحُوْا بَیْنَ اَخَوَیْکُمْ وَاتَّقُوا اللّٰہَ</div>
        <div class="arabic-verse">iii. وَاعْتَصِمُوْا بِحَبْلِ اللّٰہِ جَمِیْعًا وَّلَا تَفَرَّقُوْا وَاذْکُرُوْا نِعْمَتَ اللّٰہِ</div>
      </div>
      <div class="q-block"><p>سوال نمبر ۶: مندرجہ ذیل ۳ احادیث میں سے کسی ۱ کا ترجمہ و تشریح کیجیے۔</p>
        <div class="arabic-verse">i. اَلْمُسْلِمُ مَنْ سَلِمَ الْمُسْلِمُوْنَ مِنْ لِّسَانِہٖ وَیَدِہٖ</div>
        <div class="arabic-verse">ii. طَلَبُ الْعِلْمِ فَرِیْضَۃٌ عَلٰی کُلِّ مُسْلِمٍ وَّمُسْلِمَۃٍ</div>
        <div class="arabic-verse">iii. لَا یُؤْمِنُ اَحَدُکُمْ حَتّٰی یُحِبَّ لِاَخِیْہِ مَا یُحِبُّ لِنَفْسِہٖ</div>
      </div>
    </div>`,
    cleanDraft: "سوال نمبر ۵ ... سوال نمبر ۶ ...",
    isRtlPaper: true,
  });
  assert.equal(completeQ5Q6.ok, true);
});

test("paginateA4HtmlWithChromium cleanly splits a dense overflowing document into 5 non-overflowing A4 pages + binary PDF", async () => {
  const { closePdfBrowser, isPdfGeneratorAvailable, paginateA4HtmlWithChromium, renderHtmlToPdfBuffer } =
    await import("../pdfGenerator");
  if (!isPdfGeneratorAvailable()) return;

  const longTableRows = Array.from({ length: 48 }, (_, i) =>
    `<tr><td>${i + 1}</td><td>Concept Topic ${i + 1}: Newton &amp; Kinematics</td><td>Comprehensive explanation of physical law #${i + 1}, SI units, vector formula, and common student misconception note.</td><td>Ch. ${(i % 5) + 1}</td></tr>`
  ).join("");
  const richSections = Array.from({ length: 20 }, (_, i) =>
    `<div class="q-row"><span class="q-num">Q${i + 1}.</span><div class="q-body"><p><strong>Worked Problem ${i + 1}:</strong> A body of mass ${(i + 2) * 3} kg accelerates uniformly from rest to ${(i + 4) * 5} m/s in ${i + 3} seconds on a horizontal plane. Derive the net force, momentum change, and stopping distance when braking force doubles.</p><div class="opts"><span>(a) ${i + 10} N</span><span>(b) ${i + 20} N</span><span>(c) ${i + 30} N</span><span>(d) ${i + 40} N</span></div></div><span class="q-marks">(05)</span></div>`
  ).join("");

  const oversizedHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>5-Page Physics Master Booklet</title><style>
    @page { size: A4; margin: 0; }
    body { font-family: Georgia, serif; font-size: 10.5pt; line-height: 1.48; color: #111; }
    .page { width: 210mm; min-height: 297mm; padding: 12mm 14mm 15mm; box-sizing: border-box; background: #fff; }
    h1 { font-size: 17pt; text-align: center; margin-bottom: 6px; border-bottom: 2px solid #111; padding-bottom: 6px; }
    h2 { font-size: 12.5pt; margin: 14px 0 6px; border-bottom: 1px solid #333; padding-bottom: 3px; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 9.5pt; }
    th, td { border: 1px solid #444; padding: 5px 7px; text-align: left; }
    th { background: #f3f4f6; }
    .q-row { display: flex; gap: 8px; margin-bottom: 10px; }
    .q-num { font-weight: 700; min-width: 28px; }
    .q-body { flex: 1; }
    .opts { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px 10px; margin-top: 4px; }
    .q-marks { font-weight: 700; white-space: nowrap; }
  </style></head><body><div class="page">
    <h1>Class 9 Physics — 5-Page Master Revision &amp; Assessment Booklet</h1>
    <h2>Part 1: Formula &amp; Core Concepts Reference Table</h2>
    <table><thead><tr><th>#</th><th>Topic</th><th>Detailed Explanation</th><th>Unit</th></tr></thead><tbody>${longTableRows}</tbody></table>
    <h2>Part 2: Graded Worked Problems &amp; Practice Assessment</h2>
    ${richSections}
    <div class="end-rule" style="text-align:center;margin-top:14px;font-weight:700;">*** END OF DOCUMENT ***</div>
  </div></body></html>`;

  try {
    const paginated = await paginateA4HtmlWithChromium(oversizedHtml, "Physics 5-Page Booklet");
    assert.equal(paginated.wasRepaginated, true);
    assert.ok(paginated.pages >= 5, `Expected at least 5 A4 pages, got ${paginated.pages}`);
    assert.match(paginated.html, new RegExp(`\\( Page 1 of ${paginated.pages} \\)`));
    assert.match(paginated.html, new RegExp(`\\( Page ${paginated.pages} of ${paginated.pages} \\)`));

    const pdf = await renderHtmlToPdfBuffer(paginated.html, "Physics 5-Page Booklet");
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.ok(pdf.length > 5000, `Expected substantial multi-page PDF, got ${pdf.length} bytes`);
  } finally {
    await closePdfBrowser();
  }
});

test("paginateA4HtmlWithChromium splits overflowing RTL Urdu exam into clean pages with localized RTL footers", async () => {
  const { closePdfBrowser, isPdfGeneratorAvailable, paginateA4HtmlWithChromium } =
    await import("../pdfGenerator");
  if (!isPdfGeneratorAvailable()) return;

  const mcqs = Array.from({ length: 15 }, (_, i) =>
    `<div class="mcq-item"><strong>${i + 1}.</strong> عقیدہ توحید کے بنیادی تقاضے اور انسانی زندگی پر اس کے اثرات میں سب سے اہم پہلو کون سا ہے؟ <span>(الف) اخلاص (ب) تکبر (ج) ریاکاری (د) غفلت</span></div>`
  ).join("");
  const shortQs = Array.from({ length: 9 }, (_, i) =>
    `<div class="mcq-item"><strong>${i + 1}.</strong> مختصر سوال نمبر ${i + 1}: اسلام میں حقوق العباد، عدلِ اجتماعی اور صلہ رحمی کی اہمیت قرآن و سنت کی روشنی میں دو سطور میں تحریر کیجیے۔</div>`
  ).join("");
  const verses = Array.from({ length: 3 }, (_, i) =>
    `<div class="arabic-verse">${i + 1}. یٰۤاَیُّہَا الَّذِیْنَ اٰمَنُوْا کُتِبَ عَلَیْکُمُ الصِّیَامُ کَمَا کُتِبَ عَلَی الَّذِیْنَ مِنْ قَبْلِکُمْ لَعَلَّکُمْ تَتَّقُوْنَ</div>`
  ).join("");
  const ahadith = Array.from({ length: 3 }, (_, i) =>
    `<div class="arabic-verse">${i + 1}. اِنَّمَا الْاَعْمَالُ بِالنِّیَّاتِ وَاِنَّمَا لِکُلِّ امْرِئٍ مَّا نَوٰی فَمَنْ کَانَتْ ہِجْرَتُہٗ اِلَی اللّٰہِ وَرَسُوْلِہٖ</div>`
  ).join("");

  const rtlOverflowHtml = `<!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 0; }
    body { font-family: 'Amiri', 'Noto Naskh Arabic', serif; direction: rtl; font-size: 11.5pt; line-height: 1.9; color: #111; }
    .page { width: 210mm; min-height: 297mm; padding: 12mm 14mm 15mm; box-sizing: border-box; background: #fff; }
    .board-head { text-align: center; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
    .sec-head { font-weight: 700; font-size: 13pt; margin: 10px 0 4px; }
    .mcq-item, .arabic-verse { margin-bottom: 6px; }
    .q-block { display: flex; gap: 8px; margin-bottom: 10px; }
    .q-num { font-weight: 700; min-width: 72px; }
    .q-body { flex: 1; }
  </style></head><body><div class="page">
    <div class="board-head"><h1>ثانوی تعلیمی بورڈ کراچی — اسلامیات لازمی جماعت نہم</h1></div>
    <h2 class="sec-head">حصہ "الف" (کثیر الانتخابی سوالات)</h2>
    ${mcqs}
    <h2 class="sec-head">حصہ "ب" (مختصر جوابات کے سوالات)</h2>
    <div class="q-block"><span class="q-num">سوال نمبر ۲:</span><div class="q-body"><p>مندرجہ ذیل ۴ قرآنی آیات میں سے ۲ کا ترجمہ کریں:</p>${verses}</div></div>
    <div class="q-block"><span class="q-num">سوال نمبر ۴:</span><div class="q-body"><p>مندرجہ ذیل ۹ مختصر سوالات میں سے ۶ کے جوابات تحریر کریں:</p>${shortQs}</div></div>
    <h2 class="sec-head">حصہ "ج" (تفصیلی جوابات کے سوالات)</h2>
    <div class="q-block"><span class="q-num">سوال نمبر ۵:</span><div class="q-body"><p>مندرجہ ذیل ۳ قرآنی آیات میں سے ۱ کا ترجمہ و تشریح کریں:</p>${verses}</div></div>
    <div class="q-block"><span class="q-num">سوال نمبر ۶:</span><div class="q-body"><p>مندرجہ ذیل ۳ احادیث میں سے ۱ کا ترجمہ و تشریح کریں:</p>${ahadith}</div></div>
  </div></body></html>`;

  try {
    const paginated = await paginateA4HtmlWithChromium(rtlOverflowHtml, "BSEK Islamiat 9");
    assert.equal(paginated.wasRepaginated, true);
    assert.ok(paginated.pages >= 3, `Expected >= 3 RTL A4 pages, got ${paginated.pages}`);
    assert.match(paginated.html, /\( صفحہ ۱ از /);
    assert.match(paginated.html, /سوال نمبر ۵/);
    assert.match(paginated.html, /سوال نمبر ۶/);
    assert.match(paginated.html, /اِنَّمَا الْاَعْمَالُ بِالنِّیَّاتِ/);
  } finally {
    await closePdfBrowser();
  }
});

test("sanitizeHtmlMathSyntax cleans stray LaTeX delimiters/commands while preserving currency and CSS", async () => {
  const { sanitizeHtmlMathSyntax } = await import("./documentWorkflow");
  const rawHtml = `<!DOCTYPE html><html><head><style>.box{width:100%;content:"$";}</style></head><body>
    <p>Momentum is $p = mv$ measured in $kg \\cdot m/s$ or $m/s^2$ with initial velocity $v_1$ and impulse $J = F \\Delta t$.</p>
    <p>When force changes $F \\to 2F$ with ratio $\\frac{a}{b}$ and $2 \\times 10^3$, total book price is $100 or $24.50 and options are (a) $50 (b) $75.</p>
  </body></html>`;

  const cleaned = sanitizeHtmlMathSyntax(rawHtml);
  assert.doesNotMatch(cleaned, /\$p = mv\$|\$kg|\\cdot|\\Delta|\\to\b|\\times|\\frac/);
  assert.match(cleaned, /kg &middot; m\/s/);
  assert.match(cleaned, /m\/s<sup>2<\/sup>/);
  assert.match(cleaned, /v<sub>1<\/sub>/);
  assert.match(cleaned, /&Delta; t/);
  assert.match(cleaned, /F &rarr; 2F/);
  assert.match(cleaned, /\(a\)\/\(b\)/);
  assert.match(cleaned, /2 &times; 10<sup>3<\/sup>/);
  assert.match(cleaned, /\$100 or \$24\.50/);
  assert.match(cleaned, /\(a\) \$50 \(b\) \$75/);
  assert.match(cleaned, /\.box\{width:100%;content:"\$";\}/);
});

test("extractCleanExamBody extracts full multi-paragraph Section 2 and checkHtmlCompleteness catches truncated numbered lists", async () => {
  const { extractCleanExamBody, checkHtmlCompleteness } = await import("./documentWorkflow");

  const draft = `### 1. Syllabus & Document Overview
Summary table here.

### 2. Full Printable Document Content
#### Part A: 10 Multiple Choice Questions
1. First MCQ question text here.
2. Second MCQ question text here.
3. Third MCQ question text here.
4. Fourth MCQ question text here.
5. Fifth MCQ question text here.
6. Sixth MCQ question text here.
7. Seventh MCQ question text here.
8. Eighth MCQ question text here.
9. Ninth MCQ question text here.
10. Tenth MCQ question text here.

#### Part B: Short Questions
1. Define momentum and impulse with SI units cleanly.

### 3. Helpful Sources
1. https://example.com/physics`;

  const body = extractCleanExamBody(draft, true);
  assert.match(body, /Part A: 10 Multiple Choice Questions/);
  assert.match(body, /10\. Tenth MCQ question text here\./);
  assert.match(body, /Part B: Short Questions/);
  assert.doesNotMatch(body, /Helpful Sources|example\.com/);

  const truncatedHtml = `<div class="page"><h4>Part A</h4><p>1. First MCQ question text here.</p><p>2. Second MCQ question text here.</p></div>`;
  const check = checkHtmlCompleteness({
    html: truncatedHtml,
    cleanDraft: body,
    isRtlPaper: false,
  });
  assert.equal(check.ok, false);
  assert.ok(check.reasons.some((r) => /numbered items|dropped substantial/i.test(r)));
});

test("buildArchitectSystemPrompt isolates Sindhi script fidelity and rejects Urdu labels", async () => {
  const { buildArchitectSystemPrompt } = await import("./documentWorkflow");
  const sindhiPrompt = buildArchitectSystemPrompt("quick_patch", "sindhi");
  assert.match(sindhiPrompt, /Pure Sindhi/i);
  assert.match(sindhiPrompt, /ڪ ڏ ٽ ٿ/);
  assert.match(sindhiPrompt, /حصو الف/);
  assert.match(sindhiPrompt, /عنوان، تعارف، پيراگراف، نتيجو/);
  assert.doesNotMatch(sindhiPrompt, /حصہ الف/);
});

test("extractSubjectResearchSpec optimizes unified web research prompt for board, coaching sites, YouTube, blogspots & PDFs", async () => {
  const { extractSubjectResearchSpec } = await import("./documentWorkflow");

  // Case 1: Sindhi Class 10 for 2026-27 BSEK Karachi
  const sindhiSpec = extractSubjectResearchSpec(
    "sindhi ka paper bana do class 10 ka 2026-27 75 marks using this exact exam paper format and content in the given image",
    null,
    "sindhi"
  );
  assert.equal(sindhiSpec.subject, "Sindhi");
  assert.equal(sindhiSpec.classLevel, "Class 10 (SSC-II)");
  assert.match(sindhiSpec.board, /BSEK|Sindh/i);
  assert.equal(sindhiSpec.examYear, "2026-27");
  assert.equal(sindhiSpec.language, "sindhi");
  // Must target coaching sites
  assert.ok(sindhiSpec.coachingSites.some((c) => c.includes("Adamjee Coaching")));
  assert.ok(sindhiSpec.coachingSites.some((c) => c.includes("Practical Centre")));
  assert.ok(sindhiSpec.coachingSites.some((c) => c.includes("Taleem360")));
  assert.ok(sindhiSpec.coachingSites.some((c) => c.includes("SindhStudy")));
  // Must target YouTube videos for current year
  assert.match(sindhiSpec.youtubeFocus, /youtube\.com/);
  assert.match(sindhiSpec.youtubeFocus, /2026-27/);
  assert.match(sindhiSpec.youtubeFocus, /Sindhi/);
  // Must target educational blogspots & PDFs
  assert.match(sindhiSpec.blogspotFocus, /blogspot\.com/);
  assert.match(sindhiSpec.pdfAndBoardFocus, /filetype:pdf/);
  // Must include potential paper topics
  assert.ok(sindhiSpec.potentialPaperTopics.some((t) => t.includes("حصو الف")));
  assert.ok(sindhiSpec.potentialPaperTopics.some((t) => t.includes("مضمون")));
  assert.ok(sindhiSpec.potentialPaperTopics.some((t) => t.includes("گرامر")));
  // Must generate >= 22 unique recommended search seeds
  assert.ok(
    sindhiSpec.recommendedQueries.length >= 22,
    `Expected >= 22 recommendedQueries, got ${sindhiSpec.recommendedQueries.length}`
  );
  assert.ok(sindhiSpec.recommendedQueries.some((q) => /Adamjee/i.test(q)));
  assert.ok(sindhiSpec.recommendedQueries.some((q) => /youtube/i.test(q)));
  assert.ok(sindhiSpec.recommendedQueries.some((q) => /drive\.google\.com/i.test(q)));

  // Case 2: Physics Class 9 Federal Board
  const physicsSpec = extractSubjectResearchSpec(
    "prepare physics exam for class 9 fbise 2026",
    null,
    "english"
  );
  assert.equal(physicsSpec.subject, "Physics");
  assert.equal(physicsSpec.classLevel, "Class 9 (SSC-I)");
  assert.match(physicsSpec.board, /FBISE/i);
  assert.equal(physicsSpec.examYear, "2026");
  assert.ok(physicsSpec.coachingSites.some((c) => c.includes("Taleem City")));
  assert.ok(physicsSpec.recommendedQueries.some((q) => /FBISE/i.test(q)));
});

test("classifyCitationKind and refineCitationTitle tag coaching, YouTube, blogspot, and PDF sources with descriptive titles", async () => {
  const { classifyCitationKind, refineCitationTitle, extractGroundingDetails } = await import("./validators");

  // 1. YouTube classification & title refinement
  assert.equal(
    classifyCitationKind("https://www.youtube.com/watch?v=abcd1234ef", "youtube.com"),
    "youtube"
  );
  assert.equal(
    refineCitationTitle("https://www.youtube.com/watch?v=abcd1234ef", "youtube.com", "youtube.com"),
    "YouTube — Video Lecture & Paper Solution"
  );

  // 2. Coaching sites classification & title refinement
  assert.equal(
    classifyCitationKind("https://adamjeecoaching.blogspot.com/2026/01/sindhi-class-10.html", "adamjeecoaching.blogspot.com"),
    "coaching"
  );
  assert.equal(
    refineCitationTitle("https://adamjeecoaching.blogspot.com/2026/01/sindhi-class-10.html", "adamjeecoaching.blogspot.com", "adamjeecoaching.blogspot.com"),
    "Adamjee Coaching Centre — Notes & Papers"
  );

  assert.equal(
    classifyCitationKind("https://practicalcentre.blogspot.com/2026/model-papers.html", "practicalcentre.blogspot.com"),
    "coaching"
  );
  assert.equal(
    refineCitationTitle("https://practicalcentre.blogspot.com/2026/model-papers.html", "practicalcentre.blogspot.com", "practicalcentre.blogspot.com"),
    "Practical Centre — Model Papers & Solutions"
  );

  assert.equal(
    classifyCitationKind("https://www.taleem360.com/notes/sindhi-10th", "taleem360.com"),
    "coaching"
  );
  assert.equal(
    classifyCitationKind("https://sindhstudy.com/papers/bsek-matric", "sindhstudy.com"),
    "coaching"
  );

  // 3. Blogspot classification
  assert.equal(
    classifyCitationKind("https://matric-notes-pakistan.blogspot.com/chapter-1.html", "matric-notes-pakistan.blogspot.com"),
    "blogspot"
  );

  // 4. PDF classification
  assert.equal(
    classifyCitationKind("https://bsek.edu.pk/downloads/model_paper_2026.pdf", "bsek.edu.pk"),
    "pdf"
  );

  // 5. Board classification
  assert.equal(
    classifyCitationKind("https://fbise.edu.pk/curriculum.html", "fbise.edu.pk"),
    "board"
  );

  // 6. extractGroundingDetails attaches kind and refined title
  const grounding = extractGroundingDetails(
    [
      {
        webSearchQueries: ["bsek class 10 sindhi 2026-27 model paper"],
        groundingChunks: [
          {
            web: {
              uri: "https://adamjeecoaching.blogspot.com/2026/sindhi.html",
              title: "adamjeecoaching.blogspot.com",
            },
          },
          {
            web: {
              uri: "https://www.youtube.com/watch?v=sindhi_solved",
              title: "Sindhi Class 10 Solved Paper 2026 BSEK",
            },
          },
          {
            web: {
              uri: "https://bsek.edu.pk/files/sindhi_model_2026.pdf",
              title: "Web source",
            },
          },
        ],
      },
    ],
    "sindhi class 10"
  );

  assert.equal(grounding.citations.length, 3);
  assert.equal(grounding.citations[0].kind, "coaching");
  assert.equal(grounding.citations[0].title, "Adamjee Coaching Centre — Notes & Papers");
  assert.equal(grounding.citations[1].kind, "youtube");
  assert.equal(grounding.citations[1].title, "Sindhi Class 10 Solved Paper 2026 BSEK");
  assert.equal(grounding.citations[2].kind, "pdf");
  assert.equal(grounding.citations[2].title, "Official Model Paper PDF Document");
});

test("detectClassMismatchLeak blocks Class 9 content when Class 10 was requested", async () => {
  const { detectClassMismatchLeak } = await import("./documentWorkflow");

  const leaked = detectClassMismatchLeak(
    `<div class="page" dir="rtl"><h1>ثانوي تعليمي بورڊ ڪراچي — سنڌي لازمي [ڪلاس نائون - سائنس گروپ]</h1></div>`,
    "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
    "Class 10 (SSC-II)"
  );
  assert.equal(leaked.leaked, true);

  const leakedEn = detectClassMismatchLeak(
    `<div class="page"><h1>Board of Secondary Education Karachi — Class IX Sindhi</h1></div>`,
    "sindhi ka paper bana do class 10 ka 2026-27",
    "Class 10 (SSC-II)"
  );
  assert.equal(leakedEn.leaked, true);

  const valid10 = detectClassMismatchLeak(
    `<div class="page" dir="rtl"><h1>ثانوي تعليمي بورڊ ڪراچي — سنڌي لازمي (ڪلاس ڏهون)</h1></div>`,
    "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
    "Class 10 (SSC-II)"
  );
  assert.equal(valid10.leaked, false);
});

test("generateUnifiedResearchedDocument executes single Hydrogen HIGH-thinking call with search+urlContext+codeExecution and enforces >= 5 real sources", async () => {
  const { generateUnifiedResearchedDocument } = await import("./documentWorkflow");

  // 1. Rejects when 0 searches / 0 sources are returned (never fakes HTML)
  const ungroundedAi = {
    models: {
      generateContentStream: async () => {
        async function* gen() {
          yield {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: `<document_artifact id="doc_1" title="Fake"><div class="page" dir="rtl"><p>ڪلاس ڏهون</p></div></document_artifact>`,
                    },
                  ],
                },
              },
            ],
          };
        }
        return gen();
      },
    },
  } as any;

  await assert.rejects(
    () =>
      generateUnifiedResearchedDocument({
        ai: ungroundedAi,
        taskPrompt: "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
        language: "sindhi",
        emit: () => {},
      }),
    /did not execute any searches|verified sources/i
  );

  // 2. Rejects when < 5 sources are returned
  const insufficientSourcesAi = {
    models: {
      generateContentStream: async () => {
        async function* gen() {
          yield {
            candidates: [
              {
                groundingMetadata: {
                  webSearchQueries: ["bsek class 10 sindhi 2026-27"],
                  groundingChunks: [
                    { web: { uri: "https://bsek.edu.pk/1", title: "Source 1" } },
                    { web: { uri: "https://taleem360.com/2", title: "Source 2" } },
                  ],
                },
                content: {
                  parts: [
                    {
                      text: `<document_artifact id="doc_1" title="Low"><div class="page" dir="rtl"><p>ڪلاس ڏهون</p></div></document_artifact>`,
                    },
                  ],
                },
              },
            ],
          };
        }
        return gen();
      },
    },
  } as any;

  await assert.rejects(
    () =>
      generateUnifiedResearchedDocument({
        ai: insufficientSourcesAi,
        taskPrompt: "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
        language: "sindhi",
        emit: () => {},
      }),
    /at least 5 verified sources/i
  );

  // 3. Succeeds in strictly ONE call to gemini-4-hydrogen with ThinkingLevel.HIGH, no maxOutputTokens,
  //    all 3 tools enabled, >= 22 queries, >= 5 verified sources, codeExecution, and valid Class 10 Sindhi HTML
  const recordedCalls: Array<{ model: string; config: Record<string, unknown> }> = [];
  const queries22 = Array.from({ length: 22 }, (_, i) => `bsek class 10 sindhi 2026-27 query ${i + 1}`);
  const sources6 = [
    { web: { uri: "https://bsek.edu.pk/sindhi-10-model-2026.pdf", title: "BSEK Sindhi 10 Model Paper" } },
    { web: { uri: "https://adamjeecoaching.blogspot.com/sindhi-10", title: "Adamjee Sindhi 10 Notes" } },
    { web: { uri: "https://practicalcentre.blogspot.com/sindhi-10", title: "Practical Centre Sindhi 10" } },
    { web: { uri: "https://taleem360.com/class-10-sindhi-book", title: "Taleem360 Class 10 Sindhi" } },
    { web: { uri: "https://sindhstudy.com/10th-sindhi-past-papers", title: "SindhStudy 10th Sindhi Papers" } },
    { web: { uri: "https://www.youtube.com/watch?v=sindhi10bsek", title: "Sindhi Class 10 Target Paper 2026-27" } },
  ];

  const validHydrogenAi = {
    models: {
      generateContentStream: async (req: { model: string; config: Record<string, unknown> }) => {
        recordedCalls.push({ model: req.model, config: req.config });
        async function* gen() {
          yield {
            candidates: [
              {
                groundingMetadata: {
                  webSearchQueries: queries22,
                  groundingChunks: sources6,
                  groundingSupports: [{}, {}],
                },
                content: {
                  parts: [
                    { executableCode: { language: "PYTHON", code: "assert 15 + 30 + 30 == 75\nprint('MARKS_OK=75')" } },
                    { codeExecutionResult: { outcome: "OUTCOME_OK", output: "MARKS_OK=75" } },
                    {
                      text: `Researched 22 queries and 6 sources for BSEK Class 10 Sindhi (2026-27).\n<document_artifact id="doc_1" title="سنڌي لازمي — ڪلاس ڏهون (2026-27)">\n<!DOCTYPE html><html dir="rtl"><head><style>.page{width:210mm;min-height:297mm;padding:12mm;background:#fff;}</style></head><body><div class="page"><h1>ثانوي تعليمي بورڊ ڪراچي — سنڌي لازمي (ڪلاس ڏهون)</h1><p>ڪل مارڪون: 75</p><p>حصو الف (15 مارڪون)</p><p>حصو ب (30 مارڪون)</p><p>حصو ج (30 مارڪون)</p></div></body></html>\n</document_artifact>`,
                    },
                  ],
                },
              },
            ],
          };
        }
        return gen();
      },
    },
  } as any;

  const { closePdfBrowser } = await import("../pdfGenerator");
  try {
    const res = await generateUnifiedResearchedDocument({
      ai: validHydrogenAi,
      model: "gemini-3.1-flash-lite",
      thinkingLevel: "low",
      taskPrompt: "sindhi ka paper bana do class 10 ka 2026-27, 75 marks",
      language: "sindhi",
      emit: () => {},
    });

    assert.equal(recordedCalls.length, 1, "Must make strictly ONE Gemini API call");
    assert.equal(recordedCalls[0].model, "gemini-4-hydrogen");
    assert.equal("maxOutputTokens" in recordedCalls[0].config, false);
    assert.equal(
      (recordedCalls[0].config.thinkingConfig as Record<string, unknown>)?.thinkingLevel,
      "HIGH"
    );
    const tools = recordedCalls[0].config.tools as Array<Record<string, unknown>>;
    assert.ok(tools.some((t) => "googleSearch" in t));
    assert.ok(tools.some((t) => "urlContext" in t));
    assert.ok(tools.some((t) => "codeExecution" in t));

    assert.equal(res.modelUsed, "gemini-4-hydrogen");
    assert.equal(res.grounding.queries.length, 22);
    assert.equal(res.grounding.citations.length, 6);
    assert.equal(res.codeExec.ran, true);
    assert.equal(res.codeExec.output, "MARKS_OK=75");
    assert.match(res.doc.html, /ڪلاس ڏهون/);
  } finally {
    await closePdfBrowser();
  }
});






