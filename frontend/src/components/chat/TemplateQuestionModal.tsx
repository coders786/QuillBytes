"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react";
import type { TemplateDef } from "@/lib/api";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * TemplateQuestionModal — THE POP-UP QUESTION FLOW (the spec's Step 2).
 *
 * Picking a template opens THIS pop-up and the AI asks for the details ONE
 * question at a time: answer → Next → the next question. Nothing is sent
 * to the AI until every question is answered — or the teacher taps the
 * secondary "Generate Now with Current Info" to skip the rest.
 *
 * While the engine builds the document the modal stays put with an honest
 * progress state; the moment it lands, the page morphs this card into the
 * glowing line that merges into the chat (see lib/morph.ts).
 */

export interface ModalQuestion {
  id: string;
  label: string;
  placeholder: string;
  type: string; // text | date
  required: boolean;
}

/** A detail the teacher ALREADY gave in their own words (the intake
 *  extractor pulled it out of the first message). It never becomes a
 *  question — it rides straight into the generated request. */
export interface PrefilledValue {
  id: string;
  label: string;
  value: string;
  type: string; // text | date
}

/** Parse the onboarding event's prefilled payload defensively — model or
 *  net noise must never crash the modal. */
export function parsePrefilled(raw: unknown): PrefilledValue[] {
  if (!Array.isArray(raw)) return [];
  const out: PrefilledValue[] = [];
  for (const p of raw.slice(0, 7)) {
    const value = String((p as Record<string, unknown>)?.value || "").trim();
    if (!value) continue;
    out.push({
      id: String((p as Record<string, unknown>)?.id || `p${out.length + 1}`),
      label: String((p as Record<string, unknown>)?.label || "Detail"),
      value,
      type: (p as Record<string, unknown>)?.type === "date" ? "date" : "text",
    });
  }
  return out;
}

function resolveDateWord(v: string): string {
  // The extractor ships "today" / "tomorrow" as words; a date input needs
  // the real ISO day.
  const low = v.trim().toLowerCase();
  if (low === "today") return todayISO();
  if (low === "tomorrow") {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return v;
}

interface TemplateQuestionModalProps {
  open: boolean;
  template: TemplateDef | null;
  questions: ModalQuestion[];
  /** Details the teacher already gave — preseeded as answers, never asked. */
  prefilled?: PrefilledValue[];
  busy?: boolean;
  /** The live working phrase (the engine's honest status). */
  statusPhrase?: string | null;
  /** One shot: the composed answers message (the pick rides separately). */
  onSubmit: (answersText: string) => void;
  onClose: () => void;
  /** The page grabs this card for the morph animation. */
  cardRef?: React.MutableRefObject<HTMLDivElement | null>;
}

function todayISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function prettyDate(iso: string): string {
  try {
    const [y, m, dd] = iso.split("-").map(Number);
    const d = new Date(y, (m || 1) - 1, dd || 1);
    return d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return iso;
  }
}

export default function TemplateQuestionModal({
  open,
  template,
  questions,
  prefilled = [],
  busy = false,
  statusPhrase,
  onSubmit,
  onClose,
  cardRef,
}: TemplateQuestionModalProps) {
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resetRef = useRef<string>("");
  /** Set when THIS open session ends with a submission — the next open
   *  must start FRESH (a submitted flow's answers and step can never leak
   *  into another chat's modal; found live in the cross-chat E2E). */
  const submittedRef = useRef(false);

  // THE FLOW SEED: a NEW open resets the walk — same template keeps the
  // teacher's place only when the previous open was CLOSED mid-flow (the
  // close button's promise: "your answers here are kept"). A SUBMITTED
  // flow (the Generate press, any chat) always reopens fresh: step 0,
  // the prefilled details seeded, nothing carried over.
  useEffect(() => {
    if (!open) return;
    const key = template?.id || "";
    if (resetRef.current !== key || submittedRef.current) {
      resetRef.current = key;
      submittedRef.current = false;
      setStep(0);
      setSkipped({});
      const seeded: Record<string, string> = {};
      for (const p of prefilled) {
        if (!p.value) continue;
        seeded[p.id] = p.type === "date" ? resolveDateWord(p.value) : p.value;
      }
      setValues(seeded);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, template?.id]);

  const q = questions[step] || null;
  const val = q ? values[q.id] || "" : "";
  const answeredAll = useMemo(
    () => questions.every((qq) => !!skipped[qq.id] || !!(values[qq.id] || "").trim()),
    [questions, values, skipped]
  );

  // Focus + preselect the input when the step changes.
  useEffect(() => {
    if (!open || busy) return;
    const t = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 180);
    return () => window.clearTimeout(t);
  }, [open, step, busy]);

  const setAnswer = (id: string, v: string) => setValues((p) => ({ ...p, [id]: v }));
  const skipField = (id: string) => {
    setSkipped((p) => ({ ...p, [id]: true }));
    setValues((p) => ({ ...p, [id]: p[id] || "" }));
    setStep((s) => Math.min(s + 1, Math.max(0, questions.length - 1)));
  };

  const composeMessage = (): string => {
    const lines: string[] = [`Selected template: ${template?.name || template?.id || ""}`];
    lines.push(`Category: ${template?.category || ""}`);
    if (questions.length || prefilled.length) lines.push("Details:");
    // The teacher's OWN words first — these were never questions.
    for (const p of prefilled) {
      const v = (values[p.id] || p.value || "").trim();
      if (!v) continue;
      const shown = p.type === "date" ? prettyDate(resolveDateWord(v)) : v;
      lines.push(`- ${p.label}: ${shown} (told in the first message)`);
    }
    for (const qq of questions) {
      const v = (values[qq.id] || "").trim();
      if (skipped[qq.id] && !v) {
        lines.push(`- ${qq.label}: (skipped)`);
        continue;
      }
      if (!v) {
        lines.push(`- ${qq.label}: (not answered)`);
        continue;
      }
      const shown = qq.type === "date" ? prettyDate(v) : v;
      lines.push(`- ${qq.label}: ${shown}`);
    }
    return lines.join("\n");
  };

  const next = () => {
    if (!q) return;
    if (q.required && !val.trim() && !skipped[q.id]) {
      const el = document.getElementById(`tq-field-${q.id}`);
      triggerGuidancePop(el, `"${q.label}" zaroori hai`, "amber", {
        badgeId: `sd-badge-tq-${q.id}`,
        badgeMs: 2400,
      });
      return;
    }
    if (step < questions.length - 1) {
      setStep(step + 1);
    } else {
      submittedRef.current = true;
      onSubmit(composeMessage());
    }
  };

  const back = () => setStep((s) => Math.max(0, s - 1));
  const generateNow = () => {
    submittedRef.current = true;
    onSubmit(composeMessage());
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
      if (e.key === "Enter" && document.activeElement === inputRef.current) {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, busy, step, q, val]);

  if (!open || !template) return null;

  const generating = busy;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${template.name} design ke liye chand sawal`}
    >
      <button
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in"
        onClick={() => !generating && onClose()}
        aria-label="Sawal band karein"
        tabIndex={-1}
      />
      <div
        ref={cardRef}
        className="relative w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden animate-slide-up-card"
      >
        {/* Header — the picked design, tiny preview + progress */}
        <div className="flex items-center gap-3 px-4 pt-4 pb-3 border-b border-zinc-100">
          <div
            className="shrink-0 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100"
            style={{ width: 44, height: Math.round((44 * 1123) / 794) }}
          >
            <iframe
              title={`Chuna hua design: ${template.name}`}
              srcDoc={template.html}
              sandbox="allow-same-origin"
              scrolling="no"
              tabIndex={-1}
              aria-hidden="true"
              style={{
                width: "794px",
                height: "1123px",
                border: "0",
                transform: "scale(0.0554)",
                transformOrigin: "top left",
                pointerEvents: "none",
                display: "block",
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-zinc-900 truncate leading-tight">
              {template.name}
            </p>
            <p className="text-[11px] text-zinc-400 font-semibold">
              {generating
                ? "Aap ka document ban raha hai…"
                : questions.length
                ? `Sawal ${Math.min(step + 1, questions.length)} / ${questions.length}${
                    prefilled.length ? ` · ${prefilled.length} pehle se note hain` : ""
                  }`
                : prefilled.length
                ? `${prefilled.length} details note ho gayin — banane ke liye tayyar`
                : "Banane ke liye tayyar"}
            </p>
          </div>
          <button
            onClick={() => !generating && onClose()}
            disabled={generating}
            className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition disabled:opacity-40"
            title="Band karein — aap ke jawab yahan mehfooz hain"
            aria-label="Sawal band karein"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Progress bar */}
        <div className="h-1 bg-zinc-100">
          <div
            className="h-full bg-zinc-900 transition-all duration-300"
            style={{
              width: questions.length
                ? `${Math.round(((generating ? questions.length : step) / questions.length) * 100)}%`
                : "100%",
            }}
          />
        </div>

        {/* Body */}
        {!generating && q && (
          <div className="px-4 pt-4 pb-2">
            <div id={`tq-field-${q.id}`} className="rounded-xl">
              <label
                htmlFor="tq-input"
                className="flex items-center gap-1.5 text-[17px] font-bold text-zinc-900 pb-1.5 leading-snug"
              >
                {q.label}
                {q.required ? (
                  <span className="text-red-500">*</span>
                ) : (
                  <span className="text-[10px] font-semibold text-zinc-400 uppercase">optional</span>
                )}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="tq-input"
                  ref={inputRef}
                  type={q.type === "date" ? "date" : "text"}
                  value={val}
                  disabled={generating}
                  onChange={(e) => {
                    setAnswer(q.id, e.target.value);
                    if (skipped[q.id]) setSkipped((p) => ({ ...p, [q.id]: false }));
                  }}
                  placeholder={q.placeholder}
                  autoComplete="off"
                  className="flex-1 min-w-0 h-[52px] rounded-xl border border-zinc-300 bg-white px-3.5 text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition disabled:opacity-50"
                />
                {q.type === "date" && !val && (
                  <button
                    type="button"
                    onClick={() => setAnswer(q.id, todayISO())}
                    className="shrink-0 h-[52px] px-3 rounded-xl border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-[13px] font-semibold text-zinc-700 flex items-center gap-1.5 transition"
                  >
                    <CalendarDays className="w-4 h-4" />
                    Aaj ki date
                  </button>
                )}
                {!q.required && (
                  <button
                    type="button"
                    onClick={() => skipField(q.id)}
                    className="shrink-0 h-[52px] px-3 rounded-xl border border-dashed border-zinc-300 bg-white hover:bg-zinc-50 text-[13px] font-semibold text-zinc-500 flex items-center gap-1 transition"
                    title="Skip karein — optional field pe aap atkenge nahi"
                  >
                    <SkipForward className="w-4 h-4" />
                    Skip
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* The generating state — honest progress while the engine writes */}
        {generating && (
          <div className="px-4 py-7 flex flex-col items-center text-center">
            <span className="w-9 h-9 border-[3px] border-zinc-200 border-t-zinc-900 rounded-full animate-spin" />
            <p className="mt-3 text-[15px] font-bold text-zinc-900">
              {statusPhrase || "Aap ka document likha ja raha hai…"}
            </p>
            <p className="mt-1 text-[12px] text-zinc-400 leading-snug max-w-[260px]">
              Aik minute — aap ka A4 document ban kar check ho raha hai.
            </p>
          </div>
        )}

        {/* Footer — navigation + the skip-all valve. MOBILE: the safe-area
            inset keeps the buttons clear of the iPhone home indicator. */}
        <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2">
          {!generating && questions.length > 0 && (
            <div className="flex items-center gap-2">
              {step > 0 && (
                <button
                  onClick={back}
                  className="shrink-0 h-[52px] px-4 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-[14px] font-semibold text-zinc-600 flex items-center gap-1 transition"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back
                </button>
              )}
              <button
                onClick={next}
                className="flex-1 min-w-0 h-[52px] rounded-xl bg-zinc-900 hover:bg-zinc-700 active:bg-zinc-800 text-white text-[16px] font-semibold flex items-center justify-center gap-2 transition shadow-sm"
              >
                {step < questions.length - 1 ? (
                  <>
                    Next
                    <ChevronRight className="w-4.5 h-4.5" />
                  </>
                ) : (
                  <>
                    <Sparkles className="w-5 h-5" />
                    Document banayen
                  </>
                )}
              </button>
            </div>
          )}
          {/* EVERYTHING ALREADY ANSWERED (user mandate: the AI must never
              re-ask a stated detail): zero questions left, the teacher's
              own words seeded as prefills — the PRIMARY action is the
              Generate press itself. The old card stranded the teacher with
              only a small "Generate Now with Current Info" link — a dead
              end that looked like a locked form. */}
          {!generating && questions.length === 0 && prefilled.length > 0 && (
            <button
              onClick={generateNow}
              className="w-full h-[52px] rounded-xl bg-zinc-900 hover:bg-zinc-700 active:bg-zinc-800 text-white text-[16px] font-semibold flex items-center justify-center gap-2 transition shadow-sm"
            >
              <Sparkles className="w-5 h-5" />
              Document banayen
            </button>
          )}
          {!generating && questions.length > 0 && (
            <button
              onClick={generateNow}
              disabled={answeredAll}
              className={`w-full h-11 rounded-xl text-[13.5px] font-semibold flex items-center justify-center gap-1.5 transition ${
                answeredAll
                  ? "bg-emerald-50 border border-emerald-300 text-emerald-700 cursor-default"
                  : "border border-zinc-300 bg-white text-zinc-500 hover:bg-zinc-50 hover:border-zinc-400"
              }`}
              title="Baqi sawal chhor dein — jo bhara hai usi se bane ga"
            >
              <CheckCircle2 className="w-4 h-4" />
              {answeredAll
                ? "Sab jawab aa gaye — ab Document banayen"
                : "Jo diya hai usi se abhi banayen"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
