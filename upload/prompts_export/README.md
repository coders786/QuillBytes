# SonarDocs — COMPLETE PROMPT INVENTORY & ASSEMBLY MAP

Exported from repo `SonarDocs-AntigravityVer` @ `ddefb6c` (production, https://sonar-docs.vercel.app).
Everything the AI ever sees is in this folder. Nothing else exists.

## HOW THE SYSTEM PROMPT ASSEMBLES (batches.py :: load_system_instruction)

    parts = [
      "MASTER PROMPT (verbatim, highest priority — apply exactly as written):"
      <master prompt — chosen BY LANGUAGE below>
      "RUNTIME ADDENDUM:\n" + <02_runtime_addendum (R1–R6)>
      (urdu/english only) "ACTIVE SITUATION ARTICLE — <LANG> ..." + <08/09>
      (maths only)        "ACTIVE SITUATION ARTICLE — MATHEMATICS ..." + <10>
    ]
    joined with "\n"

**Compression rule:** the whole assembly passes through `_compress_system_prompt()`
(kills blank lines, bullets, rules, emoji/symbols) — EXCEPT the sindhi OG path,
which ships BYTE-VERBATIM (user-measured: the OG's commanding/teaching density is
what works; its stray-space weakness is fixed in code by the verbatim sanitizer,
not by editing the prompt).

## MASTER PROMPT SELECTION (per language)

| language | master file (this folder) | fallback chain |
|---|---|---|
| sindhi | `01_sindhi_ocr_master_full__OG_LIVE.md` (50,117 B — THE live one) | OG → 03 (v4) → 04 (v3) → 05 (system) |
| urdu   | `06_urdu_ocr_master_v1.md` | → 05 |
| english| `07_english_ocr_master_v1.md` | → 05 |

## ASSEMBLED SYSTEM-PROMPT SIZES (measured after R7 few-shots + constant optimization, commit 0cba1d1)

| language | subject | chars |
|---|---|---|
| sindhi | general | 58,088 |
| sindhi | mathematics | 60,432 |
| urdu | general | 16,414 |
| urdu | mathematics | 18,758 |
| english | general | 16,213 |
| english | mathematics | 18,557 |

(sindhi+maths is the biggest prompt — sindhi OG + addendum + maths article, all verbatim)

## THE SECOND LAYER — per-request task prompt (gemini_provider.py :: run())

    task_prompt =
      1. tool_directive          → 14 (standard "prefer-tools-never-excessive" OR HYPER-THINK)
      2. output_economy          → 15
      3. quality_block           → deterministic Python briefing (measured image stats — sharpness/contrast/size; NOT a fixed prompt; certainty.py)
      4. PAGE TASK               → 15
      5. _SURITY_DIRECTIVE       → 14 (hyper only)
      6. _UNCERTAINTY_DIRECTIVE  → 13
      7. memory_section          → "APPROVED INSTITUTIONAL CONTEXT" blocks (user-authored institutional-memory dossier text from the DB — YOUR editable content, injected when present)
      8. _JSON_SCHEMA_DESCRIPTION→ 12

    SYSTEM for retries/audit = system_instruction + <orthography guard 11>

## THE THIRD LAYER — follow-up calls

- **Audit round** (2nd Gemini call, same page, self-correction): → 15
- **Corrective JSON-only retry** (fires when ===JSON=== missing/truncated): → 15
- **Local agentic fallback** (glm runtime, sandbox-only): → 15
- **ocr-service defaults**: → 15

## WHAT TO EDIT SAFELY (recommendations if you optimize)

1. `02_runtime_addendum.md` — SAFEST high-leverage edit. It rides after the OG
   master and governs behavior mechanics (R1 tools, R2 output shape, R3 audit,
   R4 JSON, R5 questions-only, R6 think-predict). It ships VERBATIM (OG path),
   so keep its blank-line style — no need, but note it is NOT compressed.
2. `11–15` (code constants) — edit in `backend/app/services/gemini_provider.py`
   (and the speed_directive inline in run()). These are the biggest behavioral
   levers per token: schema, uncertainty rubric, tool budget numbers
   (2/6 standard, 6/20 hyper), audit checklist.
3. `01_OG master` — DO NOT reword casually. Its commanding works; v3/v4 (03/04)
   are the cautionary tale: condensing it made the model guess by rules.
   If you optimize it, change ONE section at a time and A/B on the real page.
4. `06/07 + 08/09/10` — urdu/english masters + situation articles; these ARE
   compressed in transit (blank lines stripped) — write them compression-tolerant
   (meaning must survive without list bullets).
5. Institutional-memory dossier text (injected as `memory_section`) is
   user-authored in the app UI — a free extra context channel you control at
   runtime without touching code.

## FILE LIST

| file | what | size |
|---|---|---|
| 01_sindhi_ocr_master_full__OG_LIVE.md | OG deep-research master (LIVE, verbatim, never compressed) | 50,117 B |
| 02_runtime_addendum__R1-R6.md | R1 tools / R2 output shape / R3 audit / R4 JSON / R5 questions-only / R6 think-predict / R7 few-shot thinking examples (worked traces) | 8,364 B |
| 03_sindhi_ocr_master_v4__fallback.md | v4 condensed (Situational Playbook) — FALLBACK only | 18,807 B |
| 04_sindhi_ocr_master_v3__fallback.md | v3 deep-research condensed — FALLBACK only | 17,504 B |
| 05_sindhi_ocr_system__last_resort.md | original short system prompt — LAST RESORT | 4,804 B |
| 06_urdu_ocr_master_v1.md | Urdu master | 4,335 B |
| 07_english_ocr_master_v1.md | English master | 4,204 B |
| 08_situation_urdu.md | Urdu situation article | 2,203 B |
| 09_situation_english.md | English situation article | 2,030 B |
| 10_situation_maths.md | Mathematics situation article | 2,280 B |
| 11_orthography_guards.md | Sindhi/Urdu/English hard-rule guards (code constants) | 2,890 B |
| 12_json_schema_task_block.md | the ===JSON=== machine target (in every task prompt) | 3,633 B |
| 13_uncertainty_directive.md | confidence rubric + bbox precision contract | 3,123 B |
| 14_tool_directives.md | standard vs HYPER tool budgets + surity contract | 3,339 B |
| 15_inline_runtime_prompts.md | output economy, PAGE TASK, audit round, corrective retry, agentic runtime | 7,038 B |
| _assembled_sizes.txt | measured assembled system sizes | 190 B |

Prompt-engineering constants (gemini_provider.py): temperature 0.1–0.35 by call,
thinking medium default / LOW corrective / HIGH hyper-audit, media_resolution HIGH,
max output 48K–65K on retries, tool budgets 2 rounds/6 crops (standard) and
6 rounds/20 crops (hyper).
