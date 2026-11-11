"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import Mascot from "@/components/chat/Mascot";
import { useTts } from "@/hooks/useTts";
import { blobToDataUrl, useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { transcribeAudio, type ComposeSessionState } from "@/lib/api";

/**
 * VoiceMode — "Ustaad se baat" (talk to the teacher): the MASCOT-led Urdu
 * interrogation (user mandate: "a mascot or something as a face with lipsync
 * and talking back and forth in Urdu as interrogation").
 *
 * Before a paper exists the mascot runs a scripted interrogation — one
 * question at a time, SPOKEN in Urdu (Gemini TTS + lipsync), answered by
 * voice (Gemini ASR) or typing — then composes through the normal chat
 * pipeline (the whole agentic engine, live preview and skills still work).
 * After the artifact lands, the overlay becomes a hands-free conversation:
 * the mascot speaks every reply, the mic sends every spoken edit.
 */

interface Question {
  id: string;
  ur: string;
  roman: string;
}

const QUESTIONS: Question[] = [
  {
    id: "subject_name",
    ur: "السلام علیکم! میں آپ کا کاغذ بنانے والا دوست ہوں۔ بتائیں، کس مضمون کا paper بنانا ہے؟",
    roman: "Assalam-o-Alaikum! Kis subject ka paper banana hai?",
  },
  {
    id: "class_or_grade",
    ur: "یہ paper کس کلاس کے لیے چاہیے؟",
    roman: "Kis class ke liye paper chahiye?",
  },
  {
    id: "exam_type",
    ur: "امتحان کس قسم کا ہے — ماہانہ، نصف سالانہ یا سالانہ؟ اور کل نمبر کتنے ہیں؟",
    roman: "Exam kis type ka — monthly, half-yearly ya annual? Total marks kitne?",
  },
  {
    id: "question_style",
    ur: "سوالات کس انداز کے چاہیے — MCQ، مختصر یا طویل؟ اور کتنے سوالات؟",
    roman: "Sawalat kis andaz ke — MCQ, short ya long? Kitne sawal?",
  },
  {
    id: "duration_school",
    ur: "آخری سوال — paper کا دورانیہ کتنا ہو، اور اسکول کا نام کیا ہے؟",
    roman: "Aakhri sawal — duration kitna ho, aur school ka naam kya hai?",
  },
];

const CONFIRM_UR =
  "شکریہ! سب کچھ مل گیا۔ کیا میں ابھی paper بنا دوں؟";
const CONFIRM_ROMAN = "Shukriya! Sab mil gaya. Paper bana doon?";

const DONE_UR = "مبارک ہو! آپ کا paper تیار ہے۔ کوئی تبدیلی چاہیے تو بتائیں۔";
const DONE_ROMAN = "Mubarak ho! Paper tayyar hai. Koi tabdeeli chahiye to batayein.";

const SENDING_UR = "Paper لکھا جا رہا ہے، ایک منٹ دیجیے۔";

/** The compose prompt built from the interrogation answers. The closing
 *  sentence is the interrogation gate's escape hatch ("just make it") so a
 *  voice session never dead-ends on a details panel hidden behind this
 *  overlay — the agent states its assumptions and composes. */
function buildPrompt(answers: Record<string, string>): string {
  const bits: string[] = [];
  if (answers.subject_name) bits.push(`Subject: ${answers.subject_name}`);
  if (answers.class_or_grade) bits.push(`Class: ${answers.class_or_grade}`);
  if (answers.exam_type) bits.push(`Exam type / total marks: ${answers.exam_type}`);
  if (answers.question_style) bits.push(`Question style / count: ${answers.question_style}`);
  if (answers.duration_school) bits.push(`Duration / school name: ${answers.duration_school}`);
  const detail = bits.length ? ` — ${bits.join("; ")}` : "";
  return (
    `Ek exam paper banaiye (make me an exam paper)${detail}. ` +
    "Jo cheez maine nahi batayi, woh aap khud munasib tarike se decide kar lein — " +
    "just make it with sensible assumptions."
  );
}

export default function VoiceMode({
  open,
  onClose,
  session,
  sending,
  onSend,
  lang,
}: {
  open: boolean;
  onClose: () => void;
  session: ComposeSessionState | null;
  sending: boolean;
  onSend: (text: string) => void;
  lang: "sindhi" | "urdu" | "english";
}) {
  const [phase, setPhase] = useState<"ask" | "confirm" | "chat">("ask");
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [transcribing, setTranscribing] = useState(false);
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const tts = useTts();
  const recorder = useVoiceRecorder();

  /** The last assistant reply (spoken + shown in chat phase). */
  const lastReply =
    [...(session?.messages || [])].reverse().find((m) => m.role === "assistant" && m.text)?.text ||
    null;
  const hasArtifact = !!(session?.paper || session?.document);
  const spokenRef = useRef<string | null>(null);

  // Opening the overlay resets to the honest phase for the session's state.
  useEffect(() => {
    if (!open) return;
    recorder.cancel();
    tts.stop();
    setNotice(null);
    setTyped("");
    spokenRef.current = null;
    if (session?.paper || session?.document) {
      setPhase("chat");
    } else {
      setPhase("ask");
      setStep(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Ask the current question (spoken, Urdu) whenever the ask phase moves.
  useEffect(() => {
    if (!open || phase !== "ask") return;
    const q = QUESTIONS[step];
    if (!q) return;
    void tts.speak(q.ur, "urdu");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, phase, step]);

  // The turn landed: speak the outcome (or the reply) exactly once.
  useEffect(() => {
    if (!open || sending) return;
    if (phase !== "chat") {
      if (hasArtifact) setPhase("chat");
      return;
    }
    if (lastReply && spokenRef.current !== lastReply) {
      spokenRef.current = lastReply;
      void tts.speak(lastReply, lang === "english" ? "english" : "urdu");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sending, phase, hasArtifact, lastReply]);

  // Announce the composing turn once it starts.
  const announcedRef = useRef(false);
  useEffect(() => {
    if (open && sending && !announcedRef.current) {
      announcedRef.current = true;
      void tts.speak(SENDING_UR, "urdu");
    }
    if (!sending) announcedRef.current = false;
  }, [open, sending, tts]);

  const close = useCallback(() => {
    recorder.cancel();
    tts.stop();
    onClose();
  }, [onClose, recorder, tts]);

  /** Record -> transcribe -> route by phase. */
  const finishRecording = useCallback(async () => {
    if (!recorder.recording) return;
    setNotice(null);
    const blob = await recorder.stop();
    if (!blob) return;
    setTranscribing(true);
    try {
      const dataUrl = await blobToDataUrl(blob);
      const text = await transcribeAudio(dataUrl, lang);
      if (!text.trim()) {
        setNotice("Kuch sunai nahi diya — dobara bol dein (nothing was heard)");
        return;
      }
      if (phase === "ask") {
        setAnswers((prev) => ({ ...prev, [QUESTIONS[step].id]: text.trim() }));
        tts.stop();
        if (step + 1 >= QUESTIONS.length) {
          setPhase("confirm");
          void tts.speak(CONFIRM_UR, "urdu");
        } else {
          setStep(step + 1);
        }
      } else {
        onSend(text.trim());
      }
    } catch (e) {
      setNotice(
        e instanceof Error && e.message
          ? e.message
          : "Voice hiccup — thori dair baad koshish karein",
      );
    } finally {
      setTranscribing(false);
    }
  }, [lang, onSend, phase, recorder, step, tts]);

  const submitTyped = useCallback(() => {
    const text = typed.trim();
    if (!text) return;
    tts.stop();
    setTyped("");
    if (phase === "ask") {
      setAnswers((prev) => ({ ...prev, [QUESTIONS[step].id]: text }));
      if (step + 1 >= QUESTIONS.length) {
        setPhase("confirm");
        void tts.speak(CONFIRM_UR, "urdu");
      } else {
        setStep(step + 1);
      }
    } else {
      onSend(text);
    }
  }, [onSend, phase, step, tts, typed]);

  const composeNow = useCallback(() => {
    tts.stop();
    onSend(buildPrompt(answers));
  }, [answers, onSend, tts]);

  if (!open) return null;

  const q = QUESTIONS[Math.min(step, QUESTIONS.length - 1)];
  const mood: "idle" | "listening" | "thinking" | "talking" = recorder.recording
    ? "listening"
    : sending || transcribing
    ? "thinking"
    : tts.speaking
    ? "talking"
    : "idle";

  const micBusy = sending || transcribing;
  const answerList = QUESTIONS.filter((x) => answers[x.id]);

  return (
    <div
      className="fixed inset-0 z-50 bg-white flex flex-col"
      role="dialog"
      aria-label="Voice mode — talk to Ustaad"
    >
      {/* Header */}
      <header className="h-14 shrink-0 flex items-center gap-2 px-3 border-b border-zinc-200">
        <div className="min-w-0 flex-1">
          <h2 className="font-bold text-[15px] text-zinc-900 truncate">
            Ustaad se baat — voice mode
          </h2>
          <p className="text-[11px] text-zinc-400 truncate">
            bol kar paper banayein — speak, and the paper writes itself
          </p>
        </div>
        <button
          onClick={() => tts.setMuted(!tts.muted)}
          className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title={tts.muted ? "Unmute Ustaad" : "Mute Ustaad"}
          aria-label={tts.muted ? "Unmute the voice" : "Mute the voice"}
        >
          {tts.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <button
          onClick={close}
          className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
          title="Close voice mode"
          aria-label="Close voice mode"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      {/* The stage */}
      <main className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll flex flex-col items-center justify-center px-4 py-6">
        <Mascot
          state={mood}
          size={168}
          amplitudeRef={tts.amplitudeRef}
          label="Ustaad, your paper companion"
        />

        {phase === "ask" && (
          <div className="mt-5 w-full max-w-md text-center">
            <p dir="rtl" className="text-xl sm:text-2xl font-bold text-zinc-900 leading-relaxed">
              {q.ur}
            </p>
            <p className="mt-2 text-sm text-zinc-500">{q.roman}</p>
          </div>
        )}

        {phase === "confirm" && (
          <div className="mt-5 w-full max-w-md text-center">
            <p dir="rtl" className="text-xl sm:text-2xl font-bold text-zinc-900 leading-relaxed">
              {CONFIRM_UR}
            </p>
            <p className="mt-2 text-sm text-zinc-500">{CONFIRM_ROMAN}</p>
            {answerList.length > 0 && (
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {answerList.map((x) => (
                  <span
                    key={x.id}
                    className="inline-flex max-w-full px-2.5 py-1 rounded-full text-[11px] font-semibold bg-zinc-100 border border-zinc-200 text-zinc-600"
                  >
                    <span className="truncate">{answers[x.id]}</span>
                  </span>
                ))}
              </div>
            )}
            <div className="mt-5 flex flex-col sm:flex-row gap-2 justify-center">
              <button
                onClick={composeNow}
                disabled={sending}
                className="h-12 px-5 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold disabled:opacity-50 transition"
              >
                Haan, paper bana do
              </button>
              <button
                onClick={() => {
                  setStep(0);
                  setPhase("ask");
                }}
                disabled={sending}
                className="h-12 px-5 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 text-sm font-bold disabled:opacity-50 transition"
              >
                Dobara poochein (ask again)
              </button>
            </div>
          </div>
        )}

        {phase === "chat" && (
          <div className="mt-5 w-full max-w-md text-center">
            <p
              dir={lang === "english" ? "ltr" : "rtl"}
              className="text-lg sm:text-xl font-bold text-zinc-900 leading-relaxed whitespace-pre-wrap"
            >
              {lastReply || DONE_UR}
            </p>
            {!lastReply && <p className="mt-2 text-sm text-zinc-500">{DONE_ROMAN}</p>}
            {hasArtifact && (
              <p className="mt-3 text-xs text-zinc-400">
                {sending
                  ? "Working · kaam ho raha hai…"
                  : "Boliye — har tabdeeli awaaz se ho sakti hai (speak any change)"}
              </p>
            )}
          </div>
        )}

        {/* Progress dots — the interrogation's honest position */}
        {phase !== "chat" && (
          <div className="mt-5 flex items-center gap-1.5" aria-label="Interrogation progress">
            {QUESTIONS.map((x, i) => (
              <span
                key={x.id}
                className={`w-2 h-2 rounded-full transition ${
                  answers[x.id]
                    ? "bg-zinc-900"
                    : phase === "ask" && i === step
                    ? "bg-zinc-400 animate-pulse"
                    : "bg-zinc-200"
                }`}
              />
            ))}
          </div>
        )}

        {/* The live status line */}
        <p className="mt-4 h-5 text-xs text-zinc-500" aria-live="polite">
          {recorder.recording
            ? `Recording · bol rahe hain… ${recorder.elapsed}s`
            : transcribing
            ? "Sun raha hoon… (listening)"
            : sending
            ? "Paper tayyar ho raha hai…"
            : notice || ""}
        </p>
        {notice && !recorder.recording && !transcribing && !sending && (
          <p className="text-xs text-red-600">{notice}</p>
        )}
      </main>

      {/* Controls */}
      <footer className="shrink-0 border-t border-zinc-200 px-4 py-3">
        <div className="max-w-md mx-auto flex flex-col items-center gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                if (micBusy) return;
                if (recorder.recording) void finishRecording();
                else {
                  tts.stop();
                  setNotice(null);
                  void recorder.start().catch((e: unknown) =>
                    setNotice(e instanceof Error ? e.message : "Voice hiccup"),
                  );
                }
              }}
              disabled={micBusy || !recorder.supported}
              className={`w-16 h-16 rounded-full flex items-center justify-center shadow-md transition disabled:opacity-40 ${
                recorder.recording
                  ? "bg-red-600 text-white animate-pulse"
                  : "bg-zinc-900 text-white hover:bg-zinc-700"
              }`}
              title={
                recorder.recording
                  ? "Stop and send — rok kar bhejein"
                  : "Boliye — press to speak"
              }
              aria-label={
                recorder.recording ? "Stop recording and send" : "Start speaking"
              }
            >
              {recorder.recording ? (
                <Square className="w-6 h-6" />
              ) : transcribing ? (
                <span className="w-6 h-6 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : (
                <Mic className="w-7 h-7" />
              )}
            </button>
          </div>

          {/* The typed fallback — voice mode never traps a quiet room */}
          <form
            className="w-full flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submitTyped();
            }}
          >
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={
                phase === "ask"
                  ? "Ya type kar dein… (or type your answer)"
                  : "Ya type kar dein… (or type your message)"
              }
              className="flex-1 min-w-0 h-11 rounded-xl border border-zinc-300 bg-white px-3.5 text-[15px] placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-900/10"
              aria-label="Typed answer"
            />
            <button
              type="submit"
              disabled={!typed.trim()}
              className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-30 transition"
              title="Send"
              aria-label="Send typed answer"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>

          {phase === "ask" && (
            <div className="flex gap-2">
              <button
                onClick={() => {
                  tts.stop();
                  if (step + 1 >= QUESTIONS.length) {
                    setPhase("confirm");
                    void tts.speak(CONFIRM_UR, "urdu");
                  } else {
                    setStep(step + 1);
                  }
                }}
                className="h-10 px-4 rounded-xl text-xs font-bold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
              >
                Skip — chhor dein
              </button>
              <button
                onClick={() => {
                  tts.stop();
                  setPhase("confirm");
                  void tts.speak(CONFIRM_UR, "urdu");
                }}
                className="h-10 px-4 rounded-xl text-xs font-bold text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition"
              >
                Bas bana do — just make it
              </button>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
