#!/usr/bin/env python3
"""Seed ONE compose session carrying a 2-page Class-6 Science test as an
html A4 artifact (2 versions) into the backend SQLite — the deterministic
E2E fixture for the Chunk-4 card editor. Plain sqlite3, no ORM."""

import json
import sqlite3
import uuid
from datetime import datetime, timezone

DB = "/home/z/repos/QuillBytes/backend/quillbytes.db"

PAGE_HEAD = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Class 6 Science Test</title><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
@page { size: A4; margin: 0; }
body { font-family: Georgia, 'Times New Roman', serif; color: #111; }
.page { width: 210mm; height: 297mm; padding: 14mm 16mm; position: relative; page-break-after: always; overflow: hidden; }
.page:last-child { page-break-after: auto; }
.school { text-align: center; font-size: 15pt; font-weight: bold; letter-spacing: 0.5mm; }
.exam { text-align: center; font-size: 11.5pt; margin-top: 2mm; }
.meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin-top: 4mm; border-bottom: 1pt solid #333; padding-bottom: 2mm; }
h2 { font-size: 12.5pt; margin: 5mm 0 2mm; border-bottom: 0.6pt dotted #666; padding-bottom: 1mm; }
.q { font-size: 11pt; margin: 2.2mm 0; line-height: 1.45; }
.opt { font-size: 10.5pt; margin: 1mm 0 1mm 6mm; }
.foot { position: absolute; bottom: 8mm; left: 16mm; right: 16mm; font-size: 9pt; color: #555; display: flex; justify-content: space-between; }
</style></head><body>
"""

def page(body: str, foot: str) -> str:
    return f'<div class="page">{body}<div class="foot"><span>Class 6 — Science</span><span>{foot}</span></div></div>'

V1_BODY = PAGE_HEAD + page("""
<div class="school">CITY PUBLIC SCHOOL</div>
<div class="exam">First Terminal Examination — 2026</div>
<div class="meta"><span>Class: VI</span><span>Subject: Science</span><span>Time: 1 Hour</span><span>Marks: 40</span></div>
<h2>Section A — Multiple Choice Questions (10 Marks)</h2>
<p class="q">Q1. The basic unit of life is: (1 mark)</p>
<p class="opt">a) Tissue</p>
<p class="opt">b) Cell</p>
<p class="opt">c) Organ</p>
<p class="opt">d) System</p>
<p class="q">Q2. Which gas do plants absorb during photosynthesis? (1 mark)</p>
<p class="opt">a) Oxygen</p>
<p class="opt">b) Nitrogen</p>
<p class="opt">c) Carbon dioxide</p>
<p class="opt">d) Hydrogen</p>
<p class="q">Q3. The process by which water changes into vapour is called: (1 mark)</p>
<p class="opt">a) Condensation</p>
<p class="opt">b) Evaporation</p>
<p class="opt">c) Freezing</p>
<p class="opt">d) Melting</p>
<h2>Section B — Short Questions (20 Marks)</h2>
<p class="q">Q4. Define photosynthesis and write its balanced word equation. (4 marks)</p>
<p class="q">Q5. Name the three states of matter with one example of each. (3 marks)</p>
<p class="q">Q6. What is the function of the human heart? (3 marks)</p>
""", "Page 1") + page("""
<p class="q">Q7. Draw a labelled diagram of a plant cell. (5 marks)</p>
<p class="q">Q8. Why do we need to eat food containing vitamins? (3 marks)</p>
<h2>Section C — Fill in the Blanks (10 Marks)</h2>
<p class="q">Q9. The powerhouse of the cell is the __________. (2 marks)</p>
<p class="q">Q10. Water freezes at __________ degrees Celsius. (2 marks)</p>
<p class="q">Q11. Green plants make their own food by the process of __________. (2 marks)</p>
<p class="q">Q12. The lungs take in __________ and give out __________. (2 marks)</p>
<p class="q">Q13. The largest planet of our solar system is __________. (2 marks)</p>
<div style="margin-top: 10mm; text-align: right; font-size: 11pt;">Good luck! — The Science Teacher</div>
""", "Page 2") + "</body></html>"

# v2: one question deliberately reworded (so version flipping shows a real diff)
V2_BODY = V1_BODY.replace(
    "Q6. What is the function of the human heart? (3 marks)",
    "Q6. Describe the main function of the human heart in three lines. (3 marks)",
)

def artifact(v1: str, v2: str) -> dict:
    now = datetime.now(timezone.utc).isoformat()
    return {
        "kind": "html",
        "doc_id": "doc_1",
        "template": "exam",
        "title": "Class 6 Science Test",
        "language": "english",
        "html": v2,
        "versions": [
            {"v": 1, "note": "AI draft", "origin": "author", "at": now, "html": v1},
            {"v": 2, "note": "Card editor", "origin": "editor", "at": now, "html": v2},
        ],
        "current": 2,
        "pages": 2,
    }

PAPER = {
    "header": {
        "institution_name_verbatim": "CITY PUBLIC SCHOOL",
        "exam_title": "Class 6 Science Test",
        "class_or_grade": "VI",
        "subject_name": "Science",
        "date_or_session": "First Terminal 2026",
        "total_marks": 40,
    },
    "sections": [
        {"section_title": "Section A — MCQ", "section_instructions": "Attempt all", "items": []},
        {"section_title": "Section B — Short", "section_instructions": "", "items": []},
    ],
}

NOW_TS = datetime.now(timezone.utc).isoformat()

sid = str(uuid.uuid4())
row = {
    "id": sid,
    "institution_id": "default-institution",
    "title": "Class 6 Science Test",
    "language": "english",
    "mode": "chat",
    "messages": json.dumps([
        {"role": "teacher", "text": "Make me a class 6 science test", "meta": None},
        {
            "role": "assistant",
            "text": "Here's your document — aap ka test tayyar hai!",
            "meta": {
                "tool_events": [
                    {
                        "type": "paper_composed",
                        "questions": 13,
                        "total_marks": 40,
                        "ts": NOW_TS,
                    },
                    {
                        "type": "document_created",
                        "doc_id": "doc_1",
                        "version": 2,
                        "title": "Class 6 Science Test",
                        "pages": 2,
                        "ts": NOW_TS,
                        "summary": "Aap ka Class 6 Science test — 2 pages, 40 marks",
                    },
                ]
            },
        },
    ]),
    "paper_json": json.dumps(PAPER),
    "document_json": json.dumps(artifact(V1_BODY, V2_BODY)),
    "intake_json": None,
    "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
    "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
}

con = sqlite3.connect(DB)
cur = con.cursor()
cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='compose_sessions'")
if not cur.fetchone():
    raise SystemExit("compose_sessions table missing — run the backend once first")
cur.execute(
    "INSERT INTO compose_sessions (id, institution_id, title, language, mode, messages, paper_json, document_json, intake_json, created_at, updated_at) "
    "VALUES (:id, :institution_id, :title, :language, :mode, :messages, :paper_json, :document_json, :intake_json, :created_at, :updated_at)",
    row,
)
con.commit()
print("SEEDED", sid)
con.close()
