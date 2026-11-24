# SPEED_OFFLINE_PLAN — the app that opens with no internet + the fast phone

**Status: PLAN ONLY — nothing here ships until its own chunk claims a number from the worklog tail (#89+), passes its gates, and rides the deploy script.**
**Mandate (user, verbatim):** "plan how will you optimize the webapp for faster language. like youtube save cache so when there is no internet past chats can be accesed. faster loading times on mobiles and quicker response time."

---

## GATE 1 — CAUSE & EFFECT (researched in the live tree, 2026-11-25)

1. **THE OFFLINE DEATH.** There is no service worker, no manifest, not even a `public/` dir. In airplane mode the teacher gets Chrome's dinosaur page — she cannot even OPEN the app, so her past chats are unreachable exactly when the internet dies (load shedding, basement classroom, exhausted data pack). The cruel part: the data layer is already offline-ready (next point) — one outermost layer is missing.
2. **THE DATA IS ALREADY ON THE DEVICE (do NOT rebuild — anti-silo inventory).** `chatStore.ts` keeps the roster `sd_chats_index` (60) + full `sd_chat_<id>` records (floor 20, newest survive eviction); `docVault.ts` mirrors EVERY saved record into IndexedDB unbounded (`chat-doc` + `user-template` tenants); tombstones (`sd_deleted_ids`) make deletions forever; `openRecalledChat()` reads `loadLocalChat()` with ZERO network; `refreshSessions()` paints the device library FIRST and only freshens timestamps from the server afterwards (the cold-lambda drawer spin was already found and killed live, 2026-11-17). The YouTube-style shelf EXISTS at the data layer. The shell just cannot reach it offline.
3. **THE FIRST LOAD IS FAT.** `html2canvas` is statically imported in `A4CaptureHost.tsx` + `A4Preview.tsx` and `jspdf` in `lib/instantPdf.ts` — all three serve capture/PDF *actions*, yet all ride the initial bundle of the one page the teacher lands on. Camera, GoogleDocsPanel, LiveOcrConsole sit in the same client tree. On a 3G Android that is seconds of nothing on screen.
4. **THE RESPONSE FLOOR IS THE COLD FUNCTION.** The backend runs as a Vercel Python function; `app/main.py` eagerly imports EVERY router plus `gemini_provider` + `compose_engine` + `compose_agent` and runs `create_all` + `ensure_schema_upgrades` before serving request #1 after idle. The streaming architecture (NDJSON turn stream, SSE job events, the #82 voice relay) is already the right time-to-first-word law — the floor is boot, not the pipe. Every idle gap re-pays it.
5. **THE FEAR MULTIPLIER.** No draft persistence exists (composer text dies with the tab), and offline a [Send] just fails into the generic error path. For an audience with fear of losing work, offline must never lose a typed word, and must always say honestly what will happen.
6. Minor truths: `/storage/*` images ride the Python function through rewrites (cold start + duration billed per image); `images.unoptimized: true`; fonts are the SYSTEM stack (no webfont cost — nothing to do there, "faster language" = faster first words + instant rendering, both already served by streaming + local data once the shell opens).

---

## THE LAW THIS PLAN OBEYS

- The library (`chatStore`/`docVault`/tombstones) is THE store. S-chunks consume it; nobody re-implements persistence.
- A service worker NEVER touches `/api/*`. Caching an API answer is a lie; the app's honest error/offline states stay the only truth about network calls.
- Offline never fakes intelligence: generation needs the network and says so. Offline guarantees are: open, read, re-read, print/PDF from stored artifacts, and a draft/outbox that loses nothing.
- Shell-HTML staleness is safe BY CONSTRUCTION: every byte of chat truth lives on the device; the HTML is just the bowl. (Redirect/204 responses are never cached, so auth or health pings can't poison the shell.)
- Every backend move keeps pytest green and re-runs the #22 mirror gate (byte-identical `frontend/api/backend` before deploy).

---

## THE PLAN — five independent chunks (canonical numbers claimed from the worklog tail at ship time)

### S1 — THE APP SHELL THAT SURVIVES NO INTERNET (the YouTube layer)
- **New files:** `frontend/public/sw.js` (hand-rolled, ~150 lines, zero new dependencies — no next-pwa), `frontend/public/manifest.webmanifest`, `frontend/public/offline.html` (one calm Quill-branded screen: "Internet nahi — purani chats phir bhi khulengi"), icons 192/512 (rendered once from the QuillMark SVG; SVG-only manifest icons acceptable if Chromium renders them — verified at implementation).
- **Modified:** `layout.tsx` (metadata: manifest, icons, theme-color) + a tiny `ServiceWorkerHost.tsx` client component (registers the SW; kills it on registration failure; owns the online/offline state).
- **SW fetch law:** navigations = network-first with a short timeout → cached shell HTML → `/offline.html`; `/_next/static/*` + icons = cache-first (content-hashed, immutable); `/storage/*` = cache-first with an LRU byte cap (~50MB) so OCR images and saved photos re-open offline; **`/api/*` passes straight through, always.**
- **The offline pill:** a small honest chip near the composer — "Internet nahi — purani chats khulengi" — via `navigator.onLine` + events. Green "wapas aa gaya" flash on reconnect.
- **Proof (airplane E2E):** devtools offline → reload → app opens from cache → open a past chat → A4 document renders → screenshot; online again → pill flips.

### S2 — THE OFFLINE SEND LAW (zero lost words)
- **New:** `lib/outbox.ts` — FIFO `sd_outbox` in localStorage. **Modified:** the composer + transcript renderer.
- Typing stays ENABLED offline. [Send] while offline → the message appears in the transcript with a visible "Queued — internet aane par khud bhej denge" chip; the `online` event (and every boot with a non-empty outbox) drains it FIFO through the EXISTING streaming send path; a failed drain keeps the item and shows [Dobara bhejein]. Nothing ever fabricates a reply; every item shows its state.
- **Draft guard:** composer text persists per chat (`sd_draft_<id>`) on every keystroke and restores on reopen — a reload, crash, or phone call can never eat a half-written paper request again.

### S3 — FIRST-LOAD SLIMMING (the mobile seconds)
- `await import("html2canvas")` at its call sites (`A4CaptureHost`, `A4Preview`, the `a4Raster` fallback) and `await import("jspdf")` inside `instantPdf.ts` — capture/PDF code leaves the initial bundle entirely.
- `next/dynamic` for camera capture, `GoogleDocsPanel`, `LiveOcrConsole` — each opens behind a button; none belongs in first paint.
- Measure (build route-size output before/after) and record the real delta in the worklog; target the main route's first-load JS down by a visible margin or say honestly why not.

### S4 — THE RESPONSE FLOOR (cold boot + round-trips)
- `backend/app/main.py`: Gemini service imports move to first-use (lazy provider access), keeping module-level constants that routers need; `create_all`/`ensure_schema_upgrades` stay but get a fast early-exit when the schema is current (read first, then decide). pytest gates every step.
- **Honest gated levers** (claimed only if the Vercel plan allows, else documented): `"regions": ["bom1"]` (Mumbai — roughly triples the function-hop closeness for Pakistani users) and a school-hours cron warm ping to `/api/health`.
- Client round-trips: cache-first-then-revalidate for `/api/teacher-memory` and the onboarding GET (the same pattern `refreshSessions` already proved), sessionStorage cache for the voice capabilities payload.
- The #22 mirror gate re-runs before any deploy of this chunk.

### S5 — PROVE IT (folded into every S-chunk's ship)
- Lighthouse mobile on PROD before/after: FCP, LCP, TBT, total JS — numbers in the worklog entry, not vibes.
- The airplane E2E from S1 re-run after S2/S3 so slimming never broke the offline path.
- Vercel function duration (cold) before/after S4's lazy imports.

---

## WHAT WE ARE NOT DOING
- No `next-pwa` dependency — a hand-rolled SW the repo can read in one sitting.
- No API-response caching, no fake offline model replies, no "AI works offline" claims.
- No CDN/Redis/proxy inventions; no new state library — the outbox is 40 honest lines.
- No touching the streaming NDJSON/SSE/relay architecture — it is already correct.

## ORDER
S1 first (it alone turns the mandate's headline into reality), S2 second (the fear law), S3+S4 independent and parallelizable, S5 continuous. GEMMA-4 purge (#89-queue) waits behind S1/S2 unless the user says otherwise.
