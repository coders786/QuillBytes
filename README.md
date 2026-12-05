# QuillBytes

> **Low-Cost Bilingual School Document Studio & Exam Digitization AI**  
> *Built and engineered by **Syed Shah Bajid** for the **Gulberg Town Science Fair 2026** (Educational Technology & Low-Cost Inclusion category).*

Turn voice prompts, handwritten drafts, and mobile photos into print-ready A4 examination papers and bilingual school documents in seconds.

---

## ⚡ Key Highlights

- **🎙️ Real-Time Voice Pen (`QuillLive`)**  
  Speak naturally in authentic **Pakistani Urdu**, Roman Urdu, or English. Backed by Google Gemini Live WebSocket streaming with acoustic wave visualization, proactive clarification, and live action feedback (e.g. *📄 Paper tayyar ho raha hai…*, *✅ Paper screen par aa gaya!*). Specially calibrated to reject Hindi idioms and strictly use authentic Pakistani academic terms (BSEK, FBISE, Punjab, Cambridge).

- **🔑 Bring Your Own Key (BYOK) & Zero-Leak Security**  
  Teachers can plug in their own free Google AI Studio Gemini API key directly in **Settings → AI Key**. Keys remain encrypted in your browser's private local vault and are never hardcoded or shared. Built-in instant key test ping and automatic fast-fail handling for revoked or leaked `1008` keys.

- **📄 Print-Perfect A4 Typography**  
  True bilingual layout with native Nastaliq/Arabic fonts (*Amiri*, *Lateef*) and crisp Latin typography. Designed specifically to avoid awkward page breaks, keep headers with first questions, and align marking schemes precisely.

- **📷 Zero-Cost Visual OCR Digitizer**  
  Upload smartphone camera snaps or scanned PDFs of handwritten tests. The vision pipeline digitizes questions, options, and diagrams into structured, editable question blocks.

- **✂️ Surgical Word & Marks Editor**  
  Change individual question marks, swap MCQ choices, or tweak phrasing with instant localized updates—no slow, expensive whole-document regenerations.

- **🛡️ Local-First & Offline Resilience**  
  PWA caching and browser local storage (`quillbytes-vault`) keep exams safe even when school internet drops. Optional Google sign-in enables multi-device cloud synchronization.

---

## 🛠️ Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Motion |
| **Realtime Voice Bridge** | Node.js HTTP + WebSocket bi-directional relay (`server.ts`) |
| **AI Models** | `@google/genai` (Gemini 3.5 Flash, 3.6 Flash, 3.1 Lite, 2.5 Flash Lite) |
| **Persistence** | Browser Local Vault (`quillbytes-vault`) + Firebase Auth & Firestore |
| **Document Export** | Chromium PDF, Word (`.docx`), PNG rasterization, Web Share API |

---

## 🚀 Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment
```bash
cp .env.example .env
```
Add your Gemini API key to `.env` (kept strictly server-side):
```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash
```

*(Note: Teachers can also provide their personal key in the web app under **Settings → AI Key** without modifying `.env`)*

### 3. Run development server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) to start creating papers.

---

## 🧪 Testing & Validation

```bash
npm test            # Run model resolution, BYOK, and Live config unit tests
npm run lint        # Codebase syntax & ESLint verification
npm run build       # Next.js production build verification
```

---

## 📂 Project Architecture

```
src/
├── app/
│   ├── page.tsx               # Main chat workspace, voice pen, and live preview
│   ├── dashboard/             # Multi-page batch scan and OCR queue
│   ├── templates/             # Board & exam template presets
│   └── api/                   # Server-side Next.js proxy routes
├── components/
│   ├── chat/
│   │   ├── QuillLive.tsx      # Hovering Voice Pen with acoustic visualizer & tool feedback
│   │   ├── SettingsModal.tsx  # Decluttered settings & BYOK personal key management
│   │   ├── ComposerPaper.tsx  # High-fidelity A4 document renderer
│   │   └── SheetEditor.tsx    # Question-level surgical editor
├── lib/
│   ├── live.ts                # Client WebSocket audio recorder & playback engine
│   └── server/ai/             # Gemini API client, BYOK resolver, and model chains
server.ts                      # Combined HTTP + Gemini Live WebSocket bridge
```

---

## 🏆 Science Fair Attribution

**QuillBytes** was conceptualized, designed, and developed by **Syed Shah Bajid** as an entry for the **Gulberg Town Science Fair 2026** under the **Educational Technology & Low-Cost Inclusion** category. Dedicated to empowering teachers with affordable, high-speed document tools.
