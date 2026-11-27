"use client";

import { Loader2, Save } from "@/components/icons";

/**
 * EditorSaveBar — the sticky save footer both in-app editors share (the
 * word-sheet editor and the card editor). Thumb-reach, safe-area aware:
 * one honest dirty-state line + [Rad karein] / [Save karein].
 */
export function EditorSaveBar({
  saving,
  onSave,
  onCancel,
  dirty,
}: {
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  dirty: boolean;
}) {
  return (
    <div
      className="shrink-0 border-t border-zinc-200 bg-white px-3 pt-2 flex items-center gap-2"
      style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
    >
      <span className="text-[10.5px] text-zinc-500 flex-1 min-w-0 truncate">
        {dirty ? "Tabdeeliyan mojood hain" : "Koi tabdeeli nahi — seedha likhna shuru karein"}
      </span>
      <button
        onClick={onCancel}
        disabled={saving}
        className="h-11 px-4 rounded-xl border border-zinc-300 text-zinc-700 text-sm font-bold hover:bg-zinc-100 transition disabled:opacity-60"
        title="Edits rad karein — sheet waisi hi rahegi"
        aria-label="Edits rad karein"
      >
        Rad karein
      </button>
      <button
        onClick={onSave}
        disabled={saving}
        className="h-11 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition disabled:opacity-60"
        title="Save karein — download/print nayi sheet denge"
        aria-label="Sheet save karein"
      >
        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
        Save karein
      </button>
    </div>
  );
}
