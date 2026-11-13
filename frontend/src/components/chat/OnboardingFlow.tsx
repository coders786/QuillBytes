"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, CalendarDays, Check, LayoutTemplate, ListChecks, SkipForward, Sparkles } from "lucide-react";
import type { TemplateDef } from "@/lib/api";
import { triggerGuidancePop } from "@/lib/guidance";

/**
 * OnboardingFlow — THE GUIDED ONBOARDING CARD (Step 1 + Step 2 of the
 * strict UX flow, one card in the chat stream).
 *
 * STEP 1: a horizontal swipe carousel of LARGE visual template cards — each
 * thumbnail IS the real A4 template html scaled down. The carousel pulses
 * with the "Step 1" badge on arrival; a tap locks the pick with a bold
 * checkmark border and scrolls to Step 2.
 *
 * STEP 2: at most 7 essential questions as a clean guided form INSIDE the
 * card — large labels over 52px inputs, a one-tap "Today's Date" chip on
 * date fields, a one-tap Skip on optional fields, and a Generate button
 * that flashes and pops the moment every required field is filled.
 *
 * Nothing auto-sends: the Generate tap hands the answers + the pick to the
 * chat as ONE turn and the architect builds the document.
 */

const A4_W = 794;
const CARD_W = 176; // the oversized template card width
const THUMB_SCALE = CARD_W / A4_W;

export interface OnboardingQuestion {
  id: string;
  label: string;
  placeholder: string;
  type: string; // text | date
  required: boolean;
}

interface OnboardingFlowProps {
  templates: TemplateDef[];
  questions: OnboardingQuestion[];
  pickedId: string | null;
  busy?: boolean;
  onPick: (t: TemplateDef) => void;
  /** One shot: the composed answers message (the pick rides separately). */
  onSubmit: (answersText: string) => void;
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

export default function OnboardingFlow({
  templates,
  questions,
  pickedId,
  busy = false,
  onPick,
  onSubmit,
}: OnboardingFlowProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [arrivedAt] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const step2Ref = useRef<HTMLDivElement | null>(null);
  const generateRef = useRef<HTMLButtonElement | null>(null);
  const generateFlashedRef = useRef(false);
  const pulsedRef = useRef(false);

  // The arrival pulse: the carousel flashes for 500ms with the Step 1 badge.
  useEffect(() => {
    if (pulsedRef.current) return;
    pulsedRef.current = true;
    const t = window.setTimeout(() => {
      triggerGuidancePop(rootRef.current, "Step 1: Tap a template to select", "blue", {
        badgeId: "sd-badge-onboarding-step1",
        badgeMs: 3000,
      });
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const missingRequired = useMemo(
    () =>
      questions.filter(
        (q) => q.required && !skipped[q.id] && !(values[q.id] || "").trim()
      ),
    [questions, values, skipped]
  );
  const readyToGenerate = !!pickedId && missingRequired.length === 0 && questions.length > 0;

  const setAnswer = (id: string, v: string) =>
    setValues((prev) => ({ ...prev, [id]: v }));

  const skipField = (id: string) =>
    setSkipped((prev) => ({ ...prev, [id]: true }));

  const handlePick = (t: TemplateDef) => {
    if (busy || pickedId === t.id) {
      if (pickedId === t.id && step2Ref.current) {
        triggerGuidancePop(step2Ref.current, "Step 2: Answer these", "blue", {
          badgeId: "sd-badge-onboarding-step2",
          badgeMs: 2400,
        });
      }
      return;
    }
    onPick(t);
    // THE FLOW: the lock scrolls the user straight to Step 2.
    window.setTimeout(() => {
      if (step2Ref.current) {
        triggerGuidancePop(step2Ref.current, "Step 2: Answer these", "blue", {
          badgeId: "sd-badge-onboarding-step2",
          badgeMs: 2600,
        });
      }
    }, 220);
  };

  // The Generate button flashes once the moment the form becomes complete.
  useEffect(() => {
    if (readyToGenerate && !generateFlashedRef.current) {
      generateFlashedRef.current = true;
      window.setTimeout(() => {
        if (generateRef.current) {
          triggerGuidancePop(
            generateRef.current,
            "All set — tap to generate ✨",
            "emerald",
            { badgeId: "sd-badge-onboarding-generate", badgeMs: 2600 }
          );
        }
      }, 120);
    }
    if (!readyToGenerate) generateFlashedRef.current = false;
  }, [readyToGenerate]);

  const submit = () => {
    if (busy || !readyToGenerate) {
      if (missingRequired.length && !pickedId) {
        // The exact missing step scrolls into view and flashes (the error
        // guidance mandate).
        triggerGuidancePop(rootRef.current, "Step 1: Tap a template first", "amber", {
          badgeId: "sd-badge-onboarding-step1",
          badgeMs: 2600,
        });
      } else if (missingRequired.length && missingRequired[0]) {
        const el = document.getElementById(`ob-field-${missingRequired[0].id}`);
        if (el) {
          triggerGuidancePop(el, `"${missingRequired[0].label}" is needed`, "amber", {
            badgeId: `sd-badge-field-${missingRequired[0].id}`,
            badgeMs: 2600,
          });
        }
      } else if (!questions.length) {
        triggerGuidancePop(rootRef.current, "Loading questions…", "amber", {
          badgeId: "sd-badge-onboarding-wait",
          badgeMs: 2000,
        });
      }
      return;
    }
    const t = templates.find((x) => x.id === pickedId);
    const lines: string[] = [`Selected template: ${t?.name || pickedId}`];
    if (questions.length) lines.push("Details:");
    for (const q of questions) {
      const v = (values[q.id] || "").trim();
      if (skipped[q.id] && !v) {
        lines.push(`- ${q.label}: (skipped)`);
        continue;
      }
      const shown = q.type === "date" && v ? prettyDate(v) : v;
      lines.push(`- ${q.label}: ${shown || "(skipped)"}`);
    }
    onSubmit(lines.join("\n"));
  };

  if (!questions.length && !templates.length) {
    return (
      <div className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-xs text-zinc-500 shadow-sm animate-pop-in">
        Loading the guided setup…
      </div>
    );
  }

  return (
    <div ref={rootRef} className="mt-2 w-full max-w-full rounded-2xl border-2 border-zinc-300 bg-white shadow-md overflow-hidden animate-pop-in">
      {/* ---------------- STEP 1 — the template carousel ---------------- */}
      <div className="flex items-center gap-2 px-3.5 pt-3 pb-1.5">
        <LayoutTemplate className="w-4 h-4 text-zinc-400 shrink-0" />
        <p className="text-[13px] font-bold text-zinc-800">
          Step 1 · Pick a design
        </p>
        <span className="ml-auto text-[11px] font-semibold text-zinc-400 hidden sm:inline">
          swipe →
        </span>
      </div>
      <div
        className="flex gap-2.5 overflow-x-auto px-3.5 pb-3 sd-chat-scroll"
        role="listbox"
        aria-label="Visual templates — tap one to set the document's design"
      >
        {templates.map((t) => {
          const picked = pickedId === t.id;
          return (
            <button
              key={t.id}
              role="option"
              aria-selected={picked}
              disabled={busy}
              onClick={() => handlePick(t)}
              title={t.description}
              className={`group shrink-0 text-left rounded-2xl border-2 transition disabled:opacity-60 ${
                picked
                  ? "border-zinc-900 shadow-lg"
                  : "border-zinc-200 hover:border-zinc-500 hover:shadow-sm"
              }`}
              style={{ width: CARD_W }}
            >
              <div
                className="relative w-full overflow-hidden rounded-t-[14px] bg-zinc-100"
                style={{ height: Math.round(1123 * THUMB_SCALE * 0.78) }}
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
                    height: `${Math.round(1123 * 0.78)}px`,
                    border: "0",
                    transform: `scale(${THUMB_SCALE})`,
                    transformOrigin: "top left",
                    pointerEvents: "none",
                    display: "block",
                  }}
                />
                {picked && (
                  <span className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-zinc-900 text-white flex items-center justify-center shadow-md">
                    <Check className="w-4 h-4" strokeWidth={3} />
                  </span>
                )}
              </div>
              <div className="px-2.5 py-2">
                <p className="text-[13px] font-bold text-zinc-900 leading-tight truncate">
                  {t.name}
                </p>
                <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-wide">
                  {t.category}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* ---------------- STEP 2 — the max-7 questions form ---------------- */}
      {questions.length > 0 && (
        <div ref={step2Ref} className="border-t-2 border-dashed border-zinc-200 px-3.5 py-3">
          <div className="flex items-center gap-2 pb-2.5">
            <ListChecks className="w-4 h-4 text-zinc-400 shrink-0" />
            <p className="text-[13px] font-bold text-zinc-800">
              Step 2 · {questions.length} quick question{questions.length === 1 ? "" : "s"}
            </p>
            {pickedId ? (
              <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                <BadgeCheck className="w-3.5 h-3.5" /> design locked
              </span>
            ) : (
              <span className="ml-auto text-[11px] font-semibold text-amber-600">
                pick a design first
              </span>
            )}
          </div>

          <div className="space-y-3">
            {questions.map((q, qi) => {
              const skippedMe = !!skipped[q.id];
              const val = values[q.id] || "";
              return (
                <div key={q.id} id={`ob-field-${q.id}`} className="rounded-xl">
                  <label
                    htmlFor={`ob-input-${q.id}`}
                    className="flex items-center gap-1.5 text-[15px] font-bold text-zinc-800 pb-1"
                  >
                    <span className="text-zinc-400">{qi + 1}.</span>
                    {q.label}
                    {q.required ? (
                      <span className="text-red-500">*</span>
                    ) : (
                      <span className="text-[10px] font-semibold text-zinc-400 uppercase">optional</span>
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id={`ob-input-${q.id}`}
                      type={q.type === "date" ? "date" : "text"}
                      value={val}
                      disabled={busy}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      placeholder={q.placeholder}
                      autoComplete="off"
                      className="flex-1 min-w-0 h-[52px] rounded-xl border-2 border-zinc-300 bg-white px-3.5 text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition disabled:opacity-50"
                    />
                    {q.type === "date" && !val && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setAnswer(q.id, todayISO())}
                        className="shrink-0 h-[52px] px-3 rounded-xl border-2 border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-[13px] font-bold text-zinc-700 flex items-center gap-1.5 transition disabled:opacity-50"
                      >
                        <CalendarDays className="w-4 h-4" />
                        Today
                      </button>
                    )}
                    {!q.required && !skippedMe && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => skipField(q.id)}
                        className="shrink-0 h-[52px] px-3 rounded-xl border-2 border-dashed border-zinc-300 bg-white hover:bg-zinc-50 text-[13px] font-bold text-zinc-500 flex items-center gap-1 transition disabled:opacity-50"
                        title="Skip this — you will never get stuck on an optional field"
                      >
                        <SkipForward className="w-4 h-4" />
                        Skip
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <button
            ref={generateRef}
            onClick={submit}
            disabled={busy}
            className={`mt-4 w-full h-14 rounded-xl text-[17px] font-bold flex items-center justify-center gap-2 transition shadow-sm disabled:opacity-50 ${
              readyToGenerate
                ? "bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white"
                : "bg-zinc-300 text-zinc-600 cursor-not-allowed"
            }`}
          >
            <Sparkles className="w-5 h-5" />
            Generate A4 Document ✨
          </button>
          <p className="pt-1.5 text-center text-[11px] font-medium text-zinc-400">
            {pickedId
              ? missingRequired.length
                ? `${missingRequired.length} required answer${missingRequired.length === 1 ? "" : "s"} left`
                : "Everything is in — one tap builds the document"
              : "Tap a template above, then answer here"}
          </p>
        </div>
      )}
    </div>
  );
}
