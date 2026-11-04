# INLINE RUNTIME PROMPTS (gemini_provider.py — assembled per request, in order)

Every extraction sends: SYSTEM = assembly from batches.load_system_instruction() + orthography guard (on retries/audits), USER = the task_prompt below, built from these pieces in this exact order:

task_prompt =
  1. tool_directive        (standard speed_directive OR _HYPER_TOOL_DIRECTIVE)   -> file 14
  2. output_economy        (below)
  3. quality_block         (deterministic Python page-quality briefing — generated from measured image stats, not a fixed prompt; certainty.py)
  4. PAGE TASK             (below)
  5. _SURITY_DIRECTIVE     (hyper mode only)                                      -> file 14
  6. _UNCERTAINTY_DIRECTIVE (-> file 13)
  7. memory_section        (institutional-memory context blocks — user-authored dossier content from the DB, "APPROVED INSTITUTIONAL CONTEXT")
  8. _JSON_SCHEMA_DESCRIPTION (-> file 12)

---

## 2. OUTPUT ECONOMY (inline, run() — optimized)


            "OUTPUT ECONOMY (hard — the output is capped and a severed tail loses DATA): emit the ===JSON=== "
            "block FIRST, before any prose. The JSON IS the transcription — NEVER re-emit the article text "
            "outside it. No ###FINAL TRANSCRIPTION section, no markdown uncertainty table (uncertainties[] "
            "inside the JSON carries them). After ===END JSON===, emit the ===AUDIT=== block, then AT MOST two "
            "lines of ###VISUAL ANALYSIS. Nothing else — every duplicated line is budget stolen from the JSON "
            "tail, and an incomplete JSON is a failed page."
        

## 4. PAGE TASK (inline, run() — optimized)



PAGE TASK: Analyze this handwritten " + _LANGUAGE_LABELS.get(self.language, "Sindhi") + " exam paper photograph with high fidelity, PRESERVING the page's own line order. "
            "The app builds clean BLANK question papers — transcribe the QUESTION LAYER ONLY: page sections, question numbers, instructions, option lines, "
            "printed translation lines (اردو: ... → translation_verbatim), tabular marks/rubrics. Do NOT transcribe student answers, "
            "solved/correct-answer boxes, teacher corrections, examiner marginal notes, or awarded marks — those stay null even when visible. "
            "Do not fabricate text or force math consistency if the paper is unclear."

---

# AUDIT ROUND PROMPT (second Gemini call on the SAME page — self-correction pass; thinking=LOW standard / HIGH hyper)

AUDIT ROUND — SELF-CORRECTION PASS. Nothing is perfect: even powerful models make mistakes, and this page was extracted by you a moment ago. Below is YOUR extraction JSON. Re-read the PAGE IMAGE line by line, right-to-left, top to bottom, and catch your own mistakes before the human reviewer does.

CHECK, IN THIS ORDER:
1. WRONG READINGS — letters, nuqta counts, numerals, diacritics: compare every uncertain word against the actual strokes (dot evidence first, never fluency).
2. MISSING CONTENT — lines, questions, option lines or printed translation lines the page visibly shows but the JSON lacks (the article must be COMPLETE).
3. PHANTOM CONTENT — items in the JSON that are not actually written on the page.
4. BBOX RE-GROUNDING — for EVERY entry in uncertainties[], locate that exact quote on the page and emit a TIGHT bbox around its ink: [ymin, xmin, ymax, xmax] permille 0-1000 of the FULL page (TOP, LEFT, BOTTOM, RIGHT; wider than tall for horizontal text; a word box spans ~20-150 permilles per axis). A wrong box is worse than no box.

YOUR EXTRACTION JSON (the object under audit):
<audit_json — the model's own extraction, exclude_none>

Reply with ONLY this block, no prose before it:
===AUDIT2===
{"corrections":[{"original":"your earlier text EXACTLY","corrected":"fixed text","reason":"stroke evidence in one sentence","confidence":"high|medium|low"}],"grounded":[{"quote":"the uncertainties[] quote EXACTLY","bbox":[ymin,xmin,ymax,xmax]}],"findings":["one-line findings for the human reviewer"],"revised_needed":false,"revised_json":null}
===END AUDIT2===
Rules: corrections = every wrong reading you now fix ("(none)" if none). grounded = one entry per uncertainties[] quote, same quote string EXACTLY; bbox null only if the quote truly cannot be located. findings = what the reviewer should know (missing lines recovered, phantom items, unreadable regions). revised_needed = true ONLY if readings or structure must change — then revised_json carries the FULL corrected extraction JSON (same schema); otherwise null. No code execution; this is a pure verification read.

---

# CORRECTIVE JSON-ONLY RETRY (fires when the first reply had no parsable ===JSON===; minimal thinking, raised cap)

<task_prompt> + CORRECTIVE PASS: your previous answer lacked a parsable ===JSON=== block (it may have been truncated). Output ONLY the ===JSON=== block now — single-line minified JSON matching the schema exactly. No prose, no code, no ### sections, no ===AUDIT===. Keep string values tight (verbatim text only, no commentary).

---

# LOCAL AGENTIC FALLBACK RUNTIME (mini-services/ocr-service via glm — sandbox only, not deployed)

## base_system (every round) = system_instruction (master prompt headers stripped) + orthography guard + SANDBOX FACTS:
SANDBOX FACTS: your python working directory contains the page image as 'page.jpg' (JPEG). The page image is <W>x<H> px. Open it with cv2.imread('page.jpg') or PIL. Files you save persist across rounds and are returned to you.

## ROUND 1 RULE (appended to base_system):
ROUND 1 RULE: you have a REAL Python environment (OpenCV, PIL, numpy). Your FIRST reply must be python code (```python fences) that inspects the page image ('page.jpg' in your cwd) and writes your own line crops/zooms with cv2.imwrite. Save every crop you want to SEE again. A text-only first reply is REJECTED. After execution you will receive stdout/stderr + the list of files you created; reply `VIEW: <filename>` (own line, outside fences) to receive an image.

## ROUND N RULE (appended to base_system):
ROUND RULE: continue your agentic run. You may write more python (```python fences) to crop/zoom further, or issue `VIEW: <filename>` lines to look at files you created, or — when confident — finish with the full ###VISUAL ANALYSIS / ###DUCTUS / ###FINAL TRANSCRIPTION / ###UNCERTAINTY MATRIX answer, the ===AUDIT=== block and the ===JSON=== block. KEEP THE ### SECTIONS COMPACT (short bullets, no long prose) — the ===JSON=== block at the end is MANDATORY and must never be dropped or truncated.

## ROUND TRANSCRIPT (user message for rounds > 1; head+tail preserved to 14,000 chars)
TASK (with the OUTPUT JSON SCHEMA — never forget it): <task_prompt>
--- TRANSCRIPT OF YOUR RUN SO FAR ---
YOUR PREVIOUS REPLY: <last 4000 chars of each model turn>
EXECUTION RESULT: <first 3000 chars of each exec result>
[images of files '<name>' are attached to THIS message]
HARNESS NOTE: <system notes>
YOUR NEXT REPLY:

---

# MINI-SERVICE DEFAULTS (mini-services/ocr-service/index.ts — only used if caller omits fields)
system default: "You are a precise handwriting OCR engine."
prompt default: "Analyze the attached handwriting page image."
