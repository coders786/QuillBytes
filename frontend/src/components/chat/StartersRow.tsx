"use client";

/** Three plain-language ways to start — each sends its text as the very
 *  first message of a brand-new chat. */
const STARTERS: { label: string; text: string }[] = [
  {
    label: "Class 5 Sindhi paper — 20 MCQs",
    text: "Make a Class 5 Sindhi paper with 20 MCQs",
  },
  {
    label: "Make a paper from a photo",
    text: "I have a photo of a paper I want to make something like",
  },
  {
    label: "Marksheet from my register",
    text: "I want to make a marksheet from my attendance register",
  },
];

export default function StartersRow({
  onPick,
  disabled = false,
}: {
  onPick: (text: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="w-full flex flex-col sm:flex-row gap-2.5">
      {STARTERS.map((s) => (
        <button
          key={s.label}
          type="button"
          disabled={disabled}
          onClick={() => onPick(s.text)}
          className="flex-1 rounded-2xl border border-[#E4E4E7] bg-white px-4 py-3 text-sm font-medium text-[#18181B] text-left transition duration-200 hover:border-[#18181B]/30 hover:scale-[1.01] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#18181B]/10"
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
