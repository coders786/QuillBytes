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
      title: "1. New paper shuru karein",
      body: "\"New Paper Banayen\" dabayein ya neeche likhein ke kis class, subject, aur kitne marks ka paper chahiye.",
    },
    {
      icon: <Camera className="w-5 h-5" strokeWidth={2.25} />,
      title: "2. Photo ya PDF upload karein",
      body: "Handwritten paper ki photo lein ya purani PDF lagayein — app usi style mein saaf paper ready kar degi.",
    },
    {
      icon: <FileEdit className="w-5 h-5" strokeWidth={2.25} />,
      title: "3. Easy Editing",
      body: "Kisi bhi question ko tap karein ya bol kar kahein ke marks, wording, ya sequence change kar dein.",
    },
    {
      icon: <Download className="w-5 h-5" strokeWidth={2.25} />,
      title: "4. WhatsApp aur PDF save karein",
      body: "Print ke liye ready PDF, Word (.docx), ya photo seedha WhatsApp par send karein ya Saved Papers se dubara kholein.",
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Help & Guide"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-lg h-[90vh] sm:h-auto sm:max-h-[86vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-zinc-200">
          <h2 className="text-[18px] font-bold text-zinc-900">Help &amp; Guide</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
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
                <span className="block text-[15px] font-bold text-zinc-900 leading-snug">
                  {s.title}
                </span>
                <span className="block text-[13.5px] text-zinc-700 leading-relaxed mt-0.5">
                  {s.body}
                </span>
              </span>
            </div>
          ))}

          <div className="rounded-2xl border border-zinc-200 bg-white px-4 py-3.5">
            <p className="flex items-center gap-2 text-[15px] font-bold text-zinc-900 mb-1.5">
              <Mic className="w-4 h-4" strokeWidth={2.25} />
              Bol kar Paper Banayen
            </p>
            <p className="text-[13.5px] text-zinc-700 leading-relaxed">
              Typing box ke upar &ldquo;Bol kar banayen&rdquo; dabayein aur aam baat-cheet mein apna paper banwayein. Quill bol raha ho to aap beech mein bol kar usey foran rok sakte hain.
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-[12px] text-emerald-950 flex items-center justify-between gap-2">
            <span>Created by: <strong>Syed Shah Bajid</strong></span>
            <span className="font-semibold text-emerald-800">Gulberg Town Science Fair 2026</span>
          </div>
        </div>
        <div className="px-5 pb-5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[48px] rounded-xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-bold text-[15px] transition cursor-pointer"
          >
            Band karein
          </button>
        </div>
      </div>
    </div>
  );
}
