/**
 * outbox — THE OFFLINE SEND LAW (#89, SPEED_OFFLINE_PLAN S2).
 *
 * User mandate: "just like youtube... user without wifi just like an app
 * browse and download their old chats" — and nothing they type may ever be
 * lost. With no internet, a send no longer fails into the generic error
 * path: the message lands in the outbox (`sd_outbox`, FIFO, capped), the
 * bubble shows a queued chip, and when the connection returns AND that
 * chat is open (turn idle), the queue drains through the EXISTING send
 * path — the real streaming turn, never a fake reply.
 *
 * The same module carries the DRAFT GUARD: the composer's text persists
 * per chat (`sd_draft_<id>`) on every keystroke, so a reload, a crash or
 * a phone call can never eat a half-written paper request again.
 * Everything is best-effort localStorage: private mode loses the guard,
 * never the chat flow.
 */

export interface OutboxItem {
  id: string;
  /** The local chat this message belongs to (null = the new-chat view). */
  chatId: string | null;
  text: string;
  ts: number;
}

const OUTBOX_KEY = "sd_outbox";
const OUTBOX_CAP = 20;
const DRAFT_PREFIX = "sd_draft_";

function readOutbox(): OutboxItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_KEY);
    const arr: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? (arr as OutboxItem[]).filter(
          (x) => !!x && typeof x.text === "string" && typeof x.id === "string"
        )
      : [];
  } catch {
    return [];
  }
}

function writeOutbox(list: OutboxItem[]): void {
  try {
    window.localStorage.setItem(
      OUTBOX_KEY,
      JSON.stringify(list.slice(-OUTBOX_CAP))
    );
  } catch {
    /* private mode — the queue lives only for this page's lifetime */
  }
  announce();
}

/** One window event so the pill (and any future follower) re-renders
 *  without the send flow knowing about the UI — the chatStore pattern. */
function announce(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("sd-outbox-change"));
  } catch {
    /* best-effort */
  }
}

/** FIFO order preserved — the oldest queued message sends first. */
export function listOutbox(): OutboxItem[] {
  return readOutbox();
}

export function enqueueOutbox(item: {
  chatId: string | null;
  text: string;
}): void {
  const list = readOutbox();
  list.push({
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    chatId: item.chatId,
    text: item.text,
    ts: Date.now(),
  });
  writeOutbox(list);
}

export function peekOutbox(): OutboxItem | null {
  const list = readOutbox();
  return list.length ? list[0] : null;
}

export function removeOutbox(id: string): void {
  writeOutbox(readOutbox().filter((x) => x.id !== id));
}

// ---------------------------------------------------------------------------
// THE DRAFT GUARD — per-chat composer persistence
// ---------------------------------------------------------------------------

export function saveDraftLocal(key: string, text: string): void {
  if (typeof window === "undefined") return;
  try {
    if (text) window.localStorage.setItem(DRAFT_PREFIX + key, text);
    else window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    /* best-effort */
  }
}

export function loadDraftLocal(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(DRAFT_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

export function clearDraftLocal(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    /* best-effort */
  }
}
