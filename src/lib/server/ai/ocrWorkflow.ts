import { Type } from "@google/genai";
import { nowIso, type ServerBatch, type ServerJob, store } from "../store";
import { computeCertaintyReport } from "./certainty";
import {
  buildSmartConfig,
  formatAiError,
  generateWithModelFallback,
  getAiClient,
  resolveModelId,
  selectSmartModel,
} from "./models";

export async function runBatchOcrWorkflow(
  batch: ServerBatch,
  job: ServerJob,
  requestedModelId?: string,
  apiKey?: string | null
): Promise<void> {
  const push = (ev: Record<string, unknown>) => {
    job.events.push({
      seq: job.events.length + 1,
      ts: Date.now() / 1000,
      ...ev,
    });
  };

  try {
    const { ai } = getAiClient(apiKey);
    const smartOcr = selectSmartModel({
      stage: "vision_ocr",
      isOcr: true,
      hasAttachments: true,
      requestedPaperModel: requestedModelId,
      text: `${batch.subject} ${batch.language} ${batch.title}`,
      language: batch.language,
    });
    const chosenModel = requestedModelId
      ? resolveModelId(requestedModelId, smartOcr.model)
      : smartOcr.model;
    batch.status = "extracting";
    push({
      type: "status",
      stage: "engine",
      message: `Starting OCR with ${chosenModel} (${smartOcr.parameterProfile})`,
    });

    for (let i = 0; i < batch.pages.length; i++) {
      if (job.cancelled) {
        push({ type: "status", stage: "cancelled", message: "Cancelled by user" });
        job.status = "cancelled";
        batch.status = "uploaded";
        return;
      }

      const page = batch.pages[i];
      push({
        type: "status",
        stage: "page",
        page_no: i + 1,
        total_pages: batch.pages.length,
        filename: page.original_filename,
        message: `Reading page ${i + 1} of ${batch.pages.length}...`,
      });

      const storageKey = page.file_path.replace(/^\/storage\//, "");
      const blob = store.storageBlobs.get(storageKey);

      let structured: Record<string, unknown> = {
        document_type: "exam_paper",
        language: batch.language || "sindhi",
        subject: batch.subject || "General",
        header: {
          institution_name_verbatim: null,
          exam_title: batch.title,
          class_or_grade: null,
          subject_name: batch.subject,
          total_marks: null,
          duration: null,
          date_text: null,
        },
        sections: [],
        uncertainties: [],
        overall_page_confidence: 0.9,
      };

      if (blob) {
        const resp = await generateWithModelFallback(
          ai,
          chosenModel,
          {
            contents: {
              parts: [
                { inlineData: { mimeType: blob.mime, data: blob.bytes.toString("base64") } },
                {
                  text: `Transcribe this handwritten/printed page verbatim in original script (language hint: ${batch.language}, subject: ${batch.subject}). If Sindhi (سنڌي), preserve exact Sindhi glyphs (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ ٻ ڀ ڃ ڦ ڳ ڍ ڌ ٺ), diacritics, and article/comprehension paragraphs verbatim without Urdu/Hindi substitution. Output word_confidence (0.0-1.0) matching whitespace words and list unclear spans in uncertainties.`,
                },
              ],
            },
            config: buildSmartConfig(smartOcr, {
              systemInstruction:
                "Exact verbatim school-page OCR (exams, articles, comprehensions). Preserve original Urdu/Sindhi/English script fidelity and punctuation strictly; never translate; flag illegible handwriting honestly.",
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  document_type: { type: Type.STRING },
                  language: { type: Type.STRING },
                  subject: { type: Type.STRING },
                  header: {
                    type: Type.OBJECT,
                    properties: {
                      institution_name_verbatim: { type: Type.STRING },
                      exam_title: { type: Type.STRING },
                      class_or_grade: { type: Type.STRING },
                      subject_name: { type: Type.STRING },
                      total_marks: { type: Type.NUMBER },
                      date_or_session: { type: Type.STRING },
                    },
                  },
                  sections: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        section_title: { type: Type.STRING },
                        section_instructions: { type: Type.STRING },
                        items: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              item_type: { type: Type.STRING },
                              question_number: { type: Type.STRING },
                              question_text_verbatim: { type: Type.STRING },
                              assigned_marks: { type: Type.NUMBER },
                              confidence: { type: Type.STRING },
                              review_flag: { type: Type.BOOLEAN },
                              flag_reason: { type: Type.STRING },
                              word_confidence: {
                                type: Type.ARRAY,
                                items: { type: Type.NUMBER },
                              },
                            },
                            required: ["question_text_verbatim", "confidence", "review_flag"],
                          },
                        },
                      },
                      required: ["section_title", "items"],
                    },
                  },
                  uncertainties: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        quote: { type: Type.STRING },
                        confidence: { type: Type.NUMBER },
                        reason: { type: Type.STRING },
                      },
                    },
                  },
                },
                required: ["header", "sections"],
              },
            }) as Parameters<typeof ai.models.generateContent>[0]["config"],
          },
          smartOcr.fallbackChain,
          { stage: "vision_ocr", complexity: smartOcr.complexity }
        );

        try {
          const parsed = JSON.parse(resp.text || "{}") as Record<string, unknown>;
          structured = {
            ...structured,
            ...parsed,
            tables: Array.isArray(parsed.tables) ? parsed.tables : [],
          };
        } catch {
          /* preserve default structured skeleton */
        }
      }

      const certaintyReport = computeCertaintyReport(structured);
      batch.extractions[page.id] = {
        page_id: page.id,
        structured_data: structured,
        validation_issues: [],
        certainty_score: certaintyReport.score,
        certainty_report: certaintyReport,
        uncertainties: (structured.uncertainties as unknown[]) || [],
      };
    }

    batch.status = "needs_review";
    batch.updated_at = nowIso();
    job.status = "done";
    push({
      type: "status",
      stage: "done",
      message: "Extraction complete",
      result: { pages: batch.pages.length },
    });
  } catch (err) {
    job.status = "error";
    batch.status = "failed";
    push({
      type: "status",
      stage: "error",
      message: formatAiError(err),
    });
  }
}
