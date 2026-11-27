# OCR Stability · Reliability · Speed — Research Findings (Feb 2026)

Scope: SonarDocs-AntigravityVer Gemini handwriting-OCR pipeline (Sindhi/Urdu/English exam papers).
Verified against ai.google.dev docs (caching, structured output, Gemini 3 thinking, batch API, image understanding).

## 0. What the pipeline already does well (credit where due)
- Preprocessing chain: EXIF fix → blur score → deskew → CLAHE → autocontrast →
  LANCZOS/AI-SR (FSRCNN x2) → sharpen → JPEG q95 (`image_processing.py`)
- Deterministic page-quality report briefed into the prompt (free, per page)
- Audit round (second pass: self-correct, re-ground bboxes), validator + certainty
- Key pool + 5 attempts + JSON salvage + JSON-only retry; hyper mode escalation
- Memory engine (institutional context), eval harness (`evaluation/run_eval.py`)
- Streaming console for perceived latency

## 1. STABILITY (same page → same result, every run)
| # | Idea | Grounding | Effort |
|---|---|---|---|
| S1 | **temperature 0.1 → 0.0** for the transcription pass (keep 0.1–0.3 for audit). Sampling variance is the #1 run-to-run instability source. Optionally add `seed` (smoke-test support on 3.x). | `gemini_provider.py` L1683 | minutes |
| S2 | **Schema-constrained decoding** — `response_mime_type="application/json"` + `response_schema=ExamPaperExtraction` (the Pydantic model already exists). Kills the `===JSON===` salvage/retry path entirely → stability AND speed (the 65k-token LOW-thinking retry never fires). | docs: structured-output (Pydantic supported) | hours |
| S3 | **Selective double-read consensus** — when page has ≥N low/medium words or review flags, run 1 independent second read (different seed, temp 0.2); word-level diff → agreements boost confidence, disagreements become uncertainty items. Pay 2× only on the ~10–20% hard pages. | reuses word_confidence + audit plumbing | 1 day |
| S4 | **Same-teacher exemplar priming** — memory engine already injects institutional context; extend it with 2–3 verbatim snippets of the SAME teacher's previously corrected lines as a style anchor → cross-page consistency inside one batch. | `memory_engine.py` active_memory | 1 day |

## 2. RELIABILITY (accuracy of the transcription)
| # | Idea | Grounding | Effort |
|---|---|---|---|
| R1 | **Nuqta-safe encoding** — Sindhi/Urdu dot-count ambiguity is the top failure mode; JPEG q95 chroma subsampling can blur dots at small sizes. Serve PNG (or JPEG q≥97 + 4:4:4) to the model. Deterministic A/B with eval harness. | `image_processing.py` L432/477 | minutes |
| R2 | **Uncertainty-driven zoom re-read** — crop each low/medium-confidence word's bbox at 2–3× and re-read just those regions deterministically (not model-chosen crops); merge back. | bboxes + audit crops already exist | 1 day |
| R3 | **Band tiling for dense cursive pages** — split page into 3–4 overlapping horizontal bands, transcribe per band with overlap context, deterministic line-stitch. Bigger glyphs in frame → fewer dropped lines on messy handwriting. Route by page-quality report (only dense pages). | new code + stitching tests | 2–3 days |
| R4 | **Dewarp** — deskew fixes rotation, not page curvature from phone shots; marginal lines curve. Light curvature correction before CLAHE. | `image_processing.py` | 1–2 days |
| R5 | **Sindhi/Urdu lexicon guard** — deterministic post-pass: flag (never rewrite — verbatim mandate) out-of-lexicon words as candidate hallucinations; feeds the uncertainty panel. | post-validator | 1 day |
| R6 | **Fine-tuning flywheel** — teacher review corrections accumulate supervised (image → corrected text) pairs; periodic supervised fine-tune raises the ceiling permanently. Even without FT: build a small exemplar bank from corrections. | review edits already stored | ongoing |
| R7 | **Structured audit targets** — audit currently free-form "find mistakes"; make it verify checkable invariants: line count, first/last word per line, numbers/dates match. Deterministic diff → focused questions. | `audit_document` | hours |

## 3. SPEED (wall-clock per batch)
| # | Idea | Grounding | Effort |
|---|---|---|---|
| P1 | **Per-page fan-out (the real fix)** — pages run sequentially in one daemon thread under a 255s Vercel guillotine (`batches.py` L421, L337). Fan out one HTTP request PER PAGE from the frontend (or parallel lanes in-worker): each page gets its own CPU allocation + full deadline; merge by batch. Turns the constraint into a non-constraint; also kills stuck-'extracting' UX. | architecture | 1–2 days |
| P2 | **Quality-routed thinking** — the free page-quality report already measures cleanliness; use it to route thinking_level (clean/printed → low, messy → medium). Easy pages get much faster; hard pages keep depth. | `compute_page_quality_report` exists | hours |
| P3 | **Explicit context caching** — cache the 20.7k-char master prompt (system_instruction) per key on Gemini 3 (explicit caching supported on 3.x via generateContent). Cuts input processing + cost per page. Caveat: key-pool rotation breaks cache affinity → pin cache to the primary key. | docs: caching page | hours |
| P4 | **Shrink pass-1 output** — move bbox re-grounding wholly into the audit pass (already re-grounds); pass 1 emits text + word_confidence only → less output budget fighting thinking → faster finalize. | `extract_document` | hours |
| P5 | **Batch API economy mode** — 50% cost, async (24h target, usually much quicker), generateContent-only. Optional "overnight" toggle for large non-urgent batches; live console stays the default. | docs: batch-api | 1 day |
| P6 | **Partial-JSON streaming into review UI** — stream already exists; render parsed-so-far text on the review page as it arrives (perceived speed). | SSE console | hours |

## 4. Notes from official docs (verified 2026-02)
- Explicit caching: NOT on "Gemini 4 Argon onward"/Interactions API; IS on Gemini 3 & 2.5 via generateContent → current engine qualifies.
- gemini-3.5-flash-lite: default thinking "minimal"; Google's own guidance = minimal for high-volume extraction/routing (relevant to triage passes + composer).
- Image tokens: 258 tokens per 768×768 tile; ≤384px images cost 258 total. Upscaling beyond ~2× does not add model-visible detail — quality of pixels (contrast/dot sharpness) matters more than raw size.
- candidate_count unsupported on Gemini 3 → consensus must be N calls, not N candidates.

## 5. Ship order (impact ÷ effort)
1. S1 temperature 0 + R1 nuqta-safe encode (an hour, immediate stability)
2. P2 quality-routed thinking + P4 leaner pass-1 output (hours, big speed)
3. S2 schema-constrained decode (hours–1 day, stability + speed + less code)
4. P1 per-page fan-out (1–2 days, removes the 255s ceiling)
5. S3 double-read consensus + R2 zoom re-read (reliability on hard pages)
6. R7 structured audit, S4 teacher exemplars, P3 caching
7. R3 band tiling, R5 lexicon guard, R6 fine-tune flywheel (long game)
