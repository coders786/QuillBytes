# SonarDocs worklog

## #23 — 2026-11-14 — never-retry + smart modeling + unconstrained extraction (commit 919017a)

User mandate (verbatim): "never retry on your own so remove the auto retry system when
any kind of status code received. use smart modeling. gemini 3.5 flash lite for no
sources input and gemini 3.5 flash for urdu, english with inputs with medium to low
thinking and gemini 3.6 flash medium to high thinking for sindhi input with image
inputs or sources or told to perform ocr. make the gemini not skill-constrained for
extracting details and taking details."

### Shipped
1. **THE RETRY SYSTEM IS DEAD, everywhere** — one dispatch per request; any status
   code / transport error surfaces exactly as it happened; the HUMAN re-sends.
   - `gemini_provider`: 5-attempt backoff loop, schema-fatal flip retry, non-streaming
     salvage re-request, key-pool rotation, audit retry — all removed. Local VLM runs
     ONLY when no key is configured (the engine there, never a fallback after failure).
     Partial-stream text still used (parse repair — zero new requests). Corrective JSON
     repair kept (content pass, not a status-code retry).
   - `compose_agent._rotating` → single call, first pool key. `compose_engine` →
     `_call_model_once`; `_is_transient_error` deleted. `voice` TTS/ASR retry loops gone.
   - Frontend `queuedFetchRetry`'s silent 404/502/503 re-send removed. Manual Retry /
     Regenerate chips stay.
2. **SMART MODELING** — `smart_route_chat_model` (default pick "auto"): no sources →
   Flash-Lite; Urdu/English WITH sources → Flash (thinking low↔medium by weight);
   Sindhi WITH sources or an explicit OCR ask → Flash 3.6 (thinking medium↔high).
   Explicit BRAINS-panel picks still win; legacy stored Flash-Lite default migrates to
   auto; meta reports engine/thinking/routed; the stream shows the route decision.
3. **THE SKILL CONSTRAINT IS OFF** — `save_intake` gains a free-form `details` array;
   `_merge_intake` takes everything (stray fields fold in labelled). Verified live:
   details carried "English medium", "Handwritten Sindhi fill-in-the-blanks with
   options", "Shishahi Imtehan (Mid-term Exam) 2024-25" — nothing dropped.
4. PLAN doc §3.2 revised: the standalone user-model service is dead — the model IS the
   profiler (Flash-Lite native extraction).

### Verification
- Backend: 338/338 tests pass (rotation test rewritten to pin the fail-fast contract;
  tool-schema test pins the details channel). Frontend tsc clean.
- Deployed via deploy_vercel_v2.py (deploy action only) → READY 60s → prod alias ok.
  NOTE: the script was once invoked with no argument (= action 'all'); killed within
  ~2s. Vercel env audit proved zero damage: SECRET_KEY untouched (age 2.85d), only
  same-value rewrites of BACKEND_ORIGIN / NEXT_PUBLIC_API_URL / GEMINI_API_KEY; deploy
  and unlink never ran. RULE: always pass the explicit `deploy` argument.
- agent-browser E2E on production (390×844): no Golu greeting (chat opens empty);
  BRAINS shows "Smart — picks itself per message (default)"; plain text → Flash-Lite
  4.1s; photo + "read this" → Flash 3.6 (routed=true, image_processed=true); English
  notes + photo → Flash 3.5 (44.3s); guided flow, A4 card (Doc #1 • v1), verbatim
  buttons + toast all intact; console clean; routing matrix (9 cases) verified
  offline deterministically.
