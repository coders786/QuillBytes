"use client";

import { HelpCircle, Send } from "@/components/icons";

/**
 * ClarifyCard — THE FREE CLARITY CARD (2026-11-17, #46).
 *
 * User mandate: "for docs that are something else give AI also the voice
 * Quill to pop Questions to answer for clarity." When the teacher's ask fits
 * NO template shelf, Quill asks his OWN questions (up to 3, parsed from the
 * model's <clarify> block server-side). The answers ride back into the chat
 * as one composed message — the engine builds with them.
 *
 * #78 THE OPTION CHIPS (user mandate: "make quill ask more questions if
 * there is no source, like which board, if the text is web based"): a
 * question may carry `options` (the board card) — each chip is ONE TAP
 * answer; the text input stays for the custom words. Friction dies: the
 * board question never costs a keyboard.
 */

export interface ClarifyQuestion {
  label: string;
  placeholder: string;
  options?: string[];
}

export default function ClarifyCard({
  questions,
  busy,
  onSubmit,
  answers,
  onAnswer,
  pending,
}: {
  questions: ClarifyQuestion[];
  busy: boolean;
  /** One tap — the composed "label: answer" message sends as the teacher. */
  onSubmit: (composed: string) => void;
  /** #78 THE SURVIVING ANSWERS: the answers live at the page level, NOT in
   *  this card — the card swaps from the live copy to the landed copy the
   *  moment the stream settles, and an answer typed mid-stream used to die
   *  in the swap. One state, both mounts, nothing lost. */
  answers: Record<number, string>;
  onAnswer: (index: number, value: string) => void;
  /** #92 THE ACCEPTED TAP: the teacher submitted while the stream was
   *  settling — the answer is queued at the page level and this button
   *  shows the honest progress instead of falling back to a dead-looking
   *  disabled slab. */
  pending?: boolean;
}) {
  const filled = questions.filter((q, i) => (answers[i] || "").trim()).length;

  const send = () => {
    const parts = questions
      .map((q, i) => {
        const a = (answers[i] || "").trim();
        return a ? `${q.label}: ${a}` : "";
      })
      .filter(Boolean);
    if (!parts.length) return;
    onSubmit(parts.join("\n"));
  };

  return (
    <div
      className="mt-2 w-full max-w-full rounded-2xl border border-zinc-200 bg-white shadow-md overflow-hidden animate-pop-in"
      role="group"
      aria-label="Quill ke sawalat"
    >
      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-1.5">
        <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
          <HelpCircle className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-zinc-900 leading-tight">
            Quill ke sawalat
          </p>
          <p className="text-[12.5px] text-zinc-600 font-medium">
            Jawab dein — phir paper ready ho jayega
          </p>
        </div>
      </div>
      <div className="px-3.5 pb-1 space-y-2.5">
        {questions.map((q, i) => (
          <label key={`${i}-${q.label}`} className="block">
            <span className="block text-[14px] font-semibold text-zinc-800 pb-1">
              {q.label}
            </span>
            {q.options && q.options.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pb-1.5" role="group" aria-label={`${q.label} — options`}>
                {q.options.map((opt) => {
                  const picked = (answers[i] || "").trim() === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onAnswer(i, picked ? "" : opt)}
                      className={`min-h-[42px] px-3.5 rounded-full border text-[13px] font-semibold transition cursor-pointer ${
                        picked
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-300 bg-white text-zinc-800 hover:border-zinc-500 hover:text-zinc-900"
                      }`}
                      aria-pressed={picked}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              value={answers[i] || ""}
              onChange={(e) => onAnswer(i, e.target.value)}
              placeholder={q.placeholder || "Likhein…"}
              className="w-full h-11 rounded-xl border border-zinc-300 bg-white px-3 text-[15px] text-zinc-900 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500 transition"
              aria-label={q.label}
            />
          </label>
        ))}
      </div>
      <div className="p-3 pt-2">
        <button
          onClick={send}
          disabled={busy || pending || filled === 0}
          className="w-full h-12 rounded-xl bg-zinc-900 hover:bg-zinc-800 active:bg-zinc-950 text-white text-[14px] font-bold flex items-center justify-center gap-2 transition disabled:opacity-40"
          title="Send karein — Quill isi par kaam shuru karega"
        >
          {pending ? (
            <span
              className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin shrink-0"
              aria-hidden
            />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>{pending ? "Send ho raha hai…" : "Send karein"}</span>
        </button>
      </div>
    </div>
  );
}
