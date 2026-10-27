import os
import json
import time
import random
import base64
from typing import List, Dict, Any, Optional
from pydantic import BaseModel, ValidationError
from app.config import settings
from app.schemas.extraction import ExamPaperExtraction, ConfidenceBand

class GeminiAuthError(Exception):
    """Raised when GEMINI_API_KEY is missing or invalid."""
    pass

class GeminiExtractionError(Exception):
    """Raised when Gemini extraction encounters a fatal or unrecoverable error."""
    pass

class ExtractionResultPayload(BaseModel):
    model_id: str
    prompt_version: str
    thinking_level: str
    execution_time_seconds: float
    input_tokens: int
    output_tokens: int
    cost_usd_estimate: float
    verbatim_transcription: str
    extraction: ExamPaperExtraction
    raw_response_text: str

class GeminiDocumentProvider:
    def __init__(self, api_key: Optional[str] = None):
        self.api_key = api_key or settings.GEMINI_API_KEY
        self.model_id = settings.GEMINI_MODEL
        self.thinking_level = settings.GEMINI_THINKING_LEVEL
        self.enable_code_execution = settings.GEMINI_ENABLE_CODE_EXECUTION

    def _get_client(self):
        if not self.api_key:
            raise GeminiAuthError(
                "GEMINI_API_KEY is not configured. Please provide a valid Gemini API key "
                "in your environment variables or backend .env file to enable extraction."
            )
        from google import genai
        return genai.Client(api_key=self.api_key)

    def extract_document(
        self,
        image_path: str,
        system_instruction: str,
        institutional_context: Optional[List[str]] = None,
        max_retries: int = 3
    ) -> ExtractionResultPayload:
        """
        Executes vision-grounded document extraction using official google-genai SDK.
        Uses gemini-3.5-flash with medium thinking and code execution assistance.
        """
        client = self._get_client()

        if not os.path.exists(image_path):
            raise FileNotFoundError(f"Image not found at path: {image_path}")

        # Read image bytes
        with open(image_path, "rb") as f:
            image_bytes = f.read()
        
        # Prepare context guidance from approved institutional memory
        memory_section = ""
        if institutional_context:
            memory_section = (
                "\n\n### APPROVED INSTITUTIONAL CONTEXT & ALIASES (Use as evidence aid):\n"
                + "\n".join(f"- {ctx}" for ctx in institutional_context)
            )

        full_prompt = (
            "Analyze this handwritten Sindhi exam paper photograph with high fidelity. "
            "Transcribe visible Sindhi strokes faithfully. Preserve page sections, questions, "
            "student answers, tabular marks, rubrics, and examiner marginal notes. "
            "Do not fabricate text or force math consistency if the paper is unclear."
            f"{memory_section}"
        )

        from google.genai import types

        # Bounded retry with exponential backoff and jitter
        last_exception = None
        for attempt in range(max_retries):
            start_time = time.time()
            try:
                # Primary execution: GenerateContent with response_schema, medium thinking & code_execution
                config = types.GenerateContentConfig(
                    system_instruction=system_instruction,
                    response_mime_type="application/json",
                    response_schema=ExamPaperExtraction,
                    temperature=0.1,  # Faithful non-hallucinatory extraction
                )

                # Add code execution tool if enabled
                if self.enable_code_execution:
                    config.tools = [types.Tool(code_execution=types.ToolCodeExecution())]

                # Set thinking level if supported
                if self.thinking_level:
                    try:
                        config.thinking_config = types.ThinkingConfig(thinking_budget=2048)
                    except Exception:
                        pass  # Graceful fallback if SDK version changes thinking parameter syntax

                response = client.models.generate_content(
                    model=self.model_id,
                    contents=[
                        types.Part.from_bytes(data=image_bytes, mime_type="image/jpeg"),
                        full_prompt
                    ],
                    config=config
                )

                elapsed = round(time.time() - start_time, 2)
                raw_text = response.text or "{}"

                # Parse and validate with Pydantic
                try:
                    structured = ExamPaperExtraction.model_validate_json(raw_text)
                except ValidationError as ve:
                    # Attempt JSON repair if markdown code fence was included
                    clean_text = raw_text.strip()
                    if clean_text.startswith("```json"):
                        clean_text = clean_text[7:]
                    if clean_text.endswith("```"):
                        clean_text = clean_text[:-3]
                    structured = ExamPaperExtraction.model_validate_json(clean_text)

                # Extract token usage metadata
                usage = getattr(response, "usage_metadata", None)
                in_tokens = getattr(usage, "prompt_token_count", 0) if usage else 0
                out_tokens = getattr(usage, "candidates_token_count", 0) if usage else 0

                # Estimated cost for Gemini 3.5 Flash: $0.15/1M input, $0.60/1M output
                cost = (in_tokens * 0.00000015) + (out_tokens * 0.00000060)

                # Compile full verbatim text summary from sections
                verbatim_lines = []
                if structured.header.institution_name_verbatim:
                    verbatim_lines.append(f"ادارو: {structured.header.institution_name_verbatim}")
                if structured.header.student_name:
                    verbatim_lines.append(f"شاگرد: {structured.header.student_name}")
                for sec in structured.sections:
                    verbatim_lines.append(f"[{sec.section_title}]")
                    for item in sec.items:
                        if item.question_text_verbatim:
                            verbatim_lines.append(f"{item.question_number or 'سوال'}: {item.question_text_verbatim}")
                        if item.student_answer_verbatim:
                            verbatim_lines.append(f"جواب: {item.student_answer_verbatim}")

                return ExtractionResultPayload(
                    model_id=self.model_id,
                    prompt_version="sindhi_ocr_system_v1",
                    thinking_level=self.thinking_level,
                    execution_time_seconds=elapsed,
                    input_tokens=in_tokens,
                    output_tokens=out_tokens,
                    cost_usd_estimate=round(cost, 6),
                    verbatim_transcription="\n".join(verbatim_lines),
                    extraction=structured,
                    raw_response_text=raw_text
                )

            except Exception as e:
                last_exception = e
                # Check for rate limit or transient error
                err_str = str(e).lower()
                is_transient = "429" in err_str or "503" in err_str or "resource_exhausted" in err_str
                if is_transient and attempt < max_retries - 1:
                    sleep_time = (2 ** attempt) + random.uniform(0.1, 0.5)
                    time.sleep(sleep_time)
                    continue
                else:
                    break

        raise GeminiExtractionError(f"Extraction failed after {max_retries} attempts: {last_exception}")
