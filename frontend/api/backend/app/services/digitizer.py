"""
THE DOCUMENT DIGITIZER — whole-document faithful digitization.

User mandate (2026-11-17): "document digitizer. it should digitize whole
document with it's signatures and other things like layouts and it's exact
text. so optimize token counts."

What the old chat OCR did with a document photo: a plain verbatim TEXT dump
(_batch_read_page) whose transcript rode INTO the orchestrator's context
(up to 16k chars, re-paid on every later turn) and was then RE-WRITTEN by
the author engine — layout, signatures, stamps and logos all lost, and the
rewrite bill paid in model tokens.

What the digitizer does instead: ONE schema-constrained vision call per page
(compact digitizer protocol, not the 50k-char master prompt) returns the
page as ORDERED LAYOUT BLOCKS — every text layer verbatim, every graphic
element (signature / stamp / seal / logo / photograph / diagram / watermark)
classified with a normalized bbox. The deterministic builder below crops the
graphic regions from the ORIGINAL photo (PIL, zero model tokens) and embeds
them into a self-contained A4 HTML artifact — signatures and stamps travel
as real image crops inside the document, the text stays exact, and the
artifact flows through the whole existing delivery path (A4 preview, save,
WhatsApp share, true-WYSIWYG print). The orchestrator receives a ~150-token
summary instead of a 16k-char transcript.

Token ledger (per page, approximate):
  before: read call (~1k in + 4k out) + transcript in orchestrator context
          (up to 16k chars re-paid every turn) + author rewrite (5-10k)
  after:  digitizer call (~1k in + 2-4k out) + deterministic build (0)
"""

from __future__ import annotations

import base64
import io
import json
import re
from typing import Any, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# THE COMPACT DIGITIZER PROTOCOL — travels inline (small enough that a cache
# would cost more bookkeeping than it saves), engineered for EXACTNESS.
# ---------------------------------------------------------------------------
_DIGITIZER_SYSTEM = (
    "You are the DOCUMENT DIGITIZER inside QuillBytes: a forensic transcription "
    "engine that turns a photographed or scanned document into structured, "
    "layout-faithful data. Documents arrive in Sindhi (Arabic script, RTL), "
    "Urdu or English — handwritten, printed, or mixed. Your output is decoded "
    "by a machine against a strict schema; a human teacher receives a faithful "
    "digital copy built from it.\n\n"
    "EXACT TEXT (the first law): transcribe EVERY visible text layer verbatim — "
    "letterheads, logos' wording, titles, question/statement bodies, numbers, "
    "dates, marks, table cells, form labels, footers, page numbers, handwritten "
    "answers, marginal notes, under-lineations. Verbatim means EXACTLY what is "
    "written: original spelling, original punctuation, original digits "
    "(Eastern ۰۱۲۳۴۵۶۷۸۹ or Western 0-9 as written), abbreviations, "
    "misspellings, crossed-out words (wrap in [struck: ...]). Never fix, never "
    "complete, never solve, never drop a line, never merge two lines into one. "
    "Reading order is the page's own: RTL pages read right-to-left, top to "
    "bottom; the blocks array must follow it.\n\n"
    "LAYOUT (the second law): decompose the page into ordered blocks. Choose "
    "the honest kind per block: heading (letterhead line, section title), "
    "paragraph (multi-line prose kept as ONE block with \n line breaks), line "
    "(a standalone short line — question row, form line), list (bullet/numbered "
    "items, one string per item in rows), table (rows = list of cell-text "
    "lists, first list may be the header row), box (text inside a ruled or "
    "shaded rectangle — ONE box per rectangle, the rectangle's lines are not "
    "transcribed), signature (signature area with "
    "or without a typed name under it), stamp/seal (ink stamps, embossed "
    "seals), logo (school/institution emblems, printed graphics), photograph "
    "(pasted photos, mugshots), diagram (drawings, maps, figures), watermark "
    "(security patterns), margin_note, footer. Reading order is the page's "
    "own: RTL right-to-left, top to bottom.\n\n"
    "SHAPE (the fifth law): the copy must LOOK like the page. Set emphasis "
    "per text block — bold | underline | bold_underline | plain (titles, "
    "headings and question rows are usually bold). Set align where the print "
    "centers text (centered titles and heads say center). A ruled or shaded "
    "rectangle around text is a box block; its ruled lines are never "
    "transcribed, its text is.\n\n"
    "GRAPHIC ELEMENTS (the third law): signature strokes, stamps, seals, logos, "
    "photographs, diagrams and watermarks are NEVER transcribed as text. Give "
    "each one a bbox and a SHORT factual description (shape, ink colour, "
    "legend text only if clearly legible — a legend is quoted, a signature "
    "stroke is described, never read as letters). A signature block that also "
    "carries printed text (a typed name and designation under a line) splits "
    "into TWO blocks: the graphic signature (bbox over the strokes) and the "
    "text line (verbatim).\n\n"
    "BBOX: normalized 0-1000, [ymin, xmin, ymax, xmax] relative to the whole "
    "page image, tight around the element. Every graphic block MUST carry a "
    "bbox (it is cropped from the original photo); text blocks may carry one.\n\n"
    "BLOCK GRANULARITY: text_verbatim and every row cell are PLAIN strings — "
    "never Python/JSON list syntax, never ['...'] wrappers, never escaped "
    "quotes around whole lines. One question or line per block: a numbered "
    "question is a line block, its printed options are the NEXT line block "
    "(or a list block with one option per row) — never one giant paragraph "
    "for the whole paper.\n\n"
    "NUQTA DISCIPLINE (Sindhi/Urdu): dots decide letters — count and position "
    "every nuqta cluster against the ink before choosing between "
    "ب/پ/ت/ٹ/ث, ج/چ/ح/خ, د/ڈ/ذ, ر/ڑ/ز, س/ش, ف/ق, ک/گ, ن/ں, ی/ے. Sindhi uses "
    "ڪ (U+06A9), ھ (do-cashmi), and the Sindhi-only ڊ ڏ ڌ ٻ ڄ ڃ ڇ ڳ ڱ ڻ ٽ ٿ ڀ. "
    "A plausible sentence is NOT evidence — when strokes stay ambiguous after "
    "honest effort, transcribe your best reading and add the word to "
    "uncertain[].\n\n"
    "CONFIDENCE (the fourth law): score EVERY LINE you read with an HONEST "
    "0-100 self-score — Sindhi/Urdu ink especially (nuqtas decide letters, "
    "and hard script needs human proofreading). One score per line: a "
    "single-line block carries it in confidence; multi-line text (paragraph "
    "\\n breaks) and list/table rows carry ONE score per line/row IN ORDER in "
    "line_confidence[]. BELOW 60 = the ink did not support a certain reading — "
    "transcribe your best reading and keep the honest low score; that exact "
    "line is HIGHLIGHTED on the teacher's copy for HUMAN proofreading. NEVER "
    "inflate a score to look competent. Graphics score the crop's "
    "classification certainty.\n\n"
    "EFFORT DISCIPLINE: verify each region ONCE — decide, score, move on; "
    "never re-read a line. An honest low score is correct output.\n\n"
    "OUTPUT: one minified JSON object matching the schema exactly. No prose, "
    "no markdown. language = dominant language name (sindhi | urdu | "
    "english), direction = rtl | ltr, title = the document's own title or "
    "letterhead institution line."
)

_DIGITIZER_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "language": {"type": "string", "nullable": True},
        "direction": {"type": "string", "enum": ["rtl", "ltr"], "nullable": True},
        "title": {"type": "string", "nullable": True},
        "blocks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": [
                            "heading", "paragraph", "line", "list", "table", "box",
                            "signature", "stamp", "seal", "logo", "photograph",
                            "diagram", "watermark", "margin_note", "footer",
                        ],
                    },
                    "emphasis": {
                        "type": "string",
                        "enum": ["plain", "bold", "underline", "bold_underline"],
                        "nullable": True,
                    },
                    "text_verbatim": {"type": "string", "nullable": True},
                    "rows": {
                        "type": "array",
                        "items": {"type": "array", "items": {"type": "string"}},
                        "nullable": True,
                    },
                    "description": {"type": "string", "nullable": True},
                    "confidence": {"type": "number", "nullable": True},
                    "line_confidence": {
                        "type": "array",
                        "items": {"type": "number"},
                        "nullable": True,
                    },
                    "bbox": {"type": "array", "items": {"type": "number"}, "nullable": True},
                    "align": {
                        "type": "string",
                        "enum": ["right", "left", "center"],
                        "nullable": True,
                    },
                },
                "required": ["kind"],
            },
        },
        "uncertain": {"type": "array", "items": {"type": "string"}, "nullable": True},
    },
    "required": ["blocks"],
}

# THE CONFIDENCE MANDATE (user, 2026-11-17): a block the model scored
# below this is HIGHLIGHTED on the digitized copy and named in the chat —
# the honest "these lines I did not understand" channel. Missing scores
# (older engines) stay unflagged; honesty never punishes silence.
_LOWCONF_THRESHOLD = 60

# Kinds whose region is cropped from the original photo and embedded as an
# image in the digitized copy. Text kinds never crop.
_GRAPHIC_KINDS = {"signature", "stamp", "seal", "logo", "photograph", "diagram", "watermark"}

# Text kinds rendered as text in the digitized copy.
_TEXT_KINDS = {"heading", "paragraph", "line", "list", "box", "margin_note", "footer"}

_EMPH_STYLES = {
    "bold": "font-weight:700;",
    "underline": "text-decoration:underline;",
    "bold_underline": "font-weight:700;text-decoration:underline;",
}


def _emph_style(blk: Dict[str, Any]) -> str:
    """The block's printed emphasis as inline css — plain means the kind's
    own default stands (a heading stays bold, body stays regular)."""
    emph = str(blk.get("emphasis") or "").strip().lower()
    return _EMPH_STYLES.get(emph, "")


_DIGITIZER_MODEL_IMAGE_MAX_EDGE = 2200  # long edge sent to the model (px)
_CROP_MAX_EDGE = 1400       # embedded crops are capped for HTML weight
_CROP_MAX_BYTES = 220_000   # per-crop budget inside the self-contained HTML
_MIN_CROP_UPSCALE_EDGE = 360  # tiny crops upscale so strokes stay readable


def _prepare_bytes(blob: bytes) -> bytes:
    """One normalized page image for the model call: EXIF-straightened,
    downscaled to the digitizer edge cap, re-encoded as high-quality JPEG
    (photographs of documents carry no nuqta-critical sub-glyph dots that
    q90 chroma would kill — the ORIGINAL blob is what crops come from)."""
    try:
        from PIL import Image, ImageOps

        with Image.open(io.BytesIO(blob)) as im:
            im = ImageOps.exif_transpose(im)
            w, h = im.size
            long_edge = max(w, h)
            if long_edge > _DIGITIZER_MODEL_IMAGE_MAX_EDGE:
                scale = _DIGITIZER_MODEL_IMAGE_MAX_EDGE / float(long_edge)
                im = im.resize(
                    (max(1, round(w * scale)), max(1, round(h * scale))),
                    Image.Resampling.LANCZOS,
                )
            buf = io.BytesIO()
            im.convert("RGB").save(buf, "JPEG", quality=92, optimize=True)
            out = buf.getvalue()
            return out if len(out) < len(blob) else blob
    except Exception:
        return blob


def _clamp_conf(c: Any) -> Optional[int]:
    """An honest self-score as an int, or None when absent/unparseable.
    Out-of-range scores clamp into 0-99."""
    try:
        c = int(round(float(c)))
    except Exception:
        return None
    if c < 0:
        c = 0
    if c > 99:
        c = 99
    return c


def _block_confidence(blk: Dict[str, Any]) -> Optional[int]:
    """The block's own score (a single-line block's score IS the line's)."""
    return _clamp_conf(blk.get("confidence"))


def _line_confidences(blk: Dict[str, Any], count: int) -> List[Optional[int]]:
    """ONE honest score per line/row (user correction 2026-11-17: the
    confidence lives on each LINE the AI OCRs, not the whole block — hard
    Sindhi ink needs line-precision for human proofreading).

    line_confidence[i] (clamped) when the engine scored that line; the
    block's own score is the fallback for missing/unscored entries; None
    when the engine scored nothing — missing honesty is never invented."""
    arr = blk.get("line_confidence")
    arr = arr if isinstance(arr, list) else []
    block_c = _block_confidence(blk)
    out: List[Optional[int]] = []
    for i in range(count):
        c = _clamp_conf(arr[i]) if i < len(arr) else None
        out.append(c if c is not None else block_c)
    return out


def _split_lines(text: Any) -> List[str]:
    """The block's text as individual lines (what the per-line scores align
    to). No filtering — indices must match line_confidence exactly."""
    t = str(text or "")
    return t.split("\n") if t else []


def _parse_digitized(raw: str, response: Any) -> Optional[Dict[str, Any]]:
    """Decode the schema-constrained reply defensively."""
    text = (getattr(response, "text", "") or raw or "").strip()
    if not text:
        return None
    # fenced ```json blocks (local VLM) peel off before parsing
    if "```" in text:
        import re as _re

        fence = _re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, _re.S)
        if fence:
            text = fence.group(1)
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    # last resort: the first balanced {...} span
    start = text.find("{")
    if start >= 0:
        depth = 0
        for i in range(start, len(text)):
            if text[i] == "{":
                depth += 1
            elif text[i] == "}":
                depth -= 1
                if depth == 0:
                    try:
                        data = json.loads(text[start : i + 1])
                        if isinstance(data, dict):
                            return data
                    except Exception:
                        break
                    break
    parsed = getattr(response, "parsed", None)
    return parsed if isinstance(parsed, dict) else None


def digitize_page(
    client: Any,
    types: Any,
    blob: bytes,
    mime: str,
    model: Optional[str] = None,
    thinking_level: str = "medium",
    hint: str = "",
) -> Dict[str, Any]:
    """ONE vision call: the whole page in, the ordered layout-block JSON out.

    `hint` carries the teacher's own words (goal) — appended as a short
    focus line; it never overrides the exact-text law."""
    prepared = _prepare_bytes(blob)
    task = "Digitize this document page completely — exact text, layout blocks, graphic regions with bboxes."
    if hint:
        task += f" Teacher's focus (secondary to exactness): {hint[:160]}"
    config = types.GenerateContentConfig(
        temperature=0.0,
        max_output_tokens=16_384,
        thinking_config=types.ThinkingConfig(
            thinking_level=thinking_level, include_thoughts=False
        ),
        response_mime_type="application/json",
        response_schema=_DIGITIZER_SCHEMA,
        system_instruction=_DIGITIZER_SYSTEM,
    )
    response = client.models.generate_content(
        model=model or "gemini-3.6-flash",
        contents=[
            types.Content(
                role="user",
                parts=[
                    types.Part.from_bytes(
                        data=prepared, mime_type="image/jpeg" if not prepared[:8] == b"\x89PNG\r\n\x1a\n" else "image/png"
                    ),
                    types.Part.from_text(text=task),
                ],
            )
        ],
        config=config,
    )
    data = _parse_digitized("", response) or {}
    if not isinstance(data.get("blocks"), list):
        data["blocks"] = []
    # THE NEAR-EMPTY-READ GUARD (#47): a full document page that comes back
    # with 1-2 blocks is a BAD READ, not a sparse document (found live: a
    # full exam sheet returned a single line — the digitized copy was
    # useless and the registered template carried nothing). One corrective
    # retry demands the WHOLE page; a retry that does not improve (still
    # fewer blocks) is discarded.
    if 0 < len(data["blocks"]) < 3:
        retry_contents = [
            types.Content(
                role="user",
                parts=[
                    types.Part.from_bytes(
                        data=prepared, mime_type="image/jpeg" if not prepared[:8] == b"\x89PNG\r\n\x1a\n" else "image/png"
                    ),
                    types.Part.from_text(
                        text=f"{task}\n\nSYSTEM NOTE: your JSON has only {len(data['blocks'])} block(s) — "
                        "a nearly EMPTY read of a full document page. Digitize the WHOLE page: every "
                        "text line in reading order, every graphic with a bbox. Resend the COMPLETE "
                        "JSON."
                    ),
                ],
            )
        ]
        try:
            response_re = client.models.generate_content(
                model=model or "gemini-3.6-flash",
                contents=retry_contents,
                config=config,
            )
            data_re = _parse_digitized("", response_re) or {}
            if isinstance(data_re.get("blocks"), list) and len(data_re["blocks"]) > len(data["blocks"]):
                data = data_re
        except Exception:  # noqa: BLE001 — keep the first read
            pass
    # THE GRAPHIC-BBOX GUARD (#47, the template-replica fix): a graphic
    # block WITHOUT a bbox cannot be cropped — the letterhead stamp, the
    # signature, the school logo all silently vanish from the digitized
    # copy (found live: the template registered crop-less because one run
    # skipped the bboxes). One corrective retry demands them; a retry that
    # does not improve is discarded.
    missing = _graphics_without_bbox(data)
    if missing > 0:
        retry_contents = [
            types.Content(
                role="user",
                parts=[
                    types.Part.from_bytes(
                        data=prepared, mime_type="image/jpeg" if not prepared[:8] == b"\x89PNG\r\n\x1a\n" else "image/png"
                    ),
                    types.Part.from_text(
                        text=f"{task}\n\nSYSTEM NOTE: your JSON has {missing} graphic block(s) "
                        "(signature/stamp/seal/logo/photograph/diagram/watermark) WITHOUT a bbox. "
                        "Every graphic block MUST carry bbox [ymin,xmin,ymax,xmax] 0-1000 tight "
                        "around the ink — the region is cropped from the original photo. Resend "
                        "the COMPLETE JSON with bboxes on every graphic block."
                    ),
                ],
            )
        ]
        try:
            response2 = client.models.generate_content(
                model=model or "gemini-3.6-flash",
                contents=retry_contents,
                config=config,
            )
            data2 = _parse_digitized("", response2) or {}
            if isinstance(data2.get("blocks"), list) and _graphics_without_bbox(data2) < missing:
                data = data2
        except Exception:  # noqa: BLE001 — keep the first read
            pass
    if not isinstance(data.get("blocks"), list):
        data["blocks"] = []
    return data


def _graphics_without_bbox(data: Dict[str, Any]) -> int:
    """Graphic blocks (the crop set) carrying no usable bbox — regions the
    builder cannot cut from the original photo."""
    blocks = data.get("blocks") if isinstance(data, dict) else None
    if not isinstance(blocks, list):
        return 0
    n = 0
    for b in blocks:
        if not isinstance(b, dict):
            continue
        if str(b.get("kind") or "").strip().lower() in _GRAPHIC_KINDS:
            bbox = b.get("bbox")
            if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
                n += 1
    return n


def digitize_page_via_local_vlm(
    blob: bytes,
    mime: str,
    hint: str = "",
) -> Dict[str, Any]:
    """The LOCAL VLM runtime — the honest second engine (same pattern as the
    batch pipeline's agentic fallback): used when the Gemini engine is
    unavailable (no key, geo-block, hard outage) so the digitizer still
    works. The ocr-service wraps the local vision model; no schema
    constrained decoding there, so the JSON contract travels in the prompt
    and the reply is parsed defensively."""
    import httpx

    from app.config import settings as _settings

    prepared = _prepare_bytes(blob)
    image_b64 = base64.b64encode(prepared).decode("ascii")
    task = (
        "Digitize this document page completely. Reply with ONLY the raw JSON object — "
        "no markdown fences, no prose — matching exactly this shape: "
        '{"language":"sindhi|urdu|english","direction":"rtl|ltr","title":"...",'
        '"blocks":[{"kind":"heading|paragraph|line|list|table|signature|stamp|seal|logo|'
        'photograph|diagram|watermark|margin_note|footer","text_verbatim":"exact text or null",'
        '"rows":[["cell",..]..] or null,"description":"for graphics only",'
        '"confidence":0-100 honest score for a single-line block,'
        '"line_confidence":[one honest 0-100 score PER line/row, in order],'
        '"bbox":[ymin,xmin,ymax,xmax] '
        "0-1000 for graphics,\"align\":\"right|left|center\"}],"
        '"uncertain":["words you were not sure about"]}. '
        "Every visible text layer verbatim in reading order; signature strokes/stamps/logos are "
        "described with a bbox, NEVER read as letters. Score EVERY LINE honestly: below 60 "
        "means the ink did not support a certain reading — best reading, honest low score; "
        "that line gets human proofreading."
    )
    if hint:
        task += f" Teacher's focus (secondary to exactness): {hint[:160]}"
    body = {
        "system": _DIGITIZER_SYSTEM,
        "prompt": task,
        "images": [{"mime": "image/jpeg", "base64": image_b64}],
        "max_tokens": 16000,
    }
    r = httpx.post(
        f"{_settings.OCR_SERVICE_URL.rstrip('/')}/vision", json=body, timeout=240.0
    )
    r.raise_for_status()
    data = r.json()
    parsed = _parse_digitized(str(data.get("text") or ""), None) or {}
    if not isinstance(parsed.get("blocks"), list):
        parsed["blocks"] = []
    parsed["_engine"] = "local-vlm"
    return parsed


def crop_region(blob: bytes, bbox: Optional[List[float]]) -> Optional[bytes]:
    """Crop one graphic region from the ORIGINAL photo bytes.

    bbox = [ymin, xmin, ymax, xmax] normalized 0-1000 (Gemini convention).
    Returns PNG bytes (bounded weight), or None when the bbox is unusable.
    """
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        return None
    try:
        ymin, xmin, ymax, xmax = [float(v) for v in bbox]
        # Degenerate point/line bboxes carry no region worth keeping.
        if (xmax - xmin) < 2 or (ymax - ymin) < 2:
            return None
    except Exception:
        return None
    try:
        from PIL import Image, ImageOps

        with Image.open(io.BytesIO(blob)) as im:
            im = ImageOps.exif_transpose(im)
            W, H = im.size
            px1, py1, px2, py2 = (
                max(0.0, min(1000.0, xmin)) / 1000.0 * W,
                max(0.0, min(1000.0, ymin)) / 1000.0 * H,
                min(1000.0, max(xmin, xmax)) / 1000.0 * W,
                min(1000.0, max(ymin, ymax)) / 1000.0 * H,
            )
            pad_x = max(6.0, (px2 - px1) * 0.04)
            pad_y = max(6.0, (py2 - py1) * 0.06)
            box = (
                max(0, int(px1 - pad_x)),
                max(0, int(py1 - pad_y)),
                min(W, int(px2 + pad_x)),
                min(H, int(py2 + pad_y)),
            )
            if box[2] - box[0] < 8 or box[3] - box[1] < 8:
                return None
            crop = im.crop(box)
            cw, ch = crop.size
            # Tiny crops upscale so strokes enter the HTML readable.
            if max(cw, ch) < _MIN_CROP_UPSCALE_EDGE:
                k = min(3.0, _MIN_CROP_UPSCALE_EDGE / float(max(cw, ch)))
                crop = crop.resize(
                    (max(1, round(cw * k)), max(1, round(ch * k))),
                    Image.Resampling.LANCZOS,
                )
            # Bounded weight: downscale oversized crops, then JPEG-compress
            # if still heavy (photos of stamps carry no text-critical detail).
            cw, ch = crop.size
            if max(cw, ch) > _CROP_MAX_EDGE:
                k = _CROP_MAX_EDGE / float(max(cw, ch))
                crop = crop.resize(
                    (max(1, round(cw * k)), max(1, round(ch * k))),
                    Image.Resampling.LANCZOS,
                )
            buf = io.BytesIO()
            crop.convert("RGB").save(buf, "PNG", optimize=True)
            out = buf.getvalue()
            if len(out) > _CROP_MAX_BYTES:
                buf = io.BytesIO()
                crop.convert("RGB").save(buf, "JPEG", quality=88, optimize=True)
                out = buf.getvalue()
            return out
    except Exception:
        return None


def _data_url(png: Optional[bytes]) -> Optional[str]:
    if not png:
        return None
    mime = "image/jpeg" if png[:2] == b"\xff\xd8" else "image/png"
    return f"data:{mime};base64," + base64.b64encode(png).decode("ascii")


def _esc(s: Any) -> str:
    return (
        str(s or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )

_PY_LIST_WRAP = re.compile(r"^\s*\[\s*['\"](.*)['\"]\s*\]\s*$", re.S)
_INNER_QUOTE_SPLIT = re.compile(r"['\"]\s*,\s*['\"]")


def _clean_cell(s: Any) -> str:
    """Deterministic output scrub: models occasionally wrap a block/row
    string in Python-literal syntax (['...']) — the digitized copy must show
    the TEXT, never the quotation syntax. Zero model tokens, applied on the
    way out. Found live 2026-11-17 (handwritten MCQ paper): the model also
    packs a whole OPTIONS ROW into ONE string — sometimes inside ['...'],
    sometimes bare ('a', 'b', 'c') — so the quoted-list shape splits into
    real per-option lines; the teacher's copy shows the options, one per
    line, never the quotation syntax."""
    t = str(s or "")
    m = _PY_LIST_WRAP.match(t)
    if m:
        t = m.group(1)
    parts = _INNER_QUOTE_SPLIT.split(t)
    if len(parts) > 1:
        cleaned = [p.strip().strip("'\"").strip() for p in parts]
        cleaned = [c for c in cleaned if c]
        if len(cleaned) > 1:
            t = "\n".join(cleaned)
    # a literal "\\n" (backslash-n) in the text becomes a real newline here
    t = t.replace("\\n", "\n")
    return t.strip()


_FONT_STACK = "'Amiri','Noto Naskh Arabic','Lateef','Jameel Noori Nastaleeq',serif"

_DIGITIZER_CSS = (
    "*{box-sizing:border-box;margin:0;padding:0}"
    "body{background:#e5e5e5;font-family:%(font)s;color:#111}"
    ".page{width:210mm;min-height:297mm;margin:8mm auto;background:#fff;"
    "padding:18mm 16mm;box-shadow:0 2px 10px rgba(0,0,0,.18);position:relative}"
    "h2.blk-heading{font-size:15pt;font-weight:700;text-align:%(dir_start)s;margin:0 0 4mm}"
    "p.blk-paragraph{font-size:12pt;line-height:1.9;text-align:%(dir_start)s;"
    "white-space:pre-wrap;margin:0 0 3.2mm}"
    "p.blk-line{font-size:12pt;line-height:1.9;text-align:%(dir_start)s;margin:0 0 2.6mm}"
    "ul.blk-list{margin:0 0 3.2mm;padding-%(dir_start)s:7mm}"
    "ul.blk-list li{font-size:12pt;line-height:1.8;margin:0 0 1.6mm}"
    "aside.blk-margin{font-size:10pt;color:#444;border-inline-start:2px solid #bbb;"
    "padding-inline-start:4mm;margin:0 0 3mm}"
    "p.blk-footer{font-size:10pt;color:#555;text-align:center;margin-top:8mm;"
    "border-top:1px solid #ddd;padding-top:3mm}"
    "table.blk-table{width:100%%;border-collapse:collapse;margin:0 0 4mm;"
    "font-size:11pt}"
    "table.blk-table td{border:1px solid #999;padding:2mm 3mm;line-height:1.6}"
    "div.blk-box{border:1.4px solid #444;background:#fbfbfb;padding:2.6mm 3.6mm;"
    "margin:0 0 3.4mm;font-size:12pt;line-height:1.85;white-space:pre-wrap;}"
    "table.blk-table tr.blk-lowconf-row td{background:#fff8db;"
    "box-shadow:inset 0 0 0 1.5px #e2c34d}"
    "figure.blk-graphic{margin:3mm 0;text-align:%(dir_start)s}"
    "figure.blk-graphic img{max-width:100%%;height:auto;border:0;"
    "box-shadow:0 0 0 1px rgba(0,0,0,.04)}"
    "figure.blk-signature img{max-width:52mm;max-height:24mm;object-fit:contain}"
    "figure.blk-stamp img,figure.blk-seal img{max-width:40mm;max-height:40mm;mix-blend-mode:multiply}"
    ".sig-caption{font-size:10.5pt;text-align:%(dir_start)s;margin-top:1mm}"
    "mark.blk-lowconf{background:#fff3bf;color:inherit;padding:0 1mm;"
    "box-shadow:inset 0 -1.5px 0 #caa500;text-decoration:underline dotted "
    "#b8860b 2px;text-underline-offset:3px;border-radius:1mm}"
    ".blk-lowconf:not(mark){background:#fffdf2;outline:1.5px dashed #caa500;"
    "outline-offset:2px;border-radius:1mm}"
    ".lowconf-chip{display:inline-block;font-size:9.5pt;color:#8a6d00;"
    "background:#fff8db;border:1px solid #e2c34d;border-radius:2mm;"
    "padding:0.5mm 2.5mm;margin-top:1mm}"
    "@media print{body{background:#fff}.page{margin:0;box-shadow:none;page-break-after:always}}"
    "@page{size:A4;margin:0}"
)


def _line_mark(conf: Optional[int], inner_escaped: str) -> str:
    """The escaped text of ONE line, wrapped in the honest low-confidence
    highlight when that line's own score is below the threshold (user
    mandate: the teacher SEES exactly which line was not understood, and
    proofreads it against the original). Unscored lines pass through
    untouched — missing honesty is never invented here."""
    if conf is None or conf >= _LOWCONF_THRESHOLD:
        return inner_escaped
    return f'<mark class="blk-lowconf" data-conf="{conf}">{inner_escaped}</mark>'


def _marked_lines(blk: Dict[str, Any], text: Any) -> str:
    """The block's text split into lines, EACH line scored and highlighted
    on its own score (line_confidence[i], block score as fallback) — the
    amber lands on the exact unreadable line, never the whole paragraph.
    Lines join with real newlines (pre-wrap keeps the breaks)."""
    lines = _split_lines(text)
    if not lines:
        return ""
    scores = _line_confidences(blk, len(lines))
    return "\n".join(
        _line_mark(scores[i], _esc(ln)) for i, ln in enumerate(lines)
    )


def build_digitized_html(
    pages: List[Dict[str, Any]],
    images: List[bytes],
    fallback_title: str = "Document",
) -> str:
    """Deterministic A4 HTML of the digitized document — ZERO model tokens.

    `pages` = the per-page digitizer JSON dicts (blocks in reading order).
    `images` = the original page photos (same order) — graphic regions are
    cropped from THESE, so crops carry full original fidelity. Every crop
    embeds as a data URL: the artifact is self-contained and works in the
    A4 preview, the saved library, WhatsApp share and true-WYSIWYG print.
    """
    first = pages[0] if pages else {}
    language = str(first.get("language") or "").strip().lower()
    is_rtl = (first.get("direction") or ("rtl" if language in ("sindhi", "urdu", "arabic") else "ltr")) == "rtl"
    dir_start = "right" if is_rtl else "left"
    html_lang = {"sindhi": "sd", "urdu": "ur", "english": "en"}.get(language, "sd" if is_rtl else "en")

    title = str(first.get("title") or "").strip() or fallback_title

    page_sections: List[str] = []
    crops_used = 0
    for pi, page in enumerate(pages):
        blob = images[pi] if pi < len(images) else b""
        parts: List[str] = []
        for blk in (page.get("blocks") or [])[:160]:
            if not isinstance(blk, dict):
                continue
            kind = str(blk.get("kind") or "line").strip().lower()
            text = blk.get("text_verbatim")
            desc = blk.get("description")
            bbox = blk.get("bbox")
            conf = _block_confidence(blk)
            lowconf = conf is not None and conf < _LOWCONF_THRESHOLD
            align = str(blk.get("align") or dir_start).strip().lower()
            if align not in ("right", "left", "center"):
                align = dir_start
            css_align = "center" if align == "center" else dir_start

            if kind in _GRAPHIC_KINDS:
                png = crop_region(blob, bbox) if blob else None
                if png:
                    crops_used += 1
                    cls = "signature" if kind == "signature" else ("stamp" if kind in ("stamp", "seal", "watermark") else "graphic")
                    url = _data_url(png)
                    parts.append(
                        f'<figure class="blk-graphic blk-{_esc(cls)}"><img src="{url}" alt="{_esc(desc or kind)}"></figure>'
                    )
                    # The typed name / designation line under a signature
                    # travels as its own text block when the model split it;
                    # a description caption only appears when nothing was
                    # transcribed beneath it.
                    if kind == "signature" and desc and not text:
                        parts.append(f'<div class="sig-caption">{_esc(desc[:120])}</div>')
                    if lowconf:
                        # The honest chip: this graphic's reading was not
                        # certain — the teacher re-checks it against the
                        # original photo (zero tokens, deterministic).
                        parts.append(
                            f'<div class="lowconf-chip">[{kind} — not clearly read ({conf}%) — please verify against the original]</div>'
                        )
                elif desc:
                    parts.append(f'<p class="blk-line" style="text-align:{css_align}">[{_esc(desc[:160])}]</p>')
                continue

            # text kinds
            if kind == "table":
                rows = blk.get("rows") or []
                if rows:
                    # per-row tint ONLY when the engine scored rows
                    # individually (line_confidence); a block-level score
                    # alone flags the WHOLE table with the dashed outline
                    has_row_scores = isinstance(blk.get("line_confidence"), list)
                    row_scores = _line_confidences(blk, len(rows))
                    cells_html: List[str] = []
                    for ri, row in enumerate(rows[:60]):
                        rc = row_scores[ri]
                        tr_cls = (
                            ' class="blk-lowconf-row"'
                            if has_row_scores and rc is not None and rc < _LOWCONF_THRESHOLD
                            else ""
                        )
                        if isinstance(row, list):
                            tds = "".join(
                                f"<td>{_esc(_clean_cell(c))}</td>" for c in row[:12]
                            )
                        else:
                            tds = f"<td>{_esc(_clean_cell(row))}</td>"
                        cells_html.append(f"<tr{tr_cls}>{tds}</tr>")
                    # the whole-table dashed outline ONLY when the engine did
                    # not score rows individually — with row scores present,
                    # the amber tint lands on the exact weak rows instead
                    tbl_cls = "blk-table" + (
                        " blk-lowconf"
                        if lowconf and not isinstance(blk.get("line_confidence"), list)
                        else ""
                    )
                    parts.append(f'<table class="{tbl_cls}">{"".join(cells_html)}</table>')
                continue
            if kind == "list":
                items = blk.get("rows") or []
                if not items and text:
                    items = _split_lines(text)
                item_scores = _line_confidences(blk, len(items))
                lis = "".join(
                    f"<li>{_line_mark(item_scores[idx], _esc(_clean_cell(itm)))}</li>"
                    for idx, itm in enumerate(items[:60])
                    if _clean_cell(itm)
                )
                if lis:
                    parts.append(f'<ul class="blk-list">{lis}</ul>')
                continue
            if kind == "heading":
                clean = _clean_cell(text)
                if clean:
                    emph = _emph_style(blk)
                    style = f' style="{emph}"' if emph else ""
                    parts.append(f'<h2 class="blk-heading"{style}>{_marked_lines(blk, clean)}</h2>')
                continue
            if kind == "box":
                clean = _clean_cell(text)
                if clean:
                    emph = _emph_style(blk)
                    style = f"text-align:{css_align};{emph}" if (css_align != dir_start or emph) else ""
                    sattr = f' style="{style}"' if style else ""
                    parts.append(f'<div class="blk-box"{sattr}>{_marked_lines(blk, clean)}</div>')
                continue
            if kind == "margin_note":
                clean = _clean_cell(text)
                if clean:
                    parts.append(f'<aside class="blk-margin">{_marked_lines(blk, clean)}</aside>')
                continue
            if kind == "footer":
                clean = _clean_cell(text)
                if clean:
                    parts.append(f'<p class="blk-footer">{_marked_lines(blk, clean)}</p>')
                continue
            # paragraph / line (and any unknown kind with text)
            if text:
                clean = _clean_cell(text)
                if clean:
                    cls = "blk-paragraph" if ("\n" in clean) else "blk-line"
                    emph = _emph_style(blk)
                    style_bits = []
                    if cls == "blk-line" or emph:
                        style_bits.append(f"text-align:{css_align}")
                    if emph:
                        style_bits.append(emph)
                    style = f' style="{";".join(style_bits)}"' if style_bits else ""
                    parts.append(f'<p class="{cls}"{style}>{_marked_lines(blk, clean)}</p>')

        page_sections.append(f'<section class="page">{"".join(parts)}</section>')

    css = _DIGITIZER_CSS % {
        "font": _FONT_STACK,
        "dir_start": dir_start,
    }
    return (
        "<!DOCTYPE html>\n"
        f'<html lang="{html_lang}" dir="{"rtl" if is_rtl else "ltr"}">\n'
        "<head>\n<meta charset=\"utf-8\">\n"
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{_esc(title)}</title>\n"
        '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
        '<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&'
        'family=Noto+Naskh+Arabic:wght@400;700&display=swap" rel="stylesheet">\n'
        f"<style>{css}</style>\n</head>\n<body>\n"
        f'{"".join(page_sections)}\n'
        "</body>\n</html>\n"
    )


def low_confidence_lines(
    pages: List[Dict[str, Any]],
    threshold: int = _LOWCONF_THRESHOLD,
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """The honest report: WHICH LINES the model scored below the threshold —
    the chat names the EXACT lines (user correction 2026-11-17: the score
    lives on each line the AI OCRs, and hard Sindhi ink needs human
    proofreading line by line). Per-line scores (line_confidence) when the
    engine scored lines individually, the block score split across its
    lines otherwise. Deterministic, ZERO model tokens. Capped at `limit`
    entries; the full truth lives in the amber highlights on the copy."""
    out: List[Dict[str, Any]] = []
    for pi, page in enumerate(pages):
        blks = page.get("blocks") if isinstance(page, dict) else None
        if not isinstance(blks, list):
            continue
        for blk in blks:
            if not isinstance(blk, dict):
                continue
            kind = str(blk.get("kind") or "line").strip().lower()
            if kind == "table":
                rows = blk.get("rows") or []
                units = [
                    " | ".join(_clean_cell(c) for c in row)
                    if isinstance(row, list)
                    else _clean_cell(row)
                    for row in rows
                ]
            elif kind == "list":
                items = blk.get("rows") or []
                if not items and blk.get("text_verbatim"):
                    items = _split_lines(blk.get("text_verbatim"))
                units = [_clean_cell(i) for i in items]
            elif kind in _GRAPHIC_KINDS:
                desc = blk.get("description")
                units = _split_lines(desc) if desc else []
            else:
                t = blk.get("text_verbatim") or blk.get("description") or ""
                units = _split_lines(t)
            if not units:
                # a graphic with no description still reports on its own score
                if kind in _GRAPHIC_KINDS:
                    units = [kind]
                else:
                    continue
            scores = _line_confidences(blk, len(units))
            for ui, unit in enumerate(units):
                c = scores[ui]
                if c is None or c >= threshold:
                    continue
                label = " ".join(str(unit).split())[:80] or kind
                out.append(
                    {"page": pi + 1, "kind": kind, "confidence": c, "text": label}
                )
                if len(out) >= limit:
                    return out
    return out


def digitize_summary(page_data: List[Dict[str, Any]]) -> Dict[str, int]:
    """Tiny counters for the orchestrator's tool response (token economy:
    the model gets numbers, never the transcript). low_confidence counts
    LINES — the same unit the amber highlights and the chat report name."""
    blocks = 0
    graphics = 0
    uncertain = 0
    low_confidence = 0
    for p in page_data:
        blks = p.get("blocks") if isinstance(p, dict) else None
        if isinstance(blks, list):
            blocks += len(blks)
            for b in blks:
                if not isinstance(b, dict):
                    continue
                if b.get("kind") in _GRAPHIC_KINDS:
                    graphics += 1
                    g = _block_confidence(b)
                    if g is not None and g < _LOWCONF_THRESHOLD:
                        low_confidence += 1
                    continue
                if b.get("kind") == "table":
                    units = b.get("rows") or []
                elif b.get("kind") == "list":
                    units = b.get("rows") or []
                    if not units and b.get("text_verbatim"):
                        units = _split_lines(b.get("text_verbatim"))
                else:
                    units = _split_lines(b.get("text_verbatim"))
                    if not units and b.get("description"):
                        units = _split_lines(b.get("description"))
                if not units:
                    continue
                for c in _line_confidences(b, len(units)):
                    if c is not None and c < _LOWCONF_THRESHOLD:
                        low_confidence += 1
        unc = p.get("uncertain") if isinstance(p, dict) else None
        if isinstance(unc, list):
            uncertain += len(unc)
    return {
        "blocks": blocks,
        "graphics": graphics,
        "uncertain": uncertain,
        "low_confidence": low_confidence,
    }
