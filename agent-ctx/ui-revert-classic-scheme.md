# UI revert to the classic scheme + AI-routing honesty (user mandate)

Mandate: "revert to the older scheme of UI and UX i told you because current
one is not appealing at all … also work on the UI glitches of the chat and
handling of AI routing and msgs."

## What reverted (frontend)

- `/` is the CLASSIC dashboard again (pre-chat-first, commit 703700b6 shape):
  header/nav/footer layout (emerald, "Sindh Edition"), hero banner with the
  live engine chip, honest no-key notice, Chat Composer CTA, upload form +
  batches grid. The chat-first monochrome ChatShell is GONE (deleted with its
  11 components; git history keeps them). `/dashboard` now redirects to `/`.
- `/compose` is the classic split composer again: header + subtitle + back
  link, ⚡ Instant / 🗣 Interview mode picker, starter chips, interview explainer
  CTA, live intake checklist card, paper pane (left) × chat pane (right),
  page-count badge, Print. Mobile: Chat/Paper tabs.
- KEPT (they are powers, not scheme): the wave-2 agentic engine contract —
  camera chip opens the AR CameraOverlay when the agent calls open_camera;
  Paperclip gallery attach with the same ≤1600px JPEG downscale pipeline;
  photo thumbnails in teacher bubbles; tool_events surfaced as tiny chips
  under assistant bubbles ("📸 Photo requested" / "✓ Noted: …" / "✓ Paper
  composed — N questions"); Web Speech dictation mic in the composer; PDF
  Download + WhatsApp share next to Print; guest device identity (api.ts
  global header — restored pages get it for free); intake checklist now
  includes School; engine_error replies keep the teacher's words and offer a
  one-tap retry (words-never-lost fix); photo-before-session creates then
  sends (never dropped); paper preview language = sniffPaperLanguage.

## AI-routing honesty (backend)

- /api/health now returns requested_model + model_config_warning: a stale,
  retired or mistyped GEMINI_MODEL env value is reported LOUDLY instead of
  silently rerouting to the registry's first engine (the exact failure that
  burned a previous deploy). gemini_provider logs the same warning.
- Dashboard shows the warning as an amber banner when present.
- New tests/test_health_routing.py pins both directions (known model → no
  warning; unknown model → named fallback + warning).

## UI glitches fixed

- Mobile header overflow (logo touched Compose chip; Batches/Memory cut off):
  labels hide below `sm`, icons remain; shrink-0 + gap-2 on the bar.
- Footer uses mt-auto under min-h-screen flex body — sticks on short pages,
  pushed naturally on long ones.

## Deletions (dead after the revert)

ChatShell, ChatSidebar, MessageList, MessageBubble, PromptBar, AccountTab,
ActionRow, PaperPreviewCard, StartersRow, IntakeDots, TypingIndicator.
Kept: LegacyHeader/LegacyFooter (memory + review pages), CameraOverlay,
useDictation, ComposerPaper.

## Verification

- backend: 203 passed (201 baseline + 2 health-routing tests).
- frontend: tsc --noEmit exit 0. (No ESLint config in this repo; gates are
  tsc + pytest as before.)
- agent-browser against local uvicorn(8000)+next dev(3001): classic dashboard
  (desktop+mobile), classic composer empty/interview states, starter send →
  honest engine-error + Try again chip (sandbox has no Gemini key — expected),
  /dashboard→/ 307, sticky header + footer, zero console errors.
- Production E2E with the real engine after deploy (keys are region-blocked
  in the sandbox).
