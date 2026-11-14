"use client";

/**
 * THE RETRY CARD (user mandate, 2026-11-15): "a very curated and notified
 * and better UI for re trying when there is an odd status code returned …
 * every and each time the system received a code send a msg and retry."
 *
 * One card per announced code — never a stack of mystery spinners. The
 * teacher sees, in their own two languages: WHAT hit (the verbatim code
 * badge), WHAT is happening (an announced, bounded retry), and HOW FAR ALONG
 * (the attempt dots). A ride that heals fades into the transcript as a small
 * chip on the reply; a ride that ends tells the truth in the rose card with
 * a thumb-reach Try Again. Highlight & Pop amber — a hiccup is a bump in the
 * road, not an alarm.
 */

import { AlertTriangle, Loader2, RefreshCw, WifiOff } from "lucide-react";

export interface RetryNotice {
  key: string;
  /** The verbatim status code (429/503/…); undefined = a network death. */
  code?: number;
  /** The attempt NOW running (2 of 3, 3 of 3). */
  attempt: number;
  max: number;
  /** The engine label that spoke ("Gemini", "The author engine", "Network"). */
  label?: string;
  /** The ride is over — every announced attempt failed. */
  failed?: boolean;
}

function codeLabel(code?: number): string {
  return code === undefined ? "NET" : String(code);
}

export function RetryCard({
  notice,
  onManualRetry,
}: {
  notice: RetryNotice;
  onManualRetry?: () => void;
}) {
  const done = notice.attempt - 1; // attempts already burned
  const dots = Array.from({ length: notice.max }, (_, i) => i);
  const isNet = notice.code === undefined;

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
              {notice.max} attempts — still no luck
              {notice.label ? ` (${notice.label})` : ""}. Neeche Try Again dabaein
              ya thori dair baad bhejein.
            </p>
          </div>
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
          </div>
          <p className="mt-0.5 text-[12.5px] leading-snug text-amber-800">
            {notice.label ? `${notice.label} returned ${notice.code ?? "a network error"}` : "A hiccup on the way"}
            {" — "}retrying automatically. Attempt {notice.attempt} of {notice.max}.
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
          title={`${n.label || "Network"} returned ${n.code ?? "a network error"} — retried automatically`}
        >
          <RefreshCw className="h-3 w-3" aria-hidden />
          {n.code === undefined ? "NET" : n.code} · retry {n.attempt}/{n.max}
        </span>
      ))}
    </div>
  );
}
