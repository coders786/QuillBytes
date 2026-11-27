# GUIDE — Firebase, end to end (Sonar Docs context)

- Status: REFERENCE — the complete course + operator manual for the v3 cloud spine
- Written: 2026-11-16 (Asia/Karachi); regenerated verbatim from session context
  after the sandbox volume reset (original lost with commit `ed8ee0c1`)
- Companions: `PLAN-auth-onboarding-v3-free.md` (blueprint), root `worklog.md` #40–#42
- Code as-built: `frontend/src/lib/identity.ts`, `frontend/src/lib/cloudSync.ts`
  (live in production as of #42)

---

## 0. TL;DR for Sonar Docs

Firebase is Google's managed backend toolbox. We use exactly two of its
fifteen-plus services:

| Service | Role in Sonar Docs | Spark (free) cost |
|---|---|---|
| **Authentication** | Identity: a silent anonymous uid per browser, claimable to Google with the SAME uid | 50k monthly active users, no card |
| **Cloud Firestore** | Durability: the library mirror that survives /tmp wipes, device loss, eviction | 1 GiB storage, 50k reads/day, 20k writes/day, no card |

Everything else — compose brains, OCR, batches, PDFs — stays on our FastAPI
backend on Vercel. Firebase never talks to our server during the activation
path; the browser speaks to Google directly, guarded by security rules.

Current state after #42: **LIVE in production.** The owner completed the
console steps; anonymous identity mints on real traffic, and the real chat
records mirror to Firestore through the bundled SDK.

---

## 1. What Firebase actually is

- A **Backend-as-a-Service**: Google runs persistent servers so you don't.
  You register a *project*, register *apps* (web/iOS/Android) inside it, and
  each app gets a `firebaseConfig` — an identifier bundle, not a secret.
- It began as "Realtime Database + wrappers"; today the core is **Firestore**
  (a replicated document database with a sync engine) plus **Auth** (an
  identity provider with many login methods), each usable à la carte.
- Mental model: Firebase is the *identity + storage* layer. Our app remains
  the *intelligence* layer (Gemini brains) and the *delivery* layer (FastAPI
  endpoints). Firebase replaces the dead `/tmp` SQLite as the only state that
  must outlive a deploy.

---

## 2. How it works — the machinery of one request

1. **Boot**: the app lazily `import()`s `firebase/app` + `firebase/auth`
   after first paint (our `loadKit()`). `initializeApp(config)` registers the
   project; `getAuth(app)` returns the auth handle.
2. **Identity**: the SDK silently calls `signInAnonymously(auth)`. Google's
   Auth service mints a **uid** and returns a session backed by an ID token —
   a JWT, valid ~1 hour, auto-refreshed by the SDK forever while the tab
   lives. The session persists in IndexedDB, so this happens once per
   browser, not once per page load.
3. **Storage call**: the app calls Firestore, e.g.
   `setDoc(doc(db, "users", uid, "roster", "main"), {...})`. The SDK attaches
   the ID token and sends the write to Google's Firestore frontend directly
   from the browser.
4. **Rules evaluation**: before committing, Google's server evaluates our
   **security rules** — the only gate between the world and the data. Ours
   permits a request only when `request.auth.uid == uid` of the document
   path. There is no other access control: no API keys, no VPC, no firewall.
   Rules ARE the firewall.
5. **Offline cache**: the web SDK keeps a local IndexedDB cache. Reads can be
   served locally; writes apply locally and sync when online (all-or-nothing
   per document, server-wins on conflict).
6. **Server-side privilege**: anything running with a *service account*
   (Admin SDK) bypasses rules entirely. Our activation path never needs it —
   the browser + rules suffice. Admin SDK enters only if we later want the
   FastAPI backend to verify tokens or write on the user's behalf.

---

## 3. The Spark free plan — exact numbers

| Quota | Spark (no card) | Our usage |
|---|---|---|
| Auth monthly active users | 50,000 | every unique browser counts (incl. anonymous) |
| Anonymous sign-ins | ~10,000 per IP per day | irrelevant — session persists per device |
| Firestore stored data | 1 GiB | ~10–30 KB per chat mirror → tens of thousands of chats |
| Firestore reads | 50,000/day | 1 read to restore the roster + lazy 1-per-opened-chat |
| Firestore writes | 20,000/day | ~2 per save burst (debounced 2.5 s) |
| Firestore deletes | 20,000/day | only explicit teacher deletes |
| Firestore egress | 10 GiB/month | far beyond our text-sized docs |
| Cloud Functions | **not on Spark** (Blaze card required) | deliberately unused |
| Cloud Storage buckets | Spark = US regions only | deliberately unused (docs are TEXT) |
| Hosting | 10 GB, 360 MB/day | unused — Vercel hosts the app |
| App Check | free (reCAPTCHA v3) | optional #43 shield |

- Daily quotas reset at **midnight Pacific** — roughly noon Pakistan time.
- Spark's superpower: **no card exists, so nothing can ever be billed.**
  Quota exhaustion produces errors, not invoices. Our layer fails honest
  (sync chip → "offline/error"), and localStorage stays authoritative.
- Graduation to Blaze later is additive: the same free allowances remain,
  pay-per-use beyond them; nothing migrates.

---

## 4. Authentication — the complete picture

### 4.1 The providers we use

- **Anonymous** — zero-interaction identity. Google mints `uid` instantly.
  This is Lazy Registration: the teacher is "logged in" from second zero,
  with no form, no wall, no modal. Anonymous users are real users: they count
  toward MAU, they own Firestore paths, they can be upgraded in place.
  Fragility: clear the browser storage → the anon uid is unreachable forever.
  That is exactly why the claim exists.
- **Google** — the claim. One tap on an account Google already knows (the
  teacher's phone has one logged in); no password, no verification email,
  no profile form ever.

### 4.2 THE LAW: `linkWith*` vs `signInWith*` (the uid-preservation law)

- `signInWithPopup(auth, provider)` / `signInWithRedirect(...)` — **replaces
  the current session** with a new one. The anonymous uid is abandoned (it
  survives in the console as an orphan; data mirrored under it is stranded).
- `linkWithPopup(user, provider)` / `linkWithRedirect(user, provider)` —
  **upgrades the current user in place**. The anonymous uid becomes the
  Google uid, same string. Every document ever mirrored under
  `users/{uid}/...` remains valid. Nothing re-onboards, nothing moves.

Rule: **an anonymous session must always be linked, never replaced.**
`signInWith*` is reserved for the no-session edge case and for the
"email already owns an account" fallback below.

### 4.3 The claim ladder (as built)

1. WebView detection (`wv|FB_IAB|Instagram|WhatsApp` UA patterns) → honest
   "webview" verdict; the UI hands the teacher to Chrome. Google blocks OAuth
   inside embedded browsers (`disallowed_useragent`) — never a dead end,
   always a handoff.
2. Anonymous session present → `linkWithPopup` → on `popup-blocked` /
   `operation-not-supported` → `linkWithRedirect` (page navigates away;
   `onAuthStateChanged` fires on return).
3. `credential-already-in-use` — the chosen Google email already owns its own
   Firebase account (claimed once before on another browser). We then enter
   THAT account with plain `signInWithPopup`. Data safety comes from
   `cloudSync`'s restore: the local library is pushed under whichever uid the
   session lands on. The old anonymous mirror is orphaned but local data is
   never lost.
4. Teacher cancels the popup → quiet "failed" pill; **never nag**.

### 4.4 Sessions and tokens

- Session persistence: `browserLocalPersistence` (IndexedDB, shared across
  tabs). One browser = one session = one uid, whatever the tab count.
- ID tokens: ~1 h JWTs. The SDK refreshes them transparently. We never parse
  tokens client-side; we just hold the uid.
- Signing out (`signOutIdentity`) drops back to a fresh anonymous session —
  the local library stays, per our "never delete" law.

---

## 5. Firestore — the complete picture

### 5.1 Data model

- **Document** = a JSON-like blob (fields, maps, arrays), max **1 MiB**,
  addressed by ID. **Collection** = named set of documents. Documents can own
  **subcollections** (infinite nesting), which is how we sandbox per user.
- No joins, no foreign keys: you denormalize. Our roster-in-one-doc is pure
  denormalization — the sidebar index is duplicated so a restore costs one
  read instead of sixty.
- Pricing = **per operation on documents**: every document returned by a
  query = 1 read; every `setDoc`/`updateDoc` = 1 write; index entries cost
  storage but not reads. `limit(10)` on a 5,000-doc collection = 10 reads.
  This is why our access pattern is point reads (`getDoc` by ID) and capped
  arrays, never open queries.

### 5.2 Our schema (v3 plan §5 — mirrored today)

```
users/{uid}                      profile crumbs (planned: displayName, locale, plan, createdAt)
users/{uid}/roster/main          ONE doc: { rows: capped 60-row index, updatedAt }
users/{uid}/chats/{chatId}       full LocalChatRecord mirror (same trim rules as chatStore;
                                 >900 KB mirrors shed OLD version html, newest rides full)
users/{uid}/documents/{docId}    generated document TEXT (planned mirror)
users/{uid}/memory/{key}         guider memory crumbs (planned mirror)
```

Why this shape is free-tier-proof:

- `uid` lives in the **path**, not in a queried field. So our security rule
  is a one-liner, and we never need a composite index (no
  `where(uid).orderBy(updatedAt)` anywhere — point reads only).
- The roster is ONE document → a new device restores the full sidebar in one
  read; chat bodies are pulled lazily only when opened.
- Text-only payloads keep us miles under the 1 MiB cap; the 900 KB guard
  exists for monster transcripts and simply sheds stale version HTML.

### 5.3 Writes, conflicts, and the sync law

- `setDoc(ref, data)` overwrites; `{ merge: true }` patches. Batches group
  writes atomically. Transactions coordinate read-modify-write. Our mirror
  only needs `setDoc` — newest full-state wins, no transactions.
- **The conflict law** (implemented in `cloudSync.ts`):
  additive only · newest-wins per id (compare `updated_at`) · on collision
  keep both if content differs (suffix copy when that phase lands) ·
  **sync never deletes** — deletion happens only when the teacher explicitly
  deletes, and the mirror then follows with `deleteDoc`.

### 5.4 Offline persistence

The modern web SDK keeps an IndexedDB cache by default; writes land locally
and sync on reconnect (all-or-nothing per doc). Safari private mode can't
open IndexedDB — our `try/catch` init falls back to memory cache, which
degrades to "synced this tab only" without breaking anything.

---

## 6. Security rules — decoded

The one rule the whole app needs:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

Line by line:

- `rules_version = '2'` — required for the recursive wildcard.
- `match /users/{uid}/{document=**}` — every document and subcollection under
  any user's folder; `{uid}` is a captured path variable; `**` recurses.
- `request.auth != null` — the caller carries a valid (any) Firebase session.
- `request.auth.uid == uid` — the caller's uid equals the folder owner's uid.

That is a per-user sandbox: the world's teachers can't read each other's
libraries, and nobody can write into someone else's folder. There is no
admin role, no public data, no sharing — by design.

The two rules of rules:

1. **Rules are not filters.** A query whose *potential results* violate rules
   fails entirely (permission-denied); rules never "hide" a few docs and
   return the rest. Our point-read pattern can never trip this.
2. **Rules only guard the client SDK.** The Admin SDK (service account)
   bypasses them completely — treat the service-account JSON as a root key.

Test rules in console → Firestore → Rules → Rules Playground before shipping
any change.

---

## 7. The backend's role (what our FastAPI does and doesn't do)

- Activation path: **nothing**. The browser ↔ Google connection is
  self-sufficient; our server keeps serving compose/batch endpoints exactly
  as today, still keyed by the guest-id header.
- Optional later (#43-grade): the backend could verify the teacher's ID
  token (`Authorization: Bearer`) with the Python Admin SDK:

```python
import firebase_admin, json, os, base64
from firebase_admin import credentials, auth as fb_auth

if not firebase_admin._apps:
    cfg = json.loads(base64.b64decode(os.environ["FIREBASE_SERVICE_ACCOUNT_B64"]))
    firebase_admin.initialize_app(credentials.Certificate(cfg))

def require_uid(authorization: str | None) -> str:
    token = (authorization or "").removeprefix("Bearer ").strip()
    return fb_auth.verify_id_token(token, check_revocation=True)["uid"]
```

  The service-account JSON would live base64-encoded in a Vercel env —
  never in the repo. We deliberately did NOT build this yet: every extra
  dependency on the serverless path is a cold-start and a risk.

---

## 8. Operator walkthrough — the complete activation (once, ~5 minutes)

DONE (2026-11-16, by the owner — verified live in #42):

1. Project `sonar-docs` created; web app registered.
2. Anonymous + Google enabled in Authentication.
3. `sonar-docs.vercel.app` added to authorized domains.
4. Firestore created in `asia-south1`, production mode, rules published.
5. The web config written to `/home/z/my-project/upload/firebase.env`,
   bound via the deploy script's `firebase` action, baked by `deploy`.

**Crucial env fact**: `NEXT_PUBLIC_*` variables are **bake-time** — Next.js
inlines them into the JS bundle at build. Setting them without redeploying
changes nothing; changing them later always requires a fresh deploy.

**The apiKey is not a secret.** It identifies the project, like a domain
name. Real security = rules + Auth (+ App Check later). Committing a
*service account* JSON would be a catastrophe; committing the web config is
routine.

**Re-verification probes** (usable any time, no admin credential):

```
# anonymous enabled?
POST https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=<apiKey>
  {"returnSecureToken": true}   -> 200 = enabled, token in response

# with that token:
PATCH .../projects/sonar-docs/databases/(default)/documents/users/<uid>/roster/main
  (owner write -> 200 expected)
PATCH .../documents/users/<OTHER-uid>/roster/main
  (cross-uid write -> 403 PERMISSION_DENIED expected)
```

---

## 9. How the built layer maps to these concepts

| Guide concept | As-built code |
|---|---|
| Lazy SDK load | `identity.ts loadKit()` — `import("firebase/app")` after first paint, cached promise |
| Silent anon identity | `ensureIdentity()` → `signInAnonymously` once per browser |
| The uid-preservation law | `claimWithGoogle()` → `linkWithPopup`/`linkWithRedirect` ladder (the #41 fix) |
| WebView honesty | `isEmbeddedWebView()` → "webview" verdict → Chrome handoff pill |
| Local-first + async mirror | `cloudSync.ts` listens to `sd-library-change` events; chat flow never calls Firebase |
| Roster-in-one-doc | `mirrorRoster()` → `users/{uid}/roster/main`, capped 60 rows |
| Debounced writes | 2.5 s debounce per chat + per roster — coalesces save bursts |
| 1 MiB guard | `mirrorChat()` sheds old-version HTML past 900 KB |
| Restore-on-login | `restoreFromCloud()` — pull newer/missing chats; push unmirrored local records; roster written whenever the bind contributed (#42 fix) |
| Push resilience | a pull failure never blocks the push (#42 fix — the teacher's data safety runs regardless) |
| Never delete on sync | deletes only mirror explicit teacher deletes (`deleteDoc`) |
| Honest failure | `honestFail()` → sync chip offline/error; localStorage stays authoritative |
| Capped offer | claim strip: max 3 offers ever, 12 h dismiss cooldown, 14 s auto-hide |

---

## 10. Free-tier budget math (assumptions stated)

- Writes: a chat save burst = 2 writes (chat doc + roster doc, debounced).
  A realistic teacher session (3–4 chats, a few edits) ≈ 6–15 writes →
  20,000/day ≈ **1,300–3,000 full sessions/day**.
- Reads: session restore = 1 (roster) + 1 per newly-opened chat → 50,000/day
  ≈ **20k+ sessions/day**.
- Storage: ~10–30 KB per chat mirror → 1 GiB ≈ **30k–100k chats lifetime**.
- MAU: every unique browser/month = 1 → 50k ceiling is a ceiling, not a plan.

Conclusion: a teacher tool at Pakistani scale stays free indefinitely; the
watch item is writes/day (visible in console → Firestore → Usage).

---

## 11. Gotchas — the pre-solved list

1. **Rules are not filters** — violating queries fail whole, not partially.
2. **`NEXT_PUBLIC_*` bakes at build** — env change without redeploy = no-op.
3. **1 MiB doc cap** — the 900 KB mirror guard sheds stale version HTML.
4. **Region is immutable** — asia-south1 chosen once, forever.
5. **No composite indexes needed** — uid lives in the path; point reads only.
6. **`signInWith*` replaces, `linkWith*` upgrades** — the uid law (§4.2).
7. **`credential-already-in-use`** — enter the existing account; local push
   carries the library; never block the teacher.
8. **Anon uid fragility** — cleared storage = unreachable anon account; the
   claim (max 3 offers) is the safety net.
9. **~10k anon sign-ins/IP/day** — persists per device; never re-sign-in per
   page load.
10. **Anonymous users count as MAU** — fine at our scale; watch Usage tab.
11. **Private-mode Safari** — no IndexedDB → memory-cache fallback (built).
12. **Admin SDK bypasses rules** — service-account JSON is a root key; never
    commit it, never ship it client-side.
13. **Quota day = midnight Pacific** (~noon PKT).
14. **Spark cannot be billed** — no card exists; exhaustion = quota errors,
    handled by honest sync chips.
15. **`setDoc` costs a write even if content is identical** — that's what the
    debounce is for.
16. **Real-time listeners bill per delivered doc** — we use one-shot
    `getDoc` only.
17. **First-connection transport flake** (#42 lesson): in proxied/headless
    environments the SDK's FIRST WebChannel can fail with a misleading
    `permission-denied` while the same token via REST succeeds and a
    CDN-loaded SDK in the same page succeeds. A fresh channel (reload)
    heals it. Diagnostic order when you see denied-but-should-allow:
    (a) same token via REST v1 → allowed? then it's transport, not rules;
    (b) CDN SDK same version in-page → works? then it's the bundling/first
    channel, not the version.

---

## 12. Services we deliberately do NOT use (and why)

| Service | Why not |
|---|---|
| Cloud Functions | Blaze card required; FastAPI on Vercel is our brain |
| Cloud Storage | Spark = US buckets only; our docs are TEXT in Firestore; PDFs are client-side jspdf |
| Realtime Database | the legacy sibling — mixing two sync engines buys nothing |
| Phone/SMS auth | per-message cost; #43 candidate, cost-gated |
| Analytics / Crashlytics / Remote Config | weight without need; can be added later without rework |
| Cloud Messaging | no push requirement yet |

## 13. Growth path (when, and only when)

Blaze (card added) keeps every Spark allowance and bills beyond them. It
unlocks: Cloud Functions, phone auth, non-US Storage buckets, and (someday)
a Firestore TTL policy to auto-clean orphaned anonymous mirrors. None of
these are needed until usage numbers say so; nothing in our code changes on
graduation.

## 14. Emulator + CLI (optional, #43-grade)

```
bunx firebase-tools emulators:start --only auth,firestore
```

Point the client at `127.0.0.1` via `connectAuthEmulator` /
`connectFirestoreEmulator` behind a dev flag. Useful for rule-testing
without touching real data. The console's Rules Playground covers most of
our needs. NOTE: the Firebase CLI is NOT needed for our path (console paste
+ the Vercel deploy script cover everything).

## 15. Glossary

| Term | Meaning |
|---|---|
| Project | the Firebase container; owns apps, services, quotas |
| Web app + `firebaseConfig` | a registered client; its config is public identifiers |
| uid | the user's permanent ID string; our whole data model hangs off it |
| Anonymous auth | zero-interaction session, upgradeable in place |
| Claim / link | upgrading anon → Google **with the same uid** (`linkWith*`) |
| ID token | ~1 h JWT proving the session; SDK refreshes it |
| Firestore | document database with offline cache + rules |
| Document / collection / subcollection | JSON blob ≤ 1 MiB / its named folder / folder on a document |
| Rules | server-side authorization for every SDK call; rules ARE the firewall |
| Rules are not filters | violating queries fail entirely |
| Admin SDK | server-side privileged access via service account; bypasses rules |
| Spark / Blaze | free plan (no card) / pay-as-you-go (card, same allowances) |
| MAU | monthly active users; anonymous sessions count |
| asia-south1 | Mumbai region — our immutable home |
