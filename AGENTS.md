# AGENTS.md — QuillBytes Agent Handbook (read this first)

Last audited: 2026-12. Every claim here was verified against the live tree.

## 0. The product, in 30 seconds

QuillBytes (formerly SonarDocs — the rename is complete; history keeps the old
name) is a chat-first AI studio for teachers. One ask — *"make a paper of
islamiat for class 9 bsek"* — becomes a validated, printable A4 document with
real sources, visible thinking and citation links. It also digitizes
handwritten papers (OCR), copies template formats, edits documents by
selection, speaks (TTS/voice), and remembers institutional corrections.

Human docs: [README.md](README.md) · [ROADMAP.md](ROADMAP.md) ·
[TESTING.md](TESTING.md) · [worklog.md](worklog.md) (the append-only history
journal — NEVER rewrite it, it records what URL was verified when).

## 1. THE REPO MAP

```
frontend/                 THE Next.js 16 app (the only UI; Vercel builds THIS
  package.json              directory — set as the project's Root Directory)
  src/app/page.tsx          the whole app lives under one route
  src/lib/api.ts            every backend call; BYOK header lives here
  src/lib/devdebug.ts       the dev-only error capture ring (?dev=1)
  src/components/           chat UI, paper editor, settings, dev panel
frontend/api/
  index.py                  Vercel Python serverless ENTRY
  backend/app/              THE DEPLOYED Python backend (see Law #1)
backend/                    the DEV Python tree: full pytest suite, conftest,
  tests/                    dev tools (seed_carddoc_session.py,
  mock_engine_run.py        mock_engine_run.py — offline harness)
scripts/
  sync_deployed_copy.sh     the two-trees sync (Law #1) — run it
prompts/                    RUNTIME-READ model prompts (document_architect_v1,
                            runtime_addendum) — not docs; deleting breaks the app
prompts/…                   mirrored into frontend/api/backend/prompts/
mini-services/ocr-service/  local VLM gateway for the agentic fallback
evaluation/                 eval harness (run_eval.py)
assets/fonts/               Amiri + Lateef — the PDF renderer embeds these
examples/websocket/         sandbox demo reference
worklog.md, README,         docs (see §0)
ROADMAP, TESTING
```

Deleted as dead weight (2026-12 audit — all verifiable in git history):
root `src/` + `prisma/` scaffold, `.verify/`, 12 stale `agent-ctx/` plan docs,
4 pre-rebuild plan docs (DOCUMENT_PIPELINE_V2_PLAN, PAPER_PROMPT_REWRITE,
SPEED_OFFLINE_PLAN, THINKING_REMODEL), `VoiceMic.tsx` +
`MemoryStrip.tsx` (superseded; comments at their old import sites say so),
tracked runtime artifacts (`storage/`, `upload/`, `shots-*/`, `*.db`,
screenshots) — now gitignored.

## 2. THE LAWS (non-negotiable; each one was paid for in production)

**Law #1 — THE TWO TREES.** `frontend/api/backend/` is the DEPLOYED truth
(Vercel imports it); `backend/` is the dev tree (tests + tools). They MUST be
byte-identical in `app/`. Fixes have landed in only one tree twice and rotted
the other. After ANY backend edit: `scripts/sync_deployed_copy.sh check`
(must say PARITY OK before you commit). Never let them drift again.

**Law #2 — BYOK EVERYWHERE.** The teacher's Gemini key lives in their browser
(localStorage `sd_byok_gemini`, set in Settings → AI Key; shapes `AIza…` and
`AQ.…` are both real). The frontend attaches `X-Gemini-Key` to EVERY call.
Any NEW backend route that triggers model work MUST:

```python
x_gemini_key: Optional[str] = Header(None, alias="X-Gemini-Key"),
...
own_key = _sanitize_user_key(x_gemini_key)   # from compose_engine
if own_key:
    BYOK_KEY_VAR.set(own_key)
```

2026-12 case study: `/vision-qa` fired after EVERY document render but
discarded the header — the QA pass ran keyless on env-less deployments and
surfaced "No API key was provided" on every account/project/key rotation for
days. Audited clean now: messages, messages/stream, vision-qa, edit-selection,
topic-radar, ping/engine, batches extract(+stream), templates/detect,
tts, call, voice. If you add one, add it to the audit.

**Law #3 — THREADS DON'T INHERIT CONTEXTVARS.** `ThreadPoolExecutor` and bare
`threading.Thread` workers lose `BYOK_KEY_VAR`. The pattern (see compose_agent
llm-fill, book_source pools):

```python
ctx = contextvars.copy_context()
pool.submit(ctx.run, fn, *args)
```

**Law #4 — THE +12s PACING LAW.** Every retry pause carries twelve seconds of
slack (dispatch blips 13.0/14.5s, quota fallbacks 17/24s, Google's named
window waited FULLY + 12s — its body is a floor, never a target). A 429'd key
RESTS (real retryDelay, persisted); dead keys rest 15 min; when every key
rests, fire NOTHING and hand the real wait upstream. Never re-fire a window
half-open.

**Law #5 — NO CLIENT AUTO-RETRY.** The frontend re-sends nothing on its own
(user mandate, 2026-11-14). Every response surfaces exactly as the server
returned it; the HUMAN retries (the visible retry card on streams is
server-driven and announced).

**Law #6 — REAL ERRORS FIRST (dev only).** `?dev=1` (or `qb_dev_debug=1`)
arms the floating DEV panel: console captures, window.onerror,
unhandledrejection, fetch instrumentation with raw bodies, engine wire traces
(`dev_debug` on stream errors, `engine_error_detail` in turn meta). The
teacher's words stay calm; the developer sees everything. `friendlyError`
records the raw line BEFORE curating. The panel is `w-[min(94vw,720px)]`,
solid-background, z-[70]. (grep-output rendering can eat `[m` sequences and
fake corruption — verify bytes, not renders.)

**Law #7 — VERCEL PLATFORM REALITIES.** SQLite rides `/tmp` per instance:
a redeploy/restart rotates instances and sessions created before it are GONE
(the compose 404 detail message says exactly this — it is expected, not a
bug). The client auto-recovers: it re-creates the session with `restore:
{history}` and the pending turn re-runs in the same POST (one round trip by
design; observed 178s live — inside the ~300s wall). Long turns stream
(`messages/stream`); the 300s function wall is why the wall/stall guards
exist.

**Law #8 — DATA-SAFETY RENAMES.** Browser vault: `quillbytes-vault` (one-shot
carry-over from legacy `sonardocs-vault`, never deletes). Backups: writes
`quillbytes-backup`, importer still accepts legacy `sonardocs-backup`. Don't
break either.

**Law #9 — ENGLISH ONLY** in every reply to the teacher-owner.

## 3. PLAYBOOKS

**Run the app** (sandbox): `bun run dev` (root script → `cd frontend && next
dev -p 3000`, logs to `dev.log`). Lint: `bun run lint`. Typecheck:
`cd frontend && bunx tsc --noEmit`.

**Backend tests**: `cd backend && python3 -m pytest tests -q` (needs
sqlalchemy etc. installed; the sandbox often lacks them — compile-check with
`python3 -m py_compile` at minimum, and run the suite wherever deps exist).

**Deploy**: `git push origin main` → Vercel auto-deploys (repo linked by ID;
the 2026-12 rename SonarDocs-AntigravityVer → QuillBytes broke nothing).
Verify: `/api/health` reports the resolved engine + model warnings. The
Vercel project NAME rename (dashboard → Settings → General) is the owner's
one manual step; the old domain dies with it — re-check Firebase authorized
domains if login rides it.

**Add an AI route**: Law #2 checklist + Law #3 if threads + sync both trees
(Law #1) + extend the BYOK audit list above.

**Model routing**: engines ride quota-funded chains (lite → 3.6 →
4-hydrogen); zero-allocation engines (3.5/3.7/3.8-flash on free tiers) are
guarded and refused. `settings.GEMINI_MODEL` must be a known engine or the
provider falls back loudly. Env keys: `GEMINI_API_KEYS` (comma pool) /
`GEMINI_API_KEY` — absence is legal; BYOK teachers don't need them.

## 4. Before you commit

1. `scripts/sync_deployed_copy.sh check` → PARITY OK
2. `bun run lint` — no NEW problems (33 pre-existing live elsewhere)
3. backend `py_compile` on touched files
4. One commit message that states what changed, what was measured, and what
   law it serves. The worklog gets the full story; the commit stays honest.
