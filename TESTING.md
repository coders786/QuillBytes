# TESTING.md — only what was actually tested (ship #24, 2026-11-24)

## Verified green (#26 template door + HTML paper engine, 2026-11-26)
- `bunx tsc --noEmit -p tsconfig.json` — zero errors in `src/`; `bun run lint` — clean
- E2E Turn A (curl, real LLM): paper request WITHOUT template → `ask_template_selection` fires, `show_templates` clientAction returned, ZERO documents created (pipeline-enforced: create_document refuses `awaiting_teacher_choice` once the ask fired in the same turn)
- E2E Turn B (curl): chip pick `chosenTemplate=annual_exam` → paper created v1 as full HTML (`<!--sonarpaper-v1` marker, `sd-paper` div, bordered header table, 10 numbered questions, inline `____` blanks) — NO answer key, NO ruled writing lines (renderer has no answer fields at all)
- E2E Turn C (curl): conversational edit "sirf 5 sawal rakhein + title Class 6" → `edit_document` carried the FULL previous HTML, returned FULL edited HTML → v2, 5 questions, title updated, structure intact (2721 bytes), still no answers
- Answer-key refusal (curl): "answer key bana dein" → honest refusal in Roman Urdu, zero changes
- Web search research live: AgentEvent rows `web_search_research` on BOTH paper creations ("Model paper research web search se hui")
- Past context cache: brain loop carries last 12 conversation turns + current conversation's docs — the chip-pick turn (bare "ye wala bana dein") produced the correct paper from the cached request
- Renderer unit checks (bun): Sindhi spec → `dir="rtl"` + Sindhi header labels (شاگرد جو نالو / ڪل مارڪون) + "سوال" heading; `computeTotalMarks` exact ("25" as declared); mcq/class_test totals computed in code (`n × per`, sum); `sanitizePaperHtml` strips script/on*/iframe, keeps paper; `stripAnswerSections` removes Answer Key heading, keeps questions
- Mobile 390×844 (agent-browser): suggestion bubble tap → 4 template chips render (44px+ rows, emerald token panel) → "Annual Exam" chip tap → doc card lands → viewer opens HTML sheet: white `--card` bg lab(100 0 0), 1px token border, 720px centered, table collapse, questions live, `scrollWidth == 390`, zero console errors
- Desktop 1280×800 regression: footer bottom == viewport, zero dialogs, zero page errors; chips cleared after pick
- Fixed en route: PaperViewer null-doc guard regression (empty dialog overlay caught live in first snapshot, restored `if (!doc) return null`); templates.ts client/server split (SDK author moved to server-only agent-tools — client bundle was pulling `fs/promises` via the SDK import trace)


## Verified green (#25 sight pass, 2026-11-26)
- `bunx tsc --noEmit -p tsconfig.json` — zero errors in `src/` (examples/+skills/ sandbox scaffolding errors pre-existing, untouched)
- `bun run lint` — zero errors
- Mobile 390×844 computed-style proof (agent-browser eval):
  - `text-sm` 14→**16px** with 44–46px tap heights (Chat tab 44, Naya chip 46, suggestion 46)
  - `text-xs` 12→**14px** (doc-card meta, Kholein chips, timestamps)
  - `text-[11px]`→**13px** (footer strip 13px, wraps cleanly, no overflow)
  - `text-[15px]`→**17px** (hero subtitle)
  - reading surfaces explicitly `text-[17px] md:text-base`: chat reply bubbles, live transcript bubbles, PaperViewer A4 body
  - `--muted-foreground` compiled to `#5b5b5b` (caption contrast lift, live in served CSS)
  - Button primitive: default h-10, lg h-11 (44px), icon size-10; Input h-10; Switch 48×28 with 24px thumb
  - `document.scrollWidth == 390` on every screen — zero horizontal overflow, zero pinch-zoom needed
- Mobile golden path (agent-browser 390×844, real LLM): suggestion tap → real turn → reply bubble 17px + doc card 14px meta → viewer opens, A4 body 17px relaxed → Papers tab rows/chips legible → Golu Live panel: mic 64px, input 48px/16px, hands-free switch 48×28, upgrades rows 16px
- Desktop 1280×800 regression: stock scale untouched (buttons 14px, hero 15px, footer 11px), no overflow, zero console errors
- Root cause fixed at the cascade level: Tailwind v4 compiler DROPS user `@layer utilities` blocks (verified: block absent from served chunk) → sight layer shipped UNLAYERED `@media (max-width: 639.98px)`, which beats layered utilities per CSS cascade-layers rules — verified live in served CSS + computed styles

## Verified green (ship #24, 2026-11-24)
- `bunx tsc --noEmit` — zero errors in `src/`
- `bun run lint` — zero errors, zero warnings
- Prisma schema pushed (`Conversation`, `Message`, `Document`, `AgentEvent`)
- POST /api/chat (typed): created conversation + real exam paper "Class 7 Science - Photosynthesis Test" (Section A short questions with marks, Section B long questions, school header)
- POST /api/chat (edit turn, same conversation): agent read the paper, applied "Section B hata kar 3 fill-in-the-blanks add karo", document now v2 with the exact requested change
- POST /api/voice/speak: returns valid RIFF WAV (24 kHz), sentence-chunked
- POST /api/voice/transcribe: transcribed the TTS-generated WAV back to matching text (full TTS→ASR round trip)
- GET /api/agent/events: logs every tool execution (create/read/edit/open…)
- Browser E2E 390×844 (agent-browser):
  - header tabs + recent-chats strip + suggestion chips render
  - thread opens, exactly ONE doc card per created paper, v2 badge correct
  - paper viewer opens with full content + Print + Band buttons
  - Golu Live panel opens; mic without permission degrades gracefully ("Mic nahi khula" + guidance, text fallback intact)
  - typed live turn "poora app dekho…" fired look_around; reply counted 1 paper + 1 chat correctly (beyond-current-chat awareness)
  - "Is waqt ke actions" feed + persistent "Upgrades" timeline render with icons and timestamps
  - sticky footer: bottom == viewport bottom on 390×844 and 1280×800; body scrollHeight == viewport (no page overflow)
  - zero console errors after fixes
- Browser E2E 1280×800: same flows, layout scales (brand + tagline visible, Golu Live button with label)

## Not testable here (honest limits)
- Real microphone input (headless browser has no mic): WAV capture path proven by the WAV round trip; ASR accuracy on live speech untested
- Acoustic barge-in intentionally disabled (self-echo risk); tap-to-interrupt tested via code path only
- Gemini Live API: region-blocked from sandbox (400 "User location is not supported" on all 4 keys) — cannot be tested from here; engine endpoints are swappable for later
- Deploy (upload/deploy_vercel_v2.py) intentionally NOT run — user tests first
