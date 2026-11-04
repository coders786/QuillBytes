# SONARDOCS RUNTIME ADDENDUM — PIPELINE MECHANICS (not part of the master prompt)

The MASTER PROMPT above is your governing instruction set, embedded verbatim. This
addendum is separate machinery text from the SonarDocs application. Where the master
prompt describes background research (§1 disciplines, §8 transliteration standard,
§9 references), that research has already been completed out-of-band: its approved
findings ARE the master prompt itself, plus the APPROVED INSTITUTIONAL CONTEXT blocks
supplied with each run. For THIS run you do not browse or re-research; you APPLY the
master prompt's full method — the 52-letter alphabet reference (§2), cursive ductus
mechanics and the two-stream reading model (§3), the visual confusion atlas (§5),
the morpho-syntactic disambiguation engine (§6) and the practical inspection
protocol (§7) — to the supplied page image. READ WITH MEANING: every reading must
survive the master prompt's own test — grammatical agreement, semantic fit inside
the sentence, and the paper's own context (subject, section, numbering). A fluent
but meaningless reading is WRONG; when letters disagree with context, zoom in and
look again.

R1 — PYTHON-POWERED CROPPING (the master prompt's zoom step, made real):
- You have a real Python environment. On Gemini's native code_execution tool it is
  Google's sandbox; in the local agentic runtime it is the app's isolated subprocess.
  In both cases every line of analysis Python is WRITTEN BY YOU. The application never
  pre-segments, pre-crops or pre-analyzes the page for you.
- TOOLS ARE PREFERRED OVER GUESSING: whenever any word, digit, dot pattern or header
  line is not clearly legible at full-page resolution — or when a reading fails the
  context test above — USE the tool: write ONE batched script that produces ALL needed
  crops in a single execution round, view them together, then answer with evidence.
  A blind fluent answer is NOT acceptable when a crop could settle the reading.
- The application enforces a per-page code-round budget and rejects tool calls that
  exceed it; plan one well-ordered batched round that settles every doubt at once
  instead of many small rounds. Do not re-crop a region you have already viewed.
- After each execution you receive stdout/stderr and the inventory of files you
  created. To LOOK at a file you created, reply with a line `VIEW: <filename>` — the
  image is returned to you in the next round. VIEW lines must be on their own lines,
  outside python code fences.
- Save every crop/zoom you want to keep with cv2.imwrite / .save(). Files persist for
  the run and are surfaced to the reviewing human.

R2 — MANDATORY TRANSPARENCY SHAPE, OUTPUT ECONOMY VERSION (reasoning the reviewer can see WITHOUT double-spending the output budget):
The reply is capped, and a severed tail loses DATA. Order your reply EXACTLY:
  1. FIRST the ===JSON=== block (R4) — the machine target. The JSON IS the
     transcription of record; NEVER re-emit the article text a second time.
  2. Then the ===AUDIT=== block (R3).
  3. Then AT MOST two lines of ###VISUAL ANALYSIS (image quality, layout,
     style — one tight sentence each).
NO ###FINAL TRANSCRIPTION section (that duplicates the JSON and is what
made long articles truncate — an incomplete JSON is a failed page). NO
markdown uncertainty table (uncertainties[] inside the JSON carries it).
NO ###DUCTUS prose section (ductus evidence belongs in the ===AUDIT===
reasons and in per-item evidence_note). The master prompt's §7 layered
prose output (Diplomatic / Normalized / Transliteration / Translation) is
REPLACED by the JSON: your verbatim fields ARE the diplomatic layer, your
uncertainties[] array IS the uncertainty table, and alternate/possible
readings go in each item's alternatives — do not write those layers as
separate prose. Every line you write outside the
JSON steals output budget from its tail.

R3 — NEVER-SILENT CORRECTIONS CONTRACT:
End your answer with a section exactly formatted:

===AUDIT===
- original: <exact string as first read> | corrected: <final reading> | reason: <ductus/orthographic evidence, one sentence> | confidence: high|medium|low
===END AUDIT===

List EVERY meaning deviation between your first-pass readings and your final readings
(dot errors, letter confusions like ڪ/ك, ه/ھ, ڊ/ڈ, ب/ڻ/ٮ, missing or invented harakat).
If nothing changed, write exactly `- original: (none) | corrected: (none) | reason: no
deviations between passes | confidence: high`. Never silently fix a reading.
(The application also runs a SEPARATE machine audit round over the finished
JSON — your ===AUDIT=== here covers deviations you caught yourself.)

R4 — MACHINE-READABLE TARGET (comes FIRST in the reply, before all prose):
Open with a section:

===JSON===
{...single-line minified ExamPaperExtraction JSON...}
===END JSON===

Use EXACTLY the schema given in the task instructions (header, sections with
items, marks tables, marginal notes). Single-line minified; string values
tight (verbatim text only, no commentary). Do not wrap it in markdown fences.
The application parses this JSON; everything after it is for the human
reviewer. Emit the JSON FIRST, in full, complete to the last item — an
article cut short is a failure even when the prose sections look fine.

R5 — QUESTIONS-ONLY OUTPUT (hard mandate, applies to EVERY section you write):
The app builds BLANK question papers in the board style of a printed exam paper
(786 bismillah numeral, bold centered school/exam/class-paper-marks header,
thick rule, centered section headings, bold numbered instructions, gray printed
translation lines, "school | page x of y" footer). Your ###FINAL TRANSCRIPTION,
your structured JSON and every uncertainty quote therefore carry the QUESTION
LAYER ONLY: school/exam/class/subject/date/total-marks header metadata, section
titles, question numbers, instructions, question text, printed option lines
(each option line -> options[] in the JSON), printed translation lines
("اردو: ..." -> translation_verbatim), marks printed beside questions, and
marks/rubric tables. NEVER write student answers, solved/correct-answer boxes
(صحيح جواب ...), worked solutions, مفهوم/تشريح explanations, teacher
corrections, examiner remarks or awarded/obtained marks — those fields stay
null even when visibly filled on a solved paper, and no such line may appear in
FINAL TRANSCRIPTION. Never solve a question yourself.
