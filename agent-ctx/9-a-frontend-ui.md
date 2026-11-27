# Task 9-a — Frontend Rebuild (SonarDocs UI wiring to rebuilt backend)

## Agent
Task ID: 9-a (frontend code-writing agent)

## Scope
- Root: /home/z/repos/SonarDocs-AntigravityVer/frontend ONLY
- No servers started, no git commands, no installs, no eslint/build.

## Backend contract (verified by reading backend/app/api/jobs.py, ocr_stream.py, batches.py, main.py, config.py)
- POST /api/batches/{batch_id}/extract-stream -> { job_id, batch_id, status_url, log_url } (409 if already extracting)
- GET /api/jobs/{job_id}/events -> SSE; data lines are JSON events {seq, ts, type, ...};
  types: status|thought|python|python_result|crop|correction|validator|usage;
  terminal: `event: close` then stream ends; `: ping` comments when idle.
- GET /api/jobs/{job_id}/log -> { job_id, status: running|done|error|unknown, events: [...] }
- GET /api/health -> { gemini_configured, active_engine, gemini_model (default gemini-3.6-flash), thinking_level, code_execution, fallback_enabled, ... }
- /storage/* statically served by backend.

## Files changed (all inside frontend/)
1. next.config.ts — added rewrites /api/:path* and /storage/:path* -> http://localhost:8000 (BACKEND_ORIGIN env override); kept reactStrictMode + images.unoptimized.
2. src/lib/api.ts — added JobEvent (loose, forward-compatible), JobStartResponse, BackendHealth; startExtractStream(), jobEventsUrl(), fetchJobLog(), fetchHealth() (never throws; returns status:"unreachable" sentinel), storageUrl(). ALL prior exports kept (triggerExtraction legacy export retained).
3. src/components/LiveOcrConsole.tsx — NEW. Dark terminal console (stone-950/neutral-900, mono, emerald/amber accents, no blue/indigo). Log-first: fetch /log; done/error -> static render, NO EventSource, NO callbacks; running/failed-fetch -> EventSource to /events with seq dedupe; terminal `close` handled; callbacks fire once per job via firedRef. Renders status (stage rows merged per stage+page, page_no/total_pages chip), THOUGHT (dim italic, RTL-safe dir=auto + Arabic-script font fallback), PYTHON block (`PYTHON · AI-written Python — round R.B` + interpreter), python_result OUTPUT block (exit badge green/red, stdout pre-wrap, stderr red, files chips, duration, amber <details> disclosure for transport_note/transport_fixes/parse_error + auto-repaired chip), consecutive crops grouped into thumbnail grid (storageUrl, label + sandbox/agentic badge), correction amber cards (dir=rtl + sindhi font, reason, confidence chip), validator rows colored by severity, usage stats line, generic fallback for unknown types. LIVE/SYNCING/COMPLETE/FAILED/STANDBY badges. Run stats sidebar (lg) / top strip (mobile): events, python, crops, corrections, validator flags, thoughts, tokens in/out, elapsed (last ts - first ts). Auto-scroll + jump-to-latest; max-h-[70vh] scroll with thin custom scrollbar (scrollbar-width:thin + webkit arbitrary variants). Props EXACTLY: { jobId: string | null; onComplete?: (r: {elapsed_seconds:number; pages:number}) => void; onError?: (m:string)=>void; className?: string }.
4. src/app/batches/[id]/review/page.tsx — Extract now calls startExtractStream; job_id kept in state + sessionStorage `sonar:lastJob:${batchId}`; restored on mount (console log-first renders safely). Collapsible "AI Pipeline Console" section mounts <LiveOcrConsole onComplete/onError>. onComplete refetches batch + current page extraction (no full-page spinner — avoids unmounting the console). onError -> inline dismissible red alert. Extract button labels + title engine badge driven by fetchHealth() (gemini_configured ? `Extract with ${gemini_model} (thinking ${level}${code_execution ? " + code execution" : ""})` : "Extract with local fallback VLM (no Gemini key)"; unreachable -> "engine status unknown" badge, button still works). Audit tab: added "AI Corrections Audit (vision model)" rendering structured_data.corrections as amber cards (dir=rtl strings, reason, confidence chip) with friendly empty state.
5. src/app/page.tsx — health on mount via new fetchHealth; engine chip shows REAL active_engine (dot: emerald=gemini, amber=fallback, stone=unreachable); amber banner with spec copy when reachable && !gemini_configured (model interpolated, default = gemini-3.6-flash so text matches spec exactly); offline error message preserved when health unreachable. All prior functionality intact.
6. src/lib/types.ts — added VisionCorrection {original, corrected, reason?, confidence?}; ExamPaperExtraction extended with corrections?: VisionCorrection[]. Nothing removed.
7. agent-ctx/9-a-frontend-ui.md — this record.

## Verification
- Type check (strict): `npx tsc --noEmit` -> exit 0 (see note), and canonical `node node_modules/typescript/bin/tsc --noEmit` -> exit 0.
- Negative control: temp file with deliberate TS2322 error produced `error TS2322: Type 'string' is not assignable to type 'number'.` proving the checker is genuinely evaluating the tree; probe deleted afterwards.
- NOTE: node_modules/.bin/tsc is a broken pre-existing shim (execs `node.exe` on Linux, exit 127). For the literal `npx tsc --noEmit` run I temporarily created an executable `./node` shim in frontend/ (removed immediately after the run); the repeatable equivalent is `node node_modules/typescript/bin/tsc --noEmit`.

## Deviations
- /agent-ctx at filesystem root is not writable; record kept at repo-root agent-ctx/.
- No shadcn/ui exists in this repo (plain Tailwind + lucide-react patterns); followed existing inline-Tailwind style per "use existing patterns" rule.
- onComplete refetch uses the page's existing loaders (fetchBatch + loadPageExtraction) without the full-page loading flag to avoid unmounting the console mid-refresh.
- fetchJobLog returns { job_id, status, events } (superset of the spec'd { status, events } — structurally compatible).
- Banner text interpolates health.gemini_model (renders exactly the spec copy for the default gemini-3.6-flash).

## Status
COMPLETE — tsc exit 0, no servers touched, nothing outside frontend/ modified (plus this agent-ctx record).
