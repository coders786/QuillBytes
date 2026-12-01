import Link from "next/link";
import { Database, Layers, LayoutTemplate, ShieldCheck, Sparkles } from "@/components/icons";
import { QuillMark } from "@/components/brand";
import SettingsGear from "@/components/chat/SettingsGear";
import ResearchLauncher from "@/components/chat/ResearchLauncher";

/**
 * LegacyHeader — the old root-layout header, kept for the advanced pages
 * (/dashboard, /memory, /batches/[id]/review) now that the app shell is
 * chat-first. Links adjusted: Chat → /, Batches → /dashboard, Memory → /memory.
 */
export default function LegacyHeader() {
  return (
    <header className="border-b border-slate-200 bg-white sticky top-0 z-40 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <Link href="/" className="flex items-center space-x-2">
            {/* THE HOUSE MARK (custom SVG): Quill replaces the generic
                file-in-a-box — the mascot IS the logo on the advanced pages. */}
            <QuillMark className="w-9 h-9 shrink-0 shadow-md rounded-lg" />
            <div className="flex flex-col">
              <span className="font-bold text-lg text-slate-900 tracking-tight flex items-center gap-1.5">
                QuillBytes
                <span className="hidden sm:inline-flex text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Sindh Edition
                </span>
              </span>
              <span className="hidden sm:block text-[11px] text-slate-500 font-medium">
                Automated Sindhi Document Processing
              </span>
            </div>
          </Link>
        </div>

        <nav className="flex items-center space-x-1 sm:space-x-3">
          <Link
            href="/"
            className="px-2 sm:px-3 py-2 rounded-md text-sm font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 flex items-center gap-1.5 transition-colors"
          >
            <Sparkles className="w-4 h-4 text-emerald-600" />
            Chat
          </Link>
          <Link
            href="/dashboard"
            className="px-2 sm:px-3 py-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
          >
            <Layers className="w-4 h-4 text-slate-500" />
            Batches
          </Link>
          <Link
            href="/templates"
            className="px-2 sm:px-3 py-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
          >
            <LayoutTemplate className="w-4 h-4 text-slate-500" />
            <span className="hidden sm:inline">Saved</span> Templates
          </Link>
          <Link
            href="/memory"
            className="px-2 sm:px-3 py-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors"
          >
            <Database className="w-4 h-4 text-emerald-600" />
            <span className="hidden sm:inline">Institutional</span> Memory
            <span className="hidden sm:inline px-1.5 py-0.2 bg-emerald-100 text-emerald-700 text-[10px] rounded font-bold">
              AI Memory
            </span>
          </Link>
        </nav>

        <div className="flex items-center space-x-3">
          <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full border border-slate-200">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Tenant: BISE &amp; Schools Sindh</span>
          </div>
          {/* RESEARCH — the Groq single-call research door (web sources +
              Python probability math -> A4 report), same island shape as
              the gear beside it. */}
          <ResearchLauncher />
          {/* SETTINGS — profile + Bring your Own Key, same home as the chat header. */}
          <SettingsGear />
        </div>
      </div>
    </header>
  );
}
