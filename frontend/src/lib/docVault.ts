"use client";

/**
 * docVault — THE OVERFLOW VAULT (2026-11-17, #46).
 *
 * User mandate: "the docs generated didn't show on saved folder in mobile
 * phone browsers which is very disturbing. the memory and storage for
 * mobile sucks". localStorage caps at ~5MB — one A4 document with embedded
 * signature/stamp crops can eat a sizeable chunk of it, and once the quota
 * fights back the oldest chat records were evicted while their ROSTER rows
 * survived (the saved panel then silently skipped them: documents the
 * teacher REMEMBERS making simply vanished from "My Saved Documents").
 *
 * The vault is IndexedDB: hundreds of megabytes on mobile browsers,
 * survives Safari's aggressive localStorage eviction, and it is
 * BEST-EFFORT by design — every call resolves to null/false when the
 * browser denies it (private mode), and NOTHING here ever throws into the
 * chat flow. Two tenants share the vault:
 *
 *   "chat-doc"       — the full LocalChatRecord of every saved chat
 *                       (recovery copy for quota-evicted records)
 *   "user-template"  — the teacher's own uploaded templates (#46: a
 *                       handwritten page photographed once, reused forever)
 */

const DB_NAME = "sonardocs-vault";
const DB_VERSION = 1;
const STORE = "docs";

export type VaultKind = "chat-doc" | "user-template";

export interface VaultEntry<T = unknown> {
  key: string;
  kind: VaultKind;
  id: string;
  /** milliseconds epoch — newest-first listings */
  ts: number;
  payload: T;
}

function keyOf(kind: VaultKind, id: string): string {
  return `${kind}:${id}`;
}

/** One shared IndexedDB connection (lazy, promise-cached). */
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | null> {
  return openDb().then((db) => {
    if (!db) return null;
    return new Promise<T | null>((resolve) => {
      try {
        const t = db.transaction(STORE, mode);
        const store = t.objectStore(STORE);
        let request: IDBRequest<T> | void;
        try {
          request = run(store);
        } catch {
          resolve(null);
          return;
        }
        t.oncomplete = () => resolve((request as IDBRequest<T>)?.result ?? null);
        t.onabort = () => resolve(null);
        t.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  });
}

/** Best-effort put — resolves true only when the write committed. */
export function vaultPut<T>(kind: VaultKind, id: string, payload: T): Promise<boolean> {
  return tx("readwrite", (store) =>
    store.put({
      key: keyOf(kind, id),
      kind,
      id,
      ts: Date.now(),
      payload,
    } satisfies VaultEntry<T>)
  ).then((r) => r != null);
}

/** Best-effort get — null when missing or when the vault is unavailable. */
export function vaultGet<T>(kind: VaultKind, id: string): Promise<T | null> {
  return tx<VaultEntry<T>>("readonly", (store) =>
    store.get(keyOf(kind, id)) as IDBRequest<VaultEntry<T>>
  ).then((entry) => (entry && entry.payload != null ? entry.payload : null));
}

/** All entries of one kind, newest first (null when vault unavailable). */
export function vaultList<T>(kind: VaultKind): Promise<Array<VaultEntry<T>>> {
  return tx<VaultEntry<T>[]>("readonly", (store) =>
    store.getAll() as IDBRequest<Array<VaultEntry<T>>>
  ).then((entries) =>
    (entries || [])
      .filter((e) => e && e.kind === kind && e.payload != null)
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
  );
}

export function vaultDelete(kind: VaultKind, id: string): Promise<boolean> {
  return tx("readwrite", (store) => store.delete(keyOf(kind, id))).then(
    (r) => r != null
  );
}
