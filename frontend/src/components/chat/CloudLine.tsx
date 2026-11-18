"use client";

import { useEffect, useState } from "react";
import { Cloud, CloudOff, Loader2, LogOut } from "lucide-react";
import {
  acceptOfferDirect,
  getRestoreInfo,
  getSyncState,
  retrySync,
  startCloudSync,
  subscribeRestore,
  subscribeSync,
  type RestoreInfo,
  type SyncState,
} from "@/lib/cloudSync";
import {
  currentIdentity,
  onIdentity,
  signOutIdentity,
  type CloudIdentity,
} from "@/lib/identity";
import { flashDeliveryPill } from "@/lib/guiders";

/**
 * THE CLOUD LINE (v3 plan §2) — the honest cloud status + the account chip,
 * living at the top of My Saved Documents.
 *
 * States are honest and quiet (nothing persists, nothing lies):
 *   anonymous → "Sirf is phone par" + the 1-tap Google claim
 *   syncing   → "Sync ho raha hai…"
 *   synced    → "Cloud par mehfooz"
 *   off/error → "Sync rukka hua — tap karein" (the honest retry)
 *   restored  → "Wapis khush-amdeed! Aap ke N chats wapis aa gaye."
 *
 * DORMANT: renders null without a Firebase config (still calls
 * startCloudSync, which no-ops) — zero bytes, zero UI until activated.
 */
export default function CloudLine() {
  const [identity, setIdentity] = useState<CloudIdentity | null>(currentIdentity());
  const [state, setState] = useState<SyncState>(getSyncState());
  const [restore, setRestore] = useState<RestoreInfo | null>(getRestoreInfo());
  // #51: the login button carries a busy state like Settings does — the old
  // always-enabled button let a double-tap race the popup and flash
  // "Login nahi hua" WHILE the first popup was completing.
  const [claimBusy, setClaimBusy] = useState(false);

  useEffect(() => {
    startCloudSync();
    const un1 = onIdentity(setIdentity);
    const un2 = subscribeSync(() => setState(getSyncState()));
    const un3 = subscribeRestore(() => setRestore(getRestoreInfo()));
    return () => {
      un1();
      un2();
      un3();
    };
  }, []);

  if (!identity) return null;

  const initial = (identity.name || identity.email || "A").trim().charAt(0).toUpperCase();

  return (
    <div className="shrink-0 px-4 py-2.5 border-b border-zinc-100 bg-zinc-50/60">
      {restore && (
        <div
          className="mb-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[12.5px] font-semibold text-emerald-800"
          role="status"
        >
          Wapis khush-amdeed! Aap ke {restore.restored} chat{restore.restored === 1 ? "" : "s"} wapis
          aa gaye.
        </div>
      )}
      <div className="flex items-center gap-2.5">
        <span
          className={`shrink-0 w-9 h-9 rounded-full text-white text-[13px] font-bold flex items-center justify-center ${
            identity.anonymous ? "bg-zinc-400" : "bg-emerald-600"
          }`}
          aria-hidden="true"
        >
          {initial}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-zinc-900 leading-tight truncate">
            {identity.anonymous
              ? "Mehmaan session"
              : identity.name || identity.email || "Mera khata"}
          </p>
          <StatusLine state={state} identity={identity} />
        </div>
        {identity.anonymous ? (
          <button
            onClick={() => {
              setClaimBusy(true);
              void acceptOfferDirect().finally(() => setClaimBusy(false));
            }}
            disabled={claimBusy}
            className="shrink-0 h-11 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-[13px] font-bold transition flex items-center gap-1.5"
            aria-label="Google se 1 tap login karein — documents hamesha ke liye mehfooz"
          >
            {claimBusy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            Google se login
          </button>
        ) : (
          <button
            onClick={() => {
              // #51: a FAILED logout no longer announces success —
              // signOutIdentity tells the truth now.
              void signOutIdentity().then((ok) => {
                if (ok) {
                  flashDeliveryPill("Logout ho gaya — aap ka data is phone par mehfooz hai.", 4500);
                } else {
                  flashDeliveryPill("Logout nahi hua — internet check kar ke dobara koshish karein.", 4500);
                }
              });
            }}
            className="shrink-0 h-11 w-11 rounded-xl flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Logout"
            aria-label="Logout — session khatam karein"
          >
            <LogOut className="w-[17px] h-[17px]" />
          </button>
        )}
      </div>
    </div>
  );
}

function StatusLine({ state, identity }: { state: SyncState; identity: CloudIdentity }) {
  if (identity.anonymous) {
    return (
      <p className="text-[11px] text-zinc-400 font-medium leading-tight">
        Sirf is phone par — login karein to sab phones par milenge
      </p>
    );
  }
  if (state === "syncing") {
    return (
      <p className="text-[11px] text-zinc-500 font-medium leading-tight flex items-center gap-1.5">
        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> Sync ho raha hai…
      </p>
    );
  }
  if (state === "synced") {
    return (
      <p className="text-[11px] text-emerald-600 font-semibold leading-tight flex items-center gap-1.5">
        <Cloud className="w-3.5 h-3.5" aria-hidden="true" /> Cloud par mehfooz
      </p>
    );
  }
  if (state === "offline" || state === "error") {
    return (
      <button
        onClick={retrySync}
        className="text-[11px] text-amber-600 font-semibold leading-tight flex items-center gap-1.5 hover:underline"
        aria-label="Sync rukka hua — dobara koshish karein"
      >
        <CloudOff className="w-3.5 h-3.5" aria-hidden="true" /> Sync rukka hua — dobara koshish
      </button>
    );
  }
  return null;
}
