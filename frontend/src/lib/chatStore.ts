import type {
  ComposeMessageMeta,
  ComposeSessionState,
  LiveDocument,
  SchoolDocument,
} from "./api";
import { isHtmlArtifact, sniffPaperLanguage } from "./api";
import { vaultPut, vaultGet } from "./docVault";
import type { ExamPaperExtraction } from "./types";

/**
 * chatStore — THE TEACHER'S LIBRARY (user mandate: "local storage for
 * retaining memories and past chats"). Every chat this device makes is
 * kept IN FULL on the device — transcript, photos (trimmed on old turns),
 * and the finished artifact — so past chats reopen even when the server
 * instance rotated, and the `recall_paper` skill can show a paper made a
 * year ago on screen from ANY chat.
 *
 * Layout:
 *   sd_chats_index          — light roster (sidebar + the memory index)
 *   sd_chat_<id>            — one full record (messages + artifacts)
 *
 * Storage is BEST-EFFORT by design: private-mode or partitioned browsers
 * may deny it, and a full disk evicts the oldest full records (the roster
 * rows survive so the sidebar stays complete). Nothing here ever throws
 * into the chat flow.
 */

const CHAT_INDEX_KEY = "sd_chats_index";
const CHAT_RECORD_PREFIX = "sd_chat_";
const CHAT_INDEX_CAP = 60;
/** Full records kept when the disk fights back — newest survive first. */
const CHAT_RECORD_FLOOR = 20;
/** Photos ride only on the newest turns — older turns keep their chips
 *  (file names / counts) but drop the bulky data URLs. */
const KEEP_IMAGE_META_FROM_END = 4;

export interface LocalStoredMessage {
  role: "teacher" | "assistant";
  text: string;
  meta?: ComposeMessageMeta | null;
}

export interface LocalChatRecord {
  id: string;
  title: string;
  mode: string;
  created_at: string | null;
  updated_at: string | null;
  messages: LocalStoredMessage[];
  paper: ExamPaperExtraction | null;
  /** The live artifact — the legacy SchoolDocument JSON OR the Architect's
   *  html A4 artifact (kind === "html", versioned states ride along). */
  document: LiveDocument | null;
  intake: ComposeSessionState["intake"] | null;
  language: string | null;
}

/** One roster row — the sidebar AND the memory index both read this. */
export interface LocalChatIndexEntry {
  id: string;
  title: string;
  mode: string;
  has_paper: boolean;
  created_at: string | null;
  updated_at: string | null;
  /** First teacher words — the best search key for recall. */
  first_ask: string;
  /** Last message snippet for the sidebar. */
  last_snippet: string;
  /** The artifact label, e.g. "20 questions · 50 marks" or "application". */
  artifact_label: string;
  /** True when the full record was evicted (full disk) — reopening falls
   *  back to the server, and the recall card says "details on device". */
  pruned?: boolean;
}

function safeGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* best-effort */
  }
}

/**
 * THE LIBRARY EVENT (v3 plan): every library mutation is announced on the
 * window so the dormant cloud mirror (lib/cloudSync.ts) can follow without
 * the chat flow ever calling into it — zero coupling, zero cost when the
 * cloud layer is dormant (the listener simply does not exist yet).
 */
function notifyLibrary(kind: "saved" | "deleted", id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("sd-library-change", { detail: { kind, id } }));
  } catch {
    /* best-effort */
  }
}

function chatKey(id: string): string {
  return `${CHAT_RECORD_PREFIX}${id}`;
}

// ---------------------------------------------------------------------------
// The artifact label + summary (sidebar line + the memory index payload)
// ---------------------------------------------------------------------------

function paperQuestionCount(paper: ExamPaperExtraction | null): number {
  if (!paper) return 0;
  return (paper.sections || []).reduce(
    (n, s) => n + ((s as { items?: unknown[] }).items?.length ?? 0),
    0
  );
}

/** "20 questions · 50 marks" for a paper, the document title for an A4
 *  artifact, the template name for a legacy document — the one line the
 *  sidebar shows under the title. */
export function artifactLabelOf(
  paper: ExamPaperExtraction | null,
  document: LiveDocument | null
): string {
  if (paper) {
    const n = paperQuestionCount(paper);
    const marks = paper.header?.total_marks;
    const parts: string[] = [];
    if (n > 0) parts.push(`${n} question${n === 1 ? "" : "s"}`);
    if (marks) parts.push(`${marks} marks`);
    return parts.join(" · ") || "paper";
  }
  if (document) {
    if (isHtmlArtifact(document)) {
      return document.title || "A4 document";
    }
    return ((document as SchoolDocument).template || "document").replace(/_/g, " ");
  }
  return "";
}

function paperTopicsSnippet(paper: ExamPaperExtraction | null): string {
  if (!paper) return "";
  const texts: string[] = [];
  for (const section of paper.sections || []) {
    for (const item of (section as { items?: Array<{ question_text_verbatim?: string }> }).items || []) {
      const t = (item.question_text_verbatim || "").trim();
      if (t) texts.push(t);
      if (texts.length >= 6) break;
    }
    if (texts.length >= 6) break;
  }
  return texts.join(" · ").slice(0, 400);
}

/** The compact artifact summary the MEMORY INDEX carries — recall's
 *  search space. The FULL artifact never rides the wire; the client pulls
 *  it from this device by chat_id. */
export interface MemoryArtifactSummary {
  kind: "paper" | "paper_set" | "document";
  title: string;
  subject: string;
  class_or_grade: string;
  language: string;
  questions?: number;
  total_marks?: number;
  topics_snippet?: string;
}

export function artifactSummaryOf(
  paper: ExamPaperExtraction | null,
  document: LiveDocument | null
): MemoryArtifactSummary | null {
  if (paper) {
    const header = paper.header || {};
    const kind: MemoryArtifactSummary["kind"] = Array.isArray(
      (paper as { paper_set?: unknown[] }).paper_set
    )
      ? "paper_set"
      : "paper";
    return {
      kind,
      title: String(header.exam_title || header.subject_name || "").slice(0, 160),
      subject: String(header.subject_name || "").slice(0, 80),
      class_or_grade: String(header.class_or_grade || "").slice(0, 40),
      language: sniffPaperLanguage(paper),
      ...(paperQuestionCount(paper) > 0 ? { questions: paperQuestionCount(paper) } : {}),
      ...(header.total_marks ? { total_marks: Number(header.total_marks) } : {}),
      ...(paperTopicsSnippet(paper) ? { topics_snippet: paperTopicsSnippet(paper) } : {}),
    };
  }
  if (document) {
    if (isHtmlArtifact(document)) {
      // THE ARCHITECT ARTIFACT: its searchable identity is the title (the
      // <title> / first heading the engine wrote) + a text-only extract.
      const text = (document.html || "")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return {
        kind: "document",
        title: String(document.title || "A4 document").slice(0, 160),
        subject: "",
        class_or_grade: "",
        language: String(document.language || "").slice(0, 20),
        topics_snippet: text.slice(0, 400),
      };
    }
    const legacy = document as SchoolDocument;
    return {
      kind: "document",
      title: String(legacy.title || legacy.template || "").slice(0, 160),
      subject: "",
      class_or_grade: "",
      language: String(legacy.language || "").slice(0, 20),
      topics_snippet: (legacy.body || []).join(" · ").slice(0, 400),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// The roster (sd_chats_index)
// ---------------------------------------------------------------------------

function readIndex(): LocalChatIndexEntry[] {
  const raw = safeGet(CHAT_INDEX_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (x): x is LocalChatIndexEntry =>
            !!x && typeof (x as LocalChatIndexEntry).id === "string"
        )
      : [];
  } catch {
    return [];
  }
}

function writeIndex(list: LocalChatIndexEntry[]): void {
  safeSet(CHAT_INDEX_KEY, JSON.stringify(list.slice(0, CHAT_INDEX_CAP)));
}

export function listLocalChats(): LocalChatIndexEntry[] {
  return readIndex();
}

export function localChatCount(): number {
  return readIndex().length;
}

// ---------------------------------------------------------------------------
// Save / load / delete / rename full records
// ---------------------------------------------------------------------------

/** Photos stay on the newest turns only — a library of 60 chats cannot
 *  carry 60 chats' worth of JPEG data URLs. */
function trimOldImageMeta(
  messages: LocalStoredMessage[]
): LocalStoredMessage[] {
  const keepFrom = Math.max(0, messages.length - KEEP_IMAGE_META_FROM_END);
  return messages.map((m, i) => {
    if (i >= keepFrom || m.role !== "teacher" || !m.meta) return m;
    const { image_data_url: _img, images: _imgs, ...rest } = m.meta;
    return { ...m, meta: rest };
  });
}

function snippetOf(messages: LocalStoredMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const t = (messages[i].text || "").replace(/\s+/g, " ").trim();
    if (t) return t.slice(0, 140);
  }
  return "";
}

function firstAskOf(messages: LocalStoredMessage[]): string {
  for (const m of messages) {
    if (m.role === "teacher") {
      const t = (m.text || "").replace(/\s+/g, " ").trim();
      if (t) return t.slice(0, 240);
    }
  }
  return "";
}

/** Upsert the full record + roster row. On quota pressure the OLDEST full
 *  records are evicted (down to CHAT_RECORD_FLOOR) and the save retries —
 *  the newest chats always win. EVERY record also mirrors into the
 *  IndexedDB vault (fire-and-forget): when localStorage evicts anyway
 *  (mobile 5MB), the saved panel restores the document from the vault
 *  instead of silently losing it (user mandate, #46). */
export function saveLocalChat(s: ComposeSessionState): void {
  if (typeof window === "undefined" || !s || !s.id) return;
  const messages = (s.messages || []).map((m) => ({
    role: m.role,
    text: m.text,
    meta: m.meta ?? null,
  }));
  const record: LocalChatRecord = {
    id: s.id,
    title: s.title || "New paper",
    mode: s.mode ?? "chat",
    created_at: s.created_at ?? null,
    updated_at: s.updated_at ?? null,
    messages,
    paper: s.paper ?? null,
    // The html artifact's VERSION HISTORY is bounded for localStorage: the
    // current version always rides in full; older versions keep their last
    // three (the previewer still shows the chips; deeper history lives
    // server-side for the session's life).
    document: (() => {
      const d = s.document ?? null;
      if (d && isHtmlArtifact(d) && Array.isArray(d.versions) && d.versions.length > 4) {
        const keep = d.versions.slice(-3);
        return {
          ...d,
          versions: d.versions.map((v) =>
            keep.includes(v) ? v : { ...v, html: "" }
          ),
        } as typeof d;
      }
      return d;
    })(),
    intake: s.intake ?? null,
    language: s.language ?? null,
  };
  // THE VAULT MIRROR goes first and carries the UNBOUNDED history — quota
  // pressure never touches it, so the recovery copy is always the truth.
  void vaultPut("chat-doc", s.id, record);
  const roster: LocalChatIndexEntry = {
    id: s.id,
    title: record.title,
    mode: record.mode,
    has_paper: !!(s.paper || s.document),
    created_at: record.created_at,
    updated_at: record.updated_at,
    first_ask: firstAskOf(messages),
    last_snippet: snippetOf(messages),
    artifact_label: artifactLabelOf(s.paper ?? null, s.document ?? null),
  };

  let ok = safeSet(chatKey(s.id), JSON.stringify(record));
  if (!ok) {
    evictOldestRecords();
    ok = safeSet(chatKey(s.id), JSON.stringify(record));
  }
  if (!ok) {
    // THE HONEST QUOTA TAP (2026-11-17): the save still lives (vault), but
    // the UI may tell the teacher their device storage is tight.
    try {
      window.dispatchEvent(new CustomEvent("sd-library-quota", { detail: { id: s.id } }));
    } catch {
      /* best-effort */
    }
  }
  roster.pruned = !ok;

  const next = [roster, ...readIndex().filter((x) => x.id !== s.id)];
  writeIndex(next);
  notifyLibrary("saved", s.id);
}

function evictOldestRecords(): void {
  const roster = readIndex();
  const keepIds = new Set(roster.slice(0, CHAT_RECORD_FLOOR).map((r) => r.id));
  for (const row of roster) {
    if (!keepIds.has(row.id)) safeRemove(chatKey(row.id));
  }
}

export function loadLocalChat(id: string): LocalChatRecord | null {
  const raw = safeGet(chatKey(id));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as LocalChatRecord;
    if (!parsed || typeof parsed.id !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** THE VAULT RESTORE (2026-11-17, #46): a chat the localStorage quota
 *  evicted comes back from the IndexedDB vault — the record is re-written
 *  to localStorage (best-effort) AND returned, so the saved panel and the
 *  viewer show the document the teacher remembers. Never throws. */
export async function restoreChatRecordFromVault(
  id: string
): Promise<LocalChatRecord | null> {
  const rec = await vaultGet<LocalChatRecord>("chat-doc", id);
  if (!rec || typeof rec.id !== "string") return null;
  if (safeGet(chatKey(id)) === null) {
    safeSet(chatKey(id), JSON.stringify(rec));
    const row = readIndex().find((x) => x.id === id);
    if (row) {
      row.pruned = false;
      writeIndex(readIndex());
    }
  }
  return rec;
}

export function deleteLocalChat(id: string): void {
  safeRemove(chatKey(id));
  writeIndex(readIndex().filter((x) => x.id !== id));
  // THE TOMBSTONE (#51): a chat deleted offline (or whose server DELETE hit
  // a rotated instance) used to resurrect from the server list or the cloud
  // restore — deleted forever means deleted forever. The id is remembered
  // and every later merge/restore filters it.
  rememberDeletedLocally(id);
  void vaultDeleteQuiet(id);
  notifyLibrary("deleted", id);
}

// THE TOMBSTONES (#51): the deletion memory, capped so it can never grow
// unbounded on a device that deletes a lot over years.
const DELETED_KEY = "sd_deleted_ids";
const DELETED_CAP = 200;

function rememberDeletedLocally(id: string): void {
  try {
    const cur = readDeletedLocally().filter((x) => x !== id);
    cur.push(id);
    window.localStorage.setItem(DELETED_KEY, JSON.stringify(cur.slice(-DELETED_CAP)));
  } catch {
    /* private mode — the tombstone just won't persist */
  }
}

/** True when this chat was deleted on this device — merges and cloud
 *  restores use it so a deleted chat can never come back. */
export function isDeletedLocally(id: string): boolean {
  if (typeof window === "undefined") return false;
  return readDeletedLocally().includes(id);
}

function readDeletedLocally(): string[] {
  try {
    const raw = window.localStorage.getItem(DELETED_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? (arr as string[]).filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function vaultDeleteQuiet(id: string): Promise<void> {
  try {
    const { vaultDelete } = await import("./docVault");
    await vaultDelete("chat-doc", id);
  } catch {
    /* best-effort */
  }
}

export function renameLocalChat(id: string, title: string): void {
  const roster = readIndex();
  const row = roster.find((x) => x.id === id);
  if (!row) return;
  row.title = title;
  // #51: the rename must WIN the newest-wins pull rule on the other
  // devices — a title change with a stale timestamp tied the comparison
  // forever and the phone kept showing the old name.
  row.updated_at = new Date().toISOString();
  writeIndex(roster);
  const record = loadLocalChat(id);
  if (record) {
    record.title = title;
    record.updated_at = row.updated_at;
    safeSet(chatKey(id), JSON.stringify(record));
  }
  notifyLibrary("saved", id);
}

// ---------------------------------------------------------------------------
// UNIQUE CHAT NAMING (user mandate: "use unique naming of chats")
// ---------------------------------------------------------------------------

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function clockStamp(d: Date): string {
  let h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, "0");
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}, ${h}:${m} ${ampm}`;
}

/** The unique chat title from the teacher's first message: their own words
 *  (a short head of it) + the date-time stamp, deduped against every other
 *  title in the library — "Class 5 Sindhi paper · 13 Nov, 4:20 PM" is never
 *  confused with the one made yesterday. */
export function deriveUniqueChatTitle(
  firstMessage: string,
  existingTitles: string[],
  when: Date = new Date()
): string {
  const clean = (firstMessage || "").replace(/\s+/g, " ").trim();
  let head = clean.split(" ").slice(0, 8).join(" ").slice(0, 60).trim();
  head = head.replace(/[.,;:!()\[\]+]+$/, "").trim();
  if (!head) head = "New paper";
  const base = `${head} · ${clockStamp(when)}`;
  if (!existingTitles.some((t) => t.toLowerCase() === base.toLowerCase())) {
    return base;
  }
  for (let n = 2; n < 100; n++) {
    const candidate = `${base} (${n})`;
    if (!existingTitles.some((t) => t.toLowerCase() === candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${base} (${Date.now().toString(36)})`;
}

// ---------------------------------------------------------------------------
// THE MEMORY INDEX — the recall skill's search space, sent with each turn
// ---------------------------------------------------------------------------

/** The compact roster of this device's library for the backend's
 *  `recall_paper` skill. Newest first, capped — payload stays tiny (a few
 *  KB) no matter how long the teacher has been using the app. The chat
 *  being sent RIGHT NOW is excluded: the live conversation is already on
 *  the wire, and yesterday's chat must not shadow it. */
export function buildMemoryIndex(
  excludeChatId?: string | null,
  cap: number = 40
): Array<{
  id: string;
  title: string;
  first_ask: string;
  created_at: string | null;
  updated_at: string | null;
  artifact: MemoryArtifactSummary | null;
}> {
  return readIndex()
    .filter((r) => r.id !== excludeChatId)
    .slice(0, cap)
    .map((r) => {
      let artifact: MemoryArtifactSummary | null = null;
      if (!r.pruned) {
        const record = loadLocalChat(r.id);
        if (record) {
          artifact = artifactSummaryOf(record.paper, record.document);
        }
      }
      return {
        id: r.id,
        title: r.title,
        first_ask: r.first_ask,
        created_at: r.created_at,
        updated_at: r.updated_at,
        artifact,
      };
    });
}
