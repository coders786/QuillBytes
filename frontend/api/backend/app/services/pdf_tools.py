"""PDF manipulation skills — the engine-side powers behind the agent's
merge_pdfs / extract_pdf_pages / watermark_pdf tools (the "add pdf
manipulation skills to AI" mandate).

Everything here is DETERMINISTIC pypdf/reportlab work — no model in the
loop — so a merge or a watermark can never mangle a document. The agent
only decides WHICH skill to run and with which arguments; the bytes-level
work lives here.

Upload reality (Vercel serverless request body ~4.5MB): every attached PDF
is capped at MAX_PDF_BYTES decoded and MAX_FILES_PER_TURN files per message;
the schema enforces the base64 caps, this module re-validates after decode
(schema checks the wire shape, this checks the actual bytes).
"""
import base64
import binascii
import io
import os
import re
from typing import Any, Dict, List, Optional, Tuple

from pypdf import PdfReader, PdfWriter
from reportlab.lib import colors
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen import canvas as pdfcanvas

MAX_PDF_BYTES = 2_500_000  # decoded bytes per file (~4MB body with base64 + JSON)
MAX_FILES_PER_TURN = 4
SPLIT_CAP = 30  # a bare "split it" on a 200-page file would flood the chat

_PDF_MIME_PREFIX = "data:application/pdf;base64,"
_PDF_MAGIC = b"%PDF-"

# Reuse the bundled Unicode font (Amiri covers Arabic/Sindhi/Urdu script) so
# a watermark can carry the school's real name in its own script — Helvetica
# would render those as black boxes. Imported lazily from pdf_generator's
# registration logic (FONT_NAME registers on first use of that module).
_UNICODE_FONT = "QuillBytesSindhi"


class PdfSkillError(ValueError):
    """A PDF skill failed on the given input — the message is written for the
    AGENT to relay (tool result), so it stays plain and actionable."""


# ---------------------------------------------------------------------------
# decode + inspect
# ---------------------------------------------------------------------------

def _reader(data: bytes, what: str = "PDF") -> PdfReader:
    if len(data) > MAX_PDF_BYTES:
        raise PdfSkillError(
            f"{what} is too large ({len(data) // 1024} KB) — the limit is "
            f"{MAX_PDF_BYTES // 1024} KB per file. Ask the teacher to send a smaller file."
        )
    if not data.startswith(_PDF_MAGIC):
        raise PdfSkillError(f"{what} is not a readable PDF file.")
    try:
        return PdfReader(io.BytesIO(data))
    except Exception:
        raise PdfSkillError(
            f"{what} looks damaged or password-protected — ask the teacher for an unprotected copy."
        )


def decode_pdf_data_url(data_url: str, name: Optional[str] = None) -> Tuple[bytes, int]:
    """Strict decode of one attached PDF data URL -> (bytes, page_count).
    Raises PdfSkillError (router -> friendly 422) on anything unreadable."""
    raw = (data_url or "").strip()
    if not raw.lower().startswith(_PDF_MIME_PREFIX):
        raise PdfSkillError("Attach PDF files (the paperclip button accepts photos and PDFs).")
    b64 = raw.split(",", 1)[1] if "," in raw else ""
    try:
        data = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise PdfSkillError("That PDF file arrived corrupted — please attach it again.")
    reader = _reader(data, name or "The file")
    try:
        pages = len(reader.pages)
    except Exception:
        pages = 0
    if pages < 1:
        raise PdfSkillError(f"{name or 'That PDF'} has no readable pages.")
    return data, pages


def count_pages(data: bytes) -> int:
    try:
        return len(_reader(data).pages)
    except PdfSkillError:
        raise
    except Exception:
        return 0


def extract_text_digest(
    data: bytes, max_pages: int = 6, max_chars: int = 3500
) -> str:
    """THE READABLE SOURCE (#94, media support — user mandate: "add media
    support basically users can add sources to make the desired document and
    AI might intelligently able to read it"): the real TEXT of an attached
    PDF, page-marked, so the AUTHOR engine can build FROM the attachment
    (the paperclip used to be manipulation-only — merge/extract/watermark —
    the teacher's past-paper PDF never reached the writing brain).

    Honest empty string on anything unreadable — an encrypted file (empty
    password tried), a scanned-images sheet (no text layer), garbage bytes.
    NEVER raises: a dead attachment can never kill a turn."""
    try:
        reader = _reader(data, "PDF")
    except Exception:
        return ""
    try:
        if getattr(reader, "is_encrypted", False):
            try:
                if not reader.decrypt(""):
                    return ""
            except Exception:
                return ""
        total = len(reader.pages)
        pages = min(total, max(0, int(max_pages)))
        bits: List[str] = []
        used = 0
        for i in range(pages):
            try:
                txt = (reader.pages[i].extract_text() or "").strip()
            except Exception:
                txt = ""
            if not txt:
                continue
            block = f"[page {i + 1}] {txt}"
            if bits and used + len(block) > max_chars:
                break
            block = block[: max(0, max_chars - used)]
            bits.append(block)
            used += len(block) + 2
            if used >= max_chars:
                break
        out = "\n\n".join(bits)
        if total > pages and out:
            out += f"\n\n[document has {total} pages total — first {pages} shown]"
        return out[:max_chars]
    except Exception:
        return ""


def describe_files(files: List[Dict[str, Any]]) -> str:
    """The FILES block that rides into the agent's context so the lite model
    can reason over the attachments by name and page count — and KNOWS that
    only the tool call produces anything (found live: the lite model said
    'watermark lag jata hai' with function_calls: 0 — words alone do nothing)."""
    if not files:
        return ""
    parts = []
    for i, f in enumerate(files, 1):
        nm = f.get("name") or f"file-{i}.pdf"
        parts.append(f"{nm} ({f.get('pages', '?')} pages)")
    return (
        "PDF FILES ATTACHED THIS TURN: " + ", ".join(parts) + ".\n"
        "The PDF tools (merge_pdfs / extract_pdf_pages / watermark_pdf) operate on "
        "these files by name. CRITICAL: if the teacher asks for ANY action on these "
        "files — merging, splitting, extracting pages, watermarking — you MUST call "
        "the matching tool in THIS turn. Your words alone do NOTHING: without the "
        "tool call nothing is produced and no download button appears — the tool "
        "call IS the action. Never say a PDF action is done without its tool call."
    )


def resolve_file(state: Dict[str, Any], name: Optional[str], tool: str) -> Tuple[str, bytes]:
    """Resolve the file argument of a skill against the files attached THIS
    turn. One file attached -> it is the default; several -> a name (or
    1-based position) is required."""
    files = state.get("files") or []
    if not files:
        raise PdfSkillError(
            f"No PDF is attached to work on. {tool.capitalize()} needs the teacher to "
            "attach the PDF file(s) first (the paperclip button)."
        )
    wanted = (name or "").strip()
    if not wanted:
        if len(files) == 1:
            f = files[0]
            return f.get("name") or "file.pdf", f["data"]
        raise PdfSkillError(
            "Several PDFs are attached — tell me WHICH file (its name) this "
            f"{tool} should work on."
        )
    # name match (case-insensitive), then 1-based position
    for f in files:
        if str(f.get("name") or "").strip().lower() == wanted.lower():
            return f.get("name") or wanted, f["data"]
    if wanted.isdigit() and 1 <= int(wanted) <= len(files):
        f = files[int(wanted) - 1]
        return f.get("name") or f"file-{wanted}.pdf", f["data"]
    raise PdfSkillError(
        f"No attached file is called '{wanted[:80]}'. The attached files are: "
        + ", ".join(str(f.get("name") or "?") for f in files)
        + "."
    )


# ---------------------------------------------------------------------------
# the skills
# ---------------------------------------------------------------------------

def merge_pdfs(files: List[Dict[str, Any]]) -> Tuple[bytes, int]:
    """Merge the attached PDFs in the order they were sent -> (bytes, pages).
    At least TWO files are required (one file has nothing to merge)."""
    usable = [f for f in files if f.get("data")]
    if len(usable) < 2:
        raise PdfSkillError(
            "Merging needs at least TWO PDF files — ask the teacher to attach "
            "the remaining file(s) in their next message."
        )
    writer = PdfWriter()
    total = 0
    for f in usable:
        reader = _reader(f["data"], f.get("name") or "A file")
        for page in reader.pages:
            writer.add_page(page)
            total += 1
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue(), total


def parse_page_ranges(spec: str, total: int) -> List[int]:
    """'1-3, 5' (1-based, order-free, human-friendly) -> sorted unique
    0-based page indices clamped to the document. Raises on garbage."""
    text = (spec or "").strip()
    if not text:
        raise PdfSkillError("Which pages? Give the page numbers (e.g. '1-3, 5').")
    picked: set = set()
    for chunk in text.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        m = re.fullmatch(r"(\d+)\s*[-–]\s*(\d+)", chunk)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            if a > b:
                a, b = b, a
            for p in range(a, b + 1):
                picked.add(p - 1)
        elif chunk.isdigit():
            picked.add(int(chunk) - 1)
        else:
            raise PdfSkillError(f"'{chunk[:40]}' is not a page number or range I understand.")
    pages = sorted(p for p in picked if 0 <= p < total)
    if not pages:
        raise PdfSkillError(
            f"None of those pages exist — the document has {total} page(s)."
        )
    return pages


def extract_pages(data: bytes, pages_spec: str) -> Tuple[bytes, int]:
    """Pull the given pages (1-based spec) into one new PDF."""
    reader = _reader(data)
    total = len(reader.pages)
    indices = parse_page_ranges(pages_spec, total)
    writer = PdfWriter()
    for i in indices:
        writer.add_page(reader.pages[i])
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue(), len(indices)


def split_all_pages(data: bytes) -> Tuple[List[Tuple[int, bytes]], int]:
    """Bare 'split it' -> one PDF per page. Returns ([(page_no_1based, bytes)],
    total). A document with more than SPLIT_CAP pages asks for explicit
    ranges instead of flooding the chat with 200 files."""
    reader = _reader(data)
    total = len(reader.pages)
    if total > SPLIT_CAP:
        raise PdfSkillError(
            f"That document has {total} pages — splitting page-by-page would make "
            f"{total} files. Tell me which page ranges to pull out instead "
            "(e.g. '1-10' and '11-20')."
        )
    out: List[Tuple[int, bytes]] = []
    for i, page in enumerate(reader.pages):
        writer = PdfWriter()
        writer.add_page(page)
        buf = io.BytesIO()
        writer.write(buf)
        out.append((i + 1, buf.getvalue()))
    return out, total


def watermark_pdf(data: bytes, text: str) -> Tuple[bytes, int]:
    """Stamp a light diagonal watermark on EVERY page. Uses the bundled
    Unicode font so Sindhi/Urdu school names stamp correctly; falls back to
    Helvetica for plain Latin text. Returns (bytes, pages)."""
    stamp = (text or "").strip()[:60]
    if not stamp:
        raise PdfSkillError("What should the watermark say? (school name, 'DRAFT', …)")
    reader = _reader(data)
    latin_only = all(ord(ch) < 0x370 for ch in stamp)
    font = "Helvetica-Bold" if latin_only else _ensure_unicode_font()
    # pypdf >= 7: pages must be ATTACHED to a writer before merge_page —
    # clone the whole document up front (found live: merging onto a bare
    # reader page raised DeprecationError).
    writer = PdfWriter(clone_from=reader)
    for page in writer.pages:
        box = page.mediabox
        w, h = float(box.width), float(box.height)
        buf = io.BytesIO()
        c = pdfcanvas.Canvas(buf, pagesize=(w, h))
        c.saveState()
        c.translate(w / 2, h / 2)
        c.rotate(38)
        c.setFont(font, 44)
        c.setFillColor(colors.Color(0, 0, 0, alpha=0.09))
        c.drawCentredString(0, -14, stamp)
        c.restoreState()
        c.save()
        buf.seek(0)
        overlay = PdfReader(buf).pages[0]
        page.merge_page(overlay)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue(), len(writer.pages)


def _ensure_unicode_font() -> str:
    """Register the bundled Amiri font once (same family the paper PDFs use).
    Falls back to Helvetica when the font file is missing entirely — a
    Latin-only watermark still beats a failed skill."""
    global _UNICODE_FONT
    try:
        pdfmetrics.getFont(_UNICODE_FONT)
        return _UNICODE_FONT
    except Exception:
        pass
    here = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "assets"))
    for cand in (
        os.path.join(here, "Amiri-Regular.ttf"),
        os.path.join(here, "Lateef-Regular.ttf"),
    ):
        if os.path.exists(cand):
            try:
                pdfmetrics.registerFont(pdfmetrics.TTFont(_UNICODE_FONT, cand))
                return _UNICODE_FONT
            except Exception:
                continue
    return "Helvetica-Bold"
