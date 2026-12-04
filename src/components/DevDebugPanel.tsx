"use client";

/**
 * THE DEV DEBUG PANEL (2026-12 mandate: "on the page add every developer
 * related debugging and raw error and warning catching system for dev
 * only.") — a floating, tabbed, monospace console for the REAL errors:
 * engine raw traces, network responses, console output, render crashes.
 *
 * DEV-ONLY: mounts nothing unless the dev flag is on (?dev=1 once, or
 * localStorage `qb_dev_debug=1`). Teachers never see it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clearDevDebug,
  copyDevDebugAll,
  disableDevDebug,
  enableDevDebug,
  formatTs,
  getDevDebugEntries,
  installDevCapture,
  isDevDebugEnabled,
  subscribeDevDebug,
  type DevDebugEntry,
  type DevDebugKind,
} from "@/lib/devdebug";

type Tab = "all" | "engine" | "network" | "console";

const KIND_TAB: Record<DevDebugKind, Tab> = {
  engine_error: "engine",
  engine_retry: "engine",
  engine_event: "engine",
  boundary: "engine",
  network: "network",
  console: "console",
  window_error: "console",
  unhandled_rejection: "console",
};

function kindColor(e: DevDebugEntry): string {
  if (e.kind === "engine_error" || e.kind === "boundary" || e.kind === "window_error" || e.kind === "unhandled_rejection") return "text-red-600 dark:text-red-400";
  if (e.kind === "engine_retry") return "text-amber-600 dark:text-amber-400";
  if (e.kind === "network") return e.status && e.status >= 400 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400";
  if (e.kind === "console") return "text-orange-600 dark:text-orange-400";
  return "text-muted-foreground";
}

function hasDetail(e: DevDebugEntry): boolean {
  return Boolean(e.detail && e.detail.trim());
}

export function DevDebugPanel() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<DevDebugEntry[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);

  useEffect(() => {
    setEnabled(isDevDebugEnabled());
    const off = subscribeDevDebug(() => setEntries(getDevDebugEntries()));
    // poll once in case the flag flips via ?dev=1 before hydration
    const t = window.setTimeout(() => {
      installDevCapture();
      setEnabled(isDevDebugEnabled());
    }, 400);
    return () => {
      off();
      window.clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries, open]);

  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  }, []);

  const filtered = useMemo(
    () => (tab === "all" ? entries : entries.filter((e) => KIND_TAB[e.kind] === tab)),
    [entries, tab],
  );

  const counts = useMemo(() => {
    const c = { engine: 0, network: 0, console: 0 };
    for (const e of entries) {
      const t = KIND_TAB[e.kind];
      if (t in c) c[t as keyof typeof c] += 1;
    }
    return c;
  }, [entries]);

  if (!enabled) return null;

  return (
    <>
      {/* The floating launcher */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="fixed bottom-3 right-3 z-[70] flex h-9 items-center gap-1.5 rounded-full border border-dashed border-muted-foreground/50 bg-background/90 px-3 font-mono text-[11px] font-semibold text-muted-foreground shadow-sm backdrop-blur hover:text-foreground"
        aria-label={open ? "Close dev debug panel" : "Open dev debug panel"}
      >
        <span className={`inline-block h-2 w-2 rounded-full ${entries.some((e) => e.kind === "engine_error" || e.kind === "boundary") ? "bg-red-500" : "bg-emerald-500"}`} />
        DEV
        {entries.length > 0 && (
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px]">{entries.length}</span>
        )}
      </button>

      {open && (
        <div
          className="fixed bottom-14 right-3 z-[70] flex max-h-[70vh] w-[min(94vw,720px)] flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
          role="dialog"
          aria-label="Developer debug panel"
        >
          {/* Header */}
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <span className="font-mono text-xs font-bold tracking-wide">DEV DEBUG — raw errors</span>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                className="rounded-md border px-2 py-1 font-mono text-[10px] hover:bg-muted"
                onClick={async () => {
                  try {
                    await copyDevDebugAll();
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  } catch { /* clipboard denied */ }
                }}
              >
                {copied ? "copied" : "copy all"}
              </button>
              <button
                type="button"
                className="rounded-md border px-2 py-1 font-mono text-[10px] hover:bg-muted"
                onClick={() => clearDevDebug()}
              >
                clear
              </button>
              <button
                type="button"
                className="rounded-md border px-2 py-1 font-mono text-[10px] text-red-600 hover:bg-muted"
                onClick={() => {
                  disableDevDebug();
                  setEnabled(false);
                }}
              >
                turn off
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex items-center gap-1 border-b px-2 py-1.5">
            {(
              [
                ["all", `all ${entries.length}`],
                ["engine", `engine ${counts.engine}`],
                ["network", `net ${counts.network}`],
                ["console", `console ${counts.console}`],
              ] as Array<[Tab, string]>
            ).map(([t, label]) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-md px-2 py-1 font-mono text-[10px] ${tab === t ? "bg-foreground text-background" : "hover:bg-muted"}`}
              >
                {label}
              </button>
            ))}
            <span className="ml-auto pr-1 font-mono text-[9px] text-muted-foreground">
              enable anywhere: URL ?dev=1 · storage qb_dev_debug=1
            </span>
          </div>

          {/* Entries */}
          <div
            ref={listRef}
            onScroll={onScroll}
            className="max-h-[52vh] min-h-[160px] overflow-y-auto bg-muted/30 px-2 py-1.5 font-mono text-[11px] leading-relaxed"
          >
            {filtered.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground">
                No entries yet — send a turn, and every raw error / retry / network call lands here.
              </div>
            ) : (
              filtered.map((e) => (
                <div key={e.id} className="border-b border-border/40 py-1 last:border-0">
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 text-left"
                    onClick={() => setExpanded(expanded === e.id ? null : e.id)}
                  >
                    <span className="shrink-0 text-[10px] text-muted-foreground">{formatTs(e.ts)}</span>
                    <span className={`min-w-0 flex-1 break-words ${kindColor(e)}`}>
                      {e.title}
                      {hasDetail(e) && expanded !== e.id && (
                        <span className="ml-1 text-[9px] text-muted-foreground">[+]</span>
                      )}
                    </span>
                    {e.status !== undefined && (
                      <span className={`shrink-0 rounded px-1 text-[10px] ${e.status >= 400 ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"}`}>
                        {e.status}
                      </span>
                    )}
                  </button>
                  {expanded === e.id && e.detail && (
                    <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-background p-2 text-[10px] text-foreground/90">
                      {e.detail}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default DevDebugPanel;
