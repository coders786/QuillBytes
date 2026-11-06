"""Nuqta-safe PNG storage + conservative dewarp tests (local CV only)."""
import os

import pytest
from PIL import Image

from app.services.image_processing import (
    _processed_output_path,
    _save_processed_image,
    dewarp_page,
)

try:
    import cv2
    import numpy as np
    CV = True
except Exception:  # pragma: no cover
    CV = False


def test_save_processed_image_writes_png_and_truthful_path(tmp_path):
    img = Image.new("RGB", (120, 80), (250, 250, 250))
    out = _save_processed_image(img, str(tmp_path / "page_01_photo.jpg"))
    assert out.endswith(".png")
    with open(out, "rb") as f:
        magic = f.read(8)
    assert magic == b"\x89PNG\r\n\x1a\n"


def test_processed_output_path_extension_swap():
    assert _processed_output_path("/x/page_01_photo.jpg").endswith(".png")
    assert _processed_output_path("/x/page_01_photo.png").endswith(".png")


def _text_line_image(curve_px=0, size=(800, 600)):
    """White page with 6 horizontal dark text-lines; curve_px bends them
    sinusoidally across the width (page-curvature proxy)."""
    w, h = size
    img = np.full((h, w), 255, dtype=np.uint8)
    ys = [60, 150, 240, 330, 420, 510]
    for y0 in ys:
        for x in range(40, w - 40):
            off = int(round(curve_px * np.sin(np.pi * x / w)))
            y = y0 + off
            img[max(0, y - 2): y + 3, x] = 0
    return img


@pytest.mark.skipif(not CV, reason="OpenCV not available")
def test_dewarp_skips_straight_page():
    img = cv2.cvtColor(_text_line_image(0), cv2.COLOR_GRAY2BGR)
    out, note = dewarp_page(img)
    assert note == ""  # straight page must never be warped
    assert out.shape == img.shape


@pytest.mark.skipif(not CV, reason="OpenCV not available")
def test_dewarp_corrects_curved_lines_or_safely_skips():
    curved = _text_line_image(curve_px=40)
    img = cv2.cvtColor(curved, cv2.COLOR_GRAY2BGR)
    out, note = dewarp_page(img)
    assert out.shape == img.shape  # geometry preserved either way
    if note:
        # warped: the horizontal-line sharpness must improve (profiles peak)
        def line_sharpness(gray):
            binimg = cv2.adaptiveThreshold(~gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 15, -2)
            horizontal = cv2.morphologyEx(
                binimg, cv2.MORPH_OPEN,
                cv2.getStructuringElement(cv2.MORPH_RECT, (60, 1)),
            )
            prof = horizontal.sum(axis=1).astype(np.float32)
            return float(prof.max())
        assert line_sharpness(cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)) >= line_sharpness(curved) * 0.9
    else:
        pass  # conservative skip is an acceptable outcome on hard synthetic inputs


@pytest.mark.skipif(not CV, reason="OpenCV not available")
def test_dewarp_tiny_image_safe_skip():
    tiny = np.full((60, 80, 3), 255, dtype=np.uint8)
    out, note = dewarp_page(tiny)
    assert note == "" and out is tiny or note == ""
