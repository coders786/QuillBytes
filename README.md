# QuillBytes

**Low-Cost School Document Studio & Exam Digitization AI**
*Built by **Syed Shah Bajid** for the **Gulberg Town Science Fair 2026** as an affordable solution to the high cost of school paper digitizing, OCR, and bilingual exam preparation.*

Turn prompts, photos, and handwritten PDFs into print-ready A4 documents by chat or voice.

---

## What It Does

- **Chat & Paper Builder**: Generate exam papers, worksheets, notes, and letters formatted to exact A4 bounds.
- **Voice Pen (`QuillLive`)**: Real-time WebSocket voice assistant with acoustic wave visualization, live status updates, and direct document commands.
- **Model Selector**: Pick between **Smart Auto**, **Gemini 3.1 Lite**, **Gemini 3.5**, **Gemini 3.6**, **Gemini 3.7**, **Gemini 3.8**, and **Gemini 4**, plus thinking depth.
- **Photo & PDF Rebuilds**: Upload scans or paste files directly into the prompt bar to extract questions, match layouts, or merge PDFs.
- **Google Login & Cloud Sync**: Optional Google Sign-In via Firebase Auth to sync profile defaults and generated documents in Firestore (`Settings → Account`), alongside offline JSON backup export/import.
- **Memory & Rules**: Persistent class/board/subject defaults (`Settings → Memory`) and extraction rules (`/memory`).
- **One-Click Exports**: Print-exact PDF, editable Word (`.docx`), PNG snapshots, and browser share sheet support.

---

## Stack

| Layer | Technology |
| --- | --- |
| App & API | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 |
| Realtime Voice | Node HTTP + WebSocket bridge (`server.ts`) |
| AI SDK | `@google/genai` (server-side `GEMINI_API_KEY`) |
| Auth & Sync | Firebase Auth (Google Sign-In) + Cloud Firestore |
| Document Export | Playwright / Chromium PDF, `jspdf`, `html2canvas`, Word `.docx` |

---

## Project Routes

| Route | Purpose |
| --- | --- |
| `/` | Main chat workspace, voice pen, A4 preview & model selector |
| `/dashboard` | Multi-page batch scan upload & processing queue |
| `/templates` | Saved template formats gallery |
| `/memory` | Extraction & institutional rule manager |
| `/api/health` | Runtime health check & configured model status |

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Copy [`.env.example`](./.env.example) to `.env` and add your Gemini key:

```bash
cp .env.example .env
```

Minimal `.env`:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash
```

All Gemini API keys remain strictly server-side (`process.env.GEMINI_API_KEY`).

### 3. Run locally

```bash
npm run dev
```

Runs the app and WebSocket voice bridge on `http://localhost:3000`.

---

## Scripts

```bash
npm test        # Run AI routing & model unit tests
npm run lint    # ESLint checks
npm run build   # Production Next.js build
```

---

## Documentation

- [Project Architecture & Laws](./AGENTS.md)
- [Roadmap](./ROADMAP.md)
- [Testing Guide](./TESTING.md)
- [Thinking & Pipeline Spec](./public/thinking-remodel.md)
- [Gemini API Reference Notes](./docs/research/gemini-api.md)
- [Firebase Schema Blueprint](./firebase-blueprint.json) · [Security Rules](./firestore.rules)
