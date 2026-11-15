"use client";

import { useState } from "react";
import { CornerDownLeft, RotateCcw } from "lucide-react";
import Mascot from "@/components/chat/Mascot";

/**
 * EssentialsFlow — the NO-VOICE interrogation (user mandate: "add in chat
 * without voice pop ups that asks about essentials and the pop ups must be
 * the msg of the AI shown like AI msg").
 *
 * Every question IS an assistant message — Golu's face, the Golu label, the
 * white bubble, right in the empty chat — and the first ask is the direct,
 * friendly one: "What should we make today?" No salam, no self-introduction;
 * the questions talk DOCS in general — papers, tests, worksheets,
 * applications, letters, notes, PDFs — never one exam paper.
 *
 * THE NEW BRAIN (phone-first copy pass): ONE clean English line leads, ONE
 * small Roman-Urdu helper sits under it. Urdu Arabic script is GONE from the
 * screen copy — phone fonts mangle Nastaliq into broken shapes (user report:
 * "broken text") — while Latin-script Roman Urdu keeps the warmth. No "·"
 * separators, no duplicated bilingual walls: two short lines, then taps.
 *
 * THE CHIPS: a tidy 2-column grid of equal cells — a ragged flex-wrap of
 * nine different-width pills read as clutter on a phone (user report).
 *
 * NOTHING auto-sends (the house rule): taps only grow the conversation; the
 * finished draft lands in the composer and Send stays the teacher's decision.
 */

interface Ask {
  key: string;
  title: string;
  hint: string;
  chips?: string[];
  withInput?: boolean;
  inputPlaceholder?: string;
  /** The confirmed answer — renders as the filled chip in its own bubble. */
  answer?: string;
}

const ASK_TYPE: Omit<Ask, "answer"> = {
  key: "type",
  title: "What should we make today?",
  hint: "Paper, application, letter — bata dein",
  chips: [
    "Exam paper",
    "Test / quiz",
    "Worksheet",
    "Rebuild old paper",
    "Leave application",
    "Letter",
    "Notes / summary",
    "Merge / fix PDFs",
    "Something else",
  ],
};

const ASK_CLASS: Omit<Ask, "answer"> = {
  key: "class",
  title: "Which class is it for?",
  hint: "Kis class ke liye hai?",
  chips: ["Class 1–5", "Class 6–8", "Class 9–10", "Class 11–12", "College", "Type my own"],
};

const ASK_SUBJECT: Omit<Ask, "answer"> = {
  key: "subject",
  title: "Which subject?",
  hint: "Konsa subject?",
  chips: [
    "Sindhi",
    "Urdu",
    "English",
    "Math",
    "Science",
    "Islamiat",
    "Social Studies",
    "Computer",
    "Type my own",
  ],
};

const ASK_TOPIC: Omit<Ask, "answer"> = {
  key: "topic",
  title: "What should it say?",
  hint: "Short likh dein — main baqi sambhal lunga",
  withInput: true,
  inputPlaceholder: "Type here… (likhein)",
};

/** Where each doc type leads next. */
const TYPE_PATH: Record<string, "class" | "topic" | "pdf" | "photo" | "free"> = {
  "Exam paper": "class",
  "Test / quiz": "class",
  Worksheet: "class",
  "Rebuild my old paper": "photo",
  "Leave application": "topic",
  Letter: "topic",
  "Notes / summary": "topic",
  "Merge / fix PDFs": "pdf",
  "Something else": "free",
};

function composeDocText(type: string, klass: string, subject: string): string {
  const noun =
    type === "Exam paper"
      ? "an exam paper"
      : type === "Test / quiz"
      ? "a test / quiz paper"
      : "a practice worksheet";
  return `Make me ${noun} for ${klass}, ${subject}.`;
}

function composeTopicText(type: string, topic: string): string {
  if (type === "Letter") return `Write a formal letter about: ${topic}.`;
  if (type === "Notes / summary") return `Make notes / a summary about: ${topic}.`;
  return `Write my leave application — ${topic}.`;
}

const DONE_FREE_TITLE = "Type below — I'm listening.";
const DONE_FREE_HINT = "Neeche likhein, main bana dunga.";
const DONE_TITLE = "Ready — I've written it below.";
const DONE_HINT = "Add anything you like, then press Send.";

export default function EssentialsFlow({
  onCompose,
}: {
  /** Fires ONCE at the end of the flow — fills the composer (when there is
   *  a draft) and focuses it. Sending stays the teacher's decision. */
  onCompose: (draft: string) => void;
}) {
  const [asks, setAsks] = useState<Ask[]>([{ ...ASK_TYPE }]);
  const [customFor, setCustomFor] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<{ title: string; hint: string; draft: string } | null>(null);

  /** Mark the last ask answered and push the next one (or finish). */
  const answer = (value: string) => {
    setCustomFor(null);
    setTyped("");
    const prev = asks;
    const cur = prev[prev.length - 1];
    if (!cur || cur.answer) return;
    const marked: Ask[] = [...prev.slice(0, -1), { ...cur, answer: value }];
    let next = marked;
    let finished: string | null | undefined;
    if (cur.key === "type") {
      const path = TYPE_PATH[value] || "free";
      if (path === "class") next = [...marked, { ...ASK_CLASS }];
      else if (path === "topic") next = [...marked, { ...ASK_TOPIC }];
      else if (path === "pdf") {
        finished = "I have PDF files to merge — let me attach them.";
      } else if (path === "photo") {
        finished =
          "I have last year's paper — let me send you a photo of it and you rebuild it clean.";
      } else {
        finished = null; // "Something else" — straight to the composer
      }
    } else if (cur.key === "class") {
      next = [...marked, { ...ASK_SUBJECT }];
    } else if (cur.key === "subject") {
      const type = prev.find((a) => a.key === "type")?.answer || "exam paper";
      const klass = prev.find((a) => a.key === "class")?.answer || "";
      finished = composeDocText(type, klass, value);
    } else if (cur.key === "topic") {
      const type = prev.find((a) => a.key === "type")?.answer || "";
      finished = composeTopicText(type, value);
    }
    setAsks(next);
    if (finished !== undefined) finish(finished);
  };

  /** End the flow: show the done message and hand the draft to the composer. */
  const finish = (draft: string | null) => {
    setDone({
      title: draft === null ? DONE_FREE_TITLE : DONE_TITLE,
      hint: draft === null ? DONE_FREE_HINT : DONE_HINT,
      draft: draft || "",
    });
    onCompose(draft || "");
  };

  const restart = () => {
    setAsks([{ ...ASK_TYPE }]);
    setCustomFor(null);
    setTyped("");
    setDone(null);
  };

  /** ONE tidy cell of the chip grid — equal width, equal height, taps
   *  comfortably on a phone. MOBILE SCALE (research pass): 36px tall with
   *  12.5px labels (Material 3 chip = 32dp visual + spacing to touch), and
   *  NO truncate — a chip that clips its word is a broken chip, so the
   *  grid drops to one column below 340px where two columns can't honor
   *  the full label. */
  const chip = (label: string, filled: boolean, onClick: () => void) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className={`min-h-9 h-9 px-2.5 rounded-xl text-[12.5px] font-semibold border transition whitespace-nowrap text-center leading-none ${
        filled
          ? "bg-zinc-900 text-white border-zinc-900"
          : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-900 hover:text-zinc-900 active:scale-[0.98]"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="w-full max-w-xl flex flex-col gap-3 text-left" aria-label="Golu's essentials questions">
      {asks.map((a, i) => {
        const isLast = i === asks.length - 1 && !done;
        const showInput = isLast && (a.withInput || customFor === a.key);
        return (
          <div key={a.key} className="flex flex-col items-start animate-fade-up">
            {/* The AI-message face — identical to the transcript's replies */}
            <div className="flex items-center gap-1.5 mb-0.5">
              <Mascot state={isLast ? "talking" : "idle"} size={22} label="Golu" />
              <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                Golu
              </span>
            </div>
            <div className="max-w-full w-full sm:w-auto bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 shadow-sm">
              <p className="text-[15px] font-bold text-zinc-900 leading-snug">{a.title}</p>
              <p className="mt-0.5 text-[11.5px] text-zinc-400 leading-snug">{a.hint}</p>

              {a.answer && (
                <span className="mt-2 inline-flex max-w-full h-8 px-2.5 rounded-xl text-[12px] font-semibold items-center bg-zinc-900 text-white border border-zinc-900">
                  <span className="truncate">{a.answer}</span>
                </span>
              )}

              {!a.answer && a.chips && !showInput && (
                <div className="mt-2.5 grid grid-cols-1 min-[340px]:grid-cols-2 gap-1.5 w-full sm:w-[340px]">
                  {a.chips.map((c) =>
                    chip(
                      c,
                      false,
                      c === "Type my own"
                        ? () => setCustomFor(a.key)
                        : () => answer(c)
                    )
                  )}
                </div>
              )}

              {!a.answer && showInput && (
                <form
                  className="mt-3 flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (typed.trim()) answer(typed.trim());
                  }}
                >
                  <input
                    autoFocus
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    maxLength={120}
                    placeholder={a.inputPlaceholder || "Type here… (likhein)"}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-zinc-300 bg-white text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-900/10"
                    aria-label={a.hint}
                  />
                  <button
                    type="submit"
                    disabled={!typed.trim()}
                    className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-30 transition"
                    title="Next"
                    aria-label="Next question"
                  >
                    <CornerDownLeft className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          </div>
        );
      })}

      {done && (
        <div className="flex flex-col items-start animate-fade-up">
          <div className="flex items-center gap-1.5 mb-0.5">
            <Mascot state="idle" size={22} label="Golu" />
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
              Golu
            </span>
          </div>
          <div className="max-w-full bg-white border border-zinc-200 rounded-2xl rounded-tl-md px-3.5 py-2.5 shadow-sm">
            <p className="text-[15px] font-bold text-zinc-900 leading-snug">{done.title}</p>
            <p className="mt-0.5 text-[11.5px] text-zinc-400 leading-snug">{done.hint}</p>
            <button
              type="button"
              onClick={restart}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-zinc-400 hover:text-zinc-900 transition"
            >
              <RotateCcw className="w-3 h-3" />
              Start over
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
