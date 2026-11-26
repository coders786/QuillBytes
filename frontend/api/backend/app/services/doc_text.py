"""Typed-document text extraction (.txt / .docx) — the DOC door.

User mandate (2026-11-26): "add urdu docs like txt and other doc type input
support and processing". Handwritten work rides photos and the vision engine;
TYPED documents (Urdu notes, English chapters, school circulars saved as
.docx) arrive through the SAME attach tray as text — this service turns their
bytes into clean text the chat can author from.

HARD CONSTRAINT — serverless bundle size: the Vercel function sits near the
250MB cap (requirements.txt header law). python-docx would drag lxml in, so
.docx extraction is pure stdlib: a docx IS a zip whose word/document.xml
carries the paragraphs — zipfile + xml.etree read it with zero new wheels.

THE HONEST CAPS: a doc that decodes but overflows the budget is TRUNCATED
with a visible note riding the text — never silently dropped, never a turn
killer. Every failure raises DocTextError; the router turns it into a
friendly 422 (the pdf decode law).
"""

from __future__ import annotations

import io
import re
import zipfile
import xml.etree.ElementTree as ET
from base64 import b64decode
from typing import Tuple

DOC_TEXT_MAX_BYTES = 2_500_000          # mirror the PDF decode cap
DOC_TEXT_MAX_CHARS = 120_000            # ~30k tokens of source material cap

TXT_MIME = "text/plain"
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

_DATA_URL_RE = re.compile(r"^data:([^;,]+);base64,(.*)$", re.DOTALL)
_TRIM_NOTE = (
    "\n\n[DOCUMENT TRUNCATED — the attached file is longer than the "
    "{chars} character budget. The first {chars} characters ride this "
    "turn; ask the teacher to split the file or name the sections that "
    "matter.]"
)


class DocTextError(ValueError):
    """A doc attachment that cannot be decoded — the router renders a
    friendly 422 from this (the pdf_tools.PdfSkillError precedent)."""


def looks_like_doc(name: str, data_url: str) -> bool:
    """Route one attachment between the PDF skills and this extractor.
    The FILE NAME is the truth (the UI stamps the real extension); the
    data URL's mime is the second witness."""
    lowered = (name or "").lower()
    if lowered.endswith(".txt") or lowered.endswith(".docx"):
        return True
    mime = ""
    m = _DATA_URL_RE.match(data_url or "")
    if m:
        mime = (m.group(1) or "").split(";")[0]
    return mime in (TXT_MIME, DOCX_MIME, "application/txt")


def decode_doc_data_url(data_url: str, name: str) -> Tuple[bytes, str]:
    """Validate + decode one doc data URL -> (raw bytes, kind 'txt'|'docx').
    Raises DocTextError on anything unreadable (the pdf decode law)."""
    label = (name or "document").strip()[:160]
    m = _DATA_URL_RE.match(data_url or "")
    if not m:
        raise DocTextError(f"{label}: not a base64 data URL")
    mime = (m.group(1) or "").lower()
    try:
        raw = b64decode(m.group(2), validate=False)
    except Exception as exc:  # noqa: BLE001 — surfaced as a friendly 422
        raise DocTextError(f"{label}: base64 decode failed") from exc
    if len(raw) > DOC_TEXT_MAX_BYTES:
        raise DocTextError(
            f"{label}: file is larger than the 2.5MB attachment cap"
        )
    if raw[:2] == b"PK" or mime == DOCX_MIME or label.lower().endswith(".docx"):
        return raw, "docx"
    return raw, "txt"


def _decode_txt(raw: bytes) -> str:
    """Encoding ladder for real-world txt files: BOM'd UTF first, then
    plain UTF-8, UTF-16 (Windows 'Unicode' exports), and cp1252 last —
    an undecodable byte is replaced, never a crashed turn."""
    for candidate in ("utf-8-sig", "utf-8", "utf-16", "cp1252"):
        try:
            return raw.decode(candidate)
        except (UnicodeDecodeError, ValueError):
            continue
    return raw.decode("utf-8", errors="replace")


_W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _docx_paragraph_text(p_el) -> str:  # noqa: ANN001 — Element
    """One w:p -> its visible text: w:t runs joined, w:tab -> tab,
    w:br/w:cr -> newline (the structure a typed document actually has)."""
    parts: list = []
    for node in p_el.iter():
        tag = node.tag
        if tag == _W_NS + "t":
            parts.append(node.text or "")
        elif tag == _W_NS + "tab":
            parts.append("\t")
        elif tag in (_W_NS + "br", _W_NS + "cr"):
            parts.append("\n")
    return "".join(parts)


def _decode_docx(raw: bytes) -> str:
    """The docx contract: word/document.xml holds the body; every w:p is a
    paragraph. Headers/footers/footnotes stay out — the body is what a
    teacher means by 'the document'. A zip without that part is not a docx."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as zf:
            xml_bytes = zf.read("word/document.xml")
    except (zipfile.BadZipFile, KeyError) as exc:
        raise DocTextError("not a readable .docx (word/document.xml missing)") from exc
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise DocTextError("corrupt .docx markup") from exc
    lines = [
        _docx_paragraph_text(p)
        for p in root.iter(_W_NS + "p")
    ]
    text = "\n".join(line for line in lines if line.strip())
    # collapse 3+ blank lines to one — model tokens are paid per character
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def extract_text(raw: bytes, kind: str) -> str:
    """bytes -> clean text for the model (public seam for tests)."""
    if kind == "docx":
        return _decode_docx(raw)
    return _decode_txt(raw).strip()


def decode_doc_file(name: str, data_url: str) -> dict:
    """One attachment -> the doc entry the turn carries:
    {name, kind: 'doc', doc_kind, text, chars, truncated}."""
    label = (name or "document").strip()[:160]
    raw, kind = decode_doc_data_url(data_url, label)
    text = extract_text(raw, kind)
    truncated = len(text) > DOC_TEXT_MAX_CHARS
    if truncated:
        text = text[:DOC_TEXT_MAX_CHARS] + _TRIM_NOTE.format(chars=DOC_TEXT_MAX_CHARS)
    if not text:
        raise DocTextError(f"{label}: the file decoded but holds no readable text")
    return {
        "name": label,
        "kind": "doc",
        "doc_kind": kind,
        "text": text,
        "chars": len(text),
        "truncated": truncated,
    }


def describe_docs(docs: list) -> str:
    """The DOCS block riding the agent context (the describe_files
    precedent): names first, then the FULL extracted text per doc — the
    model reads the typed document with its own eyes this turn and builds
    from it. pdf files describe themselves separately; these are sources,
    not pdf-skill operands."""
    if not docs:
        return ""
    header_parts = []
    for d in docs:
        size = f"{d.get('chars', 0)} chars"
        kind_label = ".docx" if d.get("doc_kind") == "docx" else ".txt"
        header_parts.append(f"{d.get('name')} ({kind_label}, {size})")
    blocks = [
        "DOCUMENT FILES ATTACHED THIS TURN: " + ", ".join(header_parts) + "."
    ]
    for d in docs:
        blocks.append(
            f"--- THE FULL TEXT OF {d.get('name')} "
            f"({'truncated at the budget' if d.get('truncated') else 'complete'}) ---\n"
            f"{d.get('text', '')}"
        )
    blocks.append(
        "These are SOURCE MATERIAL the teacher attached (Urdu, Sindhi or "
        "English typed notes/chapters/documents). Use their REAL content for "
        "whatever the ask needs — a paper, a letter, notes, a rewrite — never "
        "ask the teacher to paste the same text again, and never invent "
        "content beyond what these words, the conversation and verified "
        "sources carry."
    )
    return "\n\n".join(blocks)
