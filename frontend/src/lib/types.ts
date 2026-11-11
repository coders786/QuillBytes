export type ConfidenceBand = "high" | "medium" | "low";

export interface AlternativeReading {
  reading: string;
  reason: string;
}

export interface ExamItem {
  item_type: string;
  question_number?: string;
  question_text_verbatim?: string;
  /** Printed MCQ option lines, verbatim (question layer only, no tick marks). */
  options?: string[];
  /** Printed translation line under a question, verbatim with its label. */
  translation_verbatim?: string;
  student_answer_verbatim?: string;
  student_answer_normalized?: string;
  assigned_marks?: number;
  obtained_marks?: number;
  confidence: ConfidenceBand;
  evidence_note?: string;
  alternative_readings?: AlternativeReading[];
  review_flag: boolean;
  flag_reason?: string;
  /** Per-word surity meter: one float 0-1 per word of question_text_verbatim,
   *  whitespace order. null/absent when there is no text or an older run. */
  word_confidence?: number[] | null;
}

export interface ExamSection {
  section_title: string;
  section_instructions?: string;
  items: ExamItem[];
}

export interface TableCell {
  text_verbatim: string;
  confidence: ConfidenceBand;
  review_flag: boolean;
}

export interface ExamTable {
  table_title?: string;
  headers: string[];
  rows: TableCell[][];
}

export interface InstitutionHeader {
  institution_name_verbatim?: string;
  institution_name_normalized?: string;
  exam_title?: string;
  class_or_grade?: string;
  subject_name?: string;
  date_or_session?: string;
  // Student identity (name / roll number / father name) is deliberately NOT
  // part of the extraction schema — institutional metadata only.
  total_marks?: number;
  /** DEPRECATED — awarded marks are solution content; question papers carry none. */
  obtained_marks?: number;
}

export interface AuditRoundSummary {
  /** One-line findings the audit round wants the human reviewer to know. */
  findings?: string[];
  /** Number of self-found corrections applied by the audit round. */
  applied_corrections?: number;
  /** Uncertainty highlight boxes re-grounded onto the page scan. */
  boxes_grounded?: number;
  /** Whether the audit issued a fully revised article JSON. */
  revised?: boolean;
}

/** One evidence-weighted factor of the PYTHON certainty (surity) report.
 *  `penalty` > 0 lowered the score; negative values are bonuses. */
export interface CertaintyFactor {
  factor: string;
  count?: number;
  penalty: number;
  note?: string;
}

/** Deterministic certainty (surity) report computed by Python
 *  (backend/app/services/certainty.py) — the app's OWN measurement,
 *  independent of the model's self-assessed confidence. */
export interface CertaintyReport {
  score: number;
  band: ConfidenceBand;
  factors?: CertaintyFactor[];
  counts?: Record<string, number>;
  computed_by?: string;
}

export interface ExamPaperExtraction {
  header: InstitutionHeader;
  sections: ExamSection[];
  tables: ExamTable[];
  examiner_remarks?: string;
  page_level_notes?: string;
  corrections?: VisionCorrection[];
  uncertainties?: UncertaintyItem[];
  /** AI audit-round self-correction summary (the model finding its own mistakes). */
  audit_round?: AuditRoundSummary | null;
  /** The set_layout worker's knobs (columns / line_spacing / text_size /
   *  margins) — they ride inside the artifact JSON and drive BOTH the
   *  preview and the server-side PDF. */
  layout?: import("./api").PaperLayout | null;
  /** PAPER SET (many papers divided into categories): the labelled versions
   *  composed in one gated call; they ride the stored artifact exactly like
   *  layout does. `main_index` points at the version download/share serve. */
  paper_set?: Array<{ category: string; paper: ExamPaperExtraction }> | null;
  main_index?: number;
}

/** A word/phrase the model was NOT fully sure about. The app draws `bbox`
 *  ([ymin, xmin, ymax, xmax], normalized 0-1000 Gemini convention) on the
 *  page image and highlights `quote` inside the document. */
export interface UncertaintyItem {
  id?: string;
  quote: string;
  bbox?: number[] | null;
  confidence?: number | null;
  reason?: string | null;
  alternatives?: string[];
}

/** Vision-model (AI) correction audit entry — recorded when the model
 *  revises its own OCR reading during extraction. */
export interface VisionCorrection {
  original: string;
  corrected: string;
  reason?: string;
  confidence?: string;
}

export interface ValidationIssue {
  field_path: string;
  severity: "error" | "warning" | "info";
  message: string;
  observed_value: any;
  expected_rule: string;
}

export interface DocumentPage {
  id: string;
  batch_id: string;
  original_filename: string;
  file_path: string;
  processed_file_path?: string;
  file_size_bytes: number;
  image_width: number;
  image_height: number;
  sequence_order: number;
  suggested_page_number?: number;
  order_confidence: string;
  order_evidence?: string;
  is_order_confirmed: boolean;
  blur_score: number;
  skew_angle: number;
  is_blurry: boolean;
  is_duplicate: boolean;
  preprocessing_log: string[];
  created_at: string;
}

export interface Batch {
  id: string;
  institution_id: string;
  title: string;
  template_type: string;
  language: string;
  subject: string;
  status: string;
  total_pages: number;
  pdf_path?: string;
  error_message?: string;
  created_at: string;
  updated_at: string;
  pages: DocumentPage[];
}

export type MemoryCategory =
  | "alias"
  | "spelling_preference"
  | "handwriting_confusion"
  | "date_format"
  | "mark_rule"
  | "general";

export interface MemoryEntry {
  id: string;
  institution_id: string;
  category: MemoryCategory;
  title: string;
  key_pattern: string;
  canonical_value: string;
  context_guidance?: string;
  is_active: boolean;
  source_batch_id?: string;
  source_page_id?: string;
  verified_by: string;
  created_at: string;
  updated_at: string;
}
