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
  getFirestore,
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
      console.warn("Firestore offline check: check Firebase configuration.");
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
  const host = typeof window !== "undefined" ? window.location.hostname : "current domain";
  if (code === "auth/popup-blocked") {
    return "Browser ne Google Sign-In popup block kar diya — popup allow karein aur dobara click karein.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Sign-in cancel ho gaya: Google popup poora hone se pehle band ho gaya.";
  }
  if (code === "auth/unauthorized-domain") {
    return `Domain "${host}" Firebase Auth mein allow nahi hai. Firebase Console → Authentication → Settings → Authorized domains mein add karein.`;
  }
  if (code === "auth/operation-not-allowed") {
    return "Firebase mein Google Sign-in enable nahi hai. Firebase Console mein Authentication → Sign-in method se Google on karein.";
  }
  if (code === "auth/network-request-failed") {
    return "Internet connection ka masla hai — network check kar ke dobara Sign In karein.";
  }
  const message =
    err && typeof err === "object" && "message" in err ? String((err as { message: string }).message) : "";
  if (message && !message.includes("auth/")) {
    return `Google sign-in error: ${message}`;
  }
  return "Google sign-in complete nahi ho saka — dobara try karein.";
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
