import type { ComposeIntake } from "@/lib/api";

/** The six details we gather before composing a paper, in engine order.
 *  A dot fills (emerald) as soon as the teacher has answered that field. */
const FIELDS: { key: keyof ComposeIntake; label: string }[] = [
  { key: "class_or_grade", label: "Class" },
  { key: "subject_name", label: "Subject" },
  { key: "exam_type", label: "Exam type" },
  { key: "total_marks", label: "Marks" },
  { key: "duration", label: "Time" },
  { key: "question_count", label: "Questions" },
];

function isFilled(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/** Tiny six-dot progress row shown under the assistant's last question while
 *  the paper details are still being gathered. Hidden when intake is null. */
export default function IntakeDots({ intake }: { intake: ComposeIntake | null }) {
  if (!intake) return null;
  const filled = FIELDS.filter((f) => isFilled(intake[f.key])).length;
  return (
    <div
      className="flex items-center gap-1.5 pl-8"
      role="img"
      aria-label={`${filled} of 6 details gathered`}
    >
      {FIELDS.map((f) => {
        const done = isFilled(intake[f.key]);
        return (
          <span
            key={f.key}
            title={f.label}
            className={`w-2 h-2 rounded-full transition-colors duration-200 ${
              done ? "bg-emerald-600" : "bg-[#E4E4E7]"
            }`}
          />
        );
      })}
    </div>
  );
}
