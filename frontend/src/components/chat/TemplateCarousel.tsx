"use client";

import { useMemo, useRef } from "react";
import { Check, LayoutTemplate, Loader2 } from "lucide-react";
import type { TemplateDef } from "@/lib/api";

/**
 * TemplateCarousel — STEP 1 OF THE STRICT UX FLOW (the visual template
 * selection). Rendered under the AI's message when the new-document flow
 * opens (<show_templates/>); one horizontal row of REAL A4 thumbnails —
 * each card renders the template's actual html scaled down, so the card IS
 * the document the teacher will get. One tap sets the base HTML/CSS the
 * author engine builds on.
 */

interface TemplateCarouselProps {
  templates: TemplateDef[];
  /** The picked template id (the pick rides every turn until a document
   *  lands) — the picked card shows the check. */
  pickedId?: string | null;
  busy?: boolean;
  onPick: (t: TemplateDef) => void;
}

const THUMB_W = 132; // card width in px
const A4_W = 794; // 210mm at 96dpi
const THUMB_SCALE = THUMB_W / A4_W;

export default function TemplateCarousel({
  templates,
  pickedId,
  busy = false,
  onPick,
}: TemplateCarouselProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  const docs = useMemo(
    () =>
      templates.map((t) => ({
        t,
        doc: t.html,
      })),
    [templates]
  );

  if (!templates.length) {
    return (
      <div className="mt-1.5 w-full max-w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-3 flex items-center gap-2 text-xs text-zinc-500 shadow-sm">
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        Designs load horey hain… (fetching the template designs)
      </div>
    );
  }

  return (
    <div className="mt-1.5 w-full max-w-full rounded-xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center gap-1.5 px-3 pt-2.5 pb-1">
        <LayoutTemplate className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        <p className="text-[11px] font-bold text-zinc-700">
          Ek design chunein — yahi aap ka document banega
        </p>
        <span className="text-[10px] text-zinc-400 font-medium hidden sm:inline">
          (Pick a design — tap one)
        </span>
      </div>
      <div
        ref={rowRef}
        className="flex gap-2.5 overflow-x-auto px-3 pb-3 pt-1 sd-chat-scroll"
        role="listbox"
        aria-label="Visual templates — pick the design of your document"
      >
        {docs.map(({ t }) => {
          const picked = pickedId === t.id;
          return (
            <button
              key={t.id}
              role="option"
              aria-selected={picked}
              disabled={busy}
              onClick={() => onPick(t)}
              title={t.description}
              className={`group shrink-0 text-left rounded-xl border-2 transition disabled:opacity-60 ${
                picked
                  ? "border-zinc-900 shadow-md"
                  : "border-zinc-200 hover:border-zinc-500 hover:shadow-sm"
              }`}
              style={{ width: THUMB_W }}
            >
              {/* The REAL template html, scaled down — the thumbnail is the
                  document, never a placeholder icon. */}
              <div
                className="relative w-full overflow-hidden rounded-t-[10px] bg-zinc-100"
                style={{ height: Math.round(1123 * THUMB_SCALE * 0.72) }}
              >
                <iframe
                  title={`Template preview: ${t.name}`}
                  srcDoc={t.html}
                  sandbox="allow-same-origin"
                  scrolling="no"
                  tabIndex={-1}
                  aria-hidden="true"
                  style={{
                    width: `${A4_W}px`,
                    height: `${Math.round(1123 * 0.72)}px`,
                    border: "0",
                    transform: `scale(${THUMB_SCALE})`,
                    transformOrigin: "top left",
                    pointerEvents: "none",
                    display: "block",
                  }}
                />
                {picked && (
                  <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-zinc-900 text-white flex items-center justify-center shadow">
                    <Check className="w-3 h-3" />
                  </span>
                )}
              </div>
              <div className="px-2 py-1.5">
                <p className="text-[11px] font-bold text-zinc-800 leading-tight truncate">
                  {t.name}
                </p>
                <p className="text-[9.5px] text-zinc-400 font-medium uppercase tracking-wide">
                  {t.category}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
