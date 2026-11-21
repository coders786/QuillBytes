"use client";

import {
  FileText,
  Loader2,
  PlayCircle,
  Sparkles,
  X,
} from "lucide-react";
import type { TopicRadarItem } from "@/lib/api";

/**
 * ReferenceCard — THE LEAN WEB SEARCH IN THE WORKFLOW (#71, user mandate:
 * "run a targeted web search for relevant open study PDFs/worksheets and
 * YouTube lectures/explainers on that exact topic so the teacher can pull
 * reference material or video explanations right inside the workflow").
 *
 * Fires after a paper lands (topic from the paper's own header/intake) and
 * renders the open web's study material as big one-tap doors: [Video
 * dekhein] and [Worksheet kholein]. METADATA ONLY by construction — the
 * server stores nothing but title/url/excerpt (the zero-bloat law), so
 * this card leaves no archive behind. All copy Roman Urdu, 44px+ targets,
 * mobile-first.
 */
export default function ReferenceCard({
  topic,
  videos,
  pdfs,
  loading,
  cached,
  onDismiss,
}: {
  topic: string;
  videos: TopicRadarItem[];
  pdfs: TopicRadarItem[];
  loading: boolean;
  cached?: boolean;
  onDismiss?: () => void;
}) {
  const empty = !loading && videos.length === 0 && pdfs.length === 0;
  if (empty) return null; // an empty radar shows nothing — never a blank card

  return (
    <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-1.5">
        <Sparkles className="w-5 h-5 text-amber-500 shrink-0" strokeWidth={2.25} />
        <p className="flex-1 min-w-0 text-[15px] font-bold text-zinc-900 leading-snug">
          {loading
            ? "Is topic ke liye reference dhoond raha hoon…"
            : `Is topic ke liye reference — ${topic.slice(0, 60)}`}
        </p>
        {onDismiss && (
          <button
            onClick={onDismiss}
            className="w-9 h-9 shrink-0 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Card chhupayein"
            aria-label="Reference card band karein"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      {loading ? (
        <div className="px-4 pb-4 pt-2 flex items-center gap-2 text-[14px] text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Web se videos aur worksheets…
        </div>
      ) : (
        <div className="px-3 pb-3.5 pt-1.5 space-y-2">
          {videos.length > 0 && (
            <div className="space-y-1.5">
              {videos.slice(0, 3).map((v) => (
                <a
                  key={v.url}
                  href={v.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 min-h-[52px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 active:scale-[0.99] transition"
                  title="Video kholein — YouTube"
                >
                  <span className="w-9 h-9 shrink-0 rounded-lg bg-red-50 text-red-600 flex items-center justify-center">
                    <PlayCircle className="w-5 h-5" strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-semibold text-zinc-800 leading-snug line-clamp-2">
                      {v.title || "YouTube lesson"}
                    </span>
                    <span className="block text-[12.5px] text-zinc-400 mt-0.5">
                      Video dekhein — YouTube
                    </span>
                  </span>
                </a>
              ))}
            </div>
          )}
          {pdfs.length > 0 && (
            <div className="space-y-1.5">
              {pdfs.slice(0, 3).map((p) => (
                <a
                  key={p.url}
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 min-h-[52px] px-3 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 active:scale-[0.99] transition"
                  title="Worksheet/notes kholein"
                >
                  <span className="w-9 h-9 shrink-0 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <FileText className="w-5 h-5" strokeWidth={2} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-semibold text-zinc-800 leading-snug line-clamp-2">
                      {p.title || "Worksheet"}
                    </span>
                    <span className="block text-[12.5px] text-zinc-400 mt-0.5">
                      Worksheet/notes kholein
                    </span>
                  </span>
                </a>
              ))}
            </div>
          )}
          <p className="text-[11.5px] text-zinc-400 px-1 pt-0.5">
            {cached ? "Cache se (foran, sasta) · " : ""}Web se — naye tab mein khulega · kuch bhi archive nahi hota
          </p>
        </div>
      )}
    </div>
  );
}
