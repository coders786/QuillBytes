import type { Metadata } from "next";
import "./globals.css";
import Link from "next/link";
import { FileText, Database, ShieldCheck, Layers, Sparkles } from "lucide-react";

export const metadata: Metadata = {
  title: "SonarDocs | Handwritten Sindhi Document Automation SaaS",
  description: "Enterprise Handwritten Sindhi OCR, Institutional Correction Memory & PDF Publishing Platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col bg-slate-50">
        <header className="border-b border-slate-200 bg-white sticky top-0 z-40 shadow-sm">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
            <div className="flex items-center space-x-3">
              <Link href="/" className="flex items-center space-x-2">
                <div className="w-9 h-9 rounded-lg bg-emerald-600 flex items-center justify-center text-white shadow-md">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="flex flex-col">
                  <span className="font-bold text-lg text-slate-900 tracking-tight flex items-center gap-1.5">
                    SonarDocs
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
                href="/compose"
                className="px-2 sm:px-3 py-2 rounded-md text-sm font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 flex items-center gap-1.5 transition-colors"
              >
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span className="hidden sm:inline">Chat Composer</span>
                <span className="sm:hidden">Compose</span>
              </Link>
              <Link
                href="/"
                className="px-2 sm:px-3 py-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Layers className="w-4 h-4 text-slate-500" />
                <span className="hidden sm:inline">Batches</span>
              </Link>
              <Link
                href="/memory"
                className="px-2 sm:px-3 py-2 rounded-md text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Database className="w-4 h-4 text-emerald-600" />
                <span className="hidden sm:inline">Institutional</span>
                <span className="hidden sm:inline">Memory</span>
                <span className="hidden sm:inline px-1.5 py-0.2 bg-emerald-100 text-emerald-700 text-[10px] rounded font-bold">
                  AI Memory
                </span>
              </Link>
            </nav>

            <div className="flex items-center space-x-3">
              <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full border border-slate-200 shrink-0">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tenant: BISE & Schools Sindh</span>
              </div>
            </div>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </main>

        <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500 mt-auto">
          SonarDocs &bull; Production Handwritten Sindhi Document Automation SaaS &bull; Correct it once, store verified correction.
        </footer>
      </body>
    </html>
  );
}
