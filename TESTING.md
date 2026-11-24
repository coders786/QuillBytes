# TESTING.md — only what was actually tested (ship #24, 2026-11-24)

## Verified green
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
