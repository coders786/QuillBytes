"use client";

import { useState } from "react";
import {
  BookOpen,
  ClipboardList,
  CornerDownLeft,
  FileSignature,
  FileText,
  Files,
  Mail,
  NotebookPen,
  RotateCcw,
  ScanLine,
  Sparkles,
  Undo2,
  type SonarIcon,
} from "@/components/icons";

interface Ask {
  key: string;
  title: string;
  hint?: string;
  chips?: TypeChoice[] | string[];
  withInput?: boolean;
  inputPlaceholder?: string;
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
  { id: "exam", label: "Exam Paper", icon: FileText },
  { id: "test", label: "Class Test / Quiz", icon: ClipboardList },
  { id: "worksheet", label: "Practice Worksheet", icon: NotebookPen },
  { id: "rebuild", label: "Purana Paper Digitise", icon: ScanLine },
  { id: "leave", label: "Leave Application", icon: FileSignature },
  { id: "letter", label: "Letter / Khat", icon: Mail },
  { id: "notes", label: "Study Notes", icon: BookOpen },
  { id: "merge", label: "PDFs Merge Karein", icon: Files },
  { id: "other", label: "Khud Likhein", icon: Sparkles },
];

const ASK_TYPE: Omit<Ask, "answer"> = {
  key: "type",
  title: "Quick Start — kya banana hai?",
  chips: TYPE_CHOICES,
};

const ASK_CLASS: Omit<Ask, "answer"> = {
  key: "class",
  title: "Kaun si Class?",
  chips: ["Class 1–5", "Class 6–8", "Class 9–10", "Class 11–12", "College", "Khud likhein"],
};

const ASK_SUBJECT: Omit<Ask, "answer"> = {
  key: "subject",
  title: "Kaun sa Subject?",
  chips: [
    "English",
    "Math",
    "Science",
    "Urdu",
    "Sindhi",
    "Islamiat",
    "Social Studies",
    "Computer",
    "Khud likhein",
  ],
};

const ASK_TOPIC: Omit<Ask, "answer"> = {
  key: "topic",
  title: "Topic kya hai?",
  hint: "Short topic ya wajah likh dein",
  withInput: true,
  inputPlaceholder: "Yahan likhein…",
};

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
      ? "exam paper"
      : type === "test"
      ? "class quiz test"
      : "practice worksheet";
  return `${klass} ke liye ${subject} ka ${noun} banayen.`;
}

function composeTopicText(type: TypeId, topic: string): string {
  if (type === "letter") return `Letter / Khat likhein: ${topic}.`;
  if (type === "notes") return `Study notes banayen: ${topic}.`;
  return `Leave application likhein: ${topic}.`;
}

const DONE_FREE_TITLE = "Neeche likh kar Send karein";
const DONE_FREE_HINT = "Jo banana hai neeche likhein aur Send button dabayein.";
const DONE_TITLE = "Prompt ready hai";
const DONE_HINT = "Neeche check kar ke Send button dabayein.";

export default function EssentialsFlow({
  onCompose,
}: {
  onCompose: (draft: string) => void;
}) {
  const [asks, setAsks] = useState<Ask[]>([{ ...ASK_TYPE }]);
  const [customFor, setCustomFor] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<{ title: string; hint: string; draft: string } | null>(null);

  const finish = (draft: string | null) => {
    setDone({
      title: draft === null ? DONE_FREE_TITLE : DONE_TITLE,
      hint: draft === null ? DONE_FREE_HINT : DONE_HINT,
      draft: draft || "",
    });
    onCompose(draft || "");
  };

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
        finished = "Jin PDF files ko milana hai unhein neeche attach karein.";
      } else if (path === "photo") {
        finished = "Purane paper ki saaf photo khainchein ya gallery se lagayein.";
      } else {
        finished = null;
      }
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

  const restart = () => {
    setAsks([{ ...ASK_TYPE }]);
    setCustomFor(null);
    setTyped("");
    setDone(null);
  };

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

  const typeTile = (c: TypeChoice) => (
    <button
      key={c.id}
      type="button"
      onClick={() => answer(c.id)}
      className="min-h-[46px] pl-3 pr-2.5 rounded-[14px] border border-zinc-200/90 bg-white flex items-center gap-2 text-[13px] sm:text-[13.5px] font-semibold text-zinc-800 hover:bg-zinc-50 hover:border-zinc-400 active:scale-[0.97] transition whitespace-nowrap text-left cursor-pointer"
    >
      <c.icon className="w-4 h-4 shrink-0 text-zinc-600" strokeWidth={1.75} />
      <span className="truncate">{c.label}</span>
    </button>
  );

  const chip = (label: string, askKey: string) => (
    <button
      key={label}
      type="button"
      onClick={() => (label === "Khud likhein" ? setCustomFor(askKey) : answer(label))}
      className="min-h-[44px] px-3 rounded-xl text-[13px] font-semibold border transition whitespace-nowrap text-center leading-none active:scale-[0.97] bg-white text-zinc-800 border-zinc-200 hover:border-zinc-400 hover:bg-zinc-50 cursor-pointer"
    >
      {label}
    </button>
  );

  return (
    <div className="w-full max-w-xl flex flex-col gap-3 text-left" aria-label="Quick Start">
      {asks.map((a, i) => {
        const isLast = i === asks.length - 1 && !done;
        const showInput = isLast && (a.withInput || customFor === a.key);
        return (
          <div key={a.key} className="flex flex-col items-start animate-fade-up">
            <div className="max-w-full w-full sm:w-auto bg-white border border-zinc-200/80 rounded-[20px] px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_10px_30px_-12px_rgba(0,0,0,0.1)]">
              <p className="text-[16px] font-bold text-zinc-900 leading-snug tracking-[-0.01em]">
                {a.title}
              </p>
              {a.hint && (
                <p className="mt-0.5 text-[13px] text-zinc-600 leading-snug">{a.hint}</p>
              )}

              {a.answer && (
                <span className="mt-2 inline-flex max-w-full h-7 px-2.5 rounded-lg text-[12px] font-semibold items-center bg-zinc-900 text-white">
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
                    typeof c === "string" ? chip(c, a.key) : typeTile(c)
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
                    placeholder={a.inputPlaceholder || "Yahan likhein…"}
                    className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-zinc-300 bg-white text-[15px] text-zinc-900 placeholder:text-zinc-500 focus:outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-900/10"
                    aria-label={a.hint || a.title}
                  />
                  <button
                    type="submit"
                    disabled={!typed.trim()}
                    className="w-11 h-11 shrink-0 rounded-xl flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-700 disabled:opacity-30 transition cursor-pointer"
                    title="Aagay"
                    aria-label="Aagay"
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
          className="-mt-1 ml-1 inline-flex items-center gap-1.5 min-h-[40px] px-2 text-[13px] font-bold text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
          Back
        </button>
      )}

      {done && (
        <div className="flex flex-col items-start animate-fade-up">
          <div className="max-w-full bg-white border border-zinc-200/80 rounded-[20px] px-4 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_10px_30px_-12px_rgba(0,0,0,0.1)]">
            <p className="text-[15px] font-bold text-zinc-900 leading-snug">{done.title}</p>
            <p className="mt-0.5 text-[13px] text-zinc-600 leading-snug">{done.hint}</p>
            <button
              type="button"
              onClick={restart}
              className="mt-2 inline-flex items-center gap-1.5 min-h-[40px] px-2 -ml-2 text-[13px] font-bold text-zinc-600 hover:text-zinc-900 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset / New
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
