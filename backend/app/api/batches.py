from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Header, Query, status, BackgroundTasks
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
import os
import re
import shutil
import uuid
import json
import csv
import io
import time
from datetime import datetime, timezone

from app.database import get_db
from app.config import settings
from app.models.batch import Batch, DocumentPage
from app.models.extraction import ExtractionResult, FieldCorrectionAudit
from app.schemas.batch import (
    BatchResponse,
    DocumentPageResponse,
    PageReorderRequest,
    FieldCorrectionRequest,
)
from app.schemas.extraction import ExamPaperExtraction
from app.services.image_processing import process_page_image
from app.services.page_ordering import propose_batch_page_order
from app.services.gemini_provider import GeminiDocumentProvider, GeminiAuthError, GeminiExtractionError, EngineDeadlineExceeded, BatchCancelled, rebuild_payload_after_audit
from app.ai.keys import BYOK_KEY_VAR, sanitize_user_key as _sanitize_user_key
from app.services.validator import validate_exam_paper
from app.services.memory_engine import InstitutionalMemoryService
from app.services.pdf_generator import generate_sindhi_pdf
from app.services.paper_html import build_paper_html


def _content_disposition(title: str, ext: str) -> str:
    """RFC 5987 Content-Disposition for any title — Sindhi/Urdu school names
    are common, but HTTP headers are latin-1 only. ASCII fallback + UTF-8
    filename* keep the download working (and correctly named) for both."""
    from urllib.parse import quote
    ascii_name = re.sub(r"[^A-Za-z0-9._-]+", "_", str(title or "paper")).strip("_") or "paper"
    utf8_name = quote(f"{title}.{ext}", safe="")
    return f"attachment; filename=\"{ascii_name}.{ext}\"; filename*=UTF-8''{utf8_name}"

router = APIRouter(prefix="/batches", tags=["Batches & Documents"])

# Prompts live at repo-root prompts/ (local dev & repo checkout). In the
# serverless bundle the backend source is staged under one tree, so fall back
# to backend/prompts (staged copy) when the repo-root dir is not present.
_BACKEND_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PROMPTS_CANDIDATES = [
    os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "prompts")),
    os.path.join(_BACKEND_ROOT, "prompts"),
]
PROMPTS_DIR = next((p for p in PROMPTS_CANDIDATES if os.path.isdir(p)), PROMPTS_CANDIDATES[0])
MASTER_OG_PATH = os.path.join(PROMPTS_DIR, "sindhi_ocr_master_full.md")
MASTER_V4_PATH = os.path.join(PROMPTS_DIR, "sindhi_ocr_master_v4.md")
MASTER_V3_PATH = os.path.join(PROMPTS_DIR, "sindhi_ocr_master_v3.md")
ADDENDUM_PATH = os.path.join(PROMPTS_DIR, "runtime_addendum.md")
SYSTEM_PROMPT_PATH = os.path.join(PROMPTS_DIR, "sindhi_ocr_system.md")
SITUATIONS_DIR = os.path.join(PROMPTS_DIR, "situations")

# Honest 404 story: storage is per-instance (SQLite under /tmp), so a server
# restart or a Vercel redeploy rotates instances and earlier batches vanish.
# The old bare "Batch not found" read like a bug — this explains the actual
# mechanics and the way out.
BATCH_GONE_DETAIL = (
    "Batch not found on this server instance — a restart or redeploy rotates "
    "isolated per-instance storage, so batches created before it are gone. "
    "Re-create the batch from the Batches page."
)

# Paper language support: each language has its own master prompt; situation
# articles (pre-written OCR situation handling) inject by language and subject.
ALLOWED_LANGUAGES = ("sindhi", "urdu", "english")
ALLOWED_SUBJECTS = ("general", "mathematics")
MASTER_BY_LANGUAGE = {
    "sindhi": MASTER_OG_PATH,
    "urdu": os.path.join(PROMPTS_DIR, "urdu_ocr_master_v1.md"),
    "english": os.path.join(PROMPTS_DIR, "english_ocr_master_v1.md"),
}
SITUATION_BY_LANGUAGE = {"urdu": "urdu.md", "english": "english.md"}
SITUATION_BY_SUBJECT = {"mathematics": "maths.md"}

# Execution modes (per-run): standard = production pipeline as documented;
# hyper = HYPER-THINK (excessive integral reasoning + more python tool
# calls + deep audit + python certainty score). Whitelisted server-side.
ALLOWED_MODES = ("standard", "hyper")

def _validate_mode_or_400(mode: Optional[str]) -> Optional[str]:
    """Normalize + validate the `mode` query param. None/""/"standard" → None
    (engine default); "hyper" → "hyper". Anything else is an honest 400 —
    silently ignoring a typo'd mode would run the WRONG pipeline."""
    if mode is None or not mode.strip():
        return None
    m = mode.strip().lower()
    if m in ("hyper", "hyper_think", "hyperthink"):
        return "hyper"
    if m in ("standard", "normal", "fast"):
        return None
    raise HTTPException(
        status_code=400,
        detail=f"Unknown mode '{mode}'. Supported: standard, hyper",
    )


def _read_file(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""

def _compress_system_prompt(text: str) -> str:
    """User directive: the system prompt carries ZERO decorative formatting.
    Strips horizontal rules, emoji/symbol ornaments, list bullet markers and
    every blank line; collapses whitespace runs. Functional tokens the parsers
    rely on (###SECTION headings, ===AUDIT===, ===JSON===) survive because only
    standalone decoration lines are removed."""
    t = text
    t = re.sub(r"^[ \t]*([-*=_=~]{3,})[ \t]*$", "", t, flags=re.MULTILINE)  # standalone rule lines
    t = re.sub(r"[\u26a0\u2705\u274c\u2713\u2717\u2b50\ud83d\udccc\ud83d\udd27\u2022\u2605\u2192]+", " ", t)  # emoji/ornaments
    t = re.sub(r"^[ \t]*[-\u2022][ \t]+", "", t, flags=re.MULTILINE)  # bullet markers
    t = re.sub(r"[ \t]+\n", "\n", t)  # trailing spaces
    t = re.sub(r"\n{2,}", "\n", t)  # blank lines gone
    t = re.sub(r"[ \t]{2,}", " ", t)  # space runs
    return t.strip()


def load_system_instruction(language: str = "sindhi", subject: str = "general") -> str:
    """Per-language master prompt + runtime addendum + pre-written situation
    articles. Language selects the master; sindhi runs the ORIGINAL full
    deep-research master prompt (sindhi_ocr_master_full.md, byte-verbatim,
    50,742 chars — user directive: its commanding achieved the highest
    extraction success rate; the condensed v4/v3 rule-list versions made the
    model guess by rules instead of reading with meaning, and the OG's stray
    spaces/symbols are already fixed deterministically by the verbatim-text
    sanitizer in code). Fallback chain: OG -> v4 -> v3 -> sindhi_ocr_system.
    The OG master is embedded WITHOUT the decoration compression — its exact
    wording and structure are the commanding that works. Non-sindhi masters
    and situation articles stay compressed as before."""
    language = language if language in ALLOWED_LANGUAGES else "sindhi"
    subject = subject if subject in ALLOWED_SUBJECTS else "general"
    try:
        master_path = MASTER_BY_LANGUAGE.get(language, MASTER_V4_PATH)
        master = _read_file(master_path)
        if language == "sindhi":
            if not master:
                master = _read_file(MASTER_V4_PATH)
            if not master:
                master = _read_file(MASTER_V3_PATH)
        if not master:
            master = _read_file(SYSTEM_PROMPT_PATH)
        if master:
            parts = [
                "MASTER PROMPT (verbatim, highest priority — apply exactly as written):",
                master,
                f"RUNTIME ADDENDUM:\n{_read_file(ADDENDUM_PATH)}",
            ]
            lang_article = SITUATION_BY_LANGUAGE.get(language)
            if lang_article:
                parts.append(f"ACTIVE SITUATION ARTICLE — {language.upper()} (follow it for every reading decision):\n{_read_file(os.path.join(SITUATIONS_DIR, lang_article))}")
            subj_article = SITUATION_BY_SUBJECT.get(subject)
            if subj_article:
                parts.append(f"ACTIVE SITUATION ARTICLE — {subject.upper()} (follow it for every reading decision):\n{_read_file(os.path.join(SITUATIONS_DIR, subj_article))}")
            assembled = "\n".join(parts)
            if language == "sindhi" and master_path == MASTER_OG_PATH and master == _read_file(MASTER_OG_PATH):
                return assembled  # OG commanding ships VERBATIM — never compressed
            return _compress_system_prompt(assembled)
    except Exception:
        pass
    return "You are an expert handwritten exam-paper OCR system. Extract text faithfully."

def get_current_institution_id(x_institution_id: Optional[str] = Header(None)) -> str:
    return x_institution_id or "default-institution"

@router.post("", response_model=BatchResponse, status_code=status.HTTP_201_CREATED)
async def create_batch_and_upload_pages(
    title: str = Form(...),
    template_type: str = Form("exam_paper"),
    language: str = Form("sindhi"),
    subject: str = Form("general"),
    files: List[UploadFile] = File(...),
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """
    Accepts a batch of unordered handwritten page photographs.
    Preprocesses images, checks quality, and proposes an initial page order.
    """
    if len(files) == 0:
        raise HTTPException(status_code=400, detail="At least one image file is required")
    if len(files) > settings.MAX_PAGES_PER_BATCH:
        raise HTTPException(status_code=400, detail=f"Maximum pages per batch is {settings.MAX_PAGES_PER_BATCH}")

    # Validate image extensions
    allowed_exts = {".jpg", ".jpeg", ".png", ".webp"}
    for f in files:
        ext = os.path.splitext(f.filename or "")[1].lower()
        if ext not in allowed_exts:
            raise HTTPException(status_code=400, detail=f"Unsupported format '{ext}'. Allowed: JPEG, PNG, WebP.")

    # Create Batch Record
    batch = Batch(
        institution_id=institution_id,
        title=title,
        template_type=template_type,
        language=language if language in ALLOWED_LANGUAGES else "sindhi",
        subject=subject if subject in ALLOWED_SUBJECTS else "general",
        status="preprocessing",
        total_pages=len(files)
    )
    db.add(batch)
    db.commit()
    db.refresh(batch)

    batch_dir = os.path.join(settings.STORAGE_DIR, batch.id)
    orig_dir = os.path.join(batch_dir, "originals")
    proc_dir = os.path.join(batch_dir, "processed")
    os.makedirs(orig_dir, exist_ok=True)
    os.makedirs(proc_dir, exist_ok=True)

    page_records = []
    seen_hashes = set()

    for idx, uploaded_file in enumerate(files):
        safe_name = f"page_{idx+1:02d}_{os.path.basename(uploaded_file.filename)}"
        orig_path = os.path.join(orig_dir, safe_name)
        proc_path = os.path.join(proc_dir, safe_name)

        # Save immutable original
        with open(orig_path, "wb") as buffer:
            shutil.copyfileobj(uploaded_file.file, buffer)
        
        file_size = os.path.getsize(orig_path)

        # Execute preprocessing pipeline
        proc_result = process_page_image(orig_path, proc_path)

        # Duplicate check within batch
        is_dup = proc_result["perceptual_hash"] in seen_hashes
        seen_hashes.add(proc_result["perceptual_hash"])

        doc_page = DocumentPage(
            batch_id=batch.id,
            original_filename=uploaded_file.filename,
            file_path=orig_path,
            processed_file_path=proc_result.get("processed_file_path") or proc_path,
            file_size_bytes=file_size,
            image_width=proc_result["processed_width"],
            image_height=proc_result["processed_height"],
            sequence_order=idx + 1,
            blur_score=proc_result["blur_score"],
            skew_angle=proc_result["skew_angle"],
            is_blurry=proc_result["is_blurry"],
            is_duplicate=is_dup,
            perceptual_hash=proc_result["perceptual_hash"],
            preprocessing_log=proc_result["transformations_applied"]
        )
        db.add(doc_page)
        page_records.append(doc_page)

    db.commit()

    # Run page-ordering heuristic
    pages_for_ordering = [
        {"id": p.id, "original_filename": p.original_filename, "text_hint": p.original_filename}
        for p in page_records
    ]
    proposed_order = propose_batch_page_order(pages_for_ordering)
    order_map = {item["page_id"]: item for item in proposed_order}

    for p in page_records:
        if p.id in order_map:
            p.sequence_order = order_map[p.id]["proposed_sequence_order"]
            p.suggested_page_number = order_map[p.id]["suggested_page_number"]
            p.order_confidence = order_map[p.id]["order_confidence"]
            p.order_evidence = order_map[p.id]["order_evidence"]

    batch.status = "preprocessed"
    db.commit()
    db.refresh(batch)
    return batch

@router.get("", response_model=List[BatchResponse])
def list_batches(
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    return db.query(Batch).filter(Batch.institution_id == institution_id).order_by(Batch.created_at.desc()).all()

@router.get("/{batch_id}", response_model=BatchResponse)
def get_batch(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)
    return batch

@router.post("/{batch_id}/reorder", response_model=BatchResponse)
def confirm_or_update_page_order(
    batch_id: str,
    req: PageReorderRequest,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """Allows user to manually reorder pages before extraction."""
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    page_dict = {p.id: p for p in batch.pages}
    for item in req.pages:
        if item.page_id in page_dict:
            page_dict[item.page_id].sequence_order = item.sequence_order
            page_dict[item.page_id].is_order_confirmed = True

    batch.status = "ordering_confirmed"
    db.commit()
    db.refresh(batch)
    return batch

def execute_batch_extraction(
    batch_id: str,
    institution_id: str,
    job_id: Optional[str] = None,
    model_override: Optional[str] = None,
    thinking_override: Optional[str] = None,
    deadline: Optional[float] = None,
    fresh: bool = False,
    mode: Optional[str] = None,
    user_key: str = "",
):
    """Worker logic for Gemini extraction and deterministic validation.

    `user_key` is the teacher's BYOK Gemini key (X-Gemini-Key header) — it
    is armed as this run's ONLY key (contextvar) and handed to the provider
    explicitly, so every page of OCR bills the teacher's quota.

    `deadline` is the serverless JOB BUDGET: an absolute time.time() after
    which the run must stop honestly. When unset it is derived from
    ENGINE_JOB_DEADLINE_SECONDS, defaulting to 255s on Vercel (the platform
    kills the invocation at ~300s; observed live 2026-11-02: the daemon
    thread died mid-engine-call WITHOUT running any except, leaving the
    batch stuck 'extracting' and the console 'running' forever). Exceeding
    the budget raises EngineDeadlineExceeded, which lands in the dedicated
    handler below and produces a REAL failure state + console error event.

    `fresh` (Run OCR again on a completed batch): re-extract EVERY page —
    pages with an existing stored result get that result REPLACED in place
    instead of being skipped. `False` keeps resume semantics (already
    extracted pages are skipped, never paid twice).

    `mode`: "hyper" engages HYPER-THINK — excessive integral reasoning
    (thinking forced to high), a RAISED python tool budget for the model,
    a DEEP-thinking audit round, and per-page python page-quality reports
    + a deterministic certainty (surity) score computed by
    app/services/certainty.py.

    Per page, the pipeline is: PYTHON PAGE-QUALITY REPORT (measures the
    exact image, briefs the model) → extraction → AI AUDIT ROUND (user
    mandate: the model must find its own mistakes) → deterministic
    validation → PYTHON CERTAINTY SCORE (evidence-weighted surity 0-100,
    stored on the row + streamed to the console). Budget/cancel guarded
    throughout; a failed audit NEVER fails the page.
    """
    from app.services import ocr_stream

    # BRING YOUR OWN KEY — arm the contextvar so any engine-side path that
    # selects keys inside this worker thread lands on the teacher's own
    # quota (the provider also gets the key explicitly).
    own_key = (user_key or "").strip()
    if own_key:
        BYOK_KEY_VAR.set(own_key)

    if deadline is None:
        try:
            budget_s = float(
                os.environ.get("ENGINE_JOB_DEADLINE_SECONDS")
                or ("255" if os.environ.get("VERCEL") else "0")
            )
        except (TypeError, ValueError):
            budget_s = 0.0
        deadline = (time.time() + budget_s) if budget_s > 0 else None

    from app.database import SessionLocal
    db = SessionLocal()
    try:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if not batch:
            return

        batch.status = "extracting"
        db.commit()

        # Load system instruction for this batch's language/subject and active
        # tenant memory
        sys_prompt = load_system_instruction(
            (batch.language or "sindhi"),
            (batch.subject or "general"),
        )
        active_memory = InstitutionalMemoryService.compile_active_context(db, institution_id)

        # LEXICON VOCABULARY (built once per batch run — zero tokens): the
        # institution's approved extractions are the ground-truth word list;
        # below the calibration floor the guard stays silent by design.
        _lexicon_vocab = set()
        try:
            from app.services import lexicon_guard as _lexicon_build
            vocab_rows = (
                db.query(ExtractionResult.structured_data)
                .join(DocumentPage, ExtractionResult.page_id == DocumentPage.id)
                .join(Batch, DocumentPage.batch_id == Batch.id)
                .filter(
                    Batch.institution_id == institution_id,
                    Batch.status.in_(["approved", "pdf_generated"]),
                )
                .order_by(ExtractionResult.id.desc())
                .limit(_lexicon_build.MAX_VOCAB_PAGES)
                .all()
            )
            _lexicon_vocab = _lexicon_build.collect_approved_vocabulary(vocab_rows)
            if job_id and len(_lexicon_vocab) >= _lexicon_build.CALIBRATION_FLOOR:
                ocr_stream.emit(
                    job_id,
                    "status",
                    stage="lexicon",
                    message=f"Lexicon guard armed — {len(_lexicon_vocab)}-word vocabulary from this institution's approved papers",
                )
        except Exception:
            _lexicon_vocab = set()

        provider = GeminiDocumentProvider(
            api_key=(user_key or None),
            model_override=model_override,
            thinking_override=thinking_override,
            language=(batch.language or "sindhi"),
            mode=mode,
        )
        # getattr-defensive: stub providers in tests / third-party subclasses
        # may predate the hyper-think mode attribute.
        provider_mode = getattr(provider, "mode", "standard")
        hyper = provider_mode == "hyper"

        # Process each page in confirmed sequence order
        pages = sorted(batch.pages, key=lambda x: x.sequence_order)
        total = len(pages)
        done = 0
        if job_id and fresh and any(p.extraction for p in pages):
            ocr_stream.emit(
                job_id,
                "status",
                stage="queued",
                message=(
                    "Fresh re-run: every page will be re-extracted and the current "
                    "results REPLACED (Run OCR again)"
                ),
            )
        if job_id:
            ocr_stream.emit(job_id, "status", stage="queued", message=f"Batch '{batch.title}' — {total} page(s) queued")
        for page in pages:
            # Skip if already extracted (retry = resume from saved progress);
            # a FRESH run (re-run on a completed batch) re-extracts everything.
            if page.extraction and not fresh:
                continue

            # USER CANCEL guard: stop BEFORE dispatching anything new. The
            # engine call already in flight is allowed to finish (its result
            # is kept), but no further request is sent — the whole point of
            # the Cancel button: let the user stop a run and change the
            # model before manually retrying.
            if job_id and ocr_stream.is_cancel_requested(job_id):
                raise BatchCancelled(
                    f"user cancelled before page {page.sequence_order}/{total} — "
                    f"{done} page(s) already saved"
                )

            # Job-budget guard: stop honestly BEFORE Vercel kills us silently.
            if deadline and time.time() > deadline:
                raise EngineDeadlineExceeded(
                    f"Engine job budget exhausted before page {page.sequence_order}/{total} — "
                    f"{done} page(s) saved so far; retry the batch to resume from saved progress"
                )

            if job_id:
                ocr_stream.emit(job_id, "status", stage="page", page_no=page.sequence_order, total_pages=total, filename=page.original_filename, message=f"Page {page.sequence_order}/{total}: {page.original_filename}")

            # Target the processed image if available, else original
            img_to_extract = page.processed_file_path or page.file_path

            # PYTHON TOOL #1 — PAGE QUALITY REPORT: measure the exact image
            # (resolution/sharpness/contrast/brightness) and brief the model
            # where to distrust fluency. Deterministic, ~free, never fatal.
            page_quality: Optional[dict] = None
            try:
                from app.services.certainty import compute_page_quality_report
                page_quality = compute_page_quality_report(img_to_extract)
                if job_id and page_quality.get("summary"):
                    ocr_stream.emit(
                        job_id,
                        "status",
                        stage="quality",
                        message=f"Python page-quality report — {page_quality['summary']}",
                    )
            except Exception:
                page_quality = None

            # SMALL-AI THINKING ROUTER: a tiny flash-lite call judges page
            # difficulty (clean vs messy) — clean pages run thinking=LOW (much
            # faster), everything else keeps the engine default. Skipped when
            # the user manually selected a thinking level (their choice wins).
            routed_thinking: Optional[str] = None
            if not thinking_override:
                try:
                    routed_thinking = provider.route_thinking_level(
                        img_to_extract,
                        page_quality=page_quality,
                        job_id=job_id,
                        deadline=deadline,
                        cancel_check=(lambda: ocr_stream.is_cancel_requested(job_id)) if job_id else None,
                    )
                except BatchCancelled:
                    raise
                except Exception:
                    routed_thinking = None

            payload = provider.extract_document(
                image_path=img_to_extract,
                system_instruction=sys_prompt,
                institutional_context=active_memory,
                job_id=job_id,
                deadline=deadline,
                cancel_check=(lambda: ocr_stream.is_cancel_requested(job_id)) if job_id else None,
                page_quality=page_quality,
                **({"thinking_level_override": routed_thinking} if routed_thinking else {}),
            )

            # ZOOM RE-READ (uncertainty-driven, deterministic): flagged words
            # are re-read from full-resolution crops in ONE batched call and
            # merged verbatim. Runs BEFORE the audit so the auditor verifies
            # the corrected readings. Never fails the page.
            try:
                zoomed = provider.zoom_reread_document(
                    img_to_extract,
                    payload.extraction,
                    job_id=job_id,
                    deadline=deadline,
                    cancel_check=(lambda: ocr_stream.is_cancel_requested(job_id)) if job_id else None,
                )
                if zoomed is not None:
                    payload.extraction = zoomed
            except BatchCancelled:
                raise
            except Exception:
                if job_id:
                    ocr_stream.emit(job_id, "status", stage="zoom", message="Zoom re-read skipped (error) — first-pass readings kept")

            # AI AUDIT ROUND (user mandate: "it must run an audit round to find
            # its own mistakes"). One focused second pass over the same page:
            # self-corrects wrong readings, recovers missing content and
            # RE-GROUNDS every uncertainty bbox (the fix for misplaced
            # highlights). Budget/cancel guarded inside; a failed or skipped
            # audit NEVER fails the page — the first-pass result is kept.
            # getattr-defensive for stub providers in tests: the routed
            # thinking kwarg travels only when the router actually fired.
            audit_kwargs = dict(
                image_path=img_to_extract,
                structured=payload.extraction,
                system_instruction=sys_prompt,
                job_id=job_id,
                deadline=deadline,
                cancel_check=(lambda: ocr_stream.is_cancel_requested(job_id)) if job_id else None,
            )
            if routed_thinking:
                audit_kwargs["thinking_level_override"] = routed_thinking
            audited, _audit_summary = provider.audit_document(**audit_kwargs)
            if audited is not None:
                payload = rebuild_payload_after_audit(payload, audited)

            # LEXICON GUARD (zero-token, deterministic): flag words never seen
            # in this institution's APPROVED papers as amber uncertainties —
            # a fluent-hallucination tripwire. Never rewrites anything.
            try:
                from app.services import lexicon_guard as _lexicon
                new_sd, flagged = _lexicon.flag_unfamiliar_words(
                    payload.extraction.model_dump(), _lexicon_vocab
                )
                if flagged:
                    payload.extraction = ExamPaperExtraction.model_validate(new_sd)
                    if job_id:
                        ocr_stream.emit(
                            job_id,
                            "status",
                            stage="lexicon",
                            message=f"Lexicon guard: {flagged} word(s) not seen in approved papers flagged for review (nothing rewritten)",
                        )
            except Exception:
                pass

            # Run deterministic validation
            issues = validate_exam_paper(payload.extraction)
            flags_json = [i.model_dump() for i in issues]
            if job_id:
                for i in issues:
                    ocr_stream.emit(job_id, "validator", message=f"{i.field_path}: {i.message}", severity=i.severity)

            # PYTHON TOOL #2 — CERTAINTY (SURITY) SCORE: a deterministic,
            # evidence-weighted 0-100 measurement computed by
            # app/services/certainty.py from validator issues, review flags,
            # uncertainty confidences, item bands and audit-round
            # corrections. Stored on the row and streamed to the console so
            # the human sees the app's OWN measurement next to the model's
            # self-assessed confidence.
            certainty: Optional[dict] = None
            try:
                from app.services.certainty import compute_certainty_report
                certainty = compute_certainty_report(
                    payload.extraction,
                    issues,
                    _audit_summary if audited is not None else None,
                    mode=provider_mode,
                )
                if job_id:
                    ocr_stream.emit(
                        job_id,
                        "certainty",
                        score=certainty["score"],
                        band=certainty["band"],
                        message=(
                            f"Python certainty score: {certainty['score']}/100 ({certainty['band'].upper()}) — "
                            + ("; ".join(f"{f['factor']} {'+' if f['penalty'] < 0 else '-'}{abs(f['penalty'])}" for f in certainty["factors"][:4]) or "no evidence penalties")
                        ),
                    )
            except Exception:
                certainty = None

            overall_conf = "high"
            if any(i.severity == "error" for i in issues):
                overall_conf = "low"
            elif any(i.severity == "warning" for i in issues):
                overall_conf = "medium"

            # FRESH re-run (Run OCR again): REPLACE the stored result in place —
            # stable row id, human-correction history stays attached, no
            # orphan rows. First run: INSERT as before.
            existing_rec = page.extraction
            if existing_rec is not None:
                existing_rec.model_id = payload.model_id
                existing_rec.prompt_version = payload.prompt_version
                existing_rec.thinking_level = payload.thinking_level
                existing_rec.execution_time_seconds = payload.execution_time_seconds
                existing_rec.input_tokens = payload.input_tokens
                existing_rec.output_tokens = payload.output_tokens
                existing_rec.cost_usd_estimate = payload.cost_usd_estimate
                existing_rec.verbatim_transcription = payload.verbatim_transcription
                existing_rec.structured_data = payload.extraction.model_dump()
                existing_rec.overall_confidence = overall_conf
                existing_rec.certainty_score = float(certainty["score"]) if certainty else None
                existing_rec.certainty_json = certainty
                existing_rec.validation_flags = flags_json
                existing_rec.is_reviewed = False
            else:
                db.add(ExtractionResult(
                    page_id=page.id,
                    model_id=payload.model_id,
                    prompt_version=payload.prompt_version,
                    thinking_level=payload.thinking_level,
                    execution_time_seconds=payload.execution_time_seconds,
                    input_tokens=payload.input_tokens,
                    output_tokens=payload.output_tokens,
                    cost_usd_estimate=payload.cost_usd_estimate,
                    verbatim_transcription=payload.verbatim_transcription,
                    structured_data=payload.extraction.model_dump(),
                    overall_confidence=overall_conf,
                    certainty_score=float(certainty["score"]) if certainty else None,
                    certainty_json=certainty,
                    validation_flags=flags_json,
                    is_reviewed=False
                ))
            db.commit()
            done += 1

        batch.status = "needs_review"
        db.commit()
        if job_id:
            ocr_stream.emit(job_id, "status", stage="done", result={"elapsed_seconds": 0, "pages": done}, message=f"Extraction complete — {done} page(s) saved")
            ocr_stream.set_status(job_id, "done")

    except BatchCancelled as bc:
        # USER CANCEL: a deliberate stop, not a malfunction. Whatever is
        # already extracted STAYS saved (retry resumes from it). The batch
        # ends 'failed' (workflow vocabulary for 'needs your attention')
        # with an honest message; the console gets a terminal 'cancelled'
        # event so it shows CANCELLED — not LIVE, not an error.
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        saved = 0
        if batch:
            saved = sum(1 for p in batch.pages if p.extraction)
            batch.status = "failed"
            batch.error_message = (
                f"Cancelled by user — {saved} page(s) already extracted are saved. "
                "Change the model or thinking level if needed, then Extract again to resume."
            )
            db.commit()
        if job_id:
            ocr_stream.emit(
                job_id,
                "status",
                stage="cancelled",
                message=(
                    f"Run cancelled by user — {saved} page(s) saved, nothing more will be sent. "
                    "Change the model, then Extract to resume."
                ),
            )
            ocr_stream.set_status(job_id, "cancelled")
    except EngineDeadlineExceeded as de:
        # Job budget exhausted — the run MUST end as a visible failure, not a
        # silent serverless kill. Pages already extracted stay saved (resume).
        # error_message keeps the technical story (tests pin the "deadline"
        # substring); the console event gets a HUMAN translation of the two
        # known flavors (capacity-storm burn-out vs genuine over-run).
        raw = str(de)
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if batch:
            batch.status = "failed"
            batch.error_message = f"Engine deadline: {raw}"
            db.commit()
        if job_id:
            if "capacity" in raw:
                friendly = (
                    "Google's AI service is overloaded right now (503/429) — the engine kept "
                    "retrying until this run's time budget (~255s) ran out. Nothing is wrong "
                    "with your document. Wait a few minutes, then Retry, or switch model in "
                    "Settings (3.8 ↔ 3.7 Flash use different capacity pools)."
                )
            else:
                friendly = (
                    "This run's time budget ran out before the engine could finish. Progress "
                    "is saved — Retry continues from where it stopped, or switch model in Settings."
                )
            ocr_stream.emit(
                job_id,
                "status",
                stage="error",
                message=f"⏱ {friendly}",
            )
            ocr_stream.set_status(job_id, "error")
    except GeminiAuthError as gae:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if batch:
            batch.status = "failed"
            batch.error_message = str(gae)
            db.commit()
        if job_id:
            ocr_stream.emit(job_id, "status", stage="error", message=str(gae))
            ocr_stream.set_status(job_id, "error")
    except Exception as e:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if batch:
            batch.status = "failed"
            batch.error_message = f"Extraction error: {str(e)}"
            db.commit()
        if job_id:
            ocr_stream.emit(job_id, "status", stage="error", message=f"Extraction error: {str(e)[:300]}")
            ocr_stream.set_status(job_id, "error")
    finally:
        db.close()

@router.post("/{batch_id}/extract", response_model=BatchResponse)
def trigger_batch_extraction(
    batch_id: str,
    background_tasks: BackgroundTasks,
    model: Optional[str] = Query(None, description="Gemini model override (whitelisted)"),
    thinking_level: Optional[str] = Query(None, description="Thinking level: low | medium | high"),
    fresh: bool = Query(False, description="Run OCR again on a completed batch: re-extract every page and REPLACE stored results"),
    mode: Optional[str] = Query(None, description="Execution mode: standard (default) | hyper — HYPER-THINK: excessive integral reasoning, raised python tool budget, deep audit, certainty score"),
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """Triggers background Gemini extraction (legacy, no stream)."""
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)
    mode_norm = _validate_mode_or_400(mode)

    batch.status = "extracting"
    db.commit()

    # Same request-time warmup as the stream path (no job stream to report to)
    own_key = _sanitize_user_key(x_gemini_key)
    try:
        from app.services.gemini_provider import warm_gemini_runtime
        page_paths = [p.processed_file_path or p.file_path for p in sorted(batch.pages, key=lambda x: x.sequence_order)]
        warm_gemini_runtime(page_paths, extra_keys=[own_key] if own_key else None)
    except Exception:
        pass

    background_tasks.add_task(
        execute_batch_extraction,
        batch.id,
        institution_id,
        None,
        model,
        thinking_level,
        None,
        fresh,
        mode_norm,
        own_key,
    )
    return batch

@router.post("/{batch_id}/extract-stream")
def trigger_batch_extraction_stream(
    batch_id: str,
    model: Optional[str] = Query(None, description="Gemini model override (whitelisted)"),
    thinking_level: Optional[str] = Query(None, description="Thinking level: low | medium | high"),
    retry: bool = Query(False, description="Force (re)start even when the batch says 'extracting' — for consoles stuck on a silently-killed run"),
    fresh: bool = Query(False, description="Run OCR again on a COMPLETED batch: re-extract every page, REPLACE the stored results (keep for resume semantics when unset)"),
    mode: Optional[str] = Query(None, description="Execution mode: standard (default) | hyper — HYPER-THINK: excessive integral reasoning (thinking forced to high), RAISED python tool budget (6 code rounds / 20 crops), deep-thinking audit round, python page-quality report and a deterministic certainty (surity) score"),
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """Triggers extraction as a transparent JOB: returns {job_id}; every
    thought, AI-written python block, execution result, crop, correction,
    audit-round event and validator flag streams via GET /api/jobs/{job_id}/events (SSE).
    Accepts optional `model`, `thinking_level` and `mode` query params for
    per-run engine selection (validated server-side against whitelists).
    mode="hyper" engages HYPER-THINK: excessive integral reasoning (thinking
    forced to high), a RAISED python tool budget (6 code rounds / 20 crops),
    a deep-thinking audit round, a python page-quality report and a
    deterministic certainty (surity) score.

    STUCK-BATCH RECOVERY: a run killed by the serverless cap (before the
    deadline guard existed) leaves batch.status='extracting' forever, which
    used to 409 every re-trigger. Now a re-run is allowed when (a) the
    client passes retry=true, (b) the batch has been 'extracting' for over
    10 minutes (max honest runtime is ~255s, so anything older is
    definitionally dead), or (c) the client passes fresh=true (Run OCR
    again). Pages already extracted are SKIPPED — a retry resumes from
    saved progress instead of paying for the same page twice; only
    fresh=true re-extracts and replaces completed results.

    COMPLETED batches (needs_review / approved / pdf_generated) may ALWAYS
    re-run: with fresh=true every stored result is replaced (the user can
    change the model first — manual, never automatic)."""
    from app.services import ocr_stream

    mode_norm = _validate_mode_or_400(mode)

    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)
    if batch.status == "extracting":
        updated = batch.updated_at
        if updated and updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        age_s = (datetime.now(timezone.utc) - updated).total_seconds() if updated else 0
        stale = age_s > 600
        if not (retry or stale or fresh):
            raise HTTPException(
                status_code=409,
                detail="Extraction already running for this batch — if the console is stuck, pass ?retry=true to force a re-run",
            )
        if stale and not (retry or fresh):
            ocr_stream_note = f"Stale run detected ({int(age_s)}s in 'extracting' with no result) — recovering"
        elif fresh:
            ocr_stream_note = "Run OCR again: fresh re-run — every page re-extracted, current results replaced"
        else:
            ocr_stream_note = "Retry requested — resuming from saved progress"
    else:
        ocr_stream_note = (
            "Run OCR again: fresh re-run — every page re-extracted, current results replaced"
            if fresh and any(p.extraction for p in batch.pages)
            else ""
        )

    job_id = ocr_stream.new_job_id()
    ocr_stream.set_status(job_id, "running")
    selection_note = ""
    if model or thinking_level:
        selection_note = f" (model={model or 'engine default'}, thinking={thinking_level or 'engine default'})"
    ocr_stream.emit(job_id, "status", stage="queued", message=f"Job {job_id} accepted for batch '{batch.title}'{selection_note}")
    if mode_norm == "hyper":
        ocr_stream.emit(
            job_id,
            "status",
            stage="queued",
            message=(
                "⚡ HYPER-THINK MODE requested — the engine will reason integrally (thinking=high), "
                "spend up to 6 python code rounds / 20 crops per page, run a deep-thinking audit "
                "round, and compute a python certainty (surity) score. Slower by design."
            ),
        )
    if ocr_stream_note:
        ocr_stream.emit(job_id, "status", stage="queued", message=ocr_stream_note)

    batch.status = "extracting"
    db.commit()

    # BRING YOUR OWN KEY — read once here (request thread); it warms the
    # teacher's client below and rides the worker as its ONLY key.
    own_key = _sanitize_user_key(x_gemini_key)

    # COLD-START CPU GUARD: pre-pay SDK import + all API-key clients + page
    # image encodes HERE, inside the request, while Vercel Fluid gives this
    # invocation full CPU. The worker thread runs on heavily throttled CPU
    # after the response returns (measured live: 108s SDK import + 75s per
    # client + 19s image encode vs ~1.5s total here).
    try:
        from app.services.gemini_provider import warm_gemini_runtime
        page_paths = [p.processed_file_path or p.file_path for p in sorted(batch.pages, key=lambda x: x.sequence_order)]
        warm = warm_gemini_runtime(page_paths, extra_keys=[own_key] if own_key else None)
        ocr_stream.emit(
            job_id,
            "status",
            stage="engine",
            message=(
                f"Runtime warmup complete in {warm.get('seconds', '?')}s — SDK + "
                f"{warm.get('clients', 0)} API-key client(s) + {warm.get('images', 0)} image payload(s) pre-built at request CPU"
            ),
        )
    except Exception as we:
        ocr_stream.emit(job_id, "status", stage="engine", message=f"Runtime warmup skipped: {str(we)[:120]}")

    thread = threading.Thread(
        target=execute_batch_extraction,
        args=(batch.id, institution_id, job_id, model, thinking_level, None, fresh, mode_norm, own_key),
        daemon=True,
        name=f"extract-{job_id}",
    )
    thread.start()
    return {"job_id": job_id, "batch_id": batch.id, "status_url": f"/api/jobs/{job_id}/events", "log_url": f"/api/jobs/{job_id}/log"}

@router.get("/{batch_id}/pages/{page_id}/extraction")
def get_page_extraction(
    batch_id: str,
    page_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    page = db.query(DocumentPage).filter(DocumentPage.id == page_id, DocumentPage.batch_id == batch_id).first()
    if not page or not page.extraction:
        raise HTTPException(status_code=404, detail="Extraction result not found for this page")
    
    return {
        "page_id": page.id,
        "filename": page.original_filename,
        "sequence_order": page.sequence_order,
        "processed_file_path": page.processed_file_path,
        "model_id": page.extraction.model_id,
        "verbatim_transcription": page.extraction.verbatim_transcription,
        "structured_data": page.extraction.structured_data,
        "overall_confidence": page.extraction.overall_confidence,
        "certainty_score": page.extraction.certainty_score,
        "certainty": page.extraction.certainty_json,
        "validation_flags": page.extraction.validation_flags,
        "is_reviewed": page.extraction.is_reviewed,
        "corrections": [
            {
                "field_path": c.field_path,
                "original_value": c.original_value,
                "corrected_value": c.corrected_value,
                "promoted_to_memory": c.promoted_to_memory,
                "created_at": c.created_at
            }
            for c in page.extraction.corrections
        ]
    }

import copy
import threading
from sqlalchemy.orm.attributes import flag_modified

from app.services import ocr_stream

@router.patch("/{batch_id}/pages/{page_id}/fields")
def update_page_field_and_correct(
    batch_id: str,
    page_id: str,
    req: FieldCorrectionRequest,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """
    Applies human correction to an extracted field and optionally promotes to institutional memory.
    """
    page = db.query(DocumentPage).filter(DocumentPage.id == page_id, DocumentPage.batch_id == batch_id).first()
    if not page or not page.extraction:
        raise HTTPException(status_code=404, detail="Extraction result not found")

    ext_rec = page.extraction
    structured = copy.deepcopy(ext_rec.structured_data)

    # Apply edit to nested dictionary
    parts = req.field_path.split(".")
    curr = structured
    for p in parts[:-1]:
        if p.isdigit():
            curr = curr[int(p)]
        else:
            curr = curr.setdefault(p, {})
    last_key = int(parts[-1]) if parts[-1].isdigit() else parts[-1]
    curr[last_key] = req.corrected_value

    ext_rec.structured_data = structured
    flag_modified(ext_rec, "structured_data")
    ext_rec.is_reviewed = True

    # Audit log
    audit = FieldCorrectionAudit(
        extraction_id=ext_rec.id,
        field_path=req.field_path,
        original_value=req.original_value,
        corrected_value=req.corrected_value,
        promoted_to_memory=req.promoted_to_memory,
        reviewer_user_id="reviewer"
    )
    db.add(audit)

    # Optional promotion to Institutional Memory
    promoted_memory = None
    if req.promoted_to_memory and req.original_value:
        promoted_memory = InstitutionalMemoryService.promote_field_correction(
            db=db,
            institution_id=institution_id,
            batch_id=batch_id,
            page_id=page_id,
            key_pattern=req.original_value,
            canonical_value=req.corrected_value,
            category=req.memory_category or "handwriting_confusion",
            title=req.memory_title or f"Verified Correction: {req.original_value}"
        )

    # Re-run validator
    validated_schema = ExamPaperExtraction.model_validate(structured)
    new_issues = validate_exam_paper(validated_schema)
    ext_rec.validation_flags = [i.model_dump() for i in new_issues]

    db.commit()
    db.refresh(ext_rec)

    return {
        "status": "updated",
        "structured_data": ext_rec.structured_data,
        "validation_flags": ext_rec.validation_flags,
        "promoted_memory_id": promoted_memory.id if promoted_memory else None
    }

@router.post("/{batch_id}/approve", response_model=BatchResponse)
def approve_batch(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """Approves batch after human review."""
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    batch.status = "approved"
    db.commit()
    db.refresh(batch)
    return batch

@router.post("/{batch_id}/pdf", response_model=BatchResponse)
def generate_batch_pdf(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """Compiles the verified multi-page Sindhi PDF in confirmed page sequence."""
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    extractions = []
    for p in pages:
        if p.extraction and p.extraction.structured_data:
            extractions.append(ExamPaperExtraction.model_validate(p.extraction.structured_data))

    if not extractions:
        raise HTTPException(status_code=400, detail="No extracted data found to generate PDF")

    pdf_filename = f"quillbytes_{batch.id}.pdf"
    pdf_out = os.path.join(settings.GENERATED_PDF_DIR, pdf_filename)
    generate_sindhi_pdf(
        extractions, pdf_out,
        institution_title=batch.title,
        language=(batch.language or "sindhi"),
    )

    batch.pdf_path = pdf_out
    batch.status = "pdf_generated"
    db.commit()
    db.refresh(batch)
    return batch

@router.get("/{batch_id}/download/pdf")
def download_batch_pdf(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch or not batch.pdf_path or not os.path.exists(batch.pdf_path):
        raise HTTPException(status_code=404, detail="Generated PDF not found")
    
    return FileResponse(
        batch.pdf_path,
        media_type="application/pdf",
        filename=f"{batch.title.replace(' ', '_')}.pdf"
    )

@router.get("/{batch_id}/download/json")
def download_batch_json(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    export_data = {
        "batch_id": batch.id,
        "title": batch.title,
        "institution_id": batch.institution_id,
        "pages": [
            {
                "page_number": p.sequence_order,
                "original_filename": p.original_filename,
                "data": p.extraction.structured_data if p.extraction else None
            }
            for p in pages
        ]
    }
    return Response(
        content=json.dumps(export_data, ensure_ascii=False, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": _content_disposition(batch.title, "json")}
    )

@router.get("/{batch_id}/download/csv")
def download_batch_csv(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    output = io.StringIO()
    writer = csv.writer(output)
    # QUESTION-LAYER export only — school name, paper name, date and marks
    # (user mandate). Answers / awarded marks / student identity are never
    # exported; options and printed translation lines are question content.
    writer.writerow(["Page", "School", "Paper / Exam", "Class", "Subject", "Date", "Total Marks", "Question", "Options", "Translation", "Marks"])

    for p in pages:
        if p.extraction and p.extraction.structured_data:
            s_data = p.extraction.structured_data
            hdr = s_data.get("header", {})
            school = hdr.get("institution_name_normalized") or hdr.get("institution_name_verbatim", "")
            paper = hdr.get("exam_title", "")
            klass = hdr.get("class_or_grade", "")
            subj = hdr.get("subject_name", "")
            date = hdr.get("date_or_session", "")
            tot = hdr.get("total_marks", "")

            sections = s_data.get("sections", [])
            for sec in sections:
                for item in sec.get("items", []):
                    q = item.get("question_text_verbatim", "")
                    opts = " | ".join(str(o) for o in (item.get("options") or []) if o)
                    tr = item.get("translation_verbatim", "") or ""
                    m = item.get("assigned_marks", "")
                    writer.writerow([p.sequence_order, school, paper, klass, subj, date, tot, q, opts, tr, m])

    output.seek(0)
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": _content_disposition(batch.title, "csv")}
    )

@router.get("/{batch_id}/extractions")
def list_batch_extractions(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """All pages' structured extractions in confirmed print order.

    Feeds the frontend HTML/CSS paper preview (board-style, questions only —
    the preview component re-applies the same paper_rules guards client-side).
    """
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    return [
        {
            "page_id": p.id,
            "sequence_order": p.sequence_order,
            "structured_data": (p.extraction.structured_data if p.extraction else None),
        }
        for p in pages
    ]

@router.get("/{batch_id}/download/html")
def download_batch_html(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """Standalone board-style HTML question paper (self-contained CSS file).

    Same questions-only mandate as the PDF: solved/answer content is filtered
    by services/paper_rules.py inside services/paper_html.py — the browser
    print dialog turns it into an A4 paper directly.
    """
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail=BATCH_GONE_DETAIL)

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    extractions = []
    for p in pages:
        if p.extraction and p.extraction.structured_data:
            extractions.append(ExamPaperExtraction.model_validate(p.extraction.structured_data))
    if not extractions:
        raise HTTPException(status_code=400, detail="No extracted data found to generate HTML paper")

    html_doc = build_paper_html(
        extractions,
        institution_title=batch.title,
        language=(batch.language or "sindhi"),
    )
    return Response(
        content=html_doc,
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": _content_disposition(batch.title, "html")}
    )
