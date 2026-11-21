"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Briefcase,
  Check,
  ChevronLeft,
  GraduationCap,
  Home,
  Keyboard,
  Loader2,
  Scale,
  School,
  Sparkles,
  UserCog,
} from "lucide-react";
import {
  answerOnboarding,
  backOnboarding,
  skipOnboarding,
  onboardingLabel,
  type OnboardingQuestion,
  type TeacherMemoryProfile,
} from "@/lib/api";
import VoiceMic from "./VoiceMic";

/**
 * OnboardingFlow — THE FIRST MEETING, THE BIG-COMPANY TAKEOVER (#74).
 *
 * User mandate: "full screen first time onboarding questions like big
 * companies do — research those and make it frictionless."
 *
 * THE RESEARCHED LAWS (Appcues / Growth.Design / NN/g / Duolingo /
 * Grammarly / DocuSign teardowns), each one now structural:
 * - FULL-SCREEN TAKEOVER, ONE QUESTION PER SCREEN — Notion/Duolingo's
 *   pattern; Clay's one-question forms lift completion 60-70%.
 * - THE PROGRESS BAR STAYS HONEST — step/total from the SERVER's branch
 *   math (Zeigarnik: an open loop begs to be closed).
 * - BACK SHIPS WITH SKIP — DocuSign's law; a misclick never costs the
 *   walk. Back UNWRITES the last answer server-side, so the re-ask is
 *   honest and the branches never lie.
 * - SINGLE-SELECT ADVANCES INSTANTLY (one easy tap — Duolingo); multi
 *   keeps its Continue (Grammarly); text keeps Enter.
 * - LATER QUESTIONS CHANGE WITH EARLIER ANSWERS — Appcues' law: a
 *   welcome survey that doesn't branch is a tax. The typist never sees
 *   "kaunse subjects parhati hain?".
 * - THE COMPLETION CELEBRATES — Slack/Wise's milestone joy, then it
 *   leaves the screen on its own.
 * - THE ELDER LAWS HOLD: 52px+ tap targets, big Roman Urdu prompt first,
 *   skip ("Baad mein") always visible, the #73 mic on every text answer,
 *   and NO DEAD END: a failed back/skip answers honestly, never lies.
 */

interface Props {
  initialQuestion: OnboardingQuestion;
  onDone: (profile: TeacherMemoryProfile | null) => void;
  onSkip: () => void;
  /** redo mode: renders as a floating sheet over whatever is open —
   *  the FIRST-TIME meeting is the full-screen takeover (#74). */
  floating?: boolean;
}

type Phase = "asking" | "sending" | "backing" | "done";

/** The persona icons — the who-question renders as Notion's big tappable
 *  cards, each persona with its face. */
const ROLE_ICONS: Record<string, typeof School> = {
  school_teacher: School,
  academy_ustad: BookOpen,
  principal: UserCog,
  home_tutor: Home,
  student: GraduationCap,
  typist: Keyboard,
  lawyer: Scale,
  other: Briefcase,
};

export default function OnboardingFlow({ initialQuestion, onDone, onSkip, floating }: Props) {
  const [question, setQuestion] = useState<OnboardingQuestion>(initialQuestion);
  const [phase, setPhase] = useState<Phase>("asking");
  const [multi, setMulti] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [finalProfile, setFinalProfile] = useState<TeacherMemoryProfile | null>(null);
  /** The ids the teacher answered THIS visit — the back button exists when
   *  this stack is non-empty (step 1 has no back; the research law). */
  const [trail, setTrail] = useState<string[]>([]);
  const textRef = useRef<HTMLInputElement | null>(null);

  // A new question resets the answer draft (the subjects chips of the NEXT
  // multi question must never inherit the previous selection).
  useEffect(() => {
    setMulti([]);
    setText("");
    setErr(null);
  }, [question.id, question.step]);

  // THE BIG-COMPANY FOCUS: the text answer's input takes focus on arrival —
  // one less tap for the name/school/kaam questions.
  useEffect(() => {
    if (question.kind === "text" && phase === "asking") {
      // after the transition, not during — a focus fight with the fade-in
      const t = window.setTimeout(() => textRef.current?.focus(), 220);
      return () => window.clearTimeout(t);
    }
  }, [question.id, question.kind, phase]);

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
    setTrail((t) => [...t, question.id]);
    if (out.done || !out.question) {
      setFinalProfile(out.profile ?? null);
      setPhase("done");
      return;
    }
    setQuestion(out.question);
    setPhase("asking");
  };

  const handleBack = async () => {
    if (phase !== "asking" || trail.length === 0) return;
    setPhase("backing");
    const out = await backOnboarding();
    if (!out || !out.question) {
      // a dead wire never lies — stay on the current question
      setErr("Wapas nahi ja saka — dobara koshish karein.");
      setPhase("asking");
      return;
    }
    setTrail((t) => t.slice(0, -1));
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

  // The completion — the researched celebration (Slack/Wise): big check,
  // the learned facts by name, calm green, auto-dismiss.
  if (phase === "done") {
    const bits: string[] = [];
    const p = finalProfile;
    if (p?.role) bits.push(onboardingLabel("role", p.role));
    if (p?.class_level) bits.push(onboardingLabel("class_level", p.class_level));
    if (p?.subjects?.length) bits.push(p.subjects.slice(0, 3).join(", "));
    if (p?.work_focus) bits.push(onboardingLabel("work_focus", p.work_focus));
    if (p?.doc_kinds?.length) bits.push(p.doc_kinds.slice(0, 2).join(", "));
    if (p?.role_other) bits.push(p.role_other);
    if (p?.medium) bits.push(onboardingLabel("medium", p.medium));
    if (p?.board) bits.push(onboardingLabel("board", p.board));
    return (
      <div
        className="fixed inset-0 z-[80] p-4 flex items-center justify-center bg-white"
        role="status"
        aria-live="polite"
      >
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 px-5 py-6 text-center w-full max-w-md shadow-sm">
          <span className="mx-auto mb-3 w-14 h-14 rounded-full bg-emerald-600 text-white flex items-center justify-center">
            <Check className="w-7 h-7" strokeWidth={3} />
          </span>
          <p className="text-[17px] font-bold text-emerald-900">
            Shukriya{p?.teacher_name ? `, ${p.teacher_name}` : ""}! Golu yaad rakhta hai
          </p>
          {bits.length > 0 && (
            <p className="mt-1.5 text-[13px] text-emerald-800/80 font-medium leading-snug">
              {bits.join(" · ")}
            </p>
          )}
          <p className="mt-2 text-[12.5px] text-emerald-700/70">
            Ab har document isi hisaab se banega — sawal dobara nahi.
          </p>
        </div>
      </div>
    );
  }

  const pct = question.total > 0 ? Math.round((question.step / question.total) * 100) : 0;
  const isWho = question.id === "who";

  const body = (
    <div
      className={`flex flex-col bg-white ${
        floating
          ? "rounded-3xl border border-zinc-200 shadow-2xl w-full max-w-md max-h-[88vh]"
          : "h-full w-full"
      }`}
      aria-live="polite"
    >
      {/* THE PROGRESS BAR — Zeigarnik's open loop, honest math from the
          server's branch (a skipped branch shortens the bar: relief, not
          dread). Full-bleed at the very top for the takeover. */}
      <div className="h-1.5 w-full bg-zinc-100 shrink-0" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div
          className="h-full bg-emerald-600 transition-all duration-500 ease-out"
          style={{ width: `${Math.max(pct, 4)}%` }}
        />
      </div>

      {/* THE TOP ROW — back on the left (DocuSign's law), the honest step
          count centered, an even spacer on the right. The skip lives at the
          bottom, always visible — a trap is a churn machine. */}
      <div className="flex items-center px-4 sm:px-6 py-3 shrink-0">
        {trail.length > 0 ? (
          <button
            onClick={() => void handleBack()}
            disabled={phase !== "asking"}
            className="flex items-center gap-1 min-h-[44px] px-2.5 -ml-2.5 rounded-xl text-[13px] font-bold text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 transition disabled:opacity-40"
            aria-label="Pichla sawal"
          >
            <ChevronLeft className="w-5 h-5" strokeWidth={2.5} />
            Wapas
          </button>
        ) : (
          <span className="min-h-[44px] px-2.5" aria-hidden="true" />
        )}
        <span className="flex-1 text-center text-[12px] font-bold uppercase tracking-wide text-zinc-400">
          Sawal {question.step}/{question.total}
        </span>
        <span className="min-h-[44px] px-2.5 w-[74px]" aria-hidden="true" />
      </div>

      {/* THE QUESTION — big, centered, one per screen. The scrollable
          middle keeps the skip reachable on the smallest phones (the
          8-persona who-card still fits). */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6">
        <div className="min-h-full flex flex-col justify-center max-w-lg mx-auto w-full py-4">
          {isWho && (
            <span className="mx-auto mb-3 w-12 h-12 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
              <Sparkles className="w-6 h-6" />
            </span>
          )}
          <h3 className="text-[22px] sm:text-[26px] font-bold text-zinc-900 leading-snug text-center tracking-[-0.01em]">
            {question.prompt}
          </h3>
          {question.hint && (
            <p className="mt-1.5 text-[13px] text-zinc-500 leading-snug text-center">
              {question.hint}
            </p>
          )}

          {/* single — ONE EASY TAP (Duolingo): the answer sends instantly. */}
          {question.kind === "single" && (
            <div
              className={`mt-5 grid gap-2 ${
                isWho ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
              }`}
            >
              {question.options.map((o) => {
                const Icon = isWho ? ROLE_ICONS[o.value] : undefined;
                return (
                  <button
                    key={o.value}
                    onClick={() => void send(o.value)}
                    disabled={phase !== "asking"}
                    className={`min-h-[56px] w-full text-left px-4 py-2.5 rounded-2xl border border-zinc-200 bg-white hover:border-zinc-900 hover:bg-zinc-900 active:scale-[0.99] text-[14.5px] font-semibold text-zinc-800 hover:text-white transition disabled:opacity-60 flex items-center gap-3 group ${
                      Icon ? "sm:min-h-[60px]" : ""
                    }`}
                    aria-label={o.label}
                  >
                    {Icon && (
                      <span className="w-9 h-9 rounded-xl bg-zinc-100 flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5 text-zinc-500 group-hover:text-white" strokeWidth={2} />
                      </span>
                    )}
                    <span className="flex-1">{o.label}</span>
                    <span className="text-zinc-300" aria-hidden="true">
                      &rsaquo;
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* multi — chips pick, ONE continue (Grammarly's law: multi keeps
              its button; instant-advance is only for single questions). */}
          {question.kind === "multi" && (
            <div className="mt-5">
              <div className="flex flex-wrap gap-2 justify-center">
                {question.options.map((o) => {
                  const picked = multi.includes(o.value);
                  return (
                    <button
                      key={o.value}
                      onClick={() =>
                        setMulti((m) => (picked ? m.filter((x) => x !== o.value) : [...m, o.value]))
                      }
                      aria-pressed={picked}
                      className={`min-h-[48px] px-4 py-2 rounded-full border text-[13.5px] font-semibold transition active:scale-[0.97] ${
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
                className="mt-4 min-h-[54px] w-full rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-40 text-white text-[15px] font-bold transition flex items-center justify-center gap-2"
              >
                {phase === "sending" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  "Ho gaya — aage barhein"
                )}
              </button>
            </div>
          )}

          {/* text — auto-focused, Enter sends, the #73 mic dictates. */}
          {question.kind === "text" && (
            <form
              className="mt-5"
              onSubmit={(e) => {
                e.preventDefault();
                void send(text);
              }}
            >
              <div className="flex items-end gap-1.5">
                <input
                  ref={textRef}
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={120}
                  className="flex-1 min-w-0 min-h-[56px] rounded-2xl border border-zinc-200 bg-white px-4 text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
                  placeholder="Naam yahan likhein…"
                  aria-label={question.prompt}
                />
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
                className="mt-4 min-h-[54px] w-full rounded-2xl bg-zinc-900 hover:bg-zinc-700 active:scale-[0.99] disabled:opacity-40 text-white text-[15px] font-bold transition flex items-center justify-center gap-2"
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
            <p className="mt-3 text-[12.5px] font-semibold text-red-700 text-center" role="alert">
              {err}
            </p>
          )}
        </div>
      </div>

      {/* THE HONEST EXIT — the research's reframe law: skipping is choosing
          to just work, and it is always visible, never a trap. */}
      <div className="shrink-0 px-4 sm:px-6 pb-[max(12px,env(safe-area-inset-bottom))] pt-1">
        <button
          onClick={() => void handleSkip()}
          disabled={phase !== "asking"}
          className="w-full text-center text-[12.5px] font-semibold text-zinc-400 hover:text-zinc-600 transition py-2.5 min-h-[44px]"
        >
          Baad mein — abhi sirf kaam karna hai
        </button>
      </div>
    </div>
  );

  if (floating) {
    return (
      <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]">
        {body}
      </div>
    );
  }

  // THE FIRST-TIME MEETING IS THE TAKEOVER (#74): the whole screen, nothing
  // behind it — the researched Notion/Duolingo pattern. The wizard mounts
  // AFTER hydration (every window-independent render here; the mic gates
  // itself per the #73 hydration law), so SSR and client agree.
  return (
    <div
      className="fixed inset-0 z-[80] bg-white flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Pehli dafa — Golu se mil kar profile banayen"
    >
      {body}
    </div>
  );
}
