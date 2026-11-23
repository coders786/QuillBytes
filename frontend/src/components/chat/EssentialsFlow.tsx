"use client";

import { useState } from "react";
import { BookOpen, ClipboardList, CornerDownLeft, FileSignature, FileText, Files, Mail, NotebookPen, RotateCcw, ScanLine, Sparkles, Undo2, type SonarIcon } from "@/components/icons";

/**
 * EssentialsFlow — the NO-VOICE interrogation (user mandate: "add in chat
 * without voice pop ups that asks about essentials and the pop ups must be
 * the msg of the AI shown like AI msg").
 *
 * Every question IS an assistant message — the Quill label, the
 * white bubble, right in the empty chat — and the first ask is the direct,
 * friendly one: "What should we make today?"
 *
 * THE iPHONE-LEVEL CARD (user mandate: "fix the UI of what should we make
 * today alot try to reach iphone level UI"): an inset-grouped sheet —
 * generous radius, hairline borders, one SF-style bold question, NO hint
 * wall (the title asks; the tiles answer), and a tidy grid of 44px tiles
 * with a small icon + one calm label each. Press states feel physical:
 * quiet fill on hover, a real press-down on tap, black when chosen.
 *
 * THE STABLE IDS: tiles are identified by id, never by their display
 * label — renaming a tile can never break where it leads (the old
 * label-keyed TYPE_PATH silently sent "Rebuild old paper" down the wrong
 * path — found and fixed).
 *
 * NOTHING auto-sends (the house rule): taps only grow the conversation; the
 * finished draft lands in the composer and Send stays the teacher's decision.
 */

interface Ask {
  key: string;
  title: string;
  hint?: string;
  chips?: TypeChoice[] | string[];
  withInput?: boolean;
  inputPlaceholder?: string;
  /** The confirmed answer — renders as the filled chip in its own bubble. */
  answer?: string;
}

interface TypeChoice {
  id: TypeId;
  label: string;
  icon: SonarIcon;
}

type TypeId =
  | "exam"
  | "test"
  | "worksheet"
  | "rebuild"
  | "leave"
  | "letter"
  | "notes"
  | "merge"
  | "other";

const TYPE_CHOICES: TypeChoice[] = [
  { id: "exam", label: "Exam paper", icon: FileText },
  { id: "test", label: "Test / quiz", icon: ClipboardList },
  { id: "worksheet", label: "Worksheet", icon: NotebookPen },
  { id: "rebuild", label: "Rebuild paper", icon: ScanLine },
  { id: "leave", label: "Leave application", icon: FileSignature },
  { id: "letter", label: "Letter", icon: Mail },
  { id: "notes", label: "Notes", icon: BookOpen },
  { id: "merge", label: "Merge PDFs", icon: Files },
  { id: "other", label: "Kuch aur", icon: Sparkles },
];

const ASK_TYPE: Omit<Ask, "answer"> = {
  key: "type",
  // THE DEDUPE (#77): the hero above already asks "Aaj kya banayen?" —
  // the card repeated the same question one line later (the overwhelm).
  // The tiles answer the hero; the card names the deal: one tap each.
  title: "Ek tap mein:",
  chips: TYPE_CHOICES,
};

const ASK_CLASS: Omit<Ask, "answer"> = {
  key: "class",
  title: "Kis class ke liye hai?",
  hint: "Jaise: Class 5, Class 8",
  chips: ["Class 1–5", "Class 6–8", "Class 9–10", "Class 11–12", "College", "Type my own"],
};

const ASK_SUBJECT: Omit<Ask, "answer"> = {
  key: "subject",
  title: "Konsa subject hai?",
  hint: "Jaise: Math, Science, Urdu",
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
  title: "Is mein kya likhna hai?",
  hint: "Short likh dein — baqi main sambhal lunga",
  withInput: true,
  inputPlaceholder: "Yahan type karein…",
};

/** Where each doc TYPE leads next — keyed by the stable id. */
const TYPE_PATH: Record<TypeId, "class" | "topic" | "pdf" | "photo" | "free"> = {
  exam: "class",
  test: "class",
  worksheet: "class",
  rebuild: "photo",
  leave: "topic",
  letter: "topic",
  notes: "topic",
  merge: "pdf",
  other: "free",
};

function composeDocText(type: TypeId, klass: string, subject: string): string {
  const noun =
    type === "exam"
      ? "an exam paper"
      : type === "test"
      ? "a test / quiz paper"
      : "a practice worksheet";
  return `Make me ${noun} for ${klass}, ${subject}.`;
}

function composeTopicText(type: TypeId, topic: string): string {
  if (type === "letter") return `Write a formal letter about: ${topic}.`;
  if (type === "notes") return `Make notes / a summary about: ${topic}.`;
  return `Write my leave application — ${topic}.`;
}

const DONE_FREE_TITLE = "Neeche type karein — main sun raha hoon.";
const DONE_FREE_HINT = "Neeche likhein, main bana dunga.";
const DONE_TITLE = "Tayyar — main ne neeche likh diya hai.";
const DONE_HINT = "Kuch bhi add karein, phir Send dabayen.";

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
      const choice = TYPE_CHOICES.find((c) => c.id === value);
      const path = TYPE_PATH[value as TypeId] || "free";
      if (path === "class") next = [...marked, { ...ASK_CLASS }];
      else if (path === "topic") next = [...marked, { ...ASK_TOPIC }];
      else if (path === "pdf") {
        finished = "PDF files merge karni hain — pehle unhein attach karein.";
      } else if (path === "photo") {
        finished =
          "Purane paper ki photo bhejein — main usay saaf dobara bana dunga.";
      } else {
        finished = null; // "Something else" — straight to the composer
      }
      // The confirmed tile shows its label; the flow walks the stable id.
      if (choice) marked[marked.length - 1].answer = choice.label;
    } else if (cur.key === "class") {
      next = [...marked, { ...ASK_SUBJECT }];
    } else if (cur.key === "subject") {
      const typeChoice = TYPE_CHOICES.find(
        (c) => c.label === prev.find((a) => a.key === "type")?.answer
      );
      const type: TypeId = typeChoice?.id || "exam";
      const klass = prev.find((a) => a.key === "class")?.answer || "";
      finished = composeDocText(type, klass, value);
    } else if (cur.key === "topic") {
      const typeChoice = TYPE_CHOICES.find(
        (c) => c.label === prev.find((a) => a.key === "type")?.answer
      );
      const type: TypeId = typeChoice?.id || "leave";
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

  /** #51 THE BACK STEP: one wrong tile is no longer a dead end. The last
   *  answered ask un-answers and the flow rewinds to it (everything after
   *  it belonged to that answer and drops too); a finished flow rewinds
   *  the same way instead of forcing the whole walk again. */
  const goBack = () => {
    const firstOpen = asks.findIndex((a) => !a.answer);
    const lastAnswered = firstOpen === -1 ? asks.length - 1 : firstOpen - 1;
    if (lastAnswered < 0) return;
    setCustomFor(null);
    setTyped("");
    setDone(null);
    setAsks(
      asks.slice(0, lastAnswered + 1).map((a, i) =>
        i === lastAnswered ? { ...a, answer: undefined } : a
      )
    );
  };

  /** ONE tile of the type grid — the iOS inset-grouped cell: 44px tall,
   *  hairline border, small icon, one calm label, a real press-down. */
  const typeTile = (c: TypeChoice) => (
    <button
      key={c.id}
      type="button"
      onClick={() => answer(c.id)}
      className="min-h-11 h-11 pl-2.5 pr-2 rounded-[14px] border border-zinc-200/90 bg-white flex items-center gap-1.5 text-[12px] min-[410px]:text-[12.5px] sm:text-[13px] sm:gap-2 sm:px-3 font-semibold text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300 active:scale-[0.97] transition whitespace-nowrap text-left"
    >
      <c.icon className="w-4 h-4 shrink-0 text-zinc-400" strokeWidth={1.75} />
      <span className="truncate">{c.label}</span>
    </button>
  );

  /** A plain text chip cell (class / subject asks) — same physical feel. */
  const chip = (label: string, askKey: string) => (
    <button
      key={label}
      type="button"
      onClick={() => (label === "Type my own" ? setCustomFor(askKey) : answer(label))}
      className="min-h-9 h-9 px-2.5 rounded-xl text-[12.5px] font-semibold border transition whitespace-nowrap text-center leading-none active:scale-[0.97] bg-white text-zinc-700 border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50"
    >
      {label}
    </button>
  );

  return (
    <div className="w-full max-w-xl flex flex-col gap-3 text-left" aria-label="Quill ke zaroori sawal">
      {asks.map((a, i) => {
        const isLast = i === asks.length - 1 && !done;
        const showInput = isLast && (a.withInput || customFor === a.key);
        return (
          <div key={a.key} className="flex flex-col items-start animate-fade-up">
            {/* WHO SPEAKS (one-Quill mandate): the name only — the one
                living Quill is the traveler, never a stamped face. */}
            <div className="flex items-center mb-0.5">
              <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                Quill
              </span>
            </div>
            <div className="max-w-full w-full sm:w-auto bg-white border border-zinc-200/80 rounded-[22px] px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_10px_30px_-12px_rgba(0,0,0,0.12)]">
              <p className="text-[17px] font-bold text-zinc-900 leading-snug tracking-[-0.01em]">
                {a.title}
              </p>
              {a.hint && (
                <p className="mt-0.5 text-[12px] text-zinc-400 leading-snug">{a.hint}</p>
              )}

              {a.answer && (
                <span className="mt-2.5 inline-flex max-w-full h-8 px-3 rounded-full text-[12px] font-semibold items-center bg-zinc-900 text-white">
                  <span className="truncate">{a.answer}</span>
                </span>
              )}

              {!a.answer && a.chips && !showInput && (
                <div
                  className={
                    a.key === "type"
                      ? "mt-3 grid grid-cols-1 min-[340px]:grid-cols-2 gap-1.5 w-full sm:w-[392px]"
                      : "mt-2.5 grid grid-cols-1 min-[340px]:grid-cols-2 gap-1.5 w-full sm:w-[340px]"
                  }
                >
                  {(a.chips as (TypeChoice | string)[]).map((c) =>
                    typeof c === "string"
                      ? chip(c, a.key)
                      : typeTile(c)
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
                    placeholder={a.inputPlaceholder || "Yahan type karein…"}
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-zinc-300 bg-white text-[16px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-900/10"
                    aria-label={a.hint || a.title}
                  />
                  <button
                    type="submit"
                    disabled={!typed.trim()}
                    className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-30 transition"
                    title="Next"
                    aria-label="Agla sawal"
                  >
                    <CornerDownLeft className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          </div>
        );
      })}

      {(asks.some((a) => a.answer) || done) && (
        <button
          type="button"
          onClick={goBack}
          className="-mt-1 ml-1 inline-flex items-center gap-1 text-[11px] font-bold text-zinc-400 hover:text-zinc-900 transition"
          title="Pichlay sawal par wapas"
        >
          <Undo2 className="w-3 h-3" />
          Ek sawal peeche
        </button>
      )}

      {done && (
        <div className="flex flex-col items-start animate-fade-up">
          <div className="flex items-center mb-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
              Quill
            </span>
          </div>
          <div className="max-w-full bg-white border border-zinc-200/80 rounded-[22px] px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_10px_30px_-12px_rgba(0,0,0,0.12)]">
            <p className="text-[15px] font-bold text-zinc-900 leading-snug">{done.title}</p>
            <p className="mt-0.5 text-[12px] text-zinc-400 leading-snug">{done.hint}</p>
            <button
              type="button"
              onClick={restart}
              className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-zinc-400 hover:text-zinc-900 transition"
            >
              <RotateCcw className="w-3 h-3" />
              Dobara shuru karein
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
