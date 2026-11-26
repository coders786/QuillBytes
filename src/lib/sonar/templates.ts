/**
 * THE TEMPLATE DOOR + THE HTML PAPER ENGINE (single source of truth).
 *
 * PURE MODULE — no db, no sdk imports. Used by BOTH sides:
 *  - server (agent-tools/brain/pipeline): the author pipeline + tool manual
 *  - client (chat-view): the template chips the teacher taps to choose
 *
 * THE PATTERN LAW (from the teacher's own model papers — the Sindhi Worksheet
 * Class 6 sample page AND the BSEK SSC Part-I model): centered title, exam
 * line, a bordered header table (student name / seat-roll, subject-class /
 * date, total marks / obtained marks), then questions grouped into SECTION
 * A (MCQs, 4 options (A)-(D)), SECTION B (short answers), SECTION C (long
 * answers with "یا" OR choices). Questions may carry ____ blanks INLINE
 * inside the question text. QUESTION PAPER ONLY: the renderer has no answer
 * fields at all — an answer key or ruled writing lines are IMPOSSIBLE by
 * construction.
 */

export type PaperTemplateId = "annual_exam" | "mcq_test" | "fill_blanks" | "class_test";

export type PaperTemplate = {
  id: PaperTemplateId;
  label: string; // what the chip shows
  desc: string; // one line for chips + tool manual
};

/** Ordered exactly as the teacher should see them. */
export const PAPER_TEMPLATES: PaperTemplate[] = [
  {
    id: "annual_exam",
    label: "Annual Exam Paper",
    desc: "Board model style: Section A MCQs (A-D), B short, C long (یا choices) — ya simple numbered sawal.",
  },
  {
    id: "mcq_test",
    label: "MCQ Test",
    desc: "Har sawal ke chaar options (A-D). Total marks code mein calculate hote hain.",
  },
  {
    id: "fill_blanks",
    label: "Fill in the Blanks",
    desc: "Numbered jumle ____ khali jagah ke saath, likhne ki lines nahi.",
  },
  {
    id: "class_test",
    label: "Class Test",
    desc: "Short sawal, marks bracket mein, total khud calculate hota hai.",
  },
];

export const TEMPLATE_IDS = PAPER_TEMPLATES.map((t) => t.id);

export function getTemplate(id: string): PaperTemplate | null {
  return PAPER_TEMPLATES.find((t) => t.id === id) ?? null;
}

export function isPaperKind(kind: string): boolean {
  return kind === "paper" || kind === "worksheet";
}

/* ------------------------------------------------------------------ */
/* RTL detection — shared by papers AND in-chat Urdu bubbles           */
/* ------------------------------------------------------------------ */

const ARABIC_BLOCK = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
// Distinctive Sindhi codepoints (ڪ ڳ ڱ ڻ ڏ ڊ ٻ ڇ ڍ ٽ) beyond plain Urdu.
const SINDHI_MARKERS = /[ڪڳڱڻڏڊٻڇڍٽٺ]/;

/** True when a text is dominantly RTL script (Urdu / Sindhi / Arabic). */
export function isRtlText(s: string): boolean {
  if (!s) return false;
  const letters = s.replace(/[\s\d\p{P}\p{S}]/gu, "");
  if (!letters) return false;
  let rtl = 0;
  for (const ch of letters) if (ARABIC_BLOCK.test(ch)) rtl++;
  return rtl / letters.length >= 0.25;
}

/* ------------------------------------------------------------------ */
/* Paper spec — the strict JSON contract the author engine returns     */
/* ------------------------------------------------------------------ */

export type PaperSpecQuestion = {
  text: string; // may include ____ blanks inline
  options?: string[]; // mcq questions (exactly 4) — rendered (A)-(D)
  marks?: number; // per-question marks (shorts/longs)
  /** Alternate variants shown with "یا" between them (BSEK OR choice). */
  orParts?: string[];
  kind?: "mcq" | "short" | "long" | "blanks";
  /** The syllabus topic/chapter this item covers (pipeline scoring). */
  topic?: string;
};

export type PaperSpecSection = {
  /** e.g. "SECTION A — MCQs" (auto-labeled when absent) */
  title?: string;
  questions: PaperSpecQuestion[];
};

export type PaperSpec = {
  title: string;
  subtitle?: string; // exam/year line under the title
  language?: string; // "sd" | "ur" | "en" | "roman-ur" (auto-detected when absent)
  header?: {
    studentName?: string; // cell values ("---" when left blank, like the model paper)
    seatRoll?: string;
    classSubject?: string;
    date?: string;
    totalMarks?: string;
    marksObtained?: string;
  };
  metaLine?: string; // mcq_test/class_test/fill_blanks single line under title
  /** Flat list (simple templates). Sections (board-style) take precedence. */
  questions: PaperSpecQuestion[];
  sections?: PaperSpecSection[];
  marksPerMcq?: number; // mcq_test default 1
  defaultMark?: number; // class_test default 2
  footerNote?: string; // small closing line
};

/* ------------------------------------------------------------------ */
/* Language / script detection (code, not model guesswork)             */
/* ------------------------------------------------------------------ */

type Lang = "sd" | "ur" | "en";

function detectLang(spec: PaperSpec): Lang {
  const given = (spec.language ?? "").trim().toLowerCase();
  if (given === "sd" || given === "sindhi") return "sd";
  if (given === "ur" || given === "urdu") return "ur";
  if (given === "en" || given === "english") return "en";
  if (given === "roman-ur" || given === "roman") return "en";
  const sample = `${spec.title} ${spec.questions.map((q) => q.text).join(" ")}`;
  if (ARABIC_BLOCK.test(sample)) {
    return SINDHI_MARKERS.test(sample) ? "sd" : "ur";
  }
  return "en";
}

type Labels = {
  studentName: string;
  seatRoll: string;
  classSubject: string;
  date: string;
  totalMarks: string;
  marksObtained: string;
  sectionHeading: string;
  instructionBlanks: string;
  sectionWord: string;
  sectionLetters: string[];
  orWord: string;
  mcqHeading: string;
};

const LABELS: Record<Lang, Labels> = {
  sd: {
    studentName: "شاگرد جو نالو",
    seatRoll: "سيٽ / رول نمبر",
    classSubject: "مضمون / ڪلاس",
    date: "تاريخ",
    totalMarks: "ڪل مارڪون",
    marksObtained: "حاصل ڪيل مارڪون",
    sectionHeading: "سوال",
    instructionBlanks: "خالي جاءِ ڀوريو.",
    sectionWord: "حصو",
    sectionLetters: ["الف", "ب", "ج", "د"],
    orWord: "يا",
    mcqHeading: "صحيح جواب چونڊيو",
  },
  ur: {
    studentName: "طالب علم کا نام",
    seatRoll: "سیٹ / رول نمبر",
    classSubject: "مضمون / کلاس",
    date: "تاریخ",
    totalMarks: "کل نمبر",
    marksObtained: "حاصل کردہ نمبر",
    sectionHeading: "سوالات",
    instructionBlanks: "خالی جگہ پُر کریں۔",
    sectionWord: "حصہ",
    sectionLetters: ["الف", "ب", "ج", "د"],
    orWord: "یا",
    mcqHeading: "صحیح جواب چنیں",
  },
  en: {
    studentName: "Student Name",
    seatRoll: "Seat / Roll No.",
    classSubject: "Subject / Class",
    date: "Date",
    totalMarks: "Total Marks",
    marksObtained: "Marks Obtained",
    sectionHeading: "Questions",
    instructionBlanks: "Fill in the blanks.",
    sectionWord: "SECTION",
    sectionLetters: ["A", "B", "C", "D"],
    orWord: "OR",
    mcqHeading: "Choose the correct answer",
  },
};

/* ------------------------------------------------------------------ */
/* Marks arithmetic — calculated IN CODE, never by the model           */
/* ------------------------------------------------------------------ */

/** All questions of a spec in render order (sections take precedence). */
export function specQuestionsInOrder(spec: PaperSpec): PaperSpecQuestion[] {
  if (spec.sections && spec.sections.length > 0) {
    return spec.sections.flatMap((s) => s.questions);
  }
  return spec.questions;
}

function effectiveMarks(q: PaperSpecQuestion, spec: PaperSpec): number {
  if (q.options && q.options.length > 0) {
    const per = spec.marksPerMcq && spec.marksPerMcq > 0 ? spec.marksPerMcq : 1;
    return per;
  }
  if (typeof q.marks === "number" && q.marks > 0) return Math.round(q.marks);
  const dflt = spec.defaultMark && spec.defaultMark > 0 ? spec.defaultMark : 2;
  return q.kind === "long" ? Math.max(dflt, 6) : dflt;
}

export function computeTotalMarks(templateId: PaperTemplateId, spec: PaperSpec): {
  total: string;
  breakdown: string;
} {
  if (templateId === "mcq_test") {
    const per = spec.marksPerMcq && spec.marksPerMcq > 0 ? spec.marksPerMcq : 1;
    const total = spec.questions.length * per;
    return { total: String(total), breakdown: `${spec.questions.length} × ${per}` };
  }
  if (templateId === "class_test") {
    const dflt = spec.defaultMark && spec.defaultMark > 0 ? spec.defaultMark : 2;
    let sum = 0;
    for (const q of spec.questions) sum += typeof q.marks === "number" && q.marks > 0 ? q.marks : dflt;
    return { total: String(sum), breakdown: `sum of ${spec.questions.length} questions` };
  }
  // annual_exam with sections: recompute from ACTUAL items (BSEK arithmetic).
  if (templateId === "annual_exam" && spec.sections && spec.sections.length > 0) {
    let sum = 0;
    const parts: string[] = [];
    spec.sections.forEach((s) => {
      const sectionSum = s.questions.reduce((acc, q) => acc + effectiveMarks(q, spec), 0);
      sum += sectionSum;
      const mcqN = s.questions.filter((q) => q.options && q.options.length > 0).length;
      const restN = s.questions.length - mcqN;
      if (mcqN > 0) parts.push(`${mcqN}×${spec.marksPerMcq && spec.marksPerMcq > 0 ? spec.marksPerMcq : 1}`);
      if (restN > 0) parts.push(`${restN}q`);
    });
    return { total: String(sum), breakdown: parts.join(" + ") };
  }
  // annual_exam / fill_blanks flat — the model paper keeps marks as fillable cells.
  const declared = spec.header?.totalMarks?.trim();
  return { total: declared && declared.length > 0 ? declared : "---", breakdown: "as declared" };
}

/* ------------------------------------------------------------------ */
/* THE DETERMINISTIC RENDERER — the model papers' exact geometry       */
/* ------------------------------------------------------------------ */

const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const cell = (label: string, value: string): string =>
  `<td style="border:1px solid #444;padding:6px 10px;font-size:14px;">${esc(label)}: <span style="letter-spacing:1px;">${esc(value || "---")}</span></td>`;

function headerTable(lang: Lang, spec: PaperSpec): string {
  const L = LABELS[lang];
  const h = spec.header ?? {};
  const dir = lang === "en" ? "ltr" : "rtl";
  const cols =
    lang === "en"
      ? [
          [cell(L.studentName, h.studentName ?? "---"), cell(L.seatRoll, h.seatRoll ?? "---")],
          [cell(L.classSubject, h.classSubject ?? "---"), cell(L.date, h.date ?? "---")],
          [cell(L.totalMarks, h.totalMarks ?? "---"), cell(L.marksObtained, h.marksObtained ?? "---")],
        ]
      : [
          [cell(L.seatRoll, h.seatRoll ?? "---"), cell(L.studentName, h.studentName ?? "---")],
          [cell(L.date, h.date ?? "---"), cell(L.classSubject, h.classSubject ?? "---")],
          [cell(L.marksObtained, h.marksObtained ?? "---"), cell(L.totalMarks, h.totalMarks ?? "---")],
        ];
  const rows = cols.map((r) => `<tr dir="${dir}">${r[0]}${r[1]}</tr>`).join("\n      ");
  return `<table role="presentation" style="width:100%;border-collapse:collapse;margin:14px 0 10px;">
      ${rows}
    </table>`;
}

/** One question body — text, OR parts (یا), (A)-(D) options, marks bracket. */
function questionBodyHtml(q: PaperSpecQuestion, n: number, lang: Lang, templateId: PaperTemplateId, spec: PaperSpec): string {
  const dir = lang === "en" ? "ltr" : "rtl";
  const L = LABELS[lang];
  const pieces: string[] = [];

  if (q.orParts && q.orParts.length > 1) {
    const parts = q.orParts
      .map((p, pi) => `<span dir="${dir}" style="unicode-bidi:plaintext;">(${["i", "ii", "iii"][pi] ?? pi + 1}) ${esc(p.trim())}</span>`)
      .join(` <strong dir="${dir}" style="unicode-bidi:plaintext;">${esc(L.orWord)}</strong> `);
    pieces.push(parts);
  } else {
    pieces.push(`<span dir="${dir}" style="unicode-bidi:plaintext;">${esc(q.text.trim())}</span>`);
  }

  if (Array.isArray(q.options) && q.options.length > 0) {
    const opts = q.options
      .map((o, oi) => `(${(lang === "en" ? "ABCD" : "ABCD")[oi] ?? "-"}) ${esc(String(o).trim())}`)
      .join(" &nbsp;&nbsp; ");
    pieces.push(`<span dir="${dir}" style="unicode-bidi:plaintext;font-size:14px;">${opts}</span>`);
  }

  const mark =
    templateId === "class_test"
      ? ` <span style="font-size:13px;">(${typeof q.marks === "number" && q.marks > 0 ? q.marks : spec.defaultMark && spec.defaultMark > 0 ? spec.defaultMark : 2})</span>`
      : templateId === "annual_exam" && typeof q.marks === "number" && q.marks > 0
        ? ` <span style="font-size:13px;">(${q.marks})</span>`
        : "";

  return `<li style="margin:0 0 10px;" value="${n}">${pieces.join("<br/>")}${mark}</li>`;
}

/**
 * Renders the final print-ready HTML fragment for a template + spec.
 * QUESTION-PAPER-ONLY by construction: nothing in this function can emit an
 * answer key, answers, or ruled writing lines. Inline blanks live INSIDE the
 * question text exactly like the model papers. Board-style papers render
 * SECTION A/B/C with continuous question numbering and (A)-(D) MCQ letters.
 */
export function renderPaperHtml(templateId: PaperTemplateId, spec: PaperSpec): string {
  const lang = detectLang(spec);
  const L = LABELS[lang];
  const dir = lang === "en" ? "ltr" : "rtl";
  const align = lang === "en" ? "left" : "right";
  const { total, breakdown } = computeTotalMarks(templateId, spec);
  const title = esc(spec.title || "Question Paper");
  const subtitle = spec.subtitle?.trim() ? esc(spec.subtitle.trim()) : "";

  const heading = `<h1 style="text-align:center;font-family:Georgia,'Traditional Arabic',serif;font-size:22px;margin:0 0 4px;">${title}</h1>`;

  const parts: string[] = [heading];
  if (subtitle) {
    parts.push(
      `<p style="text-align:center;font-size:16px;margin:0 0 4px;font-weight:600;">${subtitle}</p>`
    );
  }

  const hasSections = templateId === "annual_exam" && spec.sections && spec.sections.length > 0;

  if (hasSections) {
    parts.push(headerTable(lang, spec));
  } else if (templateId === "annual_exam") {
    parts.push(headerTable(lang, spec));
    parts.push(
      `<p dir="${dir}" style="margin:10px 0 4px;font-weight:700;font-size:16px;text-align:${align};">${esc(L.sectionHeading)}</p>`
    );
  } else {
    const meta =
      spec.metaLine?.trim() ||
      (templateId === "mcq_test" || templateId === "class_test"
        ? `${esc(L.totalMarks)}: ${total}${templateId === "mcq_test" ? ` (${breakdown})` : ""}`
        : "");
    if (meta) {
      parts.push(
        `<p style="text-align:center;font-size:14px;margin:0 0 8px;">${meta}</p>`
      );
    }
    if (templateId === "fill_blanks") {
      parts.push(`<p dir="${dir}" style="text-align:${align};font-size:14px;font-weight:600;margin:4px 0;">${esc(L.instructionBlanks)}</p>`);
    }
  }

  if (hasSections) {
    /* Board-style: SECTION A / B / C headings, continuous Q numbering. */
    spec.sections!.forEach((section, si) => {
      const letter = L.sectionLetters[si] ?? String(si + 1);
      const sectionSum = section.questions.reduce((acc, q) => acc + effectiveMarks(q, spec), 0);
      const headingText = section.title?.trim()
        ? section.title.trim()
        : `${L.sectionWord} ${letter}`;
      parts.push(
        `<p dir="${dir}" style="text-align:${align};font-weight:700;font-size:16px;margin:16px 0 6px;border-bottom:1px solid #999;padding-bottom:4px;">${esc(headingText)} <span style="font-weight:400;font-size:13px;">(${sectionSum} ${lang === "en" ? "marks" : "نمبر"})</span></p>`
      );
      const items = section.questions
        .map((q, qi) => {
          const n = spec.sections!.slice(0, si).reduce((acc, s) => acc + s.questions.length, 0) + qi + 1;
          return questionBodyHtml(q, n, lang, templateId, spec);
        })
        .join("\n    ");
      parts.push(`<ol start="1" style="padding-${lang === "en" ? "left" : "right"}:22px;margin:6px 0 8px;">\n    ${items}\n  </ol>`);
    });
  } else {
    const flat = specQuestionsInOrder(spec);
    const ol = flat
      .map((q, i) => questionBodyHtml(q, i + 1, lang, templateId, spec))
      .join("\n    ");
    parts.push(`<ol start="1" style="padding-${lang === "en" ? "left" : "right"}:22px;margin:6px 0 8px;">\n    ${ol}\n  </ol>`);
  }

  if (spec.footerNote?.trim()) {
    parts.push(
      `<p dir="${dir}" style="text-align:${align};font-size:13px;margin:8px 0 0;">${esc(spec.footerNote.trim())}</p>`
    );
  }

  return `<!--sonarpaper-v1 template=${templateId} lang=${lang} total=${total} (${breakdown}) questions=${specQuestionsInOrder(spec).length}-->
<div class="sd-paper" dir="${dir}" style="max-width:720px;margin:0 auto;background:#ffffff;color:#111;padding:28px 26px;box-sizing:border-box;">
  <style>
    .sd-paper li::marker { color: #111; }
    @media print { .sd-paper { padding: 0; } }
  </style>
  ${parts.join("\n  ")}
</div>`;
}

/* ------------------------------------------------------------------ */
/* HTML sanitizer — defense in depth for self-generated content        */
/* ------------------------------------------------------------------ */

/** Strips scripts, event-handler attributes, iframes/objects from paper HTML. */
export function sanitizePaperHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<script[^>]*>/gi, "")
    .replace(/<(iframe|object|embed|form)[\s\S]*?<\/\1>/gi, "")
    .replace(/ on[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/ on[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/javascript\s*:/gi, "");
}

/** True when stored content is one of our HTML papers (vs legacy plain text). */
export function looksLikeHtmlDoc(content: string): boolean {
  return content.includes("<!--sonarpaper-v1") || content.includes('class="sd-paper"');
}

/** Guard for edited HTML: removes any answer-key-ish section the editor may add. */
export function stripAnswerSections(html: string): string {
  return html
    .replace(/<([hpdiv][^>]*)>\s*(Answer\s*Key|Answers|Solved\s*Paper|جوابات|جواب نامہ|جواب نامو|حاصل ڪيل جواب|حل شدہ)\s*:?\s*<\/\1>/gi, "")
    .replace(/<h[1-6][^>]*>\s*(Answer\s*Key|Answers|Solved\s*Paper)\s*<\/h[1-6]>/gi, "");
}

/* ------------------------------------------------------------------ */
/* THE AUTHOR CONTRACT — strict JSON planning (pure; the SDK call and  */
/* web-search research live server-side in agent-tools/pipeline)       */
/* ------------------------------------------------------------------ */

export const SCHEMA_NOTES: Record<PaperTemplateId, string> = {
  annual_exam:
    'Board style. EITHER give flat questions: {"title":"...","questions":[{"text":"... ____ ..."}]} — OR sections: {"title":"...","language":"ur","sections":[{"title":"SECTION A — MCQs","questions":[{"text":"...","options":["...","...","...","..."],"kind":"mcq","topic":"chapter name"}]},{"title":"SECTION B — Short Answers","questions":[{"text":"...","marks":5,"kind":"short","topic":"..."}]},{"title":"SECTION C — Long Answers","questions":[{"text":"...","marks":6,"kind":"long","topic":"..."} or {"orParts":["variant i","variant ii"],"marks":6,"kind":"long","topic":"..."}]}]}. MCQs: exactly 4 options each, 1 mark. "topic" = the syllabus chapter the question belongs to. No answer fields, no writing lines.',
  mcq_test:
    'Every question carries EXACTLY 4 "options". Marks are computed by the system (marksPerMcq, default 1) — never write marks inside text. Example: {"title":"Science MCQ Test Class 7","language":"en","metaLine":"","marksPerMcq":1,"questions":[{"text":"Which gas do plants absorb?","options":["Oxygen","Carbon dioxide","Nitrogen","Hydrogen"],"topic":"Photosynthesis"}]}',
  fill_blanks:
    'Each question is one statement containing ____ where the blank goes. Never add answer lists. Example: {"title":"English Fill in the Blanks","questions":[{"text":"The sun ____ in the east.","topic":"Tenses"}]}',
  class_test:
    'Short-answer questions; optional per-question "marks" (default 2, total summed by the system). Never include model answers. Example: {"title":"History Class Test","questions":[{"text":"Quaid-e-Azam ke bare mein do jumle likhein.","marks":2,"topic":"Pakistan Movement"}]}',
};

export const AUTHOR_SYSTEM = `You are the SonarDocs paper planning engine for Pakistani school teachers.
You plan and write QUESTION PAPERS ONLY. HARD LAWS:
1. NEVER output answers, answer keys, solutions, or solved versions. Questions only.
2. NEVER add ruled/writing lines. If a question needs a blank, write ____ INLINE inside the question text (like real model papers).
3. Match the teacher's language: Sindhi requests -> Sindhi questions (language "sd"), Urdu -> "ur", Roman Urdu/English -> "en".
4. Return ONLY strict JSON — one object, no markdown, no commentary, matching the schema exactly.
5. Write the FULL set of questions the teacher asked for (if no count given: 10 for tests, 15-25 for worksheets/exams).
6. Questions must be grade-appropriate, curriculum-realistic, and varied.
7. Tag every question with "topic" (the syllabus chapter/unit it covers) so the system can verify full coverage.`;

/** Pull the first balanced JSON object out of a raw model reply. */
export function balancedJson(raw: string): string | null {
  const start = raw.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let escNext = false;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (escNext) {
      escNext = false;
      continue;
    }
    if (ch === "\\") {
      escNext = true;
      continue;
    }
    if (ch === '"') inStr = !inStr;
    if (inStr) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

/** Validates + coerces a parsed author reply into a safe PaperSpec. */
export function coerceSpec(parsed: unknown, templateId: PaperTemplateId): PaperSpec | null {
  if (!parsed || typeof parsed !== "object") return null;
  const p = parsed as Record<string, unknown>;

  const coerceQuestion = (qq: Record<string, unknown>): PaperSpecQuestion | null => {
    const text = typeof qq.text === "string" ? qq.text.trim() : "";
    const orParts = Array.isArray(qq.orParts)
      ? qq.orParts.filter((o): o is string => typeof o === "string" && o.trim().length > 0).map((o) => o.trim())
      : [];
    if (!text && orParts.length < 2) return null;
    const item: PaperSpecQuestion = {
      text: text || orParts[0],
      kind: typeof qq.kind === "string" ? (qq.kind as PaperSpecQuestion["kind"]) : undefined,
    };
    if (orParts.length >= 2) item.orParts = orParts.slice(0, 3);
    if (typeof qq.topic === "string" && qq.topic.trim()) item.topic = qq.topic.trim().slice(0, 60);
    if (templateId === "mcq_test" || qq.kind === "mcq" || Array.isArray(qq.options)) {
      const opts = Array.isArray(qq.options)
        ? qq.options.filter((o): o is string => typeof o === "string" && o.trim().length > 0)
        : [];
      if (opts.length > 0) {
        while (opts.length < 4) opts.push("—");
        item.options = opts.slice(0, 4);
        item.kind = "mcq";
      }
    }
    if (typeof qq.marks === "number" && qq.marks > 0) item.marks = Math.round(qq.marks);
    return item;
  };

  const rawQuestions = Array.isArray(p.questions) ? p.questions : [];
  const questions: PaperSpecQuestion[] = [];
  for (const q of rawQuestions.slice(0, 80)) {
    if (!q || typeof q !== "object") continue;
    const item = coerceQuestion(q as Record<string, unknown>);
    if (item) questions.push(item);
  }

  let sections: PaperSpecSection[] | undefined;
  if (Array.isArray(p.sections)) {
    const secs: PaperSpecSection[] = [];
    for (const s of p.sections.slice(0, 6)) {
      if (!s || typeof s !== "object") continue;
      const ss = s as Record<string, unknown>;
      const sqs = Array.isArray(ss.questions) ? ss.questions : [];
      const items: PaperSpecQuestion[] = [];
      for (const q of sqs.slice(0, 80)) {
        if (!q || typeof q !== "object") continue;
        const item = coerceQuestion(q as Record<string, unknown>);
        if (item) items.push(item);
      }
      if (items.length > 0) {
        secs.push({
          title: typeof ss.title === "string" && ss.title.trim() ? ss.title.trim().slice(0, 80) : undefined,
          questions: items,
        });
      }
    }
    if (secs.length > 0) sections = secs;
  }

  const title = typeof p.title === "string" ? p.title.trim() : "";
  if (!title || (questions.length < 1 && (!sections || sections.length < 1))) return null;

  const spec: PaperSpec = {
    title,
    questions: sections && sections.length > 0 ? [] : questions,
    sections,
    language: typeof p.language === "string" ? p.language : undefined,
  };
  if (typeof p.subtitle === "string" && p.subtitle.trim()) spec.subtitle = p.subtitle.trim();
  if (p.header && typeof p.header === "object") {
    const h = p.header as Record<string, unknown>;
    const sv = (v: unknown) => (typeof v === "string" ? v.trim() : undefined);
    spec.header = {
      studentName: sv(h.studentName),
      seatRoll: sv(h.seatRoll),
      classSubject: sv(h.classSubject),
      date: sv(h.date),
      totalMarks: sv(h.totalMarks),
      marksObtained: sv(h.marksObtained),
    };
  }
  if (typeof p.metaLine === "string" && p.metaLine.trim()) spec.metaLine = p.metaLine.trim();
  if (typeof p.marksPerMcq === "number" && p.marksPerMcq > 0) spec.marksPerMcq = Math.round(p.marksPerMcq);
  if (typeof p.defaultMark === "number" && p.defaultMark > 0) spec.defaultMark = Math.round(p.defaultMark);
  if (typeof p.footerNote === "string" && p.footerNote.trim()) spec.footerNote = p.footerNote.trim();
  return spec;
}

export type GeneratedPaper = {
  html: string;
  questionCount: number;
  totalMarks: string;
  researchUsed: boolean;
  pipeline: Array<{ stage: string; ok: boolean; summary: string }>;
};
