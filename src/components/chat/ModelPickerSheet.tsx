"use client";

import { useEffect, useState } from "react";
import { Brain, Check, KeyRound, Sparkles, Volume2, X } from "@/components/icons";
import {
  CHAT_MODELS,
  DEFAULT_THINKING_LEVEL,
  DEFAULT_VOICE_MODEL,
  PAPER_MODELS,
  THINKING_LEVELS,
  VOICE_MODELS,
  chatModelLabel,
  getGroqByokKey,
  paperModelLabel,
  thinkingLevelLabel,
  voiceModelLabel,
  type ChatModelOption,
} from "@/lib/api";

/**
 * ModelPickerSheet — concise, structured selector for Paper, Chat,
 * Voice Live, and Dynamic Thinking Depth.
 */
export default function ModelPickerSheet({
  open,
  chatModel,
  paperModel,
  voiceModel = DEFAULT_VOICE_MODEL,
  thinkingLevel = DEFAULT_THINKING_LEVEL,
  onPickChat,
  onPickPaper,
  onPickVoice,
  onPickThinking,
  onOpenGroqKey,
  onClose,
}: {
  open: boolean;
  chatModel: string;
  paperModel: string;
  voiceModel?: string;
  thinkingLevel?: string;
  onPickChat: (id: string) => void;
  onPickPaper: (id: string) => void;
  onPickVoice?: (id: string) => void;
  onPickThinking?: (id: string) => void;
  onOpenGroqKey?: () => void;
  onClose: () => void;
}) {
  const [hasGroqKey, setHasGroqKey] = useState(false);

  useEffect(() => {
    if (!open) return;
    const syncKey = () => setHasGroqKey(Boolean(getGroqByokKey()));
    syncKey();
    window.addEventListener("sd-groq-key-change", syncKey);
    window.addEventListener("storage", syncKey);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("sd-groq-key-change", syncKey);
      window.removeEventListener("storage", syncKey);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isOssSelected = paperModel === "openai/gpt-oss-120b";

  const renderGrid = (
    models: ChatModelOption[],
    picked: string,
    onPick: (id: string) => void
  ) =>
    models.map((m) => {
      const active = m.id === picked;
      const isOss = m.id === "openai/gpt-oss-120b";
      return (
        <button
          key={m.id}
          role="radio"
          aria-checked={active}
          onClick={() => {
            onPick(m.id);
          }}
          className={`w-full min-h-[46px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left border transition cursor-pointer ${
            isOss ? "sm:col-span-2" : ""
          } ${
            active
              ? "border-zinc-900 bg-zinc-900 text-white shadow-sm"
              : "border-zinc-200 bg-white hover:bg-zinc-50 hover:border-zinc-300 text-zinc-900"
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-bold leading-tight truncate">{m.label}</span>
              {m.badge && (
                <span
                  className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold tracking-tight ${
                    active
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/30"
                      : "bg-zinc-100 text-zinc-700 border border-zinc-200"
                  }`}
                >
                  {m.badge}
                </span>
              )}
            </span>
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
      aria-label="Select AI Model"
    >
      <button
        aria-label="Close model selector"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 cursor-default"
        tabIndex={-1}
      />
      <div className="relative w-full sm:w-[600px] max-h-[88vh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-zinc-200 animate-pop-in">
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3 border-b border-zinc-100 shrink-0">
          <div>
            <h2 className="font-bold text-[16px] text-zinc-900 leading-tight">AI Models</h2>
            <p className="text-[12.5px] text-zinc-500 mt-0.5">
              Choose speed and reasoning depth per mode.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-5 py-4 space-y-4">
          <section>
            <div className="flex items-center gap-1.5 mb-2">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                Paper Model
              </span>
            </div>
            <div role="radiogroup" aria-label="Paper model" className="grid sm:grid-cols-2 gap-1.5">
              {renderGrid(PAPER_MODELS, paperModel, onPickPaper)}
            </div>
            {isOssSelected && (
              <div
                className={`mt-2 px-3 py-2 rounded-xl border text-[12px] flex items-center justify-between gap-2 ${
                  hasGroqKey
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                    : "border-amber-200 bg-amber-50/80 text-amber-950"
                }`}
              >
                <span className="font-medium leading-snug">
                  {hasGroqKey
                    ? "Groq key active — GPT-OSS 120B will run for paper generation."
                    : "Add your Groq API key (gsk_...) in Settings to generate papers with GPT-OSS 120B."}
                </span>
                {!hasGroqKey && onOpenGroqKey && (
                  <button
                    type="button"
                    onClick={onOpenGroqKey}
                    className="shrink-0 min-h-[32px] px-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white text-[11.5px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" />
                    Add Groq Key
                  </button>
                )}
              </div>
            )}
          </section>

          <section className="pt-3 border-t border-zinc-100">
            <div className="flex items-center gap-1.5 mb-2">
              <Brain className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                Chat Model
              </span>
            </div>
            <div role="radiogroup" aria-label="Chat model" className="grid sm:grid-cols-2 gap-1.5">
              {renderGrid(CHAT_MODELS, chatModel, onPickChat)}
            </div>
          </section>

          {onPickVoice && (
            <section className="pt-3 border-t border-zinc-100">
              <div className="flex items-center gap-1.5 mb-2">
                <Volume2 className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                  Voice Live Model
                </span>
              </div>
              <div role="radiogroup" aria-label="Voice Live model" className="grid sm:grid-cols-2 gap-1.5">
                {renderGrid(VOICE_MODELS, voiceModel, onPickVoice)}
              </div>
            </section>
          )}

          {onPickThinking && (
            <section className="pt-3 border-t border-zinc-100">
              <div className="flex items-center gap-1.5 mb-2">
                <Brain className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                  Thinking Level
                </span>
              </div>
              <div role="radiogroup" aria-label="Thinking level" className="grid grid-cols-3 gap-1.5">
                {THINKING_LEVELS.map((t) => {
                  const active = t.id === thinkingLevel;
                  return (
                    <button
                      key={t.id}
                      role="radio"
                      aria-checked={active}
                      onClick={() => onPickThinking(t.id)}
                      title={t.desc}
                      className={`min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-1.5 text-left border transition cursor-pointer ${
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-900"
                      }`}
                    >
                      <span className="text-[12.5px] font-semibold leading-tight truncate">{t.label}</span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />}
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        <div className="px-5 py-3 pb-[max(12px,env(safe-area-inset-bottom))] border-t border-zinc-100 bg-zinc-50/60 flex items-center justify-between gap-3 shrink-0">
          <p className="text-[12px] text-zinc-600 font-medium truncate">
            <span className="font-semibold text-zinc-900">{paperModelLabel(paperModel)}</span> ·{" "}
            <span className="font-semibold text-zinc-900">{chatModelLabel(chatModel)}</span> ·{" "}
            <span className="font-semibold text-zinc-900">{voiceModelLabel(voiceModel)}</span> ·{" "}
            <span className="font-semibold text-zinc-900">{thinkingLevelLabel(thinkingLevel)}</span>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-[13px] font-semibold shrink-0 transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
