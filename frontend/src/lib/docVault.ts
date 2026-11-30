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

const DB_NAME = "quillbytes-vault";
/** Pre-rebrand vault name — its entries are carried over once, then
 *  left untouched (never deleted: the old browser profile keeps its
 *  history, this app just reads from the new home from now on). */
const LEGACY_DB_NAME = "sonardocs-vault";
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

/** THE REBRAND CARRY-OVER (best-effort, once): if the legacy
 *  "sonardocs-vault" exists on this browser and the new vault is still
 *  empty, every entry is copied into "quillbytes-vault" BEFORE the first
 *  open — so no saved document or template is lost by the rename.
 *  Resolves silently in every failure case (the vault law: never throw). */
function migrateLegacyVault(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    try {
      if (typeof window === "undefined" || !("indexedDB" in window)) {
        done();
        return;
      }
      const list = window.indexedDB.databases?.() as
        | Promise<Array<{ name?: string }>>
        | undefined;
      if (!list) {
        done(); // API unsupported — skip quietly, the new vault starts fresh
        return;
      }
      list
        .then((dbs) => {
          if (!dbs.some((d) => d && d.name === LEGACY_DB_NAME)) {
            done(); // nothing to carry over
            return;
          }
          const openLegacy = window.indexedDB.open(LEGACY_DB_NAME);
          openLegacy.onerror = done;
          openLegacy.onblocked = done;
          openLegacy.onsuccess = () => {
            const legacy = openLegacy.result;
            const fail = () => {
              try {
                legacy.close();
              } catch {}
              done();
            };
            try {
              const getAll = legacy
                .transaction(STORE, "readonly")
                .objectStore(STORE)
                .getAll();
              getAll.onerror = fail;
              getAll.onsuccess = () => {
                const entries = getAll.result || [];
                if (!entries.length) {
                  fail();
                  return;
                }
                const openNew = window.indexedDB.open(DB_NAME, DB_VERSION);
                openNew.onupgradeneeded = () => {
                  const db = openNew.result;
                  if (!db.objectStoreNames.contains(STORE)) {
                    db.createObjectStore(STORE, { keyPath: "key" });
                  }
                };
                openNew.onerror = fail;
                openNew.onblocked = fail;
                openNew.onsuccess = () => {
                  const fresh = openNew.result;
                  const closeBoth = () => {
                    try {
                      fresh.close();
                    } catch {}
                    try {
                      legacy.close();
                    } catch {}
                    done();
                  };
                  try {
                    const count = fresh
                      .transaction(STORE, "readonly")
                      .objectStore(STORE)
                      .count();
                    count.onerror = closeBoth;
                    count.onsuccess = () => {
                      if (count.result > 0) {
                        closeBoth(); // new vault already in use — never overwrite
                        return;
                      }
                      try {
                        const t = fresh.transaction(STORE, "readwrite");
                        const store = t.objectStore(STORE);
                        for (const e of entries) store.put(e);
                        t.oncomplete = closeBoth;
                        t.onerror = closeBoth;
                        t.onabort = closeBoth;
                      } catch {
                        closeBoth();
                      }
                    };
                  } catch {
                    closeBoth();
                  }
                };
              };
            } catch {
              fail();
            }
          };
        })
        .catch(done);
    } catch {
      done();
    }
  });
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = migrateLegacyVault().then(
    () =>
      new Promise<IDBDatabase | null>((resolve) => {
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
      })
  );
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
