from pydantic import BaseModel, Field, model_validator
from typing import Any, Dict, List, Optional
from datetime import datetime

# Hard cap on how many prior turns a restore payload may carry — the client
# sends a bounded window (the engine reads only the last MAX_HISTORY_TURNS
# anyway); this guards the endpoint from unbounded bodies.
MAX_RESTORE_HISTORY = 60

# PDF attachments per message (the pdf-manipulation skills: merge / extract /
# watermark). The per-file cap keeps the request inside the serverless body
# limit (~4.5MB): 3.4M base64 chars ≈ 2.5MB decoded. Enforced as a FIELD
# constraint on purpose — it is protective (rejects monster bodies before
# decode) and can never invalidate a valid minimal request the way the old
# text min_length=1 did (the photo-only 422 bug).
MAX_FILES_PER_MESSAGE = 6
MAX_FILE_DATA_URL_CHARS = 3_500_000

# Photos per message — the attach tray takes MANY images (user mandate: "add
# as many images or docs they wants"). Downscaled client-side to ≤1600px
# JPEG (~300-500KB each); the 1.5M-char cap per image is generous headroom
# over that, and the list cap keeps the turn inside the serverless body.
MAX_IMAGES_PER_MESSAGE = 6
MAX_IMAGE_DATA_URL_CHARS = 1_500_000


class ComposeFileIn(BaseModel):
    """One file attached to a chat turn — a data URL plus an optional
    display name. PDFs ride `files` (the pdf-manipulation skills consume
    them), .txt/.docx documents ride the SAME field (doc_text extracts
    their text as source material), photos ride `images` (the attach-tray
    path — several per turn)."""

    name: Optional[str] = Field(
        default=None,
        max_length=160,
        description="Display file name, e.g. 'class-5-papers.pdf' or 'urdu-notes.docx'. Defaults to file-N.pdf",
    )
    data_url: str = Field(
        ...,
        max_length=MAX_FILE_DATA_URL_CHARS,
        description="data:application/pdf;base64,... (PDF skills), data:text/plain;base64,... or "
        "data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,... "
        "(.txt/.docx docs — max ~2.5MB decoded each)",
    )


class ChatMessage(BaseModel):
    role: str = Field(description="teacher | assistant")
    text: str
    meta: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Per-message stamp. Assistant turns carry the engine meta "
        "(model, mode, elapsed ms, suggest_camera, image_processed, engine_error); "
        "teacher photo turns carry the image data URL",
    )


class ComposeSessionRestore(BaseModel):
    """Client-held session state, sent back when per-instance storage rotated
    (the old session 404s on this instance). The server rebuilds the session
    from this payload, then runs the pending turn in the SAME request — the
    rotation becomes invisible to the teacher. History rides back as text +
    meta; the engine reads only text turns, so image payloads are optional
    (the client keeps them only for recent turns to bound the payload)."""

    history: List[ChatMessage] = Field(
        default_factory=list,
        description="Prior conversation turns (greeting included) in order",
        max_length=MAX_RESTORE_HISTORY,
    )
    paper: Optional[Dict[str, Any]] = Field(
        default=None, description="The session's current paper, if one exists"
    )
    document: Optional[Dict[str, Any]] = Field(
        default=None,
        description="The session's current template document (letter/application/…), if one exists",
    )
    intake: Optional[Dict[str, Any]] = Field(
        default=None, description="The intake checklist captured so far"
    )
    language: Optional[str] = Field(
        default=None, description="Session language hint (sindhi | urdu | english)"
    )
    title: Optional[str] = Field(default=None, description="Session title")


class ComposeSessionCreate(BaseModel):
    """Create a chat session with the greeting; optionally compose the first
    draft immediately when `first_message` is present (one round trip for the
    teacher's very first action)."""

    first_message: Optional[str] = Field(
        default=None,
        description="Optional first teacher message — when present the engine composes immediately and the session returns with the first draft",
    )
    image_data_url: Optional[str] = Field(
        default=None,
        max_length=9_000_000,
        description="Optional photo riding WITH the first message — a photo-first start is "
        "ONE request (create + agent turn), which is rotation-proof on serverless",
    )
    restore: Optional[ComposeSessionRestore] = Field(
        default=None,
        description="Rebuild a rotated session (404 'not found on this server instance') from "
        "the client-held transcript, then run the pending first_message/photo turn",
    )
    files: Optional[List[ComposeFileIn]] = Field(
        default=None,
        max_length=MAX_FILES_PER_MESSAGE,
        description="PDF AND .txt/.docx files attached to the FIRST message (pdf skills / doc text extraction)",
    )
    images: Optional[List[ComposeFileIn]] = Field(
        default=None,
        max_length=MAX_IMAGES_PER_MESSAGE,
        description="Photos attached to the FIRST message (data:image/... URLs) — "
        "several per turn (the attach tray; the camera path keeps image_data_url)",
    )
    title: Optional[str] = None
    memory_index: Optional[List[Dict[str, Any]]] = Field(
        default=None,
        max_length=40,
        description="THE DEVICE LIBRARY (user mandate: local memories + past chats) — the "
        "compact roster of the chats saved on this device (id, title, time, first ask, "
        "artifact summary). The recall_paper skill searches it deterministically; the "
        "full artifacts stay on the device and are pulled by chat_id when a match opens.",
    )
    model: Optional[str] = Field(
        default=None,
        description="The teacher's model-select pick for the chat ORCHESTRATOR "
        "(compose_agent.CHAT_MODEL_REGISTRY). Unknown/absent -> the pinned "
        "default. Worker calls always run on the production paper engine.",
    )
    paper_model: Optional[str] = Field(
        default=None,
        description="The teacher's PAPER-ENGINE pick "
        "(compose_agent.PAPER_MODEL_REGISTRY) — the brain that WRITES/EDITS "
        "papers and documents this turn. Unknown/absent -> the pinned "
        "production engine.",
    )
    mode: Optional[str] = Field(
        default=None,
        description='"chat" (default) — free conversation that escalates into a short intake '
        "once the teacher wants a paper (or sends a photo of one). "
        '"instant" — compose on the first message, state assumptions. '
        '"interview" — conversational interrogation first: one question per turn until '
        "the intake checklist is filled or the teacher says just make it",
    )
    template: Optional[str] = Field(
        default=None,
        max_length=80,
        description="THE TEMPLATE PICK for the first turn (the strict UX flow) — the id "
        "of the visual template tapped in the carousel; its complete HTML becomes the "
        "author engine's base. Same contract as ComposeMessageIn.template.",
    )
    template_base_html: Optional[str] = Field(
        default=None,
        max_length=6_000_000,
        description="THE USER TEMPLATE'S OWN HTML (#46): the teacher's uploaded "
        "handwritten page, digitized once into a reusable format. The client sends "
        "the full skeleton when the pick is a user template (template='user:<id>') — "
        "it outranks the server library (an id the library can never know).",
    )


class ComposeMessageIn(BaseModel):
    text: Optional[str] = Field(
        default=None,
        max_length=4000,
        description="Teacher's message (optional when a photo is sent). NO min_length "
        "here on purpose: a field-level min_length=1 fired BEFORE the model validator "
        "below and rejected photo-only turns (text \"\" + photo -> raw 422 "
        "'String should have at least 1 character' — the exact 'upload an image threw "
        "an error' bug found live). The model validator is the single gate.",
    )
    image_data_url: Optional[str] = Field(
        default=None,
        max_length=9_000_000,
        description="Optional photo as a data:image/...;base64,... URL (PNG/JPEG/WebP, max 6MB decoded)",
    )
    files: Optional[List[ComposeFileIn]] = Field(
        default=None,
        max_length=MAX_FILES_PER_MESSAGE,
        description="PDF and .txt/.docx files attached this turn (merge / extract / watermark skills' "
        "input; docs are text-extracted as source material) — max 6 files, ~2.5MB decoded each "
        "(serverless body-limit reality)",
    )
    images: Optional[List[ComposeFileIn]] = Field(
        default=None,
        max_length=MAX_IMAGES_PER_MESSAGE,
        description="Photos attached this turn as data:image/...;base64,... URLs — "
        "several per turn (the attach tray: 'add as many images as you want'). "
        "image_data_url stays for the single-camera path; both ride the turn.",
    )
    model: Optional[str] = Field(
        default=None,
        description="The teacher's model-select pick for the chat ORCHESTRATOR "
        "(compose_agent.CHAT_MODEL_REGISTRY). Unknown/absent -> the pinned "
        "default. Worker calls always run on the production paper engine.",
    )
    paper_model: Optional[str] = Field(
        default=None,
        description="The teacher's PAPER-ENGINE pick "
        "(compose_agent.PAPER_MODEL_REGISTRY) — the brain that WRITES/EDITS "
        "papers and documents this turn. Unknown/absent -> the pinned "
        "production engine.",
    )
    regenerate: bool = Field(
        default=False,
        description="The RETRY button (user mandate: a retry option for a fully "
        "generated answer): re-run the author engine for a FRESH alternative "
        "of the last artifact with the same requirements. Releases the "
        "template gate (it already ran for this artifact) and makes the text "
        "field optional (the retry may carry no words).",
    )
    template: Optional[str] = Field(
        default=None,
        max_length=80,
        description="THE TEMPLATE PICK (the strict UX flow): the id of the visual "
        "template the teacher tapped in the carousel (templates_library). The "
        "template's complete HTML becomes the author engine's base this turn. "
        "Absence keeps whatever pick the chat already holds.",
    )
    template_base_html: Optional[str] = Field(
        default=None,
        max_length=6_000_000,
        description="THE USER TEMPLATE'S OWN HTML (#46/#47): rides ONLY for a "
        "user:<id> pick — the digitized design the teacher uploaded, seeded as "
        "the artifact's v1 so the author round runs as an in-place EDIT. Without "
        "this field on ComposeMessageIn the pick's base silently vanished "
        "(found live: the pick turn built from scratch, the design gone).",
    )
    memory_index: Optional[List[Dict[str, Any]]] = Field(
        default=None,
        max_length=40,
        description="THE DEVICE LIBRARY (user mandate: local memories + past chats) — the "
        "compact roster of the chats saved on this device. recall_paper searches it; "
        "the full artifacts stay on the device and ride back by chat_id when a "
        "matched paper is opened on screen.",
    )

    @model_validator(mode="after")
    def _text_or_photo(self) -> "ComposeMessageIn":
        has_text = bool(self.text and self.text.strip())
        has_photo = bool(self.image_data_url and self.image_data_url.strip())
        # A PDF-only turn (files attached, empty composer) is valid exactly
        # like a photo-only turn — the single gate below is the ONLY gate
        # (field-level constraints here would resurrect the photo-only 422).
        has_files = bool(self.files and [f for f in self.files if (f.data_url or "").strip()])
        has_images = bool(self.images and [f for f in self.images if (f.data_url or "").strip()])
        if (
            not has_text
            and not has_photo
            and not has_files
            and not has_images
            and not self.regenerate
        ):
            raise ValueError("Send a message, a photo, or attach a file")
        return self


class ComposeSessionOut(BaseModel):
    id: str
    title: str
    language: str
    mode: str = "chat"  # chat | instant | interview
    paper: Optional[Dict[str, Any]] = None
    document: Optional[Dict[str, Any]] = Field(
        default=None,
        description="The session's live document. kind='html' is the Autonomous "
        "Document Architect artifact (complete self-contained A4 HTML with "
        "versioned states); absence of kind is the legacy SchoolDocument JSON.",
    )
    intake: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Chat/interview tracking: the intake checklist captured so far (class, subject, "
        "exam type, marks, duration, question style/count, topics, ready)",
    )
    messages: List[ChatMessage] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ComposeSessionSummary(BaseModel):
    """Sidebar row for the session list — light payload, no messages/paper."""

    id: str
    title: str
    mode: str
    has_paper: bool = Field(description="True once the engine has composed a draft")
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ComposeSessionRename(BaseModel):
    title: str = Field(min_length=1, max_length=255)


class SelectVersionIn(BaseModel):
    """Deterministic paper-set version switch (the tabs' 'Make main') —
    no model call; the stored set mutates for real."""

    version: int = Field(ge=1, le=8, description="1-based position in the paper set")


class VisionQAIn(BaseModel):
    """THE VISION SELF-CORRECTION LOOP's wire shape: the client rendered the
    A4 document, screenshotted the page(s), and sends them back for the VLM
    to inspect. One call, one verdict; a fix round (when needed) lands as a
    new versioned state of the same document."""

    doc_id: str = Field(min_length=1, max_length=60, description="Which document artifact")
    version: Optional[int] = Field(
        default=None, ge=1, le=8, description="The version the screenshots show"
    )
    screenshots: List[str] = Field(
        min_length=1,
        max_length=4,
        description="Rendered A4 page(s) as data:image/png;base64,... URLs, in order",
    )
    note: Optional[str] = Field(
        default=None, max_length=600,
        description="Optional client context (e.g. the user-visible viewport used)",
    )


class SelectionEditIn(BaseModel):
    """THE IN-APP EDITOR's word surgery ask (#67: "only certain words
    writing, not the whole page generation"). The teacher selected a span
    inside the sheet editor and asked for a change; the engine answers with
    ONLY the replacement words. Sessionless by design — a pure text service,
    the fastest path in the app (no DB row is read or written)."""

    text: str = Field(
        default="",
        max_length=8000,
        description="The field/paragraph text the selection lives in — context only, never output",
    )
    selection: str = Field(
        min_length=1,
        max_length=800,
        description="The exact words the teacher selected — the ONLY thing that gets rewritten",
    )
    instruction: Optional[str] = Field(
        default=None,
        max_length=400,
        description="What to do with the selection ('asan lafz', 'professional tone'…); a sane mild default when absent",
    )
    language: Optional[str] = Field(
        default=None,
        max_length=20,
        description="Script hint: sindhi | urdu | english",
    )


class SelectionEditOut(BaseModel):
    replacement: str = Field(
        description="ONLY the rewritten selection words — spliced by the client into the selected range; the rest of the page is untouched by construction",
    )


class ArtifactSaveIn(BaseModel):
    """THE IN-APP EDITOR's save (#67): the teacher typed / word-edited the
    sheet directly in the app and the result must REPLACE the live artifact —
    the download, the print and every later turn serve the edited sheet.
    Exactly one artifact kind per save; no model call anywhere (deterministic
    persistence)."""

    paper: Optional[Dict[str, Any]] = Field(
        default=None,
        description="The edited exam paper (ExamPaperExtraction-shaped) — stored after a validation pass",
    )
    document: Optional[Dict[str, Any]] = Field(
        default=None,
        description="The edited legacy SchoolDocument — stored RAW (the layout knobs the schema strips must survive)",
    )
    html: Optional[str] = Field(
        default=None,
        max_length=6_000_000,
        description="The edited A4 html for a kind='html' artifact — saved as a NEW version (the version history is the audit trail)",
    )
    note: Optional[str] = Field(
        default=None,
        max_length=300,
        description="Version note for an html save (shown on the version chips)",
    )

    @model_validator(mode="after")
    def _exactly_one(self) -> "ArtifactSaveIn":
        provided = [k for k in ("paper", "document", "html") if getattr(self, k) is not None]
        if len(provided) != 1:
            raise ValueError("Send exactly one of: paper | document | html")
        return self
