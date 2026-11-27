# DOCUMENT PROCESSING v2 — RESEARCH + PLAN (plan-only)

Status: PLAN ONLY (user mandate 2026-11-24: "rewrite a better document processing
algorithm from scratch. first gather information from web and plan only").
Implementation ships as #86+ in the order of §5 Phasing. Nothing here is claimed
as tested; probe results will be registered in TESTING.md as they happen live.

---

## 0. THE MANDATES (this turn, user's words)

1. **Rewrite the document processing algorithm from scratch** — research the web
   first, plan only this round.
2. **Give the paper engine (Flash-Lite) the latest web-search tools.**
3. **Give Gemini code-generation capabilities + instructions to VERIFY the
   paper before exporting.**
4. **Rewrite the reading prompts per language** — distinct system prompts and
   "articles" for Sindhi / Urdu / English covering how to read each HANDWRITTEN
   with the highest accuracy; Sindhi gets the deepest focus.
5. **The question interrogator must appear in general chat** — no bubble-click
   gating; make it free-form and rewrite the lite system prompt.

---

## 1. RESEARCH FINDINGS (web, fetched 2026-11-24)

### 1.1 Gemini API — live docs

Sources: ai.google.dev/gemini-api/docs/{google-search, code-execution, models,
thinking, document-processing}

- **Models (live list).** Gemini 4 family: `gemini-4-carbon` (strongest),
  `gemini-4-neon` (frontier, fast), `gemini-4-hydrogen` (efficient everyday +
  agentic — the docs' example model), `gemini-4-argon` (efficient frontier,
  faster and lower token spend than carbon). Gemini 3 family stable:
  `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite` ("our
  fastest, most cost-effective 3.5 model"), `gemini-3.1-flash-lite`.
  **Implication:** our extraction chain still heads with `gemini-3.7-flash`
  (gemini_provider.py:77-83) — a model the current docs page no longer lists.
  Chain refresh MUST be probe-gated (ListModels + ping probe), per the #85
  law: proven-on-the-wire only, ledgered in TESTING.md.
- **Grounding with Google Search.** `tools=[{"type": "google_search"}]`; the
  model plans and executes its own queries; the grounded response carries
  `google_search_call` (queries), `google_search_result`, and inline
  `url_citation` annotations (start/end index → source URL). Works with all
  languages. Precedent already in the app: book_source.py:167 wires
  `types.Tool(google_search=types.GoogleSearch())` — the paper engine simply
  never got it.
- **Code execution.** `tools=[{"type": "code_execution"}]`; Python-only
  sandbox; the model iterates on its own stdout/stderr. Sandbox libraries
  include: reportlab, fpdf, PyPDF2, python-docx, openpyxl, pandas, numpy,
  sympy, scikit-learn, PIL, jsonschema, matplotlib — i.e. a complete paper
  verification toolkit (marks arithmetic, schema validation, renumbering
  checks) is available INSIDE the model's own sandbox.
  App-known law (#83): code execution and responseSchema are mutually
  exclusive — our text-protocol `===JSON===` blocks already respect this.
- **Thinking.** Thought steps + summaries; thinking levels ride the same
  config the app already carries (low/medium machinery from #84).
- **Document understanding.** Native PDF input (up to 1000 pages),
  layout-preserving transcription, per-page/layer control — relevant as an
  export-side final proofread leg (send the rendered PDF bytes back).

### 1.2 Pagination / layout engineering

- **Paged.js** (github.com/pagedjs/pagedjs, README): the W3C paged-media
  polyfill architecture = **Chunker** (walks the DOM, detects overflow against
  the page area, emits a `breakToken`, continues on the next page) +
  **Polisher** (CSS transforms) + hooks (`layoutNode`, `onOverflow`,
  `onPageLayout`). This is the canonical browser-side deterministic
  pagination pattern: *measure → overflow → break → continue*.
- **ReportLab Platypus** (our current pdf_generator.py): flowables +
  KeepTogether + page templates — good bones, but it is ONE of THREE parallel
  renderers (see §2.1).
- **CSS fragmentation** (break-inside: avoid, multicol): paper_html.py already
  uses atomic questions + inline-start-first RTL multicol — but the paper HTML
  is FLOW HTML: the browser paginates only at print time, the screen shows one
  long sheet. Screen and PDF disagree page-by-page by construction.

### 1.3 Sindhi / Urdu scripts (Wikipedia: Sindhi language, Urdu alphabet)

- **Sindhi**: Perso-Arabic, RTL, ~38M speakers; the alphabet carries letters
  absent from Arabic/Urdu — the implosive and Sindhi-specific set
  ٻ ڀ ٽ ٿ ٺ ڄ ڃ ڇ ڌ ڏ ڊ ڍ ڳ ڱ ڻ, plus ڪ (U+06A9) and do-cashmi ھ.
  Handwritten school papers lean Naskh; letter identity is decided by
  **nuqta counting and position** (already the digitizer's law).
- **Urdu**: handwriting is **Nastaliq-dominant** — diagonal cascade, baseline
  drop, tall ligatures; traps: the two he forms, ye variants (ی / ے),
  retroflexes (ٹ ڈ ڑ), نون غنہ (ں), honorific ligatures (ﷺ, علیہ السلام).
- **Both**: RTL bidi + contextual joining; Eastern digits ۰-۹ on Sindhi/Urdu
  documents, Western on English. Any layout engine must carry per-script
  metrics: Nastaliq needs taller leading than Naskh; Naskh needs more than
  Latin.

---

## 2. ROOT-CAUSE DIAGNOSIS OF v1 (the algorithm we are replacing)

1. **Three parallel renderers, one document.** reportlab pdf_generator.py
   (flowables), paper_html.py (flow HTML, browser paginates at print), and the
   frontend React A4 renderers (ComposerPaper/DocumentPaper) — plus
   document_architect.py free-HTML artifacts. Each re-implements layout; drift
   between them IS the squeezed-page / inconsistent-page bug class (#85
   contained one symptom; the disease survives).
2. **The model writes layout.** document_architect outputs COMPLETE HTML+CSS
   per edit. An LLM cannot measure millimetres — every overflow/squeeze is
   discovered AFTER render by the vision loop, whack-a-mole forever.
3. **Verification is reactive, export is ungated.** The paper engine's code
   execution (#83) helps during composition, but there is NO pre-export
   verification pass (marks arithmetic, numbering, MCQ shape, answer leakage,
   language integrity). The vision loop catches visuals only, and the teacher
   can export regardless.
4. **Language quality asymmetry.** prompts/ holds sindhi_ocr_master v1→v4 +
   full + system (heavily iterated) but urdu_ocr_master_v1.md and
   english_ocr_master_v1.md are thin (~2KB each); the digitizer's inline
   compact protocol partially duplicates the masters. No per-language
   handwriting articles.
5. **The interrogator is a once-per-session event.** compose_agent.py:4864-4879:
   `clarify_shown` is appended ONLY if tool_events has no prior
   onboarding_shown / templates_shown / clarify_shown. After the first card of
   any kind, `<clarify>` from the model is silently dropped — and the
   frontend (page.tsx:3066-3094) renders the card only when it is anchored to
   the tail reply. In general chat the interrogator effectively never appears.

---

## 3. THE v2 ARCHITECTURE (the rewrite)

### 3.1 One canonical document model — the QuillDoc AST

- Pydantic: `QuillDoc { meta, header, sections[] }` → `Section { title,
  instruction, layout_hints }` → `Block` union:
  `QuestionBlock { no, stem, options[], marks, translation, or_group }`,
  `TableBlock`, `FigureBlock` (crop ref + aspect), `InstructionBlock`,
  `SignatureBlock`, `AnswerKeyBlock` (answer keys live OUTSIDE the print tree,
  exportable separately).
- Stable block IDs (question number + content hash) survive edits — the pin/
  edit ops target IDs, not text.
- **The model NEVER writes HTML/CSS again.** The paper engine writes/edits the
  AST (JSON) only. Layout is code. (Existing ExamPaperExtraction JSON maps 1:1
  into the AST — it is a superset; an adapter + round-trip tests make the
  migration non-breaking for stored papers.)

### 3.2 One layout engine — the TYPESETTER (deterministic paginator)

- Pure-python, measure-based pagination with Paged.js/Platypus semantics:
  - atomic units (question + options + marks never split); keep-with-next
    (instruction → first question; heading → content); widow/orphan ≥ 2 lines;
    minimum content per page; footer band reserved.
  - per-block direction (RTL/LTR), digit script (Eastern/Western), per-script
    font stack and line-height (Nastaliq > Naskh > Latin leading).
  - columns (auto: MCQ-heavy sections two-column, inline-start first for RTL).
- Output: a **LAID-OUT PAGE TREE** — `[Page { header, blocks with geometry,
  footer "صفحو X از Y" }]`. Deterministic: same AST in, same tree out.
- Thin renderers ALL consume the same page tree:
  1. React A4 preview = exact tree render;
  2. HTML export = same tree serialized;
  3. PDF = reportlab DRAWS the tree (it stops deciding layout).
- Non-paper artifacts (letters, certificates via document_architect) migrate
  to template-driven ASTs in a later phase — papers first.

### 3.3 The verification gate — code execution BEFORE export

- A dedicated verifier pass on the paper engine (Flash-Lite + code execution,
  per the one-brain law): the model receives the AST and MUST write+run
  Python (jsonschema / pandas / sympy / re) that checks:
  1. marks arithmetic (section sums = declared totals, total = Σ sections);
  2. numbering continuity + or-group integrity (either/or pairs complete);
  3. MCQ shape (≥2 options, no duplicate options, consistent count/section);
  4. answer leakage (paper_rules guards + model check on the print tree);
  5. language integrity (Sindhi blocks carry Sindhi-specific letters where
     expected; honorifics in proper Unicode, never transliteration);
  6. layout lint (overlong stems, option overflow risk, figure aspect).
- Verifier returns structured ISSUES; the engine auto-fixes ≤ 2 rounds;
  unresolved issues BLOCK export with an honest issue list. The status pill
  ("sheet check ho rahi hai") gets REAL states: verifying → issues found →
  fixed → ready (#85's watchdog already prevents the 20-minute hang).

### 3.4 Web search on the paper engine (Flash-Lite)

- Attach `Tool(google_search=...)` to compose turns that need facts (board
  patterns, syllabus topics, session titles). Citations from `url_citation`
  annotations surface as a "sources" chip in chat; printed into the paper
  only when the teacher asks.
- **Probe first (Phase A):** code_execution + google_search on the SAME call
  is not documented as supported/unsupported — extend the existing ping/engine
  probe to test tools combos per model. If the combo is rejected upstream:
  fallback = two-phase (grounded research pass on lite BEFORE the compose
  pass), keeping compose latency flat.
- TESTING.md entries (only after live probes): `websearch-compose`,
  `codeexec+websearch-combo`, each graduating into the chain on pass, removed
  on fail — per the ledger law.

### 3.5 Language masters v2 — per-language reading articles

Restructure into `prompts/lang/`:

- `skeleton.md` — the shared reading laws (verbatim law, nuqta discipline,
  layout decomposition, struck-text wrap, reading order) — extracted from the
  current masters, one source of truth.
- `sindhi.md` (v5, evolves from sindhi_ocr_master_v4 — THE deep focus):
  the full letter table with ductus notes, the implosive/Sindhi-specific set,
  ڪ/ك and ھ/ه traps, Eastern digits, school-hand Naskh habits, the
  count-and-position nuqta protocol, common school vocabulary anchors.
- `urdu.md` (v2 — today ~2KB): Nastaliq handwriting geometry (diagonal
  cascade, baseline drop), two he forms, ye variants, retroflexes, نون غنہ,
  honorific ligatures, frequency-ranked confusion pairs.
- `english.md` (v2): legibility traps (a/g, 1/l/I, 0/O), mixed print-cursive.
- `handwriting_protocol.md` — the shared multi-pass algorithm: pass 1 gross
  read → pass 2 nuqta/ductus audit per line → pass 3 reconcile + uncertainty
  matrix; zoom rules (media_resolution HIGH); confidence scoring.
- Router: page language detected (first-block heuristic + teacher-declared)
  → system prompt = skeleton + language article + handwriting protocol.
  The digitizer's inline compact protocol keeps the machine contract
  (===AUDIT=== / ===JSON=== unchanged) but references the same laws — dedupe.

### 3.6 The free-form interrogator + the lite prompt rewrite

- Backend: REMOVE the once-per-session gate (compose_agent.py:4865). A
  clarify card may ride ANY reply where the model tags `<clarify>`. Guards:
  one card per reply, dedupe consecutive identical question sets, sane per-
  session cap to avoid loops.
- FREE-FORM scope: in general chat (no paper intent) the lite brain may
  interrogate ANY ambiguous ask — "is photo se kya karna hai: solve, digitize,
  ya paper banana?" — not just the paper intake checklist.
- Lite system prompt rewrite (chat-mode contract): shorter, free-form
  interrogate law, understand-first Urdu/Roman-Urdu/Sindhi, two-lane thinking
  preserved (low default; medium only when real work rides — #84 law), honest
  tools, ===INTAKE_JSON=== emitted only when a document intent exists.
- Frontend: card anchored to any reply carrying it (dedupe + cap), answers
  post back as ONE message (existing mechanism, #46).

### 3.7 Engine chain refresh (probe-gated, not assumed)

- Candidates for the chain head: `gemini-3.8-flash`, `gemini-3.6-flash`
  (docs-stable), `gemini-4-argon` / `gemini-4-hydrogen` IF the key's project
  exposes them (probe decides). Chat loop stays `gemini-3.5-flash-lite`
  (docs-stable "fastest, most cost-effective"). `gemini-3.7-flash` heads out
  only after replacements PROVE healthier on the live probe.
- Health ordering stays automatic (existing law); every probe result →
  TESTING.md.

---

## 4. WHY THIS SHAPE (the bets, in one line each)

- AST-only model output kills the layout-by-LLM disease at the root: layout
  becomes deterministic code, the vision loop becomes a safety net instead of
  the layout engine.
- One page tree = preview, HTML, and PDF can never disagree again.
- Code-execution verification before export makes "verify" a real gate the
  teacher can trust, in the model's own sandbox (reportlab/pandas/sympy are
  already in it).
- Google Search grounding answers the "board pattern / syllabus" class of
  asks with citations instead of hallucination.
- Per-language handwriting articles concentrate accuracy where it is lost:
  nuqta (Sindhi), Nastaliq geometry (Urdu), letterform ambiguity (English).
- Free-form interrogator = Quill asks when unsure, always, not once a session.

---

## 5. PHASING (each phase independently shippable; ships as #86+)

- **A. Probe bench:** tools combos per model (google_search, code_execution,
  combo) + chain-refresh candidates → TESTING.md ledger.
- **B. Typesetter:** QuillDoc AST + deterministic paginator + React preview +
  reportlab-from-tree + adapter for stored papers. Papers only; old pipeline
  stays for non-paper artifacts. pytest: paginator unit tests (atomicity,
  orphan/widow, RTL, columns), AST round-trip.
- **C. Verification gate:** verifier pass, export gating, pill states.
- **D. Web search:** grounded compose turns + sources chip (combo probe
  respected).
- **E. Language masters:** skeleton + 3 articles + handwriting protocol +
  router + dedupe.
- **F. Free-form interrogator:** gate lift + lite prompt rewrite + frontend
  anchor extension.
- Every phase: pytest (561→570 baseline holds), tsc clean, agent-browser
  golden path (preview → verify → export) before the ship lands.

## 6. RISKS

- code_execution + google_search same-call compatibility unknown → probe
  first; two-phase fallback ready.
- AST migration vs stored papers → 1:1 superset adapter + round-trip tests
  before the switch; no data rewrite required.
- Browser preview fonts vs reportlab print fonts (Nastaliq vs Naskh metric
  drift) → the typesetter carries per-renderer metric tables and measures with
  the PRINTER's metrics.
- AST JSON slightly different shape than raw HTML → actually smaller than the
  full-HTML rewrites; MAX_OUTPUT_TOKENS cap unaffected.
