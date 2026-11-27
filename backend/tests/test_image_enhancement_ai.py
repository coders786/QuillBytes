"""On-device AI super-resolution (FSRCNN x2 via ncnn) — contract tests.

The engine is OPTIONAL by design: in a runtime without ncnn/numpy or the
committed model files, every path must degrade HONESTLY to the LANCZOS
fallback and never fail the page. In a runtime WITH the engine, the AI path
must be numerically exact (tiled == full), finite, and visible in the op
strings. These tests pass in BOTH environments; AI-specific assertions are
gated on NCNN_AVAILABLE.
"""
import os
import numpy as np
import pytest
from PIL import Image

from app.services import image_processing as ip
from app.services.image_processing import (
    enhance_for_clarity,
    ai_superresolve_x2,
    _load_sr_net,
    _sr_model_paths,
    NCNN_AVAILABLE,
)

SR_ENGINE_READY = bool(NCNN_AVAILABLE and _load_sr_net() is not None)


def _synthetic_page(w: int = 600, h: int = 800) -> Image.Image:
    """A small 'poor photo': light paper, soft dark strokes, one dot row."""
    img = Image.new("RGB", (w, h), (232, 230, 226))
    px = img.load()
    for y in range(120, 680, 40):  # horizontal stroke lines
        for x in range(60, w - 60, 3):
            px[x, y] = (40, 38, 36)
    for x in range(80, min(200, w - 20), 30):   # isolated 'dots' above the first line
        px[x, 100] = (40, 38, 36)
        px[x, 101] = (40, 38, 36)
    return img


# ---------------------------------------------------------------------------
# 1. Model artifacts ship with the repo
# ---------------------------------------------------------------------------

def test_fsrcnn_model_files_are_committed():
    param, binf = _sr_model_paths()
    assert param and binf, "committed model files not found (backend/models/)"
    assert os.path.getsize(param) < 64 * 1024, "param should stay tiny"
    assert os.path.getsize(binf) < 256 * 1024, "weights should stay tiny"


# ---------------------------------------------------------------------------
# 2. Engine numerics (only when the runtime + model are really present)
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not SR_ENGINE_READY, reason="ncnn runtime or model files absent")
def test_ai_sr_doubles_resolution_and_stays_finite():
    img = _synthetic_page(120, 160)
    out, took = ai_superresolve_x2(img)
    assert out.size == (240, 320)
    arr = np.asarray(out.convert("L"), dtype=np.float32)
    assert np.isfinite(arr).all()
    # strokes stay dark-ish, paper stays light — no polarity blowups
    assert arr.min() < 120 and arr.max() > 150


@pytest.mark.skipif(not SR_ENGINE_READY, reason="ncnn runtime or model files absent")
def test_ai_sr_tiling_matches_full_frame():
    """Regression guard for the tile-stitching math AND the ncnn buffer
    lifetime bug (Mat(refcount=0) over a GC'd temp array silently produced
    garbage — the engine must keep the input array alive per forward)."""
    from app.services.image_processing import _depth_to_space_nchw, _FSRCNN_X2_DECONV_BIAS
    rng = np.random.RandomState(7)
    y = rng.rand(100, 70).astype(np.float32)
    net = _load_sr_net()
    # direct single-tile forward == what the public tiled engine must reproduce
    arr = np.ascontiguousarray(y[None, :, :], dtype=np.float32)
    mat = ip._ncnn.Mat(arr)
    ex = net.create_extractor()
    ex.input("in0", mat)
    ret, om = ex.extract("72")
    assert ret == 0
    out = np.array(om, copy=True).reshape(om.c, om.h, om.w)
    full = _depth_to_space_nchw(out, 2) + _FSRCNN_X2_DECONV_BIAS
    # tiled via the public engine on the SAME content as an RGB image
    img = Image.fromarray((y * 255).astype("uint8"), mode="L").convert("RGB")
    tiled_img, _ = ai_superresolve_x2(img)
    tiled = np.asarray(tiled_img.convert("L"), dtype=np.float32) / 255.0
    # YCbCr roundtrip rescales Y (PIL clamps/quantizes) — compare loosely but
    # tightly enough to catch stitching/lifetime garbage (which exploded to 1e19+)
    ref = np.clip(full, 0, 1)
    assert np.abs(tiled - ref).max() < 0.02


# ---------------------------------------------------------------------------
# 3. Honest degradation — engine absent/failing must never fail a page
# ---------------------------------------------------------------------------

def test_enhance_uses_ai_sr_when_available_else_lanczos():
    img = _synthetic_page()
    out, ops = enhance_for_clarity(img)
    # resolution rescue ran (600px long edge < 1600)
    assert any("upscaled" in op for op in ops)
    if SR_ENGINE_READY:
        assert any("AI super-resolution" in op for op in ops)
    else:
        assert any("LANCZOS" in op for op in ops)
    assert max(out.size) >= 1200  # grew roughly 2x


def test_sr_disabled_env_falls_back_to_lanczos(monkeypatch):
    monkeypatch.setenv("OCR_AI_SR_ENABLED", "0")
    img = _synthetic_page()
    out, ops = enhance_for_clarity(img)
    assert any("LANCZOS" in op for op in ops)
    assert not any("AI super-resolution" in op for op in ops)


@pytest.mark.skipif(not SR_ENGINE_READY, reason="ncnn runtime or model files absent")
def test_sr_engine_failure_degrades_honestly(monkeypatch):
    """A broken forward must fall back to LANCZOS, not crash the upload."""
    monkeypatch.setattr(ip, "ai_superresolve_x2", lambda _img: (_ for _ in ()).throw(RuntimeError("boom")))
    img = _synthetic_page()
    out, ops = enhance_for_clarity(img)
    assert any("LANCZOS" in op for op in ops)
    assert max(out.size) >= 1200


# ---------------------------------------------------------------------------
# 4. Integration — the stored processed page carries the enhancement
# ---------------------------------------------------------------------------

def test_process_page_image_small_photo_is_upscaled(tmp_path):
    src = tmp_path / "in.jpg"
    dst = tmp_path / "out.jpg"
    _synthetic_page().save(src, "JPEG", quality=90)
    result = ip.process_page_image(str(src), str(dst))
    assert os.path.exists(result["processed_file_path"])
    # long edge doubled-ish (AI SR or LANCZOS), capped at 2600
    assert max(result["processed_width"], result["processed_height"]) >= 1200
    assert max(result["processed_width"], result["processed_height"]) <= 2600
    if SR_ENGINE_READY:
        assert any("AI super-resolution" in t for t in result["transformations_applied"])


@pytest.mark.skipif(not SR_ENGINE_READY, reason="ncnn runtime or model files absent")
def test_large_sharp_page_is_not_touched_by_sr():
    """Pages already at/above the 1600px gate must not be super-resolved —
    SR is for poor/small photos, not a blanket 2x on everything."""
    img = _synthetic_page(1400, 2000)
    out, ops = enhance_for_clarity(img)
    assert not any("upscaled" in op for op in ops)
    assert not any("AI super-resolution" in op for op in ops)
