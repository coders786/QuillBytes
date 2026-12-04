"use client";

import { useEffect } from "react";
import { Brain, Check, Sparkles, X } from "@/components/icons";
import {
  CHAT_MODELS,
  DEFAULT_THINKING_LEVEL,
  PAPER_MODELS,
  THINKING_LEVELS,
  chatModelLabel,
  paperModelLabel,
  thinkingLevelLabel,
  type ChatModelOption,
} from "@/lib/api";

/**
 * ModelPickerSheet — THE VISIBLE SMART ENGINE & THINKING SELECTOR.
 * Opens from the header's brain chip and lets the teacher configure:
 *   - Chat brain (Auto Smart Hybrid / Gemini 4 Hydrogen / 3.1 Flash-Lite)
 *   - Paper engine (Auto Hybrid / Paper 4 Hydrogen / Paper 3.1 Flash-Lite)
 *   - Smart Thinking Depth (Auto Smart / Minimal / Low / Medium / High / Extra High)
 */
export default function ModelPickerSheet({
  open,
  chatModel,
  paperModel,
  thinkingLevel = DEFAULT_THINKING_LEVEL,
  onPickChat,
  onPickPaper,
  onPickThinking,
  onClose,
}: {
  open: boolean;
  chatModel: string;
  paperModel: string;
  thinkingLevel?: string;
  onPickChat: (id: string) => void;
  onPickPaper: (id: string) => void;
  onPickThinking?: (id: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const rows = (
    models: ChatModelOption[],
    picked: string,
    onPick: (id: string) => void
  ) =>
    models.map((m) => {
      const active = m.id === picked;
      return (
        <button
          key={m.id}
          role="radio"
          aria-checked={active}
          onClick={() => {
            onPick(m.id);
            onClose();
          }}
          className={`w-full min-h-[52px] px-3 py-2 rounded-xl flex items-center gap-3 text-left border transition ${
            active
              ? "border-zinc-900 bg-zinc-900 text-white"
              : "border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-900"
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold leading-tight">{m.label}</span>
            <span
              className={`block text-[11px] font-medium leading-snug mt-0.5 ${
                active ? "text-zinc-300" : "text-zinc-500"
              }`}
            >
              {m.desc}
            </span>
          </span>
          {active && <Check className="w-4 h-4 shrink-0" />}
        </button>
      );
    });

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Model selector"
    >
      <button
        aria-label="Model selector band karein"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 cursor-default"
        tabIndex={-1}
      />
      <div className="relative w-full sm:w-[490px] max-h-[86vh] overflow-y-auto sd-chat-scroll rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl p-4 pb-[max(16px,env(safe-area-inset-bottom))] animate-pop-in">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="flex-1 font-bold text-[15px] text-zinc-900">
            Assistant Speed &amp; Style
          </h2>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-[12px] text-zinc-500 leading-relaxed mb-3">
          Smart Auto keeps web search, chat, and paper creation fast and free-tier friendly, using deeper vision only for photos and scanned PDFs.
        </p>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Brain className="w-4 h-4 text-emerald-600" />
          <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
            Assistant mode — chatting &amp; planning
          </span>
        </div>
        <div role="radiogroup" aria-label="Chat assistant mode" className="grid gap-1.5 mb-4">
          {rows(CHAT_MODELS, chatModel, onPickChat)}
        </div>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Sparkles className="w-4 h-4 text-emerald-600" />
          <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
            Paper writing — questions &amp; layout
          </span>
        </div>
        <div role="radiogroup" aria-label="Paper writing mode" className="grid gap-1.5 mb-4">
          {rows(PAPER_MODELS, paperModel, onPickPaper)}
        </div>

        {onPickThinking && (
          <>
            <div className="flex items-center gap-1.5 mb-1.5">
              <Brain className="w-4 h-4 text-emerald-600" />
              <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
                Thoughtfulness — speed vs extra checking
              </span>
            </div>
            <div role="radiogroup" aria-label="Thoughtfulness depth" className="grid grid-cols-2 gap-1.5">
              {THINKING_LEVELS.map((t) => {
                const active = t.id === thinkingLevel;
                return (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={active}
                    onClick={() => onPickThinking(t.id)}
                    title={t.desc}
                    className={`min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left border transition ${
                      active
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-900"
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-[12px] font-bold leading-tight truncate">
                        {t.label}
                      </span>
                    </span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <p className="text-[11px] text-zinc-500 font-medium leading-relaxed mt-3">
          Active: <span className="font-bold text-zinc-700">{chatModelLabel(chatModel)}</span> ·{" "}
          <span className="font-bold text-zinc-700">{paperModelLabel(paperModel)}</span> ·{" "}
          <span className="font-bold text-zinc-700">{thinkingLevelLabel(thinkingLevel)}</span>
        </p>
      </div>
    </div>
  );
}
