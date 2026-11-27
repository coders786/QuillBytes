"use client";

import { vaultDelete, vaultList, vaultPut } from "./docVault";

/**
 * userTemplates — THE TEACHER'S OWN DESIGNS (2026-11-17, #46).
 *
 * User mandate: "when there is a template selection let the user uploads
 * there and save it. like i upload a hand written paper copy it's format
 * as a template for user."
 *
 * The digitizer already copies a page EXACTLY (layout blocks, letterhead
 * crops, text). The upload tile in the template shelf photographs the
 * teacher's handwritten/printed page, the digitizer lands it as a document,
 * and the landing registers the artifact here — a reusable design that
 * lives in the IndexedDB vault (storage quota can never evict it the way
 * localStorage could) and shows up FIRST in every template shelf.
 */

export interface UserTemplate {
  id: string;
  title: string;
  html: string;
  ts: number;
}

const KIND = "user-template" as const;

export function newUserTemplateId(): string {
  return `ut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export async function listUserTemplates(): Promise<UserTemplate[]> {
  const entries = await vaultList<UserTemplate>(KIND);
  return entries
    .map((e) => e.payload)
    .filter((t) => t && typeof t.id === "string" && typeof t.html === "string" && !!t.html.trim());
}

export async function putUserTemplate(t: UserTemplate): Promise<boolean> {
  return vaultPut<UserTemplate>(KIND, t.id, t);
}

export async function deleteUserTemplate(id: string): Promise<boolean> {
  return vaultDelete(KIND, id);
}

/** A short display title from the digitized document's title line. */
export function templateTitleFromDoc(title: string | null | undefined): string {
  const clean = String(title || "").replace(/\s+/g, " ").trim();
  if (!clean) return "My template";
  return clean.length > 48 ? `${clean.slice(0, 46)}…` : clean;
}
