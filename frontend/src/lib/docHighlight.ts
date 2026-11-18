/**
 * THE DOC HIGHLIGHT SYSTEM — one law, one source of truth. THE COMPLETE
 * REWRITE (user mandate, 2026-11-18: "rewrite the highlight system
 * completely").
 *
 * The old system scattered "the new document" across four cooperating
 * machines — an arrival ref set at three call sites and cleared by four
 * different guards, a ts-ordered "newest" memo, an index-keyed pen-circle
 * flash, and the card's own once-per-mount pop — and the glow rode the AND
 * of all of them. Every seam was a way to lie to the teacher:
 *
 *  - the mark was a REF: writing it re-renders nothing, so the glow only
 *    appeared if an unrelated update happened to paint at the right tick;
 *  - "newest" was ordered by Date.parse(ts) — a missing, stale or equal
 *    server ts silently reordered the truth, and its key format ("doc:”")
 *    could never match the card's own ("doc:undefined") — the AND failed
 *    and the glow landed on the FIRST card or no card at all;
 *  - the vision-QA fix patched the artifact but not the transcript, so the
 *    fixed card did not exist as an event and could never glow;
 *  - the pen-circle rode a captured message INDEX, which a staged turn or
 *    a late bubble could move onto the wrong message;
 *  - a chat switch inside the flash window drew the circle in the WRONG
 *    chat, and doc ids restart per chat, so a carried mark lit the first
 *    card of the next conversation.
 *
 * THE LAW now (four rules, no guards):
 *  1. THE NEWEST — every document event in the transcript is collected in
 *     scan order; the LAST one IS the newest. Transcript order is the
 *     arrival order the teacher saw; timestamps are display metadata and
 *     never decide the truth. One key format (docEventKey) for every side.
 *  2. THE GLOW — exactly one arrival mark (React STATE: writing it renders)
 *     names the landing; the glow shows on a card only when mark key, card
 *     key and newest key all agree, in the chat the mark landed in, inside
 *     the fresh window. One expired window, one moved key — the glow is
 *     off. Nothing to clear, nowhere to race.
 *  3. THE MARK IS CHAT-SCOPED — it carries the session id it landed in.
 *     Opening another chat (doc ids restart per chat!) can never light it,
 *     and a restore is not a landing: restored chats don't mark.
 *  4. THE FLASH DERIVES ITS ROW AT RENDER TIME — the pen-circle lands on
 *     the row that holds the newest document event (a doc landing) or the
 *     last assistant row (a plain reply), computed from the CURRENT
 *     transcript, never a captured index; and it carries its session id, so
 *     it can never draw itself in another chat.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ComposeSessionState, ComposeToolEvent, DocumentArtifact } from "./api";

/** The one key format — the memo, the card render and the mark all go
 *  through this, so a missing version can never split the truth again. */
export function docEventKey(docId: string, version: number | undefined): string {
  return `${docId}:${typeof version === "number" ? version : ""}`;
}

/** The events that mean "a document the teacher can see changed". */
const DOC_EVENT_TYPES = new Set(["document_created", "document_edited", "vision_fixed"]);

export type DocEventType = "document_created" | "document_edited" | "vision_fixed";

/** One document event in the transcript, with its scan coordinates. */
export interface DocEventSpan {
  key: string;
  docId: string;
  version: number | undefined;
  type: DocEventType;
  /** The assistant message holding the event (the flash row for a doc). */
  messageIndex: number;
  eventIndex: number;
}

/** The minimal message shape the scanner needs (ComposeChatMessage fits). */
export interface DocScanMessage {
  role: string;
  meta?: { tool_events?: Array<Record<string, unknown>> } | null;
}

/** THE SCAN — every document event in transcript order (message order,
 *  then event order inside the message). Order IS the truth. */
export function collectDocEvents(messages: DocScanMessage[]): DocEventSpan[] {
  const spans: DocEventSpan[] = [];
  messages.forEach((m, mi) => {
    if (m.role !== "assistant") return;
    const evs = Array.isArray(m.meta?.tool_events) ? m.meta!.tool_events! : [];
    evs.forEach((e, ei) => {
      const t = typeof e?.type === "string" ? e.type : "";
      if (!DOC_EVENT_TYPES.has(t)) return;
      const docId = typeof e.doc_id === "string" ? e.doc_id : "";
      if (!docId) return;
      spans.push({
        key: docEventKey(docId, typeof e.version === "number" ? e.version : undefined),
        docId,
        version: typeof e.version === "number" ? e.version : undefined,
        type: t as DocEventType,
        messageIndex: mi,
        eventIndex: ei,
      });
    });
  });
  return spans;
}

/** THE NEWEST — the LAST document event in scan order (never ts-ordered:
 *  server timestamps can be missing, stale or equal; the transcript order
 *  is what the teacher actually saw). */
export function newestDocEvent(messages: DocScanMessage[]): DocEventSpan | null {
  const spans = collectDocEvents(messages);
  return spans.length ? spans[spans.length - 1] : null;
}

/** THE FLASH ROW — derived at render time from the CURRENT transcript: the
 *  row holding the newest document event for a doc landing, else the last
 *  assistant row for a plain reply. -1 when nothing qualifies. */
export function arrivalRowIndex(messages: DocScanMessage[], openDoc: boolean): number {
  if (openDoc) {
    const newest = newestDocEvent(messages);
    if (newest) return newest.messageIndex;
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") return i;
  }
  return -1;
}

/** How long a landed card keeps the fresh window (#57: the calm law — the
 *  window drives only the tiny "Naya" chip on the card meta line and the
 *  one floating guide badge over the share button; the old emerald action
 *  flash and the five-second share glow are gone). */
export const DOC_GLOW_FRESH_MS = 6500;

/** THE ARRIVAL MARK — state, not a ref: writing it re-renders. */
export interface DocArrivalMark {
  key: string;
  /** The chat the landing happened in — the glow is chat-scoped by law. */
  sessionId: string | null;
  /** When the client saw the landing (the fresh window's origin). */
  at: number;
}

/** THE HOOK — the whole highlight system in one place: the newest key, the
 *  fresh glow, the arrival mark (with its ref mirror for effect readers),
 *  and the chat-scoped clearing. */
export function useDocHighlight(messages: DocScanMessage[], sessionId: string | null) {
  const [mark, setMark] = useState<DocArrivalMark | null>(null);
  // The ref mirror: effect readers (the vision-QA trigger) read at run time
  // without adding the mark to their dependency arrays.
  const markRef = useRef<DocArrivalMark | null>(null);
  // One re-render when the fresh window closes (the glow settles).
  const [, bumpFreshTick] = useState(0);
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  /** THE ONE ARRIVAL SIGNAL — call it where a document actually lands for
   *  the teacher (the turn landing, a vision fix). Opens the fresh glow
   *  window NOW — call it only when a card can actually paint this tick.
   *  `sessionId` SHOULD be passed by landing call sites: the send flow can
   *  land a turn into a session the view doesn't hold YET (the first
   *  document of a brand-new chat — the view's id is still null when the
   *  mark fires), and a mark scoped to the wrong chat never glows. When
   *  omitted, the on-screen chat is captured. Returns the marked key (the
   *  send flow's landed contract). */
  const markArrival = useCallback(
    (key: string, sessionId?: string | null): string => {
      const m: DocArrivalMark = {
        key,
        sessionId: sessionId === undefined ? sessionIdRef.current : sessionId,
        at: Date.now(),
      };
      markRef.current = m;
      setMark(m);
      return key;
    },
    []
  );

  /** THE MID-TURN ARM (the live hot reload) — the artifact REALLY changed
   *  mid-turn, but no card can paint yet (the tool_events ride the final
   *  session). This arms the vision-QA trigger through the ref mirror
   *  WITHOUT opening the fresh window: a window opened while no card
   *  exists just burns down before the landing — the landing's markArrival
   *  opens the glow when the teacher can actually SEE the card. */
  const armArrival = useCallback(
    (key: string, sessionId?: string | null): string => {
      markRef.current = {
        key,
        sessionId: sessionId === undefined ? sessionIdRef.current : sessionId,
        at: Date.now(),
      };
      return key;
    },
    []
  );

  /** Opening another chat / restoring one is not a landing — the mark and
   *  any armed flash die here (doc ids restart per chat; a carried mark
   *  lit the first card of the next conversation). */
  const clearMark = useCallback(() => {
    if (markRef.current !== null) {
      markRef.current = null;
      setMark(null);
    }
  }, []);

  // THE FRESH WINDOW — one timer, one re-render at expiry. No clearing
  // dances: the glow simply falls asleep when the window closes.
  useEffect(() => {
    if (!mark) return;
    const remain = DOC_GLOW_FRESH_MS - (Date.now() - mark.at);
    if (remain <= 0) {
      bumpFreshTick((t) => t + 1);
      return;
    }
    const t = window.setTimeout(() => bumpFreshTick((x) => x + 1), remain + 50);
    return () => window.clearTimeout(t);
  }, [mark]);

  const newest = useMemo(() => newestDocEvent(messages), [messages]);
  const newestKey = newest ? newest.key : "";
  // The ref mirror of the newest key — the away-return re-arm reads it at
  // event time (a render closure would hold the mount-time transcript).
  const newestKeyRef = useRef("");
  newestKeyRef.current = newestKey;

  /** THE AWAY RETURN — mark whatever the transcript's newest document is
   *  RIGHT NOW: a teacher coming back deserves the glow even when the
   *  landing fired while they were away and the window expired. No-op when
   *  the transcript holds no document event. */
  const markNewestArrival = useCallback((): string => {
    const k = newestKeyRef.current;
    if (!k) return "";
    return markArrival(k);
  }, [markArrival]);

  /** THE GLOW — the whole law in one predicate: the mark, the card and the
   *  newest event must all name the same key, in the chat the mark landed
   *  in, while the fresh window is open. */
  const isFresh = useCallback(
    (key: string) =>
      !!mark &&
      mark.key === key &&
      key !== "" &&
      key === newestKey &&
      mark.sessionId === sessionIdRef.current &&
      Date.now() - mark.at < DOC_GLOW_FRESH_MS,
    [mark, newestKey]
  );

  // The isFresh mirror — the QA probe evaluates the live law at event time.
  const isFreshRef = useRef<(key: string) => boolean>(() => false);
  isFreshRef.current = isFresh;

  // THE QA PROBE (the established verification pattern; harmless in
  // production): __sdHighlight.mark() / .newest() / .fresh(key) — the truth
  // the glow law sees RIGHT NOW, readable from the console.
  useEffect(() => {
    (window as unknown as { __sdHighlight?: unknown }).__sdHighlight = {
      mark: () => markRef.current,
      newest: () => newestKeyRef.current,
      fresh: (key: string) => isFreshRef.current(key),
    };
  });

  return {
    mark,
    markRef,
    markArrival,
    armArrival,
    markNewestArrival,
    clearMark,
    newest,
    newestKey,
    isFresh,
  };
}

/** THE TRANSCRIPT PATCH (the vision fix's missing half): the vision-QA
 *  route persists the vision_fixed event server-side, but this device's
 *  in-memory transcript still holds only the created event — the card
 *  list, the newest law and the glow would never see the fix until the
 *  next full refetch. Append the same event the server recorded, to the
 *  last assistant message, idempotently. Returns the patched session (the
 *  caller also saves it to the device library, so the fix survives a
 *  reload). */
export function appendVisionFixedEvent(
  session: ComposeSessionState,
  doc: DocumentArtifact
): ComposeSessionState {
  const messages = [...session.messages];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const evs: ComposeToolEvent[] = Array.isArray(m.meta?.tool_events)
      ? [...m.meta!.tool_events!]
      : [];
    const key = docEventKey(doc.doc_id, doc.current);
    const already = evs.some(
      (e) =>
        e.type === "vision_fixed" &&
        docEventKey(
          typeof e.doc_id === "string" ? e.doc_id : "",
          typeof e.version === "number" ? e.version : undefined
        ) === key
    );
    if (already) return session;
    evs.push({
      type: "vision_fixed",
      doc_id: doc.doc_id,
      version: doc.current,
      ts: new Date().toISOString(),
      origin: "vision_qa",
      summary: "Vision QA ne tasveer dekh kar theek kiya",
    });
    messages[i] = { ...m, meta: { ...(m.meta || {}), tool_events: evs } };
    break;
  }
  return { ...session, messages, document: doc };
}
