"use client";

import Link from "next/link";
import { LayoutTemplate, MessageCircle } from "@/components/icons";
import TemplateGallery from "@/components/chat/TemplateGallery";
import LegacyHeader from "@/components/chat/LegacyHeader";
import LegacyFooter from "@/components/chat/LegacyFooter";

/**
 * /templates — THE SAVED TEMPLATES PAGE (P1). The teacher's saved format
 * copies in one calm full-width gallery: "Aik dafa format save karein —
 * har baar sirf ek tap". Same page shell as /memory (LegacyHeader + footer).
 */
export default function SavedTemplatesPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <LegacyHeader />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="space-y-6">
          {/* Header Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700">
                  <LayoutTemplate className="w-4 h-4" />
                </div>
                <h1 className="text-lg font-bold text-slate-900">Saved Templates</h1>
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Aik dafa format save karein — har baar sirf ek tap.
              </p>
            </div>
            <Link
              href="/"
              className="px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center gap-1.5 shadow-sm transition"
            >
              <MessageCircle className="w-4 h-4" />
              Chat par wapas jayen
            </Link>
          </div>

          {/* THE GALLERY (full width) */}
          <TemplateGallery />
        </div>
      </main>
      <LegacyFooter />
    </div>
  );
}
