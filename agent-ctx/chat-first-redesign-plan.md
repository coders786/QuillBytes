# Chat-First Redesign — "ChatGPT × Duolingo, monochrome" (Master Plan)

Status: PLANNED (not yet implemented)
Refinement: see `teacher-simplicity-teardown.md` — deletes the mode picker,
checklist card, upload-form landing and all technical copy. Phase mapping in
its §5. Its complexity-budget rules are binding on every phase below.
Origin: user vision message — "opens the app and sees a chat interface like chatgpt …
past chats saved and accounts on right bottom as a side tab … no buttons except a
floating prompt bar with dictation … AI asks that photo and opens the camera … minimal
AR features for guidance … AI asks one by one for things like class, paper, time, school
and extract other things from the paper … throws a preview without clicking any button …
download or share to whatsapp … UI must be Duolingo and minimal chatgpt but with lighter
and monochromatic tone."

---

## 1. Current state audit (what we build ON, not against)

| Asset | Status | Role in redesign |
|---|---|---|
| `gemini-3.5-flash-lite` composer engine (`compose_engine.py`) | ✅ live | Already the exact model the vision names. Becomes the unified chat engine. |
| Interview/interrogation flow (intake checklist, deterministic merge, sticky ready) | ✅ live (`4392f15`) | Reused as the one-question-at-a-time flow after the photo. |
| OCR stability program (temp 0.0, schema decoding, PNG, zoom re-read, AI-thinking router, context caching, dewarp+lexicon) | ✅ live (`eaadbf4`) | Runs on camera photos — untouched. |
| Honorifics rules (ﷺ etc.), English-only UI mandate | ✅ live (`703700b`) | Untouched. UI stays English; paper content follows the teacher. |
| Key-pool rotation on transient upstream errors | ✅ live (`1b151ca`) | Untouched. |
| `ComposerPaper` preview component (`frontend/src/components/ComposerPaper.tsx`) | ✅ exists | Restyled → becomes the auto-inline preview. |
| Sessions API (`POST/GET/DELETE /compose`, `POST /compose/{id}/messages`) | ✅ live | Extended (list, rename, image messages, PDF). |
| Per-instance SQLite at `/tmp/sonardocs.db` on Vercel | ❌ ephemeral | **Blocker for "past chats saved"** → Phase 2 adds durable DB. |
| Auth | ❌ none (only `X-Institution-Id` header, default fallback) | Phase 2 adds Google sign-in + guest mode. |
| Image messages in chat | ❌ text-only (`{role,text,meta}`) | Phase 3 adds `image` message kind. |
| Camera UI / capture guidance | ❌ none | Phase 4 builds it. |
| PDF for composed papers | ❌ batch flow only | Phase 5 adds `POST /compose/{id}/pdf`. |
| Voice input | ❌ none | Phase 6 (Web Speech first, Gemini Live later). |
| Legacy pages `/dashboard` (batches), `/compose`, `/memory` | ✅ work | Kept working; demoted under the new chat home. |

---

## 2. Target UX — one surface, one flow

### 2.1 First paint (`/` = the whole app)
- **Center**: conversation column (max-w-3xl), white, generous whitespace.
- **Left**: collapsible sidebar — "New chat" + past chats (auto-titled, newest first,
  hover ⋯ → rename/delete). Collapses to icon rail on mobile (Sheet).
- **Bottom-right**: round avatar button → **account side tab** (Sheet/Drawer from right):
  name/email (or "Guest"), sign-in with Google, sign out, settings
  (default language, school name memory), tiny link to legacy tools.
- **Bottom center (floating, the ONLY chrome)**: prompt bar — rounded-full container,
  auto-growing textarea, [mic] button inside, [camera] affordance appears contextually
  (as a chip in the chat when the AI asks for a photo — not a permanent toolbar button),
  send button appears when text is non-empty.
- No header bar. No mode pickers. No dashboards. Everything else is conversation.

### 2.2 The golden path (one continuous conversation)
1. **Open** → static greeting, zero model cost: "Hi! What are we making today?
   You can also just talk to me."
2. **Free chat** → normal Gemini flash-lite conversation (homework questions, ideas, small talk).
3. **Paper intent detected** (user mentions test/paper/exam, or AI offers) → AI asks for a
   photo of the source paper → a **camera chip** appears inline: "📸 Open camera".
4. **Camera overlay** (full-screen, not a route) with **minimal AR-ish guidance**:
   - **Tilt** — "Straighten" ↔ "Level ✓" (device orientation + frame skew heuristic).
   - **Light** — "Too dark / Too bright" ↔ "Good light ✓" (luminance sampling).
   - **Distance** — "Move closer / Too close" ↔ "Fits ✓" (document bounding-box fill ratio).
   - **Steady/blur** — "Hold still" ↔ "Sharp ✓" (Laplacian variance).
   Each check is a small monochrome pill that ticks green (the single allowed color moment,
   Duolingo-style) when it passes. Shutter enabled only when ≥ tilt+light+fit pass.
5. **Photo lands in chat** (user bubble with thumbnail) → OCR runs (existing stability
   pipeline) → AI asks **one by one**: class → paper/exam type → time allowed → school —
   skipping anything already extracted from the page. Duolingo-style progress dots show
   how many essentials remain.
6. **Auto-preview** — the moment essentials are complete, the composed paper renders
   **inline, no button**: styled paper card + "✓ Your paper is ready". Micro-celebration
   (springy tick, subtle confetti-free — keep monochrome).
7. **Actions row** under the preview + plain-language chat commands both work:
   "download" → PDF. "share to whatsapp" → mobile: native share sheet with the PDF file;
   desktop: wa.me link carrying the hosted PDF link.
8. **Refine loop** → further messages refine (existing behavior); preview re-renders
   automatically after each accepted change.

---

## 3. Design system — "Duolingo × ChatGPT, lighter, monochromatic"

- **Palette (single neutral ramp, zinc)**: bg `#FFFFFF`, surface `#FAFAFA`, border `#E4E4E7`,
  text `#18181B`, muted `#71717A`, accent `#18181B` (black fills for primary actions),
  success-tick `#10B981`-ish desaturated — the only chromatic pixel, used sparingly
  (guidance passes, "ready" moment). No blues, no indigo.
- **Shape & feel (Duolingo side)**: rounded-2xl/3xl everywhere, chunky 2px borders on
  interactive cards, springy micro-motion (framer-motion, 200–350ms), progress dots for
  the intake checklist, friendly concise microcopy ("Nice — got it." / "Last one!").
- **Restraint (ChatGPT side)**: no mascots, no gradients, no emoji spam (camera chip only),
  system-ui stack, one accent, vast whitespace, hairline dividers.
- **Dark mode**: out of scope for this milestone (lighter tone is the brand now).

---

## 4. Architecture deltas

### 4.1 Backend (FastAPI)
1. **Durable storage (Phase 2)** — swap `DATABASE_URL` to managed Postgres (Neon free
   tier, pooled connection string). SQLAlchemy makes this a config change; `JSON`
   columns are portable. SQLite stays for local dev/tests. Fallback if Neon proves
   flaky serverless: Upstash Redis JSON (documented, not implemented unless needed).
2. **Auth (Phase 2)** — NextAuth v4 (Google provider) + guest device sessions.
   Frontend sends the resolved user id in the existing `X-Institution-Id` header →
   **zero backend auth code**; backend keeps scoping by that id.
3. **Chat list & management** — `GET /compose` (id/title/updated_at/has_paper,
   newest-first), `PATCH /compose/{id}` (rename), `DELETE` already exists.
4. **Unified engine v2 (Phase 3)** — single default mode `chat`:
   - Free conversation when no paper intent; escalate to interview flow on intent.
   - New system-prompt contract: may emit `meta.suggest_camera = true` when a photo
     would let it proceed; asks exactly one question per turn during intake.
   - **Image turns**: `POST /compose/{id}/messages` accepts `image` (base64 data URL,
     downscaled client-side to ≤1600px JPEG/PNG) → runs the OCR stability pipeline →
     extraction prefills `intake_json` → reply continues the one-by-one questioning
     for what's missing (class, paper type, time, school).
   - `meta.ready` / `meta.parsed` surface the moment preview should render.
5. **PDF + share (Phase 5)** — `POST /compose/{id}/pdf` reuses `pdf_generator.py` on
   stored `paper_json`; returns file (and a hosted URL for WhatsApp link-sharing).

### 4.2 Frontend (Next.js)
- New `src/app/page.tsx` = ChatShell (legacy dashboard moves to `/dashboard`, link
  lives only in the account tab — per sandbox rule the visible route stays `/`).
- Zustand `chatStore` (sessions, active messages, streaming-ish optimistic updates) +
  TanStack Query for the chat list.
- Components: `ChatSidebar`, `MessageList`, `MessageBubble` (text|image|paper|actions),
  `IntakeDots`, `PromptBar` (text+mic+send), `CameraOverlay` + `GuidanceHUD`,
  `AccountTab`, `PaperPreviewCard` (ComposerPaper restyle), `ActionRow`.
- All UI strings English, concise, Duolingo-warm. `dir="auto"` preserved for
  user-generated Sindhi/Urdu content.

### 4.3 Camera guidance (client-only, zero new deps)
Canvas frame sampling at ~4 fps on the preview stream: luminance mean/var (light),
Laplacian variance (blur), high-contrast bounding box vs frame ratio (distance/fit),
DeviceOrientation + frame edge angle (tilt). Thresholds tuned for paper-on-desk.
OpenCV.js deferred unless heuristics misfire.

### 4.4 Voice
- **V1**: Web Speech API (`webkitSpeechRecognition`) push-to-talk inside the prompt
  bar; interim transcript shown in the input; graceful unsupported fallback (Chrome/Edge/Android).
- **V2 (separate milestone)**: Gemini Live API — browser → Google websocket with
  ephemeral token minted by our backend (Vercel serverless can't hold the socket itself).

---

## 5. API surface (delta summary)

| Endpoint | Change |
|---|---|
| `GET /api/compose` | NEW — list chats for sidebar |
| `PATCH /api/compose/{id}` | NEW — rename |
| `POST /api/compose` | mode defaults `chat`; greeting stays static |
| `POST /api/compose/{id}/messages` | accepts `image` attachment; camera-suggestion meta |
| `POST /api/compose/{id}/pdf` | NEW — PDF + hosted link |
| `DELETE /api/compose/{id}` | exists |

---

## 6. Phases (each ships green to production)

- **P0 — Plan + tokens**: this doc; monochrome tokens in `globals.css`; theme audit. ✅ this turn
- **P1 — Chat shell**: ChatShell at `/`, sidebar+prompt bar+message list wired to existing
  session API; legacy dashboard → `/dashboard`. Build + lint green.
- **P2 — Save + accounts**: Neon Postgres, chat list/rename endpoints, NextAuth Google +
  guest, account side tab. Tests: list/rename/persistence across "restart".
- **P3 — Engine v2**: unified chat mode, image messages, OCR-on-photo, one-by-one
  questioning with prefilled intake, auto-compose trigger. Tests: 9 interview tests
  extended with image-turn + free-chat-escalation cases.
- **P4 — Camera + guidance**: overlay, HUD pills, capture→attach. Playwright-less manual
  E2E in production (camera needs HTTPS + real device).
- **P5 — Preview + actions**: auto-inline preview, PDF endpoint, Download, WhatsApp share
  (Web Share API + wa.me fallback), chat commands.
- **P6 — Voice**: Web Speech dictation (Live API deferred).
- **P7 — Polish + ship**: motion pass, empty/loading/error states, mobile (safe-area,
  sticky prompt bar), full pytest suite + bun build, deploy, production E2E of the
  golden path.

Parallelizable: P2-backend ∥ P2-frontend-auth; P4-camera ∥ P5-pdf/share (after P3).

## 7. Risks & decisions

- **Model naming**: `gemini-3.5-flash-lite` is already wired — vision satisfied as-is.
- **Ephemerality is the #1 gap**: without P2 nothing is "saved" — P2 is not skippable.
- **WhatsApp cannot attach files via URL** on desktop → hosted-PDF-link pattern.
- **Camera permission + HTTPS**: production fine; sandbox preview fine (secure context).
- **Gemini keys region-blocked in sandbox** → engine E2E validated in production (as before).
- **Guest→account migration**: on sign-in, backend merges chats by device id → user id
  (one-time claim endpoint in P2).
- **Legacy surfaces** stay reachable from account tab; no removals this milestone.

---

## BUILD LOG — P1/P3/P4/P5/P6-lite shipped (commit 034b4c9 + 2 fix commits)

**Shipped:** unified chat engine v2 (default mode "chat", legacy modes kept),
photo turns via flash-lite vision with intake prefill, suggest-camera signal,
AR camera overlay (level/light/fits/sharp pills, gated shutter, gallery
fallback), Web Speech dictation, inline paper preview + Download/Share/
WhatsApp, sidebar history with rename/delete, account tab, guest device
identity, GET/PATCH/list endpoints, GET /pdf. 173 backend tests green.

**Bugs found & fixed during the build (the bug-hunt pass):**
1. Orphan "New paper" sessions persisted when create's engine call failed
   (FIX-1: flush→engine→delete-on-fail).
2. Teacher messages silently rolled back on engine failure (FIX-2: apology
   + engine_error meta + 200 — words are never lost).
3. No auto-titles (FIX-3: 48-char prefix, header label precedence).
4. Post-paper camera signal NEVER fired — the ===SUGGEST_CAMERA===
   instruction lived only in the pre-paper addendum (caught in production
   E2E; moved into the base system prompt; pin test added).
5. English papers printed with Sindhi RTL labels — session.language default
   "sindhi" was never re-sniffed; now the paper's own content decides the
   language (frontend preview + backend PDF, mirrored sniffers).
6. Photo sent before any session existed was dropped silently (create-then-
   send two-step in ChatShell).
7. Camera error screen was a dead end — gallery picker unreachable without
   a webcam (gallery now renders in both states).
8. PDF download 405: frontend GET vs backend POST route (route is GET now;
   also the link-shareable shape).
9. Sidebar permanently "No chats yet": client expected a bare JSON array,
   API returns {"sessions":[...]} — cross-task contract mismatch caught
   only in browser E2E.
10. PDF blob cache busted on every chat turn (revision now = paper content,
    not session updated_at).

**Known gaps (next):** durable Postgres (per-instance SQLite still loses
chats on redeploy — device registry mitigates same-device), Google sign-in
(currently guest-only), Gemini Live voice (Web Speech shipped instead),
public shareable PDF links.

**Verification:** production golden path E2E (API: create→compose→camera-
suggest→real photo turn→list→rename→pdf→delete, all green) + agent-browser
(desktop+mobile: hero render, send→inline preview card, sidebar instant
update via registry, PDF 200, zero console errors). Sandbox preview panel
mirrors the production app via iframe (/ route).
