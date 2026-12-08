import { execFile } from "node:child_process";
import path from "node:path";
import type { GoogleGenAI } from "@google/genai";
import {
  buildSmartConfig,
  generateWithModelFallback,
  selectSmartModel,
} from "./ai/models";

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts", "web_pdf_scraper.py");

export interface ScrapedPdfData {
  ok: boolean;
  kind: "pdf";
  url: string;
  final_url?: string;
  source_origin?: string;
  byte_length: number;
  text: string;
  needs_vision_ocr?: boolean;
  pdf_base64?: string;
  vision_summary?: string;
}

export interface ScrapedUrlResult {
  ok: boolean;
  kind?: "pdf" | "webpage";
  url: string;
  final_url?: string;
  title?: string;
  text?: string;
  byte_length?: number;
  discovered_pdfs?: string[];
  discovered_gdrive?: string[];
  discovered_iframes?: string[];
  discovered_download_pages?: string[];
  attached_pdf?: ScrapedPdfData;
  attached_pdfs?: ScrapedPdfData[];
  pdf_base64?: string;
  needs_vision_ocr?: boolean;
  vision_summary?: string;
  error?: string;
}

export interface ProbabilityCandidateInput {
  q: string;
  topic?: string;
  kind?: string;
  marks?: number | null;
  srcs?: number;
  total_sources?: number;
  appeared_last_year?: boolean;
  missed_2_years?: boolean;
  is_conceptual?: boolean;
}

export interface ProbabilityMathResult {
  ok: boolean;
  law?: string;
  seed?: string;
  trials?: number;
  entropy_bits?: number;
  max_entropy_bits?: number;
  mean_p: number;
  total_gathered: number;
  kept: number;
  trimmed: number;
  target_marks?: number | null;
  rows: Array<{
    i: number;
    q: string;
    topic?: string;
    kind?: string;
    srcs: number;
    p: number;
    mc_hit_rate?: number;
    ci95?: number;
    markov_factor?: number;
    selected: boolean;
    marks?: number | null;
  }>;
  error?: string;
}

function runPythonScript(
  args: string[],
  stdinPayload?: string,
  timeoutMs = 22000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "python3",
      [SCRIPT_PATH, ...args],
      {
        timeout: timeoutMs,
        maxBuffer: 14 * 1024 * 1024, // supports up to ~8MB base64 PDF response
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        resolve(stdout);
      }
    );
    if (stdinPayload !== undefined && child.stdin) {
      child.stdin.write(stdinPayload);
      child.stdin.end();
    }
  });
}

/**
 * Uses our server-side Python scraper (`scripts/web_pdf_scraper.py`) to fetch webpages,
 * resolve Google Drive share/viewer links with confirm tokens, download PDFs, extract text,
 * and inspect scanned/Arabic/Urdu PDFs natively with Gemini 4 Hydrogen when needed.
 */
export async function fetchUrlOrGdrivePdf(
  url: string,
  opts: {
    ai?: GoogleGenAI;
    focusPrompt?: string;
    followPdf?: boolean;
    maxLinks?: number;
    skipVisionOcr?: boolean;
    keepScannedPdfBytes?: boolean;
    thinkingLevel?: string;
  } = {}
): Promise<ScrapedUrlResult> {
  const cleanUrl = (url || "").trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return { ok: false, url: cleanUrl, error: "Invalid HTTP/HTTPS URL" };
  }

  let rawJson = "";
  try {
    rawJson = await runPythonScript(
      [
        "--action",
        "fetch_url",
        "--url",
        cleanUrl,
        "--max-links",
        String(opts.maxLinks ?? 5),
        ...(opts.followPdf === false ? [] : ["--follow-pdf"]),
      ],
      undefined,
      25000
    );
  } catch (err) {
    return {
      ok: false,
      url: cleanUrl,
      error: err instanceof Error ? err.message.slice(0, 200) : "Python scraper failed",
    };
  }

  let parsed: ScrapedUrlResult;
  try {
    parsed = JSON.parse(rawJson) as ScrapedUrlResult;
  } catch {
    return { ok: false, url: cleanUrl, error: "Malformed scraper output" };
  }

  // Only invoke secondary Vision OCR if caller explicitly allows another AI call (!skipVisionOcr)
  const pdfTarget =
    parsed.kind === "pdf" && parsed.pdf_base64 && parsed.needs_vision_ocr
      ? parsed
      : parsed.attached_pdf?.pdf_base64 && parsed.attached_pdf.needs_vision_ocr
      ? parsed.attached_pdf
      : null;

  if (pdfTarget?.pdf_base64 && opts.ai && !opts.skipVisionOcr) {
    const smartPdf = selectSmartModel({
      stage: "vision_pdf",
      isOcr: true,
      hasAttachments: true,
      text: opts.focusPrompt || "",
      requestedThinkingLevel: opts.thinkingLevel,
    });
    try {
      const visionResp = await generateWithModelFallback(
        opts.ai,
        smartPdf.model,
        {
          contents: [
            {
              role: "user",
              parts: [
                {
                  inlineData: {
                    mimeType: "application/pdf",
                    data: pdfTarget.pdf_base64,
                  },
                },
                {
                  text:
                    opts.focusPrompt ||
                    "Extract the paper pattern, chapter list, important questions, MCQs, Ayat/Ahadith, and marks scheme cleanly from this PDF. Preserve exact Urdu/Arabic/English wording.",
                },
              ],
            },
          ],
          config: buildSmartConfig(smartPdf) as Parameters<
            GoogleGenAI["models"]["generateContent"]
          >[0]["config"],
        },
        smartPdf.fallbackChain,
        {
          timeoutMs: 45000,
          allowToolStripOn400: true,
          stage: "vision_pdf",
          complexity: smartPdf.complexity,
          requestedThinkingLevel: opts.thinkingLevel,
        }
      );
      const vText = (visionResp.text || "").trim();
      if (vText) {
        pdfTarget.vision_summary = vText.slice(0, 12000);
        if (!pdfTarget.text || pdfTarget.text.length < 250) {
          pdfTarget.text = vText.slice(0, 12000);
        }
      }
    } catch {
      /* keep raw extracted text cleanly if PDF multimodal inspection hits quota */
    }
  }

  // Strip massive base64 unless caller wants to attach scanned PDF bytes directly to the single Hydrogen call
  if (!opts.keepScannedPdfBytes) {
    delete parsed.pdf_base64;
    if (parsed.attached_pdf) {
      delete parsed.attached_pdf.pdf_base64;
    }
    if (Array.isArray(parsed.attached_pdfs)) {
      for (const ap of parsed.attached_pdfs) {
        delete ap.pdf_base64;
      }
    }
  }
  return parsed;
}

/**
 * Executes real Python Bayesian Dirichlet-Beta + Markov Anti-Repeat Cooldown +
 * 10,000-trial Monte Carlo simulation over candidate exam items/topics.
 */
export async function runPythonProbabilityMath(opts: {
  candidates: ProbabilityCandidateInput[];
  trials?: number;
  seed?: number;
  targetMarks?: number | null;
}): Promise<ProbabilityMathResult> {
  if (!opts.candidates || opts.candidates.length === 0) {
    return {
      ok: false,
      mean_p: 0,
      total_gathered: 0,
      kept: 0,
      trimmed: 0,
      rows: [],
      error: "No candidates",
    };
  }

  const payload = JSON.stringify({
    seed: opts.seed || 2026,
    trials: opts.trials || 10000,
    target_marks: opts.targetMarks ?? null,
    candidates: opts.candidates,
  });

  try {
    const out = await runPythonScript(["--action", "prob_math"], payload, 10000);
    return JSON.parse(out) as ProbabilityMathResult;
  } catch (err) {
    return {
      ok: false,
      mean_p: 0,
      total_gathered: 0,
      kept: 0,
      trimmed: 0,
      rows: [],
      error: err instanceof Error ? err.message : "Probability math failed",
    };
  }
}
