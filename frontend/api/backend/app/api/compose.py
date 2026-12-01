"""Conversational exam composer API — POST /api/compose.

One chat session = one paper being composed. Sessions live in the
per-instance SQLite (same lifetime as batches). The engine is the AGENT
(compose_agent.py): gemini-3.5-flash-lite with NATIVE function calling —
the model itself opens the camera (open_camera), records what it learns
from words or photos (save_intake) and triggers composition
(compose_paper -> strict structured-output call). All modes route through
the same agent; mode only shapes the opening behaviour.

Teachers can send photos (data URLs, multimodal turns), sessions can be
listed / renamed / deleted, and the current paper can be exported as PDF.
"""
from fastapi import APIRouter, Depends, HTTPException, Header, Query, status
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from typing import Any, Dict, List, Optional, Tuple
from datetime import datetime, timezone
import json
import queue
import re
import tempfile
import threading

from app.database import get_db
from app.models.compose import ComposeSession, ComposeFile
from app.schemas.compose import (
    ArtifactSaveIn,
    ChatMessage,
    ComposeMessageIn,
    ComposeSessionCreate,
    ComposeSessionOut,
    ComposeSessionRename,
    ComposeSessionSummary,
    SelectionEditIn,
    SelectionEditOut,
    SelectVersionIn,
    VisionQAIn,
)
from app.services.compose_engine import MAX_STORED_MESSAGES as _MAX_STORED  # restore seed cap
from app.schemas.extraction import ExamPaperExtraction
from app.services.compose_engine import (
    CHAT_GREETING,
    GREETING,
    INTERVIEW_GREETING,
    MAX_STORED_MESSAGES,
)
from app.ai.keys import BYOK_KEY_VAR, sanitize_user_key as _sanitize_user_key
from app.ai.errors import parse_retry_delay, upstream_status_code, classify_error, AIError
from app.ai.sdk import ensure_sdk as _ensure_sdk
from app.services.compose_agent import run_agent_turn, _rotating, _get_or_build_client
from app.services import document_architect as arch
from app.services import templates_library
from app.services.pdf_generator import generate_sindhi_pdf, generate_document_pdf
from app.services import pdf_tools
from app.services import doc_text
from app.services.word_editor import WordEngineDown, WordEditorError, rewrite_selection
from app.schemas.document import SchoolDocument
from app.services import teacher_memory as _tmem
from app.services import topic_radar as _radar

router = APIRouter(prefix="/compose", tags=["Compose"])

MODES = ("chat", "instant", "interview")
DEFAULT_MODE = "chat"  # engine v2: unified chat is the default (was "instant")

GONE_DETAIL = (
    "Compose session not found on this server instance — a restart or redeploy "
    "rotates isolated per-instance storage, so sessions created before it are "
    "gone. Please start a new paper (your chat and draft were on that instance)."
)

# Sindhi-specific letters (ڪ ڏ ٽ ٿ ڄ ڻ ڱ ڙ) — Urdu shares the Arabic block
# but not these; Latin script means English.
# THE ں FIX (user bug report, 2026-11-28: "the paper is forced to be written
# in sindhi"): the old class carried U+06BA ARABIC LETTER NOON GHUNNA (ں) —
# an EVERYDAY URDU letter (میں، ہیں، لکھیں، سوالوں) — so every Urdu-script
# text sniffed "sindhi" and Urdu-medium papers (Islamiat, Urdu) were printed
# with the Sindhi BSEK masthead, Sindhi labels and the Sindhi prompt laws.
# Verified by codepoint: U+06AA ڪ, U+068F ڏ, U+067F ٿ, U+067D ٽ, U+0684 ڄ,
# U+0699 ڙ, U+06B1 ڱ, U+06BB ڻ — NOON GHUNNA is NOT in the set (the correct
# 8-letter twin already lived in SheetEditor.tsx:570 and
# pdf_generator.py:797; this file was the outlier).
_SINDHI_CHARS = re.compile(r"[ڪڏٿٽڄڙڱڻ]", re.UNICODE)
_ARABIC_CHARS = re.compile(r"[\u0600-\u06FF]", re.UNICODE)


def get_current_institution_id(x_institution_id: Optional[str] = Header(None)) -> str:
    return x_institution_id or "default-institution"


def _turn_teacher_context(db: Session, institution_id: str) -> str:
    """THE INTER-CHAT MEMORY (#71): the compact Teacher Context digest rides
    EVERY agent turn (new chat or old) — vague asks like 'make another test
    like last time' resolve from this instead of hunting through old threads.
    Mirror-first read (0ms); a cold instance pays one memo-cached durable
    read. An empty profile costs zero tokens."""
    try:
        return _tmem.digest(db, institution_id)
    except Exception:  # noqa: BLE001 — memory never kills a turn
        return ""


def _resolve_mode(raw: Optional[str]) -> str:
    """Absent/unknown/legacy-null mode -> "chat". Stored "instant"/"interview"
    (legacy sessions) keep their behaviour — they are in MODES."""
    return raw if raw in MODES else DEFAULT_MODE


def _sniff_language(text: str) -> str:
    if _SINDHI_CHARS.search(text or ""):
        return "sindhi"
    if _ARABIC_CHARS.search(text or ""):
        return "urdu"
    return "english"


def _decode_files(files: Optional[List[Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Validate + decode the turn's attachments, split by kind:
    - PDFs -> the shape the pdf-manipulation skills consume:
      [{name, data(bytes), pages}]
    - .txt/.docx documents -> the DOC door (doc_text service): their text
      is extracted server-side and rides the turn as source material
      [{name, kind: 'doc', doc_kind, text, chars, truncated}]
    Raises ValueError (router -> friendly 422) on anything unreadable —
    the pdf/doc skill messages are already teacher-facing."""
    pdfs: List[Dict[str, Any]] = []
    docs: List[Dict[str, Any]] = []
    for i, f in enumerate(files or [], 1):
        fallback = f"file-{i}.pdf"
        name = (getattr(f, "name", None) or fallback).strip()[:160]
        data_url = getattr(f, "data_url", None) or ""
        if doc_text.looks_like_doc(name, data_url):
            try:
                docs.append(doc_text.decode_doc_file(name, data_url))
            except doc_text.DocTextError as exc:
                raise ValueError(str(exc))
            continue
        try:
            data, pages = pdf_tools.decode_pdf_data_url(data_url, name)
        except pdf_tools.PdfSkillError as exc:
            raise ValueError(str(exc))
        pdfs.append({"name": name, "data": data, "pages": pages})
    return pdfs, docs


def _collect_images(dto: Any) -> List[str]:
    """The turn's photos in order: the single-camera path first, then the
    attach tray — deduped, non-empty. Decoding/strict validation happens in
    the engine (_decode_data_url), which raises ValueError -> friendly 422."""
    urls: List[str] = []
    first = (getattr(dto, "image_data_url", None) or "").strip()
    if first:
        urls.append(first)
    for f in (getattr(dto, "images", None) or []):
        u = (getattr(f, "data_url", None) or "").strip()
        if u and u not in urls:
            urls.append(u)
    return urls


def _template_for(dto: Any) -> Tuple[str, str]:
    """THE TEMPLATE PICK (the strict UX flow): resolve the tapped template's
    complete HTML from the server-owned library. Unknown ids fall back to no
    base — the author engine's own design judgment takes over. Returns
    (base_html, base_id)."""
    tid = str(getattr(dto, "template", None) or "").strip()
    # THE USER TEMPLATE (#46): the client carries the uploaded design's own
    # html — it outranks the library (an id the library can never know).
    custom = str(getattr(dto, "template_base_html", None) or "").strip()
    if tid.startswith("user:") and custom:
        return custom, tid
    if not tid:
        return "", ""
    html, canonical = templates_library.template_html(tid)
    if not html:
        return "", ""
    return html, canonical or tid


def _ensure_sdk_types() -> Any:
    """The SDK types module (the vision-qa endpoint builds image parts)."""
    _genai, types = _ensure_sdk()
    return types


def _save_file_factory(db: Session, session: ComposeSession, institution_id: str):
    """The agent's produced-PDF persistence hook: one merged/extracted/
    watermarked file -> a ComposeFile row -> its download id. Files live in
    the same per-instance SQLite as the session itself."""

    def _save(filename: str, content: bytes, pages: int) -> str:
        import base64 as _b64

        row = ComposeFile(
            institution_id=institution_id,
            session_id=session.id,
            filename=(filename or "file.pdf")[:255],
            pages=int(pages or 0),
            content_b64=_b64.b64encode(content).decode("ascii"),
        )
        db.add(row)
        db.flush()
        return row.id

    return _save


def _paper_language(paper: Dict[str, Any], fallback: str) -> str:
    """The paper's own content decides the PDF language — the session hint
    (column default "sindhi", sniffed once from the first chat message) is
    only the fallback for a contentless paper. An English chat that produced
    an English paper must not print Sindhi labels/RTL, and a Sindhi paper
    from an English-typed chat must still print Sindhi. Mirrors the
    frontend's sniffPaperLanguage (see frontend/src/lib/api.ts)."""
    parts: List[str] = []

    def _collect(v: Any) -> None:
        if isinstance(v, str):
            parts.append(v)
        elif isinstance(v, list):
            for x in v:
                _collect(x)
        elif isinstance(v, dict):
            for x in v.values():
                _collect(x)

    _collect(paper or {})
    text = " ".join(parts)
    if not text.strip():
        return fallback if fallback in ("sindhi", "urdu", "english") else "sindhi"
    if _SINDHI_CHARS.search(text):
        return "sindhi"
    if _ARABIC_CHARS.search(text):
        return "urdu"
    return "english"


def _greeting_for(mode: str) -> str:
    """The (rare) seeded first message. USER MANDATE (2026-11-14): the chat
    and instant modes seed NOTHING — the artificial 'Hi, I'm Quill…' opener
    was filler that ate context on every chat; the home hero + the guided
    flow already do that job. Only interview mode keeps its seed, because
    there the greeting IS the first interrogation question."""
    if mode == "interview":
        return INTERVIEW_GREETING
    return ""


def _to_out(s: ComposeSession) -> ComposeSessionOut:
    return ComposeSessionOut(
        id=s.id,
        title=s.title or "New paper",
        language=s.language or "sindhi",
        mode=_resolve_mode(s.mode),
        paper=s.paper_json,
        document=s.document_json,
        intake=s.intake_json,
        messages=[ChatMessage.model_validate(m) for m in (s.messages or [])],
        created_at=s.created_at,
        updated_at=s.updated_at,
    )


def _turn_http_error(exc: Exception) -> HTTPException:
    """THE HONEST ERROR CODES (API regression audit fix, 2026-12-02).

    THE BUG (caught live on the deployed wire): this catch-all flattened
    EVERY engine failure into a 503 'try again in a moment' — including the
    provider's own `429 RESOURCE_EXHAUSTED` quota answer. A 503 invites an
    immediate retry; a quota 429 demands the opposite (wait for the window
    / ride your own key). That mismatch was the exact 'wrong error codes +
    instant retrying' complaint: the client saw 'temporarily unavailable',
    retried at once, and hammered an exhausted bucket into a longer lockout.

    THE FIX: classify via app.ai.errors.classify_error — it understands BOTH
    the rebuilt AIError AND the raw SDK exceptions the legacy gemini_provider
    lane still raises — and raise the TRUE status:
      rate_velocity / rate_daily  -> 429 + kind + retry_after_s (research
                                     contract shape, same fields as
                                     /api/research/report)
      no_key / auth               -> 400 + the Settings hint (BYOK law)
      permission                  -> 403
      everything else             -> the honest bilingual 503.
    Nothing is swallowed: the provider's own words always ride the detail."""
    cls = classify_error(exc)
    kind = str(cls.get("kind") or "unknown")
    words = " ".join(str(exc).split())[:300]
    # THE LEGACY LANE'S KEYLESS TRUTH: gemini_provider raises GeminiAuthError
    # (a plain exception, no wire code) when no key is configured — word-
    # matched here so a missing key can never masquerade as a 503.
    if kind in ("unknown",) and (
        "api key not valid" in words.lower()
        or "unauthenticated" in words.lower()
        or "geminiautherror" in exc.__class__.__name__.lower()
        or "not configured" in words.lower()
    ):
        kind = "auth"
    if kind in ("rate_velocity", "rate_daily"):
        detail: Dict[str, Any] = {
            "ok": False,
            "kind": kind,
            "error": words
            or "The engine's quota is exhausted for now — please wait or ride your own key.",
            "retry_after_s": cls.get("retry_after_s"),
            "provider": cls.get("provider"),
        }
        model = getattr(exc, "model", "")
        if model:
            detail["model_tried"] = model
        return HTTPException(status_code=429, detail=detail)
    if kind in ("no_key", "auth"):
        return HTTPException(
            status_code=400,
            detail=(
                "No working Gemini key is riding this request — add your key in "
                "Settings (it rides X-Gemini-Key and bills your own quota) or set "
                "the GEMINI_API_KEY deployment env."
                + (f" [{words[:160]}]" if words else "")
            ),
        )
    if kind == "permission":
        return HTTPException(
            status_code=403,
            detail=words or "The engine refused access for this key.",
        )
    hint = f"{exc.__class__.__name__}: {words}"[:180]
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=(
            "The composer engine is temporarily unavailable — please try again in a moment. "
            "(Engine is waqt maujood nahin — thori dair mein dobara koshish karein.) "
            f"[{hint}]"
        ),
    )


def _get_session(db: Session, institution_id: str, session_id: str) -> ComposeSession:
    s = (
        db.query(ComposeSession)
        .filter(ComposeSession.id == session_id, ComposeSession.institution_id == institution_id)
        .first()
    )
    if not s:
        raise HTTPException(status_code=404, detail=GONE_DETAIL)
    return s


def _append(db: Session, s: ComposeSession, role: str, text: str, meta: Optional[dict] = None) -> None:
    msgs = list(s.messages or [])
    entry = {"role": role, "text": text}
    if meta:
        entry["meta"] = meta
    msgs.append(entry)
    s.messages = msgs[-MAX_STORED_MESSAGES:]
    # FIX-4: no explicit `s.updated_at = s.updated_at` touch — the Column
    # onupdate fires on the flush of the reassignment above; the old
    # self-assignment was a misleading no-op.


def _is_default_title(s: ComposeSession) -> bool:
    return s.title in (None, "", "New paper")


def _auto_title(s: ComposeSession, teacher_text: str) -> None:
    """FIX-3: while the title is still the default, promote the teacher's
    first message to the session title (first 48 chars, whitespace
    collapsed). The header-based label below takes precedence when it fires —
    this is the fallback for turns that do not ship a paper."""
    if not _is_default_title(s):
        return
    t = " ".join((teacher_text or "").split())[:48].strip()
    if t:
        s.title = t


def _title_from_paper(s: ComposeSession, paper: Dict[str, Any]) -> None:
    """Existing header-based auto-title, kept verbatim in spirit: when a
    paper arrives and the title is still default, use the exam title /
    subject label. Applied BEFORE _auto_title so the header label wins
    (FIX-3 precedence)."""
    hdr = (paper.get("header") or {})
    label = hdr.get("exam_title") or hdr.get("subject_name")
    if label and _is_default_title(s):
        s.title = str(label)[:255]


@router.post("", response_model=ComposeSessionOut, status_code=status.HTTP_201_CREATED)
def create_compose_session(
    dto: ComposeSessionCreate,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    """Create a chat session with the greeting; optionally compose the first
    draft immediately when `first_message` is present (one round trip for the
    teacher's very first action).

    Serverless rotation hardening (found live: the old photo-first flow was
    TWO requests — create, then a follow-up message POST with the photo —
    and the second request routinely landed on a fresh instance whose
    /tmp database had never seen the session -> 404 "Your message didn't
    go through"):
    - `image_data_url` rides WITH the create call: a photo-first start is
      ONE request, create + agent turn — no second round trip to lose.
    - `restore` rebuilds a rotated session (the client 404'd on send) from
      the transcript it already holds, then runs the pending turn in this
      same request — the rotation stays invisible to the teacher.

    Every mode runs the SAME agentic engine (native function calling);
    mode only shapes the opening behaviour:
    - "chat" (default): free conversation — the agent opens the camera,
      interrogates, and composes purely at its own discretion.
    - "instant": the agent composes on the very first message.
    - "interview": one-question-per-turn interrogation until the
      essentials are known, then compose.
    """
    mode = _resolve_mode(dto.mode)
    s = ComposeSession(institution_id=institution_id, messages=[], mode=mode)
    if dto.title:
        s.title = dto.title[:255]
    restoring = bool(dto.restore)
    if restoring:
        r = dto.restore
        # Rebuild the conversation verbatim (greeting included), capped to
        # the same window the DB enforces for live sessions.
        seeded = [m.model_dump() for m in (r.history or [])]
        if seeded:
            s.messages = seeded[-_MAX_STORED:]
        if r.paper is not None:
            s.paper_json = r.paper
        if r.document is not None:
            s.document_json = r.document
        if r.intake is not None:
            s.intake_json = r.intake
        if r.language in ("sindhi", "urdu", "english"):
            s.language = r.language
        if r.title:
            s.title = r.title[:255]
    db.add(s)
    # FIX-1: nothing is durable until the engine succeeds. flush() gives the
    # row an identity inside the open transaction (no commit yet) so the
    # failure path below can delete it again — no orphan "New paper" rows.
    db.flush()
    greeting = _greeting_for(mode)
    if greeting and (not restoring or not (dto.restore.history or [])):
        _append(db, s, "assistant", greeting)
    if restoring:
        # The rebuilt session is durable NOW — a failing pending turn must
        # never lose the restored conversation (it would 404 again on the
        # next attempt). Turn failures below answer the FIX-2 apology way.
        db.commit()
        db.refresh(s)

    first = (dto.first_message or "").strip()[:4000]
    turn_images = _collect_images(dto)
    has_photo = bool(turn_images)
    result: Optional[Dict[str, Any]] = None
    try:
        turn_files, doc_files = _decode_files(dto.files)
    except ValueError as exc:
        # FIX-1: no orphan session on a failed first turn.
        db.delete(s)
        db.commit()
        raise HTTPException(status_code=422, detail=str(exc))
    has_files = bool(turn_files or doc_files)
    if first or has_photo or has_files:
        meta: Dict[str, Any] = {}
        if has_photo:
            # Every photo of the turn rides the transcript (the first also
            # under image_data_url — the older renderers/restore paths read
            # that key); multi-photo turns render the full grid.
            meta["image_data_url"] = turn_images[0]
            if len(turn_images) > 1:
                meta["images"] = turn_images
        if has_files:
            meta["file_names"] = [f["name"] for f in turn_files] + [
                d["name"] for d in doc_files
            ]
        if getattr(dto, "template", None):
            meta["template_selected"] = str(dto.template)[:80]
        _append(db, s, "teacher", first, meta or None)
        if not s.language and first:
            s.language = _sniff_language(first)
        prior = list(s.messages or [])[:-1]  # history BEFORE this teacher turn
        try:
            # THE HONEST VALUEERROR LAW (2026-12, found live): a text-only
            # turn whose research/engine wire raised ValueError rode the
            # PHOTO wording ("That photo couldn't be read") — for a turn
            # with no photo. The inner try re-shapes a text-only ValueError
            # into engine weather (RuntimeError) so the generic handler's
            # FIX-1/FIX-2 laws apply; only a turn that CARRIES images keeps
            # the friendly photo card.
            try:
                result = run_agent_turn(
                    s.paper_json,
                    prior,
                    first,
                    mode=mode,
                    intake=s.intake_json,
                    db=db,
                    institution_id=institution_id,
                    document=s.document_json,
                    files=turn_files,
                    doc_files=doc_files,
                    save_file=_save_file_factory(db, s, institution_id),
                    images=turn_images,
                    chat_model=dto.model,
                    paper_model=dto.paper_model,
                    memory_index=dto.memory_index,
                    template_base_html=_template_for(dto)[0],
                    template_base_id=_template_for(dto)[1],
                    teacher_context=_turn_teacher_context(db, institution_id),
                )
            except ValueError as _vexc:
                if turn_images:
                    raise
                raise RuntimeError(f"engine data error: {_vexc}") from _vexc
        except ValueError:
            # Engine-side data-URL validation failure — friendly 422. A fresh
            # session is deleted (FIX-1: no orphan); a RESTORED session
            # survives — it was committed above and the teacher may simply
            # retry the photo on the same chat.
            if not restoring:
                db.delete(s)
                db.commit()
            raise HTTPException(
                status_code=422,
                detail="That photo couldn't be read — try sending it again.",
            )
        except Exception as exc:
            if not restoring:
                # FIX-1: no orphan "New paper" rows on a failed first turn.
                db.delete(s)
                db.commit()
                raise _turn_http_error(exc)
            # FIX-2 (restore variant): the rebuilt conversation is durable —
            # store an honest apology, keep the paper untouched, return 200
            # so the teacher can simply resend on the SAME session.
            _append(
                db,
                s,
                "assistant",
                "I hit a snag on my side — please send that again in a moment. "
                "(Aik masla aa gaya — meharbani kar ke dobara bhej dein.)",
                meta={"engine_error": True},
            )
            db.commit()
            db.refresh(s)
            return _to_out(s)
        _append(db, s, "assistant", result["reply"], meta=result.get("meta"))
        if result.get("changed") and result.get("paper"):
            s.paper_json = result["paper"]
            _title_from_paper(s, result["paper"])
        if result.get("changed") and result.get("document"):
            s.document_json = result["document"]
            # ONE artifact slot: a document replaces any live paper.
            s.paper_json = None
            if not s.title or s.title == "New paper":
                hdr = (result["document"] or {}).get("title") or (result["document"] or {}).get("template")
                if hdr:
                    s.title = str(hdr)[:255]
        elif result.get("changed") and result.get("paper"):
            # A fresh paper replaces any live document.
            s.document_json = None
        if result.get("intake"):
            s.intake_json = result["intake"]
        _auto_title(s, first)
    db.commit()
    db.refresh(s)
    # THE TEACHER CONTEXT LEARNS (#71): the turn's settled facts (intake,
    # the landed artifact, the used template) ride the profile — the next
    # NEW chat already knows them. Learning runs after the session commit;
    # a memory hiccup can never undo a landed turn.
    if result is not None:
        try:
            _tmem.learn_from_turn(
                db,
                institution_id,
                teacher_text=first,
                intake=result.get("intake") if isinstance(result.get("intake"), dict) else s.intake_json,
                paper=s.paper_json if isinstance(s.paper_json, dict) else None,
                document=s.document_json if isinstance(s.document_json, dict) else None,
                title=s.title or "",
                template_used=_template_for(dto)[1],
            )
        except Exception:  # noqa: BLE001 — memory never kills a turn
            pass
    return _to_out(s)


@router.get("")
def list_compose_sessions(
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
) -> Dict[str, Any]:
    """Session list for the sidebar: institution-scoped, most recently
    active first (updated_at DESC, created_at DESC tiebreak)."""
    rows = (
        db.query(ComposeSession)
        .filter(ComposeSession.institution_id == institution_id)
        .order_by(ComposeSession.updated_at.desc(), ComposeSession.created_at.desc())
        .all()
    )
    return {
        "sessions": [
            ComposeSessionSummary(
                id=s.id,
                title=s.title or "New paper",
                mode=_resolve_mode(s.mode),
                has_paper=s.paper_json is not None or s.document_json is not None,
                created_at=s.created_at,
                updated_at=s.updated_at,
            )
            for s in rows
        ]
    }


@router.get("/templates")
def list_templates():
    """THE TEMPLATE LIBRARY (the strict UX flow, server-owned): the DOCUMENT
    CATEGORIES (Stage 1) plus the visual template cards (Stage 2) — metadata
    AND each template's complete self-contained A4 HTML (the thumbnail is the
    real document the teacher will get, and the author engine starts from
    exactly this base). A category pick surfaces ONLY its own 4 templates."""
    return {
        "version": templates_library.CATALOG_VERSION,
        "categories": templates_library.categories(),
        "templates": templates_library.templates_catalog(),
        # THE TYPE QUESTION (ask-first card): every category's default
        # question set, server-owned — when the teacher's words did not name
        # a type, the card asks the type FIRST and the picked category's
        # questions open from this map (the client never invents fields).
        "question_sets": templates_library.question_sets(),
    }


@router.get("/source-cache/stats")
def source_cache_stats(db: Session = Depends(get_db)):
    """THE BOOK RADAR's price story (#66): how many book sources are cached
    API-side, by kind, and how many cache hits replaced fresh web searches —
    the saved-cost meter, countable. Ops/health visibility; no user data."""
    from app.services.book_source import cache_stats

    return cache_stats(db)


@router.get("/topic-radar")
def topic_radar_search(
    topic: str = Query(..., min_length=3, max_length=200),
    class_level: str = Query("", max_length=60),
    subject: str = Query("", max_length=60),
    force: bool = Query(False, description="Re-probe the web even when a cached answer exists"),
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
) -> Dict[str, Any]:
    """THE LEAN WEB SEARCH (#71): an on-demand reference lookup for ONE
    topic — open study PDFs/worksheets + YouTube lectures/explainers — so
    the teacher pulls reference material or a video explanation right
    inside the workflow. THE ZERO-BLOAT LAW: results are METADATA ONLY
    (title + url + one-line excerpt); nothing is downloaded, no page text
    is stored, no paper archive exists — topic tags, generated papers and
    reusable templates are the only things this product keeps. Cached in
    the #66 source_cache (TTL'd, hit-counted): a repeat topic is instant
    and free."""
    # BRING YOUR OWN KEY — the radar's Gemini-grounded search bills the
    # teacher's own key when one rides the header (was: platform pool only
    # — keyless on env-less deployments, the radar silently starved).
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    return _radar.resolve_topic_radar(
        db,
        topic,
        class_level=class_level,
        subject=subject,
        institution_id=institution_id,
        force=force,
    )


@router.get("/ping/engine")
def compose_engine_ping(
    db: Session = Depends(get_db),
    heavy: bool = Query(
        default=False,
        description="false (default): minimal chat-model wire; true: the full teacher-turn wire (prompt + tools)",
    ),
    model: Optional[str] = Query(
        default=None,
        max_length=80,
        description="Probe a SPECIFIC engine id (e.g. a gemma candidate) instead of the chat default",
    ),
    thinking: Optional[str] = Query(
        default=None,
        max_length=12,
        description="Thinking level for the model probe: none / low / medium / high (default: the chat wire's own)",
    ),
    tools: bool = Query(
        default=False,
        description="Attach the code-execution tool to the probe (does this engine accept tools on the wire?)",
    ),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """Diagnostics: ONE minimal generate on the chat model through the same
    single-dispatch key path the agent uses (never retried — user mandate).
    Reports exactly what the wire does — ok / error class / elapsed — so a
    live outage is distinguishable from a code hang. No user data involved.

    THE ENGINE CANDIDATE PROBE (#85): `model` rides the wire verbatim — a
    test-model candidate (gemma family) is proven or rejected by the REAL
    egress before it earns a registry seat, never by guesswork."""
    import time as _t
    from app.services.compose_agent import (
        _rotating, _get_or_build_client, AGENT_PING, AGENT_PING_HEAVY,
        _engine_candidate_ping,
    )
    # BRING YOUR OWN KEY — a teacher riding their own Settings key probes
    # THEIR key here (the probe must report the teacher's real wire, not
    # the platform pool's).
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    t0 = _t.time()
    try:
        if model:
            text = _rotating(
                _get_or_build_client,
                lambda client: _engine_candidate_ping(
                    client,
                    model_id=model.strip().lower(),
                    thinking=(thinking or "none").strip().lower(),
                    with_tools=tools,
                ),
            )
            return {
                "ok": True,
                "heavy": heavy,
                "model": model.strip().lower(),
                "thinking": (thinking or "none").strip().lower(),
                "tools": tools,
                "elapsed_ms": int((_t.time() - t0) * 1000),
                "reply": (text or "")[:80],
            }
        fn = AGENT_PING_HEAVY if heavy else AGENT_PING
        text = _rotating(_get_or_build_client, fn)
        return {"ok": True, "heavy": heavy, "elapsed_ms": int((_t.time() - t0) * 1000), "reply": (text or "")[:80]}
    except Exception as exc:  # noqa: BLE001 — this endpoint exists to report it
        return {
            "ok": False,
            "heavy": heavy,
            "model": (model or None),
            "elapsed_ms": int((_t.time() - t0) * 1000),
            "error_class": exc.__class__.__name__,
            "error": " ".join(str(exc).split())[:300],
        }


@router.get("/{session_id}", response_model=ComposeSessionOut)
def get_compose_session(
    session_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    return _to_out(_get_session(db, institution_id, session_id))


@router.patch("/{session_id}", response_model=ComposeSessionOut)
def rename_compose_session(
    session_id: str,
    dto: ComposeSessionRename,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    """Rename a session (teacher-facing title in the session list)."""
    s = _get_session(db, institution_id, session_id)
    s.title = dto.title.strip()[:255]
    db.commit()
    db.refresh(s)
    return _to_out(s)


@router.post("/{session_id}/select_version", response_model=ComposeSessionOut)
def select_paper_version(
    session_id: str,
    dto: SelectVersionIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    """DETERMINISTIC version switch, no model call:
    - html document (the Architect artifact): the chosen VERSIONED STATE
      becomes the live document (the version chips' tap target);
    - legacy paper set: the chosen tab becomes the session paper.
    A real mutation by a real worker — never a model claim."""
    s = _get_session(db, institution_id, session_id)
    doc = s.document_json if isinstance(s.document_json, dict) else None
    if doc and doc.get("kind") == "html":
        working = json.loads(json.dumps(doc))
        if not arch.select_version(working, dto.version):
            raise HTTPException(status_code=422, detail="Version out of range")
        s.document_json = working
        db.commit()
        db.refresh(s)
        return _to_out(s)
    paper = s.paper_json if isinstance(s.paper_json, dict) else {}
    paper_set = paper.get("paper_set")
    if not isinstance(paper_set, list) or len(paper_set) < 2:
        raise HTTPException(status_code=404, detail="No paper set on this session")
    idx = dto.version - 1
    if idx < 0 or idx >= len(paper_set):
        raise HTTPException(status_code=422, detail="Version out of range")
    entry = paper_set[idx] if isinstance(paper_set[idx], dict) else {}
    if not entry.get("paper"):
        raise HTTPException(status_code=409, detail="That version is empty — cannot switch")
    new_main = json.loads(json.dumps(entry["paper"]))
    new_main["paper_set"] = paper_set
    new_main["main_index"] = idx
    s.paper_json = new_main
    db.commit()
    db.refresh(s)
    return _to_out(s)


@router.post("/edit-selection", response_model=SelectionEditOut)
def edit_selection_words(
    dto: SelectionEditIn,
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """THE IN-APP EDITOR's word surgery (#67, user mandate: "add in app
    editor and only certain words writing not the whole page generation").
    The teacher selected a span on the sheet editor; this returns ONLY the
    replacement words for it — one tiny flash-lite call, span in span out.
    Sessionless by design: no DB row is read or written, the request is a
    pure text service and the fastest AI path in the app. The CALLER splices
    the replacement into the selected range — the rest of the page is
    untouched by construction, never regenerated."""
    # BRING YOUR OWN KEY — the editor's word surgery is a REAL model call:
    # the teacher's Settings key bills it (was: the route ignored the
    # header — keyless on env-less deployments, every selection rewrite
    # died on the missing engine key).
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    try:
        replacement = rewrite_selection(
            dto.text, dto.selection, dto.instruction or "", dto.language or ""
        )
    except WordEngineDown as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except WordEditorError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))
    return SelectionEditOut(replacement=replacement)


@router.patch("/{session_id}/artifact", response_model=ComposeSessionOut)
def save_compose_artifact(
    session_id: str,
    dto: ArtifactSaveIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    """THE IN-APP EDITOR's save (#67): the sheet the teacher just typed into
    / word-edited replaces the live artifact. Deterministic persistence —
    NO model call anywhere, nothing regenerated: the download, the print
    and every later turn serve the edited sheet from here on. Exactly one
    artifact kind per save (paper | document | html); an html save lands as
    a NEW version of the Architect artifact (the version history is the
    audit trail), a document save is stored RAW so the layout knobs survive."""
    s = _get_session(db, institution_id, session_id)
    if dto.paper is not None:
        try:
            ExamPaperExtraction.model_validate(dto.paper)
        except Exception as exc:  # noqa: BLE001 — honest 422 with the shape hint
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Paper ki shakal sahi nahi — save rad ho gayi. "
                    f"[{exc.__class__.__name__}]"
                ),
            )
        s.paper_json = dto.paper
    elif dto.document is not None:
        try:
            SchoolDocument.model_validate(dto.document)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Document ki shakal sahi nahi — save rad ho gayi. "
                    f"[{exc.__class__.__name__}]"
                ),
            )
        # RAW storage on purpose: SchoolDocument validation STRIPS the
        # layout knobs, and the PDF path re-reads them from the raw dict —
        # saving the validated model would silently drop the teacher's
        # layout (the same trap the pdf endpoint already documents).
        s.document_json = dto.document
    else:
        doc = s.document_json if isinstance(s.document_json, dict) else None
        if not doc or doc.get("kind") != "html":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Is chat mein koi A4 document nahi — html save sirf "
                    "Architect document par hoti hai."
                ),
            )
        new_html = (dto.html or "").strip()
        if not new_html:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Khali sheet save nahi hoti.",
            )
        versions = list(doc.get("versions") or [])
        current = doc.get("current")
        if not isinstance(current, int) or current < 1:
            current = (
                versions[-1].get("v", 1)
                if versions and isinstance(versions[-1], dict)
                else 1
            )
        v = current + 1
        versions.append(
            {
                "v": v,
                "note": (dto.note or "App editor"),
                "origin": "editor",
                "at": datetime.now(timezone.utc).isoformat(),
                "html": new_html,
            }
        )
        working = json.loads(json.dumps(doc))
        working["html"] = new_html
        working["versions"] = versions
        working["current"] = v
        s.document_json = working
    _append(
        db,
        s,
        "assistant",
        "App editor se save ho gaya — download ab nayi sheet degi.",
    )
    db.commit()
    db.refresh(s)
    return _to_out(s)


def error_wire_trace(exc: Optional[BaseException]) -> Dict[str, Any]:
    """THE HONEST WIRE TRACE (rebuilt 2026-12; replaces dispatch's version):
    the classified kind, the upstream status, the provider's own wait and
    its own words — the dev debug surface shows what ACTUALLY happened, no
    curated paraphrase."""
    info = classify_error(exc)
    return {
        "kind": info.get("kind"),
        "upstream_status": upstream_status_code(exc),
        "retry_after_s": info.get("retry_after_s"),
        "message": str(exc)[:400],
    }


def _honest_engine_reason(exc: Optional[BaseException]) -> str:
    """THE HONEST REASON LAW (2026-12 UX hunt: the stored apology said
    'I hit a snag' for EVERY failure — a teacher hit live by 429 quota
    exhaustion could not tell quota from key from timeout, on reload the
    transcript said nothing at all). Classify the engine failure into one
    plain bilingual line. Never leaks raw exception JSON — the words are
    curated, the code stays in meta/status_code."""
    if exc is None:
        return ""
    upstream = upstream_status_code(exc)
    name = exc.__class__.__name__.lower()
    info = classify_error(exc)
    kind = info.get("kind")
    if upstream == 429 or "resourceexhausted" in name or kind in ("rate_velocity", "rate_daily"):
        # THE PER-PROJECT QUOTA LAW (docs/research/gemini-api.md section 2,
        # verbatim): "Rate limits are applied per project, not per API key"
        # + "Creating a new API key in the same project won't resolve the
        # error." The wording now names the CLASS the provider documented
        # (per-minute window vs daily quota) — the "key pool" fiction is
        # gone because the pool is gone: there is exactly one key.
        asked: Optional[float] = info.get("retry_after_s")
        kind = kind or "rate_velocity"
        project_line = (
            "Note: Google ki limit poore PROJECT par lagti hai — ek hi "
            "project ki saari Gemini keys ka quota ek hi hota hai, is "
            "liye naye keys banane se fark nahi parta. Asli izafa sirf "
            "alag Google account/project ki key ya billing on karne se "
            "aata hai."
        )
        if kind == "rate_daily":
            return (
                "Wajah: aaj ki AI quota khatam ho gayi hai (Google ki "
                "per-day limit) — is project se ab koi request nahi "
                "chalegi. " + project_line + " Rozana quota Google ke "
                "Pacific midnight reset par wapas aata hai."
            )
        if asked and 0 < asked <= 600:
            return (
                f"Wajah: AI ki rush-limit (per-minute) lagi hui thi — "
                f"taqreeban {int(asked)} second baad window khul jati "
                "hai, thodi dair baad dobara bhejein. " + project_line
            )
        return (
            "Wajah: AI ki rush-limit (429) lagi hui hai — thodi dair baad "
            "dobara bhejein, ya apni Gemini key Settings me lagayen. "
            + project_line
        )
    if kind == "no_key" or "no gemini key is riding" in str(exc).lower()[:200]:
        return (
            "Wajah: koi Gemini key ride nahi hui — Settings me apni Gemini "
            "key lagayen (wo aap ke apne quota par chalegi) ya server env "
            "(GEMINI_API_KEY) set karain."
        )
    if upstream in (401, 403) or "unauthenticated" in name or "permission" in name:
        return (
            "Wajah: Gemini key nahi chali (401/403) — Settings me apni "
            "key check karein."
        )
    # THE MISSING-KEY TRUTH (2026-12, the dev panel caught it live: an
    # engine turn whose REAL body was "No API key was provided..." surfaced
    # for thirteen rounds as a generic engine failure — the raw body rode
    # nowhere). Google's no-key / bad-key wording now names itself.
    body_l = " ".join(str(exc).split())[:600].lower()
    if "no api key" in body_l or "api key not valid" in body_l or "api key was provided" in body_l:
        return (
            "Wajah: koi Gemini key ride nahi hui (server ki key missing hai "
            "ya invalid) — Settings me apni Gemini key lagayen ya server "
            "env (GEMINI_API_KEY) theek karain."
        )
    if "timeout" in name or "deadline" in name:
        return (
            "Wajah: turn ka waqt khatam ho gaya — bara kaam tha; dobara "
            "bhejein to yahi kaam chhote hisso me ho jata hai."
        )
    if "connection" in name or "network" in name:
        return (
            "Wajah: AI service tak wire nahi mila — internet/service ki "
            "haisiyat check karein."
        )
    return f"Wajah: engine ka andaruni masla ({exc.__class__.__name__})."


def _apology_turn(
    db: Session,
    s: ComposeSession,
    teacher_text: str,
    exc: Optional[BaseException] = None,
) -> None:
    """FIX-2: an engine hiccup must never lose the teacher's message — store
    an honest apology, keep the stored artifacts untouched, commit. Shared
    by the sync and streaming endpoints. THE HONEST REASON LAW: when the
    failure is classifiable (429 quota / bad key / timeout / wire), the
    apology NAMES it — 'I hit a snag' alone read as a lie by the teacher
    whose quota was visibly burning."""
    reason = _honest_engine_reason(exc)
    # THE DEV DEBUG WIRE (2026-12 mandate: "first show me real errors — every
    # developer related debugging and raw error and warning catching system
    # for dev only"): the curated words stay; the RAW exception trace (class,
    # code, quota class, Google's asked wait, bounded body) rides the meta so
    # the dev-only debug panel can show what the wire ACTUALLY said. Hidden
    # from the teacher's bubbles; visible in the dev panel.
    dev_trace = error_wire_trace(exc)
    _append(
        db,
        s,
        "assistant",
        "I hit a snag on my side — please send that again in a moment. "
        "(Aik masla aa gaya — meharbani kar ke dobara bhej dein.)"
        + (f" {reason}" if reason else ""),
        meta={
            "engine_error": True,
            **({"engine_error_reason": reason} if reason else {}),
            **({"engine_error_detail": dev_trace} if dev_trace else {}),
        },
    )
    _auto_title(s, teacher_text)
    db.commit()
    db.refresh(s)


def _stage_teacher_turn(
    db: Session,
    s: ComposeSession,
    text: str,
    turn_images: List[str],
    turn_files: List[Dict[str, Any]],
    template_pick: Optional[str] = None,
    skip_append: bool = False,
    doc_files: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """Append the teacher message (+ attachment meta + the TEMPLATE pick),
    sniff the language once, and return the prior history for the agent.
    Shared by the sync and streaming endpoints. The pick is stamped on the
    teacher message meta — the deterministic TEMPLATE gate reads the
    persisted transcript, never the model's word.

    #51 (the regenerate duplicate): a REGENERATE re-runs the ask that is
    ALREADY the transcript's tail — staging it again put the same teacher
    message on screen twice, permanently. skip_append stages nothing; the
    engine still receives the ask as the current user_text."""
    prior = list(s.messages or [])
    if skip_append:
        if not s.language and text:
            s.language = _sniff_language(text)
        return prior
    meta: Dict[str, Any] = {}
    if turn_images:
        meta["image_data_url"] = turn_images[0]
        if len(turn_images) > 1:
            meta["images"] = turn_images
    if turn_files or doc_files:
        meta["file_names"] = [f["name"] for f in turn_files] + [
            d["name"] for d in (doc_files or [])
        ]
    if template_pick:
        meta["template_selected"] = template_pick[:80]
    if meta:
        _append(db, s, "teacher", text, meta)
    else:
        _append(db, s, "teacher", text)
    if not s.language and text:
        s.language = _sniff_language(text)
    return prior


def _persist_turn_result(
    db: Session, s: ComposeSession, result: Dict[str, Any], teacher_text: str
) -> None:
    """Persist one successful agent turn (reply + artifacts + intake +
    title) and commit — shared by the sync and streaming endpoints."""
    _append(db, s, "assistant", result["reply"], meta=result.get("meta"))
    if result.get("changed") and result.get("paper"):
        s.paper_json = result["paper"]
        _title_from_paper(s, result["paper"])
    if result.get("changed") and result.get("document"):
        s.document_json = result["document"]
        # ONE artifact slot: a document replaces any live paper.
        s.paper_json = None
        if not s.title or s.title == "New paper":
            hdr = (result["document"] or {}).get("title") or (result["document"] or {}).get("template")
            if hdr:
                s.title = str(hdr)[:255]
    elif result.get("changed") and result.get("paper"):
        # A fresh paper replaces any live document.
        s.document_json = None
    if result.get("intake"):
        s.intake_json = result["intake"]
    _auto_title(s, teacher_text)
    db.commit()
    db.refresh(s)


@router.post("/{session_id}/messages", response_model=ComposeSessionOut)
def send_compose_message(
    session_id: str,
    dto: ComposeMessageIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
    x_groq_key: Optional[str] = Header(None, alias="X-Groq-Key"),
):
    # BRING YOUR OWN KEY: a key in the header rides this request's own
    # thread — set BEFORE any engine work so every model call bills the
    # teacher's quota (see compose_engine.BYOK_KEY_VAR).
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    # THE GROQ BYOK LAW: the frontend rides X-Groq-Key on every call; the
    # research lane reads it through app/ai.keys' contextvar (the env
    # GROQ_API_KEY stays the platform fallback). The worker thread copies
    # the context, so the key crosses the boundary.
    from app.ai.keys import arm_groq_byok as _arm_groq
    _arm_groq(_sanitize_user_key(x_groq_key))
    s = _get_session(db, institution_id, session_id)
    text = (dto.text or "").strip()[:4000]
    turn_images = _collect_images(dto)
    try:
        turn_files, doc_files = _decode_files(dto.files)
    except ValueError as exc:
        # PDF/doc attachment failed validation — nothing is persisted.
        raise HTTPException(status_code=422, detail=str(exc))
    prior = _stage_teacher_turn(
        db, s, text, turn_images, turn_files, dto.template,
        skip_append=bool(dto.regenerate), doc_files=doc_files,
    )
    mode = _resolve_mode(s.mode)
    try:
        result = run_agent_turn(
            s.paper_json,
            prior,
            text or "",
            mode=mode,
            intake=s.intake_json,
            db=db,
            institution_id=institution_id,
            document=s.document_json,
            files=turn_files,
            doc_files=doc_files,
            save_file=_save_file_factory(db, s, institution_id),
            images=turn_images,
            chat_model=dto.model,
            paper_model=dto.paper_model,
            regenerate=dto.regenerate,
            memory_index=dto.memory_index,
            template_base_html=_template_for(dto)[0],
            template_base_id=_template_for(dto)[1],
            teacher_context=_turn_teacher_context(db, institution_id),
        )
    except ValueError as _vexc:
        # THE HONEST VALUEERROR LAW (2026-12): the photo card only fits a
        # turn that CARRIES images — a text-only turn's ValueError is engine
        # weather and rides the honest apology path, never a photo
        # accusation for a turn with no photo.
        if turn_images:
            raise HTTPException(
                status_code=422,
                detail="That photo couldn't be read — try sending it again.",
            )
        _apology_turn(db, s, text, exc=_vexc)
        return _to_out(s)
    except Exception as exc:  # noqa: BLE001
        # FIX-2: an engine hiccup must never lose the teacher's message —
        # store an honest apology, keep the stored paper untouched, and
        # return the session 200 so the teacher can simply resend.
        _apology_turn(db, s, text, exc=exc)
        return _to_out(s)
    _persist_turn_result(db, s, result, text)
    # THE TEACHER CONTEXT LEARNS (#71): same law as the create path.
    try:
        _tmem.learn_from_turn(
            db,
            institution_id,
            teacher_text=text,
            intake=result.get("intake") if isinstance(result.get("intake"), dict) else s.intake_json,
            paper=s.paper_json if isinstance(s.paper_json, dict) else None,
            document=s.document_json if isinstance(s.document_json, dict) else None,
            title=s.title or "",
            template_used=_template_for(dto)[1],
        )
    except Exception:  # noqa: BLE001 — memory never kills a turn
        pass
    return _to_out(s)


@router.post("/{session_id}/messages/stream")
def send_compose_message_stream(
    session_id: str,
    dto: ComposeMessageIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
    x_groq_key: Optional[str] = Header(None, alias="X-Groq-Key"),
):
    """THE LIVE SKILL STREAM (user mandate: "show what skills being used and
    their progress and current status"). Same turn as POST /messages, but
    the response is an NDJSON stream of live events:

        {"type":"status","phase":"thinking"|"working"}
        {"type":"skill","skill":"compose_paper","status":"running"}
        {"type":"skill","skill":"compose_paper","status":"done",
         "summary":"12 questions · 50 marks","ms":18400}
        {"type":"skill","skill":"compose_paper","status":"blocked",
         "detail":"needs the class, the total marks"}
        {"type":"paper","paper":{...current paper or null},
         "document":{...current document or null}}
        {"type":"final","session":{...full ComposeSessionOut...}}
        {"type":"error","status_code":503,"detail":"..."}

    The "paper" events are the LIVE ARTIFACT SNAPSHOT (user mandate: "fast
    updating … papers live updating preview"): emitted the moment a skill
    REALLY mutates the artifact — compose / set (one per landed category,
    so the tab row grows live) / edit / document / layout — so the teacher's
    preview updates mid-turn, never only at the verdict.

    The turn runs in a worker thread so its progress events reach the wire
    while the strong engine thinks. Validation (404/422) happens BEFORE the
    stream starts, so those stay real HTTP statuses for the client's
    fallback path. The sync endpoint above stays untouched as the fallback.
    """
    s = _get_session(db, institution_id, session_id)
    text = (dto.text or "").strip()[:4000]
    turn_images = _collect_images(dto)
    try:
        turn_files, doc_files = _decode_files(dto.files)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    events: queue.Queue = queue.Queue()

    # BRING YOUR OWN KEY — captured in the request thread, then set INSIDE
    # the turn worker (contextvars do not cross a bare Thread boundary), so
    # every model call of this turn bills the teacher's own quota.
    own_key = _sanitize_user_key(x_gemini_key)
    # THE GROQ BYOK LAW (the gpt-oss paper pick): same capture-then-arm
    # pattern — the v3 Groq stages read it inside the worker's context.
    own_groq_key = _sanitize_user_key(x_groq_key)

    def _progress(ev: Dict[str, Any]) -> None:
        events.put(dict(ev))

    def _worker() -> None:
        if own_key:
            BYOK_KEY_VAR.set(own_key)
        from app.ai.keys import arm_groq_byok as _arm_groq
        _arm_groq(own_groq_key)
        try:
            prior = _stage_teacher_turn(
                db, s, text, turn_images, turn_files, dto.template,
                skip_append=bool(dto.regenerate), doc_files=doc_files,
            )
            # THE WORDS SURVIVE THE WIRE (2026-12 UX hunt, found live): the
            # stage used to commit only at the turn's END verdict — a teacher
            # who refreshed mid-turn (the engine still retrying) lost their
            # OWN words: the request teardown closed the db session before
            # the worker's final verdict could commit, and the transcript
            # came back EMPTY on reload. The stage commits immediately —
            # the teacher's message survives every outcome, disconnect
            # included; only the turn's verdict may be lost, never their
            # words.
            if not dto.regenerate:
                db.commit()
                db.refresh(s)
            mode = _resolve_mode(s.mode)
            try:
                result = run_agent_turn(
                    s.paper_json,
                    prior,
                    text or "",
                    mode=mode,
                    intake=s.intake_json,
                    db=db,
                    institution_id=institution_id,
                    document=s.document_json,
                    files=turn_files,
                    doc_files=doc_files,
                    save_file=_save_file_factory(db, s, institution_id),
                    images=turn_images,
                    progress=_progress,
                    chat_model=dto.model,
                    paper_model=dto.paper_model,
                    regenerate=dto.regenerate,
                    memory_index=dto.memory_index,
                    template_base_html=_template_for(dto)[0],
                    template_base_id=_template_for(dto)[1],
                    teacher_context=_turn_teacher_context(db, institution_id),
                )
            except ValueError as _vexc:
                # THE HONEST VALUEERROR LAW (2026-12 audit round, found live:
                # a text-only paper turn whose research wire died rode the
                # PHOTO wording — the teacher read "That photo couldn't be
                # read" for a turn that never carried a photo). The photo
                # card only fits a turn that CARRIES images; every other
                # ValueError is engine/search weather — the honest generic
                # card rides instead.
                if turn_images:
                    events.put({
                        "type": "error", "status_code": 422,
                        "detail": "That photo couldn't be read — try sending it again.",
                        "dev_debug": error_wire_trace(_vexc),
                    })
                    return
                _apology_turn(db, s, text, exc=_vexc)
                tag = f"[{_vexc.__class__.__name__}]"
                events.put({
                    "type": "error", "status_code": 503,
                    "detail": (
                        "I hit a snag on my side — please send that again in a moment. "
                        "(Aik masla aa gaya — meharbani kar ke dobara bhej dein.) "
                        + tag
                    ),
                    "dev_debug": error_wire_trace(_vexc),
                })
                return
            except Exception as exc:  # noqa: BLE001 — FIX-2 apology + honest error event
                # THE HONEST ERROR CODES (audit fix): the stream card carries
                # the TRUE class — a quota 429 rides status_code 429 + kind +
                # retry_after_s so the UI counts down instead of inviting an
                # instant retry into an exhausted bucket.
                _apology_turn(db, s, text, exc=exc)
                # THE SHORT TAG, not the raw exception (found live on a
                # teacher's phone: the raw ClientError JSON leaked into the
                # error bubble — machine junk where words should be). The
                # verbatim code rides `status_code`/`upstream_status` for the
                # curated retry card; the words stay bilingual and clean.
                # THE DEV DEBUG WIRE: the RAW trace (class/code/quota class/
                # asked wait/bounded body) rides `dev_debug` for the dev-only
                # debug panel — the words stay clean, the dev sees everything.
                upstream = upstream_status_code(exc)
                tag = f"[{exc.__class__.__name__}" + (f" {upstream}" if upstream else "") + "]"
                _cls = classify_error(exc)
                events.put({
                    "type": "error", "status_code": upstream or 503,
                    "upstream_status": upstream,
                    "kind": _cls.get("kind"),
                    "retry_after_s": _cls.get("retry_after_s"),
                    "detail": (
                        "I hit a snag on my side — please send that again in a moment. "
                        "(Aik masla aa gaya — meharbani kar ke dobara bhej dein.) "
                        + tag
                    ),
                    "dev_debug": error_wire_trace(exc),
                })
                return
            _persist_turn_result(db, s, result, text)
            # THE TEACHER CONTEXT LEARNS (#71): the stream's final event rides
            # AFTER the learning — a memory hiccup degrades to a turn without
            # memory, never to a lost reply.
            try:
                _tmem.learn_from_turn(
                    db,
                    institution_id,
                    teacher_text=text,
                    intake=result.get("intake") if isinstance(result.get("intake"), dict) else s.intake_json,
                    paper=s.paper_json if isinstance(s.paper_json, dict) else None,
                    document=s.document_json if isinstance(s.document_json, dict) else None,
                    title=s.title or "",
                    template_used=_template_for(dto)[1],
                )
            except Exception:  # noqa: BLE001 — memory never kills a turn
                pass
            out = _to_out(s)
            events.put({
                "type": "final",
                "session": json.loads(ComposeSessionOut.model_dump_json(out)),
            })
        except Exception as exc:  # noqa: BLE001 — the stream must ALWAYS end with a verdict
            events.put({
                "type": "error", "status_code": 503,
                "detail": f"[{exc.__class__.__name__}] unexpected stream failure",
                "dev_debug": error_wire_trace(exc),
            })
        finally:
            events.put(None)

    threading.Thread(target=_worker, daemon=True).start()

    def _gen():
        while True:
            ev = events.get()
            if ev is None:
                return
            yield json.dumps(ev, ensure_ascii=False) + "\n"
            if isinstance(ev, dict) and ev.get("type") in ("final", "error"):
                return

    return StreamingResponse(
        _gen(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{session_id}/vision-qa")
def vision_qa(
    session_id: str,
    dto: VisionQAIn,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
    x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
):
    """THE VISION SELF-CORRECTION LOOP (user mandate: "Auto-QA via Vision ...
    Self-Healing Layout"). The client rendered the A4 document, captured the
    page(s), and sends the screenshots back; the VLM inspects the rendering
    for text cutoffs, bad page breaks, overlapping elements, ugly alignment —
    and a detected bug triggers ONE autonomous rewrite as a new version of
    the SAME document, persisted and returned. The client hot-swaps the
    preview; the teacher never had to complain.

    Verdicts: "ready" (nothing to do), "fixed" (rewritten, new version),
    "unknown" (QA engine hiccup — stand down honestly, never a fake
    all-clear), "fix_failed" (a bug was seen but the rewrite failed)."""
    # BRING YOUR OWN KEY — THE SNAG'S ROOT (2026-12, the teacher's own
    # diagnosis: "the api key is in the UI of settings so use that UI"):
    # the frontend sent X-Gemini-Key on EVERY vision-qa call and this route
    # silently DISCARDED it — the auto-QA pass after every document render
    # then built a client with an EMPTY key on any deployment without env
    # keys and surfaced "No API key was provided" — the same snag on every
    # account, every project, every rotated key, because the UI key never
    # reached THIS route. Now the teacher's own quota bills the QA loop.
    own_key = _sanitize_user_key(x_gemini_key)
    if own_key:
        BYOK_KEY_VAR.set(own_key)
    s = _get_session(db, institution_id, session_id)
    doc = s.document_json if isinstance(s.document_json, dict) else None
    if not doc or doc.get("kind") != "html":
        raise HTTPException(status_code=404, detail="No live A4 document on this session")
    if str(doc.get("doc_id") or "") != dto.doc_id.strip():
        raise HTTPException(status_code=409, detail="That document is not the live one anymore")

    html = doc.get("html") or ""
    # THE PINNED CONTEXT LAW (#8-a, the context-that-never-forgets mandate):
    # the QA-fix turn RE-MODELS the document — it must carry the session's
    # ORIGINAL ask (the first teacher message, read from the FULL history,
    # never the last 6 messages whose window forgets after 4-5 iterations),
    # or the rewrite hallucinates a paper the teacher never asked for. The
    # recent spec still rides beneath the pin.
    _orig_ask = ""
    for _m in (s.messages or []):
        if isinstance(_m, dict) and _m.get("role") == "teacher":
            _t = str(_m.get("text") or "").strip()
            if _t:
                _orig_ask = _t[:1500]
                break
    spec = " ".join(
        str(m.get("text") or "")
        for m in (s.messages or [])[-6:]
        if m.get("role") == "teacher"
    )[:1200]
    if _orig_ask:
        spec = (
            f"SESSION'S ORIGINAL ASK (pinned — the document must stay the paper "
            f"the teacher first asked for): {_orig_ask}\nRECENT SPEC: {spec}"
        )

    analysis: Dict[str, Any] = {"verdict": "unknown", "issues": [], "fix_brief": ""}
    try:
        analysis = _rotating(
            _get_or_build_client,
            lambda client: arch.analyze_render(
                client, _ensure_sdk_types(), dto.screenshots, spec=spec, html=html,
            ),
        )
    except Exception:  # noqa: BLE001 — QA hiccups never break the session
        analysis = {"verdict": "unknown", "issues": [], "fix_brief": ""}

    if analysis.get("verdict") != "fix_needed":
        return {
            "verdict": analysis.get("verdict") or "unknown",
            "issues": analysis.get("issues") or [],
            "document": None,
            "version": doc.get("current"),
        }

    # SELF-HEALING: one autonomous rewrite with the VLM's findings as the
    # instruction; the corrected document lands as a NEW versioned state.
    instruction = arch.vision_fix_instruction(analysis.get("issues") or [], analysis.get("fix_brief") or "")
    # THE PINNED CONTEXT LAW (#8-a): the rewrite instruction carries the
    # session's original ask — the QA fix changes LAYOUT, never the paper's
    # identity (the language the teacher asked, the sections, the marks).
    if _orig_ask:
        instruction = (
            instruction
            + f"\n\nSESSION'S ORIGINAL ASK (pinned — keep the rewrite faithful to it): {_orig_ask}"
        )
    base_html, _base_id = templates_library.template_html(str(doc.get("template") or ""))
    gen_language = doc.get("language") or s.language or "english"
    try:
        fixed_html = _rotating(
            _get_or_build_client,
            lambda client: arch.author_document(
                client, _ensure_sdk_types(),
                [],
                instruction=instruction,
                base_html=base_html or "",
                current_html=html,
                doc_id=str(doc.get("doc_id") or "doc_1"),
                operation="edit",
                language=gen_language,
                weight="heavy",
            ),
        )
    except Exception:  # noqa: BLE001
        fixed_html = None
    if not fixed_html or not arch.looks_like_html(fixed_html):
        return {
            "verdict": "fix_failed",
            "issues": analysis.get("issues") or [],
            "document": None,
            "version": doc.get("current"),
        }

    working = json.loads(json.dumps(doc))
    arch.append_version(working, fixed_html, note="vision QA auto-fix", origin="vision_qa")
    working["language"] = doc.get("language") or ""
    s.document_json = working
    _append(db, s, "assistant", "", meta={"tool_events": [{
        "type": "vision_fixed",
        "doc_id": working.get("doc_id"),
        "version": working.get("current"),
        "issues": len(analysis.get("issues") or []),
        "summary": "Vision QA auto-fixed the layout (" + str(len(analysis.get("issues") or [])) + " issue" + ("s" if len(analysis.get("issues") or []) != 1 else "") + ")",
        "ts": datetime.now(timezone.utc).isoformat(),
    }]})
    db.commit()
    db.refresh(s)
    return {
        "verdict": "fixed",
        "issues": analysis.get("issues") or [],
        "document": working,
        "version": working.get("current"),
    }


@router.get("/{session_id}/pdf")
def compose_session_pdf(
    session_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
) -> FileResponse:
    """Render the session's current artifact to a printable A4 PDF — the
    board-style question paper, or the template document (letter/application/
    notice/certificate…) when one is live."""
    s = _get_session(db, institution_id, session_id)
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", (s.title or "paper"))[:40].strip("-").lower() or "paper"
    doc_now = s.document_json if isinstance(s.document_json, dict) else None
    if doc_now and doc_now.get("kind") == "html":
        # The Architect artifact prints from the EXACT A4 preview (true
        # WYSIWYG — the client's print path renders the very same html with
        # the same @page rules). Server-side re-rendering would be a SECOND
        # engine and a fidelity risk; the honest answer points at the real
        # pipeline.
        raise HTTPException(
            status_code=409,
            detail="client_print: this document exports from the A4 preview itself (use the preview's print button)",
        )
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
        path = tmp.name
    if s.document_json is not None:
        # The document is the live artifact (documents replace papers).
        document = SchoolDocument.model_validate(s.document_json)
        generate_document_pdf(
            document,
            path,
            language=_paper_language(s.document_json, s.language or "english"),
            # The set_layout worker's knobs ride inside the artifact JSON —
            # validation strips them (schema has no layout), so pass them
            # through from the stored raw dict.
            layout=(s.document_json or {}).get("layout"),
        )
        return FileResponse(path, media_type="application/pdf", filename=f"{slug}.pdf")
    if s.paper_json is None:
        raise HTTPException(status_code=404, detail="No paper yet — compose one first.")
    extraction = ExamPaperExtraction.model_validate(s.paper_json)
    generate_sindhi_pdf(
        [extraction],
        path,
        # Content decides the print language; the session hint is only the
        # fallback (see _paper_language).
        language=_paper_language(s.paper_json, s.language or "sindhi"),
        layout=(s.paper_json or {}).get("layout"),
    )
    # NOTE: NamedTemporaryFile(delete=False) + FileResponse — Starlette's
    # FileResponse does NOT unlink the file after sending it. That is
    # acceptable here: the file lives on ephemeral /tmp storage which the
    # OS reaps; delete=False is what lets the file survive until the
    # response has been fully streamed.
    return FileResponse(path, media_type="application/pdf", filename=f"{slug}.pdf")


@router.get("/files/{file_id}")
def download_compose_file(
    file_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
) -> FileResponse:
    """Download a PDF the agent's manipulation skills produced (merged /
    extracted / watermarked) — institution-scoped, per-instance lifetime
    (the same honest rotation story as the sessions themselves)."""
    row = (
        db.query(ComposeFile)
        .filter(ComposeFile.id == file_id, ComposeFile.institution_id == institution_id)
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=404,
            detail=(
                "That file isn't available on this server instance — a restart or "
                "redeploy rotates per-instance storage. Please produce it again in "
                "the chat."
            ),
        )
    import base64 as _b64

    data = _b64.b64decode(row.content_b64 or "")
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
        path = tmp.name
        tmp.write(data)
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=row.filename or "file.pdf",
    )


@router.delete("/{session_id}")
def delete_compose_session(
    session_id: str,
    db: Session = Depends(get_db),
    institution_id: str = Depends(get_current_institution_id),
):
    s = _get_session(db, institution_id, session_id)
    db.delete(s)
    db.commit()
    return {"ok": True}
