"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  formatFirebaseAuthError,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuthUser,
} from "@/lib/firebase";
import {
  ensurePersonalWorkspace,
  listCloudPapers,
  loadCloudUserProfile,
  saveCloudPaper,
  saveCloudUserProfile,
  type CloudPaperDoc,
} from "@/lib/firestoreStore";
import { getProfile, saveProfile, updateTeacherMemory } from "@/lib/api";
import firebaseConfig from "../../firebase-applet-config.json";

export interface GoogleAccountUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

function toAccountUser(u: User | null): GoogleAccountUser | null {
  if (!u) return null;
  return {
    uid: u.uid,
    displayName: u.displayName,
    email: u.email,
    photoURL: u.photoURL,
  };
}

export function useGoogleAccount() {
  const [user, setUser] = useState<GoogleAccountUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudPapers, setCloudPapers] = useState<CloudPaperDoc[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const initializedUidRef = useRef<string | null>(null);

  const refreshCloud = useCallback(async (uidOverride?: string) => {
    const activeUid = uidOverride || user?.uid;
    if (!activeUid) return;
    setCloudSyncing(true);
    try {
      const local = getProfile();
      await ensurePersonalWorkspace({ schoolName: local.school || undefined });
      const cloudProfile = await loadCloudUserProfile();
      if (cloudProfile) {
        const mergedName = local.name.trim() || (cloudProfile.displayName || "").trim();
        const mergedSchool = local.school.trim() || (cloudProfile.schoolName || "").trim();
        if (mergedName !== local.name || mergedSchool !== local.school) {
          saveProfile({ name: mergedName, school: mergedSchool });
          void updateTeacherMemory({
            teacher_name: mergedName || undefined,
            school_name: mergedSchool || undefined,
            class_level: cloudProfile.classLevel || undefined,
            board: cloudProfile.board || undefined,
            medium: cloudProfile.medium || undefined,
            subjects: cloudProfile.subjects?.length ? cloudProfile.subjects : undefined,
          });
        }
      } else if (local.name || local.school) {
        await saveCloudUserProfile({
          displayName: local.name,
          schoolName: local.school,
        });
      }
      const papers = await listCloudPapers(25);
      setCloudPapers(papers);
      setLastSyncedAt(new Date().toISOString());
    } catch {
      /* Firestore errors are logged by handleFirestoreError; keep chat functional */
    } finally {
      setCloudSyncing(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    const unsub = subscribeAuthUser((fbUser) => {
      const next = toAccountUser(fbUser);
      setUser(next);
      setAuthReady(true);
      if (next) {
        if (initializedUidRef.current !== next.uid) {
          initializedUidRef.current = next.uid;
          const local = getProfile();
          if (!local.name.trim() && next.displayName) {
            saveProfile({ name: next.displayName, school: local.school });
            void updateTeacherMemory({ teacher_name: next.displayName });
          }
          void refreshCloud(next.uid);
        }
      } else {
        initializedUidRef.current = null;
        setCloudPapers([]);
        setLastSyncedAt(null);
      }
    });
    return () => unsub();
  }, [refreshCloud]);

  const signIn = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const fbUser = await signInWithGoogle();
      const next = toAccountUser(fbUser);
      setUser(next);
      if (next) {
        await refreshCloud(next.uid);
      }
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setAuthBusy(false);
    }
  }, [refreshCloud]);

  const signOut = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutGoogle();
      setUser(null);
      setCloudPapers([]);
      setLastSyncedAt(null);
    } catch {
      setAuthError("Sign out could not complete.");
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const syncProfileToCloud = useCallback(
    async (partial: Parameters<typeof saveCloudUserProfile>[0]) => {
      if (!user) return;
      try {
        await ensurePersonalWorkspace({ schoolName: partial.schoolName });
        await saveCloudUserProfile(partial);
        setLastSyncedAt(new Date().toISOString());
      } catch {
        /* logged inside firestoreStore */
      }
    },
    [user]
  );

  const syncPaperToCloud = useCallback(
    async (paper: Parameters<typeof saveCloudPaper>[0]) => {
      if (!user) return;
      try {
        await ensurePersonalWorkspace();
        await saveCloudPaper(paper);
        const papers = await listCloudPapers(25);
        setCloudPapers(papers);
        setLastSyncedAt(new Date().toISOString());
      } catch {
        /* logged inside firestoreStore */
      }
    },
    [user]
  );

  const currentHost = typeof window !== "undefined" ? window.location.hostname : "";
  const firebaseProjectId = firebaseConfig.projectId;
  const firebaseAuthSettingsUrl = `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`;

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return {
    user,
    authReady,
    authBusy,
    authError,
    clearAuthError,
    currentHost,
    firebaseProjectId,
    firebaseAuthSettingsUrl,
    cloudSyncing,
    cloudPapers,
    cloudPapersCount: cloudPapers.length,
    lastSyncedAt,
    signIn,
    signOut,
    refreshCloud,
    syncProfileToCloud,
    syncPaperToCloud,
  };
}
