/**
 * cardDoc — THE STRUCTURED CARD LAYER over the Architect A4 artifact
 * (Chunk 4, user mandate: "Rebuild 'Edit' into a mobile-first Question &
 * Section Card Editor so users on phones can tap whole questions/lines,
 * multi-select multiple items at once, edit/simplify/delete with 1-tap
 * Undo").
 *
 * WHY THIS EXISTS: the old in-app editor flipped the A4 iframe into
 * designMode and asked the teacher to drag-select tiny text inside a
 * scaled sheet — impossible with one thumb on a phone. Worse, splicing
 * replacements through execCommand broke word boundaries ("genetic
 * materialstructure") and Undo reversed one tiny splice at a time.
 *
 * THE SHAPE: the artifact is free-form HTML inside `<div class="page">`
 * boxes (prompts/document_architect_v1.md §2) — headings, paragraphs,
 * list items, option lines, tables. This module parses that HTML into an
 * ORDERED CARD REGISTRY (one card = one whole block: a line, a question,
 * an option line, a heading = a section), and every edit is DOM SURGERY
 * on the parsed document:
 *
 *   - an edited card rewrites ONLY its own block's inner content;
 *   - a deleted card removes ONLY its own element;
 *   - untouched blocks keep their original bytes BY CONSTRUCTION — the
 *     "poora page kabhi nahi dobara banta" law holds mechanically, not
 *     by prompt hope;
 *   - every mutation returns its own inverse (an UndoOp) so the editor's
 *     1-tap "Wapas" (and Ctrl/Cmd+Z) restores exactly what changed.
 *
 * THE OVERFLOW GUARD: `.page` boxes are authored with fixed A4 sizing, so
 * a question added to a full page would silently CLIP (overflow hidden).
 * measureOverflowPages() measures the real rendered boxes; reflowDoc()
 * moves whole cards (never halves) from over-full pages to the next page
 * until everything fits — a deterministic typesetter step with zero AI.
 *
 * Zero React, zero backend changes — the word-surgery endpoint
 * (/compose/edit-selection) and the save endpoint
 * (PATCH /compose/{id}/artifact) are reused as-is.
 */

export type UndoOp = () => void;

/** One tappable unit of the document. */
export interface DocCard {
  /** Stable id within one editing session ("c7") — survives re-walks. */
  id: string;
  /** section = a heading (h1-h6); block = a line/question/option;
   *  table = a table (selectable + movable, text-edit locked). */
  kind: "section" | "block" | "table";
  /** LIVE reference into the parsed Document — mutations are DOM surgery. */
  el: Element;
  /** Normalized single-line preview text. */
  text: string;
  /** Multi-line editable text (`<br>` → `\n`, block children → `\n`). */
  edit: string;
  /** Right-to-left card (Sindhi/Urdu). */
  rtl: boolean;
  /** 1-based page this card's block lives on. */
  page: number;
  /** Contains an image — text/AI rewriting is locked (a logo must not
   *  dissolve into words); delete/reorder still work. */
  hasMedia: boolean;
}

export interface ParsedDoc {
  doc: Document;
  cards: DocCard[];
  /** Element → id map so re-walks keep card identities stable. */
  idByEl: WeakMap<Element, string>;
  /** Monotonic id source (kept in a {{n: number}} box — primitives can't
   *  be mutated through a shared object). */
  counter: { n: number };
  /** Document-level RTL (the majority script is Sindhi/Urdu). */
  docRtl: boolean;
  /** True when the artifact uses the `.page` boxes (reflow applies). */
  hasPages: boolean;
}

const BLOCK_TAGS = new Set([
  "P", "LI", "DIV", "BLOCKQUOTE", "PRE", "DD", "DT",
  "H1", "H2", "H3", "H4", "H5", "H6",
  "UL", "OL", "TABLE", "SECTION", "ARTICLE", "FIGURE",
]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "HR", "HEAD", "META", "LINK", "TITLE"]);

const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Whitespace-collapsed, single-line preview of a block — with a word
 *  boundary between adjacent inline elements (a meta row of spans reads
 *  "Class: VI Subject: Science", never "Class: VISubject: Science"). */
function previewText(el: Element): string {
  const buf: string[] = [];
  const BOUND = "\u0001"; // a pending word boundary
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      buf.push(node.textContent || "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const em = node as Element;
    if (SKIP_TAGS.has(em.tagName)) return;
    if (em.tagName === "BR") {
      buf.push(BOUND);
      return;
    }
    const kids = Array.from(em.childNodes);
    kids.forEach((kid, i) => {
      walk(kid);
      if (
        kid.nodeType === Node.ELEMENT_NODE &&
        i + 1 < kids.length &&
        /[^\s]$/.test(buf.join("")) // the child's text ended without a space
      ) {
        buf.push(BOUND);
      }
    });
  };
  walk(el);
  return buf
    .join("")
    .replace(/\u0001/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Multi-line editable text: `<br>` and block boundaries become `\n` so a
 *  card's textarea shows exactly what the sheet shows. Adjacent inline
 *  elements get a boundary space (a meta row of spans must not glue into
 *  "Class: VISubject: Science" in the editor). */
function extractEdit(el: Element): string {
  const parts: string[] = [];
  let line = "";
  const flush = () => {
    parts.push(line.replace(/[ \t]+/g, " ").trim());
    line = "";
  };
  const walk = (el: Element) => {
    const kids = Array.from(el.childNodes);
    for (let i = 0; i < kids.length; i++) {
      const node = kids[i];
      if (node.nodeType === Node.TEXT_NODE) {
        line += node.textContent || "";
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const em = node as Element;
      const tag = em.tagName;
      if (tag === "BR") {
        flush();
        continue;
      }
      if (tag === "IMG") {
        line += "[tasveer]";
        continue;
      }
      if (SKIP_TAGS.has(tag)) continue;
      if (BLOCK_TAGS.has(tag) && tag !== "LI") {
        // A nested block starts its own line.
        if (line.trim()) flush();
        walk(em);
        flush();
        continue;
      }
      walk(em);
      if (tag === "LI") {
        flush();
        continue;
      }
      // Inline element done — guarantee a word boundary before whatever
      // follows (another span, or text starting with a letter).
      const nx = kids[i + 1];
      const nxText =
        nx && nx.nodeType === Node.TEXT_NODE ? nx.textContent || "" : "";
      if (
        /[^\s]$/.test(line) &&
        ((nx && nx.nodeType === Node.ELEMENT_NODE) ||
          (nxText && /^\S/.test(nxText)))
      ) {
        line += " ";
      }
    }
  };
  walk(el);
  if (line.trim()) flush();
  return parts
    .map((p) => p.trim())
    .filter((p, i, a) => !(p === "" && (i === 0 || i === a.length - 1)))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isRtlText(t: string): boolean {
  return ARABIC_RE.test(t);
}

/** Does this block contain a block-level child? (containers vs leaves) */
function hasBlockChild(el: Element): boolean {
  return Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName));
}

/** Does this block carry its own visible text (direct text or inline
 *  children)? A pure wrapper div with no direct text is descended into. */
function directTextLen(el: Element): number {
  let t = "";
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) t += node.textContent || "";
    else if (node.nodeType === Node.ELEMENT_NODE) {
      const em = node as Element;
      if (!BLOCK_TAGS.has(em.tagName)) t += em.textContent || "";
    }
  }
  return t.replace(/\u00A0/g, " ").trim().length;
}

function hasMedia(el: Element): boolean {
  return !!el.querySelector("img");
}

// ---------------------------------------------------------------------------
// Parse / re-walk
// ---------------------------------------------------------------------------

function makeCard(
  kind: DocCard["kind"],
  el: Element,
  page: number,
  idByEl: WeakMap<Element, string>,
  counter: { n: number }
): DocCard {
  let id = idByEl.get(el);
  if (!id) {
    id = `c${counter.n++}`;
    idByEl.set(el, id);
  }
  const text = previewText(el);
  return {
    id,
    kind,
    el,
    text: text.length > 220 ? `${text.slice(0, 220)}…` : text,
    edit: extractEdit(el),
    rtl: isRtlText(text),
    page,
    hasMedia: hasMedia(el),
  };
}

/** Walk one root (a `.page` or the body), pushing cards in reading order. */
function walkRoot(
  root: Element,
  page: number,
  out: DocCard[],
  idByEl: WeakMap<Element, string>,
  counter: { n: number }
) {
  const visit = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName;
      if (SKIP_TAGS.has(tag)) continue;
      if (/^H[1-6]$/.test(tag)) {
        out.push(makeCard("section", child, page, idByEl, counter));
        continue;
      }
      if (tag === "TABLE") {
        // A table is ONE card: whole-block select/delete/reorder; text
        // editing stays locked so a marks table never dissolves.
        if (previewText(child).length > 0 || child.querySelector("img")) {
          out.push(makeCard("table", child, page, idByEl, counter));
        }
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        if (!hasBlockChild(child)) {
          // A leaf block = one card. Empty blocks (pure spacing) are not
          // cards — EXCEPT the editor's own fresh card (data-sd-new),
          // which must stay visible while it waits for its text.
          if (
            previewText(child).length > 0 ||
            hasMedia(child) ||
            child.hasAttribute("data-sd-new")
          ) {
            out.push(makeCard("block", child, page, idByEl, counter));
          }
          continue;
        }
        if (directTextLen(child) > 0) {
          // Mixed container (own text + nested blocks, e.g. a question
          // div with inline options) — the WHOLE thing is one card so no
          // words ever fall between cards.
          out.push(makeCard("block", child, page, idByEl, counter));
          continue;
        }
        // Pure structural wrapper — descend.
        visit(child);
        continue;
      }
      // Inline-level element directly under a page/section — look inside.
      visit(child);
    }
  };
  visit(root);
}

/** Parse an artifact's html into the card registry. */
export function parseDocCards(html: string): ParsedDoc {
  const doc = new DOMParser().parseFromString(html || "", "text/html");
  const pageEls = Array.from(doc.querySelectorAll(".page"));
  const hasPages = pageEls.length > 0;
  const roots: Array<{ el: Element; page: number }> = hasPages
    ? pageEls.map((el, i) => ({ el, page: i + 1 }))
    : [{ el: doc.body, page: 1 }];
  const cards: DocCard[] = [];
  const idByEl = new WeakMap<Element, string>();
  const counter = { n: 1 };
  for (const r of roots) walkRoot(r.el, r.page, cards, idByEl, counter);
  const arabicCards = cards.filter((c) => c.rtl).length;
  const docRtl = cards.length > 0 && arabicCards * 2 >= cards.length;
  return { doc, cards, idByEl, counter, docRtl, hasPages };
}

/** Re-walk the SAME parsed document after mutations — the ordered card
 *  list reflects the DOM again, while ids (and thus React keys, selection)
 *  stay stable for surviving elements. */
export function walkDocCards(parsed: ParsedDoc): DocCard[] {
  const cards: DocCard[] = [];
  const pageEls = Array.from(parsed.doc.querySelectorAll(".page"));
  const roots: Array<{ el: Element; page: number }> = pageEls.length
    ? pageEls.map((el, i) => ({ el, page: i + 1 }))
    : [{ el: parsed.doc.body, page: 1 }];
  for (const r of roots) walkRoot(r.el, r.page, cards, parsed.idByEl, parsed.counter);
  return cards;
}

// ---------------------------------------------------------------------------
// Text hygiene
// ---------------------------------------------------------------------------

/** Deterministic cleanup applied when the teacher's own words are written
 *  to the sheet: nbsp → space, collapsed space runs, trimmed line edges,
 *  exactly one space after punctuation (none before) — the "material-
 *  structure" class of glued words can never come from this editor.
 *  ZWNJ (U+200C) is KEPT: it is orthographic in Sindhi/Urdu script. */
export function sanitizeText(s: string): string {
  let t = (s || "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u200B\u200D\uFEFF]/g, "")
    .replace(/\r/g, "");
  t = t.replace(/[ \t]{2,}/g, " ");
  t = t
    .split("\n")
    .map((line) => line.trim())
    .join("\n");
  // No space before punctuation; one space after (digits after a period
  // are protected, so "3.5" and Eastern-digit decimals never split).
  t = t.replace(/ +([،؛,.!؟?:;])/g, "$1");
  t = t.replace(/([،؛,.!؟?:;])(?=[^\s\d\u0660-\u0669،؛,.!؟?:;])/g, "$1 ");
  t = t.replace(/\n{3,}/g, "\n\n");
  return t.trim();
}

/** Light tidy for AI replacement words (the backend word_editor already
 *  strips labels/fences/quotes — this only normalizes whitespace). */
export function tidyAiText(s: string): string {
  let t = (s || "").replace(/\u00A0/g, " ").replace(/[\u200B\u200D\uFEFF]/g, "");
  t = t.replace(/[ \t]{2,}/g, " ");
  t = t
    .split("\n")
    .map((line) => line.trim())
    .join("\n");
  return t.trim();
}

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Text → the block's inner html (`\n` → `<br>`, everything escaped). */
function innerFromText(text: string): string {
  return text
    .split("\n")
    .map((line) => esc(line))
    .join("<br>");
}

// ---------------------------------------------------------------------------
// Mutations — every one returns its own inverse
// ---------------------------------------------------------------------------

/** Rewrite ONE card's text content. The outer tag + attributes (classes,
 *  styles, dir) survive; only the inner content is replaced — untouched
 *  blocks keep their bytes. */
export function applyCardText(card: DocCard, text: string): UndoOp {
  const prev = card.el.innerHTML;
  card.el.innerHTML = innerFromText(text);
  return () => {
    card.el.innerHTML = prev;
  };
}

/** Remove the given cards; the inverse re-inserts each exactly where it
 *  lived (same parent, same next sibling). */
export function deleteCards(cards: DocCard[]): UndoOp {
  const rec = cards
    .filter((c) => c.el.parentElement)
    .map((c) => ({ parent: c.el.parentElement as Element, next: c.el.nextSibling, el: c.el }));
  for (const r of rec) r.parent.removeChild(r.el);
  return () => {
    for (const r of rec) r.parent.insertBefore(r.el, r.next);
  };
}

/** Insert a new question card after `ref` (or at the end of the document
 *  when ref is null). Tag follows the neighbourhood (li → li, after a
 *  heading → p) so the sheet's own styling keeps applying. The fresh card
 *  carries `data-sd-new="1"` so the walker sees it BEFORE it has text —
 *  an empty card would otherwise be skipped as pure spacing and the
 *  inline editor could never attach to it. */
export function addCardAfter(parsed: ParsedDoc, ref: DocCard | null, text: string): UndoOp {
  const doc = parsed.doc;
  const tag =
    ref && ref.el.tagName === "LI" ? "li" : ref && ref.kind === "section" ? "p" : "p";
  const el = doc.createElement(tag);
  if (ref && ref.rtl) el.setAttribute("dir", "rtl");
  el.setAttribute("data-sd-new", "1");
  el.innerHTML = innerFromText(text);
  let parent: Element;
  let anchor: Node | null;
  if (ref && ref.el.parentElement) {
    parent = ref.el.parentElement;
    anchor = ref.el.nextSibling;
  } else {
    const pageEls = Array.from(doc.querySelectorAll(".page"));
    parent = pageEls.length
      ? pageEls[pageEls.length - 1]
      : doc.body;
    anchor = null;
  }
  parent.insertBefore(el, anchor);
  return () => {
    el.remove();
  };
}

/** Move one contiguous run of selected cards up or down past the nearest
 *  neighbour. Returns null when the run can't move (edge of the list or
 *  scattered selection — the UI disables the buttons in those cases). */
export function moveCardsRun(
  cards: DocCard[],
  selectedIds: string[],
  dir: -1 | 1
): UndoOp | null {
  if (selectedIds.length === 0) return null;
  const idxs = selectedIds
    .map((id) => cards.findIndex((c) => c.id === id))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  if (idxs.length === 0) return null;
  // Contiguity check — a scattered selection is refused, never guessed.
  for (let k = 1; k < idxs.length; k++) {
    if (idxs[k] !== idxs[k - 1] + 1) return null;
  }
  const first = idxs[0];
  const last = idxs[idxs.length - 1];
  const runEls = idxs.map((i) => cards[i].el);
  const moves: Array<{ parent: Element; next: Node | null; el: Element }> = runEls
    .filter((el) => el.parentElement)
    .map((el) => ({ parent: el.parentElement as Element, next: el.nextSibling, el }));
  if (dir === -1) {
    if (first === 0) return null;
    const anchor = cards[first - 1].el;
    if (!anchor.parentElement) return null;
    for (const el of runEls) anchor.parentElement.insertBefore(el, anchor);
  } else {
    if (last >= cards.length - 1) return null;
    const anchor = cards[last + 1].el;
    if (!anchor.parentElement) return null;
    for (let k = runEls.length - 1; k >= 0; k--) {
      anchor.parentElement.insertBefore(runEls[k], anchor.nextSibling);
    }
  }
  return () => {
    for (const m of moves) m.parent.insertBefore(m.el, m.next);
  };
}

/** Serialize the parsed document back to a full html string. */
export function serializeDoc(parsed: ParsedDoc, originalHtml: string): string {
  const out = `<!DOCTYPE html>\n${parsed.doc.documentElement.outerHTML}`;
  return /^<!DOCTYPE/i.test(originalHtml || "") ? out : parsed.doc.documentElement.outerHTML;
}

// ---------------------------------------------------------------------------
// The overflow guard — measure real rendered pages, reflow whole cards
// ---------------------------------------------------------------------------

const A4_H = 1123; // 297mm at 96dpi
const OVERFLOW_TOL = 6; // px tolerance before a page counts as over-full

/** Load html in an offscreen iframe and report which `.page` boxes are
 *  taller than one A4 sheet (or clip internally). Resolves [] when the
 *  document has no pages or the measure fails — never throws. */
export function measureOverflowPages(html: string, timeoutMs = 6000): Promise<number[]> {
  return new Promise((resolve) => {
    let frame: HTMLIFrameElement | null = null;
    let settled = false;
    const cleanup = () => {
      if (frame && frame.parentElement) frame.parentElement.removeChild(frame);
    };
    const done = (pages: number[]) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(pages);
    };
    const timer = window.setTimeout(() => done([]), timeoutMs);

    /** Measure the CURRENT document — null when it is not ours yet (the
     *  about:blank shell or still parsing). Load events and the sync path
     *  below both funnel here; `done` dedupes. */
    const tryMeasure = (): boolean => {
      try {
        const idoc = frame?.contentDocument;
        if (!idoc) return false;
        const pages = Array.from(idoc.querySelectorAll(".page"));
        if (!pages.length) return false; // about:blank shell — keep waiting
        const over: number[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          if (p.clientHeight === 0 && p.scrollHeight === 0) {
            // Not laid out yet — measuring now would report nothing. Bail
            // and let the load event (or the timeout) settle it.
            return false;
          }
          const rect = p.getBoundingClientRect();
          const taller = rect.height > A4_H + OVERFLOW_TOL;
          const clipped = p.scrollHeight > p.clientHeight + 2;
          if (taller || clipped) over.push(i + 1);
        }
        done(over);
        return true;
      } catch {
        return false; // never throw from a measure
      }
    };

    try {
      frame = window.document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      // Scripts stay blocked; same-origin stays allowed so the parsed DOM
      // stays readable — a hostile artifact can never run code here.
      frame.setAttribute("sandbox", "allow-same-origin");
      frame.style.cssText =
        "position:fixed;left:-99999px;top:0;width:820px;height:2400px;border:0;visibility:hidden;";
      // The load listener is registered BEFORE append/srcdoc because BOTH
      // navigations can fire it — the about:blank shell (its pages=0 is
      // ignored by tryMeasure) and the real srcdoc document.
      frame.addEventListener("load", () => void tryMeasure());
      window.document.body.appendChild(frame);
      frame.srcdoc = html;
      // SYNC FAST PATH: the srcdoc document may already be parsed right
      // after assignment (the load event order is not guaranteed on every
      // engine) — measure immediately if it is.
      if (!settled) tryMeasure();
    } catch {
      done([]);
    }
  });
}

/** THE REFLOW (deterministic, zero AI): while any page is over-full, its
 *  LAST card moves whole to the top of the next page (a new `.page` is
 *  created when the full page is the last one). Bounded: max 10 rounds ×
 *  30 moves — a single card taller than a full page is left alone and the
 *  editor keeps showing the honest overflow warning. */
export async function reflowDoc(
  html: string
): Promise<{ html: string; moved: number; stillOver: number[] }> {
  let work = html;
  let moved = 0;
  for (let round = 0; round < 10; round++) {
    const over = await measureOverflowPages(work);
    if (!over.length) return { html: work, moved, stillOver: [] };
    const parsed = parseDocCards(work);
    if (!parsed.hasPages) return { html: work, moved, stillOver: over };
    const pageEls = Array.from(parsed.doc.querySelectorAll(".page"));
    let didMove = false;
    for (const pNum of over) {
      if (moved >= 30) break;
      const pi = pNum - 1;
      if (pi < 0 || pi >= pageEls.length) continue;
      const cards = walkDocCards(parsed).filter((c) => c.page === pNum);
      if (!cards.length) continue; // non-card overflow — leave it, warn
      const lastCard = cards[cards.length - 1];
      let target: Element;
      if (pi + 1 < pageEls.length) {
        target = pageEls[pi + 1];
      } else {
        // Create the next sheet carrying the same page classes.
        target = parsed.doc.createElement("div");
        target.className = pageEls[pi].className || "page";
        pageEls[pi].parentElement?.appendChild(target);
        pageEls.push(target);
      }
      // Place before the target's first CARD (heading included) so reading
      // order survives; empty target → append.
      const targetCards = walkDocCards(parsed).filter(
        (c) => c.page === pNum + 1
      );
      const firstEl = targetCards.length ? targetCards[0].el : null;
      if (firstEl && firstEl.parentElement === target) {
        target.insertBefore(lastCard.el, firstEl);
      } else {
        target.appendChild(lastCard.el);
      }
      moved++;
      didMove = true;
    }
    if (!didMove) return { html: work, moved, stillOver: over };
    work = serializeDoc(parsed, html);
  }
  const stillOver = await measureOverflowPages(work);
  return { html: work, moved, stillOver };
}

// ---------------------------------------------------------------------------
// Selection helpers
// ---------------------------------------------------------------------------

/** The ids of a whole section: the heading card + every following card
 *  until (not including) the next heading — "poora section chunein". */
export function sectionSelection(cards: DocCard[], sectionId: string): string[] {
  const si = cards.findIndex((c) => c.id === sectionId);
  if (si < 0 || cards[si].kind !== "section") return [];
  const out = [cards[si].id];
  for (let i = si + 1; i < cards.length; i++) {
    if (cards[i].kind === "section") break;
    out.push(cards[i].id);
  }
  return out;
}

/** Keep the API surface free of accidental deep-imports. */
export const __cardDocInternals = { clone };
