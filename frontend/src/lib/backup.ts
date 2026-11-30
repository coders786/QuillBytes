"use client";

/**
 * THE BACKUP FILE — the authless cross-device story (#56: "remove every
 * authentication thing and replan it").
 *
 * WHY NO ACCOUNTS: the live probes killed every cloud-login option the
 * same morning. Google OAuth: six shipped iterations and it still dies —
 * popups are blocked in exactly the embedded browsers this audience uses,
 * the redirect leg has been dead by browser policy since June 2024, and
 * the one remaining OAuth fix needs a Google Cloud Console edit that has
 * sat undone since #53. Email/password: Firebase answers
 * OPERATION_NOT_ALLOWED — the provider is disabled, and enabling it is
 * another owner console step. A login that needs a manual console step
 * before its FIRST user is not a login; it is a liability. So the account
 * system is GONE — every line of it, SDK and all. Nothing left to
 * collide: the auth path now contains zero third-party scripts.
 *
 * THE REPLAN: everything lives on the phone (localStorage + the IndexedDB
 * vault, already the primary path). The cross-device story is a FILE:
 * one tap builds a .json backup of every chat + the profile, one tap
 * restores it on any other device — no account, no network, no server,
 * no browser policy can touch it. The file belongs to the teacher alone.
 *
 * THE MERGE LAW (inherited from the old cloud mirror's conflict rules):
 * additive only — a tombstoned chat never resurrects, a record whose
 * local copy is the same or newer is skipped, nothing is ever deleted
 * by a restore. The profile fills only EMPTY fields (a restore can
 * never overwrite the teacher's own name with a borrowed file's).
 */

import {
  isDeletedLocally,
  listLocalChats,
  loadLocalChat,
  restoreChatRecordFromVault,
  saveLocalChat,
  type LocalChatRecord,
} from "./chatStore";
import { getProfile, saveProfile, type TeacherProfile } from "./api";

export interface BackupFile {
  /** "sonardocs-backup" is the pre-rebrand kind — old exported files
   *  must keep importing after the QuillBytes rename. */
  kind: "quillbytes-backup" | "sonardocs-backup";
  version: 1;
  createdAt: string;
  profile: TeacherProfile;
  chats: LocalChatRecord[];
}

export interface RestoreResult {
  imported: number;
  skipped: number;
  error?: "bad-file" | "unreadable";
}

/** THE FULL LIBRARY — localStorage records first, quota-evicted ones
 *  rehydrated from the IndexedDB vault. Never throws. */
export async function buildBackup(): Promise<BackupFile> {
  const rows = listLocalChats();
  const chats: LocalChatRecord[] = [];
  for (const row of rows) {
    let rec: LocalChatRecord | null = loadLocalChat(row.id);
    if (!rec) rec = await restoreChatRecordFromVault(row.id);
    if (rec && typeof rec.id === "string") chats.push(rec);
  }
  return {
    kind: "quillbytes-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    profile: getProfile(),
    chats,
  };
}

export function backupFileName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `quillbytes-backup-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
}

/** Builds the file AND hands it to the browser's download. Returns the
 *  chat count so the caller can state the truth in its flash. */
export async function downloadBackup(): Promise<number> {
  const backup = await buildBackup();
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = backupFileName();
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return backup.chats.length;
}

export function restoreFromBackupText(text: string): RestoreResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { imported: 0, skipped: 0, error: "unreadable" };
  }
  const b = data as BackupFile | null;
  if (
    !b ||
    (b.kind !== "quillbytes-backup" && b.kind !== "sonardocs-backup") ||
    !Array.isArray(b.chats)
  ) {
    return { imported: 0, skipped: 0, error: "bad-file" };
  }

  const local = new Map(listLocalChats().map((r) => [r.id, r]));
  let imported = 0;
  let skipped = 0;
  for (const rec of b.chats) {
    if (!rec || typeof rec.id !== "string" || !rec.id) {
      skipped++;
      continue;
    }
    // THE TOMBSTONE: a chat deleted on this device never resurrects.
    if (isDeletedLocally(rec.id)) {
      skipped++;
      continue;
    }
    // NEWEST-WINS: a local copy that is the same or newer makes the
    // file's copy redundant.
    const mine = local.get(rec.id);
    if (mine && (mine.updated_at || "") >= (rec.updated_at || "")) {
      skipped++;
      continue;
    }
    try {
      saveLocalChat(rec as unknown as Parameters<typeof saveLocalChat>[0]);
      imported++;
    } catch {
      skipped++;
    }
  }

  // THE PROFILE FILLS ONLY EMPTY FIELDS — a restore never overwrites the
  // teacher's own name/school with whatever rode along in the file.
  const cur = getProfile();
  const fp = (data as BackupFile).profile || { name: "", school: "" };
  const merged: TeacherProfile = {
    name: cur.name.trim() || String(fp.name || "").slice(0, 80),
    school: cur.school.trim() || String(fp.school || "").slice(0, 120),
  };
  if (merged.name !== cur.name || merged.school !== cur.school) {
    saveProfile(merged);
  }

  return { imported, skipped };
}

export async function restoreFromBackupFile(file: File): Promise<RestoreResult> {
  try {
    const text = await file.text();
    return restoreFromBackupText(text);
  } catch {
    return { imported: 0, skipped: 0, error: "unreadable" };
  }
}
