# cv2/numpy are OPTIONAL: heavy ML deps (~150MB) are excluded from the
# serverless deployment bundle. When absent, the pipeline degrades to a
# PIL-only path — which since the clarity-enhancement rework is a REAL
# enhancement pipeline (Pillow: autocontrast + AI/LANCZOS upscale of small
# photos + unsharp mask), not just an EXIF re-encode. Local dev installs
# the full requirements.txt and additionally gets deskew + CLAHE.
from __future__ import annotations

try:  # pragma: no cover - exercised implicitly on import
    import cv2
    CV_AVAILABLE = True
except Exception:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    CV_AVAILABLE = False

try:  # pragma: no cover - exercised implicitly on import
    import numpy as np
    _NUMPY_IMPORT_ERROR = ""
except Exception as _e:  # pragma: no cover
    np = None  # type: ignore[assignment]
    _NUMPY_IMPORT_ERROR = f"{type(_e).__name__}: {_e}"
    CV_AVAILABLE = False  # cv2 cannot run without numpy anyway

# ON-DEVICE AI SUPER-RESOLUTION (user mandate: "use a small on device ai to
# enhance the writing and clarity"). ncnn (+numpy) adds ~85MB to the
# serverless bundle (~230MB total vs the 250MB Vercel cap) and carries the
# 22KB FSRCNN x2 model committed at backend/models/ — a faithful regression
# SR network chosen over GAN SR precisely because Sindhi is a dotted script
# where invented texture would corrupt nuqta reading. See models/README.md
# for the full research dossier and numeric validation. Fully optional:
# absent runtime/model ⇒ honest LANCZOS fallback, never fatal.
try:  # pragma: no cover - exercised implicitly on import
    import ncnn as _ncnn  # type: ignore
    NCNN_AVAILABLE = True
    _NCNN_IMPORT_ERROR = ""
except Exception as _e:  # pragma: no cover
    _ncnn = None  # type: ignore[assignment]
    NCNN_AVAILABLE = False
    _NCNN_IMPORT_ERROR = f"{type(_e).__name__}: {_e}"

from PIL import Image, ImageFilter, ImageOps
import hashlib
import os
import threading
import time
from typing import Tuple, Dict, Any, List, Optional


def _model_image_png() -> bool:
    """NUQTA-SAFE stored pages: when MODEL_IMAGE_FORMAT=png (default) the
    processed page is stored as LOSSLESS PNG so the model payload, the review
    viewer and every later re-read share the exact same dot-precise pixels.
    JPEG chroma subsampling measurably blurs sub-glyph nuqtas at exam-paper
    sizes — the top failure mode of Sindhi/Urdu transcription."""
    try:
        from app.config import settings as _s
        return str(getattr(_s, "MODEL_IMAGE_FORMAT", "png")).lower() == "png"
    except Exception:
        return True


def _processed_output_path(output_path: str) -> str:
    """Return the output path with the extension matching the configured
    stored format (PNG by default) so serving/CDNs see a truthful mime."""
    if _model_image_png() and not output_path.lower().endswith(".png"):
        return os.path.splitext(output_path)[0] + ".png"
    return output_path


def _save_processed_image(pil_rgb: Image.Image, output_path: str) -> str:
    out = _processed_output_path(output_path)
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    if _model_image_png():
        pil_rgb.save(out, "PNG", optimize=True)
    else:
        pil_rgb.save(out, "JPEG", quality=95)
    return out


def dewarp_page(cv_img):
    """CONSERVATIVE page-curvature (dewarp) correction — ZERO token cost.

    Phone photos of notebooks curve text lines (page bend), which deskew
    cannot fix: it corrects global ROTATION only. Method: horizontal ink
    density profiles are computed per vertical slice; adjacent profiles are
    cross-correlated over a bounded shift window and the accumulated
    per-column displacement field is inverse-warped with cv2.remap.

    Safety rails (a bad warp damages the page — skip on ANY doubt):
    - needs confident correlations on at least half the slices;
    - displacement field is mean-centered, clipped to ±5% page height;
    - no-op when peak displacement < 1% of height;
    - any exception returns the ORIGINAL image untouched."""
    if not CV_AVAILABLE or np is None:
        return cv_img, ""
    try:
        gray = cv2.cvtColor(cv_img, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape
        if h < 200 or w < 400:
            return cv_img, ""
        binimg = cv2.adaptiveThreshold(
            ~gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, 15, -2
        )
        # keep only long horizontal structures (text-line strokes)
        horizontal = cv2.morphologyEx(
            binimg,
            cv2.MORPH_OPEN,
            cv2.getStructuringElement(cv2.MORPH_RECT, (max(8, w // 40), 1)),
        )
        n_slices = 12
        slice_w = w // n_slices
        if slice_w < 40:
            return cv_img, ""
        profiles = []
        for i in range(n_slices):
            seg = horizontal[:, i * slice_w: (i + 1) * slice_w]
            profiles.append(seg.sum(axis=1).astype(np.float32))
        offsets = [0.0]
        confident = 0
        max_shift = int(h * 0.06)
        for i in range(1, n_slices):
            ref, cur = profiles[i - 1], profiles[i]
            best, best_v = 0, -1.0
            for s in range(-max_shift, max_shift + 1, 2):
                if s >= 0:
                    a = cur[s:]
                    b = ref[: len(a)]
                else:
                    a = cur[: len(cur) + s]
                    b = ref[-s: -s + len(a)]
                if len(a) < h // 4:
                    continue
                sa, sb = float(np.std(a)), float(np.std(b))
                v = float(np.corrcoef(a, b)[0, 1]) if (sa > 0 and sb > 0) else -1.0
                if v > best_v:
                    best_v, best = v, float(s)
            if best_v > 0.55:
                confident += 1
            offsets.append(offsets[-1] + best)
        if confident < max(4, n_slices // 2):
            return cv_img, ""  # low confidence — never warp on a guess
        offs = np.array(offsets, dtype=np.float32)
        offs -= offs.mean()  # straighten relative to the page, not absolute
        xs = np.arange(n_slices, dtype=np.float32) * slice_w + slice_w / 2.0
        lim = h * 0.05
        offs = np.clip(offs, -lim, lim)
        if float(np.abs(offs).max()) < h * 0.01:
            return cv_img, ""  # curvature too small to matter
        map_x, map_y = np.meshgrid(
            np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32), indexing="xy"
        )
        shift_per_col = np.interp(map_x[0, :], xs, offs).astype(np.float32)
        map_y_src = (map_y + shift_per_col[None, :]).astype(np.float32)
        out = cv2.remap(cv_img, map_x, map_y_src, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        return out, f"Dewarped page curvature (peak {float(np.abs(offs).max()):.0f}px corrected)"
    except Exception:
        return cv_img, ""

def correct_exif_orientation(pil_image: Image.Image) -> Tuple[Image.Image, bool]:
    """Corrects image orientation based on EXIF tags without quality loss."""
    try:
        exif = pil_image.getexif()
        if exif:
            corrected = ImageOps.exif_transpose(pil_image)
            return corrected, (corrected != pil_image)
    except Exception:
        pass
    return pil_image, False

def compute_blur_score(cv_image: np.ndarray, threshold: float = 80.0) -> Tuple[float, bool]:
    """
    Computes focus measure using variance of the Laplacian.
    Higher values indicate sharp edges, lower values indicate blur.
    """
    if len(cv_image.shape) == 3:
        gray = cv2.cvtColor(cv_image, cv2.COLOR_BGR2GRAY)
    else:
        gray = cv_image
    
    score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    is_blurry = score < threshold
    return round(score, 2), is_blurry

def detect_skew_angle(cv_image: np.ndarray, max_angle: float = 30.0) -> float:
    """
    Detects text skew angle in degrees using image thresholding and minAreaRect.
    Restricted to reasonable document tilt ranges (-max_angle to max_angle).
    """
    if len(cv_image.shape) == 3:
        gray = cv2.cvtColor(cv_image, cv2.COLOR_BGR2GRAY)
    else:
        gray = cv_image

    # Invert and threshold text
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    thresh = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]

    # Dilate text lines to form cohesive text blocks
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (30, 5))
    dilated = cv2.dilate(thresh, kernel, iterations=2)

    # Find contours of text blocks
    contours, _ = cv2.findContours(dilated, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    angles = []

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area > 1000:  # Ignore tiny noise artifacts
            min_rect = cv2.minAreaRect(cnt)
            angle = min_rect[-1]
            if angle < -45:
                angle = -(90 + angle)
            elif angle > 45:
                angle = 90 - angle
            if abs(angle) <= max_angle:
                angles.append(angle)

    if not angles:
        return 0.0

    median_angle = float(np.median(angles))
    return round(median_angle, 2)

def rotate_image(cv_image: np.ndarray, angle: float) -> np.ndarray:
    """Rotates image around center by given angle with white border padding."""
    if abs(angle) < 0.2:
        return cv_image

    h, w = cv_image.shape[:2]
    center = (w // 2, h // 2)
    rot_mat = cv2.getRotationMatrix2D(center, angle, 1.0)
    
    # Calculate bounding box of rotated image to prevent clipping
    cos = np.abs(rot_mat[0, 0])
    sin = np.abs(rot_mat[0, 1])
    new_w = int((h * sin) + (w * cos))
    new_h = int((h * cos) + (w * sin))

    rot_mat[0, 2] += (new_w / 2) - center[0]
    rot_mat[1, 2] += (new_h / 2) - center[1]

    return cv2.warpAffine(
        cv_image, rot_mat, (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255)
    )

def normalize_illumination(cv_image: np.ndarray) -> np.ndarray:
    """
    Normalizes uneven lighting and shadow using CLAHE on the lightness channel.
    Preserves natural strokes without aggressive binary thresholding.
    """
    if len(cv_image.shape) != 3:
        return cv_image
    
    lab = cv2.cvtColor(cv_image, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    norm_l = clahe.apply(l_chan)
    
    merged_lab = cv2.merge([norm_l, a_chan, b_chan])
    return cv2.cvtColor(merged_lab, cv2.COLOR_LAB2BGR)

# ---------------------------------------------------------------------------
# CLARITY ENHANCEMENT (user mandate: "use some python libraries to enhance
# the resolution and clarity of poor photos"). Pure Pillow so it runs in
# EVERY deploy mode including the serverless bundle where OpenCV is excluded.
# The stored processed page AND the model payload both get the benefit.
# ---------------------------------------------------------------------------
_ENHANCE_MIN_LONG_EDGE = 1600   # photos below this are upscaled for the model
_ENHANCE_MAX_LONG_EDGE = 2600   # never blow storage up beyond this
_ENHANCE_UPSCALE_CAP = 2.0      # at most 2x — beyond that LANCZOS invents ink

# ---------------------------------------------------------------------------
# ON-DEVICE AI SUPER-RESOLUTION ENGINE — FSRCNN x2 on ncnn
# ---------------------------------------------------------------------------
# Research dossier: backend/models/README.md. Short version: FSRCNN is a
# 22KB regression CNN — faithful for a dotted script (never invents ink),
# ~1.5s per 1.5MP page on 2 CPU threads, tiled 128px/12px-overlap so the
# 56-channel first conv costs ~3.7MB per layer instead of 350MB full-frame.
_FSRCNN_X2_PARAM = "fsrcnn_x2.ncnn.param"
_FSRCNN_X2_BIN = "fsrcnn_x2.ncnn.bin"
# The deconv output bias pnnx left as a separate BinaryOp after the pixel
# shuffle; the engine applies it in numpy (validated 4.0e-4 vs ONNX fp32).
_FSRCNN_X2_DECONV_BIAS = 0.203887865
_SR_TILE = 128
_SR_PAD = 12          # receptive-field context for exact seams (>8px needed)
_SR_THREADS = 2

_sr_net_lock = threading.Lock()
_sr_net: "Optional[Any]" = None
_sr_net_failed = False
_sr_fail_reason: Optional[str] = None


def _sr_model_paths() -> Tuple[Optional[str], Optional[str]]:
    """Locate the committed FSRCNN files: backend/models (local dev AND the
    staged serverless bundle, which copies backend/models to
    api/backend/models), or an explicit OCR_SR_MODEL_DIR override."""
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [
        os.environ.get("OCR_SR_MODEL_DIR") or "",
        os.path.join(here, "..", "models"),          # backend/models
        os.path.join(here, "..", "..", "models"),    # repo-root/models
    ]
    for d in candidates:
        if not d:
            continue
        p, b = os.path.join(d, _FSRCNN_X2_PARAM), os.path.join(d, _FSRCNN_X2_BIN)
        if os.path.isfile(p) and os.path.isfile(b):
            return p, b
    return None, None


def sr_unavailable_reason() -> Optional[str]:
    """Why the on-device AI SR engine is unavailable in THIS process (None
    when it is ready). Powers the honest ops strings on every page."""
    global _sr_fail_reason
    if NCNN_AVAILABLE and np is not None and _sr_net is not None:
        return None
    if os.environ.get("OCR_AI_SR_ENABLED", "1").strip().lower() in ("0", "false", "off", "no"):
        return "disabled by OCR_AI_SR_ENABLED"
    if not NCNN_AVAILABLE:
        return f"ncnn runtime not importable ({_NCNN_IMPORT_ERROR[:160]})"
    if np is None:
        return f"numpy not importable ({_NUMPY_IMPORT_ERROR[:160]})"
    return _sr_fail_reason or "model files missing"


def _load_sr_net() -> "Optional[Any]":
    """Lazily build the ncnn Net once per process. Returns None when the
    runtime/model is missing or the load fails — a failed load must NEVER
    reach extract() (the pip ncnn wheel segfaults on broken graphs)."""
    global _sr_net, _sr_net_failed, _sr_fail_reason
    if not NCNN_AVAILABLE or np is None:
        return None
    if os.environ.get("OCR_AI_SR_ENABLED", "1").strip().lower() in ("0", "false", "off", "no"):
        return None
    with _sr_net_lock:
        if _sr_net is not None:
            return _sr_net
        if _sr_net_failed:
            return None
        param, binf = _sr_model_paths()
        if not param:
            _sr_net_failed = True
            _sr_fail_reason = "FSRCNN model files not found (backend/models/)"
            return None
        try:
            net = _ncnn.Net()
            net.opt.num_threads = _SR_THREADS
            if net.load_param(param) != 0 or net.load_model(binf) != 0:
                _sr_net_failed = True
                _sr_fail_reason = f"ncnn load failed for {os.path.basename(param)}/{os.path.basename(binf)}"
                return None
            _sr_net = net
            return net
        except Exception as e:
            _sr_net_failed = True
            _sr_fail_reason = f"ncnn init error: {type(e).__name__}: {e}"
            return None


def _depth_to_space_nchw(a: "Any", s: int) -> "Any":
    """NCHW depth-to-space (pixel shuffle): out[c', s*h+i, s*w+j] =
    a[c'*(s*s) + i*s + j, h, w]. Matches ONNX DepthToSpace (DCR mode).
    For FSRCNN x2 the result has a single output channel → squeezed to 2D
    (this matches the scratch-validated conversion math exactly)."""
    C, H, W = a.shape
    b = a.reshape(C // (s * s), s, s, H, W)
    out = b.transpose(0, 3, 1, 4, 2).reshape(C // (s * s), H * s, W * s)
    return out[0] if out.shape[0] == 1 else out


def _sr_tile_forward(net: "Any", patch_f32: "Any") -> "Any":
    """One network forward on a float32 [0,1] HxW patch → 2Hx2W luminance.
    NOTE the buffer-lifetime contract: ncnn.Mat does NOT own the numpy
    buffer (refcount=0) — `arr` must stay referenced until np.array copies
    the result out, or the output is silently undefined."""
    arr = np.ascontiguousarray(patch_f32[None, :, :], dtype=np.float32)
    mat = _ncnn.Mat(arr)
    ex = net.create_extractor()
    ex.input("in0", mat)
    ret, om = ex.extract("72")
    if ret != 0:
        raise RuntimeError(f"ncnn extract failed with code {ret}")
    out = np.array(om, copy=True).reshape(om.c, om.h, om.w)
    return _depth_to_space_nchw(out, 2) + _FSRCNN_X2_DECONV_BIAS


def ai_superresolve_x2(pil_image: Image.Image) -> Tuple[Image.Image, str]:
    """2x super-resolve a page with the on-device FSRCNN model.

    Runs the network on the luminance (Y) channel — where all the stroke
    and nuqta structure lives — and LANCZOS-upscales the chroma planes.
    Tiled with overlap so seams are numerically exact (validated to 0).
    Raises on any failure so the caller can fall back to LANCZOS."""
    net = _load_sr_net()
    if net is None or np is None:
        raise RuntimeError("on-device SR unavailable (runtime/model missing or disabled)")
    t0 = time.time()
    ycc = pil_image.convert("YCbCr")
    y, cb, cr = ycc.split()
    y_f32 = np.asarray(y, dtype=np.float32) / 255.0
    H, W = y_f32.shape
    sup = np.empty((H * 2, W * 2), dtype=np.float32)
    for y0 in range(0, H, _SR_TILE):
        for x0 in range(0, W, _SR_TILE):
            y1, x1 = min(H, y0 + _SR_TILE), min(W, x0 + _SR_TILE)
            py0, px0 = max(0, y0 - _SR_PAD), max(0, x0 - _SR_PAD)
            py1, px1 = min(H, y1 + _SR_PAD), min(W, x1 + _SR_PAD)
            patch_sup = _sr_tile_forward(net, y_f32[py0:py1, px0:px1])
            cy, cx = (y0 - py0) * 2, (x0 - px0) * 2
            sup[y0 * 2:y1 * 2, x0 * 2:x1 * 2] = patch_sup[cy:cy + (y1 - y0) * 2, cx:cx + (x1 - x0) * 2]
    if not np.isfinite(sup).all():
        raise RuntimeError("on-device SR produced non-finite output")
    y_up = Image.fromarray(np.clip(sup * 255.0, 0, 255).astype("uint8"), mode="L")
    cb_up = cb.resize((W * 2, H * 2), Image.Resampling.LANCZOS)
    cr_up = cr.resize((W * 2, H * 2), Image.Resampling.LANCZOS)
    merged = Image.merge("YCbCr", (y_up, cb_up, cr_up)).convert("RGB")
    return merged, f"{time.time() - t0:.1f}s"


def enhance_for_clarity(pil_image: Image.Image) -> Tuple[Image.Image, List[str]]:
    """Improve a poor phone photo for BOTH human review and OCR legibility.

    Pipeline (order matters — contrast first so the upscale works on clean
    tones, sharpen last so it amplifies strokes, not noise):
      1. autocontrast (cutoff=1) — lifts gray phone photos, uneven lighting;
         keeps a 1% saturation guard so faint pencil is not clipped away.
      2. LANCZOS upscale for small/low-resolution photos (long edge below
         1600px): WhatsApp-compressed scans arrive ~800-1200px where Sindhi
         dots and nuqtas are 2-3 pixels; 2x gives them real area.
      3. Unsharp mask (radius 2, 130%, threshold 2) — restores stroke edges
         the resize softened; threshold=2 skips flat paper texture.

    Never destructive: on any failure the input is returned unchanged.
    Returns (image, list_of_applied_transformations).
    """
    applied: List[str] = []
    img = pil_image
    try:
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")

        # 1. Tone/contrast normalization (safe on photos, skips near-flat images)
        hist_extremes = img.getextrema()
        lo = min(e[0] for e in hist_extremes) if isinstance(hist_extremes[0], tuple) else hist_extremes[0]
        hi = max(e[1] for e in hist_extremes) if isinstance(hist_extremes[1], tuple) else hist_extremes[1]
        if lo < 246 or hi > 9:  # not already near-binary white/black
            contrasted = ImageOps.autocontrast(img, cutoff=(1, 1), preserve_tone=True)
            if contrasted is not None and contrasted.size == img.size:
                img = contrasted
                applied.append("autocontrast")

        # 2. Resolution rescue for small photos — ON-DEVICE AI FIRST
        #    (FSRCNN x2 via ncnn, faithful for the dotted script), with an
        #    honest LANCZOS fallback when the runtime/model is unavailable
        #    or the forward pass fails for any reason.
        w, h = img.size
        long_edge = max(w, h)
        if long_edge < _ENHANCE_MIN_LONG_EDGE:
            scale = min(_ENHANCE_UPSCALE_CAP, _ENHANCE_MAX_LONG_EDGE / float(long_edge))
            if scale > 1.05:
                sr_done = False
                if _load_sr_net() is not None:
                    try:
                        img, sr_time = ai_superresolve_x2(img)
                        sr_done = True
                        cap = _ENHANCE_MAX_LONG_EDGE
                        lw, lh = img.size
                        l2 = max(lw, lh)
                        if l2 > cap:  # keep the storage/payload cap contract
                            k = cap / float(l2)
                            img = img.resize((max(1, round(lw * k)), max(1, round(lh * k))), Image.Resampling.LANCZOS)
                        applied.append(f"upscaled x2.00 via on-device AI super-resolution (FSRCNN x2, ncnn, {sr_time})")
                    except Exception as e:
                        sr_done = False  # honest fallback below
                        applied.append(f"AI SR attempted but failed ({type(e).__name__}: {e}); LANCZOS used")
                if not sr_done:
                    img = img.resize(
                        (max(1, round(w * scale)), max(1, round(h * scale))),
                        Image.Resampling.LANCZOS,
                    )
                    reason = sr_unavailable_reason()
                    applied.append(f"upscaled x{scale:.2f} (low-resolution photo, LANCZOS fallback" + (f"; AI SR unavailable: {reason})" if reason else ")"))

        # 3. Stroke sharpening (after resize so it re-edges the scaled strokes)
        img = img.filter(ImageFilter.UnsharpMask(radius=2, percent=130, threshold=2))
        applied.append("unsharp mask")
    except Exception:
        return pil_image, applied
    return img, applied


def compute_perceptual_hash(pil_image: Image.Image) -> str:
    """
    Computes a 64-bit perceptual average hash with luminance binning
    to reliably detect duplicate or near-duplicate document uploads.
    Pure-PIL implementation (no numpy) so it works in every deploy mode.
    """
    resized = pil_image.convert("L").resize((8, 8), Image.Resampling.LANCZOS)
    pixels = list(resized.getdata())
    avg = sum(pixels) / float(len(pixels))
    bit_string = "".join("1" if b >= avg else "0" for b in pixels)
    lum_bin = min(15, max(0, int(avg) // 16))
    return f"{int(bit_string, 2):016x}-{lum_bin:02x}"

def process_page_image(input_path: str, output_path: str) -> Dict[str, Any]:
    """
    Complete non-destructive page preprocessing:
    - EXIF orientation correction
    - Blur quality scoring
    - Skew detection & deskew
    - Illumination normalization
    - Perceptual hash for duplicate identification
    - Logs applied transformations
    """
    if not os.path.exists(input_path):
        raise FileNotFoundError(f"Input image not found: {input_path}")

    transformations = []

    # 1. EXIF rotation on PIL Image
    with Image.open(input_path) as pil_img:
        corrected_pil, exif_changed = correct_exif_orientation(pil_img)
        if exif_changed:
            transformations.append("EXIF orientation corrected")
        p_hash = compute_perceptual_hash(corrected_pil)

    if not CV_AVAILABLE:
        # Serverless-light mode: no OpenCV available. This is no longer a
        # bare re-encode — the SAME clarity pipeline as local dev (autocontrast
        # + small-photo upscale + unsharp mask) runs on pure Pillow, so poor
        # phone photographs gain real resolution and contrast in production.
        transformations.append("OpenCV unavailable — PIL clarity enhancement applied instead")
        enhanced, ench_ops = enhance_for_clarity(corrected_pil)
        transformations.extend(ench_ops)
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        saved_path = _save_processed_image(enhanced.convert("RGB"), output_path)
        return {
            "original_width": corrected_pil.width,
            "original_height": corrected_pil.height,
            "processed_width": enhanced.width,
            "processed_height": enhanced.height,
            "blur_score": None,
            "is_blurry": False,
            "skew_angle": 0.0,
            "perceptual_hash": p_hash,
            "transformations_applied": transformations,
            "processed_file_path": saved_path
        }

    # Convert to OpenCV BGR
    cv_img = cv2.cvtColor(np.array(corrected_pil.convert("RGB")), cv2.COLOR_RGB2BGR)

    orig_h, orig_w = cv_img.shape[:2]

    # 2. Blur measurement
    blur_score, is_blurry = compute_blur_score(cv_img)
    if is_blurry:
        transformations.append(f"Blur warning: score={blur_score}")

    # 3. Skew detection & correction
    skew_angle = detect_skew_angle(cv_img)
    if abs(skew_angle) >= 0.5:
        cv_img = rotate_image(cv_img, -skew_angle)
        transformations.append(f"Deskewed by {-skew_angle:.1f} degrees")

    # 3b. Page-curvature dewarp (ZERO token cost — local OpenCV): phone
    #     photos of notebooks bend text lines; deskew fixes rotation only.
    cv_img, dewarp_note = dewarp_page(cv_img)
    if dewarp_note:
        transformations.append(dewarp_note)

    # 4. Illumination balance
    norm_img = normalize_illumination(cv_img)
    transformations.append("Illumination normalized (CLAHE)")

    # 5. Clarity enhancement (shared with the serverless path): the CV stage
    #    fixes GEOMETRY (deskew) and TONE (CLAHE); this stage fixes RESOLUTION
    #    and STROKE CRISPNESS — small photos are upscaled before saving so the
    #    stored processed page, the review viewer and the model payload all
    #    carry the enhanced pixels.
    pil_after_cv = Image.fromarray(cv2.cvtColor(norm_img, cv2.COLOR_BGR2RGB))
    enhanced, ench_ops = enhance_for_clarity(pil_after_cv)
    transformations.extend(ench_ops)

    # 6. Save processed image (nuqta-safe PNG by default — the stored page
    #    feeds the model, the viewer and every later zoom re-read)
    saved_path = _save_processed_image(enhanced.convert("RGB"), output_path)

    final_w, final_h = enhanced.size

    return {
        "original_width": orig_w,
        "original_height": orig_h,
        "processed_width": final_w,
        "processed_height": final_h,
        "blur_score": blur_score,
        "is_blurry": is_blurry,
        "skew_angle": skew_angle,
        "perceptual_hash": p_hash,
        "transformations_applied": transformations,
        "processed_file_path": saved_path
    }
