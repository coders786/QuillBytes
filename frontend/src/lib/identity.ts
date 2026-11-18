"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * THE CLOUD IDENTITY — v3 plan (PLAN-auth-onboarding-v3-free.md), dormant-ready.
 *
 * DORMANT BY DEFAULT: until the NEXT_PUBLIC_FIREBASE_* envs exist at build
 * time, every function here resolves to a no-op / null and the firebase
 * chunks are NEVER fetched — zero bytes, zero network calls, zero risk to
 * the shipped zero-gate flow. Activation = set the envs + redeploy
 * (deploy_vercel_v2.py `firebase` action), and this layer comes alive.
 *
 * Design laws it implements:
 *  - Lazy Registration: an anonymous account is minted silently on first
 *    bind — the teacher is "logged in" from second zero, no UI, no forms.
 *  - anon → linkWithCredential semantics: the Google claim UPGRADES the
 *    same uid, so everything mirrored while anonymous survives the claim.
 *  - Redirect/popup ladder with an honest WebView exit (Google blocks OAuth
 *    inside embedded browsers — the claim defers, never dead-ends).
 */

const FB_CFG = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "",
};

/** True only when the build actually carries a Firebase config. */
export function cloudIdentityOn(): boolean {
  return typeof window !== "undefined" && !!FB_CFG.apiKey && !!FB_CFG.projectId;
}

export interface CloudIdentity {
  uid: string;
  anonymous: boolean;
  name: string | null;
  email: string | null;
}

export interface FirebaseKit {
  app: any;
  auth: any;
  authMod: any;
}

let kitPromise: Promise<FirebaseKit | null> | null = null;

async function loadKit(): Promise<FirebaseKit | null> {
  if (!cloudIdentityOn()) return null;
  if (!kitPromise) {
    kitPromise = (async () => {
      try {
        const [{ initializeApp, getApps }, authMod] = await Promise.all([
          import("firebase/app"),
          import("firebase/auth"),
        ]);
        const app = getApps().length
          ? getApps()[0]
          : initializeApp({
              apiKey: FB_CFG.apiKey,
              authDomain: FB_CFG.authDomain,
              projectId: FB_CFG.projectId,
              appId: FB_CFG.appId,
            });
        return { app, auth: authMod.getAuth(app), authMod };
      } catch (err) {
        console.warn("[identity] Firebase unavailable — local-only mode", err);
        return null;
      }
    })();
  }
  return kitPromise;
}

/** The one Firebase entrypoint for sibling modules (the cloud mirror). */
export const firebaseKit = loadKit;

/* --------------------------------------------------------------------- */
/* Identity state + subscribers                                           */
/* --------------------------------------------------------------------- */

let identity: CloudIdentity | null = null;
let bound = false;
const listeners = new Set<(i: CloudIdentity | null) => void>();

async function bindAuthState(): Promise<void> {
  const k = await loadKit();
  if (!k || bound) return;
  bound = true;
  const { auth, authMod } = k;
  authMod.onAuthStateChanged(auth, (user: any) => {
    identity = user
      ? {
          uid: user.uid,
          anonymous: !!user.isAnonymous,
          name: user.displayName || null,
          email: user.email || null,
        }
      : null;
    for (const cb of listeners) cb(identity);
  });
}

/**
 * Silent sign-in: returns the current (possibly anonymous) identity. When
 * dormant this resolves to null immediately — no SDK, no network.
 *
 * #51 (the twin-account guard): the promise is MEMOIZED while in flight —
 * two subscribers mounting in the same tick (CloudLine + Settings) used to
 * both pass the `!auth.currentUser` check before either sign-in resolved
 * and mint TWO anonymous accounts, one of them permanently orphaned with
 * whatever got mirrored under it in that window.
 */
let ensureInFlight: Promise<CloudIdentity | null> | null = null;
export function ensureIdentity(): Promise<CloudIdentity | null> {
  if (ensureInFlight) return ensureInFlight;
  ensureInFlight = (async () => {
    const k = await loadKit();
    if (!k) return null;
    await bindAuthState();
    const { auth, authMod } = k;
    if (!auth.currentUser) {
      try {
        await authMod.signInAnonymously(auth);
      } catch (err) {
        console.warn("[identity] anonymous sign-in failed — local-only session", err);
      }
    }
    for (let i = 0; i < 20 && !identity; i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return identity;
  })();
  return ensureInFlight.finally(() => {
    ensureInFlight = null;
  });
}

export function onIdentity(cb: (i: CloudIdentity | null) => void): () => void {
  listeners.add(cb);
  // THE CURRENT TRUTH, IMMEDIATELY (bug bounty fix): the identity can arm
  // BEFORE a subscriber mounts (the app-start wake now binds it seconds
  // after load) — a listener that only fires on the NEXT auth-state change
  // left the Settings' Account section (and any late subscriber) staring
  // at a stale null forever.
  if (identity) cb(identity);
  void ensureIdentity();
  return () => {
    listeners.delete(cb);
  };
}

export function currentIdentity(): CloudIdentity | null {
  return identity;
}

/* --------------------------------------------------------------------- */
/* The claim (Google)                                                     */
/* --------------------------------------------------------------------- */

const WEBVIEW_UA = /\b(wv|FB_IAB|FBAN|Instagram|Line\/|WhatsApp)\b/i;

/** Embedded in-app browsers (WhatsApp et al.) — Google refuses OAuth here. */
export function isEmbeddedWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return WEBVIEW_UA.test(ua) || (/Android/i.test(ua) && !/Chrome\/\d+/i.test(ua));
}

export type ClaimResult = "ok" | "webview" | "failed";

/** The last claim failure's Firebase error code — the caller reads it for
 *  an HONEST failure line ("login failed" alone teaches nothing). */
let lastClaimFail = "";
export function lastClaimFailure(): string {
  return lastClaimFail;
}

/**
 * One-tap Google claim. THE UID-PRESERVATION LAW: an anonymous session is
 * UPGRADED in place via linkWith* (the uid — and everything mirrored under
 * users/{uid}/ — survives the claim); signInWith* replaces the session and
 * strands the anonymous mirror, so it is reserved for the no-session edge
 * and the credential-already-in-use fallback. Popup first (no page reload),
 * redirect as the fallback ladder, and an honest "webview" verdict so the
 * caller can show the Chrome handoff. Nothing re-onboards, nothing is asked
 * twice.
 */
export async function claimWithGoogle(): Promise<ClaimResult> {
  const k = await loadKit();
  if (!k) {
    lastClaimFail = "config-missing";
    return "failed";
  }
  const { auth, authMod } = k;
  if (isEmbeddedWebView()) return "webview";

  const newProvider = () => {
    const p = new authMod.GoogleAuthProvider();
    p.setCustomParameters({ prompt: "select_account" });
    return p;
  };

  const user = auth.currentUser;
  const linking = !!user && !!user.isAnonymous;
  lastClaimFail = "";

  try {
    if (linking) {
      await authMod.linkWithPopup(user, newProvider());
    } else {
      await authMod.signInWithPopup(auth, newProvider());
    }
    return "ok";
  } catch (err: any) {
    const code = String(err?.code || "");
    lastClaimFail = code;
    if (code.includes("popup-blocked") || code.includes("operation-not-supported")) {
      try {
        if (linking) {
          await authMod.linkWithRedirect(user, newProvider());
        } else {
          await authMod.signInWithRedirect(auth, newProvider());
        }
        return "ok"; // the page navigates away; auth-state fires on return
      } catch {
        lastClaimFail = "redirect-failed";
        return "failed";
      }
    }
    // The Google email already owns its own Firebase account (claimed once
    // before, elsewhere): enter THAT account instead. Data safety comes from
    // cloudSync's restore — the local library is pushed under whichever uid
    // the session lands on. Never block the teacher here.
    if (
      code.includes("credential-already-in-use") ||
      code.includes("account-exists-with-different-credential") ||
      code.includes("email-already-in-use")
    ) {
      try {
        await authMod.signInWithPopup(auth, newProvider());
        return "ok";
      } catch (err2: any) {
        const code2 = String(err2?.code || "");
        if (code2.includes("popup-blocked") || code2.includes("operation-not-supported")) {
          try {
            await authMod.signInWithRedirect(auth, newProvider());
            return "ok";
          } catch {
            return "failed";
          }
        }
        if (code2.includes("popup-closed-by-user") || code2.includes("cancelled-popup-request")) {
          return "failed";
        }
        console.warn("[identity] fallback Google sign-in failed", err2);
        return "failed";
      }
    }
    if (
      code.includes("popup-closed-by-user") ||
      code.includes("cancelled-popup-request") ||
      code.includes("user-cancelled")
    ) {
      return "failed"; // the teacher changed their mind — never nag
    }
    console.warn("[identity] Google claim failed", err);
    return "failed";
  }
}

/** Logout → back to a fresh anonymous session (the library stays local).
 *  #51: returns whether the sign-out ACTUALLY happened — the callers used
 *  to flash "Logout ho gaya" over a swallowed failure (the teacher still
 *  logged in, told they were out). */
export async function signOutIdentity(): Promise<boolean> {
  const k = await loadKit();
  if (!k) return false;
  try {
    await k.authMod.signOut(k.auth);
    await k.authMod.signInAnonymously(k.auth);
    return true;
  } catch {
    return false;
  }
}
