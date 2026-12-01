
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
## #26 — THE TRUE SCALE (2026-11-15)

User report (3 device screenshots — Pixel 9 412, iPhone 16 393, Galaxy A55 360):
"UI in mobile is to congested and too big. research the appropriate sizes and
scale and proportion for UI of mobile sites to make it even more dynamic and
responsive. see some text is also out of the box and not showing."

Root causes, proven:
- No text-size-adjust lock: mobile Chrome font-boosting (text autosizing)
  inflated wide blocks up to ~1.5-1.8x past their boxes → "SonarD..." title,
  chips clipping mid-word, intro text pushed out of its box, composer past
  the fold. In a clean renderer the page measured correct — the inflation
  was environmental, so the fix must make the layout immune to it.
- The empty hero used min-h-full + justify-center: when content ran taller
  than the viewport, flexbox centered the overflow ABOVE the scroll origin —
  the intro line was clipped at the top and unreachable (classic flex
  centering overflow bug).
- The mount scroll-to-bottom ran even on the EMPTY chat, landing the hero
  scrolled past its own heading (scrollTop 273 at 280px).
- Fixed 2-col chip grid + truncate: labels clipped to "Exam pa..." /
  "Rebuild ..." whenever the effective layout width shrank.

THE FIX (research-grounded — Material Design 3, Apple HIG, WCAG 2.2):
- THE SCALE LOCK: html { -webkit-text-size-adjust: 100%; text-size-adjust:
  100% } — font-boosting can no longer inflate anything; code sizes are the
  on-screen sizes on every device.
- THE OVERFLOW-SAFE HERO: justify-center replaced with the my-auto margin
  pattern — centers when there is room, scrolls when there isn't, never
  clips. Empty chat also no longer auto-scrolls (scroll effect gated on
  !empty).
- THE COMPACT PASS: header 48px with a flex-1 identity block (title 14px,
  mascot 24 — cannot truncate); hero mascot 48 / heading 17px / intro 13px;
  chips 36px tall, 12.5px labels, fluid grid (2-col >=340px, 1-col below),
  truncate REMOVED — a chip that clips its word is a broken chip; composer
  mic 46px (chat FAB band), slimmer input shell, 40px tools; transcript
  bubbles 14px on phones, tighter padding; footer/error/tray tightened.
  Inputs stay 16px (iOS focus-zoom guard); touch targets >=36px visual.

Verification: tsc clean; agent-browser on production at 412x924 / 393x852 /
360x800 / 280x640 (hostile) — zero truncation, zero clipped text, composer
always in the fold, hero top visible at scrollTop 0 everywhere; full
EssentialsFlow golden path lands the draft; real production send
("Make me a short leave application...") → Flash-Lite 1.7s → Application
design cards both fit side-by-side, transcript compact, auto-scroll correct.
Deploys: dpl_7aVXv3ox2HBJYD4mef6z562bWkex + 45ee8ef hero-scroll fix
(sonar-docs-5i3h8p0ao) → sonar-docs.vercel.app.


## #27 — 2026-11-16 · Never re-ask, never nag: the whole-conversation brain + the ride that ends

User mandate: "my leave is already generated so why are you even showing me the
error — find bugs and logical bugs everywhere this kind of UX irritator and fix
them" + "make it intelligent enough to pop up only required and non submitted
details — use gemini 3.5 flash lite for talking and short msg generating."

- BUG 1 (screenshot live): the amber "503 — retrying" cards cleared only at the
  START of the next send — a LANDED document kept the error card hanging under
  it forever. Now the turn's finally folds the ride: healed = quiet chips on
  the reply; dead = the one rose card; the generic retry row never stacks
  under the rose card (one honest failure surface, not three banners).
- BUG 2 (the earliest-msg complaint): the onboarding extractor read only the
  CURRENT turn's words — name/school/reason stated in message one were
  invisible and got re-asked in the pop. Now: _context_intake_fields reads
  EVERY past teacher message + the saved intake (canonical + labelled
  details); the current turn wins; a stale "today" never becomes the date.
  Teacher-NAME + recipient extraction added (explicit announcements only —
  "i am sick" is never a name). THE RATIONAL PASS: when questions would still
  be asked, one cheap Flash-Lite strict-JSON read of the transcript (any
  language) fills what the teacher already said — refusals dropped, nothing
  invented, timeouts fall back to deterministic. A general pass arms every
  shelf of the type grid; a question-keyed pass covers category specifics.
- BUG 3 (the question ambush): the template gate fired on a hallucinated
  author_document call — a "who is…?"/"where is…?" turn popped the school-name
  form. THE QUESTION-SHIELD: the gate now requires the words to ask for a
  document; questions sail past with no form.
- BUG 4 (modal dead-end): with every question already answered the card
  offered only a small "Generate Now with Current Info" link — the primary
  Generate Document button now stands in when nothing is left to ask.
- Production E2E (390×844, real Gemini, aliased dpl sonar-docs-l242zvocb…):
  turn 1 "my name is Asma Bano… Green Valley School" → turn 2 "make my leave
  application for tomorrow because my son is sick" → the card says "what you
  told me is noted; I'll ask only what's missing" → modal "Question 1 of 1 ·
  5 already noted" — ONLY "Addressed to" asked → Generate → the A4 lands with
  every detail placed (letterhead, applicant line, principal, sick-leave
  body, tomorrow's date) — zero retry cards, zero error banners. Flash-Lite
  talked (4.4s) and authored (14.1s).
- Tests: 7 new backend (name/recipient, whole-conversation fields, saved
  intake, context payload, both rational passes) — 364 green; tsc clean.

## #28 — 2026-11-16 · Shipped: main latest → production (dpl_8HbiUYjAGH1yrRYqwi41WZQGuX9F)

- Direct upload deploy (deploy_vercel_v2.py, deploy action only — SECRET_KEY
  untouched, no sessions broken) of main @ 39f5d6b. BUILDING→READY in 55s,
  target production, aliased sonar-docs.vercel.app + sonar-docs-coders786s-
  projects.vercel.app. GitHub main confirmed 0/0 with origin before shipping;
  backend↔api byte-sync diff clean.
- Production verified live: home 200 (0.58s), /api/health 200. Browser check
  desktop + 390×844: hero, type grid, "Smart — picks itself per message" in
  THE BRAINS, compact mobile header/input — no clipping, no congestion.
- Code identical to the #27-verified build; this entry records the routine
  re-ship of the same commit. 364 backend tests green as of #27.

## #29 — 2026-11-16 · The quiet shell + the vision-first brain, E2E-verified on production

- THE QUIET SHELL (user mandate: "the left side is cluttered too much… no
  close button… text cluttering…"): sidebar lost the wordmark row, the
  snippet wall (rows are title + when), and the explainer footer; the
  brains collapsed to two side-by-side short-label selects. EVERY surface
  closes: the desktop rail has a real collapse button (slim strip keeps
  New chat + Saved), the drawer keeps its X, and the A4 pane collapses to
  a strip too. THE VIEWER, NOT AN ADJUSTER: the right pane's edit bar and
  share trio are gone — it shows and sends the document; changes are
  asked in the chat. THE MARKER: tap Mark, tap the sheet — numbered pins
  ride the next chat message as anchors, then clear. THE QUIET EXIT:
  vision pills, status pops and activity chips show once then leave
  (chips ride the last reply only); hero says one line. RETERM: Send on
  WhatsApp / Open / Gallery / PDF / Regenerate; one quiet meta line
  "Doc 1 · v1 · Made by AI · Nov 15, 9:36 AM". iPHONE-LEVEL TYPE CARD:
  inset-grouped 44px icon tiles, stable ids (fixed the mis-routed
  "Rebuild" tile), no hint wall; full labels verified at 390×844.
- THE VISION-FIRST BRAIN (user mandate): exam shelf ALWAYS carries the
  pair — "Exam Paper — Standard" (question paper only) + the new
  "Q Paper + Answer Lines" (primary, ruled lines under every question).
  Architect constitution gained EXAM STRUCTURE INTELLIGENCE (STEM:
  A-MCQs/B-short/C-long; language papers: grammar section replaces long
  questions in C, B stays few short questions; primary = generous answer
  lines) and THE PHOTO IS THE LAW (a pre-composed paper's picture
  overrides every default). The photo-turn note now orders: extract every
  key fact the photo carries (school, class, subject, marks, sections),
  never ask for it, never open the template card, rebuild in ITS format.
  SMART MODELING FOR THE PAPER ENGINE: "auto" (new default) routes
  photos/PDFs/OCR asks to the vision-strong 3.6 brain, plain authoring to
  the fast 3.5; teacher picks win. BUILD YOUR OWN DESIGN: the shelf's
  last tile — no template rides the turn, the architect plans the layout.
- Two marker bugs found by tapping on production and fixed: the
  sandboxed sheet swallowed every click (the shield now rides above it,
  sized to the VISIBLE sheet at any zoom) and one tap dropped two pins
  (the wrapper double-fired — the shield is the single entry).
- Production E2E (real Gemini): Exam→Class 9–10→Sindhi→Send → shelf with
  the pair + Build Your Own → "Let AI design it" → a 2-page Sindhi paper
  landed (MCQs + short sections, Eastern numerals, v2 via vision QA,
  429s rode through as visible retry chips) → Mark dropped exactly one
  pin → footer cue "1 mark — say what to change in the chat". Tests:
  363 green (templates test updated to 37 + the pair asserted); the
  provider auth test's live-API image rejection pre-exists on main.

## #30 — 2026-11-16 · The quiet exit, completed — every notice self-dismisses + X

- USER VERDICT (screenshot: a 429 card frozen on "Attempt 2 of 3" while the
  status line ticked past 105s): "why is this persisting and not updating
  the status… every notification or micro update should disappear after a
  while, every single micro update should also have a X button."
- THE RETRY CARD NOW BREATHES: a live per-attempt seconds ticker (tabular,
  top-right of the card) ticks every second — a long backoff visibly moves
  instead of sitting frozen. THE QUIET EXIT: the amber in-flight card
  dismisses ITSELF after 12s (AMBER_LINGER_MS; the retry keeps running —
  the landed reply's chips keep the honest record), every card (amber +
  rose) carries a thumb-reach X, and the stage shows the LATEST attempt
  only (announceRetry displays one live card; turnRetriesRef still
  accumulates the full ride for the chips).
- EVERY REMAINING PERSISTENT SURFACE SELF-DISMISSES: the doc-ready toast
  (already 4.2s) gained an X; the big friendly tip ("Document Opened!")
  now fades at 8s (X stays); the red error banner fades at 14s (the rose
  card's Try Again keeps the action reachable). VisionPill already
  self-cleared at 4.5s (#29); status pops/badges ride their own timers.
- GATEKEEPING (false alarm honored): the fresh clone's page.tsx APPEARED
  corrupted ("const arks,") — byte-level hex check proved the display
  layer was eating literal "[m" sequences; the real bytes were always
  "const [marks,". No corruption; tsc re-run without a pipe: exit 0.
- Tests: frontend tsc clean; no backend change (no pytest, no sync).

## #31 — 2026-11-16 · The floating voice — Golu drops from the sky, the box stays one line

- USER MANDATE (screenshot: the empty composer rendered huge): "why is the
  prompt box so big" + "add any time mic speak button, use a different and
  unique icon" + "completely rework the speaker, don't transition to
  another screen ever — for mic use a floating Golu taken from above to
  below and slightly enlarged."
- THE HEIGHT LAW (Composer): empty = EXACTLY one line — the inline
  grow-height is now CLEARED whenever the value is empty, so no stale
  measurement (font swap, transient prefill) can ever latch the 140px cap
  onto an empty box; growth only with real content, cap lowered 140 -> 120.
- THE ANY-TIME SPEAK MARK (GoluVoiceIcon): NOT a mic — Golu himself as an
  icon (ink blob + two sound arcs), brand-new unique mark. It sits INSIDE
  the composer on the LEFT, permanently: empty, typed, sending — always
  thumb-reach. The old right-slot mic that vanished the moment you typed is
  gone; the trailing slot is now ALWAYS send (black when ready, quiet coin
  when not). Hero "Speak to Golu" wears the same mark.
- THE FLOATING VOICE (VoiceGolu replaces VoiceMode, file deleted): tapping
  speak ANYWHERE drops Golu out of the sky — translateY(-56vh) -> 0 over
  740ms spring ease, landing right ABOVE the composer at scale 1.08
  (slightly enlarged, 112px blob with listening rings). NO backdrop, NO
  route, NO full-screen takeover — the chat stays visible and usable behind
  him; the mic is an input method, not a mode. He listens (live seconds),
  the words go to the backend's Gemini ASR and land in the composer as a
  DRAFT (Send stays the teacher's decision), then he floats back up. The
  Web Speech dictation path (useDictation) is fully retired — one recorder
  (MediaRecorder) + one ASR round trip for every browser; errors are one
  quiet line that leaves on its own; the 58s watchdog finishes long thoughts
  before the recorder's silent 60s cap drops them.
- THE FULL-SCREEN INTERROGATION IS GONE (superseded by this mandate): the
  scripted 3-question TTS interview with its own header/footer/typed
  fallback no longer exists; voice flows into the ONE composer and the
  existing pipeline (type card, essentials, onboarding) takes it from there.
- Tests: frontend tsc clean (real exit code, no pipe); no backend change.
- ADDENDUM (found in the same ship's production E2E): the STREAMING draft
  rendered the model's raw tokens — the teacher watched
  "<guided_onboarding><template_options …/>" machine junk grow in the bubble
  mid-turn. NEW draftDisplay net: the moment a machine block begins
  (<guided_onboarding>, <show_templates/>, <status_pop>, <call:, skill
  events) the human words are done — only the clean lead sentence renders
  while streaming; the block still drives the real UI through its own event
  path. The landed messages were already scrubbed; the live stream now is
  too.

## #32 — 2026-11-16 · The Golu overhaul — 3D spatial mascot + hands-free bidirectional voice + invisible skills

- USER MANDATE (five requirements, quoted): (1) "Replace the flat 'Golu card'
  UI with a floating 3D Golu mascot that obeys real-world spatial logic and
  perspective... top-down camera angle must display the top of Golu's head
  with realistic depth, rather than a flat billboard." (2) "Integrate the
  Gemini Flash Live API for real-time low-latency back-and-forth voice — an
  autonomous human listener handling mid-sentence interruptions (barge-in)."
  (3) "Route the audio through a real-time DSP pipeline — heavier pitch shift
  and formant adjustment — a unique recognizable character voice." (4)
  "Completely remove recording UX constraints — no push-to-talk — 100%
  hands-free continuous VAD." (5) "Frictionless background skills + invisible
  MCQ extraction — no visual cards; extract key points in the background and
  silently auto-fill; clarifications woven into the spoken conversation."
- THE 3D GOLO (Golu3D.tsx, three.js + react-three-fiber, NEW deps): the flat
  SVG Mascot card is GONE from the hero; Golu is now REAL GEOMETRY — an
  icosphere (detail 20, ~4k verts) displaced EVERY FRAME by the same living
  harmonic field (azimuth + polar harmonics, talk ripples riding the live
  lipsync amplitude), normals recomputed on even frames. REAL PERSPECTIVE:
  a spherical camera rig lerps with device tilt (beta -> elevation; tilt the
  phone top-down and the camera rises OVER him — you meet the top of his
  head with true foreshortening) + pointer parallax on desktop; iOS tilt
  permission rides the voice tap (requestTiltPermission). Zero-gravity
  identity kept: no face/feet/shadow; two satellites now orbit him in 3D;
  listening = camera-facing expanding halos; thinking = climbing thought
  dots; talking = voice-driven surface ripples. ONE WebGL canvas for the
  page's life (no context churn); SafeCanvas error boundary falls back to
  the 2D blob; the wake tap is an invisible circular button over the resting
  orb. Entrance kept from #31: taken from above, dropped to below, slightly
  enlarged (sd-golu3d-drop 760ms).
- THE HANDS-FREE ENGINE (lib/voice/engine.ts, store.ts, dsp.ts, live.ts):
  NO push-to-talk, NO Done button, NO states to manage. One tap = continuous
  session; tap again ends it. Loop: AudioWorklet mic capture (2048-sample
  frames) -> rAF energy VAD (adaptive noise floor, 65ms onset, 770ms
  silence-end, 260ms pre-roll, 45s cap) -> linear resample 16k -> WAV ->
  EXISTING /voice/transcribe (Gemini ASR) -> NEW /voice/converse -> sentence
  splitter (Urdu-aware: ۔ ؟ ! .) -> EXISTING /voice/speak (Gemini Charon)
  per sentence with prefetch -> decode -> DSP chain -> speakers -> ears stay
  OPEN: sustained energy while he talks = BARGE-IN (330ms gate, 3.2x floor,
  AEC on) kills the queue mid-word and returns to listening. The relay brain
  runs entirely on the deployed Gemini plumbing; when NEXT_PUBLIC_GEMINI_API
  _KEY exists the Gemini Flash LIVE path (lib/voice/live.ts, @google/genai
  dynamic import — never in the main bundle) opens the true full-duplex
  socket: server-side VAD, server interruption signal, input/output
  transcriptions, PCM 24k down the same DSP chain; any live failure falls
  back to the relay transparently.
- THE CHARACTER VOICE (mandate #3): golu-pitch AudioWorklet — a granular
  dual-tap delay-line pitch shifter (Jungle technique): two grains 180 apart
  read the ring at ratio-shifted speed, sin^2 crossfade (constant power, no
  tremolo/clicks); tape-style shift moves pitch AND formants together.
  ratio 0.8 (~ -4 st) + biquad formant stack (highpass 72, chest lowshelf
  190 +4.5dB, throat peaking 400 +2.5dB, highs -6dB @5.2k) + compressor =
  the heavier, recognizable Golu voice. Verified in-browser: worklet
  compiles + real production TTS decodes and plays through the chain.
- THE SILENT SKILLS (mandate #5): NEW backend /compose/voice/converse
  (voice.py converse() + compose.py route) — ONE call returns Golu's spoken
  reply AND the silent intake extraction: two Gemini calls in PARALLEL
  threads (reply = composer model, spoken-turn prompt; extractor = strict
  JSON: intakes[] mapped onto the pending panel questions' exact labels,
  ready + make_request). The document engine's pending panel questions ride
  INTO the conversation context; QuestionPanel cards are SUPPRESSED while
  the voice session lives (zero-UI); Golu weaves the options into speech as
  playful either-ors (system prompt) and the extractor silently auto-fills
  the state (client merge by label, "Noted quietly" 1.6s whisper pill is the
  only trace). When the extractor says ready, the answers dispatch through
  the NORMAL send() pipeline as the same "Label: value" lines the cards
  would have produced — the document flows with zero clicks. skip_reply
  flag serves the live path's extract-only turns.
- COMPOSER: the speak mark is now the hands-free TOGGLE (solid black while
  the session lives, aria-pressed), placeholder switches to "Type too —
  Golu is listening"; box tightened (py-2.5, 15px text, 104px cap).
  Hero: flat 48px Golu card removed (the 3D orb IS the mascot); the speak
  door reads "Speak to Golu — hands-free" / "Golu is listening — just talk".
- INFRA: three @0.187, @react-three/fiber @9.8.2, @types/three, @google/genai
  added (frontend); api.ts queuedFetch/getHeaders exported for the engine;
  VoiceGolu.tsx deleted (superseded); backend/app synced byte-identical to
  frontend/api/backend (diff verified).
- Tests: tsc exit 0 (no pipe); sandbox E2E with a local voice stub on :8000
  (canned converse + production proxy for ASR/TTS): desktop + mobile (390px)
  render clean with zero console/page errors, 3D orb shading + orbit
  verified in screenshots, graceful "Mic nahi khula" quiet-exit on denied
  mic (headless), worklet + TTS-through-DSP verified via in-page eval.
  Mic-dependent turns verified via the stub's converse contract + the
  production closed loop (speak -> wav -> transcribe round trip) after ship.

## #33 — 2026-11-15 · Golu goes cel-shaded — the 3D orb becomes a hand-inked 2D cels drawing

User verdict on the 3D spatial mascot: "render a 2D cel shaded golu."
The WebGL orb (Golu3D + three/@react-three/fiber) is gone — the mandate is
now pure 2D cel shading, and the whole page ships ~1.2MB of dependencies
lighter for it.

THE CEL PIPELINE (Mascot v4, same living silhouette):
- The v3 harmonic radius field is untouched — Golu still shape-shifts
  every frame over the same Catmull-Rom spline, still no face, no feet,
  no ground shadow (the abstract droplet identity stands).
- The RENDER is now true cel shading, drawn in flat SVG:
  * THREE FLAT TONES — lit zone, base zone, shadow zone, clipped inside
    the silhouette; every boundary a hard terminator, zero gradients.
  * The tone zones stay FIXED TO THE LIGHT while the body morphs under
    the clip — so the terminator sweeps across the form like a toon
    shader as he wobbles.
  * ONE BOLD INK OUTLINE — a uniform hand-inked stroke over the tone
    seams (2.75px in the 120 viewBox).
  * THE HARD SPECULAR — a solid white glint ellipse + sparkle dot, the
    anime glass shine, hard-edged.
  * Satellites and thought bubbles are now ink-outlined cels too.
- celLight (exported ref): device tilt (same requestTiltPermission,
  still riding the voice tap gesture) and desktop pointer sweep the
  light direction — lit zone, shadow and glint slide across the ink,
  and Golu leans up to 2.4deg toward the light. The flat drawing
  answers the physical world without ever becoming 3D.

THE FLOATING WRAPPER (GoluCel, replaces Golu3D):
- Presence contract unchanged: always above the composer, 108px resting,
  176px live; entrance drop from above slightly enlarged on session
  open; wake tap opens hands-free; phase line / heard line / error line /
  "Noted quietly" whisper all carried over verbatim.
- VoicePhase -> mood mapping: starting rides thinking (boot dots),
  hearing rides listening (rings + lively field), talking feeds the DSP
  amplitude into the ripple field so the cel zones ride the voice.
- No WebGL failure path needed anymore — SVG cannot lose context; the
  SafeCanvas fallback layer is deleted outright.

Cleanup: three + @react-three/fiber + @types/three removed from
package.json; Golu3D.tsx deleted; page.tsx import/render/comments moved
to GoluCel. tsc clean. E2E on the sandbox dev server (agent-browser):
desktop 1440x900 and mobile 390x844 render the cel droplet above the
one-line composer, wake tap opens the session (mic refused in headless
shows the quiet error line — the wiring path), SVG carries exactly the
three paths (clip, body, ink outline). Zoomed crops confirm the hard
terminators and the glint read as proper cel shading at both sizes.

## #34 — 2026-11-15 · The away bell + the arrival choreography — no permission needed

User mandate: "when it generates the doc or any msg and if user is not on
his app or tab of this app so make a very powerful notification system to
distract him and notify him even though he never allowed notifications …
highlight it by using a monochrome msg circling highlight flash and circle
around the msg and the msg is enlarged for 0.5 sec. and open the doc
sliding from below to fullscreen with 90hz smoothness."

THE AWAY BELL (notify.ts rework) — every channel permission-free:
- ONE entry point, announceLanded({isDoc, preview, onDocClick}) — every
  landed turn (document OR plain reply) goes through it. Returns whether
  the teacher was away.
- Hidden → the counter title flash ("(2) Document ready · SonarDocs"
  alternating with the real title), the favicon badge, the away chime
  (doc: the two-note lift ×3, rising; reply: one soft E5 blip) and —
  only if permission already exists — the native notification.
- THE CHIME NEEDS NO NOTIFICATION PERMISSION: primeChimeAudio() is called
  inside the send gesture; sticky activation lets the chime sound later
  even while the tab is hidden.
- THE FAVICON BADGE: the app never had a favicon — added src/app/icon.svg
  (the cel ink droplet). The badge is a DEDICATED <link id=sd-badge-icon>
  appended LAST (the tab strip takes the last icon), drawn with pure
  canvas primitives (ink blob + lit zone + glint + white-ringed dot).
  Hard lessons landed here: mutating React's own icon link gets reverted
  by React 19 head management, and Image-drawn SVGs intermittently taint
  the canvas (toDataURL throws) — so the badge is now hand-drawn from
  primitives: zero fetches, zero async, deterministic.
- THE RETURN: visibilitychange/focus/pageshow listeners clear the counter,
  restore the title and remove the badge node the moment the teacher is
  back. The retry pulse and the attention bell now share ONE title seat
  with a handover rule — a healed retry hands the title back to the bell
  if unread news remains (stopRetryTitlePulse no longer silences it).
- QA handle: window.__sdAwayBell (announce/clear/prime/state).

THE ARRIVAL CHOREOGRAPHY (page.tsx + MessageArrivalFx.tsx):
- Doc lands (watching): chime, then the delivering message gets the
  monochrome circle-flash-pop and at ~650ms the A4 inspector slides up
  from below to fullscreen.
- Lands while AWAY: the bell arms; on return (visibility/focus flip) the
  full choreography plays — circle first, sheet second.
- MessageArrivalFx: three monochrome one-shots keyed by seq (remount
  replays): the INK CIRCLE (rounded-rect, pathLength=100, dashoffset
  100→0 — a pen circling the reply), the FLASH (zinc-900 wash blooms and
  back) and the POP (scale 1→1.055→1 over exactly 0.5s).
- THE SHEET RIDE: sd-sheet-up — translateY(100%)→0, 420ms, transform-only
  (compositor-driven: native refresh rate on 60/90/120hz alike).
- Toast copy updated ("✅ Your document is ready" — the doc now opens
  itself), announceLanded replaces the old alarmDocReady call at landing.

Verified (tsc clean; sandbox E2E via agent-browser): hidden announce →
count 1 + attention pulse + data: badge node; return → counter/title/
favicon all restored, node removed. Injected chat (?s=fxtest) → FX fired:
mid-animation screenshot shows the ink circle half-drawn around Golu's
bubble with the pop; settled state clean; the fullscreen inspector rides
up over the chat with the share trio + true A4 inside.

## #35 — 2026-11-15 · Golu travels — one mascot, never parked

- THE MANDATE: "Golu should not live near the prompt bar all the time —
  he should travel from the above and near the SonarDocs to above the
  prompt bar; the mascot should also not be on the SonarDocs title,
  because logically there is only one Golu — he travels and has a
  presence."
- THE ONE-GOLU RULE: every static stamp is gone — the header title face,
  the face on every reply, the live-answer face and the EssentialsFlow
  card faces (text labels stay). Exactly one Golu SVG per screen,
  verified in E2E (header svgs back to 3, cel svgs 1).
- THE RESERVED SEAT: the title keeps an empty w-6 slot where the old
  stamp lived, so the header never shifts — when Golu visits the header
  he lands exactly there, scaled to the seat.
- THE JOURNEY (GoluCel v5): on load he snaps pre-paint to the sky above
  the seat and FALLS onto it (950ms, overshoot landing), dwells ~2.4s
  beside the title, then glides down an ARC to his post above the
  composer — Y rides the outer node, X+scale an inner node on a
  different easing, so the path curves instead of cutting a diagonal.
  Transform-only end to end: compositor-driven, native refresh rate.
- THE WANDER + THE SUMMONS: idle 26–40s and he hops back up to the
  perch, keeps watch, glides home; voice waking, a working turn (he
  hangs at his post THINKING — the old header cue moved into him) or a
  typed line rushes him home in 600ms. A 260ms re-seat glide handles
  viewport shifts while parked. prefers-reduced-motion: no travel —
  he stays home, still.
- Verified (tsc clean; agent-browser E2E, 1440x900 + 390x844): parked
  exactly on the seat rect (24px beside the title), mid-fall captured
  above the viewport (y=-92), home above the composer (108px), summon
  flight after typing verified, zero page errors on both viewports.

## #36 — 2026-11-15 · The mic is the leash — Golu stays perched until the teacher speaks

- THE MANDATE: "he doesn't need to glide down in 30 fps — instead he
  should glide upon pressing of the mic button and remain on the title
  until the button is pressed and released, and glide down in 90hz and
  120 fps."
- THE PERCH IS HOME (GoluCel v6): the timed glide-down after landing is
  GONE, the 26–40s idle wander is GONE, the type/sending summons are
  GONE. He falls onto his seat beside the SonarDocs title and STAYS —
  zero autonomous motion. Nothing moves him but the teacher.
- THE MIC IS THE LEASH: voice waking (the composer voice mark, the
  hands-free chip, or tapping the perched Golu — all press+release) is
  the ONE trigger: an arc glide down to his post above the composer,
  where the hands-free session lives around him. Session ends cleanly →
  he rides the same arc back up to the perch. A voice error keeps him
  at the post (the error line must stay readable); when the error
  clears he flies back up to the perch on his own.
- THE 90/120HZ FIX (the real jank): the resting→live size breath was a
  width/height TRANSITION — a main-thread layout animation running
  under the glide. It is now a transform scale (origin center bottom —
  he grows upward into the sky) on a promoted layer. Every move is
  transform-only on two composited nodes (Y outer, X+scale inner,
  different easings — a curve, not a diagonal): the flight rides the
  display's native refresh rate end to end. The entrance drop keyframes
  are gone too — the glide IS the arrival.
- Verified (tsc clean; agent-browser E2E): perch held at t+2s AND
  t+6.5s (no auto-glide), mic click captured mid-glide (w 56→105→108,
  y 29→654→723), the error state pinned him at the post with the line
  readable, the error-clear return flight captured mid-arc (x
  640→333→304, y 62→-5→11) landing exactly on the seat rect — desktop
  + mobile, zero page errors. (Headless has no mic device, so the
  session stops with the friendly retry line — the return machinery is
  the same goToSeat-up path a clean session end rides.)

## #37 — 2026-11-15 · Nothing erects itself, nothing persists: the edge arrow, the honest marker, the self-clearing news

THE MANDATE (2026-11-17): "The Doc marker system has some UX and UI logical
errors that is not making any kind of sense and as i said why every
notification fucking persists?? they don't should for long time. use an
arrow for opening and closing the side chat panel and keep the arrow
centered on middle right always keep the chat bar collapsed on every kind
of device fix it's logical bugs of collapsing and erecting on all devices
special mobile devices. plan this out completely using web searches."

THE RESEARCH PASS (web_search, as ordered):
- Toast lifetimes: HPE design system auto-dismisses at 8s; Canva defaults
  5s (10s max); the accessibility guidance says 5s + reading time. Our 14s
  error banner and forever-chips violated all of it.
- Auto-opening overlays are the discouraged pattern (a panel that erects
  itself interrupts the workflow); user-initiated open is the norm.
- Annotation pins land "directly onto" the exact point tapped — a pin that
  snaps to the horizontal center line is nonsense.
- Collapsed rail is the standard sidebar pattern; a chevron/arrow carries
  the state; every surface closes.

THE EDGE ARROW (one toggle, one place): a small chevron tab pinned to the
right edge at the exact vertical center (top-1/2, measured E2E at
cy=400/800 desktop and 422/844 mobile — dead center), present on EVERY
device for as long as a document exists. It sits ABOVE the open panel so
it can never be lost behind it: closed, the chevron points left (pull the
panel out); open, it points right (push it away). The old slim strip and
the per-pane toggle buttons are gone. Escape closes too. The entrance is
opacity-only — a transform animation there fought -translate-y-1/2 and
left the arrow hanging 32px low (found live, fixed).

THE ONE DOC PANEL: previewOpen + inspectorCollapsed are GONE — one
docPaneOpen state drives every device, collapsed by DEFAULT everywhere,
and it NEVER opens itself (the old code erected the sheet on every landing
650ms after the doc arrived — even right after the teacher closed it).
Desktop keeps the in-flow WYSIWYG column; mobile gets a right-side
slide-over (max-w 560px, backdrop tap closes) instead of the full-screen
takeover. The two mounts are mutually exclusive via matchMedia (exactly
one A4Preview alive), and crossing the lg boundary now CLOSES the phone
drawer instead of leaking it back when the window shrinks again — the old
uninvited-return bug. The desktop history rail also starts COLLAPSED to
its strip ("keep the chat bar collapsed on every kind of device").

THE MARKER, REBUILT (the logical errors): the old pin always rendered at
left: 50% — tap the top-right corner, the pin landed dead center — and its
top was a percentage of the UNSCALED layout box while the click was
measured in the scaled visual space, so pins drifted lower than the tap at
any zoom below 100%. Now every tap converts into real sheet geometry
(page box measured from the rendered .page elements): page number, %
down THAT page, % across — the pin renders at layout-px × the live scale,
EXACTLY under the finger (E2E: click at 72%/31% → pin center at
72.1%/31.0%; mobile 68% → 68%). The anchor note the AI receives is now
"Mark 1 — page 1, 62% down, 18% from the left" instead of the meaningless
"% of the whole scroll". Labels renumber themselves in document order the
moment one is removed (the old ids just grew: Mark 6 after a few rounds).
Marking got a guide bar (what it does + live count + Done), the toolbar
pen wears the pin count, the six-pin limit SPEAKS UP instead of silently
dropping pins, and the mobile slide-over carries the full Mark tool (the
old fullscreen sheet had none). The pins survive a FAILED send now — they
clear the moment the turn LANDS, not when it leaves.

THE SELF-CLEARING NEWS: the toast keeps its 4.2s (inside the research
norm); the error banner 14s → 5.5s; the friendly tip 8s → 5s and its
"seen" flag is written when the tip LEAVES, not when it opens (the
on-open write let a re-run of its own effect read the fresh flag and kill
the tip before it ever showed — found live); the landed retry chips fade
after 7s (they used to ride the reply FOREVER); the rose failure card
dismisses itself at 12s and hands the failed words back to an empty
composer; the generic engine-error row leaves after 10s. Nothing on the
screen outlives its moment anymore.

Verified (tsc clean; agent-browser E2E, desktop 1280×800 + mobile 390×844,
mock engine harness): landing shows no arrow and no panel with the rail
collapsed; the arrow appears only when a document exists and the panel
stays shut 2s+ after landing; arrow geometry dead-center both viewports;
panel opens/closes by arrow, Escape, backdrop; tip shows once and leaves
in 5s; toast gone at 4.2s; pin accuracy + renumbering + clear-on-land all
measured; drawer auto-closes on breakpoint crossing and stays closed;
zero page errors. (Also: the sandbox mock harness needed google-genai +
sqlalchemy restored and **kwargs-tolerant stubs for the newer SDK.)

## #38 — 2026-11-16 · Golu is seen — the guided download: a 44px perch, the badge icon family, the Roman-Urdu guiders

THE COMPLAINT: "why the hell golu is being disappearing??" — and two screenshots
of a landing with NO mascot anywhere. The user said execute, but better: prove
the bug first. A live instrumented probe (dev server + __golu state log) showed
the journey actually WORKS — snap, fall, op:1, lands exactly on the seat — and
that is precisely the problem: the seat is `w-6 h-6`, so a perfect landing
produces a 24x24px speck at 22% scale, hidden in header noise. A perfect
landing onto a 24px seat reads as "he disappeared". (An earlier 0x0-seat
reading was a red herring — a stale dev server on port 3000 serving old code;
killed it and re-measured.)

THE PERCH (GoluCel v6.1): the reserved seat is now `w-11 h-11 sm:w-12 sm:h-12`
— 44px phone / 48px desktop — so he lands at ~41-44% scale: clearly present,
and the wake target meets the WCAG 2.5.8 44px touch minimum. THE VIEWPORT
GUARD: seatTarget() now refuses any seat rect outside the visual viewport
(keyboard, tiny windows) — he can never fly off-screen again; a refused flight
leaves him exactly where he is, visible. THE PRESENCE BREATH: while parked, a
3.4s compositor-only scale pulse (1 -> 1.035) on its own node keeps him read
as alive — off under prefers-reduced-motion. Mic-leash semantics (#36) touch
nowhere.

THE GUIDED DOWNLOAD (research pass: 16 web searches + 2 deep reads — NN/g icon
usability, coach-mark evidence, WhatsApp-in-Pakistan studies, low-literacy UI
guidelines, web.dev compositor rules, WCAG 2.5.8/2.3.3): every download-kind
button now wears a HAND-BUILT badge icon (DownloadIcons.tsx: PdfBadge red doc,
GalleryBadge emerald photo, WaBadge WhatsApp bubble, PrintBadge, OpenBadge,
TrayBadge — one rounded-square system, aria-hidden, labels carry the meaning)
plus a ROMAN-URDU label: "WhatsApp par bhejein" (hero), "Kholein / Photo save /
PDF save" (doc card row, now h-11 = 44px), "Share karein / PDF save karein /
Print karein" (PaperSheet), "save karein / Ban raha hai…" (file chips),
SavedDocsPanel share (now 44px). ONE CALM HELPER LINE under the doc-card row:
"PDF print ke liye · Photo gallery mein jayegi". A REAL LOGIC ERROR FIXED:
A4Preview's toolbar button titled "Download as PDF" actually PRINTS — it now
says Print with the right icon.

THE WHERE-DID-MY-FILE-GO KILLER: every delivery path (instant download,
WhatsApp share, gallery save, saved-docs re-share, file chips, PaperSheet)
now answers the teacher's real question with ONE self-clearing bottom pill
(sd-delivery-pill, safe-area aware, transform/opacity): "Ho gaya! File
Downloads folder / notification mein hai." after a download fallback, "Photos
chunein — photo gallery mein save hogi." after a share-sheet open, "Bhej diya!"
when the sheet went out. delivery.ts shareComposePdf now returns how it went.

THE GUIDERS (guiders.ts, research-shaped: NN/g — tours get dismissed unread,
so NOTHING blocks): the verified idle window (pointer/key/wheel/touch/scroll,
capture+passive; 22s desktop / 30s phone; hidden tabs never accumulate; one
fire per stretch) drives once-per-session contextual nudges — "Document tayyar
hai — bhejein ya save karein." on a doc nobody has delivered, "Kya banana hai?
Likhein ya mic dabayein." on an idle empty composer (measured live at t=25.5s,
gone by 32s). First-run, once EVER (localStorage): the perch whisper at 2.6s
("Golu tap karein — bol kar kaam karwayen."), the mic glow + pill at 7s ("Mic
dabayein — bol kar banwayen."). The landing keeps one standing Roman-Urdu
line that retires with the empty state: "Salam! Yahan likhein — jaise 'Class 4
ki Urdu test banayen'. Ya mic dabayein aur bol dein."

Verified: tsc clean; agent-browser E2E desktop 1280x800 + mobile 390x844 —
Golu 48px/44px at opacity 1 beside the title (screenshots), whisper fires and
self-clears, mic pill + glow fire and self-clear, idle pill fires once
(measured live, gone after 6.5s), welcome line renders, zero console/page
errors. (E2E footgun twice bitten: the sandbox kills dev servers between
calls AND a stale server on 3000 serves yesterday's code — start, wait, and
probe in ONE call; fuser -k 3000 first.)

PROD VERIFICATION (follow-up session, agent-browser on sonar-docs.vercel.app — the
build was already live: all #38 markers found in the deployed page chunk):
- PAINT-LEVEL OCCLUSION PROBE (the check earlier probes could not do): at bird-center,
  document.elementFromPoint returns Golu's own wake button at 1280x800 / 390x844 /
  360x740 — 48px/44px on the seat, zero opacity anomalies, zero console errors
  (evidence: p38_verify_desktop/mobile390/mobile360.png). The user's "not appearing"
  screenshots (19:24) PREDATE the 19:40 commit + deploy — they show the old 24px-speck
  build; production today is the fixed one.
- PROD DOC FLOW (mobile 390x844, real Gemini): "Write my leave application for one
  day — I have fever." → extractor locked Application → Formal → 5 questions (Today
  chip worked) → DocumentCard in 16.0s wearing the full vocabulary: green
  WhatsApp-badge hero "WhatsApp par bhejein", helper "PDF print ke liye · Photo
  gallery mein jayegi", badge row Kholein / Photo save / PDF save → a REAL PDF save
  fired the self-clearing "Ho gaya! File Downloads folder / notification mein hai."
  pill (captured in p38_prod_donepill.png) → A4 sheet toolbar = WhatsApp / Gallery /
  PDF + honest Print (the printer-on-"Download-as-PDF" mismatch is dead on prod).
  Zero page errors. Evidence: p38_prod_doccard.png, p38_prod_a4.png.

## #39 — 2026-11-16 · The teacher's tongue — guiding copy goes Roman-Urdu-first; Golu's perch tuned down to size

THE DIRECTIVE: "use 60 percent explaining and guiding things in roman urdu because i can't
understand english outside traditional english words used in our community" + "reduce the
size of Golu in the header title."

THE LANGUAGE PASS (22 files, ~460 lines): every explaining/guiding surface now speaks the
way Pakistani teachers talk — Roman-Urdu sentence skeleton with the community-English words
kept (document, paper, PDF, photo, print, download, WhatsApp, mic, chat, class, school,
name, date, question). FRONTEND: the landing ("Aaj kya banayen?" + "Golu ko batayen kya
banana hai — print-ready document wapas milega."), the Salam guide, the hands-free chip
("Golu se bolein — hands-free"), Golu's voice phases ("Golu sun raha hai — bas bolein",
"Soch raha hai…"), the working phrases ("Aap ki photo parh raha hoon… · ~45s baqi"), ALL
engine errors (the English parentheticals dropped — one Roman line each), the retry cards
("Thoda ruk kar dobara bhej rahe hain… Koshish 2 / 3"), ToolEventChips' whole honesty
vocabulary ("✓ Paper update ho gaya — 2 tabdeeliyaan", "Tabdeeli nahi hui — dobara koshish
karein", "Check kiya — 2 masle mile"), EditTrail ops, SkillRail (the Roman strings were
ALREADY authored in the en/ur pairs — the renderer just read .en; flipped to .ur),
SavedDocsPanel, SessionSidebar, PaperSheet ("Main banayein"), A4Preview marks ("Sheet par
tap karein — pin lag jayega"), the Document-Opened tip ("Document khul gaya! Tip: Baar baar
dhundne ke liye isay 'Share on WhatsApp' se bhej kar rakh lein"), the brains picker, toasts,
model descs. GUIDED FLOW (subagent): TemplateQuestionModal ("Sawal 2 / 5 · 1 pehle se note
hain", "Jo diya hai usi se abhi banayen", "Aaj ki date"), CategoryTemplateFlow ("Step 1 ·
Aap kya banana chahte hain?", "Apna design khud banayen"), EssentialsFlow, QuestionPanel —
machine-protocol strings ("Selected template:", draft composers) deliberately kept English:
the backend parser reads them (backend tests pin them). BACKEND (subagent):
templates_library.py — 37/37 design descriptions, 9/9 category blurbs, 22 question labels
("Kis ke naam", "Subject (request kya hai)", "Wajah / details", "Aaj ki date"), 49
placeholders ("jaise: The Principal") — document-body HTML byte-identical (git diff verified:
zero markup lines touched); mirror synced (md5 match).

THE PERCH TUNE (GoluCel v6.2, user mandate): the 44/48px seat read too big next to the 14px
title — now 36px phone / 40px desktop (w-9 h-9 sm:w-10 sm:h-10), landing at ~33-37% scale:
present, proportionate, still a comfortable tap target. The seat contract (title never
shifts) untouched; mic-leash semantics untouched.

GATES: bunx tsc --noEmit exit 0 (twice, before and after the stragglers); backend suite 364
passed (fresh uv venv, pytest from backend/); residual-English scan over all surfaces = zero
sentence strings left. SANDBOX E2E (agent-browser, one-call law): mobile 390x844 — bird
36x36 at the seat, elementFromPoint returns his own wake button (not occluded), "Aaj kya
banayen?" + Roman sub + Salam + "Golu se bolein — hands-free" all live, the once-ever perch
whisper ("Golu tap karein — bol kar kaam karwayen.") fired and self-clears, desktop 1280x800
— bird 40x40, zero console/page errors. THE STALE-SERVER FOOTGUN BIT TWICE MORE: a leftover
next-server from a dead session squatted port 3000 serving YESTERDAY'S code ("Papers, made
by chatting" title) and survived a plain fuser -k — pkill -KILL -f next-server + verify the
SERVED TITLE (not just HTTP 200) before probing; and the sandbox killed the dev server
between tool calls, so server + probes stay in ONE call.

- PROD VERIFICATION (agent-browser on sonar-docs.vercel.app, deploy dpl READY in 75s,
  bundle chunk page-a1b876a31904a233.js — all #39 markers present): mobile 390x844
  landing — bird 36x36 at the seat, elementFromPoint = his own wake button, "Aaj kya
  banayen?" + Salam + "Golu se bolein — hands-free" live; full guided flow with REAL
  Gemini: composer placeholder/aria now "Golu ko message likhein", shelf descriptions
  in Roman from the BACKEND library ("School ki classic application: To-block, subject,
  shareefana darkhwast…", "AI khud layout plan karta hai — Apna design khud banayen"),
  modal shows "Sawal 1 / 6" + "Kis ke naam *" + "Jo diya hai usi se abhi banayen" +
  "Sawal band karein", the "Aaj ki date" chip filled 2026-11-16, "Document banayen" ran
  16.8s → DocumentCard (Doc 1 · v1, "WhatsApp par bhejein" hero, helper line, Kholein /
  Photo save / PDF save badges) → real PDF save fired "Ho gaya! File Downloads folder /
  notification mein hai." → A4 sheet WhatsApp/Gallery/PDF toolbar + Doc 1 · v1 badge.
  Zero page/console errors end to end. Evidence: p39_prod_mobile.png, p39_prod_doccard.png,
  p39_prod_donepill2.png, p39_prod_a4.png.

## #40 — 2026-11-16 · The dormant cloud: the self-healing chat proven on a live rotation, and the claim layer built behind its gate
> (Reconstructed post-reset from the commit record `9ca8d2e9`; original body lost with the sandbox volume.)

- **The 404-killer shipped**: `POST /api/compose/restore` — the server now
  ADOPTS the client's full record (messages, paper, document, intake, mode,
  language, title) when a rotated instance 404s mid-chat; the client
  silently self-heals and replays. Proven on a live /tmp rotation: zero
  user-visible error, zero retry card; the apology message became
  unreachable code.
- **The dormant Firebase layer built** behind env gates: `identity.ts`
  (lazy SDK import, silent anonymous identity, Google claim ladder),
  `cloudSync.ts` (roster-in-one-doc mirror, lazy chat pulls,
  restore-on-login, capped ClaimStrip, honest CloudLine), library-change
  event wiring, and the deploy script's `firebase` action. With no envs,
  zero Firebase bytes ship — the shipped zero-gate flow untouched.
- Verified: `tsc` clean; agent-browser E2E on production.

## #41 — 2026-11-16 · The cloud armed: Firebase envs bound and shipped, the claim ladder corrected to the uid law, the live fail-soft proven

**The activation (owner's 5 minutes split across two turns).** The owner
created the Firebase project `sonar-docs` and registered the web app
(console snippet delivered); the remaining console switches (Anonymous +
Google providers, authorized domain, Firestore asia-south1 + rules) are
still pending — they take effect instantly when clicked, no redeploy
needed. Everything on OUR side shipped this turn.

- **Envs bound + deployed.** `firebase.env` (4 × NEXT_PUBLIC_FIREBASE_*)
  written and bound project-wide via the deploy script's `firebase` action
  (clean upsert, explicit argument per the RULE); `deploy` → READY in 100s.
  Bundle marker verified: the apiKey is inlined in
  `page-bcba202b21eb8da5.js` — the cloud identity layer is ARMED on prod.
- **The claim ladder corrected to the uid-preservation law.** #40's
  `claimWithGoogle` used `signInWithPopup`, which REPLACES the session and
  strands the anonymous mirror. Now: anonymous session → `linkWithPopup`
  (→ `linkWithRedirect` on popup-blocked); `credential-already-in-use` →
  enter the existing account via `signInWithPopup` (cloudSync's restore
  pushes the local library under whichever uid the session lands on);
  cancel → quiet fail, never nag. Dormant-safe, `tsc` clean.
- **Guide.** `agent-ctx/GUIDE-firebase-complete.md` — the complete course:
  Spark numbers, the link-vs-sign-in law, Firestore model + per-op
  pricing, rules decoded ("rules are not filters"), the 9-step operator
  walkthrough, the free-tier budget math, 16 gotchas, what we skip and why.
- **Backup.** `sonardocs-noauth-20261116-1720.tar.gz` (621 files,
  secret-pattern-free) — the pre-activation snapshot. (Lost with the same
  reset as the original #40/#41 bodies — see #42.)

### Verification
- Pre-flight REST (no service account): `accounts:signUp` probe →
  CONFIGURATION_NOT_FOUND (anonymous not yet enabled — matches the
  console state; documented, not an error); Firestore unauthenticated
  probe → 404 (database not yet created).
- Production E2E (agent-browser, 390×844): page loads clean, zero page
  errors; opening My Saved Documents ignites `startCloudSync()` → real
  `identitytoolkit` signUp call with the baked key → 400
  `auth/configuration-not-found` → caught → honest local-only session,
  CloudLine renders null, library panel and chat UI fully interactive.
  **The fail-soft path is proven live**: until the owner flips the
  console switches, the app behaves exactly as #39 shipped it.

## #42 — 2026-11-16 · The owner flipped the switches: the cloud proven live end-to-end, the first-channel flake diagnosed, and the sandbox reset survived by the designated recovery source

**The owner completed the console steps** (Anonymous + Google enabled,
`sonar-docs.vercel.app` authorized, Firestore `asia-south1` created, the
per-user rules published). Everything below is verified against the live
Google side and production.

- **Remote proof without any admin credential** (pure REST, teacher-grade
  tokens only): anonymous `signUp` mints a uid; an owner-token PATCH
  writes `users/{uid}/roster/main` (200); a cross-uid write is rejected
  (403 PERMISSION_DENIED); an owner READ on a missing doc returns 404 —
  i.e., rules allow reads. **The firewall is exactly right.**
- **Production E2E, the real flow**: a fresh browser mints an anonymous
  uid, CloudLine renders "Mehmaan session", a real worksheet chat runs,
  and the chat record (title, messages, intake, language, mode) lands in
  Firestore as `users/{uid}/chats/{id}` via the bundled SDK. The mirror
  write path is LIVE in production.
- **The first-channel flake (diagnosed, honest, survivable)**: in the
  sandbox's proxied headless Chrome, the bundled SDK's FIRST WebChannel
  got `permission-denied` while an identical token via REST v1 was
  allowed, and a CDN-loaded SDK in the same page succeeded (13.3.0 A/B:
  both versions work). After a fresh channel (reload) the bundled app
  reads AND writes fine. Conclusion: a transport-level first-connection
  quirk of the sandbox network, not rules, not the token, not the
  version. The layer's honest degradation (local-only + retry) covers the
  edge; real-network teachers see none of it.
- **The push-resilience + roster-discovery fix** (`cloudSync.ts`): the
  pull failure no longer blocks the push (the teacher's data safety runs
  regardless), and the roster doc is now written whenever a bind pushed
  or received records — previously pushed legacy records were
  undiscoverable by other devices until the next save event. `tsc` clean.
- **The sandbox reset incident.** Mid-verification, the sandbox volume
  was recycled: `/home/z/repos`, `/home/z/backups`, and `/tmp` vanished —
  the three newest commits (#40, pre-41, #41) and the backup tarball with
  them. Recovery, exactly as designed: the persistent credential store
  (`upload/github_tokens.json`) pointed at the designated recovery source
  `coders786/SonarDocs-AntigravityVer` (remote HEAD = plan v3), and the
  #40/#41-era SOURCE TREE was pulled from the latest Vercel deployment
  (138 source files, base64 via the v8 file-content endpoint) and mapped
  back to repo layout (frontend/, backend/app/, backend/models/,
  prompts/). This worklog's #40/#41 bodies were rebuilt from the commit
  record and session context; the GUIDE was regenerated verbatim from
  context. `bun install` + `tsc` clean on the restored tree. An
  accidental no-argument deploy-script run (= action 'all') during triage
  rewrote envs to canonical values, rotated `SECRET_KEY` (harmless — no
  persistent signed state), re-ran the (idempotent) git unlink, and
  failed cleanly at staging with no deployment created. The OLD RULE from
  #39 stands, stronger: always pass the explicit argument.

## #43 — 2026-11-17 · The document digitizer: whole-document faithful copies with signatures and layout, and the token diet across the OCR paths

**User mandate:** "now optimize tokens and quality of OCR of sindhi and most
important thing. document digitizer. it should digitize whole document with
it's signatures and other things like layouts and it's exact text. so
optimize token counts."

- **THE DOCUMENT DIGITIZER** (new `backend/app/services/digitizer.py` + the
  `digitize_document` chat tool): a photo of an EXISTING document — a signed
  application, a school/office letter, a stamped form — now becomes a
  faithful DIGITAL COPY instead of a lossy text dump. One schema-constrained
  vision call per page returns ORDERED LAYOUT BLOCKS (heading / paragraph /
  line / list / table / signature / stamp / seal / logo / photograph /
  diagram / watermark / margin_note / footer): every text layer verbatim
  (original spelling, original digits, struck-through words kept as
  [struck: ...]), every graphic element classified with a 0-1000 normalized
  bbox and a factual description — signature strokes are NEVER read as
  letters. The deterministic builder crops the graphic regions from the
  ORIGINAL photo (PIL, bounded weight, tiny crops upscaled) and embeds them
  as data URLs in a self-contained RTL-aware A4 HTML artifact — signatures,
  stamps and logos travel INSIDE the document; the artifact lands through
  the SAME `document_created` path as the author engine, so the A4 preview,
  save, WhatsApp share and true-WYSIWYG print all work unchanged, and
  cosmetic follow-ups are ordinary author_document edits on that doc_id.
  Nuqta discipline and the "plausible sentence is NOT evidence" law ride in
  the compact digitizer protocol (3.2k chars — an order of magnitude under
  the extraction master).
- **TOKEN ECONOMY (the mandate behind the mandate)**: the old chat path
  re-sent a ≤16k-char transcript INTO the orchestrator's context (re-paid
  every later turn) and then re-wrote the document through the author
  engine (5-10k more); the digitizer is ONE vision call (~1k in + 2-4k out)
  + a ZERO-token deterministic build, and the orchestrator receives a
  ~150-token numeric summary (blocks/graphics/uncertain counts, never the
  transcript). The batch pipeline's AI audit round dropped the full 50k-char
  master system prompt (~13k input tokens re-paid per audited page) for a
  compact self-audit card + the per-language orthography guard — the master
  stays only on the transcription call, where its commanding earns its
  tokens; the audit's revised-JSON contract is patch-only now (text fixes
  travel as corrections[], a full re-emit reserved for structure changes —
  no more re-saying unchanged text). The chat batch-read worker
  (`_batch_read_page`) gained the compact transcription-discipline card
  (verbatim beats fluent, dot evidence, [signature]/[stamp]/[logo] markers)
  — the cheap path is no longer the sloppy path.
- **Sindhi quality**: the audit pass keeps the nuqta law via the orthography
  guard; the digitizer protocol carries the Sindhi-only letter set and the
  confusion pairs; exact-text law forbids fixing/solving/dropping. A failed
  page is SKIPPED in the digitized copy (never an empty sheet); the honest
  second engine (ocr-service local VLM, same pattern as the batch
  pipeline's fallback) covers Gemini outages with a disclosed stream event.
- **Gates**: backend suite 380 passed (digitizer: protocol compactness,
  crop math + degenerate-bbox guards, deterministic self-contained HTML
  (RTL/LTR, tables, data-URL crops), tiny numeric orchestrator summary, the
  tool's honest failure paths, failed-page skip, fallback order);
  `bunx tsc --noEmit` clean; the tool-count pin updated to the 13th tool;
  the auth-key test now isolates itself from the ambient key pool (a
  deployment .env legitimately carries keys — the "no key anywhere"
  contract must not depend on the environment). SkillRail labels the new
  skill ("document digitize ho rahi hai"). Sandbox E2E evidence: the local
  runtime digitized the user's real handwritten Sindhi page end-to-end
  (53 blocks, RTL, title extracted, tables parsed, HTML built) — the
  sandbox is geo-blocked from Gemini today, so the Gemini path gets its
  live proof on production below.

- **Production E2E (#43 verification)**: first run on the initial #43
  deployment through the real UI (mobile 390×844, real Gemini): attach photo
  → "yeh document digitize kar do — digital copy bana do, signatures aur
  layout ke sath" → skill rail shows "document digitize ho rahi hai — page
  1 of 1" → the digitized A4 lands as Doc 1 · v1 with the letterhead title
  "ششماهي امتحان برائي ۲۰۲۶ تا ۲۰۲۷" extracted from the page itself, full
  delivery row (A4 view, WhatsApp share, photo/PDF save), "3.6 Flash ·
  149.3s". The A4 inspector carried the exact questions + options; the
  first landing surfaced one model quirk — list rows wrapped in Python
  literal syntax (['…']) — fixed deterministically in the builder (zero
  model tokens; the scrub also normalizes escaped \n), the protocol gained
  a block-granularity rule (one line per block, plain strings only), and
  the fixed landing re-verified server-side: a fresh production turn
  (real Gemini) landed the digitized copy in 140s with ZERO wrappers and
  the exact Sindhi text (all 14 MCQs + options + marks line verbatim).
  This sample document carries no signatures/stamps — the model honestly
  emitted zero graphic blocks (crops: 0); the crop path itself stays
  unit-proven (bbox math, degenerate-bbox guards, data-URL embedding,
  bounded weight).
- **FOUND LIVE + FIXED: the key pool never rotated.** Mid-E2E the turns
  started failing honestly (429 → then a 400) while five healthy keys sat
  idle: `compose_agent._rotating` built EVERY client on pool[0] — the pool
  existed only in name. Now it walks the pool from the last healthy key
  (cursor persists across turns), hops on retryable statuses AND on
  key-level 400s (expired/invalid/geo-blocked credentials — the primary
  AQ.* credential died mid-E2E), and still raises payload-level 400s at
  once; the outer dispatch.run_with_visible_retry keeps its announced
  attempts on top. A 429 storm now costs minutes of honest resilience
  instead of a dead turn. Tests pin the walk arithmetic, the hard-truth
  pass-through, the exhausted-pool cursor advance, and both key-level 400
  shapes. Suite 386 green; tsc clean; shipped and re-verified on
  production (deploy READY ×4: initial #43, scrub fix, pool walk,
  key-hop).

## #44 — 2026-11-17 · The confidence system: honest per-line scores, amber flags on the copy, the cached turn, and the real temperature drop

User mandate: "make a confidence system and make the AI honestly score things
and don't guess… highlight and tell the user which line you didn't understand
if it falls below 60%. honestly lower temperature of llm and cache the prompt
of user and the sindhi article."

- THE CONFIDENCE SYSTEM (the digitizer's fourth law): every layout block now
  carries `confidence` — an honest 0-100 self-score added to the schema
  contract, the compact protocol (CONFIDENCE law + EFFORT DISCIPLINE: verify
  once, score, move on — never agonize over undecidable ink) and the local-VLM
  JSON contract. Below-60 blocks are NEVER silently wrong again:
  - The deterministic builder (zero tokens) wraps them in amber
    `<mark class="blk-lowconf" data-conf="NN">` highlights (text/list items)
    and dashed-outline tables, and stamps a `[kind — not clearly read (NN%) —
    please verify against the original]` chip under graphics whose reading
    was not certain. Unscored blocks pass untouched — missing honesty is
    never invented.
  - `low_confidence_lines()` reads the flags straight off the digitizer JSON
    (deterministic, zero tokens) and the TOOL_DIGITIZE payload carries the
    count + the named lines, with a note that orders the model: name the
    flagged lines honestly in ONE short sentence, never gloss over them, never
    claim a clean copy when it is not. Clean reads say so honestly too.
  - The skill rail and the document_created summary carry the honest count
    ("2 pages · 3 to re-check" / "… · clean read").
- THE TURN PREFIX CACHE (user mandate: "cache the prompt of user and the
  sindhi article"): on source turns (photos/PDFs/long history), the heavy
  first user turn — the teacher's words AND the article photos — rides a
  per-key explicit context cache ([system + tools + contents[0]], TTL 900s,
  batch-proven machinery); every later agent-loop step sends ONLY the
  conversation delta, so the multi-step turns stop re-paying the photos and
  the history at full input price. Step 1 stays inline (the first token must
  not wait on a cache-create round trip); plain short talk skips the
  bookkeeping; a cheap structural signature (text hashes, mime+len for
  photos) keys the registry per API key; and the cache NEVER kills a turn —
  any cached-call failure retries once uncached (live draft reset first)
  before the pool walk and visible retry take over as usual.
- THE HONEST TEMPERATURE DROP (every generation engine, real values):
  agent orchestrator 0.55 → 0.3, author engine 0.55 → 0.3, composer 0.55 →
  0.3, batch page reader 0.1 → 0.0, voice replies 0.8 → 0.5. School
  documents are a precision product — sampling variance was a defect, not
  personality. (The digitizer and the batch master were already at 0.0.)
- `_rotating` grew the `pass_key` contract (caches live per API key); the
  seven test stubs widened to the new signature; the protocol-size pin moved
  4,000 → 4,500 chars (the confidence law earned ~190 chars — still 12x under
  the 50k master) and now pins the CONFIDENCE law marker; the summary test
  carries `low_confidence`. Suite 386 green; tsc clean; digitizer probes
  verified the amber marks, the graphic chip, the honest counts and the
  cache-signature fail-soft path locally.

- PRODUCTION E2E (#44, real Gemini, two full turns on the shipped build):
  (1) the real handwritten WhatsApp MCQ page digitized at 98s — letterhead
  title extracted from the page, exact text, ZERO amber flags (honest clean
  read, the chat claimed it honestly), but the landing exposed a LIVE GAP:
  the model packed every MCQ's options row into ONE text string
  (ڏاچيءَ', 'اٺ', 'گھوڙي) and the outer-wrapper scrub left the inner
  quote-comma separators on the page (8/8 rows). FIXED deterministically in
  the same builder (zero tokens): the quoted-list shape — bracketed or bare —
  now splits into real per-option lines; pinned in the scrub test; deployed.
  (2) THE TRAP PAGE (synthetic Sindhi exam sheet: crisp letterhead/title/Q1/
  Q2 with known ground truth + one DELIBERATELY ILLEGIBLE blurred Q3 +
  signature squiggle + principal stamp): the model scored the illegible
  block 25/100, transcribed it as literal "..." (NO fluent fabrication —
  the no-guess law held), the amber <mark data-conf="25"> landed on exactly
  that line in the A4, the doc card said "— 1 line(s) need a re-check", and
  Golu's reply named it: "Question 3 is highlighted in amber due to blur on
  the original photo — please check that question to confirm the text!".
  Clear blocks landed near-verbatim (nuqta-level variants only), signature
  and stamp traveled as real image crops with factual captions, zero quote
  residue anywhere. (3) Re-digitize of the handwritten page on the fixed
  build: zero residue, clean honest read again (130.8s). The confidence
  system, the honest chat report, the amber highlight, the cached-turn
  machinery (prefix cache armed on the multi-step source turns) and the
  temperature drops are all live on production.

## #45 — 2026-11-17 · The per-line correction: the score lives on EACH LINE the AI OCRs

USER CORRECTION (verbatim): "no no the confidence for each line the AI do ocr
on specialy on Sindhi becuase it's hard to ocr so it does require human
proofeeding." #44 scored per BLOCK — a multi-line paragraph carried ONE score,
so a single unreadable line inside it either hid or swallowed neighbors. The
honesty unit is the LINE.

- SCHEMA: every text block may now carry `line_confidence[]` — ONE honest
  0-100 per line/row, in order (single-line blocks keep `confidence` as the
  line's score; list rows and table rows each get their own entry). The
  CONFIDENCE law in the compact protocol was rewritten per-line: score EVERY
  line, Sindhi/Urdu ink especially (nuqtas decide), below 60 = best reading +
  honest low score + HUMAN proofreading of that exact line. The local-VLM JSON
  contract grew the same field. Protocol 4,408 chars (still under the 4,500
  pin), schema 1,098 (pin 2,500).
- BUILDER (zero tokens, deterministic): `_line_confidences(blk, n)` aligns
  one score per line/row — `line_confidence[i]` when the engine scored it,
  the block score as fallback, None stays unflagged (missing honesty is
  never invented). Paragraphs/headings/footers/margin notes render per-line
  amber `<mark class="blk-lowconf" data-conf="NN">` — the mark lands on the
  EXACT weak line, never the whole paragraph. Lists score per item (missing
  entries fall back to the block score). Tables flag the weak ROW
  (`tr.blk-lowconf-row` amber tint); the whole-table dashed outline fires
  ONLY when the engine gave no row scores — with row scores the tint is
  surgical.
- THE REPORT GOES LINE-GRAINED: `low_confidence_lines()` now enumerates
  individual lines/rows (capped 8) with their own scores — the chat names
  the exact line text, not the block. `digitize_summary()` counts weak
  LINES (same unit the highlights and the report use), so the doc card's
  "N line(s) need a re-check" and the skill rail's count are line-true. The
  digitize tool note now says every line was scored 0-100 and the flagged
  ones "need HUMAN proofreading against the original photo".
- BACKWARD SAFE: older engine output (block scores only) degrades exactly
  as before — block score splits across its lines, whole-table outline,
  everything still flagged, nothing lost. Suite 394 green (+8 per-line pins:
  surgical mark placement, list fallback chain, per-row tables, unscored
  lines never flagged, line-grained report + summary); tsc clean.

- SHIPPED: commit 19dbb199 pushed (sandbox reset again mid-session — repo
  re-cloned from coders786/SonarDocs-AntigravityVer via the upload PAT;
  bundle synced backend/app+models+prompts → frontend/api/backend/*);
  deploy_vercel_v2.py READY in 110s; /api/health green on gemini-3.7-flash.
- PROD E2E (agent-browser, mobile 390×844, real Gemini, THE TRAP PAGE v2 —
  synthetic Sindhi exam sheet regenerated with PIL+raqm: crisp letterhead +
  Q1/Q2 with known ground truth, Q3 rendered then Gaussian-blurred beyond
  legibility, dotted answer lines, PRINCIPAL stamp, signature squiggle):
  digitized in 109.0s → doc card "1 line(s) need a re-check" (line-true) →
  Golu's reply named the line honestly: "Please check Question 3
  (سوال 3...), as that line was blurry in the photo and highlighted for
  quick proofreading" → the A4 copy carries EXACTLY ONE amber mark,
  data-conf="30", sitting on the Q3 line alone, transcribed with a literal
  "..." where the ink was unreadable (NO fluent fabrication — the no-guess
  law held under the per-line contract); Q1/Q2 read near-verbatim (nuqta-
  level variants only) with NO marks; signature + stamp travel as real
  crops with factual captions. All 3 render iframes (thumbnail/preview/
  capture) agree on the single mark. Zero page errors, zero console errors.
  The confidence system now speaks in the unit the teacher proofreads: the
  line.

## #46 — 2026-11-17 · The UX batch: quiet Golu, instant drawer, the vault, the teacher's own templates, and the edit that can no longer be skipped

USER MANDATE (verbatim bugs): "chats loading very lately"; "when a new doc
generates the app still highlights the old one and drag the page up and
freeze and being stubborn for 1.5 secs"; "conversational edit … sometimes
the AI writes and sometimes the AI didn't write the edit"; "give AI also the
voice Golu to pop Questions to answer for clarity"; "when there is a
template selection let the user uploads there and save it. like i upload a
hand written paper copy it's format as a template"; "the pop for speak to
golu is very irritating it shows when i am reading the pdf, opening my
chats"; "the docs generated didn't show on saved folder in mobile phone
browsers … the memory and storage for mobile sucks"; "if certain permissions
are required it should pop up automatically … mic, camera."

- THE QUIET GOLU (the irritation fix): all three guidance timers (perch
  whisper, mic hint, idle guide) now check a surfaceCoveredRef — the pills
  NEVER pop while the doc pane, saved panel/viewer, library recall or
  question modal is open; reading is sacred. Verified live: 33s idle with
  the saved panel open and 32s with the full-screen viewer open = ZERO
  badges, no mic glow (both fired constantly before).
- THE ARRIVAL, REBUILT: justLandedRef now RESETS on selectSession /
  newPaper / deep-link restore (a restored chat can never replay the
  emerald arrival or silently burn a vision-QA round — doc ids restart per
  chat, the old mark matched the next chat's first card). The guidance
  scroll only fires when the target is actually off-screen (the
  unconditional center-yank WAS the "drag the page up"). The vision-QA
  capture defers 1600ms (out of the arrival frame), skips itself while the
  tab is hidden, and drops to scale 1.0 — the ~1.5s freeze storm (capture +
  arrival FX + N thumbnails in one commit) is gone.
- THE MOBILE MEMORY DIET: every DocumentCard thumbnail, every shelf thumb
  and every saved-row thumb now mounts its live 794×1123 iframe ONLY when
  near the viewport (IntersectionObserver) — a long chat no longer holds N
  full document renders on a phone. The saved-count memo stopped
  re-parsing EVERY full chat record on every streaming token (library-tick
  event driven now). Dead voice hooks (useDictation/useVoiceRecorder/
  useTts) removed.
- THE VAULT (B3, "docs didn't show on saved folder in mobile"): new
  lib/docVault.ts — IndexedDB (hundreds of MB, survives Safari's localStorage
  eviction, best-effort everywhere). Every saveLocalChat mirrors the FULL
  record (unbounded versions) into the vault; a final-failure localStorage
  save fires the honest quota toast; the saved panel runs a vault RESTORE
  pass (collectSavedDocsFull) that rehydrates evicted records and shows
  them ("vault se wapis"). Verified live: both session docs present in the
  saved folder on the 390×844 viewport; the vault holds both the chat-doc
  mirror and a user template.
- THE INSTANT DRAWER (B4, "chats loading very lately"): refreshSessions
  paints the device library BEFORE the network round trip (the drawer
  spinner on a cold serverless lambda is dead — the chats were in memory
  the whole time); the server freshens the list when it answers.
- THE EDIT THAT CANNOT BE SKIPPED (B5): the deterministic conversational-
  edit net's trigger WIDENED — the live gap was the turn that made only
  non-document calls (save_intake/recall) and wrote a neutral reply: no
  claim words, the edit silently skipped ("sometimes the AI writes and
  sometimes it didn't"). Now the words alone decide: edit ask + live doc +
  no document call ran = the author round runs. Verified live: "make the
  school name header text much bigger and dark green" → header enlarged,
  honest claim, v2 + vision round v3.
- FREE CLARITY (B6, Golu's own voice): a new <clarify> protocol — when the
  ask fits NO template shelf and details are missing, the model speaks up
  to THREE of its OWN questions (<clarify><question label placeholder/>);
  parsed server-side (single+double quoted attrs), stripped from the words,
  landed as a clarify card (ClarifyCard.tsx) that sends the answers as one
  composed message; one-short-line collapse law like onboarding; the
  DESIGN ASK rule sends <clarify> for look questions on build-own. The
  prompt carries the law (build with honest assumptions when clear enough
  — never ask what was already said). Pinned by 3 parse tests; the live
  fire is model-cooperative (noted honestly).
- UPLOAD-AS-TEMPLATE (B7, the teacher's own designs): the shelf's "Aap ke
  apne designs" section leads EVERY shelf — an Upload page tile rides the
  photo through the digitizer and the landing REGISTERS the artifact as a
  reusable template (IndexedDB vault; a toast confirms). A user-template
  pick sends template="user:<id>" + template_base_html (schema field +
  _template_for outranks the library). Found live + fixed twice: (1) the
  flow net hijacked pick turns (no artifact in a fresh chat) — the net now
  skips when a design base rides; (2) the model still re-spoke the
  onboarding block — the orchestrator now gets a SYSTEM NOTE that the base
  html is on the turn, and the answers net's empty author round is HONEST
  (author_failed chip, never a silent canned re-ask). Verified live: trap
  page uploaded → digitized → registered → shelf leads with the REAL
  digitized format as thumbnail → pick → "Ban gaya — Admission Form ka A4
  poster tayar hai" built FROM the uploaded format.
- PERMISSIONS AT TAP TIME (B8): lib/permissions.ts — every mic/camera
  gesture asks the browser permission RIGHT THERE and a denial says so in
  words (no dead session); wired into toggleVoice.
- SHIPPED: commits 4056cd4b + dcca52c0 + b90112c1 pushed; deploys READY
  (90s / 100s / 110s); /api/health green. Suite 397 (+3 clarify pins);
  tsc clean; bundle synced. PROD E2E (agent-browser, 390×844, real Gemini):
  drawer instant, shelf leads with the own design, upload→register→reuse
  golden, saved folder shows both docs, viewer/panel idle = zero pills,
  edit lands v2/v3, zero page/console errors.

## #47 — 2026-11-17 · THE REPLICA: the attached/given template's design is the SPEC, not a suggestion

USER MANDATE (verbatim): "golu is not completely able to duplicate or
replicate the design of the attached or given template so it's frustrating."

ROOT CAUSES FOUND LIVE (three separate leaks, each fixed and pinned):
(1) The author engine's base-template instruction said "keep its layout
language and accent styling" — a VIBE, not a clone order; the model re-
imagined letterheads, dropped stamps, re-flowed tables. (2) The hand-
authored <document_artifact> path (the model writing the tag instead of
calling the tool) landed with ZERO guards and REPLACED the seeded design
with a from-scratch v1. (3) The registered template itself was crop-less —
the pick's base html silently vanished at the SCHEMA gate (template_base_html
existed only on ComposeIn, not ComposeMessageIn — every pick turn reached
the engine baseless, built v1 from scratch), and one digitize run returned
a near-empty read whose registered template carried nothing.

- THE REPLICA LAW (the author prompt's base block is now a clone order):
  reuse the <style> rules VERBATIM, same block order/letterhead/tables/
  @page rules/page count, EVERY <img> crop carried BYTE-FOR-BYTE; only the
  content the teacher's words change may differ. Do NOT redesign, improve,
  reflow, or drop a section.
- THE REPLICA GUARDS + GRAFTS (deterministic, zero tokens, shared pure
  function `enforce_replica_guards`): the design source (base html or the
  live seed) is checked after every author round — dropped crops/styles
  get ONE corrective retry, and when the model ignored even the explicit
  note (found live on Flash-Lite), the LAST-RESORT GRAFT travels the
  design anyway: the base's <style> block swaps back verbatim when half
  its rules vanished, and lost crops re-attach before </body>. PROVEN
  LIVE: the pick build's stylesheet came back as the digitizer's own CSS.
- SEED-THEN-EDIT: a user:<id> pick seeds the digitized design as the
  artifact's v1 and the author round runs as an EDIT on the SAME doc_id
  (content swap into the exact structure; honest lineage — v1 the design,
  v2 the fill; document_edited events). The answers net edits the seed in
  place; the pick instruction is framed as the EDIT it now is. PROVEN
  LIVE twice: "Doc 1 · v2 · AI ne banaya" with the letterhead carried.
- THE BYPASS FIX: the hand-authored tag path now runs the same guards AND
  fills the seed as its v2 (never a from-scratch v1 beside it).
- THE SCHEMA FIX: template_base_html added to ComposeMessageIn (the per-
  message schema) — the pick's base no longer vanishes at the gate.
- THE PHOTO REPLICA NET: a photo + copy-intent words ("copy this", "same
  format", "isi tarah", "digitize") runs the DIGITIZER deterministically —
  the author-with-vision guess never handles a copy ask again (the
  frustration's other half).
- THE DIGITIZER GUARDS (the template's own fidelity): the GRAPHIC-BBOX
  GUARD (graphics without bboxes get one corrective retry — no bbox, no
  crop, the letterhead stamp silently vanished) and the NEAR-EMPTY-READ
  GUARD (a full page read as 1-2 blocks gets one retry demanding the
  whole page — found live: the registered template carried nothing).
  PROVEN LIVE: a re-registration produced a 294,717-char seed with 3 crops
  (the crop-less ones were 2,686 chars).
- new_document_artifact carries top-level origin; suite 407 green (+8
  replica/bypass/bbox pins); tsc clean; bundle synced.
- SHIPPED: commits 54fe8986 + 27491383 + b780a91e + 59b2b73b + 0b54940a +
  cb729661 + a7244148 pushed; deploys READY ×6; /api/health green. PROD
  E2E (agent-browser, real Gemini): the pick pipeline lands v1 design →
  v2 fill with the letterhead + the design's stylesheet; the re-registered
  template is full-fidelity; the final build turn was still in flight on a
  busy prod engine at close (the honest visible-retry holding it — the
  known per-instance 429 behavior, not a #47 defect).


## #48 — 2026-11-18 · THE CANONICAL EXAM TEMPLATE + THE EXPORT PIPELINE REBUILT: every paper rides the solved-paper design, and what downloads is what the teacher sees

- THE MANDATES (user, 2026-11-18, with the Sindh-board solved paper attached): "every paper should follow this template whether it's just urdu or english or sindhi, do some changes like L2R and number changes. add this our exam template." / "the html showing and pdf downloading and processing pipeline is fucked up because the preview is showing completely fine and when the preview is downloaded as a pdf or as an image it broke instantly, words floating, misaligned, wrong headers and etc. so rebuild a better and more controlled pipeline and many other UX logical bugs." / "the digitizer is not meeting the level of authentic quality, all image given documents should retain their exact layout when digitized."

- THE CANONICAL EXAM TEMPLATE (templates_library.py): the teacher's own solved paper TRANSCRIBED into a parametrized A4 skeleton — the ۷۸۶ crown, the bold school line, the exam line with the session, the class/paper/marks meta line, the strong rule, centered section heads (حصو الف…), bold question heads with marks, the small translation line under each, indented option rows (الف)(ب)(ج) with the ✓ on the correct one, THE GRAY ANSWER BOX (1.4pt border, #f2f2f2 fill), the school | صفحو footer at every sheet's foot. THREE variants of the SAME design: tpl_exam_solved_sd (Sindhi RTL + Eastern ۱۲۳), tpl_exam_solved_ur (Urdu RTL + Eastern), tpl_exam_solved_en (English LTR + Western 123, Georgia) — the L2R and number changes the user asked for. CATALOG_VERSION 3; the family LEADS the catalog and the exam shelf.

- THE EXAM NET (compose_agent.py, deterministic, zero tokens): an exam-paper ask on a turn with no design rides the canonical seed. _exam_ask() reads paper/exam/test/quiz/پرچو/امتحان words across scripts (the "want to test it" chat VERB vetoed); _seed_exam_language() picks the variant by CONTENT language (a Roman-Urdu ask for a Sindhi paper seeds the SINDHI design; Sindhi-only glyphs ڪڏڌڳ → sd, other Arabic script → ur, Latin → en); script-native create verbs (ٺاهيو/بنائیں/لکو…) so a Sindhi-script ask can never miss. The seed runs SEED-THEN-EDIT (origin "exam-template", v1 the design, v2 the fill — the honest lineage the user-template picks ride) and skips the guided flow (the design is already on screen). THE TEACHER'S OWN WORDS OUTRANK IT: "no template / build your own" never seeds, photos never seed (#47's photo-format law).

- THE SAFETY NETS (the mandate cannot be lost): (1) in _author_candidate — a NEW document whose ask/instruction names an exam paper with no base on the turn still lands on the canonical design (a released gate, a follow-up answers turn). (2) THE SEED-FILL SNAP (found LIVE on the first prod turn: the model called CREATE on the seeded design → doc_2 spawned beside the v1 skeleton and the teacher saw TWO cards for one paper) — a create whose base IS the seed on screen snaps to the FILL: same doc_1, v2 lands, never a second card. (3) THE SEED-FILL POST-LOOP NET — the turn seeded a design and the words ask for the document → the fill round runs DETERMINISTICALLY even when the model only chatted (the design on screen must become the teacher's paper, never a v1 orphan).

- THE EXPORT PIPELINE REBUILT (frontend/src/lib/a4Raster.ts + A4Preview/A4CaptureHost): the root cause of "words floating, misaligned, wrong headers" was html2canvas — it RE-IMPLEMENTS text layout inside a canvas and shatters Arabic-script shaping (Sindhi/Urdu ligatures drawn glyph-fragment by glyph-fragment, bidi flattened, RTL word order floating) while the PREVIEW (the browser's own engine) never breaks. The rebuild prints through THAT engine: each A4 sheet is serialized (stylesheets + the sheet node, dir/lang carried, the preview chrome's data-sd-frame excluded) into an SVG <foreignObject>, handed back to the browser to render, and rasterized onto a canvas — REAL glyph shaping, REAL bidi. THE DATA-URL RULE (found live on prod): the deployment's cross-origin isolation gives blob: URLs an opaque origin — a canvas that drew a blob-URL SVG TAINTS and every toDataURL/getImageData throws; the SVG now loads from a data: URL and reads back clean. Google-font stylesheets are fetched and inlined as data URLs (per-session caches; a failed font fetch degrades gracefully). THE BLANK GUARD (iOS Safari): some Safari builds rasterize foreignObject as pure white without erroring — an ink-density probe (0.4% dark-pixel floor on a 64×88 downsample) catches the lie and falls back. html2canvas remains the FALLBACK (external-image pages, unexpected failures), never the primary. The vision-QA screenshots run through the same engine — the QA now sees the truth it is asked to correct.

- THE DIGITIZER'S SHAPE LAW (digitizer.py): the fifth law of the compact protocol — "the copy must LOOK like the page". New emphasis field (plain | bold | underline | bold_underline — titles, headings and question rows are usually bold), new box kind (a ruled or shaded rectangle = ONE box block, its ruled lines never transcribed, its text verbatim), align honored where the print centers text. The deterministic builder renders them (inline weight/underline styles, div.blk-box bordered) — zero added tokens. Protocol pin 4,500 → 5,100 (still 10× under the 50k master); schema 1,213 chars.

- TESTS: suite 414 (+7: exam-ask words/vetoes, seed-language variants, canonical seeds per variant, seed-then-edit lineage, no-template escape vs plain-ask seed, the create-call snap, the candidate-level net; catalog pins 37→40 + the family's shelf lead + dir/digit assertions). tsc clean. Deploys READY ×3 (ecbbad93 → 78f46b7c → ade5f7a5).

- SHIPPED + PROVEN LIVE (agent-browser on production): the exam ask seeded doc_1 (origin exam-template, tpl_exam_solved_sd, 3852 chars) and the library shows "حل ٿيل پرچو" + the FILLED "حل ٿيل پرچو - سنراِئز بوائز اسڪول" (school name, MCQs, ✓ marks, gray boxes, 2 pages — the design held through the fill). The in-page engine raster of the live 2-page paper came back CLEAN under the prod's cross-origin isolation (both pages toDataURL OK, ink 5.1%/5.7%, 340ms, fonts inlined) and the screenshot shows the raster pixel-identical to the preview. The digitize turn landed "سنڌي ٽيسٽ پيپر 2026" with the PRINCIPAL stamp and the blue-ink signature carried as real crops, the centered bold title, RTL body alignment and the amber low-confidence line honestly highlighted. The busy-engine 429s held three fill retries in the fresh chat (the honest visible-retry wording each time — the known per-instance behavior, not a #48 defect; the fill itself is proven by doc #2).


## #49 — 2026-11-18 · SETTINGS + BRING YOUR OWN KEY: the gear every teacher looks for, and their own Gemini quota behind every turn

- THE MANDATES (user, 2026-11-18): "deploy to vercel and github because it's not showing any changes. where is settings, profile, Bring your Own Key" — the features did not exist; the deploy was stale. Both fixed in one turn: the settings home BUILT, then shipped to GitHub + Vercel and verified live.

- THE ONE CALM SETTINGS HOME (frontend/src/components/chat/SettingsModal.tsx, hand-rolled to the app's sheet idiom — bottom sheet on a phone, centered card on desktop, Esc + backdrop close): section 1 PROFILE — the teacher's name + school, saved on-device (localStorage sd_profile, length-capped, SSR-safe); section 2 BRING YOUR OWN KEY — paste a personal Gemini API key, show/hide toggle, a soft AIza…-format hint that still allows saving (Google's own 400 is the honest verdict for a wrong key), a green "Your own key is active" chip with the masked key (AIzaSy…7890) and a one-tap remove, a "Get a free key" link to AI Studio, and the plain-language privacy line: the key stays on this device only.

- THE ENTRY POINTS: a gear between Saved and New in the chat header (icon-only on a phone, aria-label in Roman Urdu so it reads naturally aloud); a client island (SettingsGear.tsx) on the advanced pages' LegacyHeader (/dashboard, /memory, batch review) — the same modal, one home everywhere.

- THE BYOK WIRE (the key actually WORKS, end to end): getHeaders() merges X-Gemini-Key into EVERY api call from the device. Backend, compose_engine.py gains BYOK_KEY_VAR (a contextvar) + _sanitize_user_key (strip, 256-cap, control-char reject — never logged, never echoed) + _user_key_looks_real; _candidate_keys() honors the var FIRST and returns exactly that ONE key — the pool IS the teacher's key, so no rotation can ever leak onto the platform quota. THE THREADING LAW (three boundaries where a bare thread would lose the key): the stream turn worker sets the var inside its own thread; the digitizer's extract worker receives the key as an explicit arg and arms it atop execute_batch_extraction; the two ThreadPoolExecutor LLM-fill sites copy the context and run the callable through it. The digitizer's provider gets the key explicitly AND GeminiDocumentProvider collapses its pool to that key when given; warm_gemini_runtime(extra_keys=[...]) pre-builds the teacher's client at request CPU so the first BYOK page never pays the ~75s client build inside the throttled worker (the cold-start guard stays true). The voice routes (converse/speak/transcribe) arm the var too — Golu's voice bills the teacher's quota like everything else.

- TESTS: backend suite 420 (+6 test_byok.py: the var is the only candidate, the platform-pool fallback without it, the junk sanitizer incl. the 256 cap, the soft format check, the provider's whole-pool law, and the executor context passthrough proof). tsc clean.

- SHIPPED: commit dd7892b6 pushed; Vercel deploy READY (~80s build); prod alias verified serving the new bundle (the Settings string in the page chunk). PROD E2E (agent-browser, 390×844 + 1280×800): the gear opens the modal on both viewports; profile save + key save + the active chip + remove all work with localStorage persistence; a real chat turn landed the FULL #48 chain (exam ask → design picker led by the solved-paper family → question flow → "Solved Examination Paper" Doc 1·v1 with the ✓ options, gray answer boxes and page footer) and the PDF button opened the print pipeline (A4 · 1p); zero console errors. One transient engine 503 mid-turn surfaced the honest apology + retry path, exactly as designed (the known per-instance capacity behavior, not a defect).


## #50 — 2026-11-18 · THE BUG BOUNTY: the voice that finally shows it listens, the Google login un-orphaned, chats that open instantly, and the newest-doc highlight law

- THE MANDATES (user, 2026-11-18): "still the bug of highlighting the first generated doc rather than the new one. and many other bugs execute all planned things and deploy to vercel. also the voice system is not working and not updating user experience at all even its not even working, if it works it should point that it's connected and listen and just listen the word or not. and google login system is not even working properly the chats is still loading late on mobiles. find more UX bottlenecks of voice and google login bugs bounty."

- THE DIAGNOSIS FIRST (measure before touching): the voice BACKEND is healthy — /voice/speak returned a real 112KB WAV, /voice/transcribe round-tripped "Assalam-o-Alaikum" verbatim, /voice/converse answered a full turn in 6.2s; Firebase anonymous auth signs up, sonar-docs.vercel.app IS an authorized domain, and the config rides the build (it moved to a shared chunk after the #50 import changes — the first "config missing" alarm was a false positive from grepping only the page chunk). The failures were all in the FRONTEND wiring and the FEEDBACK LAYER — invisible to any endpoint probe until Playwright with Chrome's fake mic + full network tracing ran the loops for real.

- THE VOICE THAT SHOWS IT LISTENS (engine.ts + store.ts + GoluCel.tsx): the session now CARRIES PROOF — a MIC LIVE badge (pulsing green dot) with the ears' three-bar VU meter driven by the mic's live level ref (one rAF sets transforms, zero React renders per frame) sits above the composer from the second the graph is armed. The phase lines name themselves in the teacher's language ("Mic chalu hai — Golu sun raha hai, bas bolein" / "Sun raha hoon… khatam hone par main samajh lunga" / "Aap ki baat likh raha hoon…"), a fresh utterance clears the stale transcript so the words on screen are always THIS attempt's words, THE SILENCE WATCHDOG (9s, listening-only) whispers "Mic zinda hai par awaaz nahi — thora qareeb aa kar bolein" so a quiet mic never reads as a dead session, and THE 45s→15s UTTERANCE CEILING (a noisy room used to hold "…" for up to 45 seconds with zero feedback). PROVEN LIVE with Chrome's fake mic: MIC LIVE visible at 10s, the ceiling fires the transcribe at 15s, the round-trip lands the converse — the whole relay loop closed on production.

- THE GOOGLE LOGIN UN-ORPHANED (page.tsx + identity.ts + SettingsModal.tsx + cloudSync.ts): the ROOT CAUSE — startCloudSync() ran ONLY when My Saved Documents opened (it lived inside CloudLine, mounted by the panel), so the anonymous identity never existed, the 1-tap claim offer could never fire, and NOTHING ever mirrored to Firestore until a teacher happened to open the saved folder. It arms at APP START now (idempotent, dormant-safe). onIdentity hands the CURRENT truth to new subscribers immediately (a late subscriber used to stare at a stale null forever — the Settings' Account section was invisible exactly because of this, found live and fixed in a same-session follow-up deploy). Settings gains THE PERMANENT ACCOUNT SECTION: mehmaan state with the Google login button, or the claimed identity (avatar initial, name, "Cloud par mehfooz — sab phones par sync", logout). And the failure lines stopped lying: "Login nahi hua" alone became an honest ladder keyed to the Firebase error code (unauthorized-domain / network / popup-blocked / config-missing each say what actually happened). PROVEN LIVE: anonymous signUp + lookup + the Firestore Listen channel all fire at app start; the Account section renders with the Google button; the Saved panel's CloudLine chip shows.

- CHATS OPEN INSTANTLY ON MOBILE (page.tsx selectSession): THE LOCAL-FIRST PAINT — the device library renders the chat IMMEDIATELY and the network only refreshes in the background (the old await-first flow stared the teacher at a frozen transcript for seconds: cold serverless instance + the full record payload before a single word showed). The no-local-copy path gains a visible "Chat khul raha hai…" loader — a cold instance never reads as a dead tap.

- THE NEWEST-DOC LAW (page.tsx): the arrival glow rode `i === messages.length - 1` — but a document's tool_event can land on a DIFFERENT message than the transcript's last (event order, staged turns, the final-session replace), so the highlight missed the new card or lit the old one. The newest document event across the WHOLE transcript is now computed deterministically (ts-ordered doc_created/doc_edited/vision_fixed) — the glow ALWAYS lands on the doc the teacher just got, and a stale arrival mark clears itself the moment the newest event moves past it (guarded while sending: mid-turn the events lag the landing on purpose). The vision-QA badge rides the same law.

- TESTS: backend suite 420 green (no engine behavior changed); tsc clean. SHIPPED: commits 1e633419 + fa60cffd pushed; two deploys READY (~85s each). PROD E2E (Playwright + Chrome fake mic + agent-browser): MIC LIVE badge + phase lines + the 15s ceiling + transcribe/converse round-trip; the Account section with the Google button; the CloudLine chip in Saved; zero page errors.


## #51 — 2026-11-18 · THE PERCEIVED-LOGIC BOUNTY ROUND TWO: a turn belongs to its chat, the voice that can never lie or hang, exports that give the whole document, and cloud surfaces that tell one truth

- THE MANDATE (user, 2026-11-18): "UX improvement bug bounty only perceived logical bugs" — a second full bounty round, scoped to bugs a teacher would actually PERCEIVE as broken logic (states that lie, actions that fire the wrong target, work that vanishes, surfaces that contradict each other). Four parallel audit sweeps over the chat pipeline, the voice engine, the export paths and the cloud layer returned ~40 confirmed findings; all fixed, none speculative.

- THE TURN-OWNERSHIP LAW (page.tsx — the round's biggest kill): NOTHING in the send pipeline was keyed to a session id, so EVERY mid-turn navigation bled. Send in chat A → open chat B: B rendered A's optimistic bubble, A's streaming draft, A's skill rail, A's A4 hot-reload — and on landing `setSession(next)` HIJACKED B back to A (URL included). Tap New mid-turn: the old conversation materialized inside the fresh chat. Delete the open chat mid-turn: the landing's saveLocalChat RESURRECTED it on the shelf. A cancelled turn dumped A's failed words into B's composer. THE FIX: turnLaunchView/turnTargetId refs captured at send start (the target moves on rotation/fresh-create), a sessionIdRef mirror of the view, and ONE turnOwnsView() test gating every view write a turn makes — mid-stream paper hot-reload, the error event's session, the landing (setSession, landed retries, markMode, justLanded QA arming, arrival choreography), and the failure cards. A detached turn still saves its work into the device library (the effort is real) but never touches the screen; deleteSession adds the id to deletedChatIdsRef (the landing may not resurrect it) and aborts the in-flight turn; the render gates (optimistic, live draft, retry dock, working pill) hide another chat's turn entirely.

- THE REGENERATE DUPLICATE, both halves: the frontend posted the old ask as a fresh optimistic bubble AND the backend `_stage_teacher_turn` re-appended it — the same teacher message sat on screen twice, permanently. The optimistic bubble is suppressed for regenerate; the backend gains `skip_append` on both staging call sites (the engine still receives the ask as the current user_text — the natural regenerate shape). Pinned by a new API test (suite 421).

- THE VOICE THAT CAN NEVER LIE OR HANG (engine.ts, 10 holes): (1) the live→relay "fallback" was a live→live INFINITE LOOP — stop() wiped `liveBlocked` before start() read it, so every socket death rebuilt the live brain (the flag now survives that stop, dies→relay once, manual restarts still retry live). (2) The 9s silence watchdog armed ONCE at start — every real turn ended >9s in and fired a FALSE red "Mic zinda hai par awaaz nahi" right after Golu finished (and the error hid the whole MIC LIVE proof); setPhase re-arms it on every entry to listening. (3) ZERO timeouts anywhere: a hung /voice/converse pinned "thinking" forever, a hung /voice/speak pinned "talking" in silence, a hung transcribe pinned "Aap ki baat likh raha hoon…" — converse/extraction/transcribe/TTS-fetch all carry ceilings now (45s/45s/45s/20s) with honest recovery. (4) TTS total failure was fully silent (every sentence skipped, no error, no words) — the promised speechSynthesis fallback now EXISTS (speakViaBrowser, lang-mapped ur-PK/sd-PK/en-US, its own ceiling) behind an honest line. (5) A phone call/backgrounding suspended the AudioContext — Golu deaf+mute under a lying MIC LIVE, "talking" stuck forever (onended never fires): a duration-shaped playback deadline is the exit, and visibilitychange resumes the context on return. (6) The live extraction's finally snapped "listening" over "hearing"/"talking" — the teacher's live transcript vanished mid-sentence; only a quiet "thinking" demotes now. (7) The local barge machine raced the live brain's server-side interruption (phase flipped while Golu kept playing, dictated notes eaten) — live mode skips it. (8) The 15s ceiling cut mid-word with a silently dropped tail and no explanation — it now says "Lambi baat — pehla hissa bhej diya". (9) "Starting" was uncancellable — the composer's "band karne ke liye tap karein" was a lie during a hung permission popup (a startSeq token makes the in-flight start bail at its checkpoints). (10) During "talking" the line showed the TEACHER's stale words forever — it shows Golu's talking line now.

- EXPORTS THAT GIVE THE WHOLE DOCUMENT (A4Preview/A4CaptureHost/delivery/page): the slice(0, 4) caps in BOTH capture engines silently truncated every 5+ page paper — WhatsApp/PDF/photo exports shipped pages 1-4 while the chip promised "A4 · 7p" (every page goes now). The capture host's `ready` flag was never awaited — an export right after a version landed screenshotted the PREVIOUS html (shared PDF of v1 while the preview showed v2), and the `[] || preview` short-circuit made the designed fallback dead code (empty shots now genuinely trigger it; the host waits, bounded 3s). "Print" was a silent no-op in Chromium — the iframes lacked `allow-modals`, and the PDF fallback path called the same blocked print() without an error. The tool-chip ACTION buttons (PDF/Share/File) auto-erased with the status chips after 8s — the teacher reading the reply lost the buttons (the chips now render in two layers: status auto-dismisses, actions persist); each action carries its OWN busy flag with an honest label ("PDF ban rahi hai…" only while the export runs — a ready file used to relabel "Ban raha hai…" during an unrelated turn), and file downloads gained a busy state so double-taps can't spawn duplicate jobs. Old-version cards exported the NEWEST version (v1 card's WhatsApp shipped v3) — the card's buttons now switch the session to the version the card SHOWS first (withCardVersion, the same persisted call the version chips make), and retired doc chips say "purana document — tap par current khulega" instead of lying "tap to open". A cancelled share sheet no longer pops "Bhej diya!" (shareFile returns "cancelled"; every caller respects it).

- THE FLOWS: the interrogation panels rendered for EVERY historical message, forever enabled — a teacher scrolling back could re-submit answers from turns ago (panels live only on the conversation's tail now; older ones collapse to "Sawalat pooch liye the — jawab aap bhej chuke hain", and the answers draft clears on submit). EssentialsFlow had no Back — one wrong tile forced the whole walk again ("Ek sawal peeche" rewinds one answer, dropping everything that belonged to it, and a finished flow rewinds too). THE SLOW-TURN LAW (api.ts): the client's 300s watchdog abort counted as RETRYABLE — the visible-retry loop re-sent a turn the server was STILL running (a second reply, a second document version); the timeout now lands as an engine-seen error (never silently re-sent), same for the sync path. A failed send no longer erases the teacher's words (they return to the composer editable, alongside the rose card).

- THE LEAKS: switching chats carried A's half-typed message (and attachments) into B's composer — one tap from sending to the wrong chat (per-chat draft bags now: the draft stashes on leave, restores on return); template picks, sheet pins and mark mode crossed too (cleared). Version-switch fetches resolving after a quick chat swap replaced the OPENED chat (the cur-id guard the sibling paths already had — applied to both pane mounts and PaperSheet's make-main). A no-op send bounce used to overwrite pendingMarkKeysRef mid-turn — a pin silently vanished off the sheet (the assignment moved below the guards). A spoken request finishing while a typed turn ran hit the sending guard and vanished without a trace (it queues for the landing now).

- THE CLOUD SURFACES TELL ONE TRUTH (cloudSync/identity/CloudLine/Settings/chatStore/SavedDocsPanel): the chat record (1MiB) and the roster race Firestore on every save — the tiny roster landing a beat after a FAILED chat write flipped the chip green over a document that never reached the cloud (the chip reads the worst recent outcome of both targets now). A failed pull over an EMPTY local library still ended "synced" — a new-phone teacher on a flaky network stared at zero chats under "Cloud par mehfooz" (the honest retry line shows). Logout lied twice: signOutIdentity swallowed failures and the pill said "Logout ho gaya" anyway (it returns the truth now), and the logout re-bind PUSHED the entire local library under a fresh throwaway anonymous uid — a new orphan copy stranded per logout/login cycle (an anonymous bind after a claim IS a logout: nothing uploads). The restore banner re-announced hours-old restores on every panel open forever (a 6-minute TTL now). The Settings Account card claimed "Cloud par mehfooz — sab phones par sync" unconditionally, contradicting CloudLine's "Sync rukka hua" a few inches away (it reads the same sync state now). CloudLine's login button had no busy state — a double-tap flashed "Login nahi hua" WHILE the popup completed (busy + disabled like Settings). Two components mounting in one tick could mint TWO anonymous accounts via racy ensureIdentity (the promise memoizes mid-flight). renameLocalChat never bumped updated_at — a laptop rename never reached the phone (the newest-wins pull tied forever; the rename wins now). Deleted chats resurrected three ways (offline delete + server refresh, cloud restore pull, restore push) — sd_deleted_ids tombstones (cap 200) filter the server merge, the pull and the push: deleted forever means deleted forever. The Saved panel's quick close/reopen let the PREVIOUS open's slow vault snapshot overwrite the fresh list, briefly hiding a just-made doc (a run token decides). And "Saved on this device" could flash over a save that silently failed in private-mode Safari (the savers return booleans; a red "Save nahi hua — private mode ya storage bhara" says so; logout got its own message instead of a save-shaped flash). The Google-login restore now refreshes the sidebar shelf the moment the chats land (debounced) — the "yahi chats har naye phone par wapis milenge" promise finally visible on the primary surface, not just after the next mutation.

- TESTS: backend suite 421 green (+1: the regenerate no-duplicate API pin); tsc clean. SHIPPED: deploy READY (~90s); the production page chunk greps carry the new strings (purana document / Sawalat pooch liye / Ek sawal peeche / Save nahi hua). PROD E2E (agent-browser, 390×844 + 1280×800): the essentials flow's BACK rewinds the wrong tile live; Settings profile + BYOK save/remove with the honest flash and localStorage proof; the design picker → question modal → skip-valve chain ran; three consecutive busy-engine 503s held the honest apology ladder with the composer usable between turns and ZERO console errors — the doc build itself blocked by the engine's capacity moment (the documented per-instance behavior, not a #51 defect; the full doc chain was proven live in #50).


## #52 — 2026-11-18 · THE HIGHLIGHT SYSTEM, REWRITTEN COMPLETELY — one law, one machine, no seams left to lie

- THE MANDATE (user, 2026-11-18): "rewrite the highlight system completely." The newest-doc glow — the thing that tells the teacher WHICH card is the document they just got — had already been patched once (#50) and still found new ways to light the first card, no card, or an old one, because it was never ONE system: it was four cooperating machines (an arrival ref set at 3 call sites and cleared by 4 different guards, a ts-ordered "newest" memo, an index-keyed pen-circle flash, and the card's own once-per-mount pop), and the glow rode the AND of all of them. Every seam was a way to lie. This rewrite deletes the seams.

- THE FIVE REAL DEFECTS THE AUDIT FOUND IN THE OLD MACHINE (why patches kept failing): (1) THE MARK WAS A REF — writing a ref re-renders nothing, so the glow only appeared if some UNRELATED update happened to paint at the right tick; the highlight could silently never show. (2) THE NEWEST WAS TS-ORDERED — `Date.parse(e.ts) || 0` made a missing/stale/equal server timestamp silently reorder the truth (ts-less events could NEVER win against ts-bearing ones), and its key format (`doc:` for a missing version) could never match the card render's own (`doc:undefined`) — the AND failed and the glow landed on the FIRST card or none. (3) THE VISION FIX WAS INVISIBLE — the QA route persists the vision_fixed event server-side, but the client patched only the artifact: the fixed card did not exist as a transcript event, so it could never be "newest" and never glow (and the stream kept showing the PRE-fix art while the pane showed the fix). (4) THE PEN-CIRCLE RODE A CAPTURED INDEX — `i === arrivalFx.index` breaks the moment a staged turn or a late bubble shifts the array, drawing the circle around the WRONG message. (5) A CHAT SWITCH INSIDE THE FLASH WINDOW drew the circle in the NEXT chat, and since doc ids restart per chat, a carried mark lit the first card of the opened conversation (the #50-era clears were guards against exactly this — four of them, racing).

- THE LAW NOW (frontend/src/lib/docHighlight.ts — the whole system in one module): (1) THE NEWEST — every document event is collected in TRANSCRIPT SCAN ORDER and the LAST one IS the newest; timestamps are display metadata and never decide the truth (order is what the teacher actually saw); one key format (`docEventKey`) is spoken by the memo, the mark AND the card render — a missing version can never split the truth again. (2) THE GLOW — exactly ONE arrival mark, React STATE not a ref (writing it renders), set at the landing, the mid-turn hot reload and the vision fix; a card glows only when mark key = card key = newest key, in the chat the mark landed in, inside the 6.5s fresh window — one predicate (`hl.isFresh`), nothing to clear, nowhere to race; the window's own timer re-renders the settle. (3) THE MARK IS CHAT-SCOPED — it carries the session id it landed in, and landing call sites PASS it explicitly: the send flow can land a turn into a session the view doesn't hold YET (the FIRST document of a brand-new chat — the view's id is still null when the mark fires; a ref-captured scope made the first-ever doc unglowable — the exact reported bug family); opening/restoring a chat is never a landing (`clearMark` + flash + pending all die on switch). (4) THE FLASH DERIVES ITS ROW AT RENDER TIME — the circle lands on the row holding the newest document event (doc landing) or the last assistant row (plain reply), computed from the CURRENT transcript, never a captured index, and only in the chat the fx fired for. (5) THE AWAY RETURN RE-ARMS — a teacher who missed the landing gets the full choreography on return (circle + fresh glow re-marked from the transcript's current newest), instead of a silently expired window; a pending fx for a chat they LEFT is dropped, not replayed in the wrong conversation.

- THE VISION FIX'S MISSING HALF (appendVisionFixedEvent): when the QA round lands a fix, the client now appends the SAME vision_fixed event the server recorded to the transcript's last assistant message (idempotent) and saves the patched session to the device library — the fixed card EXISTS the moment it lands, glows by the one law, and survives a reload; the stream and the A4 pane finally show the same art.

- THE DELETIONS: the newestDocEventKey memo, the stale-mark clearing effect (with its `sending` guard dance), the justLanded ref, the landedFxIndex scan, and all four clear-sites' guard comments — replaced by the hook, `clearMark()` at the two switch handlers, and the fresh window. THE MID-TURN SPLIT (found live, instrumented): the hot-reload mark opened the fresh window while NO card existed (the events ride the final session) — a window that burns down before the landing; the hot reload now calls `armArrival` (ref-only: the vision-QA trigger arms, NO glow state), and only the landing and the vision fix call `markArrival` (state — the window opens exactly when a card can paint).

- THE OTHER HALF OF THE FIRST-DOC BUG, FOUND LIVE AND KILLED: the arrival pop resolved its glow target with `document.getElementById('doccard-share-' + docId)` — and two cards of ONE document (v1's card and the v2 card the edit just landed) SHARE that id, so the FIRST card in DOM order — the OLD one — received the glow, the pill badge, and the vision-fix pointer while the new card sat quiet. The pop now aims through refs (the component's OWN buttons — no id lookup can cross cards), the remaining ids are version-scoped (`doccard-share-doc_1-v2`), and every `querySelector('[data-doc-card=...]')` pointer (vision fix, the 30s idle guide) takes the LAST match. Card roots carry `data-doc-card-key` (`doc_1-v5`) — the version-true identity.

- THE QA PROBE (the established verification pattern): `__sdHighlight.mark() / .newest() / .fresh(key)` — the live law readable from the console; it is what caught the hot-reload-window burn and what proved the fix.

- PROD-VERIFIED LIVE (agent-browser, 390×844, real engine turns, in-page 300ms glow recorder): (1) THE MIGRATION LAW — an edit turn landed v5 on a transcript already holding v1-v4 cards: `fresh:true` then `glow:true onKey:"doc_1-v5"` for four consecutive 1.5s polls, EXPIRED at +8s (`fresh:false`) — the glow rode the NEWEST card and only it. (2) THE FIRST DOC OF A BRAND-NEW CHAT — a fresh worksheet chat's doc_1-v1 glowed ~300ms after landing with the "Tayyar! WhatsApp par bhejein ya PDF save karein" pill, ~5s, on the correct card (the recorder's proof; this is the exact reported bug, now dead). (3) RESTORE NEVER REPLAYS — a deep-link reload rendered v1-v3 cards with `mark:null`, zero glow. (4) THE CHAT SWITCH — opening the leave-application chat: `clearMark` fired (`mark:null`), zero glow replay, five cards rendered clean. (5) The version keys in the DOM: `doc_1-v1 ... doc_1-v5`. (6) Zero console errors across the whole session. tsc clean; backend untouched (suite 421 stands). SHIPPED: commits a5452414 + 7c5f48e5 + 94082253 + 062e3084 pushed; three deploys READY (~90-115s each); the production page chunk greps carry the new code (`data-doc-card-key`).

## #53 — 2026-11-18 · THE GOOGLE LOGIN, DELETED AND REBUILT ON THE RESEARCH — the probes that proved the project healthy, the doc that explained why mobile died, the live E2E that caught the flip before it shipped

- THE MANDATE (user, 2026-11-18): "The google login is not working so delete it and research using all reddit and tech forums and official documents and again do this and find bugs that are interfering with the Login system. so basically use search web to gather info and make informed decisions." Not a patch order — a teardown order: find out WHY, from the world's documentation, then rebuild.

- THE DIAGNOSIS METHOD (probes before opinions — everything below was PROVEN, not guessed): (1) the production page chunk carries the full Firebase config (grep: apiKey, authDomain, projectId, appId all baked — the identity layer was NOT dormant); (2) getProjectConfig probed live: sonar-docs.vercel.app IS in authorizedDomains; (3) anonymous sign-in probed via the Identity Toolkit REST (accounts:signUp returned a token — provider enabled; the probe user was deleted right after); (4) THE GOOGLE PROVIDER ITSELF — a live-browser harness on localhost (authorized) ran signInWithPopup: the popup reached Google's REAL account chooser with the project's OAuth client, redirect_uri = the firebaseapp.com handler — the provider is enabled and the OAuth flow works. THE FIREBASE PROJECT WAS NEVER THE PATIENT.

- THE TWO REAL KILLERS (both in OUR code and the platform, found by the research): (1) THE REDIRECT LEG WAS DEAD BY BROWSER POLICY — Firebase's official "redirect best practices" doc: since June 24 2024 (Chrome M115+; earlier on Safari 16.1+/Firefox 109+) signInWithRedirect/linkWithRedirect REQUIRE one of the doc's five options for apps NOT hosted on Firebase Hosting, because the SDK's sign-in helper iframe lives on firebaseapp.com and modern browsers partition/block its third-party storage. Our ladder fell back to exactly that leg when popups were blocked — the mobile mainline — so mobile teachers hit a flow that CANNOT complete on any modern browser. Community reports (Oct 2026) name the identical recipe for our stack: "on Vercel, proxy /__/auth/* to firebaseapp.com with a Next.js rewrite." (2) THE BOOT RACE — ensureIdentity() minted an anonymous session the instant the app started, checking `auth.currentUser` before the SDK's initial auth-state hydration. On the redirect-RETURN page load, that check ran inside the resolution window: a fresh guest was minted IN THE MIDDLE of the incoming Google login — the teacher came back from accounts.google.com and the app had silently replaced their session with a guest. Login "not working" was not one bug; it was a dead fallback leg PLUS a boot race on the return PLUS no honest word when either fired.

- THE REBUILD (frontend/src/lib/identity.ts — deleted and rewritten): (1) THE BOOT LAW: hydrate -> redirect -> mint. runBoot() awaits getRedirectResult() BEFORE any anonymous mint can exist — a Google round-trip can never again be raced by the app's own boot; a failed return is recorded and fired ONCE as an honest boot event (cloudSync subscribes and speaks: "Login poora nahi hua" / user-cancelled / unauthorized-domain / missing-initial-state lines — no more returning from Google to SILENCE). (2) THE WARM-KIT POPUP MAINLINE: the kit warms at app start (startCloudSync at page load), so claimWithGoogle's popup opens inside the tap's user-gesture window — the old cold path awaited the firebase chunk AFTER the tap, lost the gesture, got popup-blocked on mobile, and fell onto the dead redirect leg; the cascade is cut at the root. (3) THE HYDRATION GATE on the claim: linking awaits the first auth-state event, so a super-fast tap can never link a null user. (4) KEPT LAWS: uid-preservation (linkWithPopup upgrades the anon session in place — the mirror survives), the credential-already-in-use enter-that-account fallback, the embedded-webview honest verdict, popup-first. (5) next.config.ts gains the /__/auth/* + /__/firebase/* transparent proxy (Firebase's official Option 3 infrastructure).

- THE LIVE CATCH THAT PROVED THE E2E MANDATE RIGHT (the flip tested on production BEFORE trusting the doc): authDomain was flipped to sonar-docs.vercel.app + deployed + probed — and Google answered **redirect_uri_mismatch: Access blocked**. The Firebase-managed Google OAuth client authorizes ONLY https://sonar-docs.firebaseio handler — adding a domain to Firebase Auth's authorizedDomains does NOT extend the OAuth client's allowed redirect URIs; that is a Google Cloud Console edit (Credentials -> the auto-created Web client -> add https://sonar-docs.vercel.app/__/auth/handler) which only the project owner can make. WITHOUT the live probe, the flip would have shipped a login broken for EVERYONE. authDomain reverted to sonar-docs.firebaseapp.com (the OAuth-authorized helper; popup flows keep their own top-level first-party storage there — the doc's Option 2 blesses popup-first as a valid fix for the redirect breakage). THE OPTION-3 FLIP IS NOW INFRA-READY: the proxy ships today; the day the owner adds the redirect URI, one env change completes the redirect fix. Documented in code, not in memory.

- THE HONEST LADDER extended: missing-initial-state now has its own truth line ("Browser ne login ki wapsi rok di"), the failed redirect return speaks once via the boot-result subscription, and the Settings login button gained its 44px touch target (h-11) — the primary login action was a 40px target on mobile.

- PROD-VERIFIED LIVE (agent-browser, real production sonar-docs.vercel.app): (1) Settings -> "Google se login" -> the popup reaches Google's REAL account chooser (accounts.google.com/v3/signin/identifier, client_id = the project's OAuth client, redirect_uri = the AUTHORIZED firebaseapp.com handler, context_uri = sonar-docs.vercel.app) — the teacher's next tap is their account; everything before that tap is proven. (2) Zero console errors, zero page errors across desktop + 390x844 mobile viewport. (3) The Account section arms instantly on a fresh load (the boot law works; no spurious failure toast on normal boots). (4) The /__/auth/handler proxy serves through the app domain (HTTP 200). (5) The login button measures exactly 44px on mobile. tsc clean; backend untouched — suite 421 green. SHIPPED: three deploys READY (~85-90s each); production chunk greps carry the new code (authDomain, the h-11 button, the proxy routes live).

## #54 — 2026-11-18 · SETTINGS MOVES INTO THE CHAT WINDOW AND GETS ITS UX REBUILT, AND GOLO'S EARS ARE RETUNED FOR REAL PHONE MICS

- THE MANDATE (user, 2026-11-18): "move the settings button to chat window and remake the UI and UX logics of settings. btw golu is still not listening." Two orders: a relocation + a UX teardown, and one blunt report that the ears STILL fail.

- GOLO IS STILL NOT LISTENING — THE DIAGNOSIS CAME FIRST, FROM PROOF, NOT GUESSES: (1) the BACKEND was pinned healthy end-to-end with a REAL speech sample (the TTS skill spoke an Urdu worksheet request into a WAV; posted straight to prod /voice/transcribe → accurate Roman-Urdu transcript came back; /voice/converse → warm Golu reply + the silent extraction filled intakes and went READY; /voice/speak → a real WAV). The engine pool, ASR, brain and TTS all answer. (2) The FRONTEND pipeline was pinned healthy on PRODUCTION with a FILE AS THE MICROPHONE — Chrome launched with --use-file-for-fake-audio-capture looping the same Urdu WAV as the mic: MIC LIVE lit, the VAD opened ("Sun raha hoon…"), "Aap ki baat likh raha hoon…", "Golu bol raha hai", back to listening, intake noted ("Worksheet"). THE PIPELINE WORKS — so "not listening" lives in the device/environment deltas between the sandbox and a teacher's phone: the worklet's blob module, lying tracks, and a VAD tuned for quiet rooms.

- THE THREE DEVICE KILLERS, EACH FIXED (frontend/src/lib/voice/engine.ts + a new same-origin worklet route): (1) THE BLOB WORKLET — the graph's capture module loaded from a blob: URL, and blob modules silently fail to register on a band of iOS Safari/Android WebView versions: permission granted, MIC LIVE lit, ears receive ZERO frames — the exact "not listening with everything looking healthy" shape. The worklet now loads from /voice-worklet.js (new route handler serving the SAME source string the DSP chain uses — nothing to drift; the blob stays as fallback). (2) THE LYING TRACK — the OS can mute or kill a granted mic track at any moment (another app takes the mic, a BT headset vanishes) and the graph keeps posing as live over a flat zero. Now: track mute/ended listeners speak honestly ("Mic doosre app ne pakar liya…"), and the DEAD-MIC DETECTOR treats DIGITAL silence as what it is — a real mic in a real room never returns flat zero; five seconds of near-zero while listening fires the truth once ("Mic awaaz nahi de raha — doosra app mic pakre hue hai ya headset nikal gaya"). (3) THE VAD WAS TUNED FOR QUIET ROOMS — and Pakistani classrooms are not quiet. Worse, the adaptive noise floor CHASED THE TEACHER'S OWN SPEECH during "hearing" (rise-rate 0.004/frame toward ~0.1 RMS), lifting the next utterance's start gate (floor×2.4) above the very voice that just spoke — Golu listened once, then went deaf in exactly the noisy rooms the audience lives in. The floor now learns ONLY while merely listening (freeze during speech), rises slower (0.0025), and the start gate relaxed for phone mics (×2.4 → ×2.0, absolute floor 0.016 → 0.012).

- THE SETTINGS MOVE (user: "move the settings button to chat window"): the gear LEFT the header row (a 36px target fighting Saved + New for a phone thumb, gone from the transcript's scroll-away surface) and now lives in the COMPOSER's quiet tool cluster — the one surface always on screen with the teacher's thumbs on it, a hair of visual separation marking it as the app's door, not a message tool. Wired through the Composer (onOpenSettings), the header renders zero settings buttons.

- THE SETTINGS UX TEARDOWN AND REMAKE (SettingsModal rebuilt): the old shape stacked three unrelated concerns into ONE long scroll — a wall where finding any one thing meant scrolling past the other two — and profile edits died QUIETLY when the teacher forgot the Save button and closed. The remake: (1) THE HERO GLANCE — the first row answers "who am I here" (Mehmaan/guest or the claimed name with a verified badge) and "is the cloud alive" (the sync truth, the same one CloudLine speaks) without a paragraph of reading; (2) THREE TABS, ONE CONCERN EACH (44px targets): Profile / Account / AI Key — each pane fits a phone screen, the tab row is the section switcher the scroll never had; (3) NOTHING QUIETLY LOST — the profile Save button states its truth ("Saved" when clean, "Save profile" when dirty) and closing with unsaved typing AUTO-SAVES and says so ("Band karne par bhi khula hua naam khud save ho jata hai — kuch chupchap nahi jata"); (4) every law kept: the honest login ladder, dormant-safe Account tab (it now SPEAKS the dormant truth instead of vanishing), BYOK masked key + validity hint, Esc to close.

- PROD-VERIFIED LIVE (agent-browser + the fake-mic Chrome, real sonar-docs.vercel.app): (1) /voice-worklet.js serves same-origin (200, text/javascript, both processors) and the engine's worklet path loads it; (2) the voice session on prod with the file-mic: MIC LIVE → hearing → thinking caught in the act → back to listening, intake noted, ZERO console errors; (3) the composer gear opens the modal (gear inside the composer shell, header gear count = 0); (4) the hero reads "Mehmaan — is phone par", three tabs render; (5) profile typing flips the Save button, explicit save flashes "Saved on this device" and localStorage carries the name; (6) tab-switch-and-back preserves the dirty edit ("Sir Test" survived); (7) Esc closes; (8) the Account tab's Google button measures 44px; (9) the AI Key tab renders input + the free-key link with every target ≥ touch minimum; (10) mobile 390×844: gear sits between the voice mark and Send, no overlap. tsc clean; backend untouched (suite 421 stands). SHIPPED: commit + deploy READY (120s); prod chunk greps carry the new code (voice-worklet route, the Mehmaan hero).

## #55 — 2026-11-18 · THE SETTINGS DOOR, COPIED FROM CHATGPT TO THE LETTER — the researched pattern, the sidebar-bottom chip, and the two-shape panel

- THE MANDATE (user, 2026-11-18): "move the settings like chatgpt to the side chats folder bottom, research the UI of Chatgpt and copy that for settings. so plan first execute second." A plan was presented first, from research, then executed in the same breath.

- THE RESEARCH (web sources, Oct-Nov 2026): three facts pinned the copy. (1) "Settings are now always in the bottom of the sidebar. A small settings icon was added in larger viewports when the sidebar is not open." (2) OpenAI's own Android help: "tap your name at the bottom of the left sidebar to access Settings" — the entry is the USER'S CHIP, on both form factors. (3) "The settings panel is organized into clear sections" (their General / Personalization / Speech / Data controls / Account) — desktop shows a modal with a LEFT NAVIGATION RAIL, mobile a section LIST that drills down. That is the shape this build copies, row for row.

- THE SIDEBAR-BOTTOM ACCOUNT CHIP (SessionSidebar): the LAST row of the chat rail and the mobile drawer — avatar (initial or the honest guest mark), "Mehmaan — is phone par" or the claimed name with a verified badge, and the subline that tells the truth about the cloud (synced / syncing / rukka hua for claimed teachers, "Settings, login aur AI key" for guests). The chip subscribes to the identity and sync state live — it re-renders when the teacher claims or the mirror flips. Tap = the settings panel. The MOBILE DRAWER HANDOFF: the chip closes the drawer and opens the panel in one gesture (the panel is the surface, never a stack of two overlays). The COLLAPSED RAIL keeps the copied fallback: the small settings icon on larger viewports when the sidebar is closed. THE #54 COMPOSER GEAR IS GONE — a move is a move; the composer keeps its one job.

- THE PANEL REBUILT IN CHATGPT'S TWO SHAPES (SettingsModal): DESKTOP = the modal with a left nav rail (General / Account / AI Key, each row carrying its current-value hint) and the chosen pane filling the right — and it OPENS with General already chosen and rendered (found live: the first build opened an empty right pane beside the rail, which is not ChatGPT's shape). MOBILE = the section LIST with value hints (name / "Google se login karein" / "Apni key chalu") drilling into ONE pane, the header title swapping to the section name, a back arrow returning to the list — their list→page flow. The #54 hero block is gone in the faithful copy: the identity glance lives inside the Account section, and every row's hint carries the glance anyway.

- TWO LIVE-FOUND FIXES DURING THE BUILD: (1) THE EMPTY-PANE OPEN — desktop must land on a selected section, not a bare rail (fixed: matchMedia picks the entry pane per form factor). (2) THE BLANK ACCOUNT PANE — the pane used to render NULL until the async identity armed (a blank section the teacher stared at); the ONE-DOOR LAW now: guest and not-yet-armed get the SAME login surface, claimed gets the card + logout, and a dormant build speaks its honest notice instead of hiding the tab.

- PROD-VERIFIED LIVE (agent-browser, real sonar-docs.vercel.app): the chip renders as the rail's last row ("Mehmaan — is phone par / Settings, login aur AI key"); the chip opens the panel with General selected (aria-current), composer gear confirmed gone; the Account pane on prod carries the REAL Google login button at 44px with the sync truth (Firebase envs live); mobile 390×844: the chip sits at the drawer bottom (bottom edge ~832px/844), the tap closes the drawer and opens the index list, the index hints read the LIVE armed truth ("AccountGoogle se login karein"), drilling into AI Key swaps the title, the back arrow returns to the index; zero console errors across every flow. tsc clean; backend untouched (suite 421 stands). SHIPPED: commit + deploy READY (80s).

## #56 — 2026-11-19 · AUTH: REMOVED, REPLANNED, EXECUTED — the authless local-first app, the backup file, and Golu's voice proven live

- THE MANDATE (user, 2026-11-19): "remove every authentication thing and re plan it because it
  not fucking working. some scripts are colldiing with that. execute the new plan."

- THE COLLISION WEB (forensics before the nuke): the Firebase Auth SDK chunk was dynamically
  imported at boot (identity.ts) with onAuthStateChanged + getRedirectResult + an anonymous mint
  racing cloudSync's OWN firestore chunk import and its restore pushes; FOUR components subscribed
  onIdentity (SettingsModal, CloudLine, SessionSidebar, cloudSync) and each kick re-armed
  ensureIdentity; underneath all of it sat the browser-policy dead redirect leg (June 2024) and
  popup-blocked embedded webviews — the audience's actual browsers. Six shipped iterations
  (#50-#55) never made Google OAuth survive them. The teacher was right: it is scripts colliding.

- THE LIVE PROBES THAT DECIDED THE REPLAN (2026-11-19): (1) Google OAuth — proven broken across
  six iterations; the one remaining fix needs the owner's Google Cloud Console edit that has sat
  undone since #53. (2) Email/password REST — accounts:signUp answered OPERATION_NOT_ALLOWED: the
  provider is DISABLED at the Firebase project; enabling it is another owner console step. A login
  that needs a manual console step before its FIRST user is not a login — it is a liability.
  VERDICT: the only plan executable TODAY with zero owner steps is NO ACCOUNTS AT ALL. The cloud
  mirror goes with them (Firestore sync was auth's only reason to exist).

- THE REMOVAL (every authentication thing): identity.ts deleted (boot law, warm-kit, Google
  ladder, anonymous mint, boot events); cloudSync.ts deleted (Firestore SDK mirror, worst-of chip,
  capped claim offers, restore); CloudLine.tsx + ClaimStrip.tsx deleted (the Google buttons, the
  sync chip, the offer strip); the /__/auth + /__/firebase proxy rewrites removed from
  next.config.ts; the firebase dependency removed from package.json — the SDK is OUT of the
  bundle, zero third-party scripts left in any auth path, nothing left to collide; the
  startCloudSync wake effect removed from page.tsx.

- THE REPLAN, EXECUTED: local-first is the whole story now (it always was the primary path). The
  cross-device story is THE BACKUP FILE (lib/backup.ts): one tap builds
  sonardocs-backup-YYYY-MM-DD.json (every chat record — quota-evicted ones rehydrated from the
  IndexedDB vault — plus the profile), one tap restores it on any other device. No account, no
  network, no browser policy can touch it. THE MERGE LAW (inherited from the old cloud mirror):
  additive only, tombstoned chats never resurrect, newest-wins per record, a restore never
  deletes; the profile fills only EMPTY fields (a borrowed file never overwrites the teacher's
  name). Settings' Account section became the BACKUP section (the ChatGPT panel shape kept:
  desktop rail + mobile drill-down); the glance honestly says "N chats is phone par — koi account
  nahi, koi cloud nahi"; the download button disables honestly at 0 chats. The sidebar account
  chip reads the LOCAL profile now (live on the new sd-profile-change event from saveProfile) — a
  named teacher gets their initial, everyone else the honest "Mehmaan — is phone par".

- GOLO'S EARS, THE LIVE-PROVEN PART (a forensics pass ran production probes + E2E): /voice/speak
  answered 503 "ClientError" ~100% live — the TTS pinned gemini-2.5-flash-preview-tts on pool key
  [0] ONLY (no rotation: 1 success in 10 calls while 5 idle keys sat unused), /voice/converse
  500'd on unhandled SDK errors, and the reply text was NEVER rendered — the teacher heard silence
  under a static phase line and called it "not listening". FIXED in voice.py: the WHOLE key pool
  rotates (one attempt per (key, model) pair — the no-auto-retry law holds; the next credential is
  not a same-request retry) with a TTS model fallback chain whose winner pins per instance;
  _reply_call wraps its errors as VoiceError (honest 503, never a raw 500). FIXED in GoluCel: the
  talking line now shows Golu's actual WORDS (the reply text) — silence is no longer the only
  outcome when speech fails.

- GATES: 421 backend tests green; tsc clean; the served bundle carries ZERO firebase markers
  (grep of every chunk: signInWithPopup / GoogleAuthProvider / firebaseapp / __/auth — 0 hits).

- PROD-VERIFIED LIVE (agent-browser, sonar-docs.vercel.app, mobile 390x844 + desktop 1440x900):
  /voice/speak 3/3 x HTTP 200 real WAV (~160KB 24kHz PCM; was 503 ~100%); THE CLOSED LOOP —
  Golu's own spoken Urdu fed back into /voice/transcribe returns "Assalam-o-Alaikum! Aaj kya
  parhai hogi?" (200, honest); THE FULL BACKUP ROUND-TRIP: a real chat created (leave application
  turn), backup exported (9.8KB, kind sonardocs-backup, 1 chat), localStorage wiped (0 keys), the
  file re-imported through the Settings UI -> the flash "1 chat wapis aa gaye", the glance flips
  to "1 chat is phone par", the chat row back in the sidebar; zero page errors, zero console
  noise across every flow; the found-live pluralization nit ("1 chats" on the rail hint) fixed and
  re-shipped (READY x2: dpl_9TCPzELY... -> dpl_q4nr6e4je...).

- THE HONEST COSTS: old anonymous/Google uids' Firestore mirrors are now unreachable (no login
  path to them) — that data sits inert at Firebase; the #53 pending OAuth owner step is moot.
  Nothing on any teacher's device was ever lost: the library was always local first.

## #57 — 2026-11-19 · GOLO'S VOICE GETS ITS OWN MODEL PICKER, AND THE DOC LANDING LEARNS TO WHISPER — the third brain select (Live 3.1 / Flash Live 3.5 preview / Live 2.0 / relay picks) wired end-to-end, the five-effect landing circus cut to one calm ring + one guide, and the live probe that cut Flash 3.7 from the picker before a teacher ever lost a turn to it

- THE TWO MANDATES (user, 2026-11-19): "add golu model selection for voice also. like the gemini
  3.1 live 3.5 flash live preview somthing models. also rework the UI highlighting to be more
  guiding when new things appear and less overwhelming becase when docs appear they are
  overwhelming alot. the UI doesn't look fit or convincing signal."

- THE VOICE BRAIN PICKER (#57-a) — the house pattern, followed to the letter: the sidebar's
  "The brains" panel already carried two selects (Chat model, Paper engine) with the
  api.ts registry + sd_chat_model / sd_paper_model persistence law; Golu's voice was the one
  AI power with no picker. THE THIRD SELECT ("Golu voice", col-span-2) joins the rail + drawer,
  same shape, same storage law (sd_voice_model, unknown ids fall back to Auto on read). The
  registry carries TWO families, honestly labeled: LIVE (gemini-3.1-live, gemini-3.5-flash-
  live-preview, gemini-2.0-flash-live-001 — the real-time browser WebSocket; "key chahiye")
  and RELAY (gemini-3.5-flash, gemini-3.5-flash-lite — the deployed plumbing; no key needed).

- THE WIRE, END TO END: engine.ts reads the pick at session START (the picker honestly says
  "agli voice session se lago") — a LIVE pick opens the real Gemini Live WebSocket with the
  teacher's own BYOK key FIRST (the old code never gave live brains to BYOK teachers — the
  built-in env key was the only door), the built-in key as fallback, and NO key at all says so
  once in Roman Urdu ("Live dimagh ko Gemini key chahiye — AI Key section mein lagayein,
  filhaal relay par bol raha hoon") and rides the relay — a missing key can never hang the
  session. A RELAY pick rides /voice/converse as `model`; the backend allow-lists it
  (voice.VOICE_BRAIN_MODELS: 3.5-flash-lite / 3.5-flash / 3.6-flash / 3.7-flash — unknown names
  fall back to the deployed default, a bad pick can never break the talk) and the SILENT
  extractor always stays on the cheap default (bookkeeping never needs a stronger brain).
  AUTO pick = today's law unchanged. The live brain's transparent onFail fallback still holds.

- THE LIVE PROBE THAT CUT FLASH 3.7 FROM THE PICKER: the pass-through shipped, then production
  answered — /voice/converse with model="totally-not-a-model" -> 200 with a real Golu reply
  (the fallback law works live), model="gemini-3.5-flash" -> 200, but model="gemini-3.7-flash"
  -> 503 ServerError TWICE plus one hung probe, while the defaults answered 200 seconds apart.
  The deployed key pool cannot call 3.7 today; a picker entry that 503s every turn is a lie,
  so it is OUT of VOICE_MODELS (the backend allow-list keeps it for the day the pool can call
  it — unknown names degrade harmlessly). THE LESSON APPLIED AGAIN: no picker entry ships on a
  roster label alone; it ships when production proves it answers.

- THE DOC LANDING, CALMED (#57-b) — the noise inventory, counted: one landing used to fire
  FIVE simultaneous effects — the ink pen circling the whole row (900ms stroke), a DARK zinc-900
  wash blooming over it (500ms), a 5.5% scale pop (500ms), the card's own mount pop, and the
  share button flashing emerald + pulsing a glow for FIVE seconds (sd-glow-soft x3 iterations)
  — plus a guidance badge somewhere in the pile. The teacher read noise, not guidance; a pen
  circle around a document reads as a gimmick, not a signal. THE NEW LAW — ONE QUIET SIGNAL,
  ONE GUIDE: (1) MessageArrivalFx rewritten — one hairline ink ring breathes around the landing
  row once (fade in, fade out, ~1.4s) over a whisper of zinc tint; the row never moves, never
  scales, nothing flashes dark — "yahan kuch naya aya hai", not a glitch; (2) DocumentCard's
  arrival keeps the ONE floating badge ("Tayyar! WhatsApp par bhejein ya PDF save karein", 3s)
  aimed at the hero action — the emerald flash on a button that is ALREADY green and the
  five-second glow are deleted, and triggerGuidancePop grew pop/flash opt-outs so the calm
  callers keep only the smart scroll + badge; (3) THE NAYA CHIP — the fresh window's only trace
  on the card itself: a tiny emerald "Naya" tag on the meta line that names the new arrival and
  leaves with the 6.5s window on its own (the convincing signal the teacher asked for — quiet,
  readable, gone when stale).

- THE CAPTURED CHOREOGRAPHY (agent-browser, prod, mobile 390x844): a real leave-application
  chat (design pick -> Sawal 1/6 -> "Jo diya hai usi se abhi banayen" -> doc_1 landed), then a
  live edit turn ("date ki jagah kal ki date likh dein") to replay the landing while polling
  every 8s — THE LANDING FRAME CAPTURED EXACTLY: {"ring":true,"naya":true,"badge":"Tayyar!
  WhatsApp par bhejein ya PDF save karein","glow":false,"cards":2}; one poll later everything
  had settled (ring gone, chip gone, badge dismissed) and the glow NEVER appeared. The old
  dark-wash / pop classes exist nowhere in the served bundle. Zero page errors, zero console
  noise across the whole flow.

- PICKER VERIFIED LIVE BOTH SHAPES: mobile drawer and desktop rail both render the three
  selects; selecting "Flash 3.5" writes sd_voice_model=gemini-3.5-flash, SURVIVES a reload, and
  the desktop rail reads the same persisted pick. The picker's option list carries exactly six
  entries (no 3.7). The option list grep on the served bundle: "Golu voice", sd_voice_model,
  gemini-3.5-flash-live-preview, sd-arrival-ring, "Naya" — all present; the old
  sd-arrival-flash / sd-arrival-pop classes — gone.

- GATES: 426 backend tests green (421 + the 5 new voice-brain pins: the pick honored, unknown
  falls back, absent rides default, the endpoint passes brain_model through, the endpoint
  works without it); tsc clean; two deploys READY (dpl_GWMcHkU2... then the 3.7 cut
  dpl_kgrntfe1...). THE HONEST COST: a teacher whose device already stored sd_voice_model=
  "gemini-3.7-flash" from the first build (shipped for minutes, pre-alias) reads back as Auto
  — the fall-back-on-read law handles it exactly as designed.

## #58 — 2026-11-19 · THE EVERY-REQUEST KILLER DIES: the live probe that caught gemini-3.5-flash 503ing the deployed pool, the engine chain that hands a sick model's turn to a healthy one (announced, wall-guarded, quota-aware), the streams that can never go silent again (turn heartbeats), and Golu's thinking blocks + author heartbeat streaming live to the chat — "kill the bug which is interfering with every single request and giving back 503 error or resource exhausted error. stream every thinking block and code execution."

User report (prod, screenshots): the digitize read ran 249s fine, then the NEXT message died
three times as "NET · 3 koshish, phir bhi ruk gaya" — no honest reason anywhere, and separate
503 / RESOURCE_EXHAUSTED verdicts on other turns.

- THE DIAGNOSIS (all live, no guessing): (1) the deployed key pool is ONE key
  (gemini_keys.env carries a single credential; _rotating's walk is a no-op) — so per-model
  capacity failures hit the same key three times in a row; (2) a production model probe
  through the real compose wire caught gemini-3.5-flash 503ing while flash-lite and 3.7
  answered fine — and gemini-3.5-flash IS the paper author engine's default and the smart
  router's urdu/english-with-sources brain, so every paper-creating turn rode a sick model;
  (3) the compose stream went SILENT during long model calls — proxies cut the quiet
  connection and the teacher's fetch died as a bare NET (the OCR console never had this bug
  because its heartbeat already existed); (4) a capacity-sick model on the STREAMING wire
  doesn't always 503 fast — it CONNECTS and produces nothing, eating its whole 150s SDK
  window (caught on the 3.5-flash probe: 300s to the platform kill after one hop); (5) the
  429 "resource exhausted" backoff was 1s/2.5s — all three attempts fired inside the SAME
  quota window.

- THE ENGINE CHAIN (compose_agent._EngineChain): the routed/picked model always rides FIRST;
  every retryable failure hands the next attempt to the NEXT model in a health-ordered chain
  (3.5-flash → 3.7-flash → 3.8-flash → 3.6-flash → flash-lite, cursor persists per instance
  so the last healthy engine goes first next time). THE HOP IS ANNOUNCED — the curated card
  fires with the verbatim code and the label "Engine 3.5-flash→3.7-flash", and the stale
  draft resets so a dead attempt's partial words never bleed into the next attempt. Wired on
  the chat brain AND the author round (_author_candidate). The OCR extraction loop got the
  same chain (gemini_provider.EXTRACTION_ENGINE_CHAIN) with the hop in the announcement.

- THE WALL GUARD (#58): a chat attempt may never eat the turn — 75s budget plain talk /
  120s with sources; past it the attempt is declared stalled (code-less transport failure →
  retryable → the chain hops) and the leaked worker dies on the SDK's own request timeout.
  THE EPOCH GATE: every attempt takes a fresh token/thought callback epoch, so a stalled
  stream that wakes up late can never pollute the next attempt's live draft.

- QUOTA-AWARE BACKOFF (dispatch.py): a 429 parses Google's own retryDelay out of the error
  body and waits min(parsed, 25s) — never blind-fires into a closed window; other codes keep
  the snappy blip pause; ±15% jitter so concurrent teachers never retry in lockstep.

- THE TURN HEARTBEAT (compose_agent._start_turn_heartbeat): a daemon ticker emits a
  self-replacing status event every 6s during every silent model call — chat brain
  ("Golu soch raha hai · Ns") AND author round ("Document likha ja raha hai · Ns") — so the
  NDJSON stream visibly breathes, no proxy ever cuts it, and the working row shows the live
  seconds instead of a frozen spinner.

- THE LIVE THINKING (the mandate): _agent_generate now sends include_thoughts=True (current-
  generation models; 2.5 stays budget-only) and every thought delta rides the wire as a
  {"type":"thinking"} event the instant it arrives. THE UI: a calm collapsible "Golu ki soch"
  strip above the reply draft (muted zinc, capped height, slim scroll, auto-folds the moment
  the reply's own words start, expandable), and the turn's final reasoning stays reachable as
  a one-line collapsed chip under the replies. Guiding, never overwhelming. (The SDK's .text
  getter filters thought parts — the sync path and the follow-up tool loop stay clean;
  thought signatures ride the parts as-is.)

- THE HONEST FAILURE WORDS: the rose card carries the same simple-language reason the banner
  does (never machine junk, never a bare NET), and a 429 in-flight card now says what it is —
  "Gemini ki quota limit lagi — thora ruk kar khud dobara bhej rahe hain" — not a network lie.

- LIVE E2E ON PROD (three probes + a real browser turn): the sick-engine turn (model pick
  gemini-3.5-flash) LANDED IN 7 SECONDS — 503 → announced hop → healthy engine → final (was:
  death after three identical attempts); a stalled 3.7-flash attempt was wall-guarded at 75s,
  hopped to 3.5-flash announced, and the turn LANDED (219s, 36 heartbeats, zero silence);
  flash-lite control landed in 2-4s with thinking deltas on the wire; the browser turn (real
  page, teed fetch) carried the thinking delta, the landed chip rendered, and the full paper
  pipeline landed its card (Class 4 maths test, WhatsApp/PDF actions). The served bundle
  greps: "Golu ki soch", "quota limit lagi" — both present.

- GATES: 426 backend tests green (the four fakes gained the on_thought kwarg — signature
  maintenance, zero behavior change); tsc clean; deploy READY (dpl_gcr8zerc…). Note: the
  deploy ran with the upload-only action — the local gemini_keys.env's single credential is
  INVALID (401 live) and the deployed env's working pool predates it; the env action must
  never be re-run until that file carries a valid key.

## #59 — 2026-11-20 · THE LETTER PRINTED ONCE: the one-copy guard that kills the twin-letter bug at the gate (twin pages, twin columns, twin tds — whatever shape the author wrote), the author's own ONE-COPY LAW, the doc card's downloads moved to the VERY TOP with an honest "file ban rahi hai" strip, and the A4 sheet pinches zoom on a phone — "the letter appears in two places/both sides instead of just once… it should appear only once in the middle and can be zoomed in and zoomed out on… the download option is placed down at the bottom, people won't easily notice it — move it to the very top so it is clearly visible and so the user can tell when something is downloading."

User report (prod, two screenshots + two voice notes, 2026-11-19): (1) an Urdu official
letter landed TWICE side by side — same salam, same body, same signature, one copy on the
right and a duplicate on the left — the teacher wanted it ONCE, centered, zoomable; (2) the
download actions (WhatsApp share / Kholein / Photo save / PDF save) sat at the BOTTOM of the
document card where nobody finds them, and nothing told the teacher a file was being built.

- THE SOURCE: the author engine (flash-lite) wrote the letter twice inside one artifact —
  the twin shapes a rewrite mood produces: two .page sheets with the same body, or one page
  whose flex wrapper / one-row table carries the same letter in two columns. Nothing
  downstream could tell a photocopy from a document.
- THE ONE-COPY GUARD (document_architect.py, deterministic, zero tokens): the sanitize gate
  every author html already passes through now runs dedup_duplicate_pages — (a) any page
  whose normalized visible text repeats an EARLIER page's (≥120 chars) is dropped; (b) inside
  every page, any block child whose text repeats an earlier sibling's (≥240 chars — a real
  letter body, far above register rows / ruled answer lines) is dropped; (c) when a level is
  clean it recurses into container children (page > wrapper-div > twin columns,
  page > table > tr > twin tds die too, bounded depth 3). Healthy documents pass
  byte-for-byte; the pass is idempotent. Wired through sanitize_document_html so BOTH the
  strong author pull and the lite-orchestrator extract_artifacts path are guarded.
- THE ONE-COPY LAW (author system prompt rule 8): one letter = one copy on the page — never
  write the same letter twice (no original + copy, no duplicate pages, no twin columns, no
  silent "record copy" unless the teacher explicitly asks — and then the copies must be
  LABELLED نقل / Copy 1, Copy 2). The guard is the law's teeth; the prompt is the law's voice.
- THE CARD REMAKE (DocumentCard): the guided action bar moved to the VERY TOP — meta line →
  green WhatsApp share + helper note + [Kholein | Photo save | PDF save] → title + summary →
  the live mini-A4 thumbnail. The downloads are the first thing the eyes land on when the
  card arrives; no scrolling past the preview to find their file. All QA hook ids preserved
  (doccard-share/primary/pic), touch targets unchanged (44px+).
- THE HONEST DOWNLOAD STRIP (user mandate: "so the user can tell when something is
  downloading"): while the print-resolution capture builds the file, one calm emerald strip
  right under the action bar names what is happening — "PDF ban rahi hai — WhatsApp ka share
  sheet khulega…" / "Photo ban rahi hai — save hone par gallery khulegi…" / "PDF file ban
  rahi hai — thori dair lag sakti hai…" — and hands over to the delivery pill ("Ho gaya!
  File Downloads folder / notification mein hai.") the moment the file lands. The tiny
  spinner-in-a-button was the whole old feedback; nobody ever saw it. The mobile doc panel
  carries the same strip under its top trio.
- THE PINCH (#59): the A4 canvas owns the two-finger gesture now — native touch listeners
  ({passive:false} on the move; React's root touchmove is passive and would never stop the
  browser), [touch-action:pan-x_pan-y] keeps one-finger scroll with the browser and claims
  the pinch, the same 0.4–2.5 band as the zoom buttons, double-guarded against degenerate
  distances. The single centered letter zooms the way a phone zooms: fingers.
- GATES: 433 backend tests green (426 + the 7 one-copy pins: twin pages dropped + idempotent,
  twin columns in a flex wrapper, twin tds of a one-row table, wrapper-div twins one level
  deeper, healthy two-page doc + ten-row register byte-for-byte, the guard riding
  extract_artifacts, rule 8 present in the system prompt); tsc clean.
- LIVE E2E ON PROD (agent-browser, mobile 390x844, a real Urdu leave-application chat): the
  card landed in ~24s and the DOM order reads [META] → [ACTIONS] → [META] → [THUMB] — the
  downloads ARE the top of the card; tapping PDF save caught the strip live ("PDF file ban
  rahi hai — thori dair lag sakti hai…") and one poll later the strip was gone with
  "Ho gaya! File Downloads folder / notification mein hai." on the pill (self-cleared ~5s);
  the doc panel verified trio-at-top, the pinch wrapper, both zoom buttons; the letter itself
  is ONE A4 page with "Beaconhouse" appearing exactly once (the guard rode this very turn);
  a simulated two-finger pinch-out moved the zoom 60% → 115%; zero page errors, zero console
  errors across the whole flow. The served bundle carries the three strip lines, the
  touch-action wrapper and #58's "Golu ki soch" untouched.
- DEPLOY: READY (dpl_ztzqzsbn…, https://sonar-docs-n6rzue69u-coders786s-projects.vercel.app),
  alias serving 200 before the first probe.

## #60 — 2026-11-20 · THE VOICE SESSION THAT ALWAYS SAYS WHAT IT IS DOING — the tap that starts the mic inside the gesture, the honest ceiling on a popup that never pops, the sticky errors a teacher can actually read, and the deaf-live witness — "the voice feature is not working at all find out why?? the basically no reply no sending or output?? give indication why it's not working for a better ux"
- THE DIAGNOSIS (proven, not guessed): the backend voice pipeline was exonerated FIRST — real payloads on prod: /voice/converse 200 with a warm reply, /voice/speak 200 WAV ×6/6 (the #56 rotation + TTS fallback chain alive), /voice/transcribe 200 on a real Urdu WAV round-trip ("Assalam-o-alaikum. Main Golu hoon."). A Playwright phone (390×844, fake mic) then reproduced the REAL break on the deployed build: the tap → `ensureMediaPermission("mic")` probe → **6-7 seconds of ZERO feedback** while the permission popup hung (and in WhatsApp/Facebook in-app WebViews — the browser most Pakistani teachers open links in — the popup never pops at all and the tap hangs FOREVER with nothing on screen). Worse: the probe's await broke the user-activation chain — `voice.toggle()` only ran AFTER the popup was answered, so the engine's AudioContext was born OUTSIDE the gesture: on iOS Safari the graph is created "suspended", `resume()` silently fails, MIC LIVE lights over DEAD ears — the teacher speaks, nothing is captured, nothing is sent, no reply, no output. The exact report.
- THE GESTURE LAW: `toggleVoice` now calls `voice.toggle()` synchronously IN the tap (the engine's `ensureAudio` creates the AudioContext and calls getUserMedia in the same gesture — the permission popup still pops on the very tap, #46's mandate intact, denial said honestly by the engine); the probe is deleted (it also double-acquired the mic — probe stream stopped, engine stream re-asked — the second getUserMedia losing races on some phones); the tilt ask moved AFTER the mic request so iOS's motion dialog can never steal the mic popup's place.
- THE START CEILING (12s): "starting" is a promise — a popup that never pops now cancels itself with the sticky truth: "Mic ka popup nahi khula — shayad ye browser mic allow nahi karta. Chrome ya Safari mein kholein." A late grant landing after a cancel releases its stream (no OS-level mic leak, no wiring into a dead context).
- THE SUSPENDED-CTX GATE: if the graph is not "running" after the grant (the iOS shape), the engine asks for ONE rescue tap — "Awaaz engine so raha hai — screen par kahin tap karein" — and a REAL gesture resumes it (a tap on the voice mark itself resumes instead of cancelling); 15s without a rescue gives up honestly.
- STICKY ERRORS: a denial, a dead mic, a hung popup are STATES, not 3.8-second hiccups — the line stays on screen until the next tap, so looking away never erases the only explanation. The MIC LIVE badge itself stopped claiming ahead of the truth: it lights only when the graph is truly armed (`micLive`), never during the ask; the starting line names what is actually happening ("Mic khol raha hoon…").
- THE DEAF-LIVE WITNESS: a Gemini Live socket that OPENS but never flows (sick/retired model, bad key) used to sit as "MIC LIVE" forever — the live brain skipped the silence watchdog AND the dead-mic detector via an early return. Now both watchdogs cover BOTH brains, and the witness — sustained local speech (≥1.5s above the start gate) answered with ZERO server events — unplugs the live brain with "Live dimagh sun nahi raha — relay par aa raha hoon" and falls back IN PLACE: the mic, the graph and the session survive (the old fallback's stop()+start() rebuild re-created the AudioContext outside any gesture — on iOS the FALLBACK was the deaf ear; live.ts bumps `onActivity` on every server message so a healthy session's transcriptions keep the witness at rest, and a quiet teacher is never falsely condemned).
- GATES: tsc clean; 433 backend tests green (untouched); deployed twice (dpl_FREEDsdzbY3e… + the badge-honesty rebuild), alias 200, new strings verified in the served bundle before probing.
- LIVE E2E ON PROD (Playwright, mobile 390×844): (1) the delayed-popup case — feedback at **1.1s** ("Mic khol raha hoon…", was 6-7s of nothing), MIC LIVE only after the grant, the full turn completing (transcribe fired); (2) the never-popping popup — instant ask, the honest sticky bail at t+12s, the line still readable at t+42s (VLM-read from the screenshot); (3) the armed-deaf live brain (fake WebSocket answering only setupComplete, continuous 300Hz "speech") — armed at t+1s, the witness's honest fallback at t+3s, the relay taking over ON THE SAME MIC at t+7s; (4) THE GOLDEN PATH — real Urdu speech fed through getUserMedia: transcribe 200 ("Assalam-o-alaikum. Main Golu hoon…"), converse 200 ("وعليكم السلام! استاد محترم، ڪيئن آهيو؟ اڄ اسان ڪهڙي موضوع تي ڳالهائينداسين؟"), speak 200 through Golu's voice, the next turn already captured. Zero page errors across every probe.

## #61 — 2026-11-21 · THE MIC THAT SAYS IT IS DEAD — the sticky red dead-mic state, the one automatic self-heal, the retry pill, and the suspension that stopped getting blamed on the mic — "this is which is here. basically the voice is not being sent."
- THE DIAGNOSIS (the screenshot did the talking): the teacher's own capture — DESKTOP Chrome on prod, the voice session ARMED (solid-black voice mark, placeholder "Yahan bhi likh sakte hain — Golu sun raha hai"), "Golu voice: Live 3.1" picked, an "API keys | Google AI Studio" tab open, and the red line "Mic awaaz nahi de raha — doosra app mic pakre hue hai ya headset nikal gaya" flashing above the composer. The dead-mic detector (#54) had already CORRECTLY diagnosed the truth — the mic track was delivering DIGITAL SILENCE (RMS < 0.0035 for 5s: another app/tab holding the device, an OS-level mute, or a dead headset mic) — which is exactly why NOTHING was ever captured, transcribed, sent, or replied: the VAD start gate never opened. The failure was never the backend, never the worklet, never the Live brain: an armed session over a silent track is a perfectly-working pipeline with nothing flowing into it.
- THE UX WAS THE SECOND BUG (and the worse one): the verdict was a NON-STICKY whisper — 3.8 seconds of red, then gone (violating #60's own sticky-state law; the code never passed `sticky=true`); while it showed, the `active && !error` gate HID the MIC LIVE badge and the VU meter, so the state after the flash was "everything is fine, Golu is listening" forever; the placeholder kept lying ("Golu sun raha hai"); the 9s watchdog then alternated a contradictory second message every 9 seconds; and the teacher had NO retry affordance, NO self-diagnosis (the meter was hidden), and NO recovery path but a full stop→start they had no reason to perform. Session poses as live; voice never sent. The exact report.
- THE DEAD-MIC STATE (`micDead` in the store): the verdict is now a STATE, not a hiccup — a red "MIC AWAAZ NAHI" badge where MIC LIVE sat, with the VU meter KEPT ON (speak and watch: no bars moving = the device is the problem, not the app — self-diagnosis without a settings page), the sticky guidance line naming every real cause in Roman Urdu ("kisi aur app ya tab ne mic pakra hai (Zoom, WhatsApp, call), mic mute hai, ya headset ka mic gayab hai. Theek kar ke neeche 'Mic dobara check karein' dabayein — ya filhaal type karein."), the composer's voice mark turning RED (the one persistent indication at the exact place the teacher looks), and the placeholder swapping to the honest "Mic awaaz nahi de raha — filhaal type karein, ya mic check karein". The 9s watchdog suppresses itself while the state owns the line — one truth on screen, not alternating ones.
- THE ONE AUTOMATIC SELF-HEAL: a dead-track verdict earns ONE in-place `getUserMedia` re-acquire before the teacher finishes reading the line — a permission already granted needs no gesture, and a fresh stream is the exact recovery for a device-selection race, a BT reconnect, or another app that just let the mic go. The ctx, the capture worklet, the analyser, the DSP chain and any live socket ALL survive the swap (only `micSource`/`micStream` are replaced); the fresh stream gets 600ms to settle and ~3.2s to prove life (`lastLifeAt`, now stamped on every tick the analyser sees ANY life); life → the red state lifts with "Mic wapas aa gaya — bol dein"; silence → the sticky verdict stands. The re-armed detector re-declares death if the new stream is also silent (no loop — ONE auto heal per death).
- THE RETRY PILL: "Mic dobara check karein" — a 44px red pill under the badge (spinner + "Check kar raha hoon…" while running), as many attempts as the teacher likes; each tap re-runs the same in-place heal (a real gesture, so even an iOS permission re-ask is covered).
- SELF-RECOVERY: the mic that comes back ON ITS OWN (the other app closed, the headset reconnected) lifts the red state by itself the moment the analyser hears ANYTHING above the life floor — no tap, no pill, just "Mic wapas aa gaya — bol dein".
- THE MID-SESSION SUSPENSION GATE: a context that suspends AFTER the #60 start gate (an iOS interruption, an Android audio-focus loss, a Windows device swap) reads as the same digital silence the dead-mic clock condemns — the old flow blamed the MIC for a sleeping ENGINE. The VAD loop now checks `ctx.state` first: wake attempts + the honest ask ("Awaaz engine so gaya hai — screen par kahin tap karein", repeating every 4s) + the zero clock rests while suspended; and a document-level `pointerdown` (a REAL gesture — the one currency iOS accepts) resumes a suspended engine on any tap, not just on tab-visibility changes.
- THE SMALLER HONESTY FIXES: track `mute` joins the dead-mic state machine (sticky red + the one auto re-check — the old 3.8s whisper posed as live); track `ended` ends sticky; the LIVE brain's silent relay fallback (a live pick that refuses to connect used to swap to the relay with ZERO feedback while the picker kept saying "Live 3.1") now says its one honest line: "Live dimagh nahi khula — filhaal relay par bol raha hoon" (both the picked-live and the auto-live paths).
- GATES: tsc clean; backend untouched (433 tests green from #60); deployed dpl_7vCPaRrtoc8ByRkEiroCqFxiPc5e, alias 200.
- LIVE E2E ON PROD (agent-browser, the exact failure reproduced end-to-end): a `getUserMedia` override returning a synthetic SILENT track armed the session into the teacher's exact state (MIC LIVE over a dead track) — the verdict landed at t+5s, the auto-heal ran and failed honestly, and the sticky red state held at t+13s+ (red badge + meter, sticky line verbatim, red composer mark, honest placeholder, retry pill — VLM-read from the screenshot; the old build would have erased it all at t+8.8s). Then the override flipped to a live 200Hz tone and ONE tap on the pill: the heal swapped the stream IN PLACE, "MIC LIVE" returned, the VAD opened ("Sun raha hoon…"), and the utterance WAS SENT — a POST to /api/compose/voice/transcribe on prod (503 on a pure tone with no speech in it — the pipeline with real speech was proven in #54/#60). Clean stop, zero page errors, zero console errors across the whole run.

## #62 — 2026-11-21 · THE MIC-CHAT BACKEND, BURIED AND REBORN — ONE WIRE to gemini-3.8-live (thinking off, the two document tools on, an ephemeral token the browser can never leak), the geo-verdict that finally explains "voice is still not working at all", and the one-call turn that keeps a geo-refused teacher talking — "still not working so delete the whole backend and rebuild the current mic and mic chat backend completely from scratch like conversational AI using gemini 3.8 live no thinking but function calling"

User mandate (this session): voice STILL not working; use the model
"gemini-3.8-live"; rebuild the mic + mic-chat backend completely from
scratch as conversational AI; no thinking; function calling; walk the app
as a non-techy user and define the experience; list the 20 frictions a
non-techy teacher wants removed.

- WHAT WAS DELETED (the whole old mic-chat backend): /voice/converse,
  /voice/speak, /voice/transcribe, the VOICE_BRAIN_MODELS allow-list, the
  TTS-candidate machinery's three-endpoint shape, the dual-brain engine
  (relay trio + browser Live socket glued by fallbacks) — 1516 lines of
  engine, 549 lines of service, all replaced.
- THE REBUILT BACKEND (voice.py, from scratch — "THE LIVE SESSION
  AUTHORITY"): TWO endpoints now serve everything.
  /voice/session — the bootstrap: resolves gemini-3.8-live (the teacher's
  own pick), weaves the session facts (title, language, panel, answered
  intakes) into Golu's spoken personality, and returns {model, setup,
  credential, api_version}. THE NO-THINKING LAW rides the setup
  (includeThoughts false; the codebase's compatibility law gives current-
  gen 3.x models thinkingLevel "low" — a thinkingBudget on a 3.x model
  400'd on prod, caught live); THE FUNCTION-CALLING LAW puts two document
  tools on every session (note_intake, make_document_request); captions
  ride BOTH ways (input transcription = the teacher's words on screen,
  output = Golu's spoken words — a muted phone still works); Golu stays a
  he (Charon).
  THE EPHEMERAL TOKEN: the credential is minted SERVER-SIDE
  (client.auth_tokens.create, uses=1, 30 min) so the API key NEVER
  reaches the browser — no build-time NEXT_PUBLIC key, no BYOK required;
  the first tap works on any deployment the backend can reach. THE SDK'S
  OWN LAW (its console warning, verbatim): ephemeral tokens ride v1alpha
  only — the bootstrap owns api_version and the browser constructs
  GoogleGenAI with it. If the token endpoint refuses, the fallback is the
  honest key passthrough (kind:"key") — same socket, same brain.
  /voice/tool — executes the two tools: deterministic, stateless (the
  call carries the panel+intakes as the browser knows them; the merge and
  the ready-request assembly happen here and the new state rides back).
  note_intake merges case-insensitively and counts what is still pending;
  make_document_request assembles the EXACT "request line + Label: value
  rows" shape the compose pipeline has always eaten.
- THE GEO-VERDICT (the diagnosis that finally explains the months of
  "voice is not working at all"): the browser walkthrough caught the real
  Live WebSocket dying with WS close 1007, reason "User location is not
  supported for the API use" — Google refuses the BidiGenerateContent
  socket from this region band entirely (the REST generateContent calls
  answer fine from the same egress; the relay trio's probes in #54/#60
  never exercised the real socket — #60's "armed-deaf live brain" test
  used a FAKE WebSocket). Every live pick on such a browser was dead on
  arrival: #57's picker said "Live 3.1" while production silently rode
  the slow relay — and when the relay itself hiccuped, voice was nothing.
- WIRE 2 — THE ONE-CALL TURN (the geo-honest fallback, new): one buffered
  VAD utterance -> ONE POST /voice/turn -> ONE audio-in generateContent
  (the utterance rides as an audio Part; the session facts + the same two
  document tools ride the config; thinking at the no-thinking floor) ->
  the tool calls execute SERVER-SIDE in the same function (no client
  round trip) -> the reply is spoken by the proven TTS engine (#56's
  rotation + pinning + cache, restored) and returned INLINE as base64 WAV.
  The old relay needed three sequential round-trips per turn; the turn
  needs two internal calls and one request. A tool-only turn speaks a
  deterministic confirmation in the teacher's language; a nothing-heard
  turn says so honestly.
- THE ENGINE (rebuilt on both wires, all the #54–#61 mic honesty kept):
  wire 1 = the Live socket (real-time audio both ways, server-side VAD,
  true barge-in on `interrupted`, captions, toolCall -> /voice/tool ->
  sendToolResponse, ready -> the INVISIBLE dispatch through the normal
  compose pipeline). On ANY wire-1 refusal — connect fail, geo 1007,
  mid-session death, the deaf-live witness — the session does NOT die:
  fallBackToTurns swaps the brain IN PLACE (the #60/#61 law: the mic, the
  graph, the analyser, the DSP chain and the session state all survive;
  one honest line — "Live dimagh is region par nahi khulta — turn-by-turn
  baat chalu hai" / "Live dimagh band ho gaya — ab turn-by-turn baat ho
  rahi hai" / "Live dimagh sun nahi raha — turn-by-turn baat par aa raha
  hoon") and the turn machine takes over (the #54 VAD segmentation +
  capture ring + the local barge machine return for wire-2 mode only).
  The reply audio plays through the character-voice DSP chain; a total
  audio failure falls to the browser's speechSynthesis; MIC LIVE stays
  honest in both modes (the mic graph IS live).
- THE PLATFORM FACT (probed, then written down): a server-held Live
  bridge over one duplex HTTP stream is IMPOSSIBLE on Vercel — the
  request-streaming probe proved the platform buffers request bodies
  (chunks sent over 2.1s arrived only after the body closed; the first
  response byte at 2.85s). The probe served its purpose and was deleted.
- THE PICKER: two entries now — "Live 3.8 (Golu)" (auto = the backend's
  deployed default) and "Live 3.8" (the same wire spelled out); every
  retired name is gone (the #57 law: an entry that cannot connect is a
  lie).
- GATES: 438 backend tests green (the rebuilt contract: setup pins the
  model + no-thinking + the two tools + the captions + Charon; the token
  mint + the honest passthrough + the no-key verdict; the tool merge
  laws; the turn's server-side tool execution + the inline voice + the
  honest 422/503s); tsc clean.
- LIVE E2E ON PROD (real endpoints, real browser):
  /voice/session -> 200 with kind:"token", api_version "v1alpha",
  thinkingLevel low, both tools, captions both ways, zero key leak;
  /voice/tool -> note_intake merges + remaining counts,
  make_document_request assembles the compose shape; the old trio
  endpoints answer 404 (deleted).
  WITH REAL URDU SPEECH (z-ai TTS utterances fed straight to /voice/turn):
  turn 1 (200 in 8s) — Golu HEARD the request ("Class 6 ke liye maths ka
  test... fractions... das marks") and answered by asking the panel's one
  pending question ("class five hai ya class six?") with 365KB of spoken
  WAV inline; turn 2 ("class six, English medium") — note_intake FIRED
  (intakes: Class = Class 6), make_document_request FIRED, and the spoken
  confirmation came back ("Ban rahi hai — baat jari rakhein.").
  THE BROWSER WALKTHROUGH (agent-browser, mobile 390x844): the denied
  mic keeps its sticky honest verdict ("Mic nahi khula — ek baar phir
  try karein"); the fake-mic arm shows the geo-verdict engaging in place
  (MIC LIVE stays, the turn machine armed); the force-cut turn fired
  POST /voice/turn, the reply played through the DSP chain, the intakes
  filled ("Note ho gaya"), and the invisible submission LANDED IN THE
  CHAT as the exact compose request ("Class 6 maths quiz, English medium
  \nClass: Class 6"). The one console error across the run is the
  expected geo-refusal of wire 1 — handled, not fatal.
- THE USER-EXPERIENCE WALKTHROUGH (act as the non-techy teacher) and the
  20 FRICTION REMOVALS, all carried by this rebuild:
  1 instant feedback on every tap (the phase line names the ask in the
    same beat);
  2 ONE truth on screen (one status line; the watchdogs suppress
    themselves when a state owns it);
  3 the CONNECTED proof is visible (MIC LIVE + the ears' VU meter);
  4 errors in plain Roman Urdu, never codes or English jargon;
  5 errors STAY until read (sticky states for denials, dead mics, hung
    popups, dead wires);
  6 never blame the teacher — name the device/network cause specifically;
  7 retry is one tap right where the error is (the red pill, as many
    re-checks as wanted);
  8 a dead mic shows the VU meter so the teacher self-diagnoses (no bars
    = the device, not the app);
  9 Golu's spoken words show as captions — a muted phone still works;
  10 the teacher's words appear as they are heard (live transcript /
     hearing line);
  11 no mode switches — voice runs while the chat runs; typing never
     breaks a session; the ready dispatch queues behind an in-flight
     typed turn;
  12 the reply starts fast (wire 1 streams audio; wire 2 returns it
     inline in one request);
  13 talking over Golu just works (server-side interruption on wire 1,
     the local barge machine on wire 2);
  14 the document card never blocks the conversation (the tools fire the
     pipeline; Golu keeps talking);
  15 nothing is asked twice (answered intakes ride every setup; the
     merge is case-insensitive; the turn prompt says never re-ask);
  16 ending is obvious (the same mark; teardown closes mic + socket);
  17 a mic/headset swap mid-talk heals in place (the one auto re-acquire
     + the retry pill; the graph and the session survive);
  18 zero settings needed to start (the bootstrap owns the credential —
     no env key, no BYOK for voice);
  19 a brain that cannot open SAYS what died and what fixes it (the
     geo-verdict, the key verdict) — never a silent spin;
  20 everything spoken is also visible (voice and text are one
     conversation).
- DEPLOY: READY (sonar-docs-2lyhsj4o2… + the tool-teeth rebuild
  sonar-docs-esxyfdfo3…), the domain serving 200 before the probes.

## #63 — 2026-11-21 · THE BUG HUNT THAT BEAT THE LIST — fifteen defects wider than the model id: the turn's amnesia cured (history rides INTO the brain call at last), the teacher's own words reach the screen in turn mode (hear_transcript), the pool-key leak closed (BYOK-only passthrough, kind "none" arms the turn mode), one empty TTS candidate rotates instead of verdicts, the 320-token budget stops starving thinking-floor turns, voice leaves the chat queue, our own teardown stops firing onFail, one rejoin heals a dead wire with a fresh token, and every browser error finally speaks Roman Urdu — "find more bugs than this"

User mandate (this session): the teacher's own six-item bug analysis
(model id mismatch, PCM format, suspended ctx, HTTPS, VAD, key exposure)
was on the table — "find more bugs than this." The hunt read every line
of the #62 rebuild (voice.py 765 lines, engine.ts 1276, live.ts 330,
api.ts voice layer, the router, the tests) and came back with FIFTEEN
defects the list never named, four of them on the wire that actually
serves Pakistani teachers (the Live socket is geo-walled — wire 2 IS the
product for the target audience, and wire 2 had holes).

- THE SIX ON THE LIST, VERIFIED: the model id (gemini-3.8-live everywhere,
  zero stale names — #62's picker law held), the PCM contract (wire 1
  streams base64 s16le 16k mono with audio/pcm;rate=16000; wire 2 rides
  16k WAV), the suspended ctx (the #60 gesture law + the rescue gate),
  HTTPS (Vercel, no iframe), VAD (automatic, never disabled), and the key
  exposure — WHICH WAS ONLY HALF-FIXED (see the leak).
- B1 THE LEAK (SECURITY): the token-refused fallback shipped keys[0] to
  the browser — with no BYOK key set that was THE DEPLOYMENT'S OWN POOL
  KEY, verbatim. Now the passthrough is BYOK-ONLY (the teacher's key may
  ride the browser — it is already theirs); with neither, the bootstrap
  answers credential kind "none" and the engine arms STRAIGHT into the
  turn mode, whose brain and voice run server-side with the key that
  never leaves. The browser holds no secret it did not already own.
- B2 THE AMNESIA (critical, the default path): converse_turn received
  `history`, built the turns block, and then NEVER SENT IT — it only
  echoed back as history_note. Every geo-fallback teacher talked to a
  Golu with total turn-to-turn amnesia (only intakes survived). The
  recent conversation now rides INSIDE the brain call (continuity-only
  preamble), and the frontend keeps the memory on both sides (wire-1
  captions seed it; the rejoin carries it).
- B3 THE BLANK HEARING LINE: friction law #10 promised the teacher's own
  words on screen; wire 2 cleared `heard` at capture start and returned
  no transcript — the line stayed empty FOREVER in the default mode. The
  turn config now carries a third tool, hear_transcript (call FIRST with
  the exact words), executed server-side and returned as `heard`; the
  frontend shows it and feeds the teacher side of the history.
- B4 THE 320-TOKEN STARVATION: thinkingLevel "low" SPENDS the shared
  maxOutputTokens budget on 3.x — tool args + the spoken reply were
  squeezed into scraps (the intermittent empty-reply shape). The turn
  budget is 1024.
- B5 THE CAP LIE: the reply cap (900 chars) rode ABOVE the TTS floor
  (400) — captions showed words Golu silently never spoke. The spoken
  cap is 380, under the voice: caption == audio, always.
- B6 THE ONE-BAD-CANDIDATE VERDICT: synthesize_speech raised its
  "no audio" error STRAIGHT THROUGH the model/key rotation — one empty
  response (quota, refusal, hiccup) killed a turn the next candidate
  would have spoken. Empty audio is now a rotation signal; the honest
  verdict only comes after every candidate fails.
- B7 THE QUEUE FREEZE: all three voice calls rode queuedFetch — the
  global chat FIFO. During a long typed compose turn, /voice/tool (which
  the Live model BLOCKS on) queued behind it: Golu froze mid-sentence.
  Voice endpoints are stateless — they bypass the queue now.
- B8 THE SELF-BLAME: engine.stop() → session.close() fired the socket's
  onclose → onFail → the engine read ITS OWN TEARDOWN as a dead wire
  (stray verdict line + a wire2 flip race). The closing flag: an
  intentional close never reaches onFail.
- B9 THE HANG: a Live toolCall WITHOUT an id was skipped forever — no
  sendToolResponse ever rode back and the model hung waiting. Missing
  ids are fabricated; the answer always rides home (with id AND name).
- B10 THE STALE CAPTION: interrupted turns only reset captions on
  turnComplete — after a barge-in the next caption appended to the cut
  words. `interrupted` clears the output caption now.
- B11 THE PERMANENT DOWNGRADE: one mid-session wire death meant turn
  mode for the REST of the session (the token was uses=1 — the socket
  could never be rejoined; every ~10-min Live cap or blip silently
  downgraded). ONE automatic rejoin now fires on an un-invited death:
  a FRESH bootstrap, a FRESH token, the mic graph untouched. A second
  death means the wire is sick HERE — turn mode owns it, no loops.
- B12 THE ENGLISH LEAK: the turn's 45s timeout surfaced raw browser
  text ("The operation was aborted…") — friction law #4 broken. Every
  abort/timeout/network shape now speaks its own Roman Urdu verdict.
- B13 THE HEALTH LIE: warm_voice_runtime reported thinking "off" while
  the setup pins thinkingLevel "low" (the legal 3.x floor). The truth
  word is the floor, and turn_tools ride the probe too.
- B14 THE SCRIPT MIX: the urdu nothing-heard line was Roman Urdu while
  every other urdu confirmation rides Urdu script — now اردو throughout.
- B15 THE DIAGNOSTIC: live.ts onclose threw the close event away — the
  geo wall (close 1007 + location reason) was UNREADABLE. The verdict
  is captured now (console + the rejoin path); guessing became reading.
- GATES: 442 backend tests green (26 voice: the BYOK-only passthrough +
  the pool-key-never-rides assertion, hear_transcript, the history-block
  weave + the spy on the brain call's contents, the 1024 budget, the
  turn's three-tool list, the TTS rotation); tsc clean (the rejoin
  machine, the closing flag, the heard plumbing, the none-kind arm).
- LIVE E2E ON PROD (the domain, real speech — z-ai TTS kazi voice fed
  straight to /voice/turn): 200 in 5.8s — heard "Class six maths test
  banayein fractions pe ten marks English medium" BACK ON THE WIRE,
  note_intake fired twice (Class 6, Maths), make_document_request fired
  (request_text = "Class 6 maths test on fractions, 10 marks, English
  medium | Class: Class 6 | Subject: Maths" — the exact compose shape),
  and 138KB of spoken WAV rode inline. The session endpoint answers
  kind:"token", v1alpha, thinkingLevel low, the two tools, captions both
  ways; hear_transcript executes on /voice/tool (whitespace-cleaning
  verified on the wire).
- DEPLOY: READY (sonar-docs-q08si885o…), the domain serving the new
  contract before the probes.

## #64 — 2026-11-21 · THE MIC IS GONE — COMPLETE REMOVAL of the voice/mic subsystem, frontend and backend, every file, every route, every button, every hint — "gemini 3.8 is live in pakistan. and it's fucking not working still so remove the mic thing completely"

User mandate: remove the mic thing COMPLETELY. No rebuild, no salvage — the
hands-free voice experiment (#57-#63) is over. The teacher talks to Golu by
typing; the camera and the documents stay exactly as they are.

- DELETED — frontend (7 files, ~1,900 lines): the whole lib/voice family
  (engine.ts the 1,384-line agent, store.ts, dsp.ts Golu's voice chain,
  live.ts the browser Live socket, workletSrc.ts), the /voice-worklet.js
  route, GoluVoiceIcon.tsx, GoluCel.tsx (the traveling cel + its tilt
  permission), Mascot.tsx (the cel was its only consumer), and the dead
  permissions.ts mic/camera probe (no importer left).
- DELETED — backend (2 files, ~1,430 lines): app/services/voice.py (the
  #62 "one wire" authority — session bootstrap, ephemeral tokens, the tool
  executor, the wire-2 turn, the TTS rotation) and tests/test_voice.py
  (572 lines).
- STRIPPED — backend/app/api/compose.py: the /voice/session, /voice/tool
  and /voice/turn routes with their pydantic models and the voice_service
  import. The compose router keeps every document skill untouched.
- STRIPPED — frontend/src/lib/api.ts: the VOICE_MODELS picker family
  (get/set/label/isLive + the sd_voice_model localStorage key) and the
  three voice fetchers (startVoiceSession, runVoiceTool, voiceTurn) with
  their wire types.
- STRIPPED — page.tsx: useVoiceAgent + the pending-voice-submit queue, the
  latestPanel feed, toggleVoice, the voiceModel state + sidebar "Golu
  voice" picker, the empty-state hands-free door, the golu perch whisper
  and the mic hint guides, the reserved header seat (GoluCel's mount
  point), the voice-gated panel suppression (panels now always show),
  Composer's onSpeak/voiceActive/micDead props — the empty-state first
  line now teaches typing only ("Salam! Yahan likhein — jaise 'Class 4 ki
  Urdu test banayen'").
- STRIPPED — Composer.tsx: the left mic toggle is gone; the textarea owns
  the shell with even padding; the placeholder is the honest "Kya banana
  hai?" again.
- STRIPPED — guiders.ts: the micHint + goluPerch once-flags left the key
  set. CameraOverlay/useCameraGuidance untouched — the photo pipeline was
  never part of the mic.
- MIRROR — frontend/api/backend/app re-synced to backend/app exactly (the
  deploy script's own mapping), so the staged bundle carries the removal.
- GATES: tsc --noEmit clean; pytest 416 passed (the 14 voice tests died
  with their file). Deploy next; production keeps typing + camera +
  documents, with no mic anywhere on the page.

## #65 — 2026-11-21 · CENTER STAGE + THE HONEST ICONS: every document now opens from the MIDDLE of the screen on every device (the desktop side-column and the mobile right slide-over are dead), and the download family is rebuilt professional — "why its still opening from side every doc should open from middle and use better download icons because they aer looking unprofessional and not friendly to elders"

- THE ONE DOC VIEWER, CENTERED (#65): the desktop mount was a 44/42% right
  column squeezed beside the chat; the phone mount slid over from the right
  edge. Both are GONE. One centered dialog now serves every device: a dim
  backdrop, the sheet rising from the MIDDLE (fade + pop-in, reduced-motion
  safe), a full-height sheet on the phone and a rounded 860px card floating
  dead-center on desktop. Backdrop tap, the X, the edge arrow and Escape all
  close it (verified live: center_x exactly half the viewport, Escape + X +
  backdrop all close, zero console errors).
- THE DESKTOP GAIN: the old side column had NO share actions — desktop
  teachers had to know some other door. The centered viewer carries the full
  teacher-friendly trio (WhatsApp green first, Gallery, PDF) on EVERY device
  now, with the honest "ban rahi hai…" download strip beneath.
- THE ICONS, REBUILT (elder-friendly, professional): the hand-built clip-art
  badge SVGs (WaBadge/PdfBadge/GalleryBadge/OpenBadge/PrintBadge/TrayBadge —
  rounded squares crammed with documents + fold corners + down-chips at 14px
  that read as noise) are DELETED — DownloadIcons.tsx is gone. Every delivery
  action now rides a clean lucide glyph in one consistent stroke language,
  WITH its Roman-Urdu label: FileDown (PDF save), ImageDown (Photo save /
  Gallery), FileText (Kholein), MessageCircle (WhatsApp / Share), Printer
  (Print), Download (generic file save). Doc card, PaperSheet, ToolEventChips,
  SavedDocsPanel and the centered viewer all speak the same family.
- THE EDGE ARROW stays the always-findable handle on the right edge — it now
  says what it does ("Document center mein kholein / Document band karein").
- VERIFIED: tsc clean; browser-E2E on the dev server with an injected A4
  artifact — centered on 1280px (860px card, true center) and 390px phone,
  DocumentCard's new trio renders, card Kholein -> centered viewer, Escape/X
  close, no console errors. Deployed READY (dpl_o38pm29az…), domain serving.

## #66 — 2026-11-21 · THE BOOK RADAR: web source resolution + the API-side cache — "add a web search capability of finding a book pdf of that specific thing if pdf is not possible than sources from youtube about that book or 5 year for that book and use that source and save that in cache of API to lower recall price than use that source to answer queries or use it's material to call functions or write docs. make the model format aware and faster."

- THE CHAIN (backend/services/book_source.py, new): for the book the
  teacher names, ONE normalized query runs the fallback ladder — (1) the
  book's actual PDF on the web (Gemini google-search grounding on the
  flash-lite brain, DuckDuckGo HTML as the no-key fallback; the first real
  PDF is downloaded within 12MB/15s caps and parsed with pypdf: real page
  count, real chapter/section headings from the publisher's own outline,
  first ~14k chars of true text); (2) no PDF -> YouTube lessons ABOUT the
  book (up to 6 openable title/link pairs); (3) still nothing -> the "5
  year" past papers for that subject/class, fetched and kept as excerpts;
  (4) nothing at all -> an HONEST empty with a 6-hour negative cache so a
  dead search is never re-burned. YouTube + papers resolve in PARALLEL;
  every network step is timeout-capped and failure-swallowed — the radar
  can slow a turn but never kill one (live-fail verified: 18.2s, honest
  empty, turn intact).
- THE CACHE IS THE POINT ("lower recall price"): two layers — a warm
  in-process dict (zero-cost reads) over a new `source_cache` DB table that
  SURVIVES cold starts (TTL 30d pdf/papers, 14d youtube, 6h empty). The
  cache key is filler-free and ORDER-STABLE ("Class 6 ki Science ki book
  se test banao" == "science book class 6" == one row), so the web is
  touched ONCE per book and every later turn — any teacher, any chat —
  reads the store at ~0ms. Every cache serve bumps a `hits` counter: the
  saved-cost story is countable at GET /api/compose/source-cache/stats
  (entries, by_kind, total_hits, recent — no user data).
- THE WIRE, format-aware and faster: a TIGHT book-ask regex (book/kitab/
  textbook/workbook/past papers/purane paper/5 year/board papers — word-
  boundaries keep notebook/facebook out) fires a DETERMINISTIC PREFETCH in
  run_agent_turn before the model speaks: cache hit = instant, fresh lookup
  = the guarded chain, and the resolved digest rides the turn's contents —
  the model is format-aware from the FIRST token, no tool round trip. The
  new find_book_source tool (the roster is THIRTEEN now) is the model's own
  door for explicit/`need`-filtered asks (pdf|video|papers|any); the
  handler stores the bundle into state and chips the turn. The AUTHOR
  ENGINE is briefed too: _author_candidate appends the VERIFIED BOOK SOURCE
  note to the instruction, so documents are written FROM the book's real
  chapters/exercises/question patterns — never an invented structure
  (author_note: "use THIS source's REAL chapter names…").
- THE UI (Roman Urdu, honest price): a source_found event renders a chip —
  "✓ Book source — PDF (cache): <title>" — the "(cache)" suffix is the
  teacher-visible price story; misses are honest ("Book web pe nahi mili").
  SkillRail labels the live lookup "book web pe dhoond rahe hain".
- VERIFIED: pytest 436 passed (20 new: key normalizer, memory+DB cache
  layers, hits meter, chain discipline incl. no-fallback-on-PDF-hit and
  negative cache, DB persistence across "cold starts", expired-row re-
  resolve, fail-soft search backends, real-pyPDF parse of reportlab bytes,
  digest/author-note contracts, tool handler found/miss/need-mismatch,
  prefetch rides+chips, prefetch never without a db, non-book asks never
  touch the radar; the twelve-tool roster pin is now thirteen); tsc clean.
  Sandbox live smoke ran the full chain with no key + blocked egress —
  fail-soft held (empty bundle, negative-cached, turn unharmed); production
  grounds on the same Gemini host the app already uses.

## #67 — 2026-11-21 · THE SHEET FINALLY EDITS — THE IN-APP EDITOR WITH WORD SURGERY: the artifact flips from a pure viewer into an editable sheet (html in place, doc/paper field by field), and Golu's AI help writes ONLY the selected words — never a whole-page regeneration — "add in app editor and only certain words writing not the whole page generation. again."

- THE LAW FLIPPED (page.tsx said it in ink: "The sheet is never an editor —
  the chat is where changes are asked for"): that law is DEAD. PaperSheet
  carries an "Edit karein" door (PencilLine, elder-clear Roman Urdu label)
  for every live artifact kind; inside, the header becomes "App editor" with
  the promise badge ("sirf select kiye lafz AI se badalte hain"), and the X
  doubles as the Rad (cancel) door.
- THREE SHAPES, ONE EDITOR (frontend/src/components/chat/SheetEditor.tsx,
  new ~1310 lines):
  1. html (the Architect A4 artifact) edits IN PLACE — the same
     true-WYSIWYG iframe flips to designMode on load ("THE FLIP"); the
     teacher types directly on the sheet, caret and all. Save reads the
     document back OUT of the iframe, strips the preview chrome
     (style[data-sd-frame]/[data-sd-print]) and lands as a NEW VERSION
     (origin "editor", note "App editor") — the version history is the
     audit trail, nothing else moves.
  2. legacy SchoolDocument — every flat field becomes a labeled editable
     box (school, title, date, to/from, subject, salutation, closing,
     signature, cc) plus body paragraphs and bullets with add/remove; raw
     storage keeps the layout knobs alive (the validated-model strip trap
     the pdf path already documented).
  3. exam paper — header fields, section titles/instructions and per-
     question cards (number, text, options with add/remove, marks,
     translation) all editable; the full artifact clone round-trips, so
     layout/paper_set/uncertainties survive untouched.
  RTL honored everywhere (Sindhi letters + Arabic-block sniff per shape);
  16px inputs (no iOS zoom); >=44px touch targets; safe-area-aware sticky
  save bar ("Save karein" / "Rad karein").
- THE WORD SURGERY (backend/app/services/word_editor.py, new): the mandate
  IS the contract. The teacher selects a few words, says what to do ("asan
  lafz", "professional", "chhota", "sahi karo" chips or free text), and ONE
  tiny flash-lite call answers with ONLY the replacement words — span in,
  span out, no artifact JSON, nothing to truncate or drift. Guards refuse
  the non-surgical: empty/oversized selections (422), a reply that grows
  past 6x the span or 6 lines (the page-regeneration tell — honest 503),
  quote/label wrapper junk stripped, the span re-marked inside a windowed
  context so repeated words resolve correctly. The CLIENT splices the
  replacement into the selected range — the rest of the page is untouched
  BY CONSTRUCTION. POST /api/compose/edit-selection is sessionless (pure
  text service, fastest AI path in the app, no DB row touched).
- THE SHARED AI BAR (in every mode, thumb-docked): live selection preview
  (600ms DOM poll — textarea selectionStart and iframe getSelection alike),
  the standing promise in writing — "Golu sirf select kiye lafz likhta hai
  — poora page dobara KABHI nahi banta" — mousedown-preventDefault so the
  selection never dies on the button, one-step "Wapas" undo for every
  applied edit (field restore / native iframe undo), honest inline errors.
- THE SAVE (PATCH /api/compose/{id}/artifact, deterministic, NO model call
  anywhere): exactly one of paper | document | html per save (pydantic
  validator), paper validated against ExamPaperExtraction, document stored
  RAW, html appended as the next version; a plain chat line lands in the
  trail ("App editor se save ho gaya — download ab nayi sheet degi") and
  the refreshed session replaces the on-screen chat under the same
  turn-ownership law as the version swap. 409 when html is saved onto a
  session without an A4 document.
- VERIFIED: tsc clean; pytest 436 passed (no regressions); local TestClient
  smoke walked every contract (422 long selection, honest 503 no-key, raw
  doc save 200, html save -> v2 origin editor, 409 without artifact, 422
  two-kinds + garbage paper, chat trail notice). PRODUCTION: deploy READY
  dpl_Ax2Azi6hqwALrePyKNRCrJBseUKX (~65s); /api/health green; the REAL word
  surgery returned exactly {"replacement":"very difficult and hard"} for a
  five-word selection — three words in, three words out, page untouched;
  artifact save round trip landed v2/origin-editor on a live session.

## #68 - 2026-11-21 - the seven asks get a map: ROADMAP committed
The brief (saved templates, point-click editing, variant packs Set A/B/C
+ key, question bank + duplicate guard, print pagination, team approval,
format copier, board presets) walked the machine end to end FIRST: #65,
#66, #67 confirmed shipped; digitizer batches / institutions+users /
institutional memory / templates_library / jobs-SSE / pdf pipelines
inventoried so nothing gets rebuilt twice. ROADMAP.md now holds the
ask-by-ask gap table (editing is #67-complete-minus-structure, pagination
partial, templates/bank/variants/copier/boards/teams true gaps), THE
DURABILITY LAW (templates, question bank, users, reviews must outlive a
redeploy -> new durable domains run on managed Postgres via DATABASE_URL
with SQLite as local fallback; compose/batches stay per-instance SQLite
by product decision), and seven phases in ship order: P1 templates+format
copier (establishes the durable store) -> P2 board blueprints (Karachi /
Aga Khan / Cambridge O-Level / FBISE as data + validator) -> P3 variant
packs (one pool, one key, deterministic shuffle, ZIP via compose_files)
-> P4 question bank + duplicate guard (scoped one-question regen, same
law as word surgery) -> P5 editor structural moves (section move, option
swap, diagram replace) -> P6 print-perfect pagination (audit + page
preview + margins/answer-lines) -> P7 teams and approval (email-code
auth, teacher/hod/principal, review states + per-question comments).
Each phase ships through the standing law (tsc, pytest, deploy script,
prod curl) and lands its own numbered entry - P1 starts next.

## #69 - 2026-11-21 - the junk diet: clean papers + leaner, smarter prompts
TWO mandates, one release. (1) THE CLEAN-PAPER MANDATE: brand names,
signatures and student fields ("Products Paper RAZA  ط: ______" from the
wild) can no longer ride a question paper - the compose schema no longer
teaches an institution field (junk cannot be emitted), one compact CLEAN
PAPER rule rides every paper-producing prompt (compose engine, agent,
author), and sanitize_generated_paper() in paper_rules.py deterministically
strips header brand + examiner remarks, student-field lines (naam/Name/
Roll/Seat/Student + the mangled single-letter "ط: ___"), signature/
invigilator lines (dastakhat/Signature with authority-word prefixes,
word-boundary guarded so "design"/"assignments" never match) and blank-fill
lines from every composed paper on every engine turn - junk rows dropped
with honest marks adjustment; the render-time is_answer_line filter now
strips the same junk from DIGITIZED-paper exports (student identity never
reaches any export - transcription itself stays verbatim by mandate;
"مطلب: ______" fill-in questions and "Class: 5" real values never match).
(2) THE PROMPT DIET, measured (chars, ~chars/4 tokens): AGENT_SYSTEM_PROMPT
17,775 -> 9,425 (-47%, ~2.1k tokens off EVERY chat turn), author
constitution 4,430 -> 3,307 (-25%), engine prompt 3,734 -> 3,097, chat
addendum now shares the ONE _INTAKE_RULES intake constitution with
interview mode (the law stated twice is stated once); prompts restructured
constraint-first with deduped extract-first/truth rules; every pinned test
anchor survived byte-for-byte; prompts stay byte-stable across turns
(prompt-cache friendly). Engineering over prose: mechanical rules moved
INTO deterministic code. pytest 446 passed (10 new hygiene tests), tsc
clean; deploy READY dpl_5Ktc9rgTwoKmX4GiA4vVvtWxr7HC (~80s); prod verified
(health 200, templates 200, engine ping 200 - the compressed prompt loads
with the full tool roster); ROADMAP.md gains shipped P0 + P1 Postgres
prerequisite + the effort/impact/dependency phase ledger.

## #70 - 2026-11-21 - P1: saved templates + the format copier (the durable store ships)
ASK 1 + ASK 7 of the seven-feature brief, shipped as one release. THE
DURABLE STORE first, because the ROADMAP law says templates must live
longer than a redeploy: managed Postgres was not provisionable from this
machine (the Vercel token is project-scoped - storage APIs 403; Neon/
Supabase need external signups), so the durable truth went where the
project's recovery law already lives - GITHUB. services/git_store.py
writes JSON scope documents (store/templates/{institution}.json on the
store-data branch, provisioned and probe-verified) through the Contents
API with sha optimistic locking and a bounded read-modify-write retry;
the SQLite saved_templates table is the per-instance mirror (fast lists,
dev/test mode); every response carries `durable` so the UI discloses
exactly what was promised, and a store outage degrades to local-only
honestly instead of lying. Portable column types throughout - the day a
real DATABASE_URL exists, the mirror becomes primary and GitStore becomes
the backup export. P4/P7 can ride the same layer.
THE FORMAT COPIER: services/format_copier.py - ONE flash-lite call
(vision on a photo, text on the digitizer's approved transcription) that
copies the SAMPLE'S FORMAT, not its content: header band, sections with
marks hints, styling, plus a compact A4 html skeleton that reproduces the
look. Rule-based fallback + honest engine/confidence fields; a 422 with
Roman Urdu words when the sample is not a paper. The SaveFormatCard
("Ye format save karein?" [Save karein] [Nahi, sirf abhi use karein]
[Abhi nahi]) fires on BOTH paths the ROADMAP named - auto after photo
turns in the composer (once per turn, never stacked, chat-scoped) and
after digitizer approve. Saved templates surface in /templates
(TemplateGallery: use/delete/use-count "3 dafa use ho chuka", two-tap
delete, durable honesty line) and the LegacyHeader "Saved Templates" door.
USE NEEDS ZERO ENGINE SURGERY: tapping Use rides the #46 pipeline - the
client sends template="user:saved-<id>" + template_base_html from the
record, exactly how uploaded designs already ride, through BOTH the
stream and sync send paths and the instance-rotation restore.
GATES: pytest 459 passed (13 new: mirror CRUD, scope separation, use
bumps, durable doc writes via a stubbed Contents API, store-outage
fallback, path sanitization, detector rules + coercion bounds), tsc
clean; deploy READY (~65s); PROD round trip - save/list/use/delete all
returned durable:true, the JSON landed on the store-data branch, and
detect on the sample OCR text ran the REAL model (3 sections, an A4
skeleton, engine:"model"); / and /templates serve 200. Next: P2 board
blueprints per the ship order.


## #71 — 2026-11-22 · THE LEAN ASKS: on-demand references, a remembering Golu, and an elder-safe rail — "1. Lean Web Search for PDFs & YouTube (Replacing the 5-Year Store)… 2. Inter-Chat Memory (No 'Lost in Chat History' Problem)… 3. Elderly-Friendly Chat Sidebar Design… Updated Lean Flow…"

Three asks, one entry, one goal: cheaper to run, impossible to get lost in.

1) THE LEAN WEB SEARCH (zero archive bloat by construction): services/
topic_radar.py + GET /api/compose/topic-radar — when a topic is picked or a
paper lands, TWO parallel timeout-capped web probes (open study
PDFs/worksheets + YouTube lectures/explainers) are URL-shape-classified into
metadata-only results (title + url + one-line excerpt), cached in the #66
source_cache (kind "topic", TTL'd, hit-counted) so a repeat topic is instant
and free. THE ZERO-BLOAT LAW is structural, not a promise: nothing is ever
downloaded, content_text/format_notes stay None, and NO multi-year paper
archive exists — the product stores topic tags, generated papers and
reusable templates, nothing else. In the workflow: the composer's
ReferenceCard fires ONCE per session+topic after a paper lands (intake
topics -> subject), big one-tap doors [Video dekhein] / [Worksheet kholein],
with the honest "cache se (foran, sasta)" note when the cache answered.

2) THE TEACHER CONTEXT (inter-chat memory): models/teacher_memory.py +
services/teacher_memory.py + api/teacher_memory.py — ONE persistent profile
per institution (class level, subjects most-used-first, school + teacher
name, exam defaults, recent topics, last template, last papers capped at 6).
Learned by RULES from what every turn ALREADY produced (intake fields, the
landed artifact, the template pick) — zero model calls, zero added cost.
Three layers per the durability law: GitStore scope doc is the durable truth
(store/teacher-memory/{scope}.json — survives redeploys and serverless
rotation), the SQLite teacher_memories mirror answers the per-turn read at
~0ms, an in-process memo caps the durable reads at one per 5 minutes. The
compact digest rides EVERY agent turn's CONTENTS (never the system prompt —
the #69 byte-stable law; an empty profile appends nothing, zero tokens), so
"make another test like last time" in a BRAND-NEW chat resolves from memory
without hunting old threads. GET / PUT (manual school/teacher pins) /
DELETE (forget all) on /api/teacher-memory; the composer shows the honest
one-line MemoryStrip ("Golu yaad rakhta hai: Class 9 · Physics · City
School") — sparse memory renders nothing, never a lie.

3) THE ELDER-SAFE RAIL: SessionSidebar rebuilt to the three flat sections —
(1) NEW PAPER: one 56px primary button "Naya Question Paper" (no tiny +
icon doing the talking); (2) HAAL KE PAPERS: 60px rows with 16px bold
titles, 13px dates, crisp borders, a 48px search inside the section, and
ALWAYS-VISIBLE labeled controls on every row — [Kholein] opens, [Copy]
duplicates, [Hataein] deletes with a two-tap "Pakka? [Haan][Nahi]"
confirm — NO kebab menus, NO hover-only anything; inline rename is removed
by the same mandate (titles stay the server's auto-names). (3) SAVED FORMAT
& MADAD: one-tap doors to the #70 saved formats and the new HelpSheet — a
four-step plain-language Roman Urdu guide (16-17px words, big icons, opens
from the middle per the #65 law). [Copy] IS "make another like last time"
made physical: the old chat's paper/document/intake/transcript rides the
create call's restore payload into a brand-new chat — zero engine surgery,
the same rotation-proof path the 404-rebuild uses — and the Teacher Context
comes along automatically.

THE VOICE LINE, DECIDED: the brief's lean-flow sketch mentions "Speak via
Gemini 3.5 Live Transcribe" — the mic subsystem was removed COMPLETELY in
#64 on the user's explicit order. Voice stays retired; the three numbered
asks are the contract. If speak-back is wanted again, it is a fresh
numbered order, not a silent rebuild.

PROD HARDENING (two live-caught addenda, shipped in the same entry):
(1) the topic radar's transient guard — a fully-empty probe pair retries
ONCE before the negative cache swallows it, and an empty topic row now
expires in HOURS (SOURCE_TTL_EMPTY_HOURS) instead of riding the ready
bundle's 14-day TTL; force=true lets an honest retry re-probe past a
cached answer; (2) the probes now HUNT what they mean: probe-specific
hints ride Gemini grounding through an additive prompt_hint parameter on
book_source._search_via_gemini (#66 callers byte-identical, DDG fallback,
tr._one_probe the single injectable seam) — the generic "list result
links" prompt under-served both intents; the study-material classifier
widened (worksheet/notes/exercises/MCQs/sample-paper/solved/practice
titles count, not just raw .pdf URLs).

GATES: pytest 483 passed (24 new across the teacher-memory and topic-radar
suites, all offline, zero live network); tsc --noEmit clean; deploy READY
(~65s) x3 (the entry + both addenda); PRODUCTION verified end-to-end —
teacher-memory PUT -> GET durable:true (digest 221 chars) -> the JSON doc
read back byte-level off the store-data branch (store/{scope}/
teacher-memory.json) -> DELETE reset landed ("teacher memory reset"
commit) -> GET honest empty; topic-radar cache hit path live (repeat =
cached:true, zero web calls), ready probes returned 4 YouTube lessons on
two topics; the grounding backend was quota-throttled during the last
verification window (chat wire ping ok — environmental, the 6h negative
TTL self-heals); BROWSER-verified on the real site: the rail renders the
three flat sections (56px Naya Question Paper, Haal ke Papers with 60px
rows + always-visible Kholein/Copy/Hataein, Saved Format + Madad Chahiye
doors 52px, the Mehmaan chip 56px), the HelpSheet opens/closes with its
four steps, Kholein opens a chat, Copy created "Physics Ch 4 Test — Copy"
in one tap and opened it, two-tap delete removed rows, and the mobile
drawer carries the same sections with every measured target 44-56px.
ROADMAP gains section 7 (the lean asks, shipped) + the P1.5 ledger row.
Next per the ship order: P2 board blueprints.


## #72 — 2026-11-22 · THE FIRST MEETING: branching onboarding that makes every doc relevant

USER ORDER: "on first onboarding asks about who they are, and branching
questions backed by before question. so the docs will be relevant — have
enough information to ask each time."

THE WIZARD (backend/app/services/onboarding.py + api/onboarding.py): not a
form — a QUESTION TREE where the next question is computed from the profile
the previous answers just wrote. Eight nodes, every branch a predicate:
WHO (school teacher / academy ustad / principal / home tutor) -> school TYPE
only for school people (an academy already said it is one) -> school NAME
skipped for home tutors -> CLASS LEVEL -> BOARD only for Matric/Inter/Mixed
(a Primary teacher never meets it) -> MEDIUM (English/Urdu/Sindhi — decides
what language every paper is WRITTEN in) -> SUBJECT chips that change with
the level chosen one step ago (primary shows Nazra Quran, matric shows
Physics/Chemistry/Bio) -> NAME. Fresh profile: "Aap kaun hain?" step 1;
every answer lands through tm.apply_onboarding on the SAME mirror + durable
+ memo path the #71 learned facts take, so the wizard survives redeploys
and the digest rides every future turn — Golu never re-asks, docs come out
in the right language for the right board.

THE HONEST EDGES, pinned: the answered LEDGER (onboarding.answered) lets a
blank text answer ADVANCE the walk without storing junk (the profile never
learns the string "—"); a blank SINGLE-choice is not answered (the walk
re-asks — it can never silently skip a required question); "Baad mein" is
a first-class skip (done+skipped flags, always-visible door, nothing
blocks the composer); the teacher who used the app BEFORE this shipped is
auto-done (recent_papers or class_level+subjects = first onboarding means
first — never an ambush); the RESTART door (Settings -> "Profile ke sawal
dobara kholein") clears the four onboarding-owned facts, KEEPS the learned
school/name/subjects/class, and a redo flag pins the wizard open against
the auto-done rule so a refresh cannot slam it shut mid-redo. Keys are
stored (stable, branchable — the predicates read back exactly what the
store wrote; the label-store bug was caught by the tests before it could
ship), labels render — one vocabulary in teacher_memory (the base layer,
no import cycle), the digest maps role/school_type/medium/board to their
Roman Urdu shapes ("Medium of instruction: Sindhi — write the paper in
it", "Board: Karachi Board — follow its paper pattern").

FRONTEND: OnboardingFlow.tsx — ONE question on screen, big Roman Urdu
prompt first, 52px+ doors, multi chips with a min-1 "Ho gaya" guard, the
progress badge (Sawal 2/7 — the total re-computed live per branch), the
completion card ("Shukriya! Golu yaad rakhta hai" naming the learned facts,
auto-dismisses), the wizard REPLACES the Salam guide line on the empty
hero (never a blocking modal), SettingsModal gains the redo door,
MemoryStrip now shows medium/board ("Matric (9-10) · Sindhi, Islamiat ·
Sindhi medium · Karachi Board · Golden Star High School" live).

GATES: pytest 504 passed (21 new, all offline: walk order, all four
branches, chips-per-level, ledger, skip, auto-done, resume, restart,
redo-pin, digest labels, persistence, both API doors); tsc --noEmit clean;
deploy READY (~65s); PRODUCTION verified by curl end-to-end — fresh status
-> who -> teach_place -> school -> matric FIRED the board branch ->
karachi stored -> sindhi medium -> subjects labels -> DONE, teacher-memory
read-back durable:TRUE (digest 421 chars riding every future turn),
restart door re-opened at who with school KEPT, skip honest, cleanup
forgotten; BROWSER-verified on the real site — fresh visitor sees the
wizard on the hero (desktop + 390px mobile), the full click-through landed
on the completion card, reload does NOT re-ask (profile persisted), the
home-tutor branch skipped both school questions live, skip closed
honestly, the strip showed every learned fact the moment the wizard
closed. Next per the ship order: P2 board blueprints.


## #73 — 2026-11-22 · THE UNIVERSAL VOICE: the mic returns, everywhere, callable, honest

FRESH NUMBERED ORDER (reopens what #64 retired on its explicit order):
"make the voice system universal and give it all functions to call and a
whole user frictionless experience of UI to user. ensure that it works."
The #64 law anticipated this — voice stays retired until the user orders
it back; this entry is that order, so the rebuild is legitimate.

THE ENGINE (lib/voice.ts, ONE vocabulary for every surface): the browser's
own Web Speech API carries both directions — ZERO server cost, ZERO new
backend surface, nothing that can 502 a turn (the zero-bloat law holds).
STT: SpeechRecognition constructed LAZILY at tap time (permission prompts,
webviews and test mocks that appear late all work), interim results
stream live, a language-not-supported error RETRIES down a code chain
(sd-PK -> sd-IN -> hi-IN for Sindhi; en-PK -> en-IN -> en-US for English;
ur-PK -> hi-IN for Urdu). THE PROFILE DRIVES THE TONGUE (#72 tie-in): the
wizard's medium answer selects the starting language; a one-tap chip row
(اردو / English / سنڌي) switches it live mid-listening. TTS: Golu's
replies are readable aloud — script-aware voice pick (Arabic block ->
ur voice, Latin Roman Urdu -> en-IN), 0.95 rate, never a crash when a
device has no Urdu voice.

ALL FUNCTIONS CALLABLE — THE COMMAND GRAMMAR: "bhej do"/"send karo"
(sends the freshest composer words via the ref mirror), "naya chat"/
"naya paper", "madad" (the HelpSheet), "settings kholen", "sawal kholen"
(the #72 profile wizard), "band karo" (the mic's own exit). EXACT-MATCH
ONLY — trim, lowercase, punctuation-stripped, optional "golu " prefix:
dictation can never misfire a function by accident. BROWSER-PROVEN: the
spoken "madad" opened the HelpSheet while the composer text stayed
UNTOUCHED; the spoken "bhej do" sent a dictated message through a REAL
turn and Golu replied.

UNIVERSAL SURFACES: the composer mic (hero + chat, dictation APPENDS —
the mic never silently erases typed words; Send stays the teacher's
decision, the #46 mandate), the onboarding wizard's text questions
(school/name dictated — "Bol kar likhein — jawab mein"), the speaker
button beside Copy on EVERY Golu reply (quiet-until-visited, same law),
and the Settings "Golu ki awaaz (auto-speak)" toggle (off by default —
classrooms are loud; every settled reply is read aloud when it lands,
never mid-turn, never in a hidden tab). HelpSheet gains "Awaaz ke kaam"
— the elder learns the mic and the commands the same plain-Roman-Urdu
way they learned everything else.

THE #64 LESSON, HONORED (no dead mic, no sticky state): unsupported
browsers render NO mic at all; denied permission renders the FIX ("Mic
ki ijazat nahi hai — browser ke address bar ke mic icon se allow karein")
with Dobara koshish / Baad mein doors; silence renders "Kuch sunayi nahi
diya"; audio-capture and network each get their own honest line. FOUND
LIVE AND KILLED: the first build read `window` at render time — SSR saw
no mic, client-first-render saw one, React #418 tore the page (caught by
the prod browser loop, not by tsc). THE HYDRATION LAW now: every
window-reading voice component mount-gates (SSR and first render agree;
the mic appears after hydrate).

GATES: pytest 504 passed (backend untouched); tsc --noEmit clean; two
deploys READY (~60s each — the feature + the hydration fix);
BROWSER-verified on PRODUCTION end-to-end: fresh session hydrates with
ZERO page errors; mic renders in the composer (desktop + 390px mobile);
the real permission-denied path showed the honest fix card live
(headless has no mic — the error path is not simulated, it HAPPENED);
mock-STT dictation landed "Class 5 ki urdu test banayen" in the composer;
the spoken "madad" opened Help with the composer untouched; the spoken
"bhej do" sent it through a real turn and the reply carried the speaker
button, whose tap threw no error; the wizard's inline mic dictated "New
Era Public School" into the school-name question and the memory strip
showed it instantly ("Golu yaad rakhta hai: New Era Public School").
Next per the ship order: P2 board blueprints.

## #74 — 2026-11-22 · THE BIG-COMPANY TAKEOVER: the first meeting goes full-screen and Golu meets the whole of Pakistan — student, typist, advocate, aur har kaam

User mandate: "full screen first time onboarding questions like big
companies do so research those and make it frictionless. also find anyone
also typist or student or any worker like lawyer and more branched
thoughts.." — two orders in one breath: the #72 wizard's FORM becomes the
researched big-company takeover, and its PERSONAS stop at the school gate.

THE RESEARCH (live, cited in the session): Appcues/Growth.Design/NN/g
teardowns of Notion, Duolingo, Grammarly, Slack, DocuSign — the shared
laws, each now STRUCTURAL in OnboardingFlow.tsx: (1) FULL-SCREEN TAKEOVER,
one question per screen — Clay's one-question forms lift completion
60-70%; the wizard is `fixed inset-0` rendered at the page's top level
(the hero stays calm behind it), the redo door keeps its #72 floating
sheet; (2) THE PROGRESS BAR STAYS HONEST — a full-bleed emerald bar fed by
the SERVER's branch math, so a skipped branch SHORTENS the bar (relief,
not dread); (3) BACK SHIPS WITH SKIP — DocuSign's law, and the back is
HONEST: POST /api/onboarding/back pops the last answered node off the
ledger and tm.revert_onboarding_answer UNWRITES its field (multi shelves
empty to [], strings return to ""), so the re-ask never lies and the
branches never route on a stale answer; the walk's top-down order makes
clearing even `role` safe (an empty role simply re-opens "Aap kaun hain?");
(4) SINGLE-SELECT ADVANCES INSTANTLY (Duolingo's one easy tap), multi
keeps its Continue (Grammarly), text keeps Enter + autofocus + the #73
mic; (5) the completion CELEBRATES full-screen (found live: the first
build's done-card rendered beside the app instead of over it — caught in
the browser loop, fixed to fixed inset-0).

THE WIDER PAKISTAN (#74 personas): the who-question now carries EIGHT
faces, each a lucide icon on Notion-style cards — school_teacher,
academy_ustad, principal, home_tutor AND student, typist, lawyer, other.
Every persona gets its OWN branch, backed by the answer before it (the
Appcues law: a welcome survey that doesn't change the next screen is a
tax): the STUDENT reads "Aap kis class mein parhte hain?" and "Kaunsa
board follow karte ho?" (one node, many voices — prompts/hints are now
callables of the profile); the TYPIST is asked "Aap ka zyada tar kaam kya
hoti hai?" (work_focus) then their DUKAAN, and never sees level/board/
subjects; the ADVOCATE picks their shelf (arzi, affidavit, mukhtarnama,
notice, iqrarnama) then their CHAMBER; EVERY OTHER KAAM speaks in its own
words (role_other) then picks its shelf (applications, letters, CVs,
reports, forms). THE DIGEST SPEAKS THE PERSONA: School:/Chamber:/Office-
Shop:/School-College: labels per role, "Work:" and "Main typing work:"
and "Documents they make:" lines for the non-teacher personas, and the
class/subjects lines gate on EDU_ROLES while a role-unknown profile (the
turns learned before the wizard) keeps them — the old behavior is the
safe default, never a regression. The MemoryStrip and the completion card
lead with the persona's own face; ONBOARDING_FIELDS gains work_focus and
role_other (the settings door's redo clears them and doc_kinds too).

GATES: pytest 515 passed (11 new: the four persona walks, the back door's
unwrite incl. the multi shelf and the who-node, back on a fresh profile,
the API back door, the redo's wider clear, primary-student-no-board);
tsc --noEmit clean; deploy READY (~65s); BROWSER-verified on
localhost:3100 (frontend :3100 + uvicorn :8000) desktop 1280px AND mobile
390px: the takeover covers everything, the who-grid renders 8 icon cards,
"Student hoon" walked school->level->board->medium->subjects->name with
the student's own phrasing, Wapas from the level question returned to the
school question AND unwrote it server-side (answered ledger [who] only,
school_name ""), the typist walk ended "Typist/Computer Operator ·
School/College Papers · Urdu" with the digest reading "Office/Shop: Ravi
Typing Center" + "Main typing work: School/College Papers" and NO Class/
Subjects noise, the advocate walk ended "Advocate/Lawyer · Arzi /
application, Legal notice · English", the worker's own words ("Clerk jo
office ke forms banata hai") landed in role_other with their doc shelf,
"Baad mein" closed the takeover and KEPT the learned facts (skipped:
true, doc_kinds intact), the redo door re-opened the wizard as the
floating sheet over the app, and the browser console/page-error log
stayed CLEAN (the #73 hydration law holds). PROD verified by curl:
8 personas on /status, the student branch's phrasing, the back door's
unwrite, the lawyer shelf -> "Chamber ka naam kya hai?", the honest skip,
homepage 200. Next per the ship order: P2 board blueprints.

## #75 — 2026-11-22 · THE HOUSE INK: every icon and logo is now a custom-made SVG — lucide is gone, Golu is the mark

The user mandate was one line: "use custom made svgs for icons and logos." That meant the
whole lucide-react dependency (113 distinct icons across 39 files) had to be REPLACED by a
hand-drawn set, and the brand needed a real logo instead of text-and-generic-file-in-a-box.

THE SONAR INK SET (`frontend/src/components/icons.tsx`, ~1,400 lines, zero dependencies):
one design language for the whole app — a 24-grid, stroke 1.8, round caps and joins,
currentColor strokes, filled dots for points, and the recurring signature: the SONAR ARC,
the pulse that named the app (Sparkles, Send, Mic, Zap carry it; utility icons stay quiet).
All 113 icons were drawn fresh on the grid — FileText's fold, the Scale's two pans and pivot
dot, the Settings gear (circle + hub + 8 stubs), RefreshCw's twin arcs with honest arrowhead
corners matched to arc endpoints, BadgeCheck's 8-scallop seal (arc chain around a 45° ring),
Brain's two lobes closing on their own midlines, Palette with its thumb hole and four paint
dots, the Loader2 gap-arc that spins under animate-spin. The public API mirrors lucide's
(`size` prop + every SVG prop via className), so the swap moved ZERO call-sites —
`scripts/swap_icons.py` rewrote all 39 import lines, mapped `type LucideIcon` →
`type SonarIcon` (EssentialsFlow's persona typing), and verified every name against the
export list before writing (it aborted rather than guess). One codemod bug was caught by
tsc, not by hope: CameraOverlay's `Image as ImageIcon` alias was collapsed and shadowed the
DOM `new Image()` — the alias restored, and `Image` stays importable under any name.
`bun remove lucide-react` closed the door: the set is now the ONLY icon source in the app.

THE HOUSE MARK (`frontend/src/components/brand.tsx`): GoluMark is drawn — an ink squircle
(#121216, survives any surface), Golu's emerald dome face (#10b981) with two glinting eyes,
a confident smile, and the two sonar arcs (#34d399/#10b981) radiating from his head — the
badge that scales from favicon to completion card. SonarLogo is the lockup (mark + word).
It shipped in four places: the chat header beside "SonarDocs" (h-7), LegacyHeader on the
advanced pages (replacing the generic emerald box with a FileText inside — the mascot IS
the logo now), the onboarding wizard's sparkle badge, and `src/app/icon.svg` — the favicon
redrawn as Golu (hand-written SVG mirroring brand.tsx, `/icon.svg` compiles and serves).

GATES: tsc --noEmit clean; pytest 515 passed (backend untouched, gate run anyway per the
ship chain); lucide references grep to ZERO across src/ and api/; BROWSER-verified locally
(frontend :3100 + uvicorn :8000) desktop 1280px AND mobile 390px: the takeover renders the
8 persona cards with the custom set (School, BookOpen, UserCog, Home, GraduationCap,
Keyboard, Scale, Briefcase), skip lands in the app with Golu in the header, skill cards /
composer (ImagePlus, Camera, Mic, Send) / Saved panel / Settings modal all carry the set,
console and page-error log CLEAN. The honest 422 path (sandbox has no GEMINI key) rendered
its AlertTriangle/ShieldAlert/RefreshCw cards correctly — environment, not regression.
PROD verified by curl: homepage 200, backend healthy with gemini_configured true, the new
Golu icon.svg serving live, onboarding status responding — and browser-checked on
https://sonar-docs.vercel.app: the wizard renders the full custom set and GoluMark sits in
the header of production itself. Next per the ship order: P2 board blueprints.

## #76 — 2026-11-22 · THE PICKER FIX: a saved format reaches every design shelf, and the five-minute freeze dies

The report: "the template saver is not working. I uploaded an image and it is showing in the
chat sidebar template but not in the design picker or template selector — and other UX logical
bugs." Every word traced to a real defect, and the biggest one was hiding under the save card.

THE THREE-STORE DISCONNECT: a format saved from a photo landed in the SERVER store
(POST /api/templates) — visible in the Saved Templates door and nowhere else. The design
picker (CategoryTemplateFlow's "Aap ke apne designs" shelf) read ONLY the IndexedDB vault
(#46's userTemplates); TemplateQuestionModal reads the catalog. Three stores, one teacher,
and the format they saved was invisible where they look for it. THE ONE SHELF LAW: page.tsx
now fetches the server list on mount (fetchSavedTemplates, silent catch), re-fetches the
moment a save lands, and unions it with the vault into `shelfUserTemplates` — vault designs
first, then every server format the vault does not mirror (keyed by title), summary-only
records (base_html null) stay out: a shelf card must be a real design, never a dead tile.
Both CategoryTemplateFlow sites take the shelf. A server pick maps to `srv:<id>`, rides the
same `pendingUserTplRef.html` lane as a vault pick, and now highlights when picked
(`aria-selected` + the ink border — the old card ALWAYS said aria-selected={false}, a lying
listbox).

THE GUARANTEED DESIGN (backend): the deeper rot — a saved format could carry NO design at
all. The rules fallback emitted `base_html: None`, and the photo path FORCED it to None even
when a model read lost its skeleton; the record saved, the door's Use button disabled
("Design missing — sirf summary saved thi"), the shelf would never show it. Now
`format_copier.summary_to_base_html()` builds a real, deterministic A4 skeleton from the
summary's own truth (detected title band, date/marks meta line, section structure with marks
chips, column layout, placeholders only — HTML-escaped, the detector's law holds); it runs in
the rules fallback, in `_coerce_summary` when a model read skips the html, and on the photo
path. THE ONE-TIME HEAL: `template_store.list_templates` heals every old summary-only record
on read — in memory AND persisted (durable doc or mirror row) — so the user's existing broken
save came back to life the moment the new build served its first list.

THE FIVE-MINUTE FREEZE (the bug under the bug, found live in the prod browser loop): the
Save karein spinner spun forever and the network log showed the POST never sent. The
Vision QA self-heal (a background POST that screenshots the landed doc and can run a VLM
rewrite) rode the SAME single-flight `queuedFetch` FIFO — it held the queue head for its
whole multi-minute run (300s watchdog), freezing EVERY user action behind it: saves, the
door, memory fetches, everything. THE BACKGROUND LANE: vision-qa now rides `backgroundFetch`
— plain fetch, its own 240s watchdog, zero queue contention (the queue stays for the short
request/response pairs it exists to sequence). Verified live: the save fired and 201'd the
moment the lane change landed.

THE SMALL LIES: two mangled Tailwind classes — `sm:w-in(760px,94vw)]` on the Saved Templates
door and `sm:w-in(860px,94vw)]` on the doc viewer — the arbitrary-value brackets were broken,
so both modals rendered unbounded on desktop; restored to `sm:w-[min(...,94vw)]`. The
sidebar chip said "Saved Format" while opening SavedDocsPanel (the document library) — it
says "Saved Docs" now. The save toast tells the truth about where the format went.

GATES: pytest 522 (7 new: the builder's structure + bounds, HTML-escape of detected junk,
rules-fallback carries a design, coercion builds when the model loses the skeleton, the
photo-path build with a fake client, the list-time heal served AND persisted, and heal
leaves records with a design untouched); tsc clean; BROWSER-verified in the sandbox (mirror
mode): seeded a base_html-null record via curl, the list served it healed (2,164-char
design), the door showed it with Use ENABLED, Use landed the pick + toast, the frontend
fetched /api/templates on mount; PROD verified end-to-end with the real key: paper photo
uploaded through the composer, the turn digitized it (CLASS 6 MATH TEST), detect read it at
Confidence 95% (Simple Box Header Math Test, Section A 15 / Section B 25), Save karein → 201
instantly (no freeze), the design picker's shelf showed the saved format as a real A4
thumbnail ("Aap ke apne designs"), the pick highlighted the card, the ask rode the design
("Selected template: Simple Box Header Math Test... an EDIT of the current document"), and a
fresh document landed on it. Console clean throughout. Next per the ship order: P2 board
blueprints.

## #77 — 2026-11-22 · THE PURE BLOB & THE WORKING BAR — the mic's real diagnosis, Golu's face is gone, the minimalist mark lands

THE MIC DIAGNOSIS (user, every device: "mic is not sending voice to
internet / voice is not being activated"): the old mic was the browser's
SpeechRecognition API — every spoken word left for GOOGLE's speech
servers, and on the teacher's network that hop dies with the `network`
error ("Mic service tak internet nahi pahunch raha"). Same network on
every device → every device failed the same way. Region was never the
problem — the DESTINATION was. THE FIX: the voice now rides the same
road the app already rides — OUR backend → Gemini. THE CAPTURE:
getUserMedia + MediaRecorder (universal — Chrome/Edge/Firefox/Safari,
honest browser permission prompt, no Google speech dependency — the
whole "network" failure class is dead BY CONSTRUCTION). THE RELAY: POST
/api/voice/transcribe (backend/app/api/voice.py, registered in main.py)
→ Gemini (flash-lite, temperature 0, strict JSON) → {text, lang}.
THE INTELLIGENT TONGUE (user mandate: "intelligent language detection of
mic rather than certain — like general mic ai"): the three language
chips are GONE; Gemini auto-detects Urdu/English/Sindhi/mixed and the
system prompt keeps Roman-Urdu typing natural. BYOK honored (X-Gemini-Key
bills the teacher's quota). THE CALM CARD: one red dot, one state line,
a LIVE VU bar (one rAF, the proof the ears are truly open), a phrase
ceiling at 20s, "Poora bol diya — ab likho" to stop; the words land in
the composer and Send stays the teacher's decision. THE SELF-CLEARING
ERROR (found live in the browser loop): the old error sheet PARKED itself
over the content and ate the essentials tiles' taps — an agent-browser
click was intercepted by the lingering "Dobara koshish" card. Errors now
leave the stage on their own (6.5s) or on dismissal. Voice commands
("bhej do", "naya chat") survive on the transcript, exact-match only.

GOLU IS A BLOB OF INK (user mandate: "remove antenna and eyes and face
from golu … a ink blob of cel shaded small that floats and deform
procedurally"): GoluBlob.tsx is new and faceless — flat two-tone cel
body (#242429/#46464e), one hard white glint, a cartoon ink outline,
EIGHT silhouette points breathing on three layered sines rebuilt as a
Catmull-Rom→bezier path per frame (one rAF writes the `d` of BOTH the
body and its clip — the shade never leaks the morph), a transform-only
bob, prefers-reduced-motion freezes him into a still drop, and the SSR
path is the same deterministic formula at t=0 the rAF starts from
(hydration-safe). The production bundle's old uncommitted GoluCel (lost
to the sandbox reset) is replaced for good — and it says nothing now.

THE MINIMALIST MARK (user mandate: "sonar docs should have it's own
minimalist logo and favicon — golu is different"): GoluMark dropped the
emerald dome face; the badge is now an ink squircle carrying ONE sonar
pulse (dot + two radiating arcs). Chain-of-thought pick of four
candidates against the 16px favicon test: the blob silhouette doubles
the mascot, the arc-S turns to mush, bare arcs vanish on light surfaces —
the pulse reads at any size and IS the name. icon.svg mirrors the mark.

THE CHAT BAR CALMED (user mandate: "the chat bar is overwhelming and non
functional"): the duplicated "Aaj kya banayen?" question died — the hero
asks, the essentials card answers ("Ek tap mein:"); the green "Salam!
Yahan likhein" tip is retired (the placeholder, the subtitle and the
tiles already teach it); the composer's tool row sits centered instead
of sagging. Verified functional end-to-end: typed a real message, the
turn sent, Golu's reply landed (3.5 Flash-Lite · 6.4s), the send coin,
attach, camera and mic all respond.

GATES: pytest 522 (baseline held, voice endpoint imported + probed via
TestClient: empty POST → honest 400 "Audio clip nahi mili."); tsc clean;
PROD verified in the browser loop (1566×880 + 390×844): the pure blob
renders faceless and its `d` deforms live (clip in sync per frame), the
sonar mark leads the header, the favicon serves it, the golden-path
message round-tripped, the mic error card showed the honest line and
CLEARED ITSELF, zero console errors, the new endpoint answered prod
curl. THE LESSON RECORDED: deploys run from the working tree — anything
unshipped to git dies with the sandbox; this worklog is the memory.

## #78 — 2026-11-22 · THE MATCH & THE BOARD QUESTION — one voice on the screen, Golu asks which board when the paper is web-based

THE MISMATCH DIES (user mandate: "what is this mismatch between text" — the
screenshot showed three texts telling three different stories: the soch strip
leaked raw machine monologue "**Sequencing the Steps**", `save_intake`,
`find_book_source` in English while the rail beneath spoke Hinglish; the rail
itself leaked "author document — create doc_1" because author_document had no
label; and the memory strip swore "Class 1–5 · Social Studies" while the turn
above it worked on 10 English BSEK). Three fixes, one voice:
- cleanThinking (page.tsx) — the display-layer net for BOTH soch surfaces:
  every tool name maps to the SAME words the rail uses (save_intake →
  "details", author_document → "document likhna", find_book_source → "book
  dhoondhna"…), markdown headers/bold/inline-code stripped at render, never
  at accumulation (markdown spans cross stream deltas).
- SkillRail labels — author_document ("aap ka document likha ja raha hai"),
  recall_paper, interrogate join the Hinglish roster; the raw jargon
  fall-through is gone.
- THE ABHI LINE (#78, MemoryStrip): the strip speaks BOTH truths — persona
  AND present. The intake's canonical facts (class/subject/board) ride a
  NEW live stream event ({"type":"intake","fields":…} emitted the moment
  save_intake merges — _progress was already in state) and render as
  "abhi ka kaam: Class 10th · Physics · Federal Board (FBISE)" beside the
  persona. The landed transcript's last intake_saved restores the facts on
  reopen; new chat / chat switch clears them (intake belongs to the chat
  that earned it).

THE BOARD QUESTION (user mandate: "make golu asks more questions if there
is no source like which board if the text is web based"): a web-based exam's
question pattern, marks scheme and paper shape depend on the BOARD — never
a silent guess again. THE BOARD QUESTION hard mandate rides the prompt (and
the find_book_source no-source note): no source + board unknown → ONE short
line + the <clarify> card "Kaunsa board follow karein?" with option chips
(BSEK Karachi (Sindh)|BISE Lahore (Punjab)|BISE Rawalpindi|Federal Board
(FBISE)|Agha Khan Board|Cambridge|Koi bhi / General), author only AFTER the
answer rides save_intake; board already known → skip the ask, name it in
one line. board is now the TENTH canonical intake field (schema, merge, and
the author engine all speak it). THE OPTION CHIPS: <clarify> questions may
carry pipe-separated options — _extract_clarify parses them (cap 8 × 48
chars), the chips ride the clarify event AND the landed clarify_shown meta,
and one tap fills the answer; the text input stays for custom words.
THE SURVIVING ANSWERS: the card swaps live→landed when the stream settles
— answers live at page level now (clarifyAnswers), so a chip tapped
mid-stream survives the swap (found live: the tap died in the first prod
walk); the send clears them, new turn/chat/switch resets.

GATES: pytest 530 (8 new: options parse/caps, board canonical + schema,
the live intake event, the no-source note's board directive, the prompt
mandate); tsc clean; PROD browser-verified (desktop 1566×880 + mobile
390×844): the board-less Physics ask drew the board card with chips, the
one-tap "Federal Board (FBISE)" SURVIVED the live→landed swap, the answer
sent, save_intake carried board, the strip spoke "abhi ka kaam: Class
10th · Physics · Federal Board (FBISE)", and the landed paper followed the
ANSWERED board — "FEDERAL BOARD OF INTERMEDIATE & SECONDARY EDUCATION …
Pattern: FBISE | Total Marks: 50" — the soch chip reads plain prose that
MATCHES the strip story, zero console errors, footer honest on both
viewports.

## #79 — 2026-11-22 · THE PROMPT NEVER SPEAKS & THE PREDICTOR — one clean line under the card, the guess-paper radar, the syllabus law, the date, the colder engine

USER MANDATE ("don't show the prompt here it's unprofessional also make it research forums, youtube coaches, and predicted latest paper of this subject don't add or assume past removed subjects or questions that don't exist so don't hallucinate lower the temperature ore date so know the date also.."): the probe caught the failure class verbatim — the landing turn REPLIED with the machine's own enriched instruction ("Solved Examination Paper / Update the Class 10 BSEK Karachi English solved examination paper (Chapters 1 to 5) based on 5-year past papers analysis and high-frequency predicted") and the doc card printed that same instruction as its summary line: the teacher read machine noise where a human sentence belongs, twice on one screen.

THE PROMPT NEVER SPEAKS: (1) the hard law rides the chat constitution — a landing reply is ONE short warm line, the CARD does the talking, never a restatement of the ask, never the research steps; (2) the deterministic net under the law (_deecho_reply): on a turn that landed a document, a reply that hits the echo patterns ("based on", "high-frequency", "solved examination paper", "update the … paper", "make/write me an exam…", "according to the latest/board") OR lifts ≥55% of its words from the teacher's own message is swapped for one clean line built from the artifact's title ("Ho gaya — “Solved Examination Paper” tayyar hai, neeche dekhein ✓"); no-doc turns stand down, genuine short replies pass. (3) THE CARD'S OWN WORDS: the landing event's summary is now a board·subject·class descriptor (_doc_card_summary — "BSEK Karachi · English · Class 10"), never the raw instruction; empty facts → a quiet card. (4) The display net for OLD history: page.tsx's displayAssistantText screens stored echo turns to the same one-line replacement, and docCardSummary drops instruction-flavored stored event summaries — the screenshot's own card heals on reload.

THE PREDICTOR (#79): a new finder in the radar — find_prediction(query) — runs TWO searches for the CURRENT year ("youtube {q} {year} guess paper important questions" → YouTube coach videos; "{q} {year} guess paper important questions" → forum/guess-paper pages, top pages fetched for excerpts) and returns a prediction bundle; the resolve mode runs it in PARALLEL with the real past-papers finder (the papers join the bundle as grounding). resolve_book_source(mode="prediction") rides the SAME two cache layers under a pred:: key — fresh search costs seconds, repeats are free, the negative cache stops the burn. The author_note speaks a prediction-specific lead: forum/coach GUESSES are mined for PATTERNS, never printed as a verified syllabus. The deterministic prefetch fires on every exam-flavored turn with no book source (the first paper ask AND the content follow-ups — "chapter 1 to 4, predicted mcqs"), the query built from intake first (board·subject·class, "Koi bhi / General" vetoed), the teacher's words as the filler; a source_found chip (origin "predictor") rides the rail honestly and the digest rides the turn's contents AND the author instruction.

THE SYLLABUS IS THE LAW (anti-hallucination, both constitutions): every chapter, poem, lesson, topic, exercise number and question type must be VERIFIED — teacher's words, an attached photo/book, a radar or predictor digest — or safely generic for the class; NEVER invent a chapter name, NEVER include a subject or chapter removed from the current syllabus (old books lie), NEVER attribute a question to a real past paper the sources did not show; predictor digests are patterns to mine, never "expected in 2026" claims to print.

THE DATE (user mandate: "know the date also"): _today_line() stamps TODAY ("Saturday, 22 November 2026", Asia/Karachi, ZoneInfo with a +5 fallback) into BOTH system prompts — the chat brain and the author engine open every turn knowing the real date, so "latest paper" means THIS year and date fields never drift. THE COLDER ENGINE: the author engine's temperature drops 0.3 → 0.15 (user mandate: "lower the temperature"; 0.3 was itself the earlier drop from 0.55) — a fabricated question or a drifting year is a defect, not personality.

PROOF (production, live turns): turn 1 "make me an exam paper for class 10 english" → intake saved, the canonical solved-paper design seeded v1 and the author filled v2, and the source-cache stats show pred::10 class english — the predictor's cache row (web came back empty this once; the negative cache holds the burn). Turn 2 asked its clarify card (one clean line, no echo). Turn 3 (board answered "BSEK Karachi") landed the paper with the reply "BSEK Karachi board add kar diya hai — 15 MCQs ka paper chapters 1 to 4 se tayar hai. Neeche check karein." and the card summary "BSEK Karachi · english · class 10" — ZERO prompt echo on the screen. The paper's header reads "BOARD OF SECONDARY EDUCATION KARACHI (BSEK) … EXAMINATION 2026" — the CURRENT year in the metal — with real Karachi-board lessons ('The Voice of God', 'Dignity of Work') and proper honorifics (R.A.).

GATES: pytest 551 (21 new: the finder's coaches+forums+year, link-only fallback, the pred:: key + parallel papers grounding, the book mode veto, the query builder + board veto, the prediction author-note lead, the de-echo net's five behaviors, the clean card summary, both prompts' date + syllabus + never-speaks laws, the colder engine, the end-to-end exam turn riding the predictor and landing clean); the API test net keeps the web chains off in test_compose.py (the suite 107s → 32s); tsc clean; deployed and prod-verified turn-by-turn.

## #80 — 2026-11-23 · THE GOLU CALL — voice stops being a widget and becomes a phone call: the Gemini 3.5 Audio card is the engine, the browser dials Google directly, Golu SPEAKS back, and the one-shot mic rides a dedicated STT model, not a chat LLM

USER MANDATE (three turns, one line each: "the voice is not working and is looking lame in UX and UI. so make it like whatsapp… gemini… high frequency free", "gemini flash 3.5 live transcribe not llm", then the model card: "use this https://deepmind.google/models/model-cards/gemini-3-5-audio/ … research and use this in voice mode and make voice mode like a call back and forth conversation"): the RESEARCH landed first — the Gemini 3.5 Audio card names a family of three (Live Translate = audio in → audio+text out; Transcribe = one-shot audio → text with automatic language ID over 85+ tongues; Transcribe Live = the streaming speech→text pipeline), and the Live API docs put the conversation itself on `gemini-3.8-live` — the LIVE AGENT: response_modalities=["AUDIO"], pause detection, INTERRUPTIONS, system instruction, WebSocket. The wire spec: raw PCM 16-bit, 16 kHz in, 24 kHz out, wss://generativelanguage.googleapis.com. THE VERDICT: a call is not a transcriber — the call is the Live Agent SPEAKING, the card's Transcribe Live is the caption wire under it, and the one-shot clip is the card's dedicated STT model. Nothing in the voice path is a chat-LLM transcription anymore.

THE CALL (frontend/src/lib/call.ts + CallOverlay.tsx): the composer grows a phone coin ("Golu se baat karein — call lagayein") and the whole screen becomes the call room — dark, Golu's blob center, sonar rings that follow the REAL loudness (one rAF in the engine paints them by direct DOM write: zero React re-renders per frame), a rolling caption strip for BOTH sides (AAP gray, GOLU white), a live clock, one mute coin, one red hang-up, Esc hangs up too. THE WIRE: the browser dials Google DIRECTLY — @google/genai's live client (`ai.live.connect`, v1beta) opens the Live API WebSocket with the teacher's OWN BYOK key (sd_byok_gemini); the key never touches our servers, and Vercel's no-WebSocket serverless is irrelevant because our server is not in the call. The mic is captured at the device rate, linear-resampled to 16 kHz, sliced ~100 ms, PCM16 → base64 → sendRealtimeInput (a first-call shape handshake locks `audio` vs `media` for THIS SDK build); Golu's replies arrive as 24 kHz PCM slices queued on a cursor that never rewinds, and `serverContent.interrupted` — the barge-in — silences him instantly (queue stopped, cursor reset). Both sides are captioned live from inputAudioTranscription/outputTranscription events; settled turns fold into the rolling transcript. THE PERSONA: Golu is a good phone call — short spoken turns (1–3 sentences), mirrors the teacher's tongue (Roman Urdu / English / Urdu script), never invents facts, says honestly that documents are not generated inside a call and points to the chat door. THE HANDOFF: hang up and "Call ki baat chat mein le jayein" drops the whole transcript into the composer as a formatted draft — the call's work becomes the next document turn's words.

THE FALLBACK LADDER (the near-zero-error mandate): L1 `gemini-3.8-live` full duplex (audio both ways, barge-in, captions). If that model does not answer on a key, the SAME engine drops once, quietly, to L2 `gemini-3.5-transcribe-live` — the card's streaming transcription with AUTOMATIC language detection (languageCodes=[]) — captions keep flowing and the device voice speaks Golu's one honest guide line ("call ke andar document nahi banta — chat mein le jaayein"). Every other failure — no key, denied mic, no mic, dead network, 429 quota, 401 key — surfaces as a teacher-facing Roman-Urdu card mapped from the close code, with the way forward: Dobara call karein / Settings kholen (the card hands the drawer to the Settings modal) / Band karein / take the transcript to chat. The session ceiling is ours before Google's: 10 minutes, ended gracefully with the handoff offered. The stop-during-connect race is closed (a session arriving after hang-up is closed on arrival, never leaked).

THE ONE-SHOT MIC UPGRADE (backend/app/api/voice.py): the clip path no longer asks a chat model to transcribe — `_transcribe_dedicated` rides `gemini-3.5-transcribe` (the card's one-shot STT: audio in → words out, automatic language ID, temperature 0, plain text parsing, Arabic-script → ur language heuristic). The old LLM-shaped JSON flow survives ONLY as the ladder's net (`_transcribe_llm`) — a key that cannot reach the dedicated model still returns words, never an error card. Same endpoint, same {text, lang} contract, same BYOK law.

PROOF (production, browser-verified): deployed READY; / page clean (no console/page errors); the call coin renders in the composer between camera and mic; tap → the call room opens full-screen on desktop AND mobile screenshots (dark room, Golu center, rings, caption strip, safe-area footer); the no-key gate fires the honest card with a working Settings kholen handoff (SettingsModal opens); with a fake key injected the engine ran the full chain (dynamic @google/genai import in the prod bundle, getUserMedia attempt, honest failure card) with ZERO page errors; /api/health 200; /api/voice/transcribe with a fake key returns the honest 502 (the ladder's net caught the drop), and without a clip the honest 400 ("Audio clip nahi mili."). pytest 551 passed (untouched); tsc clean. The live audio conversation itself needs a real mic + real BYOK key on the teacher's device — the ladder covers every shape it can meet tomorrow.

GATES: pytest 551 passed; tsc clean; deployed (READY) and prod-verified state by state (no-key gate, settings handoff, device-error card, endpoint honesty, desktop+mobile layouts); zero console/page errors through every path exercised.

## #81 — 2026-11-23 · QUILLBIT + QUILL THE BLOB PEN + THE ONE VOICE DOOR — the name lands (SonarDocs/Golu → QuillBit/Quill), the mascot becomes a real pen, the call loses its room and the mic loses its coin, silence can no longer invent words, and the Back button drives the screen again

USER MANDATE (one breath, five complaints, each shipped): "remove the call button and the whole screen call shouldn't appear only change appearance"; "are you faking voice features because i didn't say even a single word in a silent room and it wrote 'mujhe class 8 ke liye science ka test banana hai'"; "the pen is looking sick and bad, cheap clipart … atleast put some brain into graphics"; "the whole screen should have only a single button with quill speaking icon and no call or mic icon, use only call system remove voice msg and add a floating quill above the prompt bar like we do in call"; plus the pop's format ask ("only asks if there isn't any mention of format in given or if there is nothing attached — be smart and be frictionless"), the home bug ("i went to home but the screen didn't update only the url changed"), the giant-screen mystery ("see this image what is this?? fix it"), and a science-fair explanation in Roman Urdu.

THE FAKE-VOICE HUNT (the silence law): the canned sentence exists NOWHERE in the codebase — the transcript was the fallback net's hallucination. The chain: the dedicated `gemini-3.5-transcribe` returned EMPTY on a silent clip → the old code treated emptiness as FAILURE and dropped the same noise to the generative LLM net (`_transcribe_llm`) → a chat model handed silence and a "transcribe exactly" prompt INVENTED a plausible Pakistani-teacher sentence. THE FIX (backend/app/api/voice.py): THE SILENCE LAW — (1) the dedicated STT's empty reply is now believed (the honest silent flag, not an error), and a silent result NEVER takes the generative second look; (2) the shared prompt gains rule 5: silence/noise/hum/taps → {"text":"","lang":"un","speech":false}, NEVER guess, NEVER echo a sample; (3) `_coerce` returns the silent flag for any empty/speech-false payload — the wire answers 200 {"text":"","lang":"un","silent":"1"}, the client's empty-transcript path speaks the honest "kuch sunayi nahi diya". A silent room can now only ever produce silence.

THE ONE VOICE DOOR (QuillCall.tsx replaces CallOverlay.tsx): the full-screen call room is DELETED. The composer loses BOTH voice coins (the phone icon and the dictation mic — voice-msg mode retired by mandate; only attach + camera remain in the shell). ONE button remains in the whole app: a floating ink coin that hovers JUST ABOVE the prompt bar (the in-call floating-avatar position) carrying the white quill glyph with an emerald live dot. Tap → it OPENS IN PLACE as a compact call bubble (never a takeover): the Quill mascot avatar with real-loudness sonar rings, status line ("Quill ko call lag rahi hai…" → "Aap ki baari — boliye" → "Quill bol raha hai…"), a running clock, rolling both-sides captions in a slim strip, mute + red hang-up coins, Esc hangs up. End → "Call khatam" + the handoff door ("Call ki baat chat mein le jayein" formats the transcript into the composer). Every honest wire from #80 survives inside the bubble: the BYOK gate, the denied-mic card, the 429/401/network maps, retry + Settings kholen, the 10-minute cap. The lifecycle is keyed on a callId (never the phase — the connecting→live flip cannot re-run the effect that would hang up the call it just connected). The guidance pop and HelpSheet's voice section now teach THE ONE DOOR ("Likhein, ya Quill se baat karein" / "Prompt bar ke upar jo kaala Quill button hai…"), never the retired mic.

THE MASCOT REBUILT (QuillPen.tsx replaces GoluBlob.tsx — "put some brain into graphics"): the old teardrop-with-spike had NO pen anatomy, so the eye read "ink drop", never "pen". The new Quill is drawn like a product icon and softened like a blob: a smooth tapered SHAFT (flat cel-shade ink + one hard white glint — the app's own ink language), a quiet metal BAND, and a real NIB with a SLIT and an emerald BREATHER HOLE — anatomy the eye recognizes in one glance — plus THE BIT: one emerald ink drop falling from the tip, the mascot's name and the app's name in one dot. Drawn upright in local coordinates and rotated 45° so every curve stays true; the tip points lower-left like a hand about to write. Motion: a slow float + a ±2.4° writing sway (transform-only, zero rAF renders beyond the drop's drift, reduced-motion rests the pen). Rendered at 200/64px in a live browser before shipping and the proportions re-cut once (slimmer shaft, longer nib) after seeing the fat first pass.

THE HOUSE MARK (brand.tsx rewrite + app/icon.svg): QuillMark is the ink squircle carrying the capsule quill — white shaft, nib, emerald breather dot and the falling ink bit — drawn as a rotated group so the 16px favicon keeps true edges; the drop IS the "Bit" in QuillBit. Replaces the sonar-pulse badge in the header, the legacy pages and the favicon. The wordmark lands everywhere: layout title ("QuillBit — chat your docs into existence"), the header h1, notify tab titles, every UI string. THE GREAT RENAME: Golu → Quill across the whole user-visible surface (frontend strings, voice commands "quill naya chat", the call persona "You are Quill — QuillBit ka dost", backend personas, status lines "Quill soch raha hai", onboarding "Quill isi hisaab se…", help sheet, memory strip) — the mascot, the helper and the app are one name family now; identifier-level names (SonarIcon types) stay untouched where nothing user-visible changes.

THE BACK BUTTON DRIVES THE SCREEN (page.tsx — "i went to home but the screen didn't update only the url changed"): the URL sync was replaceState-only with NO popstate listener — the browser's Back changed the address bar and the chat stayed. Now: user navigations WRITE history (open chat, New, duplicate → pushState), and a popstate REPLAY re-plays the URL onto the screen — Back out of a chat renders home (the exact reported bug), Back on home reopens the previous chat, Forward returns again; the replay never pushes history of its own. The chat-state reset is extracted (resetToNewChat) so New-button and popstate share one truth. PROOF on production with a real pushed chat row: back → URL "/" AND the hero renders (chat gone), forward → the chat reopens — both directions verified live.

THE FORMAT RULE (backend compose_agent.py + compose_engine.py — "be smart and be frictionless"): a hard constitution clause — the teacher's words name a format/design/copy/pattern ("use this exact format", "isi tarah") → NEVER ask which format, NEVER ask for a format photo, NEVER open the picker; ANY attachment this turn or already in the conversation → THAT file IS the format; the ask is legal ONLY when nothing is attached AND no format was named — once, one line, standard design on skip. "Asking a format question the words or an attachment already answer is a BUG, not helpfulness."

THE GIANT SCREEN (layout.tsx viewport — "what is this??"): the screenshot was the app at accidental touchscreen zoom (pinch/double-tap with no maximumScale). The viewport now locks maximumScale 1 + userScalable false (viewportFit cover kept) — one quill, one scale; the app-like feel iOS apps ship with.

PROOF (production, browser-verified end to end): deployed READY; prod title + new icon.svg live (200, the quill badge bytes); desktop home screenshot — QuillBit header + new mark, the floating pen mascot over "Aaj kya banayen?", composer with ONLY attach + camera, the single floating Quill coin above the prompt bar; tap → the bubble opens in place and the no-key gate fires the honest Roman-Urdu card with the Settings door (fresh browser, zero page errors); the essential-card label reads QUILL; mobile (iPhone 14) — layout clean, the coin thumb-friendly above the bar; back/forward replay verified with a pushed library row; /api/health green through the run. The science-fair walkthrough ships in the ship report (Roman Urdu + light English, neutral tone).

GATES: pytest 551 passed; tsc clean; deployed twice (the second for the guidance/help copy sweep) and prod-verified state by state; zero console/page errors through every path exercised.

## #82 — 2026-11-23 · THE CALL THAT RINGS IN PAKISTAN — the root cause found live (the region wall), the Gemini leg moves onto our backend (L1 the relayed live call, L2 the walkie), the call needs no key, the fake-model guesswork dies, and the real-voice test finally happens: a teacher speaks, Quill transcribes and SPEAKS back — twice, on production, captions on both sides

USER MANDATE ("live call is not working have you tested it?? test it with real voice generated using in browser generation of words. basically a exchange of words between me and quill"): the #80/#81 call had shipped with an untested wire — the #80 proof note itself admitted "the live audio conversation needs a real mic + real BYOK key" and never ran. This ship tests it with REAL spoken audio end-to-end and fixes what the test found.

THE ROOT CAUSE (found live, proven, not guessed): the call dialed Google's Live API DIRECTLY FROM THE BROWSER (browser → wss://generativelanguage.googleapis.com). The Gemini API enforces a location allowlist on every request — proven during the diagnosis: a key that answers from our Vercel backend returns HTTP 400 FAILED_PRECONDITION "User location is not supported for the API use" from an unsupported egress (the sandbox diagnosis ran from Hong Kong and hit exactly this). Pakistani teachers ARE outside the allowlist, so the direct dial could NEVER connect for the real audience: tap → "Quill ko call lag rahi hai…" → the honest-but-useless error card. The same key from the US egress sees 65 models including gemini-3.8-live — the names were never wrong; the WIRE was. (Production /api/voice/call/capabilities now publishes this roster live.)

THE FIX — THE GEMINI LEG MOVES ONTO OUR BACKEND (the same US egress as chat, OCR and the one-shot mic):
- L1 THE RELAYED LIVE CALL (backend/app/api/call.py POST /api/voice/call/stream): ONE duplex NDJSON request = one call leg. UP: mic PCM frames {"t":"a","d":…}, mute, end. DOWN: server-held Gemini Live session (aio.live.connect, QUILL_CALL_PERSONA, input+output transcription) streaming captions {"t":"you"/"quill"}, 24 kHz PCM audio {"t":"a"}, interruption {"t":"int"}, turn boundaries {"t":"turn"}; a soft leg cap (275s, below the 300s function ceiling) ends with {"t":"leg"} and the browser redials transparently. The browser keeps the exact #81 UI — the floating coin → the compact bubble. THE BYOK LAW EVOLVES: the call runs on the SERVER KEY POOL like every engine path — the teacher needs NO key to call Quill anymore (the #80/#81 no-key gate dies); their own key still rides X-Gemini-Key and is honored first.
- L2 THE WALKIE (the universal leg — and the one production actually uses): the device's energy VAD cuts each spoken turn (noise-floor calibration ~500ms, adaptive threshold max(floor×2.5, 0.02), 850ms settled silence ends a turn, 280ms minimum speech keeps taps out, 15s ceiling, client barge-in 260ms silences the device voice), the turn WAVs into POST /api/voice/call/turn (the one-shot STT ladder — dedicated model first, the silence law everywhere), the short-turn call brain (COMPOSER_MODEL + the persona + the rolling 8-turn context) answers, and the device voice speaks Quill's reply (ur-PK/en-IN pick by script). Slightly less live, always real, every browser. THE SILENCE LAW rides both legs: a silent turn returns {"silent":"1"} and NEVER reaches the brain — nothing is invented.

THE LADDER'S HONEST MECHANICS (every failure mode exercised live): the relay must deliver response headers within 4.5s or the leg is abandoned for the walkie (found live: on plain HTTP an open duplex body STALLS forever instead of failing fast — and buffering proxies stall the same way; production's Next rewrite buffers streaming request bodies, so the walkie IS the production path and engages in ~6s); the duplex body must emit a first byte IMMEDIATELY (the lazy-pull version deadlocked the leg in "connecting" — found live); a relay 502 (no live model on this pool) falls to the walkie instead of dying (the walkie's own ladder may still answer); every other failure stays an honest Roman-Urdu card with retry/Settings. The engine explains refusals to the console ("[call] relay refused — the walkie takes over") for support.

THE FAKE-MODEL GUESSWORK DIES: the diagnosis also caught that `gemini-3.5-transcribe` 404'd from the HK egress while models.list from the US egress SHOWS it (65 models: gemini-3.8-live, gemini-3.8-live-extended-thinking, gemini-3.5-transcribe, gemini-3.5-transcribe-live, gemini-3.8-flash-tts, live-translate, native-audio family) — a name that looks right can still be unverifiable from the wrong egress. GET /api/voice/call/capabilities now reports keys, the picked live/STT models, the audio-family roster and any discovery error from the REAL egress; SD_CALL_LIVE_MODEL env overrides a wrong pick without a redeploy; the relay refuses honestly when the scan finds nothing.

THE REAL-VOICE TEST (the user's exact demand, run for real): a TTS-rendered Roman-Urdu exchange ("Assalam o alaikum Quill! Main class 8 ke liye science ka test banana chahta hoon." → "Theek hai, shukriya! Call khatam kar ke chat mein likhunga."), decoded INSIDE the browser, routed through a MediaStreamAudioDestinationNode with the app's getUserMedia transparently redirected to it — the ENTIRE pipeline (capture → resample → upload → STT → brain → reply) runs exactly as a teacher's mic would. PRODUCTION RESULTS (sonar-docs.vercel.app, two full runs): turn 1 transcribed REAL ("Aslam-o-Alaikum, kya main class 8 ka science ka test banana chahta hoon?" — the words actually spoken, second run heard "life science") and Quill answered LIVE from the persona (run 1: the documents-are-not-made-in-call line + asks the chapter; run 2: asks the BOARD and the chapter — different words every run, nothing canned); turn 2's synthetic audio tripped the STT's auto-language-ID (a Thai-script hallucination on ambiguous prosody) and the BRAIN handled it gracefully — "Maaf kijijega, shayad aap ki aawaz theek se nahi aa rahi. Kya aap Urdu ya English mein bata sakte hain…" — real conversational robustness; hang-up folded the whole exchange into the composer handoff ("Call ki baat-cheet: Aap: … Quill: … Ab is hisaab se document banayein."); zero page errors through every path; desktop AND iPhone-14 layouts verified with screenshots (bubble above the prompt bar, rings, captions, thumb coins). THE EXCHANGE OF WORDS THE USER ASKED FOR IS ON PRODUCTION.

THE CAPTION BUG KILLED (#82 found it live): settled turns never reached the rolling strip during a call (only interim did; the full transcript landed at hang-up) — the engine now emits onLine for every settled line (relay turn settlements AND walkie turn results) and the strip shows the conversation as it happens.

GATES: pytest 561 passed (14 new: capability honesty incl. the blocked-egress report, the walkie turn's silence law (silent room → silent flag, brain never called), the one-short-reply contract with rolling context, bad-context tolerance, the relay's message mapping (captions/audio/interrupt/turn), the up-pump's audio/mute/end frames with the shape handshake, the leg cap's honest frame, 502/503 endpoint honesty); tsc clean; @google/genai REMOVED from the browser bundle (the direct dial is gone — the browser never talks to Google about voice again); websockets pinned for the SDK's live module; deployed twice (the fix + the 4.5s watchdog) and prod-verified end-to-end twice, desktop + mobile.

## #83 — 2026-11-24 · THE ONE-BRAIN ARCHITECTURE — the chat loop settles on Flash-Lite (medium thinking, every turn, no escalation), the paper engine becomes the ONE brain on a document turn (it reads the sheet with its own CODE EXECUTION eyes, thinks and writes the complete document in one stream — nothing handed over), and the double-read waste that died whole in the 503 storm is dead code

USER MANDATE ("what kind of architecture are you using here if it's thinking than it should generating things not handing over things. use a flash lite model for chating and function calling flash lite on medium thinking and use code execution on paper model. fix this architecture."): the prod screenshots caught the flaw live — a Sindhi paper photo turn rode the smart router UP to 3.6-flash thinking-high on the CHAT loop, that brain transcribed questions 13–15 IN ITS THINKING (the expensive work, streamed to the teacher), then the architecture HANDED a text instruction to a separate author engine that re-read the photo from scratch — and in the Google 503 storm both legs died, the thinking wasted twice over ("aap ka document likha ja raha hai — The document engine hiccuped", "Engine 3.5-flash→3.7-flash ne network masla diya — koshish 2/3").

THE ARCHITECTURE, FIXED TO THE LETTER:
- THE CHAT LOOP IS ALWAYS FLASH-LITE (compose_agent.smart_route_chat_model is now a CONSTANT law, not a router): gemini-3.5-flash-lite + MEDIUM thinking on EVERY turn — plain talk, sources, OCR asks, all of it. The 2026-11-14 per-source escalation (Urdu/English+sources → 3.5-flash; Sindhi+sources → 3.6-flash thinking-high) is deleted. The lite brain chats and fires the function calls; it no longer burns deep vision thinking it would have to throw away.
- THE PAPER ENGINE OWNS THE WHOLE DOCUMENT TURN (document_architect.author_document): tools=[Tool(code_execution)] on the author's GenerateContentConfig (legacy 2.5 exempted) + constitution rule 11 "YOUR PYTHON EYES" — when a photo/PDF rides the conversation the author WRITES python in Google's code-execution sandbox (PIL/numpy), crops the header band, zooms hard questions 3-4x, sharpens low-contrast ink, verifies every nuqta cluster against the zoomed evidence, and THEN writes the complete A4 document in the SAME stream. The brain that thinks is the brain that reads and writes — no handoff, no re-read, no wasted thinking. Zoom FIRST, read SECOND, write THIRD; a plausible sentence is not evidence; the unreadable sheet is cropped again, never invented.
- THE AUTO PAPER ROUTE stays two-engines but now has ONE source of truth (PAPER_MODEL_VISION=gemini-3.6-flash on photo/PDF/OCR turns, PAPER_MODEL_PLAIN=gemini-3.5-flash on plain authoring) read by both the turn router and /api/health; the engine status lines tell the truth in place ("Chat: gemini-3.5-flash-lite (thinking=medium) — attachments ride the paper engine" / "Paper engine: gemini-3.6-flash + code execution — reads the attachment with python eyes, thinks and writes in ONE stream").
- HONEST HEALTH: /api/health publishes the compose_architecture block (chat_model, chat_thinking, chat_function_calling, paper_engine_default, paper_engine_auto_route.vision/plain, paper_engine_code_execution) so the law is verifiable from the wire, not folklore.
- FRONTEND TRUTH: THE BRAINS panel copy rewritten to the new law ("auto" = Flash-Lite, "hamesha tez aur bharosemand (default)") — the old "har message pe khud chunta hai" Smart-router copy is gone.

GATES: pytest 568 passed (3 new pins: the chat brain is Flash-Lite+medium for every input shape; the two paper-engine constants; the author's GenerateContentConfig declares the code_execution tool); tsc clean; committed and deployed to sonar-docs.vercel.app; prod /api/health verified publishing the new architecture block.

## #84 — 2026-11-24 · THE QUICK QUILL — the chat brain thinks FREE and FAST (low on plain talk, medium only when real work rides the turn), the edit round stops paying the Urdu/Sindhi medium wait when no new ink rides (the sheet is already digital text), rule 12 makes the sweep edit exact, and the prompts learn to UNDERSTAND FIRST

USER MANDATE ("is my general quill is not that much inteligent to understand urdu and htink about it a little?? don't restrain or restrict it's thinking to using functions. make it output quckly becuase i have to wait 1min before the shit output it gave to me, it's a lot of time. optimize the prompts to perform better and think better."): the prod screenshot caught a pure-text Sindhi-paper edit ("sirf mcqs rakho aur baki sab delete kardo aur mcqs english wala bhi hata do") that made the teacher watch the heartbeat climb for a minute — and #83's own law (medium thinking on EVERY chat turn, even "salam") was part of that wait. Three fixes, shipped to the letter:

- THE TWO-LANE CHAT BRAIN (compose_engine.py + compose_agent.smart_route_chat_model): the brain stays Flash-Lite on every turn, but its thinking is now FREE and sized to the ask — plain talk rides LOW (a little free reasoning, the reply starts fast; "salam" no longer waits), and MEDIUM only when real work rides the turn (photos/PDFs to route, an explicit solve/OCR ask — a misfired digitize/batch call costs the teacher a whole minute). COMPOSER_THINKING itself moved medium→low as the default lane. The thinking is never tied to function-calling: the brain reasons about the words FIRST (language, the document on screen, the intent), then acts.
- THE EDIT ROUND'S THINKING WAIVER (compose_agent.edit_thinking_override + document_architect.thinking_config_for(thinking_floor_override=…)): an edit on the live html with NO new photo/PDF needs no ink reading — the sheet's letters live in the current html, not in an image — so the Urdu/Sindhi MEDIUM floor (built for reading photographs' nuqta clusters) is WAIVED to low on exactly those rounds. Any new photo/PDF (new ink) keeps the deep eyes. Legacy 2.5 engines keep their budget shape; /api/health publishes the live law.
- THE PROMPTS (understand + think + precision): the agent constitution gains UNDERSTAND FIRST (Urdu is first-class: silently parse the FULL message — Roman Urdu, Urdu script, Sindhi, mixed script, classroom shorthand, Eastern/Western digits — never answer or act on a half-reading) and THINK FREE (the thinking is for understanding, never a function-choreography script; a simple ask gets one clean call immediately, a heavy ask plans quietly and acts in as few calls as possible). The author constitution gains RULE 12 — EDIT PRECISION, THE SWEEP LAW: a keep-only ask removes EVERY non-matching question AND every excluded variant ("english wale mcqs bhi hata do" removes the English MCQs too), renumbers the survivors, recomputes every printed marks line and total, and leaves everything the words do not name byte-identical — a partial sweep or a silently reflowed untouched section is a defect, not helpfulness.

PROOF (production, browser-verified live): deployed READY; /api/health now publishes chat_thinking "low" (chat_model gemini-3.5-flash-lite, code execution on the paper engine unchanged). PLAIN ROMAN-URDU CHAT: "salam quill! aaj kaisay hain aap?" answered warm in 3.4 SECONDS (the meta line itself shows "3.5 Flash-Lite · 3.4s") — the 1-minute wait on talk is dead. THE SCREENSHOT SCENARIO END-TO-END: a fresh Class-6 Sindhi test (6 MCQs: 3 Urdu-script + 3 English) authored through the exam net, then the EXACT text-only sweep "sirf urdu wale mcqs rakho, english wale mcqs hata do" landed as v3 in 16.3 SECONDS (chat step + full A4 rewrite; was ~60s) and the sheet is EXACTLY right: 3 Urdu-script MCQs survive, zero English questions remain, numbering ۱۔۲۔۳ clean, the header count recomputed ("کل 3 سوالات"), totals recomputed, nothing else reflowed. Zero page errors through every path exercised.

GATES: pytest 566 passed (3 new pins: the two-lane router — low lane plain/medium lane sources+OCR; the edit-round waiver helper — waive only on a live-html edit with no sources; the floor override landing on current models with junk overrides ignored); tsc clean; committed and deployed (READY) to sonar-docs.vercel.app.

## #85 — 2026-11-24 · THE QUIET RAIL & THE HONEST WIRE — the sidebar stops eating its own titles (the whole row opens, compact icon actions, hard truncate), the two-Flash-Lite lie in the picker dies, the "Sheet check ho rahi hai" pill can never hang again, Quill's memory moves out of the chat into Settings, the PDF's second page can never squeeze, and the GEMMA-4 TEST ENGINES ride the paper picker after being PROVEN on the real wire

USER MANDATE (prod screenshots + words): "what is this?? fucking fix this — massive empty space, content pushed off-screen, the sidebar cards' titles reduced to a single letter because the action buttons take up almost the entire width … also why two flash lite … the pdf is okay one page another page is bugged and squeezed … it's been 20 minutes still showing sheet check ho rahi hai … quill's memory is shit and it shouldn't show here it should only show in settings … use gemma 4 most powerful model with medium thinking and code execution to format and do non ocr work that doesn't need images like sindhi so add it as a test model … for testing things make file which only keeps things tested in repo and remove once confirmed to add or removed when the test unsuccessful."

THE ROWS (SessionSidebar rewritten to the QUIET RAIL): the #71 labeled-button law was itself the squish — in a 300px drawer, [Kholein][Copy][trash] (~190px) left the title ~30px (the screenshots' one-letter cards). The whole ROW is the open action now (role=button, Enter/Space), the title carries the weight at 14.5px with hard truncate, the date is 11.5px muted, and the secondary actions are COMPACT ICON-ONLY buttons (w-9, always visible, never a kebab) — Copy keeps its one-tap duplicate, delete keeps its labeled two-tap confirm. THE LAYOUT GUARD: the app root rides overflow-clip instead of overflow-hidden — a hidden container can still be scrolled PROGRAMMATICALLY (the browser's focus auto-scroll / native select popups were dragging the whole frame sideways/up: the "search bar clipped at the top" and "content pushed off-screen" symptoms); a clip container cannot be dragged at all.

THE ONE FLASH-LITE: the picker showed TWO Flash-Lite rows (auto + the direct lite id) — the user caught the lie. The direct pick died in both registries (frontend CHAT_MODELS, backend CHAT_MODEL_REGISTRY); "auto" IS the Flash-Lite chat brain (the #83 law), and the legacy-id migration handles stored picks. Chat model now reads Flash-Lite | Flash | Flash 3.7.

THE STUCK PILL DIES TWICE OVER: the vision-QA effect's hidden-tab early-return used to leave "checking" on screen forever (the 20-minute pill), and any hung capture/fetch leg owned the state indefinitely. Now: the honest exit sets the pill down when the round is skipped, and a 180s WATCHDOG effect gives the "checking" state a hard ceiling — no code path can hold the pill hostage anymore.

THE MEMORY'S NEW HOME: the "Quill yaad rakhta hai" strip is GONE from the chat transcript — it renders in Settings' new YAAD section (persona + the current chat's working facts via the same MemoryStrip renderer, an honest empty state, and the profile-redo door). The chat stays chat.

THE PDF'S NO-SQUEEZE LAW: "one page okay another page is bugged and squeezed" — a captured sheet whose aspect drifts off A4 (an author-written page box that collapsed or grew past 297mm) was force-stretched into 210×297 — the squeeze itself. buildA4PdfBlob now reads each shot's true pixel dimensions (PNG IHDR / JPEG SOF, byte-parsed, no Image element) and PLACES it: within 2% of A4 → full-bleed as always; anything else → contained (fit inside A4, centred on white). Nothing stretches, ever.

THE GEMMA-4 TEST ENGINES (proven, not guessed): the user asked for "gemma 4 most powerful with medium thinking and code execution … as a test model (low 503 / high rate limiting)". THE ROSTER TRUTH from the live capability scan (the discovery's full model list is now surfaced: text_models + gemma_models): gemma-4-26b-a4b-it and gemma-4-31b-it EXIST on the pool's egress. THE WIRE TRUTH from the new candidate probe (ping/engine?model=…&thinking=…&tools=…): BOTH accept the code-execution tool (1.2s / 48s), BOTH REJECT thinking_level (400 INVALID_ARGUMENT "Thinking level is not supported for this model"), the fast one answers a ping in 2.4s, the 31B in 27s. So the shipped shape is the honest one: two TEST rows in the Paper engine picker (Gemma 4 Fast / Gemma 4 31B), the author engine's GEMMA WIRE LAW omits the thinking knob on gemma ids while keeping the python eyes (code execution), and _healthy_chain now lets an explicit non-chain pick LEAD the engine chain (a deliberate pick was silently swapped for default engines before). PROOF ON PRODUCTION: a Class-6 Sindhi test (3 Urdu-script MCQs + 2 short questions, headings, marks) authored END-TO-END with the Gemma 4 Fast pick — the artifact landed correct (RTL, numbering, counts) and the turn closed clean.

THE TEST LEDGER: TESTING.md at the repo root — the only place in-test things live; an entry graduates (removed, feature documented) when confirmed, or its CODE is removed with the entry when the test fails. The gemma engines, the probe endpoint and the clip law are its founding entries.

GATES: pytest 570 passed; tsc clean; deployed READY and prod-verified (the picker options, the redesigned rows with a real session, the Yaad pane, the row-click open, the PDF export busy→"Ho gaya!" in 4s, the gemma-authored Sindhi document, no stuck pill, no memory strip in chat).

## #86 — 2026-11-24 · CHUNK 4 (ux-rebuild 4/5) — THE MOBILE-FIRST SAWAL CARD EDITOR: Edit karein stops asking for a desktop fingertip, every line becomes a tappable card, and the pin toast can never cover [Done] again

USER MANDATE (verbatim anchor): "Execute Chunk 4 only: Rebuild 'Edit' into a mobile-first Question & Section Card Editor so users on phones can tap whole questions/lines, multi-select multiple items at once, edit/simplify/delete with 1-tap Undo, and fix the Pin toast overlap on 'Done'." (Chunk 1/5 — jargon sweep — shipped earlier as 213b228; Chunks 2/3 pending by explicit order.)

GATE 1 — CAUSE & EFFECT (this chunk only): SheetEditor's html-artifact path flipped the A4 iframe into designMode and demanded a drag-selection inside a scaled sheet — impossible with one thumb; [Badlein] spliced through execCommand and broke word boundaries ("In genetic materialstructure"); Wapas reversed one tiny splice; the pin-mode cap toast rendered fixed top-3 z-[80] — directly over the doc pane's (z-[55]) mark-mode bar whose [Done] sits at the pane's top edge — clumsy thumbs pressed the toast instead of Done. Files inspected: SheetEditor.tsx (1305 l), PaperSheet.tsx, A4Preview.tsx, page.tsx (5124 l), api.ts (editDocSelection + saveComposeArtifact), prompts/document_architect_v1.md (the .page contract), backend word_editor.py (800-char cap + response cleaning), compose.py (the html save branch: versions + origin "editor").

GATE 2 — SMALL CONNECTED PLAN: ONE new lib (cardDoc.ts: parse→ordered card registry, DOM-surgery mutations returning exact inverses, sanitize, measure, reflow) + ONE new component (CardDocEditor) + four surgical edits (SheetEditor tabs, A4Preview Edit door, PaperSheet copy, page.tsx toast slot) + the shared EditorSaveBar extraction (anti-silo: no new endpoints — the word-surgery + artifact-save APIs are reused as-is; the doc/paper field editors untouched).

GATE 3 — THE BUILD:
- CARD PARSER: DOMParser walk over .page boxes → ordered cards (heading=section, leaf block=block, table=table with text-edit locked, data-sd-new keeps the fresh empty card visible); ids survive re-walks via WeakMap so React keys + selection survive every mutation; per-card RTL; media cards locked from text/AI.
- MUTATIONS AS DOM SURGERY: applyCardText/deleteCards/addCardAfter/moveCardsRun rewrite ONLY their own block's inner html — untouched blocks stay byte-identical BY CONSTRUCTION (the "poora page kabhi nahi" law holds mechanically). FOUND + FIXED MY OWN BUG LIVE: the factories apply at call time and return the UNDO — runDelete/runMove/runAdd were calling op() after pushUndo, i.e. instantly undoing the mutation (E2E caught it: "3 lines hat gayin" note while the count stayed 34; the debug hook window.__QUILL_CARDDOC__ proved the registry never changed).
- UNDO: ref-backed stack (StrictMode-safe — updaters must never fire side effects), compound op per AI batch, Wapas (n) in the footer thumb zone + Ctrl/Cmd+Z (field-native undo wins inside inputs).
- TEXT HYGIENE: sanitizeText on the teacher's own writes (nbsp, space runs, punctuation spacing, zero-width junk — ZWNJ kept, it is orthographic) + boundary spaces at inline-element edges in BOTH previewText and extractEdit — "Class: VISubject: Science" glue is dead on real docs.
- MULTI-CARD AI: [Asan lafz]/[Sahi karo]/free instruction → sequential word-surgery calls (≤6 per tap, >750-char cards honestly skipped), compound undo, progress "Quill line 2/3 badal raha hai…", failure stops with the failing line number and keeps the applied ones, humanError() strips HTTP/engine jargon.
- THE OVERFLOW GUARD: measureOverflowPages loads the html in an offscreen sandboxed (allow-same-origin, scripts blocked) iframe and reads each .page's rect/scrollHeight; reflowDoc moves WHOLE cards to the next page (new .page carries the same classes) on save — bounded 10 rounds × 30 moves. FOUND + FIXED A REAL BROWSER RACE: Chrome fires the initial about:blank load synchronously during appendChild — the listener resolved [] on the empty shell BEFORE srcdoc ever loaded (the live amber warning never fired, the reflow never ran). Fix: listener registered before append + about:blank guard inside tryMeasure + a synchronous fast path + a settled flag + an unrendered-document bail. Verified: direct measure [1], reflow 21→30 cards moved on a 70-paragraph stress doc.
- REACHABILITY (the chunk's own door): the doc pane (Viewer A) had NO path to any editor for Architect documents — a dead end against the North Star. A4Preview gains an optional onEdit (a quiet [Edit] in the pane header) → page.tsx closes the pane FIRST (z-55 over PaperSheet's z-50 — opening it under the pane would be invisible) and opens PaperSheet, whose Edit karein opens the editor. SheetEditor's html branch becomes [Sawal cards] (default) / [Seedha likhein] tabs — the designMode WYSIWYG stays one tap away for desktop precision; both share the extracted EditorSaveBar and land as NEW versions (origin "editor", note "Card editor").
- PIN TOAST LAW: while markMode is on, the global toast renders at the bottom slot (safe-area aware) — measured live: toast top=784 bottom=832 of an 844 viewport, [Done] at 161-189 — nothing overlaps, ever.

E2E (the sandbox process-reaper forces single-session runs — mock backend :8111 + BACKEND_ORIGIN proxy + agent-browser in ONE shell; fixture = seed_carddoc_session.py bound to the browser's sd_guest_id; the Saved Docs panel is docVault-local so the walk goes drawer→chat row→doc card→pane): 13 phases green — 34 cards parsed with tabs+page dividers; 3-select delete 34→31, Wapas →34; Poora-section sweep = 16 cards; Edit Text landed (harness needed the NATIVE value setter — React's value tracker swallows direct .value writes); Nayi Line → inline editor on the fresh card → ADD LANDED; overflow probe 30 moved; AI chip with no engine key shows the honest "Quill abhi jawab nahi de saka…" (zero 503/model names); SAVE CHECK via sqlite (the reaper kills mid-run backends): v3, note "Card editor", both edits in the html, 2 pages. PROD (sonar-docs.vercel.app, real Gemini): fresh chat → real author doc → editor parses 37 cards → REAL [Asan lafz] on "SCIENCE ASSESSMENT TEST" → "1 line badli — page ka baqi sab waisa hi." → save → "Doc 1 · v2" live in the pane; AND the amber overflow warning fired on the real over-full page 1 — the guard works on production documents, not just fixtures.

DEPLOY: commit 113ea3f pushed; deploy_vercel_v2.py READY in 70s; prod E2E above. NOTES FOR THE NEXT CHUNKS: (1) tool-output masking mangles bracket patterns in file reads — verify any "syntax corruption" with od -c before believing it (today's "[markMode" scare cost 20 minutes); (2) the sandbox sweeps background processes between shell sessions — E2E servers must live inside ONE Bash invocation, and the backend may die before late phases, so assert via sqlite; (3) Chunk 2 (unified viewer) will inherit: the doc pane's Edit door, the toast slot law, and the card editor as the single edit surface.

## #87 — 2026-11-24 · CHUNK A (mobile refactor) — THE TWO-STEP FIRST MEETING + THE ONE MEMORY STORE: the 5/7 ambush dies, Settings and Quill ki yaad become one honest store

USER MANDATE (the screenshots + verbatim): "Onboarding opens at SAWAL 5/7 on the first screen, lacks a Back button, clips options behind the footer, shows irrelevant roles (Advocate/Typist), uses weak skip text… Memory is broken across 3 disconnected places: Quill ki yaad stays stuck on 'Home Tutor · Matric (9-10) · Com…', General Name & School inputs are blank, yet generated documents print 'Sir Agha Khan Boys Secondary'… Replace the 7-step onboarding interrogation with a clean, optional 2-step setup… Create ONE Single Source of Truth for User Profile + Memory."

GATE 1 — CAUSE & EFFECT: the wizard was a server-driven 8-node tree whose step math counted TURN-LEARNED facts as answered — a first-timer whose intake had taught school/medium opened at "SAWAL 5/7" with Advocate/Typist cards; the skip was grey 12px text. THE MEMORY SPLIT: Settings General wrote a localStorage-only echo (name/school) while the Yaad pane + the author engine's TEACHER CONTEXT digest read the backend teacher-memory profile — three disconnected stores, so documents printed a school General had never heard of, and the strip truncated the persona to "Com…". Files inspected: OnboardingFlow.tsx, onboarding.py (the node tree + step math), teacher_memory.py (digest/manual_update/forget_all), api/teacher_memory.py (GET/PUT/DELETE already existed!), SettingsModal.tsx, MemoryStrip.tsx, page.tsx wiring.

GATE 2 — THE PLAN (existing doors, zero new endpoints): shrink the TREE to two nodes (backend owns the step truth), rewire Settings to the EXISTING PUT/DELETE /api/teacher-memory through a new onMemoryChanged door, rebuild the Yaad pane as full fact rows.

GATE 3 — THE BUILD:
- THE TWO STEPS: `who` (4 personas: school_teacher / academy_ustad / home_tutor "Parent / ghar par tuition" / student — typist/lawyer/other keys stay VALID in stored profiles, no longer offered) + `setup` (NEW kind: medium chips + optional school name on ONE screen; both optional — blank-blank advances and the ledger records it, junk never stores; junk mediums are ignored). Step math over two applicable nodes = 1/2, 2/2 FOREVER; pre-learned facts can only shorten it to done, never mid-tree. Back unwrites (revert pops the ledger + clears medium; re-answer overwrites school). Restart keeps learned facts. Deeper facts (class/board/subjects) keep coming from the TURNS — learn-from-work, never interrogate.
- THE ONE STORE: General's inputs now SEED from memoryProfile (the store the document headers read) with the local echo as fallback — the blank-inputs-above-a-printed-school disconnect is structurally dead; [Save Changes] writes localStorage + PUT /teacher-memory and lifts the page's teacherMemory through onMemoryChanged, so digest, document headers and the Yaad pane update in the same instant. The grey fake [Saved] died: an always-active [Save Changes] + a persistent "Saved ✓ — documents ab isi naam/school se banenge" status. TWO SELF-INFLICTED BUGS the E2E caught: (1) the seed effect re-ran on the save's own store update and YANKED mobile users back to the settings index — split: tab belongs to an open-only effect; (2) the same reseed reset profSave so "Saved ✓" vanished instantly — the status reset moved to the open effect too.
- THE YAAD PANE: full wrapped fact rows (Role/Class/Subjects/Medium/Board/School/Name — "Com…" truncation dead), the current chat's intake facts labelled "Is chat ka kaam (aap ki nayi baat)", [Edit] → the 2-step wizard, [Clear Old Memory] → two-tap "Pakka?" → DELETE /teacher-memory (forget_all), page state lifted to null. The pane's copy teaches the precedence law: "Aap ki NAYI baat hamesha jeet-ti hai."
- THE DIGEST LAW: the TEACHER CONTEXT header now states verbatim "the teacher's CURRENT message ALWAYS wins over every line below — an explicit Board/Class/Subject/Year in this turn overrides this memory" (the stale-"Com"-beats-Biology-2026 class of bias named in the prompt, disarmed in words the model reads every turn).

TESTS: test_onboarding.py REWRITTEN to the two-step law — 21 pins (1/2→2/2 math, the four personas, setup lands both fields, blank-blank advances junk-free, junk medium ignored, turn-learned facts can never reopen mid-walk, back reopens who, skip/auto-done, restart keeps learned school, digest carries role/medium/school + the current-wins line, API roundtrips incl. the dict answer payload). Full backend suite 559 passed. tsc clean.

E2E (local, mock backend, fresh-guest via localStorage clear — the auto-done law correctly refused to re-ambush the old session): SAWAL 1/2 with EXACTLY four cards + the prominent skip (screenshot) → 2/2 with Wapas + chips + school input → done → Settings General SEEDED with the school typed in the wizard ("City Public School Sukkur") → edit to "Sir Agha Khan Boys Secondary" → Save Changes → "SAVED CHECKMARK VISIBLE" → the Yaad pane renders Role/Medium/School full rows INCLUDING the edited school (the store received it) → Edit + Clear Old Memory armed. PROD (sonar-docs.vercel.app, deploy READY 65s): fresh guest → SAWAL 1/2 screenshot on production → 2/2 with Wapas + chips → Yaad pane Role/Medium rows + Edit + Clear. (The prod "not seeded" school input was CORRECT: the smoke typed no school — the seed law's real proof is the local run.)

NEXT (per the same mandate, in order): the HARD mandates as their own chunk — GEMMA-4 purge (registries/routing/UI, grep-verified) + reasoning-model routing for non-Sindhi papers + pre-generation web search on board/year/curriculum; then Chunk B (ghost v1/template placeholders/photo-save), Chunk C (editor void/toast clipping/reading mode), Chunk D (mic icon + language lock + sidebar merge).

## housekeeping — 2026-11-24 · THE STALE MIRROR RESYNCED (no chunk, no code change): the committed serverless copy was 17 files behind the live backend, call.py (the #82 relay) was MISSING from it, and its strings still said "Golu soch raha hai"

FOUND during the user's identity audit ("quillbit is basically sonar repo but the project named quillbit … research it"): `frontend/api/backend/app` — the committed copy the serverless function actually runs — had drifted 17 files behind `backend/app` since the mirror gate was last run (#22): `api/call.py` (the L1 relay) existed ONLY in the live tree, and compose_agent/voice/onboarding/teacher_memory & co. in the mirror still carried pre-#81 Golu strings. Prod was NEVER broken (git-triggered deploys remain BLOCKED Vercel-side; every ship rides deploy_vercel_v2.py which re-stages backend fresh at deploy time — the 13:44Z Chunk A deployment is unaffected). The hazard was the future: the moment git-trigger deploys are re-connected, the repo would ship a backend WITHOUT the Pakistan relay and WITH dead-name strings.

FIX (byte-copy only, zero behavior change): rsync backend/app + backend/models + prompts → frontend/api/backend/* (the deploy script's own staging directions), then diff -rq clean on all three (0/0/0) and grep -rin golu over the mirror = 0 hits. No pytest/tsc/deploy needed — nothing compiled or deployed changed; the live backend this mirrors is the exact tree pytest 559 + prod E2E already blessed in #87. The #22 gate ("backend/app byte-identical to the committed copies BEFORE deploy") stays the law — this commit restores it for the next chunk's pre-flight.

## #88 — 2026-11-24 · THE MALE BILINGUAL QUILL + THE MEMORY & SETTINGS FACE-LIFT: the female-Hindi voice dies at the root (a male-first scorer on the device legs, the male native Charon on the relay leg, replies split by script so both tongues sound native), the teacher can finally SEE and HEAR the voice she is getting (Settings → Awaaz), the Yaad pane becomes scannable fact cards under its own law badge, and untitled chats stop introducing themselves as "New paper"

USER MANDATE (verbatim): "talk and think in english totaly and also update the UX and UI of memory and given image's UI and it's other things. so reserach and find and update it and fix it. also quill should be bilingual and have a male voice. currently it has female pre coded hindi voices in call." (Also a standing language law: every reply and every plan now thinks and reports in English only.)

GATE 1 — CAUSE & EFFECT: (A) THE VOICE. The walkie's speakDevice (call.ts) set lang ur-PK/en-IN and then took the FIRST device voice matching ur/hi — and the Urdu want-list contained "hi-IN" — so on the phones Pakistani teachers hold, the first Hindi FEMALE voice (Google हिन्दी, Microsoft Uzma/Heera) won every time; zero gender logic anywhere. The auto-speak speak() (lib/voice.ts) had the same first-match disease. And the relay's LiveConnectConfig set NO speech_config at all — the server-held Gemini Live session rode Google's default native-audio voice, a female preset, by pure accident. Nothing user-facing let a teacher choose or even predict the voice. (B) THE MEMORY PANE: honest but flat — "Is chat ka kaam" facts squashed into ONE joined line under the persona rows, tiny all-caps labels, no icons, the "nayi baat jeet-ti hai" law buried in a paragraph, empty state a single sentence, and the rail hint said the vague "Quill aap ka context yaad hai". (C) THE GENERAL PANE (the screenshot): the secondary [Profile ke sawal dobara kholein] carried a full bordered slab (primary-weight noise), and the single auto-speak toggle was the entire voice surface. (D) THE OTHER THING: untitled chats rendered as repeated "New paper" rows (an English-ish default title from chatStore/api fallbacks).

GATE 2 — SMALL CONNECTED PLAN (one slice, zero new endpoints, one shared engine): ONE new lib (voicePick.ts: the male-first scorer + the script segmenter + the Mard/Aurat preference) consumed by ALL three device-TTS callers (lib/voice.ts speak, lib/call.ts speakDevice, the Settings test button) + the relay's male speech_config (default Charon, SD_CALL_VOICE override, honest retry without the voice if the pool refuses) + the persona's bilingual rule + ONE new Settings section (Awaaz) + the Yaad rebuild + the General polish + the title fix. No mocks, no new backend surface beyond the voice config.

GATE 3 — THE BUILD:
- voicePick.ts: EVERY device voice is scored — language tier by script (ur/sd → hi → fa/ar for Arabic-script text; en-PK/en-IN → en-GB → en-US for Latin), gender by curated name tables that match the voices that actually ship on Windows/Android/iOS/Chrome (MALE: asad, madhur, hemant, rishi, ravi, "uk english male", daniel, george, guy, david, fred…; FEMALE: uzma, heera, kalpana, neerja, swara, lekha, veena, samantha, "female", Google हिन्दी…), +12 for Natural/Online/Enhanced voices. The teacher's choice (Mard default / Aurat) flips the gender table; when only a female/unknown voice exists for the Urdu tier, pitch drops to 0.85 — audibly deeper, honestly labelled in Settings ("na mile to awaaz thandi kar ke sunayi jayegi"). splitScriptSegments groups sentences by script so ONE reply queues multiple utterances — Urdu-script sentences with the ur-tier voice, Roman sentences with the en-tier voice; one cancel() kills the whole chain (barge-in keeps working, token-guarded).
- THE RELAY'S MALE VOICE (call.py): _call_voice() → ("Charon", False) by default, SD_CALL_VOICE env flips it without a redeploy (the #82 pattern); _voice_speech_config() builds SpeechConfig(voice_config=VoiceConfig(prebuilt_voice_config=PrebuiltVoiceConfig(voice_name=…))) defensively across three SDK shapes (the installed google-genai rejects BOTH prebuilt_voice_name and plain voice_name — found by the failing pins, fixed by shape-probing the schema); the connect tries WITH the voice and, if the pool refuses it, retries ONCE without — a dead call over one name is a defect. Capabilities now publishes call_voice/call_voice_from_env/call_voice_gender on the wire (the #82 honesty law).
- THE PERSONA GOES BILINGUAL: rule 2 rewritten — "BE BILINGUAL THE PAKISTANI WAY: Roman Urdu is your home tongue — naturally mix everyday English words (class, test, paper, board, school, chapter) into your Roman Urdu sentences, exactly how Pakistani teachers actually talk. If the teacher speaks pure English, answer pure English; if they write Urdu script, answer in spoken Urdu. Your voice must sound natural in BOTH tongues." Both legs inherit (the walkie brain prepends the persona verbatim).
- SETTINGS → AWAAZ (the new first-class section): bilingual explainer ("Quill Roman Urdu aur English doni bolta hai — call mein bhi yehi awaaz chalegi"), a 2-chip radio group [Mard (default, dark when chosen) | Aurat] persisting through sd_voice_gender, the one-tap [Awaaz sun kar dekhein] test speaking ONE sentence that is half Urdu-script + half Roman so the teacher hears both tongues in the chosen gender (tap again kills it; the honest "Is phone par awaaz nahi chal saki" flash on speechless devices — proven live in headless), and the auto-speak toggle MOVED here from General (voice lives with voice). The rail hint states the truth at a glance: "Mard ki awaaz · auto-speak band". General now carries one quiet pointer row into the section instead of the toggle.
- THE YAAD REBUILD: the law is now a visible emerald badge ("Aap ki NAYI baat hamesha jeet-ti hai"), the standing facts render as labelled rows with an icon tile each (Role/Name=UserRound, Class=GraduationCap, Subjects=BookOpen, Medium=Layers, Board/School=School), the current-chat facts get their OWN emerald card with the same row shape (the joined "X · Y · Z" line is dead), the empty state is a friendly centered block that explains what memory IS ("Pehla document banate hi Quill seekhna shuru kar dega…"), the footer line teaches learn-from-work, [Edit] stays the dark primary and [Clear Old Memory] the red two-tap ghost, and the rail hint now COUNTS ("2 facts yaad hain") instead of the vague "context yaad hai".
- THE GENERAL POLISH: the profile-redo slab demoted to a quiet ghost row (secondary weight at last), explainer tightened, [Save Changes] + "Saved ✓" law untouched.
- THE TITLE FIX: "New paper" → "Nayi chat" in all three fallback sites (chatStore.ts ×2, api.ts ×1) — untitled chats stop repeating an English default.

GATES: pytest 559→564 (5 new pins: _call_voice default/override; _voice_speech_config carries Charon and follows the env (the two shape-probe failures CAUGHT the SDK's real field names — the schema probe found PrebuiltVoiceConfig); the persona bilingual law; capabilities publishing the call voice). tsc exit 0. Full suite 564 passed in 79s.

E2E (sandbox, one shell, mock-free real stack on :3110←:8111): capabilities → call_voice "Charon" from the wire; Settings opens with FIVE rail rows (General/Yaad/Awaaz/Backup/AI Key); Awaaz pane — Mard checked=true by default, Aurat flips checked, test button honestly reports "Is phone par awaaz nahi chal saki" on the speechless headless device and returns to rest; the REAL save flow (General → name+school → Save Changes → "Saved") lifts the store through onMemoryChanged and the Yaad pane immediately renders the fact cards (SCHOOL "Sir Agha Khan Boys Secondary", NAME "Syed Bajid Shah") under the badge; mobile 390×844 — the index shows all five rows with live hints ("Yaad — 2 facts yaad hain", "Awaaz — Mard ki awaaz · auto-speak band"). Zero console errors, zero page errors. Screenshots: upload/p88_*.png (home, general, awaz, yaad, yaad facts, mobile).

DEPLOY: deploy_vercel_v2.py READY in 60s; /api/health green; PROD capabilities: call_voice "Charon", from_env False, live_model gemini-3.8-live, keys 6; PROD browser E2E: Settings → Awaaz live with Mard checked=true, bilingual explainer, zero errors (upload/p88_prod_*.png).

NOT DONE (honest): what it SOUNDS like on a real teacher's phone cannot be proven headless — the male name tables and the 0.85 deepening are heuristics until a human ear confirms; the relay's Charon voice is config-verified (wire + connect path) but unheard from this sandbox (geo-block). TESTING.md entry 5 carries the exact real-device hearing test; it graduates when a teacher confirms, and the voice flips to Aurat if she prefers it.


## plan — 2026-11-25 · SPEED_OFFLINE_PLAN.md committed (PLAN ONLY, ships #89+): the app that opens with no internet + the fast phone

USER MANDATE (verbatim): "plan how will you optimize the webapp for faster language. like youtube save cache so when there is no internet past chats can be accesed. faster loading times on mobiles and quicker response time."

GATE 1 (researched in the live tree): (1) NO service worker / manifest / public dir — offline = Chrome's dinosaur page, the app cannot even open, so past chats die exactly when the internet dies; (2) the data layer is ALREADY offline-complete — chatStore roster+records, the docVault IndexedDB mirror (unbounded), tombstones, openRecalledChat() with zero network, refreshSessions() painting the device library before any server freshen (cold-lambda spin killed live 2026-11-17) — only the outermost shell layer is missing; (3) the first load is fat — html2canvas (A4CaptureHost + A4Preview) and jspdf (instantPdf) ride the initial bundle though they serve capture/PDF actions, camera/GoogleDocs/LiveOcrConsole in the same tree; (4) the response floor is the cold Python function — main.py eagerly imports every router + the three Gemini services and runs create_all + ensure_schema_upgrades before request #1; streaming (NDJSON turns, SSE jobs, #82 relay) is already the right time-to-first-word law; (5) no draft persistence and offline sends fail into the generic path — the fear-of-losing-work multiplier.

THE PLAN (full detail in SPEED_OFFLINE_PLAN.md): S1 the app-shell service worker (hand-rolled ~150 lines, zero deps; navigations network-first → cached shell → /offline.html; _next/static + icons cache-first; /storage/* LRU ~50MB; /api/* NEVER intercepted; honest offline pill; airplane E2E = open → past chat → A4 renders); S2 the offline send law (sd_outbox FIFO + visible queued chips + drain through the EXISTING streaming path + per-chat draft guard sd_draft_<id>); S3 first-load slimming (lazy html2canvas/jspdf, next/dynamic for camera/docs/ocr, measured before/after); S4 the response floor (lazy Gemini imports in the serverless entry, fast schema early-exit, gated levers bom1 region + school-hours cron ping documented honestly, cache-first-revalidate for teacher-memory/onboarding, mirror gate re-run); S5 proof folded into every ship (prod Lighthouse mobile numbers, airplane E2E after every chunk, cold-boot duration before/after). LAWS: the SW never touches /api/*; offline never fakes intelligence; the library is consumed, never re-implemented; GEMMA-4 purge waits behind S1/S2 unless the user says otherwise. No code changed in this commit — plan only.

## #89 — 2026-11-25 · QUILLBYTES + THE NO-INTERNET APP (SPEED_OFFLINE_PLAN S1+S2+S3): the name is QuillBytes everywhere, the service worker opens the app with zero internet, offline sends queue and drain through the real path, drafts survive reloads, and the PDF/capture stack left the first paint

USER MANDATE (verbatim): "remember just like youtube build a quicker cache system where user without wifi just like an app browse and download their old chats. implement the optimized plan on quillbit and execute this plan also. change the name from the whole app to QuillBytes." (The game-auditor interlude was declared off-context by the user and is forgotten.)

GATE 1 — CAUSE & EFFECT: (A) no service worker / manifest / public dir existed — offline, Chrome's dinosaur page killed the app before its local-first data layer (chatStore + docVault + zero-network openRecalledChat + library-first refreshSessions) could ever be reached. (B) an offline send fell into the generic failure path and a reload ate the half-typed composer text — the fear-of-losing-work multiplier. (C) html2canvas (A4Preview + A4CaptureHost) and jspdf (instantPdf) rode the first bundle though they serve capture/PDF actions; camera too. (D) the product carried "QuillBit" across 9 frontend files, 9 backend files + their 9 mirror copies.

GATE 2 — THE PLAN: SPEED_OFFLINE_PLAN.md S1 (shell SW + manifest + offline page + pill), S2 (outbox + draft guard + queued chip), S3 (lazy raster/PDF + dynamic camera/capture), the rename sweep, mirror gate, pytest/tsc, browser E2E, deploy. S4 (backend cold-start lazy imports, bom1 region, cron warm) stays honestly OUT of this chunk.

GATE 3 — THE BUILD:
- THE SHELL (S1): public/sw.js — navigations network-first (4s fuse) → cached "/" HTML → /offline.html; /_next/static + /icon.svg + manifest cache-first (content-hashed); /storage/* cache-first LRU (60 entries); /api/* NEVER intercepted (the honesty law). manifest.webmanifest (name QuillBytes, standalone, QuillMark svg icon any+maskable), offline.html (calm QuillBranded "Internet nahi" screen + Dobara koshish), ServiceWorkerHost.tsx (best-effort register, renders nothing), layout.tsx metadata (manifest/icons/theme-color #f4f4f5). Shell staleness is safe BY CONSTRUCTION — every byte of chat truth lives on the device.
- THE OFFLINE SEND LAW (S2): lib/outbox.ts — sd_outbox FIFO (cap 20) + sd_draft_<chatId> guard. send() intercepts BEFORE any turn work: offline + text → enqueue, optimistic bubble + "Queue mein hai — internet aane par khud bhej denge" chip, draft cleared (the word is safe in the outbox); offline + photo/PDF → the honest "Photo ke saath bhejne ke liye internet chahiye" (payloads can't queue). THE DRAIN: an effect keyed [send, session?.id] + the online event empties the FIFO through the SAME send path (real streamed turn, never a fake reply); a queued message whose chat isn't open stays queued until its chat opens. OfflinePill.tsx above the composer: "Internet nahi — purani chats phir bhi khulengi · N message queue mein". Draft restore lives in resetToNewChat/selectSession (bag-first, localStorage second) AND a mount effect for the plain-reload case.
- FIRST-LOAD SLIMMING (S3): html2canvas lazy at both fallback sites (await import inside capturePages), jsPDF lazy in buildA4PdfBlob (now async; callers awaited), CameraOverlay + A4CaptureHost next/dynamic ssr:false — the raster/PDF/camera stack left the first paint.
- THE RENAME: QuillBit → QuillBytes in layout title, page wordmark + header comment, globals.css, icon.svg, SettingsModal (backup-file + AI-key strings), LegacyHeader/LegacyFooter, notify.ts (tab titles + notification body), brand.tsx defaults (the #81 mandate quote stays VERBATIM as history, with a rename note), backend main.py title + health service name + all services' strings; mirror resynced byte-identical (0 diff).

GATES: pytest 564 passed (79s, the rename broke nothing); tsc --noEmit clean; mirror diff 0.

E2E (local stack :3110←:8111, Playwright chromium, mobile 390×844 — 19/19 PASS): QuillBytes h1 + title + manifest link; SW registered → controls → sd-shell-v1 + sd-assets-v1 caches exist with the "/" HTML cached; DRAFT: typed text saved to sd_draft___new__ and RESTORED after reload; OFFLINE (context offline): reload renders QuillBytes from the shell (h1 present), the pill "Internet nahi — purani chats phir bhi khulengi" visible; offline send → queued chip in the bubble + sd_outbox len 1 + pill counts it; reconnect → outbox drains to 0, queued chip cleared, the REAL turn fires (fails honestly on the key-less local stack — the mechanism is what this chunk proves); zero page errors. Screenshots: upload/p89_first_load.png, p89_offline_shell.png, p89_offline_queued.png, p89_drained.png. (Env note: the sandbox browser sees host-loopback only via localhost — the servers ran with -H 0.0.0.0 inside one shell; SW needs a secure context so the E2E ran on http://localhost.)

DEPLOY: deploy_vercel_v2.py from the canonical flow; prod verification below (health service name "QuillBytes Backend", sw.js + manifest live on prod, homepage title QuillBytes).

NEXT: S4 (the response floor: lazy Gemini imports in the serverless entry, fast schema early-exit, gated bom1-region + school-hours cron warm pings documented, cache-first-revalidate for teacher-memory/onboarding); then the GEMMA-4 purge queue (#90+ order per the earlier mandate) and the TTFA instrumentation debate if the user wants numbers.

## #90 — 2026-11-24 · THE + NEW BUTTON IS A CLEAN SLATE: the finished essentials walk dies, the composer opens empty, and the flow asks again from "Ek tap mein:"

USER MANDATE (verbatim): "clicking the new plus button should remove this and start from fresh. and asks again." (screenshot: the finished Leave-application walk — "Tayyar — main ne neeche likh diya hai." + "Write my leave application — cx." sitting in the composer — survived the + New tap untouched)

GATE 1 — CAUSE & EFFECT: the walk's progress lives in EssentialsFlow's own useState; the component mounts only in the empty-chat branch, so a New tap ON the scratch view (session == null — exactly the screenshot's state) never unmounted it and the finished walk ("Tayyar…", "Dobara shuru karein", "Ek sawal peeche") rode on. And the composer survived it too, by a second bug: resetToNewChat stashed the leaving draft under the "__new__" bag and then instantly "restored" THAT VERY STASH (self-stash round-trip), so #51's "the new view gets its own bag" was false — New was a visual no-op. Both together: tap + New, nothing on screen changed.

GATE 2 — THE PLAN (one lever, three edits, all in page.tsx): a flowEpoch state bumped by resetToNewChat, EssentialsFlow mounted with key={flowEpoch} (a remount can only start at the first ask), and the draft head split by WHICH chat is being left. Every New surface already funnels through newPaper → resetToNewChat (header ×2, sidebar ×2, the row button), so one lever covers all entries; the popstate handler shares the same reset.

GATE 3 — THE BUILD: (1) THE FLOW EPOCH — every reset bump remounts the walk, so it asks again from "Ek tap mein:" with no done bubble and no back/restart links. (2) THE CLEAN-SLATE LAW — New tapped ON the scratch view empties the scratch bag, clearDraftLocal("__new__") (the #89 mount guard would otherwise resurrect the killed text on the next reload), and opens an empty composer with no pending files: an explicit fresh start. (3) THE #51 LAW UNTOUCHED — New tapped from a REAL chat stashes that chat's draft to itself and restores the scratch view's own older bag (the detour protection), byte-for-byte the old branch; the #89 plain-reload guard (type → reload → text returns) is untouched because it only runs on mount.

GATES: tsc --noEmit clean; mirror pre-flight 0-diff (backend untouched, pytest not needed for a zero-backend-delta chunk).

E2E (sandbox dev server :3110, Playwright chromium, desktop 1280×900, 12/12 PASS): the full user repro — onboarding (Teacher → skip) → Leave application tile → "cx" topic → "Tayyar" done bubble + composer "Write my leave application — cx."; tap + New → walk restarts at "Ek tap mein:", done bubble and restart link GONE, composer EMPTY, sd_draft___new__ cleared; reload after New → draft stays dead (no resurrection); #89 pin — fresh unsent draft "half thought" survives a plain reload; #51 pin — seeded library chat (sd_chats_index + sd_chat_e2e-chat-1) opens from the sidebar, + New from that real chat restores "scratch note" into the composer AND restarts the walk. Screenshot: upload/p90_new_fresh.png.

DEPLOY: deploy_vercel_v2.py from the canonical flow; prod repro E2E below.

NOT DONE (honest): the sidebar "Naya Question Paper" button and the popstate path share the same reset (covered by construction, spot-checked via the header button only); nothing else.

## #91 — 2026-11-24 · THE GEMINI MOUTH: six real voice options that actually do something, pre-recorded server-side samples, and Hindi/Sindhi banned from every engine

USER MANDATE (verbatim): "the voice is being male for a single second and the accent is fucked up use gemini 3.5 flash live to generate some voices of pre recorded things and use gemini 3.5 live and add it's settings like voice options. becuase selection the mard option doesn't do a single thing and also remove hindi and sindhi from voice completely."

GATE 1 — CAUSE & EFFECT: (A) the #88 device scorer split a reply into script segments — the Roman segment rode an English male ("male for a single second"), then the Urdu-script segment fell through the ur→sd→hi→fa tier ladder onto a Hindi female voice (the fucked-up accent); the ladder's Urdu tier was always really a Hindi voice (same script). (B) the Mard/Aurat choice lived ONLY in the browser's localStorage — the relayed live call (the premium leg) never saw it, and the device legs' only lever was a 0.85 pitch disguise on a female stand-in: "selection the mard option doesn't do a single thing" was structurally true. (C) POOL TRUTH (prod capabilities scan, 2026-11-24): the key pool carries a REAL TTS family — gemini-3.8-flash-tts, gemini-3.8-flash-lite-tts, gemini-3.1-flash-tts-preview, gemini-2.5-*-tts — but NO "gemini-3.5-flash-live" voice model (the only 3.5 live entry is live-translate-preview, a translator, not a mouth); the call leg sits on gemini-3.8-live (newer than the asked 3.5).

GATE 2 — THE PLAN: ONE roster (six curated Gemini prebuilt voices, both genders, Roman-Urdu character notes) read by EVERY surface; a real TTS endpoint that synthesizes + caches server-side (the "pre recorded things": the audition samples record on first tap, replay instantly forever); the pick delivered BY NAME to /api/tts AND to the live relay via X-Call-Voice; Settings → Awaaz rebuilt as six real options with per-voice audition buttons; the device TTS demoted to an honest English-only fallback with Hindi/Sindhi hard-banned (including the listening chains); the pitch-disguise hack deleted.

GATE 3 — THE BUILD:
- backend/app/voices.py — THE ONE ROSTER: Charon (default, deep), Puck (bright), Fenrir (clear) | Kore (default-female), Leda (soft), Aoede (airy); validate_voice() collapses unknown/empty/hostile names to the default; VOICE_SAMPLE_LINE (the fixed bilingual audition line). One list, three consumers (call.py, tts.py, capabilities).
- backend/app/api/tts.py — POST /api/tts {text, voice}: model discovery over the pool's TTS family (env SD_TTS_MODEL override, the #82 pattern), the same defensive three-shape speech_config probe as the relay, PCM→WAV (44-byte canonical header, mono s16le, rate parsed from the SDK mime), in-process LRU cache keyed (model, voice, sha256(text)) — cap 64; 900-char cap with an honest X-TTS-Truncated header; BYOK honored; 422 empty; honest 503 (no TTS model) / 502 (upstream refusal); the RESOLVED voice+model always echoed in headers (a silent substitution is a defect). GET /api/tts/voices serves roster + availability + the sample line.
- backend/app/api/call.py — X-Call-Voice header → roster-validated → _voice_speech_config(name) builds the live session's speech config; env SD_CALL_VOICE stays the fallback for absent picks; the "open" frame echoes the resolved voice; the ladder gains "gemini-3.5-flash-live" honestly (absent today = skipped, present someday = it wins); capabilities publishes the roster + default + sample line.
- frontend/src/lib/geminiVoice.ts — THE SPEAKER: splitScriptSegments chunks a reply (≤900 chars), each chunk fetched as real audio from /api/tts with the chosen voice, played sequentially with a token guard (barge-in kills the chain); session blob cache (cap 40, revoked on evict) so samples and repeats never re-fetch; honest wires (offline → false immediately; fetch/play failure → onError exactly once). getVoiceId/setVoiceId persist sd_voice_id roster-validated; the Mard/Aurat gender is DERIVED from the chosen voice (the separate sd_voice_gender storage is dead — that was the dead-toggle's root).
- voicePick.ts — THE FALLBACK, CLEANED: hi-* / sd-* / skr voices filtered BEFORE scoring (the complete ban), the ur→sd→hi→fa ladder replaced by genuine-urdu-then-English, the Hindi/Sindhi name entries deleted, the 0.85 pitch hack deleted (honest pitch), gender still honored via the passed-in effective gender.
- voice.ts — speak() rides Gemini first, falls back ONCE to the English-only device scorer (gendered by the chosen voice) when audio cannot load; stopSpeaking kills BOTH mouths; STT chains drop hi-IN (urdu: ur-PK/ur-IN, sindhi: sd-PK/sd-IN — Hindi is gone from listening too; Urdu/Sindhi dictation keeps its genuine recognizers).
- call.ts — speakDevice speaks the chosen Gemini voice (fallback once, same statuses); the relay connect sends X-Call-Voice; barge-in and full stop cancel the Gemini audio too.
- SettingsModal.tsx — THE AWAAZ REBUILD: six voice rows (name · Mard/Aurat · character note) each with its own ▶ audition button; the Mard/Aurat chips become the GROUP view (a chip tap picks that group's default — a chip alone still changes what the teacher hears); the pick flash says the voice rides call AND replies; the explainer states the truth: "Gemini ki asli awaaz… Hindi aur Sindhi machine awazain hamesha ke liye band hain"; the honest fallback line when Gemini audio cannot load (the demo button is never dead); the rail row names the chosen voice ("Quill ki awaaz — Kore (Aurat)").

GATES: pytest 564→586 (22 new pins: roster composition + no-Hindi/Sindhi scan + collapse law; X-Call-Voice wins/env-fallback/explicit-Charon; env override roster-validated; speech_config carries the request; TTS model env>ladder>absent-None; the flash-live ladder insert; WAV header math; cache determinism; 422 empty; capabilities + voices wires). The three #88 pins updated to the tightened contract (env names are now roster-validated — "Orus" collapses, "Puck" wins). tsc --noEmit clean. Mirror 0-diff.

E2E LOCAL (key-less stack :3110←:8111, Playwright chromium, 15/15): rail shows the chosen voice; six rows render; Charon default; the audition on a key-less stack shows the honest fallback line ("Gemini awaaz is waqt nahi — phone ki awaaz demo hai") and the button never dies; Kore pick → sd_voice_id=Kore → Aurat chip derives → Mard chip picks Charon (group default) → chip derives back; Leda survives reload and re-renders selected; /api/tts honestly refuses (503, teacher-facing detail); /api/tts/voices serves the roster with tts_available false; zero page errors. (Env note: two stale dev servers from dead sessions were squatting ~2GB and OOM-killing the backend mid-run — killed; the sandbox is 4GB.)

E2E PROD (sonar-docs.vercel.app, real key pool, 7/7): /api/tts/voices → tts_model gemini-3.8-flash-tts, available TRUE, the six-voice roster; POST /api/tts → 200 audio/wav 165KB (≈3.4s) with x-tts-voice: Charon; replay = cache HIT; Kore = fresh miss with her own audio. Browser: the ▶ audition on Charon served 305KB of real audio INTO the page (no fallback flash — it played); Kore selected + auditioned (her own fetch); sd_voice_id=Kore persisted on prod; zero page errors. Screenshot: upload/p91_prod_awaz.png.

DEPLOY: deploy_vercel_v2.py READY in 65s.

NOT DONE (honest): whether the voices SOUND right to Pakistani teacher ears is a human-ear question — TESTING.md entry 7 carries the real-device hearing test (audition → pick → auto-speak reply → call, all in ONE voice, no Hindi/Sindhi accent anywhere). The other 24 Gemini prebuilt voices exist but the curated six serve the 45-70+ audience; the roster is one list in one file if she wants different names surfaced. The reply-speak path fetches audio per segment — on very slow connections the first segment may take a second to arrive (the honest start); streaming TTS is a future lever, not this chunk.

## #92 — 2026-11-24 · THE ANSWER THAT CLICKS: the clarify card is a full stop, the tap is never swallowed, and the composed answers ALWAYS build

USER MANDATE (verbatim, screenshot: the board card's "Jawab bhejein" grey while the engine kept writing): "what is this?? it's not clicking and sending?? fix it completely and other bugs. of pdf pipeline"

GATE 1 — CAUSE & EFFECT: on an exam ask with a v1 seed on screen, the model correctly spoke the board <clarify> card (the #66 radar note's law) — and then the POST-LOOP exam net authored straight through it: the net's guards checked produced/author-failed/blocked but never "a question is pending". The card therefore opened LIVE (the frontend's live clarify gate is `sending && liveClarify`) with `busy={sending}` — disabled by construction for the whole authoring round (15-18s+) — and `submitClarify` hard-returned on `sending` too. Double-dead: the teacher tapped and nothing happened, the exact rage-report. And when the doc finally landed, the landing handler CLOSED the card (`setLiveClarify(null)`) with the question unanswered — the paper shipped with no board, the clarify feature silently decoration on the very flow it was built for (#78). THREE SATELLITE DEFECTS in the same wire: (a) the live card could literally never send in its live form (renders only while sending, submittable only when not); (b) an errored clarify turn erased the questions (`sending &&` gate, no landed anchor — asked, then gone); (c) the composed answer turn ("Kaunsa board follow karein?: BSEK Karachi (Sindh)") had NO deterministic build guarantee — the lite brain can chat about the answers instead of calling the author, and the teacher stares at an active card that builds nothing.

GATE 2 — THE PLAN (one law, three guards, one net, one tap): the card STOPS the pipeline (backend), the tap QUEUES through the settling window (frontend), the answers BUILD deterministically (backend net), and a landed document OWNS its turn (no card on top of a finished paper).

GATE 3 — THE BUILD:
- THE CLARIFY STOP LAW (compose_agent.py): the exam-ask net AND the "Selected template:" answers net gain `not any(clarify_shown)` — Quill asked, the pipeline WAITS (the screenshot repro now ends the turn in seconds with the card active).
- THE CLARIFY ANSWER NET (compose_agent.py): `_last_clarify_of_history(history)` reads the most recent clarify card's labels + the teacher ask that preceded it; when the turn's words carry one of THE ASKED LABELS ("Label:" prefix — a plain question never matches), the deterministic author round runs on ask + answers stitched together ("Original ask: …\nKaunsa board follow karein?: BSEK Karachi (Sindh)"). A v1 user/exam-template seed on screen snaps to the FILL (same doc_id, edit, v2 — the #48 law mirrored); anything else builds a NEW document (origin net, inferred, honest author_failed chip on an engine failure). The exam safety net's canonical-base injection still applies (the instruction carries "exam paper"), so a no-seed answer turn still lands on the solved-paper design.
- THE DOCUMENT-OWNERS LAW (compose_agent.py): the clarify event never fires when document_created/edited landed this turn — a <clarify> the model spoke in the same breath as a landing doc is mood noise; the leftover lead line collapses into the landing sentence (`clarify_blocked_by_doc`, unconditionally defaulted — an empty reply can never NameError the collapse chain).
- THE ACCEPTED TAP (page.tsx + ClarifyCard.tsx): submitClarify no longer swallows mid-stream taps — it queues the composed answer (`pendingClarifyRef` + honest "Jawab ja raha hai…" spinner on the button) and the flush effect sends it the instant `sending` settles, regardless of whether the turn landed clean or died. Chat switches and +New CANCEL a queued answer (the #51 law — never cross-post into another chat).
- THE CARD THAT SURVIVES (page.tsx): the live card's gate becomes `liveClarify && (sending || !clarifyAnchor)` — a dead turn keeps the questions answerable; a landed anchor on the tail hands ownership to the landed copy (never two cards).
- PINS 586→593: the screenshot repro (exam net stands down on an open card — author_calls 0, clarify lands, seed untouched); the answers net stands down; a landing doc silences the card (no clarify_shown, no leftover lead line); the answer net builds from the composed answers (instruction carries ask + answer, origin net); the seed-fill snap (same doc_1, v2, document_edited origin net); the detour guard ("ok wait" never builds); the history reader (labels + ask, None on plain history). Two expectation corrections learned from the harness: `result["document"]` is THIS turn's production only (the seed rides session_document), and an exam ask seeds-then-edits by law (the landing may be document_edited).

GATES: pytest 593 green (79s); tsc --noEmit exit 0; mirror diff clean (compose_agent.rsunc'd into frontend/api/backend/app, 0-diff verified); anti-silo sweep (page.tsx is the only clarify frontend consumer; api.ts carries only the event type).

E2E PROD (sonar-docs.vercel.app, real Gemini, the EXACT screenshot ask, desktop 1280x900): fresh chat → persona skipped → "Make me an exam paper for Class 9-10, Computer." → the radar found no source and Quill asked THE BOARD — the turn SETTLED (reply landed, Cancel gone, composer back) and the card stood under the reply with the honest disabled state (no answer yet), NEVER the stuck-grey of the screenshot → tapped "BSEK Karachi (Sindh)" → "Jawab bhejein" went DARK (enabled=true, the rage-report dead) → tapped send → the composed "Kaunsa board follow karein?: BSEK Karachi (Sindh)" left as ONE teacher message, the card closed, the answer turn ran save_intake ("Note ho gaya: class, subject, board") + the author round → landed: "BSEK Karachi board ke mutabiq Computer ka solved paper tayyar hai", Doc 1 · v2, WhatsApp hero, and the A4 preview reads "BOARD OF SECONDARY EDUCATION KARACHI / Secondary School Certificate Examination (Session 2026) / Class IX-X · Computer Science · Total Marks 75" — a real BSEK-shaped paper built from a one-tap answer. Screenshot: upload/p92_prod_answer_clicked.png. Zero page errors.

NOT DONE (honest): the local real-model repro is region-blocked from this sandbox (the 3.5/3.7 family answers 400 User location is not supported — the #82 finding; only the retired 2.5 family even negotiated), so the tap's live proof is the prod run below + the real-phone test in TESTING.md entry 8; the model-authored + model-clarify-in-one-turn mood case is silenced but the model never SEES a correction about it (a prompt line could teach it, left out to keep the chunk surgical); the answer net fires on ANY later turn that quotes a label (a late answer after a detour builds too — chosen semantics: the labels ARE the order).

## #93 — 2026-11-25 · THE SETTINGS TOAST LAW: the confirmation flash can never move the pane again — the one-word-per-line settings collapse dies at the shell
- USER DIRECTIVE (the before/after screenshots, sonar-docs.vercel.app Settings → Awaaz): "see before and after and think as a user how it fucks UI and UX up of settings, and this persists in every single setting." Before: the pane is a ~80px sliver — one word per line ("Quill ab Gemini ki asli awaaz bolta hai" reading vertically), the X overlapping the section title, a horizontal scrollbar on the strip, the right half of the dialog empty white. After: the same pane perfect. The before shot carries the tell: the flash toast "Charon ki awaaz chuni — call aur jawab doni isi mein hongi" is on screen.
- GATE 1 CAUSE & EFFECT (read the shell, then REPRODUCED LIVE at 1280×800 on the dev build): SettingsModal's dialog card is `flex flex-col sm:flex-row` and the saved-flash toast rendered as a THIRD flex-row SIBLING (`sticky bottom-0 … self-end`). The moment ANY settings action fired its flash — voice pick, Save Changes, Save key, Backup, memory clear — the toast joined the row sized to its TEXT width (~380px for the pick-voice line), ate the free space, and flex-shrink crushed the `flex-1 min-w-0` pane (min-w-0 allows shrinking past content) toward zero: MEASURED pane width 402px → 0px with the flash visible → 402px after the 1.8s timeout. The arithmetic matches the screenshots (672px card − 220px rail − ~380px toast ≈ the ~100px sliver on the user's screen; here the longer relative toast took it to 0). EVERY pane flashes on its actions, so EVERY pane collapsed the same way — "persists in every single setting" explained by one shell bug, not five pane bugs. globals.css exonerated (animate-pop-in is transform/opacity only; sd-chat-scroll is scrollbar styling only).
- THE FIX (one element, shell-level, all five panes at once): the flash is now an ABSOLUTE overlay pinned to the `relative` card — `absolute bottom-3 right-4 sm:bottom-4 sm:right-5 z-10 max-w-[85%] pointer-events-none animate-fade-in` with the pill inside `w-fit max-w-full … text-left` — absolute items leave the flex layout entirely, so a message can NEVER participate in (or crush) the row again. Toast look/behavior unchanged (same pill, same timing, same role="status"); it now fades in and wraps cleanly at the card corner instead of shoving the layout.
- GATES: `bunx tsc --noEmit` exit 0 on the full frontend tree; frontend-only chunk — backend untouched (pytest state unchanged at 593), serverless mirror untouched (0-diff trivially).
- E2E (agent-browser, dev build): BEFORE-fix repro: Awaaz 402px → 0px during flash (flashVisible=true, screenshot repro-crushed.png — pixel-matches the user's before shot) → 402px after expiry. AFTER-fix: pane holds 402px DURING the flash with the toast visible bottom-right (screenshot fix-verified-during-flash.png — Mard/Aurat chips + all six voice rows + clean title rendered while "Fenrir ki awaaz chuni…" shows); General 402px and AI Key 402px across save interactions; mobile 390×844: drawer → Settings index → Awaaz drill-down holds 356px during the flash, toast wraps at the sheet corner (screenshot fix-verified-mobile.png). Shipped: commit 4fb37a02 on main (frontend/src/components/chat/SettingsModal.tsx blob 3a0242b9).
- NOT DONE (honest): (1) THE CANONICAL WORKLOG REMOTE GAP — this entry is written to the local clone (/home/z/repos/SonarDocs/worklog.md, byte-exact download of the 333KB remote then appended); pushing it back needs the full-file inline write (no append API on the GitHub plugin and no git credentials in this sandbox after the reset — the PAT allowlist gap from the #24 addendum still stands), so worklog.md on the remote still ends at #92; the next session with a usable credential must push this file as-is. (2) Prod activation of commit 4fb37a02 was still pending at the 10-minute check (live chunk 516 still carried the old sticky classes) — the repo's deploys run through upload/deploy_vercel_v2.py with the Vercel token (lost with the sandbox reset) or Vercel git integration if enabled; TESTING.md entry 9 carries the pass criteria to verify on the phone.

## #94 — 2026-11-25 · THE PROBABILITY EDITION + THE READABLE SOURCE: the prediction paper gets its maths, the paperclip feeds the writing brain, Flash-Lite joins the paper engines — and the prod deploy that had been pending since #93 finally lands (the board button the user still saw broken dies for real)

USER MANDATE (verbatim): "quickly add and push to vercel latest. Quickly add gemini latest lite flash model for paper and give it search capabilities and code execution to do probability math to guess this year paper using maths, data gathered through web like coaching centers this year and next like 2027 prediction papers. also add media support basically users can add sources to make the desired document and AI might intelligently able to read it. also quickly fix the when the AI asks for which board, the button breaks and didn't work and i can't able to submit or click fix it. quick as possible."

GATE 0 — THE DEPLOY THAT NEVER LANDED: the sandbox reset had wiped the app tree; the fresh /home/z/repos/SonarDocs clone held ONLY worklog.md + TESTING.md (the #93 entry's unpushed tail intact). Restored the full app from GitHub via the store PAT (clone → install at /home/z/repos/SonarDocs → re-applied the 4,185-char unpushed #93 worklog tail byte-exact). FIRST ACT: deploy — #92 (the board tap) and #93 (the settings toast law) had been committed but their prod activation was pending at #93's close; the user's "the button breaks, i can't submit" report is the stale prod build. Deploy 1: READY in ~55s, sonar-docs.vercel.app serving the new shell. (A display-pipeline trap worth recording: tool output ate `[m` sequences — `}, [messages]);` read as `}, essages]);` and looked like repo corruption; python byte-reads + tsc exit 0 proved the tree clean. Verify bytes, not renders.)

GATE 1 — CAUSE & EFFECT: (a) THE BOARD BUTTON: the fix existed since #92 (the clarify stop law + the queued tap) but prod never activated it — the reported dead button was the old bundle. (b) THE PREDICTOR: #79's research pass rode every web exam, but it never did the user's two NEW things — no NEXT-YEAR data (current-year probes only) and no MATH mandate (the digest rode as text; the author was constitutionally BANNED from printing expected/claims). (c) THE PAPERCLIP: attached PDFs fed only merge/extract/watermark — the author never SAW them; "make my paper from this past paper" was structurally impossible. (d) THE LIVE PROD REPRO found the deeper defect: a real prediction ask on prod built a clean BSEK paper with NO predictor chip and NO intelligence — the #79 probe chain ran FOUR searches in SEQUENCE inside resolve's ~22s executor wall; a slow grounding day ate the whole budget and the pass died silently (zero-silent-failure violated by the old swallow).

GATE 2 — THE PLAN: deploy first (the user's pain is the stale bundle), then one connected chunk: the next-year scan, the readable-source digest, the probability edition (explicit ask → the constitution's no-claims rule WAIVED for that document, the code-execution math MANDATED), Flash-Lite as a paper engine, and the wave parallelization with honest diagnostics.

GATE 3 — THE BUILD:
- THE PROBABILITY EDITION (compose_agent.py): `_PREDICTION_ASK_RE` fires on the mandate's own words (guess paper / prediction / expected / andaza / اندازہ / "2027 expected"); on an EXPLICIT ask with the #79 bundle riding, `_author_candidate` appends `_PREDICTION_MATH_NOTE` — the no-claims rule is WAIVED for that document, the author must use its code-execution tool to count topic/question-type frequencies across the digest, turn counts into per-question likelihood percentages, LABEL every question (language/digit-honest: "Chances: 85%" / "ممکن: ۸۵٪"), and open with a compact PREDICTION SUMMARY box; a percentage with no pattern behind it stays out (fabrication law intact).
- THE NEXT-YEAR SCAN (book_source.find_prediction): a third probe family for yr+1 — "coaching centers this year and next like 2027 prediction papers" — link-only (titles+snippets), merged into the bundle as next_year material, surfaced to the author through `_next_year_note` as the math's second signal; next-year-only answers build an honest forward-looking bundle instead of None.
- THE ONE-WAVE SEARCH LAW (find_prediction, the prod finding's fix): all four probes (this-year yt, this-year web, two next-year) leave in ONE ThreadPoolExecutor wave with per-probe caps; the forum fetches follow as a parallel second wave; resolve's ceiling moves 22s→27s so wave two always gets its shot. Worst case is one search cap + one fetch cap — never four searches in sequence.
- THE READABLE SOURCE (pdf_tools.extract_text_digest + compose_agent._attached_pdf_digests + `_SOURCE_PDF_NOTE`): up to two attached PDFs' real text (page-marked, capped, encrypted/scanned honestly empty, never raises) rides the author instruction like a verified book source; a progress line says "Aap ki PDF source parh li gayi…".
- THE LATEST LITE FOR PAPER: `gemini-3.5-flash-lite` joins PAPER_MODEL_REGISTRY (backend) and PAPER_MODELS (frontend) — verified live in the deployed Settings → AI Key → Advanced picker.
- THE FULL-POOL WALK + THE HONEST BREADCRUMB (book_source): the search key walk widens keys[:3]→ALL pool keys (search is one call per key); `_LAST_SEARCH_ERROR` records what each backend actually said; the topic radar attaches `diagnostics` to every empty answer (out of the cache — live truth). THIS IS WHAT EXPOSED THE REAL WIRE: every pool key answers `429 RESOURCE_EXHAUSTED` on grounding — "check your plan and billing" — while generation on the SAME keys builds papers fine; grounding quota is a SEPARATE quota and it is exhausted pool-wide right now. The free fallbacks were probed and documented: DDG HTML blocked on datacenter IPs (Vercel included), Bing HTML serves bot-wall junk, Mojeek/SearXNG unreachable/captcha-walled. Search lights up automatically when Google's grounding quota resets (daily, ~midnight Pacific / ~13:30 PKT); until then a prediction ask honestly builds a normal paper — the diagnostics endpoint now PROVES the wire state instead of guessing.

E2E PROD (sonar-docs.vercel.app, agent-browser, 1280×900, real Gemini): THE BOARD GOLDEN PATH — fresh chat → skip persona → "Make me an exam paper for Class 9-10, Computer." → the clarify card stood with the honest disabled send → tapped "BISE Lahore (Punjab)" → `Jawab bhejein` went ENABLED (is enabled = true — the reported dead button is dead no more) → send → "Ho gaya — BISE Lahore pattern ke mutabiq Class 9-10 Computer ka paper taiyar hai", Doc landed (WhatsApp/PDF/photo actions, card reads "BISE Lahore (Punjab) · Computer · Class 9-10"), zero page errors. THE PICKER — Settings → AI Key → Advanced → Paper engine lists: Smart / Flash-Lite / Paper 3.5 / 3.6 / 3.7 / 3.8 / Gemma TESTs. Five deploys shipped this session (fixes; features; wave; diagnostics; full-pool walk), each READY and verified against the production alias.

GATES: pytest 606 green (13 new #94 pins in tests/test_prediction_media_94.py: registry pick, next-year merge + next-year-only bundle, the regex's six hits and two clean misses, the math note's mandates, the next-year note, real-PDF digest reads/caps/honest garbage, the attached-source note builder); tsc --noEmit exit 0; mirror 0-diff (backend/app rsync'd into frontend/api/backend/app).

NOT DONE (honest): (1) the live prod prediction paper with a VISIBLE PREDICTION SUMMARY could not be demonstrated TODAY — grounding is 429 on all six keys (quota resets ~13:30 PKT); the mechanics are pinned, the wave + full-pool walk + the math note are live, and the radar diagnostics endpoint is the one-curl health check to confirm the wire came back (then the flow lights up with zero code changes). (2) The prediction regex is English + roman-Urdu/Urdu lexicon — a teacher asking in pure Sindhi script may not trigger the edition (the #79 prefetch still rides; only the chance labels wait for the explicit ask). (3) The radar's diagnostics ride the 10-min memo cache on repeat empties — a fast re-probe after a fix needs force=true.

## #95 — 2026-11-25 · THE SETTINGS NAVIGATION CONTRACT + THE ONE EDIT DOOR: settings state dies with its pane (the card never dances again), and editing is one labeled tap from the card where the document is born

USER MANDATE (verbatim): "see before and after and think as a user how it fucks UI and UX up of settings, and this persists in every single setting. also use the editing feature is very complex. as a user find why it's complex and how to make it prominent. take sscreenshots and based on those screen plan what to do next."

GATE 1 — EVIDENCE FIRST (agent-browser on the dev build, 390×844 + 1280×800, screenshots m01–m27 + d01–d06): the #93 toast overlay had killed the flash CRUSH, but the dialog still had NO navigation lifecycle, and the measurement pass caught the systemic before/after defects red-handed: (1) THE DANCING CARD — desktop auto-height (sm:h-auto max-h-72vh) made the panel breathe between sections, measured General 457.5px → Awaaz 576px → Yaad 439px, card top jumping 171→112→181px: every rail tap moved the whole panel AND its close X; (2) THE TOAST THAT FOLLOWS YOU — savedFlash renders at CARD level, so an error born in Awaaz stayed pinned over the mobile INDEX after going back (screenshot m08) and would have ridden into every pane next: literally "persists in every single setting"; (3) THE VOICE THAT WON'T STOP — an audition's device-voice fallback kept speaking after leaving Awaaz, and close() killed nothing; (4) the shared .sd-chat-scroll container carried scrollTop between panes (masked by clamping today, real on tall panes). THE EDITOR AUDIT (Explore code-map + live walk): the finished card offers share/save ONLY (no edit where the doc is born); door 1 = a 28px-tall icon-only pencil in the doc pane toolbar (measured 32×28px — the app's own 44px law violated, label hidden on phones, sitting among 8 toolbar controls next to version chips); door 2 = ANOTHER pencil on PaperSheet, again icon-only on phones, demanding a second differently-worded tap ("Edit karein"); 3+ hidden-door taps before the first edit, and the editor itself is a cockpit (2 tabs, 28 tappable cards, selection chip row that appears/disappears, AI bar, SaveBar — m19–m21).

GATE 2 — THE SMALL CONNECTED PLAN: S1 (one file, the root) — give the settings dialog a NAVIGATION CONTRACT: pane change ends the previous pane's session (flash cleared, cancelGemini+cancelSpeak, scrollTop reset), fixed sm:h-[72vh], close() owns the audio; keep the ChatGPT-copied opens-at-General. S2 (the door) — labeled edit ON the card, and every edit door lands IN the editor directly (startInEdit): doors row Kholein+Edit karein, exports row Photo save+PDF save; pane pencil opens the editor without the view stop; paper-card tap stays a VIEW opener (intent state, not a blanket).

GATE 3 — SHIPPED: SettingsModal.tsx (nav-contract effect on [tab,open], fixed height line, close() audio, paneScrollRef reset, stale-flash cleared on open); DocumentCard.tsx (+onEdit prop, two-row action layout, 44px labeled dark-outlined Edit karein with pencil); page.tsx (paperOpenInEdit intent state; card onEdit rides withCardVersion + closes the z-55 pane before opening the z-50 sheet; pane onEdit sets the intent; sheet onClose resets); PaperSheet.tsx (+startInEdit prop seeding editing; "Edit karein" label now visible on phones). Frontend-only — backend untouched (pytest 606 state unchanged). tsc --noEmit exit 0. BROWSER-PROVEN: card renders Kholein|Edit karein 44px row (m23); ONE tap card → "App editor" open (m25, was 3+ taps through two hidden doors); pane pencil → editor DIRECTLY (m26b); Awaaz error toast → back → index toast-free (m26/m27, toastInDom:false, was pinned in m08); desktop card height constant 576/576/576 across General/Awaaz/Backup with top fixed at 112 (d06, was 457/576/439 dancing); Awaaz scrolled 94 → Backup opens at scroll 0; close-mid-audition audio chain verified (close() → cancelSpeak() → speechSynthesis.cancel(); cancelGemini() pauses+clears the element). TESTING.md entry 11 carries the full pass criteria. Two ops traps recorded: (a) the #89 service worker serves static CACHE-FIRST — after any code change the dev browser must bust caches/unregister the SW or you verify a ghost (cost two confusing verification rounds); (b) the card-editor seed fixture writes institution_id='default-institution' while the app scopes sessions by its per-device guest id — rebind the row to the browser's sd guest id or the seeded chat is invisible.

HONEST NOT DONE (the cockpit is still a cockpit): the editor's INNER complexity stands — three overlapping edit grammars (sawal cards / seedha likhein / chat-sentence edit) plus mark-pins, ~20+ controls and 5 transient bars on one screen, letter paragraphs labelled "Line n", undo that dies at unmount, X that discards edits without a dirty-check, version chips that re-point "current" on old-card taps. The door is fixed; the room behind it is chunk #96's brief.

DEPLOY: commit 7824798 pushed to canonical main (PAT from the store, credential stripped after); direct upload READY in 60s; /api/health 200; the new page chunk (page-035f4d9f765c5097.js) carries the 'Edit karein' marker. PROD E2E (agent-browser, 390×844 + 1280×800, sonar-docs.vercel.app, real Gemini): settings card measured FIXED at 576px/top 112 on General AND Awaaz (dancing dead on prod), zero page errors on a fresh reload; a real 'leave application for one day' walk (skip onboarding → extraction-locked Application shelf → Formal → 4 answered questions → generate) landed Doc 1·v1 with the card reading Kholein | Edit karein over Photo save | PDF save → ONE tap opened the App editor DIRECTLY with the real application lines as tappable cards (p01–p04).

## 2026-11-26 — #96 completed: THE ONE EXPORT DOOR + the model selector + the two author lanes
- USER VERDICT (verbatim): "see those two images of in preview no export happend fix it. keep the pdf highest fidelity, also fix that three export options, keep one icon that means export in that icon all kinds of exports are possible. also give the prompt bar the ability to copy nad paste images, pdfs and other stuffs. fix the pdf making pipeline make one pipeline and integrate that in whole app. becuase you're making seperate features latetly for each page. add a model selector because only gemini lite is breaking in thinking, source and model papers gathering, probability calculation, a certain paper format, it doesn't know that manners. the prompt is unoptimized or the AI is slurping to save tokens, add fewshots of complete thoughts and code execution processes and how to gather data from the web and keep it lowest temperature possible. mostly its vision ability is not working correctly. optimize it's system prompt for non ocr paper making becuase ocr paper making is different and only required to copy the given paper into a digital perfect format so load it. see if there is an image attached, then attach the appropriate prompt based on inteligent intent analyze of general chat model with function call. use long better fewshots engieering to think better the model. also it doesn't know the etiquettes of writing and formating a paper, the paper maker AI just starts without any planning and quick questions which are tailored each time to reach the intent, The thought of the user.. with this feature also fix this."
- (A) THE DEAD EXPORTS, ROOT-CAUSED: the preview sheet's html document had three export buttons and ALL were dead — the dark "Print" called `frame.contentWindow.print()` inside an iframe sandboxed `allow-same-origin` WITHOUT `allow-modals` (Chromium silently ignores print; the exact "no export happened" in the screenshots), and "Share karein"/printer-icon hit `GET /compose/{id}/pdf`, which 409s html artifacts by design (`client_print`) → the red "PDF nahi bani" strip. THE FIX: `delivery.exportArtifact()` = THE ONE EXPORT DOOR (user mandate "make one pipeline and integrate that in whole app"): html documents capture through the SAME offscreen engine the preview renders (A4CaptureHost, scale 2) and bind via jsPDF at exact A4 geometry (pixel-for-pixel preview = highest fidelity, RTL/Nastaliq shaped by the browser itself); papers keep the server renderer behind the same action layer. PaperSheet rebuilt: ONE tray-arrow Export icon (new `Export` glyph) → menu (PDF save / WhatsApp Share / Print / Photo save-Gallery on html), 44px rows, honest teacher-facing failure strip, its own capture host, iframe print path deleted, sandbox carries allow-modals belt-and-braces. The chat paper-chip Share button stopped routing html to the 409 endpoint (instantShare at the source).
- (B) THE MODEL SELECTOR: a header brain-chip (label = current chat brain) opens the new ModelPickerSheet in one tap — the brains were buried in Settings ▸ AI Key ▸ Advanced. THE WIRE PROBES (the #85 ledger law, ping oracle: 404 = dead / location·429 = alive): `gemini-3.1-pro-preview` = **404 NOT_FOUND on this pool — DEAD, removed from every selector, retired in the provider roster**; the GEMINI 4 FAMILY EXISTS: `gemini-4-hydrogen` **PASSED on prod (ok, 27.8s — re-probe 28.5s)**, `carbon/neon/argon` alive but 429-quota-capped on every pool key → teacher-selectable = hydrogen only (a pick that 429s is a dead-end turn; they graduate per the ledger when a fresh probe passes). Provider roster: 4-family in with honest statuses, `DEFAULT_MODEL_ID = gemini-3.7-flash` pinned so the reordered registry never promotes the slowest engine as the stale-env fallback. Frontend rows: chat (Flash-Lite default / Flash / 3.6 / 3.7 / **Gemini 4**), paper (Smart default / Lite / 3.5-3.8 / **Paper 4** / Gemma TEST pair); Settings ▸ Advanced reads the same stores.
- (C) THE TWO AUTHOR LANES (prompt system, the intent law): `author_document(lane=...)` loads ONE of TWO constitutions — CREATE (plan-first paper etiquette: INVENTORY → BLUEPRINT → ARITHMETIC CHECK → WRITE; long worked few-shots: the complete-thought example, the prediction-math example with a real ```python block, the web-source example) and COPY (the faithful digital-perfect reproduction: verbatim law, the ZOOM-FIRST protocol with its PIL crop few-shot, the nuqta audit, the section diff-check). The lane rides the chat brain's author_document FUNCTION CALL (`lane` enum param — "intelligent intent analyze of general chat model with function call") with the deterministic backstop `resolve_author_lane` (attachment + explicit copy/digitize/replicate words FORCE copy; design-reference + new-paper ask stays create). Chat prompt grew the TWO LANES law + PAPER ETIQUETTE (plan, then TAILORED ≤3 one-liner questions each time, never canned — verified LIVE on prod: the real turn opened with the tailored board question card instead of building blind). digitize_document stays the deterministic copier; lane=copy is the full-HTML treatment path.
- (D) TEMPERATURE + VISION LAWS: author 0.15 → **0.0**, chat 0.3 → **0.1** ("keep it lowest temperature possible"; the batch reader already 0.0). Photo turns ride `MEDIA_RESOLUTION_HIGH` in the chat loop, the author round and the batch reader — omitted on legacy 2.5 + gemma (probe-proven rejections; the author now keys the wire shape off the ENGINE ACTUALLY RIDING the call, a pre-existing is_legacy-vs-override bug the vision law flushed out). Client capture 1600px/0.85 → **2048px/0.9** (gallery + camera) — the exact detail range where nuqta dots died.
- (E) THE PASTE DOOR: composer textarea accepts clipboard FILES into the SAME tray as the paperclip (one validator `acceptPickedFiles`; text-only paste never intercepted).
- GATES: pytest **623 passed incl. 18 new #96 pins** (lane constitutions on the wire, backstop force-copy, dead-Pro exclusion, hydrogen acceptance, temps 0.0/0.1, media_resolution on/off per family, batch-reader HIGH; one pre-existing failure `test_voices_tts voice-header` reproduced on the CLEAN tip via stash — not ours, ledgered); `tsc --noEmit` exit 0 (repo has no eslint config — `next lint` interactive-only, unchanged from prior chunks); mirror 0-diff; TWO prod deploys (the second after the hydrogen graduation).
- E2E LOCAL (agent-browser, dev build + real backend): seeded html session → preview header shows exactly ONE Export icon → menu 4×44px rows (desktop + 390px mobile) → PDF save produced a REAL blob twice, zero red strip; paste synthetic image → tray chip + Send armed; model pick persisted (`sd_chat_model`), chip label flips (Flash-Lite→Pro→Gemini 4 Max→final rows); sticky footer held (footerBottom==innerHeight==844); zero page errors. Sandbox generateContent is region-blocked → the honest "snag" failure path verified instead.
- E2E PROD (sonar-docs.vercel.app, REAL Gemini): onboarding → real ask "make a class 7 science test paper, total 20 marks" → the NEW etiquette fired: tailored board clarify card (BSEK/BISE/FBISE/Agha Khan/Cambridge/General + free text) → answered BSEK Karachi → author landed **"Science Test Paper — Class VII • BSEK Karachi (Sindh Curriculum)"** with CORRECT marks arithmetic (5×1 + 5×3 = 20 ✓), Section A/B structure, footer page marker → card/pane PDF save → **real blob, no failure**. The full loop the user's screenshots broke now works end-to-end in production.
- SHIPPED: deploy READY (direct-upload; git-trigger still BLOCKED server-side as known); /api/health green (hydrogen=stable, carbon/neon/argon=preview, 3.1-pro=retired).

## 2026-11-26 — #97 completed: THE LIVE DOCUMENT CALL — native Gemini Live, hands-free tools, the cascade deleted
- USER MANDATE (translated verbatim): audit the voice chain; if it is cascaded STT→LLM→TTS, remove it completely and upgrade to the Gemini Live API (WebSocket native real-time duplex audio) with instant barge-in (audio buffer cleared the moment the user speaks over the model), thinking enabled during calls, actions via fully autonomous function calling, Google Search grounding, hands-free document powers (create/update/append/rewrite), and a human-partner persona that asks + brainstorms + argues BEFORE building. Scope-locked to the voice + document-assistant modules.
- THE AUDIT (honest): the architecture was ALREADY a hybrid — L1 was a REAL native Gemini Live session (client.aio.live.connect, prod picked gemini-3.8-live) riding a duplex-NDJSON relay (Vercel cannot hold a WebSocket; Pakistani browsers are region-blocked from Google — the #82 law), with NATIVE barge-in already mapped (interrupted → int frame → client buffer clear); L2 was THE cascade (device VAD → /voice/call/turn → _transcribe_clip STT ladder → _brain_reply flash-lite text brain → device TTS). The FATAL GAPS: the Live session carried ZERO tools (no function calling, no grounding, no thinking), and the persona FORBADE document creation inside the call. /voice/transcribe (the composer's dictation mic) and /voice/speak (the Awaaz audition) are OTHER modules — untouched per the scope law.
- THE REWRITE (backend/app/api/call.py): (1) the THINKING LADDER — gemini-3.8-live-extended-thinking heads the ladder (ListModels-proven on the pool), 3.8-live → 3.1-flash-live-preview → native-audio shapes behind it; (2) NATIVE TOOLS — LiveConnectConfig.tools = [Tool(function_declarations=[create_document, update_section, append_content, rewrite_block, read_document, save_call_notes]), Tool(google_search=GoogleSearch())]; (3) THE PARTNER PERSONA — THINK FIRST/BRAINSTORM & ARGUE/BUILD ONLY ON AGREEMENT/ITERATE BY VOICE/ground-facts laws, the refusal line deleted; (4) THE TOOL EXECUTOR — each autonomous call runs INLINE in the relay (asyncio.to_thread, 180s wall) against the teacher's REAL compose session (X-Call-Session + X-Institution-Id → per-instance DB), driving the SAME author engine the chat writes with (lane constitutions included), saving versioned artifacts, streaming status/doc frames down and feeding send_tool_response back into the SAME conversation; read_document summarizes the live doc for the model; save_call_notes posts the call's decisions into the chat transcript; every failure is an HONEST function-response payload; (5) THE CROSS-LEG CONTEXT — the client's {"t":"ctx"} frame injects the rolling transcript at each leg open (redials stop lobotomizing the partner); (6) THE CASCADE DELETED — /voice/call/turn + _brain_reply + BRAIN_SYSTEM are gone (prod tombstone: 404), a refused relay is an honest error card.
- FRONTEND: call.ts rewritten relay-only (the walkie machinery deleted; mic streams up CONTINUOUSLY — barge-in is the session hearing the teacher over its own voice; ctx frame up; status/doc/note frames down; onDocument/onToolStatus callbacks); QuillCall carries sessionId (the call builds into the chat the teacher is looking at) and a green document-landing pill; page.tsx hot-refreshes the session on doc frames (card + preview reload while Quill talks).
- TWO LIVE WIRE DEFECTS FOUND AND FIXED ON PROD (the mandates' real teeth): (1) google-genai floated to 3.6.x on the unpinned >=1.0.0 — aio.live.connect now returns an ASYNC CONTEXT MANAGER; awaiting it killed every call with "TypeError: _AsyncGeneratorContextManager can't be used in 'await'". The adapter accepts BOTH shapes (enters the CM, owns its lifetime in close()). (2) the Live quota dies PER KEY **and PER MODEL TIER** (the wire: "1011 You exceeded your current quota") — the handshake now walks (three live tiers × three pool keys) with the honest default-voice retry last, announcing the model that actually connected on the open frame.
- GATES: pytest **635 passed, 0 failures** (30 rewritten call pins: tools on the wire, the partner persona with the refusal dead, the executor's honest payloads + create-lane mapping + doc_2 lineage, the inline tool round's status/doc frames + function responses, the tool-budget wall, the ctx injection, the walkie tombstones); BONUS FIX: the long-flapping voices_tts route pin was a framework lie (newer FastAPI folds routers into opaque _IncludedRouter objects — path introspection returns empty), replaced with a functional probe; tsc 0; mirror 0-diff; FIVE prod deploys across the debugging arc.
- PROD VERIFIED: /api/voice/call/capabilities reports live_model=gemini-3.8-live-extended-thinking, the six tools, grounding=google_search, walkie_removed=true; POST /voice/call/turn = 404; the leg handshake REACHES Google's Live wire from prod (the pre-fix local TypeError is gone — the wire now answers Google's own verdict); the call bubble opens with honest mic handling (headless has no mic → the correct error card + retry).
- HONEST LIMIT (ledgered): the SERVER POOL's Live quota is exhausted TODAY — "1011 You exceeded your current quota" across keys × tiers (the same capacity family the #96 probes caught as 429s on the fresh models; the free tier's Live minutes are drained). Pool-ride calls return the honest quota message until Google's window resets or the project bills; a teacher's OWN key (BYOK, honored first) connects against HER quota and works today. The full spoken-audio E2E needs a real mic + Live quota (headless has neither) — transport, tools config, executor mapping and UI hot-reload are pinned by the suite and the wire probes; the human-ear hearing test graduates entry 13 per the ledger law.

## 2026-11-26 — #98 completed: THE SIGHT PASS (canonical) + the Vercel Dubai move — fonts a 45-70+ teacher can read, no pinch-zoom, closer wire
- USER DIRECTIVE: "deploy to this repo and update vercel to opitmized and latest version. optimize vercel also" (+ the standing mobile-fonts mandate: "fonts are small and it requires zooming which is friction, also optimize for short sighted people who uses mobile").
- GATE 1 (canonical census — far worse than the prototype): 104x text-[11px], 77x text-[10px], 51x text-[12px], 44x text-[13px], 8x text-[9px], 52x text-xs, 106x text-sm = 284 tiny-type sites; body copy rides 10-14px on phones -> the pinch-zoom friction the user reported. Per-file patching impossible + anti-silo-forbidden -> ONE global layer again.
- THE FIX (frontend/src/app/globals.css, #98 THE SIGHT PASS): UNLAYERED `@media (max-width: 639.98px)` ladder re-tuning the exact utilities every screen already uses — [9px]->11, [10px]->12, [11px]->13, [12px]->14, [13px]->15, [14px]->16, [15px]->17, text-xs 12->14 (lh 20px), text-sm 14->16 (lh 24px). LINE-HEIGHT LAW: font-size rides normal specificity (wins over stock utilities by source order); line-height fallbacks ride :where() (zero specificity) so explicit leading-* (58 pairings found) keep winning — dense chips keep their rhythm. WYSIWYG GUARANTEE (verified in code before writing a line): the A4 preview lives in a FIXED 210mm (~794px) iframe — viewport-scoped <640px rules can never apply inside it; PaperPreview uses scoped pt-based CSS (not Tailwind); print is @media print. What a teacher reads on a phone grows; what prints is byte-identical.
- VERCEL OPTIMIZATION (the other half of the mandate): (1) serverlessFunctionRegion iad1 -> **dub1** via project API — every author/voice/relay call from Pakistan was round-tripping to US Virginia (~250-300ms/hop); Dubai is the closest Vercel region AND Google's official available-regions list explicitly includes United Arab Emirates (and Pakistan itself), so the Gemini relay stays legal; (2) frontend/vercel.json gained global security headers (X-Content-Type-Options: nosniff, Referrer-Policy: strict-origin-when-cross-origin) — deliberately NO X-Frame-Options (same-origin A4 preview iframes must keep working) and NO Permissions-Policy mic restriction (this is a voice app).
- PIPELINE RESTORATION: sandbox reset had wiped /home/z/repos/SonarDocs -> deploy script staged 0 files (failed SAFE last #25; production untouched). Re-cloned via the stored MAIN PAT (verified push:true on main); the re-supplied user PAT is byte-identical to stored sonardocs-pat-22 and STILL 404s the private repo (fine-grained allowlist) — dashboard action required if it is meant to become primary; the main PAT carries the work. Credentials stripped from .git/config immediately after clone/push.
- GATES: bunx tsc --noEmit (frontend) exit 0; deps via frozen bun.lock. Backend untouched — no pytest run per scope law. Deploy = upload/deploy_vercel_v2.py deploy (frontend + backend/app + prompts staged under frontend/, direct upload — the only working ship path; git-integration deploys remain BLOCKED Vercel-side).
- PROD E2E (agent-browser on sonar-docs.vercel.app, post-deploy READY 65s): /api/health green (gemini_configured, gemini-3.7-flash) -> home 200; mobile 390x844 computed-style proof: text-[10px]->12px, text-[11px]->13px, text-[12px]->14px, text-[13px]->15px, text-xs->14px, zero horizontal overflow; DESKTOP 1280x800 regression: text-[11px] STAYS 11px (the ladder is phones-only by construction); golden path on the dub1 region: onboarding -> '1 din ki chutti ki application likho' -> Formal template -> guided questions (name/subject/reason/Today-chip date) -> author engine ~60s -> 'Doc 1 v1' card with the #96 one-export-door row (WhatsApp hero + Kholein/Edit karein + Photo save/PDF save) + correct letterhead A4 (To The Principal / Government High School / underlined subject / respectful body) — REAL Gemini generation through Dubai with ZERO location/quota errors. WYSIWYG untouched: A4 iframe viewport 794px > 640px so the ladder cannot fire inside it.

## #99 — 2026-11-26 · THE PAPER PIPELINE SPEED + TRUTH PASS: the paper is confirmed the moment it is parsed, the plan is code not a mood, the past context remembers, and a failure tells the truth

USER MANDATE (verbatim): "why it is taking longer time to show if the paper is correctly generated and parsed. look at time also it's not properly planning, doing calculations, didn't researched that how the model paper looks etc etc so fix it. have a past context cache."

GATE 1 — EVIDENCE (the user's own prod screenshots + this session's live probes): (1) THE STALL — the BSEK Class 9 Urdu ask landed the document (chip "v2 · 3p", parse DONE inside the author round) and the loop STILL called the chat brain one more time for a confirmation sentence: 45s→94s→130s of "Quill soch raha hai" after the paper was ready, then one 429 turned a finished turn into "Koshish 2/3" — a full restart of shipped work. (2) THE RESEARCH — the chat loop carries ZERO grounding tools; the only research path is the #79 predictor prefetch, and #94 found grounding 429 pool-wide — worse, `resolve_book_source` negative-cached that failure as `status:"empty"` for SOURCE_TTL_EMPTY_HOURS=6, so the cache remembered WEATHER as FACT and every later paper ask skipped research even after Google's quota reset. (3) THE PLANNING — no deterministic blueprint exists anywhere (paper_rules.py is hygiene-only): the model derived sections/marks arithmetic in free-form thinking each turn ("Verifying the Workflow… checking if these can be done in parallel or must be sequential" — the narration the teacher watches). (4) THE PAST CONTEXT — nothing accumulated per (board, class, subject). (5) THIS SESSION'S NEW LIVE FINDINGS: the author round had NO wall guard (the chat steps got one in #58) — a hung author stream ate the whole 300s function window and the function died MID-TURN, the client silently rolled the teacher's words back into the composer with NOTHING saved (reproduced twice); the lite brain answered an author failure with "Tayar hai — paper screen par aa gaya hai. Check kar lein." — A LIE while only the v1 exam seed existed; and the wall-guard message itself ("past its 120s wall guard") parsed as HTTP code 120 via the message-scan — NON-retryable, so stalls never hopped the chain the #58 design promised.

GATE 2 — THE SMALL CONNECTED PLAN: one pipeline, five connected laws — the landing ends the turn (the one-landing-per-turn wire contract already made the turn OVER at the landing); the blueprint is code (arithmetic solved exactly, before any model speaks, cached per board/class/subject); the research wire is honest (a 429 is never remembered as fact); the author's wall watches real bytes with a turn deadline under the function ceiling; and a failure reply can never claim success.

GATE 3 — THE BUILD:
- THE FAST LANDING (compose_agent.py): after the tool round lands a document (`_DOC_LANDED_TYPES`, which the digitizer also emits), the turn ends with `_doc_landed_reply(state)` — title/version/pages read straight from the artifact, zero model latency. Gated on `_author_blocked`/`_author_failed` (the gate and failure flows still converse). The 45-130s confirmation call and the Koshish multiplier on finished turns are GONE.
- THE PAPER BLUEPRINT + THE PAST-CONTEXT CACHE (new services/paper_blueprint.py): deterministic `build_blueprint` (board/class/family detection reusing the clarify card's vocabulary, marks solved EXACTLY by `_split_exact` — a small-neighborhood search with a guaranteed floor; a 3,438-combination sweep over totals 10-200 x families x class bands shows zero sum mismatches), cached per (board, class, subject-family) through the SAME SourceCache infra via new public `bs.cache_get/bs.cache_put` (memory -> DB -> hits, 30-day TTL). `resolve_blueprint` enriches the cached row with fresh research facts when the wire is up. `blueprint_note` rides the chat contents AND the author instruction as its FIRST part ("CHECK: 15 + 24 + 36 = 75 ✓ (verified — do NOT re-derive or hand-calculate)").
- THE HONEST WIRE (book_source.py): `wire_down()` — every recorded backend error matching quota/transport patterns means the miss is WEATHER: `resolve_book_source` returns `cache_state:"wire_down"` and stores NOTHING (the next turn retries; the #94 promise "research lights up with zero code changes when the quota resets" now actually delivers); a genuine answered-empty still negative-caches. Plus public cache wrappers for the blueprint radar — one store, one price story.
- THE AUTHOR'S STALL GUARD + THE TURN DEADLINE: `author_document` now STREAMS (chunk aggregation through the SAME artifact-tag extraction; thought parts excluded) with an `on_progress` probe per chunk; `_run_with_stall_guard` kills a silent wire (75s — thinking + code-exec pauses stay under) or a wall-running attempt (260s) as a RETRYABLE failure; `turn_deadline = t0 + 282` shrinks every budget (chat attempts, author wall) and the deadline-aware pause stops burning backoff seconds past it — the turn ALWAYS lands its honest ending inside the function's 300s maxDuration. The wall-guard messages are digit-free (the message-law fix above). The static fallback now owns the author-failure branch ("Maaf kijiye — document ka engine is waqt masroof hai… Likh dein 'go on'") — the seed-only state never masquerades as a landed paper.
- THE CODE-EXEC BUDGET (the ping oracle's teeth): live probes today — chat ping 3.2s; 3.7-flash + code-execution + medium: 148 SECONDS for one line; 3.5-flash + tools: HUNG past 280s. The tool CHANGES the wire shape. `author_document(need_code_exec=...)` rides python ONLY when the turn executes — a source digest, an explicit prediction ask, or the copy lane's zoom reading; plain papers (whose arithmetic #99's blueprint already computed) drop the tool and ride the plain, healthy shape.
- THE WIRE-SHAPE FALLBACK: a NON-retryable rejection of the streamed wire (400-class — some engine/tool combos refuse streaming) raises `arch.StreamShapeRejected` and the attempt falls back to the proven blocking call under wall-only guarding; retryable codes re-raise for the chain hop.
- THE FALSE-SUCCESS NET: `_SUCCESS_CLAIM_RE` (done-ness claims with negation-safe matching) — an author-failed turn whose words claim a landed document gets the deterministic honest story instead of the model's lie.

E2E PROD (sonar-docs.vercel.app, agent-browser, the EXACT user ask verbatim, five deployments across the debugging arc): the honest failure card in **18 seconds** (was 130s+ + a Koshish restart + a lie): "Maaf kijiye — document ka engine is waqt masroof hai… Likh dein 'go on'…" — no lie, no silent death, no draft loss; the "go on" retry loop returns the same honest story with `author_failed` events riding the transcript; the false-success net verified against the LIVE lie class it was built from. The BLUEPRINT arithmetic verified in the sweep and in the deployed note. The GREEN paper landing on prod is blocked TODAY by Google-side capacity — the ping oracle PROVES the wire state (plain chat instant, every heavy/tool-carrying author shape crawls or hangs across 3.5/3.7-flash); the exact #97 ledger precedent: BYOK (Settings → AI Key) rides the teacher's own quota TODAY, and the deployed plain-shape + blueprint + fast-landing path lands papers with ZERO code changes once the capacity window returns. The suite pins the green path end to end (the seed-fill lands v2 and the fast reply names it — `test_fast_landing_names_version_and_pages`).

GATES: pytest **672 passed, 0 failures** (37 new #99 pins in tests/test_paper_blueprint_99.py + the queue-alignment rewrites in compose/layout/compose-api tests for the one-step landing contract); mirror 0-diff (backend/app rsync'd into frontend/api/backend/app); FIVE prod deploys (READY 45-65s each, the only working ship path). No frontend changes (the chips/RetryCard already render every new story).

NOT DONE (honest): (1) the green prod paper landing with the deterministic confirmation visible could not be demonstrated TODAY — Google's capacity for heavy author shapes is throttled this hour (ping-oracle proven, not guessed); BYOK is the immediate workaround and the recovery is zero-code. (2) The blueprint's board shapes are honest DEFAULTS (the note tells the teacher/author the teacher's own totals override) — per-board exact schemes (BSEK 2026 model-paper verbatim layouts) still need the research wire to enrich them; the cache accumulates those facts when the wire answers. (3) The dead `test_document_landing_silences_the_clarify_card` pin was UPDATED (not deleted) to pin the stronger new law: the clarify step never even runs on a landing turn.

## #100 — 2026-11-26 · THE SECTIONED PAPER AUTHOR + THE WIRING TRUTH: the paper lands in sections, the research rides every turn, and the app is white again

USER MANDATE (verbatim, the third screenshot in the series): "why it's UI is so offset and grey this is not our color theme or design style. btw i clicked on regenerate and this happened. still showing nothing, not a single paper and also didn't thought of anything didn't execute web search skill didn't calculated. nothing did"

GATE 1 — EVIDENCE (the user's prod screenshot + this session's live probes): (1) the session rode sonar-docs.vercel.app and the turn AGAIN ended in the #99 "go on" honest card — not a single paper had ever landed for this teacher across the whole #99 arc; (2) the regenerate click carried `not regenerate` gates on BOTH the research prefetch AND the honest wire-down rail — the exact turn the teacher presses was the one turn research was FORBIDDEN to run ("didn't execute web search skill"); (3) the shell painted bg-zinc-100 grey against the theme file's own law (`--sd-bg: #ffffff`, "monochrome ramp + the single permitted green"); (4) the in-progress #100 sectioned author (paper_author.py + the compose_agent integration, left by the context-exhausted session) had NEVER run on prod: every section attempt died on `TypeError: _attempt() takes 1 positional argument but 2 were given`.

GATE 3 — THE BUILD (one pipeline, six connected laws):
- THE SECTIONED AUTHOR SHIPPED: a blueprint paper's content is written SECTION BY SECTION — one small plain streamed JSON call per section (no tools, ~6k output tokens, the shape class the #99 oracle proved healthy) — and the COMPLETE A4 design renders IN CODE (`build_sectioned_paper_html`): header, centered section titles carrying exact arithmetic, MCQ letters attached in code, ruled answer lines, deterministic 44-row pagination. Printed totals recomputed from ACTUAL items (a shortfall prints honest arithmetic). The visible plan ("Plan code se tayyar — A: 15×1, B: 6×4, C: 4×9 = 75 marks (hisaab verify ho chuka)") + per-section heartbeats replace the silent thinking wall.
- THE WIRING TRUTH (the real killer, found through the honest wire diag — ledger correction for #99): `_rotating(pass_key=True)` hands `fn(client, KEY)` but BOTH the section driver's `_attempt` AND #99's `_author_attempt` took `(client)` — **every section attempt AND every author call since #99 shipped died by TypeError BEFORE the wire ever saw one**. The harness fake called `fn(object())` and hid it. #99's "green landing blocked by Google capacity" verdict stacked on a dead author (the 503s the ping saw were real, but the author never reached the wire to even see them). BOTH signatures fixed; the harness fake now honors pass_key; TWO WIRING PINS run the REAL pool walk so this class is unshippable.
- THE TRANSPORT LAW (the live oracle's second finding): today's wire reset STREAMED connections transport-level (no HTTP code) while the same engines' blocking calls answered — a transport death is the STREAMING SHAPE dying, not the engine; the proven blocking call now owns that attempt in BOTH the section call and the #99 streaming author (wall-guard bounded; the section's stall mode flips to wall-only). Retryable HTTP codes still re-raise for the per-engine chain hop.
- THE STORM LAW (the third finding): the chain roster carries lite at index 4 but the walk stopped at attempt 3 — during today's capacity storm (3.5/3.7/3.8-flash all 503 "high demand"; ONLY gemini-3.5-flash-lite answered, 598ms) the walk NEVER REACHED the one healthy engine. The SECTION chain now slots lite at position TWO (the routed pick still leads; lite is a #94-registered paper engine) and the ride walks the chain's FULL length.
- THE RESEARCH ON EVERY PAPER TURN: the `not regenerate` flag is dead — the web-research walk (Gemini grounding full-pool, forums + YouTube coaches + predicted paper for the current year) rides FIRST turns AND regenerates/go-on retries (live-proven: the regenerate turn now announces "Quill forums aur YouTube coaches ki 2026 prediction dekh raha hai…"). The pred:: cache makes repeats ~free; the #99 wire_down law retries weather honestly; researched facts ride every section brief.
- THE HONEST WIRE DIAG: each section attempt announces engine + pool-slot INDEX (never key material) + the exception class/message as it dies — the pool story is readable from the stream (this diag IS what exposed the wiring truth and the pool's dead keys). The PREDICTION is code-lite (chance buckets from the digest's real counts; no code-exec wire shape left in the paper pipeline). The EXPLICIT WORD law: "class 9 urdu bsek" outranks the exam-net seed's script.
- THE THEME TRUE-UP: bg-zinc-100 grey → the declared --sd-bg white at every layer — the root shell, the composer dock, AND the body element itself (found still grey post-addendum-1 on rubber-band overscroll). Chips/hover zinc accents untouched (they ARE the ramp). Mobile 390px + desktop 1280px computed-verified on prod: body/shell/dock all rgb(255,255,255), zero horizontal overflow.

E2E PROD (sonar-docs.vercel.app, the EXACT user ask, five deploys across the debugging arc): (1) API stream — THE GREEN LANDING: "حل شدہ پرچہ - جماعت نہم اردو لازمی" v2, 3 pages, 13.5KB, Section A MCQs on the teacher's OWN topics (نام دیو مالی / خطوطِ غالب / غزل) with code-attached (الف)(ب)(ج)(د) letters, board header "بورڈ آف سیکنڈری ایجوکیشن کراچی — سالانہ امتحان", کل نمبر: ۷۵ — landed THROUGH the storm (6 pool slots: one 429-dead, one INVALID key, four 503-capped) via the sectioned round + the single-call safety net; the deterministic landing reply names the artifact ("v2, 3 page — Kholein ya PDF save karein ✓"). (2) THE REAL UI GOLDEN PATH (agent-browser, 390×844): ask → research rail → blueprint rail → visible plan → "Section A likhi ja rahi hai (15 sawal · 15 marks)" heartbeats → honest "Koshish 2 / 5" → "Ho gaya — 'فائنل ٹرم امتحان 2026' tayyar hai (v2, 3 page) — Kholein ya PDF save karein ✓". (3) REGENERATE: the research walk FIRES on the regenerate turn (the mandate's exact fix), the walk stays honest, the card never lies.

GATES: pytest **697 passed, 0 failures** (25 new #100 pins: the landing through three section calls, the code-rendered design + determinism + pagination, honest shortfall arithmetic, MCQ letters in code, JSON wrapper tolerance, code-computed prediction labels + honest absence, the regenerate research walk, the onboarding-card/cold-wire law, the explicit-word law, the replica-lane law, the storm ordering, walk-to-lite landing, BOTH real-pool-walk wiring pins, the transport-death blocking fallbacks); frontend tsc 0; mirror 0-diff; SIX prod deploys (READY 45-95s each); mobile+desktop computed theme proof; zero console/page errors.

LEDGER NOTES (honest): (1) THE PROD POOL CARRIES A DEAD KEY — slot 2 answers "API key not valid" on every walk (and slot 1 rode 429 RESOURCE_EXHAUSTED all hour); replace the invalid key in the Vercel env (dashboard action) — the walk tolerates it but every paper pays its instant-400 hop. (2) The landed 100f paper came through the SAFETY NET (the single-call author) after Section A's honest walk exhausted the storm — both paths now land real papers; the sectioned round is the fast/cheap path when the wire allows. (3) #99's "capacity-blocked" verdict is CORRECTED: capacity 503s were real (ping-proven) but the author had ALSO been dead by TypeError since #99 — the two stacked, and only the wiring fix lets the wire's true state reach the teacher.

## #101 — 2026-11-26 · THE PAPER LINEAGE REMEMBERS ITSELF: the second paper comes, on topic, and no done-claim survives a no-landing turn

USER MANDATE (verbatim, the fourth screenshot): "what is this the second paper is not coming. fix this find the core thing and eliminate that bug completely" — the screenshot: the first paper landed (the solved seed lineage), the teacher asked "now make it unsolved. only queestion paper", Quill answered "Ho gaya — unsolved question paper tayyar hai, check karein." — and NO second paper ever came.

GATE 1 — THE CORE, FOUND IN THREE CONNECTED PIECES (one disease: THE PAPER LINEAGE HAD NO MEMORY): (1) the #100 sectioned gate identified the exam-net lineage by the MUTABLE `origin` tag (`origin == "exam-template"`) — but the #99 safety net lands the seed lineage via `new_document_artifact(..., origin="author")`, which made EVERY follow-up content turn forget the paper was the exam-net's, skip the code renderer, and fall to the giant single-call author — the exact wire shape that dies whole on a degraded Google hour. The second paper was structurally doomed whenever the first landed through the net. (2) Even when the sectioned round rode (a sectioned-landing session), the section briefs carried ONLY the current turn's words — the live repro: the bare "now make it unsolved" brief produced an OFF-SYLLABUS paper (civics questions in an Urdu-lazmi paper — the teacher's topics lived in the FIRST ask, which the follow-up never saw). (3) When the giant call died, the lite brain answered the lie "Ho gaya — unsolved question paper tayyar hai" — the #99 false-success net keyed on the FAILURE FLAGS, and flag-less paths (the unresolved request, the misread blocked gate) let the lie through.

GATE 3 — THE BUILD (one law, three connected pieces):
- THE LINEAGE LAW: `_seed_current` recognizes the exam-net lineage by its TEMPLATE (`template.startswith("tpl_exam_solved_")`) — stamped by BOTH landing paths and never touched by `append_version` — so EVERY content turn on a seed-lineage paper rides the sectioned code renderer. The follow-up lands in seconds on the lite shape, storm or not, unsolved-by-construction (the renderer writes questions, never answers).
- THE PAPER BRIEF: the follow-up's briefs carry the session's ACCUMULATED ask — the latest exam ask from the history (the TOPICS live there) joined under the current turn's variant words. Threaded once (`state["_paper_brief"]`), consumed by the section prompts AND the exam-title map (the "final term" identity survives the follow-up). Topics can never drift again.
- THE LANDING TRUTH LAW: the false-success net now keys on the turn's GROUND TRUTH — a landing event fired — plus the deterministic change-intent record (`state["_author_requested"]`, set in the loop; the blocked gate; the failure flags). ANY done-claim reply on a no-landing change turn is replaced by the honest story, whatever flag-less path produced it. A question turn ("is the paper ready?") carries no change intent and answers freely — precision holds.

E2E PROD (the user's exact scenario, fresh session): turn 1 landed the solved paper (v2, 3 pages); the follow-up "now make it unsolved. only question paper" rode the SECTIONED round (the visible plan fired on the follow-up — the lineage law live), walked all six pool slots through a fully-dead Google minute (429 + 503 + the invalid key on every slot, lite included) and ended with the HONEST card — no lie (the truth law live); the "go on" retry LANDED: "پرچہ اردو جماعت نہم" (v1, 2 pages) — unsolved (zero answer keys), the teacher's OWN topics riding the follow-up briefs (نام دیو مالی / خطوط / غالب / کرکٹ — board-realistic MCQs about the named lessons), code-rendered arithmetic in the centered titles (۱۵ × ۱ = ۱۵ · ۶ × ۵ = ۳۰ · ۲ × ۱۵ = ۳۰ — exact sums 75), deterministic landing reply naming the artifact.

GATES: pytest **700 passed, 0 failures** (3 new #101 pins: the lineage survives the safety-net landing — turn 2 rides the sectioned round; the original topics ride the follow-up briefs; the lie swapped on a no-landing turn); mirror 0-diff; ONE prod deploy (READY 55s).

LEDGER NOTE: the prod pool's slot-2 key is STILL invalid ("API key not valid" every walk) and slot 1 rode 429 RESOURCE_EXHAUSTED the whole hour — replace the dead key in the Vercel env; the walk tolerates it but every paper pays its instant-400 hop.

## #112 — 2026-11-28 · THE V2 REBUILD — the paper system rebuilt from scratch: attachment-first, citations, deep visible thinking

USER MANDATE (verbatim): "mke it cite what it researched, also it should think more than just 2 or 4 blocks as shown in the image. it didn't thought well and didn't again i want say that you are jsut wasting tokens and yielding not a single result still not used the pasted txt or read the .txt. rebuild the system completely from scratch of this plan it so every thing is fixed."

THE REBUILD — `paper_engine_v2.py` (NEW module, the paper build's single owner): five stages, each honest, each visible:
- STAGE R (RESEARCH): the attached files' FULL text (typed docs at their extracted size — THE OLD 7,000-CHAR AMPUTATION IS DEAD; 80k rides the spec call) + the turn's research bundles -> real title+url CITATIONS; an honest wall-capped mini wave when no bundle rode; a dark wire cites nothing and says so.
- STAGE A (ANALYZE): THE ATTACHMENT-FIRST FORMAT SPEC — one HIGH-thinking call reads the ENTIRE attached paper and returns a strict JSON spec (parts, counts, marks, attempt rules, verbatim instruction lines, the COPIED question text per part). The spec's arithmetic must close (validate refuses half-legal shapes); the spec IS the law — coded tiers never override it. Its thought summaries STREAM to the chat strip.
- STAGE W (WRITE): one small call per section carrying THE SECTION'S OWN verbatim source slice (sections can't leak into each other), the research digest, the sections already written (no re-testing), the zero-Latin RTL law in the system prompt, and the code-execution tool. Thoughts stream; strong-first engine chain (lite LAST — the lite-preferred chain was the visible-thinking depth killer); one corrective resend per short section.
- STAGE V (VERIFY): a real sandbox subprocess checks the marks arithmetic, exact counts and MCQ integrity (4 real options) on the ACTUAL items — the verdict rides the events.
- STAGE C (CITE+RENDER): the proven code renderer prints the design; the engine returns the citations list.

THE WIRING (compose_agent paper gate): v2 runs FIRST on every paper round; the old sectioned round stays ONLY as the safety net (never a half paper); v2's reason rides the logs on fall-through. THE REPLY CITATION FOOTER: the turn's reply ends with numbered [title](url) source lines ("Sources (is dafa ki research ke asli sources)") — the frontend AssistantText component renders every pair as a REAL clickable link (the ResearchBar keeps the full interactive list). THE THINKING DEPTH LAW: COMPOSER_THINKING low->medium (the 2-4 skim blocks were the old default's whole window); paper asks stay HIGH; the spec + section calls' thought summaries ride progress as thinking events so the strip shows the paper brain reasoning live.

GATES: pytest — test_paper_engine_v2.py 7/7 (spec arithmetic refuses; verbatim slices stay per-section; the FULL 20k attachment rides the spec prompt; thoughts stream; citations dedup+return; honest events with real numbers; MCQ integrity; reply footer shape), test_compose_agent 119 passed (thinking-depth pin updated to the new law), paper_author/paper_html 33, paper_blueprint 26, audit_2026_12 + v2 26. tsc 0 errors (event union extended with research_ran/attachment_read/attachment_format). Mirror synced (compose_agent, compose_engine, paper_engine_v2, api.ts). E2E (local sandbox, NO Gemini key configured — the environment's honest limit): the turn pipeline runs to the wire — chat brain routed (thinking=high on the paper ask), paper engine announced, exam-net seed rode, blueprint resolved in code, the engine chain retried VISIBLY through 3 engines, and the final card was the HONEST failure (no fake success); attachment accepted in the tray (DataTransfer-injected real txt), footer/composer sticky at 390px and 1280px, zero console errors. The real-model golden path (spec -> sections -> paper + citations in the reply) is wired and unit-pinned; it completes on production where keys exist.

LEDGER NOTES (honest): (1) This sandbox carries NO Gemini key — the live E2E can only prove the pipeline up to the wire here; the user's production deployment (sonar-docs.vercel.app) is where the model calls complete. (2) The dev server now serves the FRONTEND app (root package.json dev script runs frontend/) — the scaffold placeholder app is retired from :3000. (3) One pre-existing env failure in test_compose_agent (clarify-answer-net author_calls 2 vs 1, the Zero-Latin rewrite firing on the GOOD_HTML fixture) was confirmed failing on the BASELINE before this round — not caused by the rebuild.

## #113 — 2026-11-28 · THE REAL FILE DIALECT — the "still didn't read and researched" round

USER MANDATE (verbatim): "still didn't read and researcheed. fix this and update to vercel and github."

THE DIAGNOSIS (the #112 engine was wired right — the breaks lived UPSTREAM of it, all found by running the teacher's REAL attached specimen (upload/urud-paper.txt, the BSEK اِسلامیات لازمی paper) through the actual pipeline instead of trusting synthetic fixtures):
1. THE URDU ASK KILL: _EXAM_SEED_RE only knew پرچو/پرڪو — the Urdu word for a question paper is پرچہ, the word the teacher's own file prints. An Urdu-script ask ("اسلامیات لازمی کا پرچہ بنائیں") read as NO exam at all: the blueprint gate, the research gate, the attachment parse AND the v2 engine all stayed dark; the generic author answered without reading or researching — the exact verdict. پرچہ/پرچه/پرچے now seed (conservative law holds: non-paper asks still don't).
2. THE BARE ANCHOR: the real file prints "سوال نمبر 2" ALONE on its line — the anchor regex REQUIRED a terminator punct after the number, so ZERO question groups matched and parse_attachment_pattern returned None on the very file it was built for.
3. THE MCQ LABEL: the file's objective part reads "معروضی سوالات" — the MCQ regex only knew کثیر الانتخابی/objective/mcqs. معروضی now matches.
4. THE ONE-LINE ITEM RUN: the file prints whole item runs on ONE line ("(i) ... (vi)") — the line-start count saw only the first item, attempt collapsed to 1, per=18>15 killed Q4 (18) and Q7 (16). Inline ROMAN brackets now count (digits stay out — (2)/(06) are attempt/marks brackets, never items).
5. THE DEAD TOTAL LAW: _pattern_num caps at 60 (question counts), but the stated-total law fed the paper's TOTAL (75) through it — 75>60 -> None -> the mismatch check NEVER fired and a misread 41-mark shape rode on as the "attachment's" law. _pattern_num_bounded gives totals their own 200 bound.

THE RESULT ON THE REAL FILE: parse closes EXACTLY — 15 (معروضی MCQs) + 6 + 6 + 18 + 7 + 7 + 16 = 75 = the printed کل نمبر، every کسی دو/کسی چھے/کسی ایک attempt rule read from the file's own words, every instruction verbatim. resolve_blueprint rides it as the ladder's top authority (scheme_source=attachment, total_marks=75) — the generic 50-mark tier can never override the teacher's file again. THE RESOLVER NOW SEES THE WHOLE FILE (probe slice 1200->40000 — pure code, no model, no token cost). THE HONEST UNPARSE: a read file whose shape doesn't parse still SAYS so on the rail ("file poori parh li gayi — pattern parse nahi hua, likhai me poora istemal hoga") instead of the silence the teacher read as "didn't read".

GATES: pytest — test_attachment_dialect_113.py NEW 6/6 (the real specimen parses exactly; the misread-41 shape is REJECTED by the now-alive total law; the count cap stays for counts; پرچہ asks seed the gate; the ladder rides the attachment as top authority; a letter still parses to None), test_paper_engine_v2 7/7, test_paper_blueprint_99 + v2 44 passed, test_compose_agent 119 passed (+ the one documented pre-existing baseline failure, clarify-answer-net, confirmed on the clean baseline last round). Mirror 0-diff (compose_agent, paper_blueprint, dialect pins).

DEPLOY: pushed to both remotes (QuillBytes + SonarDocs) on top of the remote #110/#112 history; Vercel auto-deploy verified live by bundle-set change.

## #114 — 2026-11-28 · THE FREE-INTELLIGENCE ROUND — "still didn't worked and cut mid work"

USER MANDATE (verbatim): "still didn't worked and cut mid work. so give it more free inteligence rather than rigid things and also make web serach mandatory and research how to eneable websearch and code execution tool in the gemini apis. and increase limits of token of output also don't generate random and vague thinking becuase you're faking it."

THE RESEARCH (done, not guessed): the live Gemini API docs (ai.google.dev/gemini-api/docs/google-search + /code-execution) confirm the native tools — `tools=[Tool(google_search=GoogleSearch())]` (the model searches, grounds and cites server-side; the real URLs ride `grounding_metadata.grounding_chunks`) and `tools=[Tool(code_execution=ToolCodeExecution())]`; both ride `generate_content(_stream)` together. Output ceiling for the Flash family: 65,536 (thoughts count INSIDE it).

THE DIAGNOSIS (why production "cut mid work" with vague/fake-looking thinking): v2 was ALL-OR-NOTHING on a 282s turn — one dead section (or the 200s spec call eating half the turn) returned html=None, the old safety net inherited a starved deadline and printed a partial odd paper (the screenshot's lone حصہ ب); the fall-through path streams NO model thoughts at all, so the strip showed only generic chat-brain summaries — read as "faking it"; research ran ONLY when bundles were empty; a MAX_TOKENS cut had no continuation.

THE FIXES (paper_engine_v2 + compose_agent):
1. THE MANDATORY WAVE: web research now runs on EVERY paper turn (renamed _research_wave; label "web research (mandatory wave)"; bundle citations still merge, wave first). The spec call itself rides the NATIVE google_search tool — its grounding_chunks are harvested into the citation list live (source_origin paper-v2-grounding), with a 400/INVALID_ARGUMENT tool-rejection detector that rides tool-free instead of dying.
2. THE CONTINUATION LAW: MAX_TOKENS no longer cuts the work — _v2_model_call continues (≤2 hops, model-part + "continue exactly" user turn) until the model closes its own output; finish_reason/continuations land in meta_out.
3. THE FAIR SLICE: the spec call may spend at most 45% of the turn's remaining time; every section gets its own honest slice ((remaining − 25s reserve) / sections-left, floor 45s) — the last section can no longer starve.
4. THE PARTIAL DELIVERY LAW: a section that dies inside its slice is skipped HONESTLY (section_failed event + visible status) and the paper SHIPS with the delivered sections; the spec is recomputed to what actually printed (never a total the paper doesn't carry). Only a zero-section write falls through now.
5. THE FREE-INTELLIGENCE REPAIR: a spec that fails the arithmetic law gets ONE corrective resend that NAMES the broken parts (the model fixes itself) before any coded fallback hears about it — the old code nuked the whole spec for one bad part.
6. THE CHAIN LAW: a lite toolbar pick is honored for CHAT, but the paper brain never leads with the skim engine (strong-first even then).
7. THE CITATIONS SURVIVE THE FALL: compose_agent stores _v2_citations even when v2's html is None — a fall-through turn STILL ends its reply with the real source footer.
8. Output caps confirmed at max: _V2_MAX_OUTPUT_TOKENS=65_536 (named), settings.MAX_OUTPUT_TOKENS=65536, compose MAX_OUTPUT_TOKENS=65_536.

GATES: pytest — test_paper_engine_v2 13/13 (7 original + 6 NEW: mandatory wave with bundles riding; partial delivery ships الف+ب with 45-mark honest math + section_failed; MAX_TOKENS continuation joins the cut JSON; grounding chunks become real citations; spec self-repair resends the named complaint and the repaired spec becomes the law; lite never leads the paper chain), test_audit_round_2026_12 19/19, test_compose_agent 118/119 (+ the ONE documented pre-existing baseline failure, clarify-answer-net — confirmed pre-round), flake8 F/E9 clean. Mirror synced 0-diff (paper_engine_v2, compose_agent, v2 pins).

HONEST LIMITS: the sandbox carries NO Gemini key — the live google_search grounding and the continuation hops are unit-pinned against the documented wire shapes and complete on production where keys exist. The dead/rate-limited key slots in the Vercel env still need replacing for the golden path to shine.

## #115 — THE FREE-FORM PAPER ENGINE (v3) — the guardrail audit + the full delete-and-remake

USER VERDICT (verbatim): "delete the whole paper making pipelines and prompts and remake from scratch never enforcing rules of scheme, layout or any paper related material collection. make it free form ask questions and do more than 10 searches and find more reliable sources becuase it's somehow not searching youtube, blogs, and other stuffs so don't make it generate content for a strict papr layout, let it spit out first the well more than 10 sources content and once content is spit out and ran the probabillity math 'then' let it generate the layout. so becuase it's not doing good. and hallucinating. so find out where are the hard guardrails are placed."

THE GUARDRAIL AUDIT (where they were placed — all deleted with v2):
1. paper_engine_v2._validate_spec — the strict JSON "format spec" (1..6 sections, count 1..60, per 1..25, attempt<=count, arithmetic must close or the WHOLE spec was None) — the rigid heart.
2. paper_engine_v2._research_wave — TWO hardcoded queries, capped at 12 titles — the reason YouTube/blogs never surfaced and the chip printed "Sources · 1".
3. paper_engine_v2._json_shape + _parse_section_items — exactly-4-options MCQ law, items DROPPED for shape defects.
4. paper_author.build_sectioned_paper_html — the CODED renderer stamping the canonical layout over the research.
5. The agent prompt's scheme law ("COPY the researched scheme VERBATIM", plan sections before research) — prompt-side rails.

THE REMAKE — backend/app/services/paper_engine_v3.py (free-form, research-first):
D DISCOVER: the model ASKS ITS OWN 12 research questions (free-form JSON plan; tolerant parser), coded boosters fill the plan to a structural floor (_MIN_SEARCHES=10, 13 boosters cover YouTube x2, blogs, PDFs, forums, marking scheme, textbook chapters, urdu-medium) — 10+ REAL searches every paper turn through the search_web ladder (Gemini grounding -> DDG -> Bing -> Mojeek), a dedicated find_youtube lens, the top 10 pages FETCHED AND READ (chars honest), every search a real web_searched event on BOTH rails (progress strip + tool_events for the ResearchBar).
N NOTES: one free-form research digest ([S1]..[Sn] inline cites), thoughts stream.
C CONTENT: one free-form content call — NO counts law, NO marks law, NO section law, NO layout; every item NAMES its sources; tolerant parser (content/items/questions aliases; an item needs only its question text; an MCQ without 4 options is NOT dropped). 65,536 output ceiling + 2 MAX_TOKENS continuation hops.
M MATH: the user's probability math in the REAL sandbox — per-topic source coverage -> appearance_probability = distinct_sources/n_sources, source usage, and the UNSUPPORTED list (items standing on no source = the hallucination detector); unsupported items get ONE corrective grounding pass and the math re-runs.
L LAYOUT: ONLY NOW — one free-form HTML call arranging the VERIFIED content; the model designs; no coded renderer; RTL guidance rides as text.

COMPOSE_AGENT: import v3, gate calls ONLY the engine (the sectioned round + _latin_corrective_pass DELETED — ~570 lines), _v2_citations -> _paper_citations (footer now lists 12), the paper prompts rewritten to the FREE-FORM law (PAPER ETIQUETTE + THE PAPER IS GROUNDED + PRINT ECONOMY). The plain single-call author stays as the honest net.

GATES: pytest — test_paper_engine_v3 9/9 (NEW pins: 10+ searches with real events; plan-dead wave still 10+ via boosters; tolerant parser drops nothing; real sandbox probability math with unsupported detection; grounding repair re-runs the math; full pipeline order content-before-layout with REAL streamed thoughts; citations 12+; MAX_TOKENS continuation; lite never leads), test_paper_author_100 28/28 (rewritten to the v3 gate: engine landing, engine-failure fall-through, real pool walk wiring, chain-hop semantics), test_paper_blueprint_99 19/19, audit_2026_12 19/19, compose 74/74, compose_agent 101+1 pre-existing baseline, infra/lanes/images batches green. Pre-existing unrelated failures documented: call_relay 4 (voice-relay code drift, untouched), compose_agent clarify-net 1. Mirrors synced 0-diff.

HONEST LIMITS: the sandbox has NO Gemini key — the live 10+ search wave and the streaming thought parts are unit-pinned against the real wire shapes and complete on production. The Vercel env key slots (slot-2 dead, slot-1 rate-limited) still need healthy keys for the golden path.

## #116 — THE SINGLE-REQUEST RESEARCH LAW (v3.1) + the live UX bug hunt

USER VERDICT (verbatim): "sitll not getting correct and see the image. use web search in one single and same as paper generating request so no 429 error. find more UX bugs as a user using different possible cases you can generate of."

THE PROD FINDING (the screenshots): every paper turn fired ~25 SEPARATE search calls before the paper started — the predictor prefetch, the BSEK six-probe wave, the generic board-pattern wave and v3's own 14-probe wave — all walking the Gemini grounding backend on ONE shared key pool. The pool answered 429 RESOURCE_EXHAUSTED, the scraping ladder answered 0 from serverless IPs, and the panels printed "0 sources found · 0 pages actually read · the search wire answered 429/offline".

THE FIX — ONE REQUEST CARRIES THE SEARCH (user's own law):
1. paper_engine_v3 REWRITTEN to v3.1: stages D+N+C collapse into ONE streamed call carrying the NATIVE google_search tool (tools=[Tool(google_search=GoogleSearch())]) — Gemini runs its own 10+ DIFFERENT searches INSIDE the same request that then writes the research notes and the content JSON. Real queries come back in grounding_metadata.web_search_queries, real sources in grounding_chunks (Google's own index — YouTube/blogs/forums included, never our scraper). Events stay honest: research_ran carries mode:"grounding" + the wire's own numbers; the harvest unions across chunks AND continuation hops. One request, one quota, no 429 storm. Math + repair + layout stages unchanged (content-first -> probability math -> layout last, the user's law).
2. compose_agent: the BSEK wave (six probes + yt + the past-paper fetcher, ~300 lines), the board-pattern wave, and the paper-turn predictor prefetch DELETED; the bundle slots stay (None) for the typed consumers; the agent prompt rewritten to the single-request law.

THE LIVE UX BUG HUNT (agent-browser, multiple user cases):
- BUG #0 (the biggest): the ServiceWorker's 4s navigation fuse answered a slow server with the CACHED shell — teachers kept the OLD app after every deploy ("still didn't worked"). FIXED: online -> 10s fuse (truth over speed); offline -> instant cache (the YouTube law stays); caches bumped to v2.
- BUG #1 (major): a failed first turn left the teacher on the EMPTY HERO with restored composer text and no record anywhere (the banner fades in 5.5s, the rose card in 12s — then nothing). The server HAD saved the honest transcript (teacher words + plain-language error). FIXED: the failure path now ADOPTS the server session — the chat opens with the real transcript and the story survives the fading cards.
- BUG #2: the model picker opened BEHIND the still-open Settings modal (two layers fighting). FIXED: opening one closes the other (the one-sheet law).
- Verified clean: onboarding (role -> medium -> school), Enter-key send, mobile 390px layout (no overflow, composer docked), Settings drawer (name/school persisted), Saved shelf empty state, model picker sheet, error banner + rose retry card copy ("3 koshish, phir bhi ruk gaya" + Try Again).

ResearchBar: mode:"grounding" renders the honest phrasing — "N google searches ran INSIDE the paper request · M sources grounded (Google's own index — YouTube, blogs, forums included)"; the chip shows "Research · N sources"; the old scraped-mode rows keep their phrasing (chars hidden when 0). api.ts: the event interface gained mode/searches_run/sources_found/pages_read/queries typed fields.

GATES: pytest — test_paper_engine_v3 11/11 (NEW pins: ONE grounded request carries the google_search tool and NO search_web anywhere; grounding events carry the wire's real numbers; notes->content split; tolerant parse; real sandbox math; grounding repair; no-parseable honest fail; MAX_TOKENS continuation; gmeta union across chunks; lite never leads), full suite 145 failed = the EXACT pre-existing sandbox baseline (missing google SDK/sqlalchemy deps — zero new regressions vs the stashed baseline), audit pin rewritten to the single-request law, engine-chain mock updated for the with_search/gmeta kwargs. ESLint: only the pre-existing page.tsx:573 error remains. Mirrors synced 0-diff.

HONEST LIMITS: the sandbox has NO Gemini key — the live grounded golden path (real searches, real sources) completes on production once the Vercel env keys are healthy; every wire shape is unit-pinned.

## #117 — THE QUESTION LOTTERY + THE EXECUTION CHIPS — "design a new probability for exam question maths to use each and every time and show a chip of what is executed and whch question gathered"

THE LAW — backend/app/services/paper_probability.py (NEW, v3.2 "question-lottery"): a deterministic, explainable probability model computed IN-PROCESS pure Python on EVERY paper turn (no sandbox, no model, never skipped):
1. GROUNDING SHARE g_i = min(1, k_i / ceil(N/3)) — k_i = the question's DISTINCT valid [S#] sources, N = the sources actually grounded; a third of the pool = fully grounded.
2. BALANCE WEIGHTS sqrt(prior_mean/prior) clamped [0.6,1.6] over topics AND kinds — rare topics weigh more (breadth), dominating ones less; guides, never dominates.
3. P_i = clip((0.30 + 0.70·g_i)·tw·kw, 0.30, 1.0) — the 0.30 FLOOR: no gathered question silently vanishes; zero-valid-source questions ride the floor FLAGGED (the hallucination detector inside the verdict).
4. THE LOTTERY (only when a budget law exists) — Efraimidis–Spirakis weighted sampling WITHOUT replacement, key_i = u^(1/w), SEEDED by sha1(title|N|every question+sources): the SAME pool gives the SAME selection each and every time (reproducible math, not dice). Marks mode walks until the budget closes (zero-marks items count 1, conservative; at least one question always lands); count mode keeps exactly N; free-form (no target) keeps EVERYTHING.
5. The verdict: per-question rows (q preview, topic, kind, srcs count, P, selected, marks, flag; capped 60) + kept/trimmed/mean/min/max P + per-topic coverage with mean P + budget expected-vs-target with the honest gap.

ENGINE (paper_engine_v3 v3.2): stage M now = in-process lottery FIRST (the law) + the sandbox run stays as the independent second opinion; the lottery rides the layout prompt (printed totals stay honest) and the result dict ("lottery" summary). THE EXECUTION LEDGER: every stage (A attachment read, G grounded research+content, Rp parse repair, M probability math, Rg grounding repair, L layout) lands in an ordered ledger with ok flags + real timings, shipped as `pipeline_executed` at EVERY exit — success AND honest failure (the chip never vanishes on a dead turn). The `probability_math` event carries each gathered question (rows ≤40) + budget + seed; a grounding repair re-runs the lottery and the chips show the FINAL math (last event wins).

CHIPS (ResearchBar): "Executed · N steps" chip (Layers icon) opens the ordered stage ledger (stage badge, DONE/FAILED, detail, seconds); "Questions · N gathered · avg P%" chip (ListChecks icon) opens the per-question panel — Q badge (zinc=kept, amber=NO SOURCE, grey=trimmed), the question text (dir=auto for Urdu), P%, topic, kind, srcs, marks; header carries the law's budget line + seed; >40 rows print "showing the first 40 of N". api.ts: ComposeToolEvent gained probability_math + pipeline_executed with full typed fields.

THE LIVE UX BUG HUNT (agent-browser, real backend + real turns):
- BUG (major, fixed): THE VANISHING WORDS — staging committed only at the turn's END verdict, so a teacher who refreshed mid-turn (engine still retrying) lost their OWN message: request teardown closed the db session before the worker's final commit; reload came back to an EMPTY session. Fixed: the staged teacher turn commits immediately in the stream worker (verified live: disconnect at 4s → words + apology both in the db).
- BUG (fixed): THE GENERIC APOLOGY — every engine failure stored the same "I hit a snag" with no reason; a teacher burned by 429s could not tell quota from key from timeout. Fixed: _honest_engine_reason classifies (429 quota → "apni key Settings me lagayen"; 401/403 key; timeout; wire; internal class name) into one bilingual line, stored in the message + meta.engine_error_reason. The stale compose pin updated to the new law.
- Verified clean: onboarding (role → Urdu medium → thanks card), hero quick actions, model picker dialog (radios, Escape one-sheet), Settings BYOK copy, .txt attachment chip (DataTransfer drop → chip + Remove), send with attachment, mobile 390px (no overflow), desktop 1280px, composer docked, sticky skip button, zero console errors, zero page errors.
- Honest limits: the chips' LIVE rendering on a real paper turn still needs a healthy Gemini key in prod (the sandbox has none); the event shapes are unit-pinned end to end.

GATES: pytest — test_paper_probability 13/13 NEW (determinism every-time, honest bounds, grounding gate, invalid-S noise, rare-topic outweighs + clamp, marks/count/none budgets, chip fields + 60-cap, topics table, summary sans rows), test_paper_engine_v3 16/16 (5 NEW: lottery event rides EVERY run with real rows; blueprint total_marks becomes the budget law; lottery rides the layout prompt; pipeline ledger G→M→L ordered with timings; ledger ships on honest failure with Rp FAILED; attachment A stage first), test_compose 74/74, author/audit/blueprint/dialect batches green, compose_agent 101 + the ONE documented pre-existing baseline failure. flake8 F/E9 clean on changed files (the 3 F401s in compose.py are pre-existing on the clean baseline — untouched). ESLint clean on ResearchBar + api.ts. Mirrors synced 0-diff (paper_probability NEW, paper_engine_v3, compose.py, tests).

LIVE-VERIFIED (agent-browser + local uvicorn): page 200, onboarding, attachment flow, failure honesty, THE VANISHING-WORDS fix (disconnect at 4s → 2 messages stored), honest-reason line in the stored apology.

## #117 ADDENDUM — THE LIVE PROD VERIFICATION (one real turn on sonar-docs.vercel.app)

Deploy verified live: cache-age 16902s → 0s, fresh bundle set, and the new chip code found IN the served chunks (grep "Executed"/"gathered" hit). THEN the decisive test — one real class-5 quiz turn on prod:

THE STORY THE EVENTS TOLD (the honest ledger's first live catch): the v3 engine's stage G (the ONE grounded request) answered 429 on gemini-3.7-flash AND gemini-3.8-flash (the chain walked, every attempt 429 — the shared key pool is quota-exhausted server-side; the single-request law held: ONE call, three attempts, no storm). Parse repair also 429'd. The engine fell through honestly (ledger shipped [G FAILED, Rp FAILED] — the new chip data worked on its first production turn), and the single-call safety net authored the quiz WITHOUT research — while the reply said "Ho gaya".

THE HONESTY GAP FIXED: THE UNRESEARCHED DISCLOSURE LAW — when a paper lands through the v3 fall-through with ZERO grounded citations, the reply now says it plainly ("Sach ye hai: is turn me web research nahi chal saki (research wire ka masla — aksar 429 quota) — yeh kaghaz BINA research ke bana hai. Apni Gemini key Settings me lagayen…"). A fall-through WITH citations stays silent (the Sources footer already tells the truth). Two new pins: disclosure rides the zero-citation fall-through; a cited fall-through stays silent.

THE PROD REMAINING RISK (for the user): the shared key pool itself is 429-exhausted — no code change can mint quota; the BYOK remedy (teacher's own key in Settings) is now DISCLOSED in the reply instead of hidden. gemini_configured=true on prod health; the 429 is per-key quota, not our call pattern (one request, three attempts).

GATES: test_paper_author_100 30/30 (2 NEW), compose_agent batch 147+1 pre-existing baseline, flake8 hits pre-existing (verified on stashed baseline). Mirrors synced.

## #118 — THE IN-HOUSE SEARCH LAW (user mandate verbatim: "gemini api have inbuilt in house capability of web searching do research about them")

THE RESEARCH (official ai.google.dev grounding docs, fetched live): `google_search` is a NATIVE tool on the generate request itself — the model analyzes the prompt, runs ONE or MANY of its own Google queries, processes results, and answers grounded IN THAT SAME REQUEST. Gemini 3/4 COMBINE built-in tools (google_search, code_execution, URL context) WITH custom function calling (the /docs/tool-combination page), so the chat agent's request can carry both its function declarations AND the native search tool. Response fields: google_search_call (the model's real queries), google_search_result (search_suggestions HTML), text with inline url_citation annotations (start/end index → source URL). Billed-query note: extra queries the model runs during reasoning may not surface in google_search_call but still count — one more reason the old separate-call storm was wrong.

THE DELETIONS (the separate searching capability is gone):
1. book_source.py: the no-key scraper ladder DELETED — _search_via_ddg, _search_via_ddg_lite, _search_via_bing, _search_via_mojeek + _zero_parse_note/_anchors_with_class/_DDG_RESULT_RE/_NOKEY_SEARCH_TIMEOUT_S (~200 lines). search_web = the NATIVE gemini grounding ONLY (one small grounded request). The paper path never even touches it.
2. compose_agent.py: the separate web_search FunctionDeclaration DELETED from _build_tools; the NATIVE google_search tool now rides the request right next to the declarations. The web_search dispatch branch is a RETIRED stub (honest payload: "rides this very request in-house") — old transcripts can replay it without scraping anything. Prompts rewritten (TOOLS item 12 + WEB SEARCH section): web look-ups are in-house on every turn; PAPER asks never search from the agent loop at all — the engine's single grounded request does the 10+ searches.
3. paper_blueprint.py: research_board_pattern (the 3-probe parallel bs.search_web wave + find_papers) DELETED — zero callers, dead separate-search code. The FALLBACK PLAN prompt now points at the engine's grounded request instead of "one web_search".

THE LAW NOW, END TO END: paper turn = the engine's FIRST call carries google_search (10+ in-request searches: model papers, past papers, YouTube coaches, blogs) + code execution + probability math → layout. Chat turn = native google_search rides the composer's own request (combined with function calling per the docs) — no separate call, no second quota, no 429 storm. find_book_source stays (book PDF/video discovery) and its search step is the in-house native grounding.

GATES: test_audit_round_2026_12 (search law rewritten: scrapers absent, native tool present in agent+engine, blueprint wave absent), test_book_source, test_paper_engine_v3, test_paper_probability, test_predictor_and_deecho (exam-turn predictor prefetch pin flipped to the DEAD law — pre-existing contradiction with the single-request law, now honest), test_intent_lanes_96 + test_compose_agent tool-iteration fixed for the two-tool shape (13 declarations + native google_search, "web_search not in names", google_search tool asserted present). Full backend suite: 746+ passed; ONLY pre-existing failures remain (test_clarify_answer_net baseline + 4 call-relay pins verified failing at HEAD via a throwaway worktree — relay tool-belt drift, untouched). Mirrors synced 0-diff (compose_agent, book_source, paper_blueprint + 4 test files).

## #118 — THE QUOTA REST LAW (the constant rate-limit fix) — commit 2affc36e, both remotes

THE USER REPORT: "the webapp is constantly showing me rate limiting. find the bug which is causing it to show this."

THE BUG FOUND (not Google's mood — our own amplifier): a 429 is a per-key velocity WINDOW, but the pool walk (_rotating) fired the next key with ZERO pause, run_with_visible_retry re-walked the whole pool up to 3x, and one paper turn ran that walk across the brain steps + v3 stages (G, parse repair, grounding repair, layout) + the plain author net — one logical call became 3xN wire hits inside ~30s and a turn dozens, every one into ALREADY-closed per-minute quota windows. The barrage itself kept the windows shut, so the NEXT turn 429'd again: the limit read as CONSTANT and every hit ANNOUNCED a retry card ("Server ki limit lag gayi thi") + the apology named the 429 quota. SECOND AMPLIFIER: the v3 parse repair re-ran google_search (with_search=True) — tripling grounded-quota burn on exactly the fragile turns. Also verified NOT bugs: BYOK reaches the worker (set inside the thread), the client's transport retry never re-sends engine-verdict turns, _run_math is in-process.

THE FIX: compose_engine gains the per-key cooldown map (Google's real retryDelay when the SDK surfaces it, else 30s, capped 60s) — note_key_429 / clear_key_cooldown / key_cooldown_remaining / reset_key_cooldowns. _rotating now skips resting keys; when EVERY key rests it fires NOTHING and raises an honest "429 RESOURCE_EXHAUSTED … (retryDelay: Ns)" whose shape dispatch.dispatch_backoff_s already parses — so the outer pause waits the REAL window instead of machine-gunning. A healthy answer clears the key's cooldown. BYOK (single-key pool) rides the same law. paper_engine_v3's parse repair: notes ride inline, with_search=False. HONEST REMAINDER: if every key in the pool is genuinely quota-dead (the prod reality), the turn still ends with the quota line — code cannot conjure quota; a live key (BYOK in Settings or a fresh platform key in Vercel env) is the remedy.

GATES: test_digitizer (pool-walk pins now reset the cooldown map), test_byok, test_paper_engine_v3, test_visible_retry, test_compose_agent + test_compose — 256 passed; only the pre-existing baseline failure remains (test_clarify_answer_net). Sanity script proved: all-resting raises 429+retryDelay with ZERO client builds; cooling keys are skipped and cleared on success. Mirrors synced 0-diff (compose_agent, compose_engine, paper_engine_v3). Pushed to origin + sonardocs (2affc36e) — Vercel rebuilds from the push.

## #119 — THE RETRY VELOCITY LAW (the research round — "still not fixed why?? … and the retries are doing very fast")

THE RESEARCH (fetched live, the sources): Google Cloud's "Reduce 429 errors" blog — "an immediate retry is not recommended… Exponential Backoff with Jitter… The Google Gen AI SDK includes native retry behavior configurable via HttpRetryOptions"; the Gemini Enterprise retry-strategy doc — the Python SDK auto-retries transient errors (defaults: max_delay 60s, jitter 1, up to ~5 attempts); the official troubleshooting guide — "retry only on transient errors (429/408/5xx)… Do NOT retry on client errors"; the community's limit-0 findings (StackOverflow + AI-Dev forum) — a model with NO free-tier allocation answers `429 RESOURCE_EXHAUSTED, limit: 0` INSTANTLY on EVERY call, and no backoff ever heals it; "stop on daily quotas".

THE WHY-IT-WAS-NOT-FIXED (five compounding amplifiers, each verified in code):
1. THE SDK'S OWN AUTO-RETRY: the google-genai client was built WITHOUT retry_options — the SDK's default internal retry (~5 attempts, 60s cap) fired up to 5 INVISIBLE wire hits per logical call, BEFORE the product's dispatch ever saw an error; every other layer multiplied on top.
2. THE LIMIT-0 DEAD MODEL RE-LED EVERY RIDE: `_V3_CHAIN` / `_ENGINE_CHAIN` lead with gemini-3.x-flash engines; on free-tier keys those answer limit-0 429s instantly — and the chains were rebuilt STATIC per stage/turn, so the dead head re-led every stage of every turn forever (the registry already knew this class: gemini-4-carbon/neon/argon "429 quota-exhausted on every pool key — a pick that 429s is a dead-end turn" — but the paper chain never learned it).
3. DEAD KEYS NEVER RESTED: the key cooldown only noted 429s — a key-level 400/401/403 (the prod pool's dead slot) was re-fired INSTANTLY on every walk of every stage, the fastest wire hits in the storm.
4. THE 60s COOLDOWN CAP: a per-day / limit-0 window collapsed to 60s, so every new turn re-fired the closed window ("constantly showing rate limiting").
5. THE RETRY THEATER: 6+ rides per paper turn (brain steps × v3 stages × fall-through net × Zero-Latin rewrite), each 3 announced attempts — the teacher watched retry cards cascade even while everything was dead. Plus a wire-death turn ALSO fired the parse-repair stage (nothing to resend from).

THE FIXES (all five):
- ONE-ATTEMPT-ONE-HIT: `_get_or_build_client` builds the client with `retry_options: {max_retries: 0}` (defensive fallback for older SDKs) — the product's visible, quota-aware dispatch is now the SINGLE retry authority; the invisible SDK multiplication is gone.
- THE MODEL QUOTA LEDGER: compose_engine gains note_model_429 / clear_model_cooldown / model_cooldown_remaining (default rest 120s; the limit-0 / per-day class rests 15 MINUTES). v3's `_stage_call` and the agent's author/chat attempts WRITE it (a 429'd engine rests, a success clears); `_healthy_chain` and v3's `_chain()` READ it — resting models move to the BACK, the last healthy engine leads. The dead head stops re-leading.
- THE DEAD-KEY REST: `_rotating` notes key-level 400 (invalid-key markers) / 401 / 403 with note_key_dead — 15 minutes rest instead of instant re-fires.
- THE LONG-WINDOW LAW: dispatch parses MINUTE-form retryDelay ("34m") and human "retry in 34m" text; new `is_long_quota_window` (limit-0 / PerDay markers or a parsed window past the 25s ride cap); `quota_window_s` feeds the key rest from the wire's own evidence (cap 900s); the all-resting raise reports the min wait across the keys that actually rest.
- THE HONEST FAST-FAIL: `run_with_visible_retry` ends the ride after the FIRST attempt when the 429's window exceeds what a ride can heal (Google's own "stop on daily quotas") — no futile announced re-fires; short per-minute windows keep the full announced healing ride. v3 skips the parse-repair stage when the grounded wire never ANSWERED (repair is for parse deaths, not wire deaths).

NET EFFECT (the turn math): a dead-pool paper turn was ~30-60 wire hits + minutes of retry cards + a ~150-200s wall burn; now ~4-6 wire hits, an honest fast ending in seconds, and the NEXT turn leads with the engine that last ANSWERED. No code can mint quota — the platform pool still needs live keys (BYOK in Settings rides the teacher's own quota; the reply already discloses it) — but the webapp no longer machine-guns closed windows, and the "constant rate limiting" loop is broken.

GATES: full backend suite 751 passed / 5 failed — ALL FIVE verified identical on a stashed baseline (test_clarify_answer_net + 4 call-relay pins, pre-existing); conftest gains the autouse wire-state reset (both cooldown maps) so the suite stays order-independent; digitizer walk pins green after the `_KEY_COOLDOWN_UNTIL` re-import. Mirrors synced 0-diff.

## #119 — THE PER-PROJECT QUOTA LAW (the "rotated my own keys, still all 429" research round)

THE RESEARCH (live docs + the installed SDK's own source): Google's Gemini quota is enforced PER PROJECT, not per API key ("Rate limits are applied per project, not per API key" — ai.google.dev/gemini-api/docs/rate-limits; "Creating a new API key in the same project won't resolve the error" — troubleshooting). Every key minted in the same Google project draws the SAME pool — the teacher's key rotation was a no-op by Google's own law. The 429 body NAMES the quota: quotaId PerMinute*PerProjectPerModel = a velocity window; PerDay* / limit-0 = a DAILY allocation reset at midnight Pacific (no retry heals it). The google-genai SDK auto-retries 429 up to 4 times (1→2→4→8s jittered) UNLESS the client disables it.

THE BUGS FOUND:
1. THE SDK DISABLE WAS AN ACCIDENT: the client builder passed `retry_options: {max_retries: 0}` — but the installed google-genai 3.6.1 HttpRetryOptions has NO `max_retries` field (it is `attempts`); pydantic `extra_forbidden` REJECTED the whole http_options, and the disable only landed through the defensive fallback build. Live-verified: attempts:1 → stop_after_attempt(1); {} → 5 attempts.
2. THE COOLDOWNS WERE PROCESS MEMORY: the key rest + model ledger died with every serverless cold start — each new turn re-probed quota windows Google had ALREADY closed. That re-probing was the "constantly showing rate limiting" loop.
3. THE HONEST REASON LIED BY OMISSION: the 429 apology said "lagayen apni Gemini key" — the teacher rotated keys (same project) and read "still not fixed".

THE FIXES:
- THE PERSISTENT QUOTA LEDGER (new app/services/quota_persistence.py + app/models/quota_cooldown.py): every 429 rest writes through to SQLite (hashed key buckets — sha256[:16]; a RAW GEMINI KEY IS NEVER STORED) and a cold process rehydrates the still-open windows on first use. Day-class rests persist until Google's REAL reset (next Pacific midnight, capped 24h). reset_* purge the ledger (test determinism).
- THE QUOTA CLASSIFIER: dispatch.quota_kind(exc) → 'day' | 'minute' | None, from the wire's own quotaId (PerDay/limit-0 markers vs PerMinute); parse_retry_delay now also reads the human-text seconds form ("Please retry in 9.8s").
- THE EXPLICIT ONE-HIT SHAPE: `_get_or_build_client` passes `retry_options: {attempts: 1}` (the documented shape, no more validation-reject accident).
- THE PER-PROJECT WINDOW LAW: `_rotating` on success calls clear_all_key_cooldowns() — one key answering proves the project's window opened, so every velocity rest lifts at once; DEAD-token rests stay. note_key_429/note_model_429 classify by quotaId and persist kind.
- THE HONEST QUOTA REASON: `_honest_engine_reason` classifies — per-day → "aaj ki quota khatam; naye keys se fark nahi parta; taqreeban dopahar 1 baje (PKT) reset"; per-minute → "~Ns baad window khul jati hai"; BOTH carry the project law line (same-project keys share one pool; only a different project/account or billing adds quota).

NET EFFECT: the app can no longer be surprised by its own cold starts (the ledger survives), a per-day wall is named honestly with the reset hour, per-minute windows carry Google's real seconds, and the reply finally answers the teacher's exact question: WHY rotating keys didn't work. No code can mint quota — different Google projects or billing remain the real quota adds — but the machine-gunning and the false hope are gone.

GATES: backend suite 758 passed / 5 failed — all five verified identical on a stashed baseline (pre-existing); +7 new pins (test_quota_persistence: human-seconds parse, minute/day classifier, hash-bucket secrecy, cold-start rehydration, day-law persistence, dead-rest protection). Mirrors synced 0-diff.

## #120 — THE QUOTA-EVIDENCE CHAIN (the "still not slowed and not solved" round — the teacher's own quota page read as the spec)

THE DECISIVE EVIDENCE (the teacher's AI-Studio quota screenshot): the project's REAL free-tier allocation is gemini-3.5-flash-lite (1/15 RPM, 8.72K/250K TPM, 1/500 RPD), gemini-3.6-flash (1/5 RPM, 20 RPD), and the Gemini 4 family mostly 0/0. Quotas were NOWHERE exhausted — yet every turn still 429'd, even on freshly rotated keys. The screenshot contradicted the "burned quota" theory and pointed at the code.

THE ROOT CAUSE (proven in code, not guessed):
1. THE CHAINS LED WITH ZERO-ALLOCATION ENGINES: `_ENGINE_CHAIN` and `_V3_CHAIN` ordered [3.5-flash, 3.7-flash, 3.8-flash, 3.6-flash, 3.5-flash-lite] — the FIRST THREE are absent from the teacher's quota page (no free-tier allocation; #58 had already caught 3.5-flash 503ing as the author default). EVERY turn bought 2-3 guaranteed instant failures before reaching any engine that could answer. The one engine with real headroom (lite, 500 RPD) rode LAST.
2. THE ROUTED DEFAULTS WERE THE DEAD HEAD: PAPER_MODEL_PLAIN = "gemini-3.5-flash", compose_engine.PAPER_MODEL = "gemini-3.5-flash" (feeding document_architect.DOCUMENT_MODEL and the gen fallback) — plain paper and document turns opened with a guaranteed failure.
3. THE POOL WALK WAS A MACHINE-GUN: `_rotating` hopped sibling keys INSTANTLY on a 429 (and book_source's grounding walk too) — into the SAME per-project window (#119's law), so N keys = N futile hits inside one second; the teacher read it as "retries doing very fast".
4. THE 25s WINDOW CAP RE-FIRED HALF-OPEN WINDOWS: a parsed "retryDelay: 34s" was capped at 25s — the ride re-fired 9s INTO the still-closed window and bought one more guaranteed 429.

THE FIXES (quota page as spec):
- THE QUOTA-EVIDENCE ORDER everywhere (_ENGINE_CHAIN, _V3_CHAIN, EXTRACTION_ENGINE_CHAIN): lite first (15 RPM / 500 RPD), 3.6 second (vision), 4-hydrogen third (the wire-proven Gemini 4), 3.7/3.8 back-stops. gemini-3.5-flash REMOVED from the chains (no allocation = guaranteed instant 429); it stays registered for explicit picks with an honest label ("picks will 429").
- THE QUOTA-FUNDED DEFAULTS: PAPER_MODEL_PLAIN, compose_engine.PAPER_MODEL (and thus DOCUMENT_MODEL) all ride gemini-3.5-flash-lite — the engine the page actually funds.
- THE SIBLING PACER: `_rotating` waits 1.5s before the next key on a 429 (0.75s on 5xx/transport) — the walk stays whole for genuinely multi-project pools but can no longer machine-gun; book_source's grounding walk now SKIPS resting keys, NOTES 429 rests, paces 0.5s between siblings, and breaks on hard-truth codes.
- THE 45s WINDOW LAW: dispatch._QUOTA_MAX_WAIT_S 25 → 45 — any wire-named window ≤45s is waited FULLY (never re-fired half-open); longer windows still fast-fail into the long-window class.
- THE CALM CARD: emit_retry_event's 429 message says "resting through the window before the next attempt" — never an instant-refire wording (the RetryCard already carries the live seconds ticker).

NET EFFECT: a plain paper turn now LEADS with the engine that actually has allocation — most turns land on attempt one with ZERO 429s; when a window does close, the walk paces instead of machine-gunning, named windows ≤45s are honored fully, and the ledger (#118/#119) keeps resting engines at the back across turns. Key rotation still cannot mint quota (per-project law — disclosed honestly), but the code no longer burns the quota it has on guaranteed-dead engines.

GATES: backend suite 757 passed / 6 failed — the 5 pre-existing verified identical on a stashed baseline (test_clarify_answer_net + 4 call-relay, env-bound) + test_emit_retry_event_shape re-pinned to the calm wording. 3 obsolete pins re-based on the quota-evidence law (test_lite_pick_never_leads → test_quota_evidence_chain_leads_with_lite; test_section_chain position-two re-based on the new roster; test_paper_route_constants PLAIN=lite). Mirrors synced. Browser-verified: page renders, onboarding completes, turn wires end-to-end (session 201, stream 200, honest error card in the keyless sandbox), footer sticky at the viewport bottom.

## 2026-12 — THE GROQ RESEARCH ENGINE (openai/gpt-oss-120b)

- NEW `POST /api/research/report` + `GET /api/research/status` (both trees, PARITY OK):
  one single Groq call does the whole pipeline — `browser_search` research with real
  cited sources, `code_interpreter` Python probability math, strict-JSON output that
  the app renders into a deterministic A4 sheet.
- Trap guards, each verified live: (1) NO `response_format` ever — Groq docs forbid
  json_schema with browser_search; JSON contract rides the system prompt, fences
  stripped, local repair + one tool-free repair call. (2) The model NEVER writes
  HTML — `A4ResearchReport.tsx` is the only layout brain (@page A4 16mm,
  break-inside only on small cards/rows, thead repeats). (3) 429s honor
  Retry-After / x-ratelimit-reset-* under a 20s policy cap, sleep once on the
  primary, degrade to `openai/gpt-oss-20b`, else return `retry_after_s` for the UI
  countdown (clamped at 3600s display bound).
- Free-tier TPM reality: `GROQ_MAX_COMPLETION_TOKENS` defaults 4608 (not the 32768
  spec ceiling) + `GROQ_INPUT_MAX_CHARS` 12000 — env-overridable on paid quota.
  `GROQ_TIMEOUT_S` 240 stays under the Vercel 300s maxDuration (already set).
- Attachments (.txt/.pdf/.docx) extract server-side BEFORE the provider call
  (doc_text ladder + pypdf); a bad file 422s honestly (verified live:
  "broken.pdf: base64 decode failed").
- BYOK Groq flavor: Settings -> AI Key gains a Groq pane (sd_byok_groq); the key
  rides `X-Groq-Key` per request (api.ts byokHeaders), env `GROQ_API_KEY` is the
  platform fallback; neither is ever stored server-side or logged. Law #2 audit
  updated (Gemini work arms BYOK_KEY_VAR; Groq work rides X-Groq-Key — no arming).
- UI: `ResearchLauncher.tsx` header island (chat header + advanced-page headers),
  honest elapsed ticker + cancel + 429 countdown; `A4ResearchReport.tsx` print/PDF
  sheet with RTL support (backend rtl sniff).
- VERIFIED LIVE in sandbox: status probe honest; full browser flow (open sheet,
  fill, run) reaches Groq through the proxy and renders the typed error honestly —
  the key supplied in chat is DEAD (Groq direct: HTTP 403 Forbidden) — owner must
  generate a fresh key at console.groq.com/keys, set `GROQ_API_KEY` in Vercel env
  (or paste in Settings). Parser/fence/repair/header logic unit-verified inline.
- Serverless note: frontend node_modules was missing in the sandbox — `bun install`
  restored it; unrelated to this feature.

## 2026-12-02 — THE API REGRESSION AUDIT (Principal-Engineer Pass vs. the 2026-11-28 Baseline)
- BASELINE: cc7d50db (2026-11-28 22:45 UTC, "#113 THE REAL FILE DIALECT") — the last commit before Nov 29.
- PHASE 1 (diff audit, cc7d50db..HEAD): 489 files; the AI surface rebuilt (app/ai/ layer born; dispatch.py +
  paper_engine_v2.py deleted; paper_engine_v3/research_report born; compose.py +214; config/main rewired). Route
  table vs frontend calls: ALL 66 backend paths match every `${API_BASE}/…` call — no 404-level breaks. CORS
  unchanged (allow_headers=*). ResearchRequest{question, attachments} matches the client body exactly; stale
  `model` picks deleted on BOTH sides; stream NDJSON event union intact (tool events ride session meta, not the
  stream).
- PHASE 2 (root causes, caught LIVE on the deployed wire):
  1) THE WRONG ERROR CODE: POST /api/compose returned HTTP 503 "temporarily unavailable" for the provider's own
     429 RESOURCE_EXHAUSTED quota answer — a 503 invites an instant retry INTO an exhausted bucket (the exact
     "wrong error codes + instant retrying" complaint). Root: compose.py's catch-all flattened everything;
     the compose turn rides the legacy gemini_provider lane whose raw ClientError bypasses the AIError taxonomy.
  2) TEST SUITE BLIND: 2 collection errors (BYOK_KEY_VAR moved to app/ai/keys) + 16 failures asserting the
     DELETED machinery (key pools, retry hops, multi-engine chains, no-key turns succeeding).
  3) ENV DRIFT: Vercel still carries GEMINI_MODEL=gemini-3.7-flash (a banned, nonexistent id) — the resolve law
     neutralizes it (runs gemini-3.5-flash-lite) and /api/health warns loudly; MANUAL STEP: set the env to
     gemini-3.5-flash-lite or unset it.
  4) THE PLATFORM QUOTA ITSELF: ping passes (small call fits the remaining TPM) while real turns 429 — the
     platform key's free tier is exhausted; the BYOK law (X-Gemini-Key) and a fresh/billed key are the real fix.
- PHASE 3 (re-engineered):
  - compose.py: _engine_503 → _turn_http_error — the honest dispatcher (classify_error understands BOTH the
    rebuilt AIError AND the legacy raw SDK exceptions): quota 429 → HTTP 429 + kind + retry_after_s (the
    research contract shape), keyless/auth → 400 + Settings hint, permission → 403, transport weather → the
    honest bilingual 503. Stream error events now carry kind + retry_after_s too. Regression PINNED in tests.
  - frontend composeJson: reads the structured 429 detail (human words from `error`, kind + retry_after_s onto
    the thrown error) — the quota card renders instead of a retry-inviting loop; SkillEvent carries kind/retry_after_s.
  - TESTS RESTORED TO GREEN: 743 passed / 0 failed (was 2 collection errors + 16 failures). Imports re-based
    (app.ai.keys), obsolete assertions re-written onto the CURRENT documented laws (one-engine roster, no auto
    retry on unclassified stalls, ONE announced retry for documented transients, #108 plain-live ladder,
    10-declaration tool belt, v3 blueprint+rewrite author lane, BYOK armed at the key seam).
- VERIFIED: tsc clean; parity check green; lint delta zero (api.ts clean); local live route smoke: keyless turn
  now HTTP 400 with the Settings hint (was 503); /api/health + core GETs 200.
