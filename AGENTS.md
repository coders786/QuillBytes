# AGENTS.md: QuillBytes Engineering Guidelines & Invariants

## 1. Project Mission & Core Invariant
QuillBytes digitizes handwritten Sindhi educational records (exam papers, marksheets, attendance rolls) and renders validated, publication-ready Sindhi PDFs.
> **Core Principle**: Correct it once. Store the verified correction. Use that knowledge to reduce future errors for the same institution.

## 2. Invariants & Rules of Engagement
- **Sindhi Script Specificity**: Sindhi uses 52 letters in Sindhi-Arabic script with specific dot configurations (e.g. `ٻ, ڄ, ڃ, ٽ, ٺ, ڀ, ڦ, ڌ, ڏ, ڍ, ڙ`). Never substitute Urdu or Arabic orthography for Sindhi.
- **Visual Evidence First**: The model must transcribe visible strokes on the uploaded image. Never invent missing marks, names, or totals to satisfy grammar or mathematical checks.
- **Dual Representation**: Preserve verbatim transcription separately from normalized values.
- **Tenant Isolation**: All institutional memory, document uploads, and batches are strictly scoped by `institution_id`. Cross-tenant data leakage is strictly forbidden.
- **ChatGPT-Style Memory Engine**: Memory entries are auditable cards with categories, active toggles, and human provenance. Only human-verified corrections can be promoted to permanent institutional memory.
- **Security & Budget Limits**: `GEMINI_API_KEY` is kept server-side only. Do not expose keys in frontend bundles or logs. Enforce request timeouts, bounded retries with jitter, and spending limits.
- **Self-Contained PDF Generation**: Use ReportLab with embedded SIL Lateef / Scheherazade New font and bidirectional cursive shaping. Avoid external OS-level GTK/Pango dependencies.

## 3. Technology Stack & Environment
- **Backend**: Python 3.12, FastAPI, SQLAlchemy 2.0, Pydantic v2, OpenCV, Pillow, ReportLab.
- **AI Model**: `gemini-3.5-flash` via official `google-genai` SDK with `medium` thinking budget and code execution tool calls.
- **Database**: SQLite for zero-friction local development; PostgreSQL/Supabase for production via `DATABASE_URL`.
- **Frontend**: Next.js 15, TypeScript, Tailwind CSS, Lucide Icons.

## 4. Test Commands
- Backend Tests: `pytest backend/tests -v`
- Evaluation Harness: `python evaluation/run_eval.py`
