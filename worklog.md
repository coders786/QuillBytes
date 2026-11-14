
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
