"use client";

import { Brain } from "@/components/icons";
import {
  onboardingLabel,
  type TeacherMemoryProfile,
} from "@/lib/api";

/**
 * MemoryStrip — THE TEACHER CONTEXT, MADE HONEST (#71, user mandate:
 * "If they open a new chat tomorrow and say 'Make another test like last
 * time,' the app already knows their layout, marking style, and recent
 * chapters"). Memory is automatic, but elders trust what they can SEE:
 * one calm line above the composer naming exactly what Quill remembers.
 * Sparse memory renders nothing — never a lie, never a filler line.
 * #72: the FIRST MEETING facts (medium/board) ride the strip too — the
 * wizard's answers are visible the moment they are given.
 *
 * #78 THE MATCH (user mandate: "what is this mismatch between text"):
 * the persona ("Class 1–5 · Social Studies") used to stand alone while
 * the turn above it worked on something else entirely (10 English BSEK)
 * — the strip contradicted the work. The current chat's working facts
 * (the intake Quill saved) render beside the persona as the honest
 * "abhi ka kaam" line: persona AND present, one line, zero lies.
 */
export default function MemoryStrip({
  profile,
  current,
}: {
  profile: TeacherMemoryProfile | null;
  /** The current chat's working facts (the live/landed intake) —
   *  class_or_grade, subject_name, board — the "abhi" half of the line. */
  current?: Record<string, unknown> | null;
}) {
  const personaBits: string[] = [];
  if (profile && typeof profile === "object") {
    // #74 the role leads — the strip speaks the persona's own face
    if (profile.role) personaBits.push(onboardingLabel("role", profile.role));
    if (profile.role_other) personaBits.push(profile.role_other);
    if (profile.class_level) personaBits.push(onboardingLabel("class_level", profile.class_level));
    if (profile.subjects?.length) personaBits.push(profile.subjects.slice(0, 2).join(", "));
    if (profile.work_focus) personaBits.push(onboardingLabel("work_focus", profile.work_focus));
    if (profile.doc_kinds?.length) personaBits.push(profile.doc_kinds.slice(0, 2).join(", "));
    if (profile.medium) personaBits.push(`${onboardingLabel("medium", profile.medium)} medium`);
    if (profile.board) personaBits.push(onboardingLabel("board", profile.board));
    if (profile.school_name) personaBits.push(profile.school_name);
  }
  // THE "ABHI" FACTS (#78): the intake's canonical words — the facts Quill
  // is ACTUALLY working with this chat. Raw values, the teacher's own
  // words, never invented.
  const abhiBits: string[] = [];
  if (current && typeof current === "object") {
    const cls = String(current.class_or_grade || "").trim();
    if (cls) abhiBits.push(/^\d/.test(cls) ? `Class ${cls}` : cls);
    const subject = String(current.subject_name || "").trim();
    if (subject) abhiBits.push(subject);
    const board = String(current.board || "").trim();
    if (board) abhiBits.push(board);
  }
  if (!personaBits.length && !abhiBits.length) return null;
  return (
    <div className="flex items-center gap-1.5 px-3 py-1 text-[12px] text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-lg">
      <Brain className="w-3.5 h-3.5 shrink-0 text-zinc-400" strokeWidth={2} />
      <span className="truncate">
        <span className="font-semibold text-zinc-600">Quill yaad rakhta hai:</span>{" "}
        {personaBits.join(" · ")}
        {personaBits.length && abhiBits.length ? (
          <span className="text-zinc-400">
            {" · "}
            <span className="font-semibold text-zinc-600">
              abhi ka kaam: {abhiBits.join(" · ")}
            </span>
          </span>
        ) : (
          abhiBits.length > 0 && (
            <span className="font-semibold text-zinc-600">
              abhi ka kaam: {abhiBits.join(" · ")}
            </span>
          )
        )}
      </span>
    </div>
  );
}
