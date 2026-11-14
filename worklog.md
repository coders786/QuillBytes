
## #24 — THE TYPE QUESTION + THE ANSWERS NET (2026-11-14)

User mandate: "don't ask which doc to make — extract from their speech —
only ask if there is no mention of type of doc."

- THE TYPE QUESTION: the teacher's words are the ONLY source of the document
  category. Type named → LOCKED shelf, answered details prefilled (unchanged).
  Type NOT named → the card opens as the question itself: empty category, no
  Recommended badge, ZERO detail questions; every category's intake-applied
  question set rides the event so the pick opens the right form. The model's
  guessed category is STRIPPED (model branch + deterministic nets); a
  wrong-shelf guess swaps its fields for the server's defaults.
- /compose/templates now serves `question_sets` (server-owned, per category).
- THE ANSWERS NET (found live in E2E): the modal's submit is the teacher's
  order; when the lite model re-spoke the onboarding block instead of calling
  author_document, the deterministic net runs the author round on the composed
  request (picked design as base), strips the re-asked card, lands the
  document. Engine failure stays honest (never retried).
- MODAL LEAK FIX (found live in cross-chat E2E): a submitted flow reopens
  fresh — answers/step can no longer leak into another chat's modal.
- Prompt + gate message teach the empty-category protocol; the one-liner asks
  the type in the ask-first state.
- Tests 330 → 346. tsc clean. Deployed (dpl_FAN6BUuTEjPBUr9LgTT16DiUyyH9 →
  dpl_b9clk34tw…), E2E-verified on production: no-type flow lands "Application
  for Leave - Ahmed Raza"; explicit flow lands "Leave Application - Farah Bibi"
  (tomorrow's date + sick-son reason extracted, 3 details never re-asked);
  cross-chat reopen fresh at Question 1 of 6.

## #25 — THE VISIBLE RETRY + THE LIVE ANSWER (2026-11-15)

User mandate: "add a very curated and notified and better UI for re trying
when there is an odd status code returned but notify in the msg and outside
the website and every and each time the system recieved a code send a msg
and retry" + "the UI is breaking on mobile phone" + "create as quick as you
can" + "the UX anwering should be faster as possible."

- THE VISIBLE RETRY (supersedes the 2026-11-14 no-retry rule): every odd
  status code (429/5xx) and transport death is ANNOUNCED — in the stream
  AND outside the website (native notification + tab-title pulse) — then
  the same dispatch retries, bounded (3 attempts, 1s/2.5s). Hard truths
  (400/401/403/404/413/422) fail on the first hit. One contract
  (app/services/dispatch.py) wired into the agent loop, the author engine
  and the batch OCR provider; the error event carries the REAL upstream code.
- THE RETRY CARD: amber card per code — verbatim badge (429/503/NET),
  bilingual line, attempt dots; the exhausted ride turns rose with a
  thumb-reach Try Again. The cards dock ABOVE the composer in EVERY screen
  state (found live: they vanished when the optimistic bubble unmounted)
  and quiet into amber chips on the reply that healed.
- THE LIVE ANSWER ("answering should be faster as possible"): the chat
  model streams now — generate_content_stream, token events through a live
  pseudo-call scrubber, the draft bubble grows with a caret while the turn
  works. Production: words on screen ~1s on Flash-Lite (reply verdict 1.2s).
- MOBILE/junk fixes found in E2E: raw engine exceptions no longer leak into
  the error bubble (short [ClientError 400] tag on the wire; UI scrubs
  residue); 400/FAILED_PRECONDITION maps to a simple bilingual line.
- Tests 346 → 355 (test_visible_retry.py pins: announce-before-retry,
  heal-on-503, hard-truth fail-fast, upstream code on the wire, token
  events, visible author-engine retry). tsc clean.
- Deployed (dpl_4VBifw8NoLr6Arbjt7vd8jYHEdsy → sonar-docs.vercel.app),
  E2E-verified on production mobile 390×844: type-extraction flow lands the
  Worksheet carousel, the live draft bubble streams word-by-word mid-turn,
  Flash-Lite answers in ~1-3s; retry cards verified live locally (backend
  kill → NET/500 cards → exhausted rose card → Try Again heals on a fresh
  turn; region-block 400 renders the clean bilingual apology + 400 badge).
