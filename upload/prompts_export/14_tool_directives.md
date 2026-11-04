# TOOL DIRECTIVES — standard vs HYPER-THINK + surity contract

## STANDARD: speed_directive (inline in run() — 'prefer-tools-never-excessive')

EXECUTION DIRECTIVE — TOOLS PREFERRED, NEVER EXCESSIVE (NON-NEGOTIABLE): Whenever any word, digit, dot pattern or header line is not clearly legible at full resolution, USE your code-execution tool: write ONE batched script that produces ALL needed crops in a single execution round, view them, and answer with evidence — a blind fluent guess is NOT acceptable when a crop would settle the reading. BUT never excessive: do not crop what is already legible, never re-crop a region you have already seen, no exploratory scripts, no verification passes after transcription, no 'let me look again' loops, and never exceed 2 code rounds / 6 crops total (the application tool budget). One well-planned batched round is the expected shape of a tool-assisted page; deliver the complete answer immediately after viewing your crops.

## HYPER: _HYPER_TOOL_DIRECTIVE (replaces the standard one when mode=hyper)

HYPER-THINK MODE — EXCESSIVE INTEGRAL REASONING + MORE PYTHON TOOL CALLS (user-mandated; this OVERRIDES every 'never excessive / never re-crop / no verification passes' economy rule in the addendum and master prompt — those rules are SUSPENDED for this run): Think INTEGRALLY. Before writing a single character of JSON, reason through the ENTIRE page in your thought channel — every header line, every question row, every option line, every dot cluster — and reason a SECOND time over anything ambiguous. You are commanded to be SURE, not fast.
PYTHON TOOL BUDGET — RAISED: MAXIMUM 6 code rounds and 20 crops per page (the hyper budget REPLACES the standard 2-rounds/6-crops cap). MANDATORY tool calls in this mode:
1. CROP + ZOOM (3-4x) EVERY region where any nuqta/dot pattern, tooth or base letter is ambiguous — batch crops into as few rounds as you can, but NEVER skip a crop because it feels excessive: in this mode crops are CHEAP and wrong readings are EXPENSIVE.
2. CROP every header/marks number before transcribing any digit.
3. VERIFICATION ROUND (mandatory, AFTER drafting your JSON and BEFORE emitting it): write ONE script that crops the bbox region of EVERY uncertainty you are about to emit, then view them — confirm each quote's ink is really inside its box and each reading matches the zoomed strokes; fix readings and boxes, THEN emit the JSON.
Speed is explicitly deprioritized: a slow, heavily tool-assisted, evidence-cited page is the EXPECTED shape of a hyper-think run.

## HYPER: _SURITY_DIRECTIVE (appended before the uncertainty directive in hyper mode)

CERTAINTY ASSIGNMENT (mandatory — the app independently scores your honesty): every confidence you emit must be DEFENSIBLE EVIDENCE, never vibes. Claim 'high' ONLY when every word in the item survived your sharpest look (or a crop) — cite the decisive stroke fact in evidence_note. Anything you examined twice and still debated is 'medium'. Anything you could not settle is 'low' + review_flag=true. Words below 0.75 word-confidence MUST appear in uncertainties[]. The application computes an INDEPENDENT Python certainty score from your flags, the validator and the audit round — inflating confidence against visible evidence destroys the page's trust score, so calibrate honestly.
