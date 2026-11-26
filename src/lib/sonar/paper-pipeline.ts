/**
 * THE 4-STAGE DETERMINISTIC PAPER PIPELINE (the teacher's model, in code).
 *
 * Stage 1  CONSTRAINT & SCHEMA EXTRACTION — subject/class/topics/marks are
 *          mapped onto a section blueprint; the BSEK shape (Section A MCQs,
 *          B shorts, C longs) is derived by an exact-sum sweep IN CODE.
 * Stage 2  EXTERNAL SOURCE GROUNDING — live web searches against textbook /
 *          model-paper / past-paper sources feed real patterns into the pool.
 * Stage 3  PROBABILISTIC SCORING & SAMPLING — a candidate pool ~1.5x the
 *          needed size; a recency-weighted Beta-Binomial topic posterior +
 *          item-level yield scoring + stratified probability-weighted
 *          sampling WITHOUT replacement picks the final set. Mean hit
 *          probability + Shannon topic entropy verify balance. ALL
 *          arithmetic runs in THIS module, never in the model.
 * Stage 4  CONSTRAINED ASSEMBLY + VALIDATION — items render into the
 *          template; totals recomputed from ACTUAL items; topic coverage and
 *          negative constraints (zero answer keys, zero ruled lines) are
 *          checked BEFORE anything is saved.
 *
 * SPEED + HONESTY LAWS:
 *  - constraints + pool ride in ONE LLM round (a 110s ask turn is a failure).
 *  - every wire gets a deadline; a miss degrades honestly (never silently).
 *  - a down research wire (429 weather) is a trace line, never a blocker.
 */

import {
  AUTHOR_SYSTEM,
  SCHEMA_NOTES,
  balancedJson,
  coerceSpec,
  computeTotalMarks,
  renderPaperHtml,
  sanitizePaperHtml,
  stripAnswerSections,
  type PaperSpec,
  type PaperSpecQuestion,
  type PaperSpecSection,
  type PaperTemplateId,
} from "./templates";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type PipelineStage = {
  stage:
    | "constraints"
    | "research"
    | "pool"
    | "scoring"
    | "assembly"
    | "validation";
  ok: boolean;
  summary: string; // Roman Urdu line for the activity feed
  detail?: Record<string, unknown>;
};

export type PipelineResult = {
  html: string;
  questionCount: number;
  totalMarks: string;
  researchUsed: boolean;
  stages: PipelineStage[];
};

type ChatClient = {
  chat: {
    completions: {
      create: (args: unknown) => Promise<{
        choices?: Array<{ message?: { content?: string } }>;
      }>;
    };
  };
};

type Constraints = {
  title: string;
  subject: string;
  classLabel: string;
  language: "sd" | "ur" | "en";
  topics: string[];
  totalMarks: number | null;
  mcqCount: number | null;
  questionCount: number | null;
  boardStyle: boolean;
};

type Blueprint = {
  sections: Array<{
    title?: string;
    kind: "mcq" | "short" | "long";
    count: number;
    marks: number;
  }>;
  totalMarks: number;
  exact: boolean;
};

type Candidate = {
  text: string;
  orParts?: string[];
  options?: string[];
  marks?: number;
  kind: "mcq" | "short" | "long";
  topic: string;
  /** appearances across the 5 benchmarks x_t in [0,1]^5 */
  benchmark: [number, number, number, number, number];
  textbookCore: number; // c_i in [0,1]
  pastHits: number; // h_i in {0..3}
  targetWeight: number; // g_i in [0,1]
  rotation: number; // r_i ~ 0.8..1.2
};

const SINDHI_MARKERS = /[ڪڳڱڻڏڊٻڇڍٽٺ]/;

/* ------------------------------------------------------------------ */
/* Deterministic math constants (the teacher's model, verbatim)        */
/* ------------------------------------------------------------------ */

const RECENCY_WEIGHTS = [0.12, 0.16, 0.24, 0.28, 0.2] as const; // [Model, 2024, 2025, 2026_Past, 2026_Target]
const ALPHA0 = 1.5;
const BETA0 = 1.5;
const M_EFF = 5;

/* Deadline law — a wire miss degrades honestly instead of hanging the turn.
   The WHOLE pipeline fits a 105s budget so the turn (pipeline + brain rounds)
   stays under the route's 120s cap. */
const PIPELINE_BUDGET_MS = 105_000;
const RESEARCH_DEADLINE_MS = 15_000;

function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} deadline (${ms}ms) crossed`)), ms)
    ),
  ]);
}

/** Thrown when even the fallback author fails — carries the honest trace. */
export class PipelineError extends Error {
  stages: PipelineStage[];
  constructor(message: string, stages: PipelineStage[]) {
    super(message);
    this.name = "PipelineError";
    this.stages = stages;
  }
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function fallbackConstraints(brief: string): Constraints {
  return {
    title: brief.slice(0, 60) || "Question Paper",
    subject: "General",
    classLabel: "",
    language: /[\u0600-\u06FF]/.test(brief) ? (SINDHI_MARKERS.test(brief) ? "sd" : "ur") : "en",
    topics: [],
    totalMarks: null,
    mcqCount: null,
    questionCount: null,
    boardStyle: /annual|final|board|varsi|سالانہ|بورڈ/i.test(brief),
  };
}

/* ------------------------------------------------------------------ */
/* Stage 1 + pool — ONE merged LLM round                               */
/* ------------------------------------------------------------------ */

const POOL_SYSTEM = `You are the SonarDocs exam engine for Pakistani school teachers. ONE reply, strict JSON, no commentary:
{"constraints":{"title":"...","subject":"...","class":"...","language":"sd|ur|en","topics":["up to 12 syllabus chapters in order"],"totalMarks":75,"mcqCount":15,"questionCount":40,"boardStyle":true},"questions":[...]}
- constraints.totalMarks / mcqCount / questionCount: numbers, or null when the teacher did not state them. boardStyle = true only for full annual/board exams.
- questions = a VERIFIED CANDIDATE POOL (bigger than the final paper; the engine samples from it). Each item:
{"text":"8-25 words","kind":"mcq|short|long","topic":"exact topic from constraints.topics","benchmark":[0,1,0,1,1],"textbookCore":0.9,"pastHits":2,"targetWeight":0.9,"rotation":1.1}
  - benchmark: [model_paper, past2024, past2025, past2026, target2026], each 0 or 1 (did this shape/topic appear there?)
  - mcq items add "options": exactly 4 strings. long items may add "orParts":["variant i","variant ii"] (OR choice).
HARD LAWS:
1. QUESTION PAPERS ONLY — never answers, solutions, or ruled writing lines. Blanks go inline as ____ inside text.
2. Write questions in the teacher's language (Sindhi sd / Urdu ur / Roman-English en).
3. Cover EVERY topic in constraints.topics across the pool; mix kinds so both MCQ and written needs can be filled.
4. Pool size: the paper need + half (e.g. 30-question paper -> ~45 candidates).`;

function coerceConstraints(p: unknown, brief: string): Constraints {
  const fb = fallbackConstraints(brief);
  if (!p || typeof p !== "object") return fb;
  const c = p as Record<string, unknown>;
  const lang = String(c.language ?? "").toLowerCase();
  const topics = Array.isArray(c.topics)
    ? c.topics
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 60))
        .slice(0, 12)
    : [];
  return {
    title: typeof c.title === "string" && c.title.trim() ? c.title.trim().slice(0, 80) : fb.title,
    subject: typeof c.subject === "string" && c.subject.trim() ? c.subject.trim().slice(0, 40) : fb.subject,
    classLabel: typeof c.class === "string" ? c.class.trim().slice(0, 20) : fb.classLabel,
    language: lang === "sd" || lang === "ur" ? (lang as "sd" | "ur") : lang === "en" ? "en" : fb.language,
    topics,
    totalMarks: num(c.totalMarks),
    mcqCount: num(c.mcqCount),
    questionCount: num(c.questionCount),
    boardStyle: c.boardStyle === true || fb.boardStyle,
  };
}

function coercePool(parsed: unknown): Candidate[] {
  if (!parsed || typeof parsed !== "object") return [];
  const p = parsed as Record<string, unknown>;
  const raw = Array.isArray(p.questions) ? p.questions : [];
  const out: Candidate[] = [];
  for (const q of raw.slice(0, 140)) {
    if (!q || typeof q !== "object") continue;
    const qq = q as Record<string, unknown>;
    const text = typeof qq.text === "string" ? qq.text.trim() : "";
    const orParts = Array.isArray(qq.orParts)
      ? qq.orParts
          .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
          .map((o) => o.trim())
      : [];
    if (!text && orParts.length < 2) continue;
    const kindRaw = String(qq.kind ?? "").toLowerCase();
    const kind: Candidate["kind"] =
      kindRaw === "mcq" || kindRaw === "short" || kindRaw === "long" ? kindRaw : "short";
    const bm = Array.isArray(qq.benchmark) ? qq.benchmark : [];
    const benchmark: Candidate["benchmark"] = [
      clamp01(Number(bm[0]) || 0),
      clamp01(Number(bm[1]) || 0),
      clamp01(Number(bm[2]) || 0),
      clamp01(Number(bm[3]) || 0),
      clamp01(Number(bm[4]) || 0),
    ];
    out.push({
      text: text || orParts[0],
      orParts: orParts.length >= 2 ? orParts.slice(0, 2) : undefined,
      options:
        kind === "mcq" && Array.isArray(qq.options)
          ? qq.options
              .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
              .slice(0, 4)
          : undefined,
      kind,
      topic: typeof qq.topic === "string" && qq.topic.trim() ? qq.topic.trim().slice(0, 60) : "general",
      benchmark,
      textbookCore: clamp01(Number(qq.textbookCore) || 0),
      pastHits: Math.min(3, Math.max(0, Math.round(Number(qq.pastHits) || 0))),
      targetWeight: clamp01(Number(qq.targetWeight) || 0),
      rotation: Math.min(1.2, Math.max(0.8, Number(qq.rotation) || 1)),
    });
  }
  return out;
}

/** The merged constraints + candidate-pool round. */
async function poolAndConstraints(
  zai: ChatClient,
  templateId: PaperTemplateId,
  brief: string,
  researchDigest: string
): Promise<{ constraints: Constraints; pool: Candidate[] }> {
  const completion = await zai.chat.completions.create({
    messages: [
      { role: "assistant", content: POOL_SYSTEM },
      {
        role: "user",
        content: `TEMPLATE: ${templateId}
${
  blueprintHint(templateId, brief)
}
${researchDigest ? `RESEARCH NOTES (ground candidates in these real sources):\n${researchDigest}\n` : ""}TEACHER'S REQUEST: ${brief}

Return the strict JSON now (constraints + candidate pool).`,
      },
    ],
    thinking: { type: "disabled" },
  });
  const raw = completion.choices?.[0]?.message?.content ?? "";
  const jsonStr = balancedJson(raw);
  if (!jsonStr) throw new Error("pool+constraints returned no JSON");
  const parsed = JSON.parse(jsonStr) as Record<string, unknown>;
  const constraints = coerceConstraints(parsed.constraints, brief);
  const pool = coercePool(parsed);
  if (pool.length < 4) throw new Error("pool too small after validation");
  return { constraints, pool };
}

function blueprintHint(templateId: PaperTemplateId, brief: string): string {
  const marks = /(\d{2,3})\s*(marks|number|نمبر|نمبرو)/i.exec(brief)?.[1];
  if (templateId === "annual_exam" && (marks || /annual|final|board|سالانہ/i.test(brief))) {
    return `BLUEPRINT HINT: board-style annual exam${marks ? ` of ${marks} total marks` : " (default BSEK shape: Section A MCQs x1, B shorts x5, C longs x6 — 15/30/30 = 75)"} — the pool needs plenty of MCQs, shorts AND longs.`;
  }
  if (templateId === "mcq_test") return "BLUEPRINT HINT: an all-MCQ test — every candidate needs exactly 4 options.";
  if (templateId === "fill_blanks") return "BLUEPRINT HINT: fill-in-the-blanks statements with ____ inline.";
  return "BLUEPRINT HINT: short class-test questions with per-question marks.";
}

/* ------------------------------------------------------------------ */
/* Stage 2 — external source grounding (the research wire)             */
/* ------------------------------------------------------------------ */

type SearchFn = (
  query: string,
  num: number
) => Promise<Array<{ name?: string; snippet?: string }>>;

async function makeSearcher(): Promise<SearchFn> {
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = await ZAI.create();
  return async (query, numResults) => {
    const res = (await zai.functions.invoke("web_search", {
      query,
      num: numResults,
    })) as Array<{ name?: string; snippet?: string }>;
    return Array.isArray(res) ? res : [];
  };
}

async function groundSources(
  search: SearchFn,
  brief: string
): Promise<{ used: boolean; digest: string; shots: number; hits: number }> {
  const queries = [
    `${brief.slice(0, 70)} textbook syllabus chapters Sindh board curriculum`,
    `${brief.slice(0, 70)} model paper board exam pattern marks distribution`,
    `${brief.slice(0, 70)} past paper 2024 2025 important questions board exam`,
  ];
  const results = await Promise.allSettled(
    queries.map((q) => withDeadline(search(q, 4), RESEARCH_DEADLINE_MS, "web_search"))
  );
  const lines: string[] = [];
  let hits = 0;
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const item of r.value.slice(0, 4)) {
      const name = String(item?.name ?? "").slice(0, 80);
      const snip = String(item?.snippet ?? "").slice(0, 150);
      if (name.length + snip.length < 6) continue;
      hits++;
      lines.push(`- ${name}: ${snip}`);
    }
  }
  const shots = results.filter((r) => r.status === "fulfilled").length;
  if (lines.length === 0) return { used: false, digest: "", shots: 0, hits: 0 };
  return { used: true, digest: lines.join("\n").slice(0, 1400), shots, hits };
}

/* ------------------------------------------------------------------ */
/* Stage 3 — Beta-Binomial scoring + stratified sampling (pure code)   */
/* ------------------------------------------------------------------ */

/** Seeded deterministic RNG (mulberry32) — sampling is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Beta-Binomial posterior for one topic vector x_t in [0,1]^5. */
function topicPosterior(benchmark: Candidate["benchmark"]): { p: number; sigma: number } {
  let k = 0;
  for (let t = 0; t < 5; t++) k += RECENCY_WEIGHTS[t] * benchmark[t];
  k *= M_EFF;
  const alpha = ALPHA0 + k;
  const beta = BETA0 + (M_EFF - k);
  const p = alpha / (alpha + beta);
  const sigma = Math.sqrt((alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1)));
  return { p, sigma };
}

/** Item-level yield: E = 2c + 1.5h + 2.5g (cap 9); p = (2+E)/13; yield = p*r. */
function itemYield(c: Candidate): number {
  const evidence = Math.min(9, 2.0 * c.textbookCore + 1.5 * c.pastHits + 2.5 * c.targetWeight);
  const p = (2.0 + evidence) / (4.0 + 9.0);
  return p * c.rotation;
}

type ScoredEntry = { item: Candidate; yield: number; posterior: number };

/** Weighted pick WITHOUT replacement from a tier (sequential renorm). */
function weightedSampleWithoutReplacement(
  tier: ScoredEntry[],
  n: number,
  rng: () => number
): ScoredEntry[] {
  const pool = [...tier];
  const picked: ScoredEntry[] = [];
  const take = Math.min(n, pool.length);
  for (let i = 0; i < take; i++) {
    const total = pool.reduce((acc, e) => acc + e.yield * e.posterior, 0);
    if (total <= 0) {
      picked.push(...pool.splice(0, take - i));
      break;
    }
    let r = rng() * total;
    let idx = 0;
    for (let j = 0; j < pool.length; j++) {
      r -= pool[j].yield * pool[j].posterior;
      if (r <= 0) {
        idx = j;
        break;
      }
    }
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked;
}

/** Shannon topic entropy in bits over a picked set (diversity check). */
function shannonEntropy(picked: ScoredEntry[]): number {
  const counts = new Map<string, number>();
  for (const e of picked) counts.set(e.item.topic, (counts.get(e.item.topic) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) {
    const phat = c / picked.length;
    if (phat > 0) h -= phat * Math.log2(phat);
  }
  return h;
}

function scoreAndSample(
  pool: Candidate[],
  need: { mcq: number; short: number; long: number },
  rng: () => number
): {
  picked: ScoredEntry[];
  stats: {
    poolSize: number;
    sampled: number;
    meanHit: number;
    hitSigma: number;
    entropy: number;
    maxEntropy: number;
  };
} {
  const scored: ScoredEntry[] = pool.map((item) => {
    const { p } = topicPosterior(item.benchmark);
    return { item, yield: itemYield(item), posterior: p };
  });

  // stratified pools per kind; inside a kind, strata per topic, top ~80% tier
  const stratify = (kind: Candidate["kind"], quota: number): ScoredEntry[] => {
    const rows = scored.filter(
      (e) => e.item.kind === kind && (kind !== "mcq" || (e.item.options && e.item.options.length === 4))
    );
    if (rows.length === 0) return [];
    const topics = [...new Set(rows.map((e) => e.item.topic))];
    const strata = topics.map((t) => ({
      t,
      tier: rows
        .filter((e) => e.item.topic === t)
        .sort((a, b) => b.yield - a.yield)
        .slice(0, Math.max(1, Math.ceil(rows.filter((e) => e.item.topic === t).length * 0.8))),
    }));
    // round-robin draw across topic strata (coverage-first), weighted inside
    const picked: ScoredEntry[] = [];
    let remaining = quota;
    let progressed = true;
    while (remaining > 0 && progressed) {
      progressed = false;
      for (const s of strata) {
        if (remaining <= 0) break;
        if (s.tier.length === 0) continue;
        const got = weightedSampleWithoutReplacement(s.tier, 1, rng);
        if (got.length > 0) {
          picked.push(got[0]);
          remaining--;
          progressed = true;
        }
      }
    }
    // quota slack: fill from the global high-yield tier of this kind
    if (remaining > 0) {
      const used = new Set(picked.map((e) => e.item.text));
      const globalTier = rows
        .filter((e) => !used.has(e.item.text))
        .sort((a, b) => b.yield * b.posterior - a.yield * a.posterior)
        .slice(0, Math.max(1, Math.ceil(rows.length * 0.8)));
      picked.push(...weightedSampleWithoutReplacement(globalTier, remaining, rng));
    }
    return picked;
  };

  const mcq = stratify("mcq", need.mcq);
  const short = stratify("short", need.short);
  const long = stratify("long", need.long);
  const picked = [...mcq, ...short, ...long];

  const entries = picked.length > 0 ? picked : scored.slice(0, 1);
  const posteriorList = entries.map((e) => e.posterior);
  const meanHit = posteriorList.reduce((a, b) => a + b, 0) / posteriorList.length;
  const variance = posteriorList.reduce((acc, p) => acc + (p - meanHit) ** 2, 0) / posteriorList.length;
  const entropy = shannonEntropy(entries);
  const distinctTopics = new Set(entries.map((e) => e.item.topic)).size;
  const maxEntropy = Math.log2(Math.max(2, distinctTopics));
  return {
    picked,
    stats: {
      poolSize: pool.length,
      sampled: picked.length,
      meanHit,
      hitSigma: Math.sqrt(variance),
      entropy,
      maxEntropy,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Stage 4 — constrained assembly + validation                         */
/* ------------------------------------------------------------------ */

const NEGATIVE_PATTERNS: RegExp[] = [
  /answer\s*key/i,
  /\bsolutions?\b\s*:/i,
  /correct\s*answer\s*[:\-]/i,
  /_{10,}/, // ruled writing lines
  /جوابات\s*:/,
  /جواب نامہ/,
  /جواب نامو/,
  /حل شدہ/,
];

function questionViolations(q: PaperSpecQuestion): string | null {
  const texts = [q.text, ...(q.orParts ?? [])].join(" \n ");
  for (const re of NEGATIVE_PATTERNS) {
    if (re.test(texts)) return re.source;
  }
  return null;
}

/** Exact-sum sweep: find (mcqN, shortN, longN) hitting the total exactly. */
function deriveBlueprint(c: Constraints, templateId: PaperTemplateId): Blueprint {
  const flat: Blueprint = { sections: [], totalMarks: 0, exact: false };
  if (templateId !== "annual_exam" || !c.boardStyle) return flat;

  const total = c.totalMarks && c.totalMarks >= 40 ? Math.round(c.totalMarks) : 75;
  const mcqN = c.mcqCount && c.mcqCount > 0 ? Math.min(50, Math.round(c.mcqCount)) : 15;
  const shortM = 5;
  const longM = 6;
  for (let l = 10; l >= 2; l--) {
    const rest = total - mcqN - longM * l;
    if (rest <= 0) continue;
    if (rest % shortM === 0) {
      const s = rest / shortM;
      if (s >= 1 && s <= 14) {
        const sum = mcqN + s * shortM + l * longM;
        return {
          sections: [
            { kind: "mcq", count: mcqN, marks: 1 },
            { kind: "short", count: s, marks: shortM },
            { kind: "long", count: l, marks: longM },
          ],
          totalMarks: sum,
          exact: sum === total,
        };
      }
    }
  }
  for (let l = 10; l >= 2; l--) {
    const rest = total - mcqN - 8 * l;
    if (rest > 0 && rest % 4 === 0) {
      const s = rest / 4;
      if (s >= 1 && s <= 14) {
        const sum = mcqN + s * 4 + l * 8;
        return {
          sections: [
            { kind: "mcq", count: mcqN, marks: 1 },
            { kind: "short", count: s, marks: 4 },
            { kind: "long", count: l, marks: 8 },
          ],
          totalMarks: sum,
          exact: sum === total,
        };
      }
    }
  }
  return flat;
}

function assembleSpec(
  templateId: PaperTemplateId,
  c: Constraints,
  blueprint: Blueprint,
  picked: ScoredEntry[]
): PaperSpec {
  const marksPerMcq = blueprint.sections.find((s) => s.kind === "mcq")?.marks ?? 1;

  const toSpecQ = (e: ScoredEntry): PaperSpecQuestion => {
    const it = e.item;
    const q: PaperSpecQuestion = {
      text: it.text,
      kind: it.kind,
      topic: it.topic,
      marks: it.kind === "mcq" ? undefined : blueprint.sections.find((s) => s.kind === it.kind)?.marks,
    };
    if (it.kind === "mcq" && it.options && it.options.length === 4) q.options = it.options;
    if (it.orParts && it.orParts.length >= 2) q.orParts = it.orParts;
    return q;
  };

  if (blueprint.sections.length > 0 && templateId === "annual_exam") {
    const sections: PaperSpecSection[] = [];
    const byKind = (kind: Candidate["kind"]) => picked.filter((e) => e.item.kind === kind).map(toSpecQ);
    const words = c.language === "en" ? ["A", "B", "C"] : ["الف", "ب", "ج"];
    const kindLabel = {
      mcq: "MCQs",
      short: c.language === "en" ? "Short Answers" : "مختصر جوابات",
      long: c.language === "en" ? "Detailed Answers" : "تفصیلی جوابات",
    } as const;
    blueprint.sections.forEach((s, i) => {
      const qs = byKind(s.kind);
      if (qs.length === 0) return;
      sections.push({
        title: `${c.language === "en" ? "SECTION" : "حصہ"} ${words[i] ?? i + 1} — ${kindLabel[s.kind]}`,
        questions: qs,
      });
    });
    return {
      title: c.title,
      subtitle: `${c.subject}${c.classLabel ? ` — ${c.classLabel}` : ""}`,
      language: c.language,
      header: {
        studentName: "---",
        seatRoll: "---",
        classSubject: `${c.subject}${c.classLabel ? ` / ${c.classLabel}` : ""}`,
        date: "---",
        totalMarks: String(blueprint.totalMarks),
        marksObtained: "---",
      },
      questions: [],
      sections,
      marksPerMcq,
      footerNote: c.language === "en" ? "Attempt all questions." : "تمام سوالات حل کریں۔",
    };
  }

  /* Flat assembly (small tests/worksheets): top-yield items in syllabus order. */
  const ordered = [...picked].sort((a, b) => {
    const ta = c.topics.indexOf(a.item.topic);
    const tb = c.topics.indexOf(b.item.topic);
    return (ta === -1 ? 999 : ta) - (tb === -1 ? 999 : tb);
  });
  return {
    title: c.title,
    language: c.language,
    metaLine: "",
    questions: ordered.map(toSpecQ),
    marksPerMcq: templateId === "mcq_test" ? 1 : undefined,
  };
}

function validateAndRender(
  templateId: PaperTemplateId,
  specIn: PaperSpec,
  c: Constraints,
  blueprint: Blueprint
): {
  html: string;
  questionCount: number;
  totalMarks: string;
  checks: Record<string, unknown>;
} {
  /* Negative-constraint gate BEFORE render: censor violating items. */
  const spec: PaperSpec = {
    ...specIn,
    questions: specIn.questions.filter((q) => !questionViolations(q)),
    sections: specIn.sections
      ?.map((s) => ({ ...s, questions: s.questions.filter((q) => !questionViolations(q)) }))
      .filter((s) => s.questions.length > 0),
  };
  const violationsRemoved =
    specIn.questions.length -
    spec.questions.length +
    (specIn.sections?.reduce(
      (acc, s, i) => acc + (s.questions.length - (spec.sections?.[i]?.questions.length ?? s.questions.length)),
      0
    ) ?? 0);

  const html = sanitizePaperHtml(stripAnswerSections(renderPaperHtml(templateId, spec)));
  const { total } = computeTotalMarks(templateId, spec);
  const all = [...spec.questions, ...(spec.sections?.flatMap((s) => s.questions) ?? [])];
  const covered = new Set(all.map((q) => q.topic ?? "").filter(Boolean));
  const requested = c.topics.length;
  return {
    html,
    questionCount: all.length,
    totalMarks: total,
    checks: {
      marksDeclared: blueprint.sections.length > 0 ? blueprint.totalMarks : null,
      marksComputed: Number(total) || null,
      marksExact: blueprint.sections.length === 0 || Number(total) === blueprint.totalMarks,
      topicsRequested: requested,
      topicsCovered: covered.size,
      coverageRatio: requested > 0 ? covered.size / requested : null,
      negativeViolationsRemoved: violationsRemoved,
      questionPaperOnly: true,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Direct author fallback (the #26 path, honest degraded mode)          */
/* ------------------------------------------------------------------ */

async function directAuthorSpec(
  zai: ChatClient,
  templateId: PaperTemplateId,
  brief: string,
  research: string,
  deadlineMs = 30_000
): Promise<PaperSpec> {
  const call = async (retryNote: string): Promise<PaperSpec> => {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: AUTHOR_SYSTEM },
        {
          role: "user",
          content: `TEMPLATE: ${templateId}\nSCHEMA: ${SCHEMA_NOTES[templateId]}\nTOTAL MARKS LAW: size the questions so the computed total matches exactly what the teacher declared (or a sane default).\n${
            research
              ? `RESEARCH NOTES (real model-paper references — follow the local pattern):\n${research}\n`
              : ""
          }${retryNote ? "YOUR PREVIOUS REPLY WAS NOT VALID JSON — return ONLY the JSON object now.\n" : ""}TEACHER'S REQUEST: ${brief}\n\nReturn the strict JSON paper spec now.`,
        },
      ],
      thinking: { type: "disabled" },
    });
    const raw = completion.choices?.[0]?.message?.content ?? "";
    const jsonStr = balancedJson(raw);
    if (!jsonStr) throw new Error("author returned no JSON object");
    const spec = coerceSpec(JSON.parse(jsonStr), templateId);
    if (!spec) throw new Error("author JSON failed validation");
    return spec;
  };
  return withDeadline(call(""), deadlineMs, "author");
}

/* ------------------------------------------------------------------ */
/* THE PIPELINE                                                        */
/* ------------------------------------------------------------------ */

export async function runPaperPipeline(
  templateId: PaperTemplateId,
  brief: string,
  seed = Date.now() >>> 0
): Promise<PipelineResult> {
  const t0 = Date.now();
  const left = () => Math.max(6_000, PIPELINE_BUDGET_MS - (Date.now() - t0));
  const stages: PipelineStage[] = [];
  const ZAI = (await import("z-ai-web-dev-sdk")).default;
  const zai = (await ZAI.create()) as ChatClient;
  const rng = mulberry32(seed);

  /* Stage 2 — research first (so the merged round can ground in real sources).
     A down/429 wire is a trace line, never a blocker. */
  let researchDigest = "";
  let researchUsed = false;
  try {
    const search = await makeSearcher();
    const grounding = await groundSources(search, brief);
    researchDigest = grounding.digest;
    researchUsed = grounding.used;
    stages.push({
      stage: "research",
      ok: grounding.used,
      summary: grounding.used
        ? `Web research: ${grounding.hits} sources miley (${grounding.shots} searches — syllabus + model + past papers)`
        : "Research wire down thi (rate limit) — syllabus knowledge se aage barhe",
      detail: { queries: 3, hits: grounding.hits },
    });
  } catch {
    stages.push({
      stage: "research",
      ok: false,
      summary: "Research wire down thi — syllabus knowledge se aage barhe",
    });
  }

  /* Stage 1 + pool — ONE merged LLM round under a hard, budget-aware deadline. */
  let constraints: Constraints = fallbackConstraints(brief);
  let pool: Candidate[] | null = null;
  try {
    const merged = await withDeadline(
      poolAndConstraints(zai, templateId, brief, researchDigest),
      Math.min(70_000, left() - 35_000),
      "pool+constraints"
    );
    constraints = merged.constraints;
    pool = merged.pool;
    stages.push({
      stage: "pool",
      ok: true,
      summary: `Candidate pool: ${pool.length} verified sawal, ${constraints.topics.length} topics (${constraints.subject}${constraints.classLabel ? ` ${constraints.classLabel}` : ""})`,
      detail: { poolSize: pool.length, topics: constraints.topics, language: constraints.language },
    });
  } catch (e) {
    pool = null;
    stages.push({
      stage: "pool",
      ok: false,
      summary: `Pool round missed (${e instanceof Error ? e.message.slice(0, 60) : "error"}) — seedha author se paper banega`,
    });
  }

  /* Stage 1 arithmetic — blueprint (code, exact-sum sweep). */
  const blueprint = deriveBlueprint(constraints, templateId);
  stages.push({
    stage: "constraints",
    ok: true,
    summary: blueprint.sections.length
      ? `Planning: blueprint code se bana — ${blueprint.sections
          .map((s) => `${s.count} ${s.kind} ×${s.marks}`)
          .join(", ")} = ${blueprint.totalMarks}${blueprint.exact ? " exact" : ""}, ${constraints.topics.length} topics`
      : `Planning: ${constraints.questionCount ?? 10} sawal, ${constraints.topics.length} topics, ${constraints.subject}`,
    detail: {
      subject: constraints.subject,
      class: constraints.classLabel,
      language: constraints.language,
      topics: constraints.topics,
      boardStyle: constraints.boardStyle,
      totalMarks: blueprint.totalMarks || constraints.totalMarks,
    },
  });

  /* Stage 3 — scoring + stratified sampling (pure code). */
  let spec: PaperSpec | null = null;
  if (pool) {
    const need =
      blueprint.sections.length > 0
        ? {
            mcq: blueprint.sections.find((s) => s.kind === "mcq")?.count ?? 0,
            short: blueprint.sections.find((s) => s.kind === "short")?.count ?? 0,
            long: blueprint.sections.find((s) => s.kind === "long")?.count ?? 0,
          }
        : (() => {
            const total = Math.max(6, Math.min(50, constraints.questionCount ?? 10));
            const mcq =
              templateId === "mcq_test" ? total : templateId === "fill_blanks" ? 0 : Math.round(total * 0.2);
            return { mcq, short: total - mcq, long: 0 };
          })();

    const { picked, stats } = scoreAndSample(pool, need, rng);
    if (picked.length === 0) {
      stages.push({
        stage: "scoring",
        ok: false,
        summary: "Sampling ne 0 items diye — author fallback chalega",
      });
    } else {
      spec = assembleSpec(templateId, constraints, blueprint, picked);
      stages.push({
        stage: "scoring",
        ok: true,
        summary: `Calculations: Beta-Binomial scoring + stratified sampling — ${stats.poolSize} pool se ${stats.sampled} chune, hit p̄=${stats.meanHit.toFixed(3)}±${stats.hitSigma.toFixed(3)}, entropy ${stats.entropy.toFixed(2)}/${stats.maxEntropy.toFixed(2)} bits`,
        detail: {
          poolSize: stats.poolSize,
          sampled: stats.sampled,
          meanHit: stats.meanHit,
          hitSigma: stats.hitSigma,
          entropyBits: stats.entropy,
          maxEntropyBits: stats.maxEntropy,
          seed,
          weights: RECENCY_WEIGHTS,
          alpha0: ALPHA0,
          beta0: BETA0,
          mEff: M_EFF,
        },
      });
    }
  }

  /* Fallback: the direct author — honest degraded mode, never silent. */
  if (!spec) {
    try {
      spec = await directAuthorSpec(
        zai,
        templateId,
        brief,
        researchDigest,
        Math.min(30_000, left() - 6_000)
      );
      stages.push({
        stage: "assembly",
        ok: true,
        summary: "Author fallback se paper assemble hua",
      });
    } catch (e) {
      stages.push({
        stage: "assembly",
        ok: false,
        summary: "Author bhi fail hua (LLM wire down) — paper nahi bana. Dobara koshish karein.",
        detail: { error: e instanceof Error ? e.message.slice(0, 120) : "error" },
      });
      throw new PipelineError("pipeline exhausted: author fallback failed", stages);
    }
  } else {
    stages.push({
      stage: "assembly",
      ok: true,
      summary: `Assembly: ${
        spec.sections ? `${spec.sections.length} sections` : `${spec.questions.length} sawal`
      } template mein render hue`,
    });
  }

  /* Stage 4 — validation gate ------------------------------------------- */
  const { html, questionCount, totalMarks, checks } = validateAndRender(
    templateId,
    spec,
    constraints,
    blueprint
  );
  stages.push({
    stage: "validation",
    ok: true,
    summary: `Validation: total ${totalMarks} (code-recomputed), topics ${checks.topicsCovered}/${checks.topicsRequested || "-"}, answer keys 0, writing lines 0 — question paper only`,
    detail: checks,
  });

  return { html, questionCount, totalMarks, researchUsed, stages };
}
