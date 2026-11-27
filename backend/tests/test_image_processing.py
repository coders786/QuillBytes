import pytest
import numpy as np
import cv2
from PIL import Image
import os
import tempfile
from app.services.image_processing import (
    compute_blur_score,
    detect_skew_angle,
    rotate_image,
    normalize_illumination,
    compute_perceptual_hash,
    process_page_image,
)

def test_blur_detection_sharp_vs_blurry():
    # Sharp image with high-contrast edges
    sharp = np.zeros((300, 300, 3), dtype=np.uint8)
    for i in range(0, 300, 20):
        cv2.line(sharp, (i, 0), (i, 300), (255, 255, 255), 2)
    
    # Blurry image created by severe Gaussian blur
    blurry = cv2.GaussianBlur(sharp, (45, 45), 0)

    score_sharp, is_blurry_sharp = compute_blur_score(sharp, threshold=80.0)
    score_blurry, is_blurry_blurry = compute_blur_score(blurry, threshold=80.0)

    assert score_sharp > score_blurry
    assert not is_blurry_sharp
    assert is_blurry_blurry

def test_skew_detection_and_rotation():
    # Create an image with horizontal text lines
    img = np.full((400, 600, 3), 255, dtype=np.uint8)
    for y in [100, 150, 200, 250]:
        cv2.putText(img, "Handwritten Sindhi Exam Script", (50, y), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 2)

    # Intentionally rotate by 10 degrees
    center = (300, 200)
    rot_mat = cv2.getRotationMatrix2D(center, 10.0, 1.0)
    rotated = cv2.warpAffine(img, rot_mat, (600, 400), borderValue=(255, 255, 255))

    detected_skew = detect_skew_angle(rotated)
    # The detected angle should be close to 10 degrees (or -10 depending on coordinate system)
    assert abs(abs(detected_skew) - 10.0) < 4.0

    # Rotate back
    unskewed = rotate_image(rotated, -detected_skew)
    assert unskewed.shape[0] > 0 and unskewed.shape[1] > 0

def test_perceptual_hash_duplicate_detection():
    # Create two nearly identical images
    img1 = Image.new("RGB", (200, 200), color="white")
    img2 = Image.new("RGB", (200, 200), color="white")
    
    hash1 = compute_perceptual_hash(img1)
    hash2 = compute_perceptual_hash(img2)

    assert hash1 == hash2

    # Completely different image
    img3 = Image.new("RGB", (200, 200), color="black")
    hash3 = compute_perceptual_hash(img3)
    assert hash1 != hash3

def test_full_pipeline_image_processing():
    with tempfile.TemporaryDirectory() as tmpdir:
        input_file = os.path.join(tmpdir, "test_input.jpg")
        output_file = os.path.join(tmpdir, "test_output.jpg")

        # Create a synthetic exam paper image
        img = np.full((500, 400, 3), 240, dtype=np.uint8)
        cv2.putText(img, "Sindhi Exam Paper", (50, 80), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (20, 20, 20), 2)
        cv2.imwrite(input_file, img)

        result = process_page_image(input_file, output_file)

        assert os.path.exists(result["processed_file_path"])
        assert result["original_width"] == 400
        assert result["original_height"] == 500
        assert "perceptual_hash" in result
        assert len(result["transformations_applied"]) > 0
