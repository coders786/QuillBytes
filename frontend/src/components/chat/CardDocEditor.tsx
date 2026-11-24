"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ListChecks,
  Loader2,
  PencilLine,
  PlusCircle,
  Square,
  Trash2,
  Type,
  Undo2,
  Wand2,
} from "@/components/icons";
import {
  editDocSelection,
  saveComposeArtifact,
  type ComposeSessionState,
  type DocumentArtifact,
} from "@/lib/api";
import {
  addCardAfter,
  applyCardText,
  deleteCards,
  measureOverflowPages,
  moveCardsRun,
  parseDocCards,
  reflowDoc,
  sanitizeText,
  sectionSelection,
  serializeDoc,
  tidyAiText,
  walkDocCards,
  type DocCard,
  type ParsedDoc,
  type UndoOp,
} from "@/lib/cardDoc";
import { EditorSaveBar } from "@/components/chat/EditorSaveBar";

/**
 * CardDocEditor — THE MOBILE-FIRST QUESTION & SECTION CARD EDITOR
 * (Chunk 4, user mandate: "users on phones can tap whole questions/lines,
 * multi-select multiple items at once, edit/simplify/delete with 1-tap
 * Undo").
 *
 * The A4 sheet stays the view/print truth (the other tab renders the same
 * WYSIWYG iframe as always). Editing, though, never asks for a fingertip
 * drag-selection ever again:
 *
 *   - EVERY block of the document is a tappable card (a line, a question,
 *     an option line, a heading = a section). One tap selects it; the
 *     checkbox fills. Taps are the whole interaction — no hover, no drag.
 *   - MULTI-SELECT: tap more cards to grow the selection; one chip on a
 *     selected section sweeps "poora section" (heading + its questions).
 *   - PLAIN-LANGUAGE ACTIONS on the selection: [Edit Text] (single card),
 *     [Asan lafz], [Sahi karo], a free instruction + [Badlein] (Quill
 *     rewrites ONLY the selected cards through the word-surgery endpoint —
 *     the rest of the page is untouched by construction), [Delete],
 *     [Upar]/[Neeche] reorder, [+ Naya Sawal].
 *   - 1-TAP UNDO "Wapas": every action pushes its exact inverse; one tap
 *     reverses one action (a 5-card delete restores 5 cards at once);
 *     Ctrl/Cmd+Z rides the same stack on desktop.
 *   - THE OVERFLOW GUARD: after every change a hidden measure frame reads
 *     the real A4 boxes — if the last page grew past 297mm, a calm amber
 *     line says so, and Save runs the deterministic reflow (whole cards
 *     move to the next page; nothing is ever clipped silently).
 *
 * Roman Urdu labels, 16px inputs (no iOS zoom), ≥44px targets, per-card
 * RTL direction.
 */

const MAX_AI_CARDS = 6; // one tap = at most 6 word-surgery calls (time-bounded)
const MAX_AI_CHARS = 750; // the backend's selection cap is 800 — stay inside

type AiAction = "easy" | "correct" | "custom";

const AI_INSTRUCTIONS: Record<AiAction, string> = {
  easy: "Aasan aur saral lafz mein likho — matlab wahi rahe",
  correct: "Spelling aur grammar ki ghaltiyan theek karo — matlab wahi rahe",
  custom: "",
};

/** One universal, truthful label set — a paper's question and a letter's
 *  paragraph are the same thing here: a LINE the teacher tapped whole. */
function cardLabel(card: DocCard, blockNo: number): string {
  if (card.kind === "section") return "Section";
  if (card.kind === "table") return "Table";
  return `Line ${blockNo}`;
}

/** The zero-jargon law: a raw fetch/HTTP message never reaches a teacher. */
function humanError(e: unknown): string {
  const raw = e instanceof Error ? e.message : "";
  if (raw && !/\d{3}|http|fetch|network|failed|error/i.test(raw)) return raw;
  return "Quill abhi jawab nahi de saka — thori dair baad dobara koshish karein. Aap ki tabdeeliyan mehfooz hain.";
}

export default function CardDocEditor({
  session,
  artifact,
  onClose,
  onSaved,
}: {
  session: ComposeSessionState;
  artifact: DocumentArtifact;
  onClose: () => void;
  onSaved: (s: ComposeSessionState) => void;
}) {
  // --- the parsed document + its ordered cards -----------------------------
  const parsedRef = useRef<ParsedDoc | null>(null);
  const [cards, setCards] = useState<DocCard[]>([]);
  const [docRtl, setDocRtl] = useState(false);

  // --- interaction state ----------------------------------------------------
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [instruction, setInstruction] = useState("");
  const [undoStack, setUndoStack] = useState<UndoOp[]>([]);
  const [dirty, setDirty] = useState(false);
  const [overflowPages, setOverflowPages] = useState<number[]>([]);
  const [measuring, setMeasuring] = useState(false);

  // --- ai + save state -------------------------------------------------------
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reflowing, setReflowing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const language = useMemo(
    () => (artifact.language as string) || session.language || undefined,
    [artifact.language, session.language]
  );

  /** Parse once per artifact version; afterwards the registry re-walks the
   *  same DOM so ids (React keys + selection) survive every mutation. */
  useEffect(() => {
    const parsed = parseDocCards(artifact.html || "");
    parsedRef.current = parsed;
    setCards(parsed.cards);
    setDocRtl(parsed.docRtl);
    setSelected([]);
    undoStackRef.current = [];
    setUndoStack([]);
    setDirty(false);
    setNote(null);
    setError(null);
  }, [artifact.html]);

  /* Dev diagnostics (harmless in prod): a live peek at the registry for
     E2E debugging — card count and whether the first card's element is
     still connected to the parsed document. The reflow probe runs the
     deterministic page-fitter against any html a test feeds it. */
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__QUILL_CARDDOC__ = () => ({
      cards: cards.length,
      firstConnected: cards.length ? cards[0].el.isConnected : null,
      inParsed:
        cards.length && parsedRef.current
          ? parsedRef.current.doc.contains(cards[0].el)
          : null,
      parseId: parsedRef.current ? parsedRef.current.counter.n : null,
    });
    (window as unknown as Record<string, unknown>).__QUILL_REFLOW_TEST__ = (
      html: string
    ) =>
      import("@/lib/cardDoc").then((m) =>
        m.reflowDoc(html).then((r) => ({ moved: r.moved, stillOver: r.stillOver }))
      );
    (window as unknown as Record<string, unknown>).__QUILL_MEASURE_TEST__ = (
      html: string
    ) =>
      import("@/lib/cardDoc").then((m) =>
        m.measureOverflowPages(html).then((r) => JSON.stringify(r))
      );
  }, [cards]);

  const refresh = useCallback(() => {
    const parsed = parsedRef.current;
    if (!parsed) return;
    setCards(walkDocCards(parsed));
  }, []);

  /* THE 1-TAP UNDO PAIR — every mutation pushes its exact inverse onto a
     REF-backed stack. The ref (not updater math) exists because undo RUNS
     a side effect; React strict mode double-invokes updaters and must
     never fire an undo twice. Ctrl/Cmd+Z rides the same stack. */
  const undoStackRef = useRef<UndoOp[]>([]);
  const pushUndo = useCallback((op: UndoOp) => {
    undoStackRef.current = [...undoStackRef.current.slice(-24), op];
    setUndoStack(undoStackRef.current);
    setDirty(true);
  }, []);
  const undo = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const op = stack[stack.length - 1];
    try {
      op();
    } catch {
      /* the DOM moved on — harmless */
    }
    undoStackRef.current = stack.slice(0, -1);
    setUndoStack(undoStackRef.current);
    refresh();
    setNote("Wapas kar diya.");
    setOverflowPages([]);
  }, [refresh]);
  useEffect(() => {
    if (!dirty || aiBusy || saving) return;
    const t = window.setTimeout(() => {
      const parsed = parsedRef.current;
      if (!parsed) return;
      setMeasuring(true);
      measureOverflowPages(serializeDoc(parsed, artifact.html || "")).then((over) => {
        setOverflowPages(over);
        setMeasuring(false);
      });
    }, 650);
    return () => window.clearTimeout(t);
  }, [cards, dirty, aiBusy, saving, artifact.html]);

  // --- selection -------------------------------------------------------------

  const cardById = useMemo(() => {
    const m = new Map<string, DocCard>();
    for (const c of cards) m.set(c.id, c);
    return m;
  }, [cards]);

  const toggleSelect = useCallback((id: string) => {
    setEditingId(null);
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const clearSelection = useCallback(() => setSelected([]), []);

  const selectWholeSection = useCallback(() => {
    const sid = selected.find((id) => cardById.get(id)?.kind === "section");
    if (!sid) return;
    setSelected(sectionSelection(cards, sid));
  }, [cards, cardById, selected]);

  // Contiguous run (needed for reorder); null when scattered/empty.
  const contiguousRun = useMemo(() => {
    if (selected.length === 0) return null;
    const idxs = selected
      .map((id) => cards.findIndex((c) => c.id === id))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);
    if (idxs.length !== selected.length) return null;
    for (let k = 1; k < idxs.length; k++) {
      if (idxs[k] !== idxs[k - 1] + 1) return null;
    }
    return idxs;
  }, [cards, selected]);

  const canMoveUp = !!contiguousRun && contiguousRun[0] > 0;
  const canMoveDown =
    !!contiguousRun && contiguousRun[contiguousRun.length - 1] < cards.length - 1;

  const selectedCards = useMemo(
    () => selected.map((id) => cardById.get(id)).filter((c): c is DocCard => !!c),
    [selected, cardById]
  );
  const aiTargets = useMemo(
    () => selectedCards.filter((c) => c.kind !== "table" && !c.hasMedia),
    [selectedCards]
  );
  const lockedCount = selectedCards.length - aiTargets.length;

  // --- mutations --------------------------------------------------------------

  const commitTextEdit = useCallback(
    (card: DocCard, text: string) => {
      const clean = sanitizeText(text);
      if (!clean) {
        // An emptied card is a delete — never a blank hole on the sheet.
        const op = deleteCards([card]);
        op();
        pushUndo(op);
        setNote("Khali line hat gayi.");
        refresh();
        return;
      }
      if (clean === card.edit.trim()) {
        setEditingId(null);
        return;
      }
      const op = applyCardText(card, clean);
      // The card now has real text — it no longer needs the fresh-card
      // marker that keeps empty new cards visible to the walker.
      card.el.removeAttribute("data-sd-new");
      pushUndo(op);
      setNote("Sirf yehi line badli — page ka baqi sab waisa hi.");
      setEditingId(null);
      refresh();
    },
    [pushUndo, refresh]
  );

  const runAi = useCallback(
    async (action: AiAction) => {
      if (aiBusy || aiTargets.length === 0) return;
      const instr =
        action === "custom"
          ? sanitizeText(instruction)
          : AI_INSTRUCTIONS[action];
      if (!instr) {
        setError("Pehle likhein Quill kya kare — phir Badlein dabayen.");
        return;
      }
      const targets = aiTargets.slice(0, MAX_AI_CARDS);
      const skipped = aiTargets.length - targets.length;
      const tooLong = targets.filter((c) => c.edit.length > MAX_AI_CHARS);
      const usable = targets.filter((c) => c.edit.length <= MAX_AI_CHARS);
      if (usable.length === 0) {
        setError(
          "Yeh lamba text AI ke ek jhatke se bada hai — usay [Edit Text] se khud badlein."
        );
        return;
      }
      setAiBusy(true);
      setError(null);
      setNote(null);
      const parsed = parsedRef.current;
      const context = (parsed?.doc.body.textContent || "").replace(/\s+/g, " ").slice(0, 3000);
      const appliedOps: UndoOp[] = [];
      let failAt: number | null = null;
      try {
        for (let i = 0; i < usable.length; i++) {
          const card = usable[i];
          setAiProgress(
            `Quill line ${i + 1}/${usable.length} badal raha hai — bas chand second…`
          );
          const replacement = tidyAiText(
            await editDocSelection(context, card.edit, instr, language)
          );
          if (!replacement) {
            failAt = i;
            break;
          }
          appliedOps.push(applyCardText(card, replacement));
        }
      } catch (e) {
        failAt = appliedOps.length;
        setError(humanError(e));
      }
      if (appliedOps.length > 0) {
        for (const op of appliedOps) op();
        const compound: UndoOp = () => {
          [...appliedOps].reverse().forEach((op) => op());
        };
        pushUndo(compound);
        refresh();
        let msg =
          appliedOps.length === 1
            ? "1 line badli — page ka baqi sab waisa hi."
            : `${appliedOps.length} lines badlin — page ka baqi sab waisa hi.`;
        if (failAt != null) {
          msg += ` Line ${failAt + 1} par AI ruk gaya — baqi badal gayin.`;
        }
        if (tooLong.length > 0) {
          msg += ` ${tooLong.length} lambi line AI se nahi badli (text bohat lamba hai — Edit Text se khud badlein).`;
        }
        if (skipped > 0) {
          msg += ` ${skipped} aur chuni thin — ek waqt mein ${MAX_AI_CARDS} lines.`;
        }
        setNote(msg);
      } else if (failAt == null) {
        setError("AI ne khaali jawab diya — dobara koshish karein.");
      }
      setAiProgress(null);
      setAiBusy(false);
    },
    [aiBusy, aiTargets, instruction, language, pushUndo, refresh]
  );

  const runDelete = useCallback(() => {
    if (selectedCards.length === 0) return;
    const n = selectedCards.length;
    // deleteCards APPLIES the removal at call time and returns the UNDO —
    // push it, never call it (calling it would undo the delete at once).
    const op = deleteCards(selectedCards);
    pushUndo(op);
    setSelected([]);
    setNote(
      n === 1
        ? "1 line hat gayi — Wapas se wapas aa jayegi."
        : `${n} lines hat gayin — Wapas se sab wapas aa jayengi.`
    );
    refresh();
  }, [pushUndo, refresh, selectedCards]);

  const runMove = useCallback(
    (dir: -1 | 1) => {
      if (contiguousRun == null) return;
      // moveCardsRun applies the move at call time; the return is the UNDO.
      const op = moveCardsRun(cards, selected, dir);
      if (!op) return;
      pushUndo(op);
      setNote(dir === -1 ? "Upar kar diya." : "Neeche kar diya.");
      refresh();
    },
    [contiguousRun, cards, pushUndo, refresh, selected]
  );

  const runAdd = useCallback(() => {
    const parsed = parsedRef.current;
    if (!parsed) return;
    const ref =
      selected.length > 0
        ? cardById.get(selected[selected.length - 1]) || cards[cards.length - 1] || null
        : cards[cards.length - 1] || null;
    // An EMPTY new card — typing happens in the inline editor that opens
    // right after; an empty confirm deletes it, so junk never reaches a save.
    // addCardAfter inserts at call time; the return is the UNDO.
    const op = addCardAfter(parsed, ref, "");
    pushUndo(op);
    refresh();
    const next = walkDocCards(parsed);
    const newCard =
      next.find((c) => !cards.some((old) => old.id === c.id)) || null;
    setSelected([]);
    if (newCard) {
      setEditingId(newCard.id);
      setDraft("");
    }
  }, [cardById, cards, docRtl, pushUndo, refresh, selected]);

  /* The undo pair lives ABOVE (right after refresh) so every callback's
     dependency array can reference it safely. */

  // Ctrl/Cmd+Z rides the same stack (desktop progressive enhancement).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        const target = e.target as HTMLElement | null;
        const inField =
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable);
        if (inField) return; // the field's own native undo wins
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo]);

  // --- save (with the deterministic reflow) ----------------------------------

  const save = useCallback(async () => {
    const parsed = parsedRef.current;
    if (!parsed || saving) return;
    setSaving(true);
    setError(null);
    try {
      let html = serializeDoc(parsed, artifact.html || "");
      if (parsed.hasPages && dirty) {
        setReflowing(true);
        const r = await reflowDoc(html);
        html = r.html;
        setReflowing(false);
        setOverflowPages(r.stillOver);
        if (r.moved > 0) {
          setNote(
            r.moved === 1
              ? "1 line agli page par gayi — kuch bhi kata nahi."
              : `${r.moved} lines agli pages par gayin — kuch bhi kata nahi.`
          );
        }
      }
      const next = await saveComposeArtifact(session.id, {
        html,
        note: "Card editor",
      });
      onSaved(next);
    } catch (e) {
      setReflowing(false);
      setError(
        e instanceof Error && e.message && !/\d{3}|http|fetch|network|failed|error/i.test(e.message)
          ? e.message
          : "Save nahi hui — dobara koshish karein. Aap ki tabdeeliyan is page par mehfooz hain."
      );
    } finally {
      setSaving(false);
    }
  }, [artifact.html, dirty, onSaved, saving, session.id]);

  // --- render -----------------------------------------------------------------

  const selectionCount = selected.length;
  const single =
    selectionCount === 1 ? cardById.get(selected[0]) || null : null;
  const canEditText =
    !!single && single.kind !== "table" && !single.hasMedia && editingId == null;

  let blockCounter = 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* THE HINT — one calm line that says the whole contract. */}
      <div
        className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-zinc-50 border-b border-zinc-200 text-[11.5px] font-semibold text-zinc-700"
        role="status"
      >
        <ListChecks className="w-3.5 h-3.5 shrink-0 text-zinc-500" aria-hidden />
        <span className="min-w-0 flex-1">
          Line pe tap karein — chun kar badlein. Quill sirf chuni hui lines badalta hai, poora
          page kabhi nahi.
        </span>
        {dirty && (
          <span className="shrink-0 rounded-full bg-zinc-900 text-white px-2 py-0.5 text-[9.5px] font-bold">
            edited
          </span>
        )}
      </div>

      {/* THE OVERFLOW GUARD — honest, non-blocking, bottom-anchored copy. */}
      {(overflowPages.length > 0 || measuring) && (
        <div
          className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-amber-50 border-b border-amber-200 text-[11px] font-semibold text-amber-900"
          role="status"
        >
          {measuring ? (
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-amber-700" aria-hidden />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" aria-hidden />
          )}
          <span className="min-w-0 flex-1">
            {measuring
              ? "Pages check ho rahe hain…"
              : `Page ${overflowPages.join(", ")} lamba ho gaya hai — Save karte waqt Quill lines agli page par khud le jayega (kuch kata nahi).`}
          </span>
        </div>
      )}

      {/* THE CARDS — the whole document, one tappable line each. */}
      <div
        className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll bg-zinc-100 px-3 py-3"
        role="list"
        aria-label="Document ke sawal cards"
      >
        {cards.length === 0 && (
          <div className="text-[12px] text-zinc-500 text-center py-8">
            Is document mein koi editable line nahi mili.
          </div>
        )}
        {cards.map((card, i) => {
          const prev = i > 0 ? cards[i - 1] : null;
          const showPage = !prev || prev.page !== card.page;
          const isSel = selected.includes(card.id);
          if (card.kind === "block") blockCounter++;
          const label = cardLabel(card, blockCounter);
          return (
            <div key={card.id} role="listitem">
              {showPage && (
                <div className="flex items-center gap-2 my-2 first:mt-0" aria-hidden>
                  <span className="h-px flex-1 bg-zinc-300" />
                  <span className="text-[9.5px] font-bold uppercase tracking-wide text-zinc-400">
                    Page {card.page}
                  </span>
                  <span className="h-px flex-1 bg-zinc-300" />
                </div>
              )}
              {editingId === card.id ? (
                /* THE INLINE EDITOR — one card's own text, 16px, RTL-aware. */
                <div className="rounded-xl border-2 border-zinc-900 bg-white p-2.5 mb-2">
                  <div className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-500 mb-1.5 flex items-center gap-1.5">
                    <PencilLine className="w-3 h-3" aria-hidden />
                    {label} likhein
                  </div>
                  <textarea
                    autoFocus
                    rows={Math.min(6, Math.max(2, card.edit.split("\n").length + 1))}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    dir={card.rtl ? "rtl" : "ltr"}
                    aria-label={`${label} ka naya text`}
                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-[16px] leading-snug bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-400 resize-y"
                  />
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      onClick={() => commitTextEdit(card, draft)}
                      className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center gap-1.5 transition"
                      aria-label="Text theek karein"
                    >
                      <Check className="w-4 h-4" aria-hidden />
                      Theek hai
                    </button>
                    <button
                      onClick={() => {
                        setEditingId(null);
                        setDraft("");
                      }}
                      className="h-11 px-4 rounded-xl border border-zinc-300 text-zinc-700 text-sm font-bold hover:bg-zinc-100 transition"
                      aria-label="Editing rad karein"
                    >
                      Rad karein
                    </button>
                    <span className="flex-1" />
                    <span className="text-[10px] text-zinc-400 hidden sm:inline">
                      Enter = nayi line
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSel}
                  aria-label={`${label}: ${card.text.slice(0, 80)}`}
                  onClick={() => toggleSelect(card.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleSelect(card.id);
                    }
                  }}
                  className={`w-full text-left rounded-xl border p-2.5 mb-2 transition select-none ${
                    isSel
                      ? "border-zinc-900 bg-white ring-2 ring-zinc-900/15"
                      : "border-zinc-200 bg-white hover:border-zinc-400"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`shrink-0 w-6 h-6 rounded-md border flex items-center justify-center mt-0.5 transition ${
                        isSel
                          ? "bg-zinc-900 border-zinc-900 text-white"
                          : "bg-white border-zinc-400 text-transparent"
                      }`}
                      aria-hidden
                    >
                      <Check className="w-4 h-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 mb-0.5">
                        <span className="text-[9.5px] font-bold uppercase tracking-wide text-zinc-400">
                          {label}
                        </span>
                        {card.kind === "table" && (
                          <span className="text-[9px] font-bold rounded-full bg-zinc-100 border border-zinc-200 px-1.5 text-zinc-500">
                            table — select/delete only
                          </span>
                        )}
                        {card.hasMedia && (
                          <span className="text-[9px] font-bold rounded-full bg-zinc-100 border border-zinc-200 px-1.5 text-zinc-500">
                            tasveer
                          </span>
                        )}
                      </span>
                      <span
                        dir={card.rtl ? "rtl" : "ltr"}
                        className={`block text-[13.5px] leading-snug text-zinc-800 ${
                          isSel ? "" : "line-clamp-2"
                        }`}
                      >
                        {card.text}
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* THE SELECTION ACTIONS — plain-language, thumb-zone, only when a
          selection exists (zero dead buttons). */}
      {selectionCount > 0 && (
        <div className="shrink-0 border-t border-zinc-200 bg-white px-3 pt-2 pb-1.5">
          <div className="flex items-center gap-1.5 overflow-x-auto sd-chat-scroll pb-1.5">
            {canEditText && (
              <button
                onClick={() => {
                  if (!single) return;
                  setEditingId(single.id);
                  setDraft(single.edit);
                }}
                className="h-11 px-3 shrink-0 rounded-full border border-zinc-900 bg-white text-zinc-900 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-900 hover:text-white transition"
                aria-label="Text badlein"
              >
                <Type className="w-4 h-4" aria-hidden />
                Edit Text
              </button>
            )}
            {single?.kind === "section" && (
              <button
                onClick={selectWholeSection}
                className="h-11 px-3 shrink-0 rounded-full border border-zinc-300 bg-white text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition"
                aria-label="Poora section chunein"
                title="Section + iske saari lines ek saath chun lo"
              >
                <ListChecks className="w-4 h-4" aria-hidden />
                Poora section
              </button>
            )}
            {aiTargets.length > 0 && (
              <>
                <button
                  onClick={() => void runAi("easy")}
                  disabled={aiBusy}
                  className="h-11 px-3 shrink-0 rounded-full border border-zinc-300 bg-white text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition disabled:opacity-60"
                  aria-label="Asan lafz mein badlein"
                >
                  <Wand2 className="w-4 h-4" aria-hidden />
                  Asan lafz
                </button>
                <button
                  onClick={() => void runAi("correct")}
                  disabled={aiBusy}
                  className="h-11 px-3 shrink-0 rounded-full border border-zinc-300 bg-white text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition disabled:opacity-60"
                  aria-label="Spelling grammar theek karein"
                >
                  <Check className="w-4 h-4" aria-hidden />
                  Sahi karo
                </button>
              </>
            )}
            <button
              onClick={runDelete}
              disabled={aiBusy}
              className="h-11 px-3 shrink-0 rounded-full border border-red-300 bg-white text-red-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-red-50 transition disabled:opacity-60"
              aria-label="Chuni hui lines hatayen"
            >
              <Trash2 className="w-4 h-4" aria-hidden />
              Delete ({selectionCount})
            </button>
            <button
              onClick={() => runMove(-1)}
              disabled={!canMoveUp || aiBusy}
              className="h-11 px-3 shrink-0 rounded-full border border-zinc-300 bg-white text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition disabled:opacity-40"
              aria-label="Upar karein"
              title={
                contiguousRun == null
                  ? "Reorder ke liye lagatar (paas paas) cards chunein"
                  : "Upar karein"
              }
            >
              <ArrowUp className="w-4 h-4" aria-hidden />
              Upar
            </button>
            <button
              onClick={() => runMove(1)}
              disabled={!canMoveDown || aiBusy}
              className="h-11 px-3 shrink-0 rounded-full border border-zinc-300 bg-white text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition disabled:opacity-40"
              aria-label="Neeche karein"
              title={
                contiguousRun == null
                  ? "Reorder ke liye lagatar (paas paas) cards chunein"
                  : "Neeche karein"
              }
            >
              <ArrowDown className="w-4 h-4" aria-hidden />
              Neeche
            </button>
            <button
              onClick={clearSelection}
              className="h-11 px-3 shrink-0 rounded-full text-zinc-500 text-[12px] font-bold hover:bg-zinc-100 transition"
              aria-label="Selection clear karein"
            >
              Clear
            </button>
          </div>
          {lockedCount > 0 && (
            <div className="text-[10px] text-zinc-500">
              {lockedCount} chuni hui line table/tasveer hai — AI text usay nahi badalta; delete
              aur reorder chalti hain.
            </div>
          )}
        </div>
      )}

      {/* THE AI INSTRUCTION — free words on the selection. */}
      <div className="shrink-0 border-t border-zinc-200 bg-zinc-50 px-3 pt-2 pb-1">
        <div className="flex items-center gap-1.5">
          <input
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && selectionCount > 0) void runAi("custom");
            }}
            placeholder={
              selectionCount > 0
                ? "Chuni hui lines ke saath kya karein? (fe: sawal chhota karo)"
                : "Pehle line chunein — phir yahan hukm likhein"
            }
            dir="auto"
            aria-label="Chuni hui lines ke liye hukm"
            className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-300 px-3 text-[16px] bg-white text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400"
          />
          <button
            onClick={() => void runAi("custom")}
            disabled={aiBusy || selectionCount === 0}
            className="h-11 shrink-0 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center gap-1.5 transition disabled:opacity-60"
            title="Sirf chuni hui lines badlega — poora page kabhi nahi banega"
            aria-label="Chuni hui lines badlein"
          >
            {aiBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            <span>Badlein</span>
          </button>
        </div>
        <div className="text-[10.5px] text-zinc-500 mt-1.5 flex items-center gap-1">
          <Wand2 className="w-3 h-3 shrink-0 text-zinc-400" aria-hidden />
          Quill sirf chuni hui lines likhta hai — poora page dobara KABHI nahi banta.
        </div>
        {aiProgress && (
          <div
            className="mt-1.5 text-[11px] text-zinc-800 bg-white border border-zinc-300 rounded-lg px-2 py-1 flex items-center gap-1.5"
            role="status"
          >
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden />
            {aiProgress}
          </div>
        )}
      </div>

      {/* THE FOOTER — add + undo always in thumb reach. */}
      <div
        className="shrink-0 border-t border-zinc-200 bg-white px-3 pt-2 flex items-center gap-2"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        <button
          onClick={runAdd}
          disabled={aiBusy || saving || reflowing}
          className="h-11 px-3 rounded-xl border border-dashed border-zinc-400 text-zinc-700 text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-zinc-100 transition disabled:opacity-60"
          aria-label="Nayi line add karein"
        >
          <PlusCircle className="w-4 h-4" aria-hidden />
          Nayi Line
        </button>
        <span className="flex-1" />
        <button
          onClick={undo}
          disabled={undoStack.length === 0 || aiBusy || saving || reflowing}
          className={`h-11 px-3 rounded-xl text-[12.5px] font-bold flex items-center gap-1.5 transition disabled:opacity-40 ${
            undoStack.length > 0
              ? "border border-zinc-900 bg-white text-zinc-900 hover:bg-zinc-900 hover:text-white"
              : "border border-zinc-200 text-zinc-400"
          }`}
          title="Pichli tabdeeli wapas (Ctrl+Z bhi chalta hai)"
          aria-label={`Wapas — ${undoStack.length} tabdeeliyan undo ho sakti hain`}
        >
          <Undo2 className="w-4 h-4" aria-hidden />
          Wapas{undoStack.length > 0 ? ` (${undoStack.length})` : ""}
        </button>
      </div>

      {reflowing && (
        <div
          className="shrink-0 px-3 py-2 bg-zinc-50 border-t border-zinc-200 text-zinc-700 text-xs font-semibold text-center"
          role="status"
        >
          Pages theek ho rahe hain — lines pooray-pooray move hongi…
        </div>
      )}

      {note && (
        <div
          className="shrink-0 px-3 py-2 bg-emerald-50 border-t border-emerald-200 text-emerald-900 text-xs font-medium"
          role="status"
        >
          <Check className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-emerald-700" aria-hidden />
          {note}
        </div>
      )}

      {error && (
        <div
          className="shrink-0 px-3 py-2 bg-red-50 border-t border-red-200 text-red-800 text-xs font-medium"
          role="alert"
        >
          <AlertTriangle className="inline w-3.5 h-3.5 mr-1 -mt-0.5 text-red-600" aria-hidden />
          {error}
        </div>
      )}

      <EditorSaveBar
        saving={saving}
        onSave={() => void save()}
        onCancel={onClose}
        dirty={dirty}
      />
    </div>
  );
}
