from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Header, status, BackgroundTasks
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
import os
import shutil
import uuid
import json
import csv
import io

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
from app.services.gemini_provider import GeminiDocumentProvider, GeminiAuthError, GeminiExtractionError
from app.services.validator import validate_exam_paper
from app.services.memory_engine import InstitutionalMemoryService
from app.services.pdf_generator import generate_sindhi_pdf

router = APIRouter(prefix="/batches", tags=["Batches & Documents"])

SYSTEM_PROMPT_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "prompts", "sindhi_ocr_system.md"))

def load_system_instruction() -> str:
    if os.path.exists(SYSTEM_PROMPT_PATH):
        with open(SYSTEM_PROMPT_PATH, "r", encoding="utf-8") as f:
            return f.read()
    return "You are an expert handwritten Sindhi OCR system. Extract text faithfully."

def get_current_institution_id(x_institution_id: Optional[str] = Header(None)) -> str:
    return x_institution_id or "default-institution"

@router.post("", response_model=BatchResponse, status_code=status.HTTP_201_CREATED)
async def create_batch_and_upload_pages(
    title: str = Form(...),
    template_type: str = Form("exam_paper"),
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
            processed_file_path=proc_path,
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
        raise HTTPException(status_code=404, detail="Batch not found")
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
        raise HTTPException(status_code=404, detail="Batch not found")

    page_dict = {p.id: p for p in batch.pages}
    for item in req.pages:
        if item.page_id in page_dict:
            page_dict[item.page_id].sequence_order = item.sequence_order
            page_dict[item.page_id].is_order_confirmed = True

    batch.status = "ordering_confirmed"
    db.commit()
    db.refresh(batch)
    return batch

def execute_batch_extraction(batch_id: str, institution_id: str):
    """Worker logic for Gemini extraction and deterministic validation."""
    from app.database import SessionLocal
    db = SessionLocal()
    try:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if not batch:
            return

        batch.status = "extracting"
        db.commit()

        # Load system instruction and active tenant memory
        sys_prompt = load_system_instruction()
        active_memory = InstitutionalMemoryService.compile_active_context(db, institution_id)

        provider = GeminiDocumentProvider()

        # Process each page in confirmed sequence order
        pages = sorted(batch.pages, key=lambda x: x.sequence_order)
        for page in pages:
            # Skip if already extracted
            if page.extraction:
                continue

            # Target the processed image if available, else original
            img_to_extract = page.processed_file_path or page.file_path
            payload = provider.extract_document(
                image_path=img_to_extract,
                system_instruction=sys_prompt,
                institutional_context=active_memory
            )

            # Run deterministic validation
            issues = validate_exam_paper(payload.extraction)
            flags_json = [i.model_dump() for i in issues]

            overall_conf = "high"
            if any(i.severity == "error" for i in issues):
                overall_conf = "low"
            elif any(i.severity == "warning" for i in issues):
                overall_conf = "medium"

            extraction_rec = ExtractionResult(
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
                validation_flags=flags_json,
                is_reviewed=False
            )
            db.add(extraction_rec)
            db.commit()

        batch.status = "needs_review"
        db.commit()

    except GeminiAuthError as gae:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if batch:
            batch.status = "failed"
            batch.error_message = str(gae)
            db.commit()
    except Exception as e:
        batch = db.query(Batch).filter(Batch.id == batch_id).first()
        if batch:
            batch.status = "failed"
            batch.error_message = f"Extraction error: {str(e)}"
            db.commit()
    finally:
        db.close()

@router.post("/{batch_id}/extract", response_model=BatchResponse)
def trigger_batch_extraction(
    batch_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    """Triggers background Gemini 3.5 Flash extraction."""
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")

    batch.status = "extracting"
    db.commit()

    background_tasks.add_task(execute_batch_extraction, batch.id, institution_id)
    return batch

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
from sqlalchemy.orm.attributes import flag_modified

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
        raise HTTPException(status_code=404, detail="Batch not found")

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
        raise HTTPException(status_code=404, detail="Batch not found")

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    extractions = []
    for p in pages:
        if p.extraction and p.extraction.structured_data:
            extractions.append(ExamPaperExtraction.model_validate(p.extraction.structured_data))

    if not extractions:
        raise HTTPException(status_code=400, detail="No extracted data found to generate PDF")

    pdf_filename = f"sonardocs_{batch.id}.pdf"
    pdf_out = os.path.join(settings.GENERATED_PDF_DIR, pdf_filename)
    generate_sindhi_pdf(extractions, pdf_out, institution_title=batch.title)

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
        raise HTTPException(status_code=404, detail="Batch not found")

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
        headers={"Content-Disposition": f"attachment; filename={batch.title.replace(' ', '_')}.json"}
    )

@router.get("/{batch_id}/download/csv")
def download_batch_csv(
    batch_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id)
):
    batch = db.query(Batch).filter(Batch.id == batch_id, Batch.institution_id == institution_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")

    pages = sorted(batch.pages, key=lambda x: x.sequence_order)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Page", "Roll Number", "Student Name", "Subject", "Total Marks", "Obtained Marks", "Question", "Answer", "Marks"])

    for p in pages:
        if p.extraction and p.extraction.structured_data:
            s_data = p.extraction.structured_data
            hdr = s_data.get("header", {})
            roll = hdr.get("roll_number", "")
            student = hdr.get("student_name", "")
            subj = hdr.get("subject_name", "")
            tot = hdr.get("total_marks", "")
            obt = hdr.get("obtained_marks", "")

            sections = s_data.get("sections", [])
            for sec in sections:
                for item in sec.get("items", []):
                    q = item.get("question_text_verbatim", "")
                    a = item.get("student_answer_verbatim", "")
                    m = item.get("obtained_marks", "")
                    writer.writerow([p.sequence_order, roll, student, subj, tot, obt, q, a, m])

    output.seek(0)
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={batch.title.replace(' ', '_')}.csv"}
    )
