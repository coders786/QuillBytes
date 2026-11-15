# MASTER PLAN — Worklog #38 candidate
## "The Guided Download" — icons, Roman Urdu guiders, Golu presence, mobile polish
### Status: PLANNED — awaiting user "execute" command. NO code written yet.

---

## 0. ROOT-CAUSE FINDINGS (from code recon, commit 8322ad6)

### 0.1 Why Golu "disappears" (three stacked causes)
1. **THE 24PX SPECK (dominant).** His permanent home is the reserved seat
   `page.tsx:2492` = `<span ref={goluSeatRef} className="w-6 h-6">` — 24x24px.
   GoluCel lands at scale `seat.width / REST_SIZE(108)` = 0.222, so after the
   mic-leash rework (v6, commit 1384a93) he spends his life as a ~24px dot in
   the header. The mic-leash means he returns there after EVERY session end
   and lives there on load. Users read this as "Golu is disappearing."
   - WCAG 2.5.8 AA floor is 24x24 — his wake button sits exactly ON the floor
     and far below the 44-48px mobile standard.
2. **Overlay cover.** Golu root is z-30 inside the composer footer; the mobile
   doc slide-over is z-[55], the drawer z-40, PaperSheet z-[65]. Any of those
   open = he is covered. (Expected for modals — but combined with #1 he is
   "gone" far too often.)
3. **No viewport guard on flights.** `goToSeat()`/re-seat (`onRe`) fly him to
   whatever `goluSeatRef` measures — if the header seat is ever scrolled or
   pushed out of the visual viewport (keyboard, small devices), he flies
   off-screen and stays there. Missing guard: never fly to an off-screen target.

### 0.2 Download surface inventory (what exists today)
| Surface | File | Icons today | Problems |
|---|---|---|---|
| Doc card hero | DocumentCard.tsx | lucide MessageCircle | Generic icon, English-only label |
| Doc card row | DocumentCard.tsx | Eye, ImageDown, FileDown | Icon-only meaning, ambiguous |
| PaperSheet bar | PaperSheet.tsx | Download, Share2, Printer | Generic lucide, English-only |
| A4 toolbar | A4Preview.tsx:410 | **Printer icon on a button titled "Download as PDF"** | Icon/action mismatch (a real logical error) |
| file_ready chip | ToolEventChips.tsx | Download, Printer, Share2 | Generic |
| Delivery lib | lib/delivery.ts | — | Solid: canShare({files}) -> share sheet, fallback download + wa.me |

Backend truth: **PDF + JPG(pages) + print + share exist; NO DOCX** (no python-docx/
pandoc in backend). "Better download options" must be built on real capability.

### 0.3 Guidance engine exists
`src/lib/guidance.ts` = Highlight & Pop: scroll-into-view, 250ms pop
(0.96 -> 1.0 -> 1.03), 500ms status flash, self-dismissing pill badge.
DocumentCard already calls it on arrival ("Share it on WhatsApp", 3.2s badge,
5.2s soft glow). This is the right chassis — the plan EXTENDS it (idle engine +
first-run contextual hints + Roman Urdu), it does NOT replace it.

---

## 1. RESEARCH EVIDENCE (web searches, 16 queries, 2 deep page reads)

| # | Finding | Source |
|---|---|---|
| R1 | "Due to the absence of a standard usage for most icons, **text labels are necessary** to communicate meaning and reduce ambiguity" | NN/g Icon Usability (nngroup.com/articles/icon-usability) |
| R2 | **Tours and coach marks mostly FAIL**: "Feature tours and coach-mark walkthroughs get dismissed within seconds"; "Tutorials interrupt users, don't necessarily improve task performance, and are quickly forgotten. **Contextual help signals** avoid this" | NN/g Onboarding Tutorials vs. Contextual Help (2023); "Do Onboarding Tours and Coach Marks Work? The Evidence" (2026) |
| R3 | Instructional overlays must be built for **scannability** — "users tend to dismiss them quickly and do not read thoroughly" | NN/g Instructional Overlays and Coach Marks for Mobile Apps |
| R4 | WhatsApp IS the delivery channel in Pakistan: "90% of smartphone users in Pakistan access WhatsApp"; "Most schools in Pakistan send notes, worksheets and past papers home the same way: a teacher posts them in a class **WhatsApp group**" | Teach at the Right Level Pakistan (2022); ERIC EJ1363787 (Afzal 2022) |
| R5 | Low-literacy UI guidelines: minimize text, **pair icons with labels**, simple consistent layout, avoid jargon, big targets | SAGE Open 2023 (Islam et al., "Designing UIs for Illiterate and Semi-Literate Users", 45+ citations); "Actionable UI Design Guidelines for Smartphone [low-literate users]" |
| R6 | Web Share API Level 2: check `navigator.canShare({files})`, share the REAL file, fall back to download | MDN Web Share API; web.dev "How to share files" |
| R7 | Animate ONLY `transform` and `opacity` — "operate directly on a layer... the safest values to animate across all devices" | web.dev animations-guide; motion.dev/performance |
| R8 | Respect `prefers-reduced-motion` (vestibular safety, WCAG 2.3.3) | W3C Understanding SC 2.3.3 |
| R9 | Target sizes: WCAG 2.5.8 AA = 24x24 minimum; AAA + platform best practice = 44x44 / 48dp | W3C Understanding SC 2.5.8 / 2.5.5 |
| R10 | Re-engagement nudges for inactivity are an established pattern (idle-window triggers) | PMC 2026 digital self-control nudge study; in-app nudge pattern catalogs |

**The headline research verdict:** the user asked for "first time use guiders" —
the evidence (R2/R3) says build **contextual just-in-time highlights**, NOT a
blocking coach-mark tour. The plan follows the evidence: short Roman Urdu
one-liners, attached to the moment of need, self-dismissing, frequency-capped.

---

## 2. THE PLAN — 5 workstreams

### WS-A — GOLO PRESENCE (kill the disappearing) [highest emotional stakes]
Files: `page.tsx` (seat span), `GoluCel.tsx`
1. Seat becomes a REAL presence: mobile `w-12 h-12` (48px), `sm:w-14 h-14`
   (56px). Reserved-seat contract kept (title never shifts). Golu lands at
   scale ~0.44-0.52 = clearly visible everywhere.
2. **Presence breath**: while parked, transform scale 1.00 -> 1.035, 3.4s
   ease-in-out infinite, compositor-only, disabled under
   prefers-reduced-motion. He reads as alive, never as gone.
3. **Viewport guard**: new `seatOnScreen()` check inside `goToSeat` + `onRe` —
   only fly when the seat rect is >=80% inside the viewport; otherwise he
   stays where he is (visible). Fixes the off-screen flight permanently.
4. Wake target = whole Golu = 48px+ (WCAG 2.5.8 AA+ and 44px platform norm).
5. First-time perch whisper (once ever, localStorage `sd.golu.hint.v1`):
   4s pill under the perch — "Golu tap karein — bol kar kaam karwayen".
6. Keep mic-leash semantics untouched (mandate #36 still stands).

### WS-B — THE DOWNLOAD EXPERIENCE + CUSTOM ICON FAMILY
Files: NEW `components/chat/DownloadIcons.tsx`; edits: DocumentCard, PaperSheet,
A4Preview, ToolEventChips, SavedDocsPanel, page.tsx call sites, delivery.ts.
1. **Custom icon family** (hand-built SVGs, one visual system, aria-hidden —
   labels carry meaning per R1): rounded-square badge, 2px ink outline,
   cel-shaded flat tone, format glyph + a small down/share arrow:
   - `PdfBadge` — red PDF page + down arrow ("print ke liye best")
   - `GalleryBadge` — emerald photo frame + down arrow
   - `WaBadge` — WhatsApp-green bubble + arrow (replaces MessageCircle)
   - `PrintBadge` — zinc printer + sheet
   - `OpenBadge` — zinc eye/page
   - `TrayBadge` — neutral generic save (file_ready chip)
2. **Roman Urdu labels with English hints** on EVERY button (R1, R5):
   - Hero: "WhatsApp par bhejein" (sub: "file seedha WhatsApp mein")
   - "PDF save karein" (sub: "print ke liye best")
   - "Photo save karein" (sub: "gallery mein chali jaye gi")
   - "Document kholein" / "Print karein"
3. **Fix the A4Preview logical error**: the toolbar button titled
   "Download as PDF" wears a PRINTER icon today — it gets the correct
   `PdfBadge`, and the A4 toolbar gains the same trio (share/PDF/gallery)
   with labels so every surface teaches the same vocabulary.
4. **The "where did my file go" killer (R6, friction removal)**: after any
   download fallback resolves, a 5s self-clearing pill near the button:
   "Ho gaya! File Downloads folder / notification mein hai." After a share
   resolve, 2.5s "Bhej diya!" — nothing persists (the #37 law holds).
5. Error path: PDF fetch failure = friendly Roman Urdu line + automatic retry
   chip, self-clearing (5.5s norm from #37).

### WS-C — THE GUIDERS (Roman Urdu, contextual, idle) — research-shaped
Files: extend `lib/guidance.ts` (+ new `lib/guide-state.ts` for caps/flags)
1. **NO tour overlay** (R2/R3). Instead, three contextual instruments:
2. **First-run contextual hints** (one-shot each, localStorage keys):
   - Empty state line above composer until first send:
     "Salam! Yahan likhein — jaise 'Class 4 ki Urdu test banayen'. Ya mic
     dabayein aur bol dein." (single line, 12.5px, retires on first send)
   - Mic one-time glow (4s) with pill: "Mic dabayein — bol kar banwayen."
   - First doc arrival already pops (existing) — badge text becomes Roman
     Urdu: "Tayyar! WhatsApp par bhejein ya PDF save karein."
3. **The idle guider (verified inactivity window)**:
   - Idle = no pointermove/pointerdown/keydown/scroll/wheel/touch AND
     `!document.hidden` for a verified window: 30s mobile / 22s desktop;
     any event resets the timer; timers pause when tab hidden.
   - Trigger contexts (once per session per key, 6-7s auto-fade, never
     stacking with another pill):
     a. Doc exists, zero downloads/shares this session -> glow doc-card hero
        + pill "Golu: Document tayyar hai — bhejein ya save karein."
     b. Empty composer, nothing typed -> soft composer highlight + pill
        "Kya banana hai? Likhein ya mic dabayein."
     c. Doc open in panel, no marks made -> edge-arrow nudge once:
        "Document yahan khula hai — side mein dekhein." (rare, desktop)
4. All guiders: emerald/amber tint family already in guidance.ts, 250ms pop,
   transform/opacity only, reduced-motion -> opacity fade only.

### WS-D — PREMIUM MOTION PASS (sleek, 90/120hz-honest)
Files: NEW `lib/motion.ts` (tokens); touch: globals.css, GuidancePop CSS,
GoluCel, MessageArrivalFx, edge arrow.
1. Motion tokens: `EASE_OUT_EXPO = cubic-bezier(0.16,1,0.3,1)`,
   `EASE_POP = cubic-bezier(0.34,1.56,0.64,1)`, durations 200/280/420ms,
   stagger 60ms for multi-element reveals.
2. Every new/edited animation = transform/opacity only (R7), will-change only
   while animating, all honor prefers-reduced-motion (R8).
3. Micro-polish set: success check pop (scale, not stroke-draw), pill
   slide-up+fade, glow halo pulse (2 cycles max), edge-arrow chevron 160ms
   micro-rotate, panel slide with EASE_OUT_EXPO.
4. No new persistent loops except Golu's breath (2-cycle glows then rest).

### WS-E — MOBILE OPTIMIZATION HARDENING
1. Touch targets: every download/guide control >=44px (Golu wake 48px,
   doc-card row buttons stay h-10=40px -> bumped to 44px on mobile).
2. Safe-area: pills and the post-download note respect
   `env(safe-area-inset-bottom)`.
3. Idle windows tuned per device; rAF-driven listeners passive.
4. Verify at 390x844 AND 360x740 (common low-end Android) in E2E.

---

## 3. ROMAN URDU COPY DECK (final strings, one line each — R3 scannability)
| Key | String |
|---|---|
| guide.welcome | Salam! Yahan likhein — jaise "Class 4 ki Urdu test banayen". Ya mic dabayein aur bol dein. |
| guide.mic | Mic dabayein — bol kar banwayen. |
| guide.doc.arrived | Tayyar! WhatsApp par bhejein ya PDF save karein. |
| guide.doc.idle | Document tayyar hai — bhejein ya save karein. |
| guide.empty.idle | Kya banana hai? Likhein ya mic dabayein. |
| dl.share.hero | WhatsApp par bhejein |
| dl.share.sub | file seedha WhatsApp mein |
| dl.pdf | PDF save karein |
| dl.pdf.sub | print ke liye best |
| dl.gallery | Photo save karein |
| dl.gallery.sub | gallery mein chali jaye gi |
| dl.open | Document kholein |
| dl.print | Print karein |
| dl.done.download | Ho gaya! File Downloads folder / notification mein hai. |
| dl.done.share | Bhej diya! |
| dl.error | File nahi bani — dobara koshish karein. |
| golu.perch | Golu tap karein — bol kar kaam karwayen. |

## 4. EXECUTION ORDER (on "execute")
1. WS-A Golu presence (small, highest-visible)
2. WS-B icons + download rework
3. WS-C guiders
4. WS-D motion tokens
5. WS-E hardening
6. `bunx tsc --noEmit` -> sandbox E2E (agent-browser: desktop 1280x800 +
   mobile 390x844 + 360x740; verify Golu visibility, icons+labels, idle pill
   firing once, post-download pill, reduced-motion, no page errors)
7. worklog #38 (append at bottom, `## #38 — <date> · <title>`)
8. commit -> `python3 /home/z/my-project/upload/deploy_vercel_v2.py deploy`
   -> production verification
