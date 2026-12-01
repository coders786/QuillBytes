"use client";

import { useEffect } from "react";
import { Brain, Check, Search, Sparkles, X } from "@/components/icons";
import {
  CHAT_MODELS,
  PAPER_MODELS,
  RESEARCH_MODELS,
  chatModelLabel,
  paperModelLabel,
  researchModelLabel,
  type ChatModelOption,
} from "@/lib/api";

/**
 * ModelPickerSheet — THE VISIBLE MODEL SELECTOR (#96, user mandate: "add a
 * model selector because only gemini lite is breaking in thinking, source
 * and model papers gathering, probability calculation, a certain paper
 * format"). The pickers existed but lived buried in Settings ▸ AI Key ▸
 * Advanced — a teacher hitting lite's limits had no discoverable way to
 * reach for a stronger brain. This sheet opens from the header's brain
 * chip in ONE tap and carries the brains with honest descriptions:
 *   - Chat brain — the talker/planner on every turn.
 *   - Paper engine — the writer of papers and documents.
 *   - Research engine — THE GPT-OSS GROUP (2026-12, the dropdown law):
 *     the Groq brains behind the research door (browser search + Python
 *     probability math + the A4 sheet). A pick here rides the
 *     /research/report ladder — it never touches the Gemini chat/paper
 *     loops, so the group only offers engines that REALLY run.
 * Each row is a 44px+ touch target with the label, the plain-language
 * trade-off, and the check on the live pick. The picks persist through
 * the SAME stores Settings uses (sd_chat_model / sd_paper_model /
 * sd_research_model), so the two doors can never disagree.
 */
export default function ModelPickerSheet({
  open,
  chatModel,
  paperModel,
  researchModel,
  onPickChat,
  onPickPaper,
  onPickResearch,
  onClose,
}: {
  open: boolean;
  chatModel: string;
  paperModel: string;
  researchModel: string;
  onPickChat: (id: string) => void;
  onPickPaper: (id: string) => void;
  onPickResearch: (id: string) => void;
  onClose: () => void;
}) {
  // Esc closes — the keyboard law every sheet in the app follows.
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
              className={`block text-[11px] font-medium leading-tight truncate ${
                active ? "text-zinc-300" : "text-zinc-400"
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
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Model selector">
      <button
        aria-label="Model selector band karein"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 cursor-default"
        tabIndex={-1}
      />
      <div className="relative w-full sm:w-[480px] max-h-[86vh] overflow-y-auto sd-chat-scroll rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl p-4 pb-[max(16px,env(safe-area-inset-bottom))] animate-pop-in">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="flex-1 font-bold text-[15px] text-zinc-900">Quill ke brains</h2>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
            aria-label="Band karein"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-[11.5px] text-zinc-400 font-medium leading-relaxed mb-3">
          Default har kaam ke liye sahi hai — jab kaam bhaari ho (soch, sources, guess paper
          math, mushkil format) to behtar brain chunein.
        </p>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Brain className="w-4 h-4 text-zinc-500" />
          <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">
            Chat brain — baat karta hai, plan banata hai
          </span>
        </div>
        <div role="radiogroup" aria-label="Chat brain" className="grid gap-1.5 mb-4">
          {rows(CHAT_MODELS, chatModel, onPickChat)}
        </div>

        <div className="flex items-center gap-1.5 mb-1.5">
          <Sparkles className="w-4 h-4 text-zinc-500" />
          <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">
            Paper engine — paper likhta hai
          </span>
        </div>
        <div role="radiogroup" aria-label="Paper engine" className="grid gap-1.5">
          {rows(PAPER_MODELS, paperModel, onPickPaper)}
        </div>

        <div className="flex items-center gap-1.5 mb-1.5 mt-4">
          <Search className="w-4 h-4 text-zinc-500" />
          <span className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide">
            Research engine — research report ka brain (GPT-OSS)
          </span>
        </div>
        <div role="radiogroup" aria-label="Research engine" className="grid gap-1.5">
          {rows(RESEARCH_MODELS, researchModel, onPickResearch)}
        </div>

        <p className="text-[11px] text-zinc-400 font-medium leading-relaxed mt-3">
          Abhi: chat <span className="font-bold text-zinc-600">{chatModelLabel(chatModel)}</span> ·
          paper <span className="font-bold text-zinc-600">{paperModelLabel(paperModel)}</span> ·
          research <span className="font-bold text-zinc-600">{researchModelLabel(researchModel)}</span>
        </p>
      </div>
    </div>
  );
}
