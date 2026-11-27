# On-device AI super-resolution — FSRCNN x2 (ncnn)

## What this is

A 22KB trained neural network (FSRCNN x2 — Fast Super-Resolution CNN,
Dong et al., ECCV 2016) that doubles the resolution of handwriting pages
ON-DEVICE, inside the app's own runtime. No cloud API, no upload of image
data anywhere new — the model runs on the same CPU that serves the request.

Files:
- `fsrcnn_x2.ncnn.param` (2.2KB) — network topology, ncnn text format
- `fsrcnn_x2.ncnn.bin`   (17.7KB) — trained weights

## Research conclusions (why THIS model)

| Candidate | Model size | Runtime cost (unpacked) | Speed / page (CPU) | OCR safety |
|---|---|---|---|---|
| **FSRCNN x2 (this)** | **22KB** | ncnn + numpy **+85MB** | **~1.5s / 1.5MP** | **faithful — regression, never invents ink** |
| Real-ESRGAN (realesr-general-x4v3) | 2.4MB | ncnn + numpy +85MB | 30–90s (RRDB, tiled) | GAN — can hallucinate stroke texture |
| EDSR x2 | 38MB | ncnn + numpy +85MB | 10–40s | faithful but heavy |
| FSRCNN via onnxruntime | 38KB | onnxruntime + numpy **+121MB** | ~1s | faithful — but runtime busts the budget |
| tflite-runtime | ~1MB runtime | tflite has **no cp312 wheels** | — | dead end on Python 3.12 |
| OpenCV dnn_superres | ~40KB | opencv-contrib +numpy ~+150MB | fast | contrib-only module; bundle busts 250MB |

Key constraint: the Vercel serverless function cap is 250MB uncompressed.
Current site-packages = 85MB; Vercel's Python runtime ≈ 50MB; app code
≈ 10MB → headroom ≈ 105MB. ncnn (+29MB) + numpy (+57MB) fits (~230MB
total, ~20MB margin). onnxruntime (+121MB) and opencv-contrib (+150MB) do
not. tflite-runtime publishes no cp312 wheels.

Key OCR-safety decision: Sindhi is a DOTTED script — one misplaced dot
changes the letter (ب / ٻ / ڀ / پ / ت / ٿ / ٽ / ٺ …). GAN super-resolution
(Real-ESRGAN family) synthesizes plausible texture and can invent, blur or
shift isolated dots. FSRCNN is a pure regression CNN: it reconstructs only
what is optically present — blurrier than a GAN on looks, but strictly
faithful, which is exactly what an OCR reader needs. Crispness on top comes
from the deterministic unsharp-mask stage, not from hallucination.

## Provenance & conversion pipeline

- Trained weights: `github.com/Saafke/FSRCNN_Tensorflow` (`FSRCNN_x2.pb`,
  the cv2-dnn-compatible release of the reference FSRCNN implementation).
- Converted: TF frozen graph → ONNX (tf2onnx, opset 13, dynamic H×W) →
  ncnn (pnnx). pnnx froze a 64×64 input Reshape and emitted a DepthToSpace
  the pip ncnn wheel does not register, so the shipped `.param`:
  1. feeds `in0` straight into conv1 (SAME padding → any input size), and
  2. ends at the 4-channel sub-pixel conv (blob `72`) — the final
     depth-to-space (pixel-shuffle) + deconv bias are done in numpy by the
     engine (`_depth_to_space` + `FSRCNN_X2_DECONV_BIAS = 0.203887865`).
- Numeric validation: ncnn output vs ONNX Runtime reference = max abs diff
  4.0e-4 (fp16 weights); tiled vs full-frame inference = 0 … 1e-5 on sizes
  3×129 up to 1536×1024 (incl. partial edge tiles).

## Runtime facts (measured)

- Tiling: 128px tiles, 12px overlap pad (network receptive field needs
  >8px context for exact seams), tile-by-tile inference keeps peak memory
  ~3.7MB/layer instead of 350MB full-frame (56-channel first conv).
- Speed (2 threads, CPU): 1.5MP ≈ 1.5s; 3MP ≈ 2.9s.
- BUG WATCH: `ncnn.Mat(numpy)` does NOT own the buffer (`refcount=0`) —
  the numpy array MUST stay referenced until extraction completes, or the
  output is silently garbage (undefined memory). The engine keeps `arr`
  alive across `extract()` and copies the result out. A failed
  `load_param`/`load_model`/`extract` return code must always abort the
  path (the pip wheel can segfault when fed a broken graph).

## Integration

`app/services/image_processing.py` → `ai_superresolve_x2()`, wired into
`enhance_for_clarity()`: pages with long edge < 1600px are 2x-upscaled by
the AI model when ncnn + this model are available; any failure degrades
honestly to the LANCZOS path (op strings disclose which ran). Kill switch:
env `OCR_AI_SR_ENABLED=0`. Model dir override: `OCR_SR_MODEL_DIR`.
