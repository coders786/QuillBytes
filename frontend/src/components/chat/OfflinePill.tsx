"use client";

import { useEffect, useState } from "react";
import { listOutbox } from "@/lib/outbox";

/**
 * OfflinePill — THE HONEST CONNECTION LINE (#89). One small pill above the
 * composer that says exactly what is true right now:
 *   offline            "Internet nahi — purani chats phir bhi khulengi"
 *   offline + queued   appends "· N message queue mein"
 *   online  + queued   "N message queue mein — internet aane par khud bhej denge"
 *   online, empty      renders nothing (calm is the default state)
 */
export default function OfflinePill() {
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);

  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    const sync = () => setPending(listOutbox().length);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    window.addEventListener("sd-outbox-change", sync);
    sync();
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      window.removeEventListener("sd-outbox-change", sync);
    };
  }, []);

  if (online && pending === 0) return null;

  const offlineLine = "Internet nahi — purani chats phir bhi khulengi";
  const queueLine =
    pending === 1
      ? "1 message queue mein — internet aane par khud bhej denge"
      : `${pending} messages queue mein — internet aane par khud bhej denge`;

  return (
    <div className="px-3 pb-2 flex justify-center" aria-live="polite">
      <div
        className={
          online
            ? "rounded-full bg-zinc-100 border border-zinc-300 text-zinc-600 text-[11px] leading-none px-3 py-2 font-medium"
            : "rounded-full bg-zinc-900 text-zinc-100 text-[11px] leading-none px-3 py-2 font-medium"
        }
      >
        {!online ? offlineLine : ""}
        {!online && pending > 0 ? " · " : ""}
        {pending > 0 ? queueLine : ""}
      </div>
    </div>
  );
}
