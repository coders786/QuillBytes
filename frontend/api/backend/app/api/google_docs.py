"""Google Docs export API — connection status, credential paste, full OAuth
authorization-code flow, and batch→Google-Doc export."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models.batch import Batch
from app.services import google_docs as gd

router = APIRouter(prefix="/google", tags=["Google Docs Export"])


class CredentialsIn(BaseModel):
    access_token: str
    refresh_token: Optional[str] = None
    expires_in: Optional[int] = None
    client_id: Optional[str] = None
    client_secret: Optional[str] = None


def _status_payload(db: Session) -> dict:
    cred = gd.get_credential(db)
    return {
        "connected": bool(cred and (cred.access_token or cred.refresh_token)),
        "oauth_configured": gd.oauth_configured(),
        "expires_at": (cred.token_expiry.isoformat() if cred and cred.token_expiry else None),
        "has_refresh": bool(cred and cred.refresh_token),
    }


@router.get("/status")
def google_status(db: Session = Depends(get_db)):
    return _status_payload(db)


@router.post("/credentials")
def save_credentials(payload: CredentialsIn, db: Session = Depends(get_db)):
    token = (payload.access_token or "").strip()
    if len(token) < 20:
        raise HTTPException(status_code=400, detail="access_token looks invalid (too short)")
    gd.save_credential(
        db,
        access_token=token,
        refresh_token=(payload.refresh_token or "").strip() or None,
        client_id=(payload.client_id or "").strip() or None,
        client_secret=(payload.client_secret or "").strip() or None,
        expires_in=payload.expires_in,
    )
    return _status_payload(db)


@router.delete("/credentials")
def disconnect_google(db: Session = Depends(get_db)):
    gd.delete_credential(db)
    return _status_payload(db)


@router.get("/auth/start")
def auth_start():
    """Redirect the browser to Google's consent screen (302)."""
    if not gd.oauth_configured():
        raise HTTPException(
            status_code=400,
            detail="Google OAuth is not configured on the backend (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing) — use manual token paste",
        )
    return RedirectResponse(url=gd.build_auth_url(), status_code=302)


@router.get("/auth/callback")
def auth_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Google redirects here after consent; exchange the code, store tokens,
    bounce the user back to the frontend with ?google=<flag>."""
    frontend = (settings.PUBLIC_FRONTEND_URL or "").strip().rstrip("/") or "/"
    sep = "&" if "?" in frontend else "?"

    def _redirect(flag: str) -> RedirectResponse:
        return RedirectResponse(url=f"{frontend}{sep}google={flag}", status_code=303)

    if error:
        return _redirect("denied")
    if not code or not state or not gd.consume_state(state):
        return _redirect("error")
    try:
        gd.exchange_code(db, code)
    except Exception:
        return _redirect("error")
    return _redirect("connected")


@router.post("/export/{batch_id}")
def export_batch_to_google_docs(batch_id: str, db: Session = Depends(get_db)):
    batch = db.query(Batch).filter(Batch.id == batch_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")
    try:
        token = gd.ensure_access_token(db)
    except gd.GoogleExportError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
    try:
        return gd.export_batch_to_google_doc(token, batch, db)
    except gd.GoogleExportError as e:
        raise HTTPException(status_code=e.status, detail=str(e))


@router.post("/save-pdf/{batch_id}")
def save_batch_pdf_to_google_drive(batch_id: str, db: Session = Depends(get_db)):
    """Regenerate the batch's publication PDF (A4) and save it to the
    connected Google account's Drive. Deterministic — works even when the
    on-disk artifact is gone (ephemeral serverless storage)."""
    batch = db.query(Batch).filter(Batch.id == batch_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")
    try:
        token = gd.ensure_access_token(db)
    except gd.GoogleExportError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
    try:
        return gd.upload_batch_pdf_to_drive(token, batch, db)
    except gd.GoogleExportError as e:
        raise HTTPException(status_code=e.status, detail=str(e))
