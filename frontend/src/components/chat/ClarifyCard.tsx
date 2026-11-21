"use client";

import { useState } from "react";
import { HelpCircle, Send } from "@/components/icons";

/**
 * ClarifyCard — THE FREE CLARITY CARD (2026-11-17, #46).
 *
 * User mandate: "for docs that are something else give AI also the voice
 * Golu to pop Questions to answer for clarity." When the teacher's ask fits
 * NO template shelf, Golu asks his OWN questions (up to 3, parsed from the
 * model's <clarify> block server-side). The answers ride back into the chat
 * as one composed message — the engine builds with them.
 */

export interface ClarifyQuestion {
  label: string;
  placeholder: string;
}

export default function ClarifyCard({
  questions,
  busy,
  onSubmit,
}: {
  questions: ClarifyQuestion[];
  busy: boolean;
  /** One tap — the composed "label: answer" message sends as the teacher. */
  onSubmit: (composed: string) => void;
}) {
  const [answers, setAnswers] = useState<Record<number, string>>({});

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
      aria-label="Golu ke sawalat"
    >
      <div className="flex items-center gap-2.5 px-3.5 pt-3 pb-1.5">
        <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
          <HelpCircle className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[14.5px] font-bold text-zinc-900 leading-tight">
            Golu ke sawalat
          </p>
          <p className="text-[11px] text-zinc-400 font-medium">
            Jawab dein — phir document ban jayega
          </p>
        </div>
      </div>
      <div className="px-3.5 pb-1 space-y-2.5">
        {questions.map((q, i) => (
          <label key={`${i}-${q.label}`} className="block">
            <span className="block text-[13.5px] font-semibold text-zinc-700 pb-1">
              {q.label}
            </span>
            <input
              value={answers[i] || ""}
              onChange={(e) => setAnswers((prev) => ({ ...prev, [i]: e.target.value }))}
              placeholder={q.placeholder || "Likhein…"}
              className="w-full h-11 rounded-xl border border-zinc-200 bg-white px-3 text-[15px] text-zinc-900 placeholder:text-zinc-300 focus:outline-none focus:border-zinc-400 transition"
              aria-label={q.label}
            />
          </label>
        ))}
      </div>
      <div className="p-3 pt-2">
        <button
          onClick={send}
          disabled={busy || filled === 0}
          className="w-full h-12 rounded-xl bg-zinc-900 hover:bg-zinc-800 active:bg-zinc-950 text-white text-[14px] font-bold flex items-center justify-center gap-2 transition disabled:opacity-40"
          title="Jawab bhejein — Golu isi par kaam shuru karega"
        >
          <Send className="w-4 h-4" />
          <span>Jawab bhejein</span>
        </button>
      </div>
    </div>
  );
}
