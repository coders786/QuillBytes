import catalogRaw from "./templatesCatalog.json";
import type { ComposeCategory, TemplateDef, TemplateQuestionSeed } from "@/lib/api";

interface CatalogShape {
  version: number;
  categories: ComposeCategory[];
  templates: TemplateDef[];
  question_sets: Record<string, TemplateQuestionSeed[]>;
}

const catalog = catalogRaw as CatalogShape;

export const CATALOG_VERSION = catalog.version || 4;

export function getCategories(): ComposeCategory[] {
  return catalog.categories.map((c) => ({ ...c }));
}

export function getTemplatesCatalog(): TemplateDef[] {
  return catalog.templates.map((t) => ({ ...t }));
}

export function getQuestionSets(): Record<string, TemplateQuestionSeed[]> {
  return catalog.question_sets;
}

export function getDefaultQuestions(category: string): TemplateQuestionSeed[] {
  const key = (category || "").trim().toLowerCase();
  return catalog.question_sets[key] || catalog.question_sets["general"] || [];
}

export function getTemplateById(id: string): TemplateDef | null {
  const clean = (id || "").trim();
  if (!clean || clean === "__build_own__") return null;
  return catalog.templates.find((t) => t.id === clean) || null;
}

export function detectExplicitShowTemplates(text: string): boolean {
  if (!text) return false;
  const t = text.toLowerCase();
  return (
    /\b(show|display|list|browse|view|pick|choose|see)\s+(the\s+)?(templates?|designs?|formats?|styles?)\b/i.test(t) ||
    /\btemplates?\s+(dikhao|dekhao|batao|chahiye|options?|list|available)\b/i.test(t) ||
    /\b(kaun\s+se|konse)\s+templates?\b/i.test(t) ||
    /\bdesigns?\s+(dikhao|dekhao|batao)\b/i.test(t) ||
    t.includes("show templates") ||
    t.includes("template options") ||
    t.includes("k template") ||
    t.includes("template chuno")
  );
}

export interface SmartTemplateParams {
  text: string;
  fullContextText?: string;
  language?: string;
  subject?: string;
  existingTemplateId?: string;
}

export interface SmartTemplateResult {
  template: TemplateDef | null;
  category: string;
  confidence: number;
  reason: string;
  ambiguous: boolean;
  suggestedTemplates: TemplateDef[];
}

export function selectSmartTemplate(params: SmartTemplateParams): SmartTemplateResult {
  const allTemplates = getTemplatesCatalog();
  const existing = params.existingTemplateId?.trim();

  // If user explicitly picked custom / build own design
  if (existing === "__build_own__") {
    return {
      template: null,
      category: "general",
      confidence: 1.0,
      reason: "User selected freeform custom design",
      ambiguous: false,
      suggestedTemplates: [],
    };
  }

  // If existing valid template is already selected
  if (existing) {
    const found = getTemplateById(existing);
    if (found) {
      return {
        template: found,
        category: found.category,
        confidence: 0.95,
        reason: `Using user-selected template ${found.name}`,
        ambiguous: false,
        suggestedTemplates: allTemplates.filter((t) => t.category === found.category),
      };
    }
  }

  const combined = `${params.text || ""} ${params.fullContextText || ""} ${params.subject || ""}`.toLowerCase();
  const lang = (params.language || "").toLowerCase();

  const isUrdu =
    lang === "ur" ||
    lang.includes("urdu") ||
    /[\u0600-\u06FF]/.test(combined) ||
    combined.includes("islamiat") ||
    combined.includes("islamiyat") ||
    combined.includes("tarjuma") ||
    combined.includes("mutalia") ||
    combined.includes("urdu") ||
    combined.includes("quran") ||
    combined.includes("bsek urdu");

  const isSindhi =
    lang === "sd" ||
    lang.includes("sindhi") ||
    combined.includes("sindhi") ||
    combined.includes("asan sindhi") ||
    combined.includes("salees sindhi");

  // Category Scoring
  const scores: Record<string, number> = {
    exam: 0,
    application: 0,
    letter: 0,
    worksheet: 0,
    notice: 0,
    certificate: 0,
    cover: 0,
    invoice: 0,
    general: 0.1,
  };

  // Exam / Question paper triggers (p1.pdf format)
  if (
    /\b(exam|paper|parcha|test|question\s*paper|board\s*paper|model\s*paper|past\s*paper|guess\s*paper|target\s*paper|assessment|quiz|midterm|final\s*term|bsek|fbise|biise|bise|matric|inter|class\s*(ix|x|9|10|11|12))\b/i.test(combined)
  ) {
    scores.exam += 3.5;
  }
  if (/\b(mcqs?|objective|subjective|section\s*[abc]|marks|attempt\s*any|roll\s*no|solved|unsolved)\b/i.test(combined)) {
    scores.exam += 2.0;
  }

  // Application triggers
  if (/\b(application|darkhwast|leave|urgent\s*work|sick\s*leave|fee\s*concession|bonafide|character\s*certificate\s*application|resign|resignation|to\s+the\s+principal|the\s+headmaster)\b/i.test(combined)) {
    scores.application += 3.0;
  }

  // Letter triggers
  if (/\b(letter|formal\s*letter|informal\s*letter|khat|official\s*letter|letterhead|recommendation\s*letter|experience\s*letter)\b/i.test(combined)) {
    scores.letter += 2.5;
  }

  // Worksheet triggers
  if (/\b(worksheet|practice\s*sheet|fill\s*in\s*the\s*blanks|activity\s*sheet|maths\s*worksheet|drill)\b/i.test(combined)) {
    scores.worksheet += 2.5;
  }

  // Notice triggers
  if (/\b(notice|circular|announcement|parents\s*notice|school\s*notice|meeting\s*notice|holiday\s*notice|advisory)\b/i.test(combined)) {
    scores.notice += 2.5;
  }

  // Certificate triggers
  if (/\b(certificate|sanad|award|appreciation|participation|completion|merit)\b/i.test(combined)) {
    scores.certificate += 3.0;
  }

  // Cover triggers
  if (/\b(cover\s*page|assignment\s*cover|title\s*page|project\s*cover)\b/i.test(combined)) {
    scores.cover += 3.0;
  }

  // Invoice / Fee triggers
  if (/\b(invoice|bill|fee\s*voucher|challan|receipt|payment\s*receipt|fee\s*slip)\b/i.test(combined)) {
    scores.invoice += 3.0;
  }

  // Determine highest score
  const sortedCategories = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topCategory, topScore] = sortedCategories[0];
  const secondScore = sortedCategories[1]?.[1] || 0;

  // Ambiguity check
  const isVagueText = combined.trim().split(/\s+/).length <= 4 && topScore < 2.0;
  const isTie = topScore > 0 && Math.abs(topScore - secondScore) < 0.4 && topScore < 3.0;
  const isAmbiguous = topScore < 1.0 || isVagueText || isTie;

  if (isAmbiguous) {
    return {
      template: null,
      category: topScore > 0.5 ? topCategory : "general",
      confidence: 0.35,
      reason: "Request category is broad or ambiguous; user should confirm or choose template",
      ambiguous: true,
      suggestedTemplates: allTemplates.slice(0, 6),
    };
  }

  // Resolve template by category and language / style
  let matchedTemplate: TemplateDef | null = null;

  if (topCategory === "exam") {
    // Official p1.pdf board exam paper format
    if (isUrdu) {
      matchedTemplate = getTemplateById("tpl_exam_unsolved_ur") || getTemplateById("tpl_exam_standard");
    } else if (isSindhi) {
      matchedTemplate = getTemplateById("tpl_exam_unsolved_sd") || getTemplateById("tpl_exam_standard");
    } else {
      matchedTemplate = getTemplateById("tpl_exam_standard") || getTemplateById("tpl_exam_unsolved_en");
    }
  } else if (topCategory === "application") {
    if (isUrdu) {
      matchedTemplate = getTemplateById("tpl_application_ur") || getTemplateById("tpl_application_formal");
    } else {
      matchedTemplate = getTemplateById("tpl_application_formal") || getTemplateById("tpl_application_leave");
    }
  } else if (topCategory === "letter") {
    if (isUrdu) {
      matchedTemplate = getTemplateById("tpl_letter_ur") || getTemplateById("tpl_letterhead_classic");
    } else {
      matchedTemplate = getTemplateById("tpl_letterhead_classic") || getTemplateById("tpl_letter_formal");
    }
  } else if (topCategory === "worksheet") {
    matchedTemplate = getTemplateById("tpl_worksheet_primary") || getTemplateById("tpl_worksheet_table");
  } else if (topCategory === "notice") {
    if (isUrdu) {
      matchedTemplate = getTemplateById("tpl_circular_ur") || getTemplateById("tpl_notice_school");
    } else {
      matchedTemplate = getTemplateById("tpl_notice_school") || getTemplateById("tpl_notice_compact");
    }
  } else if (topCategory === "certificate") {
    matchedTemplate = getTemplateById("tpl_certificate_classic") || getTemplateById("tpl_certificate_modern");
  } else if (topCategory === "cover") {
    matchedTemplate = getTemplateById("tpl_cover_academic") || getTemplateById("tpl_cover_minimal");
  } else if (topCategory === "invoice") {
    matchedTemplate = getTemplateById("tpl_invoice_fee") || getTemplateById("tpl_invoice_simple");
  }

  if (!matchedTemplate) {
    matchedTemplate = allTemplates.find((t) => t.category === topCategory) || allTemplates[0] || null;
  }

  const categoryTemplates = allTemplates.filter((t) => t.category === topCategory);

  return {
    template: matchedTemplate,
    category: topCategory,
    confidence: Math.min(0.95, topScore / 4.0),
    reason: `Smart-matched template for category "${topCategory}"${isUrdu ? " (Urdu)" : isSindhi ? " (Sindhi)" : ""}: ${matchedTemplate?.name || "none"}`,
    ambiguous: false,
    suggestedTemplates: categoryTemplates.length > 0 ? categoryTemplates : allTemplates.slice(0, 4),
  };
}
