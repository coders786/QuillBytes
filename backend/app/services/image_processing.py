# cv2/numpy are OPTIONAL: heavy ML deps (~150MB) are excluded from the
# serverless deployment bundle. When absent, the pipeline degrades to a
# PIL-only path — which since the clarity-enhancement rework is a REAL
# enhancement pipeline (Pillow: autocontrast + LANCZOS upscale of small
# photos + unsharp mask), not just an EXIF re-encode. Local dev installs
# the full requirements.txt and additionally gets deskew + CLAHE.
from __future__ import annotations

try:  # pragma: no cover - exercised implicitly on import
    import cv2
    import numpy as np
    CV_AVAILABLE = True
except ImportError:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    np = None  # type: ignore[assignment]
    CV_AVAILABLE = False

from PIL import Image, ImageFilter, ImageOps
import hashlib
import os
from typing import Tuple, Dict, Any, List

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

        # 2. Resolution rescue for small photos
        w, h = img.size
        long_edge = max(w, h)
        if long_edge < _ENHANCE_MIN_LONG_EDGE:
            scale = min(_ENHANCE_UPSCALE_CAP, _ENHANCE_MAX_LONG_EDGE / float(long_edge))
            if scale > 1.05:
                img = img.resize(
                    (max(1, round(w * scale)), max(1, round(h * scale))),
                    Image.Resampling.LANCZOS,
                )
                applied.append(f"upscaled x{scale:.2f} (low-resolution photo)")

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
        rgb = enhanced.convert("RGB")
        rgb.save(output_path, "JPEG", quality=95)
        return {
            "original_width": corrected_pil.width,
            "original_height": corrected_pil.height,
            "processed_width": rgb.width,
            "processed_height": rgb.height,
            "blur_score": None,
            "is_blurry": False,
            "skew_angle": 0.0,
            "perceptual_hash": p_hash,
            "transformations_applied": transformations,
            "processed_file_path": output_path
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

    # 6. Save processed image
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    enhanced.convert("RGB").save(output_path, "JPEG", quality=95)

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
        "processed_file_path": output_path
    }
