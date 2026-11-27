# THE THINKING REMODEL — how Quill's reasoning actually works

Status: THE CANONICAL DOC (written 2026-11-26 on user demand: "specially the
thinking remodeling doc"). This is the reference for every thinking law the
app carries — where each lives, what the teacher sees, and what must never
regress. Also served live at `/thinking-remodel.md` (a copy ships in
`frontend/public/`).

---

## 0. THE ORIGIN (the user's words that started the remodel)

> "is my general quill not that much intelligent to understand urdu and think
> about it a little?? don't restrain or restrict it's thinking to using
> functions. make it output quickly because i have to wait 1min"
> — user mandate, 2026-11-24

Two complaints, two fixes: the thinking was BOUND to tool scripts (the model
narrated function choreography instead of understanding), and it was SIZED
wrong (always-medium made even "salam" slow).

---

## 1. THE LAWS (each one is a hard, regression-protected rule)

### 1.1 THINK FREE (the core remodel)
`compose_agent.AGENT_SYSTEM_PROMPT` — "THINK FREE (your thinking is your own
— never a function script)": reason as much as the ask truly needs and no
more — what the words mean, what the document on screen has, what must change
or be built. Thinking is for UNDERSTANDING, never for narrating tool
choreography; tools are just the hands. A simple ask = one clean call or one
clean reply, immediately. A heavy ask = plan quietly inside the thinking, act
in as few calls as possible. The teacher's time is never spent watching
reasoning they cannot use.

### 1.2 THE TWO-LANE THINKING SIZER
`smart_route_chat_model()` (compose_agent.py): the chat brain stays
**gemini-3.5-flash-lite** on EVERY turn, but its thinking is sized to the ask:
- **plain talk -> LOW** — a little reasoning, the reply starts fast;
- **real work on the turn (photos/PDFs/docs attached, or an explicit
  solve/OCR/type ask) -> MEDIUM** — a misfired digitize/batch call costs the
  teacher a whole minute, so the router spends real thinking before it acts.
The old always-medium law (even "salam" waited) is dead. The router is a
deterministic regex lane-check, zero extra model calls, and the chosen lane
rides the status frame the UI shows ("Chat: ... (thinking=low)").

### 1.3 THOUGHT SUMMARIES ON — the live thinking strip
The chat relay turns carry `thinking_level` +
`ThinkingConfig(include_thoughts=True)` (compose_agent.py, the streaming chat
config): Gemini's thought summaries stream back and the UI renders them as
Quill's live thinking strip — the teacher watches short honest thoughts
appear, not a frozen spinner, not raw chain-of-thought.

### 1.4 THE VISIBLE PLAN + HEARTBEATS (paper turns)
#100: long paper builds show a **visible plan** (the blueprint's sections) and
a **per-section heartbeat** — a live "still writing section 3/5…" tick — so
silence never masquerades as thinking. The silent thinking wall is gone: every
long action either streams its thoughts, announces its plan, or beats a
heart. `_start_turn_heartbeat()` + `_emit_paper_snapshot()` own this.

### 1.5 THE DEADLINE BOUND (thinking has a wall)
#99's turn deadline: every budget in a turn — chat attempts, author stall
wall, retry pauses — is bounded by the **282s** wall (the Vercel
maxDuration=300 reality). Thinking that would run past the wall completes as
the honest in-wall failure card. A thought that never ends is a bug, not a
feature.

### 1.6 THE MODEL ROSTER (which brain thinks what)
- **Chat (every turn):** gemini-3.5-flash-lite, free-sized thinking
  (low/medium), function-calling, thought summaries ON.
- **Paper, plain text:** gemini-3.5-flash (the production author).
- **Paper, vision (photos/PDFs/OCR asks):** gemini-3.6-flash (it must READ
  the sheet to rebuild its format).
- **Search grounding:** gemini-3.5-flash-lite with the google_search tool
  (the book radar, the predictor, the web_search tool).
- **The storm law:** when flash engines 503, the lite brain slots at position
  TWO in every chain and the walk covers the FULL roster — a degraded hour
  still lands.
- **The transport law:** a streamed connection that dies transport-level in
  ~3s while blocking calls answer = the STREAMING SHAPE is dying, not the
  engine; the proven blocking call owns that attempt.

### 1.7 UNDERSTAND FIRST (Urdu is first-class — hard law)
Before answering or acting, the brain silently parses the teacher's FULL
message — Roman Urdu, Urdu script, Sindhi, English, mixed script, classroom
shorthand ("sirf mcqs rakho", "baki sab hata do"), abbreviations, Eastern or
Western digits — against the document on screen and the conversation so far.
NEVER answer a half-reading and NEVER fire a tool on one. Genuinely ambiguous
after a real read -> ONE short question, nothing more.

### 1.8 THE HONEST THINKING SURFACES
The teacher never sees machinery words (JSON, tools, models, tokens), but the
thinking leaves honest traces they CAN use: the live thinking strip (1.3),
status frames ("Chat: … (thinking=low)", "Paper engine: …"), the visible plan
+ heartbeats (1.4), and the results-are-the-truth law — "ho gaya" may only be
said when a tool result THIS turn actually confirmed it. A false done is the
one unforgivable answer.

---

## 2. THE RELATED REMODELS (same family, same doc)

- **THE DOC DOOR (2026-11-26):** typed `.txt`/`.docx` documents ride the
  attach tray; the server extracts their full text (Urdu/Sindhi/English,
  encoding-safe) and the text rides the turn — the model reads the typed
  document with its own eyes. `backend/app/services/doc_text.py`.
- **THE WEB SEARCH TOOL (2026-11-26):** the open web on demand —
  `web_search` in the tool roster, grounded through the search ladder
  (#103: Gemini grounding -> DDG html -> DDG lite -> Bing html -> Mojeek,
  four independent no-key witnesses at a hard 8s cap each); results are
  the truth, wire-down is said honestly, and a challenge page is weather,
  never a genuine "the web has nothing".
- **THE BOOK RADAR (#66) + THE PREDICTOR (#79):** the standing research
  passes — every exam turn rides research; caches make repeats free.

---

## 3. WHAT MUST NEVER REGRESS (the regression list)

1. Chat thinking is never tied to function-calling again.
2. "salam" class turns stay LOW-thinking and fast.
3. Thought summaries stay ON in the streaming chat config.
4. Every long paper turn carries the visible plan or a beating heart.
5. The 282s deadline bounds every thinking budget.
6. Urdu/Sindhi/mixed-script understanding precedes every action.
7. An honest failure card beats a silent wall, always.
