/**
 * THE TEMPLATE DOOR + THE HTML PAPER ENGINE (single source of truth).
 *
 * PURE MODULE — no db, no sdk imports. Used by BOTH sides:
 *  - server (agent-tools/brain): the author pipeline + tool manual
 *  - client (chat-view): the template chips the teacher taps to choose
 *
 * THE PATTERN LAW (from the teacher's own model paper — Sindhi Worksheet
 * Class 6 sample page): centered title, exam line, a bordered header table
 * (student name / seat-roll, subject-class / date, total marks / obtained
 * marks), then a numbered question list. Questions may carry ____ blanks
 * INLINE inside the question text. QUESTION PAPER ONLY: the renderer has no
 * answer fields at all — an answer key or ruled writing lines are IMPOSSIBLE
 * by construction.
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
    desc: "Model-paper style: header table (naam/roll/date/marks) + numbered sawal with blanks. Aap ke sample page jaisa.",
  },
  {
    id: "mcq_test",
    label: "MCQ Test",
    desc: "Har sawal ke chaar options (a-d). Total marks code mein calculate hote hain.",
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
/* Paper spec — the strict JSON contract the author engine returns     */
/* ------------------------------------------------------------------ */

export type PaperSpecQuestion = {
  text: string; // may include ____ blanks inline
  options?: string[]; // mcq_test only (exactly 4)
  marks?: number; // class_test per-question marks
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
  questions: PaperSpecQuestion[];
  marksPerMcq?: number; // mcq_test default 1
  defaultMark?: number; // class_test default 2
  footerNote?: string; // small closing line
};

/* ------------------------------------------------------------------ */
/* Language / script detection (code, not model guesswork)             */
/* ------------------------------------------------------------------ */

const ARABIC_BLOCK = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
// Distinctive Sindhi codepoints (ڪ ڳ ڱ ڻ ڏ ڊ ٻ ڇ ڍ ٽ) beyond plain Urdu.
const SINDHI_MARKERS = /[ڪڳڱڻڏڊٻڇڍٽٺ]/;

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

const LABELS: Record<Lang, Record<string, string>> = {
  sd: {
    studentName: "شاگرد جو نالو",
    seatRoll: "سيٽ / رول نمبر",
    classSubject: "مضمون / ڪلاس",
    date: "تاريخ",
    totalMarks: "ڪل مارڪون",
    marksObtained: "حاصل ڪيل مارڪون",
    sectionHeading: "سوال",
    instructionBlanks: "خالي جاءِ ڀوريو.",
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
  },
};

/* ------------------------------------------------------------------ */
/* Marks arithmetic — calculated IN CODE, never by the model           */
/* ------------------------------------------------------------------ */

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
  // annual_exam / fill_blanks — the model paper keeps marks as fillable cells.
  const declared = spec.header?.totalMarks?.trim();
  return { total: declared && declared.length > 0 ? declared : "---", breakdown: "as declared" };
}

/* ------------------------------------------------------------------ */
/* THE DETERMINISTIC RENDERER — the model paper's exact geometry       */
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

/**
 * Renders the final print-ready HTML fragment for a template + spec.
 * QUESTION-PAPER-ONLY by construction: nothing in this function can emit an
 * answer key, answers, or ruled writing lines. Inline blanks live INSIDE the
 * question text exactly like the model paper.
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

  if (templateId === "annual_exam") {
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

  const ol = spec.questions
    .map((q, i) => {
      const n = i + 1;
      const text = esc(q.text.trim());
      if (templateId === "mcq_test" && Array.isArray(q.options) && q.options.length > 0) {
        const opts = q.options
          .map((o, oi) => `${"abcd"[oi] ?? "-"}) ${esc(String(o).trim())}`)
          .join(" &nbsp;&nbsp; ");
        return `<li style="margin:0 0 10px;" value="${n}"><span dir="${dir}" style="unicode-bidi:plaintext;">${text}</span><br/><span dir="${dir}" style="unicode-bidi:plaintext;font-size:14px;">${opts}</span></li>`;
      }
      const mark =
        templateId === "class_test"
          ? ` <span style="font-size:13px;">(${typeof q.marks === "number" && q.marks > 0 ? q.marks : spec.defaultMark && spec.defaultMark > 0 ? spec.defaultMark : 2})</span>`
          : "";
      return `<li style="margin:0 0 10px;" value="${n}"><span dir="${dir}" style="unicode-bidi:plaintext;">${text}</span>${mark}</li>`;
    })
    .join("\n    ");
  parts.push(`<ol start="1" style="padding-${lang === "en" ? "left" : "right"}:22px;margin:6px 0 8px;">\n    ${ol}\n  </ol>`);

  if (spec.footerNote?.trim()) {
    parts.push(
      `<p dir="${dir}" style="text-align:${align};font-size:13px;margin:8px 0 0;">${esc(spec.footerNote.trim())}</p>`
    );
  }

  return `<!--sonarpaper-v1 template=${templateId} lang=${lang} total=${total} (${breakdown}) questions=${spec.questions.length}-->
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
    .replace(/<([hpdiv][^>]*)>\s*(Answer\s*Key|Answers|جوابات|جواب نامو|جواب نامہ|حاصل ڪيل جواب)\s*:?\s*<\/\1>/gi, "")
    .replace(/<h[1-6][^>]*>\s*(Answer\s*Key|Answers)\s*<\/h[1-6]>/gi, "");
}

/* ------------------------------------------------------------------ */
/* THE AUTHOR CONTRACT — strict JSON planning (pure; the SDK call and  */
/* web-search research live server-side in agent-tools.ts)             */
/* ------------------------------------------------------------------ */

export const SCHEMA_NOTES: Record<PaperTemplateId, string> = {
  annual_exam:
    'Header table cells come from "header" (leave values as "---" unless the teacher gave them). Questions: plain numbered questions (blanks written inline as ____). No per-question marks. Example: {"title":"Sindhi Worksheet Class 6","subtitle":"Annual Examination 2026","language":"sd","header":{"classSubject":"Sindhi / Class 6","date":"6.9.24","totalMarks":"25","marksObtained":"---"},"questions":[{"text":"____ city of Sindh is famous for ajrak."}]}',
  mcq_test:
    'Every question carries EXACTLY 4 "options". Marks are computed by the system (marksPerMcq, default 1) — never write marks inside text. Example: {"title":"Science MCQ Test Class 7","language":"en","metaLine":"","marksPerMcq":1,"questions":[{"text":"Which gas do plants absorb?","options":["Oxygen","Carbon dioxide","Nitrogen","Hydrogen"]}]}',
  fill_blanks:
    'Each question is one statement containing ____ where the blank goes. Never add answer lists. Example: {"title":"English Fill in the Blanks","questions":[{"text":"The sun ____ in the east."}]}',
  class_test:
    'Short-answer questions; optional per-question "marks" (default 2, total summed by the system). Never include model answers. Example: {"title":"History Class Test","questions":[{"text":"Quaid-e-Azam ke bare mein do jumle likhein.","marks":2}]}',
};

export const AUTHOR_SYSTEM = `You are the SonarDocs paper planning engine for Pakistani school teachers.
You plan and write QUESTION PAPERS ONLY. HARD LAWS:
1. NEVER output answers, answer keys, solutions, or solved versions. Questions only.
2. NEVER add ruled/writing lines. If a question needs a blank, write ____ INLINE inside the question text (like the model paper).
3. Match the teacher's language: Sindhi requests -> Sindhi questions (language "sd"), Urdu -> "ur", Roman Urdu/English -> "en".
4. Return ONLY strict JSON — one object, no markdown, no commentary, matching the schema exactly.
5. Write the FULL set of questions the teacher asked for (if no count given: 10 for tests, 15-25 for worksheets/exams).
6. Questions must be grade-appropriate, curriculum-realistic, and varied.`;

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
  const title = typeof p.title === "string" ? p.title.trim() : "";
  const rawQuestions = Array.isArray(p.questions) ? p.questions : [];
  const questions: PaperSpecQuestion[] = [];
  for (const q of rawQuestions.slice(0, 60)) {
    if (!q || typeof q !== "object") continue;
    const qq = q as Record<string, unknown>;
    const text = typeof qq.text === "string" ? qq.text.trim() : "";
    if (!text) continue;
    const item: PaperSpecQuestion = { text };
    if (templateId === "mcq_test") {
      const opts = Array.isArray(qq.options)
        ? qq.options.filter((o): o is string => typeof o === "string" && o.trim().length > 0)
        : [];
      while (opts.length < 4) opts.push("—");
      item.options = opts.slice(0, 4);
    }
    if (templateId === "class_test" && typeof qq.marks === "number" && qq.marks > 0) {
      item.marks = Math.round(qq.marks);
    }
    questions.push(item);
  }
  if (!title || questions.length < 1) return null;
  const spec: PaperSpec = {
    title,
    questions,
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
};
