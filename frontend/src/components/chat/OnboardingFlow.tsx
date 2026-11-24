"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronLeft, GraduationCap, Home, Loader2, School, Sparkles } from "@/components/icons";
import {
  answerOnboarding,
  backOnboarding,
  skipOnboarding,
  onboardingLabel,
  type OnboardingQuestion,
  type TeacherMemoryProfile,
} from "@/lib/api";

/**
 * OnboardingFlow — THE FIRST MEETING, TWO CALM STEPS (Chunk A, user
 * mandate: "Replace the 7-step onboarding interrogation with a clean,
 * optional 2-step setup starting strictly at Step 1 of 2 (1: 'Who are
 * you?' — Teacher / Tuition / Parent / Student; 2: 'Default Medium &
 * School Name (Optional)'), with a prominent [Skip / Abhi Paper Banayen]
 * button and < Wapas button.").
 *
 * THE OLD FLOW'S SINS, FIXED STRUCTURALLY:
 * - "SAWAL 5/7" on the first screen — impossible now: the server's tree
 *   has exactly TWO nodes, so the step math can only ever read 1/2 → 2/2.
 * - Advocate/Typist cards nobody asked for — the wizard offers the FOUR
 *   honest personas; every deeper fact keeps coming from the turns.
 * - Options clipped behind the footer — the scrollable middle keeps the
 *   skip reachable; the skip itself is a PROMINENT bordered button.
 * - Weak grey "Baad mein" text — now a real [Abhi paper banayen — skip]
 *   button, always visible, thumb zone.
 *
 * THE ELDER LAWS HOLD: 56px tap targets, one question per screen, < Wapas
 * on step 2, no dead end — a failed back/skip answers honestly.
 */

interface Props {
  initialQuestion: OnboardingQuestion;
  onDone: (profile: TeacherMemoryProfile | null) => void;
  onSkip: () => void;
  /** redo mode: renders as a floating sheet over whatever is open —
   *  the FIRST-TIME meeting is the full-screen takeover. */
  floating?: boolean;
}

type Phase = "asking" | "sending" | "backing" | "done";

/** The persona icons — the who-question renders as big tappable cards. */
const ROLE_ICONS: Record<string, typeof School> = {
  school_teacher: School,
  academy_ustad: BookOpen,
  home_tutor: Home,
  student: GraduationCap,
};

export default function OnboardingFlow({ initialQuestion, onDone, onSkip, floating }: Props) {
  const [question, setQuestion] = useState<OnboardingQuestion>(initialQuestion);
  const [phase, setPhase] = useState<Phase>("asking");
  const [text, setText] = useState("");
  // THE SETUP STEP's two fields on one screen: default medium (chips) +
  // the school name (optional text). One [Ho gaya] sends both together.
  const [mediumPick, setMediumPick] = useState("");
  const [schoolDraft, setSchoolDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [finalProfile, setFinalProfile] = useState<TeacherMemoryProfile | null>(null);
  /** The ids the teacher answered THIS visit — the back button exists when
   *  this stack is non-empty (step 1 has no back; the law). */
  const [trail, setTrail] = useState<string[]>([]);
  const textRef = useRef<HTMLInputElement | null>(null);

  // A new question resets the answer draft.
  useEffect(() => {
    setText("");
    setMediumPick("");
    setSchoolDraft("");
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

  const send = async (value: string | Record<string, string>) => {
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
            Shukriya{p?.teacher_name ? `, ${p.teacher_name}` : ""}! Quill yaad rakhta hai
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

          {/* single — ONE EASY TAP: the answer sends instantly. */}
          {question.kind === "single" && (
            <div className="mt-5 grid gap-2 grid-cols-1">
              {question.options.map((o) => {
                const Icon = ROLE_ICONS[o.value];
                return (
                  <button
                    key={o.value}
                    onClick={() => void send(o.value)}
                    disabled={phase !== "asking"}
                    className="min-h-[60px] w-full text-left px-4 py-2.5 rounded-2xl border border-zinc-200 bg-white hover:border-zinc-900 hover:bg-zinc-900 active:scale-[0.99] text-[15px] font-semibold text-zinc-800 hover:text-white transition disabled:opacity-60 flex items-center gap-3 group"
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

          {/* setup — STEP 2/2: default medium chips + school name (optional)
              on ONE calm screen. Both optional; one button sends both. */}
          {question.kind === "setup" && (
            <div className="mt-5">
              <div className="grid gap-2">
                {question.options.map((o) => {
                  const picked = mediumPick === o.value;
                  return (
                    <button
                      key={o.value}
                      onClick={() => setMediumPick(o.value)}
                      aria-pressed={picked}
                      className={`min-h-[56px] w-full text-left px-4 py-2.5 rounded-2xl border text-[15px] font-semibold transition active:scale-[0.99] flex items-center gap-3 ${
                        picked
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-zinc-200 bg-white text-zinc-800 hover:border-zinc-400"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          picked ? "border-white" : "border-zinc-300"
                        }`}
                      >
                        {picked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                      </span>
                      {o.label}
                    </button>
                  );
                })}
              </div>
              <input
                ref={textRef}
                type="text"
                value={schoolDraft}
                onChange={(e) => setSchoolDraft(e.target.value)}
                maxLength={120}
                className="mt-3 w-full min-h-[56px] rounded-2xl border border-zinc-200 bg-white px-4 text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 transition"
                placeholder="School ka naam (optional) — e.g. Govt. High School"
                aria-label="School ka naam (optional)"
              />
              <button
                onClick={() => void send({ medium: mediumPick, school_name: schoolDraft.trim() })}
                disabled={phase !== "asking"}
                className="mt-4 min-h-[56px] w-full rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-40 text-white text-[15.5px] font-bold transition flex items-center justify-center gap-2"
              >
                {phase === "sending" ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Check className="w-4 h-4" strokeWidth={3} />
                    Ho gaya — paper banayen
                  </>
                )}
              </button>
              <p className="mt-2 text-[12px] text-zinc-500 text-center leading-snug">
                Dono optional hain — baad mein Settings se bhi badal sakte hain.
              </p>
            </div>
          )}

          {err && (
            <p className="mt-3 text-[12.5px] font-semibold text-red-700 text-center" role="alert">
              {err}
            </p>
          )}
        </div>
      </div>

      {/* THE HONEST EXIT — PROMINENT now (the mandate: "a prominent
          [Skip / Abhi Paper Banayen] button"): a real bordered button in
          the thumb zone, never a grey whisper. */}
      <div className="shrink-0 px-4 sm:px-6 pb-[max(12px,env(safe-area-inset-bottom))] pt-1">
        <button
          onClick={() => void handleSkip()}
          disabled={phase !== "asking"}
          className="w-full min-h-[48px] rounded-2xl border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 text-[13.5px] font-bold transition flex items-center justify-center gap-1.5"
          aria-label="Skip karein — abhi paper banayen"
        >
          Abhi paper banayen — skip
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
      aria-label="Pehli dafa — Quill se mil kar profile banayen"
    >
      {body}
    </div>
  );
}
