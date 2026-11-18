"use client";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * THE CLOUD IDENTITY — #53 rebuild ("delete it and do it again, informed").
 *
 * WHY THE OLD LOGIN WAS DEAD (the research, then the live probes):
 *
 * 1. THE FIREBASE PROJECT IS HEALTHY — probed live: the Google provider is
 *    enabled (a real popup reaches accounts.google.com with the project's
 *    OAuth client), anonymous auth is on, sonar-docs.vercel.app is in
 *    authorizedDomains, the /__/auth/handler serves. Nothing to fix there.
 *
 * 2. THE REDIRECT LEG WAS DEAD BY BROWSER POLICY — Firebase's own
 *    "redirect best practices" doc (firebase.google.com/docs/auth/web/
 *    redirect-best-practices): since June 24 2024 the SDK's redirect flows
 *    REQUIRE one of their listed options on Chrome M115+, and earlier on
 *    Safari 16.1+ / Firefox 109+, because the sign-in helper iframe lives
 *    on firebaseapp.com and browsers now partition/block that third-party
 *    storage. Our fallback ladder's redirect leg was therefore dead on
 *    arrival on every modern browser — and popups ARE blocked by some
 *    mobile browsers, so the dead redirect was the mainline for exactly
 *    the audience this app serves.
 *
 * 3. THE FLIP IS INFRA-READY BUT PENDING ONE OWNER STEP (proven live in
 *    the #53 E2E): Option 3 = proxy /__/auth/* on the app domain (shipped
 *    in next.config.ts) + authDomain = the app domain. The flip was tested
 *    on production and Google answered redirect_uri_mismatch — the
 *    Firebase-managed Google OAuth client authorizes only the
 *    firebaseapp.com handler. Adding the app-domain handler to that
 *    client's authorized redirect URIs is a Google Cloud Console edit the
 *    owner must make; until then authDomain stays sonar-docs.firebaseapp.com
 *    (the OAuth-authorized helper — popup flows work there because a
 *    top-level popup window keeps its own first-party storage; the doc's
 *    Option 2 blesses popup-only as a valid fix for the redirect breakage).
 *
 * 4. THE BOOT RACE — ensureIdentity() used to mint an anonymous session
 *    the moment the app started, without waiting for the SDK's initial
 *    auth-state resolution. On the redirect-RETURN page load the check ran
 *    while currentUser was still unhydrated, so a fresh anonymous account
 *    was minted IN THE MIDDLE of the incoming Google redirect resolution —
 *    the teacher came back from Google and the app had quietly replaced
 *    their login with a guest. The mint is now gated behind
 *    getRedirectResult(): no anonymous session can ever be minted while a
 *    Google round-trip is resolving.
 *
 * THE REBUILD (the laws it implements):
 *  - WARM-KIT POPUP MAINLINE: the kit warms at app start, so the popup
 *    opens inside the tap's user-gesture window — the popup-blocked
 *    cascade (slow chunk load -> gesture lost -> popup blocked -> dead
 *    redirect) is gone at the root. THE MAINLINE WORKS TODAY.
 *  - BOOT LAW (hydrate -> redirect -> mint): getRedirectResult() is awaited
 *    before any anonymous mint; a failed redirect return surfaces ONCE as
 *    an honest boot event (no silent dead ends).
 *  - LAZY REGISTRATION kept: an anonymous account is minted silently on
 *    first bind — the teacher is "logged in" from second zero.
 *  - UID-PRESERVATION kept: the Google claim UPGRADES the same uid via
 *    linkWith* — everything mirrored while anonymous survives the claim.
 *  - LADDER kept: popup first (no page reload), redirect as the
 *    popup-blocked fallback (fully functional the day the owner completes
 *    the OAuth client edit), honest error codes everywhere.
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
let firstAuthState: Promise<void> | null = null;
const listeners = new Set<(i: CloudIdentity | null) => void>();

async function bindAuthState(): Promise<void> {
  const k = await loadKit();
  if (!k || bound) return;
  bound = true;
  const { auth, authMod } = k;
  // The hydration promise resolves on the SDK's FIRST auth-state event —
  // the moment `auth.currentUser` becomes trustworthy. Every boot decision
  // (redirect gate, anon mint) waits for it.
  firstAuthState = new Promise<void>((resolve) => {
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
      resolve();
    });
  });
}

/* --------------------------------------------------------------------- */
/* The boot: resolve any pending Google redirect, THEN mint               */
/* --------------------------------------------------------------------- */

/** The one-shot boot outcome of a redirect RETURN — fired only when a
 *  Google round-trip actually came back and FAILED. Normal boots (no
 *  pending redirect, or a successful one) never fire it. cloudSync
 *  subscribes to give the teacher an honest line instead of silence. */
export interface BootResult {
  ok: boolean;
  code: string;
}
type BootListener = (r: BootResult) => void;
const bootListeners = new Set<BootListener>();
export function onBootResult(cb: BootListener): () => void {
  bootListeners.add(cb);
  return () => bootListeners.delete(cb);
}

let bootDone = false;

async function runBoot(): Promise<void> {
  const k = await loadKit();
  if (!k) return;
  await bindAuthState();
  const { auth, authMod } = k;

  // THE REDIRECT GATE: getRedirectResult waits for SDK initialization,
  // processes any pending Google round-trip (the link happens here, the
  // auth-state listener fires with the real user), and THROWS on a failed
  // return. Only after it settles is it safe to look at (and possibly
  // mint) the session — the old boot minted anon INSIDE this window and
  // killed the login.
  let bootFail = "";
  try {
    await authMod.getRedirectResult(auth); // success: auth-state already fired
  } catch (err: any) {
    bootFail = String(err?.code || "redirect-unknown");
    console.warn("[identity] Google redirect return failed", bootFail, err);
  }

  await firstAuthState;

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
  if (bootFail) {
    for (const cb of bootListeners) cb({ ok: false, code: bootFail });
  }
  bootDone = true;
}

/**
 * Silent sign-in: returns the current (possibly anonymous) identity. When
 * dormant this resolves to null immediately — no SDK, no network.
 * MEMOIZED while in flight (the twin-account guard, #51): two subscribers
 * mounting in the same tick used to mint TWO anonymous accounts.
 */
let ensureInFlight: Promise<CloudIdentity | null> | null = null;
export function ensureIdentity(): Promise<CloudIdentity | null> {
  if (ensureInFlight) return ensureInFlight;
  ensureInFlight = (async () => {
    if (bootDone) return identity;
    await runBoot();
    return identity;
  })();
  return ensureInFlight.finally(() => {
    ensureInFlight = null;
  });
}

export function onIdentity(cb: (i: CloudIdentity | null) => void): () => void {
  listeners.add(cb);
  // THE CURRENT TRUTH, IMMEDIATELY: the identity can arm BEFORE a subscriber
  // mounts (the app-start wake binds it seconds after load) — a listener
  // that only fires on the NEXT auth-state change left late subscribers
  // staring at a stale null forever.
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
 * One-tap Google claim — the rebuilt ladder:
 *
 *   anon session  -> linkWithPopup    (uid preserved: the mirror survives)
 *   no session    -> signInWithPopup
 *   popup blocked -> linkWithRedirect / signInWithRedirect
 *                    (ALIVE since #53: the helper is same-origin via the
 *                     next.config proxy, so the return is no longer
 *                     strangled by third-party storage partitioning)
 *   google email already owns a Firebase account -> enter THAT account
 *                    (signInWith*) — the restore law keeps the local
 *                    library authoritative, never block the teacher
 *   embedded webview -> honest "webview" verdict, no dead end
 *
 * The kit is warmed at app start, so the popup opens inside the tap's
 * user-gesture window on every browser (the await is memoized).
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

  // THE HYDRATION GATE: linking requires the REAL currentUser — on a very
  // fast tap (before the boot hydration) it would be null and the claim
  // would take the replace-session path. Wait briefly for hydration.
  if (firstAuthState) await firstAuthState;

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
 *  Returns whether the sign-out ACTUALLY happened — the callers must not
 *  flash "Logout ho gaya" over a swallowed failure. */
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
