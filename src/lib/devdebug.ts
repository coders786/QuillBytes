/**
 * THE DEV DEBUG CORE (2026-12, teacher mandate: "first show me real errors.
 * on the page add every developer related debugging and raw error and
 * warning catching system for dev only.")
 *
 * One client-side singleton that catches EVERYTHING the browser can catch
 * and keeps a bounded ring buffer the dev-only panel renders:
 *   - console.error / console.warn calls (raw args preserved)
 *   - window.onerror (uncaught exceptions with stack)
 *   - window.unhandledrejection (raw promise rejections)
 *   - window.fetch instrumentation (every request: method, url, status,
 *     duration, and the RAW response body snippet on non-OK responses)
 *   - engine wire events (retry announcements, error events, and the
 *     backend's `dev_debug` raw exception traces) — fed by api.ts
 *
 * DEV-ONLY GATING: the capture is OFF unless the dev flag is set —
 *   - append `?dev=1` to the URL once (the flag persists in localStorage), or
 *   - set localStorage `qb_dev_debug = "1"`, or
 *   - flip the switch inside the panel itself.
 * Production deploys stay silent for teachers; the developer can always
 * flip the switch on the deployed site to see the raw truth.
 */

export type DevDebugKind =
  | "console"
  | "window_error"
  | "unhandled_rejection"
  | "network"
  | "engine_retry"
  | "engine_error"
  | "engine_event"
  | "boundary";

export interface DevDebugEntry {
  id: number;
  ts: number;
  kind: DevDebugKind;
  /** Short headline — one line in the panel. */
  title: string;
  /** Raw detail: stack / body / payload — the truth, bounded. */
  detail?: string;
  /** HTTP status when the entry has one. */
  status?: number;
  /** Group key so the panel can tab-filter. */
}

type Listener = () => void;

const STORAGE_KEY = "qb_dev_debug";
const MAX_ENTRIES = 400;
const MAX_DETAIL_CHARS = 2400;

let _seq = 0;
let _installed = false;
let _fetchPatched = false;
const _entries: DevDebugEntry[] = [];
const _listeners = new Set<Listener>();
let _lastFocusLogged = 0;

/* ------------------------------------------------------------------ */
/* Dev gating                                                          */
/* ------------------------------------------------------------------ */

export function isDevDebugEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has("dev")) {
      const on = url.searchParams.get("dev") !== "0";
      window.localStorage.setItem(STORAGE_KEY, on ? "1" : "0");
      return on;
    }
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function enableDevDebug(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* private mode — the flag stays session-local */
  }
  installDevCapture();
  notify();
}

export function disableDevDebug(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "0");
  } catch {
    /* ignore */
  }
  notify();
}

/* ------------------------------------------------------------------ */
/* Ring buffer                                                         */
/* ------------------------------------------------------------------ */

function notify(): void {
  for (const l of Array.from(_listeners)) {
    try {
      l();
    } catch {
      /* a dead listener never breaks capture */
    }
  }
}

function push(e: Omit<DevDebugEntry, "id" | "ts">): void {
  _entries.push({
    ...e,
    id: ++_seq,
    ts: Date.now(),
  });
  if (_entries.length > MAX_ENTRIES) _entries.splice(0, _entries.length - MAX_ENTRIES);
  notify();
}

export function getDevDebugEntries(): DevDebugEntry[] {
  return _entries.slice();
}

export function clearDevDebug(): void {
  _entries.length = 0;
  notify();
}

/** Copy the whole buffer as text — the dev pastes it into a bug report. */
export async function copyDevDebugAll(): Promise<void> {
  const lines = _entries.map(
    (e) =>
      `[${formatTs(e.ts)}] ${e.kind.toUpperCase()}${e.status !== undefined ? ` (HTTP ${e.status})` : ""} — ${e.title}` +
      (e.detail ? `\n${e.detail}` : ""),
  );
  const text = `DEV DEBUG DUMP — ${_entries.length} entries\n${"=".repeat(60)}\n${lines.join("\n\n")}\n`;
  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
}

export function subscribeDevDebug(l: Listener): () => void {
  _listeners.add(l);
  return () => _listeners.delete(l);
}

function clip(s: string, max = MAX_DETAIL_CHARS): string {
  const raw = typeof s === "string" ? s : String(s ?? "");
  return raw.length > max ? `${raw.slice(0, max)}… [+${raw.length - max} chars]` : raw;
}

export function formatTs(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

/* ------------------------------------------------------------------ */
/* Engine wire feed (called by api.ts on stream events)                */
/* ------------------------------------------------------------------ */

export function recordEngineEvent(ev: Record<string, unknown>): void {
  const type = String(ev.type || "");
  if (type === "status" && ev.phase === "retry") {
    push({
      kind: "engine_retry",
      status: typeof ev.status_code === "number" ? ev.status_code : undefined,
      title: `RETRY ${String(ev.label || "Gemini")} — code ${String(ev.status_code ?? "network")} · attempt ${String(ev.attempt ?? "?")}/${String(ev.max_attempts ?? "?")}`,
      detail: clip(String(ev.message || JSON.stringify(ev))),
    });
    return;
  }
  if (type === "error") {
    const dbg = (ev.dev_debug && typeof ev.dev_debug === "object") ? ev.dev_debug as Record<string, unknown> : undefined;
    const parts: string[] = [];
    if (dbg) {
      for (const k of ["class", "code", "quota_kind", "retry_delay_s"]) {
        if (dbg[k] !== undefined) parts.push(`${k}=${String(dbg[k])}`);
      }
      if (typeof dbg.body === "string") parts.push(`body: ${dbg.body}`);
    }
    push({
      kind: "engine_error",
      status: typeof ev.status_code === "number" ? ev.status_code : undefined,
      title: `ENGINE ERROR ${String(ev.status_code ?? "")} — ${String(ev.detail || "").slice(0, 160)}`,
      detail: clip(parts.join("\n") || JSON.stringify(ev, null, 2)),
    });
    return;
  }
  if (type === "status") {
    push({
      kind: "engine_event",
      title: `status ${String(ev.stage || ev.phase || "")} — ${String(ev.message || "").slice(0, 160)}`,
    });
  }
}

/** A React error boundary catch — raw, always recorded when dev is on. */
export function recordBoundaryError(err: unknown, info: unknown): void {
  if (!isDevDebugEnabled()) return;
  push({
    kind: "boundary",
    title: `RENDER CRASH — ${err instanceof Error ? err.message : String(err)}`.slice(0, 200),
    detail: clip(
      `${err instanceof Error ? err.stack || err.message : String(err)}\n\ncomponent stack:\n${String(info)}`,
    ),
  });
}

/** The RAW error text behind a curated UI line (fed by friendlyError) —
 *  what the wire actually said, before the words were curated. */
export function recordRawError(raw: string, source: string): void {
  if (!isDevDebugEnabled()) return;
  push({
    kind: "engine_error",
    title: `RAW ERROR (${source}) — ${clip(raw, 200)}`,
    detail: clip(raw),
  });
}

/** True when the dev flag is on — page components read this to decide
 *  whether raw error text may render inside the teacher's UI. */
export function devErrorsVisible(): boolean {
  return isDevDebugEnabled();
}

/* ------------------------------------------------------------------ */
/* Capture installation                                                */
/* ------------------------------------------------------------------ */

function stringifyArgs(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return a.stack || `${a.name}: ${a.message}`;
      try {
        return typeof a === "string" ? a : JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

function installConsoleCapture(): void {
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...args: unknown[]) => {
    push({ kind: "console", title: `console.error — ${clip(stringifyArgs(args), 300)}`, detail: clip(stringifyArgs(args)) });
    origError(...args);
  };
  console.warn = (...args: unknown[]) => {
    push({ kind: "console", title: `console.warn — ${clip(stringifyArgs(args), 300)}`, detail: clip(stringifyArgs(args)) });
    origWarn(...args);
  };
}

function installWindowCapture(): void {
  window.addEventListener("error", (ev) => {
    push({
      kind: "window_error",
      title: `UNCAUGHT ${ev.error instanceof Error ? ev.error.name : "Error"} @ ${ev.filename || "?"}:${ev.lineno ?? "?"} — ${clip(ev.message, 200)}`,
      detail: clip(ev.error instanceof Error ? ev.error.stack || ev.message : ev.message),
    });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    push({
      kind: "unhandled_rejection",
      title: `UNHANDLED REJECTION — ${r instanceof Error ? `${r.name}: ${r.message}` : clip(String(r), 200)}`,
      detail: clip(r instanceof Error ? r.stack || r.message : String(r)),
    });
  });
}

function installFetchCapture(): void {
  if (_fetchPatched) return;
  _fetchPatched = true;
  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const t0 = Date.now();
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();
    let reqSnippet = "";
    try {
      if (init?.body && typeof init.body === "string") reqSnippet = clip(init.body, 600);
      else if (init?.body && typeof (init.body as { text?: () => Promise<string> }).text === "function") {
        // cloned lazily — never block the real body
      }
    } catch {
      /* ignore */
    }
    try {
      const res = await orig(input, init);
      const ms = Date.now() - t0;
      if (!res.ok || isInterestingUrl(url)) {
        let resSnippet = "";
        if (!res.ok) {
          try {
            const clone = res.clone();
            const text = await clone.text();
            resSnippet = clip(text, 1200);
          } catch {
            resSnippet = "(body unreadable)";
          }
        }
        push({
          kind: "network",
          status: res.status,
          title: `${method} ${shortUrl(url)} → ${res.status} (${ms}ms)${res.ok ? "" : "  ✗"}`,
          detail: [reqSnippet ? `request: ${reqSnippet}` : "", resSnippet ? `response: ${resSnippet}` : ""].filter(Boolean).join("\n\n") || undefined,
        });
      }
      return res;
    } catch (err) {
      const ms = Date.now() - t0;
      push({
        kind: "network",
        title: `${method} ${shortUrl(url)} → NETWORK DEATH (${ms}ms) — ${err instanceof Error ? err.message : String(err)}`,
        detail: clip(err instanceof Error ? err.stack || err.message : String(err)),
      });
      throw err;
    }
  };
}

function isInterestingUrl(url: string): boolean {
  return /\/api\/|compose|health|XTransformPort/i.test(url);
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return u.pathname + (u.search || "");
  } catch {
    return clip(url, 120);
  }
}

/** Idempotent — safe to call on every mount. */
export function installDevCapture(): void {
  if (typeof window === "undefined" || _installed || !isDevDebugEnabled()) return;
  _installed = true;
  installConsoleCapture();
  installWindowCapture();
  installFetchCapture();
  push({
    kind: "engine_event",
    title: "DEV DEBUG CAPTURE ARMED — console, window errors, rejections, fetch, engine wire",
  });
}
