# PLAN v2 — Full Authentication + Onboarding, built to NOT bounce teachers

> Status: PROPOSED (plan-only turn — nothing executed). Supersedes the direction of
> `PLAN-onboarding-auth-cloud.md` (2026-11-14, Firebase-centric, never implemented; kept
> below as a documented alternative). Architecture audited 2026-11-16 after worklog #39.
>
> The one-line goal: **a teacher never hits a wall, never loses a document, and never
> has to "set up an account" — the account happens silently, and one tap of Google
> makes it permanent.**

---

## 0. Why re-plan: what ACTUALLY bounces users today (code-evidenced)

The 2026-11-14 plan assumed the product was fine and auth was missing. The audit says
something worse: the app's storage itself pushes users away. Every item below is
verified in source, not guessed.

| # | Bounce cause | Evidence | What the teacher feels |
|---|---|---|---|
| B1 | **Server state dies with the instance.** All chats, papers, Google tokens live in SQLite on `/tmp` of one warm serverless container. A redeploy or cold swap 404s the session mid-conversation. | `models/compose.py` docstring: "does not survive a restart/redeploy"; deploy script sets `DATABASE_URL=sqlite:////tmp/sonardocs.db` | "It was here, now the app says it's gone." → Visible Retry, confusion, leave |
| B2 | **The single-flight queue band-aid.** ALL API calls are serialized client-side just to keep calls on the warm instance that happens to own the `/tmp` data. | `lib/api.ts` `queuedFetch` (lines 66–88) | Slower everything; one stuck stream delays the next tap |
| B3 | **The library is localStorage-only and self-evicting.** Index capped at 60, full records start evicting at disk pressure (20 kept). Private mode = nothing saved. Cleared browser / new phone = everything gone. | `lib/chatStore.ts` `CHAT_INDEX_CAP=60`, `CHAT_RECORD_FLOOR=20` | "My papers disappeared." The worst possible feeling for a teacher's work product |
| B4 | **Identity is a spoofable localStorage UUID** sent as a header. No real account, so restore is impossible by design. | `lib/api.ts` `getGuestId()` → `x-institution-id` | Cross-device is a fantasy today |
| B5 | **Google Docs export tokens die with `/tmp` too.** The connection silently vanishes after a swap. | `models/google.py` single row in the same ephemeral DB | "Connected" yesterday, broken today — trust erosion |
| B6 | **Generated PDFs live on `/tmp`.** Re-download of anything made earlier fails. | `GENERATED_PDF_DIR=/tmp/sonardocs/storage/pdfs` | Same story |
| B7 | **The product never learns who the teacher is** across visits, so nothing can greet, prefill, or restore. | No auth anywhere | Every visit starts from zero |

**Conclusion: "authentication" here is really a durability product.** The bounce is
data death; the login is just the moment the teacher makes survival permanent. So the
plan ships durability and identity as ONE spine, with zero added friction.

---

## 1. The rules (research → design law)

| Research | Law for SonarDocs |
|---|---|
| "The $300 Million Button" (Jared Spool, 2009): forcing registration before value cost a client $300M/yr; guest checkout recovered it | **Never gate the first document.** The current zero-gate chat stays exactly as it is |
| Baymard Institute checkout research: ~1 in 4 users abandon rather than create an account; every extra field measurably drops completion | **No signup form. Ever.** No password, no email verification, no profile wizard |
| Lazy Registration (Luke Wroblewski, 2007): account forms invisibly behind usage; credentials requested only when value demands it | **A silent device account is minted on visit #1** via httpOnly cookie. The teacher is "logged in" from second zero and never thinks about it |
| Firebase anon→`linkWithCredential` pattern (firebase.blog 2023): the UID is preserved when an anonymous account upgrades — no re-onboarding | **Claim, not login:** Google sign-in upgrades the SAME account; every chat made before signing in survives the upgrade |
| Google Identity: OAuth in embedded WebViews is blocked (`disallowed_useragent` policy) — WhatsApp in-app browser will refuse consent popups | **Redirect-only Google flow + honest WebView fallback** ("Chrome mein kholein"), never a popup, never a dead end |
| Duolingo progressive onboarding: teach at the moment of need; sign-up offered at the first win, not the front door | **The claim offer appears under the first "Ho gaya!"**, dismissible, capped — no tours, no nagging (self-clearing law of #37/#38 holds) |
| One-question-at-a-time conversational forms: +40–80% completion (Fillout/PlatoForms teardowns) | Onboarding asks nothing; identity fields (name/school) are **observed from the teacher's own documents**, confirmed with one tap, never typed |
| Re-login is a bounce event | **180-day rolling session cookie**; re-login is a rare exception, not a routine |

---

## 2. The system — four layers

### 2.1 Layer 1 — The durable spine (this kills B1–B6)

Production database moves from ephemeral `/tmp` SQLite to **Postgres via `DATABASE_URL`** —
the exact path AGENTS.md §3 already sanctions ("SQLite for zero-friction local
development; **PostgreSQL/Supabase for production via `DATABASE_URL`**"), and `asyncpg`
is **already in `requirements.txt`**. Neon free tier (no card) is the default provider.

- SQLAlchemy models are portable; migration is additive (`ALTER TABLE ADD COLUMN` already
  exists in `database.py:ensure_schema_upgrades` and is valid on Postgres).
- `queuedFetch` serialization is removed (gated on a Postgres health probe) — parallel
  requests return, the band-aid dies.
- `google_credentials`, compose sessions and batches become durable for free.
- Chats/artifacts are TEXT/JSON artifacts (a few dozen KB) — **no object storage in v1**;
  PDFs stay client-generated (jspdf already ships) or are re-rendered from stored HTML.
  Backblaze B2/R2 remain the documented upgrade path if real files ever need housing.

### 2.2 Layer 2 — Silent identity (device account)

- First request without a session cookie → server mints a `users` row
  (`kind='device'`) and sets **`sd_session`: HttpOnly, Secure, SameSite=Lax,
  Max-Age 180d**, a signed JWT (HMAC with the already-provisioned `SECRET_KEY`).
- Zero JS, zero SDK, zero UI. Set-Cookie rides any `/api/*` response through the
  existing same-origin rewrites — no CORS, no credentials mode games.
- Server-side scoping migrates from the spoofable `x-institution-id` header to the
  session (tenant-isolation law of AGENTS.md now actually enforced).
- Legacy continuity: the old `sd_guest_id` is absorbed as the device user's
  `legacy_guest_id` on first contact; the header is honored during one transition
  window, then retired.

### 2.3 Layer 3 — The claim (Google, one tap, same account)

- `GET /api/auth/google/start` → Google consent (scopes: `openid email profile`,
  redirect-only) → `GET /api/auth/google/callback` → verify → upsert the Google user →
  **merge the device account's chats/documents into it** (pure UPDATEs, newest-wins on
  id conflicts, nothing ever deleted) → re-issue the session cookie → `/?login=ok`.
- Reuses the existing OAuth plumbing patterns in `api/google_docs.py` (state
  consume/issue, callback redirect) — new router, same discipline.
- **Cross-device restore:** sign in with the same Google account on any phone →
  the library reopens. This is the entire cross-device story, with zero typing.
- Logout: `DELETE /api/auth/session` → fresh device account. Copy: "Logout".
- Deferred on purpose: phone/WhatsApp OTP (paid per message; see the cost note in the
  2026-11-14 plan §7 — re-verified numbers stand). The free ladder is Google-only for v1.

### 2.4 Layer 4 — Onboarding moments (all copy Roman-Urdu-first, community English kept)

| Moment | What appears | Copy draft |
|---|---|---|
| Visit #1 | Nothing new. Golu greeting + guiders (already shipped #38/#39) | — |
| During generation | Nothing. The device account was minted invisibly | — |
| **First "Ho gaya!"** | Dismissible claim strip under the DocumentCard (once-ever flag, max 3 total offers, re-offers on the 3rd doc / return visit) | "Ho gaya! Ye document cloud par mehfooz hai. **Google se 1 tap login** — naya mobile aaye to bhi sab chats milenge." · [Google se login] [Abhi nahi] |
| Saved panel header | Honest state chip (law of #37: nothing persists, nothing lies) | "Cloud par mehfooz" vs "Sirf is phone par — login karein" |
| Header | Tiny account chip (initial + name once known) → sheet: chats count, logout | "Aap ke chats cloud par hain" · Logout |
| New device / cleared storage | Restore banner after sign-in | "Wapis khush-amdeed! Aap ke N chats wapis aa gaye." |
| WhatsApp in-app browser | One-time quiet banner, intent:// handoff, once flag | "Behtar experience ke liye Chrome mein kholein" |
| After Golu learns a name (intake/memory engine, already server-side) | Personalized greeting | "Assalam-o-Alaikum, Miss Ayesha — kya banana hai aaj?" |

---

## 3. Data model (additive SQLAlchemy)

```
users            id uuid pk · kind 'device'|'google' · google_sub unique? · display_name
                 email? · locale · legacy_guest_id? · created_at · last_seen_at
compose_sessions + user_id (nullable — legacy rows stay unowned)
batches          + user_id (nullable)
memory_entries   + user_id linkage (institution stays for compatibility)
documents        id · user_id · chat_id? · title · kind ('html') · html TEXT
                 meta JSON · created_at        ← the cross-device library (chatStore mirror)
```

API surface (all FastAPI, no new frontend routes):
`GET /api/auth/session` (whoami) · `GET /api/auth/google/start` · `GET /api/auth/google/callback`
· `DELETE /api/auth/session` · `GET/POST /api/documents` (server-backed library mirror)

---

## 4. Rollout (worklog #40 → #43)

| Phase | Scope | Accept criteria | Est. |
|---|---|---|---|
| **#40 Durable spine** | Neon `DATABASE_URL` envs via `deploy_vercel_v2.py`; PG validation of models/migrations; `users` + device-cookie mint + `/api/auth/session`; `user_id` columns; queue removal behind a health probe | Generate a doc → force new instance → session + chats still there; zero console errors; `tsc` clean; 3 viewports E2E | 1 session |
| **#41 Claim** | Google start/callback (redirect-only), claim-merge, header account chip, logout, restore banner | Anon → claim keeps every chat; sign-in on a second device restores the library; deny path returns cleanly; no data deleted anywhere | 1 session |
| **#42 Onboarding friction pass** | Claim strips (capped), sync chips, WebView banner, restore copy, greeting personalization lite, Roman-Urdu audit of every new string | Full E2E incl. WhatsApp WebView UA emulation; all new copy ≥60% Roman-Urdu-first (per the standing mandate) | 1 session |
| **#43 Optional later** | WhatsApp OTP login (cost-gated), storage meter, "What Golu remembers" viewer, PWA install prompt, share-to-WhatsApp deep links | — | when wanted |

Every phase ships through the standing loop: `bunx tsc --noEmit` → sandbox E2E
(1280×800 / 390×844 / 360×740) → worklog → `deploy_vercel_v2.py deploy` → production
verification (bundle marker + paint probe + screenshots).

---

## 5. Explicitly NOT building (the anti-friction anti-scope)

- A signup wall, a login page, a registration form — none will ever exist.
- Passwords, confirm-password, password strength meters, password resets.
- Email verification, email collection as a gate.
- Profile wizards, storage meters, progress bars at entry.
- Popup-based sign-in (redirect-only, for WebView survival).
- Third-party analytics; Firebase in v1 (see §7).
- Anything that interrupts a chat mid-document — the claim only ever appears at a
  "Ho gaya!" boundary or in the saved panel, never while typing or generating.

---

## 6. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Google blocks OAuth inside WhatsApp WebView (`disallowed_useragent`) | UA sniff → external-browser handoff (`intent://` / open-in-Chrome), claim deferred, never a dead end |
| Neon free tier: ~0.5 GB storage, autosuspend cold start | Documents are KB-scale text; localStorage stays the synchronous fast path, server is the durable mirror (old plan's §6 mitigation stands); pooled connection string for serverless |
| `SECRET_KEY` rotation invalidates all session cookies | Rotation is a deploy-script decision; document that it re-silently mints device accounts (chats keyed by user_id survive; orphaned legacy rows stay queryable) |
| Merge conflicts on claim (same Google, two devices) | Additive only: conflicting chat ids keep both copies (suffixed), nothing destructive, merge logged |
| Privacy: student data on a server now | Per-user scoping enforced server-side (AGENTS.md tenant-isolation law); no cross-user reads possible; no third-party SDK in the browser; forget-me = delete user cascade (later phase) |
| PG + SQLAlchemy edge SQL (SQLite-isms) | `ensure_schema_upgrades` SQL is already portable; #40 includes a PG smoke pass before any UI rides on it |

---

## 7. Why a Postgres spine instead of the 2026-11-14 Firebase plan

Honest comparison, since the Firebase plan was researched carefully and stays on record:

- **AGENTS.md itself names Postgres-for-production via `DATABASE_URL`, and `asyncpg` is
  already installed.** The spine is a config change + additive columns, not a new runtime.
- The old plan kept the SQLite pipeline tables anyway ("stay for telemetry"), so the app
  would have had **two stores and mixed durability** — the exact bug class that bounces
  users would partially survive.
- Firebase adds a browser SDK (bundle weight, init failures, popup quirks in WebViews)
  and a second mental model, while the UX payoff — anonymous→link — is reproduced 1:1 by
  device-account→Google-claim.
- Free-tier math is a wash: Neon free (no card) vs Firebase Spark free (no card); B2 is
  only needed if real file blobs ever need housing — documents are text artifacts here.
- If Firebase is still preferred after seeing this, the identity UX in this plan maps
  1:1 onto anon→`linkWithCredential` — the Layer-4 onboarding design is backend-agnostic.
  Default chosen here: **Postgres spine.**

---

## 8. Operator steps (the only human steps; ~10 minutes, once)

1. **Neon** (no card): neon.tech → new project → copy the **pooled** connection string
   → hand it over; the deploy script wires it as `DATABASE_URL` across all targets.
2. **Google Cloud Console** (required for the claim, #41): OAuth consent screen
   (External, app name "SonarDocs") → OAuth Client ID (Web application) → redirect URI
   `https://sonar-docs.vercel.app/api/auth/google/callback` → hand over Client ID +
   Secret; the deploy script sets the envs.
3. Nothing else. Every later step is code + the standing deploy loop.

---

## 9. Sources (2026-11-14 digest re-verified 2026-11-16 where cited)

- Spool, "The $300 Million Button" (UIE, 2009) — guest-first economics
- Baymard Institute checkout UX research — forced-account abandonment share
- Wroblewski, "Lazy Registration" (2007) — silent account pattern
- firebase.blog 2023 anonymous-auth best practices — anon→link semantics (pattern kept)
- Google Identity docs — One Tap, redirect flow, embedded-WebView `disallowed_useragent`
- Neon pricing — free tier, no card, pooled connections for serverless
- Local evidence: `models/compose.py`, `models/google.py`, `lib/api.ts`, `lib/chatStore.ts`,
  `config.py`, `database.py`, `deploy_vercel_v2.py`, Vercel env audit (2026-11-16)
