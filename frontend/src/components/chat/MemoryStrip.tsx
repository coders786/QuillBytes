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
 * one calm line above the composer naming exactly what Golu remembers.
 * Sparse memory renders nothing — never a lie, never a filler line.
 * #72: the FIRST MEETING facts (medium/board) ride the strip too — the
 * wizard's answers are visible the moment they are given.
 */
export default function MemoryStrip({ profile }: { profile: TeacherMemoryProfile | null }) {
  if (!profile || typeof profile !== "object") return null;
  const bits: string[] = [];
  // #74 the role leads — the strip speaks the persona's own face
  if (profile.role) bits.push(onboardingLabel("role", profile.role));
  if (profile.role_other) bits.push(profile.role_other);
  if (profile.class_level) bits.push(onboardingLabel("class_level", profile.class_level));
  if (profile.subjects?.length) bits.push(profile.subjects.slice(0, 2).join(", "));
  if (profile.work_focus) bits.push(onboardingLabel("work_focus", profile.work_focus));
  if (profile.doc_kinds?.length) bits.push(profile.doc_kinds.slice(0, 2).join(", "));
  if (profile.medium) bits.push(`${onboardingLabel("medium", profile.medium)} medium`);
  if (profile.board) bits.push(onboardingLabel("board", profile.board));
  if (profile.school_name) bits.push(profile.school_name);
  if (!bits.length) return null;
  return (
    <div className="flex items-center gap-1.5 px-3 py-1 text-[12px] text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-lg">
      <Brain className="w-3.5 h-3.5 shrink-0 text-zinc-400" strokeWidth={2} />
      <span className="truncate">
        <span className="font-semibold text-zinc-600">Golu yaad rakhta hai:</span>{" "}
        {bits.join(" · ")}
      </span>
    </div>
  );
}
