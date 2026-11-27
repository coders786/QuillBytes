# Composer — Conversational Interrogation ("Interview Mode")

Feature: second composer mode that INTERROGATES the teacher before composing.
Shipped 2026-11-07 on top of the instant chat composer (ec2c99e).

## User mandate
"Start building the conversational with interrogation" — the Composer 2.0
intake-interview item: the engine asks one question at a time, tracks a
structured checklist, and composes once the essentials are known. The instant
mode (compose immediately, state assumptions) stays the default — untouched.

## Design

### Modes
- `instant` (default, original): first message composes immediately.
- `interview`: greeting IS the first question (static, zero model cost —
  asks class first, tells the teacher they may dump everything at once).
  Engine asks EXACTLY ONE question per turn, in order: class → subject →
  exam type → marks+time → question style+count → special requests.
  Escape hatches: "just make it" (رڳو ٺاهي ڏيو) → compose same turn with
  stated assumptions; HARD LIMIT 6 question turns → must compose.
  The moment a paper exists the interrogation ends — later turns use the
  standard refine prompt (addendum is only appended while
  mode==interview AND paper is None). Session mode is sticky.

### ===INTAKE_JSON=== contract (interview turns, after the reply)
{"class_or_grade","subject_name","exam_type","total_marks","duration",
 "question_style","question_count","topics": str|null, "ready": bool}
- Block is stripped from the teacher-visible reply (never leaks).
- Autoclose/trim salvage for truncated JSON; missing block tolerated.
- Server-side deterministic merge (`_merge_intake`): answered fields are
  never lost (null never erases), explicit corrections DO update, numeric
  answers stringified, unknown fields ignored, `ready` sticky-true.
- Composing a paper forces ready=True regardless of what the model reported.

### Backend
- `models/compose.py`: +`mode` (VARCHAR 20, default "instant"),
  +`intake_json` (JSON nullable). Additive migration in
  `database.py::ensure_schema_upgrades`.
- `schemas/compose.py`: ComposeSessionCreate.mode, ComposeSessionOut
  +mode +intake.
- `compose_engine.py`: `_INTERVIEW_ADDENDUM` (extends SYSTEM_PROMPT — all
  original mandates still apply), `INTERVIEW_GREETING`, `INTAKE_FIELDS`,
  `_extract_intake`, `_merge_intake`; `_call_model` gained a
  `system_instruction` param (default SYSTEM_PROMPT — old callers/tests
  unaffected); `run_compose_turn(paper, history, user_text, mode, intake)`
  returns +`intake`, meta carries mode. Retry path re-extracts intake.
- `api/compose.py`: MODES=("instant","interview"); create accepts mode
  (unknown → instant fallback, no 500), greeting per mode; message turns
  load mode+intake from the session, store the merged intake back.

### Frontend
- `lib/api.ts`: `ComposeIntake`, `ComposeMode` types;
  `createComposeSession(firstMessage?, mode?)`; session state +mode +intake.
- `/compose/page.tsx`: mode picker (⚡ Instant | 🗣 Interview segmented
  control, instant default with the original starter chips; interview shows
  an explainer + "Start the interview" CTA). Live intake checklist card
  while interviewing (mode==interview && !paper): 6 chips (ڪلاس، مضمون،
  قسم، مارڪ+وقت، انداز، تعداد) light up as answered, X/6 counter,
  tooltips with the captured value; hidden once the paper exists.
  Interview-aware loading text; header copy mentions both paths.

## Tests (backend/tests/test_compose.py — 23 total, 9 new)
Prompt addendum pins (one-question rule, escape hatches, INTAKE/PAPER
markers); `_extract_intake` (strip/autoclose/no-block); `_merge_intake`
(no-loss, sticky ready, numeric stringify, correction updates, noise
ignored); engine interview prompt selection + content carries checklist +
no leak into reply; interview ends when paper composed (next turn falls
back to refine prompt); instant mode untouched (no addendum, no intake
path); API: interview create = static greeting + zero model calls; default
create = instant; two-turn flow stores intake, round-trips checklist to
the model, merges without loss, paper + ready=true at the end; unknown
mode → instant fallback. Existing fake `_call_model` signatures gained the
`system_instruction` kwarg (defaulted — old fakes keep working).

## Verification
- pytest: 152 passed (was 142).
- bun build: compose/page.tsx + lib/api.ts clean.
- Local live run: key pool is region-blocked from the sandbox (all keys
  400 FAILED_PRECONDITION "User location is not supported") — engine calls
  can't run locally. REST contract verified via mocked tests; the real
  interrogation was exercised against production post-deploy.

## Explicitly NOT in this release
The rest of Composer 2.0 "Import & Fit": fit engine (content-never-cut),
OCR import mode, honorifics.py extraction. Open questions from that plan
(default paper size A4/Letter, name/roll box opt-in, overflow strategy,
import scope) remain unanswered by the user — do not build until answered.
