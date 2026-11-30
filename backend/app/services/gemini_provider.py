"""
GeminiDocumentProvider — extraction engine with FULL transparency streaming.

THE VISIBLE RETRY (user mandate, 2026-11-15, superseding the 2026-11-14
no-retry rule): "add a very curated and notified and better UI for re trying
when there is an odd status code returned but notify in the msg and outside
the website and every and each time the system received a code send a msg
and retry." A 429/5xx or a transport drop is ANNOUNCED on the ocr_stream
(the console + the chat both show it) and the SAME dispatch retries —
bounded, announced every time, never silent (app/services/dispatch.py). A
hard truth (400/401/403/404/413/422) surfaces EXACTLY as it happened on the
FIRST hit and ENDS the attempt. Still no key rotation, no second engine
after a Gemini failure. (The corrective JSON repair is NOT a retry: it
re-parses content the model already returned; nothing new is dispatched on
a status code.)

Two runtimes, both fully disclosed to the LiveOcrConsole via ocr_stream events:

1. NATIVE GEMINI (when GEMINI_API_KEY is set):
   model selectable per run from the verified MODEL_REGISTRY (default
   gemini-3.7-flash — the production Flash engine, NOT deprecated),
   thinking=MEDIUM by default (low/medium/high selectable),
   media_resolution=HIGH, Tool(code_execution)
   under a HARD tool budget (default zero code rounds; <=2 when truly needed).
   The system layer (OG master prompt + runtime addendum + orthography guard)
   travels inline on every request — no prompt caching (removed: it misbehaved
   in production).
   Streams thought summaries, the model's own executable python + execution
   results, and any inline images (crops) the model's code saves.

2. LOCAL AGENTIC RUNTIME (only when NO key is configured — the local VLM is
   then the ONLY engine, never a silent swap after a Gemini failure):
   the SAME agentic contract against the local VLM (ocr-service, glm-5v-turbo):
   the model itself writes ```python blocks, the app executes them in the
   sandbox (app/services/sandbox_exec.py — zero analysis logic), returns
   stdout/stderr + produced files, and the model may request `VIEW: file.png`
   to see its own crops (max AGENTIC_MAX_ROUNDS rounds; zero code rounds is the
   default — one batched crop round when genuinely needed).

Both paths must finish with ###VISUAL ANALYSIS / ###DUCTUS / ###FINAL
TRANSCRIPTION / ###UNCERTAINTY MATRIX sections, an ===AUDIT=== block
(never-silent corrections) and an ===JSON=== block (ExamPaperExtraction).
"""

import base64
import io
import json
import math
import os
import re
import threading
import logging
import time
import uuid
from typing import Any, Callable, Dict, List, Optional, Tuple

from pydantic import BaseModel, ValidationError

from app.config import settings
from app.schemas.extraction import ExamPaperExtraction
from app.services import ocr_stream, sandbox_exec
from app.services.dispatch import (
    DISPATCH_MAX_ATTEMPTS,
    dispatch_backoff_s,
    emit_retry_event,
    is_retryable_status,
    upstream_status_code,
)

# THE EXTRACTION ENGINE CHAIN (#58): the OCR engine rides the same
# per-model-capacity law the compose agent rides — a retryable failure
# (429 quota window / 503 model down) hands the next attempt to the NEXT
# model in this health-ordered chain, announced on the stream.
# THE QUOTA-EVIDENCE ORDER (2026-12, the teacher's quota page): the old
# order led 3.7 → 3.8 → 3.5-flash — engines with no free-tier allocation on
# the project, so every extraction opened with guaranteed failures.
# THE DEAD BACK-STOPS REMOVED (2026-12, "different account, different API,
# not in the same project, still the same snag"): 3.7/3.8-flash are ABSENT
# from the quota page — zero free-tier allocation on EVERY project — so
# even a brand-new project's fresh key 429'd instantly the moment a ride
# reached them. Only quota-funded engines ride the chain now.
EXTRACTION_ENGINE_CHAIN: List[str] = [
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-4-hydrogen",
]

logger = logging.getLogger(__name__)


class GeminiAuthError(Exception):
    """Raised when GEMINI_API_KEY is missing or invalid."""

    pass


class GeminiExtractionError(Exception):
    """Raised when Gemini extraction encounters a fatal or unrecoverable error."""

    pass


class EngineDeadlineExceeded(BaseException):
    """Raised when the serverless JOB BUDGET is exhausted mid-run.

    Subclasses BaseException ON PURPOSE. The engine retry loop, the stream
    salvage path, the corrective-JSON retry and the local-VLM fallback all
    use broad `except Exception` nets — a deadline signal must punch through
    every one of them so the run ends with an HONEST 'deadline reached'
    failure (batch marked failed + console error event) instead of silently
    burning the remaining seconds on a fallback round that Vercel will kill
    anyway. Observed live 2026-11-02: a non-streaming call sat 'first byte
    pending' for 234s+, the lambda hit its ~300s cap, and the daemon thread
    died WITHOUT running any except — batch stuck 'extracting' forever,
    console showing 'Extraction running' forever.

    Callers that MUST handle it: execute_batch_extraction (marks the batch
    failed + emits the terminal console event). Nothing else may catch it.
    """

    pass


class BatchCancelled(BaseException):
    """Raised when the USER asked the run to stop (console Cancel button).

    Subclasses BaseException for the same reason as EngineDeadlineExceeded:
    it must punch through every `except Exception` rescue net (retry loop,
    stream salvage, corrective retry, local fallback) so a cancelled run
    actually STOPS sending requests instead of being resurrected by a
    fallback path. Not an error — the run ends as 'cancelled by user' with
    all completed pages saved. Callers that MUST handle it:
    execute_batch_extraction (marks the batch failed with a cancelled-by-user
    message + emits the terminal 'cancelled' console event).
    """

    pass


def _ensure_sdk() -> Tuple[Any, Any]:
    """Return (genai, types); self-heals if the module-level import failed."""
    global _genai_sdk, _genai_types, _SDK_READY
    if _SDK_READY and _genai_sdk is not None and _genai_types is not None:
        return _genai_sdk, _genai_types
    from google import genai as _g
    from google.genai import types as _t
    _genai_sdk, _genai_types, _SDK_READY = _g, _t, True
    return _genai_sdk, _genai_types


class CorrectionAuditItem(BaseModel):
    original: str
    corrected: str
    reason: Optional[str] = None
    confidence: Optional[str] = None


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
    corrections: List[CorrectionAuditItem] = []
    engine: str = "gemini"


_SINDHI_OCR_GUARD = (
    "SINDHI ORTHOGRAPHY GUARD (hard rules, never violate). This is SINDHI not Urdu: Sindhi uses ڪ (U+06A9) "
    "where Urdu/Arabic use ك; ھ (do-cashmi) where Arabic uses ه for aspiration; ڊ ڏ ڌ exist ONLY in Sindhi. "
    "NEVER invent harakat that are not visibly present; absence of a diacritic is normal in Sindhi handwriting. "
    "Verify every nuqta (dot) against the ink — count, position above/below, and number BEFORE deciding between "
    "ب/پ/ت/ٹ/ث, ج/چ/ح/خ, د/ڈ/ذ, ر/ڑ/ز, س/ش, ص/ض, ط/ظ, ع/غ, ف/ق, ک/گ, ل/ں, م/ن, ه/ھ/ة, و/ؤ. "
    "A plausible sentence is NOT evidence: if the strokes support two readings keep both in alternative_readings "
    "and flag review — never silently pick the fluent one."
)

# Exact machine-readable target for the ===JSON=== block. The code-execution
# tool makes Google's structured output (responseSchema) unavailable, so the
# schema travels in the prompt instead — for BOTH runtimes.
_URDU_OCR_GUARD = (
    "URDU ORTHOGRAPHY GUARD (hard rules, never violate). This is URDU in Nastaliq, NOT Arabic and NOT Persian: "
    "ٹ ڈ ڑ ں ے ژ گ چ پ belong to Urdu — their presence/absence is a per-word decision backed by dot evidence. "
    "Distinguish ں (noon ghunna, no dot) from ن (one dot above); ے (bari ye) from ی/ي; ھ (do-cashmi in aspirated "
    "digraphs) from ہ (gol he) and ة. Read words as whole Nastaliq ligature chains along their diagonal cascade — "
    "never force per-letter segmentation or invent spacing. NEVER invent aeraab (zer/zabar/pesh/tashdid) that are "
    "not visibly written; omission is normal in handwriting. Verify every nuqta cluster against the ink — count, "
    "position above/below, contact with the tooth — BEFORE deciding between ب/پ/ت/ٹ/ث, ج/چ/ح/خ, د/ڈ/ذ, ر/ڑ/ز/ژ, "
    "س/ش, ص/ض, ط/ظ, ع/غ, ف/ق, ک/گ, ن/ں, ی/ے. Transcribe digits as written (Urdu ۰۱۲۳۴۵۶۷۸۹ or Western 0-9) and keep "
    "embedded Latin words verbatim. A plausible sentence is NOT evidence: keep competing readings in "
    "alternative_readings and flag review — never silently pick the fluent one."
)

_ENGLISH_OCR_GUARD = (
    "ENGLISH TRANSCRIPTION GUARD (hard rules, never violate). Fidelity beats fluency: student misspellings and "
    "grammar mistakes are data — transcribe *_verbatim fields EXACTLY as written, never autocorrect, never fix "
    "grammar, never complete unfinished sentences; likely intent goes to alternative_readings or evidence_note. "
    "Preserve capitalization exactly as written — do not normalize case. Word boundaries come from spacing and pen "
    "lifts, never from cursive aesthetics — do not split a joined word at a decorative stroke. Verify confusable "
    "shapes against the ink: rn/m, cl/d, u/v, l/1/I, O/0/o, S/5, g/q/9. Check tiny apostrophes before deciding "
    "contractions (dont vs don't). Join hyphenated line-break words in normalized fields; keep the verbatim as "
    "written. A plausible word is NOT evidence: keep competing readings in alternative_readings and flag review."
)

_LANGUAGE_LABELS = {"sindhi": "Sindhi", "urdu": "Urdu", "english": "English"}
_ORTHOGUARDS = {"sindhi": _SINDHI_OCR_GUARD, "urdu": _URDU_OCR_GUARD, "english": _ENGLISH_OCR_GUARD}

# ---------------------------------------------------------------------------
# HYPER-THINK MODE (user mandate: "commands the AI to think integrally and
# make more tool calls of python — to be sure and assign surity").
# Two directives swap in when mode="hyper": the tool-budget directive
# (replaces the standard prefer-tools-never-excessive one) and the surity
# assignment contract (appended before the uncertainty directive).
# ---------------------------------------------------------------------------
_HYPER_TOOL_DIRECTIVE = (
    "HYPER-THINK MODE — EXCESSIVE INTEGRAL REASONING + MORE PYTHON TOOL CALLS (user-mandated; this OVERRIDES "
    "every 'never excessive / never re-crop / no verification passes' economy rule — those are SUSPENDED for "
    "this run). Think INTEGRALLY: before writing a single character of JSON, reason through the ENTIRE page in "
    "your thought channel — every header line, question row, option line, dot cluster — then a SECOND pass over "
    "anything ambiguous. You are commanded to be SURE, not fast.\n"
    "PYTHON TOOL BUDGET — RAISED: MAXIMUM 6 code rounds and 20 crops per page (REPLACES the standard "
    "2-rounds/6-crops cap). MANDATORY:\n"
    "1. CROP + ZOOM (3-4x) EVERY region where any nuqta/dot pattern, tooth or base letter is ambiguous — batch "
    "into as few rounds as possible, but NEVER skip a crop because it feels excessive: crops are CHEAP, wrong "
    "readings are EXPENSIVE.\n"
    "2. CROP every header/marks number before transcribing any digit.\n"
    "3. VERIFICATION ROUND (mandatory, AFTER drafting your JSON, BEFORE emitting it): ONE script that crops the "
    "region of EVERY uncertainty you are about to emit, then view them — confirm each reading matches the "
    "zoomed strokes; fix readings, THEN emit the JSON.\n"
    "Speed is explicitly deprioritized: a slow, heavily tool-assisted, evidence-cited page is the EXPECTED "
    "shape of a hyper-think run."
)

_SURITY_DIRECTIVE = (
    "CERTAINTY ASSIGNMENT (mandatory — the app independently scores your honesty): every confidence must be "
    "DEFENSIBLE EVIDENCE, never vibes. \"high\" ONLY when every word survived your sharpest look (or a crop) "
    "— cite the decisive stroke fact in evidence_note; examined twice and still debated = \"medium\"; "
    "unsettled = \"low\" + review_flag=true. Words below 0.75 word-confidence MUST appear in uncertainties[]. "
    "The app computes an INDEPENDENT certainty score from your flags, the validator and the audit round — "
    "inflating confidence against visible evidence destroys the page's trust score."
)

# TOKEN ECONOMY (user mandate, 2026-11-17: "optimize token counts"): the AI
# audit round used to carry the FULL master system prompt (~50k chars ≈ ~13k
# input tokens) on every audited page — re-paid on top of the image and the
# first-pass JSON it re-reads. The audit does NOT need the extraction
# commanding: its job is to re-read strokes and catch its own mistakes. This
# compact card (plus the per-language orthography guard, which carries the
# nuqta law) replaces the master on the audit call ONLY — the main extraction
# call keeps the full master verbatim, where its commanding earns its tokens.
_AUDIT_SYSTEM_CARD = (
    "You are the SELF-AUDIT PASS of a handwritten exam-paper transcription pipeline. A first pass already "
    "transcribed the page you are about to re-read. Your only job: find the first pass's mistakes BEFORE the "
    "human reviewer does.\n"
    "METHOD: re-read the PAGE IMAGE line by line in the page's own reading order (RTL scripts: right-to-left, "
    "top to bottom). Compare what the ink actually shows against the extraction JSON under audit.\n"
    "CHECK, IN THIS ORDER: (1) wrong readings — letters, nuqta counts/positions, numerals, diacritics: decide "
    "from the strokes, never from fluency; (2) missing content — lines, question numbers, option lines, printed "
    "translation lines or marks tables the page visibly shows but the JSON lacks; (3) phantom content — items "
    "the JSON carries that are not written on the page.\n"
    "RULES: question-layer fidelity only (a blank-paper builder consumes this JSON) — student answers, solved "
    "boxes, teacher corrections and awarded marks are NOT content to recover. Never invent text. A plausible "
    "sentence is not evidence; when strokes keep two readings alive, record both. Findings and correction "
    "reasons are written in ENGLISH, quoting the page's own script verbatim where the evidence needs it."
)

# AUDIT OUTPUT ECONOMY (same mandate): the old contract let the audit re-emit
# the FULL revised JSON whenever any reading changed — thousands of output
# tokens re-saying text that was already correct. Text fixes travel as the
# corrections[] patch (tiny); a full re-emit is reserved for STRUCTURE changes.
_AUDIT_OUTPUT_ECONOMY = (
    "OUTPUT ECONOMY (hard): textual fixes go ONLY in corrections[] — {\"original\": your earlier text EXACTLY, "
    "\"corrected\": the fixed text} — one object per fix. Set revised_needed=true and re-emit the FULL "
    "revised_json ONLY when items/sections/tables must be ADDED, REMOVED or REORDERED; if every fix is a "
    "wording or reading change, revised_needed=false and revised_json=null — re-saying unchanged text is "
    "wasted budget and a severed tail loses DATA."
)

# Standard-mode tool budget text (unchanged contract).
_STANDARD_TOOL_BUDGET = (2, 6)
# Hyper-think raises the model's own python/crop budget (prompt-level contract).
_HYPER_TOOL_BUDGET = (6, 20)

# Exact machine-readable target for the ===JSON=== block. The code-execution
# tool makes Google's structured output (responseSchema) unavailable, so the
# schema travels in the prompt instead — for BOTH runtimes.
_JSON_SCHEMA_DESCRIPTION = """
OUTPUT JSON SCHEMA — the ===JSON=== block MUST be a single-line minified JSON object validating EXACTLY against this shape (all keys present, null where unknown, no markdown fences):
{"header":{"institution_name_verbatim":null,"institution_name_normalized":null,"exam_title":null,"class_or_grade":null,"subject_name":null,"date_or_session":null,"total_marks":null,"obtained_marks":null},"sections":[{"section_title":"...","section_instructions":null,"items":[{"item_type":"question_answer","question_number":null,"question_text_verbatim":null,"options":[],"translation_verbatim":null,"student_answer_verbatim":null,"student_answer_normalized":null,"assigned_marks":null,"obtained_marks":null,"confidence":"high","evidence_note":null,"alternative_readings":[],"review_flag":false,"flag_reason":null,"word_confidence":[0.97,0.86,0.71]}]}],"tables":[],"examiner_remarks":null,"page_level_notes":null,"uncertainties":[],"corrections":[]}
Types (short lines, all binding):
- header fields = string or null. total_marks = number or null. obtained_marks DEPRECATED — always null.
- confidence = "high"|"medium"|"low". An item holding ANY word scored below 0.75 is "medium" or "low", NEVER "high".
- item_type = "question_answer"|"single_line"|"note".
- options = printed option lines verbatim e.g. ["(الف) ڏاچي","(ب) اٺ"] — NEVER inside question_text_verbatim, NEVER with a correct-answer tick.
- translation_verbatim = the printed translation line verbatim WITH its label (e.g. "اردو: آپ صلى الله عليه وسلم ...") or null.
- tables rows cells = {"text_verbatim":string,"confidence":"high"|"medium"|"low","review_flag":bool}.
- alternative_readings (per item) = [{"reading":string,"reason":string}] — OBJECTS ONLY, never plain strings. reading = the other plausible transcription; reason = why it is plausible (dot count, faint ligature). Example: "alternative_readings":[{"reading":"ڪتاب","reason":"dot count ambiguous"}]. [] when the item is unambiguous.
- word_confidence (per item) = [0.97,0.86,0.71] — PLAIN FLOATS ONLY, one per word of question_text_verbatim in whitespace order (same count as words; [] or null only when there is no text). ≥0.95 certain ink; 0.75-0.95 judgment call; <0.75 doubtful (that word ALSO goes to uncertainties[] with alternatives). Never pad with 1.0 — the meter is the human's trust signal.
- uncertainties = [{"quote":string — EXACT copy of a word/short phrase you transcribed in any *_verbatim field (never paraphrased), "bbox":null, "confidence":0.0-1.0 evidence-calibrated or null, "reason":"blurry"|"low_contrast"|"damaged"|"occluded"|"stamp_overlap"|"handwriting"|"ambiguous"|"guessed", "alternatives":[string]}] — EVERY word/line you were not fully sure about; [] only when the whole page is certain. bbox is ALWAYS null (paper highlighting is disabled).
- corrections: [] (the app parses ===AUDIT=== separately).
HEADER CONTENT RULE: institutional/paper metadata ONLY — school, exam/paper title, class/grade, subject, date/session, total marks. NEVER student name, father name, or roll/seat number — those fields do not exist in the schema; ignore any student-identity block entirely.
QUESTIONS-ONLY RULE (hard mandate): transcribe the QUESTION LAYER ONLY — section titles, question numbers, instructions, question text, printed option lines, printed translation lines, marks beside questions, marks/rubric tables. NEVER student answers, solved/correct-answer boxes (صحيح جواب ...), worked solutions, teacher corrections, examiner remarks, awarded/obtained marks — student_answer_verbatim, student_answer_normalized, obtained_marks and examiner_remarks stay null EVEN WHEN visibly filled. NEVER solve a question yourself; answer boxes are skipped like stamps."""

_MASTER_SECTION_DROP = re.compile(r"^#.*?(MASTER PROMPT|RUNTIME ADDENDUM).*?$", re.IGNORECASE | re.MULTILINE)

# PAYLOAD SIZE GUARD (time-to-first-token killer): full-res WhatsApp photos
# (2-4MB+) travel base64-INLINE in every request — and again in every retry
# and corrective pass. Upload + Google-side preprocessing of that blob
# dominated the silent window before the first thinking chunk. Capping the
# long edge at 2000px (q85) keeps handwriting OCR-legible while cutting the
# payload 3-10x. The STORED file is untouched — uncertainty bboxes are
# normalized 0-1000, so coordinates are identical for any resolution.
_MODEL_IMAGE_MAX_EDGE = 2000
_MODEL_IMAGE_JPEG_QUALITY = 85
_MODEL_IMAGE_PASSTHROUGH_BYTES = 1_200_000  # small-enough originals go as-is
# PNG payload cap: lossless (nuqta-safe) payloads are larger than JPEG — a
# hard ceiling keeps pathological pages from exploding the inline base64.
_MODEL_IMAGE_PNG_MAX_BYTES = 12_000_000


def _mime_for(data: bytes) -> str:
    """Sniff the actual image mime from magic bytes — the payload may be PNG
    (nuqta-safe mode) or JPEG (legacy/fallback); the API rejects a mismatched
    declared mime."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:2] == b"\xff\xd8":
        return "image/jpeg"
    return "image/jpeg"


def _prepare_model_image(image_path: str) -> Tuple[bytes, int]:
    """Return (bytes_to_send, original_size) for the vision request.

    Downscale + re-encode oversized pages once per run; every call site
    (streaming, non-streaming, corrective retry, local VLM) reuses the same
    prepared bytes so no path pays the encode cost twice.
    Results are cached by (path, mtime): warm_gemini_runtime() pre-encodes
    inside the extract POST (full request CPU) so the background worker —
    which Vercel Fluid runs on heavily throttled CPU — reuses them free.

    NUQTA-SAFE MODE (MODEL_IMAGE_FORMAT=png): the re-encode path writes
    LOSSLESS PNG. Sindhi/Urdu dot counts are the highest-value pixels in the
    whole pipeline and JPEG chroma subsampling measurably blurs sub-glyph
    dots at exam-paper sizes; the larger payload is accepted deliberately
    (hard cap _MODEL_IMAGE_PNG_MAX_BYTES falls back to high-quality JPEG).
    """
    try:
        st = os.stat(image_path)
        cache_key = f"{image_path}:{int(st.st_mtime)}:{st.st_size}"
        cached = _MODEL_IMAGE_CACHE.get(cache_key)
        if cached is not None:
            return cached
    except Exception:
        cache_key = None
        cached = None
    with open(image_path, "rb") as f:
        raw = f.read()
    upscaled_for_clarity = False
    png_mode = str(getattr(settings, "MODEL_IMAGE_FORMAT", "png")).lower() == "png"
    try:
        from PIL import Image as _PILImage, ImageOps, ImageFilter

        with _PILImage.open(io.BytesIO(raw)) as im:
            im = ImageOps.exif_transpose(im)
            w, h = im.size
            long_edge = max(w, h)
            # RESOLUTION FLOOR (clarity mandate): small photos (long edge
            # < 1600px) reach the model with 2-3px nuqtas — both reading
            # accuracy AND bbox precision suffer. Upscale to the floor with
            # LANCZOS + unsharp; a tiny original is never sent as-is.
            if long_edge < 1600:
                scale = min(2.0, 1600.0 / float(long_edge))
                im = im.resize(
                    (max(1, round(w * scale)), max(1, round(h * scale))),
                    _PILImage.Resampling.LANCZOS,
                )
                im = im.filter(ImageFilter.UnsharpMask(radius=2, percent=130, threshold=2))
                w, h = im.size
                long_edge = max(w, h)
                upscaled_for_clarity = True
            src_is_png = raw[:8] == b"\x89PNG\r\n\x1a\n"
            if not upscaled_for_clarity and long_edge <= _MODEL_IMAGE_MAX_EDGE and len(raw) <= (_MODEL_IMAGE_PNG_MAX_BYTES if (png_mode and src_is_png) else _MODEL_IMAGE_PASSTHROUGH_BYTES):
                out = raw
            else:
                scale = min(1.0, _MODEL_IMAGE_MAX_EDGE / float(long_edge))
                if scale < 1.0:
                    im = im.resize(
                        (max(1, round(w * scale)), max(1, round(h * scale))),
                        _PILImage.Resampling.LANCZOS,
                    )
                buf = io.BytesIO()
                if png_mode:
                    im.convert("RGB").save(buf, "PNG", optimize=True)
                    if len(buf.getvalue()) > _MODEL_IMAGE_PNG_MAX_BYTES:
                        # Pathological page: fall back to the highest JPEG
                        # quality rather than shipping a 12MB+ blob.
                        buf = io.BytesIO()
                        im.convert("RGB").save(buf, "JPEG", quality=97, optimize=True)
                else:
                    im.convert("RGB").save(
                        buf, "JPEG", quality=_MODEL_IMAGE_JPEG_QUALITY, optimize=True
                    )
                out = buf.getvalue()
                if not png_mode:
                    # never make the payload BIGGER than the source (JPEG mode only —
                    # in nuqta-safe PNG mode the larger lossless payload is the point)
                    if not upscaled_for_clarity and len(out) >= len(raw):
                        out = raw
    except Exception:
        out = raw
    result = (out, len(raw))
    if cache_key:
        if len(_MODEL_IMAGE_CACHE) > 32:
            _MODEL_IMAGE_CACHE.clear()
        _MODEL_IMAGE_CACHE[cache_key] = result
    return result


# ---------------------------------------------------------------------------
# COLD-START CPU GUARD (Vercel Fluid): after the extract POST returns, the
# background worker thread runs on HEAVILY throttled CPU — measured live
# 2026-10-31: the google-genai import took 108s, one genai.Client() 75s and a
# 220KB image re-encode 19s in the worker, vs 1.2s / 0.17s / <1s inside an
# active request. Everything heavy therefore happens eagerly at FULL request
# CPU, before the POST returns:
#   1. SDK import  -> module level (guarded), paid at instance boot
#   2. genai.Clients -> per-(key,timeout) cache, pre-built for the whole key
#      pool by warm_gemini_runtime() INSIDE the POST
#   3. image re-encode -> _MODEL_IMAGE_CACHE, pre-filled for this batch's pages
# ---------------------------------------------------------------------------
try:
    from google import genai as _genai_sdk
    from google.genai import types as _genai_types
    _SDK_READY = True
except Exception:  # pragma: no cover — dependency missing/misbundled
    _genai_sdk = None
    _genai_types = None
    _SDK_READY = False

_CLIENT_CACHE: Dict[Tuple[str, int], Any] = {}
_MODEL_IMAGE_CACHE: Dict[str, Tuple[bytes, int]] = {}

# ---------------------------------------------------------------------------
# CONTEXT CACHING (explicit) — the master system prompt (~20.7k chars) is
# identical across every page of a situation, so it is cached per
# (key-tail, model, prompt-hash) and referenced via GenerateContentConfig
# (cached_content=...). Explicit caching is supported on Gemini 3 / 2.5 via
# generateContent; any failure silently degrades to the uncached call.
# Registry is per-process; serverless instances are short-lived anyway.
_CACHE_REGISTRY: Dict[Tuple[str, str, str], Tuple[str, float]] = {}


def _cache_registry_key(
    api_key: str,
    model: str,
    system_text: str,
    has_tools: bool,
    contents_sig: str = "",
) -> Tuple[str, str, str]:
    """Stable registry key for a context cache — key-tail (never the full
    secret), model id, and a hash of the exact cached system text + tool
    flag (+ the cached contents signature when the prefix carries the
    teacher's turn)."""
    import hashlib
    return (
        (api_key or "")[-8:],
        model,
        hashlib.sha1(
            ((system_text or "") + ("T" if has_tools else "N") + "|" + (contents_sig or ""))
            .encode("utf-8")
        ).hexdigest(),
    )


def _contents_signature(contents: Any) -> str:
    """A CHEAP structural fingerprint of the cached contents (the prefix
    must be byte-identical for a cache hit to be honest). Text parts hash
    their text; binary parts (the article photos) hash mime + length —
    the same photo object re-sent next step yields the same signature
    without re-reading megabytes."""
    import hashlib

    h = hashlib.sha1()
    items = contents if isinstance(contents, (list, tuple)) else [contents]
    for item in items:
        if isinstance(item, str):
            h.update(b"T:")
            h.update(item.encode("utf-8"))
            h.update(b"\n")
            continue
        parts = getattr(item, "parts", None) or []
        for part in parts:
            text = getattr(part, "text", None)
            if text:
                h.update(b"T:")
                h.update(str(text).encode("utf-8"))
            else:
                blob = getattr(part, "inline_data", None) or getattr(part, "file_data", None)
                if blob is not None:
                    mime = str(getattr(blob, "mime_type", "") or getattr(blob, "file_uri", ""))
                    data = getattr(blob, "data", b"") or b""
                    h.update(b"B:")
                    h.update(mime.encode("utf-8"))
                    h.update(str(len(data)).encode("ascii"))
            h.update(b"\n")
    return h.hexdigest()


def get_or_create_context_cache(
    client: Any,
    api_key: str,
    model: str,
    system_text: str,
    tools_opt: Any,
    contents: Any = None,
    ttl_seconds: Optional[int] = None,
) -> Optional[str]:
    """Create-once / reuse-after context cache. Without `contents` it
    caches the master prompt exactly as the batch pipeline always has;
    WITH `contents` the prefix carries the teacher's own turn — the user
    prompt AND the article photos — so every later step of the agent loop
    re-sends only the delta (user mandate: cache the prompt + the article).
    Returns the cache resource name or None (feature off / API refused) —
    callers must always be able to proceed uncached."""
    if not getattr(settings, "GEMINI_CONTEXT_CACHING", True):
        return None
    ttl = int(ttl_seconds or getattr(settings, "GEMINI_CONTEXT_CACHE_TTL_SECONDS", 3600) or 3600)
    try:
        genai, types = _ensure_sdk()
        contents_sig = _contents_signature(contents) if contents else ""
        key = _cache_registry_key(api_key, model, system_text, tools_opt is not None, contents_sig)
        hit = _CACHE_REGISTRY.get(key)
        now = time.time()
        if hit and (now - hit[1]) < max(60, ttl - 120):
            return hit[0]
        cfg_kwargs: Dict[str, Any] = {
            "system_instruction": system_text,
            "ttl": f"{ttl}s",
            "display_name": f"quillbytes-{model[:24]}",
        }
        if tools_opt is not None:
            cfg_kwargs["tools"] = tools_opt
        if contents:
            cfg_kwargs["contents"] = list(contents)
        cache = client.caches.create(model=model, config=types.CreateCachedContentConfig(**cfg_kwargs))
        name = getattr(cache, "name", None)
        if not name:
            return None
        if len(_CACHE_REGISTRY) > 24:
            _CACHE_REGISTRY.clear()
        _CACHE_REGISTRY[key] = (name, now)
        return name
    except Exception:
        return None


# Back-compat alias (the batch pipeline and older call sites use the
# private name).
_get_or_create_context_cache = get_or_create_context_cache


# ---------------------------------------------------------------------------
# SCHEMA-CONSTRAINED DECODING — pass 1 output is decoded against this exact
# OpenAPI subset (Google: the code-execution tool makes responseSchema
# unavailable, so schema mode runs TOOL-FREE; the deterministic zoom re-read
# covers the lost model-chosen crops). Shape mirrors _JSON_SCHEMA_DESCRIPTION
# (the textual rules stay in the prompt — they carry content policy, the
# schema enforces structure). Deliberately EXCLUDES corrections/audit_round:
# corrections were parsed from the free-form ===AUDIT=== block, which pure
# JSON output does not contain; audit_round is populated by the app.
_EXTRACTION_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "header": {
            "type": "object",
            "properties": {
                "institution_name_verbatim": {"type": "string", "nullable": True},
                "institution_name_normalized": {"type": "string", "nullable": True},
                "exam_title": {"type": "string", "nullable": True},
                "class_or_grade": {"type": "string", "nullable": True},
                "subject_name": {"type": "string", "nullable": True},
                "date_or_session": {"type": "string", "nullable": True},
                "total_marks": {"type": "number", "nullable": True},
            },
        },
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "section_title": {"type": "string"},
                    "section_instructions": {"type": "string", "nullable": True},
                    "items": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "item_type": {"type": "string", "nullable": True},
                                "question_number": {"type": "string", "nullable": True},
                                "question_text_verbatim": {"type": "string", "nullable": True},
                                "options": {"type": "array", "items": {"type": "string"}},
                                "translation_verbatim": {"type": "string", "nullable": True},
                                "assigned_marks": {"type": "number", "nullable": True},
                                "confidence": {"type": "string", "nullable": True},
                                "evidence_note": {"type": "string", "nullable": True},
                                "alternative_readings": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "reading": {"type": "string"},
                                            "reason": {"type": "string"},
                                        },
                                        "required": ["reading", "reason"],
                                    },
                                },
                                "review_flag": {"type": "boolean", "nullable": True},
                                "flag_reason": {"type": "string", "nullable": True},
                                "word_confidence": {"type": "array", "items": {"type": "number"}, "nullable": True},
                            },
                        },
                    },
                },
                "required": ["section_title", "items"],
            },
        },
        "tables": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "table_title": {"type": "string", "nullable": True},
                    "headers": {"type": "array", "items": {"type": "string"}},
                    "rows": {
                        "type": "array",
                        "items": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "text_verbatim": {"type": "string"},
                                    "confidence": {"type": "string", "nullable": True},
                                    "review_flag": {"type": "boolean", "nullable": True},
                                },
                                "required": ["text_verbatim"],
                            },
                        },
                    },
                },
            },
        },
        "examiner_remarks": {"type": "string", "nullable": True},
        "page_level_notes": {"type": "string", "nullable": True},
        "uncertainties": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "quote": {"type": "string"},
                    "bbox": {"type": "array", "items": {"type": "number"}, "nullable": True},
                    "confidence": {"type": "number", "nullable": True},
                    "reason": {"type": "string", "nullable": True},
                    "alternatives": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["quote"],
            },
        },
    },
    "required": ["header", "sections"],
}

# Zoom re-read answer shape: one corrected reading per crop id.
_ZOOM_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "readings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "text": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["id", "text", "confidence"],
            },
        }
    },
    "required": ["readings"],
}

# Thinking-router verdict shape (small AI judges page difficulty/density).
_ROUTER_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "difficulty": {"type": "string", "enum": ["clean", "moderate", "messy", "damaged"]},
        "density": {"type": "string", "enum": ["sparse", "normal", "dense"]},
        "reason": {"type": "string"},
    },
    "required": ["difficulty", "density"],
}


def _thinking_from_router_verdict(verdict: Optional[Dict[str, Any]], page_quality: Optional[Dict[str, Any]]) -> Optional[str]:
    """Map the small-AI router verdict (+ the deterministic quality report) to
    a thinking level. Conservative contract: NEVER returns "high" (that is
    hyper-mode territory); anything uncertain keeps the engine default."""
    if not isinstance(verdict, dict):
        return None
    difficulty = str(verdict.get("difficulty") or "").strip().lower()
    if difficulty == "clean":
        # Deterministic floor: a blurry page is never routed low, whatever the
        # small model believes.
        if isinstance(page_quality, dict):
            if page_quality.get("is_blurry") or page_quality.get("blur_warning"):
                return "medium"
        return "low"
    return None  # None = caller keeps the engine default (medium/high)


def _merge_zoom_readings(extraction_dict: Dict[str, Any], readings: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], int]:
    """Deterministically merge zoom re-read results into the extraction dict.

    For each reading {id, text, confidence}: find the uncertainty item, locate
    its quote in the owning field (header / section instructions / question
    text / options / translations / table cells) and replace the FIRST exact
    occurrence — verbatim mandate: the zoom pass CORRECTS a misread, it never
    rewrites surrounding text. Same-text readings only bump the stored
    confidence. Returns (new_dict, changed_field_count)."""
    sd = json.loads(json.dumps(extraction_dict, ensure_ascii=False))  # deep copy
    by_id = {str(u.get("id")): u for u in (sd.get("uncertainties") or []) if u.get("id")}
    changed = 0

    def _norm(s: str) -> str:
        return re.sub(r"\s+", " ", str(s or "")).strip()

    def _replace_in_fields(node: Any, old: str, new: str) -> bool:
        """Depth-first replace of the first exact quote occurrence in any
        string field of the extraction tree (skips the uncertainties list —
        that is updated separately)."""
        if isinstance(node, dict):
            for k, v in node.items():
                if k == "uncertainties":
                    continue
                if isinstance(v, str):
                    idx = v.find(old)
                    if idx >= 0:
                        node[k] = v[:idx] + new + v[idx + len(old):]
                        return True
                elif _replace_in_fields(v, old, new):
                    return True
        elif isinstance(node, list):
            for v in node:
                if _replace_in_fields(v, old, new):
                    return True
        return False

    def _bump_word_confidence(node: Any, old: str, new: str, conf: float) -> None:
        """Best-effort: inside every item's word_confidence, raise the words
        spanned by the corrected quote to the new confidence. Matches EITHER
        the old quote or its replacement (the replacement runs first, so the
        owning text now carries `new`)."""
        for sec in (node.get("sections") or []):
            for item in (sec.get("items") or []):
                wc = item.get("word_confidence")
                text = item.get("question_text_verbatim") or ""
                if not wc:
                    continue
                words = text.split(" ")
                for target in (old, new):
                    qwords = target.split(" ")
                    n = len(qwords)
                    if n == 0 or n > len(words):
                        continue
                    hit = False
                    for i in range(len(words) - n + 1):
                        if _norm(" ".join(words[i:i + n])) == _norm(target):
                            for j in range(i, i + n):
                                if j < len(wc):
                                    wc[j] = round(min(1.0, max(0.0, conf)), 2)
                            hit = True
                            break
                    if hit:
                        break

    for r in (readings or []):
        if not isinstance(r, dict):
            continue
        rid = str(r.get("id") or "")
        u = by_id.get(rid)
        if not u:
            continue
        old_quote = str(u.get("quote") or "").strip()
        new_text = str(r.get("text") or "").strip()
        try:
            conf = float(r.get("confidence"))
        except (TypeError, ValueError):
            conf = None
        if not old_quote or not new_text:
            continue
        old_n, new_n = _norm(old_quote), _norm(new_text)
        if old_n == new_n:
            if conf is not None and conf > (u.get("confidence") or 0.0):
                u["confidence"] = round(min(1.0, conf), 2)
            continue
        if _replace_in_fields(sd, old_quote, new_text):
            changed += 1
            _bump_word_confidence(sd, old_quote, new_text, conf if conf is not None else 0.9)
            u["quote"] = new_text
            if conf is not None:
                u["confidence"] = round(min(1.0, conf), 2)
            u["evidence_note"] = ((str(u.get("evidence_note") or "") + " | ").strip(" |") + "zoom re-read corrected")[:200]
    return sd, changed


def _get_or_build_client(api_key: str, timeout_ms: int = 180000):
    """genai.Client per (key, timeout) — constructing one on throttled
    background CPU costs ~75s (measured), so every reuse matters.

    THE ONE-ATTEMPT-ONE-HIT LAW (the research round, 2026-12 — "the retries
    are doing very fast"): the google-genai SDK carries its OWN automatic
    retry (transient codes, default up to ~5 attempts with backoff — Google's
    Gen AI SDK retry docs), so every logical call here fired up to 5
    INVISIBLE wire hits before this product's dispatch ever saw the error:
    our pool walk × visible retry × stage rides multiplied on top of an
    already-multiplying SDK. The SDK retry is now bounded to ZERO — one
    attempt, one wire hit, every odd code surfaces to OUR machinery, which
    is the single, visible, quota-aware retry authority (announced cards,
    real windows, resting keys/models). THE EXPLICIT SHAPE (the research
    round, 2026-12): the SDK's HttpRetryOptions carries `attempts` (not
    `max_retries` — that key made the whole http_options validation REJECT
    and the disable only landed by accident through the fallback build);
    `attempts: 1` is the documented one-attempt shape, with the defensive
    fallback kept for an SDK that rejects it outright."""
    ck = (api_key, timeout_ms)
    c = _CLIENT_CACHE.get(ck)
    if c is None:
        try:
            c = _genai_sdk.Client(
                api_key=api_key,
                http_options={
                    "timeout": timeout_ms,
                    "retry_options": {"attempts": 1},
                },
            )
        except Exception:  # noqa: BLE001 — an older SDK without retry_options
            c = _genai_sdk.Client(api_key=api_key, http_options={"timeout": timeout_ms})
        _CLIENT_CACHE[ck] = c
    return c


def warm_gemini_runtime(image_paths: Optional[List[str]] = None, extra_keys: Optional[List[str]] = None) -> Dict[str, Any]:
    """Pre-pay all heavy initialization at FULL request CPU. Called
    synchronously by the extract-stream endpoint before it returns; the
    background worker then only does network + streaming.

    `extra_keys`: BYOK — the teacher's own key(s) get their client(s)
    pre-built here too, or the first BYOK page would pay the ~75s client
    build inside the throttled worker thread (measured live, see the
    cold-start guard note in batches.py).
    """
    t0 = time.time()
    info: Dict[str, Any] = {"sdk_ready": _SDK_READY, "clients": 0, "images": 0}
    if _SDK_READY:
        pool = [k.strip() for k in (getattr(settings, "GEMINI_API_KEYS", "") or "").split(",") if k.strip()]
        if not pool and settings.GEMINI_API_KEY:
            pool = [settings.GEMINI_API_KEY]
        seen = set(pool)
        for k in (extra_keys or []):
            if k and k not in seen:
                pool.append(k)
                seen.add(k)
        for k in pool:
            _get_or_build_client(k, 180000)
            _get_or_build_client(k, 240000)
            info["clients"] += 2
    for p in (image_paths or []):
        try:
            if os.path.exists(p):
                _prepare_model_image(p)
                info["images"] += 1
        except Exception:
            pass
    info["seconds"] = round(time.time() - t0, 2)
    return info

# UNCERTAINTY FLAGGING (user-mandated): the model must explicitly flag every
# word/line it did not fully understand, with a spatial bbox (Gemini 0-1000
# spatial-grounding convention, [ymin,xmin,ymax,xmax]) so the app can draw the
# flag ON the page image and highlight the quote IN the document/Google Doc.
_UNCERTAINTY_DIRECTIVE = (
    "UNCERTAINTY FLAGGING + CONFIDENCE CALIBRATION (MANDATORY — the reviewer sees it): you are accountable "
    "for every word. Calibrate confidence against stroke EVIDENCE, not feeling; use the lower half of the "
    "scale when strokes are weak. Rubric: 0.95-1.0 every stroke crisp, dots and ligatures unambiguous; "
    "0.75-0.94 readable but degraded (blur, faint strokes, tight spacing) — transcribe directly; 0.50-0.74 "
    "judgment call between alternatives, context decided; below 0.50 outright guess. Confidences must VARY "
    "with evidence — never stamp 1.0/0.95 everywhere. Any word below 0.75 MUST appear in \"uncertainties[]\" "
    "with its alternatives; any word below 0.50 must FIRST get ONE batched crop round (zoom, look again) "
    "instead of being guessed; still unreadable → transcribe your best reading and flag reason=\"guessed\". "
    "Item confidence matches its worst word: any word below 0.75 makes the item \"medium\" or \"low\", never "
    "\"high\".\n"
    "For EACH flagged word add ONE object to the top-level \"uncertainties\" array: {\"quote\" = the word or "
    "short phrase EXACTLY as written in any *_verbatim field (copy-paste identical, never paraphrased), "
    "\"confidence\" calibrated 0.0-1.0, \"reason\" one of blurry|low_contrast|"
    "damaged|occluded|stamp_overlap|handwriting|ambiguous|guessed, \"alternatives\" = other plausible readings}. "
    "Flag the smallest uncertain unit (word or short phrase, never whole paragraphs). Guessed → MUST be "
    "flagged; sure → never flagged; fully certain page → \"uncertainties\":[]. An unflagged guess is a "
    "failure; a flagged guess is honest work."
)


def _drop_prompt_headers(text: str) -> str:
    """Strip top-level ``` fences accidentally wrapped around master-prompt sections."""
    t = text.strip()
    if t.startswith("```"):
        t = t.split("\n", 1)[1] if "\n" in t else t
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t


def _split_fenced_blocks(text: str) -> Tuple[List[str], List[str], List[str]]:
    """Split a model reply into (python_blocks, view_requests, prose).

    Protocol lines (`VIEW: x.png`) written INSIDE a python fence are routed to
    the viewer, not executed (harness-bug fix: executing protocol lines caused
    NameError). Blocks that contain ONLY protocol lines are never executed.
    """
    py_blocks: List[str] = []
    views: List[str] = []
    prose_parts: List[str] = []
    pattern = re.compile(r"```(?:python|py)?\s*\n(.*?)```", re.DOTALL | re.IGNORECASE)
    last = 0
    for m in pattern.finditer(text):
        prose_parts.append(text[last:m.start()])
        last = m.end()
        body = m.group(1)
        # route VIEW lines out of the fence
        lines = body.split("\n")
        code_lines, view_lines = [], []
        for ln in lines:
            if re.match(r"^\s*VIEW\s*:\s*\S+", ln, re.IGNORECASE):
                view_lines.append(ln)
            else:
                code_lines.append(ln)
        code = "\n".join(code_lines).strip()
        for v in view_lines:
            views.append(re.split(r"VIEW\s*:\s*", v, maxsplit=1, flags=re.IGNORECASE)[1].strip())
        if code:
            py_blocks.append(code)
        elif not view_lines:
            prose_parts.append(body)
    prose_parts.append(text[last:])
    return py_blocks, views, "\n".join(prose_parts).strip()


def _parse_audit_bullets(text: str) -> List[CorrectionAuditItem]:
    """Parse the ===AUDIT=== block; strip labels, drop template echo + no-ops."""
    items: List[CorrectionAuditItem] = []
    m = re.search(r"===\s*AUDIT\s*===(.*?)===\s*END AUDIT\s*===", text, re.DOTALL)
    if not m:
        # tolerate a missing END marker
        m = re.search(r"===\s*AUDIT\s*===(.*)", text, re.DOTALL)
    if not m:
        return items
    body = m.group(1)
    for raw in re.findall(r"^\s*[-*]?\s*(.+)$", body, re.MULTILINE):
        line = raw.strip().strip("-*").strip()
        if not line or line.startswith("==="):
            continue
        # labelled form: original: X | corrected: Y | reason: Z | confidence: c
        parts = [p.strip() for p in line.split("|")]
        orig = corr = reason = conf = None
        for p in parts:
            low = p.lower()
            if low.startswith("original:"):
                orig = p.split(":", 1)[1].strip()
            elif low.startswith("corrected:"):
                corr = p.split(":", 1)[1].strip()
            elif low.startswith("reason:"):
                reason = p.split(":", 1)[1].strip()
            elif low.startswith("confidence:"):
                conf = p.split(":", 1)[1].strip().split()[0] if p.split(":", 1)[1].strip() else None
        if orig is None and corr is None:
            # unlabeled "X -> Y" fallback
            mm = re.match(r"^(.{1,60}?)\s*(?:->|→|=>)\s*(.{1,60})$", line)
            if mm:
                orig, corr = mm.group(1).strip(), mm.group(2).strip()
        if not orig or not corr:
            continue
        if orig.strip("()") == "(none)" or corr.strip("()") == "(none)":
            continue  # template echo
        if orig == corr:
            continue  # no-op
        items.append(CorrectionAuditItem(original=orig, corrected=corr, reason=reason, confidence=conf))
    return items


def _autoclose_truncated_json(s: str) -> str:
    """Deterministically close truncated JSON (EOF cut): closes open strings,
    brackets and braces in LIFO order. Last-resort repair."""
    stack: List[str] = []
    in_str = False
    esc = False
    for ch in s:
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
    out = s
    if in_str:
        out += '"'
    for closer in reversed(stack):
        out += closer
    return out


def _trim_to_last_complete_json(s: str) -> Optional[str]:
    """Cut a truncated JSON document back to the last fully-closed structural
    value, so _autoclose_truncated_json can finish it. Used when the output
    cap severed the JSON mid-element (e.g. a half-written entry inside the
    corrections array): the incomplete trailing element is dropped and every
    structure before it survives. String-aware — braces inside string values
    never count as closes."""
    stack: List[str] = []
    in_str = False
    esc = False
    last_close = -1
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
                last_close = i
    if last_close <= 0:
        return None
    return s[: last_close + 1]


def _escape_raw_newlines_in_json_strings(s: str) -> str:
    """Escape literal newlines/CRs/tabs INSIDE double-quoted JSON strings.
    VLMs love pretty-printed JSON with multiline string values — invalid JSON
    every parser rejects. Walks the text; outside strings everything is kept."""
    out: List[str] = []
    in_str = False
    esc = False
    for ch in s:
        if in_str:
            if esc:
                out.append(ch)
                esc = False
                continue
            if ch == "\\":
                out.append(ch)
                esc = True
                continue
            if ch == '"':
                in_str = False
                out.append(ch)
                continue
            if ch == "\n":
                out.append("\\n")
                continue
            if ch == "\r":
                out.append("\\r")
                continue
            if ch == "\t":
                out.append("\\t")
                continue
            out.append(ch)
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            continue
        out.append(ch)
    return "".join(out)


def _parse_extraction(raw: str) -> ExamPaperExtraction:
    """Progressive repair: marker-strip -> raw -> fence-strip -> clean ->
    autoclose -> trim-to-last-complete + autoclose, then validate.

    Self-sufficient: callers may pass a FULL reply (with the ===JSON=== fence
    or surrounding prose) or a bare JSON object — the ===JSON=== block is
    extracted here first, so no call site can bypass the fence contract
    (production hardening after 2026-10-30: a truncated ===JSON===-prefixed
    reply failed every candidate with the misleading 'expected value at
    line 1 column 1' because the fence prefix was never stripped)."""
    candidates: List[str] = []
    blob = _extract_json_block(raw)
    t = (blob or raw).strip()
    candidates.append(t)
    if t.startswith("```"):
        t2 = t.split("\n", 1)[1] if "\n" in t else t
        if t2.rstrip().endswith("```"):
            t2 = t2.rstrip()[:-3]
        candidates.append(t2.strip())
    # smart quotes / trailing commas
    cleaned = candidates[-1].replace("\u201c", '"').replace("\u201d", '"').replace("\u2018", "'").replace("\u2019", "'")
    cleaned = re.sub(r",(\s*[}\]])", r"\1", cleaned)
    candidates.append(cleaned)
    candidates.append(_escape_raw_newlines_in_json_strings(cleaned))
    candidates.append(_autoclose_truncated_json(cleaned))
    candidates.append(_autoclose_truncated_json(_escape_raw_newlines_in_json_strings(cleaned)))
    # Output-cap truncation repair: cut back to the last fully-closed value
    # and close the remaining open structure (drops an incomplete trailing
    # element, e.g. a corrections entry severed by the token cap).
    trimmed = _trim_to_last_complete_json(cleaned)
    if trimmed and trimmed != cleaned:
        candidates.append(_autoclose_truncated_json(trimmed))
        candidates.append(_autoclose_truncated_json(_escape_raw_newlines_in_json_strings(trimmed)))
    last_err: Exception | None = None
    for c in candidates:
        try:
            parsed = ExamPaperExtraction.model_validate_json(c)
            # Typography hygiene + quote/bbox consistency before anything downstream
            return _sanitize_verbatim_fields(parsed)
        except ValidationError as ve:
            last_err = ve
        except Exception as e:
            last_err = e
    raise GeminiExtractionError(f"Could not parse extraction JSON: {last_exception_str(last_err)}")


def last_exception_str(e: Exception | None) -> str:
    return str(e)[:400] if e else "unknown"


def _extract_json_block(text: str) -> Optional[str]:
    m = re.search(r"===\s*JSON\s*===(.*?)===\s*END JSON\s*===", text, re.DOTALL)
    if m:
        return m.group(1).strip()
    m = re.search(r"===\s*JSON\s*===(.*)", text, re.DOTALL)
    if m:
        return m.group(1).strip()
    # fallback: biggest {...} blob
    m = re.search(r"\{.*\}", text, re.DOTALL)
    return m.group(0) if m else None


def _verbatim_from_sections(structured: ExamPaperExtraction) -> str:
    lines: List[str] = []
    if structured.header.institution_name_verbatim:
        lines.append(f"ادارو: {structured.header.institution_name_verbatim}")
    for sec in structured.sections:
        lines.append(f"[{sec.section_title}]")
        for item in sec.items:
            if item.question_text_verbatim:
                lines.append(f"{item.question_number or 'سوال'}: {item.question_text_verbatim}")
            for opt in item.options:
                if opt:
                    lines.append(str(opt))
            if item.translation_verbatim:
                lines.append(item.translation_verbatim)
            if item.student_answer_verbatim:
                lines.append(f"جواب: {item.student_answer_verbatim}")
    return "\n".join(lines)


_VALID_UNC_REASONS = {
    "blurry", "low_contrast", "damaged", "occluded",
    "stamp_overlap", "handwriting", "ambiguous", "guessed",
}


def _norm_ws(s: Any) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip()


def _uncertainty_corpus(structured: ExamPaperExtraction) -> str:
    """Every verbatim field the doc view can render — quotes must exist here."""
    parts: List[Any] = [
        structured.header.institution_name_verbatim,
        structured.examiner_remarks,
        structured.page_level_notes,
    ]
    for sec in structured.sections:
        parts.append(sec.section_title)
        parts.append(sec.section_instructions)
        for it in sec.items:
            parts += [it.question_text_verbatim, it.student_answer_verbatim, it.translation_verbatim]
            parts += list(it.options or [])
    for t in structured.tables:
        if t.table_title:
            parts.append(t.table_title)
        for row in t.rows:
            parts += [c.text_verbatim for c in row]
    return _norm_ws(" ".join(str(p) for p in parts if p))


def _repair_bbox(vals: List[float], img_w: Optional[int] = None, img_h: Optional[int] = None) -> Optional[List[float]]:
    """Normalize + repair one model-emitted bbox to the app convention
    [ymin, xmin, ymax, xmax] in permille (0-1000).

    Vision models routinely misplace boxes in three ways, all handled here:
      1. 0-1 fractions instead of 0-1000 permille   (all values <= 1)
      2. pixel coords of the model image            (any value > 1000)
      3. swapped axes: [xmin,ymin,xmax,ymax] instead of [ymin,xmin,...]
    Axis order is repaired with the HORIZONTAL-TEXT rule: a word box is wider
    than tall, so of the two readings we keep the one where width >= height
    (ties keep the documented order). Boxes that are degenerate or cover an
    implausible share of the page for a word/short phrase (outside 0.02%-25%)
    return None — no box is better than a wrong box."""
    try:
        v = [float(x) for x in vals]
    except (TypeError, ValueError):
        return None
    if len(v) != 4 or any(math.isnan(x) or math.isinf(x) for x in v):
        return None
    if all(0.0 <= x <= 1.0 for x in v) and min(v) < 1.0:
        v = [x * 1000.0 for x in v]
    mx = max(v)
    if mx > 1000.0:
        if img_w and img_h:
            sy, sx = 1000.0 / float(img_h), 1000.0 / float(img_w)
            cand_doc = [v[0] * sy, v[1] * sx, v[2] * sy, v[3] * sx]  # [ymin,xmin,ymax,xmax]
            cand_swap = [v[0] * sx, v[1] * sy, v[2] * sx, v[3] * sy]
            w_doc, h_doc = cand_doc[3] - cand_doc[1], cand_doc[2] - cand_doc[0]
            w_swp, h_swp = cand_swap[3] - cand_swap[1], cand_swap[2] - cand_swap[0]
            v = cand_doc if w_doc >= h_doc or w_swp < h_swp else cand_swap
        else:
            v = [x * 1000.0 / mx for x in v]
    a, b, c, d = (max(0.0, min(1000.0, x)) for x in v)
    lo1, hi1 = min(a, c), max(a, c)
    lo2, hi2 = min(b, d), max(b, d)
    w_doc, h_doc = hi2 - lo2, hi1 - lo1  # documented reading: y=(lo1,hi1) x=(lo2,hi2)
    if w_doc >= h_doc:
        ymin, xmin, ymax, xmax = lo1, lo2, hi1, hi2
    else:
        ymin, xmin, ymax, xmax = lo2, lo1, hi2, hi1
    w, h = xmax - xmin, ymax - ymin
    area = (w * h) / 1e6
    if w <= 0 or h <= 0 or area < 0.0002 or area > 0.25:
        return None
    return [round(ymin, 1), round(xmin, 1), round(ymax, 1), round(xmax, 1)]


# ---------------------------------------------------------------------------
# TYPOGRAPHY HYGIENE (user mandate: "remove unnecessary symbols and white
# spacing") — conservative cleanup applied to every verbatim text field right
# after parsing, BEFORE storage/exports. Never rewords or drops content:
# only spacing, punctuation runs, decoration and blank-length normalization.
# ---------------------------------------------------------------------------
_NBSP_CHARS = {"\u00a0", "\u2007", "\u202f", "\u200b"}
_LEADING_BULLET_RE = re.compile(r"^(\s*)[*•◦▪○●►»·‣]+\s+")
_STARS_RE = re.compile(r"\*+")
_BLANK_RUN_RE = re.compile(r"(?:_\s*){3,}")
_MULTI_PUNCT_RE = re.compile(r"([۔،؛!?؟])\1+")
_MULTI_DOT_RE = re.compile(r"\.{4,}")
_SPACE_BEFORE_PUNCT_RE = re.compile(r" +([،؛۔.!؟:;?])")
_MULTI_SPACE_RE = re.compile(r"[ \t\f\v]+")


def _sanitize_verbatim_text(s: Optional[str]) -> Optional[str]:
    """Whitespace/punctuation hygiene for one verbatim string. Keeps Sindhi
    orthography intact (ZWNJ, diacritics, Arabic punctuation) — only removes
    noise the model tends to add: double spaces, space before punctuation,
    repeated punctuation runs, decorative bullets, markdown stars, ragged
    underscore blanks."""
    if not isinstance(s, str) or not s:
        return s
    for ch in _NBSP_CHARS:
        s = s.replace(ch, " ")
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    # markdown emphasis leakage: **text** -> text
    s = _STARS_RE.sub("", s)
    # ragged blank lines "_ _ _ _" / "________" -> one tidy blank (keep the
    # separator space that followed the run — "حو ____ آهي" must stay spaced)
    def _blank_repl(m: "re.Match[str]") -> str:
        return "______ " if m.group(0)[-1].isspace() else "______"

    s = _BLANK_RUN_RE.sub(_blank_repl, s)
    # decorative bullets at line starts (keep real content like "(الف)")
    lines = s.split("\n")
    lines = [_LEADING_BULLET_RE.sub(r"\1", ln) for ln in lines]
    s = "\n".join(lines)
    # punctuation runs and spacing:  "۔۔" -> "۔"   " ..." -> "..."   " ." -> "."
    s = _MULTI_PUNCT_RE.sub(r"\1", s)
    s = _MULTI_DOT_RE.sub("...", s)
    s = _SPACE_BEFORE_PUNCT_RE.sub(r"\1", s)
    # collapse horizontal whitespace, trim line edges, squash 3+ newlines
    s = "\n".join(_MULTI_SPACE_RE.sub(" ", ln).strip() for ln in s.split("\n"))
    s = re.sub(r"\n{3,}", "\n\n", s).strip()
    return s


def _clean_str_field(v: Optional[str]) -> Optional[str]:
    if not isinstance(v, str) or not v:
        return v
    return _sanitize_verbatim_text(v) or v


def _sanitize_verbatim_fields(ex: ExamPaperExtraction) -> ExamPaperExtraction:
    """Apply _sanitize_verbatim_text to every transcribed text field (header,
    sections, items, options, translations, tables, notes) AND to the
    uncertainty quotes/alternatives — quotes must stay copy-paste identical
    to the (now cleaned) corpus they point into."""
    h = ex.header
    for f in (
        "institution_name_verbatim",
        "institution_name_normalized",
        "exam_title",
        "class_or_grade",
        "subject_name",
        "date_or_session",
    ):
        setattr(h, f, _clean_str_field(getattr(h, f, None)))
    ex.examiner_remarks = _clean_str_field(ex.examiner_remarks)
    ex.page_level_notes = _clean_str_field(ex.page_level_notes)
    for sec in ex.sections or []:
        if sec.section_title:
            sec.section_title = _sanitize_verbatim_text(sec.section_title) or sec.section_title
        sec.section_instructions = _clean_str_field(sec.section_instructions)
        for it in sec.items or []:
            it.question_number = _clean_str_field(it.question_number)
            it.question_text_verbatim = _clean_str_field(it.question_text_verbatim)
            it.translation_verbatim = _clean_str_field(it.translation_verbatim)
            it.student_answer_verbatim = _clean_str_field(it.student_answer_verbatim)
            it.student_answer_normalized = _clean_str_field(it.student_answer_normalized)
            it.evidence_note = _clean_str_field(it.evidence_note)
            it.flag_reason = _clean_str_field(it.flag_reason)
            cleaned_opts = []
            for o in it.options or []:
                co = _clean_str_field(o)
                if co:
                    cleaned_opts.append(co)
            it.options = cleaned_opts
            for ar in it.alternative_readings or []:
                ar.reading = _clean_str_field(ar.reading) or ar.reading
    for tbl in ex.tables or []:
        tbl.table_title = _clean_str_field(tbl.table_title)
        tbl.headers = [c for c in (_clean_str_field(hh) for hh in tbl.headers or []) if c]
        for row in tbl.rows or []:
            for cell in row:
                cell.text_verbatim = _sanitize_verbatim_text(cell.text_verbatim) or cell.text_verbatim
    for u in ex.uncertainties or []:
        u.quote = _sanitize_verbatim_text(u.quote or "") or u.quote
        u.alternatives = [c for c in (_sanitize_verbatim_text(a) for a in u.alternatives or []) if c]
    return ex


def _sanitize_uncertainties(
    structured: ExamPaperExtraction,
    image_size: Optional[Tuple[int, int]] = None,
) -> List[Dict[str, Any]]:
    """Validate the model's uncertainty flags before they reach the UI: the
    quote must exist (whitespace-normalized) inside the transcribed corpus,
    bbox normalized/repaired via _repair_bbox (permille, axis order, sanity),
    confidence bounded, duplicates dropped, stable ids assigned. Invalid
    entries are discarded — a highlight is only ever rendered when the app
    can locate the exact text and place a plausible box."""
    corpus = _uncertainty_corpus(structured)
    out: List[Dict[str, Any]] = []
    seen: set = set()
    img_w = image_size[0] if image_size else None
    img_h = image_size[1] if image_size else None
    for u in (structured.uncertainties or []):
        q = _norm_ws(getattr(u, "quote", ""))
        if not q or q not in corpus:
            continue
        key = (q, tuple(getattr(u, "bbox", None) or []))
        if key in seen:
            continue
        seen.add(key)
        bbox = _repair_bbox(u.bbox or [], img_w=img_w, img_h=img_h)
        try:
            conf = round(max(0.0, min(1.0, float(u.confidence))), 2) if u.confidence is not None else None
        except (TypeError, ValueError):
            conf = None
        reason = _norm_ws(getattr(u, "reason", "")).lower()[:40] or "unclear"
        if reason not in _VALID_UNC_REASONS:
            reason = "unclear"
        alts = [_norm_ws(a)[:60] for a in (getattr(u, "alternatives", None) or []) if _norm_ws(a)][:5]
        out.append({
            "id": f"u{len(out) + 1}",
            "quote": q,
            "bbox": bbox,
            "confidence": conf,
            "reason": reason,
            "alternatives": alts,
        })
    return out


# ---------------------------------------------------------------------------
# AI AUDIT ROUND (user mandate: "the AI must run an audit round to find its
# own mistakes — nothing is perfect; even the most powerful model errs").
# After the first-pass extraction, ONE focused second call re-reads the same
# page image with the extraction JSON in context and hunts for its own
# mistakes: wrong readings, missing lines, phantom items — and RE-GROUNDS
# every uncertainty bbox (the fix for misplaced highlights: boxes emitted
# during a full-page transcription are unreliable; boxes emitted by a
# dedicated locate-this-quote pass are far tighter).
# ---------------------------------------------------------------------------
_AUDIT_BLOCK_RE = re.compile(r"===AUDIT2===(.*?)===END AUDIT2===", re.DOTALL)


def _parse_audit_round_json(text: str) -> Optional[Dict[str, Any]]:
    """Extract the ===AUDIT2=== JSON object; fall back to the largest
    balanced {...} in the reply (the block markers are best-effort)."""
    if not text:
        return None
    m = _AUDIT_BLOCK_RE.search(text)
    candidates: List[str] = []
    if m:
        candidates.append(m.group(1).strip())
    # fallback: first balanced JSON object anywhere in the reply
    start = text.find("{")
    while start != -1 and len(candidates) < 4:
        depth = 0
        in_str = False
        esc = False
        for i in range(start, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    candidates.append(text[start : i + 1])
                    break
        start = text.find("{", start + 1)
    for cand in candidates:
        cand = cand.strip()
        if cand.startswith("```"):
            cand = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", cand).strip()
        try:
            obj = json.loads(cand)
            if isinstance(obj, dict):
                return obj
        except Exception:
            continue
    return None


_META_FINDING_RE = re.compile(
    r"^\s*(read|check|make sure|be sure|remember|ensure|verify\b|pay attention|"
    r"double-?check|cross-?check|question yourself|fix|extract|follow|avoid|"
    r"do not|don'?t|please|try to|consider|note that|keep in mind|always|never|"
    r"should|must|need(s)? to|to improve|next time|future runs|i will|i'?ll|"
    r"let me|as an ai)\b",
    re.IGNORECASE,
)


def _is_meta_finding(text: str) -> bool:
    """True when an audit 'finding'/'reason' is advice or instruction echo
    instead of a concrete fact about the page (storm: the audit model
    regurgitated its own directive — 'read the image… question yourself' —
    into findings[] on every page). Imperative-style text that also carries a
    concrete anchor (digit / RTL glyph / quoted span) is KEPT: it names real
    page content."""
    t = (text or "").strip()
    if not t:
        return True
    if _META_FINDING_RE.search(t):
        return not re.search(r"[0-9\u0600-\u06FF«»\"']", t)
    return False


def apply_audit_round(
    structured: ExamPaperExtraction,
    audit: Dict[str, Any],
    image_size: Optional[Tuple[int, int]] = None,
) -> Tuple[ExamPaperExtraction, Dict[str, Any]]:
    """Apply one parsed audit-round result to a finished first-pass extraction.

    Order of authority (later wins): grounded boxes patch the CURRENT
    uncertainties; revised_json (validated + re-sanitized) replaces the whole
    extraction, then grounded boxes are re-applied on top of the revised list.
    Corrections are merged into structured.corrections (deduped). Returns
    (structured, audit_summary) — the summary is stored as
    structured.audit_round and rendered in the review workspace.
    """
    img_w = image_size[0] if image_size else None
    img_h = image_size[1] if image_size else None
    grounded = audit.get("grounded") or []
    # findings pass a meta filter: the audit model sometimes answers the
    # directive instead of the page ("read the image and successfully
    # extract… question yourself") — advice is not a finding.
    findings = []
    for f in (audit.get("findings") or []):
        f = str(f).strip()
        if not f or _is_meta_finding(f):
            continue
        findings.append(f[:200])
    findings = findings[:8]
    new_corrections = []
    for c in (audit.get("corrections") or []):
        if not isinstance(c, dict):
            continue
        orig = _norm_ws(str(c.get("original") or ""))[:120]
        corr = _norm_ws(str(c.get("corrected") or ""))[:400]
        if not orig or not corr or orig == "(none)":
            continue
        reason = _norm_ws(str(c.get("reason") or ""))[:200]
        if reason and _is_meta_finding(reason):
            reason = None  # advice echo — drop the reason, keep the correction
        new_corrections.append({
            "original": orig,
            "corrected": corr,
            "reason": reason or None,
            "confidence": str(c.get("confidence") or "medium")[:12],
        })

    def _apply_grounded(ext: ExamPaperExtraction) -> int:
        """Patch bbox on matching uncertainties; returns count grounded."""
        by_quote = {}
        for u in (ext.uncertainties or []):
            by_quote.setdefault(_norm_ws(getattr(u, "quote", "") or ""), u)
        n = 0
        for g in grounded:
            if not isinstance(g, dict):
                continue
            q = _norm_ws(str(g.get("quote") or ""))
            if not q:
                continue
            u = by_quote.get(q)
            if u is None:
                continue
            box = _repair_bbox(list(g.get("bbox") or []), img_w=img_w, img_h=img_h)
            # A failed re-grounding invalidates the old box (no box is better
            # than a wrong box) — the quote/confidence stay for doc marks.
            u.bbox = box
            if box is not None:
                n += 1
        return n

    boxes_grounded = _apply_grounded(structured)

    revised = False
    revised_json = audit.get("revised_json")
    if audit.get("revised_needed") and isinstance(revised_json, dict):
        try:
            candidate = ExamPaperExtraction.model_validate(revised_json)
            candidate = _sanitize_verbatim_fields(candidate)
            unc = _sanitize_uncertainties(candidate, image_size=image_size)
            if unc:
                sd = candidate.model_dump()
                sd["uncertainties"] = unc
                candidate = ExamPaperExtraction.model_validate(sd)
            # keep the audit's grounded boxes on top of the revised list too
            boxes_grounded += _apply_grounded(candidate)
            structured = candidate
            revised = True
        except Exception:
            revised = False

    # Merge corrections (dedupe by (original, corrected)); never lose the
    # first-pass ===AUDIT=== corrections already inside structured.corrections.
    existing = list(structured.corrections or [])
    seen_pairs = {(str(c.get("original") or ""), str(c.get("corrected") or "")) for c in existing if isinstance(c, dict)}
    merged = list(existing)
    for c in new_corrections:
        pair = (c["original"], c["corrected"])
        if pair in seen_pairs:
            continue
        seen_pairs.add(pair)
        merged.append(c)

    audit_summary = {
        "findings": findings,
        "applied_corrections": len(new_corrections),
        "boxes_grounded": boxes_grounded,
        "revised": revised,
    }

    try:
        sd = structured.model_dump()
        sd["corrections"] = merged
        sd["audit_round"] = audit_summary
        structured = ExamPaperExtraction.model_validate(sd)
    except Exception:
        pass
    return structured, audit_summary


def rebuild_payload_after_audit(
    payload: "ExtractionResultPayload",
    audited: ExamPaperExtraction,
) -> "ExtractionResultPayload":
    """Return a copy of `payload` whose extraction/verbatim layers are the
    AUDITED versions (used by the batch worker after a successful audit)."""
    return payload.model_copy(update={
        "extraction": audited,
        "verbatim_transcription": _verbatim_from_sections(audited),
    })


class GeminiDocumentProvider:
    # Verified model roster (researched against ai.google.dev/gemini-api/docs/models).
    # THE QUOTA-PAGE TRUTH (2026-12): engines ABSENT from the teacher's AI-
    # Studio quota page (3.7-flash, 3.8-flash, 3.5-flash) carry ZERO free-tier
    # allocation — on EVERY Google project, EVERY account, EVERY key — so any
    # call to them answers an instant limit-0 429. They stay listed for
    # honesty, but marked dead; the chains never route to them again.
    # There is NO bare gemini-3.1-flash text model on the official roster — the
    # 3.1 Flash tier ships as gemini-3.1-flash-lite (other 3.1 variants are
    # -image/-tts/-live, none of them general-purpose text engines). 2.5 models
    # accept thinking_budget only (no thinking_level); handled per-request below.
    MODEL_REGISTRY: Dict[str, Dict[str, str]] = {
        # THE GEMINI 4 FAMILY (#96, probed on the REAL wire from PROD
        # 2026-11-26): hydrogen PASSED (ok, 27.8s — proven, teacher-
        # selectable); carbon/neon/argon answered 429 quota-exhausted on
        # every pool key (alive but capacity-capped — provider-listed only,
        # they graduate per the ledger when a fresh probe passes).
        "gemini-4-carbon": {"label": "Gemini 4 Carbon", "status": "preview", "note": "Zero free-tier allocation (quota page 2026-12) — instant 429 on every project"},
        "gemini-4-neon": {"label": "Gemini 4 Neon", "status": "preview", "note": "Zero free-tier allocation (quota page 2026-12) — instant 429 on every project"},
        "gemini-4-hydrogen": {"label": "Gemini 4 Hydrogen", "status": "stable", "note": "FUNDED: 5 RPM / 250K TPM / 20 RPD (quota page 2026-12) — proven on prod 2026-11-26"},
        "gemini-4-argon": {"label": "Gemini 4 Argon", "status": "preview", "note": "Zero free-tier allocation (quota page 2026-12) — instant 429 on every project"},
        "gemini-3.8-flash": {"label": "Gemini 3.8 Flash", "status": "retired", "note": "ABSENT from the quota page — zero free-tier allocation, instant 429 on every project (2026-12)"},
        "gemini-3.7-flash": {"label": "Gemini 3.7 Flash", "status": "retired", "note": "ABSENT from the quota page — zero free-tier allocation, instant 429 on every project (2026-12)"},
        "gemini-3.6-flash": {"label": "Gemini 3.6 Flash", "status": "stable", "note": "FUNDED: 5 RPM / 250K TPM / 20 RPD (quota page 2026-12)"},
        "gemini-3.5-flash": {"label": "Gemini 3.5 Flash", "status": "retired", "note": "ABSENT from the quota page — zero free-tier allocation, instant 429 on every project (2026-12)"},
        "gemini-3.5-flash-lite": {"label": "Gemini 3.5 Flash-Lite", "status": "stable", "note": "THE FUNDED WORKHORSE: 15 RPM / 250K TPM / 500 RPD (quota page 2026-12)"},
        "gemini-3.1-flash-lite": {"label": "Gemini 3.1 Flash-Lite", "status": "stable", "note": "3.1 Flash tier (no bare 3.1-flash exists)"},
        # THE DEAD PRO (#96 probe, 2026-11-25): 404 NOT_FOUND on this key
        # pool — it is NOT selectable anywhere (resolvers reject it).
        "gemini-3.1-pro-preview": {"label": "Gemini 3.1 Pro (preview)", "status": "retired", "note": "404 NOT_FOUND at Google on this pool — engine probe 2026-11-25; the Gemini 4 family is the upgrade path"},
        "gemini-2.5-flash": {"label": "Gemini 2.5 Flash", "status": "retired", "note": "404 NOT_FOUND at Google (retired upstream) — engine probe 2026-10-30; pick a 3.x engine"},
        "gemini-2.5-flash-lite": {"label": "Gemini 2.5 Flash-Lite", "status": "stable", "note": "Legacy lite — thinking via budget"},
        "gemini-2.5-pro": {"label": "Gemini 2.5 Pro", "status": "retired", "note": "404 NOT_FOUND at Google (retired upstream) — engine probe 2026-10-30; pick a 3.x engine"},
    }
    ALLOWED_MODELS = tuple(MODEL_REGISTRY.keys())
    # Engines the quota page proves carry ZERO free-tier allocation — they
    # answer an instant limit-0 429 on EVERY Google project/account/key.
    # Routing to them is routing to a guaranteed failure; the stale-env
    # guard below refuses them as the deployment default.
    ZERO_ALLOCATION_MODELS = (
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-3.5-flash",
    )
    # The deployment fallback default: the quota page's ONLY engine with real
    # headroom (15 RPM / 250K TPM / 500 RPD). The old default (gemini-3.7-
    # flash) was the rebuild bug: an engine with zero allocation answered an
    # instant 429 on every ride, on every project, and the teacher read it
    # as "rotating keys/accounts never helps".
    DEFAULT_MODEL_ID = "gemini-3.5-flash-lite"
    ALLOWED_THINKING_LEVELS = ("low", "medium", "high")
    # 2.5-generation models speak thinking_budget, not thinking_level.
    THINKING_BUDGET_MAP = {"low": 512, "medium": 2048, "high": 12288}

    def __init__(
        self,
        api_key: Optional[str] = None,
        model_override: Optional[str] = None,
        thinking_override: Optional[str] = None,
        language: str = "sindhi",
        mode: Optional[str] = None,
    ):
        # Key pool: GEMINI_API_KEYS (comma-separated) rotates on transient
        # capacity errors (503/429 are frequently per-project velocity limits);
        # falls back to GEMINI_API_KEY.
        pool = [k.strip() for k in (getattr(settings, "GEMINI_API_KEYS", "") or "").split(",") if k.strip()]
        if not pool:
            pool = [settings.GEMINI_API_KEY] if settings.GEMINI_API_KEY else []
        # BYOK: an explicit api_key IS the whole pool — the teacher's own
        # quota, zero rotation onto the platform keys.
        if api_key:
            pool = [api_key]
        self.key_pool = pool
        self.api_key = api_key or (pool[0] if pool else "")
        # Model / thinking selection: request-level override wins when it is a
        # known value; otherwise the deployed engine default applies.
        requested_model = (model_override or "").strip().lower()
        # Deployment default must itself be a whitelisted, FUNDED model — a
        # stale env value (e.g. a retired model id) falls back to the registry
        # default, and a ZERO-ALLOCATION engine (3.7/3.8/3.5-flash — absent
        # from the quota page, instant 429 on every project) is refused even
        # when the env names it explicitly: routing to it is routing to a
        # guaranteed failure, and the stale-env value can't hide either way.
        # AI-routing honesty: the silent reroute is LOGGED so a stale or
        # mistyped GEMINI_MODEL env value can't hide (health reports it too).
        if settings.GEMINI_MODEL in self.ALLOWED_MODELS:
            if settings.GEMINI_MODEL in self.ZERO_ALLOCATION_MODELS:
                default_model = self.DEFAULT_MODEL_ID
                logger.warning(
                    "GEMINI_MODEL '%s' carries ZERO free-tier allocation "
                    "(absent from the quota page — instant 429 on every "
                    "project); routing fell back to '%s'. Fix the deployment env.",
                    settings.GEMINI_MODEL,
                    default_model,
                )
            else:
                default_model = settings.GEMINI_MODEL
        else:
            default_model = self.DEFAULT_MODEL_ID
            logger.warning(
                "GEMINI_MODEL '%s' is not a known engine — model routing fell "
                "back to '%s'. Fix the deployment env.",
                settings.GEMINI_MODEL,
                default_model,
            )
        if requested_model in self.ZERO_ALLOCATION_MODELS:
            logger.warning(
                "Requested model '%s' carries ZERO free-tier allocation "
                "(instant 429 on every project) — riding '%s' instead.",
                requested_model,
                default_model,
            )
            requested_model = ""
        self.model_id = requested_model if requested_model in self.ALLOWED_MODELS else default_model
        requested_thinking = (thinking_override or "").strip().lower()
        self.thinking_level = requested_thinking if requested_thinking in self.ALLOWED_THINKING_LEVELS else settings.GEMINI_THINKING_LEVEL
        if self.thinking_level not in self.ALLOWED_THINKING_LEVELS:
            self.thinking_level = "medium"
        self.model_selected = bool(requested_model in self.ALLOWED_MODELS)
        self.thinking_selected = bool(requested_thinking in self.ALLOWED_THINKING_LEVELS)

        # HYPER-THINK MODE: excessive integral reasoning + more python tool
        # calls + deep audit + python certainty scoring. It ESCALATES the
        # thinking level to "high" no matter what was configured — the mode
        # is defined by maximum deliberation (user mandate).
        m = (mode or "").strip().lower()
        self.mode = "hyper" if m in ("hyper", "hyper_think", "hyperthink") else "standard"
        self.hyper_thinking_escalated = False
        if self.mode == "hyper" and self.thinking_level != "high":
            self.thinking_level = "high"
            self.hyper_thinking_escalated = True
        self.tool_budget = _HYPER_TOOL_BUDGET if self.mode == "hyper" else _STANDARD_TOOL_BUDGET

        self.enable_code_execution = settings.GEMINI_ENABLE_CODE_EXECUTION
        self.media_resolution = getattr(settings, "GEMINI_MEDIA_RESOLUTION", "high")
        self.language = language if language in _ORTHOGUARDS else "sindhi"
        self.orthography_guard = _ORTHOGUARDS[self.language]

    # ------------------------------------------------------------------
    # events helper
    # ------------------------------------------------------------------
    def _emit(self, job_id: Optional[str], type: str, **fields: Any) -> None:
        if job_id:
            ocr_stream.emit(job_id, type, **fields)

    def _start_ttft_heartbeat(self, job_id: Optional[str], label: str) -> Optional[threading.Event]:
        """Liveness watchdog for the SILENT window before the model's first
        output chunk.

        Between 'request sent' and the first thought summary, Google is doing
        upload + scheduling + image preprocessing + thinking — routinely
        30-90s on heavy pages, and the console looked frozen (user report:
        'first thinking blocks appear after very long'). A daemon thread
        ticks one self-replacing status event (same stage => the console
        merges it in place) until the caller signals the first chunk."""
        if not job_id:
            return None
        stop = threading.Event()
        t0 = time.time()

        def _tick() -> None:
            n = 0
            while not stop.wait(4.0 if n == 0 else 8.0):
                n += 1
                self._emit(
                    job_id,
                    "status",
                    stage="engine",
                    heartbeat=True,
                    message=f"{label} · {int(time.time() - t0)}s elapsed",
                )

        threading.Thread(target=_tick, daemon=True).start()
        return stop

    # ------------------------------------------------------------------
    # public entry
    # ------------------------------------------------------------------
    def extract_document(
        self,
        image_path: str,
        system_instruction: str,
        institutional_context: Optional[List[str]] = None,
        max_retries: int = 3,
        job_id: Optional[str] = None,
        deadline: Optional[float] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
        page_quality: Optional[Dict[str, Any]] = None,
        thinking_level_override: Optional[str] = None,
    ) -> ExtractionResultPayload:
        """`deadline`: absolute time.time() after which the engine MUST stop
        gracefully (serverless job budget). Checked before every network
        dispatch; exceeding it raises EngineDeadlineExceeded so the job ends
        honestly instead of being hard-killed mid-flight.

        `cancel_check`: user-cancellation poller (console Cancel button).
        Called at every network dispatch, inside the streaming chunk loop,
        before the local fallback, and between backoff sleep slices; when it
        returns True the run raises BatchCancelled IMMEDIATELY — no further
        request is sent — so the user can change the model and retry
        manually.

        `page_quality`: the PYTHON page-quality report (app/services/
        certainty.py) measured on this exact image — its briefing is injected
        into the task prompt so the model knows where to distrust fluency and
        where to spend crops.

        `thinking_level_override`: per-page routed thinking level (the
        small-AI quality router in batches.py). Only lowers/raises the
        transcription pass; the audit pass gets the same override so a fast
        page reads fast end to end."""
        started = time.time()

        if not os.path.exists(image_path):
            raise FileNotFoundError(f"Image not found at path: {image_path}")

        memory_section = ""
        if institutional_context:
            memory_section = (
                "\n\n### APPROVED INSTITUTIONAL CONTEXT & ALIASES (Use as evidence aid):\n"
                + "\n".join(f"- {ctx}" for ctx in institutional_context)
            )

        # TASK-PROMPT DIRECTIVE (user-mandated): prefer tool calls, but never
        # excessive. Lives in the per-request task prompt on purpose — NOT the
        # system prompt — so it sits right next to the image on every call.
        # HYPER-THINK MODE swaps this for the exhaustive directive (RAISED
        # python tool budget + mandatory crop verification round).
        # SCHEMA MODE: the output is decoded against a strict JSON schema, and
        # schema decoding is incompatible with the code-execution tool (see
        # _JSON_SCHEMA_DESCRIPTION note) — pass 1 runs TOOL-FREE and the
        # deterministic zoom re-read covers the lost model-chosen crops.
        schema_mode = bool(getattr(settings, "GEMINI_RESPONSE_SCHEMA", True))
        speed_directive = (
            "EXECUTION DIRECTIVE — TOOLS PREFERRED, NEVER EXCESSIVE (NON-NEGOTIABLE): whenever any word, digit, "
            "dot pattern or header line is not clearly legible at full resolution, USE your code-execution tool: "
            "ONE batched script producing ALL needed crops in a single round, view them, answer with evidence — "
            "a blind fluent guess is NOT acceptable when a crop would settle the reading. Never excessive: do "
            "not crop what is already legible, never re-crop a seen region, no exploratory scripts, no "
            "verification passes after transcription, and never exceed 2 code rounds / 6 crops total (the "
            "application tool budget). One well-planned batched round is the expected shape; deliver the "
            "complete answer right after viewing your crops."
        )
        schema_directive = (
            "SCHEMA MODE (NON-NEGOTIABLE): your reply is machine-decoded against a strict JSON schema — emit ONLY the "
            "JSON object, nothing else. No ===JSON=== fences, no ===END JSON===, no ===AUDIT=== block, no prose sections, "
            "no markdown. When a word is not clearly legible: transcribe your best evidence-based reading, score its "
            "confidence honestly and add it to uncertainties[] — a deterministic zoom pass re-reads flagged regions at "
            "high resolution automatically, so a blind fluent guess is still NOT acceptable."
        )
        if schema_mode:
            tool_directive = schema_directive
        else:
            tool_directive = _HYPER_TOOL_DIRECTIVE if self.mode == "hyper" else speed_directive

        # OUTPUT ECONOMY (user mandate: the article came back incomplete and
        # token-hungry): the previous contract made the model write the whole
        # page TWICE (a prose FINAL TRANSCRIPTION + the same text inside the
        # JSON) plus a markdown uncertainty table — with the JSON emitted
        # LAST, so the output cap severed the JSON tail and pages ended up
        # incomplete. New contract: JSON first, no duplicated prose.
        # In SCHEMA MODE this whole contract is replaced by the schema
        # directive above (pure JSON output has no === blocks at all).
        output_economy = (
            "OUTPUT ECONOMY (hard — the output is capped and a severed tail loses DATA): emit the ===JSON=== "
            "block FIRST, before any prose. The JSON IS the transcription — NEVER re-emit the article text "
            "outside it. No ###FINAL TRANSCRIPTION section, no markdown uncertainty table (uncertainties[] "
            "inside the JSON carries them). After ===END JSON===, emit the ===AUDIT=== block, then AT MOST two "
            "lines of ###VISUAL ANALYSIS. Nothing else — every duplicated line is budget stolen from the JSON "
            "tail, and an incomplete JSON is a failed page."
        )
        if schema_mode:
            output_economy = ""

        # PYTHON PAGE-QUALITY REPORT (deterministic tooling output — evidence,
        # not guesswork): measured on the exact bytes being sent, injected so
        # the model knows where to distrust fluency before it starts.
        quality_block = ""
        if isinstance(page_quality, dict) and page_quality.get("briefing"):
            quality_block = "\n\n" + str(page_quality["briefing"])
            self._emit(
                job_id,
                "status",
                stage="quality",
                message=f"Python page-quality report — {page_quality.get('summary', 'measured')}",
            )

        # HYPER-THINK announcement + surity contract.
        if self.mode == "hyper":
            self._emit(
                job_id,
                "status",
                stage="engine",
                message=(
                    "⚡ HYPER-THINK MODE engaged — integral reasoning ON (thinking=high), python tool "
                    f"budget RAISED to {self.tool_budget[0]} code rounds / {self.tool_budget[1]} crops, "
                    "mandatory crop-verification round, deep-thinking audit, python certainty scoring"
                ),
            )
        surity_block = ("\n\n" + _SURITY_DIRECTIVE) if self.mode == "hyper" else ""

        task_prompt = (
            tool_directive
            + ("\n\n" + output_economy if output_economy else "")
            + quality_block
            + "\n\nPAGE TASK: Analyze this handwritten " + _LANGUAGE_LABELS.get(self.language, "Sindhi") + " exam paper photograph with high fidelity, PRESERVING the page's own line order. "
            "The app builds clean BLANK question papers — transcribe the QUESTION LAYER ONLY: page sections, question numbers, instructions, option lines, "
            "printed translation lines (اردو: ... → translation_verbatim), tabular marks/rubrics. Do NOT transcribe student answers, "
            "solved/correct-answer boxes, teacher corrections, examiner marginal notes, or awarded marks — those stay null even when visible. "
            "Do not fabricate text or force math consistency if the paper is unclear."
            + surity_block
            + "\n\n" + _UNCERTAINTY_DIRECTIVE
            + f"{memory_section}"
            + _JSON_SCHEMA_DESCRIPTION
        )
        mode_note = (
            "schema-constrained decoding: ON (tool-free pass)" if schema_mode
            else ("hyper-think directive: integral reasoning + raised python tool budget" if self.mode == "hyper" else "prefer-tools-never-excessive directive: ON")
        )
        self._emit(job_id, "status", stage="prompt", message=f"Master prompt loaded ({len(system_instruction)} chars) + task instructions ({mode_note})")

        routed_note = f" (routed thinking={thinking_level_override})" if thinking_level_override else ""
        if self.api_key:
            self._emit(job_id, "status", stage="engine", message=f"Gemini {self.model_id} (thinking={thinking_level_override or self.thinking_level}{routed_note}, code_execution={self.enable_code_execution and not schema_mode})")
            # THE VISIBLE RETRY (user mandate, 2026-11-15) + THE ENGINE CHAIN
            # (#58): every odd status code is announced on the stream and the
            # SAME dispatch retries — bounded (3 attempts), announced every
            # time, never silent. A retryable failure now HOPS ENGINES (the
            # next chain model rides the next attempt — the hop is in the
            # announcement), so a model down at capacity never kills a page
            # while healthy engines sit idle. Hard truths (400/401/403/404/
            # 413/422) end the attempt on the first hit.
            last_exc: Optional[BaseException] = None
            # THE ENGINE CHAIN (per attempt): attempt 1 rides the configured
            # model; every retryable failure hops to the next chain engine
            # (announced with the hop in the label) and rides it.
            chain = [self.model_id] + [m for m in EXTRACTION_ENGINE_CHAIN if m != self.model_id]
            chain_idx = 0
            for attempt in range(1, DISPATCH_MAX_ATTEMPTS + 1):
                if cancel_check is not None and cancel_check():
                    raise BatchCancelled("user cancelled before a retry attempt")
                try:
                    self.model_id = chain[chain_idx]
                    payload = self._extract_via_gemini(image_path, system_instruction, task_prompt, job_id=job_id, deadline=deadline, cancel_check=cancel_check, thinking_level_override=thinking_level_override)
                    payload.execution_time_seconds = round(time.time() - started, 2)
                    return payload
                except GeminiAuthError:
                    raise
                except Exception as e:  # noqa: BLE001 — every code is announced, then retried or raised
                    last_exc = e
                    code = upstream_status_code(e)
                    if not is_retryable_status(code):
                        raise GeminiExtractionError(
                            f"Gemini failed — status {code} surfaced as it happened, no retry: {str(e)[:260]}"
                        ) from e
                    if attempt >= DISPATCH_MAX_ATTEMPTS:
                        break
                    # THE ENGINE HOP: the next attempt rides the next chain
                    # model — announced so the teacher SEES the reroute.
                    next_model = chain[min(chain_idx + 1, len(chain) - 1)]
                    hop = (
                        f"Engine {chain[chain_idx].replace('gemini-', '')}"
                        f"\u2192{next_model.replace('gemini-', '')}"
                        if next_model != chain[chain_idx]
                        else "Gemini"
                    )
                    chain_idx = min(chain_idx + 1, len(chain) - 1)
                    emit_retry_event(
                        lambda ev: self._emit(job_id, ev.get("type"), **{k: v for k, v in ev.items() if k != "type"}),
                        hop, code, attempt + 1, DISPATCH_MAX_ATTEMPTS,
                    )
                    # THE QUOTA-AWARE PAUSE (#58): a 429 waits its real
                    # window (parsed retryDelay, bounded) — never the instant
                    # blip pause that re-fired into the closed window.
                    time.sleep(dispatch_backoff_s(code, attempt, e))
            raise GeminiExtractionError(
                f"Gemini failed after {DISPATCH_MAX_ATTEMPTS} announced attempts — no silent fallback: {str(last_exc)[:260]}"
            ) from last_exc
        # NO key configured: the local agentic VLM IS the engine (nothing
        # failed — this is the only runtime available; never a fallback).
        self._emit(job_id, "status", stage="engine", message="GEMINI_API_KEY not configured — running the local agentic VLM runtime")
        if cancel_check is not None and cancel_check():
            raise BatchCancelled("user cancelled before the local VLM run")
        if not settings.OCR_FALLBACK_ENABLED:
            raise GeminiAuthError("GEMINI_API_KEY is not configured and fallback is disabled.")
        payload = self._extract_via_local_vlm(image_path, system_instruction, task_prompt, job_id=job_id)
        payload.execution_time_seconds = round(time.time() - started, 2)
        return payload

    # ------------------------------------------------------------------
    # AI AUDIT ROUND — one focused second pass over the SAME page image:
    # the model re-reads the page with its own extraction JSON in context,
    # hunts for its own mistakes (wrong readings, missing lines, phantom
    # items) and RE-GROUNDS every uncertainty bbox. Returns
    # (audited_structured, audit_summary); (None, None) means honestly
    # skipped/failed — the worker then keeps the first-pass result.
    # ------------------------------------------------------------------
    _AUDIT_MIN_BUDGET_S = 45.0

    def audit_document(
        self,
        image_path: str,
        structured: ExamPaperExtraction,
        system_instruction: str,
        job_id: Optional[str] = None,
        deadline: Optional[float] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
        thinking_level_override: Optional[str] = None,
    ) -> Tuple[Optional[ExamPaperExtraction], Optional[Dict[str, Any]]]:
        def _remaining() -> Optional[float]:
            return None if deadline is None else deadline - time.time()

        if not self.api_key:
            self._emit(job_id, "status", stage="audit", message="Audit round skipped — no Gemini key on this engine (first-pass result kept)")
            return None, None
        # HYPER-THINK: the audit becomes a DEEP-THINKING verification pass
        # (thinking=HIGH instead of LOW) — it needs more wall-clock budget.
        hyper_audit = self.mode == "hyper"
        audit_min = 60.0 if hyper_audit else self._AUDIT_MIN_BUDGET_S
        r = _remaining()
        if r is not None and r < audit_min:
            self._emit(
                job_id,
                "status",
                stage="audit",
                message=(
                    f"Audit round skipped — only {int(max(0, r))}s of job budget left "
                    f"(needs ≥{int(audit_min)}s). First-pass result saved as-is; "
                    "re-run OCR to get the audited version."
                ),
            )
            return None, None
        if cancel_check is not None and cancel_check():
            raise BatchCancelled("user cancelled before the audit round")

        try:
            prepared_bytes, _orig = _prepare_model_image(image_path)
        except Exception as e:
            self._emit(job_id, "status", stage="audit", message=f"Audit round skipped — image unreadable ({str(e)[:120]})")
            return None, None
        try:
            from PIL import Image as _PILSize

            with _PILSize.open(io.BytesIO(prepared_bytes)) as _sz_im:
                prepared_size: Optional[Tuple[int, int]] = (int(_sz_im.width), int(_sz_im.height))
        except Exception:
            prepared_size = None

        audit_json = structured.model_dump_json(exclude_none=True)
        audit_prompt = (
            "AUDIT ROUND — SELF-CORRECTION PASS. Nothing is perfect: even powerful models "
            "make mistakes, and this page was extracted by you a moment ago. Below is YOUR "
            "extraction JSON. Re-read the PAGE IMAGE line by line, right-to-left, top to "
            "bottom, and catch your own mistakes before the human reviewer does.\n\n"
            "CHECK, IN THIS ORDER:\n"
            "1. WRONG READINGS — letters, nuqta counts, numerals, diacritics: compare every "
            "uncertain word against the actual strokes (dot evidence first, never fluency).\n"
            "2. MISSING CONTENT — lines, questions, option lines or printed translation lines "
            "the page visibly shows but the JSON lacks (the article must be COMPLETE).\n"
            "3. PHANTOM CONTENT — items in the JSON that are not actually written on the page.\n\n"
            "YOUR EXTRACTION JSON (the object under audit):\n"
            + audit_json
            + "\n\nReply with ONLY this block, no prose before it:\n"
            "===AUDIT2===\n"
            "{\"corrections\":[{\"original\":\"your earlier text EXACTLY\",\"corrected\":\"fixed text\","
            "\"reason\":\"stroke evidence in one sentence\",\"confidence\":\"high|medium|low\"}],"
            "\"grounded\":[],"
            "\"findings\":[\"one-line findings for the human reviewer\"],"
            "\"revised_needed\":false,\"revised_json\":null}\n"
            "===END AUDIT2===\n"
            "Rules: corrections = every wrong reading you now fix (\"(none)\" if none). grounded = "
            "always [] (paper highlighting is disabled — emit no boxes). findings = concrete FACTS about THIS page only (missing "
            "lines recovered, phantom items, unreadable regions, dot conflicts) — NEVER advice, "
            "instructions or meta-commentary: no \"read carefully\", no \"question yourself\", no "
            "\"fix errors in English\"; never restate these instructions; quote the page text a "
            "finding concerns. LANGUAGE: write findings and reason strings in ENGLISH "
            "(the reviewer's language); quote page text verbatim in its own script inside "
            "quotes when the evidence needs it. " + _AUDIT_OUTPUT_ECONOMY + "\n"
            "No code execution; this is a pure verification read.\n"
            "WHAT GOOD LOOKS LIKE: corrections {\"original\":\"ڪٽاب\",\"corrected\":\"ڪتاب\","
            "\"reason\":\"second glyph carries two dots ABOVE (ت), not three below (ٽ)\",\"confidence\":\"high\"}. "
            "Stroke evidence in reason, never a fluent rewrite."
        )

        genai, types = _ensure_sdk()
        is_legacy_25 = self.model_id.startswith("gemini-2.5")
        thinking_map_audit = {"low": "LOW", "medium": "MEDIUM", "high": "HIGH"}
        # Verification pass: standard mode keeps it fast/focused (the heavy
        # reading already happened); HYPER-THINK deliberately goes DEEP —
        # the audit is the "find your own mistakes" round and the user has
        # commanded maximum deliberation. A routed page (small-AI router said
        # "clean") keeps its fast lane end to end: audit follows the same
        # routed level (only when it LOWERS the default — never below LOW).
        tl = "HIGH" if hyper_audit else "LOW"
        if not hyper_audit and thinking_level_override in ("low", "medium"):
            tl = thinking_map_audit.get(thinking_level_override, tl)
        legacy_audit_budget = 12288 if hyper_audit else 256

        def _make_audit_config() -> Any:
            kwargs: Dict[str, Any] = dict(
                temperature=0.1,
                max_output_tokens=max(settings.MAX_OUTPUT_TOKENS, 48000),
                thinking_config=(
                    types.ThinkingConfig(thinking_budget=legacy_audit_budget, include_thoughts=False)
                    if is_legacy_25
                    else types.ThinkingConfig(thinking_level=tl, include_thoughts=False)
                ),
                # TOKEN ECONOMY (user mandate): the audit re-reads strokes —
                # it does not need the full extraction master (~13k tokens
                # re-paid per audited page). The compact self-audit card +
                # the per-language orthography guard carry everything this
                # pass must obey; the master stays on the main extraction
                # call, where its commanding earns its tokens.
                system_instruction=_AUDIT_SYSTEM_CARD + "\n\n" + self.orthography_guard,
            )
            return types.GenerateContentConfig(**kwargs)

        self._emit(
            job_id,
            "status",
            stage="audit",
            message=(
                ("⚡ Hyper audit dispatched — DEEP-thinking verification (thinking=HIGH): " if hyper_audit else "Audit round dispatched — ")
                + "the model is re-reading the page to find its own mistakes (verifying readings honestly)"
            ),
        )

        # ONE audit dispatch — never retried (user mandate: no auto-retry on
        # any status code). An audit failure keeps the first-pass result.
        if cancel_check is not None and cancel_check():
            raise BatchCancelled("user cancelled before the audit round")
        r_now = _remaining()
        if r_now is not None and r_now < 30.0:
            self._emit(job_id, "status", stage="audit", message=f"Audit round skipped — budget ran out mid-dispatch ({int(max(0, r_now))}s left). First-pass result kept.")
            return None, None
        try:
            client = _get_or_build_client(self.api_key, 240000 if r_now is None else int(max(30.0, min(240.0, r_now - 20.0)) * 1000))
            hb = self._start_ttft_heartbeat(job_id, "Audit round in flight — re-reading the page")
            try:
                response = client.models.generate_content(
                    model=self.model_id,
                    contents=[
                        types.Part.from_bytes(data=prepared_bytes, mime_type=_mime_for(prepared_bytes)),
                        audit_prompt,
                    ],
                    config=_make_audit_config(),
                )
            finally:
                if hb:
                    hb.set()
            text_out = (response.text or "").strip()
            if not text_out:
                raise GeminiExtractionError("audit round returned no text")
            usage = getattr(response, "usage_metadata", None)
            if usage:
                self._emit(
                    job_id,
                    "usage",
                    input_tokens=getattr(usage, "prompt_token_count", 0),
                    output_tokens=getattr(usage, "candidates_token_count", 0),
                    model=self.model_id,
                    engine="gemini-audit",
                )
            audit = _parse_audit_round_json(text_out)
            if audit is None:
                raise GeminiExtractionError("audit reply carried no parsable ===AUDIT2=== object")
            audited, summary = apply_audit_round(structured, audit, image_size=prepared_size)
            for c in (audit.get("corrections") or [])[:10]:
                if isinstance(c, dict) and c.get("original") and c.get("original") != "(none)":
                    self._emit(job_id, "correction", original=str(c.get("original"))[:120], corrected=str(c.get("corrected"))[:400], reason=str(c.get("reason") or "audit round")[:200], confidence=str(c.get("confidence") or "medium")[:12])
            self._emit(
                job_id,
                "status",
                stage="audit",
                message=(
                    f"Audit round complete — {summary.get('applied_corrections', 0)} self-correction(s), "
                    f"article revised: {'yes' if summary.get('revised') else 'no'}"
                    + (f" | findings: {'; '.join(summary['findings'][:3])}" if summary.get("findings") else "")
                ),
            )
            return audited, summary
        except BatchCancelled:
            raise
        except EngineDeadlineExceeded:
            raise
        except Exception as e:
            # An audit failure must NEVER kill the page: the first-pass
            # extraction stays valid. Honest event, NO retry; the reviewer
            # sees it in the console.
            self._emit(job_id, "status", stage="audit", message=f"Audit round unavailable ({last_exception_str(e)}) — first-pass result kept; re-run OCR to retry the audit")
            return None, None

    # ------------------------------------------------------------------
    # SMALL-AI THINKING ROUTER — a tiny flash-lite call judges page
    # difficulty (clean/printed vs messy/damaged) so the transcription pass
    # spends thinking=LOW on easy pages and the engine default (medium/high)
    # only where the handwriting actually needs it. ~258-516 image tokens,
    # ~200 output tokens, minimal thinking — a fraction of the latency it
    # saves on clean pages.
    # ------------------------------------------------------------------
    def route_thinking_level(
        self,
        image_path: str,
        page_quality: Optional[Dict[str, Any]] = None,
        job_id: Optional[str] = None,
        deadline: Optional[float] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> Optional[str]:
        if not self.api_key:
            return None
        if not getattr(settings, "GEMINI_THINKING_ROUTER", True):
            return None

        def _remaining() -> Optional[float]:
            return None if deadline is None else deadline - time.time()

        r = _remaining()
        if r is not None and r < 25.0:
            return None
        if cancel_check is not None and cancel_check():
            raise BatchCancelled("user cancelled before the thinking router")

        try:
            from PIL import Image as _PILImage, ImageOps

            with Image.open(image_path) as im:
                im = ImageOps.exif_transpose(im)
                w, h = im.size
                scale = min(1.0, 768.0 / float(max(w, h)))
                if scale < 1.0:
                    im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), _PILImage.Resampling.LANCZOS)
                buf = io.BytesIO()
                im.convert("RGB").save(buf, "JPEG", quality=85)
                thumb = buf.getvalue()
        except Exception:
            return None

        prompt = (
            "You triage handwritten exam-paper photographs for an OCR engine. Judge ONLY how hard this page "
            "will be to transcribe: difficulty = clean (ruled/printed or very neat consistent handwriting), "
            "moderate (normal handwriting, readable), messy (irregular sizes/slant, crowded lines), damaged "
            "(blur, stains, cuts, faint ink). density = sparse (few lines) / normal / dense (many long lines). "
            "One-word reason. No transcription."
        )
        t0 = time.time()
        try:
            genai, types = _ensure_sdk()
            client = _get_or_build_client(self.api_key, 30000)
            is_legacy = str(settings.GEMINI_ROUTER_MODEL).startswith("gemini-2.5")
            config = types.GenerateContentConfig(
                temperature=0.0,
                max_output_tokens=300,
                thinking_config=(
                    types.ThinkingConfig(thinking_budget=0, include_thoughts=False)
                    if is_legacy
                    else types.ThinkingConfig(thinking_level="minimal", include_thoughts=False)
                ),
                response_mime_type="application/json",
                response_schema=_ROUTER_RESPONSE_SCHEMA,
            )
            response = client.models.generate_content(
                model=str(settings.GEMINI_ROUTER_MODEL),
                contents=[
                    types.Part.from_bytes(data=thumb, mime_type="image/jpeg"),
                    prompt,
                ],
                config=config,
            )
            raw = (getattr(response, "text", "") or "").strip()
            verdict = None
            if raw:
                try:
                    verdict = json.loads(raw)
                except Exception:
                    parsed = getattr(response, "parsed", None)
                    verdict = parsed if isinstance(parsed, dict) else None
            routed = _thinking_from_router_verdict(verdict, page_quality)
            if routed:
                self._emit(
                    job_id,
                    "status",
                    stage="router",
                    message=(
                        f"Thinking router: page judged '{(verdict or {}).get('difficulty', '?')}' "
                        f"({(verdict or {}).get('reason', '')[:60]}) → thinking={routed} "
                        f"({(time.time() - t0) * 1000:.0f} ms, {str(settings.GEMINI_ROUTER_MODEL)})"
                    ),
                )
            return routed
        except BatchCancelled:
            raise
        except Exception:
            return None  # router must never block a page — engine default applies

    # ------------------------------------------------------------------
    # UNCERTAINTY-DRIVEN ZOOM RE-READ — the deterministic answer to the
    # model-chosen crops lost with schema mode: after pass 1, every flagged
    # uncertainty WITH a bbox is cropped from the FULL-RESOLUTION stored page
    # (zoomed 2x when small) and re-read in ONE batched call. Corrections are
    # merged verbatim (first exact occurrence) — the pass fixes readings, it
    # never rewrites surrounding text. Skips silently when there is nothing
    # to re-read; never fails the page.
    # ------------------------------------------------------------------
    def zoom_reread_document(
        self,
        image_path: str,
        structured: ExamPaperExtraction,
        job_id: Optional[str] = None,
        deadline: Optional[float] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
    ) -> Optional[ExamPaperExtraction]:
        if not self.api_key:
            return None
        if not getattr(settings, "GEMINI_ZOOM_REREAD", True):
            return None

        def _remaining() -> Optional[float]:
            return None if deadline is None else deadline - time.time()

        r = _remaining()
        if r is not None and r < 40.0:
            self._emit(job_id, "status", stage="zoom", message=f"Zoom re-read skipped — only {int(max(0, r))}s of budget left (first-pass readings kept)")
            return None
        if cancel_check is not None and cancel_check():
            raise BatchCancelled("user cancelled before the zoom re-read")

        # TARGETS: flagged words/lines with a usable bbox, lowest confidence
        # first (worst readings get the scarce crop budget).
        unc_list = list(structured.uncertainties or [])
        targets = []
        for u in unc_list:
            bbox = u.bbox if (u.bbox and len(u.bbox) == 4) else None
            if not bbox:
                continue  # paper highlighting disabled → most bboxes are null; nothing to crop
            conf = u.confidence if u.confidence is not None else 0.0
            if conf >= 0.8:
                continue  # already trusted
            targets.append((conf, u))
        targets.sort(key=lambda t: t[0])
        max_crops = int(getattr(settings, "GEMINI_ZOOM_MAX_CROPS", 8) or 8)
        targets = targets[:max_crops]
        if not targets:
            return None

        try:
            from PIL import Image as _PILImage, ImageOps

            with Image.open(image_path) as im:
                im = ImageOps.exif_transpose(im)
                W, H = im.size
                crops: List[Tuple[str, bytes]] = []
                for conf, u in targets:
                    ymin, xmin, ymax, xmax = [float(v) for v in u.bbox]  # normalized 0-1000 (Gemini convention)
                    px1, py1, px2, py2 = xmin / 1000.0 * W, ymin / 1000.0 * H, xmax / 1000.0 * W, ymax / 1000.0 * H
                    pad_x = max(6.0, (px2 - px1) * 0.06)
                    pad_y = max(6.0, (py2 - py1) * 0.25)
                    box = (
                        max(0, int(px1 - pad_x)),
                        max(0, int(py1 - pad_y)),
                        min(W, int(px2 + pad_x)),
                        min(H, int(py2 + pad_y)),
                    )
                    if box[2] - box[0] < 4 or box[3] - box[1] < 4:
                        continue
                    crop = im.crop(box)
                    cw, ch = crop.size
                    if cw < 640:  # ZOOM: small crops are upscaled so strokes enter the model big
                        k = min(3.0, 640.0 / float(cw))
                        crop = crop.resize((max(1, round(cw * k)), max(1, round(ch * k))), _PILImage.Resampling.LANCZOS)
                    cbuf = io.BytesIO()
                    crop.convert("RGB").save(cbuf, "PNG", optimize=True)
                    crops.append((str(u.id or f"u{len(crops) + 1}"), cbuf.getvalue()))
        except Exception:
            return None
        if not crops:
            return None

        lines = [
            "ZOOM RE-READ: you are given high-resolution CROPS of words/lines that a first pass transcribed with low confidence. "
            "For EVERY crop, transcribe EXACTLY what is written — same script as the page (Sindhi/Urdu exam paper), "
            "preserving original spelling and letter forms; count nuqtas from the strokes, never from fluency. "
            "id = the crop id given before each image. confidence = your reading confidence 0.0-1.0. "
            "If a crop is truly illegible, transcribe your best reading with a LOW confidence — never skip an id."
        ]
        contents: List[Any] = [lines]
        genai, types = _ensure_sdk()
        for cid, data in crops:
            contents.append(f"CROP {cid}:")
            contents.append(types.Part.from_bytes(data=data, mime_type="image/png"))

        self._emit(job_id, "status", stage="zoom", message=f"Zoom re-read dispatched — {len(crops)} low-confidence region(s) re-read from full-resolution crops")
        t0 = time.time()
        try:
            client = _get_or_build_client(self.api_key, 90000)
            is_legacy_25 = self.model_id.startswith("gemini-2.5")
            config = types.GenerateContentConfig(
                temperature=float(getattr(settings, "GEMINI_TEMPERATURE", 0.0)),
                max_output_tokens=4096,
                thinking_config=(
                    types.ThinkingConfig(thinking_budget=512, include_thoughts=False)
                    if is_legacy_25
                    else types.ThinkingConfig(thinking_level="LOW", include_thoughts=False)
                ),
                response_mime_type="application/json",
                response_schema=_ZOOM_RESPONSE_SCHEMA,
                media_resolution="MEDIA_RESOLUTION_HIGH",
            )
            response = client.models.generate_content(model=self.model_id, contents=contents, config=config)
            raw = (getattr(response, "text", "") or "").strip()
            if not raw:
                self._emit(job_id, "status", stage="zoom", message="Zoom re-read returned nothing — first-pass readings kept")
                return None
            try:
                data = json.loads(raw)
            except Exception:
                parsed = getattr(response, "parsed", None)
                data = parsed if isinstance(parsed, dict) else None
            readings = (data or {}).get("readings") if isinstance(data, dict) else None
            if not isinstance(readings, list) or not readings:
                self._emit(job_id, "status", stage="zoom", message="Zoom re-read produced no usable readings — first-pass readings kept")
                return None
            sd = structured.model_dump()
            new_sd, changed = _merge_zoom_readings(sd, readings)
            usage = getattr(response, "usage_metadata", None)
            self._emit(
                job_id,
                "zoom",
                crops=len(crops),
                corrections=changed,
                elapsed_ms=int((time.time() - t0) * 1000),
                message=(
                    f"Zoom re-read: {len(crops)} crop(s) re-read in {(time.time() - t0):.1f}s — "
                    + (f"{changed} reading(s) corrected" if changed else "first-pass readings confirmed")
                ),
            )
            try:
                return ExamPaperExtraction.model_validate(new_sd)
            except Exception:
                return None
        except BatchCancelled:
            raise
        except Exception as e:
            self._emit(job_id, "status", stage="zoom", message=f"Zoom re-read unavailable ({str(e)[:120]}) — first-pass readings kept")
            return None

    # ------------------------------------------------------------------
    # RUNTIME 1 — native Gemini with streaming thoughts + code execution
    # ------------------------------------------------------------------
    def _extract_via_gemini(self, image_path: str, system_instruction: str, task_prompt: str, job_id: Optional[str], deadline: Optional[float] = None, cancel_check: Optional[Callable[[], bool]] = None, thinking_level_override: Optional[str] = None) -> ExtractionResultPayload:
        def _remaining() -> Optional[float]:
            """Seconds left in the job budget (None = unlimited, local dev)."""
            return None if deadline is None else deadline - time.time()

        def _cancel_guard(what: str) -> None:
            """Raise the USER-CANCEL signal before `what` if a cancellation
            was requested — the whole point of the Cancel button: no further
            request goes out once the user says stop."""
            if cancel_check is not None and cancel_check():
                raise BatchCancelled(f"user cancelled before {what}")

        storm = {"seen": False}
        """True once ANY upstream 503/429-capacity (or transport-storm) error
        has been observed in THIS page run. Deadline signals raised afterwards
        carry the 'model capacity storm' marker so the API layer and UI can
        tell the user the honest cause — Google-side overload, not their
        document and not a hang."""

        def _guard_dispatch(what: str, min_s: float) -> Optional[float]:
            """Raise the deadline signal when `min_s` seconds are no longer
            available; otherwise return the remaining budget. A user cancel
            takes precedence — checked FIRST so a stop request lands even
            when the budget is also nearly gone."""
            _cancel_guard(what)
            r = _remaining()
            if r is not None and r < min_s:
                stamp = (
                    " (model capacity storm observed this run — 503/429 from upstream)"
                    if storm["seen"]
                    else ""
                )
                raise EngineDeadlineExceeded(
                    f"Engine job deadline reached ({int(max(0, r))}s left) before {what} — "
                    f"run ended honestly so the batch can be retried from its saved progress{stamp}"
                )
            return r
        # SDK import + Client construction + image encoding are all paid at
        # FULL request CPU (module import at boot; clients + images pre-warmed
        # by warm_gemini_runtime() inside the extract POST). The background
        # worker thread — throttled by Vercel Fluid to a fraction of a core —
        # only does network + streaming from here.
        _t_init = time.time()
        genai, types = _ensure_sdk()
        client = _get_or_build_client(self.api_key, 180000)
        prepared_bytes, original_size = _prepare_model_image(image_path)
        self._emit(
            job_id,
            "status",
            stage="engine",
            message=(
                f"Engine runtime ready in {time.time() - _t_init:.2f}s "
                "(SDK/client/image served from request-time warmup)"
            ),
        )
        payload_kb = len(prepared_bytes) / 1024.0
        try:
            from PIL import Image as _PILSize

            with _PILSize.open(io.BytesIO(prepared_bytes)) as _sz_im:
                _prepared_size: Optional[Tuple[int, int]] = (int(_sz_im.width), int(_sz_im.height))
        except Exception:
            _prepared_size = None
        if len(prepared_bytes) < original_size:
            self._emit(
                job_id,
                "status",
                stage="engine",
                message=(
                    f"Payload optimized for speed: image downscaled to {payload_kb:.0f} KB "
                    f"(from {original_size / 1024.0:.0f} KB) — stored page untouched, OCR fidelity preserved"
                ),
            )

        thinking_map = {"low": "LOW", "medium": "MEDIUM", "high": "HIGH"}
        effective_thinking = (thinking_level_override or self.thinking_level or "medium").lower()
        if effective_thinking not in thinking_map:
            effective_thinking = (self.thinking_level or "medium").lower()
        tl = thinking_map.get(effective_thinking, "MEDIUM")
        media_map = {"low": "MEDIA_RESOLUTION_LOW", "medium": "MEDIA_RESOLUTION_MEDIUM", "high": "MEDIA_RESOLUTION_HIGH"}
        mr = media_map.get((self.media_resolution or "high").lower(), "MEDIA_RESOLUTION_HIGH")
        # 2.5-generation models reject thinking_level and media_resolution —
        # they predate both fields. Translate the selected level into a budget.
        is_legacy_25 = self.model_id.startswith("gemini-2.5")
        legacy_budget = self.THINKING_BUDGET_MAP.get(effective_thinking, 2048)

        # media_resolution is a newer GenerateContentConfig field — probe it
        # locally (pydantic validation, no network) so older SDK pins degrade.
        mr_supported = False
        if not is_legacy_25:
            try:
                types.GenerateContentConfig(media_resolution=mr)
                mr_supported = True
            except Exception:
                mr_supported = False

        # SCHEMA-CONSTRAINED DECODING (stability mandate): the output is
        # decoded against _EXTRACTION_RESPONSE_SCHEMA. Google documents that
        # the code-execution tool and responseSchema are mutually exclusive,
        # so schema mode runs TOOL-FREE — the deterministic zoom re-read in
        # batches.py covers the lost model-chosen crops. A first-attempt 400
        # that names the schema flips the whole run back to the free-form
        # contract (honest stream event, remaining attempts unaffected).
        schema_state = {"ok": bool(getattr(settings, "GEMINI_RESPONSE_SCHEMA", True))}

        tools_opt = (
            [types.Tool(code_execution=types.ToolCodeExecution())]
            if (self.enable_code_execution and not schema_state["ok"])
            else None
        )

        # EXPLICIT CONTEXT CACHING: the master prompt (+ guard, + tools when
        # tool-free) is identical for every page of this situation — cache it
        # once per (key, model, prompt-hash) and reference it per request.
        # Any refusal (unsupported model/SDK/TTL) silently keeps the inline
        # system_instruction path.
        cached_name: Optional[str] = None
        try:
            types.GenerateContentConfig(cached_content="cachedContents/probe")
            primary_key = self.key_pool[0] if self.key_pool else self.api_key
            cached_name = _get_or_create_context_cache(
                client,
                primary_key,
                self.model_id,
                system_instruction + self.orthography_guard,
                tools_opt,
            )
            if cached_name:
                self._emit(
                    job_id,
                    "status",
                    stage="engine",
                    message=(
                        f"Master prompt context-cached ({cached_name}) — system instruction served "
                        "from cache (cheaper + faster input processing)"
                    ),
                )
        except Exception:
            cached_name = None

        def _make_config(with_cached: Optional[str]):
            """Assemble the request config. When `with_cached` is set the
            system instruction AND tools travel inside the cached content and
            are omitted from the request; schema fields stay per-request."""
            # HYPER-THINK raises the output floor: the mandatory verification
            # round + evidence citations spend more of the shared cap.
            out_floor = 65000 if self.mode == "hyper" else 48000
            kwargs: Dict[str, Any] = dict(
                # TEMPERATURE 0.0 (stability mandate): transcription must be
                # reproducible — sampling variance was the #1 run-to-run
                # instability source.
                temperature=float(getattr(settings, "GEMINI_TEMPERATURE", 0.0)),
                # Output budget MUST exceed thinking+sections+JSON: thinking
                # tokens SHARE this cap on Gemini 3, so a heavy page (medium
                # thinking + ### sections + minified Sindhi JSON) severed the
                # JSON tail at 32K (observed live 2026-10-30: reply ended
                # mid-\"corrections\"). Floor raised to 48K; the corrective
                # JSON-only retry runs at 65K with LOW thinking.
                max_output_tokens=max(settings.MAX_OUTPUT_TOKENS, out_floor),
                thinking_config=(
                    types.ThinkingConfig(thinking_budget=legacy_budget, include_thoughts=True)
                    if is_legacy_25
                    else types.ThinkingConfig(thinking_level=tl, include_thoughts=True)
                ),
            )
            if with_cached:
                kwargs["cached_content"] = with_cached
            else:
                if tools_opt:
                    kwargs["tools"] = tools_opt
                kwargs["system_instruction"] = system_instruction + self.orthography_guard
            if schema_state["ok"]:
                kwargs["response_mime_type"] = "application/json"
                kwargs["response_schema"] = _EXTRACTION_RESPONSE_SCHEMA
            if mr_supported:
                kwargs["media_resolution"] = mr
            return types.GenerateContentConfig(**kwargs)

        win_client = client
        win_cached: Optional[str] = None
        win_config = _make_config(None)

        input_tokens = 0
        output_tokens = 0

        def _json_only_retry() -> str:
            """One corrective follow-up call: the previous answer lacked a
            parsable ===JSON=== block (usually truncated by the output cap or
            dropped after heavy agentic rounds). Ask for ONLY the JSON — with
            a RAISED output cap and MINIMAL thinking (thinking tokens share
            the output budget on Gemini 3, so medium thinking re-fired here
            truncated the corrective JSON at exactly the same place as the
            first attempt, observed live on 2026-10-30)."""
            corrective = task_prompt + (
                "\n\nCORRECTIVE PASS: your previous answer was rejected by the schema validator"
                + (f" — the exact error: {getattr(_json_only_retry, 'last_parse_error', '')[:280]}" if getattr(_json_only_retry, "last_parse_error", "") else " (it lacked a parsable ===JSON=== block)")
                + ". Fix EXACTLY that problem. Reminders: alternative_readings entries are OBJECTS"
                " {\"reading\": string, \"reason\": string} — NEVER plain strings; uncertainties entries carry"
                " quote/confidence/reason/alternatives (bbox stays null). Output ONLY the ===JSON=== block now —"
                " single-line minified JSON matching the schema exactly. No prose, no code, no ### sections,"
                " no ===AUDIT===. Keep string values tight (verbatim text only, no commentary)."
            )
            retry_kwargs: Dict[str, Any] = dict(
                temperature=float(getattr(settings, "GEMINI_TEMPERATURE", 0.0)),
                max_output_tokens=max(settings.MAX_OUTPUT_TOKENS, 65000),
                thinking_config=(
                    types.ThinkingConfig(thinking_budget=512, include_thoughts=True)
                    if is_legacy_25
                    else types.ThinkingConfig(thinking_level="LOW", include_thoughts=False)
                ),
            )
            if win_cached:
                retry_kwargs["cached_content"] = win_cached
            else:
                if tools_opt:
                    retry_kwargs["tools"] = tools_opt
                retry_kwargs["system_instruction"] = system_instruction + self.orthography_guard
            if schema_state["ok"]:
                retry_kwargs["response_mime_type"] = "application/json"
                retry_kwargs["response_schema"] = _EXTRACTION_RESPONSE_SCHEMA
            if mr_supported:
                retry_kwargs["media_resolution"] = mr
            retry_config = types.GenerateContentConfig(**retry_kwargs)
            _guard_dispatch("the corrective JSON retry", 45.0)
            hb = self._start_ttft_heartbeat(job_id, "Corrective JSON retry in flight")
            try:
                response = win_client.models.generate_content(
                    model=self.model_id,
                    contents=[
                        types.Part.from_bytes(data=prepared_bytes, mime_type=_mime_for(prepared_bytes)),
                        corrective,
                    ],
                    config=retry_config,
                )
            finally:
                if hb:
                    hb.set()
            usage = getattr(response, "usage_metadata", None)
            _json_only_retry.last_in = getattr(usage, "prompt_token_count", 0) if usage else 0
            _json_only_retry.last_out = getattr(usage, "candidates_token_count", 0) if usage else 0
            out = response.text or ""
            if not out:
                raise GeminiExtractionError("corrective JSON retry returned no content")
            return out

        _json_only_retry.last_in = 0
        _json_only_retry.last_out = 0

        def _key_for(attempt_idx: int) -> str:
            if len(self.key_pool) > 1:
                return self.key_pool[attempt_idx % len(self.key_pool)]
            return self.api_key

        def _client_for(attempt_idx: int, timeout_ms: int = 180000, announce: bool = True):
            """The cached client for the SINGLE dispatch — always the first
            pool key (no rotation: never retried, user mandate 2026-11-14).
            Clients are pre-built at request time by warm_gemini_runtime(); a
            cache miss here builds synchronously."""
            key = _key_for(attempt_idx)
            if announce and key != self.api_key:
                self._emit(job_id, "status", stage="engine", message=f"Using the pool's first Gemini API key ({len(self.key_pool)} configured — no rotation, single dispatch)")
            return _get_or_build_client(key, timeout_ms)

        # ONE dispatch — never retried (user mandate, 2026-11-14: "never
        # retry on your own — remove the auto retry system when any kind of
        # status code received"). The loop shape stays (a single pass, zero
        # continuations) so the deep streaming code keeps its indentation;
        # every retry path is gone: no backoff, no key rotation, no
        # schema-flip re-dispatch, no non-streaming re-request. Any failure
        # surfaces exactly as it happened and the HUMAN re-runs the page.
        for attempt in range(1):
            text_parts: List[str] = []
            finish_reason = ""
            _guard_dispatch("the Gemini request", 30.0)
            try:
                attempt_client = _client_for(attempt)
                attempt_cached = cached_name if attempt == 0 else None  # cache lives on the primary key
                config = _make_config(attempt_cached)
                self._emit(
                    job_id,
                    "status",
                    stage="engine",
                    message=f"Request dispatched to Gemini ({payload_kb:.0f} KB image inline{', cached system prompt' if attempt_cached else ''}) — waiting for first output",
                )
                hb = self._start_ttft_heartbeat(
                    job_id,
                    "Request sent — Gemini is reading the page + thinking (no output yet)",
                )
                try:
                    stream = attempt_client.models.generate_content_stream(
                        model=self.model_id,
                        contents=[
                            types.Part.from_bytes(data=prepared_bytes, mime_type=_mime_for(prepared_bytes)),
                            task_prompt,
                        ],
                        config=config,
                    )
                    first_output_seen = False
                    for chunk in stream:
                        # USER CANCEL: checked on every chunk so a stop request
                        # lands mid-stream within one chunk (~sub-second) —
                        # the run must not keep consuming a stream the user
                        # explicitly asked to stop.
                        if cancel_check is not None and cancel_check():
                            raise BatchCancelled(
                                f"user cancelled mid-stream (page read in progress)"
                            )
                        usage = getattr(chunk, "usage_metadata", None)
                        if usage:
                            input_tokens = getattr(usage, "prompt_token_count", 0) or input_tokens
                            output_tokens = getattr(usage, "candidates_token_count", 0) or output_tokens
                        _c0 = chunk.candidates[0] if getattr(chunk, "candidates", None) else None
                        _fr = getattr(_c0, "finish_reason", None)
                        if _fr:
                            finish_reason = str(getattr(_fr, "name", None) or _fr)
                        cand = chunk.candidates[0] if getattr(chunk, "candidates", None) else None
                        parts_list = cand.content.parts if (cand and getattr(cand, "content", None)) else []
                        if parts_list and not first_output_seen:
                            first_output_seen = True
                            if hb:
                                hb.set()  # first model output arrived — silence is over
                        for part in parts_list:
                            if getattr(part, "thought", False) and getattr(part, "text", None):
                                self._emit(job_id, "thought", text=part.text[:2000])
                            elif getattr(part, "executable_code", None):
                                code = part.executable_code.code or ""
                                self._emit(job_id, "python", round=0, block=0, code=code[:6000], interpreter="gemini code_execution sandbox")
                            elif getattr(part, "code_execution_result", None):
                                outcome = str(getattr(part.code_execution_result, "outcome", ""))
                                out = part.code_execution_result.output or ""
                                self._emit(job_id, "python_result", round=0, block=0, exit_code=0 if "OK" in outcome.upper() else 1, stdout=out[:4000], stderr="", files=[], duration_ms=0, code_repaired=False, transport_fixes=[], interpreter="gemini code_execution sandbox")
                            elif getattr(part, "inline_data", None) and part.inline_data.data:
                                url = self._save_crop(job_id, part.inline_data.data, part.inline_data.mime_type or "image/png")
                                if url:
                                    self._emit(job_id, "crop", url=url, label="gemini code_execution crop", source="sandbox")
                            elif getattr(part, "text", None):
                                text_parts.append(part.text)
                finally:
                    if hb:
                        hb.set()
                raw_text = "".join(text_parts).strip()
                if not raw_text:
                    raise GeminiExtractionError("Gemini returned no text parts")
                if "MAX_TOKENS" in finish_reason:
                    # Guardrail observability: the cap severed the reply (usually
                    # the ===JSON=== tail). The parse-repair chain below recovers
                    # structurally; this event explains WHY a correction/section
                    # may look shortened in the review workspace.
                    self._emit(job_id, "status", stage="page", message="Output hit the token cap (finish_reason MAX_TOKENS) — JSON tail truncated; structured repair engaged")
                win_client = attempt_client
                win_cached = attempt_cached
                win_config = config
                return self._finalize(raw_text, model_id=self.model_id, prompt_version="sindhi_master_og+gemini", thinking=effective_thinking, in_tokens=input_tokens, out_tokens=output_tokens, engine="gemini", job_id=job_id, retry_fn=_json_only_retry, image_size=_prepared_size)
            except GeminiExtractionError:
                raise
            except Exception as e:
                # NO auto-retry on ANY status code (user mandate, 2026-11-14):
                # the error surfaces exactly as it happened and the attempt
                # ends. The HUMAN re-runs the page.
                msg = str(e)
                if "User location is not supported" in msg or "FAILED_PRECONDITION" in msg:
                    raise GeminiExtractionError(f"Gemini geo-block: {msg[:300]}") from e
                # Transport salvage is NOT a retry: text ALREADY received
                # before the stream died is used as-is (zero new requests);
                # the hardened parser + corrective JSON repair take it from
                # here. Nothing arrived → honest failure, no re-request.
                salvaged = "".join(text_parts).strip()
                if salvaged:
                    self._emit(job_id, "status", stage="engine", message=f"Stream interrupted mid-reply ({msg[:90]}) — salvaging partial output ({len(salvaged)} chars) into the repair chain")
                    win_client = attempt_client
                    win_cached = attempt_cached
                    win_config = config
                    return self._finalize(salvaged, model_id=self.model_id, prompt_version="sindhi_master_og+gemini", thinking=effective_thinking, in_tokens=input_tokens, out_tokens=output_tokens, engine="gemini", job_id=job_id, retry_fn=_json_only_retry, image_size=_prepared_size)
                storm["seen"] = True  # upstream refused the stream — honest storm marker for deadline messages
                raise GeminiExtractionError(
                    f"Gemini failed — no auto-retry (status/error surfaced as-is): {last_exception_str(e)}"
                ) from e

    # ------------------------------------------------------------------
    # RUNTIME 2 — local agentic VLM (model writes its own python)
    # ------------------------------------------------------------------
    def _extract_via_local_vlm(self, image_path: str, system_instruction: str, task_prompt: str, job_id: Optional[str]) -> ExtractionResultPayload:
        started = time.time()
        engine_label = "glm-5v-turbo (local fallback — GEMINI_API_KEY not configured)"
        self._emit(job_id, "status", stage="engine", message=f"Engine: {engine_label}")

        prepared_bytes, _orig_size = _prepare_model_image(image_path)
        try:
            from PIL import Image as _PILSize

            with _PILSize.open(io.BytesIO(prepared_bytes)) as _sz_im:
                _local_prepared_size: Optional[Tuple[int, int]] = (int(_sz_im.width), int(_sz_im.height))
        except Exception:
            _local_prepared_size = None
        image_b64 = base64.b64encode(prepared_bytes).decode("ascii")

        files_dir = os.path.join(settings.STORAGE_DIR, "jobs", job_id or uuid.uuid4().hex[:12], "ai")
        os.makedirs(files_dir, exist_ok=True)

        # expose the page image INSIDE the model's sandbox cwd under a fixed
        # name so its own python can imread it (zero pre-analysis — just the
        # raw file made available)
        page_name = "page.jpg"
        try:
            import shutil as _shutil

            _shutil.copy2(image_path, os.path.join(files_dir, page_name))
        except Exception:
            page_name = os.path.basename(image_path)
            try:
                import shutil as _shutil

                _shutil.copy2(image_path, os.path.join(files_dir, page_name))
            except Exception:
                pass
        from PIL import Image as _PILImage

        try:
            with _PILImage.open(image_path) as _im:
                _page_dims = _im.size  # (w, h)
        except Exception:
            _page_dims = (None, None)
        dims_note = f" The page image is {_page_dims[0]}x{_page_dims[1]} px." if _page_dims[0] else ""

        base_system = _drop_prompt_headers(system_instruction) + self.orthography_guard + (
            f"\n\nSANDBOX FACTS: your python working directory contains the page image as '{page_name}' (JPEG).{dims_note} "
            "Open it with cv2.imread('" + page_name + "') or PIL. Files you save persist across rounds and are returned to you."
        )

        conversation: List[Dict[str, Any]] = []
        input_tokens = 0
        output_tokens = 0
        saw_code = False
        first_round = True

        for round_no in range(1, max(1, settings.AGENTIC_MAX_ROUNDS) + 1):
            round_system = base_system
            if first_round:
                round_system += (
                    "\n\nROUND 1 RULE: you have a REAL Python environment (OpenCV, PIL, numpy). "
                    "Your FIRST reply must be python code (```python fences) that inspects the page image ('" + page_name + "' in your cwd) and writes your own line crops/zooms with cv2.imwrite. "
                    "Save every crop you want to SEE again. A text-only first reply is REJECTED. "
                    "After execution you will receive stdout/stderr + the list of files you created; reply `VIEW: <filename>` (own line, outside fences) to receive an image."
                )
            else:
                round_system += (
                    "\n\nROUND RULE: continue your agentic run. You may write more python (```python fences) to crop/zoom further, "
                    "or issue `VIEW: <filename>` lines to look at files you created, or — when confident — finish with the full "
                    "###VISUAL ANALYSIS / ###DUCTUS / ###FINAL TRANSCRIPTION / ###UNCERTAINTY MATRIX answer, the ===AUDIT=== block and the ===JSON=== block. "
                    "KEEP THE ### SECTIONS COMPACT (short bullets, no long prose) — the ===JSON=== block at the end is MANDATORY and must never be dropped or truncated."
                )

            res = self._call_vlm(
                system=round_system,
                prompt=task_prompt if first_round else self._round_transcript(conversation, task_prompt),
                images=[{"mime": "image/jpeg", "base64": image_b64}] if first_round else self._view_images(conversation, files_dir),
                job_id=job_id,
            )
            if res.get("reasoning_content"):
                self._emit(job_id, "thought", text=str(res["reasoning_content"])[:2000])
            reply = res.get("text") or ""
            input_tokens += int(res.get("input_tokens") or 0)
            output_tokens += int(res.get("output_tokens") or 0)
            conversation.append({"role": "model", "text": reply})
            py_blocks, views, prose = _split_fenced_blocks(reply)

            if py_blocks:
                saw_code = True
                round_results: List[str] = []
                for bi, code in enumerate(py_blocks, 1):
                    self._emit(job_id, "python", round=round_no, block=bi, code=code[:6000], interpreter=f"python {sandbox_exec.PYTHON_VERSION} (AI-written — agentic sandbox)")
                    run = sandbox_exec.run_model_code(code, view_files_dir=files_dir)
                    note = ""
                    if run.get("code_repaired"):
                        note = "transport repair applied (raw newlines in string literals rewritten to \\n escapes — disclosed, zero analysis logic)"
                    self._emit(
                        job_id,
                        "python_result",
                        round=round_no,
                        block=bi,
                        exit_code=run["exit_code"],
                        stdout=run["stdout"],
                        stderr=run["stderr"],
                        files=run["files"],
                        duration_ms=run["duration_ms"],
                        code_repaired=run.get("code_repaired", False),
                        transport_fixes=run.get("transport_fixes", []),
                        parse_error=run.get("parse_error"),
                        transport_note=note,
                        interpreter=f"python {sandbox_exec.PYTHON_VERSION}",
                    )
                    summary = (
                        f"--- block {bi}: exit={run['exit_code']} in {run['duration_ms']}ms\n"
                        f"STDOUT:\n{run['stdout'] or '(empty)'}\n"
                        f"STDERR:\n{run['stderr'] or '(empty)'}\n"
                        f"FILES CREATED: {', '.join(run['files']) if run['files'] else '(none)'}"
                    )
                    if note:
                        summary += f"\nHARNESS NOTE: {note}"
                    if run.get("parse_error"):
                        summary += f"\nPARSE ERROR: {run['parse_error']}"
                    round_results.append(summary)
                    for fname in run["files"]:
                        if os.path.splitext(fname)[1].lower() in sandbox_exec.VIEW_EXTENSIONS:
                            rel = self._copy_crop_to_storage(job_id, os.path.join(files_dir, fname), fname)
                            if rel:
                                self._emit(job_id, "crop", url=rel, label=f"AI-written python — round {round_no}.{bi}", source="agentic")
                conversation.append({"role": "exec_result", "text": "\n".join(round_results)})
                first_round = False
                continue  # give the model its execution results next round

            if views:
                first_round = False
                missing = [v for v in views if not sandbox_exec.resolve_view_file(files_dir, v)]
                attached = [v for v in views if v not in missing]
                if attached:
                    conversation.append({"role": "view_image", "name": ", ".join(attached), "text": f"the following files are attached as images in THIS message: {', '.join(attached)}"})
                if missing:
                    conversation.append({
                        "role": "system_note",
                        "text": "YOUR CODE FAILED OR FILES MISSING for: " + ", ".join(missing)
                        + " — the files above were NOT found. Fix your python and re-run.",
                    })
                    self._emit(job_id, "status", stage="python", message=f"VIEW request for missing file(s): {', '.join(missing)}")
                continue  # VIEW images are attached next round

            # text-only reply — a legitimate DIRECT PASS (zero-tool default).
            # Code rounds remain available; the model is never forced to use them.

            # treat as final answer
            if "===JSON===" in reply or "###FINAL TRANSCRIPTION" in reply:
                def _json_retry() -> str:
                    nonlocal input_tokens, output_tokens
                    fs = base_system + (
                        "\n\nCORRECTIVE PASS: your previous answer lacked a parsable ===JSON=== block. "
                        "Output ONLY the ===JSON=== block now (single-line, exactly the schema in the TASK). No prose, no code."
                    )
                    r2 = self._call_vlm(system=fs, prompt=self._round_transcript(conversation, task_prompt), images=[], job_id=job_id)
                    _json_retry.last_in = r2.get("input_tokens", 0)
                    _json_retry.last_out = r2.get("output_tokens", 0)
                    input_tokens += int(r2.get("input_tokens") or 0)
                    output_tokens += int(r2.get("output_tokens") or 0)
                    return r2.get("text") or ""

                payload = self._finalize(
                    reply,
                    model_id="glm-5v-turbo + AI-written python (agentic sandbox)",
                    prompt_version="sindhi_master_og+agentic",
                    thinking=self.thinking_level,
                    in_tokens=input_tokens,
                    out_tokens=output_tokens,
                    engine="glm-5v-turbo (local fallback)",
                    job_id=job_id,
                    retry_fn=_json_retry,
                    image_size=(_local_prepared_size if _local_prepared_size else None),
                )
                return payload
            first_round = False
            conversation.append({"role": "system_note", "text": "Continue: either write more python / VIEW requests, or finish with the mandated sections + ===AUDIT=== + ===JSON===."})

        # rounds exhausted without final answer → one last forced JSON-only pass
        self._emit(job_id, "status", stage="page", message="Round budget reached — forcing final JSON pass")
        final_system = base_system + (
            "\n\nFINAL PASS: output ONLY the ===JSON=== block now (single-line, exactly the schema in the TASK). "
            "No sections, no audit, no code, no prose. Use every reading you have established so far."
        )
        res = self._call_vlm(system=final_system, prompt=self._round_transcript(conversation, task_prompt), images=[], job_id=job_id)
        input_tokens += int(res.get("input_tokens") or 0)
        output_tokens += int(res.get("output_tokens") or 0)
        return self._finalize(
            res.get("text") or "",
            model_id="glm-5v-turbo + AI-written python (agentic sandbox)",
            prompt_version="sindhi_master_og+agentic",
            thinking=self.thinking_level,
            in_tokens=input_tokens,
            out_tokens=output_tokens,
            engine="glm-5v-turbo (local fallback)",
            job_id=job_id,
            image_size=(_local_prepared_size if _local_prepared_size else None),
        )

    # ------------------------------------------------------------------
    # local VLM client (ocr-service on 127.0.0.1:3030)
    # ------------------------------------------------------------------
    def _call_vlm(self, system: str, prompt: str, images: List[Dict[str, str]], job_id: Optional[str]) -> Dict[str, Any]:
        import httpx

        body = {
            "system": system,
            "prompt": prompt,
            "images": images[:4],
            "max_tokens": max(settings.MAX_OUTPUT_TOKENS, 16000),
        }
        try:
            r = httpx.post(f"{settings.OCR_SERVICE_URL.rstrip('/')}/vision", json=body, timeout=180.0)
            r.raise_for_status()
            data = r.json()
            return {
                "text": data.get("text", ""),
                "reasoning_content": data.get("reasoning_content"),
                "input_tokens": data.get("input_tokens", 0),
                "output_tokens": data.get("output_tokens", 0),
            }
        except Exception as e:
            raise GeminiExtractionError(f"Local VLM ocr-service unreachable at {settings.OCR_SERVICE_URL}: {last_exception_str(e)}") from e

    def _round_transcript(self, conversation: List[Dict[str, Any]], task_prompt: str) -> str:
        parts = [f"TASK (with the OUTPUT JSON SCHEMA — never forget it): {task_prompt}", "--- TRANSCRIPT OF YOUR RUN SO FAR ---"]
        for turn in conversation:
            role = turn["role"]
            text = turn.get("text", "")
            if role == "model":
                parts.append(f"YOUR PREVIOUS REPLY:\n{text[-4000:]}")
            elif role == "exec_result":
                parts.append(f"EXECUTION RESULT:\n{turn['text'][:3000]}")
            elif role == "view_image":
                parts.append(f"[images of files '{turn.get('name')}' are attached to THIS message]")
            elif role == "system_note":
                parts.append(f"HARNESS NOTE: {turn['text']}")
        parts.append("YOUR NEXT REPLY:")
        full = "\n\n".join(parts)
        # keep the HEAD (task + schema) and the TAIL (recent rounds); never
        # let mid-transcript growth truncate the schema away
        if len(full) > 14_000:
            head = full[:7_000]
            tail = full[-6_500:]
            full = head + "\n\n[...middle of transcript truncated...]\n\n" + tail
        return full

    def _view_images(self, conversation: List[Dict[str, Any]], files_dir: str) -> List[Dict[str, str]]:
        """Collect VIEW requests from the LAST model reply into base64 images."""
        out: List[Dict[str, str]] = []
        # scan the LAST model reply for VIEW requests
        for turn in reversed(conversation):
            if turn.get("role") == "model":
                _, views, _ = _split_fenced_blocks(turn.get("text", ""))
                for v in views[:4]:
                    p = sandbox_exec.resolve_view_file(files_dir, v)
                    if p:
                        with open(p, "rb") as f:
                            out.append({"mime": "image/png", "base64": base64.b64encode(f.read()).decode("ascii"), "name": v})
                break
        return out

    # ------------------------------------------------------------------
    # finalize + storage helpers
    # ------------------------------------------------------------------
    def _save_crop(self, job_id: Optional[str], b64: str, mime: str) -> Optional[str]:
        try:
            ext = "png" if "png" in (mime or "") else "jpg"
            name = f"crop_{uuid.uuid4().hex[:8]}.{ext}"
            job_key = job_id or "adhoc"
            dirp = os.path.join(settings.STORAGE_DIR, "jobs", job_key, "crops")
            os.makedirs(dirp, exist_ok=True)
            with open(os.path.join(dirp, name), "wb") as f:
                f.write(base64.b64decode(b64))
            # URL is relative to the /storage mount, which exposes the PARENT
            # of STORAGE_DIR (page scans persist "<...>/storage/uploads/..."
            # paths). Rebuild the public path from the real layout instead of
            # assuming a fixed depth.
            return self._storage_public_url(os.path.join(dirp, name))
        except Exception:
            return None

    @staticmethod
    def _storage_public_url(abs_path: str) -> str:
        """Map an absolute storage path to its /storage/... public URL.
        The StaticFiles mount serves the parent of STORAGE_DIR at /storage."""
        parent = os.path.dirname(os.path.abspath(settings.STORAGE_DIR))
        try:
            rel = os.path.relpath(os.path.abspath(abs_path), parent)
        except ValueError:
            rel = os.path.basename(abs_path)
        return "/storage/" + rel.replace(os.sep, "/")

    def _copy_crop_to_storage(self, job_id: Optional[str], src: str, name: str) -> Optional[str]:
        try:
            job_key = job_id or "adhoc"
            dirp = os.path.join(settings.STORAGE_DIR, "jobs", job_key, "crops")
            os.makedirs(dirp, exist_ok=True)
            dst = os.path.join(dirp, name)
            if not os.path.exists(dst):
                import shutil

                shutil.copy2(src, dst)
            return self._storage_public_url(dst)
        except Exception:
            return None

    def _finalize(
        self,
        raw_text: str,
        model_id: str,
        prompt_version: str,
        thinking: str,
        in_tokens: int,
        out_tokens: int,
        engine: str,
        job_id: Optional[str],
        retry_fn: Optional[Any] = None,
        image_size: Optional[Tuple[int, int]] = None,
    ) -> ExtractionResultPayload:
        corrections = _parse_audit_bullets(raw_text)
        for c in corrections:
            self._emit(job_id, "correction", original=c.original, corrected=c.corrected, reason=c.reason, confidence=c.confidence)

        parse_err = {"msg": ""}

        def _try_parse(text: str) -> Optional[ExamPaperExtraction]:
            # _parse_extraction is now self-sufficient: it strips the ===JSON===
            # fence, repairs smart quotes/raw newlines, autocloses truncations
            # and trims to the last complete element before validating.
            try:
                return _parse_extraction(text)
            except GeminiExtractionError as ge:
                parse_err["msg"] = str(ge)[:250]
                return None

        structured = _try_parse(raw_text)
        if structured is None and retry_fn is not None:
            # Hand the retry the ACTUAL validator rejection so the corrective
            # pass fixes the named field instead of repeating the same shape
            # (storm: alternative_readings.0 rejected on every page).
            try:
                setattr(retry_fn, "last_parse_error", parse_err["msg"])
            except Exception:
                pass
            self._emit(job_id, "status", stage="page", message=f"JSON missing/unparsable ({parse_err['msg'][:120]}) — firing one corrective JSON-only retry")
            try:
                raw2 = retry_fn()
                in_tokens += int(getattr(retry_fn, "last_in", 0) or 0)
                out_tokens += int(getattr(retry_fn, "last_out", 0) or 0)
                structured = _try_parse(raw2)
                if structured is None:
                    self._emit(job_id, "status", stage="page", message=f"JSON retry still unparsable: {parse_err['msg'][:200]} | retry raw: {re.sub(r'\s+', ' ', (raw2 or ''))[:220]}")
            except Exception as e:
                err_msg = str(e)
                self._emit(job_id, "status", stage="page", message=f"JSON retry failed: {err_msg[:150]}")
                # Capacity storm killed the corrective pass (503/429 upstream).
                # Give the demand spike one short, bounded window to clear and
                # fire the corrective call once more — losing an otherwise-good
                # page to a stale 503 costs more than the wait.
                # THE +12s LAW (2026-12 mandate: "slow the retry by 12 seconds
                # more"): the corrective-pass window was 8s — now 20s.
                if any(sig in err_msg for sig in ("503", "429", "UNAVAILABLE", "RESOURCE_EXHAUSTED")):
                    time.sleep(20.0)
                    try:
                        raw3 = retry_fn()
                        in_tokens += int(getattr(retry_fn, "last_in", 0) or 0)
                        out_tokens += int(getattr(retry_fn, "last_out", 0) or 0)
                        structured = _try_parse(raw3)
                        if structured is None:
                            self._emit(job_id, "status", stage="page", message=f"JSON retry(2) still unparsable: {parse_err['msg'][:200]}")
                    except Exception as e2:
                        self._emit(job_id, "status", stage="page", message=f"JSON retry(2) failed: {str(e2)[:150]}")
        if structured is None:
            # one corrective retry (same runtime that produced the text)
            snippet = re.sub(r"\s+", " ", raw_text)[:300]
            raise GeminiExtractionError(
                f"Model output contained no parsable ExamPaperExtraction JSON ({parse_err['msg'][:200]}) | raw starts: {snippet}"
            )

        if corrections:
            structured_dict = structured.model_dump()
            structured_dict.setdefault("corrections", [c.model_dump() for c in corrections])
            try:
                structured = ExamPaperExtraction.model_validate(structured_dict)
            except ValidationError:
                pass

        # Uncertainty highlighting pipeline: sanitize the model's own
        # "did not understand" flags (quote must exist verbatim in the doc
        # text; bbox clamped to the 0-1000 Gemini convention), assign stable
        # ids and surface the count on the live stream.
        unc = _sanitize_uncertainties(structured, image_size=image_size)
        if unc:
            try:
                sd = structured.model_dump()
                sd["uncertainties"] = unc
                structured = ExamPaperExtraction.model_validate(sd)
            except ValidationError:
                pass
            self._emit(
                job_id,
                "uncertainty",
                count=len(unc),
                items=[
                    {"id": u["id"], "quote": u["quote"], "reason": u["reason"], "confidence": u["confidence"]}
                    for u in unc[:10]
                ],
            )

        cost = (in_tokens * 0.00000015) + (out_tokens * 0.00000060)
        self._emit(
            job_id,
            "usage",
            input_tokens=in_tokens,
            output_tokens=out_tokens,
            model=model_id,
            engine=engine,
        )
        return ExtractionResultPayload(
            model_id=model_id,
            prompt_version=prompt_version,
            thinking_level=thinking,
            execution_time_seconds=0.0,
            input_tokens=in_tokens,
            output_tokens=out_tokens,
            cost_usd_estimate=round(cost, 6),
            verbatim_transcription=_verbatim_from_sections(structured),
            extraction=structured,
            raw_response_text=raw_text,
            corrections=corrections,
            engine=engine,
        )
