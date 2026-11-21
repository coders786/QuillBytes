"use client";

import { Brain } from "lucide-react";
import type { TeacherMemoryProfile } from "@/lib/api";

/**
 * MemoryStrip — THE TEACHER CONTEXT, MADE HONEST (#71, user mandate:
 * "If they open a new chat tomorrow and say 'Make another test like last
 * time,' the app already knows their layout, marking style, and recent
 * chapters"). Memory is automatic, but elders trust what they can SEE:
 * one calm line above the composer naming exactly what Golu remembers.
 * Sparse memory renders nothing — never a lie, never a filler line.
 */
export default function MemoryStrip({ profile }: { profile: TeacherMemoryProfile | null }) {
  if (!profile || typeof profile !== "object") return null;
  const bits: string[] = [];
  if (profile.class_level) bits.push(profile.class_level);
  if (profile.subjects?.length) bits.push(profile.subjects.slice(0, 2).join(", "));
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
