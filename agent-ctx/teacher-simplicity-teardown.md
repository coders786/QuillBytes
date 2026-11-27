# Teacher Simplicity Teardown — killing the complexity I added

Status: PLANNED (not yet implemented)
Companion to: `chat-first-redesign-plan.md` (refines P1–P5; supersedes any UI element
that survives from the old composer/dashboard)
Trigger: user flagged that the flows shipped for teachers made the app complex to use.

The honest diagnosis: I shipped **architecture, not experience**. Mode pickers,
checklists, dropdowns and status copy are engineer-shaped objects. Teachers came for
"talk → photo → paper". Everything else is my complexity to remove.

---

## 1. Complexity inventory → verdict

| # | Element I added | Why it hurts teachers | Verdict |
|---|---|---|---|
| 1 | Mode picker: ⚡ Instant / 🗣 Interview | Forces a structural decision before first value. "Interview" is an engine mode, not a teacher concept. | **DELETE** — one mode (`chat`); the engine asks questions only when info is missing. "Instant" = interview with all answers pre-given — same path, no UI. |
| 2 | "Two ways to start…" explainer banner | A manual before first use. ChatGPT has no manual. | **DELETE** — one-line greeting only. |
| 3 | Interview checklist card (X/6 chips, emerald box) | Second channel tracking the same thing the AI is asking in chat. Teacher watches two progress displays. | **REPLACE** — 6 tiny monochrome dots inside the AI bubble (done = filled). Zero chrome, zero duplication. |
| 4 | STARTERS chips | Useful but currently also a mode-selection device. | **KEEP, SIMPLIFY** — max 3, plain teacher language, they only send a message: "Class 5 Sindhi paper" / "Make a paper from a photo" / "Marksheet from my register". |
| 5 | Dashboard form: template type / language / subject dropdowns | "Natural Layout Exam Paper (Sections, Q&A, Marks)" is jargon; 3 decisions before upload. All three are inferable. | **DELETE from teacher path** — template type becomes engine classification from the photo; language follows the teacher's words (one-line confirm); subject is extracted. |
| 6 | Batch-upload dashboard as the landing page | Two competing mental models on first paint (chat card vs upload form). | **DEMOTE** — moves to `/dashboard`, linked only from account tab → "Advanced tools". Photo upload in the main flow happens via the camera chip / paperclip in the prompt bar. |
| 7 | Health badge, "FastAPI on port 8000" errors | Infrastructure talk to teachers. | **DELETE from UI** — one friendly sentence + auto-retry. Health status lives in account tab only. |
| 8 | 503 with `[ResourceExhausted: …]` class names | Engineering forensics on a teacher's screen. | **SOFTEN** — "Taking a moment — trying again…" + silent auto-retry ×2; class detail stays in server logs / network tab. |
| 9 | 404 "instance rotated — your draft is gone" | A dead end that blames the teacher for our storage choice. | **KILL AT SOURCE** — durable DB (P2) removes the cause. Interim: auto-restart the chat with an apology and pre-filled first message, never a dead end. |
| 10 | Review-page tools: uncertainty layer, live OCR console, Google Docs panel | Debug/power tools in the teacher path. | **HIDE** — under account tab → Advanced tools. Teachers get inline preview + chat refinement instead. |
| 11 | Memory page as separate nav | Another destination to understand. | **MERGE** — becomes "What I remember" inside the account tab. |
| 12 | Language sniffing opacity | Paper language is decided invisibly; teacher finds out after. | **SURFACE GENTLY** — one line inside the AI's first paper reply: "I'll make it in Sindhi — say the word to switch." Never a dropdown. |
| 13 | 4 pages of navigation (/, /compose, /batches/[id]/review, /memory) | Wayfinding cost. | **COLLAPSE** — one surface `/` (sandbox rule). Everything else is behind the account tab. |

Net effect: teacher-visible decisions before first value go from **~7 (mode, template,
language, subject, page, form fields, upload mechanics)** to **0**.

---

## 2. The zero-decision teacher path (final)

1. Open → greeting line + 3 starter chips. Type anything (or tap a chip).
2. Free chat. Paper intent → AI asks for a photo → **camera chip** appears (or paperclip).
   No photo needed → AI asks the one missing question at a time (dots show what's left).
3. Photo captured (guidance HUD) → AI extracts everything → asks only what's missing,
   one question per turn.
4. Essentials complete → **preview renders inline, no click** + Download / Share row.
5. Teacher types refinements → preview updates. Done.

At no point does the teacher choose a mode, template, language, or page.

---

## 3. Complexity budget (regression rules)

1. **One-input rule** — in the main flow, ≤ 2 interactive elements visible at any
   moment: the prompt bar + at most one contextual affordance (camera chip OR action row).
2. **No new nouns** — UI copy may not introduce words the teacher didn't say first.
   Banned from teacher-facing copy: instant, interview, intake, instance, template,
   engine, batch, quota, schema.
3. **Zero config before value** — first useful response requires no setting chosen.
4. **Displacement rule** — any new UI element must replace an old one; net chrome
   count never rises.
5. **One-sentence states** — every system state (loading, error, retry) is ≤ 1 warm
   sentence, no technical detail.
6. **Progressive disclosure only outward** — power tools may be added behind the
   account tab; the main flow may only ever shrink.

---

## 4. Backend compatibility (no teacher-visible mode ever again)

- `mode` column stays for old sessions; API still accepts `instant`/`interview`
  (maps them onto the unified `chat` path) so nothing that shipped breaks.
- UI never sends a mode; `POST /compose` defaults to unified chat.
- Escalation logic (when to interview vs compose) moves fully into the engine
  (P3): compose immediately when essentials are present, ask exactly one question
  when not, offer camera when a photo would answer more than a question.
- Template classification (exam paper / marksheet / register) becomes an engine
  decision from the photo — the `template_type` field stays in the batch API for
  Advanced-tools users only.

---

## 5. Mapping into the existing phases

| Phase | Teardown items folded in |
|---|---|
| P1 (chat shell) | #1, #2, #3, #4, #6, #13 — mode picker/explainer/checklist deleted; dots; starters slim; dashboard demoted; single surface. |
| P2 (save+accounts) | #9 killed at source; #7, #11 — health in account tab; memory merged. |
| P3 (engine v2) | #5, #12 — dropdown decisions become inference; language surfaced in one line. |
| P4 (camera) | chip-only entry (never a permanent button). |
| P5 (preview/actions) | #10 — review tools hidden behind Advanced tools; #8 — softened errors + auto-retry wrapper. |

## 6. Acceptance test (how we know complexity is dead)

- [ ] New teacher session: 0 config choices before first AI response.
- [ ] Main flow screenshot at any step contains ≤ 2 interactive elements.
- [ ] Zero banned nouns in any teacher-visible string (automated grep in CI-able script).
- [ ] Golden path (say intent → photo → 4 questions → preview → download) completes
      with no navigation and no dead ends, including one injected 503 (auto-retry recovers).
- [ ] Old `instant`/`interview` sessions from production still load and continue.
