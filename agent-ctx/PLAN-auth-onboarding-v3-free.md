# PLAN v3 — Auth + Onboarding, free-first and logics-first

> Status: PROPOSED (plan-only turn — nothing executed). Written 2026-11-16 after worklog #39.
> Supersedes `PLAN-auth-onboarding-friction.md` (v2, Postgres spine — kept on record as the
> documented fallback) and builds on the research of `PLAN-onboarding-auth-cloud.md`
> (2026-11-14). Mandate, user verbatim: "replan to be better free suited and better logics".
>
> One-line goal, unchanged: **a teacher never hits a wall, never loses a document, and never
> has to "set up an account" — the account happens silently, and one tap of Google makes it
> permanent.** What changes in v3 is HOW: less server, more free, simpler logic.

---

## 0. The three logic upgrades over v2

### Upgrade 1 — The server stops pretending to be a database (the 404-killer)

Audit finding: the frontend ALREADY owns the complete chat record — transcript, paper JSON,
document HTML, intake checklist, language, mode (`lib/chatStore.ts`, `LocalChatRecord`).
The server's `compose_sessions` row is a redundant shadow copy in `/tmp` SQLite whose only
observable behavior is **dying on instance swap and 404-ing the teacher mid-chat**
(`GONE_DETAIL` in `api/compose.py` — an apology message we wrote because the logic was wrong).

Better logic: **the client heals the server.** One new endpoint
(`POST /api/compose/restore`) adopts the client's full record after any 404; the client
silently replays it. The apology message becomes unreachable code. No Postgres, no Neon,
no migration — the entire "ephemeral storage" bug class dies with ~one endpoint and a
client fallback. The server stays a **stateless brain** (Gemini reasoning), which is what
a serverless function actually wants to be.

### Upgrade 2 — Firebase Spark does identity + durability, free and card-free

The user's original platform wish (2026-11-14: "Firebase as the platform, plus free LARGE
cloud storage") was right. v2 traded it for Postgres on engineering grounds; the replan
restores it, because at the current scale it is strictly more free-suited:

| Resource | Free allowance (Spark, no card) | Supports |
|---|---|---|
| Firebase Auth | 50k MAU — anonymous **and** Google sign-in free | The whole funnel, years |
| Firestore | 1 GiB stored + 50k reads/day + 20k writes/day | Library mirror + documents + memory, years |
| App Check (#43) | Free (reCAPTCHA v3, invisible) | Soft anti-abuse shield over the Gemini spend |
| Region | **asia-south1 (Mumbai)** — lowest Pakistan latency | Snappy sync |

No Postgres account, no Google Cloud Console OAuth setup — **Firebase auto-provisions the
Google sign-in client.** The v2 Neon plan stays written down as the fallback if these caps
ever bite (see §8).

### Upgrade 3 — Local-first sync: the phone stays fast, the cloud follows

localStorage stays the synchronous fast path (zero UX change, works offline on flaky PK
networks). A background sync engine mirrors to Firestore asynchronously. Firestore reads
are engineered DOWN: the sidebar roster is **one single document** (capped 60-row array)
so a full restore costs 1 read, and chat records are pulled lazily when reopened. The
client-only mirror also means **the FastAPI backend needs zero durability changes** —
the only backend addition is the restore endpoint.

---

## 1. The architecture

```
Phone (Next.js)                          Vercel function (FastAPI)
┌─────────────────────────────┐          ┌──────────────────────────────┐
│ chatStore (localStorage)     │          │ stateless Gemini brain        │
│  = fast path, offline-first  │  REST    │  /api/compose (per-turn)      │
│ identity.ts (Firebase Auth)  │ ──────►  │  /api/compose/restore (NEW)   │
│  anon from second zero       │          │  batches/OCR: honest 404      │
│ sync.ts (Firestore mirror)   │          │  story kept (secondary flow)  │
│  async, roster-in-one-doc    │          └──────────────────────────────┘
└──────────────┬──────────────┘
               ▼ Firestore (asia-south1, uid-scoped rules)
        users/{uid}/roster/main · users/{uid}/chats/{id}
        users/{uid}/documents/{id} · users/{uid}/memory/{key}
```

- **Identity:** anonymous sign-in on first visit (silent, cached in IndexedDB).
  The uid upgrades via `linkWithCredential`/redirect Google sign-in — **same uid**, so
  nothing re-onboards and every chat made before claiming survives the claim.
- **Durability:** documents are TEXT artifacts (tens of KB) — they fit Firestore's 1 MiB
  doc limit, so **no object storage exists in this plan at all** (not even B2). PDFs stay
  client-generated (jspdf already ships); version history and files are the only things
  that can outlive the server instance (honest edge, §7).
- **Abuse shield:** optional App Check verification in FastAPI using `google-auth` —
  **already in requirements.txt**, zero new Python dependencies.

Firestore rules (the whole security model):

```
match /users/{uid}/{document=**} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
```

---

## 2. The identity & claim UX (copy unchanged from v2 — Roman-Urdu-first)

| Moment | What appears | Copy |
|---|---|---|
| Visit #1 | Nothing. Anonymous uid minted silently (lazy-loaded SDK, after first paint — **zero TTI cost**) | — |
| During generation | Nothing. No auth anywhere near the chat | — |
| First "Ho gaya!" | Dismissible claim strip, once-ever flag, max 3 offers | "Ho gaya! Ye document cloud par mehfooz hai. **Google se 1 tap login** — naya mobile aaye to bhi sab chats milenge." · [Google se login] [Abhi nahi] |
| Saved panel header | Honest sync chip | "Cloud par mehfooz" / "Sirf is phone par" / "Sync rukka hua — dobara koshish" |
| Header | Tiny account chip → sheet (chats count, logout) | "Aap ke chats cloud par hain" · Logout |
| New phone / cleared storage | Restore banner after sign-in | "Wapis khush-amdeed! Aap ke N chats wapis aa gaye." |
| WhatsApp in-app browser | One-time banner, Chrome handoff, claim deferred | "Behtar experience ke liye Chrome mein kholein" |
| Golu knows a name | Personalized greeting | "Assalam-o-Alaikum, Miss Ayesha — kya banana hai aaj?" |

Method ladder: **Google redirect sign-in** (redirect-only; popup only on desktop where
it survives). Embedded WebViews are caught (Firebase throws
`operation-not-supported-in-this-environment`) → Chrome handoff + claim deferred —
never a dead end. Phone/WhatsApp OTP stays deferred: **paid per message** ($0.02–0.09/SMS,
3,000/day cap on Firebase) — the only materially-paid auth item, excluded from v1.

---

## 3. Rollout (worklog #40 → #43)

| Phase | Scope | Accept criteria | Est. | Operator homework |
|---|---|---|---|---|
| **#40 The 404-killer** | `POST /api/compose/restore` (adopt full client record: messages, paper, document, intake, mode, language, title); client auto-heal on the GONE 404 (silent replay, one honest chip only if files/versions were lost: "Purani files is instance par nahi rahin — dobara attach karein"); compose calls stop needing warm-instance affinity | Force a redeploy mid-chat → chat continues with zero user-visible error; `tsc` clean; 3-viewports E2E; the apology message unreachable | 1 session | **NONE** |
| **#41 Firebase spine** | Firebase project config via envs; `identity.ts` (lazy SDK, silent anon, persistence); `sync.ts` (roster-single-doc mirror, lazy chat pulls, claim backfill); documents + memory mirrors; restore-on-login banner | Two-device test: claim on phone A, sign in on phone B → library appears; airplane-mode chat works locally and syncs on reconnect | 1 session | Firebase project (5 min, §6) |
| **#42 The claim UX** | Google redirect sign-in + WebView handoff; claim strips (capped); sync chips; account chip; greeting personalization via memory mirror; Roman-Urdu audit of every new string | Full E2E incl. WhatsApp-WebView UA emulation; deny path returns cleanly; no data deleted anywhere | 1 session | — |
| **#43 Later / optional** | App Check shield; WhatsApp OTP (cost-gated); storage meter; "What Golu remembers" viewer; Google Docs export revival (token in Firestore); PWA install prompt | — | when wanted | — |

Every phase ships through the standing loop: `bunx tsc --noEmit` → sandbox E2E
(1280×800 / 390×844 / 360×740) → worklog → `deploy_vercel_v2.py deploy` → production
verification (bundle marker + paint probe + screenshots).

---

## 4. Explicitly NOT building (the anti-friction anti-scope)

- A signup wall, a login page, a registration form — none will ever exist.
- Passwords, email verification, profile wizards, storage meters at entry.
- Popup-first sign-in (redirect-only, for WebView survival).
- Any object storage service (documents are text; PDFs are client-generated).
- Anything that interrupts a chat mid-document — claim offers ride "Ho gaya!" boundaries
  only. Nothing persists (the self-clearing law of #37/#38 holds for every new chip).
- Phone OTP in v1 (paid per SMS — deferred with cost note).

---

## 5. Data model (Firestore, complete)

```
users/{uid}                      displayName · email? · photoURL? · locale · legacyGuestId?
                                 plan:"free" · createdAt · lastSeenAt
users/{uid}/roster/main          ONE doc: capped 60-row roster array (1-read restore)
users/{uid}/chats/{chatId}       full record mirror — same shape/trim rules as chatStore
                                 (old photos dropped, newest turns keep data URLs)
users/{uid}/documents/{docId}    title · kind:"html" · html · meta · madeAt
users/{uid}/memory/{key}         value · source:"observed"|"confirmed" · confidence · updatedAt
```

Conflict law: **additive only, newest-wins per id, suffix-copies on collision, never
delete on sync.** The "forget me" cascade is a later, explicit phase.

---

## 6. Operator steps (ONE, ~5 minutes, once — needed only at #41)

1. console.firebase.google.com → **Add project** (name: SonarDocs) — no card anywhere.
2. Build → **Authentication** → Sign-in method → enable **Anonymous** and **Google**.
3. Build → **Firestore Database** → Create → **asia-south1** → start in production mode.
4. Paste the web-app config (`apiKey`, `authDomain`, `projectId`, …) — I wire the rest
   (envs through the deploy script, rules, index-free schema).

That is the entire human cost. #40 ships with zero homework.

---

## 7. Risks & honest trade-offs

| Risk | Mitigation / acceptance |
|---|---|
| Google blocks OAuth inside embedded WebViews | UA/error catch → Chrome handoff banner, claim deferred — never a dead end |
| Firestore 50k reads/day free cap | Roster-in-one-doc + lazy chat pulls ≈ 50–100 reads per active teacher-day → ~500+ DAU headroom; if it ever bites, the v2 Neon plan is the written fallback |
| Firebase SDK bundle weight | Lazy `import()` after first paint; identity is never on the critical path — TTI unchanged |
| Anonymous uid lives in IndexedDB; cleared storage = new anon uid | Same semantics as today's `sd_guest_id`; the claim is precisely the cure — claimed users restore from Firestore |
| Restore endpoint cannot resurrect instance-bound extras (agent-created PDF files, paper version history beyond what the client holds) | Honest chip on heal: re-attach files; latest artifact carries forward. Disclosed, rare, non-blocking |
| Batches/OCR pipeline stays ephemeral (uploads + telemetry) | Deliberate: secondary flow, honest retry story already shipped; candidate for Firestore/B2 in #43+ |
| Privacy: student data mirrored to Firebase | uid-scoped rules (no cross-user reads possible), no third-party analytics, region asia-south1; delete-me cascade later |
| SECRET/env hygiene | Firebase web config is public-by-design (client SDK); no service-account key ever ships to the browser |

---

## 8. Fallback path (written down, not built)

If Firebase caps ever bite (reads/day, storage), the v2 Postgres-spine plan
(`PLAN-auth-onboarding-friction.md`) is the pre-researched fallback: Neon via
`DATABASE_URL` (asyncpg already installed), server-side sessions. The client-facing UX of
both plans is identical, so the swap is invisible to teachers.

---

## 9. Sources (carried from the 2026-11-14 digest; re-verified 2026-11-16 where re-cited)

- Spool, "The $300 Million Button" (2009); Baymard checkout research — guest-first economics
- Wroblewski, "Lazy Registration" (2007) — silent account pattern
- firebase.blog 2023 anonymous-auth best practices — anon→link preserves the uid
- firebase.google.com/pricing + docs/firestore/quotas — Spark free numbers cited in §0.2
- Google Identity docs — redirect flow, embedded-WebView `disallowed_useragent`
- Local evidence: `lib/chatStore.ts` (client already owns the record), `api/compose.py`
  (`GONE_DETAIL`), `api.ts` (single-flight queue), Vercel env audit 2026-11-16
