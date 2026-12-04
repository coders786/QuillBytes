"use client";

import { useMemo, useState } from "react";
import { ListChecks, SendHorizontal } from "@/components/icons";
import type { PanelData, PanelQuestion } from "@/lib/api";

/**
 * QuestionPanel — the interrogation panel (user mandate: "add an
 * interrogation panel, it pops as a msg from AI to select or enter options
 * or things"). The agent's ask_details — and the MANDATORY interrogate
 * skill (user mandate: "an interrogate system which is mandatory before
 * making a document, the AI personalizes the interrogation msg") — pop up
 * as interactive cards under the assistant's message: choice cards
 * tap-to-pick, multi cards toggle, text cards take free writing.
 *
 * The `interrogate` variant is the mandatory pre-creation gate: the header
 * says Quill is confirming before he makes it, and the intro above the cards
 * is the AI's PERSONALIZED line (it names the teacher's own request).
 *
 * NOTHING auto-sends (user mandate): every tap only fills the local draft.
 * The answers go out as ONE message only when the teacher presses
 * "Send answers" — they arrive at the engine as plain "Label: answer"
 * lines, which the agent save_intakes like any other words.
 */
export default function QuestionPanel({
  panel,
  busy,
  onSubmit,
  variant = "details",
}: {
  panel: PanelData;
  busy?: boolean;
  onSubmit: (answersText: string) => void;
  /** details = the ask_details panel; interrogate = the MANDATORY
   *  pre-creation interrogation (personalized header + guidance). */
  variant?: "details" | "interrogate";
}) {
  const questions = useMemo(
    () =>
      (panel.questions || []).filter(
        (q: PanelQuestion) => q && q.id && q.label
      ),
    [panel]
  );
  // Local draft: choice/text hold a string, multi holds a string[].
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});

  const setSingle = (id: string, v: string) =>
    setAnswers((prev) => ({ ...prev, [id]: v }));

  const toggleMulti = (id: string, opt: string) =>
    setAnswers((prev) => {
      const cur = Array.isArray(prev[id]) ? (prev[id] as string[]) : [];
      const next = cur.includes(opt) ? cur.filter((o) => o !== opt) : [...cur, opt];
      return { ...prev, [id]: next };
    });

  const answeredCount = questions.filter((q) => {
    const a = answers[q.id];
    return Array.isArray(a) ? a.length > 0 : !!(a && String(a).trim());
  }).length;

  const buildAnswersText = (): string => {
    const lines: string[] = [];
    for (const q of questions) {
      const a = answers[q.id];
      if (Array.isArray(a)) {
        if (a.length) lines.push(`${q.label}: ${a.join(", ")}`);
      } else if (a && String(a).trim()) {
        lines.push(`${q.label}: ${String(a).trim()}`);
      }
    }
    return lines.join("\n");
  };

  const canSubmit = answeredCount > 0 && !busy;

  if (!questions.length) return null;

  return (
    <div
      className="mt-1.5 w-full max-w-full sm:max-w-md rounded-2xl border border-zinc-300 bg-white shadow-sm overflow-hidden"
      aria-label="AI ke sawal panel"
    >
      <div className="flex items-center gap-2 px-3.5 py-2.5 bg-zinc-50 border-b border-zinc-200">
        <span className="w-7 h-7 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
          <ListChecks className="w-4 h-4" />
        </span>
        <p className="text-[13px] font-bold text-zinc-900 leading-tight">
          {variant === "interrogate"
            ? "Banane se pehle ek quick check"
            : "Chand details chahiye"}
        </p>
      </div>

      {panel.intro && (
        <p className="px-3.5 pt-2.5 text-[13px] text-zinc-500 leading-relaxed">
          {panel.intro}
        </p>
      )}

      <div className="px-3.5 py-3 space-y-3.5">
        {questions.map((q) => {
          const val = answers[q.id];
          const selected = Array.isArray(val) ? val : val ? [String(val)] : [];
          return (
            <div key={q.id}>
              <p className="text-[13px] font-semibold text-zinc-800 mb-1.5 leading-snug">
                {q.label}
              </p>
              {(q.type === "choice" || q.type === "multi") && q.options.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map((opt) => {
                    const on = selected.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() =>
                          q.type === "multi"
                            ? toggleMulti(q.id, opt)
                            : setSingle(q.id, on ? "" : opt)
                        }
                        disabled={busy}
                        aria-pressed={on}
                        className={`h-8 px-3 rounded-full text-[12px] font-semibold border transition disabled:opacity-50 ${
                          on
                            ? "bg-zinc-900 text-white border-zinc-900"
                            : "bg-white text-zinc-600 border-zinc-300 hover:border-zinc-500 hover:text-zinc-900"
                        }`}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <input
                  type="text"
                  value={Array.isArray(val) ? "" : val || ""}
                  onChange={(e) => setSingle(q.id, e.target.value)}
                  disabled={busy}
                  maxLength={200}
                  className="w-full h-10 px-3 rounded-xl border border-zinc-300 bg-white text-[14px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-900/10 transition disabled:opacity-50"
                  placeholder="Yahan type karein…"
                  aria-label={q.label}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="px-3.5 pb-3.5">
        <button
          type="button"
          onClick={() => {
            const txt = buildAnswersText();
            if (txt) {
              onSubmit(txt);
              // #51: the draft empties the moment the answers go — a stale
              // half-panel can never re-send the same answers twice.
              setAnswers({});
            }
          }}
          disabled={!canSubmit}
          className="w-full h-11 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition disabled:opacity-40"
        >
          {busy ? (
            <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
          ) : (
            <SendHorizontal className="w-4 h-4" />
          )}
          Jawab send karein
          <span className="text-white/60 font-semibold">
            {answeredCount}/{questions.length}
          </span>
        </button>
        <p className="mt-1.5 text-center text-[10px] text-zinc-400">
          {variant === "interrogate"
            ? "In ke jawab de dein — main foran bana dunga."
            : "Aaram se chunein — button dabane tak kuch send nahi hoga."}
        </p>
      </div>
    </div>
  );
}
