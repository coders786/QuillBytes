"use client";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  type Unsubscribe,
  onSnapshot,
} from "firebase/firestore";
import { db, firebaseAuth } from "./firebase";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid ?? null,
      email: firebaseAuth.currentUser?.email ?? null,
      emailVerified: firebaseAuth.currentUser?.emailVerified ?? null,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous ?? null,
      tenantId: firebaseAuth.currentUser?.tenantId ?? null,
      providerInfo:
        firebaseAuth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface UserProfileCloud {
  displayName?: string;
  email: string;
  schoolName?: string;
  classLevel?: string;
  board?: string;
  medium?: string;
  subjects?: string[];
  defaultChatModel?: string;
  defaultPaperModel?: string;
  updatedAt: string;
}

export interface InstitutionDoc {
  name: string;
  defaultMargins?: string;
  defaultMaxPages?: number;
  teamModeEnabled?: boolean;
  settings?: Record<string, unknown>;
}

export interface InstitutionMemberDoc {
  name: string;
  email: string;
  role: "teacher" | "hod" | "principal";
}

export interface CloudPaperDoc {
  id: string;
  title: string;
  subject?: string;
  board?: string;
  margins?: string;
  maxPages?: number;
  contentHtml: string;
  status: "draft" | "submitted" | "changes_requested" | "approved";
  reviewNotes?: string;
  createdBy: string;
  approvedBy?: string;
  updatedAt: string;
}

export interface ResearchCacheDoc {
  cacheHash: string;
  topicOrBook: string;
  gradeAndBoard: string;
  synthesis: string;
  sources: Array<{ title: string; url: string }>;
  createdAt: string;
}

const cleanId = (raw: string) =>
  String(raw || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 64) || "default";

/** Persist the authenticated user's profile & defaults under /users/{uid}. */
export async function saveCloudUserProfile(partial: {
  displayName?: string;
  schoolName?: string;
  classLevel?: string;
  board?: string;
  medium?: string;
  subjects?: string[];
  defaultChatModel?: string;
  defaultPaperModel?: string;
}): Promise<void> {
  const user = firebaseAuth.currentUser;
  if (!user) return;
  const path = `users/${user.uid}`;
  const payload: UserProfileCloud = {
    displayName: (partial.displayName ?? user.displayName ?? "").trim().slice(0, 100),
    email: (user.email || "").trim().slice(0, 160),
    schoolName: (partial.schoolName || "").trim().slice(0, 120),
    classLevel: (partial.classLevel || "").trim().slice(0, 60),
    board: (partial.board || "").trim().slice(0, 80),
    medium: (partial.medium || "").trim().slice(0, 40),
    subjects: Array.isArray(partial.subjects)
      ? partial.subjects.map((s) => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 15)
      : [],
    defaultChatModel: (partial.defaultChatModel || "").trim().slice(0, 60),
    defaultPaperModel: (partial.defaultPaperModel || "").trim().slice(0, 60),
    updatedAt: new Date().toISOString().slice(0, 40),
  };
  try {
    await setDoc(doc(db, "users", user.uid), payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudUserProfile(): Promise<UserProfileCloud | null> {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  const path = `users/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    return snap.exists() ? (snap.data() as UserProfileCloud) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

/** Sync user's personal workspace & member record when signed in with Google. */
export async function ensurePersonalWorkspace(opts?: {
  schoolName?: string;
}): Promise<string | null> {
  const user = firebaseAuth.currentUser;
  if (!user) return null;
  const instId = cleanId(`inst_${user.uid}`);
  const instPath = `institutions/${instId}`;
  const memberPath = `institutions/${instId}/members/${user.uid}`;
  try {
    // Write parent workspace document BEFORE subcollection member (Master Gate)
    await setDoc(
      doc(db, "institutions", instId),
      {
        name: (opts?.schoolName || user.displayName || "My Workspace").slice(0, 120),
        defaultMargins: "normal",
        defaultMaxPages: 2,
        teamModeEnabled: false,
      } satisfies InstitutionDoc,
      { merge: true }
    );
    await setDoc(
      doc(db, "institutions", instId, "members", user.uid),
      {
        name: (user.displayName || user.email || "Educator").slice(0, 100),
        email: (user.email || "").slice(0, 160),
        role: "teacher",
      } satisfies InstitutionMemberDoc,
      { merge: true }
    );
    return instId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${instPath} | ${memberPath}`);
  }
}

export async function saveCloudPaper(paper: {
  paperId: string;
  title: string;
  subject?: string;
  board?: string;
  margins?: string;
  maxPages?: number;
  contentHtml: string;
}): Promise<void> {
  const user = firebaseAuth.currentUser;
  if (!user) return;
  const instId = cleanId(`inst_${user.uid}`);
  const pId = cleanId(paper.paperId);
  const path = `institutions/${instId}/papers/${pId}`;
  try {
    await setDoc(
      doc(db, "institutions", instId, "papers", pId),
      {
        title: (paper.title || "Untitled").slice(0, 160),
        subject: (paper.subject || "").slice(0, 80),
        board: (paper.board || "").slice(0, 80),
        margins: (paper.margins || "normal").slice(0, 24),
        maxPages: Math.max(1, Math.min(30, Number(paper.maxPages) || 2)),
        contentHtml: String(paper.contentHtml || "").slice(0, 450_000),
        status: "draft",
        createdBy: user.uid,
        updatedAt: new Date().toISOString().slice(0, 40),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listCloudPapers(maxCount = 20): Promise<CloudPaperDoc[]> {
  const user = firebaseAuth.currentUser;
  if (!user) return [];
  const instId = cleanId(`inst_${user.uid}`);
  const path = `institutions/${instId}/papers`;
  try {
    const q = query(
      collection(db, "institutions", instId, "papers"),
      orderBy("updatedAt", "desc"),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CloudPaperDoc, "id">),
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export function subscribeCloudPapers(
  onUpdate: (papers: CloudPaperDoc[]) => void
): Unsubscribe {
  const user = firebaseAuth.currentUser;
  if (!user) return () => {};
  const instId = cleanId(`inst_${user.uid}`);
  const path = `institutions/${instId}/papers`;
  const q = query(
    collection(db, "institutions", instId, "papers"),
    orderBy("updatedAt", "desc"),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CloudPaperDoc, "id">),
        }))
      );
    },
    (err) => handleFirestoreError(err, OperationType.LIST, path)
  );
}

export async function getCachedResearch(cacheHash: string): Promise<ResearchCacheDoc | null> {
  if (!firebaseAuth.currentUser) return null;
  const id = cleanId(cacheHash);
  const path = `researchCache/${id}`;
  try {
    const snap = await getDoc(doc(db, "researchCache", id));
    return snap.exists() ? (snap.data() as ResearchCacheDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}
