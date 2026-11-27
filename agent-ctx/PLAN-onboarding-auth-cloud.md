# PLAN — Personalized Onboarding, Instant Auth & Free Cloud Space for SonarDocs

> Status: PROPOSED (awaiting green light). Research-backed: every design choice below cites a
> source (official docs, peer-reviewed papers, or practitioner/industry studies). Grounded in the
> architecture audited on 2026-11-14: `chatStore.ts` local library (`sd_chats_index` / `sd_chat_<id>` /
> `sd_guest_id`), FastAPI + SQLite-on-`/tmp` on Vercel (ephemeral per instance), no end-user auth.

---

## 0. Mandate (user, verbatim intent)

1. **Personalize the onboarding UX** — what Golu shows, asks, remembers, and prefills should adapt
   to the specific teacher.
2. **Authorization + cloud space** — Firebase as the platform, plus **free LARGE cloud storage**.
3. **Research how to instantly login a user in a chatbot UX** — and other enhancements.

Non-negotiables inherited from the product spec: mobile-first, teacher-friendly (Pakistan),
Duolingo-style utility (strict non-gamified), one chat = one document, the guided flow
(category → 4 templates → one-question-at-a-time, MAX-7), Golu mascot unchanged.

---

## 1. Research Digest (what the evidence says)

### 1.1 Identity: do NOT ask for it until the value moment

| Source | Finding | Design implication |
|---|---|---|
| **Lazy Registration** pattern (ui-patterns.com; guptadeepak.com, 2023) | Defer sign-up until the task needs it. Rule of thumb: *registration must never take longer than the task the user is trying to complete*. | SonarDocs keeps its **zero-gate first message**. No login screen ever blocks the first document. |
| **"Last Responsible Moment"** (lean principle, Lean Software Engineering 2006) | Deferring irreversible decisions reduces risk under uncertainty. | Identity is deferred to the **save/sync moment**, not the entry moment. |
| **Firebase blog — "Best Practices for Anonymous Authentication"** (firebase.blog, Jul 2023) + **official docs** (firebase.google.com/docs/auth/web/anonymous-auth) | Sign in **anonymously**, then **`linkWithCredential`** to upgrade: *the UID is preserved, data survives, the user never re-onboards*. | THE canonical instant-login mechanic for chat apps. Guest session and signed-in session are the **same account**, upgraded in place. |
| **Google One Tap** (developers.google.com/identity/gsi; Stytch 2021; LogTo 2024) | Passwordless, one-tap Google sign-up/sign-in; documented to materially improve auth conversion vs. forms. | Primary upgrade method on web. Free (covered by Auth free tier). |
| **Firebase Auth pricing (2025–26)** (firebase.google.com/pricing; docs/auth/limits; r/Firebase) | Anonymous + email + social: **free up to 50k MAU**. **Phone/SMS: requires Blaze, billed per SMS — "phone sign-in is never free"**; hard cap 3,000 SMS/day. | Google-first + email-link fallback = 100% free identity. Phone OTP is explicitly **deferred** (cost model in §7). |

### 1.2 Chatbot onboarding & personalization

| Source | Finding | Design implication |
|---|---|---|
| **Shumanov & Mende (2021)**, *Making conversations with chatbots more personalized* (cited 580+) | Matching the agent's **personality to the user** increases engagement and satisfaction. | Golu adapts **tone + language** (Urdu-warm vs English-professional) from the user profile. |
| **HumAIne-chatbot (arXiv:2509.04303, 2025)** | Real-time **user profiling framework** → personalized responses without extra questions. | Build a lightweight **user model from observed behavior** (categories used, classes taught, language mix) — never interrogate for what behavior already shows. |
| **Personalization & context-awareness in service chatbots (2026, ResearchGate)** | Context awareness improves CX measurably. | Prefill school/class/subject context into every generation. |
| **Duolingo onboarding teardowns** (GoodUX/Appcues; Kate Syuma's Onboarding Playbook) | Personalize **before** the account exists; "placement test" = first interaction; the product speaks back *in the user's own terms*. | First chat = placement. Home category chips reorder by the teacher's actual history; Golu greets by name once known. |
| **One-question-at-a-time forms** (Fillout 2023; PlatoForms 2025; formsuite 2026) | Conversational forms: up to **+40–80% completion**; degrade only past **12–14 questions**. | Validates the shipped MAX-7 modal. Personalization must **ride the existing modal** (prefills + "remember this?" chips), not add new walls. |
| **Trust in chatbots (Capturly UX)** | Trust grows with transparency and user control. | "What Golu remembers" viewer + one-tap forget. |

### 1.3 Free cloud space (2026 numbers, verified)

| Service | Free allowance | Card needed? | Egress | Verdict |
|---|---|---|---|---|
| **Firebase Auth (Spark)** | 50k MAU (anon/email/social) | **No** | — | Core identity. |
| **Firestore (Spark)** | **1 GiB stored**, 50k reads/day, 20k writes/day, one DB | **No** | — | Profiles + chats + doc metadata. |
| **Firebase Storage** | 5 GB free… **but new buckets require Blaze (card) since Oct 30 2024** (official policy change; r/Firebase) | **Yes (Blaze)** | — | Only if billing is attached anyway. |
| **Backblaze B2** | **10 GB**, 1M writes? (writes free tier generous), egress **free up to 3× stored data** | **No** ("you don't need to give us a credit card" — backblaze.com/blog + B2 signup page) | Free ≤3× stored | **File layer of choice.** S3-compatible API. |
| **Cloudflare R2** | 10 GB, 1M writes/mo, 10M reads/mo, **zero egress always** | **Card required to activate** (community-confirmed; official page claims otherwise — treat as card-required) | Free | Strong #2 if a card ever goes on file. |
| **Supabase / others** | 1 GB storage, 500 MB DB | No | — | Smaller; no advantage. |

**Decision (recommended): Firebase (Auth + Firestore, no card) + Backblaze B2 (files, no card).**
Everything stays free and card-free; B2 and Firebase Storage both speak S3, so a thin
`StoragePort` interface makes the swap a one-env-var change later (R2/S3/GCS/AWS all S3-family).

---

## 2. Target Architecture

```
┌───────────────────────────── Teacher's phone (Next.js PWA-ish) ─────────────────────────────┐
│  chatStore.ts (localStorage)  =  FAST PATH (unchanged UX, offline, instant)                  │
│  Firebase JS SDK              =  identity (anonymous → linked) + Firestore mirror (async)    │
└──────────────┬──────────────────────────────────────────────────────────────────────────────┘
               │ HTTPS (ID token on every /api call)
┌──────────────▼──────────────────── Vercel: Next.js + FastAPI function ───────────────────────┐
│  verify_firebase_token dependency (Admin SDK, free)                                          │
│  StoragePort  ──►  B2 S3 API: PDF/PNG objects, server-side write, 1h presigned GETs          │
│  Firestore (Admin) ──► users/{uid}/chats, documents, memory  (durable, kills the /tmp 404s)  │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

**What this fixes that already hurts (worklog P2):** server-side session rotation currently 404s
PDFs because chat + PDF state live in `/tmp` SQLite on per-instance serverless containers. With
Firestore (metadata/messages) + B2 (files, presigned URLs), **chat history and documents survive
instance swaps and phone changes**. The Neon-Postgres P2 idea is superseded.

### 2.1 Data model (Firestore)

```
users/{uid}                         # profile / Golu's memory of the teacher
  displayName, role, school, subjects[], classes[],
  language ("ur"|"roman"|"en"), tonePref, modelPrefs,
  plan: "free", storageUsedBytes, createdAt, lastSeenAt
users/{uid}/chats/{chatId}          # roster mirror of sd_chats_index
  title, updatedAt, docIds[], lastCategory
users/{uid}/chats/{chatId}/messages/{seq}
  role, text, meta (chips, onboarding payload), clientSeq   # full transcript mirror
users/{uid}/documents/{docId}
  title, category, templateId, version, madeAt,
  storageKey (B2 object key), sizeBytes, kind ("pdf"|"png")
users/{uid}/memory/{key}            # user-level memory (see §3.2)
  value, source ("observed"|"confirmed"), confidence, updatedAt
```

### 2.2 Security rules (sketch)

```
match /users/{uid}/{document=**} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
```
Artifacts in B2 are **server-written only** (master key server-side); clients read via
short-lived presigned URLs. No per-user file ACL needed at B2 level.

### 2.3 Backend changes (FastAPI)

- `dependencies/auth.py`: `verify_firebase_token` (Admin SDK `verify_id_token`) → `uid` on every
  route that touches user data. Unauthenticated/guest calls still work (anonymous uid is a token too).
- `services/storage_port.py`: `put_object(key, bytes, content_type)` / `presign_get(key, ttl)`;
  B2 implementation first; Firebase Storage / R2 implementations behind the same port.
- Config: `B2_KEY_ID`, `B2_APP_KEY`, `B2_BUCKET`, `FIREBASE_*` env vars — all free-tier, no card.
- The existing SQLite extraction-pipeline tables stay for pipeline telemetry; **chat/document
  durability moves to Firestore**.

### 2.4 Frontend changes (Next.js)

- `lib/identity.ts`: Firebase init, anonymous sign-in on first visit (silent), `getUid()`,
  `upgradeWithGoogle()` (One Tap / `linkWithPopup` — **same uid preserved**), email-link fallback.
- `chatStore.ts` stays the source of truth for the UI; a `mirror.ts` syncs to Firestore
  (roster upsert + new messages append + doc metadata) with a sync badge state machine
  (`idle → syncing → synced | offline`).
- First-login backfill: on successful upgrade, bulk-push the localStorage library to Firestore +
  B2 ("Syncing your 8 chats… done — safe on all your phones").

---

## 3. The Instant-Login UX (the core ask)

### 3.0 T0 — First message: nothing changes

No auth UI, no modal, no wall. On first visit the app silently mints an **anonymous Firebase
session** (uid cached into `sd_guest_id` for backward compatibility). The teacher is, functionally,
"logged in" from second zero — they just don't know or care. (Lazy Registration + anonymous-auth
pattern, §1.1.)

### 3.1 The three upgrade moments (auth at the value peak, never at the gate)

| # | Moment | Copy (draft, Golu voice) |
|---|---|---|
| 1 | **First document lands** — right under the DocumentCard, dismissible chip | "Keep this paper safe forever — sign in with Google, 1 tap. Nothing moves, nothing is asked twice." |
| 2 | **My Saved Documents** — header of the library sheet | "Backed up? Google, 1 tap — your library follows your phone." + free-space meter ("2.1 MB of your free 10 GB used") |
| 3 | **Drawer profile chip** (always visible once a doc exists) | "Golu remembers: Miss Ayesha · Class 7 · Urdu papers" → tap = profile sheet (edit memory / sign in / sign out) |

Upgrade flow: **Google One Tap** (or Google button on suppressed-WebView) →
`linkWithCredential` → same uid → background backfill → confirmation flash (Highlight & Pop
emerald) "Signed in — 3 chats and 2 papers are now on the cloud."

**Method ladder (Pakistan-first):**
1. **Google One Tap** — free, instant, dominant on Android PK. Primary.
2. **Email magic link** — free, one field, for the no-Google minority. Fallback.
3. **Phone OTP** — *paid per SMS on Firebase (Blaze) and capped at 3,000/day* → deferred to P4,
   opt-in decision, cost shown in §7.

### 3.2 Personalized onboarding (what Golu shows & remembers)

> **REVISION (2026-11-14, user mandate):** the standalone user-model service
> route below is DEAD — "why is gemini 3.5 flash lite not capable of doing it
> and extracting information? this really sucks." The model IS the profiler:
> Gemini (Flash-Lite on plain talk) extracts details NATIVELY in the
> conversation, and the `save_intake` tool is no longer a 9-field cage — a
> free-form `details` channel takes every fact (names, reasons, dates,
> recipients, designations, anything). `smart_route_chat_model` picks the
> brain per message (Flash-Lite no-sources / Flash Urdu+English with sources
> / Flash 3.6 for Sindhi, images, OCR). No separate profiling service, no
> extra questions. (2026-11-15 revision: a failed call is not a dead end —
> THE VISIBLE RETRY announces every odd status code in-chat + outside the
> website and retries, bounded; hard truths fail fast. See worklog #25.)
> What survives from this section: the one-tap confirm chip (point 1), the
> profile-driven surfaces (point 5) and the "What Golu remembers" viewer
> (point 6) — now fed by the model's own intake stream, not a side service.

**Progressive profiling woven into the EXISTING flow** — zero new walls:

1. **Ride the guided modal.** When the Application template asks "Student Name", Golu offers
   one-tap prefilled chips from memory ("Ahmed Khan?"). After landing, a single quiet chip:
   "Remember Ahmed Khan is your student? ✓ / ✕" — writes `users/{uid}/memory/…` with
   `source="confirmed"` (observed defaults get `confidence < 1` until confirmed).
2. **Placement = first chat** (Duolingo pattern). The first category picked seeds the user model:
   home chips reorder (their category first, "Recommended" logic extended with history), template
   defaults preselect their variant (Formal vs Casual), paper defaults inherit their class level.
3. **Personality congruence** (Shumanov & Mende). Profile language drives Golu's voice per
   message: Urdu → warmer, Roman-Urdu hybrid, English → professional. The bilingual greeting
   system already ships; it becomes profile-driven instead of heuristic.
4. ~~**Real-time profiling** (HumAIne-style, lightweight): a server-side user-model updater derives~~
   ~~favoriteCategory, meanClassLevel, languageMix, activeSchool from history — no questions asked.~~
   **SUPERSEDED by native extraction (see the revision note above)**: the chat brain itself
   derives and stores these as it talks — `save_intake(details=[...])` + the deterministic
   category extractor. Powers smart chips: "Make another for Class 7?" / "Same school — Agha Khan Boys?"
5. **Personalized surfaces** (concrete UI deltas):
   - Greeting: "Assalam-o-Alaikum, Miss Ayesha — kya banana hai aaj?" (once name known)
   - Composer placeholder personalization ("Kya banana hai, " + short name)
   - My Saved Documents auto-grouped by category with counts
   - "Continue where you left off" card on home (last chat, one tap to reopen)
6. **Trust & control** (Capturly): "What Golu remembers" sheet — every memory with source badge
   (observed vs confirmed), one-tap forget, full reset. Memory is **opt-out** (on by default,
   visible, erasable) — the Duolingo personalization tradeoff with a teacher-appropriate guardrail.

### 3.3 Cloud-space UX (teacher-legible)

- Storage meter in the library sheet: "3.1 MB of your free 10 GB — about 2,000 more papers."
- Eviction notice upgrade: when localStorage evicts (best-effort today), the cloud copy remains;
  drawer badge "3 older chats moved to your cloud — tap to view".
- Cross-device: sign in on a new phone → library restores ("Found your 12 chats and 5 papers").

---

## 4. Free-Tier Math (why "free and large" holds)

Per-teacher/month (active): ~30 documents (PDF ~150 KB) + ~10 picture exports (~1 MB PNG)
+ transcript mirror ≈ **15–20 MB** B2, ≈ **0.4 MB** Firestore, ≈ **2k writes / 15k reads**
Firestore ops.

| Resource | Free | Supports |
|---|---|---|
| B2 10 GB | ≈ 500–650 teacher-months | Years at current traffic |
| Firestore 1 GiB | ≈ 2,500+ teachers' transcripts | Years |
| Firestore 50k reads/day | ≈ 3k+ daily-active teachers at read-heavy sync | Headroom |
| Auth 50k MAU | ≈ whole current funnel | Headroom |

Breach path (much later): B2 **$6/TB-month** (cheapest object storage on the market), Firestore
Blaze ~$0.06/100k reads. Guardrails: per-uid storage cap in rules/claims, presigned-URL cache
headers (documents are re-downloaded rarely), client-side dedup of PNG exports.

---

## 5. Rollout Plan (phases, acceptance criteria)

| Phase | Scope | Accept criteria | Est. |
|---|---|---|---|
| **P0 — Identity spine** | Firebase project (anon+Google+email-link), `verify_firebase_token` dep, Firestore schema+rules, `StoragePort`+B2 impl, PDF/PNG upload on generation with presigned view/download | Fresh install → anonymous uid minted silently; generated doc opens from B2 presigned URL; **instance-swap 404 dead** | 2–3 d |
| **P1 — Instant login UX** | Upgrade moments 1–3, One Tap + email-link, linkWithCredential (uid preserved), first-login backfill + sync badge, profile chip in drawer | Sign-in keeps ALL local chats/docs; backfill completes <10s for 20 chats; zero interruptions to existing flow | 2 d |
| **P2 — Personalization** | user-memory service (server+client), prefill chips in guided modal, profile-driven greeting/language, category reordering + template defaults from user model, "continue where you left off" | Second-session teacher sees ≥3 personalized touches (prefill, greeting, reordered chips) without any new question walls | 2–3 d |
| **P3 — Cloud-space UX + trust** | Storage meter, eviction-to-cloud badge, "What Golu remembers" viewer + forget/reset, restore-on-new-device | Forget deletes Firestore + B2 objects; restore on clean device <15s | 1–2 d |
| **P4 — Optional/later** | Phone OTP (paid, opt-in), WhatsApp-handoff (share a "session link" into WhatsApp), paid-tier cost dashboards | — | when needed |

Deployment note: Firebase web config via `NEXT_PUBLIC_*` envs; server keys via Vercel envs using
the established `deploy_vercel_v2.py` path (git-triggered deploys remain BLOCKED server-side).

---

## 6. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| One Tap suppressed in Android WebView / in-app browsers | Auto-fallback to the plain Google button, then email-link; never a dead end |
| Firestore PK latency (us-central) | localStorage remains the synchronous fast path; mirror is async — UX unaffected |
| Card-wall surprises | B2 chosen precisely for **no card**; Firebase Spark needs none; R2/Firebase Storage documented as card-required alternatives |
| B2 egress >3× stored (paid beyond) | Cache-Control on presigned responses; picture exports deduped client-side; documents re-downloaded rarely |
| Privacy (student names in documents) | Per-uid rules; artifacts server-only; forget-me purges Firestore docs + B2 objects; no cross-user reads possible |
| Vendor lock | S3-family API + `StoragePort`; Auth is the stickiest piece but anonymous uid → export path documented |
| localStorage eviction before first sync | Sync triggers on doc-landing (not just login); urgent-badge if unsynced count > 3 |
| Existing `/tmp` pipeline tables | Stay for telemetry; chat/doc durability moves to Firestore (this plan, not Neon) |

---

## 7. Cost note on phone OTP (for the record)

Firebase Phone Auth: Blaze-only, per-SMS, hard cap 3,000 SMS/day. Pakistan SMS ≈
$0.02–0.09/message depending on route/season. At 1,000 logins/month ≈ $20–90/mo — the ONLY
materially-paid item in this plan, hence deferred (P4, opt-in) behind the free Google/email ladder.

---

## 8. Open decisions (non-blocking; recommendations marked)

1. **File store**: **Backblaze B2 (recommended — 10 GB, no card)** vs Firebase Storage (5 GB, needs
   Blaze card) vs Cloudflare R2 (10 GB, zero egress, card). All behind `StoragePort`.
2. **Memory default**: **opt-out with visible viewer (recommended)** vs ask-first per memory.
3. **v1 sign-in set**: **Google + email-link (recommended)** vs adding paid phone OTP now.

---

## 9. Sources (researched 2026-11-14)

- firebase.google.com/docs/auth/web/anonymous-auth — anonymous upgrade semantics
- firebase.blog/posts/2023/07/best-practices-for-anonymous-authentication — the upgrade pattern
- firebase.google.com/pricing + docs/auth/limits — 50k MAU free; phone never free; 3,000 SMS/day cap
- firebase.google.com/docs/firestore/quotas — 1 GiB / 50k reads / 20k writes free
- r/Firebase "Firebase Storage no longer accessible under Spark" — Oct 2024 bucket policy
- backblaze.com/blog/free-isnt-always-free-a-guide-to-free-cloud-tiers + B2 signup — 10 GB, no card
- cloudflare.com/products/r2 + community.cloudflare.com threads — 10 GB/zero egress, card to activate
- guptadeepak.com/effortless-sign-up-with-lazy-registration; ui-patterns.com/patterns/LazyRegistration
- developers.google.com/identity/gsi/web/guides/display-google-one-tap; stytch.com/blog (One Tap conversion)
- Shumanov & Mende (2021), *Making conversations with chatbots more personalized* (580+ cites)
- arXiv:2509.04303 HumAIne-chatbot (2025) — real-time user profiling
- GoodUX/Appcues Duolingo onboarding teardown; Kate Syuma Onboarding Playbook
- fillout.com/blog/one-question-at-a-time-form; platoforms.com (conversational form completion)
- capturly.com/blog/how-to-design-less-annoying-bots (chatbot trust)
