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
 * ModelPickerSheet — concise, punchy selector for Chat, Paper (including
 * Gemini 3.5, 3.6, 3.7, 3.8, 3.1 Lite, and 4), and Reasoning Depth.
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

  const renderGrid = (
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
          }}
          className={`w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left border transition cursor-pointer ${
            active
              ? "border-zinc-900 bg-zinc-900 text-white shadow-sm"
              : "border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-300 text-zinc-900"
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold leading-tight truncate">{m.label}</span>
            <span
              className={`block text-[11px] leading-snug mt-0.5 truncate ${
                active ? "text-zinc-300" : "text-zinc-500"
              }`}
            >
              {m.desc}
            </span>
          </span>
          {active && <Check className="w-4 h-4 shrink-0 text-emerald-400" />}
        </button>
      );
    });

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Models"
    >
      <button
        aria-label="Close models"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 cursor-default"
        tabIndex={-1}
      />
      <div className="relative w-full sm:w-[560px] max-h-[86vh] overflow-y-auto sd-chat-scroll rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl p-4 pb-[max(16px,env(safe-area-inset-bottom))] animate-pop-in">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="font-bold text-[15px] text-zinc-900 leading-tight">Models</h2>
            <p className="text-[11.5px] text-zinc-500 mt-0.5">
              Pick speed and quality for chat and paper generation.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Sparkles className="w-4 h-4 text-emerald-600" />
          <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
            Paper
          </span>
        </div>
        <div role="radiogroup" aria-label="Paper model" className="grid sm:grid-cols-2 gap-1.5 mb-4">
          {renderGrid(PAPER_MODELS, paperModel, onPickPaper)}
        </div>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Brain className="w-4 h-4 text-emerald-600" />
          <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
            Chat
          </span>
        </div>
        <div role="radiogroup" aria-label="Chat model" className="grid sm:grid-cols-2 gap-1.5 mb-4">
          {renderGrid(CHAT_MODELS, chatModel, onPickChat)}
        </div>

        {onPickThinking && (
          <>
            <div className="flex items-center gap-1.5 mb-1.5">
              <Brain className="w-4 h-4 text-emerald-600" />
              <span className="text-[11px] font-bold text-zinc-600 uppercase tracking-wide">
                Depth
              </span>
            </div>
            <div role="radiogroup" aria-label="Reasoning depth" className="grid grid-cols-3 gap-1.5">
              {THINKING_LEVELS.map((t) => {
                const active = t.id === thinkingLevel;
                return (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={active}
                    onClick={() => onPickThinking(t.id)}
                    title={t.desc}
                    className={`min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-1.5 text-left border transition cursor-pointer ${
                      active
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-900"
                    }`}
                  >
                    <span className="text-[12px] font-bold leading-tight truncate">{t.label}</span>
                    {active && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />}
                  </button>
                );
              })}
            </div>
          </>
        )}

        <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2">
          <p className="text-[11px] text-zinc-500 font-medium truncate">
            <span className="font-bold text-zinc-800">{paperModelLabel(paperModel)}</span> ·{" "}
            <span className="font-bold text-zinc-800">{chatModelLabel(chatModel)}</span> ·{" "}
            <span className="font-bold text-zinc-800">{thinkingLevelLabel(thinkingLevel)}</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[12px] font-bold shrink-0 transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
