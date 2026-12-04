"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cancelJob, fetchJobLog, JobEvent } from "@/lib/api";
import { BackendImage } from "@/components/BackendImage";

export interface LiveOcrConsoleProps {
  jobId: string | null;
  onComplete?: (result: { elapsed_seconds: number; pages: number }) => void;
  onError?: (message: string) => void;
  /** Fired when the run ends because the USER cancelled it (console Cancel
   *  button). Distinct from onError — a cancel is a deliberate stop, not a
   *  malfunction; the parent uses it to unlock the model selectors for a
   *  manual retry instead of painting a red error banner. */
  onCancelled?: () => void;
  className?: string;
}

type Phase = "standby" | "loading" | "live" | "complete" | "failed" | "cancelled";

const SINDHI_FONT =
  "'Noto Nastaliq Urdu', 'Lateef', 'Amiri', 'Scheherazade New', serif";
const sindhiStyle = { fontFamily: SINDHI_FONT };

// ---------------------------------------------------------------------------
// Render model: the raw event stream is folded into display rows.
// ---------------------------------------------------------------------------

interface StatusRow {
  kind: "status";
  key: string;
  stage: string;
  message: string;
  page_no?: number;
  total_pages?: number;
  filename?: string;
  result?: { elapsed_seconds?: number; pages?: number };
}
interface ThoughtRow {
  kind: "thought";
  key: string;
  text: string;
}
interface PythonRow {
  kind: "python";
  key: string;
  round: number;
  block: number;
  code: string;
  interpreter?: string;
}
interface PythonResultRow {
  kind: "python_result";
  key: string;
  round: number;
  block: number;
  exit_code: number;
  stdout: string;
  stderr: string;
  files: string[];
  duration_ms?: number;
  code_repaired?: boolean;
  transport_fixes?: string[];
  parse_error?: string | null;
  transport_note?: string;
  interpreter?: string;
}
interface CropsRow {
  kind: "crops";
  key: string;
  crops: { url: string; label?: string; source?: string }[];
}
interface CorrectionRow {
  kind: "correction";
  key: string;
  original: string;
  corrected: string;
  reason?: string;
  confidence?: string;
}
interface ValidatorRow {
  kind: "validator";
  key: string;
  message: string;
  severity: string;
}
interface UsageRow {
  kind: "usage";
  key: string;
  input_tokens: number;
  output_tokens: number;
  model?: string;
  engine?: string;
}
interface CertaintyRow {
  kind: "certainty";
  key: string;
  score: number;
  band: string;
  message: string;
}
interface GenericRow {
  kind: "generic";
  key: string;
  eventType: string;
}

type Row =
  | StatusRow
  | ThoughtRow
  | PythonRow
  | PythonResultRow
  | CropsRow
  | CorrectionRow
  | ValidatorRow
  | UsageRow
  | CertaintyRow
  | GenericRow;

function buildRows(events: JobEvent[]): Row[] {
  const rows: Row[] = [];
  const statusIndexByKey = new Map<string, number>();

  for (const ev of events) {
    switch (ev.type) {
      case "status": {
        // Merge a stage's start row with later same-stage rows (per page).
        const key = `${ev.stage ?? ""}|${ev.page_no ?? ""}`;
        const idx = statusIndexByKey.get(key);
        if (
          idx !== undefined &&
          rows[idx] &&
          rows[idx].kind === "status" &&
          (rows[idx] as StatusRow).stage === (ev.stage ?? "")
        ) {
          const prev = rows[idx] as StatusRow;
          rows[idx] = {
            ...prev,
            message: ev.message ?? prev.message,
            page_no: ev.page_no ?? prev.page_no,
            total_pages: ev.total_pages ?? prev.total_pages,
            filename: ev.filename ?? prev.filename,
            result: ev.result ?? prev.result,
          };
        } else {
          statusIndexByKey.set(key, rows.length);
          rows.push({
            kind: "status",
            key: `e${ev.seq}`,
            stage: ev.stage ?? "status",
            message: ev.message ?? "",
            page_no: ev.page_no,
            total_pages: ev.total_pages,
            filename: ev.filename,
            result: ev.result,
          });
        }
        break;
      }
      case "thought":
        rows.push({
          kind: "thought",
          key: `e${ev.seq}`,
          text: ev.text ?? "",
        });
        break;
      case "python":
        rows.push({
          kind: "python",
          key: `e${ev.seq}`,
          round: ev.round ?? 0,
          block: ev.block ?? 0,
          code: ev.code ?? "",
          interpreter: ev.interpreter,
        });
        break;
      case "python_result":
        rows.push({
          kind: "python_result",
          key: `e${ev.seq}`,
          round: ev.round ?? 0,
          block: ev.block ?? 0,
          exit_code: ev.exit_code ?? 0,
          stdout: ev.stdout ?? "",
          stderr: ev.stderr ?? "",
          files: ev.files ?? [],
          duration_ms: ev.duration_ms,
          code_repaired: ev.code_repaired,
          transport_fixes: ev.transport_fixes,
          parse_error: ev.parse_error,
          transport_note: ev.transport_note,
          interpreter: ev.interpreter,
        });
        break;
      case "crop": {
        const last = rows[rows.length - 1];
        if (last && last.kind === "crops") {
          last.crops.push({
            url: ev.url ?? "",
            label: ev.label,
            source: ev.source,
          });
        } else {
          rows.push({
            kind: "crops",
            key: `e${ev.seq}`,
            crops: [{ url: ev.url ?? "", label: ev.label, source: ev.source }],
          });
        }
        break;
      }
      case "correction":
        rows.push({
          kind: "correction",
          key: `e${ev.seq}`,
          original: ev.original ?? "",
          corrected: ev.corrected ?? "",
          reason: ev.reason,
          confidence: ev.confidence,
        });
        break;
      case "validator":
        rows.push({
          kind: "validator",
          key: `e${ev.seq}`,
          message: ev.message ?? "",
          severity: ev.severity ?? "info",
        });
        break;
      case "usage":
        rows.push({
          kind: "usage",
          key: `e${ev.seq}`,
          input_tokens: ev.input_tokens ?? 0,
          output_tokens: ev.output_tokens ?? 0,
          model: ev.model,
          engine: ev.engine,
        });
        break;
      case "certainty":
        rows.push({
          kind: "certainty",
          key: `e${ev.seq}`,
          score: typeof ev.score === "number" ? ev.score : 0,
          band: typeof ev.band === "string" ? ev.band : "medium",
          message: ev.message ?? "",
        });
        break;
      default:
        rows.push({ kind: "generic", key: `e${ev.seq}`, eventType: ev.type });
    }
  }
  return rows;
}

interface RunStats {
  events: number;
  python: number;
  crops: number;
  corrections: number;
  validatorFlags: number;
  thoughts: number;
  tokensIn: number;
  tokensOut: number;
  elapsedSec: number | null;
}

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m <= 0) return `${s}s`;
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

function formatTokens(n: number): string {
  return n.toLocaleString("en-US");
}

function confidenceChipClass(confidence: string): string {
  switch (confidence.toLowerCase()) {
    case "high":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/40";
    case "low":
      return "bg-red-500/10 text-red-300 border-red-500/40";
    default:
      return "bg-amber-500/15 text-amber-300 border-amber-500/40";
  }
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-stone-500">{label}</span>
      <span className="text-stone-200 font-bold tabular-nums">{value}</span>
    </div>
  );
}

export default function LiveOcrConsole({
  jobId,
  onComplete,
  onError,
  onCancelled,
  className,
}: LiveOcrConsoleProps) {
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [phase, setPhase] = useState<Phase>("standby");
  const [streamNotice, setStreamNotice] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  // USER CANCEL: idle → requesting (POST in flight) → requested (waiting for
  // the worker to hit its next safe stop point and emit the terminal event).
  const [cancelState, setCancelState] = useState<"idle" | "requesting" | "requested">("idle");

  // Events kept per jobId so re-renders / revisits never reset the view.
  const eventsStoreRef = useRef<Map<string, JobEvent[]>>(new Map());
  const firedRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Callbacks via refs so the streaming effect depends only on jobId.
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onCancelledRef = useRef(onCancelled);
  onCancelledRef.current = onCancelled;

  const handleCancelRun = async () => {
    if (!jobId || cancelState !== "idle") return;
    setCancelState("requesting");
    try {
      await cancelJob(jobId);
      setCancelState("requested");
    } catch (e: any) {
      // 409 = already finished / cancel couldn't reach the running instance.
      // The poll loop settles the phase either way; surface the reason.
      setCancelState("idle");
      setStreamNotice(e?.message || "Cancel failed");
    }
  };

  useEffect(() => {
    if (!jobId) {
      setEvents([]);
      setPhase("standby");
      setStreamNotice(null);
      return;
    }

    let cancelled = false;
    const job = jobId;

    const cached = eventsStoreRef.current.get(job);
    setEvents(cached ?? []);
    setPhase("loading");
    setStreamNotice(null);
    setCancelState("idle");

    const merge = (incoming: JobEvent[]): JobEvent[] => {
      const store = eventsStoreRef.current;
      const existing = store.get(job) ?? [];
      const seen = new Set(existing.map((e) => e.seq));
      const fresh = incoming.filter(
        (e) => e && typeof e.seq === "number" && !seen.has(e.seq)
      );
      if (fresh.length === 0) return existing;
      const merged = [...existing, ...fresh].sort((a, b) => a.seq - b.seq);
      store.set(job, merged);
      return merged;
    };

    const fireComplete = (result: { elapsed_seconds: number; pages: number }) => {
      if (firedRef.current === job) return;
      firedRef.current = job;
      onCompleteRef.current?.(result);
    };
    const fireError = (message: string) => {
      if (firedRef.current === job) return;
      firedRef.current = job;
      onErrorRef.current?.(message);
    };
    const fireCancelled = () => {
      if (firedRef.current === job) return;
      firedRef.current = job;
      onCancelledRef.current?.();
    };

    (async () => {
      // 1) LOG-FIRST: if the job already finished, render statically and
      //    never open an EventSource (prevents remount loops for done jobs).
      let logStatus = "unknown";
      let logEvents: JobEvent[] = [];
      try {
        const log = await fetchJobLog(job);
        logStatus = log.status || "unknown";
        logEvents = Array.isArray(log.events) ? log.events : [];
      } catch {
        logStatus = "running"; // log unreachable — fall through to live SSE
      }
      if (cancelled) return;

      if (logStatus === "done" || logStatus === "error" || logStatus === "cancelled") {
        setEvents(merge(logEvents));
        setPhase(
          logStatus === "done" ? "complete" : logStatus === "cancelled" ? "cancelled" : "failed"
        );
        return; // NO EventSource, NO onComplete/onError
      }

      const merged = merge(logEvents);
      setEvents(merged);
      // Cold-registry edge: log says "unknown" but contains a terminal status.
      const terminal = [...merged]
        .reverse()
        .find(
          (e) =>
            e.type === "status" &&
            (e.stage === "done" || e.stage === "error" || e.stage === "cancelled")
        );
      if (terminal) {
        setPhase(
          terminal.stage === "done"
            ? "complete"
            : terminal.stage === "cancelled"
              ? "cancelled"
              : "failed"
        );
        return;
      }

      // 2) LIVE: poll the job log (no long-lived SSE).
      //    Why not EventSource: a streaming response occupies the single
      //    serverless instance for the whole extraction, forcing every other
      //    request onto fresh instances with empty ephemeral storage. Short
      //    serialized polls of /api/jobs/{id}/log deliver the same events
      //    (the log endpoint replays the persisted JSONL) while keeping all
      //    traffic on the warm instance. Dedupe by seq; stop on terminal.
      setPhase("live");
      let stopped = false;
      let consecutiveErrors = 0;
      // DEAD-AIR GUARD state: a live producer emits SOMETHING at least every
      // ~8s (the TTFT heartbeat ticks self-replacing status events). If the
      // event log stops advancing while the job claims to be running, the
      // serverless invocation was hard-killed (observed live 2026-11-02:
      // 234s of 'first byte pending' heartbeats, then silence — no terminal
      // event was ever written, so the console would show LIVE forever).
      let lastSeq = -1;
      let lastProgressAt = Date.now();
      let emptyPolls = 0;
      const declareDead = (reason: string) => {
        stopped = true;
        setPhase("failed");
        fireError(
          `${reason} The run was most likely killed by the serverless time cap before it could finish — tap Extract again to retry (already-extracted pages are skipped and kept).`
        );
      };
      const finishWith = (ev: JobEvent) => {
        stopped = true;
        const first = (eventsStoreRef.current.get(job) ?? [])[0];
        if (ev.stage === "done") {
          setPhase("complete");
          fireComplete({
            elapsed_seconds:
              ev.result?.elapsed_seconds ??
              (first && ev.ts ? Math.max(0, ev.ts - first.ts) : 0),
            pages: ev.result?.pages ?? ev.total_pages ?? 0,
          });
        } else if (ev.stage === "cancelled") {
          setPhase("cancelled");
          fireCancelled();
        } else {
          setPhase("failed");
          fireError(ev.message || "Extraction failed");
        }
      };

      while (!stopped && !cancelled) {
        await new Promise((r) => setTimeout(r, 1000));
        if (stopped || cancelled) break;
        let log: { status?: string; events?: JobEvent[] } | null = null;
        try {
          log = await fetchJobLog(job);
          consecutiveErrors = 0;
          if (streamNotice) setStreamNotice(null);
        } catch {
          consecutiveErrors += 1;
          if (consecutiveErrors >= 3) {
            setStreamNotice("status poll hiccup — still watching the same run (no re-dispatch)");
          }
          continue;
        }
        if (cancelled || stopped) break;
        const incoming = Array.isArray(log.events) ? log.events : [];
        const merged = merge(incoming);
        setEvents(merged);
        const status = (log.status || "").toLowerCase();
        // DEAD-AIR GUARD: decide liveness from event-seq progression.
        const maxSeq = merged.length ? merged[merged.length - 1].seq : -1;
        const nowMs = Date.now();
        if (maxSeq !== lastSeq) {
          lastSeq = maxSeq;
          lastProgressAt = nowMs;
        }
        const quietS = (nowMs - lastProgressAt) / 1000;
        if (status !== "done" && status !== "error" && status !== "cancelled") {
          if (merged.length > 0 && quietS >= 90) {
            declareDead(`Console went quiet for ${Math.round(quietS)}s (last event seq ${maxSeq}).`);
            break;
          }
          if (merged.length === 0) {
            emptyPolls += 1;
            if (emptyPolls >= 30) {
              declareDead("Job log unreachable for 30s");
              break;
            }
          } else {
            emptyPolls = 0;
          }
        }
        const terminal =
          status === "done" || status === "error" || status === "cancelled"
            ? [...merged]
                .reverse()
                .find(
                  (e) =>
                    e.type === "status" &&
                    (e.stage === "done" || e.stage === "error" || e.stage === "cancelled")
                )
            : undefined;
        if (terminal) {
          finishWith(terminal);
          break;
        }
        if (status === "done" || status === "error" || status === "cancelled") {
          // Registry reported terminal but no status event present —
          // synthesize from the log tail so the UI still settles.
          const tail = [...merged]
            .reverse()
            .find((e) => e.type === "status");
          if (tail) {
            finishWith({ ...tail, stage: status });
          } else if (status === "done") {
            stopped = true;
            setPhase("complete");
            fireComplete({ elapsed_seconds: 0, pages: 0 });
          } else {
            stopped = true;
            setPhase("failed");
            fireError("Extraction failed");
          }
          break;
        }
      }
    })();

    return () => {
      cancelled = true; // stops the log-polling loop
    };
  }, [jobId]);

  // Auto-scroll while live; manual scroll disables it until "jump to latest".
  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [events, autoScroll]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    setAutoScroll(atBottom);
  };

  const jumpToLatest = () => {
    setAutoScroll(true);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const rows = useMemo(() => buildRows(events), [events]);

  const stats: RunStats = useMemo(() => {
    const first = events.length ? events[0].ts : undefined;
    const last = events.length ? events[events.length - 1].ts : undefined;
    return {
      events: events.length,
      python: events.filter((e) => e.type === "python").length,
      crops: events.filter((e) => e.type === "crop").length,
      corrections: events.filter((e) => e.type === "correction").length,
      validatorFlags: events.filter((e) => e.type === "validator").length,
      thoughts: events.filter((e) => e.type === "thought").length,
      tokensIn: events.reduce((acc, e) => acc + (e.input_tokens ?? 0), 0),
      tokensOut: events.reduce((acc, e) => acc + (e.output_tokens ?? 0), 0),
      elapsedSec:
        first !== undefined && last !== undefined ? Math.max(0, last - first) : null,
    };
  }, [events]);

  // USER CANCEL: the backend emits a 'cancelling' status event the moment
  // the request lands — flip the badge so the wind-down is visible even
  // while the current engine call is still finishing.
  const cancellingSeen = useMemo(
    () => events.some((e) => e.type === "status" && e.stage === "cancelling"),
    [events]
  );

  const badge = (() => {
    if (phase === "live" || phase === "loading") {
      if (cancellingSeen || cancelState !== "idle") {
        return (
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            CANCELLING…
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          {phase === "loading" ? "SYNCING" : "LIVE"}
        </span>
      );
    }
    if (phase === "complete") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
          COMPLETE
        </span>
      );
    }
    if (phase === "cancelled") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/40">
          CANCELLED
        </span>
      );
    }
    if (phase === "failed") {
      return (
        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 border border-red-500/40">
          FAILED
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-stone-800 text-stone-400 border border-stone-700">
        STANDBY
      </span>
    );
  })();

  const renderRow = (row: Row) => {
    switch (row.kind) {
      case "status":
        return (
          <div
            key={row.key}
            className="flex items-start gap-2 text-[12px] leading-relaxed"
          >
            <span className="text-emerald-400 shrink-0">&gt;</span>
            <span className="text-emerald-400 font-bold uppercase tracking-wider shrink-0 w-[72px]">
              {row.stage}
            </span>
            <span className="text-stone-300 min-w-0 break-words">
              {row.message}
              {row.filename && (
                <span className="text-stone-500"> &middot; {row.filename}</span>
              )}
              {(row.page_no !== undefined || row.total_pages !== undefined) && (
                <span className="ml-2 text-[10px] px-1.5 py-px rounded bg-stone-800 border border-stone-700 text-stone-400 whitespace-nowrap align-middle">
                  page {row.page_no ?? "?"}/{row.total_pages ?? "?"}
                </span>
              )}
            </span>
          </div>
        );
      case "thought":
        return (
          <div
            key={row.key}
            className="flex items-start gap-2 text-[12px] leading-relaxed"
          >
            <span className="text-amber-500/80 font-bold tracking-wider text-[10px] mt-0.5 shrink-0">
              THOUGHT
            </span>
            <span
              dir="auto"
              className="italic text-stone-500 min-w-0 break-words"
              style={sindhiStyle}
            >
              {row.text}
            </span>
          </div>
        );
      case "python":
        return (
          <div
            key={row.key}
            className="rounded-lg border border-stone-800 bg-neutral-900/70 overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-stone-800 bg-stone-900/60">
              <span className="text-[10px] font-bold tracking-wider text-amber-400">
                PYTHON &middot; AI-written Python &mdash; round {row.round}.
                {row.block}
              </span>
              {row.interpreter && (
                <span className="text-[10px] text-stone-500 truncate">
                  {row.interpreter}
                </span>
              )}
            </div>
            <pre className="px-3 py-2.5 text-[11.5px] leading-relaxed text-emerald-200 overflow-x-auto whitespace-pre-wrap break-words">
              {row.code}
            </pre>
          </div>
        );
      case "python_result": {
        const ok = row.exit_code === 0;
        const hasHarnessNote =
          Boolean(row.transport_note) ||
          (row.transport_fixes !== undefined && row.transport_fixes.length > 0) ||
          Boolean(row.parse_error);
        return (
          <div
            key={row.key}
            className="rounded-lg border border-stone-800 bg-black/50 overflow-hidden"
          >
            <div className="flex items-center flex-wrap gap-2 px-3 py-1.5 border-b border-stone-800 bg-stone-900/40">
              <span className="text-[10px] font-bold tracking-wider text-stone-400">
                OUTPUT &middot; round {row.round}.{row.block}
              </span>
              <span
                className={`text-[10px] font-bold px-1.5 py-px rounded border ${
                  ok
                    ? "text-emerald-400 border-emerald-500/40 bg-emerald-500/10"
                    : "text-red-400 border-red-500/40 bg-red-500/10"
                }`}
              >
                exit {row.exit_code}
              </span>
              {row.code_repaired && (
                <span className="text-[10px] text-amber-400 border border-amber-500/40 bg-amber-500/10 px-1.5 py-px rounded">
                  auto-repaired
                </span>
              )}
              {typeof row.duration_ms === "number" && (
                <span className="text-[10px] text-stone-500">
                  {formatTokens(row.duration_ms)} ms
                </span>
              )}
              {row.interpreter && (
                <span className="text-[10px] text-stone-600 truncate">
                  {row.interpreter}
                </span>
              )}
            </div>
            {row.stdout && (
              <pre className="px-3 py-2 text-[11.5px] leading-relaxed text-stone-300 whitespace-pre-wrap break-words">
                {row.stdout}
              </pre>
            )}
            {row.stderr && (
              <pre className="px-3 py-2 text-[11.5px] leading-relaxed text-red-400 whitespace-pre-wrap break-words border-t border-red-500/20">
                {row.stderr}
              </pre>
            )}
            {row.files.length > 0 && (
              <div className="px-3 py-1.5 flex flex-wrap gap-1.5 border-t border-stone-800/70">
                {row.files.map((f, i) => (
                  <span
                    key={i}
                    className="text-[10px] px-1.5 py-px rounded bg-stone-800 text-stone-400 border border-stone-700"
                  >
                    {f}
                  </span>
                ))}
              </div>
            )}
            {hasHarnessNote && (
              <details className="border-t border-amber-500/30 bg-amber-500/5">
                <summary className="cursor-pointer select-none px-3 py-1.5 text-[10px] font-bold tracking-wider text-amber-400">
                  &wedge; harness note &mdash; execution transport adjusted
                  automatically
                </summary>
                <div className="px-3 pb-2 space-y-1 text-[10.5px] text-amber-200/90">
                  {row.transport_note && (
                    <div>
                      <span className="font-bold text-amber-400">note:</span>{" "}
                      {row.transport_note}
                    </div>
                  )}
                  {row.transport_fixes &&
                    row.transport_fixes.map((f, i) => (
                      <div key={i} className="flex gap-1.5">
                        <span className="text-amber-500">&bull;</span>
                        <span>{f}</span>
                      </div>
                    ))}
                  {row.parse_error && (
                    <div>
                      <span className="font-bold text-amber-400">
                        parse_error:
                      </span>{" "}
                      <span className="text-red-300">{row.parse_error}</span>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        );
      }
      case "crops":
        return (
          <div key={row.key} className="space-y-1.5">
            <div className="text-[10px] font-bold tracking-wider text-stone-500">
              CROPS &middot; {row.crops.length} visual evidence snippet
              {row.crops.length === 1 ? "" : "s"}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {row.crops.map((c, i) => (
                <figure
                  key={`${row.key}-${i}`}
                  className="space-y-1 rounded-lg border border-stone-800 bg-neutral-900/70 p-1.5"
                >
                  <BackendImage
                    path={c.url}
                    alt={c.label || "AI evidence crop"}
                    className="h-24 w-full rounded object-cover border border-stone-800 bg-black/40"
                  />
                  <figcaption className="flex items-center justify-between gap-1 text-[9.5px] text-stone-400">
                    <span className="truncate" title={c.label}>
                      {c.label || "crop"}
                    </span>
                    <span
                      className={`shrink-0 px-1 py-px rounded font-bold ${
                        c.source === "agentic"
                          ? "bg-amber-500/15 text-amber-400"
                          : "bg-stone-800 text-stone-400"
                      }`}
                    >
                      {c.source ?? "sandbox"}
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        );
      case "correction":
        return (
          <div
            key={row.key}
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold tracking-wider text-amber-400">
                VISION CORRECTION
              </span>
              {row.confidence && (
                <span
                  className={`text-[9.5px] font-bold px-1.5 py-px rounded border ${confidenceChipClass(
                    row.confidence
                  )}`}
                >
                  {row.confidence}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
              <span
                dir="rtl"
                className="line-through text-red-300/90"
                style={sindhiStyle}
              >
                {row.original}
              </span>
              <span className="text-amber-400">&rarr;</span>
              <span
                dir="rtl"
                className="font-bold text-emerald-300"
                style={sindhiStyle}
              >
                {row.corrected}
              </span>
            </div>
            {row.reason && (
              <p
                dir="auto"
                className="text-[10.5px] text-amber-200/80 break-words"
              >
                {row.reason}
              </p>
            )}
          </div>
        );
      case "validator": {
        const sevColor =
          row.severity === "error"
            ? "text-red-400"
            : row.severity === "warning"
              ? "text-amber-400"
              : "text-stone-400";
        const glyph =
          row.severity === "error" ? "✗" : row.severity === "warning" ? "▲" : "·";
        return (
          <div
            key={row.key}
            className={`flex items-start gap-2 text-[12px] leading-relaxed ${sevColor}`}
          >
            <span className="font-bold tracking-wider text-[10px] mt-0.5 shrink-0 w-[72px]">
              {glyph} VALIDATOR
            </span>
            <span className="min-w-0 break-words">
              {row.message}
              <span className="ml-2 text-[9.5px] px-1 py-px rounded border border-current opacity-70">
                {row.severity}
              </span>
            </span>
          </div>
        );
      }
      case "certainty": {
        const cColor =
          row.band === "high"
            ? "text-emerald-400"
            : row.band === "low"
              ? "text-red-400"
              : "text-amber-400";
        return (
          <div
            key={row.key}
            className={`flex items-start gap-2 text-[12px] leading-relaxed ${cColor}`}
          >
            <span className="font-bold tracking-wider text-[10px] mt-0.5 shrink-0 w-[72px]">
              SURITY
            </span>
            <span className="min-w-0 break-words">
              <b className="font-bold tabular-nums">{Math.round(row.score)}/100</b>
              <span className="ml-2 text-[9.5px] px-1 py-px rounded border border-current opacity-70 uppercase">
                {row.band}
              </span>
              {row.message && (
                <span className="block text-[10.5px] opacity-80 mt-0.5">{row.message}</span>
              )}
            </span>
          </div>
        );
      }
      case "usage":
        return (
          <div
            key={row.key}
            className="text-[10.5px] text-stone-500 flex flex-wrap gap-x-3 gap-y-0.5"
          >
            <span className="font-bold tracking-wider">&sum; USAGE</span>
            <span>
              tokens in{" "}
              <b className="text-stone-300 font-semibold">
                {formatTokens(row.input_tokens)}
              </b>
            </span>
            <span>
              out{" "}
              <b className="text-stone-300 font-semibold">
                {formatTokens(row.output_tokens)}
              </b>
            </span>
            {row.model && (
              <span>
                model <b className="text-stone-300 font-semibold">{row.model}</b>
              </span>
            )}
            {row.engine && (
              <span>
                engine{" "}
                <b className="text-stone-300 font-semibold">{row.engine}</b>
              </span>
            )}
          </div>
        );
      default:
        return (
          <div key={row.key} className="text-[11px] text-stone-600">
            &middot; {row.eventType}
          </div>
        );
    }
  };

  const streamBody = (() => {
    if (phase === "standby") {
      return (
        <div className="h-48 flex flex-col items-center justify-center gap-2 text-stone-500 text-[12px]">
          <span className="w-2 h-2 rounded-full bg-stone-600 animate-pulse" />
          <p>Connecting to pipeline stream&hellip;</p>
          <p className="text-[10px] text-stone-600">
            STANDBY &mdash; no extraction job is attached to this console yet.
          </p>
        </div>
      );
    }
    if (phase === "loading" && events.length === 0) {
      return (
        <div className="h-48 flex flex-col items-center justify-center gap-2 text-stone-500 text-[12px]">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
          <p>Loading job log&hellip;</p>
        </div>
      );
    }
    return (
      <>
        {rows.map(renderRow)}
        {events.length === 0 && phase === "live" && (
          <div className="text-[12px] text-stone-500">
            stream connected &mdash; awaiting first event&hellip;
          </div>
        )}
        {streamNotice && (
          <div className="text-[10px] text-amber-500/70 pt-1">
            &middot; {streamNotice}
          </div>
        )}
      </>
    );
  })();

  return (
    <div
      className={`rounded-xl border border-stone-800 bg-stone-950 text-stone-200 shadow-lg overflow-hidden font-mono ${
        className ?? ""
      }`}
      role="log"
      aria-label="AI pipeline console"
    >
      {/* Terminal header bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-neutral-900/90 border-b border-stone-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex gap-1.5 shrink-0" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
          </span>
          <span className="text-[11px] font-bold tracking-[0.2em] text-stone-400 uppercase shrink-0">
            AI Pipeline Console
          </span>
          {jobId && (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded bg-stone-800 text-stone-400 border border-stone-700 truncate max-w-[160px]"
              title={jobId}
            >
              job {jobId}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(phase === "live" || phase === "loading") && (
            <button
              onClick={handleCancelRun}
              disabled={cancelState !== "idle"}
              title="Stop this run — no further requests will be sent once the current engine call finishes. Already-extracted pages are kept; change the model, then Extract again."
              aria-label="Cancel this extraction run"
              className="text-[10px] font-bold px-2 py-1 rounded-md border border-red-500/40 text-red-400 hover:bg-red-500/10 transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {cancelState === "idle" ? "Cancel run" : "Cancelling…"}
            </button>
          )}
          {badge}
        </div>
      </div>

      {/* Mobile stats strip */}
      <div className="lg:hidden flex items-center gap-3 overflow-x-auto border-b border-stone-800 bg-neutral-900/50 px-3 py-1.5 text-[10px] text-stone-400 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <span>{stats.events} events</span>
        <span>{stats.python} py</span>
        <span>{stats.crops} crops</span>
        <span>{stats.corrections} corrections</span>
        <span>{stats.validatorFlags} flags</span>
        <span>{stats.thoughts} thoughts</span>
        <span>{formatTokens(stats.tokensIn + stats.tokensOut)} tok</span>
        {stats.elapsedSec !== null && (
          <span>{formatElapsed(stats.elapsedSec)}</span>
        )}
      </div>

      <div className="flex min-w-0">
        {/* Stream body */}
        <div className="relative flex-1 min-w-0">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="max-h-[70vh] overflow-y-auto p-4 space-y-2 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-stone-700 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-stone-600"
          >
            {streamBody}
          </div>
          {!autoScroll && events.length > 0 && (
            <button
              onClick={jumpToLatest}
              className="absolute bottom-3 right-4 px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold shadow-lg flex items-center gap-1 transition"
            >
              &darr; Jump to latest
            </button>
          )}
        </div>

        {/* Desktop stats sidebar */}
        <div className="hidden lg:flex w-56 shrink-0 flex-col gap-1.5 border-l border-stone-800 bg-neutral-900/50 p-3 text-[11px]">
          <div className="text-[10px] uppercase tracking-widest text-stone-500 border-b border-stone-800 pb-1.5 mb-1">
            Run Stats
          </div>
          <StatRow label="events" value={String(stats.events)} />
          <StatRow label="python blocks" value={String(stats.python)} />
          <StatRow label="crops" value={String(stats.crops)} />
          <StatRow label="corrections" value={String(stats.corrections)} />
          <StatRow
            label="validator flags"
            value={String(stats.validatorFlags)}
          />
          <StatRow label="thoughts" value={String(stats.thoughts)} />
          <div className="border-t border-stone-800 my-1" />
          <StatRow label="tokens in" value={formatTokens(stats.tokensIn)} />
          <StatRow label="tokens out" value={formatTokens(stats.tokensOut)} />
          <StatRow
            label="elapsed"
            value={
              stats.elapsedSec !== null ? formatElapsed(stats.elapsedSec) : "–"
            }
          />
          <div className="mt-auto pt-2 border-t border-stone-800 text-[9.5px] text-stone-600 leading-relaxed">
            honest stream &middot; seq-deduped &middot; log-first replay
          </div>
        </div>
      </div>
    </div>
  );
}
