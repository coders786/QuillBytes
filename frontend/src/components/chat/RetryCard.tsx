"use client";

/**
 * THE RETRY CARD (user mandate, 2026-11-15): "a very curated and notified
 * and better UI for re trying when there is an odd status code returned …
 * every and each time the system received a code send a msg and retry."
 *
 * One card per announced code — never a stack of mystery spinners. The
 * teacher sees, in their own two languages: WHAT hit (the verbatim code
 * badge), WHAT is happening (an announced, bounded retry), and HOW FAR ALONG
 * (the attempt dots + a LIVE seconds ticker — the card visibly breathes
 * during a long backoff instead of sitting frozen).
 *
 * THE QUIET EXIT (user mandate, 2026-11-16: "every notification or micro
 * update should disappear after a while… also a X button"): the amber
 * in-flight card dismisses ITSELF after ~12s (the ride continues under the
 * live status line; a new attempt re-announces a fresh card) and every card
 * carries a thumb-reach X. A ride that heals fades into the transcript as a
 * small chip on the reply; a ride that ends tells the truth in the rose card
 * with a thumb-reach Try Again (and its own X). Highlight & Pop amber — a
 * hiccup is a bump in the road, not an alarm.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, WifiOff, X } from "@/components/icons";

export interface RetryNotice {
  key: string;
  /** The verbatim status code (429/503/…); undefined = a network death. */
  code?: number;
  /** The attempt NOW running (2 of 3, 3 of 3). */
  attempt: number;
  max: number;
  /** The engine label that spoke ("Gemini", "Engine 3.5-flash→3.7-flash",
   *  "The author engine", "Network"). */
  label?: string;
  /** The ride is over — every announced attempt failed. */
  failed?: boolean;
  /** The ride's honest words (#58) — the same simple-language line the
   *  banner below the composer carries, so the card never speaks jargon. */
  reason?: string;
}

/** How long an in-flight amber card stays on stage before it leaves on its
 *  own. The turn's live status line keeps the heartbeat after it goes. */
const AMBER_LINGER_MS = 12000;

function codeLabel(code?: number): string {
  return code === undefined ? "NET" : String(code);
}

export function RetryCard({
  notice,
  onManualRetry,
  onDismiss,
}: {
  notice: RetryNotice;
  onManualRetry?: () => void;
  onDismiss?: (key: string) => void;
}) {
  const done = notice.attempt - 1; // attempts already burned
  const dots = Array.from({ length: notice.max }, (_, i) => i);
  const isNet = notice.code === undefined;

  // THE LIVE TICKER: seconds spent on THIS attempt, ticking every second —
  // the honest proof the ride is still moving during a long backoff.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (notice.failed) return;
    const t = window.setInterval(() => setTick((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [notice.key, notice.failed]);

  // THE QUIET EXIT: the in-flight card leaves the stage on its own — the
  // retry itself continues (the chips on the landed reply keep the story).
  useEffect(() => {
    if (notice.failed || !onDismiss) return;
    const t = window.setTimeout(() => onDismiss(notice.key), AMBER_LINGER_MS);
    return () => window.clearTimeout(t);
    // re-arm per notice — a fresh attempt is a fresh card with a fresh window
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice.key]);

  if (notice.failed) {
    return (
      <div
        className="w-full max-w-[92%] rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2.5 shadow-sm animate-fade-up"
        role="alert"
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-100">
            <AlertTriangle className="h-4 w-4 text-rose-600" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="rounded-md border border-rose-300 bg-white px-1.5 py-0.5 font-mono text-[11px] font-bold text-rose-700">
                {codeLabel(notice.code)}
              </span>
              <span className="text-[13px] font-bold text-rose-800">
                {notice.max} koshish, phir bhi ruk gaya
              </span>
            </div>
            <p className="mt-0.5 text-[12.5px] leading-snug text-rose-700">
              {notice.reason
                ? notice.reason
                : <>
                  {notice.max} koshish ke baad bhi ruk gaya
                  {notice.label ? ` (${notice.label})` : ""}. Neeche Try Again dabayein
                  ya thori dair baad bhejein.
                </>
              }
            </p>
          </div>
          {onDismiss && (
            <button
              onClick={() => onDismiss(notice.key)}
              className="shrink-0 w-8 h-8 -mr-1 -mt-1 rounded-lg flex items-center justify-center text-rose-400 hover:text-rose-700 hover:bg-rose-100 transition"
              title="Band karein"
              aria-label="Retry card band karein"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {onManualRetry && (
          <button
            onClick={onManualRetry}
            className="mt-2 ml-9 inline-flex h-9 items-center gap-1.5 rounded-full bg-rose-600 px-4 text-[12.5px] font-bold text-white shadow-sm transition hover:bg-rose-700 active:scale-[0.98]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Try Again
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="w-full max-w-[92%] rounded-2xl border border-amber-200 bg-[#FEF3C7] px-3 py-2.5 shadow-sm animate-fade-up"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-100">
          {isNet ? (
            <WifiOff className="h-4 w-4 text-amber-700" aria-hidden />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin text-amber-700" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-md border border-amber-300 bg-white/80 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-800">
              {codeLabel(notice.code)}
            </span>
            <span className="text-[13px] font-bold text-amber-900">
              Thoda ruk kar dobara bhej rahe hain
            </span>
            <span className="ml-auto shrink-0 rounded-full bg-white/70 px-2 py-0.5 font-mono text-[10.5px] font-bold text-amber-700 tabular-nums">
              {tick}s
            </span>
          </div>
          <p className="mt-0.5 text-[12.5px] leading-snug text-amber-800">
            {notice.code === 429
              ? // THE QUOTA WORDING (#58): "resource exhausted" is a velocity
                // window, not a network lie — the card says what it is.
                "Gemini ki quota limit lagi — thora ruk kar khud dobara bhej rahe hain"
              : notice.label
                ? `${notice.label} ne ${notice.code ?? "network masla"} diya`
                : "Network mein thori si gadbad"}
            {" — "}
            {notice.code === 429
              ? `Koshish ${notice.attempt} / ${notice.max}.`
              : `khud dobara bhej rahe hain. Koshish ${notice.attempt} / ${notice.max}.`}
          </p>
          <div className="mt-1.5 flex items-center gap-1" aria-hidden>
            {dots.map((i) => (
              <span
                key={i}
                className={
                  i < done
                    ? "h-1.5 w-5 rounded-full bg-amber-500"
                    : i === done
                      ? "h-1.5 w-5 rounded-full bg-amber-600 animate-pulse"
                      : "h-1.5 w-5 rounded-full bg-amber-200"
                }
              />
            ))}
          </div>
        </div>
        {onDismiss && (
          <button
            onClick={() => onDismiss(notice.key)}
            className="shrink-0 w-8 h-8 -mr-1 -mt-1 rounded-lg flex items-center justify-center text-amber-500 hover:text-amber-800 hover:bg-amber-100 transition"
            title="Band karein — retry chalta rahega"
            aria-label="Retry card band karein"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

/** The compact record of a ride that healed — one chip on the reply, honest
 *  but quiet: the bumps happened, the document came anyway. */
export function RetryChips({ notices }: { notices: RetryNotice[] }) {
  if (!notices.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {notices.map((n) => (
        <span
          key={n.key}
          className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-[#FEF3C7] px-2 py-0.5 text-[10.5px] font-semibold text-amber-800"
          title={`${n.label || "Network"} ne ${n.code ?? "network masla"} diya — khud retry ho gaya`}
        >
          <RefreshCw className="h-3 w-3" aria-hidden />
          {n.code === undefined ? "NET" : n.code} · retry {n.attempt}/{n.max}
        </span>
      ))}
    </div>
  );
}
