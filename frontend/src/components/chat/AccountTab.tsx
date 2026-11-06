"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, X } from "lucide-react";
import { getGuestId } from "@/lib/api";

/**
 * Guest account trigger — a small round avatar fixed bottom-right (raised
 * above the prompt bar on narrow screens) that opens a slide-over panel
 * with the guest id, coming-soon sign-in and the deeper tools.
 */
export default function AccountTab() {
  const [open, setOpen] = useState(false);
  const [guestId, setGuestId] = useState<string | null>(null);

  useEffect(() => {
    setGuestId(getGuestId());
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Account"
        className="fixed right-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] xl:bottom-4 z-40 w-10 h-10 rounded-full bg-[#FAFAFA] border border-[#E4E4E7] text-sm font-semibold text-[#18181B] flex items-center justify-center transition duration-200 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
      >
        G
      </button>

      {open && (
        <div className="fixed inset-0 z-50">
          <div
            className="absolute inset-0 bg-black/20"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="absolute inset-y-0 right-0 w-80 max-w-[85vw] bg-white border-l border-[#E4E4E7] flex flex-col animate-slide-in-right"
            role="dialog"
            aria-label="Account"
          >
            <div className="flex items-start justify-between gap-3 p-4 border-b border-[#E4E4E7]">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#18181B]">Guest</p>
                {guestId && (
                  <p className="text-xs text-[#71717A] mt-0.5 font-mono truncate">
                    {guestId.slice(0, 8)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close account panel"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#71717A] hover:text-[#18181B] hover:bg-[#FAFAFA] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              <p className="flex items-center gap-2 text-xs text-[#71717A]">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Coming soon: sign in with Google
              </p>
              <div className="h-px bg-[#E4E4E7]" role="separator" />
              <nav className="space-y-1" aria-label="Account links">
                <Link
                  href="/memory"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-sm text-[#18181B] hover:bg-[#FAFAFA] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
                >
                  What I remember
                </Link>
                <Link
                  href="/dashboard"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-sm text-[#18181B] hover:bg-[#FAFAFA] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
                >
                  Advanced tools
                </Link>
              </nav>
            </div>

            <p className="mt-auto p-4 text-xs text-[#71717A]">
              Your chats stay on this device for now.
            </p>
          </aside>
        </div>
      )}
    </>
  );
}
