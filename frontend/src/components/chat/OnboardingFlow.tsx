"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";
import {
  answerOnboarding,
  skipOnboarding,
  onboardingLabel,
  type OnboardingQuestion,
  type TeacherMemoryProfile,
} from "@/lib/api";
import VoiceMic from "./VoiceMic";

/**
 * OnboardingFlow — THE FIRST MEETING (#72, user mandate: "on first
 * onboarding asks about who they are, and branching questions backed by
 * before question. so the docs will be relevant — have enough information
 * to ask each time").
 *
 * THE LAWS:
 * - ONE QUESTION ON SCREEN, the big Roman Urdu prompt first — an elder
 *   reads the question before anything else. Options are 52px+ tap
 *   targets with the answer's Roman Urdu label.
 * - THE BRANCH LIVES SERVER-SIDE: this component sends one answer and
 *   renders whatever question comes back — it owns no branching logic,
 *   so the wizard can never disagree with the tests.
 * - NEVER TRAPS: "Baad mein" (skip) is always visible at the bottom, the
 *   hero stays reachable above the card, and the composer is never
 *   blocked — the wizard sits ON the empty hero, not over the app.
 * - THE COMPLETION IS WARM: one calm "Golu yaad rakhta hai" card naming
 *   the learned facts, then it leaves the screen on its own.
 */

interface Props {
  initialQuestion: OnboardingQuestion;
  onDone: (profile: TeacherMemoryProfile | null) => void;
  onSkip: () => void;
  /** redo mode: renders as a floating sheet over whatever is open */
  floating?: boolean;
}

type Phase = "asking" | "sending" | "done";

export default function OnboardingFlow({ initialQuestion, onDone, onSkip, floating }: Props) {
  const [question, setQuestion] = useState<OnboardingQuestion>(initialQuestion);
  const [phase, setPhase] = useState<Phase>("asking");
  const [multi, setMulti] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [finalProfile, setFinalProfile] = useState<TeacherMemoryProfile | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // A new question resets the answer draft (the subjects chips of the NEXT
  // multi question must never inherit the previous selection).
  useEffect(() => {
    setMulti([]);
    setText("");
    setErr(null);
  }, [question.id, question.step]);

  useEffect(() => {
    if (phase !== "done") return;
    const t = window.setTimeout(() => onDone(finalProfile), 2600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, finalProfile]);

  const send = async (value: string | string[]) => {
    if (phase !== "asking") return;
    setPhase("sending");
    const out = await answerOnboarding(question.id, value);
    if (!out) {
      setErr("Jawab save nahi hua — dobara koshish karein.");
      setPhase("asking");
      return;
    }
    if (out.done || !out.question) {
      setFinalProfile(out.profile ?? null);
      setPhase("done");
      return;
    }
    setQuestion(out.question);
    setPhase("asking");
  };

  const handleSkip = async () => {
    if (phase !== "asking") return;
    setPhase("sending");
    const ok = await skipOnboarding();
    if (!ok) {
      setErr("Skip nahi hua — dobara koshish karein.");
      setPhase("asking");
      return;
    }
    onSkip();
  };

  if (phase === "done") {
    const bits: string[] = [];
    const p = finalProfile;
    if (p?.class_level) bits.push(onboardingLabel("class_level", p.class_level));
    if (p?.subjects?.length) bits.push(p.subjects.slice(0, 3).join(", "));
    if (p?.medium) bits.push(onboardingLabel("medium", p.medium));
    if (p?.board) bits.push(onboardingLabel("board", p.board));
    return (
      <div
        ref={cardRef}
        className={`rounded-3xl border border-emerald-200 bg-emerald-50 px-4 py-4 text-center ${
          floating ? "w-full max-w-sm shadow-2xl" : ""
        }`}
        role="status"
      >
        <span className="mx-auto mb-2 w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center">
          <Check className="w-5 h-5" strokeWidth={3} />
        </span>
        <p className="text-[15px] font-bold text-emerald-900">
          Shukriya{p?.teacher_name ? `, ${p.teacher_name}` : ""}! Golu yaad rakhta hai
        </p>
        {bits.length > 0 && (
          <p className="mt-1 text-[12.5px] text-emerald-800/80 font-medium leading-snug">
            {bits.join(" · ")}
          </p>
        )}
        <p className="mt-1.5 text-[12px] text-emerald-700/70">
          Ab har document isi hisaab se banega — sawal dobara nahi.
        </p>
      </div>
    );
  }

  const body = (
    <div
      ref={cardRef}
      className={`rounded-3xl border border-zinc-200 bg-white px-4 py-4 ${
        floating ? "w-full max-w-sm shadow-2xl" : ""
      }`}
      aria-live="polite"
    >
      {/* progress — small, honest, top */}
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[10.5px] font-bold uppercase tracking-wide text-zinc-400">
          Sawal {question.step}/{question.total}
        </span>
        <span className="flex items-center gap-1 text-[10.5px] font-bold text-emerald-700">
          <Sparkles className="w-3 h-3" />
          Golu jaan raha hai
        </span>
      </div>

      <h3 className="text-[16.5px] font-bold text-zinc-900 leading-snug">
        {question.prompt}
      </h3>
      {question.hint && (
        <p className="mt-1 text-[12px] text-zinc-500 leading-snug">{question.hint}</p>
      )}

      {/* the answer body — per kind */}
      {question.kind === "single" && (
        <div className="mt-3 flex flex-col gap-2">
          {question.options.map((o) => (
            <button
              key={o.value}
              onClick={() => void send(o.value)}
              disabled={phase !== "asking"}
              className="min-h-[52px] w-full text-left px-4 py-2.5 rounded-2xl border border-zinc-200 bg-white hover:border-zinc-900 hover:bg-zinc-900 hover:text-white active:scale-[0.99] text-[14px] font-semibold text-zinc-800 hover:text-white transition disabled:opacity-60 flex items-center justify-between gap-2"
              aria-label={o.label}
            >
              <span>{o.label}</span>
              <span className="text-zinc-300" aria-hidden="true">
                &rsaquo;
              </span>
            </button>
          ))}
        </div>
      )}

      {question.kind === "multi" && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2">
            {question.options.map((o) => {
              const picked = multi.includes(o.value);
              return (
                <button
                  key={o.value}
                  onClick={() =>
                    setMulti((m) => (picked ? m.filter((x) => x !== o.value) : [...m, o.value]))
                  }
                  aria-pressed={picked}
                  className={`min-h-[44px] px-3.5 py-2 rounded-full border text-[13px] font-semibold transition active:scale-[0.97] ${
                    picked
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                  }`}
                >
                  {picked && <Check className="inline w-3.5 h-3.5 mr-1 -mt-0.5" strokeWidth={3} />}
                  {o.label}
                </button>
              );
            })}
          </div>
          <button
            onClick={() => void send(multi)}
            disabled={phase !== "asking" || multi.length === 0}
            className="mt-3.5 min-h-[50px] w-full rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-40 text-white text-[14px] font-bold transition flex items-center justify-center gap-2"
          >
            {phase === "sending" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              "Ho gaya — aage barhein"
            )}
          </button>
        </div>
      )}

      {question.kind === "text" && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <div className="flex items-end gap-1.5">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={120}
              autoFocus={false}
              className="flex-1 min-w-0 min-h-[52px] rounded-2xl border border-zinc-200 bg-white px-4 text-[15px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
              placeholder="Naam yahan likhein…"
              aria-label={question.prompt}
            />
            {/* THE UNIVERSAL VOICE (#73): the wizard's text questions are
                dictated too — the first meeting needs no keyboard at all. */}
            <VoiceMic
              shape="inline"
              medium={undefined}
              labelHint="jawab mein"
              onFinal={(t) => setText((cur) => (cur ? `${cur} ${t}` : t))}
            />
          </div>
          <button
            type="submit"
            disabled={phase !== "asking"}
            className="mt-3 min-h-[50px] w-full rounded-2xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] disabled:opacity-40 text-white text-[14px] font-bold transition flex items-center justify-center gap-2"
          >
            {phase === "sending" ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              "Aage barhein"
            )}
          </button>
        </form>
      )}

      {err && (
        <p className="mt-2 text-[12px] font-semibold text-red-700" role="alert">
          {err}
        </p>
      )}

      {/* the honest exit — always visible, never a trap */}
      <button
        onClick={() => void handleSkip()}
        disabled={phase !== "asking"}
        className="mt-3 w-full text-center text-[12px] font-semibold text-zinc-400 hover:text-zinc-600 transition py-1"
      >
        Baad mein — abhi sirf kaam karna hai
      </button>
    </div>
  );

  if (floating) {
    return (
      <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]">
        {body}
      </div>
    );
  }
  return body;
}
