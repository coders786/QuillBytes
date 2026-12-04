"use client";

import { useEffect } from "react";
import { Camera, Download, FileEdit, Mic, Plus, X } from "@/components/icons";

export default function HelpSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps: Array<{ icon: React.ReactNode; title: string; body: string }> = [
    {
      icon: <Plus className="w-5 h-5" strokeWidth={2.25} />,
      title: "1. Start a paper",
      body: "Click New Paper or type a prompt describing class, subject, and marks.",
    },
    {
      icon: <Camera className="w-5 h-5" strokeWidth={2.25} />,
      title: "2. Upload or scan",
      body: "Attach a photo, PDF, or text draft to extract or match an existing layout.",
    },
    {
      icon: <FileEdit className="w-5 h-5" strokeWidth={2.25} />,
      title: "3. Edit by command",
      body: "Pin a section on the preview or ask in chat to adjust marks, wording, or layout.",
    },
    {
      icon: <Download className="w-5 h-5" strokeWidth={2.25} />,
      title: "4. Export & share",
      body: "Download print-ready PDF, Word (.docx), or image snapshots anytime from Saved.",
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Guide"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-lg h-[90vh] sm:h-auto sm:max-h-[86vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-zinc-200">
          <h2 className="text-[17px] font-bold text-zinc-900">Guide</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
          {steps.map((s) => (
            <div
              key={s.title}
              className="flex items-start gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3.5"
            >
              <span className="w-10 h-10 shrink-0 rounded-xl bg-zinc-900 text-white flex items-center justify-center">
                {s.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-bold text-zinc-900 leading-snug">
                  {s.title}
                </span>
                <span className="block text-[13px] text-zinc-600 leading-relaxed mt-0.5">
                  {s.body}
                </span>
              </span>
            </div>
          ))}

          <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3.5">
            <p className="flex items-center gap-2 text-[14px] font-bold text-zinc-900 mb-1.5">
              <Mic className="w-4 h-4" strokeWidth={2.25} />
              Voice Pen
            </p>
            <p className="text-[13px] text-zinc-600 leading-relaxed">
              Tap the floating pen icon above the prompt bar to talk hands-free. Tap the active pen to mute/unmute, or × to stop.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-2.5 text-[11.5px] text-emerald-900 flex items-center justify-between">
            <span>Built by <strong>Syed Shah Bajid</strong></span>
            <span className="font-semibold text-emerald-700">Gulberg Town Science Fair 2026</span>
          </div>
        </div>
        <div className="px-5 pb-5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[48px] rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-bold text-[14.5px] transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
