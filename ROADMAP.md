# QuillBytes — Product Roadmap: the Seven Asks

Planned: 2026-11-21 (Asia/Karachi) · in response to the seven-feature brief:
(1) persistent template builder & saved presets, (2) visual point-and-click
question editing, (3) batch multi-variant engine Set A/B/C + keys, (4)
question bank memory & duplicate prevention, (5) print-ready typography &
page-break control, (6) multi-teacher team accounts & approval flow, plus
the format copier and local board & curriculum presets.

This file is the contract. Every phase ships through the standing gates
(tsc --noEmit, pytest, deploy_vercel_v2.py, production curl verification)
and lands its own numbered worklog entry.

---

## 0. What already exists (do not rebuild)

| Domain | Where | State |
|---|---|---|
| Chat composer (one chat = one paper/letter) | `api/compose.py`, `compose_engine.py`, `compose_agent.py` | shipped |
| Word-surgery editor (select words -> tiny model call -> span swap; never a page regen) | `services/word_editor.py`, `POST /api/compose/edit-selection`, `SheetEditor.tsx` | shipped #67 |
| Structured field editing (per-question cards: text, options add/remove, marks, translation; header fields) | `SheetEditor.tsx`, `PATCH /api/compose/{id}/artifact` | shipped #67 |
| Version history (save = new version, origin "editor") | compose.py `select_version` / `artifact` | shipped |
| Built-in design / question-set templates | `services/templates_library.py` (2,233 lines), `GET /api/compose/templates` | shipped — built-ins only, NOT user-saved |
| Digitizer pipeline (photo -> pages -> OCR -> review -> approve -> PDF/JSON/CSV/HTML) | `api/batches.py`, `/batches` UI | shipped — OCR digitization, NOT paper generation |
| Institutions + users (roles admin/reviewer/viewer) | `models/institution.py`, `api/institutions.py` | tables + CRUD only — no login, no paper approval flow |
| Institutional memory (spelling / format rules) | `models/memory.py`, `memory_engine.py`, `/memory` UI | shipped — rule memory, NOT a question bank |
| Book radar (book PDF / YouTube / past papers + API-side cache) | `services/book_source.py`, `source_cache` model, `/source-cache/stats` | shipped #66 |
| Jobs + SSE (progress events, log, cancel) | `api/jobs.py` | shipped — reusable for batch runs |
| PDF pipelines | `pdf_generator.py` (reportlab, KeepTogether on section head + first block), `paper_html.py` (`break-inside: avoid` on `.question` / `.or-line`), `document_architect.py` | shipped; pagination rules partial |

## 1. Gap analysis — ask by ask

1. **Persistent visual template builder & saved presets — GAP.** Built-in
   library exists; nothing user-saved. New: `saved_templates` table on a
   durable store, CRUD API, gallery UI, one-tap "Use Saved Template".
2. **Visual point-and-click question editing — MOSTLY SHIPPED (#67).**
   Marks steppers, option add/remove, per-question cards, instant
   save->version->PDF all exist. Remaining: move a question from Section B
   to Section A (structure edit), swap MCQ options, replace a
   diagram/image slot.
3. **Batch multi-variant (Set A/B/C + marking key, one ZIP) — GAP.** The
   existing `batches` domain is the OCR digitizer — a different product on
   purpose. New: `variant_packs` + job-driven generator + ZIP delivery
   (name it Variant Pack to avoid the collision).
4. **Question bank memory & duplicate prevention — GAP.** Institutional
   memory is rule-based, not a question bank. New: `question_bank_items`
   + usage log + pre-compose duplicate guard card + searchable bank
   browser.
5. **Print-ready typography & page-break control — PARTIAL.** Questions
   already carry `break-inside: avoid`; section heads KeepTogether.
   Missing: page-by-page preview of the real PDF, atomicity audit incl.
   diagrams and sub-parts, margin + answer-space-lines controls,
   awkward-split warnings with a one-tap fix.
6. **Multi-teacher team accounts & approval — FOUNDATION ONLY.**
   institutions/users tables exist; no auth, no review states. New: email
   code login (no passwords for elders), roles teacher/hod/principal,
   paper review workflow with per-question comments and an approve gate.
7. **Format copier — GAP.** New behavior on the upload path: detect the
   format -> "Ye format save karein?" card -> saved as a template; and on
   photo-ask, a clarify card ("Photo ka format use karein ya saved
   template dikhayein?").
8. **Local board & curriculum presets — GAP** (zero mentions anywhere
   today). New: static blueprint library (Karachi Board, Aga Khan,
   Cambridge O-Level, FBISE) with marks distribution, choice rules
   ("Attempt any 5 of 8"), bilingual Urdu/English math layout; board
   selector chips; engine constraint injection + post-compose validation.

## 2. The durability decision (read first)

Compose sessions and digitizer batches are per-instance SQLite BY DESIGN —
they die on redeploy and the UI carries the honest 404 story. Templates,
the question bank, users and review threads must be PERMANENT ("next
month" is the whole point). `DATABASE_URL` is already a plain SQLAlchemy
URL and every model uses portable column types: the new durable domains
run on a managed Postgres (set `DATABASE_URL`; SQLite stays the local-dev
fallback). Compose/batch rows deliberately stay per-instance — that is a
product decision, not an accident. Phases P1, P4 and P7 depend on this
store existing before they ship.

P1 IMPLEMENTATION NOTE (#70): "managed Postgres" was not provisionable
from the machine (project-scoped Vercel token, no external signups), so the
durable store SHIPPED as GitStore — the main repo's `store-data` branch
carrying JSON scope documents through the Contents API with optimistic
locking. The law is satisfied (templates survive redeploys; prod-verified),
and the portable-types rule means a real DATABASE_URL upgrade later is
drop-in: the SQLite mirror becomes primary, GitStore becomes the backup
export. P4/P7 can ride the same layer.

## 3. Ship order (each phase = one deploy + one worklog entry)

```
P0  Prompt Diet & Paper Hygiene      (SHIPPED #69 — cheaper + cleaner turns now)
P1  Saved Templates + Format Copier   (SHIPPED #70 — asks 1+7; durable store LIVE)
P1.5 Lean Search + Memory + Elder Rail (SHIPPED #71 — the three lean asks)
P2  Board Blueprints                  (ask 8; pure data + validation, fast)
P3  Variant Packs                     (ask 3; reuses jobs SSE infra)
P4  Question Bank + Duplicate Guard   (ask 4; compose hooks)
P5  Editor structural moves           (ask 2 remainder; SheetEditor)
P6  Print-perfect pagination          (ask 5; pipeline + preview)
P7  Teams & Approval                  (ask 6; auth + workflow, largest)
```

### P0 — Prompt Diet & Paper Hygiene — SHIPPED (#69, 2026-11-21)
Two mandates landed in one release: (a) "discard brand names and signatures
from question papers" and (b) "reduce the tokens in the system prompt and
optimize it for more intelligence."
- THE DIET (measured, chars -> ~chars/4 tokens): AGENT_SYSTEM_PROMPT
  17,775 -> 9,425 (-47%, ~2,100 tokens saved on EVERY chat turn); author
  constitution 4,430 -> 3,307 (-25%); engine prompt 3,734 -> 3,097; the
  engine's two mode addenda now share ONE `_INTAKE_RULES` constitution
  instead of carrying two copies of the intake law. Every pinned test
  anchor survived. Prompt-caching-friendly: the system prompts stay
  byte-stable across turns (no volatile interpolation).
- ENGINEERING METHODS over prompt prose: the junk problem moved OUT of
  tokens INTO deterministic code — `sanitize_generated_paper()` in
  paper_rules.py runs after every engine turn (header brand + examiner
  remarks stripped, student-field/signature/blank lines removed from
  texts, junk rows dropped with honest marks adjustment); the render-time
  `is_answer_line` filter now also strips student fields and signatures
  from DIGITIZED paper exports; the compose schema no longer even teaches
  an institution field (junk cannot be emitted); prompts carry one
  compact CLEAN PAPER rule as the source-side backstop.
- The digitizer stays verbatim by mandate — extraction untouched; only
  composed papers get sanitized and only exports get filtered.

Rationale: P1 kills the biggest daily pain (re-explaining the format every
time) and lays the durable store every later phase needs. P2 is high-wow /
low-risk data work. P3 and P4 are the "school machine" features and share
the durable store. P5 completes the editor story with small surgical UI.
P6 is pipeline craft best done once the editor stops moving. P7 is
org-level and last — it changes identity, the riskiest surface, and
benefits from everything else being stable.

---

### P1 — Saved Templates & Format Copier — SHIPPED (#70, 2026-11-21)

> PREREQUISITE — RESOLVED WITH A DECISION: the sandbox could not provision
> managed Postgres (the Vercel token is project-scoped — storage APIs 403;
> Neon/Supabase need external signups). The durable truth therefore lives in
> GITHUB: JSON scope documents on the `store-data` branch of the main repo,
> written through the Contents API with optimistic locking (`services/
> git_store.py`), one doc per institution ("roster-in-one-doc" — the cloud
> identity plan's own pattern). SQLite stays the local mirror + dev/test
> mode; every response carries `durable` so the UI discloses exactly what
> was promised. Postgres remains the written v2 upgrade — all column types
> are portable, the mirror becomes primary the day a DATABASE_URL lands.

WHAT SHIPPED: `saved_templates` model + mirror sync (`template_store.py`);
`api/templates.py` router (save / list / edit / delete / `use` with counter
bumps / `detect`); `format_copier.py` — one flash-lite vision-or-text call
that copies the SAMPLE'S FORMAT (header band, sections, styling) into a
summary + a compact A4 html skeleton, with a rule-based fallback and honest
`engine`/`confidence` fields; frontend `TemplateGallery.tsx`, `/templates`
route, `SaveFormatCard.tsx` ("Ye format save karein?" [Save karein] [Nahi,
sirf abhi use karein] [Abhi nahi]) on BOTH paths — auto-fired after photo
turns in the composer and after digitizer approve; LegacyHeader "Saved
Templates" door; Use rides the #46 `user:` + `template_base_html` pipeline
so zero engine surgery was needed. Prod gate: save -> list -> use -> delete
came back `durable: true` at every step and the JSON landed on the branch.

- **DB (durable)** `saved_templates`: id, institution_id (idx), name,
  kind (paper | document), header_json (school name, logo url/b64 +
  placement, date line, exam-title format), fonts_json (pt sizes per
  role: title / section / question), sections_json (titles,
  instructions, marks distribution, question style), styling_json
  (margins, columns, answer-space lines), source (manual | copied),
  source_session_id, source_batch_id, use_count, last_used_at,
  created_at, updated_at.
- **API** new router `api/templates.py`: `POST /api/templates`,
  `GET /api/templates?kind=`, `PATCH /api/templates/{id}`,
  `DELETE /api/templates/{id}`, `POST /api/templates/{id}/use`
  (bumps counters, returns the template).
- **Copier behavior**: on digitizer extraction completion (and composer
  photo intake), a format-detector pass summarizes the uploaded sample
  into header/fonts/sections JSON -> chat card "Ye format save karein?"
  [Save karein] [Nahi, sirf abhi use karein] -> POST with
  `source="copied"`. On photo-ask in the composer: clarify card
  [Photo ka format use karein] [Saved template dikhayein] (gallery
  inline).
- **Frontend**: `TemplateGallery.tsx` (grid, big elder-clear cards, use /
  delete), `/templates` dashboard route, `SaveFormatCard.tsx`, photo
  clarify card extension, composer "Template" door opens the gallery.
- **Gates**: pytest `test_templates.py` (CRUD + copier detection), tsc,
  deploy, prod curl save->list->use round trip.

### P2 — Board Blueprints

- **Data** `backend/app/data/board_blueprints.py` (typed dicts, versioned
  with code): Karachi Board (Class 9-12, Science/Commerce groups,
  section-wise marks MCQ ~20% / short ~40% / long ~40%, per-section
  choice rules), Aga Khan (outcome-based, mixed format), Cambridge
  O-Level (Paper 1/2 component patterns), FBISE (MCQ + short + long
  grid, attempt-any-N rules). Each blueprint: `{id, board, region,
  classes[], subjects[], sections[], marks_total, choice_rules[],
  bilingual_math: bool, notes_roman_urdu}`.
- **API** `GET /api/compose/boards` (list). Blueprint selection rides
  `intake_json.board_id` — no new column.
- **Engine**: compose engine reads board_id -> injects blueprint
  constraints into the architect prompt; `validator.py` post-pass: marks
  sum == blueprint total, per-section distribution within tolerance,
  choice sections generate N candidates with the "Attempt any X of Y"
  header, `bilingual_math` -> Urdu terms column via the paper_html
  two-column layout.
- **Frontend**: board chips row in the composer (one-tap "Class 10
  Physics — Karachi Board Pattern"), blueprint badge on the paper card.
- **Gates**: pytest validator tests (marks math + choice rules), tsc,
  deploy, prod compose with a board_id returns a blueprint-conformant
  paper.

### P3 — Variant Packs (Set A / B / C + Marking Key)

- **DB** `variant_packs`: id, session_id (idx), institution_id,
  pool_json (frozen question pool with stable ids), variants_json
  (per-set ordered question-id lists + seed), key_json (marking key /
  rubric aligned to pool ids), zip_file_id (compose_files row), status,
  created_at.
- **API** `POST /api/compose/{session_id}/variant-pack` `{sets: 3}` ->
  job_id (stages: pool -> A -> B -> C -> key -> zip, progress via the
  existing jobs SSE); `GET` latest pack; ZIP download through the
  existing `/api/compose/files/{file_id}` path.
- **Engine** `variant_service.py`: freeze pool from paper_json;
  deterministic seeded shuffle (uuid5(seed) ordering, numbering re-flowed
  per set, choice-rule or-markers preserved); the teacher key is
  generated ONCE for the pool (answers + marks rubric + marking notes) —
  alignment with every set is guaranteed by construction. Cost stays near
  single-paper: the shuffle is code, not model calls.
- **Frontend**: `VariantPackCard` in chat once a paper exists ("3 Sets +
  Answer Key — ek ZIP"), job progress chips, done card with a big
  labeled ZIP download.
- **Gates**: pytest (shuffle determinism, key alignment, zip contents =
  4 PDFs), tsc, deploy, prod pack on a live session.

### P4 — Question Bank & Duplicate Guard

- **DB (durable)** `question_bank_items`: id, institution_id (idx),
  class_level, subject, chapter, topic, difficulty (easy|medium|hard),
  kind (mcq|short|long|fill), text, text_norm, text_hash (idx),
  options_json, answer, marks, source_session_id, used_count,
  last_used_at, created_at. `question_usages`: id, bank_item_id (idx),
  session_id, doc_kind, used_at.
- **Services** `bank_indexer.py`: post-compose hook (also on artifact
  save) extracts questions from paper_json -> normalizes
  (whitespace/quote-fold) -> hash -> upsert; `dup_check(items)` returns
  hits with last-used session/date + near-dupes (token Jaccard >= 0.8).
- **API** `GET /api/bank` (search: q, class, subject, chapter,
  difficulty, kind, paginated), `PATCH /api/bank/{id}`, `DELETE`,
  `POST /api/compose/{id}/dup-check` (explicit re-run).
- **Compose hook**: after a draft is composed, bank lookup per question —
  hit -> chat card "Ye sawal pichle [date] ke quiz mein aya tha" [Rakhain]
  [Badal dein]; Badal dein triggers a SCOPED regen of that one question
  only (same law as word surgery: never the page).
- **Frontend**: `DuplicateGuardCard`; bank browser (filters + list +
  usage badge "3 dafa use ho chuka" + one-tap reuse into the current
  session topics).
- **Gates**: pytest indexer + dup-check, tsc, deploy, prod: compose twice
  on the same topic -> the guard card fires.

### P5 — Editor Structural Moves (completes ask 2)

- `SheetEditor.tsx`: per-question card gains a Section dropdown +
  [Upar][Neeche] move buttons (elder-first; drag is an optional
  enhancement), MCQ option swap arrows, diagram/image slot replace
  (rides the existing image_processing path) or delete.
- Backend: `PATCH /api/compose/{id}/artifact` already accepts the full
  paper clone — only additions: cross-section marks-distribution warning
  in validation, and a diagram field in ExamPaperExtraction if absent.
- Instant re-render stays free: save -> version -> download already
  gives the clean PDF.
- **Gates**: tsc, pytest artifact validation, deploy, prod round trip.

### P6 — Print-Perfect Pagination

- `paper_html.py`: answer-space-lines knob (`.answer-lines n` -> ruled
  blanks), margins as CSS variables, sub-part + diagram grouping inside
  the atomic `.question` block.
- **New** `services/pagination_audit.py`: after PDF render, walk pages
  (pypdf text + layout) -> report awkward splits (question head on page
  N, sub-part on N+1; orphaned diagram) -> warnings array on the paper
  card.
- **Frontend**: page-by-page preview strip in PaperSheet (thumbnails of
  the real PDF via the existing `a4Raster.ts` path), warning chips with
  a one-tap "Theek karein" (shrink spacing / push block to next page
  via break-before), margin + answer-lines controls in the SheetEditor
  styling section.
- **Gates**: pytest audit unit tests, tsc, deploy, prod: preview strip
  renders; a forced-split case resolves with one tap.

### P7 — Teams & Approval Flow

- **Auth**: `POST /api/auth/request-code` {email} -> 6-digit code
  (hashed row, 10-minute TTL), `POST /api/auth/verify` -> signed token
  (HMAC, 30 days); frontend stores it and sends `X-User-Token`.
  Institution binding: first verified user of an institution becomes its
  admin (principal); invites by email with a role picker. Roles become
  teacher | hod | principal (admin maps to principal).
- **DB (durable)** `paper_reviews`: id, session_id (idx),
  institution_id, requested_by, status (draft|in_review|
  changes_requested|approved), reviewer_id, note, decided_at,
  created_at, updated_at. `review_comments`: id, review_id (idx),
  question_ref (nullable, e.g. "Q4b"), author_id, body, resolved,
  created_at.
- **API** `POST /api/compose/{id}/submit-review`,
  `POST /api/compose/{id}/review` {decision, note},
  `GET/POST /api/compose/{id}/comments`, `PATCH .../comments/{cid}`
  (resolve). Download/print gate: when the institution sets
  `review_required`, an unapproved paper shows "Principal approval ka
  intezaar" instead of the print door.
- **Frontend**: `/team` route (users, roles, invites, review_required
  toggle); review banner on PaperSheet (state chip + approve /
  request-changes for hod/principal); comment pins on question cards;
  the teacher sees reviewer notes inline.
- **Gates**: pytest auth + review state machine, tsc, deploy, prod:
  request-code -> verify -> submit -> approve round trip.

## 4. Risks

- **Durable store**: a managed Postgres must be provisioned before P1
  ships (DATABASE_URL). Local dev keeps SQLite. All new models use
  portable types from day one.
- **ZIP on serverless**: compose_files already stores b64 in DB — the
  pack rides the same path; no streaming endpoint needed.
- **Format copier detection quality**: bounded by OCR accuracy; the save
  card always shows exactly what was detected so the teacher corrects
  before saving — never a silent wrong template.
- **Variant pack cost**: one pool, one key generation, deterministic
  code shuffle — near single-paper cost, not 3x.
- **Editor + pagination churn**: both touch SheetEditor / PaperSheet;
  P5 lands before P6 to avoid merge churn.
- **Name collision**: the new multi-variant feature is "Variant Pack",
  never "batch" — batches is the digitizer.

## 5. Phase ledger (effort / impact / dependency)

| Phase | Effort | Impact | Depends on |
|---|---|---|---|
| P0 diet+hygiene | S | High (every turn) | none — SHIPPED #69 |
| P1 templates+copier | M | High (daily pain) | durable store — SHIPPED #70 (GitStore) |
| P2 board blueprints | S | High (zero-setup wow) | none |
| P3 variant packs | M | High (bulk value) | none (jobs SSE exists) |
| P4 bank + dup guard | M | High (trust) | durable store |
| P5 editor moves | S | Medium | none (#67 base) |
| P6 pagination | M | Medium | P5 landed first |
| P7 teams + approval | L | Medium-High (orgs) | durable store + all stable |

## 6. Ledger

This document is worklog #68 (the planning ship). P1..P7 each land their
own numbered worklog entry as they ship, in the order above.
P1 shipped as #70 (2026-11-21) with the GitStore decision recorded above.

---

## 7. The lean-and-memory asks (#71, 2026-11-21) — SHIPPED

Three new asks, shipped as one entry because they share one goal: the app
gets cheaper to run and simpler to trust.

1. **Lean web search for PDFs & YouTube (replacing the 5-year store).**
   On-demand, per topic: `services/topic_radar.py` + `GET
   /api/compose/topic-radar?topic=&class_level=&subject=` — two parallel
   timeout-capped web probes (worksheets + explainers), URL-shape
   classified, cached in the #66 `source_cache` (kind "topic", TTL'd,
   hit-counted). THE ZERO-BLOAT LAW, structural: metadata only (title +
   url + one-line excerpt) — no downloads, no page text (`content_text` /
   `format_notes` stay None by construction), no multi-year paper archive.
   The product stores topic tags, generated papers and reusable templates;
   nothing else. In the workflow: the composer's ReferenceCard fires once
   per session+topic after a paper lands (intake topics -> subject), big
   one-tap doors — [Video dekhein] / [Worksheet kholein].
2. **Inter-chat memory (no "lost in chat history").** `models/
   teacher_memory.py` + `services/teacher_memory.py` + `api/
   teacher_memory.py`: ONE Teacher Context per institution — class level,
   subjects (most-used first), school + teacher name, exam defaults,
   recent topics, last template, last papers (capped). Learned by RULES
   from what every turn already produced (intake / artifact / template
   pick) — ZERO model calls. Three layers per the durability law:
   GitStore scope doc (durable truth, survives redeploys) -> SQLite mirror
   (per-turn ~0ms) -> in-process memo (one durable read per 5 min). The
   compact digest rides EVERY agent turn's CONTENTS (never the system
   prompt — the #69 byte-stable law; empty profile = zero tokens), so
   "make another test like last time" resolves in a brand-new chat. API:
   GET / PUT (manual pins) / DELETE (forget all) on /api/teacher-memory.
   Honest surfacing: the MemoryStrip above the composer ("Golu yaad
   rakhta hai: Class 9 · Physics · City School") — sparse memory renders
   nothing.
3. **Elder-friendly chat sidebar.** SessionSidebar rebuilt to the three
   flat sections: (1) NEW PAPER — one 56px primary button, "Naya Question
   Paper"; (2) HAAL KE PAPERS — 60px rows, 16px titles, crisp borders,
   big 48px search inside the section, and ALWAYS-VISIBLE labeled
   controls per row: [Kholein] [Copy] [Hataein two-tap] — no kebab menus,
   no hover-only anything (inline rename removed by the same mandate;
   titles stay auto/server-derived); (3) SAVED FORMAT & HELP — one-tap
   doors to the #70 saved formats + the new HelpSheet (a four-step
   plain-language Roman Urdu guide, opens from the middle per the #65
   law). [Copy] = one-tap "make another like last time": the old chat's
   paper/document/intake/transcript rides the create call's restore path
   into a brand-new chat — and the Teacher Context comes with it.

THE VOICE LINE, DECIDED: the brief's lean-flow sketch says "Speak via
Gemini 3.5 Live Transcribe" — the mic subsystem was removed COMPLETELY in
#64 on the user's explicit order ("it's fucking not working still so
remove the mic thing completely"). Voice stays retired; the three
numbered asks are this entry's contract. If the teacher wants speak-back,
it is a fresh numbered order — not a silent rebuild.

Ledger row: P1.5 | effort M | impact High (every chat opens faster, costs
less, remembers) | depends on: the #66 search machinery + the #70 durable
layer (both live). P2 board blueprints remain next in the ship order.
