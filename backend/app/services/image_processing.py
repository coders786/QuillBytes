# cv2/numpy are OPTIONAL: heavy ML deps (~150MB) are excluded from the
# serverless deployment bundle. When absent, the pipeline degrades to a
# PIL-only path (EXIF fix + re-encode) and Gemini performs its own image
# analysis/cropping via its code-execution sandbox. Local dev installs the
# full requirements.txt and gets the complete CV pipeline.
from __future__ import annotations

try:  # pragma: no cover - exercised implicitly on import
    import cv2
    import numpy as np
    CV_AVAILABLE = True
except ImportError:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    np = None  # type: ignore[assignment]
    CV_AVAILABLE = False

from PIL import Image, ImageOps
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
        # Serverless-light mode: no OpenCV available. Re-encode the EXIF-
        # corrected original and let the vision model handle analysis.
        transformations.append(
            "OpenCV unavailable — EXIF-corrected original preserved (vision model handles enhancement)"
        )
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        rgb = corrected_pil.convert("RGB")
        rgb.save(output_path, "JPEG", quality=95)
        return {
            "original_width": rgb.width,
            "original_height": rgb.height,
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

    # 5. Save processed image
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    cv2.imwrite(output_path, norm_img, [cv2.IMWRITE_JPEG_QUALITY, 95])

    final_h, final_w = norm_img.shape[:2]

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
