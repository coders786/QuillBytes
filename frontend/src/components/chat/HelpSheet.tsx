"use client";

import { useEffect } from "react";
import { Camera, Download, FileEdit, Mic, Plus, X } from "@/components/icons";

/**
 * HelpSheet — THE PLAIN-LANGUAGE GUIDE (#71, user mandate: "a
 * plain-language 'Need Help?' guide"). One-tap from the sidebar's third
 * section. Four big steps, 16-17px words, Roman Urdu first, no jargon,
 * no nested icons — an elder reads top to bottom and knows exactly what
 * to do. Opens from the middle (the #65 law: nothing slides from a side).
 */
export default function HelpSheet({ onClose }: { onClose: () => void }) {
  // The Escape key closes; the backdrop tap closes; the sheet itself is
  // a centered card (mobile: full-height sheet, desktop: rounded card).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps: Array<{ icon: React.ReactNode; title: string; body: string }> = [
    {
      icon: <Plus className="w-6 h-6" strokeWidth={2.25} />,
      title: "1. Naya paper shuru karein",
      body: "Sidebar ka bara button dabaein — 'Naya Question Paper'. Wahi se har kaam shuru hota hai.",
    },
    {
      icon: <Camera className="w-6 h-6" strokeWidth={2.25} />,
      title: "2. Quill ko bataein",
      body: "Likhein ya purani paper ki photo bhejein — kis class ka, kaunsa subject, kitne marks. Photo se Quill sab khud parh leta hai.",
    },
    {
      icon: <FileEdit className="w-6 h-6" strokeWidth={2.25} />,
      title: "3. Seedha karein",
      body: "Jo ghalat lage us par tap karein aur likh dein — 'Question 4 ke marks barha dein'. Quill wahi hissa theek karta hai, poora page dobara nahi banata.",
    },
    {
      icon: <Download className="w-6 h-6" strokeWidth={2.25} />,
      title: "4. Download karein",
      body: "'Download' dabaein — PDF tayyar hai, print ke liye bilkul saaf. Purane papers sidebar ki 'Haal ke Papers' list mein mehfooz rehte hain.",
    },
  ];

  const voiceSteps: Array<{ title: string; body: string }> = [
    {
      title: "Quill se baat karein",
      body: "Prompt bar ke upar jo kaala Quill button hai — us par ek tap karein aur live call shuru: boliye, Quill sunta hai aur awaaz mein jawab deta hai. Urdu, English aur Sindhi teeno chalti hain. Call ke baad 'Call ki baat chat mein le jayein' dabayein to baat message ban jayegi.",
    },
    {
      title: "Call band karein",
      body: "Laal button ya Esc se call khatam hoti hai. Jab tak bubble khula hai, mic chalta hai — bubble band karte hi mic ki awaaz turant band.",
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Madad — kaise istemaal karein"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-lg h-[92vh] sm:h-auto sm:max-h-[88vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-zinc-200">
          <h2 className="text-[19px] font-bold text-zinc-900">
            Kaise banate hain?
          </h2>
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Band karein"
            aria-label="Madad band karein"
          >
            <X className="w-5 h-5" strokeWidth={2} />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          {steps.map((s) => (
            <div
              key={s.title}
              className="flex items-start gap-3.5 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-4"
            >
              <span className="w-12 h-12 shrink-0 rounded-xl bg-zinc-900 text-white flex items-center justify-center">
                {s.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16.5px] font-bold text-zinc-900 leading-snug">
                  {s.title}
                </span>
                <span className="block text-[15px] text-zinc-600 leading-relaxed mt-1">
                  {s.body}
                </span>
              </span>
            </div>
          ))}

          {/* THE ONE VOICE DOOR (#81): its own taught section — the elder
              discovers the floating Quill call the same way they discovered
              everything else: plain Roman Urdu, big words. */}
          <div className="rounded-2xl border-2 border-dashed border-zinc-300 bg-white px-4 py-4">
            <p className="flex items-center gap-2 text-[15px] font-bold text-zinc-900 mb-3">
              <Mic className="w-5 h-5" strokeWidth={2.25} />
              Awaaz ke kaam
            </p>
            {voiceSteps.map((s) => (
              <div key={s.title} className="mb-2.5 last:mb-0">
                <p className="text-[15px] font-semibold text-zinc-800 leading-snug">{s.title}</p>
                <p className="text-[14px] text-zinc-600 leading-relaxed mt-0.5">{s.body}</p>
              </div>
            ))}
          </div>

          <p className="text-[14px] text-zinc-500 leading-relaxed px-1 pb-2">
            Quill aap ki baatein yaad rakhta hai — agli dafa naya chat kholein
            to bhi class, subject aur pichla format saath aata hai. Aur
            &quot;Copy&quot; button se purane paper ki naya wala foran ban
            jata hai.
          </p>
        </div>
        <div className="px-5 pb-5 pt-1">
          <button
            onClick={onClose}
            className="w-full min-h-[52px] rounded-2xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] text-white font-bold text-[16px] transition"
          >
            Theek hai, samajh gaya
          </button>
        </div>
      </div>
    </div>
  );
}
