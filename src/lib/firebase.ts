import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

export const firebaseApp = !getApps().length ? initializeApp(firebaseConfig) : getApp();
export const firebaseAuth = getAuth(firebaseApp);
if (typeof window !== "undefined") {
  firebaseAuth.useDeviceLanguage();
}

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope("profile");
googleAuthProvider.addScope("email");
googleAuthProvider.setCustomParameters({ prompt: "select_account" });

let firestoreInstance: Firestore | null = null;

function initDb(): Firestore {
  if (firestoreInstance) return firestoreInstance;
  try {
    if (typeof window !== "undefined") {
      firestoreInstance = initializeFirestore(
        firebaseApp,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
      return firestoreInstance;
    }
  } catch {
    // Already initialized (hot reload / second import)
  }
  const { getFirestore } = require("firebase/firestore") as typeof import("firebase/firestore");
  firestoreInstance = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
  return firestoreInstance;
}

export const db: Firestore = initDb();

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Firestore offline check: check Firebase configuration.");
    }
    return false;
  }
}

if (typeof window !== "undefined") {
  void testFirestoreConnection();
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === "object" && "code" in err ? String((err as { code: string }).code) : "";
  if (code === "auth/popup-blocked") {
    return "Popup blocked by browser — allow popups for this site and try again.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Google sign-in popup was closed before completing.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This domain is not yet authorized in Firebase Auth settings.";
  }
  if (code === "auth/network-request-failed") {
    return "Network error during Google sign-in — check your connection.";
  }
  return "Google sign-in could not complete. Please try again.";
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(firebaseAuth, googleAuthProvider);
  return cred.user;
}

export async function signOutGoogle(): Promise<void> {
  await signOut(firebaseAuth);
}

export function subscribeAuthUser(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(firebaseAuth, cb);
}
