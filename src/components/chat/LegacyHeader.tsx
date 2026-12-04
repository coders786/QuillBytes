import Link from "next/link";
import { Database, Layers, LayoutTemplate, Sparkles } from "@/components/icons";
import { QuillMark } from "@/components/brand";
import SettingsGear from "@/components/chat/SettingsGear";

export default function LegacyHeader() {
  return (
    <header className="border-b border-slate-200 bg-white sticky top-0 z-40 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2.5 shrink-0">
          <QuillMark className="w-9 h-9 shrink-0 rounded-lg" />
          <div className="flex flex-col">
            <span className="font-bold text-lg text-slate-900 tracking-tight whitespace-nowrap">
              QuillBytes
            </span>
            <span className="hidden sm:block text-[11px] text-slate-500 font-medium whitespace-nowrap">
              Document Studio
            </span>
          </div>
        </Link>

        <nav className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
          <Link
            href="/"
            className="px-2.5 sm:px-3 py-2 rounded-lg text-sm font-semibold text-zinc-900 bg-zinc-100 hover:bg-zinc-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4 text-emerald-600" />
            Studio
          </Link>
          <Link
            href="/dashboard"
            className="px-2.5 sm:px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Layers className="w-4 h-4 text-slate-500" />
            Batches
          </Link>
          <Link
            href="/templates"
            className="px-2.5 sm:px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <LayoutTemplate className="w-4 h-4 text-slate-500" />
            Templates
          </Link>
          <Link
            href="/memory"
            className="px-2.5 sm:px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Database className="w-4 h-4 text-emerald-600" />
            Memory
          </Link>
        </nav>

        <div className="flex items-center shrink-0">
          <SettingsGear />
        </div>
      </div>
    </header>
  );
}
