"use client";

import { useState } from "react";
import { Settings } from "@/components/icons";
import SettingsModal from "@/components/chat/SettingsModal";

/**
 * SettingsGear — the client island that puts the SAME settings home
 * (profile + Bring your Own Key) on the advanced pages' header, which is
 * a server component. One button, one modal, no other chrome.
 */
export default function SettingsGear() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 flex items-center justify-center transition"
        title="Settings — profile & your own Gemini API key"
        aria-label="Settings kholein — profile aur aap ki apni Gemini key"
      >
        <Settings className="w-[17px] h-[17px]" />
      </button>
      <SettingsModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
