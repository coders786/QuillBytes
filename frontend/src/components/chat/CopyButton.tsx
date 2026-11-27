"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "@/components/icons";

/**
 * CopyButton — copy a chat message's text (the teacher's prompt or the
 * agent's reply) to the clipboard. Muted monochrome icon that never shouts;
 * flips to a check with a bilingual stamp for ~1.6s after copying.
 * Falls back to the legacy execCommand path when the async clipboard API
 * is unavailable (older WebViews, non-secure contexts).
 */
export default function CopyButton({
  text,
  label = "Copy",
  className = "",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const onCopy = async () => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked — a silent no-op beats an error toast here */
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void onCopy();
      }}
      title={copied ? "Copied · کاپی ہو گئی" : `${label} · نقل کریں`}
      aria-label={copied ? "Copied" : label}
      className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-semibold transition ${
        copied
          ? "text-zinc-900 bg-zinc-200"
          : "text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100"
      } ${className}`}
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      {copied && <span>Copied ✓</span>}
    </button>
  );
}
