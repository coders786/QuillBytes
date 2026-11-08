# Wave 2 — Agentic composer: native function calling (user mandate)

Mandate: "give all powers and advanced tools to the gemini 3.5 flash lite
which can call function and activate advanced tools by just simple
conversation, it can ask for a photo from the initial prompt and interrogate
also. now make it happen in real."

## What replaced what
- DEAD: the text-marker protocol (===PAPER_JSON=== / ===INTAKE_JSON=== /
  ===SUGGEST_CAMERA===) — fragile with a lite model, leaked on truncation,
  needed bespoke salvage on every turn.
- NEW: backend/app/services/compose_agent.py — gemini-3.5-flash-lite with
  NATIVE Gemini function calling. The model decides everything by
  conversation; tools execute server-side:

  1. open_camera(reason?) — asks for a photo, works from the very FIRST
     prompt. Surfaces as meta.suggest_camera (camera chip unchanged).
  2. save_intake(fields) — records what it learns from words OR from reading
     a photo with its own vision. Deterministic server-side merge (nulls
     never erase, corrections overwrite, noise ignored, ready sticky).
     Roster now includes school_name. Returns missing essentials so the
     interrogation is genuinely model-driven.
  3. compose_paper() — triggers a SECOND model call in strict structured
     output mode (response_mime_type=application/json +
     response_schema=ExamPaperExtraction) — the paper is schema-valid by
     construction, no prose markers, no salvage. Refinements ("make Q5
     harder") are also compose_paper calls; the writer sees the full
     conversation + current paper.

- Agent loop: max 5 generate calls/turn; each tool result feeds back into
  the same conversation; compose context = everything the agent has seen
  (photo included). Key-pool rotation on transient upstream errors reused
  from the legacy engine.
- API: ALL modes (chat/instant/interview) route through run_agent_turn;
  mode only shapes the opening behaviour (addendum). Response contract
  unchanged for the frontend + meta now carries function_calling,
  function_calls, tool_events[]; suggest_camera stays for the camera chip.
- Frontend: api.ts types extended (tool_events, school_name, chat mode);
  ChatShell/PromptBar/IntakeDots/PaperPreviewCard unchanged — they already
  react to intake + suggest_camera + paper.

## Bugs found while building (the "find bugs" mandate)
1. compose_agent._merge_intake dropped "ready" (not in INTAKE_FIELDS) —
   intake never flipped ready after a successful compose. Fixed: ready
   handled explicitly, sticky, only settable true.
2. GOOD_PAPER fixture marks header total_marks=50 but questions sum 20 —
   the tool payload correctly sums QUESTION marks; test asserted against
   the header. Fixed the test.

## Verification
- backend: 193 passed (was 173; +20 agent unit/API tests incl. camera on
  first prompt, photo->paper single turn, failed compose never lies, loop
  budget exhaustion, function-response round-trip).
- frontend: tsc --noEmit exit 0.
- Production E2E with the real model runs after deploy (sandbox keys are
  region-blocked).
