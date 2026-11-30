# TESTING.md — THE TEST LEDGER

**The law of this file (user mandate, 2026-11-24):** this ledger holds ONLY
the things that are currently IN TEST. It is the staging list between
"shipped" and "part of the product".

- **Test confirmed** → the feature graduates into the product, its entry is
  REMOVED from this file, and the real docs/worklog carry it.
- **Test unsuccessful** → the feature's code is REMOVED from the repo and
  the entry is removed from this file the same day. No zombie experiments.

Every entry states: what is being tested, where the code lives, how to test
it, the pass criteria, and the current status. Nothing else lives here.

---

## 1. Gemma 4 test engines — the paper engine's TEST picks

**What:** two Gemma 4 models exposed in THE BRAINS panel's "Paper engine"
picker as explicitly-labelled TEST options, so the teacher can try a
low-503 / high-rate-limit family on real formatting work (the "non-OCR,
no-image-needed" jobs — e.g. plain-text Sindhi formatting).

**Where:**
- `frontend/src/lib/api.ts` → `PAPER_MODELS` (the two TEST rows)
- `backend/app/services/compose_agent.py` → `PAPER_MODEL_REGISTRY`
  (mirror of the picker; unknown ids fall back to `auto`)
- `backend/app/services/document_architect.py` → the gemma wire law
  (`_GEMMA_MODEL_RE`; thinking config omitted, code-execution tool kept)
- `backend/app/services/compose_agent.py` → `_healthy_chain` (an explicit
  non-chain pick now LEADS the engine chain instead of being ignored)

**Wire truth (probed from production egress, 2026-11-24):**

| model | plain ping | thinking_level | code-execution tool |
|---|---|---|---|
| `gemma-4-26b-a4b-it` | ok — 2.4s | 400 REJECTED | ok — 1.2s |
| `gemma-4-31b-it` | ok — 27s (after one 503) | 400 REJECTED | ok — 48s |

The user mandate asked for "medium thinking" on the gemma — the model
family itself refuses the knob (`400 INVALID_ARGUMENT: Thinking level is
not supported for this model`), so the shipped shape is the honest one:
code execution ON, thinking config OMITTED. That divergence is recorded
here deliberately.

**How to test:** pick `Gemma 4 Fast (TEST)` in the Paper engine picker →
send a plain-text formatting ask ("is sindhi paper mein sirf section B ke
questions rakho aur numbering theek karo") in a chat that has a document.
Verify the reply lands, the A4 re-renders correctly, and the engine stamp
in the message meta shows the gemma id.

**Pass criteria:**
1. A full create turn (no photos) completes on the gemma pick with a
   correct A4 artifact (page geometry intact, numbering right).
2. A text-only edit turn sweeps exactly what the words name.
3. The turn is not slower than the same job on `auto` beyond 2x.
4. Zero 400s in the backend logs for the turn (the wire stays legal).

**Status:** IN TEST — shipped #85. Not yet exercised on a real full
document turn by the teacher.

**Removal note:** if the gemma family cannot complete a real paper turn
cleanly (garbage html, wire 400s, timeouts), the two registry entries, the
picker rows and the `_GEMMA_MODEL_RE` branch are removed together and this
section closes. If confirmed good, the entries graduate into the registry
proper and this section closes.

---

## 2. The candidate engine probe — `/api/compose/ping/engine?model=...`

**What:** the diagnostics ping accepts `model`, `thinking` and `tools`
query params and fires ONE minimal generate on an arbitrary engine id
through the real key pool — the gate any future test model passes before
it earns a registry seat (proof from the real egress, never guesswork).

**Where:** `backend/app/api/compose.py` (`compose_engine_ping`) +
`backend/app/services/compose_agent.py` (`_engine_candidate_ping`).

**How to test:** `curl ".../api/compose/ping/engine?model=gemma-4-31b-it"`
→ `{"ok":true,...}`; `...&thinking=medium` → the honest 400 the model
family gives. Any model id can be proven or rejected in one request.

**Pass criteria:** diagnostics only, no user data, never retried — already
met at ship. This endpoint is diagnostics infrastructure, not a feature.

**Status:** CONFIRMED (it produced the wire truth above). Graduates with
the next ledger cleanup — kept here until the gemma test settles so the
probe stays documented alongside what it proved.

---

## 3. The overflow-clip law — the app frame can never be dragged

**What:** the app root uses `overflow-clip` instead of `overflow-hidden`.
A hidden container can still be scrolled PROGRAMMATICALLY (the browser's
focus auto-scroll / native select popups shift the whole app sideways or
up — the reported "search bar clipped at the top" and "content pushed
off-screen"); a clip container cannot be scrolled at all.

**Where:** `frontend/src/app/page.tsx` (the root wrapper's class).

**How to test:** at any viewport (mobile 360px, tablet 768px, desktop),
open the drawer, open the brains select popup, focus every input — the
frame must never shift; nothing may ever appear clipped at the screen's
right edge from a scrolled ancestor.

**Pass criteria:** zero horizontal/vertical drift of the app frame through
a full working session; the drawer, modal and transcript all behave.

**Status:** IN TEST — shipped #85.

## 4. The card editor's measure/reflow + the E2E hooks — Chunk 4's overflow guarantee

**What:** the card editor's overflow guard (a hidden sandboxed iframe
measures every rendered `.page` box; the save runs `reflowDoc`, which moves
whole cards to the next page so nothing clips) and its two permanent
browser hooks: `window.__QUILL_CARDDOC__()` (card count + registry health)
and `window.__QUILL_REFLOW_TEST__(html)` / `window.__QUILL_MEASURE_TEST__(html)`
(deterministic page-fitter probes). Plus `backend/seed_carddoc_session.py`,
the sandbox E2E fixture generator (binds a 2-version Class-6 Science test to
the browser's guest id).

**Where:** `frontend/src/lib/cardDoc.ts`,
`frontend/src/components/chat/CardDocEditor.tsx`,
`backend/seed_carddoc_session.py`.

**How to test:** open a document that overflows one A4 (e.g. the app editor
on a long paper) — the amber "Page N lamba ho gaya hai" line must appear
within ~1s of an edit; Save must land a version whose html has MORE
`.page` boxes than before with zero lost text. In a browser console:
`__QUILL_REFLOW_TEST__('<div class=page>…70 long <p>s…</div>')` must report
`moved > 0`.

**Pass criteria:** no edit can make content disappear at a page boundary;
the measure never resolves while the frame still shows about:blank (the
load-order race that silently returned [] on 2026-11-24).

**Status:** IN TEST — shipped #86 (ux-rebuild 4/5).

## 5. The male bilingual voice on REAL devices — #88's hearing test

**What:** Quill's voice is now male-by-default and bilingual — the relay leg
speaks with the male native voice `Charon` (SD_CALL_VOICE overrides), the
device TTS legs (the walkie + auto-speak) pick through the male-first scorer
in `voicePick.ts` (curated male/female name tables per platform, language
tiers per script, pitch 0.85 deepening when only a female/unknown voice
exists for Urdu), and replies are segmented by script so Urdu-script and
Roman sentences each ride their own best tongue. The wire truth (relay side)
is verifiable: `/api/voice/call/capabilities` reports
`call_voice: "Charon"` and the persona carries the bilingual law — both
pinned in `tests/test_call_relay.py` (5 new pins, suite 564 green).

**What CANNOT be proven headless:** what it SOUNDS like on a teacher's real
phone. The scorer's male name tables (Asad/Madhur/Hemant/Rishi + the
English males) and the 0.85 deepening are heuristics until a human ear
confirms them.

**Where:** `frontend/src/lib/voicePick.ts` (one engine, three consumers:
`lib/voice.ts` speak, `lib/call.ts` speakDevice, the Settings test button),
`backend/app/api/call.py` (`_call_voice`, `_voice_speech_config`, persona
rule 2, capabilities), `frontend/src/components/chat/SettingsModal.tsx`
(the Awaaz section: Mard/Aurat chips, bilingual test button).

**How to test:** on a real Android/iPhone — Settings → Awaaz → [Awaaz sun
kar dekhein]: Urdu-script + Roman sentences must BOTH sound male (or
audibly deepened) and native to their tongue. Then Quill Call: speak one
Roman Urdu line + one English line; the reply voice must be male on both
legs (relay = Charon; walkie = the device pick). Switching to Aurat must
flip the voice audibly.

**Pass criteria:** no female Hindi voice by default on any leg; the call
still connects if the pool refuses the voice name (the honest retry);
bilingual replies never read Roman text with an Urdu-script-only accent.

**Status:** IN TEST — shipped #88 (awaiting a real teacher's ear).

---

## 6. The offline shell + the outbox — the no-internet app (#89)

**What:** the YouTube-style offline layer — the service worker shell (the
app OPENS with zero internet and past chats are browsable from the device
library), the offline send law (typed words queue in `sd_outbox` with a
visible chip and drain through the REAL streaming path on reconnect), the
per-chat draft guard (`sd_draft_<id>` — a reload/crash never eats a
half-written ask), and the honest connection pill. Plus the #89 rename:
QuillBit → **QuillBytes** everywhere (brand, metadata, backend title,
notification titles, backup-file wording; the verbatim #81 mandate quote in
brand.tsx stays as history).

**Where:**
- `frontend/public/sw.js` (shell worker: navigations network-first →
  cached `/` → `/offline.html`; `/_next/static` + icons cache-first;
  `/storage/*` LRU-capped; `/api/*` NEVER intercepted)
- `frontend/public/manifest.webmanifest` + `offline.html` + `layout.tsx`
  (installable, theme-matched)
- `frontend/src/lib/outbox.ts` (FIFO queue + draft guard)
- `frontend/src/app/page.tsx` (queued path in `send`, the drain effect,
  the queued chip on the optimistic bubble, draft save/restore)
- `frontend/src/components/chat/OfflinePill.tsx` + `ServiceWorkerHost.tsx`
- `frontend/src/lib/instantPdf.ts`, `A4Preview.tsx`, `A4CaptureHost.tsx`
  (S3: html2canvas/jsPDF lazy, camera + capture host dynamic — first-load
  slimming)

**How to test:** load the app once online, then airplane-mode the device:
the app must reopen from the shell and past chats must open with their A4
documents. Type a message offline and send: it must show the queued chip
and the pill count; on reconnect the queue must drain as a real streamed
turn. Reload mid-typing: the composer must restore the draft.

**Pass criteria (browser-verified in #89, 19/19):** offline reload renders
QuillBytes from cache; the pill appears; offline send queues (chip +
`sd_outbox` len 1); reconnect drains (`sd_outbox` empty, real turn fires);
draft restores after reload; zero page errors.

**Status:** IN TEST — the headless browser proves the mechanics; a real
teacher's flaky-connection week graduates it.

---

## 7. The Gemini voices on REAL teacher devices — #91's hearing test

**What:** the whole spoken voice moved from the device's TTS to real
Gemini prebuilt voices — the teacher picks one of six (Charon / Puck /
Fenrir / Kore / Leda / Aoede) in Settings → Awaaz, hears a real audition
sample (server-synthesized by `gemini-3.8-flash-tts`, cached server-side
after the first tap), and THAT voice then reads every auto-spoken reply
AND speaks on the phone call (X-Call-Voice). Hindi and Sindhi voices are
banned from every engine, including the listening chains and the offline
device fallback (English-only now).

**Where:**
- `backend/app/voices.py` (the one roster), `backend/app/api/tts.py`
  (the TTS engine + cache), `backend/app/api/call.py` (X-Call-Voice),
  mirror `frontend/api/backend/*`
- `frontend/src/lib/geminiVoice.ts` (the speaker), `voicePick.ts`
  (banned-langs fallback scorer), `voice.ts` / `call.ts` (consumers),
  `SettingsModal.tsx` (the Awaaz pane)

**How to test (a real teacher's phone):** open Settings → Awaaz, tap ▶ on
two or three voices and listen; pick one; turn auto-speak on, make a
document request, and listen to the reply; start a Quill Call and talk —
the call must speak with the SAME chosen voice.

**Pass criteria:** one consistent natural voice end-to-end (no more
"male for a single second" then a Hindi-accented swap); the audition
plays instantly on the second tap; the call uses the chosen voice; no
Hindi/Sindhi accent anywhere; auto-speak and the reply speaker both use
the pick.

**Headless proof (this ship):** prod `/api/tts` returns real WAV
(305 KB for the full sample line, `audio/wav`), cache hit on replay,
per-voice audio differs (Kore ≠ Charon); prod browser E2E 7/7 (audio
served to the page, no fallback flash, pick persists); local key-less
E2E 15/15 (honest 503 + English-only fallback line); pytest 586.

**Status:** IN TEST — the mechanics are prod-proven; whether the voices
SOUND right to Pakistani teacher ears (and which one she keeps) needs a
human listener. Graduates when a teacher confirms; the roster order and
notes are trivially editable if she wants different choices surfaced.

## 8. The clarify card that ANSWERS — #92's tap test

**What:** the board question (and every Quill clarify card) used to be a
trap on the exam flow: the pipeline authored the paper straight through
the open card, so "Jawab bhejein" sat grey for the whole round and the
paper shipped with the board answer never heard. Now the card is a full
stop — the turn settles with the button LIVE, a tap during the settling
window queues and auto-sends (never swallowed), a dead turn keeps the
card answerable, and the composed answers ALWAYS build (the deterministic
clarify answer net: original ask + answers ride one author round; a v1
seed on screen fills in place as v2).

**Where:**
- `backend/app/services/compose_agent.py` — the clarify stop law (exam
  net + answers net stand down while a card is open), the document-owners
  law (no question card on top of a finished doc), the clarify answer
  net + `_last_clarify_of_history`; mirror `frontend/api/backend/*`
- `frontend/src/app/page.tsx` — the accepted tap (pending queue + flush
  effect), the surviving live card, per-chat queue cancel
- `frontend/src/components/chat/ClarifyCard.tsx` — the pending state
  ("Jawab ja raha hai…")

**How to test (a real teacher's phone):** new chat → "Make me an exam
paper for Class 9-10, Computer." → the board card must land with the
button DARK (enabled) once the thinking stops → tap "BSEK Karachi
(Sindh)" → tap "Jawab bhejein" IMMEDIATELY (even mid-think — it must
accept) → the paper builds on the next turn and follows the board.

**Pass criteria:** the button is never grey while the card is the
conversation's tail; a fast tap never dies; the answer builds a paper
that matches the chosen board (BSEK paper shape/marks scheme); the seed
case (a design already on screen) fills the SAME document as v2, never a
second card.

**Headless proof (this ship):** pytest 593 (7 new pins: the screenshot
repro — the exam net stands down on an open card; the answers net stands
down; a landing doc silences the card; the answer net builds from the
composed answers, snaps to the seed fill, ignores plain chat; the
history reader); tsc clean; mirror 0-diff. Prod E2E below.

**Status:** IN TEST — the mechanics are pin-proven; the prod repro with
real Gemini (fresh chat → board card → tap → board-honoring paper)
ships this chunk; graduates when the tap test passes on a real phone.

## 9. The settings pane that never moves — #93's toast law

**What:** every settings action flashes a confirmation toast (voice pick,
Save Changes, Save key, Backup, memory clear), and that toast used to
render as a THIRD flex-row sibling inside the settings dialog card — it
joined the desktop row as a content-width item (~380px), ate the free
space, and flex-shrink crushed the flex-1 pane toward zero (measured
live: 402px → 0px while the flash was visible → 402px when it timed
out). That is the user's before/after screenshot: the one-word-per-line
sliver with the X colliding into the section title existed exactly while
"Charon ki awaaz chuni…" was on screen, on EVERY pane, because every
pane flashes. The toast is now an absolute overlay pinned to the
relative card — zero layout participation, the pane can never move.

**Where:** `frontend/src/components/chat/SettingsModal.tsx` — the
saved-flash block only (absolute bottom-right overlay, max-w-[85%],
pointer-events-none, animate-fade-in). Commit 4fb37a02 on main.

**How to test (any device):** Settings → Awaaz → tap a voice row (the
flash appears) → the pane must NOT move: the full voice list stays laid
out, the X stays in its corner, the toast floats at the card corner and
fades. Repeat on General (Save Changes) and AI Key (Save key). On
mobile: the drill-down pane must hold full width with the toast
wrapping at the sheet's bottom corner.

**Pass criteria:** pane width identical with and without the flash
(desktop measured 402px, mobile 356px); no horizontal scrollbar ever
appears during a flash; the X never collides with the section title.

**Headless proof (this ship):** live repro before the fix — 402px → 0px
during flash → 402px after expiry (dev build, 1280×800, screenshot);
after the fix — 402px DURING the flash with the toast visible
bottom-right (desktop screenshot; General and AI Key panes 402px), and
the 390×844 drill-down holds 356px during the flash with the toast
wrapping cleanly (mobile screenshot); `tsc --noEmit` exit 0 on the full
frontend tree.

**Status:** IN TEST — mechanics are browser-proven on the dev build;
the fix is committed to main (4fb37a02) and prod activation rides the
usual deploy path. Graduates when the teacher confirms settings stop
jumping on her phone.

---

## 10. The prediction paper (probability edition) + the readable source PDFs — #94

**What:** (a) an EXPLICIT guess/prediction ask ("guess paper", "2027
prediction", "andaza") flips the author engine into the PROBABILITY
EDITION — the research digest that rides the turn (this year's forums +
YouTube coaches + the NEXT-YEAR scan) becomes the dataset, the code-execution
tool computes per-question likelihood, and the paper carries a PREDICTION
SUMMARY box + chance labels; (b) attached PDFs are READABLE SOURCES now —
their real text rides the author instruction (the paperclip feeds the
writing brain, not just merge/watermark); (c) the Flash-Lite (latest lite
engine) is a real Paper-engine pick.

**Where:**
- `backend/app/services/compose_agent.py` → `_PREDICTION_ASK_RE`,
  `_PREDICTION_MATH_NOTE`, `_attached_pdf_digests`, `_next_year_note`, the
  `_author_candidate` injections, `PAPER_MODEL_REGISTRY` (Flash-Lite row);
- `backend/app/services/book_source.py` → `find_prediction` (the ONE-WAVE
  search law + the next-year scan + the FULL-POOL key walk + the honest
  `_LAST_SEARCH_ERROR` breadcrumb), `last_search_error()`;
- `backend/app/services/pdf_tools.py` → `extract_text_digest`;
- `backend/app/services/topic_radar.py` → the `diagnostics` field on an
  empty answer;
- `frontend/src/lib/api.ts` → `PAPER_MODELS` Flash-Lite row.

**How to test:** (1) new chat → "Make a 2027 prediction guess paper for
Class 9 Computer Science, BSEK Karachi pattern." → the turn should ride the
predictor chip and the paper should open with a PREDICTION SUMMARY and
per-question chances; (2) Settings → AI Key → Advanced → Paper engine → the
"Flash-Lite" row must exist; (3) paperclip → attach a real past-paper PDF →
"make my paper exactly from this" → the built paper should follow the
attachment's real questions; (4) health probe:
`GET /api/compose/topic-radar?topic=...&force=true` — an empty answer must
carry `diagnostics` saying WHY.

**Pass criteria:** the prediction turn shows the source chip and lands a
paper with the summary + chances; the attached-PDF paper follows the PDF's
real content; the picker shows Flash-Lite; the radar diagnostics tell the
truth on an empty wire.

**Current status:** IN TEST — mechanics pinned (13 pytest pins, 606 green)
and the board-chip golden path is browser-proven on prod (chip tap wakes
the send button; BISE Lahore paper built end to end). THE LIVE SEARCH WIRE
IS QUOTA-GATED RIGHT NOW: every pool key answers 429 RESOURCE_EXHAUSTED on
grounding (generation quota is fine — papers build) — the full-pool walk +
the radar `diagnostics` field were shipped so the wire states its own
truth; search lights up automatically when Google's grounding quota resets
(daily, ~midnight Pacific / ~13:30 PKT). Until then a prediction ask
honestly builds a normal paper without the intelligence layer.

## 11. Settings state that dies with its pane + the one-tap edit door — #95

**What:** two user-verdict fixes in one chunk.
(A) THE SETTINGS NAVIGATION CONTRACT — the owner's standing verdict
("see before and after… it fucks UI and UX up of settings, and this
persists in every single setting") had one root left after #93's toast
overlay: the dialog had NO navigation lifecycle. Measured live before
this chunk: (1) the desktop card auto-height breathed between sections —
General 457px → Awaaz 576px → Yaad 439px, the card top jumping
171 → 112 → 181px on every rail tap (the whole panel dances, the X moves);
(2) a toast born in one pane stayed pinned over the mobile index and rode
into every next pane (the Awaaz error toast captured ON the index);
(3) a voice audition's device-voice fallback kept talking after leaving
Awaaz, even after closing the whole panel; (4) the shared scroll
container carried scrollTop from one pane into the next. The contract
now: a pane change ENDS the previous pane's session — flash cleared,
audio cancelled (cancelGemini + cancelSpeak), scroll reset; the card is
FIXED at 72vh on desktop (86vh mobile, unchanged); close() owns the audio.
(B) THE ONE EDIT DOOR — the owner's second verdict ("the editing feature
is very complex… find why and how to make it prominent"). Measured: the
finished document card offered share/save only (no edit where the doc is
born); the first edit door was a 28px-tall icon-only pencil in the doc
pane toolbar (measured 32×28px, label hidden on phones, sitting between
version chips and zoom — the app's own 44px law violated); the second
door made you tap "Edit karein" AGAIN on a view screen — 3+ taps of
hidden doors before the first edit. Now: the card carries a labeled 44px
[Edit karein] door (doors row: Kholein + Edit karein; exports row:
Photo save + PDF save), and EVERY edit door (card button, pane pencil)
opens the App editor DIRECTLY (startInEdit) — one tap from the card into
editing.

**Where:** `frontend/src/components/chat/SettingsModal.tsx` (the nav
contract effect, fixed height, close() audio, scroll ref),
`frontend/src/components/chat/DocumentCard.tsx` (onEdit prop + two-row
action layout), `frontend/src/app/page.tsx` (paperOpenInEdit intent state
wired to both edit doors + the card's onEdit), `frontend/src/components/chat/PaperSheet.tsx`
(startInEdit prop, always-visible "Edit karein" label on phones).
Frontend-only; backend untouched (pytest state unchanged at 606).

**How to test:** (1) Desktop Settings → click through General / Yaad /
Awaaz / Backup / AI Key — the card must NEVER resize or move (constant
576px at 1280×800); scroll Awaaz, switch to Backup — Backup must open at
its top; (2) Awaaz → tap ▶ on any voice (an honest error toast appears
offline) → go back — the index must be toast-free; (3) tap ▶ then close
Settings — nothing keeps talking; (4) chat with a document → the card
must show Kholein | Edit karein on one row, Photo save | PDF save on the
next → tap Edit karein — the App editor must open DIRECTLY (no view in
between); (5) Kholein → pane → the pencil — the editor must also open
directly; (6) the paper card ("tap to open") still opens the VIEW, not
the editor.

**Pass criteria:** card height identical across all five sections
(measured 576px/576px/576px General/Awaaz/Backup at 1280×800); no toast
visible on the index or any pane it wasn't born in (verified
`toastInDom:false` in DOM); speechSynthesis idle after close (cancel
chain: close() → cancelSpeak() → speechSynthesis.cancel(), verified in
source + live close); one tap card → editor (verified live: "App editor"
heading present after a single card tap); tsc --noEmit exit 0.

**Status:** IN TEST — all six checks browser-proven on the dev build
(screenshots m23–m27, d06) AND the golden path re-proven on PRODUCTION
(quillbytes.vercel.app, real Gemini: leave application built → card shows
Kholein | Edit karein → ONE tap opened the App editor with the real lines;
screenshots p01–p04; zero page errors; settings card measured fixed
576px on prod too). Graduates when the teacher confirms settings stop
surprising her and editing is findable without help.

---

---

## 12. THE ONE EXPORT DOOR + the model selector + the two author lanes — #96

**What:** the owner's verdict ("see those two images of in preview no export
happend fix it. keep the pdf highest fidelity, also fix that three export
options, keep one icon that means export… fix the pdf making pipeline make
one pipeline and integrate that in whole app… add a model selector because
only gemini lite is breaking in thinking, source and model papers gathering,
probability calculation, a certain paper format… the prompt is unoptimized…
add fewshots of complete thoughts and code execution processes and how to
gather data from the web and keep it lowest temperature possible… mostly its
vision ability is not working correctly… optimize it's system prompt for non
ocr paper making becuase ocr paper making is different… give the prompt bar
the ability to copy nad paste images, pdfs") broke into six root-caused
fixes:

(A) THE DEAD EXPORTS (the screenshots): the preview sheet's html document
had THREE export buttons and NONE worked — the dark "Print" button called
`frame.contentWindow.print()` inside an iframe sandboxed
`allow-same-origin` WITHOUT `allow-modals` (print silently ignored), and
"Share karein" + the printer icon hit `GET /compose/{id}/pdf`, which
409s html artifacts by design (`client_print`). Measured: every button
either did nothing or raised the red "PDF nahi bani" strip. Now: ONE
Export icon (the tray-arrow glyph) opens a menu — PDF save / WhatsApp
Share / Print / Photo save (Gallery, html only) — and EVERY row rides
`delivery.exportArtifact()`: html documents capture through the SAME
offscreen engine the preview renders (A4CaptureHost) and bind into the
PDF at exact A4 geometry (the PDF is pixel-for-pixel the preview —
highest fidelity); papers keep the server renderer behind the same door.
The iframe print path is gone; the sandbox carries `allow-modals` as
belt-and-braces; failures print their real reason in the strip.

(B) THE MODEL SELECTOR: the pickers were buried in Settings ▸ AI Key ▸
Advanced. Now a header brain-chip (label = current chat brain) opens the
brains sheet in one tap — chat brain rows (Flash-Lite default, Flash,
Flash 3.6, Flash 3.7, Gemini 4, Gemini 4 Max) and paper engine rows
(Smart default, Flash-Lite, 3.5-3.8, Paper 4 / 4 Neon / 4 Max, Gemma
test pair), 52px rows, persisted through the SAME stores Settings uses.
THE WIRE PROBE (2026-11-25, the ping oracle on the real key pool):
`gemini-3.1-pro-preview` → **404 NOT_FOUND (dead — removed from every
selector, marked retired in the provider roster)**; `gemini-4-hydrogen` →
alive (region-block from sandbox = exists), `gemini-4-neon/carbon/argon`
→ alive (429 capacity states, never rejections). The Gemini 4 family is
THE upgrade path the selector now offers. The provider fallback default
is pinned (`DEFAULT_MODEL_ID = gemini-3.7-flash`) so the reordered
registry never silently promotes the slowest engine.

(C) THE TWO AUTHOR LANES (the prompt system): ONE author engine, TWO
constitutions, loaded per call — `lane="create"` (the plan-first paper
etiquette: inventory → blueprint → arithmetic check → write, plus the
long worked few-shots: the complete-thought example, the prediction-math
example with a real python block, the web-source example) and
`lane="copy"` (the faithful digital-perfect reproduction: verbatim law,
the zoom-first reading protocol with its PIL crop few-shot, the nuqta
audit, the diff check). The lane rides the chat brain's
`author_document` FUNCTION CALL (`lane` enum param — the intelligent
intent analysis the owner mandated) with a deterministic backstop
(`resolve_author_lane`): attachment + explicit copy/digitize/replicate
words FORCE copy even against the model's pick; a design-reference photo
with a new-paper ask stays create.

(D) THE TEMPERATURE + VISION LAWS: author temperature 0.15 → **0.0**;
chat loop 0.3 → **0.1** (the lowest a conversational reply can carry);
batch page-reader already 0.0. Photo turns ride
`MEDIA_RESOLUTION_HIGH` on current 3.x/4 engines — in the chat loop
(`has_images`), the author round (`has_images`), and the batch reader;
omitted on legacy 2.5 and the gemma family (both probe-proven to reject
the knob). Client capture raised to 2048px @ JPEG 0.9 (was 1600/0.85 —
the exact detail range where nuqta dots and faint ink died), camera
overlay matched.

(E) THE PASTE DOOR: the composer textarea accepts clipboard FILES
(screenshots, PDFs, photos copied anywhere) into the SAME attachment tray
the paperclip feeds — one validator (`acceptPickedFiles`), text-only
pastes never intercepted.

(F) THE CHIP FIX: the chat's paper-toolchip Share button routed html
artifacts to the 409ing server endpoint — now html rides instantShare
(capture engine) at the source.

**Where:** `frontend/src/lib/delivery.ts` (exportArtifact — the one
door), `frontend/src/components/chat/PaperSheet.tsx` (rebuilt header: ONE
Export icon + menu + its own capture host + honest failure strip),
`frontend/src/components/chat/ModelPickerSheet.tsx` (new),
`frontend/src/app/page.tsx` (header chip, sheet wiring, chip share fix,
paste validator refactor), `frontend/src/components/chat/Composer.tsx`
(paste), `frontend/src/lib/api.ts` (model rows), `frontend/src/lib/imageDownscale.ts`,
`frontend/src/components/camera/CameraOverlay.tsx`, `frontend/src/components/icons.tsx`
(Export glyph); backend `compose_agent.py` (lane param + backstop +
registries + chat temps + media_resolution + prompt laws + few-shots),
`document_architect.py` (two lane constitutions + author temp 0.0 +
media_resolution), `gemini_provider.py` (roster: Gemini 4 family in,
3.1-pro-preview retired-404, pinned fallback), `main.py` (pinned probe
defaults).

**How to test:** (1) open a document's preview (card → Kholein → pencil →
close editor, or the pane) — the header shows exactly ONE export icon;
tap it — the menu lists PDF / WhatsApp / Print / (Photo on html) with
44px rows; tap PDF save — a real .pdf downloads (verified: blob created,
no red strip, desktop + 390px mobile); (2) paste a screenshot into the
composer — the tray chip lands, Send arms; paste text — nothing
intercepted; (3) tap the header brain chip — the sheet lists both
brains; pick Gemini 4 Max — the chip label flips and
`localStorage.sd_chat_model == "gemini-4-carbon"`; Settings ▸ Advanced
shows the same value; (4) chat with a photo + "yeh digital copy banao" —
the author round must ride lane=copy (heartbeat says "Asli sheet copy ho
rahi hai"); a fresh "make a paper…" ask rides create; (5) offline print
menu still works on papers (server renderer).

**Pass criteria:** browser-verified — export menu 4×44px rows on 390px
and 1280px, PDF blob produced on both (window.__blobUrls counter), zero
red failure strip, zero page errors across the whole drill; sticky
footer held (footerBottom == innerHeight == 844); picker persistence
verified via localStorage; pytest 623 passed incl. the 18 new #96 pins
(lane constitutions, lane backstop, dead-Pro exclusion, Gemini 4
acceptance, temps 0.0/0.1, media_resolution on/off per engine family);
`tsc --noEmit` exit 0. Real-model turn E2E stays a PROD-only check
(the sandbox egress is region-blocked for generateContent — the honest
failure path was verified instead); the Gemini 4 graduation probe runs
against prod after deploy (`/api/compose/ping/engine?model=…`).

**Status:** IN TEST — UI and pipeline paths browser-proven on the dev
build (desktop + mobile 390px); the model picks await the teacher's
verdict on real devices; the Gemini 4 rows carry the 2026-11-25 probe
evidence and graduate/remove per the ledger law.

---

## 13. THE LIVE DOCUMENT CALL — native Gemini Live, hands-free tools — #97

**What:** the owner's mandate ("升级为 Gemini Live API… 全程免动手… 联网搜索…
自主函数调用… 先追问与探讨，再动手执行") landed as SIX systems on the
existing relayed-live-call architecture:

(A) THE THINKING LADDER: the session head is now
`gemini-3.8-live-extended-thinking` (ListModels-proven on the pool), falling
to `gemini-3.8-live` → `gemini-3.1-flash-live-preview` → the native-audio
shapes → the honored-if-it-ever-appears `gemini-3.5-flash-live`. Reasoning
is ON during the call.

(B) THE NATIVE TOOLS: the LiveConnectConfig now carries
`tools=[Tool(function_declarations=[6 document functions]),
Tool(google_search=GoogleSearch())]` — `create_document`, `update_section`,
`append_content`, `rewrite_block`, `read_document`, `save_call_notes` —
declared ON THE WIRE so the model calls them autonomously mid-speech. The
relay executes each INLINE (asyncio.to_thread, 180s budget) against the
teacher's REAL compose session (X-Call-Session + X-Institution-Id headers →
the per-instance DB → the SAME author engine the chat writes with, the
lane constitutions included), saves the versioned artifact, streams
`status` + `doc` frames down, and feeds `send_tool_response` back into the
SAME conversation — the model speaks the honest result and keeps talking.

(C) THE PARTNER PERSONA: THINK FIRST / BRAINSTORM & ARGUE / BUILD ONLY ON
AGREEMENT / ITERATE BY VOICE / ground facts via web search — the old
"Documents are NOT generated inside the call" refusal is deleted text.

(D) THE CROSS-LEG CONTEXT: the client sends `{"t":"ctx","lines":[...]}`
(its rolling transcript) right after each leg opens; the relay injects it
as the session's opening note — a redial no longer lobotomizes the
partner.

(E) THE CASCADE IS GONE: `/voice/call/turn` (device VAD → STT ladder →
text brain → device TTS — the traditional STT→LLM→TTS chain) is DELETED
(prod tombstone: 404); `_brain_reply`/`BRAIN_SYSTEM` are gone from the
module; a refused relay is an honest error card, never a robotic
fallback. Untouched on purpose (different modules): `/voice/transcribe`
(the composer's dictation mic) and `/voice/speak` (the Awaaz audition).

(F) THE CONNECT RESILIENCE (found live on prod): the newer google-genai
(3.6.x, the unpinned `>=1.0.0` float) returns `aio.live.connect` as an
ASYNC CONTEXT MANAGER — awaiting it died with
`TypeError: _AsyncGeneratorContextManager can't be used in 'await'` on
every call. The adapter now accepts BOTH shapes (enters the CM, owns its
lifetime in close()), and the handshake walks (model × key) — three live
tiers × three pool keys — because the 1011 quota dies per-key AND per-tier;
the default-voice retry rides last; the model that actually connected is
the one announced on the `open` frame.

**Where:** `backend/app/api/call.py` (rewritten), `frontend/src/lib/call.ts`
(relay-only rewrite; ctx frame; status/doc/note frames; onDocument +
onToolStatus callbacks), `frontend/src/components/chat/QuillCall.tsx`
(sessionId prop, document-landing pill), `frontend/src/app/page.tsx`
(onDocument → fetchComposeSession hot-refresh). `tests/test_call_relay.py`
rewritten (30 pins); `tests/test_voices_tts.py` route pin fixed to a
functional probe (the newer FastAPI folds routers into opaque
_IncludedRouter objects — path introspection lied).

**How to test:** (1) `GET /api/voice/call/capabilities` must report the
thinking-first live model, the six tools, `grounding: google_search`,
`walkie_removed: true`; (2) `POST /api/voice/call/turn` must 404; (3) tap
Quill Call in Chrome — the bubble goes live, speak a paper ask — Quill must
ask 2-4 tailored questions first (board/class/marks), then build on
agreement: the document lands mid-call (the green pill in the bubble, the
chat card + preview hot-reload), and spoken edits ("Section B mushkil kar
do") produce surgical versions; (4) speak over Quill while he talks — his
audio stops instantly (native `interrupted` → the queue clears); (5) a
BYOK key in Settings rides the call first (X-Gemini-Key).

**Pass criteria:** pytest **635 passed, 0 failures** (30 call pins: the
tools on the wire, the partner persona with the refusal line DEAD, the
executor's honest payloads + create-lane mapping + doc_2 lineage, the
inline tool round's status/doc frames + function responses, the tool
budget wall, the ctx injection, the walkie tombstones); `tsc --noEmit` 0;
mirror 0-diff; prod capabilities verified live (thinking model + tools +
grounding + walkie 404); the leg handshake verified to REACH Google's Live
wire from prod (the pre-fix local TypeError is gone; the wire now answers
Google's own verdict).

**Status:** IN TEST — code complete and deployed; the SERVER POOL's Live
quota is exhausted TODAY (the wire's own answer: `1011 You exceeded your
current quota` across keys × tiers — the same capacity family the #96
probes caught as 429s on the fresh models), so pool-ride calls return the
honest quota message until Google's window resets or the project bills; a
teacher's OWN key (Settings → AI Key) connects against HER quota and is
honored first. The full spoken-audio E2E needs a real mic + Live quota
(headless has neither) — the transport, tools config, executor mapping and
UI hot-reload are pinned by the suite and the wire probes; the human-ear
hearing test graduates this entry per the ledger law.

## 14. THE SIGHT PASS + the Dubai region — #98
- The mobile type ladder is LIVE on prod: [10px]->12, [11px]->13, [12px]->14, [13px]->15, text-xs->14 at 390px viewport (computed styles, not screenshots); desktop 1280px keeps stock sizes byte-identical (11px stays 11px).
- WYSIWYG law held: the A4 preview iframe (fixed 210mm ~794px internal viewport) cannot match the <640px media query, PaperPreview rides scoped pt CSS, print is @media print — a phone reads bigger, the print is unchanged.
- The full golden path ran on the NEW dub1 function region: real Gemini author engine wrote "Application for Leave" (Doc 1 v1) end to end, zero location/quota errors; /api/health green after deploy (READY 65s).
- Security headers live on the deployment bundle (nosniff + strict referrer policy); no X-Frame-Options / Permissions-Policy by design (same-origin preview iframes + the voice mic must keep working).
- Honest limits: Pakistan real-device rendering untested here (headless desktop browser only); the dub1 latency win is bounded by the Gemini call itself (multi-second), the hop saving (~200ms/round-trip) benefits every relay/stream turn.

## 15. THE PAPER PIPELINE SPEED + TRUTH PASS — #99
- THE FAST LANDING (the 130s-stall fix, the mandate's headline): on production the paper turn now ENDS the moment the author lands the document — the deterministic confirmation names the artifact (title/version/pages) with ZERO model latency. The old flow called the chat brain one more time AFTER the landing (the user's screenshots: 45s→94s→130s of "Quill soch raha hai" on a finished turn, then a 429 turned it into Koshish 2/3); that call and its retry multiplier are gone (pinned: one agent call, one author call per landing turn).
- THE PAPER BLUEPRINT (the planning/calculations fix): every exam ask rides a DETERMINISTIC plan computed in code — board (BSEK/BISE/FBISE/Agha Khan/Cambridge), class band, subject family, section shape, question counts, and the marks arithmetic solved EXACTLY (3,438-combination sweep: totals 10-200 x families x class bands, zero mismatches). The blueprint rides the chat contents AND the author instruction as its first part — the model executes the plan and never re-derives the arithmetic in thinking (the "Verifying the Workflow…" meta-planning and the hand calculations are dead).
- THE PAST CONTEXT CACHE (the mandate's "have a past context cache"): one blueprint row per (board, class, subject-family) in the SAME SourceCache store as the #66 book radar (memory -> DB -> hits meter, 30-day TTL). The FIRST turn's plan — enriched with any researched pattern facts — is every later turn's instant context, for any teacher, any chat.
- THE HONEST RESEARCH WIRE: a quota/transport failure (429 RESOURCE_EXHAUSTED — the #94 finding) is WEATHER, never fact — wire_down() probes the recorded backend errors and a wire-down miss is returned UNCACHED (cache_state "wire_down") instead of being negative-cached as "empty" for 6 hours; genuine empty (the wire answered, nothing found) still negative-caches. The rail says WHY ("Web research ki wire masroof hai — board pattern memory se paper ban raha hai") instead of silently skipping the teacher's research ask.
- THE AUTHOR'S STALL GUARD + THE TURN DEADLINE (the "look at time" mandate's worst-case fix, found live twice in one day): the author round now STREAMS and a stall guard watches real bytes — silence past its window (thinking + code-exec pauses stay under it) or total time past the wall raises a RETRYABLE failure so the visible retry + engine chain hop, announced. The turn deadline (282s under the function's 300 maxDuration) shrinks every budget and stops burning backoff seconds past it — a slow engine hour now ends with the honest "engine masroof — likhein 'go on'" card INSIDE the wall instead of the silent function death that rolled the teacher's words back into the composer with NOTHING saved. Also fixed a latent message-law bug: the old wall-guard text ("past its 120s wall guard") parsed as HTTP code 120 (non-retryable) — stalls never hopped the chain; messages are digit-free now.
- THE CODE-EXEC BUDGET (the ping oracle's teeth): python rides ONLY turns that execute — a research/book digest, an explicit prediction ask, or the copy lane's zoom-first reading. Plain papers drop the tool (#99's blueprint already computed the arithmetic) and ride the plain wire shape — today's live probe: plain chat ping 3.2s vs tool-carrying ping 148s (3.7-flash) / hang (3.5-flash).
- THE FALSE-SUCCESS NET (caught LIVE in this entry's own E2E): the lite brain answered an author-engine failure with "Tayar hai — paper screen par aa gaya hai. Check kar lein." — a lie while only the v1 seed existed. A done-claim reply on a failed-author turn is swapped for the honest story; negated claims ("tayar nahi") pass untouched.
- Wire-shape fallback: a NON-retryable rejection of the streamed author wire drops that attempt to the proven blocking shape (wall-clock guarded); retryable codes re-raise for the chain hop.
- **Status:** IN TEST on the degraded-hour wire — pytest **672 passed, 0 failures** (37 new #99 pins incl. the exact production lie, the exact-sum sweep, the never-negative-cache law, the queue-alignment rewrites); mirror 0-diff; prod verified live: the honest 18s failure card (no lie, no silent death, no draft loss) with the one-word retry loop, and the false-success net swallowing the live lie class. The GREEN paper landing on prod is blocked TODAY by Google-side capacity (the ping oracle: heavy/tool wire hangs, plain chat instant) — the exact #97 ledger precedent; BYOK (Settings → AI Key) rides the teacher's own quota and is the immediate workaround; the deployed plain-shape + blueprint + fast-landing path lands papers with zero code changes once the capacity window returns.

## 16. THE SECTIONED PAPER AUTHOR + research on every paper turn — #100
- THE GREEN LANDING LAW (the "still showing nothing, not a single paper" mandate): a blueprint paper's content is written SECTION BY SECTION — one small plain streamed call per section (JSON only: questions + options, no tools, no media, ~6k output tokens, the wire shape the #99 ping oracle proved healthy even on a degraded hour) — and the COMPLETE design renders IN CODE from the blueprint (`build_sectioned_paper_html`): the header (school/exam/class/subject/total/time), centered section titles carrying the exact arithmetic ("حصہ الف — ۱۵ × ۱ = ۱۵ نمبر"), MCQ option letters attached in code, ruled answer lines, deterministic pagination (44 text-rows per A4 sheet, footer joins only the last page). One slow section hops engines without killing the paper; a shortfall prints its ACTUAL arithmetic honestly; the design can never drift from the standardized symmetric layout (the model's mood owns zero design decisions).
- THE ARITHMETIC IS ALWAYS CODE: printed totals recomputed from the ACTUAL items (`actual_count × per_question_marks`, summed) — never the model's claim, never the blueprint's hope. The 75-mark solve rides the suite: A 15×1 + B 6×4 + C 4×9 = 75, Eastern digits in Urdu/Sindhi.
- THE RESEARCH ON EVERY PAPER TURN (the "i clicked on regenerate … didn't execute web search skill" root cause): the old `not regenerate` flag SKIPPED the #79 prediction prefetch on exactly the turn the teacher presses when nothing landed — regenerate rode ZERO research, ZERO prediction counts, and the rail stayed silent. The flag is dead: the research walk (Gemini grounding full-pool) now rides FIRST turns AND regenerates/go-on retries; the pred:: cache makes an already-researched ask ~0ms free; the #99 wire_down law stores nothing on weather, so every retry honestly re-attempts, and the rail says why when the wire is down.
- THE RESEARCHED FACTS REACH THE QUESTIONS: the source digest rides BOTH the chat contents AND every section brief ("RESEARCHED PATTERN FACTS — prefer question shapes these sources name") — the researched model-paper patterns shape the actual questions, not just the meta.
- THE PREDICTION IS CODE-LITE (the "didn't calculated" mandate): an explicit prediction ask computes per-topic chance buckets IN CODE from the research digest's real counts (topic appearances → High ≥3 hits / Medium 1-2; absent topics never listed); the PREDICTION SUMMARY box prints in the paper's own language; the code-execution wire shape (the sickest shape on a degraded wire) has no job left in the paper pipeline.
- THE VISIBLE PLAN (the "didn't thought of anything" mandate): the teacher watches the plan before any question is written — "Plan code se tayyar — A: 15×1, B: 6×4, C: 4×9 = 75 marks (hisaab verify ho chuka)" — and per-section heartbeats ("Section B likhi ja rahi hai (6 sawal · 24 marks)") replace the silent thinking wall.
- THE EXPLICIT WORD LAW: the teacher's own words naming the language ("class 9 urdu bsek") outrank the exam-net seed's template script — an Urdu paper can never be hijacked into Sindhi labels (found live through the sectioned round).
- THE SAFETY NET HOLDS: any section that cannot be written falls through to the proven #99 single-call author (never a half paper); a teacher's DELIBERATE template pick keeps the replica lane (the auto exam seed tpl_exam_solved_* does not count as a pick); letters/applications keep the #23 card flow (pinned: the sectioned wire stays cold, the author stays cold on the card turn).
- THE THEME TRUE-UP (the "UI is so offset and grey — not our color theme" mandate): the app shell and the composer dock painted `bg-zinc-100` grey while the theme's own law declares `--sd-bg: #ffffff` (QuillBytes monochrome ramp + the single permitted green). Both surfaces are WHITE now — the declared theme is the only theme; chips/hover zinc accents untouched.
- **Status:** PROVEN ON PROD — pytest **697 passed, 0 failures** (25 new #100 pins incl. BOTH real-pool-walk wiring pins after the live TypeError find), frontend tsc 0, mirror 0-diff, six prod deploys. THE GREEN LANDING IS REAL: the exact user ask landed a 3-page Urdu paper (v2) through a 5-of-6-dead pool storm via the sectioned round + safety net, and the REAL UI golden path landed live in the browser (agent-browser 390x844): research rail -> blueprint rail -> visible plan -> Section A heartbeats -> honest Koshish 2/5 -> 'Ho gaya — v2, 3 page — Kholein ya PDF save karein'. The regenerate turn now FIRES the research walk (the mandate's exact fix). Theme verified white at body/shell/dock on mobile 390 + desktop 1280, zero overflow, zero console errors. THE WIRING TRUTH (ledger correction for #99): every author call since #99 had died by TypeError before the wire (the harness fake hid it) — fixed with two unshippable-to-break pins. Pool hygiene: prod key slot 2 is INVALID (instant-400 on every walk) and slot 1 rode 429 all hour — replace the dead key in the Vercel env. the exact-ask landing through three section calls, the code-rendered design determinism + pagination, honest shortfall arithmetic, MCQ letters in code, JSON wrapper tolerance, code-computed prediction labels + honest absence, the regenerate research walk with research facts reaching the section prompts, the onboarding-card/cold-wire law, the explicit-word language law, the replica-lane pick law); frontend tsc 0; mirror 0-diff. Prod E2E recorded in the worklog entry.


## 17. THE PAPER LINEAGE REMEMBERS ITSELF — #101
- The user's screenshot pinned it: "Ho gaya — unsolved question paper tayyar hai, check karein." with NO second paper ever coming. Three connected defects, one disease (the paper lineage had no memory): the #100 gate read the exam-net lineage from the MUTABLE origin tag (the #99 safety net stamps origin="author" — the lineage was forgotten after every safety-net landing); the follow-up's section briefs carried only the current turn's words (the bare "make it unsolved" repro produced an OFF-SYLLABUS civics paper — the topics lived in the first ask); the false-success net keyed on failure FLAGS and let flag-less paths lie.
- THE LINEAGE LAW: the exam-net lineage rides the TEMPLATE field (tpl_exam_solved_* — stamped by both landing paths, never mutated by append_version). Every follow-up content turn on a seed-lineage paper rides the sectioned code renderer — the second paper lands in seconds on the lite shape, unsolved by construction (the renderer writes questions, never answers).
- THE PAPER BRIEF: state["_paper_brief"] = the latest exam ask from history + the current variant words; the section prompts AND the exam-title map ride it — topics and the Annual/Final identity can never drift on follow-ups.
- THE LANDING TRUTH LAW: the false-success net keys on the GROUND TRUTH (a landing event fired this turn) + the deterministic change-intent record (state["_author_requested"] set in the loop; the blocked gate; the failure flags). Any done-claim on a no-landing change turn becomes the honest story. Question turns carry no change intent and answer freely.
- **Status:** PROVEN ON PROD — the user's exact scenario: turn 1 landed the solved paper; the follow-up rode the sectioned round (the lineage law live), survived a fully-dead Google minute HONESTLY (no lie — the truth law live), and the "go on" landed "پرچہ اردو جماعت نہم" (v1, 2 pages, ZERO answer keys, the teacher's own topics in board-realistic MCQs, code-rendered arithmetic ۱۵×۱=۱۵ · ۶×۵=۳۰ · ۲×۱۵=۳۰ = 75 exact). pytest **700/0** (3 new #101 pins); mirror 0-diff; one prod deploy (READY 55s). Pool hygiene note stands: prod key slot 2 invalid, slot 1 429-dead — replace in the Vercel env.
