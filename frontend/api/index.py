"""
Vercel Python Serverless entrypoint for the QuillBytes FastAPI backend.

The platform imports this module and looks for an ASGI `app` object.
All backend routes (including SSE /api/jobs/{id}/events and /storage) are
served by the FastAPI application; next.config rewrites every /api/* and
/storage/* path here while preserving the original request path.

At deploy time the backend source is staged into `api/backend/` (see the
deployment pipeline): sys.path points there so `app.*` resolves. Fonts are
bundled inside app/assets and prompts inside backend/prompts.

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
candidates = [
    os.path.join(_API_DIR, "backend"),  # serverless bundle layout
    os.path.dirname(_API_DIR),          # fallback: repo-root style
]
for _c in candidates:
    if os.path.isdir(os.path.join(_c, "app")) and _c not in sys.path:
        sys.path.insert(0, _c)
os.chdir(_API_DIR)

from app.main import app  # noqa: E402  (ASGI application exposed for Vercel)
