"use client";

import { useState } from "react";
import {
  Copy,
  FileText,
  LayoutTemplate,
  Loader2,
  X,
} from "lucide-react";
import {
  createSavedTemplate,
  type FormatSuggestion,
  type SavedTemplateRecord,
} from "@/lib/api";

/**
 * SaveFormatCard — THE FORMAT COPIER'S OFFER CARD (P1). The detect endpoint
 * read a page photo (or an approved batch's transcription); this card shows
 * the suggestion honestly (name, sections with marks hints, styling hints,
 * the engine's Roman Urdu notes) and offers: Save karein — or use it right
 * now without saving. All copy Roman Urdu, big 44px buttons, mobile-first.
 */

interface SaveFormatCardProps {
  suggestion: FormatSuggestion;
  /** The page photo the suggestion came from (a small honest thumbnail). */
  sourceImage?: string;
  /** Fired after the save landed — the chat shows its toast and clears. */
  onSaved?: (t: SavedTemplateRecord) => void;
  onDismiss?: () => void;
  /** "Nahi, sirf abhi use karein" — ride the format THIS turn, no save. */
  onUseNow?: (s: FormatSuggestion) => void;
}

/** Human styling hints from the detected knobs ("2 columns") — defensive:
 *  unknown shapes never crash the card, absent knobs never invent text. */
function stylingHints(styling: Record<string, unknown> | null | undefined): string[] {
  if (!styling || typeof styling !== "object") return [];
  const out: string[] = [];
  if (typeof styling.columns === "number" && styling.columns > 1) {
    out.push(`${styling.columns} columns`);
  }
  if (typeof styling.line_spacing === "number" && styling.line_spacing > 0) {
    out.push(`line spacing ${styling.line_spacing}`);
  }
  if (typeof styling.text_size === "string" && styling.text_size) {
    out.push(`text size ${styling.text_size}`);
  } else if (typeof styling.text_size === "number" && styling.text_size > 0) {
    out.push(`text size ${styling.text_size}`);
  }
  if (typeof styling.font_family === "string" && styling.font_family) {
    out.push(`font: ${styling.font_family}`);
  }
  return out.slice(0, 4);
}

export default function SaveFormatCard({
  suggestion,
  sourceImage,
  onSaved,
  onDismiss,
  onUseNow,
}: SaveFormatCardProps) {
  const [saving, setSaving] = useState(false);
  const [savedTemplate, setSavedTemplate] = useState<SavedTemplateRecord | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const hasDesign = !!(suggestion.base_html && suggestion.base_html.trim());
  // THE HONESTY CHIP: the rules engine (or a weak model read) never poses
  // as a confident copy — "Auto-detect" says so in one word.
  const autoDetect = suggestion.engine === "rules" || !(suggestion.confidence >= 0.5);
  const hints = stylingHints(suggestion.styling);
  const sections = Array.isArray(suggestion.sections) ? suggestion.sections : [];

  async function handleSave() {
    if (saving || savedTemplate) return;
    setSaving(true);
    setErr(null);
    try {
      const { template } = await createSavedTemplate({
        name: suggestion.name_suggestion,
        kind: suggestion.kind === "document" ? "document" : "paper",
        header_json: suggestion.header,
        fonts_json: suggestion.fonts,
        sections_json: suggestion.sections,
        styling_json: suggestion.styling,
        base_html: suggestion.base_html ?? null,
        source: "copied",
      });
      setSavedTemplate(template);
      onSaved?.(template);
    } catch (e) {
      // THE HONEST SURFACE (no auto-retry): the server's detail verbatim.
      setErr(
        e instanceof Error && e.message
          ? e.message
          : "Save nahi hua — dobara koshish karein."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="rounded-xl border border-zinc-300 bg-white shadow-sm overflow-hidden"
      role="region"
      aria-label="Format save karne ka offer"
    >
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-2">
        <span className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
          <LayoutTemplate className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-zinc-900 leading-tight">
            Ye format save karein?
          </p>
          <p className="text-[10.5px] text-zinc-400 font-medium leading-tight">
            Aik dafa save — har baar sirf ek tap
          </p>
        </div>
        <span
          className={`shrink-0 text-[10px] font-bold px-2 py-1 rounded-full border ${
            autoDetect
              ? "bg-amber-50 border-amber-300 text-amber-800"
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}
        >
          {autoDetect ? "Auto-detect" : `Confidence ${Math.round((suggestion.confidence || 0) * 100)}%`}
        </span>
        <button
          onClick={() => onDismiss?.()}
          className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title="Band karein"
          aria-label="Band karein"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-3.5 pb-3 space-y-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          {sourceImage && (
            <img
              src={sourceImage}
              alt="Jis page ka format parha gaya"
              className="w-12 h-12 rounded-lg border border-zinc-200 object-cover shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-zinc-800 break-words flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              {suggestion.name_suggestion}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
                {suggestion.kind === "document" ? "Document" : "Paper"}
              </span>
              {hints.map((h) => (
                <span
                  key={h}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-50 border border-zinc-200 text-zinc-500"
                >
                  {h}
                </span>
              ))}
            </div>
          </div>
        </div>

        {sections.length > 0 && (
          <div className="rounded-lg border border-zinc-200 bg-zinc-50/80 px-3 py-2 space-y-1 max-h-40 overflow-y-auto sd-chat-scroll">
            {sections.map((s, i) => (
              <div key={`${s.title}-${i}`} className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="font-bold text-zinc-700 truncate min-w-0">{s.title}</span>
                {s.marks_hint && (
                  <span className="shrink-0 text-[10.5px] font-semibold text-zinc-400">
                    {s.marks_hint}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {suggestion.notes_roman_urdu && (
          <p className="text-[11.5px] text-zinc-500 italic leading-relaxed">
            &quot;{suggestion.notes_roman_urdu}&quot;
          </p>
        )}

        {!hasDesign && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
            Design nahi bana — sirf format summary save hogi.
          </p>
        )}

        {err && (
          <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2 py-1.5 break-words" role="alert">
            {err}
          </p>
        )}

        {savedTemplate ? (
          <div className="flex items-center gap-2 pt-0.5">
            <span
              className="flex-1 min-w-0 h-11 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-[13px] font-bold flex items-center justify-center gap-1.5"
              role="status"
            >
              <Copy className="w-4 h-4 shrink-0" />
              Save ho gaya ✓
            </span>
            <button
              onClick={() => onDismiss?.()}
              className="shrink-0 h-11 px-4 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-bold transition"
            >
              Band karein
            </button>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-stretch gap-2 pt-0.5">
            <button
              onClick={() => void handleSave()}
              disabled={saving}
              className="flex-1 min-w-0 h-11 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[13px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Copy className="w-4 h-4 shrink-0" />
              )}
              Save karein
            </button>
            <button
              onClick={() => (onUseNow ? onUseNow(suggestion) : onDismiss?.())}
              disabled={saving}
              className="flex-1 min-w-0 h-11 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 hover:border-zinc-500 text-zinc-800 text-[12px] font-bold transition disabled:opacity-60"
            >
              Nahi, sirf abhi use karein
            </button>
            <button
              onClick={() => onDismiss?.()}
              disabled={saving}
              className="sm:shrink-0 h-11 px-4 rounded-lg text-zinc-400 hover:text-zinc-700 text-xs font-bold transition disabled:opacity-60"
            >
              Abhi nahi
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
