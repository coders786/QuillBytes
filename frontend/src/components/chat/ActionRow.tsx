"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, MessageCircle, Share2 } from "lucide-react";
import { fetchComposePdf } from "@/lib/api";

function safeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "paper";
}

/**
 * The three paper actions: Download, Share (native share sheet when the
 * device supports sharing files, WhatsApp + download otherwise) and a
 * direct WhatsApp button. The fetched PDF blob is cached and reused across
 * the buttons until the paper is refined (revision changes → refetch).
 */
export default function ActionRow({
  sessionId,
  title,
  revision,
}: {
  sessionId: string;
  title: string;
  /** Changes whenever the paper is refined — busts the cached blob. */
  revision?: string;
}) {
  const [cache, setCache] = useState<{ revision?: string; blob: Blob } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [failed, setFailed] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const ensurePdf = useCallback(async (): Promise<Blob | null> => {
    if (cache && cache.revision === revision) return cache.blob;
    if (preparing) return null;
    setPreparing(true);
    setFailed(false);
    try {
      const blob = await fetchComposePdf(sessionId);
      if (!mountedRef.current) return null;
      setCache({ revision, blob });
      return blob;
    } catch {
      if (mountedRef.current) setFailed(true);
      return null;
    } finally {
      if (mountedRef.current) setPreparing(false);
    }
  }, [cache, preparing, revision, sessionId]);

  const triggerDownload = useCallback(
    (blob: Blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeFileName(title)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    [title]
  );

  const openWhatsApp = useCallback(() => {
    const text = `Here's my paper: ${title}`;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  }, [title]);

  const handleDownload = useCallback(async () => {
    const blob = await ensurePdf();
    if (blob) triggerDownload(blob);
  }, [ensurePdf, triggerDownload]);

  const handleShare = useCallback(async () => {
    const blob = await ensurePdf();
    if (!blob) return;
    const file = new File([blob], `${safeFileName(title)}.pdf`, {
      type: "application/pdf",
    });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        return; // shared through the system sheet — done
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return; // cancelled
        // other failures (e.g. permission denied) — fall through to WhatsApp
      }
    }
    openWhatsApp();
    triggerDownload(blob);
  }, [ensurePdf, openWhatsApp, title, triggerDownload]);

  const handleWhatsApp = useCallback(async () => {
    const blob = await ensurePdf();
    openWhatsApp();
    if (blob) triggerDownload(blob);
  }, [ensurePdf, openWhatsApp, triggerDownload]);

  const buttonCls =
    "inline-flex items-center gap-1.5 rounded-xl border font-semibold text-sm px-4 py-2 transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10 disabled:opacity-60";

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleDownload}
          disabled={preparing}
          className={`${buttonCls} bg-[#18181B] border-transparent text-white hover:scale-[1.01]`}
        >
          {preparing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Download className="w-4 h-4" />
          )}
          {preparing ? "Preparing…" : "Download"}
        </button>
        <button
          type="button"
          onClick={handleShare}
          disabled={preparing}
          className={`${buttonCls} bg-white border-[#E4E4E7] text-[#18181B] hover:border-[#18181B]/30 hover:scale-[1.01]`}
        >
          <Share2 className="w-4 h-4" /> Share
        </button>
        <button
          type="button"
          onClick={handleWhatsApp}
          disabled={preparing}
          className={`${buttonCls} bg-white border-[#E4E4E7] text-[#18181B] hover:border-[#18181B]/30 hover:scale-[1.01]`}
        >
          <MessageCircle className="w-4 h-4" /> WhatsApp
        </button>
      </div>
      {failed && (
        <p className="text-sm text-[#71717A]">Couldn&apos;t prepare the file — try again.</p>
      )}
    </div>
  );
}
