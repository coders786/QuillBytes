import pytest
from fastapi.testclient import TestClient
import os
import io
import tempfile
import cv2
import numpy as np

from app.main import app
from app.database import Base, engine, SessionLocal
from app.models.batch import Batch, DocumentPage
from app.models.extraction import ExtractionResult

client = TestClient(app)

@pytest.fixture(autouse=True)
def setup_db():
    Base.metadata.create_all(bind=engine)
    yield
    # Keep db clean

def create_synthetic_image_bytes(text: str = "Test") -> bytes:
    img = np.full((300, 300, 3), 255, dtype=np.uint8)
    cv2.putText(img, text, (30, 150), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 2)
    success, encoded = cv2.imencode(".jpg", img)
    return encoded.tobytes()

def test_complete_batch_api_lifecycle():
    # 1. Health check
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "healthy"

    # 2. Upload batch with two pages
    img1 = create_synthetic_image_bytes("Page 1 Sindhi")
    img2 = create_synthetic_image_bytes("Page 2 Sindhi")

    files = [
        ("files", ("page_01.jpg", io.BytesIO(img1), "image/jpeg")),
        ("files", ("page_02.jpg", io.BytesIO(img2), "image/jpeg")),
    ]
    data = {
        "title": "BISE Larkana Examination 2026",
        "template_type": "exam_paper"
    }
    headers = {"x-institution-id": "test-bise-larkana"}

    upload_res = client.post("/api/batches", data=data, files=files, headers=headers)
    assert upload_res.status_code == 201
    batch_json = upload_res.json()
    batch_id = batch_json["id"]
    assert batch_json["total_pages"] == 2
    assert len(batch_json["pages"]) == 2

    # 3. Test manual reorder
    p1_id = batch_json["pages"][0]["id"]
    p2_id = batch_json["pages"][1]["id"]
    reorder_payload = {
        "pages": [
            {"page_id": p1_id, "sequence_order": 2},
            {"page_id": p2_id, "sequence_order": 1},
        ]
    }
    reorder_res = client.post(f"/api/batches/{batch_id}/reorder", json=reorder_payload, headers=headers)
    assert reorder_res.status_code == 200
    reordered_pages = reorder_res.json()["pages"]
    assert next(p for p in reordered_pages if p["id"] == p2_id)["sequence_order"] == 1
    assert next(p for p in reordered_pages if p["id"] == p1_id)["sequence_order"] == 2

    # 4. Inject sample extraction for page to test review & field correction
    db = SessionLocal()
    ext_page = db.query(DocumentPage).filter_by(id=p2_id).first()
    sample_extraction = ExtractionResult(
        page_id=ext_page.id,
        model_id="gemini-3.5-flash",
        verbatim_transcription="امتحاني ڪاپي سنڌي",
        structured_data={
            "header": {
                "institution_name_verbatim": "گورنمينٽ بوائز هاءِ اسڪول",
                "exam_title": "ساليانو امتحان ۲۰۲۶",
                "subject_name": "سنڌي لازمي",
                "total_marks": 50.0,
                "obtained_marks": 40.0
            },
            "sections": [
                {
                    "section_title": "حصو پهريون",
                    "items": [
                        {
                            "question_number": "سوال ۱",
                            "question_text_verbatim": "سوال ۱",
                            "student_answer_verbatim": "غلط يا نامڪمل جواب",
                            "assigned_marks": 50.0,
                            "obtained_marks": 40.0,
                            "confidence": "high"
                        }
                    ]
                }
            ]
        },
        overall_confidence="high"
    )
    db.add(sample_extraction)
    db.commit()
    db.close()

    # 5. Fetch extraction review data
    get_ext_res = client.get(f"/api/batches/{batch_id}/pages/{p2_id}/extraction", headers=headers)
    assert get_ext_res.status_code == 200
    assert get_ext_res.json()["structured_data"]["header"]["exam_title"] == "ساليانو امتحان ۲۰۲۶"

    # 6. Apply human correction with promotion to institutional memory
    correction_payload = {
        "field_path": "header.subject_name",
        "original_value": "سنڌي لازمي",
        "corrected_value": "سنڌي لازمي (پهريون ڪاغذ)",
        "promoted_to_memory": True,
        "memory_category": "spelling_preference",
        "memory_title": "Subject Canonical Preference"
    }
    patch_res = client.patch(
        f"/api/batches/{batch_id}/pages/{p2_id}/fields",
        json=correction_payload,
        headers=headers
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["structured_data"]["header"]["subject_name"] == "سنڌي لازمي (پهريون ڪاغذ)"
    assert patch_res.json()["promoted_memory_id"] is not None

    # Verify promoted memory is searchable
    mem_list_res = client.get("/api/memory?search=Canonical", headers=headers)
    assert mem_list_res.status_code == 200
    assert len(mem_list_res.json()) >= 1

    # 7. Approve batch
    approve_res = client.post(f"/api/batches/{batch_id}/approve", headers=headers)
    assert approve_res.status_code == 200
    assert approve_res.json()["status"] == "approved"

    # 8. Generate PDF
    pdf_res = client.post(f"/api/batches/{batch_id}/pdf", headers=headers)
    assert pdf_res.status_code == 200
    assert pdf_res.json()["status"] == "pdf_generated"

    # 9. Download PDF, JSON, and CSV
    dl_pdf = client.get(f"/api/batches/{batch_id}/download/pdf", headers=headers)
    assert dl_pdf.status_code == 200
    assert dl_pdf.headers["content-type"] == "application/pdf"
    assert len(dl_pdf.content) > 1000

    dl_json = client.get(f"/api/batches/{batch_id}/download/json", headers=headers)
    assert dl_json.status_code == 200
    assert "سنڌي لازمي (پهريون ڪاغذ)" in dl_json.text
    assert "student_name" not in dl_json.text and "roll_number" not in dl_json.text

    dl_csv = client.get(f"/api/batches/{batch_id}/download/csv", headers=headers)
    assert dl_csv.status_code == 200
    assert "School,Paper / Exam" in dl_csv.text
    assert "Roll Number" not in dl_csv.text and "Student Name" not in dl_csv.text
