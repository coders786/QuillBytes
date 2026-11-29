"""THE DOCUMENT DIGITIZER — whole-document faithful digitization.

User mandate (2026-11-17): "document digitizer. it should digitize whole
document with it's signatures and other things like layouts and it's exact
text. so optimize token counts."

Pins: the compact protocol (never the 50k master), the layout-block schema,
bbox crops from the ORIGINAL photo embedded as data URLs, deterministic A4
HTML with zero model tokens, the tiny orchestrator summary, and the chat
tool's honest failure paths.
"""

import base64
import io
import json

import pytest
from PIL import Image

from app.services import digitizer as dig


def _png_data_url(payload: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(payload).decode()


def _page_photo() -> bytes:
    """A synthetic 'document photo': white A4-ish page with a dark blob at
    the bottom-right (a fake signature) and a grey blob top-left (a fake
    stamp)."""
    img = Image.new("RGB", (1000, 1400), "white")
    for x in range(620, 900):
        for y in range(1180, 1300):
            img.putpixel((x, y), (20, 20, 20))
    for x in range(60, 260):
        for y in range(80, 240):
            img.putpixel((x, y), (130, 90, 160))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def _page_data() -> dict:
    return {
        "language": "sindhi",
        "direction": "rtl",
        "title": "درخواست",
        "blocks": [
            {"kind": "heading", "text_verbatim": "درخواست", "align": "right"},
            {"kind": "paragraph", "text_verbatim": "بحوالہ موضوع۔\nٻي سطر۔", "align": "right"},
            {"kind": "line", "text_verbatim": "نام: احمد", "align": "right"},
            {"kind": "signature", "description": "handwritten strokes, black ink",
             "bbox": [840, 610, 930, 910]},
            {"kind": "stamp", "description": "round stamp, violet", "bbox": [70, 50, 250, 270]},
            {"kind": "table", "rows": [["سوال", "نشان"], ["1", "5"]]},
            {"kind": "footer", "text_verbatim": "صفحو 1"},
        ],
        "uncertain": ["بحوالہ"],
    }


# ---------------------------------------------------------------------------
# the compact protocol — token economy is a pinned mandate
# ---------------------------------------------------------------------------

def test_protocol_is_compact_and_schema_is_small():
    # The digitizer's system layer must stay an order of magnitude under the
    # extraction master (50,742 chars): it rides on every digitize call.
    # (4,500 pin: the confidence law — user mandate 2026-11-17 — added ~190
    # chars. 5,100 pin (#48): the SHAPE law — user mandate "all image given
    # documents should retain their exact layout when digitized" — added the
    # emphasis + box + align rules (~370 chars net of compressions); the
    # protocol is still 10x under the master.)
    assert len(dig._DIGITIZER_SYSTEM) < 5_100
    assert len(json.dumps(dig._DIGITIZER_SCHEMA)) < 2_500
    # the laws are in the prompt
    for marker in ("EXACT TEXT", "LAYOUT", "GRAPHIC ELEMENTS", "NUQTA DISCIPLINE",
                   "CONFIDENCE", "bbox", "SHAPE", "emphasis", "box"):
        assert marker in dig._DIGITIZER_SYSTEM


def test_graphic_kinds_are_never_text_and_text_kinds_never_crop():
    assert "signature" in dig._GRAPHIC_KINDS and "stamp" in dig._GRAPHIC_KINDS
    assert not (dig._GRAPHIC_KINDS & dig._TEXT_KINDS)
    assert "paragraph" in dig._TEXT_KINDS and "table" not in dig._TEXT_KINDS


# ---------------------------------------------------------------------------
# crop_region — bboxes are 0-1000 normalized [ymin, xmin, ymax, xmax]
# ---------------------------------------------------------------------------

def test_crop_region_cuts_from_the_original_photo():
    blob = _page_photo()
    png = dig.crop_region(blob, [840, 610, 930, 910])  # the fake signature zone
    assert png is not None and png[:8] == b"\x89PNG\r\n\x1a\n"
    with Image.open(io.BytesIO(png)) as im:
        # tiny crops upscale so strokes stay readable
        assert max(im.size) >= dig._MIN_CROP_UPSCALE_EDGE


def test_crop_region_rejects_bad_bboxes():
    blob = _page_photo()
    assert dig.crop_region(blob, None) is None
    assert dig.crop_region(blob, []) is None
    assert dig.crop_region(blob, [1, 2]) is None
    assert dig.crop_region(blob, [500, 500, 500, 500]) is None  # zero area
    assert dig.crop_region(blob, [1200, 500, 1300, 600]) is None  # out of page


def test_crop_weight_is_bounded():
    blob = _page_photo()
    png = dig.crop_region(blob, [10, 10, 990, 990])  # nearly the whole page
    assert png is not None and len(png) <= dig._CROP_MAX_BYTES * 1.2


# ---------------------------------------------------------------------------
# build_digitized_html — deterministic A4, data-URL crops, RTL, zero tokens
# ---------------------------------------------------------------------------

def test_digitized_html_embeds_crops_and_text_and_is_rtl():
    blob = _page_photo()
    html = dig.build_digitized_html([_page_data()], [blob], fallback_title="X")
    # document shape
    assert html.startswith("<!DOCTYPE html>")
    assert 'dir="rtl"' in html and 'lang="sd"' in html
    assert html.count('class="page"') == 1
    # exact text survives verbatim
    assert "درخواست" in html and "نام: احمد" in html and "صفحو 1" in html
    # table renders as a table
    assert "<table" in html and "<td>5</td>" in html
    # graphics ride as embedded image crops (self-contained artifact)
    assert 'data:image/png;base64,' in html
    assert "blk-signature" in html and "blk-stamp" in html


def test_digitized_html_is_deterministic():
    blob = _page_photo()
    a = dig.build_digitized_html([_page_data()], [blob], fallback_title="X")
    b = dig.build_digitized_html([_page_data()], [blob], fallback_title="X")
    assert a == b


def test_digitized_html_ltr_english_page():
    data = {
        "language": "english",
        "direction": "ltr",
        "title": "Leave Application",
        "blocks": [{"kind": "paragraph", "text_verbatim": "To The Principal\nRespected sir,"}],
    }
    html = dig.build_digitized_html([data], [_page_photo()], fallback_title="X")
    assert 'dir="ltr"' in html and 'lang="en"' in html
    assert "To The Principal" in html


def test_unusable_graphic_bbox_degrades_to_a_description_line():
    data = _page_data()
    data["blocks"] = [
        {"kind": "signature", "description": "signature present, bbox unsure", "bbox": None},
    ]
    html = dig.build_digitized_html([data], [_page_photo()], fallback_title="X")
    assert "[signature present, bbox unsure]" in html


def test_multi_page_build_counts_real_pages():
    data = _page_data()
    html = dig.build_digitized_html([data, data], [_page_photo(), _page_photo()], fallback_title="X")
    assert html.count('class="page"') == 2


# ---------------------------------------------------------------------------
# PER-LINE confidence (user correction 2026-11-17: "no no the confidence for
# each line the AI do ocr on" — the amber lands on the EXACT unreadable
# line, hard Sindhi ink gets line-level human proofreading)
# ---------------------------------------------------------------------------

def test_each_line_is_scored_and_flagged_individually():
    blk = {
        "kind": "paragraph",
        "text_verbatim": "line one good\nline two bad\nline three ok",
        "confidence": 95,
        "line_confidence": [92, 41, 88],
    }
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    # exactly ONE amber mark, on the ONE weak line, carrying ITS score
    assert html.count('<mark class="blk-lowconf" data-conf="41">') == 1
    assert "line two bad" in html and 'data-conf="92"' not in html
    # the good lines are NOT swallowed by the block's highlight
    assert html.count("<mark") == 1


def test_list_items_scored_per_row_with_block_fallback():
    blk = {
        "kind": "list",
        "rows": ["item a", "item b", "item c"],
        "confidence": 55,
        "line_confidence": [90, 30],
    }
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    assert "<li>item a</li>" in html            # scored clean on its own
    assert 'data-conf="30">item b' in html       # its own low score
    assert 'data-conf="55">item c' in html       # missing entry → block score


def test_table_rows_flagged_per_row_not_the_whole_table():
    blk = {
        "kind": "table",
        "rows": [["h1", "h2"], ["bad", "row"], ["ok", "row"]],
        "confidence": 50,
        "line_confidence": [80, 20, 70],
    }
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    assert 'class="blk-lowconf-row"' in html          # the weak row is tinted
    assert html.count('class="blk-lowconf-row"') == 1
    assert 'class="blk-table blk-lowconf"' not in html  # no whole-table outline


def test_table_without_row_scores_keeps_the_whole_table_outline():
    blk = {"kind": "table", "rows": [["a", "b"], ["c", "d"]], "confidence": 45}
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    assert 'class="blk-table blk-lowconf"' in html
    assert '<tr class="blk-lowconf-row">' not in html


def test_unscored_lines_are_never_flagged():
    blk = {"kind": "paragraph", "text_verbatim": "one\ntwo"}
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    assert "<mark" not in html
    assert dig.low_confidence_lines([{"blocks": [blk]}]) == []


def test_low_confidence_lines_names_the_exact_line():
    blk = {
        "kind": "paragraph",
        "text_verbatim": "line one good\nline two bad\nline three ok",
        "confidence": 95,
        "line_confidence": [92, 41, 88],
    }
    single = {"kind": "line", "text_verbatim": "a standalone weak line", "confidence": 45}
    report = dig.low_confidence_lines([{"blocks": [blk, single]}])
    assert report[0] == {
        "page": 1, "kind": "paragraph", "confidence": 41, "text": "line two bad",
    }
    assert report[1]["text"] == "a standalone weak line" and report[1]["confidence"] == 45


def test_digitize_summary_counts_low_lines_not_blocks():
    para = {
        "kind": "paragraph",
        "text_verbatim": "a\nb\nc",
        "confidence": 90,
        "line_confidence": [92, 40, 88],
    }
    blocky = {"kind": "paragraph", "text_verbatim": "x\ny", "confidence": 45}
    graphic = {"kind": "signature", "description": "strokes", "confidence": 30,
               "bbox": [10, 10, 60, 60]}
    clean = {"kind": "line", "text_verbatim": "fine", "confidence": 91}
    s = dig.digitize_summary([{"blocks": [para, blocky, graphic, clean], "uncertain": []}])
    # 1 weak line in para + 2 lines under the block score + 1 weak graphic
    assert s["low_confidence"] == 4
    assert s["blocks"] == 4 and s["graphics"] == 1


def test_single_line_block_confidence_is_the_line_score():
    blk = {"kind": "line", "text_verbatim": "blurry sindhi ink", "confidence": 38}
    html = dig.build_digitized_html([{"blocks": [blk]}], [_page_photo()], fallback_title="X")
    assert '<mark class="blk-lowconf" data-conf="38">blurry sindhi ink</mark>' in html


# ---------------------------------------------------------------------------
# the orchestrator summary — the model gets numbers, never the transcript
# ---------------------------------------------------------------------------

def test_digitize_summary_is_tiny_and_numeric():
    s = dig.digitize_summary([_page_data()])
    assert s == {"blocks": 7, "graphics": 2, "uncertain": 1, "low_confidence": 0}
    assert all(isinstance(v, int) for v in s.values())


# ---------------------------------------------------------------------------
# the chat tool — honest failures + the landing through document_created
# ---------------------------------------------------------------------------

def _digitize_state(images):
    return {"tool_events": [], "intake": {}, "_images": images, "_progress": None}


def test_execute_digitize_needs_photos():
    ok, payload = __import__("app.services.compose_agent", fromlist=["x"])._execute_tool(
        __import__("app.services.compose_agent", fromlist=["x"]).TOOL_DIGITIZE, {}, _digitize_state([]))
    assert not ok and "No photo" in payload["error"]


def test_execute_digitize_lands_the_document(monkeypatch):
    from app.services import compose_agent as ca

    calls = []

    def _fake_digitize(client, types, blob, mime, model=None, thinking_level="medium", hint=""):
        calls.append(hint)
        return _page_data()

    monkeypatch.setattr(ca.dig, "digitize_page", _fake_digitize)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn: fn(object()))
    state = _digitize_state([_png_data_url(_page_photo())])
    ok, payload = ca._execute_tool(ca.TOOL_DIGITIZE, {"note": "exact copy"}, state)
    assert ok and payload["digitized"] is True
    assert payload["pages"] == 1 and payload["blocks"] == 7 and payload["graphics"] == 2
    assert payload["failed_pages"] == []
    assert calls == ["exact copy"]
    # the artifact landed through the document_created path (same delivery
    # as the author engine: A4 preview, save, share, print)
    event = state["tool_events"][-1]
    assert event["type"] == "document_created" and event["origin"] == "digitizer"
    assert state["document"]["kind"] == "html"
    assert state["document"]["title"] == "درخواست"
    assert "data:image/png;base64," in state["document"]["html"]
    assert state["intake"].get("ready") is True


def test_execute_digitize_one_bad_page_never_kills_the_copy(monkeypatch):
    from app.services import compose_agent as ca

    flips = {"n": 0}

    def _flaky(client, types, blob, mime, model=None, thinking_level="medium", hint=""):
        flips["n"] += 1
        if flips["n"] == 1:
            raise RuntimeError("upstream 503")
        return _page_data()

    def _fallback_down(blob, mime, hint=""):
        raise RuntimeError("fallback unreachable")

    monkeypatch.setattr(ca.dig, "digitize_page", _flaky)
    monkeypatch.setattr(ca.dig, "digitize_page_via_local_vlm", _fallback_down)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn: fn(object()))
    state = _digitize_state([_png_data_url(_page_photo()), _png_data_url(_page_photo())])
    ok, payload = ca._execute_tool(ca.TOOL_DIGITIZE, {}, state)
    assert ok and payload["digitized"] is True
    assert payload["failed_pages"] == [1]
    assert payload["pages"] == 1  # the failed page is SKIPPED, never an empty sheet


def test_execute_digitize_falls_back_to_the_local_vlm_when_gemini_dies(monkeypatch):
    from app.services import compose_agent as ca

    engines = []

    def _gemini_dead(client, types, blob, mime, model=None, thinking_level="medium", hint=""):
        engines.append("gemini")
        raise RuntimeError("400 FAILED_PRECONDITION")

    def _local_alive(blob, mime, hint=""):
        engines.append("local-vlm")
        return _page_data()

    monkeypatch.setattr(ca.dig, "digitize_page", _gemini_dead)
    monkeypatch.setattr(ca.dig, "digitize_page_via_local_vlm", _local_alive)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn: fn(object()))
    state = _digitize_state([_png_data_url(_page_photo())])
    ok, payload = ca._execute_tool(ca.TOOL_DIGITIZE, {}, state)
    assert ok and payload["digitized"] is True
    assert engines == ["gemini", "local-vlm"]  # the honest second engine ran


def test_execute_digitize_all_pages_failed_is_honest(monkeypatch):
    from app.services import compose_agent as ca

    def _boom(client, types, blob, mime, model=None, thinking_level="medium", hint=""):
        raise RuntimeError("400 hard truth")

    def _fallback_down(blob, mime, hint=""):
        raise RuntimeError("fallback unreachable")

    monkeypatch.setattr(ca.dig, "digitize_page", _boom)
    monkeypatch.setattr(ca.dig, "digitize_page_via_local_vlm", _fallback_down)
    monkeypatch.setattr(ca, "_rotating", lambda builder, fn: fn(object()))
    state = _digitize_state([_png_data_url(_page_photo())])
    ok, payload = ca._execute_tool(ca.TOOL_DIGITIZE, {}, state)
    assert not ok and "digitized" in payload["error"] and payload["digitized"] is False
    assert state["tool_events"] == []  # nothing invented


# ---------------------------------------------------------------------------
# the deterministic output scrub — Python-literal wrappers never reach the A4
# ---------------------------------------------------------------------------

def test_python_literal_wrappers_are_scrubbed_from_rows_and_text():
    data = {
        "language": "sindhi",
        "direction": "rtl",
        "title": "سوال",
        "blocks": [
            {"kind": "list", "rows": ["['1- سوال پهريون\\nالف ، ب']", "['2- ٻيو سوال']"]},
            {"kind": "line", "text_verbatim": "['3- ٽيون سوال']"},
            {"kind": "line", "text_verbatim": "ڏاچيءَ', 'اٺ', 'گھوڙي"},
            {"kind": "line", "text_verbatim": "['قوم', 'برادري', 'امّت']"},
            {"kind": "table", "rows": [["['سوال']", "['نشان']"], ["['1']", "['5']"]]},
        ],
    }
    html = dig.build_digitized_html([data], [_page_photo()], fallback_title="X")
    assert "['" not in html and "']" not in html
    assert "1- سوال پهريون" in html and "الف ، ب" in html
    assert "2- ٻيو سوال" in html and "3- ٽيون سوال" in html
    # THE OPTIONS-ROW NET (found live 2026-11-17): a packed options row —
    # bare or bracketed — lands as real per-option lines, never quote syntax.
    assert "ڏاچيءَ\nاٺ\nگھوڙي" in html
    assert "قوم\nبرادري\nامّت" in html
    assert "<td>سوال</td>" in html and "<td>5</td>" in html


def test_escaped_newlines_in_cells_become_real_line_breaks():
    data = {
        "language": "sindhi",
        "direction": "rtl",
        "blocks": [
            {"kind": "list", "rows": ["['سوال\\nالف']"]},
        ],
    }
    html = dig.build_digitized_html([data], [_page_photo()], fallback_title="X")
    assert "سوال\n" in html and "الف" in html


# ---------------------------------------------------------------------------
# THE POOL WALK — one tired key never kills the turn (found live: 429 on
# pool[0] while five healthy keys sat idle because _rotating never rotated)
# ---------------------------------------------------------------------------

def test_rotating_walks_the_pool_on_retryable_status(monkeypatch):
    from app.services import compose_agent as ca

    ca._POOL_CURSOR["i"] = 0
    ca._KEY_COOLDOWN_UNTIL.clear()
    built_on = []

    def _builder(key, timeout_ms):
        built_on.append(key)
        return object()

    # drive with a controllable fn: fail on the first two keys, pass on the third
    calls = {"n": 0}

    def _fn2(client):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise RuntimeError("429 Resource exhausted")
        return "ok"

    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k0", "k1", "k2", "k3"])
    out = ca._rotating(_builder, _fn2)
    assert out == "ok"
    assert calls["n"] == 3
    assert len(built_on) == 3
    # the cursor advanced past the tired keys — next call starts on k2
    assert ca._POOL_CURSOR["i"] == 2


def test_rotating_payload_level_400_raises_on_the_first_key(monkeypatch):
    from app.services import compose_agent as ca

    ca._POOL_CURSOR["i"] = 0
    ca._KEY_COOLDOWN_UNTIL.clear()
    built_on = []

    def _builder(key, timeout_ms):
        built_on.append(key)
        return object()

    def _fn(client):
        raise RuntimeError("400 INVALID_ARGUMENT: Unable to process input image")

    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k0", "k1"])
    with pytest.raises(RuntimeError):
        ca._rotating(_builder, _fn)
    assert built_on == ["k0"]  # a payload-level 400 never hops


def test_rotating_expired_or_geo_blocked_key_hops_to_the_next(monkeypatch):
    """Found live 2026-11-17: the primary credential expired mid-production
    (400 FAILED_PRECONDITION / 'API key not valid') — the turn must hop to
    the next healthy key, never die while the pool still has life."""
    from app.services import compose_agent as ca

    ca._POOL_CURSOR["i"] = 0
    ca._KEY_COOLDOWN_UNTIL.clear()
    calls = {"n": 0}

    def _builder(key, timeout_ms):
        return object()

    def _fn(client):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("400 FAILED_PRECONDITION. User location is not supported for the API use.")
        return "ok"

    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k0", "k1"])
    out = ca._rotating(_builder, _fn)
    assert out == "ok" and calls["n"] == 2

    def _dead_first(client):
        calls["n"] += 1
        if calls["n"] == 2:  # the very first invocation only (k0)
            raise RuntimeError("400 API key not valid. Please pass a valid API key.")
        return "ok"

    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k0", "k1", "k2"])
    ca._POOL_CURSOR["i"] = 0
    ca._KEY_COOLDOWN_UNTIL.clear()
    out = ca._rotating(_builder, _dead_first)
    assert out == "ok"  # k1 answered


def test_rotating_exhausted_pool_raises_the_last_error(monkeypatch):
    from app.services import compose_agent as ca

    ca._POOL_CURSOR["i"] = 0
    ca._KEY_COOLDOWN_UNTIL.clear()
    calls = {"n": 0}

    def _builder(key, timeout_ms):
        return object()

    def _fn(client):
        calls["n"] += 1
        raise RuntimeError("503 unavailable")

    monkeypatch.setattr(ca, "_candidate_keys", lambda: ["k0", "k1"])
    with pytest.raises(RuntimeError):
        ca._rotating(_builder, _fn)
    assert calls["n"] == 2  # every key got one honest attempt


def test_graphics_without_bbox_counter():
    """The graphic-bbox guard's counter: crop-able graphics need a bbox."""
    data = {
        "blocks": [
            {"kind": "stamp", "description": "round stamp", "bbox": [10, 10, 60, 60]},
            {"kind": "signature", "description": "strokes, no bbox"},
            {"kind": "logo", "description": "emblem", "bbox": [1, 2]},
            {"kind": "line", "text_verbatim": "plain text"},
        ]
    }
    assert dig._graphics_without_bbox(data) == 2  # stamp ok; signature + 2-length bbox missing
    assert dig._graphics_without_bbox({"blocks": []}) == 0
    assert dig._graphics_without_bbox({}) == 0


class _BboxRetryClient:
    """First read skips bboxes, the retry carries them."""

    def __init__(self):
        self.models = self
        self.calls = 0

    def generate_content(self, model=None, contents=None, config=None):
        self.calls += 1
        if self.calls == 1:
            blocks = [
                {"kind": "line", "text_verbatim": "سوال 1"},
                {"kind": "line", "text_verbatim": "سوال 2"},
                {"kind": "stamp", "description": "round stamp, violet"},
            ]
        else:
            blocks = [
                {"kind": "line", "text_verbatim": "سوال 1"},
                {"kind": "line", "text_verbatim": "سوال 2"},
                {"kind": "stamp", "description": "round stamp, violet", "bbox": [70, 50, 250, 270]},
            ]
        payload = json.dumps({"language": "sindhi", "direction": "rtl", "title": "X", "blocks": blocks})

        class _R:
            def __init__(self, t):
                self.text = t
                self.parsed = None

        return _R(payload)


def test_digitize_page_retries_graphics_without_bbox():
    """A read whose graphics lack bboxes gets ONE corrective retry — the
    crops (the template's letterhead graphics) cannot silently vanish."""
    class _Cfg:
        def __init__(self, **kw):
            self.kw = kw

    class _FakeTypes:
        GenerateContentConfig = _Cfg
        ThinkingConfig = _Cfg
        Content = _Cfg

        class Part:
            @staticmethod
            def from_bytes(data=None, mime_type=None):
                return ("bytes", data, mime_type)

            @staticmethod
            def from_text(text=None):
                return ("text", text)

    client = _BboxRetryClient()
    data = dig.digitize_page(client, _FakeTypes, _page_photo(), "image/jpeg")
    assert client.calls == 2
    stamps = [b for b in data["blocks"] if b.get("kind") == "stamp"]
    assert stamps and isinstance(stamps[0].get("bbox"), list) and len(stamps[0]["bbox"]) == 4
