"""
Vercel Python Serverless entrypoint for the SonarDocs FastAPI backend.

The platform imports this module and looks for an ASGI `app` object.
All backend routes (including SSE /api/jobs/{id}/events and /storage) are
served by the FastAPI application; vercel.json rewrites every path here.

Serverless specifics (see api/requirements.txt + project env vars):
- DATABASE_URL points at /tmp (ephemeral per instance; Fluid keeps the
  instance warm between requests).
- STORAGE_DIR / GENERATED_PDF_DIR likewise live under /tmp.
- OCR_FALLBACK_ENABLED=false: the local ocr-service fallback runtime is a
  sandbox-only component; production runs the native Gemini pipeline.
"""

import os
import sys

_API_DIR = os.path.dirname(os.path.abspath(__file__))
_BACKEND_ROOT = os.path.dirname(_API_DIR)
if _BACKEND_ROOT not in sys.path:
    sys.path.insert(0, _BACKEND_ROOT)
os.chdir(_BACKEND_ROOT)

from app.main import app  # noqa: E402  (ASGI application exposed for Vercel)
