"use client";

import { useEffect, useState } from "react";
import { CloudUpload } from "lucide-react";
import {
  acceptOffer,
  dismissOffer,
  isOfferVisible,
  subscribeOffer,
} from "@/lib/cloudSync";

/**
 * THE CLAIM STRIP (v3 plan §2) — the value-moment onboarding offer.
 *
 * Appears once a generated artifact lands, capped at 3 offers per browser
 * with a 12h dismissal cooldown and a 14s auto-hide (nothing persists — the
 * self-clearing law holds). DORMANT: renders null without a Firebase config.
 * The Google claim upgrades the SAME anonymous uid, so every chat made
 * before this tap survives it — that is the entire pitch, one honest line.
 */
export default function ClaimStrip() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const un = subscribeOffer(() => setVisible(isOfferVisible()));
    setVisible(isOfferVisible());
    return un;
  }, []);

  if (!visible) return null;

  return (
    <div
      className="fixed inset-x-3 bottom-24 z-[65] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[440px] animate-slide-up-card"
      role="status"
      aria-live="polite"
    >
      <div className="rounded-2xl bg-white shadow-xl border border-emerald-200 p-4">
        <div className="flex items-start gap-3">
          <span className="shrink-0 w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <CloudUpload className="w-5 h-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[14.5px] font-bold text-zinc-900 leading-snug">
              Ye document cloud par mehfooz hai
            </p>
            <p className="text-[12.5px] text-zinc-500 leading-snug mt-0.5">
              Google se 1 tap login — naya mobile aaye to bhi sab chats milenge.
            </p>
            <div className="flex items-center gap-2 mt-3">
              <button
                onClick={() => void acceptOffer()}
                className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-[13.5px] font-bold transition flex items-center gap-2"
                aria-label="Google se 1 tap login karein"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.12 3.18-7.27 7.19-7.27 2.11 0 3.87.86 4.96 2.05l2.04-1.96C17.46 2.99 14.93 2 12.19 2 7 2 2.36 6.16 2.36 12s4.42 10 9.83 10c5.67 0 9.75-4.06 9.75-9.91 0-.31-.02-.65-.06-.99z"
                  />
                </svg>
                Google se login
              </button>
              <button
                onClick={dismissOffer}
                className="h-11 px-4 rounded-xl text-[13px] font-semibold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
                aria-label="Abhi nahi — baad mein"
              >
                Abhi nahi
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
