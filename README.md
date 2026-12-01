# QuillBytes: Handwritten Sindhi Document Automation SaaS

**QuillBytes** is a production-minded SaaS platform designed for examination boards, schools, and educational institutions in Sindh, Pakistan, to digitize batches of handwritten Sindhi documents (exam papers, marksheets, attendance registers) and generate structured, publication-grade Sindhi PDFs.

The core guiding principle is:
> **"Correct it once. Store the verified correction. Use that knowledge to reduce future errors for the same institution."**

---

## 1. Key Features

- **Multi-Image Batch Upload & Quality Inspection**: Upload multi-page batches (JPEG, PNG, WebP). Automatic EXIF rotation, blur scoring, deskewing, illumination normalization (CLAHE), and perceptual hash duplicate detection.
- **Heuristic Page Ordering**: Proposes page sequences using Eastern Arabic numerals (`۱, ۲, ۳...`), Western numerals, and section continuation headings (`حصو پهريون`, `حصو ٻيون`), with user confirmation before extraction.
- **Vision Extraction with Gemini 3.5 Flash**: Powered by the official `google-genai` Python SDK with `medium` thinking budget and code execution tool call support for sub-region visual inspection. Fails cleanly with clear errors if `GEMINI_API_KEY` is missing.
- **Natural Layout-Preserving Schema**: Follows the natural formatting of the physical paper (exam sections, questions, handwritten student answers, marks, rubrics, and marginal notes) instead of forcing rigid grids.
- **Deterministic Domain Validation**: Out-of-LLM math checks (sum of question marks vs total paper marks), bounds checks, date validation, and qualitative confidence classification (`high`, `medium`, `low`).
- **Dual-Pane Human Review Workspace**: Side-by-side high-resolution scan viewer (with zoom, pan, and original vs preprocessed toggles) and right-to-left Sindhi field editor.
- **ChatGPT-Style Institutional Memory Manager**: Card-based AI memory engine with categories (Handwriting Confusion, School Aliases, Spelling Preferences, Date Formats, Rules), search, inline editing, active/inactive toggles, delete, and audit provenance.
- **Pure-Python Sindhi PDF Engine**: ReportLab + embedded SIL Lateef font + bidirectional cursive reshaping (100% self-contained across Windows and Linux with zero external C-library dependencies).
- **Direct Exports**: Immediate one-click downloads for PDF, structured JSON, and CSV marksheet data.
- **Groq Research Reports (`openai/gpt-oss-120b`)**: one single call — `browser_search` gathers and verifies real cited sources, `code_interpreter` runs every probability number in Python (never mental math), and the validated JSON renders into a deterministic, print-ready A4 report sheet. Attach `.txt` / `.pdf` / `.docx` source files; BYOK via the `X-Groq-Key` header or server-side `GROQ_API_KEY`.

---

## 2. Architecture Overview

```
QuillBytes Architecture:
Frontend:   Next.js 16 App Router, React 19, TypeScript, Tailwind CSS
Backend:    Python 3.12, FastAPI, SQLAlchemy 2.0 (Dual SQLite / PostgreSQL engine)
AI Vision:  Google Gemini 3.5 Flash (google-genai SDK, Thinking, Code Execution)
AI Research: Groq openai/gpt-oss-120b (browser_search + code_interpreter, strict JSON -> A4)
Typography: SIL Lateef Regular TTF (assets/fonts/Lateef-Regular.ttf), arabic-reshaper, python-bidi
Validation: Pydantic v2 + Deterministic Domain Math Checkers
Storage:    Local filesystem / S3-compatible private object store
```

---

## 3. Quick Start Guide

### Prerequisites
- Python `3.12+`
- Node.js `20+` or `26+` and npm

### 1. Backend Setup
```bash
# From workspace root:
cd a:\QuillBytes

# Copy environment variables
cp .env.example .env

# Configure your GEMINI_API_KEY in .env
# GEMINI_API_KEY=your_key_here
# GEMINI_MODEL=gemini-3.5-flash

# Run FastAPI backend
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```
Backend API will be accessible at `http://localhost:8000` with interactive Swagger docs at `http://localhost:8000/docs`.

### 2. Frontend Setup
```bash
# In a new terminal window:
cd a:\QuillBytes\frontend

# Install dependencies (already completed)
npm install

# Start Next.js development server
npm run dev
```
Frontend will be running at `http://localhost:3000`.

---

## 4. Running Automated Tests

Run the complete backend test suite (24 unit & integration tests covering image preprocessing, heuristic page ordering, Gemini provider, deterministic validation, institutional memory, and Sindhi PDF generation):

```bash
python -m pytest backend/tests -v
```

Run the benchmark evaluation harness on held-out Sindhi fixtures:
```bash
python evaluation/run_eval.py
```

Build the Next.js production bundle:
```bash
cd frontend
npm run build
```

---

## 5. System Prompts & Customization Rules

- OCR System Instruction: Version-controlled at `prompts/sindhi_ocr_system.md`.
- Durable Project Invariants: Documented in root `AGENTS.md`.

---

## 6. Security, Privacy & Spending Limits

- `GEMINI_API_KEY` is kept server-side only; never leaked into client bundles or URLs.
- `GROQ_API_KEY` likewise server-side only (teachers may send their own key per request as the `X-Groq-Key` header — it is never stored server-side or logged). Never commit either key.
- Document images are stored in access-controlled storage directories.
- Requests enforce exponential backoff with jitter and hard page limits (max 50 pages per batch).
- Application-level spending budget (`MONTHLY_BUDGET_USD=50.0`) alerts and circuit-breaks excessive requests.
