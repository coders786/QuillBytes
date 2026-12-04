"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Copy, Loader2, RefreshCw, Trash2, Zap } from "@/components/icons";
import {
  deleteSavedTemplate,
  fetchSavedTemplates,
  useSavedTemplate as markSavedTemplateUsed,
  type SavedTemplateRecord,
} from "@/lib/api";

/**
 * TemplateGallery — THE SAVED TEMPLATES (P1, "Saved Templates + Format
 * Copier"). The teacher's saved format copies (server-side, durable across
 * devices — the #46 IndexedDB designs complement them). One card per format:
 * Use karein rides the pick, Delete karein confirms with a two-tap.
 * All copy in Roman Urdu, big elder-clear buttons (min 44px), mobile-first.
 */

interface TemplateGalleryProps {
  /** Fired after the use bump succeeded — the chat door rides the pick. */
  onUse?: (t: SavedTemplateRecord) => void;
  /** Compact = inside the chat's door modal (smaller grid, tighter cards). */
  compact?: boolean;
}

/** Short updated date ("12 Mar") — client-rendered only (fetch on mount). */
function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function TemplateGallery({ onUse, compact = false }: TemplateGalleryProps) {
  const [templates, setTemplates] = useState<SavedTemplateRecord[]>([]);
  const [durable, setDurable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // THE TWO-TAP DELETE: the first tap arms ("Pakka delete?"), the second
  // tap deletes — never a browser confirm() on a big touch target.
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await fetchSavedTemplates();
      setTemplates(Array.isArray(data.templates) ? data.templates : []);
      setDurable(data.durable !== false);
    } catch (e) {
      // THE HONEST SURFACE (no auto-retry): the server's detail text verbatim.
      setErr(
        e instanceof Error && e.message
          ? e.message
          : "Templates load nahi hue — dobara koshish karein."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** USE: the pick bump rides first (honest — a failed bump shows its own
   *  hint), then the list refreshes and the caller takes the pick. */
  async function handleUse(t: SavedTemplateRecord) {
    if (busyId) return;
    setBusyId(t.id);
    setErr(null);
    try {
      await markSavedTemplateUsed(t.id);
    } catch (e) {
      setErr(
        e instanceof Error && e.message
          ? e.message
          : "Use nahi ho saka — dobara koshish karein."
      );
    }
    try {
      await load();
    } catch {
      /* the load error already surfaces inside load() */
    }
    setBusyId(null);
    onUse?.(t);
  }

  async function handleDelete(t: SavedTemplateRecord) {
    if (busyId) return;
    setBusyId(t.id);
    setErr(null);
    try {
      await deleteSavedTemplate(t.id);
      setConfirmId(null);
      await load();
    } catch (e) {
      setErr(
        e instanceof Error && e.message
          ? e.message
          : "Delete nahi hua — dobara koshish karein."
      );
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="py-10 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
        Templates load ho rahe hain…
      </div>
    );
  }

  if (err && templates.length === 0) {
    return (
      <div className="py-8 px-4 text-center space-y-3 bg-white rounded-xl border border-slate-200">
        <p className="text-xs text-slate-600 break-words">{err}</p>
        <button
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 h-11 px-4 rounded-lg bg-slate-900 hover:bg-slate-700 text-white text-xs font-bold transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Dobara koshish karein
        </button>
      </div>
    );
  }

  if (templates.length === 0) {
    return (
      <div className="py-12 px-4 text-center bg-white rounded-xl border border-slate-200 space-y-2">
        <Copy className="w-8 h-8 mx-auto text-slate-300" />
        <p className="text-sm font-semibold text-slate-700">Koi saved template nahi</p>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          Kisi purane paper ki photo bhejein, format copy ho jayega.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {err && (
        <p className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs break-words" role="alert">
          {err}
        </p>
      )}
      {!durable && (
        <p className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 text-xs" role="status">
          Sirf is device par save hua (store se connection nahi bana).
        </p>
      )}
      <div
        className={`grid gap-4 ${compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}
      >
        {templates.map((t) => {
          const usable = !!(t.base_html && t.base_html.trim());
          const confirming = confirmId === t.id;
          return (
            <div
              key={t.id}
              className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm flex flex-col gap-3"
            >
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                    {t.kind === "document" ? "Document" : "Paper"}
                  </span>
                  {t.source === "copied" && (
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-700 inline-flex items-center gap-1">
                      <Copy className="w-3 h-3" />
                      Copied
                    </span>
                  )}
                </div>
                <h3 className="font-bold text-sm text-slate-900 break-words">{t.name}</h3>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                  {t.use_count > 0 && (
                    <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                      <Zap className="w-3 h-3 text-emerald-600" />
                      {t.use_count} dafa use ho chuka
                    </span>
                  )}
                  {shortDate(t.updated_at) && (
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="w-3 h-3" />
                      {shortDate(t.updated_at)}
                    </span>
                  )}
                </div>
                {!usable && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                    Design missing — sirf summary saved thi
                  </p>
                )}
              </div>
              <div className="mt-auto flex items-stretch gap-2 pt-1 border-t border-slate-100">
                <button
                  onClick={() => void handleUse(t)}
                  disabled={!usable || busyId === t.id}
                  className="flex-1 min-w-0 h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:cursor-not-allowed"
                  title={usable ? "Is format se agla document banen" : "Design missing — sirf summary saved thi"}
                >
                  {busyId === t.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  Use karein
                </button>
                <button
                  onClick={() => (confirming ? void handleDelete(t) : setConfirmId(t.id))}
                  disabled={busyId === t.id}
                  className={`shrink-0 h-11 px-3.5 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50 ${
                    confirming
                      ? "border-red-600 bg-red-600 hover:bg-red-700 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:text-red-700 hover:border-red-300"
                  }`}
                  title={confirming ? "Pakka delete — dobara tap karein" : "Delete karein"}
                  aria-label={confirming ? `Pakka delete: ${t.name}` : `Delete karein: ${t.name}`}
                >
                  {busyId === t.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {confirming ? "Pakka delete?" : "Delete karein"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
