"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * THE CLOUD MIRROR — v3 plan (PLAN-auth-onboarding-v3-free.md), dormant-ready.
 *
 * localStorage stays THE fast path (offline-first, zero UX change). This
 * module mirrors the library to Firestore asynchronously, uid-scoped, with
 * the free-tier shape: the sidebar roster is ONE document (a 1-read restore)
 * and chat records pull lazily, newest-wins.
 *
 * DORMANT BY DEFAULT: startCloudSync() no-ops until the NEXT_PUBLIC_FIREBASE_*
 * envs exist, and the firestore chunk is never fetched. The chat flow never
 * calls into this module — chatStore dispatches `sd-library-change` window
 * events and this module listens. Conflict law: additive only, newest-wins
 * per record, suffix-free, NEVER delete on sync.
 */

import {
  claimWithGoogle,
  cloudIdentityOn,
  currentIdentity,
  firebaseKit,
  lastClaimFailure,
  onBootResult,
  onIdentity,
  type CloudIdentity,
} from "./identity";
import {
  isDeletedLocally,
  listLocalChats,
  loadLocalChat,
  saveLocalChat,
  type LocalChatIndexEntry,
  type LocalChatRecord,
} from "./chatStore";
import { flashDeliveryPill } from "./guiders";
import type { ComposeSessionState } from "./api";

/* --------------------------------------------------------------------- */
/* State surface (subscribed by CloudLine + ClaimStrip)                   */
/* --------------------------------------------------------------------- */

export type SyncState = "dormant" | "syncing" | "synced" | "offline" | "error";

export interface RestoreInfo {
  restored: number;
  at: string;
}

let syncState: SyncState = "dormant";
let offerVisible = false;
let restoreInfo: RestoreInfo | null = null;

const stateListeners = new Set<() => void>();
const offerListeners = new Set<() => void>();
const restoreListeners = new Set<() => void>();

function emit(set: Set<() => void>): void {
  for (const cb of set) cb();
}

function setSyncState(s: SyncState): void {
  if (syncState === s) return;
  syncState = s;
  emit(stateListeners);
}

export function getSyncState(): SyncState {
  return syncState;
}
export function subscribeSync(cb: () => void): () => void {
  stateListeners.add(cb);
  return () => stateListeners.delete(cb);
}
export function isOfferVisible(): boolean {
  return offerVisible;
}
export function subscribeOffer(cb: () => void): () => void {
  offerListeners.add(cb);
  return () => offerListeners.delete(cb);
}
export function getRestoreInfo(): RestoreInfo | null {
  return restoreInfo;
}
export function subscribeRestore(cb: () => void): () => void {
  restoreListeners.add(cb);
  return () => restoreListeners.delete(cb);
}

/* --------------------------------------------------------------------- */
/* Firestore access (lazy — the chunk loads only when identity exists)    */
/* --------------------------------------------------------------------- */

interface FsKit {
  mod: any;
  store: any;
  uid: string;
}

let fsKit: Promise<FsKit | null> | null = null;
let fsKitUid: string | null = null;

async function fs(): Promise<FsKit | null> {
  if (!cloudIdentityOn() || !currentIdentity()) return null;
  const uid = currentIdentity()!.uid;
  if (!fsKit || fsKitUid !== uid) {
    fsKit = (async () => {
      try {
        const kit = await firebaseKit();
        if (!kit) return null;
        const mod = await import("firebase/firestore");
        return { mod, store: mod.getFirestore(kit.app), uid };
      } catch (err) {
        console.warn("[cloud] firestore unavailable — local-only mode", err);
        return null;
      }
    })();
    fsKitUid = uid;
  }
  return fsKit;
}

function honestFail(): void {
  setSyncState(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
}

// THE WORST-OF LAW (#51): the chat record (up to 1MiB) and the roster (a
// few KB) race to the cloud on every save — the tiny roster landing a beat
// after a FAILED chat write used to flip the chip green over a document
// that never reached the cloud. The chip now reads the worst recent
// outcome of BOTH targets.
const lastMirror: Record<"chat" | "roster", { ok: boolean; at: number } | null> = {
  chat: null,
  roster: null,
};
const MIRROR_WINDOW_MS = 8000;
function settleMirror(target: "chat" | "roster", ok: boolean): void {
  lastMirror[target] = { ok, at: Date.now() };
  const failedRecent =
    (lastMirror.chat && !lastMirror.chat.ok && Date.now() - lastMirror.chat.at < MIRROR_WINDOW_MS) ||
    (lastMirror.roster && !lastMirror.roster.ok && Date.now() - lastMirror.roster.at < MIRROR_WINDOW_MS);
  if (failedRecent) honestFail();
  else setSyncState("synced");
}

/* --------------------------------------------------------------------- */
/* Mirrors                                                                */
/* --------------------------------------------------------------------- */

const ROSTER_CAP = 60;

async function mirrorRoster(): Promise<void> {
  const k = await fs();
  if (!k) return;
  try {
    setSyncState("syncing");
    const ref = k.mod.doc(k.store, "users", k.uid, "roster", "main");
    await k.mod.setDoc(ref, {
      rows: listLocalChats().slice(0, ROSTER_CAP),
      updatedAt: Date.now(),
    });
    settleMirror("roster", true);
  } catch (err) {
    console.warn("[cloud] roster mirror failed", err);
    settleMirror("roster", false);
  }
}

async function mirrorChat(id: string): Promise<void> {
  const k = await fs();
  if (!k) return;
  const record = loadLocalChat(id);
  if (!record) return;
  try {
    setSyncState("syncing");
    // The 1MiB Firestore doc guard: a monster record sheds its OLD version
    // html — the current version always rides in full.
    let payload: LocalChatRecord = record;
    if (JSON.stringify(record).length > 900_000) {
      const versions = record.document && Array.isArray((record.document as any).versions)
        ? (record.document as any).versions.map((v: any, i: number, arr: any[]) =>
            i === arr.length - 1 ? v : { ...v, html: "" }
          )
        : undefined;
      payload = {
        ...record,
        document: record.document
          ? ({ ...(record.document as any), versions } as LocalChatRecord["document"])
          : null,
      };
    }
    const ref = k.mod.doc(k.store, "users", k.uid, "chats", id);
    await k.mod.setDoc(ref, { ...payload, mirroredAt: Date.now() });
    settleMirror("chat", true);
  } catch (err) {
    console.warn("[cloud] chat mirror failed", err);
    settleMirror("chat", false);
  }
}

async function mirrorDelete(id: string): Promise<void> {
  const k = await fs();
  if (!k) return;
  try {
    await k.mod.deleteDoc(k.mod.doc(k.store, "users", k.uid, "chats", id));
    await mirrorRoster();
  } catch (err) {
    console.warn("[cloud] delete mirror failed", err);
    honestFail();
  }
}

const debounces = new Map<string, number>();

function debounced(key: string, fn: () => void, ms: number): void {
  if (typeof window === "undefined") return;
  const old = debounces.get(key);
  if (old) window.clearTimeout(old);
  debounces.set(
    key,
    window.setTimeout(() => {
      debounces.delete(key);
      fn();
    }, ms)
  );
}

/* --------------------------------------------------------------------- */
/* Restore-on-login (the cross-device story)                              */
/* --------------------------------------------------------------------- */

function toState(rec: LocalChatRecord): ComposeSessionState {
  return rec as unknown as ComposeSessionState;
}

async function restoreFromCloud(id: CloudIdentity): Promise<void> {
  const k = await fs();
  if (!k) {
    setSyncState("offline");
    return;
  }
  try {
    setSyncState("syncing");
    const local = listLocalChats();

    // 1) Pull what the cloud has that is NEWER or MISSING locally — this
    //    covers the new phone AND the locally-evicted old chats. A pull
    //    failure (flaky first channel, quota) must never block the push:
    //    the teacher's data safety is the push, so it runs regardless.
    let cloudIds = new Set<string>();
    let restored = 0;
    let pullFailed = false;
    try {
      const rosterSnap = await k.mod.getDoc(k.mod.doc(k.store, "users", id.uid, "roster", "main"));
      const cloudRows: LocalChatIndexEntry[] = rosterSnap.exists()
        ? ((rosterSnap.data()?.rows || []) as LocalChatIndexEntry[])
        : [];
      cloudIds = new Set(cloudRows.map((r) => r.id));
      for (const row of cloudRows.slice(0, ROSTER_CAP)) {
        if (isDeletedLocally(row.id)) continue; // #51: a deleted chat never resurrects
        const lr = local.find((r) => r.id === row.id);
        const pull = !lr || (row.updated_at || "") > (lr.updated_at || "");
        if (!pull) continue;
        const chatSnap = await k.mod.getDoc(k.mod.doc(k.store, "users", id.uid, "chats", row.id));
        if (!chatSnap.exists()) continue;
        const rec = chatSnap.data() as LocalChatRecord;
        if (!rec || typeof rec.id !== "string") continue;
        saveLocalChat(toState(rec));
        restored++;
      }
    } catch (err) {
      pullFailed = true;
      console.warn("[cloud] pull failed — pushing the local library anyway", err);
    }
    if (restored > 0) {
      const at = new Date().toISOString();
      restoreInfo = { restored, at };
      emit(restoreListeners);
      // #51: the welcome banner EXPIRES — it used to re-announce the same
      // hours-old restore on every Saved-panel open for the whole session.
      window.setTimeout(() => {
        if (restoreInfo && restoreInfo.at === at) {
          restoreInfo = null;
          emit(restoreListeners);
        }
      }, 6 * 60_000);
    }

    // 2) Push the device's legacy/unmirrored records (first bind on a device
    //    that already used the app pre-cloud). Idempotent setDocs. Deleted
    //    chats are tombstoned (#51) — they never re-upload.
    let pushed = 0;
    for (const r of local.slice(0, ROSTER_CAP)) {
      if (!cloudIds.has(r.id) && !isDeletedLocally(r.id)) {
        void mirrorChat(r.id);
        pushed++;
      }
    }
    // 3) The roster doc is how OTHER devices discover the pushed records —
    //    write it whenever this bind contributed or received anything.
    if (pushed > 0 || restored > 0) debounced("roster", () => void mirrorRoster(), 1200);
    // #51 (the green lie): a pull that failed over an EMPTY local library
    // used to end "synced" — a new-phone teacher on a flaky network stared
    // at zero chats under a "Cloud par mehfooz" chip. The honest retry
    // line shows instead.
    if (pullFailed && local.length === 0 && restored === 0 && pushed === 0) {
      honestFail();
      return;
    }
    setSyncState("synced");
  } catch (err) {
    console.warn("[cloud] restore failed — the local library stays authoritative", err);
    honestFail();
  }
}

/* --------------------------------------------------------------------- */
/* The capped claim offer (value-moment onboarding)                       */
/* --------------------------------------------------------------------- */

const OFFER_COUNT_KEY = "sd_claim_offers";
const DISMISS_KEY = "sd_claim_dismissed_at";
const OFFER_MAX = 3;
const DISMISS_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12h
const OFFER_AUTO_HIDE_MS = 14_000;

function readNum(key: string): number {
  try {
    return parseInt(window.localStorage.getItem(key) || "0", 10) || 0;
  } catch {
    return 0;
  }
}

function writeNum(key: string, n: number): void {
  try {
    window.localStorage.setItem(key, String(n));
  } catch {
    /* private mode — the caps may re-fire; harmless */
  }
}

function maybeOfferClaimFor(chatId: string): void {
  const id = currentIdentity();
  if (!id || !id.anonymous) return; // claimed teachers never see offers
  if (offerVisible) return;
  if (readNum(OFFER_COUNT_KEY) >= OFFER_MAX) return;
  const last = readNum(DISMISS_KEY);
  if (last && Date.now() - last < DISMISS_COOLDOWN_MS) return;
  const rec = loadLocalChat(chatId);
  if (!rec) return;
  const hasArtifact =
    !!rec.paper ||
    !!(rec.document as any)?.html;
  if (!hasArtifact) return;
  offerVisible = true;
  writeNum(OFFER_COUNT_KEY, readNum(OFFER_COUNT_KEY) + 1);
  emit(offerListeners);
  window.setTimeout(() => {
    if (offerVisible) {
      offerVisible = false;
      emit(offerListeners);
    }
  }, OFFER_AUTO_HIDE_MS);
}

export function dismissOffer(): void {
  offerVisible = false;
  writeNum(DISMISS_KEY, Date.now());
  emit(offerListeners);
}

export async function acceptOffer(): Promise<void> {
  offerVisible = false;
  emit(offerListeners);
  await attemptClaim();
}

/** The direct claim entry (CloudLine's button) — same honest ladder. */
export async function acceptOfferDirect(): Promise<void> {
  await attemptClaim();
}

async function attemptClaim(): Promise<void> {
  const result = await claimWithGoogle();
  if (result === "webview") {
    flashDeliveryPill(
      "Google login WhatsApp ke andar nahi chalta — Chrome mein kholein, wahan 1 tap mein ho jayega.",
      6000
    );
  } else if (result === "failed") {
    // THE HONEST LADDER (bug bounty: "login nahi hua" alone teaches
    // nothing): the Firebase error code names the real reason.
    const code = lastClaimFailure();
    let msg = "Login nahi hua — thori dair baad dobara koshish karein.";
    if (code.includes("unauthorized-domain")) {
      msg = "Login ruk gaya — is website ka domain abhi Google se verify nahi hua. Humein khabar kar dein.";
    } else if (code.includes("missing-initial-state")) {
      // The browser-policy failure the #53 proxy removes; honest if it ever
      // still appears (storage blocked even same-origin — private mode).
      msg = "Browser ne login ki wapsi rok di — private mode band kar ke dobara try karein.";
    } else if (code.includes("network") || code.includes("request-pending") || code.includes("timeout")) {
      msg = "Internet ne saath chhoda — connection check kar ke dobara try karein.";
    } else if (code.includes("popup-blocked") || code.includes("redirect-failed") || code.includes("operation-not-supported")) {
      msg = "Browser ne login window roki — popup allow karein ya Chrome mein kholein.";
    } else if (code.includes("config-missing")) {
      msg = "Cloud login abhi is device par chalu nahi — app dobara kholein.";
    }
    flashDeliveryPill(msg, 6000);
  }
  // "ok": the auth-state listener flips the cloud line to "Cloud par mehfooz".
}

/* --------------------------------------------------------------------- */
/* Wiring — events in, mirrors out (the chat flow never calls this)       */
/* --------------------------------------------------------------------- */

function onLibraryChange(e: Event): void {
  const detail = (e as CustomEvent).detail || {};
  const kind = detail.kind as "saved" | "deleted" | undefined;
  const id = detail.id as string | undefined;
  if (!id) return;
  if (kind === "saved") {
    debounced(`chat:${id}`, () => void mirrorChat(id), 2500);
    debounced("roster", () => void mirrorRoster(), 2500);
    maybeOfferClaimFor(id);
  } else if (kind === "deleted") {
    void mirrorDelete(id);
  }
}

let started = false;
let everClaimed = false;

/** Idempotent. Dormant-safe: returns immediately without a Firebase config. */
export function startCloudSync(): void {
  if (started || typeof window === "undefined" || !cloudIdentityOn()) return;
  started = true;
  window.addEventListener("sd-library-change", onLibraryChange as EventListener);
  onIdentity((id) => void bindAndRestore(id));
  // #53 THE HONEST RETURN: a Google redirect round-trip that comes back and
  // FAILS used to be swallowed by the SDK's auto-resolution — the teacher
  // returned from accounts.google.com and the app said NOTHING (the single
  // most confusing login experience reported). The boot gate now reports
  // the failure; one honest line, once.
  onBootResult((r) => {
    if (r.ok) return;
    let msg = "Login poora nahi hua — dobara koshish karein (Settings mein button hai).";
    if (r.code.includes("user-cancelled") || r.code.includes("cancelled")) {
      msg = "Login reh gaya adhoora — jab chahen, Google se login karein.";
    } else if (r.code.includes("unauthorized-domain")) {
      msg = "Login ruk gaya — is website ka domain abhi Google se verify nahi hua. Humein khabar kar dein.";
    } else if (r.code.includes("missing-initial-state") || r.code.includes("timeout")) {
      msg = "Browser ne login ki wapsi rok di — dobara try karein ya Chrome mein kholein.";
    }
    flashDeliveryPill(msg, 6500);
  });
}

async function bindAndRestore(id: CloudIdentity | null): Promise<void> {
  if (!id) {
    setSyncState("dormant");
    return;
  }
  if (!id.anonymous) everClaimed = true;
  // #51 (the logout orphan): a LOGOUT re-binds a fresh anonymous account —
  // the old flow then "restored" by pushing the ENTIRE local library under
  // that throwaway uid, stranding a new orphan copy in the cloud on every
  // logout/login cycle. After a claim has ever existed this app-open, an
  // anonymous bind IS a logout: the local library is authoritative and
  // nothing uploads.
  if (id.anonymous && everClaimed) {
    setSyncState("synced");
    return;
  }
  await restoreFromCloud(id);
}

/** The honest retry — CloudLine's "Sync rukka hua" tap. */
export function retrySync(): void {
  const id = currentIdentity();
  if (id) void bindAndRestore(id);
  else void mirrorRoster();
}
